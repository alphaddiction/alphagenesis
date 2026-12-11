import assert from 'assert';
import '../../genesis-core/index';
import { configManager } from '../../genesis-core';
import { ActionToolBridge } from '../bridge/action-tool-bridge';
import { ClipboardExecutor } from '../executors/clipboard-executor';
import { ScreenCaptureExecutor } from '../executors/screen-capture-executor';
import { BrowserExecutor } from '../executors/browser-executor';
import { NotificationExecutor } from '../executors/notification-executor';
import { desktopTimerService } from '../timers/desktop-timer-service';
import { GoogleRequestMapper } from '../../ai-provider-os/providers/google/mapping/google-request-mapper';
import { matchInstantVoiceCommand } from '../../../src/lib/voice-commands';

async function runTests() {
  let mockClipboard = '';

  try {
    // 1. Portapapeles real (escrito y leído por ActionToolBridge)
    ClipboardExecutor.setBackendForTests({
      readText: () => mockClipboard,
      writeText: (txt) => {
        mockClipboard = txt;
      }
    });

    const writeRes = await ActionToolBridge.executeTool(
      'clipboard_write',
      { text: 'Error TS2304 en Alpha Desktop' },
      process.cwd()
    );
    assert.strictEqual(writeRes.success, true);
    assert.strictEqual(mockClipboard, 'Error TS2304 en Alpha Desktop');

    const readRes = await ActionToolBridge.executeTool('clipboard_read', {}, process.cwd());
    assert.strictEqual(readRes.success, true);
    assert.strictEqual(readRes.data.text, 'Error TS2304 en Alpha Desktop');
    assert.strictEqual(readRes.data.truncated, false);
    assert.strictEqual(readRes.data.empty, false);

    // Truncado seguro si se copian más de 32000 caracteres
    mockClipboard = 'A'.repeat(35000);
    const largeRead = await ActionToolBridge.executeTool('clipboard_read', {}, process.cwd());
    assert.strictEqual(largeRead.success, true);
    assert.strictEqual(largeRead.data.truncated, true);
    assert.strictEqual(largeRead.data.totalLength, 35000);
    assert.strictEqual(largeRead.data.text.length, 32000);

    // 2. Screen Capture requiere aprobación de ActionOS y respeta consentimientos
    ScreenCaptureExecutor.setCaptureProvider(async ({ target, windowTitle }) => ({
      sourceName: windowTitle || 'Pantalla Principal',
      target,
      mimeType: 'image/jpeg',
      width: 1280,
      height: 720,
      base64: Buffer.from('fake-jpeg-bytes').toString('base64'),
      byteLength: 15
    }));

    ActionToolBridge.setApprovalHandler(async () => 'deny');
    const deniedCapture = await ActionToolBridge.executeTool(
      'screen_capture_analyze',
      { target: 'screen' },
      process.cwd()
    );
    assert.strictEqual(deniedCapture.success, false);
    assert.strictEqual(deniedCapture.deniedByUser, true);

    // Bloqueo por consentimiento desactivado aunque se apruebe
    ActionToolBridge.setApprovalHandler(async () => 'allow_once');
    configManager.loadInitialConfigs({
      user: {
        userConsents: { screenCapture: false }
      }
    });
    const blockedByConsent = await ActionToolBridge.executeTool(
      'screen_capture_analyze',
      { target: 'screen' },
      process.cwd()
    );
    assert.strictEqual(blockedByConsent.success, false);
    assert.match(blockedByConsent.error, /desactivada/i);

    // Flujo aprobado con consentimiento habilitado
    configManager.loadInitialConfigs({
      user: {
        userConsents: { screenCapture: true }
      }
    });
    const okCapture = await ActionToolBridge.executeTool(
      'screen_capture_analyze',
      { target: 'window', windowTitle: 'Visual Studio Code' },
      process.cwd()
    );
    assert.strictEqual(okCapture.success, true);
    assert.strictEqual(okCapture.data.captured, true);
    assert.strictEqual(okCapture.data.sourceName, 'Visual Studio Code');
    assert.ok(okCapture.attachment?.data);
    assert.strictEqual(okCapture.attachment?.mimeType, 'image/jpeg');
    // El attachment transitorio debe haberse consumido una sola vez y data no debe incluir base64
    assert.strictEqual(JSON.stringify(okCapture.data).includes('base64'), false);
    assert.strictEqual(ScreenCaptureExecutor.takeAttachment(okCapture.data.captureId), null);

    // 3. GoogleRequestMapper debe adjuntar inlineData en el turno functionResponse
    const mapped = GoogleRequestMapper.mapRequest([
      { role: 'user', content: 'Mira mi pantalla' },
      {
        role: 'assistant',
        content: '',
        toolCalls: [{ id: '1', name: 'screen_capture_analyze', arguments: { target: 'screen' } }]
      },
      {
        role: 'function',
        name: 'screen_capture_analyze',
        content: JSON.stringify(okCapture.data),
        attachments: [okCapture.attachment]
      }
    ]);

    const lastTurn = mapped.contents[mapped.contents.length - 1];
    assert.strictEqual(lastTurn.role, 'user');
    assert.strictEqual(lastTurn.parts[0].functionResponse.name, 'screen_capture_analyze');
    assert.strictEqual(lastTurn.parts[1].inlineData.mimeType, 'image/jpeg');
    assert.strictEqual(lastTurn.parts[1].inlineData.data, okCapture.attachment.data);

    // 4. BrowserExecutor real: bloqueo SSRF en direcciones locales y extracción limpia HTML
    const ssrfBlocked = await ActionToolBridge.executeTool(
      'web_read_page',
      { url: 'http://127.0.0.1:3001/alpha' },
      process.cwd()
    );
    assert.strictEqual(ssrfBlocked.success, false);
    assert.match(ssrfBlocked.error, /seguridad|locales/i);

    BrowserExecutor.setFetchForTests((async () =>
      new Response(
        '<html><head><title>Docs Alpha</title><style>body{}</style></head><body><h1>Guía</h1><script>alert(1)</script><p>Texto real de prueba.</p></body></html>',
        { status: 200, headers: { 'Content-Type': 'text/html; charset=utf-8' } }
      )) as unknown as typeof fetch);

    const webRead = await ActionToolBridge.executeTool(
      'web_read_page',
      { url: 'https://example.com/docs' },
      process.cwd()
    );
    assert.strictEqual(webRead.success, true);
    assert.strictEqual(webRead.data.title, 'Docs Alpha');
    assert.ok(webRead.data.content.includes('Texto real de prueba.'));
    assert.ok(!webRead.data.content.includes('alert(1)'));

    let openedExternal = '';
    BrowserExecutor.setExternalOpener((u) => {
      openedExternal = u;
    });
    ActionToolBridge.setApprovalHandler(async () => 'deny');
    const deniedOpen = await ActionToolBridge.executeTool(
      'open_external_url',
      { url: 'https://github.com/alphaddiction/alphagenesis' },
      process.cwd()
    );
    assert.strictEqual(deniedOpen.success, false);
    assert.strictEqual(deniedOpen.deniedByUser, true);

    ActionToolBridge.setApprovalHandler(async () => 'allow_once');
    const okOpen = await ActionToolBridge.executeTool(
      'open_external_url',
      { url: 'https://github.com/alphaddiction/alphagenesis' },
      process.cwd()
    );
    assert.strictEqual(okOpen.success, true);
    assert.strictEqual(openedExternal, 'https://github.com/alphaddiction/alphagenesis');

    // 5. Temporizadores reales + NotificationExecutor nativo
    let nativeNotifTitle = '';
    NotificationExecutor.setNotificationProvider(({ title }) => {
      nativeNotifTitle = title;
    });
    const notifRes = await ActionToolBridge.executeTool(
      'system_notification',
      { title: 'Aviso Test', body: 'Todo OK' },
      process.cwd()
    );
    assert.strictEqual(notifRes.success, true);
    assert.strictEqual(nativeNotifTitle, 'Aviso Test');

    const tmrRes = await ActionToolBridge.executeTool(
      'timer_set',
      { title: 'Revisar deploy', minutes: 10 },
      process.cwd()
    );
    assert.strictEqual(tmrRes.success, true);
    assert.strictEqual(tmrRes.data.delaySeconds, 600);
    const listRes = await ActionToolBridge.executeTool('timer_list', {}, process.cwd());
    assert.strictEqual(listRes.success, true);
    assert.strictEqual(listRes.data.length, 1);
    const cancelRes = await ActionToolBridge.executeTool(
      'timer_cancel',
      { timerId: tmrRes.data.timerId },
      process.cwd()
    );
    assert.strictEqual(cancelRes.success, true);
    assert.strictEqual(cancelRes.data.cancelled, true);

    // 6. Comandos instantáneos de voz sin latencia
    assert.strictEqual(matchInstantVoiceCommand('Oye Alpha abre ajustes')?.type, 'navigate_tab');
    assert.strictEqual(matchInstantVoiceCommand('desconecta la escucha')?.type, 'stop_listening');
    assert.strictEqual(matchInstantVoiceCommand('pasa a segundo plano')?.type, 'window_control');
    assert.strictEqual(matchInstantVoiceCommand('¿qué tiempo hace en Madrid hoy?'), null);

    console.log('ALL DEV PRODUCTIVITY TOOLS TESTS PASSED');
  } finally {
    ClipboardExecutor.setBackendForTests(null);
    ScreenCaptureExecutor.setCaptureProvider(null);
    ScreenCaptureExecutor.clearTransientAttachments();
    BrowserExecutor.setExternalOpener(null);
    BrowserExecutor.setFetchForTests(null);
    NotificationExecutor.setNotificationProvider(null);
    desktopTimerService.clearAllForTests();
    ActionToolBridge.setApprovalHandler(null);
    ActionToolBridge.resetSessionApprovals();
    configManager.loadInitialConfigs({ user: {} });
  }
}

runTests().catch((err) => {
  console.error(err);
  process.exit(1);
});
