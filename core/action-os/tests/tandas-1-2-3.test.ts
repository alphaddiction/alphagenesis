import assert from 'assert';
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import ExcelJS from 'exceljs';
import { ActionToolBridge } from '../bridge/action-tool-bridge';
import { academyStore, detectTeachingCandidate } from '../../knowledge/academy-store';
import { timeMachineService } from '../../security-os/time-machine';
import { emergencyModeManager } from '../../security-os/emergency-mode';
import { WhatsAppExecutor } from '../executors/whatsapp-executor';
import {
  verifyIbanMod97,
  scanPhishingAndIban,
  auditContractDiff,
  crossCheckContradictions,
  buildCouncilOfThreePerspectives,
  parseLegalFinePrint
} from '../executors/intelligence-shields';
import { radarMonthlyGaps, radarSubscriptionsAndAnomalies } from '../executors/financial-radar';
import { scheduledMissionsService } from '../timers/scheduled-missions-service';
import { customSkillsRegistry } from '../skills/custom-skills-registry';
import { DesktopUiPilotExecutor } from '../executors/desktop-ui-pilot';
import { UserModelManager } from '../../user-model/user-model-manager';
import { capabilityPolicyEngine } from '../../security-os/policy-engine';
import '../index';

async function runTests() {
  const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'alpha-tandas-123-'));
  const wsDir = path.join(tmpRoot, 'ws');
  fs.mkdirSync(wsDir, { recursive: true });

  const tmDir = path.join(tmpRoot, 'tm');
  const acDir = path.join(tmpRoot, 'academy');
  const missDir = path.join(tmpRoot, 'missions');
  const skillsDir = path.join(tmpRoot, 'skills');
  const umDir = path.join(tmpRoot, 'um');

  timeMachineService.setStorageDirForTests(tmDir);
  academyStore.setStorageDirForTests(acDir);
  scheduledMissionsService.setStorageDirForTests(missDir);
  customSkillsRegistry.setStorageDirForTests(skillsDir);
  const userModel = new UserModelManager({ baseDir: umDir });

  try {
    ActionToolBridge.resetSessionApprovals();
    emergencyModeManager.unfreeze();

    // =========================================================
    // TANDA 1: Cadena 1-Frase, WhatsApp Cloud API, Gasto Excel + Dossier PDF
    // =========================================================
    // 1A. Cadena con un paso denegado se bloquea entera antes de ejecutar
    const blockedChain = await ActionToolBridge.executeTool(
      'chain_plan_execute',
      {
        planTitle: 'Cadena ilegal',
        steps: [
          { label: 'Leer .env', toolName: 'filesystem_read', arguments: { path: '.env.local' } }
        ]
      },
      wsDir,
      'req-chain-deny'
    );
    assert.strictEqual(blockedChain.success, false);
    assert.strictEqual(blockedChain.blockedByPolicy, true);

    // 1B. Cadena de creación segura en workspace nuevo ejecuta sin fricción innecesaria (0 confirmaciones)
    let chainPromptCount = 0;
    ActionToolBridge.setApprovalHandler(async (req) => {
      chainPromptCount += 1;
      assert.strictEqual(req.toolName, 'chain_plan_execute');
      assert.strictEqual(req.allowSession, false);
      return 'allow_once';
    });

    const chainRes = await ActionToolBridge.executeTool(
      'chain_plan_execute',
      {
        planTitle: 'Crear hoja de gastos nueva y leer hoja',
        steps: [
          {
            label: 'Apuntar factura gasolina',
            toolName: 'office_append_expense_row',
            arguments: {
              outputPath: 'Gastos_Q4.xlsx',
              date: '2026-12-28',
              vendor: 'Repsol',
              concept: 'Combustible visita cliente',
              baseAmount: 100,
              ivaPercent: 21
            }
          },
          {
            label: 'Leer Excel resultante',
            toolName: 'office_read_document',
            arguments: { path: 'Gastos_Q4.xlsx' }
          }
        ]
      },
      wsDir,
      'req-chain-ok'
    );
    assert.strictEqual(chainRes.success, true, chainRes.error);
    assert.strictEqual(chainPromptCount, 0);
    assert.strictEqual(chainRes.data.completedSteps, 2);

    // 1B-bis. Cadena sobre archivo EXISTENTE (modificación + lectura) pide UNA única confirmación global
    const sensitiveChainRes = await ActionToolBridge.executeTool(
      'chain_plan_execute',
      {
        planTitle: 'Actualizar gasto en Excel existente y releer',
        steps: [
          {
            label: 'Añadir dieta en Excel existente',
            toolName: 'office_append_expense_row',
            arguments: {
              outputPath: 'Gastos_Q4.xlsx',
              vendor: 'Café Central',
              concept: 'Desayuno reunión',
              baseAmount: 20,
              ivaPercent: 10
            }
          },
          {
            label: 'Leer total actualizado',
            toolName: 'office_read_document',
            arguments: { path: 'Gastos_Q4.xlsx' }
          }
        ]
      },
      wsDir,
      'req-chain-sensitive'
    );
    assert.strictEqual(sensitiveChainRes.success, true, sensitiveChainRes.error);
    assert.strictEqual(chainPromptCount, 1);

    // Verificar fórmulas reales y tercera fila de gastos + Time Machine snapshot
    let approveCount = 0;
    ActionToolBridge.setApprovalHandler(async () => {
      approveCount += 1;
      return 'allow_once';
    });
    const append2 = await ActionToolBridge.executeTool(
      'office_append_expense_row',
      {
        outputPath: 'Gastos_Q4.xlsx',
        vendor: 'Papelería Sol',
        concept: 'Material oficina',
        baseAmount: 50,
        ivaPercent: 21
      },
      wsDir,
      'req-exp-2'
    );
    assert.strictEqual(append2.success, true, append2.error);
    assert.strictEqual(approveCount, 1);
    assert.ok(append2.data.snapshotId);

    const wb = new ExcelJS.Workbook();
    await wb.xlsx.readFile(path.join(wsDir, 'Gastos_Q4.xlsx'));
    const sheet = wb.getWorksheet('Gastos')!;
    assert.strictEqual(sheet.getRow(2).getCell(2).value, 'Repsol');
    assert.strictEqual(sheet.getRow(3).getCell(2).value, 'Café Central');
    assert.strictEqual(sheet.getRow(4).getCell(2).value, 'Papelería Sol');
    assert.strictEqual(sheet.getRow(5).getCell(1).value, 'TOTAL');
    assert.ok(String((sheet.getRow(5).getCell(5).value as any)?.formula || '').includes('SUM(E2:E4)'));

    // 1C. Dossier PDF con imagen PNG real
    const tinyPng = Buffer.from(
      'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8DwHwAFBQIAX8jx0gAAAABJRU5ErkJggg==',
      'base64'
    );
    const photoPath = path.join(wsDir, 'obra1.png');
    fs.writeFileSync(photoPath, tinyPng);

    const dossierRes = await ActionToolBridge.executeTool(
      'office_create_photo_dossier_pdf',
      {
        outputPath: 'Parte_Obra.pdf',
        title: 'Parte Técnico Visita',
        clientOrSite: 'Nave Norte',
        summary: 'Instalación revisada y cableado verificado.',
        imagePaths: ['obra1.png'],
        captions: ['Cuadro eléctrico']
      },
      wsDir,
      'req-dossier'
    );
    assert.strictEqual(dossierRes.success, true, dossierRes.error);
    assert.strictEqual(dossierRes.data.photosEmbedded, 1);
    assert.ok(fs.existsSync(path.join(wsDir, 'Parte_Obra.pdf')));

    // 1D. WhatsApp Cloud API (mock fetch + single confirm mandatory)
    const waCalls: Array<{ url: string; method: string; body: any }> = [];
    WhatsAppExecutor.setConfigResolver(() => ({
      phoneNumberId: '109876543210',
      accessToken: 'wa-test-secret-token'
    }));
    WhatsAppExecutor.setFetchImplForTests(async (url, init) => {
      waCalls.push({ url, method: init?.method || 'GET', body: init?.body });
      if (url.endsWith('/media')) {
        return {
          ok: true,
          status: 200,
          text: async () => '{"id":"media_999"}',
          json: async () => ({ id: 'media_999' })
        };
      }
      return {
        ok: true,
        status: 200,
        text: async () => '{"messages":[{"id":"wamid.abc123"}]}',
        json: async () => ({ messages: [{ id: 'wamid.abc123' }] })
      };
    });

    // Política nunca permite allow_session en whatsapp_send_message
    const waPolicyEval = capabilityPolicyEngine.evaluateTool({
      toolName: 'whatsapp_send_message',
      args: { to: '+34600112233', message: 'Hola' },
      workspacePath: wsDir
    });
    assert.strictEqual(waPolicyEval.decision, 'confirm');
    assert.strictEqual(waPolicyEval.allowSession, false);

    const waSendRes = await ActionToolBridge.executeTool(
      'whatsapp_send_message',
      {
        to: '+34 600 11 22 33',
        documentPath: 'Parte_Obra.pdf',
        caption: 'Adjunto el parte en PDF.'
      },
      wsDir,
      'req-wa'
    );
    assert.strictEqual(waSendRes.success, true, waSendRes.error);
    assert.strictEqual(waSendRes.data.type, 'document');
    assert.strictEqual(waSendRes.data.messageId, 'wamid.abc123');
    assert.strictEqual(waCalls.length, 2);

    WhatsAppExecutor.setConfigResolver(null);
    WhatsAppExecutor.setFetchImplForTests(null);

    // =========================================================
    // TANDA 2: Alpha Academy, Style Cloner, Time Machine, Escudos
    // =========================================================
    // 2A. Academy: reglas pendientes NUNCA se inyectan en prompt hasta aprobarse
    const pendingRule = academyStore.addRule({
      title: 'Margen mínimo',
      content: 'Aplicar siempre un margen mínimo del 18% en obras.',
      status: 'pending'
    });
    assert.strictEqual(academyStore.buildApprovedPromptBlock(), '');

    // Detector automático en conversación devuelve sugerencia
    const detected = detectTeachingCandidate('Recuerda que siempre aplicamos IVA del 21% a empresas.');
    assert.ok(detected && detected.content.includes('IVA'));

    // Herramienta academy approve exige confirmación puntual (no auto-aprobable en secreto)
    const acEval = capabilityPolicyEngine.evaluateTool({
      toolName: 'academy_manage_rules',
      args: { operation: 'approve', ruleId: pendingRule.ruleId },
      workspacePath: wsDir
    });
    assert.strictEqual(acEval.decision, 'confirm');
    assert.strictEqual(acEval.allowSession, false);

    academyStore.reviewRule(pendingRule.ruleId, 'approve');
    assert.ok(academyStore.buildApprovedPromptBlock().includes('margen mínimo del 18%'));

    const roleplayRes = academyStore.evaluateRoleplayResponse({
      scenario: 'Cliente pide rebaja',
      responseDraft: 'Te aplicamos un margen mínimo ajustado por las obras previstas.'
    });
    assert.strictEqual(roleplayRes.scorePct, 100);

    // 2B. Clonador de estilo en UserModelManager
    const clonedProfile = await userModel.extractStyleFromSamples('u1', [
      'Buenas Carlos,\n\nTe paso el presupuesto revisado para esta semana.\n\nUn abrazo,',
      'Buenas Marta,\n\nLo vemos mañana a primera hora.\n\nUn abrazo,'
    ]);
    assert.strictEqual(clonedProfile.styleClone?.typicalGreeting, 'Buenas Carlos,');
    assert.strictEqual(clonedProfile.styleClone?.typicalClosing, 'Un abrazo,');

    // 2C. Máquina del Tiempo: snapshot -> edit -> diff -> undo restaura exactamente
    const contractFile = path.join(wsDir, 'contrato.txt');
    fs.writeFileSync(contractFile, 'Tarifa base: 1000 EUR\nDuración: 12 meses\n', 'utf8');

    const writeRes = await ActionToolBridge.executeTool(
      'filesystem_write',
      {
        path: 'contrato.txt',
        content: 'Tarifa base: 1850 EUR\nDuración: 24 meses\nRenovación automática obligatoria\n'
      },
      wsDir,
      'req-write-undo'
    );
    assert.strictEqual(writeRes.success, true, writeRes.error);
    const snapId = writeRes.data.snapshotId;
    assert.ok(snapId);

    const diffRes = await timeMachineService.diffSnapshot(snapId);
    assert.strictEqual(diffRes.format, 'text');
    assert.ok(diffRes.addedCount >= 2);

    const undoToolRes = await ActionToolBridge.executeTool(
      'office_time_machine_undo',
      { snapshotId: snapId },
      wsDir,
      'req-undo'
    );
    assert.strictEqual(undoToolRes.success, true, undoToolRes.error);
    assert.strictEqual(
      fs.readFileSync(contractFile, 'utf8'),
      'Tarifa base: 1000 EUR\nDuración: 12 meses\n'
    );

    // 2D. IBAN MOD-97 + Anti-Phishing histórico
    assert.strictEqual(verifyIbanMod97('ES9121000418450200051332').validMod97, true);
    assert.strictEqual(verifyIbanMod97('ES9921000418450200051332').validMod97, false);

    fs.writeFileSync(
      path.join(wsDir, 'Factura_Norte_2026_11.txt'),
      'Proveedor: Norte S.L.\nIBAN: ES9121000418450200051332\nImporte: 500 €',
      'utf8'
    );
    const phishRes = scanPhishingAndIban({
      text: 'Hola, cambio de cuenta bancaria urgente para hoy mismo: pagar al nuevo IBAN ES6000491500051234567892 en http://192.168.1.55/login',
      senderEmail: 'pagos@gmail.com',
      claimedName: 'Norte',
      workspacePath: wsDir
    });
    assert.ok(phishRes.riskLevel === 'critical' || phishRes.riskLevel === 'high');
    assert.ok(phishRes.historicalIbanMismatches.length >= 1);

    // 2E. Inspector contratos, Contradicciones, Consejo 3 Mentes y Letra Pequeña
    const contractDiff = auditContractDiff({
      textA: 'Precio 1000 EUR mensual.\nPenalización 0%.',
      textB: 'Precio 1350 EUR mensual.\nPenalización 25% y renovación automática.'
    });
    assert.ok(contractDiff.riskyAddedClauses.length >= 1);
    assert.ok(contractDiff.amountsB.includes(1350));

    const contr = crossCheckContradictions({
      topic: 'Norte',
      workspacePath: wsDir,
      extraNotes: 'El comercial dijo 950 € pero en factura Norte hay 500 €'
    });
    assert.ok(contr.contradictions.some((c) => c.kind === 'price_mismatch'));

    const council = buildCouncilOfThreePerspectives({
      dilemma: 'Contratar nueva herramienta CRM',
      budgetOrAmountEuros: 1200,
      monthlyImpactEuros: 300
    });
    assert.strictEqual(council.perspectives.length, 3);
    assert.strictEqual(council.financialMetrics.estimatedPaybackMonths, 4);

    const legal = parseLegalFinePrint(
      'Notificación AEAT Agencia Tributaria. Expediente: AEAT-2026-9912. Requerimiento por importe de 420,50 €. Plazo de 10 días hábiles desde el 15/12/2026.'
    );
    assert.ok(legal.organismo.includes('AEAT'));
    assert.strictEqual(legal.importeEuros, 420.5);
    assert.strictEqual(legal.plazoDiasHabiles, 10);

    // =========================================================
    // TANDA 3: Radar Financiero, Misiones, Auto-Skills, Piloto Visual
    // =========================================================
    fs.writeFileSync(path.join(wsDir, 'Alquiler_2026_10.pdf'), 'ok', 'utf8');
    fs.writeFileSync(path.join(wsDir, 'Alquiler_2026_11.pdf'), 'ok', 'utf8');
    const gaps = radarMonthlyGaps({ workspacePath: wsDir, targetMonth: '2026-12' });
    assert.ok(gaps.missingInTargetMonth.some((m) => m.entity.includes('alquiler')));

    const subRadar = radarSubscriptionsAndAnomalies({
      entries: [
        { date: '2026-11-01', merchant: 'CloudBox Pro', amount: 20 },
        { date: '2026-12-01', merchant: 'CloudBox Pro', amount: 28 },
        { date: '2026-12-01', merchant: 'CloudBox Pro', amount: 28 }
      ]
    });
    assert.strictEqual(subRadar.priceHikes.length, 1);
    assert.strictEqual(subRadar.priceHikes[0].increasePct, 40);
    assert.strictEqual(subRadar.possibleDuplicates.length, 1);

    scheduledMissionsService.setRunner(async (m) => ({ summary: `Ejecutada ${m.title}` }));
    const m = scheduledMissionsService.upsertMission({
      title: 'Radar Lunes',
      prompt: 'Revisa huecos del mes',
      scheduleType: 'daily',
      timeHHmm: '08:00',
      daysOfWeek: [0, 1, 2, 3, 4, 5, 6],
      enabled: true
    });
    const mDone = await scheduledMissionsService.runMissionNow(m.missionId);
    assert.strictEqual(mDone.lastStatus, 'ok');

    const skill = customSkillsRegistry.upsertSkill({
      name: 'Cierre Mensual',
      triggerPhrase: 'cierre mensual',
      stepsTemplate: ['Revisar huecos', 'Generar Excel']
    });
    assert.ok(customSkillsRegistry.buildSkillsPromptHint().includes(skill.skillId));

    // Piloto Visual UI con mock runner + Emergency Freeze block
    const uiEval = capabilityPolicyEngine.evaluateTool({
      toolName: 'desktop_ui_act',
      args: { action: 'click_point', x: 100, y: 200 },
      workspacePath: wsDir
    });
    assert.strictEqual(uiEval.decision, 'confirm');
    assert.strictEqual(uiEval.allowSession, false);

    const pilot = new DesktopUiPilotExecutor();
    DesktopUiPilotExecutor.setRunnerForTests(async () =>
      JSON.stringify([{ ProcessName: 'notepad', pid: 4321, title: 'Sin título - Bloc de notas' }])
    );
    const wins = await pilot.inspectWindows();
    assert.strictEqual(wins[0].processName, 'notepad');

    await emergencyModeManager.activate({ reason: 'test' });
    await assert.rejects(() => pilot.inspectWindows(), /Emergencia/);
    DesktopUiPilotExecutor.setRunnerForTests(null);
    emergencyModeManager.unfreeze();

    // TANDA 3B: Parser balanceado y aritmética segura de LiveCanvasWidget (con arreglos [] internos)
    const { stripAndParseAlphaWidgets, evaluateSafeArithmetic } = require('../../../shared/utils/live-widget-parser');
    const parsedWidget = stripAndParseAlphaWidgets(
      'Aquí tienes tu simulador:\n[ALPHA_WIDGET|{"type":"calculator","title":"Presupuesto IVA","inputs":[{"id":"base","label":"Base","value":1000,"min":0,"max":5000}],"formula":{"label":"Total","expr":"base * 1.21","unit":"€"}}]'
    );
    assert.strictEqual(parsedWidget.cleanText, 'Aquí tienes tu simulador:');
    assert.strictEqual(parsedWidget.widgets.length, 1);
    assert.strictEqual(parsedWidget.widgets[0].inputs.length, 1);
    assert.strictEqual(evaluateSafeArithmetic('base * 1.21 + 50', { base: 1000 }), 1260);

    console.log('✅ All Tandas 1-3 unit & security tests passed.');
  } finally {
    ActionToolBridge.resetSessionApprovals();
    ActionToolBridge.setApprovalHandler(null);
    scheduledMissionsService.setRunner(null);
    emergencyModeManager.unfreeze();
    fs.rmSync(tmpRoot, { recursive: true, force: true });
  }
}

runTests().catch((err) => {
  console.error('❌ Test failed:', err);
  process.exit(1);
});
