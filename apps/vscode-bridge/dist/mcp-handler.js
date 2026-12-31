"use strict";
var __createBinding = (this && this.__createBinding) || (Object.create ? (function(o, m, k, k2) {
    if (k2 === undefined) k2 = k;
    var desc = Object.getOwnPropertyDescriptor(m, k);
    if (!desc || ("get" in desc ? !m.__esModule : desc.writable || desc.configurable)) {
      desc = { enumerable: true, get: function() { return m[k]; } };
    }
    Object.defineProperty(o, k2, desc);
}) : (function(o, m, k, k2) {
    if (k2 === undefined) k2 = k;
    o[k2] = m[k];
}));
var __setModuleDefault = (this && this.__setModuleDefault) || (Object.create ? (function(o, v) {
    Object.defineProperty(o, "default", { enumerable: true, value: v });
}) : function(o, v) {
    o["default"] = v;
});
var __importStar = (this && this.__importStar) || (function () {
    var ownKeys = function(o) {
        ownKeys = Object.getOwnPropertyNames || function (o) {
            var ar = [];
            for (var k in o) if (Object.prototype.hasOwnProperty.call(o, k)) ar[ar.length] = k;
            return ar;
        };
        return ownKeys(o);
    };
    return function (mod) {
        if (mod && mod.__esModule) return mod;
        var result = {};
        if (mod != null) for (var k = ownKeys(mod), i = 0; i < k.length; i++) if (k[i] !== "default") __createBinding(result, mod, k[i]);
        __setModuleDefault(result, mod);
        return result;
    };
})();
Object.defineProperty(exports, "__esModule", { value: true });
exports.VscodeMcpRouter = exports.VSCODE_MCP_TOOLS = void 0;
exports.resolveVscodeSafePath = resolveVscodeSafePath;
exports.applySurgicalTextPatches = applySurgicalTextPatches;
const fs = __importStar(require("fs"));
const path = __importStar(require("path"));
const BLOCKED_PROTECTED_SUBPATHS = [
    /(?:^|[\\/])core[\\/]persona-engine(?:[\\/]|$)/i,
    /(?:^|[\\/])core[\\/]security-os(?:[\\/]|$)/i
];
function isPathInsideBase(candidate, baseDir) {
    const normCand = process.platform === 'win32' ? candidate.toLowerCase() : candidate;
    const normBase = process.platform === 'win32' ? baseDir.toLowerCase() : baseDir;
    const cleanBase = normBase.replace(/[\\/]+$/, '');
    if (normCand === cleanBase)
        return true;
    return normCand.startsWith(cleanBase + path.sep);
}
function resolveCanonicalTarget(rawTarget) {
    const resolved = path.resolve(rawTarget);
    if (fs.existsSync(resolved)) {
        return fs.realpathSync(resolved);
    }
    const missingSegments = [];
    let cursor = resolved;
    while (!fs.existsSync(cursor)) {
        const parent = path.dirname(cursor);
        if (parent === cursor)
            break;
        missingSegments.unshift(path.basename(cursor));
        cursor = parent;
    }
    const canonicalAncestor = fs.existsSync(cursor) ? fs.realpathSync(cursor) : cursor;
    return path.join(canonicalAncestor, ...missingSegments);
}
function resolveVscodeSafePath(rawPath, workspaceFolders, operation, openFiles = []) {
    const cleanInput = String(rawPath || '').trim();
    if (!cleanInput) {
        throw new Error('Debes indicar la ruta del archivo o tener uno abierto en pantalla en VS Code.');
    }
    const canonicalRoots = (Array.isArray(workspaceFolders) ? workspaceFolders : [])
        .map((f) => {
        try {
            return fs.existsSync(f) ? fs.realpathSync(f) : path.resolve(f);
        }
        catch {
            return path.resolve(f);
        }
    })
        .filter(Boolean);
    const canonicalOpenFiles = (Array.isArray(openFiles) ? openFiles : [])
        .map((f) => {
        try {
            return resolveCanonicalTarget(f);
        }
        catch {
            return '';
        }
    })
        .filter(Boolean);
    if (canonicalRoots.length === 0 && canonicalOpenFiles.length === 0) {
        throw new Error('No hay ninguna carpeta ni archivo abierto actualmente en VS Code.');
    }
    let rawResolved;
    if (path.isAbsolute(cleanInput)) {
        rawResolved = cleanInput;
    }
    else {
        const cleanRel = cleanInput.replace(/^[/\\]+/, '');
        const matchingOpenByName = canonicalOpenFiles.find((openAbs) => {
            const normOpen = process.platform === 'win32' ? openAbs.toLowerCase() : openAbs;
            const baseOpen = path.basename(normOpen);
            const candCmp = process.platform === 'win32'
                ? cleanRel.replace(/\//g, path.sep).toLowerCase()
                : cleanRel.replace(/\//g, path.sep);
            return baseOpen === candCmp || normOpen.endsWith(path.sep + candCmp);
        });
        if (matchingOpenByName) {
            rawResolved = matchingOpenByName;
        }
        else if (canonicalRoots.length > 0) {
            rawResolved = path.resolve(canonicalRoots[0], cleanRel);
        }
        else {
            rawResolved = path.resolve(path.dirname(canonicalOpenFiles[0]), cleanRel);
        }
    }
    const canonicalPath = resolveCanonicalTarget(rawResolved);
    const matchingRoot = canonicalRoots.find((root) => isPathInsideBase(canonicalPath, root));
    const matchesOpenFile = canonicalOpenFiles.some((openAbs) => process.platform === 'win32'
        ? openAbs.toLowerCase() === canonicalPath.toLowerCase()
        : openAbs === canonicalPath);
    if (!matchingRoot && !matchesOpenFile) {
        throw new Error(`Ruta bloqueada: "${canonicalPath}" está fuera de las carpetas o archivos abiertos actualmente en VS Code.`);
    }
    const baseName = path.basename(canonicalPath);
    if (/^\.env(\..+)?$/i.test(baseName)) {
        if (!(operation === 'read' && baseName.toLowerCase() === '.env.example')) {
            throw new Error(`Acceso bloqueado por seguridad al archivo sensible "${baseName}".`);
        }
    }
    if (/(?:^|[\\/])\.git[\\/](config|credentials|hooks)(?:[\\/]|$)/i.test(canonicalPath)) {
        throw new Error('Acceso bloqueado por seguridad a archivos internos sensibles de Git.');
    }
    for (const rule of BLOCKED_PROTECTED_SUBPATHS) {
        if (rule.test(canonicalPath)) {
            throw new Error(`Modificación/acceso restringido por el núcleo inmutable de Alpha Genesis sobre "${canonicalPath}".`);
        }
    }
    return {
        canonicalPath,
        workspaceRoot: matchingRoot || path.dirname(canonicalPath),
        exists: fs.existsSync(canonicalPath)
    };
}
function applySurgicalTextPatches(originalText, opts) {
    const usesCrlf = originalText.includes('\r\n');
    const normSource = originalText.replace(/\r\n/g, '\n');
    if (Array.isArray(opts.edits) && opts.edits.length > 0) {
        let working = normSource;
        const summaryLines = [];
        for (let i = 0; i < opts.edits.length; i++) {
            const edit = opts.edits[i];
            if (!edit || typeof edit.newText !== 'string') {
                throw new Error(`El parche #${i + 1} debe incluir "newText" como string.`);
            }
            const normNew = edit.newText.replace(/\r\n/g, '\n');
            if (typeof edit.oldText === 'string' && edit.oldText.length > 0) {
                const normOld = edit.oldText.replace(/\r\n/g, '\n');
                const firstIdx = working.indexOf(normOld);
                if (firstIdx < 0) {
                    throw new Error(`No se encontró exactamente "oldText" del parche #${i + 1} en el archivo. Vuelve a leer el buffer con vscode_read_editor_buffer antes de editar.`);
                }
                const secondIdx = working.indexOf(normOld, firstIdx + Math.max(1, normOld.length));
                if (secondIdx >= 0) {
                    throw new Error(`"oldText" del parche #${i + 1} coincide varias veces en el archivo. Incluye más líneas de contexto para que sea único.`);
                }
                working = working.slice(0, firstIdx) + normNew + working.slice(firstIdx + normOld.length);
                const startLine = working.slice(0, firstIdx).split('\n').length;
                summaryLines.push(`[Parche #${i + 1} ~línea ${startLine}] -${normOld.split('\n').length} líneas / +${normNew.split('\n').length} líneas`);
            }
            else if (typeof edit.startLine === 'number' &&
                typeof edit.endLine === 'number' &&
                edit.startLine >= 1 &&
                edit.endLine >= edit.startLine) {
                const lines = working.split('\n');
                const startIdx = Math.min(lines.length, Math.max(0, Math.floor(edit.startLine) - 1));
                const endIdx = Math.min(lines.length, Math.max(startIdx + 1, Math.floor(edit.endLine)));
                const replacementLines = normNew.split('\n');
                lines.splice(startIdx, endIdx - startIdx, ...replacementLines);
                working = lines.join('\n');
                summaryLines.push(`[Parche #${i + 1} líneas ${edit.startLine}-${edit.endLine}] reemplazadas por ${replacementLines.length} líneas`);
            }
            else {
                throw new Error(`El parche #${i + 1} requiere "oldText" (no vacío) o un rango válido "startLine"/"endLine" (1-based).`);
            }
        }
        const updatedText = usesCrlf ? working.replace(/\n/g, '\r\n') : working;
        return {
            updatedText,
            appliedEdits: opts.edits.length,
            diffPreview: summaryLines.join('\n')
        };
    }
    if (typeof opts.newContent === 'string' && opts.replaceWholeFile === true) {
        const normNew = opts.newContent.replace(/\r\n/g, '\n');
        const updatedText = usesCrlf ? normNew.replace(/\n/g, '\r\n') : normNew;
        return {
            updatedText,
            appliedEdits: 1,
            diffPreview: `Reemplazo completo (${normNew.split('\n').length} líneas).`
        };
    }
    throw new Error('Para editar código existente debes pasar "edits" con parches quirúrgicos (oldText -> newText o startLine/endLine), o "newContent" con "replaceWholeFile: true" explícito.');
}
exports.VSCODE_MCP_TOOLS = [
    {
        name: 'vscode_get_active_context',
        description: 'Obtiene el archivo activo en VS Code, línea/columna del cursor, texto seleccionado, estado isDirty y fragmento visible de código.',
        inputSchema: {
            type: 'object',
            properties: {
                includeSnippet: {
                    type: 'boolean',
                    description: 'Si incluir fragmento numerado alrededor del cursor (por defecto true).'
                }
            }
        }
    },
    {
        name: 'vscode_list_open_tabs',
        description: 'Lista todas las pestañas abiertas en VS Code y si tienen cambios sin guardar.',
        inputSchema: {
            type: 'object',
            properties: {}
        }
    },
    {
        name: 'vscode_get_diagnostics',
        description: 'Lee errores y advertencias del panel Problems de VS Code (TypeScript, ESLint, C#, Python, etc.).',
        inputSchema: {
            type: 'object',
            properties: {
                filePath: { type: 'string', description: 'Opcional: filtrar a un archivo concreto.' },
                severity: { type: 'string', description: '"error", "warning" o "all" (por defecto "all").' },
                maxItems: { type: 'number', description: 'Máximo de diagnósticos a devolver (por defecto 40).' }
            }
        }
    },
    {
        name: 'vscode_read_editor_buffer',
        description: 'Lee el contenido real abierto en VS Code (incluidos cambios aún no guardados) con números de línea.',
        inputSchema: {
            type: 'object',
            properties: {
                filePath: {
                    type: 'string',
                    description: 'Ruta del archivo (relativa al workspace o absoluta). Si se omite, usa el archivo activo.'
                },
                startLine: { type: 'number', description: 'Línea inicial (1-based, por defecto 1).' },
                endLine: { type: 'number', description: 'Línea final (1-based, opcional).' }
            }
        }
    },
    {
        name: 'vscode_edit_code',
        description: 'Edita código directamente en vivo sobre el archivo abierto en pantalla en VS Code usando WorkspaceEdit (resalta los cambios en tiempo real, conserva Ctrl+Z y devuelve diagnósticos). No crea archivos separados salvo createIfMissing=true.',
        inputSchema: {
            type: 'object',
            properties: {
                filePath: {
                    type: 'string',
                    description: 'Ruta del archivo a modificar dentro del workspace de VS Code. Si se omite, edita directamente el archivo que el usuario tiene activo en pantalla.'
                },
                edits: {
                    type: 'array',
                    description: 'Lista de parches quirúrgicos { oldText, newText } o { startLine, endLine, newText }.'
                },
                newContent: { type: 'string', description: 'Contenido completo al crear archivo nuevo o replaceWholeFile=true.' },
                replaceWholeFile: { type: 'boolean', description: 'Solo si reemplazas un archivo completo de forma explícita.' },
                createIfMissing: { type: 'boolean', description: 'Permite crear un archivo nuevo si no existe todavía.' },
                saveAfterEdit: {
                    type: 'boolean',
                    description: 'Guardar el archivo tras aplicar el parche (por defecto true; false lo deja editado en vivo en VS Code sin tocar disco).'
                },
                previewOnly: { type: 'boolean', description: 'Solo abrir vista comparativa Diff sin aplicar aún al archivo.' },
                runTypecheck: {
                    type: 'boolean',
                    description: 'Ejecutar tsc --noEmit sobre el proyecto TypeScript más cercano tras guardar el parche (opcional; hereda alphaBridge.autoTypecheckAfterEdit si se omite).'
                }
            }
        }
    }
];
function wrapTextResult(data, isError = false) {
    return {
        content: [
            {
                type: 'text',
                text: JSON.stringify(data, null, 2)
            }
        ],
        structuredContent: data,
        ...(isError ? { isError: true } : {})
    };
}
/**
 * Router MCP JSON-RPC 2.0 independiente de la UI de VS Code (reutilizable y testeable offline).
 */
class VscodeMcpRouter {
    adapters;
    constructor(adapters) {
        this.adapters = adapters;
    }
    async handleJsonRpc(payload) {
        if (!payload || typeof payload !== 'object' || payload.jsonrpc !== '2.0') {
            return {
                jsonrpc: '2.0',
                id: payload?.id ?? null,
                error: { code: -32600, message: 'Petición JSON-RPC 2.0 inválida.' }
            };
        }
        const { id, method, params = {} } = payload;
        // Notificaciones sin id no devuelven cuerpo
        if (method === 'notifications/initialized' || id === undefined) {
            return null;
        }
        try {
            if (method === 'initialize') {
                return {
                    jsonrpc: '2.0',
                    id,
                    result: {
                        protocolVersion: '2024-11-05',
                        capabilities: {
                            tools: { listChanged: false }
                        },
                        serverInfo: {
                            name: 'alpha-vscode-mcp-bridge',
                            version: '0.1.0'
                        }
                    }
                };
            }
            if (method === 'tools/list') {
                return {
                    jsonrpc: '2.0',
                    id,
                    result: {
                        tools: exports.VSCODE_MCP_TOOLS
                    }
                };
            }
            if (method === 'tools/call') {
                const toolName = String(params?.name || '').trim();
                const args = (params?.arguments && typeof params.arguments === 'object' ? params.arguments : {});
                const result = await this.executeToolCall(toolName, args);
                return {
                    jsonrpc: '2.0',
                    id,
                    result
                };
            }
            return {
                jsonrpc: '2.0',
                id,
                error: { code: -32601, message: `Método MCP no soportado: ${String(method)}` }
            };
        }
        catch (err) {
            return {
                jsonrpc: '2.0',
                id,
                error: {
                    code: -32000,
                    message: err?.message || 'Error interno ejecutando método MCP en VS Code.'
                }
            };
        }
    }
    async resolveCurrentOpenFiles(folders) {
        const raw = new Set();
        if (typeof this.adapters.getOpenFiles === 'function') {
            for (const f of this.adapters.getOpenFiles() || []) {
                if (typeof f === 'string' && f.trim())
                    raw.add(f.trim());
            }
        }
        if (raw.size === 0) {
            try {
                const tabs = await this.adapters.listOpenTabs();
                for (const tab of tabs || []) {
                    if (typeof tab?.filePath === 'string' && tab.filePath.trim()) {
                        raw.add(tab.filePath.trim());
                    }
                }
            }
            catch { }
        }
        if (raw.size === 0 && folders.length === 0) {
            try {
                const ctx = await this.adapters.getActiveContext(false);
                if (ctx?.activeFile)
                    raw.add(ctx.activeFile);
            }
            catch { }
        }
        return Array.from(raw);
    }
    async executeToolCall(toolName, args) {
        const folders = this.adapters.getWorkspaceFolders();
        if (toolName === 'vscode_get_active_context') {
            const includeSnippet = args?.includeSnippet !== false;
            const ctx = await this.adapters.getActiveContext(includeSnippet);
            return wrapTextResult(ctx);
        }
        if (toolName === 'vscode_list_open_tabs') {
            const tabs = await this.adapters.listOpenTabs();
            return wrapTextResult({ openTabs: tabs, count: tabs.length });
        }
        if (toolName === 'vscode_get_diagnostics') {
            const openFiles = await this.resolveCurrentOpenFiles(folders);
            const severity = args?.severity === 'error' || args?.severity === 'warning' ? args.severity : 'all';
            const maxItems = typeof args?.maxItems === 'number' && Number.isFinite(args.maxItems)
                ? Math.max(1, Math.min(100, Math.round(args.maxItems)))
                : 40;
            let targetFilter;
            if (typeof args?.filePath === 'string' && args.filePath.trim()) {
                const checked = resolveVscodeSafePath(args.filePath.trim(), folders, 'read', openFiles);
                targetFilter = checked.canonicalPath;
            }
            const res = await this.adapters.getDiagnostics({
                filePath: targetFilter,
                severity,
                maxItems
            });
            return wrapTextResult(res);
        }
        if (toolName === 'vscode_read_editor_buffer') {
            const openFiles = await this.resolveCurrentOpenFiles(folders);
            let targetRaw = typeof args?.filePath === 'string' ? args.filePath.trim() : '';
            if (!targetRaw) {
                const ctx = await this.adapters.getActiveContext(false);
                targetRaw = ctx.activeFile || openFiles[0] || '';
            }
            const checked = resolveVscodeSafePath(targetRaw, folders, 'read', openFiles);
            const buf = await this.adapters.readBufferText(checked.canonicalPath);
            const lines = buf.text.replace(/\r\n/g, '\n').split('\n');
            const startLine = typeof args?.startLine === 'number' && args.startLine >= 1 ? Math.floor(args.startLine) : 1;
            const endLine = typeof args?.endLine === 'number' && args.endLine >= startLine
                ? Math.min(lines.length, Math.floor(args.endLine))
                : Math.min(lines.length, startLine + 249);
            const sliced = lines
                .slice(startLine - 1, endLine)
                .map((line, idx) => `${startLine + idx}: ${line}`)
                .join('\n');
            return wrapTextResult({
                filePath: checked.canonicalPath,
                fromOpenEditor: buf.fromOpenEditor,
                isDirty: buf.isDirty,
                languageId: buf.languageId,
                totalLines: lines.length,
                startLine,
                endLine,
                numberedContent: sliced.slice(0, 28000)
            });
        }
        if (toolName === 'vscode_edit_code') {
            try {
                const openFiles = await this.resolveCurrentOpenFiles(folders);
                let rawTarget = typeof args?.filePath === 'string' ? args.filePath.trim() : '';
                if (!rawTarget) {
                    const ctx = await this.adapters.getActiveContext(false);
                    rawTarget = ctx.activeFile || openFiles[0] || '';
                }
                const checked = resolveVscodeSafePath(rawTarget, folders, 'write', openFiles);
                const createIfMissing = Boolean(args?.createIfMissing);
                const saveAfterEdit = args?.saveAfterEdit !== false;
                const previewOnly = Boolean(args?.previewOnly);
                if (!checked.exists && !createIfMissing) {
                    throw new Error(`El archivo "${checked.canonicalPath}" no existe. Pasa createIfMissing=true si deseas crearlo.`);
                }
                let originalText = '';
                let updatedText = '';
                let diffPreview = '';
                let appliedEdits = 0;
                if (!checked.exists && createIfMissing) {
                    updatedText = typeof args?.newContent === 'string' ? args.newContent : '';
                    if (!updatedText) {
                        throw new Error('Debes indicar "newContent" al crear un archivo nuevo en VS Code.');
                    }
                    appliedEdits = 1;
                    diffPreview = `Archivo nuevo (${updatedText.replace(/\r\n/g, '\n').split('\n').length} líneas).`;
                }
                else {
                    const buf = await this.adapters.readBufferText(checked.canonicalPath);
                    originalText = buf.text;
                    const patched = applySurgicalTextPatches(originalText, {
                        edits: Array.isArray(args?.edits) ? args.edits : undefined,
                        newContent: typeof args?.newContent === 'string' ? args.newContent : undefined,
                        replaceWholeFile: Boolean(args?.replaceWholeFile)
                    });
                    updatedText = patched.updatedText;
                    diffPreview = patched.diffPreview;
                    appliedEdits = patched.appliedEdits;
                }
                const outcome = await this.adapters.applyBufferUpdate({
                    canonicalPath: checked.canonicalPath,
                    newContent: updatedText,
                    originalContent: originalText,
                    createIfMissing: !checked.exists && createIfMissing,
                    saveAfterEdit,
                    previewOnly
                });
                let typecheck;
                const explicitRunTypecheck = typeof args?.runTypecheck === 'boolean' ? args.runTypecheck : undefined;
                if (!previewOnly && outcome.applied && typeof this.adapters.runTypecheck === 'function') {
                    typecheck = await this.adapters.runTypecheck({
                        canonicalPath: checked.canonicalPath,
                        workspaceFolders: folders,
                        saveAfterEdit: outcome.saved || saveAfterEdit,
                        explicitlyRequested: explicitRunTypecheck
                    });
                }
                return wrapTextResult({
                    ok: true,
                    filePath: checked.canonicalPath,
                    applied: outcome.applied,
                    previewOpened: outcome.previewOpened,
                    saved: outcome.saved,
                    isDirty: outcome.isDirty,
                    changedStartLine: outcome.changedStartLine,
                    changedEndLine: outcome.changedEndLine,
                    appliedEdits,
                    diffPreview,
                    postEditDiagnosticsCount: outcome.diagnostics.length,
                    postEditDiagnostics: outcome.diagnostics.slice(0, 20),
                    ...(typecheck ? { typecheck } : {})
                });
            }
            catch (err) {
                return wrapTextResult({
                    ok: false,
                    error: err?.message || 'Error aplicando edición en VS Code.'
                }, true);
            }
        }
        return wrapTextResult({ ok: false, error: `Herramienta MCP desconocida: ${toolName}` }, true);
    }
}
exports.VscodeMcpRouter = VscodeMcpRouter;
