import * as crypto from 'crypto';
import * as fs from 'fs';
import * as http from 'http';
import * as os from 'os';
import * as path from 'path';
import * as vscode from 'vscode';
import {
  IVscodeBridgeAdapters,
  IVscodeContextData,
  IVscodeDiagnosticEntry,
  VscodeMcpRouter
} from './mcp-handler';
import { executeSafeTscTypecheck } from './tsc-runner';

const MAX_BODY_BYTES = 2 * 1024 * 1024;
const PREVIEW_SCHEME = 'alpha-vscode-preview';

let server: http.Server | null = null;
let statusBarItem: vscode.StatusBarItem | null = null;
let activePort = 0;
let sessionToken = '';
let bridgePaused = false;
const previewDocs = new Map<string, string>();
let liveHighlightDecoration: vscode.TextEditorDecorationType | null = null;
let liveHighlightClearTimer: NodeJS.Timeout | null = null;

function highlightEditedLinesInEditor(
  editor: vscode.TextEditor,
  startLineZeroBased: number,
  endLineZeroBased: number
): void {
  try {
    if (!liveHighlightDecoration) {
      liveHighlightDecoration = vscode.window.createTextEditorDecorationType({
        backgroundColor: 'rgba(34, 211, 238, 0.14)',
        border: '1px solid rgba(34, 211, 238, 0.4)',
        isWholeLine: true,
        overviewRulerColor: '#22d3ee'
      });
    }
    const maxLine = Math.max(0, editor.document.lineCount - 1);
    const safeStart = Math.max(0, Math.min(maxLine, startLineZeroBased));
    const safeEnd = Math.max(safeStart, Math.min(maxLine, endLineZeroBased));
    const range = new vscode.Range(
      editor.document.lineAt(safeStart).range.start,
      editor.document.lineAt(safeEnd).range.end
    );
    editor.revealRange(range, vscode.TextEditorRevealType.InCenterIfOutsideViewport);
    editor.setDecorations(liveHighlightDecoration, [range]);

    if (liveHighlightClearTimer) {
      clearTimeout(liveHighlightClearTimer);
    }
    liveHighlightClearTimer = setTimeout(() => {
      try {
        if (liveHighlightDecoration) {
          editor.setDecorations(liveHighlightDecoration, []);
        }
      } catch {}
    }, 4500);
  } catch {}
}

function getRuntimeFilePaths(): string[] {
  const paths: string[] = [];
  if (process.env.LOCALAPPDATA) {
    paths.push(path.join(process.env.LOCALAPPDATA, 'AlphaGenesis', 'vscode-mcp-runtime.json'));
  } else {
    paths.push(path.join(os.homedir(), '.alpha-genesis', 'vscode-mcp-runtime.json'));
  }
  return paths;
}

function getWorkspaceFoldersList(): string[] {
  const folders = vscode.workspace.workspaceFolders;
  if (!folders || folders.length === 0) return [];
  return folders.map((f) => f.uri.fsPath).filter(Boolean);
}

function collectOpenFilePaths(): string[] {
  const seen = new Set<string>();
  const out: string[] = [];
  const pushUri = (uri: vscode.Uri | undefined) => {
    if (!uri || uri.scheme !== 'file' || !uri.fsPath) return;
    const resolved = path.resolve(uri.fsPath);
    const key = process.platform === 'win32' ? resolved.toLowerCase() : resolved;
    if (!seen.has(key)) {
      seen.add(key);
      out.push(resolved);
    }
  };

  pushUri(vscode.window.activeTextEditor?.document?.uri);
  for (const ed of vscode.window.visibleTextEditors || []) {
    pushUri(ed?.document?.uri);
  }
  for (const group of vscode.window.tabGroups?.all || []) {
    for (const tab of group.tabs || []) {
      const input = tab?.input as { uri?: vscode.Uri } | undefined;
      pushUri(input?.uri);
    }
  }
  for (const doc of vscode.workspace.textDocuments || []) {
    pushUri(doc?.uri);
  }
  return out;
}

let runtimeSyncTimer: NodeJS.Timeout | null = null;
function scheduleRuntimeDescriptorSync(): void {
  if (runtimeSyncTimer) clearTimeout(runtimeSyncTimer);
  runtimeSyncTimer = setTimeout(() => {
    runtimeSyncTimer = null;
    writeRuntimeDescriptor();
  }, 120);
}

function writeRuntimeDescriptor(): void {
  if (!server || !activePort || bridgePaused) return;
  const openFiles = collectOpenFilePaths();
  const payload = {
    protocol: 'mcp-http-2024-11-05',
    host: '127.0.0.1',
    port: activePort,
    url: `http://127.0.0.1:${activePort}/mcp`,
    token: sessionToken,
    pid: process.pid,
    workspaceFolders: getWorkspaceFoldersList(),
    openFiles,
    activeFile: vscode.window.activeTextEditor?.document?.uri?.fsPath || openFiles[0] || '',
    startedAt: new Date().toISOString(),
    updatedAt: new Date().toISOString()
  };

  for (const filePath of getRuntimeFilePaths()) {
    try {
      fs.mkdirSync(path.dirname(filePath), { recursive: true });
      fs.writeFileSync(filePath, JSON.stringify(payload, null, 2), { encoding: 'utf8', mode: 0o600 });
    } catch {
      // Ignorar fallos no bloqueantes de escritura de runtime
    }
  }
}

function removeOwnRuntimeDescriptor(): void {
  for (const filePath of getRuntimeFilePaths()) {
    try {
      if (!fs.existsSync(filePath)) continue;
      const parsed = JSON.parse(fs.readFileSync(filePath, 'utf8'));
      if (parsed?.pid === process.pid) {
        fs.unlinkSync(filePath);
      }
    } catch {}
  }
}

function isTimingSafeBearerMatch(authHeader: string | undefined, expectedToken: string): boolean {
  if (!authHeader || !expectedToken) return false;
  const match = /^Bearer\s+(.+)$/i.exec(authHeader.trim());
  if (!match) return false;
  const providedBuf = Buffer.from(match[1].trim(), 'utf8');
  const expectedBuf = Buffer.from(expectedToken, 'utf8');
  if (providedBuf.length !== expectedBuf.length) return false;
  return crypto.timingSafeEqual(providedBuf, expectedBuf);
}

function isAllowedLoopbackHost(hostHeader: string | undefined): boolean {
  if (!hostHeader) return true;
  const hostOnly = hostHeader.split(':')[0].toLowerCase().trim();
  return hostOnly === '127.0.0.1' || hostOnly === 'localhost' || hostOnly === '[::1]';
}

function mapSeverity(sev: vscode.DiagnosticSeverity): IVscodeDiagnosticEntry['severity'] {
  if (sev === vscode.DiagnosticSeverity.Error) return 'error';
  if (sev === vscode.DiagnosticSeverity.Warning) return 'warning';
  if (sev === vscode.DiagnosticSeverity.Information) return 'info';
  return 'hint';
}

function collectDiagnosticsForPath(
  filePathFilter: string | undefined,
  severityFilter: 'error' | 'warning' | 'all',
  maxItems: number
): { items: IVscodeDiagnosticEntry[]; totalCount: number } {
  const allTuples = vscode.languages.getDiagnostics();
  const entries: IVscodeDiagnosticEntry[] = [];

  for (const [uri, list] of allTuples) {
    if (uri.scheme !== 'file') continue;
    const normUri = path.resolve(uri.fsPath);
    if (filePathFilter) {
      const normFilter = path.resolve(filePathFilter);
      const eq =
        process.platform === 'win32'
          ? normUri.toLowerCase() === normFilter.toLowerCase()
          : normUri === normFilter;
      if (!eq) continue;
    }

    for (const d of list) {
      const mapped = mapSeverity(d.severity);
      if (severityFilter === 'error' && mapped !== 'error') continue;
      if (severityFilter === 'warning' && mapped !== 'error' && mapped !== 'warning') continue;
      entries.push({
        filePath: normUri,
        line: d.range.start.line + 1,
        column: d.range.start.character + 1,
        severity: mapped,
        source: d.source,
        message: d.message
      });
    }
  }

  const orderWeight: Record<string, number> = { error: 0, warning: 1, info: 2, hint: 3 };
  entries.sort((a, b) => (orderWeight[a.severity] ?? 9) - (orderWeight[b.severity] ?? 9));
  return {
    totalCount: entries.length,
    items: entries.slice(0, maxItems)
  };
}

function collectOpenTabs(): IVscodeContextData['openTabs'] {
  const tabs: IVscodeContextData['openTabs'] = [];
  for (const group of vscode.window.tabGroups.all) {
    for (const tab of group.tabs) {
      const input = tab.input as { uri?: vscode.Uri } | undefined;
      if (input?.uri && input.uri.scheme === 'file') {
        tabs.push({
          filePath: input.uri.fsPath,
          label: tab.label,
          isActive: Boolean(tab.isActive && group.isActive),
          isDirty: Boolean(tab.isDirty)
        });
      }
    }
  }
  return tabs;
}

function createMinimalWorkspaceEdit(
  doc: vscode.TextDocument,
  newContent: string
): { edit: vscode.WorkspaceEdit; changedStartLine: number; changedEndLine: number } {
  const currentText = doc.getText();
  const edit = new vscode.WorkspaceEdit();

  if (currentText === newContent) {
    return { edit, changedStartLine: 0, changedEndLine: 0 };
  }

  const eol = currentText.includes('\r\n') ? '\r\n' : '\n';
  const curLines = currentText.replace(/\r\n/g, '\n').split('\n');
  const nextLines = newContent.replace(/\r\n/g, '\n').split('\n');

  let prefix = 0;
  while (
    prefix < curLines.length &&
    prefix < nextLines.length &&
    curLines[prefix] === nextLines[prefix]
  ) {
    prefix++;
  }

  let curSuffix = curLines.length - 1;
  let nextSuffix = nextLines.length - 1;
  while (
    curSuffix >= prefix &&
    nextSuffix >= prefix &&
    curLines[curSuffix] === nextLines[nextSuffix]
  ) {
    curSuffix--;
    nextSuffix--;
  }

  // Inserción pura de líneas sin reemplazar líneas posteriores existentes
  if (curSuffix < prefix && nextSuffix >= prefix && prefix < doc.lineCount) {
    const insertPos = doc.lineAt(prefix).range.start;
    const insertedSlice = `${nextLines.slice(prefix, nextSuffix + 1).join(eol)}${eol}`;
    edit.insert(doc.uri, insertPos, insertedSlice);
    return { edit, changedStartLine: prefix, changedEndLine: nextSuffix };
  }

  if (prefix < doc.lineCount && curSuffix >= prefix && curSuffix < doc.lineCount) {
    const startPos = doc.lineAt(prefix).range.start;
    const endPos = doc.lineAt(curSuffix).range.end;
    const replacementSlice = nextLines.slice(prefix, nextSuffix + 1).join(eol);
    edit.replace(doc.uri, new vscode.Range(startPos, endPos), replacementSlice);
    return { edit, changedStartLine: prefix, changedEndLine: Math.max(prefix, nextSuffix) };
  }

  const fullLastLine = Math.max(0, doc.lineCount - 1);
  const fullRange = new vscode.Range(
    doc.lineAt(0).range.start,
    doc.lineAt(fullLastLine).range.end
  );
  edit.replace(doc.uri, fullRange, newContent);
  return { edit, changedStartLine: 0, changedEndLine: Math.max(0, nextLines.length - 1) };
}

function buildAdapters(): IVscodeBridgeAdapters {
  return {
    getWorkspaceFolders: () => getWorkspaceFoldersList(),
    getOpenFiles: () => collectOpenFilePaths(),

    getActiveContext: async (includeSnippet: boolean): Promise<IVscodeContextData> => {
      const workspaceFolders = getWorkspaceFoldersList();
      const openFiles = collectOpenFilePaths();
      const editor = vscode.window.activeTextEditor;
      const openTabs = collectOpenTabs();

      if (!editor || editor.document.uri.scheme !== 'file') {
        return { workspaceFolders, openFiles, activeFile: openFiles[0], openTabs };
      }

      const doc = editor.document;
      const activeFile = doc.uri.fsPath;
      let relativeActiveFile = activeFile;
      for (const root of workspaceFolders) {
        if (activeFile.toLowerCase().startsWith(root.toLowerCase())) {
          relativeActiveFile = path.relative(root, activeFile);
          break;
        }
      }

      const sel = editor.selection;
      const selectedText = sel.isEmpty ? '' : doc.getText(sel);
      const cursorLine = sel.active.line + 1;
      const cursorColumn = sel.active.character + 1;

      let snippetAroundCursor: string | undefined;
      if (includeSnippet) {
        const start = Math.max(0, sel.active.line - 50);
        const end = Math.min(doc.lineCount - 1, sel.active.line + 50);
        const numbered: string[] = [];
        for (let ln = start; ln <= end; ln++) {
          const prefix = ln === sel.active.line ? '>' : ' ';
          numbered.push(`${prefix} ${ln + 1}: ${doc.lineAt(ln).text}`);
        }
        snippetAroundCursor = numbered.join('\n').slice(0, 14000);
      }

      return {
        workspaceFolders,
        openFiles,
        activeFile,
        relativeActiveFile,
        languageId: doc.languageId,
        lineCount: doc.lineCount,
        isDirty: doc.isDirty,
        cursorLine,
        cursorColumn,
        selection: {
          startLine: sel.start.line + 1,
          startColumn: sel.start.character + 1,
          endLine: sel.end.line + 1,
          endColumn: sel.end.character + 1,
          text: selectedText.slice(0, 6000)
        },
        snippetAroundCursor,
        openTabs
      };
    },

    listOpenTabs: async () => collectOpenTabs(),

    getDiagnostics: async ({ filePath, severity = 'all', maxItems }) => {
      return collectDiagnosticsForPath(filePath, severity, maxItems);
    },

    readBufferText: async (canonicalPath: string) => {
      const openDoc = vscode.workspace.textDocuments.find((doc) => {
        if (doc.uri.scheme !== 'file') return false;
        const normDoc = path.resolve(doc.uri.fsPath);
        return process.platform === 'win32'
          ? normDoc.toLowerCase() === canonicalPath.toLowerCase()
          : normDoc === canonicalPath;
      });

      if (openDoc) {
        return {
          text: openDoc.getText(),
          fromOpenEditor: true,
          isDirty: openDoc.isDirty,
          languageId: openDoc.languageId
        };
      }

      const diskText = fs.readFileSync(canonicalPath, 'utf8');
      return {
        text: diskText,
        fromOpenEditor: false,
        isDirty: false
      };
    },

    applyBufferUpdate: async ({
      canonicalPath,
      newContent,
      createIfMissing,
      saveAfterEdit,
      previewOnly
    }) => {
      const fileUri = vscode.Uri.file(canonicalPath);

      if (previewOnly) {
        const previewUri = vscode.Uri.from({
          scheme: PREVIEW_SCHEME,
          path: canonicalPath,
          query: String(Date.now())
        });
        previewDocs.set(previewUri.toString(), newContent);
        await vscode.commands.executeCommand(
          'vscode.diff',
          fileUri,
          previewUri,
          `Alpha Preview: ${path.basename(canonicalPath)}`
        );
        const diag = collectDiagnosticsForPath(canonicalPath, 'all', 20);
        return {
          applied: false,
          previewOpened: true,
          saved: false,
          isDirty: false,
          diagnostics: diag.items
        };
      }

      if (createIfMissing && !fs.existsSync(canonicalPath)) {
        fs.mkdirSync(path.dirname(canonicalPath), { recursive: true });
        await vscode.workspace.fs.writeFile(fileUri, Buffer.from(newContent, 'utf8'));
        const newDoc = await vscode.workspace.openTextDocument(fileUri);
        await vscode.window.showTextDocument(newDoc, { preview: false });
        await new Promise((r) => setTimeout(r, 250));
        const diag = collectDiagnosticsForPath(canonicalPath, 'all', 20);
        return {
          applied: true,
          previewOpened: false,
          saved: true,
          isDirty: newDoc.isDirty,
          diagnostics: diag.items
        };
      }

      const doc = await vscode.workspace.openTextDocument(fileUri);
      const { edit, changedStartLine, changedEndLine } = createMinimalWorkspaceEdit(doc, newContent);
      const applied = await vscode.workspace.applyEdit(edit);
      if (!applied) {
        throw new Error('VS Code rechazó WorkspaceEdit (revisa si el archivo está en solo lectura).');
      }

      try {
        const shownEditor = await vscode.window.showTextDocument(doc, {
          preview: false,
          preserveFocus: true
        });
        highlightEditedLinesInEditor(shownEditor, changedStartLine, changedEndLine);
      } catch {}

      let saved = false;
      if (saveAfterEdit) {
        saved = await doc.save();
      }

      await new Promise((r) => setTimeout(r, 280));
      const diag = collectDiagnosticsForPath(canonicalPath, 'all', 20);
      return {
        applied: true,
        previewOpened: false,
        saved,
        isDirty: doc.isDirty,
        changedStartLine: changedStartLine + 1,
        changedEndLine: changedEndLine + 1,
        diagnostics: diag.items
      };
    },

    runTypecheck: async ({ canonicalPath, workspaceFolders, saveAfterEdit, explicitlyRequested }) => {
      const settingEnabled = vscode.workspace
        .getConfiguration('alphaBridge')
        .get<boolean>('autoTypecheckAfterEdit', false);
      return await executeSafeTscTypecheck({
        canonicalPath,
        workspaceFolders,
        saveAfterEdit,
        explicitlyRequested,
        settingEnabled
      });
    }
  };
}

function updateStatusBar(): void {
  if (!statusBarItem) return;
  if (bridgePaused) {
    statusBarItem.text = '$(circle-slash) Alpha MCP (Pausado)';
    statusBarItem.tooltip = 'Puente MCP de Alpha Genesis pausado. Haz clic para reactivar.';
  } else if (activePort > 0) {
    statusBarItem.text = `$(plug) Alpha MCP :${activePort}`;
    statusBarItem.tooltip = `Alpha Genesis MCP activo en http://127.0.0.1:${activePort}/mcp (autenticado)`;
  } else {
    statusBarItem.text = '$(warning) Alpha MCP';
    statusBarItem.tooltip = 'Alpha MCP sin puerto asignado';
  }
  statusBarItem.show();
}

async function startHttpServer(): Promise<void> {
  if (server || bridgePaused) return;
  if (!sessionToken) {
    sessionToken = crypto.randomBytes(32).toString('hex');
  }

  const router = new VscodeMcpRouter(buildAdapters());
  const config = vscode.workspace.getConfiguration('alphaBridge');
  const preferredPort = Number(config.get<number>('port', 47910) || 47910);

  const createSrv = () =>
    http.createServer((req, res) => {
      if (!isAllowedLoopbackHost(req.headers.host)) {
        res.writeHead(403, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ error: 'Host no autorizado' }));
        return;
      }

      if (req.method !== 'POST' || !req.url || !req.url.startsWith('/mcp')) {
        res.writeHead(404, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ error: 'Endpoint MCP no encontrado. Usa POST /mcp.' }));
        return;
      }

      if (!isTimingSafeBearerMatch(req.headers.authorization, sessionToken)) {
        res.writeHead(401, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ error: 'Token MCP no válido o ausente.' }));
        return;
      }

      const chunks: Buffer[] = [];
      let totalSize = 0;
      let aborted = false;

      req.on('data', (chunk: Buffer) => {
        totalSize += chunk.length;
        if (totalSize > MAX_BODY_BYTES) {
          aborted = true;
          res.writeHead(413, { 'Content-Type': 'application/json' });
          res.end(JSON.stringify({ error: 'Cuerpo MCP demasiado grande.' }));
          req.destroy();
          return;
        }
        chunks.push(chunk);
      });

      req.on('end', async () => {
        if (aborted) return;
        try {
          const bodyText = Buffer.concat(chunks).toString('utf8');
          const parsed = JSON.parse(bodyText);
          const rpcResult = await router.handleJsonRpc(parsed);
          if (rpcResult === null) {
            res.writeHead(202);
            res.end();
            return;
          }
          const out = JSON.stringify(rpcResult);
          res.writeHead(200, { 'Content-Type': 'application/json' });
          res.end(out);
          writeRuntimeDescriptor();
        } catch (err: any) {
          res.writeHead(400, { 'Content-Type': 'application/json' });
          res.end(
            JSON.stringify({
              jsonrpc: '2.0',
              id: null,
              error: { code: -32700, message: err?.message || 'JSON inválido' }
            })
          );
        }
      });
    });

  const bindPort = (portToTry: number) =>
    new Promise<number>((resolve, reject) => {
      const srv = createSrv();
      srv.once('error', (err) => reject(err));
      srv.listen(portToTry, '127.0.0.1', () => {
        const addr = srv.address();
        server = srv;
        resolve(typeof addr === 'object' && addr ? addr.port : portToTry);
      });
    });

  try {
    activePort = await bindPort(preferredPort);
  } catch {
    activePort = await bindPort(0);
  }

  writeRuntimeDescriptor();
  updateStatusBar();
}

function stopHttpServer(): void {
  if (server) {
    try {
      server.close();
    } catch {}
    server = null;
  }
  activePort = 0;
  removeOwnRuntimeDescriptor();
  updateStatusBar();
}

export async function activate(context: vscode.ExtensionContext): Promise<void> {
  const providerDisp = vscode.workspace.registerTextDocumentContentProvider(PREVIEW_SCHEME, {
    provideTextDocumentContent(uri) {
      return previewDocs.get(uri.toString()) || '';
    }
  });
  context.subscriptions.push(providerDisp);

  statusBarItem = vscode.window.createStatusBarItem(vscode.StatusBarAlignment.Right, 95);
  statusBarItem.command = 'alphaBridge.showMenu';
  context.subscriptions.push(statusBarItem);

  context.subscriptions.push(
    vscode.workspace.onDidChangeWorkspaceFolders(() => writeRuntimeDescriptor()),
    vscode.window.onDidChangeActiveTextEditor(() => writeRuntimeDescriptor()),
    vscode.window.onDidChangeVisibleTextEditors(() => scheduleRuntimeDescriptorSync()),
    vscode.workspace.onDidOpenTextDocument(() => scheduleRuntimeDescriptorSync()),
    vscode.workspace.onDidCloseTextDocument(() => scheduleRuntimeDescriptorSync())
  );

  context.subscriptions.push(
    vscode.commands.registerCommand('alphaBridge.showMenu', async () => {
      const picked = await vscode.window.showQuickPick(
        [
          {
            label: bridgePaused ? '$(play) Reanudar puente MCP' : '$(debug-pause) Pausar puente MCP',
            action: 'toggle'
          },
          {
            label: '$(key) Rotar token de sesión MCP',
            action: 'rotate'
          },
          {
            label: '$(info) Ver URL local de conexión',
            action: 'info'
          }
        ],
        {
          placeHolder:
            activePort > 0
              ? `Alpha Genesis MCP activo en http://127.0.0.1:${activePort}/mcp`
              : 'Alpha Genesis MCP Bridge'
        }
      );

      if (!picked) return;
      if (picked.action === 'toggle') {
        await vscode.commands.executeCommand('alphaBridge.toggle');
      } else if (picked.action === 'rotate') {
        await vscode.commands.executeCommand('alphaBridge.rotateToken');
      } else if (picked.action === 'info') {
        vscode.window.showInformationMessage(
          activePort > 0
            ? `Alpha MCP Bridge escuchando en http://127.0.0.1:${activePort}/mcp (emparejado automáticamente con Alpha Desktop).`
            : 'Alpha MCP Bridge está pausado.'
        );
      }
    }),

    vscode.commands.registerCommand('alphaBridge.toggle', async () => {
      bridgePaused = !bridgePaused;
      if (bridgePaused) {
        stopHttpServer();
        vscode.window.showInformationMessage('Alpha MCP Bridge pausado.');
      } else {
        await startHttpServer();
        vscode.window.showInformationMessage(`Alpha MCP Bridge activo en 127.0.0.1:${activePort}.`);
      }
    }),

    vscode.commands.registerCommand('alphaBridge.rotateToken', async () => {
      sessionToken = crypto.randomBytes(32).toString('hex');
      writeRuntimeDescriptor();
      vscode.window.showInformationMessage('Token de sesión MCP rotado correctamente.');
    })
  );

  const autoStart = vscode.workspace.getConfiguration('alphaBridge').get<boolean>('autoStart', true);
  if (autoStart) {
    await startHttpServer();
  } else {
    bridgePaused = true;
    updateStatusBar();
  }
}

export function deactivate(): void {
  stopHttpServer();
}
