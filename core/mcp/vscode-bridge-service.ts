import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import { serviceRegistry } from '../genesis-core/service-registry';
import { emergencyModeManager } from '../security-os/emergency-mode';
import { resolveCanonicalPath } from '../security-os/path-guard';
import { McpClient, isLoopbackHttpUrl } from './mcp-client';
import { IVscodeBridgeStatus, IVscodeRuntimeDescriptor } from './mcp-types';

const EXTENSION_FOLDER_NAME = 'alphagenesis.alpha-vscode-bridge-0.1.0';
const IDE_LOCK_REL_PATH = path.join('.alpha-data', 'ide-locks.json');

function maskTokenPreview(token: string): string {
  const clean = String(token || '').trim();
  if (!clean) return '';
  if (clean.length <= 8) return '••••';
  return `${clean.slice(0, 4)}••••${clean.slice(-4)}`;
}

function isPidAlive(pid: number): boolean {
  if (!Number.isInteger(pid) || pid <= 0) return false;
  try {
    process.kill(pid, 0);
    return true;
  } catch (err: any) {
    // EPERM indica que el proceso existe pero pertenece a otra elevación; ESRCH indica que no existe
    return err?.code === 'EPERM';
  }
}

function parseToolJsonText(result: { content?: Array<{ type: string; text?: string }>; structuredContent?: unknown }): any {
  if (result.structuredContent !== undefined) {
    return result.structuredContent;
  }
  const firstText = result.content?.find((item) => item.type === 'text' && typeof item.text === 'string')?.text;
  if (!firstText) return {};
  try {
    return JSON.parse(firstText);
  } catch {
    return { text: firstText };
  }
}

/**
 * Servicio central de Alpha para descubrir, autenticar y operar el puente MCP local de VS Code.
 */
export class VscodeBridgeService {
  private cachedClient: McpClient | null = null;
  private cachedKey = '';
  private lastKnownWorkspaceFolders: string[] = [];
  private lastKnownOpenFiles: string[] = [];
  private lastActiveFile = '';
  private runtimeFileOverrideForTests: string | null = null;

  public setRuntimeFileOverrideForTests(filePath: string | null): void {
    this.runtimeFileOverrideForTests = filePath;
    this.disconnect();
  }

  public getRuntimeDiscoveryPaths(): string[] {
    if (this.runtimeFileOverrideForTests) {
      return [this.runtimeFileOverrideForTests];
    }
    const candidates: string[] = [];
    if (process.env.LOCALAPPDATA) {
      candidates.push(path.join(process.env.LOCALAPPDATA, 'AlphaGenesis', 'vscode-mcp-runtime.json'));
    }
    candidates.push(path.join(os.homedir(), '.alpha-genesis', 'vscode-mcp-runtime.json'));
    candidates.push(path.join(os.tmpdir(), 'alpha-genesis-vscode-mcp.json'));
    return candidates;
  }

  public getExtensionInstallDir(): string {
    return path.join(os.homedir(), '.vscode', 'extensions', EXTENSION_FOLDER_NAME);
  }

  public isExtensionInstalled(): boolean {
    const extDir = this.getExtensionInstallDir();
    return (
      fs.existsSync(path.join(extDir, 'package.json')) &&
      fs.existsSync(path.join(extDir, 'dist', 'extension.js'))
    );
  }

  public installExtensionFromRepo(repoRoot: string): {
    ok: boolean;
    installedPath: string;
    message: string;
    error?: string;
  } {
    const sourceDir = path.resolve(repoRoot, 'apps', 'vscode-bridge');
    const sourcePkg = path.join(sourceDir, 'package.json');
    const sourceDist = path.join(sourceDir, 'dist');
    const sourceEntry = path.join(sourceDist, 'extension.js');

    if (!fs.existsSync(sourcePkg) || !fs.existsSync(sourceEntry)) {
      return {
        ok: false,
        installedPath: this.getExtensionInstallDir(),
        message: '',
        error:
          'No se encontró la compilación de la extensión (apps/vscode-bridge/dist/extension.js).'
      };
    }

    const targetDir = this.getExtensionInstallDir();
    const targetDist = path.join(targetDir, 'dist');
    fs.mkdirSync(targetDist, { recursive: true });
    fs.copyFileSync(sourcePkg, path.join(targetDir, 'package.json'));

    for (const fileName of fs.readdirSync(sourceDist)) {
      const srcFile = path.join(sourceDist, fileName);
      if (fs.statSync(srcFile).isFile()) {
        fs.copyFileSync(srcFile, path.join(targetDist, fileName));
      }
    }

    const readmeSrc = path.join(sourceDir, 'README.md');
    if (fs.existsSync(readmeSrc)) {
      fs.copyFileSync(readmeSrc, path.join(targetDir, 'README.md'));
    }

    return {
      ok: true,
      installedPath: targetDir,
      message:
        'Extensión puente MCP de Alpha instalada en VS Code. Si VS Code ya estaba abierto, recarga la ventana (Ctrl+Shift+P -> Developer: Reload Window).'
    };
  }

  public isBridgeEnabled(): boolean {
    try {
      if (serviceRegistry.has('core:config-manager')) {
        const cfgMgr = serviceRegistry.get<any>('core:config-manager');
        return cfgMgr?.get?.('vscodeBridgeEnabled') === true;
      }
    } catch {}
    return false;
  }

  public isAutoTypecheckEnabled(): boolean {
    try {
      if (serviceRegistry.has('core:config-manager')) {
        const cfgMgr = serviceRegistry.get<any>('core:config-manager');
        return cfgMgr?.get?.('vscodeBridgeAutoTypecheck') === true;
      }
    } catch {}
    return false;
  }

  private getConfiguredEndpoint(): { url: string; token: string } {
    try {
      if (serviceRegistry.has('core:config-manager')) {
        const cfgMgr = serviceRegistry.get<any>('core:config-manager');
        const url = String(cfgMgr?.get?.('vscodeBridgeUrl') || '').trim();
        const token = String(cfgMgr?.get?.('vscodeBridgeToken') || '').trim();
        return { url, token };
      }
    } catch {}
    return { url: '', token: '' };
  }

  public readRuntimeDescriptor(): IVscodeRuntimeDescriptor | null {
    for (const filePath of this.getRuntimeDiscoveryPaths()) {
      try {
        if (!fs.existsSync(filePath)) continue;
        const raw = fs.readFileSync(filePath, 'utf8');
        if (!raw || !raw.trim()) continue;
        const parsed = JSON.parse(raw) as IVscodeRuntimeDescriptor;
        if (!parsed || typeof parsed.url !== 'string' || !isLoopbackHttpUrl(parsed.url)) continue;
        if (typeof parsed.pid === 'number' && parsed.pid > 0 && !isPidAlive(parsed.pid)) {
          continue;
        }
        return parsed;
      } catch {
        // Probar siguiente ruta candidata
      }
    }
    return null;
  }

  public resolveConnectionTarget(overrides?: { url?: string; token?: string }): {
    url: string;
    token: string;
    source: 'override' | 'config' | 'runtime' | 'none';
    runtime?: IVscodeRuntimeDescriptor | null;
  } {
    const runtime = this.readRuntimeDescriptor();
    const overrideUrl = String(overrides?.url || '').trim();
    const overrideToken = String(overrides?.token || '').trim();
    if (overrideUrl) {
      return {
        url: overrideUrl,
        token: overrideToken || (runtime?.url === overrideUrl ? runtime.token : ''),
        source: 'override',
        runtime
      };
    }

    const configured = this.getConfiguredEndpoint();
    if (configured.url && configured.token) {
      return {
        url: configured.url,
        token: configured.token,
        source: 'config',
        runtime
      };
    }

    if (runtime) {
      return {
        url: runtime.url,
        token: configured.token || runtime.token,
        source: 'runtime',
        runtime
      };
    }

    if (configured.url) {
      return {
        url: configured.url,
        token: configured.token,
        source: 'config',
        runtime: null
      };
    }

    return { url: '', token: '', source: 'none', runtime: null };
  }

  public disconnect(): void {
    if (this.cachedClient) {
      try {
        this.cachedClient.close();
      } catch {}
      this.cachedClient = null;
    }
    this.cachedKey = '';
    this.lastActiveFile = '';
    this.lastKnownOpenFiles = [];
  }

  public getCachedWorkspaceFolders(): string[] {
    return [...this.lastKnownWorkspaceFolders];
  }

  private normalizeIdeFileList(rawFiles: unknown[]): string[] {
    const out: string[] = [];
    const seen = new Set<string>();
    for (const item of rawFiles || []) {
      if (typeof item !== 'string' || !item.trim()) continue;
      try {
        const canonical = resolveCanonicalPath(item.trim());
        const key = process.platform === 'win32' ? canonical.toLowerCase() : canonical;
        if (!seen.has(key)) {
          seen.add(key);
          out.push(canonical);
        }
      } catch {}
    }
    return out;
  }

  public async syncScopeFromBridgeIfNeeded(rawTargetPath?: string): Promise<void> {
    if (!this.isBridgeEnabled() || emergencyModeManager.isFrozen()) return;
    const scope = this.resolveAuthorizedVscodeScope();
    const cleanTarget = typeof rawTargetPath === 'string' ? rawTargetPath.trim() : '';
    const alreadyHasMatch =
      !cleanTarget && (scope.activeFile || scope.openFiles.length > 0 || scope.workspaceRoots.length > 0);
    if (alreadyHasMatch) return;

    // Si el archivo o carpeta no aparece aún en el runtime cacheado, refrescar contexto en vivo desde VS Code
    try {
      await this.callBridgeTool('vscode_get_active_context', { includeSnippet: false });
    } catch {}
  }

  public resolveAuthorizedVscodeScope(): {
    workspaceRoots: string[];
    openFiles: string[];
    activeFile: string;
  } {
    if (!this.isBridgeEnabled()) {
      return { workspaceRoots: [], openFiles: [], activeFile: '' };
    }
    const runtime = this.readRuntimeDescriptor();
    const rawFolders =
      Array.isArray(runtime?.workspaceFolders) && runtime.workspaceFolders.length > 0
        ? runtime.workspaceFolders
        : this.lastKnownWorkspaceFolders;
    const mergedRaw = [...rawFolders, ...this.lastKnownWorkspaceFolders];
    const homeResolved = resolveCanonicalPath(os.homedir());
    const workspaceRoots: string[] = [];
    for (const folder of mergedRaw) {
      if (typeof folder !== 'string' || !folder.trim()) continue;
      try {
        const canonical = resolveCanonicalPath(folder.trim());
        const normHome = process.platform === 'win32' ? homeResolved.toLowerCase() : homeResolved;
        const normRoot = process.platform === 'win32' ? canonical.toLowerCase() : canonical;
        if (normRoot !== normHome && !workspaceRoots.includes(canonical)) {
          workspaceRoots.push(canonical);
        }
      } catch {}
    }

    const activeFile =
      (typeof runtime?.activeFile === 'string' && runtime.activeFile.trim()) ||
      this.lastActiveFile ||
      '';
    const rawFiles = [
      ...(Array.isArray(runtime?.openFiles) ? runtime.openFiles : []),
      ...this.lastKnownOpenFiles,
      ...(activeFile ? [activeFile] : [])
    ];
    const openFiles = this.normalizeIdeFileList(rawFiles);

    return {
      workspaceRoots,
      openFiles,
      activeFile: activeFile ? this.normalizeIdeFileList([activeFile])[0] || '' : ''
    };
  }

  public resolveIdeTargetPath(rawFilePath?: string): string {
    const scope = this.resolveAuthorizedVscodeScope();
    const clean = typeof rawFilePath === 'string' ? rawFilePath.trim() : '';
    if (!clean) {
      return scope.activeFile || scope.openFiles[0] || '';
    }
    if (path.isAbsolute(clean)) {
      return clean;
    }

    // Evitar que atajos de Escritorio/Documentos/Descargas queden resueltos bajo AlphaWorkspace
    const cleanNoPrefix = clean.replace(/^[/\\]+/, '');
    if (scope.activeFile) {
      const baseActive = path.basename(scope.activeFile);
      if (
        process.platform === 'win32'
          ? baseActive.toLowerCase() === cleanNoPrefix.toLowerCase()
          : baseActive === cleanNoPrefix
      ) {
        return scope.activeFile;
      }
    }
    for (const openFile of scope.openFiles) {
      const normOpen = process.platform === 'win32' ? openFile.toLowerCase() : openFile;
      const baseOpen = path.basename(normOpen);
      const candRel = cleanNoPrefix.replace(/\//g, path.sep);
      const candCmp = process.platform === 'win32' ? candRel.toLowerCase() : candRel;
      if (baseOpen === candCmp || normOpen.endsWith(path.sep + candCmp)) {
        return openFile;
      }
    }

    if (scope.workspaceRoots.length > 0) {
      for (const root of scope.workspaceRoots) {
        const cand = path.resolve(root, cleanNoPrefix);
        if (fs.existsSync(cand)) return cand;
      }
      return path.resolve(scope.workspaceRoots[0], cleanNoPrefix);
    }

    return clean;
  }

  public async resolveActiveFileForPolicy(): Promise<string> {
    const runtime = this.readRuntimeDescriptor();
    if (runtime?.activeFile && typeof runtime.activeFile === 'string') {
      this.lastActiveFile = runtime.activeFile;
      return runtime.activeFile;
    }
    if (this.lastActiveFile) {
      return this.lastActiveFile;
    }
    try {
      const ctx = await this.callBridgeTool('vscode_get_active_context', { includeSnippet: false });
      if (typeof ctx?.activeFile === 'string' && ctx.activeFile.trim()) {
        this.lastActiveFile = ctx.activeFile.trim();
        return this.lastActiveFile;
      }
    } catch {}
    return '';
  }

  public resolveAuthorizedVscodeRoots(): string[] {
    return this.resolveAuthorizedVscodeScope().workspaceRoots;
  }

  private getOrCreateClient(url: string, token: string): McpClient {
    if (!isLoopbackHttpUrl(url)) {
      throw new Error(
        `URL de VS Code MCP inválida: solo se permiten conexiones locales en 127.0.0.1 o localhost (${url}).`
      );
    }
    const cacheKey = `${url}|${token}`;
    if (this.cachedClient && this.cachedKey === cacheKey) {
      return this.cachedClient;
    }
    this.disconnect();
    const client = new McpClient({
      type: 'http-loopback',
      url,
      bearerToken: token,
      timeoutMs: 9000
    });
    this.cachedClient = client;
    this.cachedKey = cacheKey;
    return client;
  }

  public async getStatus(overrides?: { url?: string; token?: string; refresh?: boolean }): Promise<IVscodeBridgeStatus> {
    const enabled = this.isBridgeEnabled();
    const extensionPath = this.getExtensionInstallDir();
    const extensionInstalled = this.isExtensionInstalled();
    const target = this.resolveConnectionTarget(overrides);

    if (!target.url) {
      return {
        ok: true,
        configured: false,
        enabled,
        connected: false,
        extensionInstalled,
        extensionPath,
        url: '',
        tokenPreview: '',
        workspaceFolders: [],
        tools: [],
        error: extensionInstalled
          ? 'VS Code no está ejecutando el puente MCP ahora mismo (abre VS Code con la extensión activa).'
          : 'Instala la extensión puente en VS Code y abre tu proyecto en VS Code.'
      };
    }

    if (!isLoopbackHttpUrl(target.url)) {
      return {
        ok: false,
        configured: true,
        enabled,
        connected: false,
        extensionInstalled,
        extensionPath,
        url: target.url,
        tokenPreview: maskTokenPreview(target.token),
        workspaceFolders: [],
        tools: [],
        error: 'URL bloqueada: el puente VS Code MCP solo puede usar http://127.0.0.1 o localhost.'
      };
    }

    if (overrides?.refresh) {
      this.disconnect();
    }

    try {
      const client = this.getOrCreateClient(target.url, target.token);
      const { tools } = await client.connect();
      const ctxRes = await client.callTool('vscode_get_active_context', { includeSnippet: false });
      const ctx = parseToolJsonText(ctxRes);
      const workspaceFolders = Array.isArray(ctx?.workspaceFolders)
        ? ctx.workspaceFolders.map((f: unknown) => String(f || '')).filter(Boolean)
        : target.runtime?.workspaceFolders || [];
      const openFiles = this.normalizeIdeFileList([
        ...(Array.isArray(ctx?.openFiles) ? ctx.openFiles : []),
        ...(Array.isArray(ctx?.openTabs) ? ctx.openTabs.map((t: any) => t?.filePath) : []),
        ...(typeof ctx?.activeFile === 'string' ? [ctx.activeFile] : []),
        ...(Array.isArray(target.runtime?.openFiles) ? target.runtime.openFiles : [])
      ]);

      if (workspaceFolders.length > 0) {
        this.lastKnownWorkspaceFolders = workspaceFolders;
      }
      if (openFiles.length > 0) {
        this.lastKnownOpenFiles = openFiles;
      }
      if (typeof ctx?.activeFile === 'string' && ctx.activeFile.trim()) {
        this.lastActiveFile = ctx.activeFile.trim();
      }

      let diagnosticsCount: number | undefined;
      try {
        const diagRes = await client.callTool('vscode_get_diagnostics', { maxItems: 50 });
        const diagJson = parseToolJsonText(diagRes);
        if (typeof diagJson?.totalCount === 'number') {
          diagnosticsCount = diagJson.totalCount;
        }
      } catch {}

      return {
        ok: true,
        configured: true,
        enabled,
        autoTypecheck: this.isAutoTypecheckEnabled(),
        connected: true,
        extensionInstalled,
        extensionPath,
        url: target.url,
        tokenPreview: maskTokenPreview(target.token),
        pid: target.runtime?.pid,
        workspaceFolders,
        openFiles,
        activeFile: typeof ctx?.activeFile === 'string' ? ctx.activeFile : undefined,
        activeLanguage: typeof ctx?.languageId === 'string' ? ctx.languageId : undefined,
        cursorLine: typeof ctx?.cursorLine === 'number' ? ctx.cursorLine : undefined,
        cursorColumn: typeof ctx?.cursorColumn === 'number' ? ctx.cursorColumn : undefined,
        isDirty: Boolean(ctx?.isDirty),
        diagnosticsCount,
        tools: tools.map((t) => t.name)
      };
    } catch (err: any) {
      this.disconnect();
      return {
        ok: false,
        configured: Boolean(target.url),
        enabled,
        connected: false,
        extensionInstalled,
        extensionPath,
        url: target.url,
        tokenPreview: maskTokenPreview(target.token),
        pid: target.runtime?.pid,
        workspaceFolders: target.runtime?.workspaceFolders || [],
        tools: [],
        error: err?.message || 'No se pudo conectar con el puente MCP de VS Code.'
      };
    }
  }

  public async callBridgeTool(
    toolName: string,
    args: Record<string, unknown> = {},
    overrides?: { url?: string; token?: string }
  ): Promise<any> {
    if (emergencyModeManager.isFrozen()) {
      throw new Error('Modo de Emergencia activo: la conexión MCP con VS Code está congelada.');
    }

    const target = this.resolveConnectionTarget(overrides);
    if (!target.url) {
      throw new Error(
        'VS Code MCP Bridge no está conectado. Abre VS Code con la extensión "Alpha VS Code Bridge" instalada y comprueba la conexión en Marketplace.'
      );
    }

    const client = this.getOrCreateClient(target.url, target.token);
    const result = await client.callTool(toolName, args);
    const parsed = parseToolJsonText(result);

    if (toolName === 'vscode_get_active_context') {
      if (Array.isArray(parsed?.workspaceFolders)) {
        this.lastKnownWorkspaceFolders = parsed.workspaceFolders.filter((x: unknown) => typeof x === 'string');
      }
      const nextOpen = this.normalizeIdeFileList([
        ...(Array.isArray(parsed?.openFiles) ? parsed.openFiles : []),
        ...(Array.isArray(parsed?.openTabs) ? parsed.openTabs.map((t: any) => t?.filePath) : []),
        ...(typeof parsed?.activeFile === 'string' ? [parsed.activeFile] : [])
      ]);
      if (nextOpen.length > 0) {
        this.lastKnownOpenFiles = nextOpen;
      }
      if (typeof parsed?.activeFile === 'string' && parsed.activeFile.trim()) {
        this.lastActiveFile = parsed.activeFile.trim();
      }
    }
    if (toolName === 'vscode_list_open_tabs' && Array.isArray(parsed?.openTabs)) {
      const nextOpen = this.normalizeIdeFileList(parsed.openTabs.map((t: any) => t?.filePath));
      if (nextOpen.length > 0) {
        this.lastKnownOpenFiles = nextOpen;
      }
    }

    if (result.isError) {
      const msg =
        (typeof parsed?.error === 'string' && parsed.error) ||
        (typeof parsed?.text === 'string' && parsed.text) ||
        `La herramienta MCP "${toolName}" devolvió un error.`;
      throw new Error(msg);
    }

    return parsed;
  }

  /**
   * Coordina el archivo `.alpha-data/ide-locks.json` para evitar pisar ediciones humanas activas.
   */
  public writeIdeLockEntry(workspaceRoot: string, filePath: string, owner: 'alpha' | 'human'): void {
    try {
      if (!workspaceRoot || !fs.existsSync(workspaceRoot)) return;
      const lockPath = path.join(workspaceRoot, IDE_LOCK_REL_PATH);
      fs.mkdirSync(path.dirname(lockPath), { recursive: true });
      let current: { locks: Record<string, { owner: string; updatedAt: string }> } = { locks: {} };
      if (fs.existsSync(lockPath)) {
        try {
          const parsed = JSON.parse(fs.readFileSync(lockPath, 'utf8'));
          if (parsed && typeof parsed.locks === 'object') {
            current = parsed;
          }
        } catch {}
      }
      current.locks[filePath] = {
        owner,
        updatedAt: new Date().toISOString()
      };
      fs.writeFileSync(lockPath, JSON.stringify(current, null, 2), 'utf8');
    } catch {
      // Fallo no bloqueante al escribir metadata de bloqueo
    }
  }
}

export const vscodeBridgeService = new VscodeBridgeService();
