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

  // 2. allow_session solo pide confirmación la primera vez
  ActionToolBridge.setApprovalHandler(async () => {
    promptCount++;
    return 'allow_session';
  });

  const allow1 = await ActionToolBridge.executeTool(
    'shell_execute',
    { command: 'echo ok-1' },
    process.cwd(),
    'req-2'
  );
  assert.strictEqual(allow1.success, true);
  assert.strictEqual(promptCount, 2);

  const allow2 = await ActionToolBridge.executeTool(
    'shell_execute',
    { command: 'echo ok-2' },
    process.cwd(),
    'req-3'
  );
  assert.strictEqual(allow2.success, true);
  assert.strictEqual(promptCount, 2); // No vuelve a preguntar en la misma sesión

  // 3. Herramienta de solo lectura no pide confirmación
  const listRes = await ActionToolBridge.executeTool('filesystem_list', { path: '.' }, process.cwd(), 'req-4');
  assert.strictEqual(listRes.success, true);
  assert.strictEqual(promptCount, 2);

  ActionToolBridge.setApprovalHandler(null);
  ActionToolBridge.resetSessionApprovals();
  console.log('ALL ACTIONOS APPROVAL GATE TESTS PASSED');
}

runTests().catch((err) => {
  console.error(err);
  process.exit(1);
});
