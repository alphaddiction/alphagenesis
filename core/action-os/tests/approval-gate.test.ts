import assert from 'assert';
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import { ActionToolBridge } from '../bridge/action-tool-bridge';
import { turnTaintRegistry } from '../../security-os/policy-engine';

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

  // 5. Política send_file_to_mobile: workspace directo, personal pide confirmación y .env/.exe denegados
  const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'alpha-send-file-test-'));
  const wsDir = path.join(tmpRoot, 'ws');
  const outsideDir = path.join(tmpRoot, 'personal');
  fs.mkdirSync(wsDir, { recursive: true });
  fs.mkdirSync(outsideDir, { recursive: true });
  const wsPdf = path.join(wsDir, 'presupuesto.pdf');
  const personalPdf = path.join(outsideDir, 'contrato.pdf');
  const secretEnv = path.join(wsDir, '.env.local');
  const badExe = path.join(wsDir, 'tool.exe');
  fs.writeFileSync(wsPdf, '%PDF-1.4\nws');
  fs.writeFileSync(personalPdf, '%PDF-1.4\npersonal');
  fs.writeFileSync(secretEnv, 'SECRET=1');
  fs.writeFileSync(badExe, 'MZ');

  let uploadCount = 0;
  let mobileApprovalPrompts = 0;
  try {
    ActionToolBridge.setMobileFileUploader(async ({ fileName, mimeType, sizeBytes }) => {
      uploadCount += 1;
      return {
        fileId: `bf_test_${uploadCount}`,
        fileName,
        mimeType,
        sizeBytes
      };
    });

    // Workspace PDF -> allow sin confirmación
    ActionToolBridge.setApprovalHandler(async () => {
      mobileApprovalPrompts += 1;
      return 'deny';
    });
    const wsSendRes = await ActionToolBridge.executeTool(
      'send_file_to_mobile',
      { path: 'presupuesto.pdf' },
      wsDir,
      'req-send-ws'
    );
    assert.strictEqual(wsSendRes.success, true);
    assert.strictEqual(uploadCount, 1);
    assert.strictEqual(mobileApprovalPrompts, 0);

    // Ruta arbitraria fuera de workspace y de Desktop/Documents/Downloads -> bloqueada sin pedir permiso
    const outsideBlocked = await ActionToolBridge.executeTool(
      'send_file_to_mobile',
      { path: personalPdf },
      wsDir,
      'req-send-outside'
    );
    assert.strictEqual(outsideBlocked.success, false);
    assert.strictEqual(mobileApprovalPrompts, 0);
    assert.strictEqual(uploadCount, 1);

    // Turno contaminado (indirect prompt injection) -> exige confirmación puntual y respeta deny / allow_once
    turnTaintRegistry.markTainted('req-send-tainted-deny', 'web_fetch');
    const taintedDeny = await ActionToolBridge.executeTool(
      'send_file_to_mobile',
      { path: 'presupuesto.pdf' },
      wsDir,
      'req-send-tainted-deny'
    );
    assert.strictEqual(taintedDeny.success, false);
    assert.strictEqual(taintedDeny.deniedByUser, true);
    assert.strictEqual(mobileApprovalPrompts, 1);
    assert.strictEqual(uploadCount, 1);

    ActionToolBridge.setApprovalHandler(async () => {
      mobileApprovalPrompts += 1;
      return 'allow_once';
    });
    turnTaintRegistry.markTainted('req-send-tainted-allow', 'web_fetch');
    const taintedAllow = await ActionToolBridge.executeTool(
      'send_file_to_mobile',
      { path: 'presupuesto.pdf' },
      wsDir,
      'req-send-tainted-allow'
    );
    assert.strictEqual(taintedAllow.success, true);
    assert.strictEqual(mobileApprovalPrompts, 2);
    assert.strictEqual(uploadCount, 2);
    turnTaintRegistry.clear('req-send-tainted-deny');
    turnTaintRegistry.clear('req-send-tainted-allow');

    // .env y .exe bloqueados estrictamente sin pedir confirmación ni subir
    const envBlocked = await ActionToolBridge.executeTool(
      'send_file_to_mobile',
      { path: secretEnv },
      wsDir,
      'req-send-env'
    );
    assert.strictEqual(envBlocked.success, false);
    const exeBlocked = await ActionToolBridge.executeTool(
      'send_file_to_mobile',
      { path: badExe },
      wsDir,
      'req-send-exe'
    );
    assert.strictEqual(exeBlocked.success, false);
    assert.strictEqual(uploadCount, 2);
    assert.strictEqual(mobileApprovalPrompts, 2);
  } finally {
    ActionToolBridge.setMobileFileUploader(null);
    fs.rmSync(tmpRoot, { recursive: true, force: true });
  }

  ActionToolBridge.setApprovalHandler(null);
  ActionToolBridge.resetSessionApprovals();
  console.log('ALL ACTIONOS APPROVAL GATE TESTS PASSED');
}

runTests().catch((err) => {
  console.error(err);
  process.exit(1);
});
