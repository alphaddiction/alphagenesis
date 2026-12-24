import * as fs from 'fs';
import * as http from 'http';
import * as os from 'os';
import * as path from 'path';

function readRuntimeInfo(): { url: string; token: string } | null {
  const candidates: string[] = [];
  if (process.env.LOCALAPPDATA) {
    candidates.push(path.join(process.env.LOCALAPPDATA, 'AlphaGenesis', 'vscode-mcp-runtime.json'));
  }
  candidates.push(path.join(os.homedir(), '.alpha-genesis', 'vscode-mcp-runtime.json'));

  for (const filePath of candidates) {
    try {
      if (!fs.existsSync(filePath)) continue;
      const parsed = JSON.parse(fs.readFileSync(filePath, 'utf8'));
      if (parsed?.url && parsed?.token) {
        return { url: String(parsed.url), token: String(parsed.token) };
      }
    } catch {}
  }
  return null;
}

function postJsonRpc(url: string, token: string, bodyText: string): Promise<string> {
  const parsed = new URL(url);
  return new Promise((resolve, reject) => {
    const req = http.request(
      {
        protocol: parsed.protocol,
        hostname: parsed.hostname,
        port: Number(parsed.port || 80),
        path: parsed.pathname || '/mcp',
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${token}`,
          'Content-Length': String(Buffer.byteLength(bodyText, 'utf8'))
        }
      },
      (res) => {
        const chunks: Buffer[] = [];
        res.on('data', (c) => chunks.push(Buffer.isBuffer(c) ? c : Buffer.from(c)));
        res.on('end', () => resolve(Buffer.concat(chunks).toString('utf8')));
      }
    );
    req.on('error', reject);
    req.write(bodyText);
    req.end();
  });
}

let buffer = '';
process.stdin.setEncoding('utf8');
process.stdin.on('data', (chunk: string) => {
  buffer += chunk;
  let idx = buffer.indexOf('\n');
  while (idx >= 0) {
    const line = buffer.slice(0, idx).trim();
    buffer = buffer.slice(idx + 1);
    if (line) {
      void (async () => {
        try {
          const parsed = JSON.parse(line);
          const runtime = readRuntimeInfo();
          if (!runtime) {
            if (parsed?.id !== undefined) {
              process.stdout.write(
                `${JSON.stringify({
                  jsonrpc: '2.0',
                  id: parsed.id,
                  error: { code: -32001, message: 'VS Code MCP Bridge no está activo en este momento.' }
                })}\n`
              );
            }
            return;
          }
          const reply = await postJsonRpc(runtime.url, runtime.token, line);
          if (reply.trim()) {
            process.stdout.write(`${reply.trim()}\n`);
          }
        } catch (err: any) {
          process.stderr.write(`MCP stdio relay error: ${err?.message || 'error'}\n`);
        }
      })();
    }
    idx = buffer.indexOf('\n');
  }
});
