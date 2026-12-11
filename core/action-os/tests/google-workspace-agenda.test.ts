import assert from 'assert';
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import '../../genesis-core/index';
import { ActionToolBridge } from '../bridge/action-tool-bridge';
import { GoogleOAuthService, GoogleFetchProvider } from '../executors/google-oauth-service';
import { GoogleWorkspaceExecutor, buildRawGmailMessage } from '../executors/google-workspace-executor';
import { agendaReminderService } from '../timers/agenda-reminder-service';

function mockJsonResponse(data: unknown, status = 200): Response {
  return new Response(JSON.stringify(data), {
    status,
    headers: { 'Content-Type': 'application/json' }
  });
}

function encodeBase64Url(text: string): string {
  return Buffer.from(text, 'utf8').toString('base64').replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/g, '');
}

async function runTests() {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'alpha-google-agenda-'));
  const reminderFile = path.join(tmpDir, 'agenda-reminders.json');
  const requests: Array<{ url: string; method: string; body: Record<string, unknown> | null }> = [];
  const firedAlerts: Array<{ source: string; title: string; message: string }> = [];

  try {
    // 1. Codificación RFC 2822 + UTF-8 para Gmail
    const rawMime = buildRawGmailMessage({
      to: 'amigo@example.com',
      subject: 'Reunión mañana sobre Alpha',
      body: 'Hola, quedamos a las 17:30.'
    });
    const decodedMime = Buffer.from(rawMime.replace(/-/g, '+').replace(/_/g, '/'), 'base64').toString('utf8');
    assert.ok(decodedMime.includes('To: amigo@example.com'));
    assert.ok(decodedMime.includes('Subject: =?UTF-8?B?'));
    assert.ok(decodedMime.includes('Hola, quedamos a las 17:30.'));

    // 2. Estado desconectado vs conectado y puertas de seguridad (ApprovalGate)
    GoogleOAuthService.setTokenResolverForTests(() => ({ enabled: false }));
    const withoutGoogle = ActionToolBridge.getToolDeclarations({ googleEnabled: false });
    assert.strictEqual(withoutGoogle.some((t) => t.name === 'google_calendar_create_event'), false);
    assert.strictEqual(withoutGoogle.some((t) => t.name === 'reminder_schedule_datetime'), true);

    const store: Record<string, unknown> = {
      googleEnabled: true,
      googleClientId: 'test-client-id.apps.googleusercontent.com',
      googleClientSecret: 'test-secret',
      googleAccessToken: 'expired_token',
      googleRefreshToken: 'valid_refresh_token',
      googleAccessExpiresAt: Date.now() - 10_000,
      googleUserEmail: 'alberto@gmail.com'
    };

    GoogleOAuthService.setTokenResolverForTests(null);
    GoogleOAuthService.setPersistenceAdapter({
      getConfig: () => ({
        googleEnabled: Boolean(store.googleEnabled),
        googleClientId: String(store.googleClientId || ''),
        googleClientSecret: String(store.googleClientSecret || ''),
        googleAccessToken: String(store.googleAccessToken || ''),
        googleRefreshToken: String(store.googleRefreshToken || ''),
        googleAccessExpiresAt: Number(store.googleAccessExpiresAt || 0),
        googleUserEmail: String(store.googleUserEmail || '')
      }),
      saveConfig: (patch) => {
        Object.assign(store, patch);
      }
    });

    const withGoogle = ActionToolBridge.getToolDeclarations();
    assert.strictEqual(withGoogle.some((t) => t.name === 'google_calendar_create_event'), true);
    assert.strictEqual(withGoogle.some((t) => t.name === 'google_gmail_send'), true);
    assert.strictEqual(ActionToolBridge.isSensitiveTool('google_calendar_create_event'), true);
    assert.strictEqual(ActionToolBridge.isSensitiveTool('google_calendar_update_event'), true);
    assert.strictEqual(ActionToolBridge.isSensitiveTool('google_calendar_delete_event'), true);
    assert.strictEqual(ActionToolBridge.isSensitiveTool('google_gmail_send'), true);
    assert.strictEqual(ActionToolBridge.isSensitiveTool('google_gmail_create_draft'), false);
    assert.strictEqual(ActionToolBridge.isSensitiveTool('google_calendar_list_events'), false);

    // 3. Mock HTTP para OAuth refresh, Google Calendar y Gmail
    const soonStartIso = new Date(Date.now() + 8 * 60_000).toISOString();
    const soonEndIso = new Date(Date.now() + 68 * 60_000).toISOString();

    const mockFetch: GoogleFetchProvider = (async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      const method = (init?.method || 'GET').toUpperCase();
      let parsedBody: Record<string, unknown> | null = null;
      if (init?.body && String(init.body).startsWith('{')) {
        parsedBody = JSON.parse(String(init.body)) as Record<string, unknown>;
      }
      requests.push({ url, method, body: parsedBody });

      if (url === 'https://oauth2.googleapis.com/token' && method === 'POST') {
        return mockJsonResponse({
          access_token: 'fresh_google_access_token',
          expires_in: 3600
        });
      }

      if (url.startsWith('https://www.googleapis.com/calendar/v3/calendars/primary/events') && method === 'GET') {
        return mockJsonResponse({
          items: [
            {
              id: 'evt_dentist_01',
              summary: 'Dentista revisión',
              start: { dateTime: soonStartIso },
              end: { dateTime: soonEndIso },
              location: 'Clínica Centro',
              status: 'confirmed',
              htmlLink: 'https://calendar.google.com/event?eid=evt_dentist_01'
            }
          ]
        });
      }

      if (url === 'https://www.googleapis.com/calendar/v3/calendars/primary/events' && method === 'POST') {
        return mockJsonResponse({
          id: 'evt_created_02',
          summary: parsedBody?.summary,
          start: parsedBody?.start,
          end: parsedBody?.end,
          location: parsedBody?.location || '',
          htmlLink: 'https://calendar.google.com/event?eid=evt_created_02'
        });
      }

      if (url.endsWith('/events/evt_created_02') && method === 'PATCH') {
        return mockJsonResponse({
          id: 'evt_created_02',
          summary: parsedBody?.summary || 'Actualizado',
          start: parsedBody?.start || { dateTime: soonStartIso },
          end: parsedBody?.end || { dateTime: soonEndIso }
        });
      }

      if (url.endsWith('/events/evt_created_02') && method === 'DELETE') {
        return new Response(null, { status: 204 });
      }

      if (url.startsWith('https://gmail.googleapis.com/gmail/v1/users/me/messages?') && method === 'GET') {
        return mockJsonResponse({
          messages: [{ id: 'msg_001', threadId: 'thr_001' }]
        });
      }

      if (url.includes('/messages/msg_001?format=metadata')) {
        return mockJsonResponse({
          id: 'msg_001',
          threadId: 'thr_001',
          snippet: 'Hola Alberto, te confirmo la reunión...',
          labelIds: ['UNREAD', 'INBOX'],
          payload: {
            headers: [
              { name: 'Subject', value: 'Confirmación reunión' },
              { name: 'From', value: 'carlos@example.com' },
              { name: 'Date', value: 'Fri, 11 Dec 2026 12:00:00 +0100' }
            ]
          }
        });
      }

      if (url.includes('/messages/msg_001?format=full')) {
        return mockJsonResponse({
          id: 'msg_001',
          threadId: 'thr_001',
          payload: {
            headers: [
              { name: 'Subject', value: 'Confirmación reunión' },
              { name: 'From', value: 'carlos@example.com' },
              { name: 'To', value: 'alberto@gmail.com' }
            ],
            parts: [
              { mimeType: 'text/plain', body: { data: encodeBase64Url('Nos vemos mañana a las 17:00.') } },
              { filename: 'agenda.pdf', body: { size: 1024 } }
            ]
          }
        });
      }

      if (url.endsWith('/drafts') && method === 'POST') {
        return mockJsonResponse({ id: 'draft_001', message: { id: 'msg_draft_001', threadId: 'thr_001' } });
      }

      if (url.endsWith('/messages/send') && method === 'POST') {
        return mockJsonResponse({ id: 'msg_sent_001', threadId: 'thr_001' });
      }

      return mockJsonResponse({ error: { message: 'Not found' } }, 404);
    }) as GoogleFetchProvider;

    GoogleOAuthService.setFetchForTests(mockFetch);
    GoogleWorkspaceExecutor.setFetchForTests(mockFetch);

    // Probar refresco automático + listado de eventos
    const listCal = await ActionToolBridge.executeTool('google_calendar_list_events', {}, process.cwd());
    assert.strictEqual(listCal.success, true);
    assert.strictEqual(listCal.data.events[0].summary, 'Dentista revisión');
    assert.strictEqual(store.googleAccessToken, 'fresh_google_access_token');

    // Denegar creación en Calendar por ApprovalGate
    ActionToolBridge.setApprovalHandler(async () => 'deny');
    const deniedCal = await ActionToolBridge.executeTool(
      'google_calendar_create_event',
      { summary: 'Reunión secreta', start: '2026-12-20T18:00:00' },
      process.cwd()
    );
    assert.strictEqual(deniedCal.success, false);
    assert.strictEqual(deniedCal.deniedByUser, true);

    // Permitir creación, modificación y borrado en Calendar
    ActionToolBridge.setApprovalHandler(async () => 'allow_once');
    const createdCal = await ActionToolBridge.executeTool(
      'google_calendar_create_event',
      {
        summary: 'Reunión Alpha con socio',
        start: '2026-12-20T18:00:00',
        location: 'Oficina Madrid',
        reminderMinutes: 30
      },
      process.cwd()
    );
    assert.strictEqual(createdCal.success, true);
    assert.strictEqual(createdCal.data.id, 'evt_created_02');
    assert.deepStrictEqual(createdCal.data.remindersMinutes, [30, 10]);

    const updatedCal = await ActionToolBridge.executeTool(
      'google_calendar_update_event',
      { eventId: 'evt_created_02', summary: 'Reunión Alpha actualizada' },
      process.cwd()
    );
    assert.strictEqual(updatedCal.success, true);
    assert.strictEqual(updatedCal.data.summary, 'Reunión Alpha actualizada');

    const deletedCal = await ActionToolBridge.executeTool(
      'google_calendar_delete_event',
      { eventId: 'evt_created_02' },
      process.cwd()
    );
    assert.strictEqual(deletedCal.success, true);
    assert.strictEqual(deletedCal.data.deleted, true);

    // Probar Gmail búsqueda, lectura y borrador (sin bloqueo de envío)
    const searchMail = await ActionToolBridge.executeTool('google_gmail_search', { query: 'reunión' }, process.cwd());
    assert.strictEqual(searchMail.success, true);
    assert.strictEqual(searchMail.data.messages[0].subject, 'Confirmación reunión');
    assert.strictEqual(searchMail.data.messages[0].unread, true);

    const readMail = await ActionToolBridge.executeTool('google_gmail_read', { messageId: 'msg_001' }, process.cwd());
    assert.strictEqual(readMail.success, true);
    assert.strictEqual(readMail.data.body, 'Nos vemos mañana a las 17:00.');
    assert.deepStrictEqual(readMail.data.attachments, ['agenda.pdf']);

    ActionToolBridge.setApprovalHandler(async () => 'deny');
    const draftMail = await ActionToolBridge.executeTool(
      'google_gmail_create_draft',
      { to: 'carlos@example.com', subject: 'Borrador prueba', body: 'Texto borrador' },
      process.cwd()
    );
    assert.strictEqual(draftMail.success, true);
    assert.strictEqual(draftMail.data.draftId, 'draft_001');

    // Envío de correo SIEMPRE bloqueado si se deniega en ApprovalGate
    const deniedSend = await ActionToolBridge.executeTool(
      'google_gmail_send',
      { to: 'carlos@example.com', subject: 'Confirmado', body: 'Allí nos vemos.' },
      process.cwd()
    );
    assert.strictEqual(deniedSend.success, false);
    assert.strictEqual(deniedSend.deniedByUser, true);

    ActionToolBridge.setApprovalHandler(async () => 'allow_once');
    const sentMail = await ActionToolBridge.executeTool(
      'google_gmail_send',
      { to: 'carlos@example.com', subject: 'Confirmado', body: 'Allí nos vemos.' },
      process.cwd()
    );
    assert.strictEqual(sentMail.success, true);
    assert.strictEqual(sentMail.data.sent, true);

    // 4. AgendaReminderService: persistencia por fecha/hora + vigilante Calendar + deduplicación
    agendaReminderService.setStoragePathForTests(reminderFile);
    agendaReminderService.setAlertHandler((alert) => {
      firedAlerts.push({ source: alert.source, title: alert.title, message: alert.message });
    });

    const futureIso = new Date(Date.now() + 5 * 60_000).toISOString();
    const schedRes = await ActionToolBridge.executeTool(
      'reminder_schedule_datetime',
      {
        title: 'Llamar al médico',
        startAt: futureIso,
        notifyMinutesBefore: 10
      },
      process.cwd()
    );
    assert.strictEqual(schedRes.success, true);
    assert.ok(fs.existsSync(reminderFile));

    const firstPoll = await agendaReminderService.pollDueAlerts(Date.now() + 2000, true);
    assert.ok(firstPoll.some((a) => a.source === 'local-reminder' && a.title === 'Llamar al médico'));
    assert.ok(firstPoll.some((a) => a.source === 'google-calendar' && a.title === 'Dentista revisión'));

    // Segunda pasada inmediata no debe duplicar ni el local ni el evento de Calendar
    const secondPoll = await agendaReminderService.pollDueAlerts(Date.now() + 3000, true);
    assert.strictEqual(secondPoll.length, 0);

    // 5. Modo Gateway OAuth Broker: refresco sin Client ID ni Client Secret en el cliente
    const gwStore: Record<string, unknown> = {
      googleEnabled: true,
      googleAuthMode: 'gateway',
      cloudGatewayUrl: 'https://gateway.example.workers.dev',
      cloudGatewayToken: 'ALPHA-AMIGO-01',
      googleAccessToken: 'old_gw_token',
      googleRefreshToken: 'gw_refresh_token',
      googleAccessExpiresAt: Date.now() - 5000
    };
    GoogleOAuthService.setPersistenceAdapter({
      getConfig: () => ({
        googleEnabled: Boolean(gwStore.googleEnabled),
        googleAuthMode: String(gwStore.googleAuthMode || ''),
        cloudGatewayUrl: String(gwStore.cloudGatewayUrl || ''),
        cloudGatewayToken: String(gwStore.cloudGatewayToken || ''),
        googleAccessToken: String(gwStore.googleAccessToken || ''),
        googleRefreshToken: String(gwStore.googleRefreshToken || ''),
        googleAccessExpiresAt: Number(gwStore.googleAccessExpiresAt || 0)
      }),
      saveConfig: (patch) => Object.assign(gwStore, patch)
    });

    const gwFetch: GoogleFetchProvider = (async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      const authHeader = new Headers(init?.headers || {}).get('Authorization');
      if (url === 'https://gateway.example.workers.dev/v1/oauth/google/config') {
        assert.strictEqual(authHeader, 'Bearer ALPHA-AMIGO-01');
        return mockJsonResponse({ ok: true, configured: true, clientId: 'gw-client-999.apps.googleusercontent.com' });
      }
      if (url === 'https://gateway.example.workers.dev/v1/oauth/google/refresh') {
        assert.strictEqual(authHeader, 'Bearer ALPHA-AMIGO-01');
        return mockJsonResponse({ access_token: 'gw_refreshed_token', expires_in: 3600 });
      }
      return mockJsonResponse({ error: 'unexpected' }, 400);
    }) as GoogleFetchProvider;

    const gwCfg = await GoogleOAuthService.fetchGatewayOAuthConfig(
      'https://gateway.example.workers.dev',
      'ALPHA-AMIGO-01',
      gwFetch
    );
    assert.strictEqual(gwCfg.configured, true);
    assert.strictEqual(gwCfg.clientId, 'gw-client-999.apps.googleusercontent.com');

    const freshGwToken = await GoogleOAuthService.getValidAccessToken(gwFetch);
    assert.strictEqual(freshGwToken, 'gw_refreshed_token');
    assert.strictEqual(gwStore.googleAccessToken, 'gw_refreshed_token');

    console.log('ALL GOOGLE WORKSPACE & AGENDA REMINDER TESTS PASSED');
  } finally {
    agendaReminderService.stopWatcher();
    agendaReminderService.setAlertHandler(null);
    agendaReminderService.setStoragePathForTests(null);
    GoogleWorkspaceExecutor.setFetchForTests(null);
    GoogleOAuthService.setFetchForTests(null);
    GoogleOAuthService.setTokenResolverForTests(null);
    GoogleOAuthService.setPersistenceAdapter(null);
    ActionToolBridge.setApprovalHandler(null);
    ActionToolBridge.resetSessionApprovals();
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
}

runTests().catch((err) => {
  console.error('GOOGLE WORKSPACE & AGENDA TESTS FAILED:', err);
  process.exit(1);
});
