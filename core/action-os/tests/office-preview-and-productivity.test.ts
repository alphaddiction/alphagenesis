import assert from 'node:assert/strict';
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import ExcelJS from 'exceljs';
import PDFDocument from 'pdfkit';
import '../../genesis-core/index';
import { ActionToolBridge } from '../bridge/action-tool-bridge';
import {
  renderOfficeLivePreview,
  sanitizeWordPreviewHtml,
  updateOfficeExcelCells
} from '../executors/office-preview-service';
import { NotionExecutor, type NotionFetchProvider } from '../executors/notion-executor';
import { GoogleOAuthService, type GoogleFetchProvider } from '../executors/google-oauth-service';
import { GoogleWorkspaceExecutor } from '../executors/google-workspace-executor';
import { agendaReminderService } from '../timers/agenda-reminder-service';
import {
  extractMeetingStructureFallback,
  meetingService
} from '../meetings/meeting-service';
import {
  buildDeterministicBriefing,
  routineBriefingService
} from '../timers/routine-briefing-service';
import {
  capabilityPolicyEngine,
  isUntrustedExternalTool,
  turnTaintRegistry
} from '../../security-os/policy-engine';

function mockJsonResponse(data: unknown, status = 200): Response {
  return new Response(JSON.stringify(data), {
    status,
    headers: { 'Content-Type': 'application/json' }
  });
}

async function runTests(): Promise<void> {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'alpha-v020-productivity-'));
  const meetingsFile = path.join(tmpDir, 'meetings.json');
  const routinesFile = path.join(tmpDir, 'routines.json');
  const remindersFile = path.join(tmpDir, 'reminders.json');

  try {
    ActionToolBridge.resetSessionApprovals();

    // =========================================================================
    // 1. OFIMATICA LIVE PREVIEW + EDICION QUIRURGICA DE EXCEL + XSS WORD/PDF
    // =========================================================================
    const xlsxPath = path.join(tmpDir, 'presupuesto_vivo.xlsx');
    const wb = new ExcelJS.Workbook();
    const ws1 = wb.addWorksheet('Presupuesto');
    ws1.getCell('A1').value = 'Partida';
    ws1.getCell('B1').value = 'Cantidad';
    ws1.getCell('C1').value = 'Precio';
    ws1.getCell('D1').value = 'Subtotal';
    ws1.getCell('A2').value = 'Servidores Cloud';
    ws1.getCell('B2').value = 2;
    ws1.getCell('C2').value = 150;
    ws1.getCell('D2').value = { formula: 'B2*C2', result: 300 };
    ws1.getCell('D2').font = { bold: true };
    ws1.getCell('A3').value = 'TOTAL';
    ws1.getCell('D3').value = { formula: 'SUM(D2:D2)', result: 300 };
    const ws2 = wb.addWorksheet('Notas');
    ws2.getCell('A1').value = 'Conservar esta hoja';
    await wb.xlsx.writeFile(xlsxPath);

    const preview1 = await renderOfficeLivePreview({ targetPath: xlsxPath, workspacePath: tmpDir });
    assert.equal(preview1.kind, 'spreadsheet');
    assert.deepEqual(preview1.sheetNames, ['Presupuesto', 'Notas']);
    assert.equal(preview1.activeSheet, 'Presupuesto');
    assert.equal(preview1.editableCells, true);
    const row2 = preview1.rows?.find((r) => r.rowNumber === 2);
    assert.ok(row2);
    assert.equal(row2.cells.find((c) => c.ref === 'D2')?.displayValue, '300');

    // Edición quirúrgica de celda B2 via updateOfficeExcelCells -> fórmula D2 debe recalcular en preview
    const editRes = await updateOfficeExcelCells({
      targetPath: xlsxPath,
      sheetName: 'Presupuesto',
      updates: [{ cell: 'B2', value: 4 }],
      workspacePath: tmpDir
    });
    assert.equal(editRes.updated, true);
    assert.equal(editRes.updatedCells.length, 1);

    const preview2 = await renderOfficeLivePreview({ targetPath: xlsxPath, workspacePath: tmpDir });
    const row2After = preview2.rows?.find((r) => r.rowNumber === 2);
    assert.equal(row2After?.cells.find((c) => c.ref === 'B2')?.rawValue, 4);
    assert.equal(row2After?.cells.find((c) => c.ref === 'D2')?.displayValue, '600');

    // Verificar conservación intacta de segunda hoja y estilos
    const verifyWb = new ExcelJS.Workbook();
    await verifyWb.xlsx.readFile(xlsxPath);
    assert.equal(verifyWb.getWorksheet('Notas')?.getCell('A1').value, 'Conservar esta hoja');
    assert.equal(verifyWb.getWorksheet('Presupuesto')?.getCell('D2').font?.bold, true);

    // Edición quirúrgica desde ActionToolBridge ('office_edit_excel_cells') + Security Policy gate
    let approvalPrompts = 0;
    ActionToolBridge.setApprovalHandler(async (req) => {
      if (req.toolName === 'office_edit_excel_cells') {
        approvalPrompts += 1;
      }
      return 'allow_once';
    });

    const bridgeEdit = await ActionToolBridge.executeTool(
      'office_edit_excel_cells',
      {
        path: 'presupuesto_vivo.xlsx',
        sheetName: 'Presupuesto',
        updates: [{ cell: 'C2', value: 200 }]
      },
      tmpDir
    );
    assert.equal(bridgeEdit.success, true, bridgeEdit.error);
    assert.equal(approvalPrompts, 1);
    const preview3 = await renderOfficeLivePreview({ targetPath: xlsxPath, workspacePath: tmpDir });
    assert.equal(preview3.rows?.find((r) => r.rowNumber === 2)?.cells.find((c) => c.ref === 'D2')?.displayValue, '800');

    const policyEdit = capabilityPolicyEngine.evaluateTool({
      toolName: 'office_edit_excel_cells',
      args: { path: 'presupuesto_vivo.xlsx', updates: [{ cell: 'B2', value: 5 }] },
      workspacePath: tmpDir
    });
    assert.equal(policyEdit.decision, 'confirm');
    assert.equal(policyEdit.requiresConfirmation, true);

    const policyBlockedEnv = capabilityPolicyEngine.evaluateTool({
      toolName: 'office_edit_excel_cells',
      args: { path: '.env.local', updates: [{ cell: 'A1', value: 'x' }] },
      workspacePath: tmpDir
    });
    assert.equal(policyBlockedEnv.decision, 'deny');

    // Word XSS sanitizer
    const dirtyHtml =
      '<h1>Acta</h1><script>alert("xss")</script><p onclick="evil()" onmouseover="x()">Contenido seguro</p><a href="javascript:steal()">link</a><img src="x" onerror="pwn()">';
    const cleanHtml = sanitizeWordPreviewHtml(dirtyHtml);
    assert.equal(cleanHtml.includes('<script'), false);
    assert.equal(cleanHtml.includes('onclick'), false);
    assert.equal(cleanHtml.includes('javascript:'), false);
    assert.equal(cleanHtml.includes('<img'), false);
    assert.equal(cleanHtml.includes('Contenido seguro'), true);

    // Word & PDF real preview
    const docxPath = path.join(tmpDir, 'nota_prueba.docx');
    const wRes = await ActionToolBridge.executeTool(
      'office_create_word',
      {
        outputPath: docxPath,
        title: 'Informe Q1 Alpha',
        sections: [{ heading: 'Resumen', paragraphs: ['Todo al día y verificado.'] }]
      },
      tmpDir
    );
    assert.equal(wRes.success, true, wRes.error);
    const wordPreview = await renderOfficeLivePreview({ targetPath: docxPath, workspacePath: tmpDir });
    assert.equal(wordPreview.kind, 'word');
    assert.ok(wordPreview.sanitizedHtml?.includes('Informe Q1 Alpha'));
    assert.ok(wordPreview.plainText?.includes('Todo al día'));

    const pdfPath = path.join(tmpDir, 'acta_muestra.pdf');
    await new Promise<void>((resolve, reject) => {
      const doc = new PDFDocument();
      const stream = fs.createWriteStream(pdfPath);
      doc.pipe(stream);
      doc.fontSize(14).text('Contrato de prueba Alpha v0.2.0');
      doc.end();
      stream.on('finish', () => resolve());
      stream.on('error', reject);
    });
    const pdfPreview = await renderOfficeLivePreview({ targetPath: pdfPath, workspacePath: tmpDir });
    assert.equal(pdfPreview.kind, 'pdf');
    assert.ok((pdfPreview.pdfPageCount || 0) >= 1);
    assert.ok(pdfPreview.pdfBase64 && pdfPreview.pdfBase64.length > 50);

    // =========================================================================
    // 2. MODO REUNIONES (SEGMENTS, FALLBACK, AI, EXPORT WORD/PDF, NOTION, CALENDAR)
    // =========================================================================
    meetingService.setStoragePathForTests(meetingsFile);
    agendaReminderService.setStoragePathForTests(remindersFile);

    const fallbackExtracted = extractMeetingStructureFallback(
      'Acuerdo: Lanzar v0.2.0 el viernes.\nTarea: Alberto debe revisar pruebas mañana.\nSeguimiento: Reunión de cierre el lunes a las 10:00',
      'Comité Producto',
      [{ id: 's1', timestamp: new Date().toISOString(), text: 'Confirmado presupuesto final', isDecision: true }]
    );
    assert.ok(fallbackExtracted.decisions.length >= 2);
    assert.ok(fallbackExtracted.actionItems.length >= 1);
    assert.ok(fallbackExtracted.followUpEvents.length >= 1);

    meetingService.setAiExtractForTests(async () =>
      JSON.stringify({
        title: 'Sprint Review 0.2.0',
        executiveSummary: 'Se validó la vista previa Office en vivo y el briefing diario.',
        decisions: ['Aprobar release v0.2.0 para Windows y Android'],
        actionItems: [
          { task: 'Publicar notas de versión', owner: 'Alberto', deadline: 'Hoy 18:00', dueAtIso: '2026-12-28T18:00:00' }
        ],
        followUpEvents: [{ title: 'Revisión post-release', startAt: '2026-12-29T10:00:00', durationMinutes: 30 }]
      })
    );

    const session = meetingService.startMeeting({ title: 'Sprint Review' });
    meetingService.appendTranscriptSegment({
      meetingId: session.meetingId,
      speaker: 'Alberto',
      text: 'Aprobamos el lanzamiento de Alpha 0.2.0',
      isDecision: true
    });
    const finalized = await meetingService.finalizeAndAnalyzeMeeting({ meetingId: session.meetingId });
    assert.equal(finalized.status, 'ready');
    assert.equal(finalized.title, 'Sprint Review 0.2.0');
    assert.equal(finalized.decisions[0], 'Aprobar release v0.2.0 para Windows y Android');
    assert.equal(finalized.actionItems[0].owner, 'Alberto');

    const docxExport = await meetingService.exportMeetingDocument({
      meetingId: session.meetingId,
      format: 'word',
      workspacePath: tmpDir
    });
    assert.ok(fs.existsSync(docxExport.path));
    const exportedWordPreview = await renderOfficeLivePreview({ targetPath: docxExport.path, workspacePath: tmpDir });
    assert.equal(exportedWordPreview.kind, 'word');
    assert.ok(exportedWordPreview.plainText?.includes('Sprint Review 0.2.0'));

    const pdfExport = await meetingService.exportMeetingDocument({
      meetingId: session.meetingId,
      format: 'pdf',
      workspacePath: tmpDir
    });
    assert.ok(fs.existsSync(pdfExport.path));

    // Mock Notion + Google Calendar
    NotionExecutor.setTokenResolverForTests(() => 'ntn_test_token');
    let notionCreated = false;
    NotionExecutor.setFetchForTests((async (url: RequestInfo | URL, init?: RequestInit) => {
      const u = String(url);
      if (u.endsWith('/pages') && init?.method === 'POST') {
        notionCreated = true;
        return mockJsonResponse({ id: 'notion_page_123', url: 'https://notion.so/notion_page_123' });
      }
      if (u.endsWith('/search')) {
        return mockJsonResponse({
          results: [
            {
              object: 'page',
              id: '11111111-1111-1111-1111-111111111111',
              last_edited_time: '2026-12-27T08:00:00Z',
              properties: { title: { type: 'title', title: [{ plain_text: 'Roadmap v0.2.0' }] } }
            }
          ]
        });
      }
      return mockJsonResponse({ id: 'page_parent_1' });
    }) as NotionFetchProvider);

    const notionExport = await meetingService.exportMeetingToNotion({ meetingId: session.meetingId });
    assert.equal(notionCreated, true);
    assert.equal(notionExport.url, 'https://notion.so/notion_page_123');

    GoogleOAuthService.setTokenResolverForTests(() => ({
      enabled: true,
      accessToken: 'google_access_valid',
      expiresAt: Date.now() + 3600_000,
      email: 'alberto@example.com'
    }));
    let calendarCreated = 0;
    GoogleWorkspaceExecutor.setFetchForTests((async (url: RequestInfo | URL, init?: RequestInit) => {
      const u = String(url);
      const method = (init?.method || 'GET').toUpperCase();
      if (u.includes('/calendar/v3/calendars/primary/events') && method === 'POST') {
        calendarCreated += 1;
        return mockJsonResponse({ id: `gcal_evt_${calendarCreated}`, htmlLink: 'https://calendar.google.com/evt' });
      }
      if (u.includes('/calendar/v3/calendars/primary/events')) {
        return mockJsonResponse({
          items: [{ id: 'ev1', summary: 'Daily Sync Producto', start: { dateTime: '2026-12-27T09:30:00+01:00' } }]
        });
      }
      if (u.includes('/gmail/v1/users/me/messages?')) {
        return mockJsonResponse({ messages: [{ id: 'gm1' }] });
      }
      if (u.includes('/gmail/v1/users/me/messages/gm1')) {
        return mockJsonResponse({
          id: 'gm1',
          labelIds: ['UNREAD'],
          snippet: 'Propuesta aprobada',
          payload: {
            headers: [
              { name: 'Subject', value: 'Confirmación firma cliente' },
              { name: 'From', value: 'cliente@empresa.com' }
            ]
          }
        });
      }
      return mockJsonResponse({});
    }) as GoogleFetchProvider);

    const followUps = await meetingService.scheduleMeetingFollowUps({
      meetingId: session.meetingId,
      createCalendarEvents: true
    });
    assert.ok(followUps.remindersCreated >= 1);
    assert.ok(followUps.calendarEventsCreated >= 1);
    assert.ok(calendarCreated >= 1);

    // Bridge + Policy checks para meeting_minutes
    const policyMeetingLocal = capabilityPolicyEngine.evaluateTool({
      toolName: 'meeting_minutes',
      args: { operation: 'analyze_and_export', format: 'word', outputPath: 'Reuniones/nueva.docx' },
      workspacePath: tmpDir
    });
    assert.equal(policyMeetingLocal.decision, 'allow');

    const policyMeetingNotion = capabilityPolicyEngine.evaluateTool({
      toolName: 'meeting_minutes',
      args: { operation: 'analyze_and_export', exportToNotion: true, meetingId: session.meetingId },
      workspacePath: tmpDir
    });
    assert.equal(policyMeetingNotion.decision, 'confirm');

    const listBridge = await ActionToolBridge.executeTool('meeting_minutes', { operation: 'list' }, tmpDir);
    assert.equal(listBridge.success, true, listBridge.error);
    assert.ok(Array.isArray(listBridge.data.meetings) && listBridge.data.meetings.length >= 1);

    // =========================================================================
    // 3. RUTINAS AUTOMATICAS / BRIEFING DIARIO + SCHEDULER ANTI-DUPLICADOS + TAINT
    // =========================================================================
    routineBriefingService.setStoragePathForTests(routinesFile);
    assert.equal(isUntrustedExternalTool('routine_briefing'), true);

    const detBriefing = buildDeterministicBriefing(
      {
        events: [{ summary: 'Comité 10:00', start: '2026-12-27T10:00:00+01:00' }],
        emails: [{ subject: 'Factura diciembre', from: 'proveedores@test.com', snippet: 'Adjunta', unread: true }],
        notionItems: [{ title: 'Roadmap 2027' }],
        reminders: [{ title: 'Llamar a gestoría', startAt: '2026-12-27T12:00:00+01:00' }]
      },
      'Briefing de la mañana',
      'Alberto'
    );
    assert.ok(detBriefing.markdownSummary.includes('Comité 10:00'));
    assert.ok(detBriefing.markdownSummary.includes('Factura diciembre'));
    assert.ok(detBriefing.spokenScript.includes('Buenos días, Alberto'));

    routineBriefingService.setContextCollectorForTests(null);
    routineBriefingService.setAiSummarizeForTests(async () => null);
    const savedRoutine = routineBriefingService.upsertRoutine({
      routineId: 'morning_briefing',
      enabled: true,
      timeHHmm: '08:30',
      daysOfWeek: [0, 1, 2, 3, 4, 5, 6]
    });
    assert.equal(savedRoutine.enabled, true);

    const delivered: string[] = [];
    routineBriefingService.setBriefingHandler((report) => {
      delivered.push(report.briefingId);
    });

    const beforeHour = new Date(2026, 11, 27, 8, 15, 0);
    const dueBefore = await routineBriefingService.pollDueRoutines(beforeHour, 'Alberto');
    assert.equal(dueBefore.length, 0);

    const afterHour = new Date(2026, 11, 27, 8, 35, 0);
    const dueAt = await routineBriefingService.pollDueRoutines(afterHour, 'Alberto');
    assert.equal(dueAt.length, 1);
    assert.equal(dueAt[0].counts.eventsCount, 1);
    assert.equal(dueAt[0].counts.emailsCount, 1);
    assert.equal(dueAt[0].counts.notionCount, 1);
    assert.ok(dueAt[0].counts.remindersCount >= 1);
    assert.equal(delivered.length, 1);

    const secondPollSameDay = await routineBriefingService.pollDueRoutines(afterHour, 'Alberto');
    assert.equal(secondPollSameDay.length, 0);

    const taintReqId = 'req-briefing-taint';
    turnTaintRegistry.clear(taintReqId);
    const toolBriefing = await ActionToolBridge.executeTool('routine_briefing', { operation: 'run_now' }, tmpDir, taintReqId);
    assert.equal(toolBriefing.success, true, toolBriefing.error);
    assert.ok(toolBriefing.data.markdownSummary.includes('Daily Sync Producto'));
    assert.equal(turnTaintRegistry.isTainted(taintReqId), true);

    console.log('✅ office-preview-and-productivity.test.ts: TODAS LAS PRUEBAS PASARON.');
  } finally {
    ActionToolBridge.setApprovalHandler(null);
    ActionToolBridge.resetSessionApprovals();
    turnTaintRegistry.clear('req-briefing-taint');
    meetingService.setStoragePathForTests(null);
    meetingService.setAiExtractForTests(null);
    routineBriefingService.stopWatcher();
    routineBriefingService.setStoragePathForTests(null);
    routineBriefingService.setBriefingHandler(null);
    routineBriefingService.setAiSummarizeForTests(null);
    routineBriefingService.setContextCollectorForTests(null);
    agendaReminderService.setStoragePathForTests(null);
    NotionExecutor.setTokenResolverForTests(null);
    NotionExecutor.setFetchForTests(null);
    GoogleOAuthService.setTokenResolverForTests(null);
    GoogleWorkspaceExecutor.setFetchForTests(null);
    try {
      fs.rmSync(tmpDir, { recursive: true, force: true });
    } catch {}
  }
}

runTests().catch((err) => {
  console.error('❌ Error en office-preview-and-productivity.test.ts:', err);
  process.exit(1);
});
