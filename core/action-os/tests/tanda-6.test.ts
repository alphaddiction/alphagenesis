import assert from 'assert';
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import { ActionToolBridge } from '../bridge/action-tool-bridge';
import { serviceRegistry } from '../../genesis-core/service-registry';
import { emergencyModeManager } from '../../security-os/emergency-mode';
import { capabilityPolicyEngine } from '../../security-os/policy-engine';
import { continuityVaultService, generateRecoveryPhrase12 } from '../../security-os/continuity-vault';
import { analyzeDailyWorkloadAndBreaks, runLiveAntiBurnoutAudit } from '../../wellbeing/anti-burnout-director';
import '../index';

async function runTests() {
  const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'alpha-tanda-6-'));
  const wsDir = path.join(tmpRoot, 'ws');
  const vaultDir = path.join(tmpRoot, 'vault');
  fs.mkdirSync(wsDir, { recursive: true });
  fs.mkdirSync(vaultDir, { recursive: true });

  continuityVaultService.setStorageDirForTests(vaultDir);

  let storedConsents: Record<string, any> = { antiBurnoutEnabled: false };
  const fakeConfigMgr = {
    get: (key: string) => (key === 'userConsents' ? storedConsents : undefined),
    set: (key: string, val: any) => {
      if (key === 'userConsents') storedConsents = val;
    }
  };
  serviceRegistry.register('core:config-manager', fakeConfigMgr);

  try {
    ActionToolBridge.resetSessionApprovals();
    emergencyModeManager.unfreeze();

    // =========================================================
    // 1. DIRECTOR ANTI-BURNOUT Y RITMO DE ENERGÍA (OPT-IN LOCAL)
    // =========================================================
    const optOutAudit = await runLiveAntiBurnoutAudit({ enabled: false, dateIso: '2026-12-29' });
    assert.strictEqual(optOutAudit.enabled, false);
    assert.ok(String(optOutAudit.requiresOptInNotice || '').includes('Opt-in'));
    assert.strictEqual(optOutAudit.breakProposals.length, 0);

    // Día con maratón continua de 4.5 horas seguidas + franja nocturna
    const marathonAudit = analyzeDailyWorkloadAndBreaks({
      dateIso: '2026-12-29',
      lateNightHoursActive: [22, 23],
      events: [
        { summary: 'Comité financiero', start: '2026-12-29T09:00:00.000Z', end: '2026-12-29T10:30:00.000Z' },
        { summary: 'Revisión clientes', start: '2026-12-29T10:35:00.000Z', end: '2026-12-29T12:00:00.000Z' },
        { summary: 'Presupuestos Q1', start: '2026-12-29T12:05:00.000Z', end: '2026-12-29T13:30:00.000Z' },
        { summary: 'Cierre proveedores', start: '2026-12-29T13:35:00.000Z', end: '2026-12-29T14:40:00.000Z' }
      ]
    });
    assert.ok(marathonAudit.longestContinuousStreakMinutes >= 240);
    assert.ok(marathonAudit.backToBackTransitions >= 3);
    assert.strictEqual(marathonAudit.lateNightActivityDetected, true);
    assert.ok(marathonAudit.overloadLevel === 'high' || marathonAudit.overloadLevel === 'burnout_risk');
    assert.ok(marathonAudit.breakProposals.length >= 1);
    assert.strictEqual(marathonAudit.breakProposals[0].durationMinutes, 15);

    // Día equilibrado con pausas > 30 min entre reuniones
    const balancedAudit = analyzeDailyWorkloadAndBreaks({
      dateIso: '2026-12-29',
      events: [
        { summary: 'Standup', start: '2026-12-29T09:30:00.000Z', end: '2026-12-29T10:00:00.000Z' },
        { summary: 'Llamada cliente', start: '2026-12-29T11:30:00.000Z', end: '2026-12-29T12:15:00.000Z' }
      ]
    });
    assert.strictEqual(balancedAudit.overloadLevel, 'balanced');
    assert.strictEqual(balancedAudit.breakProposals.length, 0);

    // Tool bridge respeta el opt-in guardado en config-manager
    const bridgeDisabledRes = await ActionToolBridge.executeTool(
      'wellbeing_anti_burnout_audit',
      { dateIso: '2026-12-29' },
      wsDir,
      'req-t6-wb-off'
    );
    assert.strictEqual(bridgeDisabledRes.success, true);
    assert.strictEqual(bridgeDisabledRes.data.enabled, false);

    storedConsents = { antiBurnoutEnabled: true };
    const bridgeEnabledRes = await ActionToolBridge.executeTool(
      'wellbeing_anti_burnout_audit',
      { dateIso: '2026-12-29' },
      wsDir,
      'req-t6-wb-on'
    );
    assert.strictEqual(bridgeEnabledRes.success, true);
    assert.strictEqual(bridgeEnabledRes.data.enabled, true);

    // =========================================================
    // 2. BÓVEDA DE CONTINUIDAD / LEGADO DIGITAL CIFRADO AES-256-GCM
    // =========================================================
    const phrase12 = generateRecoveryPhrase12();
    const words = phrase12.split(/\s+/g).filter(Boolean);
    assert.strictEqual(words.length, 12);

    const sensitiveAccountHint = 'IBAN-ES91-SECRETO-EMPRESA';
    const sensitiveChannel = '+34699887766';
    const sensitiveInstructions = 'Contactar primero a gestoria y cerrar servidor principal.';

    const metaAfterSeal = continuityVaultService.sealContinuityVault({
      phrase12Words: phrase12,
      payload: {
        ownerName: 'Titular Principal',
        trustedContactName: 'Laura Pérez',
        trustedContactChannel: sensitiveChannel,
        emergencyInstructions: sensitiveInstructions,
        activeAccounts: [
          {
            service: 'Banca Principal',
            identifierOrHint: sensitiveAccountHint,
            recoveryLocation: 'Carpeta física azul en despacho'
          }
        ],
        recurringObligations: [
          {
            concept: 'Alquiler oficina',
            provider: 'Inmobiliaria Norte',
            notes: 'Se paga el día 1'
          }
        ]
      }
    });
    assert.strictEqual(metaAfterSeal.configured, true);
    assert.ok(metaAfterSeal.vaultId && metaAfterSeal.vaultId.startsWith('legacy_'));

    // Cero fuga en texto plano sobre el archivo sellado en disco
    const rawSealedFile = fs.readFileSync(metaAfterSeal.filePath, 'utf8');
    assert.ok(!rawSealedFile.includes(sensitiveAccountHint));
    assert.ok(!rawSealedFile.includes(sensitiveChannel));
    assert.ok(!rawSealedFile.includes(sensitiveInstructions));
    assert.ok(!rawSealedFile.includes(phrase12));

    // Frase errónea falla la verificación GCM
    assert.throws(
      () => continuityVaultService.unlockContinuityVault('brújula roble faro puerto estrella cauce cumbre sello puente trébol escudo falso'),
      /incorrecta|alterado/i
    );

    // Frase corta es rechazada antes de derivar
    assert.throws(() => continuityVaultService.unlockContinuityVault('corta clave'), /demasiado corta/i);

    // Frase exacta (incluso con mayúsculas o espacios extra) descifra fielmente
    const unlocked = continuityVaultService.unlockContinuityVault(`  ${phrase12.toUpperCase()}  `);
    assert.strictEqual(unlocked.trustedContactName, 'Laura Pérez');
    assert.strictEqual(unlocked.trustedContactChannel, sensitiveChannel);
    assert.strictEqual(unlocked.emergencyInstructions, sensitiveInstructions);
    assert.strictEqual(unlocked.activeAccounts[0].identifierOrHint, sensitiveAccountHint);

    // Policy Engine: meta & generate_phrase sin confirmación; seal & unlock SIEMPRE confirmación única
    const polMeta = capabilityPolicyEngine.evaluateTool({
      toolName: 'continuity_vault_manage',
      args: { operation: 'meta' },
      workspacePath: wsDir
    });
    assert.strictEqual(polMeta.decision, 'allow');

    const polSeal = capabilityPolicyEngine.evaluateTool({
      toolName: 'continuity_vault_manage',
      args: { operation: 'seal' },
      workspacePath: wsDir
    });
    assert.strictEqual(polSeal.decision, 'confirm');
    assert.strictEqual(polSeal.allowSession, false);

    const polUnlock = capabilityPolicyEngine.evaluateTool({
      toolName: 'continuity_vault_manage',
      args: { operation: 'unlock' },
      workspacePath: wsDir
    });
    assert.strictEqual(polUnlock.decision, 'confirm');
    assert.strictEqual(polUnlock.allowSession, false);

    // Ejecución real vía ActionToolBridge con denegación y aprobación humana
    ActionToolBridge.setApprovalHandler(async () => 'deny');
    const deniedUnlock = await ActionToolBridge.executeTool(
      'continuity_vault_manage',
      { operation: 'unlock', phrase12Words: phrase12 },
      wsDir,
      'req-t6-deny-unlock'
    );
    assert.strictEqual(deniedUnlock.success, false);

    let vaultConfirmCount = 0;
    ActionToolBridge.setApprovalHandler(async (req) => {
      vaultConfirmCount += 1;
      assert.strictEqual(req.toolName, 'continuity_vault_manage');
      assert.strictEqual(req.allowSession, false);
      return 'allow_once';
    });
    const approvedUnlock = await ActionToolBridge.executeTool(
      'continuity_vault_manage',
      { operation: 'unlock', phrase12Words: phrase12 },
      wsDir,
      'req-t6-allow-unlock'
    );
    assert.strictEqual(approvedUnlock.success, true);
    assert.strictEqual(vaultConfirmCount, 1);
    assert.strictEqual(approvedUnlock.data.trustedContactName, 'Laura Pérez');

    // Modo Emergencia bloquea sellar la bóveda
    await emergencyModeManager.activate({ reason: 'Test bloqueo Tanda 6' });
    assert.throws(
      () =>
        continuityVaultService.sealContinuityVault({
          phrase12Words: phrase12,
          payload: {
            ownerName: 'Titular',
            trustedContactName: 'Laura',
            trustedContactChannel: '123',
            emergencyInstructions: 'Test',
            activeAccounts: [],
            recurringObligations: []
          }
        }),
      /Modo Emergencia activo/i
    );
    emergencyModeManager.unfreeze();

    // =========================================================
    // 3. HOLO-HUD DE ACTUALIZACIONES WINDOWS (GENERADOR HTML SIN ELECTRON)
    // =========================================================
    // eslint-disable-next-line @typescript-eslint/no-var-requires
    const hud = require('../../../apps/desktop/main/holo-update-hud');
    const hudHtml = hud.buildHtml();
    assert.ok(hudHtml.includes('Actualizando Alpha Genesis'));
    assert.ok(hudHtml.includes('window.__alphaSetHud'));
    assert.ok(hudHtml.includes('orb-stage'));

    console.log('✅ All Tanda 6 Core, Wellbeing, Vault & Holo-HUD assertions passed!');
  } finally {
    try {
      ActionToolBridge.resetSessionApprovals();
      emergencyModeManager.unfreeze();
      fs.rmSync(tmpRoot, { recursive: true, force: true });
    } catch {}
  }
}

runTests().catch((err) => {
  console.error('❌ Tanda 6 test failed:', err);
  process.exit(1);
});
