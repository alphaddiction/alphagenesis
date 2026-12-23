import assert from 'assert';
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import { execFileSync } from 'child_process';
import { ActionToolBridge } from '../bridge/action-tool-bridge';
import { CreatorAuthority } from '../creator/creator-authority';
import { issueCloudAccessTokenAsCreator } from '../creator/creator-tools';

async function runTests() {
  const prevPackaged = process.env.ALPHA_PACKAGED;
  const prevAdminSecret = process.env.ALPHA_ADMIN_SECRET;
  const prevCloudUrl = process.env.ALPHA_CLOUD_URL;

  const tmpRepo = fs.mkdtempSync(path.join(os.tmpdir(), 'alpha-creator-test-'));

  try {
    // 1. Por defecto ActionToolBridge expone exactamente las 32 herramientas base de usuario
    const publicTools = ActionToolBridge.getToolDeclarations({
      notionEnabled: false,
      googleEnabled: false
    });
    assert.strictEqual(publicTools.length, 32);
    assert.ok(publicTools.some((t) => t.name === 'filesystem_create_folder'));
    assert.ok(publicTools.some((t) => t.name === 'document_find_user_file'));
    assert.ok(publicTools.some((t) => t.name === 'office_inspect_pdf_design'));
    assert.ok(publicTools.some((t) => t.name === 'office_preview_pdf_draft'));
    assert.ok(publicTools.some((t) => t.name === 'office_list_pdf_templates'));
    assert.ok(publicTools.some((t) => t.name === 'clipboard_read'));
    assert.ok(publicTools.some((t) => t.name === 'clipboard_write'));
    assert.ok(publicTools.some((t) => t.name === 'screen_capture_analyze'));
    assert.ok(publicTools.some((t) => t.name === 'web_read_page'));
    assert.ok(publicTools.some((t) => t.name === 'open_external_url'));
    assert.ok(publicTools.some((t) => t.name === 'timer_set'));
    assert.ok(publicTools.some((t) => t.name === 'reminder_schedule_datetime'));
    assert.ok(publicTools.some((t) => t.name === 'office_read_document'));
    assert.ok(publicTools.some((t) => t.name === 'office_create_excel'));
    assert.ok(publicTools.some((t) => t.name === 'office_create_word'));
    assert.ok(publicTools.some((t) => t.name === 'office_create_pdf'));
    assert.ok(publicTools.some((t) => t.name === 'diagnostics_get_recent'));
    assert.ok(!publicTools.some((t) => t.name.startsWith('creator_')));

    // Con privilegios de creador expone las 5 herramientas adicionales (37 total)
    const creatorTools = ActionToolBridge.getToolDeclarations({
      canPublishGithub: true,
      canIssueCloudTokens: true,
      notionEnabled: false,
      googleEnabled: false
    });
    assert.strictEqual(creatorTools.length, 37);
    assert.ok(creatorTools.some((t) => t.name === 'creator_telemetry_list'));
    assert.ok(creatorTools.some((t) => t.name === 'creator_telemetry_clear'));
    assert.ok(ActionToolBridge.isSensitiveTool('screen_capture_analyze'));
    assert.ok(!ActionToolBridge.isSensitiveTool('office_create_excel'));
    assert.ok(ActionToolBridge.isSensitiveTool('creator_github_publish'));
    assert.ok(ActionToolBridge.isSensitiveTool('creator_issue_access_token'));
    assert.ok(ActionToolBridge.isSensitiveTool('creator_telemetry_clear'));

    // Preparar repositorio Git temporal simulando workspace creador
    fs.writeFileSync(path.join(tmpRepo, 'package.json'), JSON.stringify({ name: 'tmp-alpha', version: '0.1.0' }));
    fs.writeFileSync(path.join(tmpRepo, '.gitignore'), '.env.local\n/dist/\n');
    execFileSync('git', ['init'], { cwd: tmpRepo });
    execFileSync('git', ['config', 'user.email', 'creator@test.local'], { cwd: tmpRepo });
    execFileSync('git', ['config', 'user.name', 'CreatorTest'], { cwd: tmpRepo });
    execFileSync('git', ['add', 'package.json', '.gitignore'], { cwd: tmpRepo });
    execFileSync('git', ['commit', '-m', 'init'], { cwd: tmpRepo });

    process.env.ALPHA_CLOUD_URL = 'https://gateway.local';
    process.env.ALPHA_ADMIN_SECRET = 'TEST-ADMIN-SECRET';
    CreatorAuthority.setRemoteVerifierForTests(async (_url, secret) => ({
      ok: secret === 'TEST-ADMIN-SECRET'
    }));

    // 2. En binario empaquetado (usuario normal) CreatorAuthority debe bloquear SIEMPRE
    process.env.ALPHA_PACKAGED = '1';
    const packagedStatus = await CreatorAuthority.getStatus(tmpRepo, { verifyRemote: true });
    assert.strictEqual(packagedStatus.isCreator, false);
    assert.strictEqual(packagedStatus.canPublishGithub, false);
    assert.strictEqual(packagedStatus.canIssueCloudTokens, false);

    const deniedExec = await ActionToolBridge.executeTool('creator_git_status_diff', {}, tmpRepo);
    assert.strictEqual(deniedExec.success, false);
    assert.match(deniedExec.error, /empaquetadas|denegado/i);

    // 3. En entorno fuente con admin secreto inválido debe bloquear
    delete process.env.ALPHA_PACKAGED;
    process.env.ALPHA_ADMIN_SECRET = 'WRONG-SECRET';
    CreatorAuthority.clearCache();
    const wrongAdminStatus = await CreatorAuthority.getStatus(tmpRepo, { verifyRemote: true });
    assert.strictEqual(wrongAdminStatus.isCreator, false);
    assert.strictEqual(wrongAdminStatus.canPublishGithub, false);

    // 4. Con entorno fuente + Git + admin secreto verificado debe permitir
    process.env.ALPHA_ADMIN_SECRET = 'TEST-ADMIN-SECRET';
    CreatorAuthority.clearCache();
    const okStatus = await CreatorAuthority.getStatus(tmpRepo, { verifyRemote: true });
    assert.strictEqual(okStatus.isCreator, true);
    assert.strictEqual(okStatus.canPublishGithub, true);
    assert.strictEqual(okStatus.canIssueCloudTokens, true);

    // 5. Detección anti-secretos si alguien deja .env.test o similar tracked/unignored
    fs.writeFileSync(path.join(tmpRepo, 'secret.pem'), 'PRIVATE KEY');
    const inspectUnsafe = await ActionToolBridge.executeTool('creator_git_status_diff', {}, tmpRepo);
    assert.strictEqual(inspectUnsafe.success, true);
    assert.strictEqual(inspectUnsafe.data.securityCheck.safeToCommit, false);
    assert.ok(inspectUnsafe.data.securityCheck.blockedFiles.includes('secret.pem'));
    fs.unlinkSync(path.join(tmpRepo, 'secret.pem'));

    // .env.local debe seguir ignorado por .gitignore
    fs.writeFileSync(path.join(tmpRepo, '.env.local'), 'GEMINI_API_KEY=secret');
    const inspectSafe = await ActionToolBridge.executeTool('creator_git_status_diff', {}, tmpRepo);
    assert.strictEqual(inspectSafe.success, true);
    assert.strictEqual(inspectSafe.data.securityCheck.safeToCommit, true);

    // 6. Emisión de token como creador contra endpoint admin
    const issued = await issueCloudAccessTokenAsCreator(
      tmpRepo,
      { customToken: 'ALPHA-AMIGO-TEST', plan: 'pro', note: 'Prueba' },
      (async () =>
        new Response(
          JSON.stringify({
            ok: true,
            mode: 'kv',
            token: 'ALPHA-AMIGO-TEST',
            record: { tokenId: 'tok_1', plan: 'pro' }
          }),
          { status: 201, headers: { 'Content-Type': 'application/json' } }
        )) as unknown as typeof fetch
    );
    assert.strictEqual(issued.created, true);
    assert.strictEqual(issued.token, 'ALPHA-AMIGO-TEST');

    console.log('ALL CREATOR AUTHORITY & TOOLS TESTS PASSED');
  } finally {
    CreatorAuthority.setRemoteVerifierForTests(null);
    ActionToolBridge.setApprovalHandler(null);
    if (prevPackaged === undefined) delete process.env.ALPHA_PACKAGED;
    else process.env.ALPHA_PACKAGED = prevPackaged;
    if (prevAdminSecret === undefined) delete process.env.ALPHA_ADMIN_SECRET;
    else process.env.ALPHA_ADMIN_SECRET = prevAdminSecret;
    if (prevCloudUrl === undefined) delete process.env.ALPHA_CLOUD_URL;
    else process.env.ALPHA_CLOUD_URL = prevCloudUrl;

    fs.rmSync(tmpRepo, { recursive: true, force: true });
  }
}

runTests().catch((err) => {
  console.error(err);
  process.exit(1);
});
