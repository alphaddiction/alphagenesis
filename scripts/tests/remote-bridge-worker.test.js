const assert = require('assert');
const fs = require('fs');
const os = require('os');
const path = require('path');

const {
  RemoteBridgeWorker,
  collectSafeWorkspaceSnapshot,
  collectRecentChatsSnapshot,
  summarizeApprovalRequest
} = require('../../apps/desktop/main/remote-bridge-worker');

async function runTests() {
  // 1. collectSafeWorkspaceSnapshot omite secretos (.env*) y carpetas pesadas
  const tmpWs = fs.mkdtempSync(path.join(os.tmpdir(), 'alpha-bridge-ws-'));
  try {
    fs.writeFileSync(path.join(tmpWs, '.env'), 'SECRET=123');
    fs.writeFileSync(path.join(tmpWs, '.env.local'), 'SECRET_LOCAL=456');
    fs.mkdirSync(path.join(tmpWs, 'node_modules'));
    fs.mkdirSync(path.join(tmpWs, '.git'));
    fs.mkdirSync(path.join(tmpWs, 'proyectos'));
    fs.writeFileSync(path.join(tmpWs, 'notas.md'), 'Hola Alpha');

    const snap = collectSafeWorkspaceSnapshot(tmpWs);
    const names = snap.recentFiles.map((f) => f.name);
    assert.ok(!names.includes('.env'));
    assert.ok(!names.includes('.env.local'));
    assert.ok(!names.includes('node_modules'));
    assert.ok(!names.includes('.git'));
    assert.ok(names.includes('proyectos'));
    assert.ok(names.includes('notas.md'));
    assert.strictEqual(snap.workspaceFilesCount, 2);

    // 2. collectRecentChatsSnapshot resume conversaciones recientes por fecha
    const chats = collectRecentChatsSnapshot({
      conversations: {
        c_old: [
          { role: 'user', content: 'Tema antiguo', timestamp: '2026-01-01T10:00:00.000Z' },
          { role: 'assistant', content: 'Respuesta vieja', timestamp: '2026-01-01T10:01:00.000Z' }
        ],
        c_new: [
          { role: 'user', content: 'Informe Q4', timestamp: '2026-12-26T18:00:00.000Z' },
          { role: 'assistant', content: 'Listo el borrador Q4.', timestamp: '2026-12-26T18:02:00.000Z' }
        ]
      }
    });
    assert.strictEqual(chats.length, 2);
    assert.strictEqual(chats[0].title, 'Informe Q4');
    assert.strictEqual(chats[0].summary, 'Listo el borrador Q4.');

    // 3. summarizeApprovalRequest describe claramente las acciones sensibles
    assert.ok(
      summarizeApprovalRequest({ toolName: 'shell_execute', arguments: { command: 'npm test' } }).includes('npm test')
    );
    assert.ok(
      summarizeApprovalRequest({
        toolName: 'filesystem_write',
        arguments: { path: 'src/index.ts' }
      }).includes('src/index.ts')
    );
    assert.ok(
      summarizeApprovalRequest({ toolName: 'screen_capture_analyze', arguments: {} }).includes('pantalla')
    );

    // 4. RemoteBridgeWorker ejecuta cola, gestiona aprobación 1-toque desde móvil y adjunta captura
    const postedPayloads = [];
    let pollCounter = 0;
    let approvalPollCounter = 0;

    const worker = new RemoteBridgeWorker();
    worker.running = true;

    worker.configure({
      configManager: {
        getConfig: () => ({
          cloudGatewayUrl: 'https://gw.test',
          cloudGatewayToken: 'ALPHA-PC-1',
          remoteBridgeEnabled: true,
          workspaceDir: tmpWs
        })
      },
      memoryManager: {
        conversations: {
          c1: [
            { role: 'user', content: 'Revisar notas', timestamp: '2026-12-27T01:00:00.000Z' },
            { role: 'assistant', content: 'Notas revisadas.', timestamp: '2026-12-27T01:01:00.000Z' }
          ]
        }
      },
      resolveWorkspaceDir: () => tmpWs,
      getActiveWindowTitles: async () => ['Visual Studio Code', 'Alpha Desktop'],
      isFrozen: () => false,
      fetchImpl: async (url, init = {}) => {
        const u = String(url);
        const body = init.body ? JSON.parse(init.body) : null;
        if (body) postedPayloads.push({ url: u, body });

        if (u.endsWith('/v1/bridge/heartbeat')) {
          return { ok: true, status: 200, text: async () => JSON.stringify({ ok: true }) };
        }
        if (u.endsWith('/v1/bridge/poll')) {
          pollCounter += 1;
          const commands =
            pollCounter === 1
              ? [{ id: 'rpc_cmd_1', kind: 'screen_capture', prompt: 'Captura mi pantalla actual' }]
              : [];
          return { ok: true, status: 200, text: async () => JSON.stringify({ ok: true, commands }) };
        }
        if (u.endsWith('/v1/bridge/command/rpc_cmd_1')) {
          return { ok: true, status: 200, text: async () => JSON.stringify({ ok: true }) };
        }
        if (u.endsWith('/v1/bridge/approval/apr_win_1')) {
          approvalPollCounter += 1;
          return {
            ok: true,
            status: 200,
            text: async () =>
              JSON.stringify({
                ok: true,
                resolved: approvalPollCounter >= 1,
                decision: 'allow_once'
              })
          };
        }
        throw new Error(`Unexpected URL in test: ${u}`);
      },
      executeRemotePrompt: async ({ requestId }) => {
        const decision = await worker.handleApprovalIfRemote({
          requestId,
          approvalId: 'apr_win_1',
          toolName: 'screen_capture_analyze',
          arguments: {},
          riskReason: 'Acceso puntual a pantalla'
        });
        assert.strictEqual(decision, 'allow_once');
        worker.recordScreenshotForActiveCommand({
          sourceName: 'Escritorio',
          mimeType: 'image/jpeg',
          base64: 'c2NyZWVuc2hvdF9qcGVn'
        });
        return 'Pantalla capturada correctamente.';
      }
    });

    await worker.pollOnce();

    const needsApprovalPost = postedPayloads.find(
      (p) => p.url.endsWith('/v1/bridge/command/rpc_cmd_1') && p.body.status === 'needs_approval'
    );
    assert.ok(needsApprovalPost, 'Debe publicar needs_approval al Gateway');
    assert.strictEqual(needsApprovalPost.body.pendingApproval.approvalId, 'apr_win_1');

    const completedPost = postedPayloads.find(
      (p) => p.url.endsWith('/v1/bridge/command/rpc_cmd_1') && p.body.status === 'completed'
    );
    assert.ok(completedPost, 'Debe publicar completed al Gateway');
    assert.strictEqual(completedPost.body.responseText, 'Pantalla capturada correctamente.');
    assert.strictEqual(completedPost.body.attachments.length, 1);
    assert.strictEqual(completedPost.body.attachments[0].base64, 'c2NyZWVuc2hvdF9qcGVn');

    await worker.stop({ offlineHeartbeat: true });
    const offlineHb = postedPayloads.find(
      (p) => p.url.endsWith('/v1/bridge/heartbeat') && p.body.pcOnline === false
    );
    assert.ok(offlineHb, 'stop() debe notificar pcOnline: false');

    // 5. Verificar que TODOS los require(...) relativos en remote-bridge-worker.js resuelven a archivos reales
    const workerFilePath = path.resolve(__dirname, '../../apps/desktop/main/remote-bridge-worker.js');
    const workerDir = path.dirname(workerFilePath);
    const workerSrc = fs.readFileSync(workerFilePath, 'utf8');
    const relReqs = [...workerSrc.matchAll(/require\(['"](\.\.?\/[^'"]+)['"]\)/g)].map((m) => m[1]);
    assert.ok(relReqs.length >= 6, 'Debe inspeccionar los require relativos del worker');
    for (const relPath of relReqs) {
      const targetBase = path.resolve(workerDir, relPath);
      const candidates = [
        targetBase,
        `${targetBase}.js`,
        `${targetBase}.ts`,
        path.join(targetBase, 'index.js'),
        path.join(targetBase, 'index.ts')
      ];
      assert.ok(
        candidates.some((c) => fs.existsSync(c)),
        `El require relativo "${relPath}" en remote-bridge-worker.js debe resolver a un módulo real (${targetBase})`
      );
    }

    // 6. Verificar carga real de '../../../core/brain-os' vía ts-node y la rama real (sin executeRemotePrompt)
    require('ts-node').register({
      transpileOnly: true,
      compilerOptions: { module: 'commonjs', target: 'es2020', moduleResolution: 'node', allowJs: true }
    });
    const resolvedBrainOs = require(path.resolve(workerDir, '../../../core/brain-os'));
    assert.ok(typeof resolvedBrainOs?.brainOS?.executeChatStream === 'function', 'brainOS.executeChatStream debe existir');

    const realWorker = new RemoteBridgeWorker();
    realWorker.running = true;
    const realPosted = [];
    let realPollCount = 0;
    let prepCalled = false;
    const origExecuteStream = resolvedBrainOs.brainOS.executeChatStream;
    resolvedBrainOs.brainOS.executeChatStream = async (reqId, msg, hist, wsDir, onChunk, onComplete) => {
      assert.strictEqual(reqId, 'rpc_real_branch_1');
      assert.ok(msg.includes('Revisa estado'));
      assert.strictEqual(wsDir, tmpWs);
      onChunk('Todo ');
      onChunk('correcto.');
      onComplete({ success: true, response: 'Todo correcto.' });
    };
    try {
      realWorker.configure({
        configManager: {
          getConfig: () => ({
            cloudGatewayUrl: 'https://gw.test',
            cloudGatewayToken: 'ALPHA-PC-1',
            remoteBridgeEnabled: true,
            workspaceDir: tmpWs
          })
        },
        memoryManager: { conversations: {} },
        resolveWorkspaceDir: () => tmpWs,
        prepareRemoteExecution: () => {
          prepCalled = true;
        },
        isFrozen: () => false,
        fetchImpl: async (url, init = {}) => {
          const u = String(url);
          const body = init.body ? JSON.parse(init.body) : null;
          if (body) realPosted.push({ url: u, body });
          if (u.endsWith('/v1/bridge/poll')) {
            realPollCount += 1;
            const commands =
              realPollCount === 1
                ? [{ id: 'rpc_real_branch_1', kind: 'chat_task', prompt: 'Revisa estado' }]
                : [];
            return { ok: true, status: 200, text: async () => JSON.stringify({ ok: true, commands }) };
          }
          return { ok: true, status: 200, text: async () => JSON.stringify({ ok: true }) };
        }
      });
      await realWorker.pollOnce();
      assert.ok(prepCalled, 'Debe invocar prepareRemoteExecution en rama real');
      const realDone = realPosted.find(
        (p) => p.url.endsWith('/v1/bridge/command/rpc_real_branch_1') && p.body.status === 'completed'
      );
      assert.ok(realDone, 'La rama real con brainOS debe completar el comando remoto');
      assert.strictEqual(realDone.body.responseText, 'Todo correcto.');
    } finally {
      resolvedBrainOs.brainOS.executeChatStream = origExecuteStream;
    }

    console.log('ALL REMOTE BRIDGE WORKER TESTS PASSED');
  } finally {
    fs.rmSync(tmpWs, { recursive: true, force: true });
  }
}

runTests().catch((err) => {
  console.error(err);
  process.exit(1);
});
