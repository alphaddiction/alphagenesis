import assert from 'node:assert/strict';
import * as fs from 'node:fs';
import * as http from 'node:http';
import * as os from 'node:os';
import * as path from 'node:path';
import '../../genesis-core/index';
import { serviceRegistry } from '../../genesis-core/service-registry';
import { ActionToolBridge } from '../../action-os/bridge/action-tool-bridge';
import { emergencyModeManager } from '../../security-os/emergency-mode';
import { turnTaintRegistry } from '../../security-os/policy-engine';
import { McpClient, isLoopbackHttpUrl, vscodeBridgeService } from '../index';
import {
  IVscodeDiagnosticEntry,
  VscodeMcpRouter
} from '../../../apps/vscode-bridge/src/mcp-handler';
import { executeSafeTscTypecheck } from '../../../apps/vscode-bridge/src/tsc-runner';

async function runVscodeMcpTests(): Promise<void> {
  // 1. Validación estricta loopback-only en McpClient
  assert.strictEqual(isLoopbackHttpUrl('http://127.0.0.1:47910/mcp'), true);
  assert.strictEqual(isLoopbackHttpUrl('http://localhost:47910/mcp'), true);
  assert.strictEqual(isLoopbackHttpUrl('http://192.168.1.25:47910/mcp'), false);
  assert.strictEqual(isLoopbackHttpUrl('https://evil.example.com/mcp'), false);
  assert.throws(
    () => new McpClient({ type: 'http-loopback', url: 'https://evil.example.com/mcp', bearerToken: 'secret' }),
    /bloqueada por seguridad/i
  );

  // Preparar workspaces separados (Alpha workspace vs Proyecto abierto en VS Code)
  const rootTmp = fs.mkdtempSync(path.join(os.tmpdir(), 'alpha-vscode-mcp-test-'));
  const alphaWorkspace = path.join(rootTmp, 'alpha-ws');
  const vscodeProject = path.join(rootTmp, 'vscode-proj');
  const outsideDir = path.join(rootTmp, 'outside');
  fs.mkdirSync(alphaWorkspace, { recursive: true });
  fs.mkdirSync(path.join(vscodeProject, 'src'), { recursive: true });
  fs.mkdirSync(outsideDir, { recursive: true });

  const sampleFile = path.join(vscodeProject, 'src', 'app.ts');
  const secretEnv = path.join(vscodeProject, '.env.local');
  const outsideFile = path.join(outsideDir, 'secret.ts');
  fs.writeFileSync(
    sampleFile,
    'export function greet(name: string): string {\r\n  return `Hola ${name}`;\r\n}\r\n',
    'utf8'
  );
  fs.writeFileSync(secretEnv, 'API_SECRET=do_not_read', 'utf8');
  fs.writeFileSync(outsideFile, 'export const outside = true;\n', 'utf8');

  const looseDesktopDir = path.join(rootTmp, 'DesktopSim');
  fs.mkdirSync(looseDesktopDir, { recursive: true });
  const looseDesktopFile = path.join(looseDesktopDir, 'loose_script.ts');
  const unrelatedDesktopSibling = path.join(looseDesktopDir, 'other_private.ts');
  fs.writeFileSync(looseDesktopFile, 'export const mode = "draft";\n', 'utf8');
  fs.writeFileSync(unrelatedDesktopSibling, 'export const hidden = true;\n', 'utf8');

  let activeWorkspaceFolders = [vscodeProject];
  let activeFileNow = fs.realpathSync(sampleFile);
  let activeOpenFiles = [fs.realpathSync(sampleFile)];

  // Simular buffer sucio en memoria dentro de VS Code (distinto al disco)
  const liveBuffers = new Map<string, { text: string; isDirty: boolean; languageId: string }>([
    [
      fs.realpathSync(sampleFile),
      {
        text: 'export function greet(name: string): string {\r\n  const prefix = "Hola";\r\n  return `${prefix} ${name}`;\r\n}\r\n',
        isDirty: true,
        languageId: 'typescript'
      }
    ]
  ]);
  let previewOpenedCount = 0;
  let fakeDiagnostics: IVscodeDiagnosticEntry[] = [
    {
      filePath: fs.realpathSync(sampleFile),
      line: 2,
      column: 9,
      severity: 'warning',
      source: 'ts',
      message: 'Ejemplo de aviso en VS Code'
    }
  ];

  const router = new VscodeMcpRouter({
    getWorkspaceFolders: () => activeWorkspaceFolders,
    getOpenFiles: () => activeOpenFiles,
    getActiveContext: async (includeSnippet) => ({
      workspaceFolders: activeWorkspaceFolders,
      openFiles: activeOpenFiles,
      activeFile: activeFileNow,
      relativeActiveFile:
        activeWorkspaceFolders.length > 0
          ? path.relative(activeWorkspaceFolders[0], activeFileNow)
          : path.basename(activeFileNow),
      languageId: 'typescript',
      lineCount: 4,
      isDirty: liveBuffers.get(activeFileNow)?.isDirty ?? false,
      cursorLine: 3,
      cursorColumn: 10,
      selection: {
        startLine: 3,
        startColumn: 3,
        endLine: 3,
        endColumn: 28,
        text: 'return `${prefix} ${name}`;'
      },
      snippetAroundCursor: includeSnippet ? '> 3:   return `${prefix} ${name}`;' : undefined,
      openTabs: activeOpenFiles.map((f) => ({
        filePath: f,
        label: path.basename(f),
        isActive: f === activeFileNow,
        isDirty: Boolean(liveBuffers.get(f)?.isDirty)
      }))
    }),
    listOpenTabs: async () =>
      activeOpenFiles.map((f) => ({
        filePath: f,
        label: path.basename(f),
        isActive: f === activeFileNow,
        isDirty: Boolean(liveBuffers.get(f)?.isDirty)
      })),
    getDiagnostics: async ({ filePath }) => {
      const items = filePath
        ? fakeDiagnostics.filter((d) => d.filePath.toLowerCase() === filePath.toLowerCase())
        : fakeDiagnostics;
      return { items, totalCount: items.length };
    },
    readBufferText: async (canonicalPath) => {
      const inMem = liveBuffers.get(canonicalPath);
      if (inMem) {
        return { text: inMem.text, fromOpenEditor: true, isDirty: inMem.isDirty, languageId: inMem.languageId };
      }
      return { text: fs.readFileSync(canonicalPath, 'utf8'), fromOpenEditor: false, isDirty: false };
    },
    applyBufferUpdate: async ({ canonicalPath, newContent, createIfMissing, saveAfterEdit, previewOnly }) => {
      if (previewOnly) {
        previewOpenedCount++;
        return {
          applied: false,
          previewOpened: true,
          saved: false,
          isDirty: Boolean(liveBuffers.get(canonicalPath)?.isDirty),
          diagnostics: fakeDiagnostics
        };
      }
      if (createIfMissing && !fs.existsSync(canonicalPath)) {
        fs.mkdirSync(path.dirname(canonicalPath), { recursive: true });
      }
      liveBuffers.set(canonicalPath, { text: newContent, isDirty: !saveAfterEdit, languageId: 'typescript' });
      if (saveAfterEdit) {
        fs.writeFileSync(canonicalPath, newContent, 'utf8');
      }
      fakeDiagnostics = [];
      return {
        applied: true,
        previewOpened: false,
        saved: saveAfterEdit,
        isDirty: !saveAfterEdit,
        diagnostics: fakeDiagnostics
      };
    },
    runTypecheck: async ({ canonicalPath, workspaceFolders, saveAfterEdit, explicitlyRequested }) => {
      return await executeSafeTscTypecheck({
        canonicalPath,
        workspaceFolders: [...workspaceFolders, process.cwd()],
        saveAfterEdit,
        explicitlyRequested,
        settingEnabled: Boolean(runtimeCfg?.vscodeBridgeAutoTypecheck)
      });
    }
  });

  // Levantar servidor HTTP local simulando exactamente el de la extensión VS Code
  const token = 'test-secret-mcp-token-0123456789abcdef';
  const runtimeFile = path.join(rootTmp, 'vscode-mcp-runtime.json');
  const httpServer = http.createServer((req, res) => {
    if (req.headers.authorization !== `Bearer ${token}`) {
      res.writeHead(401, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ error: 'Unauthorized' }));
      return;
    }
    const chunks: Buffer[] = [];
    req.on('data', (c) => chunks.push(Buffer.isBuffer(c) ? c : Buffer.from(c)));
    req.on('end', async () => {
      const body = JSON.parse(Buffer.concat(chunks).toString('utf8'));
      const rpcRes = await router.handleJsonRpc(body);
      if (rpcRes === null) {
        res.writeHead(202);
        res.end();
        return;
      }
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify(rpcRes));
    });
  });

  await new Promise<void>((resolve) => httpServer.listen(0, '127.0.0.1', resolve));
  const addr = httpServer.address();
  assert.ok(addr && typeof addr === 'object');
  const bridgeUrl = `http://127.0.0.1:${addr.port}/mcp`;

  fs.writeFileSync(
    runtimeFile,
    JSON.stringify({
      protocol: 'mcp-http-2024-11-05',
      host: '127.0.0.1',
      port: addr.port,
      url: bridgeUrl,
      token,
      pid: process.pid,
      workspaceFolders: [fs.realpathSync(vscodeProject)],
      activeFile: fs.realpathSync(sampleFile),
      startedAt: new Date().toISOString(),
      updatedAt: new Date().toISOString()
    }),
    'utf8'
  );

  const origConfigSvc = serviceRegistry.has('core:config-manager')
    ? serviceRegistry.get<any>('core:config-manager')
    : null;
  let runtimeCfg: Record<string, any> = {
    vscodeBridgeEnabled: false,
    vscodeBridgeUrl: '',
    vscodeBridgeToken: ''
  };
  serviceRegistry.register('core:config-manager', {
    get: (k: string) => runtimeCfg[k],
    set: (k: string, v: unknown) => {
      runtimeCfg[k] = v;
    }
  });

  vscodeBridgeService.setRuntimeFileOverrideForTests(runtimeFile);

  try {
    // 2. Desactivado por defecto -> no expone herramientas VS Code
    const disabledTools = ActionToolBridge.getToolDeclarations({});
    assert.ok(!disabledTools.some((t) => t.name === 'vscode_edit_code'));

    // Activar puente y comprobar estado MCP completo
    runtimeCfg = { ...runtimeCfg, vscodeBridgeEnabled: true };
    const status = await vscodeBridgeService.getStatus({ refresh: true });
    assert.strictEqual(status.ok, true);
    assert.strictEqual(status.connected, true);
    assert.strictEqual(status.enabled, true);
    assert.ok(status.tools.includes('vscode_edit_code'));
    assert.strictEqual(status.cursorLine, 3);
    assert.strictEqual(status.diagnosticsCount, 1);

    // Activado -> expone las 5 herramientas
    const enabledTools = ActionToolBridge.getToolDeclarations({});
    for (const expectedName of [
      'vscode_get_active_context',
      'vscode_list_open_tabs',
      'vscode_get_diagnostics',
      'vscode_read_editor_buffer',
      'vscode_edit_code'
    ]) {
      assert.ok(enabledTools.some((t) => t.name === expectedName), `Falta tool ${expectedName}`);
    }

    // 3. Rechazo sin token válido directo contra McpClient
    const badClient = new McpClient({ type: 'http-loopback', url: bridgeUrl, bearerToken: 'wrong-token' });
    await assert.rejects(() => badClient.connect(), /401/);

    // 4. Lectura de contexto y buffer vivo sucio (sin guardar en disco) via ActionToolBridge
    const reqId = 'req_vscode_test_1';
    const ctxOut = await ActionToolBridge.executeTool('vscode_get_active_context', {}, alphaWorkspace, reqId);
    assert.strictEqual(ctxOut.success, true);
    assert.strictEqual(ctxOut.data?._untrustedExternalData, true);
    assert.strictEqual(turnTaintRegistry.isTainted(reqId), true);

    const bufOut = await ActionToolBridge.executeTool(
      'vscode_read_editor_buffer',
      { filePath: sampleFile },
      alphaWorkspace,
      reqId
    );
    assert.strictEqual(bufOut.success, true);
    assert.strictEqual(bufOut.data?.data?.fromOpenEditor, true);
    assert.ok(String(bufOut.data?.data?.numberedContent).includes('const prefix = "Hola"'));

    // 5. Bloqueos de seguridad deterministas (.env.local, fuera de workspace, núcleo inmutable)
    const envBlocked = await ActionToolBridge.executeTool(
      'vscode_read_editor_buffer',
      { filePath: secretEnv },
      alphaWorkspace,
      reqId
    );
    assert.strictEqual(envBlocked.success, false);
    assert.strictEqual(envBlocked.blockedByPolicy, true);

    const outsideBlocked = await ActionToolBridge.executeTool(
      'vscode_edit_code',
      { filePath: outsideFile, edits: [{ oldText: 'outside = true', newText: 'outside = false' }] },
      alphaWorkspace,
      reqId
    );
    assert.strictEqual(outsideBlocked.success, false);
    assert.strictEqual(outsideBlocked.blockedByPolicy, true);

    // También bloqueado directo en router si intentan escapar con .. hacia outside o core/security-os
    const rpcEnvRes = await router.handleJsonRpc({
      jsonrpc: '2.0',
      id: 99,
      method: 'tools/call',
      params: {
        name: 'vscode_edit_code',
        arguments: { filePath: '../outside/secret.ts', newContent: 'hack', createIfMissing: true }
      }
    });
    assert.strictEqual(rpcEnvRes?.result?.isError, true);

    // 6. Edición fail-closed sin handler, luego preview Diff sin editar, luego parche real aprobado
    ActionToolBridge.setApprovalHandler(null);
    const noHandlerEdit = await ActionToolBridge.executeTool(
      'vscode_edit_code',
      {
        filePath: sampleFile,
        edits: [{ oldText: 'const prefix = "Hola";', newText: 'const prefix = "Buenos días";' }]
      },
      alphaWorkspace,
      reqId
    );
    assert.strictEqual(noHandlerEdit.success, false);
    assert.strictEqual(noHandlerEdit.deniedByUser, true);

    const diffPreview = await ActionToolBridge.executeTool(
      'vscode_edit_code',
      {
        filePath: sampleFile,
        edits: [{ oldText: 'const prefix = "Hola";', newText: 'const prefix = "Buenos días";' }],
        previewOnly: true
      },
      alphaWorkspace,
      reqId
    );
    assert.strictEqual(diffPreview.success, true);
    assert.strictEqual(diffPreview.data?.previewOpened, true);
    assert.strictEqual(previewOpenedCount, 1);

    let promptedAllowSession = false;
    let promptedFileArg = '';
    ActionToolBridge.setApprovalHandler(async (req) => {
      promptedAllowSession = Boolean(req.allowSession);
      promptedFileArg = String(req.arguments?.filePath || '');
      return 'allow_once';
    });

    const realEdit = await ActionToolBridge.executeTool(
      'vscode_edit_code',
      {
        filePath: sampleFile,
        edits: [{ oldText: 'const prefix = "Hola";', newText: 'const prefix = "Buenos días";' }]
      },
      alphaWorkspace,
      reqId
    );
    assert.strictEqual(realEdit.success, true);
    // En turno solo de IDE (sin web/Gmail/PDF), permite activar edición continua en sesión
    assert.strictEqual(promptedAllowSession, true);
    assert.strictEqual(realEdit.data?.applied, true);
    assert.strictEqual(realEdit.data?.postEditDiagnosticsCount, 0);

    // Si en cambio el turno leyó correo/web externo, allowSession vuelve a false obligatorio
    const reqExternal = 'req_vscode_external_taint';
    turnTaintRegistry.markTainted(reqExternal, 'google_gmail_read');
    let externalAllowSession = true;
    ActionToolBridge.setApprovalHandler(async (req) => {
      externalAllowSession = Boolean(req.allowSession);
      return 'allow_once';
    });
    const externalEdit = await ActionToolBridge.executeTool(
      'vscode_edit_code',
      {
        edits: [{ oldText: 'const prefix = "Buenos días";', newText: 'const prefix = "Buenas tardes";' }],
        saveAfterEdit: false
      },
      alphaWorkspace,
      reqExternal
    );
    assert.strictEqual(externalEdit.success, true);
    assert.strictEqual(externalAllowSession, false);
    // Al omitir filePath, resolvió y editó el archivo activo en vivo sin escribir en disco
    assert.strictEqual(externalEdit.data?.filePath, fs.realpathSync(sampleFile));
    assert.strictEqual(externalEdit.data?.saved, false);
    assert.strictEqual(externalEdit.data?.isDirty, true);
    assert.ok(fs.readFileSync(sampleFile, 'utf8').includes('Buenos días'), 'En disco debe seguir igual con saveAfterEdit=false');

    // Edición continua tras aprobar sesión una vez + volver a guardar
    ActionToolBridge.setApprovalHandler(async (req) => {
      promptedFileArg = String(req.arguments?.filePath || '');
      return 'allow_session';
    });
    const sessionFirstEdit = await ActionToolBridge.executeTool(
      'vscode_edit_code',
      {
        edits: [{ oldText: 'const prefix = "Buenas tardes";', newText: 'const prefix = "Qué tal";' }]
      },
      alphaWorkspace,
      reqId
    );
    assert.strictEqual(sessionFirstEdit.success, true);
    assert.strictEqual(promptedFileArg, fs.realpathSync(sampleFile));

    // Siguiente edición en vivo en la misma sesión SIN modal extra ni filePath explícito
    let secondPromptCalled = false;
    ActionToolBridge.setApprovalHandler(async () => {
      secondPromptCalled = true;
      return 'allow_once';
    });
    const liveFollowupEdit = await ActionToolBridge.executeTool(
      'vscode_edit_code',
      {
        edits: [{ oldText: 'const prefix = "Qué tal";', newText: 'const prefix = "Buenos días";' }]
      },
      alphaWorkspace,
      reqId
    );
    assert.strictEqual(liveFollowupEdit.success, true);
    assert.strictEqual(secondPromptCalled, false);
    turnTaintRegistry.clear(reqExternal);

    const diskUpdated = fs.readFileSync(sampleFile, 'utf8');
    assert.ok(diskUpdated.includes('const prefix = "Buenos días";'));
    assert.ok(diskUpdated.includes('\r\n'), 'Debe preservar EOL CRLF original de Windows');

    const lockPath = path.join(fs.realpathSync(vscodeProject), '.alpha-data', 'ide-locks.json');
    assert.ok(fs.existsSync(lockPath), 'Debe escribir ide-locks.json tras editar');

    // 7. Parche no encontrado -> error claro sin corromper archivo
    const badPatch = await ActionToolBridge.executeTool(
      'vscode_edit_code',
      {
        filePath: sampleFile,
        edits: [{ oldText: 'TEXTO QUE NO EXISTE', newText: 'nada' }]
      },
      alphaWorkspace,
      reqId
    );
    assert.strictEqual(badPatch.success, false);
    assert.ok(String(badPatch.error).includes('No se encontró exactamente'));

    // 8. Crear archivo nuevo dentro del proyecto de VS Code con confirmación
    ActionToolBridge.resetSessionApprovals();
    ActionToolBridge.setApprovalHandler(async () => 'allow_once');
    const newHelper = path.join(vscodeProject, 'src', 'helper.ts');
    const createdFile = await ActionToolBridge.executeTool(
      'vscode_edit_code',
      {
        filePath: newHelper,
        createIfMissing: true,
        newContent: 'export const version = 2;\n'
      },
      alphaWorkspace,
      reqId
    );
    assert.strictEqual(createdFile.success, true);
    assert.ok(fs.existsSync(newHelper));
    assert.ok(fs.readFileSync(newHelper, 'utf8').includes('export const version = 2;'));

    // 8b. Verificación automática real con tsc --noEmit sobre proyecto TypeScript tras editar por MCP
    const tsProjDir = path.join(vscodeProject, 'ts-check-demo');
    fs.mkdirSync(tsProjDir, { recursive: true });
    fs.writeFileSync(
      path.join(tsProjDir, 'tsconfig.json'),
      JSON.stringify({
        compilerOptions: { target: 'ES2022', module: 'CommonJS', strict: true, noEmit: true },
        include: ['**/*.ts']
      }),
      'utf8'
    );
    const tsTarget = path.join(tsProjDir, 'calc.ts');
    fs.writeFileSync(tsTarget, 'export function doubleVal(n: number): number {\n  return n * 2;\n}\n', 'utf8');

    // Con runTypecheck: true explícito detecta errores de tipos introducidos por un parche
    const brokenTypeEdit = await ActionToolBridge.executeTool(
      'vscode_edit_code',
      {
        filePath: tsTarget,
        runTypecheck: true,
        edits: [{ oldText: 'return n * 2;', newText: 'return "no_soy_number";' }]
      },
      alphaWorkspace,
      reqId
    );
    assert.strictEqual(brokenTypeEdit.success, true);
    assert.strictEqual(brokenTypeEdit.data?.typecheck?.ran, true);
    assert.strictEqual(brokenTypeEdit.data?.typecheck?.ok, false);
    assert.ok((brokenTypeEdit.data?.typecheck?.errorCount || 0) >= 1, 'tsc --noEmit debe detectar error de tipos TS2322');

    // Con config vscodeBridgeAutoTypecheck: true hereda la comprobación sin pasar runTypecheck explícito
    runtimeCfg = { ...runtimeCfg, vscodeBridgeAutoTypecheck: true };
    const cleanTypeEdit = await ActionToolBridge.executeTool(
      'vscode_edit_code',
      {
        filePath: tsTarget,
        edits: [{ oldText: 'return "no_soy_number";', newText: 'return n * 3;' }]
      },
      alphaWorkspace,
      reqId
    );
    assert.strictEqual(cleanTypeEdit.success, true);
    assert.strictEqual(cleanTypeEdit.data?.typecheck?.ran, true);
    assert.strictEqual(cleanTypeEdit.data?.typecheck?.ok, true, `tsc debería pasar tras corregir el tipo: ${JSON.stringify(cleanTypeEdit.data?.typecheck)}`);
    assert.strictEqual(cleanTypeEdit.data?.typecheck?.errorCount, 0);
    runtimeCfg = { ...runtimeCfg, vscodeBridgeAutoTypecheck: false };

    // 9. SecretVault incluye vscodeBridgeToken en claves cifradas
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    const { SECRET_CONFIG_KEYS } = require('../../../apps/desktop/main/secret-vault');
    assert.ok(SECRET_CONFIG_KEYS.includes('vscodeBridgeToken'));

    // 10. Archivo suelto abierto en VS Code (ej: Escritorio / Descargas) SIN carpeta workspace abierta
    ActionToolBridge.resetSessionApprovals();
    ActionToolBridge.setApprovalHandler(async () => 'allow_once');
    activeWorkspaceFolders = [];
    activeFileNow = fs.realpathSync(looseDesktopFile);
    activeOpenFiles = [fs.realpathSync(looseDesktopFile)];
    fs.writeFileSync(
      runtimeFile,
      JSON.stringify({
        protocol: 'mcp-http-2024-11-05',
        host: '127.0.0.1',
        port: addr.port,
        url: bridgeUrl,
        token,
        pid: process.pid,
        workspaceFolders: [],
        openFiles: activeOpenFiles,
        activeFile: activeFileNow,
        startedAt: new Date().toISOString(),
        updatedAt: new Date().toISOString()
      }),
      'utf8'
    );

    const looseEditByRelName = await ActionToolBridge.executeTool(
      'vscode_edit_code',
      {
        filePath: 'loose_script.ts',
        edits: [{ oldText: 'mode = "draft"', newText: 'mode = "live"' }]
      },
      alphaWorkspace,
      'req_loose_desktop'
    );
    assert.strictEqual(looseEditByRelName.success, true, `Fallo editando archivo suelto fuera de workspace: ${looseEditByRelName.error}`);
    assert.ok(fs.readFileSync(looseDesktopFile, 'utf8').includes('mode = "live"'));

    // También filesystem_write confirmado sobre el archivo suelto abierto funciona, pero un hermano NO abierto sigue bloqueado
    const looseFsWrite = await ActionToolBridge.executeTool(
      'filesystem_write',
      {
        path: fs.realpathSync(looseDesktopFile),
        content: 'export const mode = "updated-fs";\n'
      },
      alphaWorkspace,
      'req_loose_desktop'
    );
    assert.strictEqual(looseFsWrite.success, true);
    assert.ok(fs.readFileSync(looseDesktopFile, 'utf8').includes('updated-fs'));

    const blockedSiblingWrite = await ActionToolBridge.executeTool(
      'filesystem_write',
      {
        path: fs.realpathSync(unrelatedDesktopSibling),
        content: 'hack'
      },
      alphaWorkspace,
      'req_loose_desktop'
    );
    assert.strictEqual(blockedSiblingWrite.success, false);
    assert.strictEqual(blockedSiblingWrite.blockedByPolicy, true);
    turnTaintRegistry.clear('req_loose_desktop');

    // 11. Modo emergencia congela llamadas al puente
    await emergencyModeManager.activate({ reason: 'test_freeze' });
    const frozenOut = await ActionToolBridge.executeTool('vscode_get_active_context', {}, alphaWorkspace, reqId);
    assert.strictEqual(frozenOut.success, false);
    assert.strictEqual(frozenOut.blockedByEmergencyFreeze, true);
    emergencyModeManager.unfreeze();

    console.log('✅ TODOS LOS TESTS DE VS CODE MCP BRIDGE Y EDICIÓN SEGURA PASARON.');
  } finally {
    emergencyModeManager.unfreeze();
    ActionToolBridge.setApprovalHandler(null);
    ActionToolBridge.resetSessionApprovals();
    turnTaintRegistry.clear('req_vscode_test_1');
    turnTaintRegistry.clear('req_vscode_external_taint');
    vscodeBridgeService.setRuntimeFileOverrideForTests(null);
    vscodeBridgeService.disconnect();
    if (origConfigSvc) {
      serviceRegistry.register('core:config-manager', origConfigSvc);
    }
    await new Promise<void>((resolve) => httpServer.close(() => resolve()));
    fs.rmSync(rootTmp, { recursive: true, force: true });
  }
}

runVscodeMcpTests().catch((err) => {
  console.error('❌ Fallo en tests de VS Code MCP Bridge:', err);
  process.exit(1);
});
