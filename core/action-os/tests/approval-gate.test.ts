import assert from 'assert';
import { ActionToolBridge } from '../bridge/action-tool-bridge';

async function runTests() {
  ActionToolBridge.resetSessionApprovals();

  let promptCount = 0;

  // 1. Denegar shell_execute
  ActionToolBridge.setApprovalHandler(async (req) => {
    promptCount++;
    assert.strictEqual(req.toolName, 'shell_execute');
    return 'deny';
  });

  const deniedRes = await ActionToolBridge.executeTool(
    'shell_execute',
    { command: 'echo should-not-run' },
    process.cwd(),
    'req-1'
  );
  assert.strictEqual(deniedRes.success, false);
  assert.strictEqual(deniedRes.deniedByUser, true);
  assert.strictEqual(promptCount, 1);

  // 2. Política Fase 1: shell_execute no permite aprobación amplia de sesión (allow_session se bloquea)
  ActionToolBridge.setApprovalHandler(async (req) => {
    promptCount++;
    assert.strictEqual(req.allowSession, false);
    return 'allow_session';
  });

  const blockedSessionShell = await ActionToolBridge.executeTool(
    'shell_execute',
    { command: 'node -p 0' },
    process.cwd(),
    'req-2'
  );
  assert.strictEqual(blockedSessionShell.success, false);
  assert.strictEqual(blockedSessionShell.deniedByUser, true);
  assert.strictEqual(promptCount, 2);

  // 3. allow_once permite el comando concreto y vuelve a pedir confirmación en el siguiente
  ActionToolBridge.setApprovalHandler(async () => {
    promptCount++;
    return 'allow_once';
  });

  const allow1 = await ActionToolBridge.executeTool(
    'shell_execute',
    { command: 'node -p 1+1' },
    process.cwd(),
    'req-3'
  );
  assert.strictEqual(allow1.success, true);
  assert.strictEqual(promptCount, 3);

  const allow2 = await ActionToolBridge.executeTool(
    'shell_execute',
    { command: 'node -p 2+2' },
    process.cwd(),
    'req-4'
  );
  assert.strictEqual(allow2.success, true);
  assert.strictEqual(promptCount, 4);

  // 4. Herramienta de solo lectura no pide confirmación
  const listRes = await ActionToolBridge.executeTool('filesystem_list', { path: '.' }, process.cwd(), 'req-5');
  assert.strictEqual(listRes.success, true);
  assert.strictEqual(promptCount, 4);

  ActionToolBridge.setApprovalHandler(null);
  ActionToolBridge.resetSessionApprovals();
  console.log('ALL ACTIONOS APPROVAL GATE TESTS PASSED');
}

runTests().catch((err) => {
  console.error(err);
  process.exit(1);
});
