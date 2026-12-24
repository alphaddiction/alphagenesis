import * as http from 'http';
import { spawn, ChildProcessWithoutNullStreams } from 'child_process';
import {
  IMcpToolCallResult,
  IMcpToolDescriptor,
  McpTransportConfig
} from './mcp-types';

const DEFAULT_TIMEOUT_MS = 10000;
const MCP_PROTOCOL_VERSION = '2024-11-05';

const SAFE_STDIO_ENV_KEYS = new Set<string>([
  'SystemRoot',
  'SYSTEMROOT',
  'WINDIR',
  'TEMP',
  'TMP',
  'HOME',
  'USERPROFILE',
  'LOCALAPPDATA',
  'APPDATA',
  'LANG'
]);

function buildMinimalStdioEnv(): NodeJS.ProcessEnv {
  const env: NodeJS.ProcessEnv = {
    NODE_ENV: process.env.NODE_ENV || 'production'
  };
  for (const key of Object.keys(process.env)) {
    if (SAFE_STDIO_ENV_KEYS.has(key) && process.env[key]) {
      env[key] = process.env[key];
    }
  }
  return env;
}

export function isLoopbackHttpUrl(rawUrl: string): boolean {
  const clean = String(rawUrl || '').trim();
  if (!clean) return false;
  try {
    const parsed = new URL(clean);
    if (parsed.protocol !== 'http:') return false;
    const host = parsed.hostname.toLowerCase();
    return host === '127.0.0.1' || host === 'localhost' || host === '::1' || host === '[::1]';
  } catch {
    return false;
  }
}

interface JsonRpcResponse {
  jsonrpc: '2.0';
  id?: string | number | null;
  result?: any;
  error?: {
    code: number;
    message: string;
    data?: unknown;
  };
}

/**
 * Cliente MCP JSON-RPC 2.0 compatible con HTTP loopback (127.0.0.1) y stdio local.
 */
export class McpClient {
  private readonly transport: McpTransportConfig;
  private nextId = 1;
  private initialized = false;
  private cachedTools: IMcpToolDescriptor[] = [];

  private stdioProc: ChildProcessWithoutNullStreams | null = null;
  private stdioBuffer = '';
  private stdioPending = new Map<
    number,
    {
      resolve: (val: any) => void;
      reject: (err: Error) => void;
      timer: NodeJS.Timeout;
    }
  >();

  constructor(transport: McpTransportConfig) {
    if (transport.type === 'http-loopback' && !isLoopbackHttpUrl(transport.url)) {
      throw new Error(
        `URL MCP bloqueada por seguridad: solo se permiten endpoints http locales en 127.0.0.1 o localhost (${transport.url}).`
      );
    }
    this.transport = transport;
  }

  public isInitialized(): boolean {
    return this.initialized;
  }

  public getCachedTools(): IMcpToolDescriptor[] {
    return [...this.cachedTools];
  }

  public async connect(): Promise<{ serverInfo?: any; tools: IMcpToolDescriptor[] }> {
    const initResult = await this.sendRequest('initialize', {
      protocolVersion: MCP_PROTOCOL_VERSION,
      capabilities: {},
      clientInfo: {
        name: 'alpha-genesis',
        version: '0.1.11'
      }
    });

    await this.sendNotification('notifications/initialized', {});
    this.initialized = true;

    const toolsResult = await this.listTools();
    return {
      serverInfo: initResult?.serverInfo,
      tools: toolsResult
    };
  }

  public async listTools(): Promise<IMcpToolDescriptor[]> {
    if (!this.initialized) {
      await this.sendRequest('initialize', {
        protocolVersion: MCP_PROTOCOL_VERSION,
        capabilities: {},
        clientInfo: { name: 'alpha-genesis', version: '0.1.11' }
      });
      await this.sendNotification('notifications/initialized', {});
      this.initialized = true;
    }
    const res = await this.sendRequest('tools/list', {});
    const tools = Array.isArray(res?.tools) ? (res.tools as IMcpToolDescriptor[]) : [];
    this.cachedTools = tools;
    return [...tools];
  }

  public async callTool(name: string, args: Record<string, unknown> = {}): Promise<IMcpToolCallResult> {
    if (!this.initialized) {
      await this.connect();
    }
    const res = await this.sendRequest('tools/call', {
      name,
      arguments: args
    });
    return {
      content: Array.isArray(res?.content) ? res.content : [],
      structuredContent: res?.structuredContent,
      isError: Boolean(res?.isError)
    };
  }

  public close(): void {
    this.initialized = false;
    for (const [id, entry] of this.stdioPending.entries()) {
      clearTimeout(entry.timer);
      entry.reject(new Error('Conexión MCP cerrada.'));
      this.stdioPending.delete(id);
    }
    if (this.stdioProc) {
      try {
        this.stdioProc.kill();
      } catch {}
      this.stdioProc = null;
    }
  }

  private async sendRequest(method: string, params: Record<string, unknown>): Promise<any> {
    const id = this.nextId++;
    const payload = {
      jsonrpc: '2.0' as const,
      id,
      method,
      params
    };

    if (this.transport.type === 'http-loopback') {
      const response = await this.postLoopbackJsonRpc(payload, true);
      if (response?.error) {
        throw new Error(`MCP error (${response.error.code}): ${response.error.message}`);
      }
      return response?.result;
    }

    return this.sendStdioRequest(id, payload);
  }

  private async sendNotification(method: string, params: Record<string, unknown>): Promise<void> {
    const payload = {
      jsonrpc: '2.0' as const,
      method,
      params
    };
    if (this.transport.type === 'http-loopback') {
      await this.postLoopbackJsonRpc(payload, false).catch(() => {});
      return;
    }
    const proc = this.ensureStdioProcess();
    proc.stdin.write(`${JSON.stringify(payload)}\n`);
  }

  private postLoopbackJsonRpc(payload: object, expectBody: boolean): Promise<JsonRpcResponse | null> {
    const cfg = this.transport;
    if (cfg.type !== 'http-loopback') {
      return Promise.reject(new Error('Transporte HTTP requerido.'));
    }

    const parsed = new URL(cfg.url);
    const body = JSON.stringify(payload);
    const timeoutMs = cfg.timeoutMs ?? DEFAULT_TIMEOUT_MS;

    return new Promise((resolve, reject) => {
      const headers: Record<string, string> = {
        'Content-Type': 'application/json',
        Accept: 'application/json',
        'Content-Length': String(Buffer.byteLength(body, 'utf8'))
      };
      if (cfg.bearerToken) {
        headers.Authorization = `Bearer ${cfg.bearerToken}`;
      }

      const req = http.request(
        {
          protocol: parsed.protocol,
          hostname: parsed.hostname,
          port: parsed.port ? Number(parsed.port) : 80,
          path: `${parsed.pathname || '/mcp'}${parsed.search || ''}`,
          method: 'POST',
          headers,
          timeout: timeoutMs
        },
        (res) => {
          const chunks: Buffer[] = [];
          res.on('data', (chunk) => chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk)));
          res.on('end', () => {
            const rawText = Buffer.concat(chunks).toString('utf8').trim();
            if ((res.statusCode || 500) >= 400) {
              reject(
                new Error(
                  `El servidor MCP rechazó la petición (${res.statusCode}): ${rawText.slice(0, 240) || 'sin detalle'}`
                )
              );
              return;
            }
            if (!expectBody || !rawText) {
              resolve(null);
              return;
            }
            try {
              resolve(JSON.parse(rawText) as JsonRpcResponse);
            } catch (err: any) {
              reject(new Error(`Respuesta MCP JSON inválida: ${err?.message || 'parse error'}`));
            }
          });
        }
      );

      req.on('timeout', () => {
        req.destroy(new Error(`Tiempo agotado (${timeoutMs} ms) conectando con el servidor MCP local.`));
      });
      req.on('error', (err) => reject(err));
      req.write(body);
      req.end();
    });
  }

  private ensureStdioProcess(): ChildProcessWithoutNullStreams {
    if (this.stdioProc && !this.stdioProc.killed) {
      return this.stdioProc;
    }
    const cfg = this.transport;
    if (cfg.type !== 'stdio') {
      throw new Error('Transporte stdio requerido.');
    }

    const proc = spawn(cfg.command, cfg.args || [], {
      cwd: cfg.cwd || process.cwd(),
      stdio: ['pipe', 'pipe', 'pipe'],
      env: buildMinimalStdioEnv(),
      windowsHide: true
    });

    proc.stdout.setEncoding('utf8');
    proc.stdout.on('data', (chunk: string) => {
      this.stdioBuffer += chunk;
      let idx = this.stdioBuffer.indexOf('\n');
      while (idx >= 0) {
        const line = this.stdioBuffer.slice(0, idx).trim();
        this.stdioBuffer = this.stdioBuffer.slice(idx + 1);
        if (line) {
          this.handleStdioLine(line);
        }
        idx = this.stdioBuffer.indexOf('\n');
      }
    });

    proc.on('exit', (code) => {
      this.stdioProc = null;
      this.initialized = false;
      for (const [id, entry] of this.stdioPending.entries()) {
        clearTimeout(entry.timer);
        entry.reject(new Error(`El servidor MCP stdio finalizó (código ${code ?? 'desconocido'}).`));
        this.stdioPending.delete(id);
      }
    });

    this.stdioProc = proc;
    return proc;
  }

  private handleStdioLine(line: string): void {
    try {
      const msg = JSON.parse(line) as JsonRpcResponse;
      if (typeof msg.id === 'number' && this.stdioPending.has(msg.id)) {
        const entry = this.stdioPending.get(msg.id)!;
        clearTimeout(entry.timer);
        this.stdioPending.delete(msg.id);
        if (msg.error) {
          entry.reject(new Error(`MCP error (${msg.error.code}): ${msg.error.message}`));
        } else {
          entry.resolve(msg.result);
        }
      }
    } catch {
      // Ignorar líneas no JSON en stdout del servidor
    }
  }

  private sendStdioRequest(id: number, payload: object): Promise<any> {
    const proc = this.ensureStdioProcess();
    const timeoutMs = (this.transport.type === 'stdio' ? this.transport.timeoutMs : undefined) ?? DEFAULT_TIMEOUT_MS;
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        if (this.stdioPending.has(id)) {
          this.stdioPending.delete(id);
          reject(new Error(`Tiempo agotado (${timeoutMs} ms) en petición MCP stdio.`));
        }
      }, timeoutMs);

      this.stdioPending.set(id, { resolve, reject, timer });
      proc.stdin.write(`${JSON.stringify(payload)}\n`);
    });
  }
}
