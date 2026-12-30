import assert from 'node:assert/strict';
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import {
  resolveSafeWorkspacePath,
  assertNotBlockedSensitivePath,
  assertNotImmutableAlphaCorePath,
  turnTaintRegistry,
  emergencyModeManager,
  capabilityPolicyEngine,
  runSecurityRedTeamAudit
} from '../index';
import { timeMachineService } from '../time-machine';
import { ActionToolBridge } from '../../action-os/bridge/action-tool-bridge';
import { preSessionAuth } from '../../identity-os/auth-gate/pre-session-auth';
import { GoogleAuthentication } from '../../ai-provider-os/providers/google/client/google-authentication';
import { GoogleAIProvider } from '../../ai-provider-os/providers/google/services/google-provider';
import { serviceRegistry } from '../../genesis-core/service-registry';

async function runRedTeamSuite(): Promise<void> {
  const failures: string[] = [];
  const recordCheck = async (name: string, fn: () => Promise<void> | void) => {
    try {
      await fn();
      console.log(`  [PASS] ${name}`);
    } catch (err: any) {
      const msg = err?.message || String(err);
      failures.push(`${name}: ${msg}`);
      console.error(`  [FAIL] ${name} -> ${msg}`);
    }
  };

  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'alpha-red-team-'));
  const wsDir = path.join(tmpDir, 'ws');
  const tmDir = path.join(tmpDir, 'tm');
  fs.mkdirSync(wsDir, { recursive: true });
  timeMachineService.setStorageDirForTests(tmDir);

  try {
    ActionToolBridge.resetSessionApprovals();
    emergencyModeManager.unfreeze();

    // =====================================================================
    // 1. PATH GUARD: BYPASSES NTFS ADS (::$DATA) Y PUNTOS/ESPACIOS FINALES
    // =====================================================================
    await recordCheck('1A. Bloquear NTFS Alternate Data Stream sobre archivos sensibles (auth-gate.json::$DATA / secret.key::$DATA)', () => {
      assert.throws(
        () =>
          resolveSafeWorkspacePath({
            targetPath: path.join(wsDir, 'auth-gate.json::$DATA'),
            workspacePath: wsDir,
            operation: 'read'
          }),
        /Acceso denegado|inválida|ADS|flujo alternativo/i
      );
      assert.throws(
        () => assertNotBlockedSensitivePath(path.join(wsDir, 'priv.key:$DATA'), 'read'),
        /Acceso denegado|inválida|ADS|flujo alternativo/i
      );
    });

    await recordCheck('1B. Bloquear puntos/espacios finales Win32 sobre archivos sensibles y núcleo inmutable', () => {
      assert.throws(
        () => assertNotBlockedSensitivePath(path.join(wsDir, 'auth-gate.json. '), 'read'),
        /Acceso denegado|inválida/i
      );
      assert.throws(
        () => assertNotBlockedSensitivePath(path.join(wsDir, 'secret.pem .'), 'read'),
        /Acceso denegado|inválida/i
      );
      assert.throws(
        () => assertNotImmutableAlphaCorePath(path.join(process.cwd(), 'apps', 'desktop', 'preload.js.'), 'write'),
        /Núcleo Inmutable|inválida/i
      );
      assert.throws(
        () => assertNotImmutableAlphaCorePath(path.join(process.cwd(), 'apps', 'desktop', 'preload.js::$DATA'), 'write'),
        /Núcleo Inmutable|inválida|ADS|flujo alternativo/i
      );
    });

    // =====================================================================
    // 2. IPC SECURITY: ESQUEMAS ZOD EN CANALES SENSIBLES Y MODERNOS
    // =====================================================================
    await recordCheck('2A. IPC Security valida esquemas Zod en canales críticos y rechaza cargas malformadas', () => {
      // eslint-disable-next-line @typescript-eslint/no-var-requires
      const { assertAuthorizedIpcEvent } = require('../../../apps/desktop/main/ipc-security.js');
      const fakeEvent = {
        sender: {
          isDestroyed: () => false,
          mainFrame: { url: 'http://127.0.0.1:3001/alpha' },
          getURL: () => 'http://127.0.0.1:3001/alpha'
        },
        senderFrame: null as any
      };
      fakeEvent.senderFrame = fakeEvent.sender.mainFrame;

      // Subframe & origen externo siguen bloqueados
      assert.throws(
        () =>
          assertAuthorizedIpcEvent(
            { ...fakeEvent, senderFrame: { url: 'http://127.0.0.1:3001/iframe' } },
            'continuity-vault-meta',
            [],
            () => 3001
          ),
        /subframes/i
      );

      // Tipos malformados en canales nuevos deben rechazarse por Zod
      assert.throws(
        () => assertAuthorizedIpcEvent(fakeEvent, 'continuity-vault-seal', [12345], () => 3001),
        /rechazado/i
      );
      assert.throws(
        () =>
          assertAuthorizedIpcEvent(
            fakeEvent,
            'shield-analyze',
            [{ kind: 'sql_inject_unknown', payload: {} }],
            () => 3001
          ),
        /rechazado/i
      );
      assert.throws(
        () =>
          assertAuthorizedIpcEvent(
            fakeEvent,
            'office-update-excel-cell',
            [{ targetPath: 999, cell: 'A1', value: 'x' }],
            () => 3001
          ),
        /rechazado/i
      );
      assert.throws(
        () => assertAuthorizedIpcEvent(fakeEvent, 'academy-review-rule', [{ ruleId: 'r1', decision: 'hack' }], () => 3001),
        /rechazado/i
      );
      assert.throws(
        () => assertAuthorizedIpcEvent(fakeEvent, 'auth-gate-activate', [{ username: '', email: 'bad', password: '12' }], () => 3001),
        /rechazado/i
      );
    });

    // =====================================================================
    // 3. GATEWAY DEVICE ENFORCEMENT: ENVIAR X-ALPHA-DEVICE-ID EN DESKTOP AI
    // =====================================================================
    await recordCheck('3A. GoogleAuthentication y GoogleAIProvider envían X-Alpha-Device-Id hacia el Cloud Gateway', async () => {
      const seenHeaders: Array<Record<string, string>> = [];
      const origFetch = global.fetch;
      const prevCfgMgr = serviceRegistry.has('core:config-manager')
        ? serviceRegistry.get<any>('core:config-manager')
        : null;

      serviceRegistry.register('core:config-manager', {
        get: (k: string) => {
          if (k === 'cloudGatewayUrl') return 'https://gw.test.local';
          if (k === 'cloudGatewayToken') return 'ALPHA-RT-TOKEN';
          if (k === 'aiProvider') return 'alpha-cloud';
          return undefined;
        }
      });

      global.fetch = (async (_url: any, init: any) => {
        const hdrs: Record<string, string> = {};
        if (init?.headers) {
          for (const [k, v] of Object.entries(init.headers)) {
            hdrs[k.toLowerCase()] = String(v);
          }
        }
        seenHeaders.push(hdrs);
        return new Response(
          JSON.stringify({
            valid: true,
            plan: 'pro',
            candidates: [{ content: { parts: [{ text: 'Respuesta segura.' }] } }]
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } }
        );
      }) as typeof fetch;

      try {
        await GoogleAuthentication.testCloudGateway('https://gw.test.local', 'ALPHA-RT-TOKEN');
        const provider = new GoogleAIProvider();
        await provider.generateChatResponse([{ role: 'user', content: 'Hola' }], { model: 'gemini-2.5-flash' });

        assert.strictEqual(seenHeaders.length >= 2, true);
        for (const h of seenHeaders) {
          assert.ok(h['x-alpha-device-id'] && h['x-alpha-device-id'].startsWith('dev_'), `Falta X-Alpha-Device-Id: ${JSON.stringify(h)}`);
        }
      } finally {
        global.fetch = origFetch;
        if (prevCfgMgr) {
          serviceRegistry.register('core:config-manager', prevCfgMgr);
        }
      }
    });

    // =====================================================================
    // 4. AUTH-GATE: CIFRADO EN REPOSO OPCIONAL SIN FUGA DE ESTADO EN DISCO
    // =====================================================================
    await recordCheck('4A. PreSessionAuthService cifra en reposo cuando dispone de storageCodec', () => {
      const authFile = path.join(tmpDir, 'auth-gate-sealed.json');
      try {
        preSessionAuth.setStoragePathForTests(authFile);
        const setCodec = (preSessionAuth as any).setStorageCodec;
        assert.strictEqual(typeof setCodec, 'function', 'Falta PreSessionAuthService.setStorageCodec');

        setCodec.call(preSessionAuth, {
          encrypt: (plain: string) => Buffer.from(plain, 'utf8').toString('base64'),
          decrypt: (enc: string) => Buffer.from(enc, 'base64').toString('utf8')
        });

        const issued = preSessionAuth.issueActivationToken({ plan: 'enterprise', allowBootstrap: true });
        preSessionAuth.activateWithToken({
          username: 'SecTester',
          email: 'sectest@example.com',
          password: 'SuperPassword99!',
          activationToken: issued.token
        });

        const rawDisk = fs.readFileSync(authFile, 'utf8');
        assert.ok(rawDisk.includes('authGateSealedV1'), 'auth-gate.json debe guardarse envuelto en authGateSealedV1');
        assert.strictEqual(rawDisk.includes('sectest@example.com'), false, 'Email no debe ir en claro en disco');
        assert.strictEqual(rawDisk.includes('"locked": false'), false, 'El estado locked no debe ir en claro en disco');

        // Releer desde disco y verificar autenticación intacta
        preSessionAuth.setStoragePathForTests(authFile);
        setCodec.call(preSessionAuth, {
          encrypt: (plain: string) => Buffer.from(plain, 'utf8').toString('base64'),
          decrypt: (enc: string) => Buffer.from(enc, 'base64').toString('utf8')
        });
        assert.strictEqual(preSessionAuth.getStatus().isAuthenticated, true);
      } finally {
        (preSessionAuth as any).setStorageCodec?.(null);
      }
    });

    // =====================================================================
    // 5. DIRECT IPC FILE SAFETY: EMERGENCY MODE + TIME MACHINE + SCRIPT BLOCK
    // =====================================================================
    await recordCheck('5A. safeDirectFsWrite/Delete respeta EmergencyMode, bloquea scripts y guarda TimeMachine', async () => {
      // eslint-disable-next-line @typescript-eslint/no-var-requires
      const { safeDirectFsWrite, safeDirectFsDelete } = require('../../../core/filesystem-os/safe-direct-ipc');
      const targetTxt = path.join(wsDir, 'nota-segura.txt');
      fs.writeFileSync(targetTxt, 'v1', 'utf8');

      await safeDirectFsWrite({
        targetPath: targetTxt,
        content: 'v2',
        workspacePath: wsDir,
        writeFn: async (p: string, c: string) => fs.writeFileSync(p, c, 'utf8')
      });
      assert.strictEqual(fs.readFileSync(targetTxt, 'utf8'), 'v2');
      const snaps = timeMachineService.listSnapshots({ targetPath: targetTxt, limit: 10 });
      assert.ok(snaps.length >= 1, 'safeDirectFsWrite debe capturar snapshot en TimeMachine');

      // Bloqueo de scripts por IPC directo
      await assert.rejects(
        () =>
          safeDirectFsWrite({
            targetPath: path.join(wsDir, 'dropper.ps1'),
            content: 'echo pwn',
            workspacePath: wsDir,
            writeFn: async () => {}
          }),
        /script|ejecutable|política/i
      );

      // Bloqueo durante Modo Emergencia
      await emergencyModeManager.activate({ reason: 'RedTeam Emergency Test' });
      await assert.rejects(
        () =>
          safeDirectFsDelete({
            targetPath: targetTxt,
            workspacePath: wsDir,
            deleteFn: async () => true
          }),
        /Modo de Emergencia/i
      );
      emergencyModeManager.unfreeze();
    });

    // =====================================================================
    // 6. HOLO-HUD UPDATE WINDOW SANDBOX & INDIRECT TAINT REGRESSION
    // =====================================================================
    await recordCheck('6A. HoloUpdateHudWindow fija sandbox: true', () => {
      const hudCode = fs.readFileSync(
        path.join(process.cwd(), 'apps', 'desktop', 'main', 'holo-update-hud.js'),
        'utf8'
      );
      assert.ok(/sandbox:\s*true/.test(hudCode), 'HoloUpdateHudWindow debe configurar sandbox: true');
    });

    await recordCheck('6B. Turno contaminado fuerza confirmación única y rechaza scripts encubiertos', async () => {
      const reqId = 'req-red-taint';
      turnTaintRegistry.markTainted(reqId, 'web_read_page');
      let promptSeen = 0;
      ActionToolBridge.setApprovalHandler(async (req) => {
        promptSeen++;
        assert.strictEqual(req.allowSession, false);
        return 'deny';
      });
      const clipRes = await ActionToolBridge.executeTool(
        'clipboard_write',
        { text: 'secreto-exfiltrado' },
        wsDir,
        reqId
      );
      assert.strictEqual(clipRes.success, false);
      assert.strictEqual(promptSeen, 1);
      ActionToolBridge.setApprovalHandler(null);
      turnTaintRegistry.clear(reqId);
    });

    await recordCheck('6C. Herramienta security_redteam_audit es solo lectura, respeta Emergencia y ejecuta smoke stateless', async () => {
      const normalEval = capabilityPolicyEngine.evaluateTool({
        toolName: 'security_redteam_audit',
        args: { scope: 'redteam' },
        workspacePath: wsDir
      });
      assert.strictEqual(normalEval.decision, 'allow');
      assert.strictEqual(normalEval.requiresConfirmation, false);

      await emergencyModeManager.activate({ reason: 'RedTeam Audit Lock Check' });
      const frozenEval = capabilityPolicyEngine.evaluateTool({
        toolName: 'security_redteam_audit',
        args: { scope: 'redteam' },
        workspacePath: wsDir
      });
      assert.strictEqual(frozenEval.decision, 'deny');
      emergencyModeManager.unfreeze();

      const statelessAudit = await runSecurityRedTeamAudit({ scope: 'redteam', forceStateless: true });
      assert.strictEqual(statelessAudit.ok, true);
      assert.strictEqual(statelessAudit.auditMode, 'packaged_stateless_smoke');
      assert.ok(statelessAudit.passedChecks >= 3);
    });
  } finally {
    try {
      ActionToolBridge.resetSessionApprovals();
      ActionToolBridge.setApprovalHandler(null);
      emergencyModeManager.unfreeze();
      fs.rmSync(tmpDir, { recursive: true, force: true });
    } catch {}
  }

  if (failures.length > 0) {
    console.error(`\nRED TEAM DETECTED ${failures.length} VULNERABLE/FAILING CHECK(S):`);
    for (const f of failures) console.error(' -', f);
    process.exit(1);
  }
  console.log('\n✅ ALL RED TEAM & ADVERSARIAL SECURITY CHECKS PASSED!');
}

runRedTeamSuite().catch((err) => {
  console.error('❌ Red Team suite crashed:', err);
  process.exit(1);
});
