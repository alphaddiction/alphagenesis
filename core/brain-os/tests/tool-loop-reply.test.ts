import assert from 'node:assert/strict';
import '../../genesis-core/index';
import { serviceRegistry } from '../../genesis-core/service-registry';
import { eventBus } from '../../genesis-core/event-bus';
import { brainOS, IBrainResult } from '../brain-os-pipeline';

async function runToolLoopReplyTests(): Promise<void> {
  const originalProvider = serviceRegistry.has('ai:provider:google')
    ? serviceRegistry.get<unknown>('ai:provider:google')
    : null;

  let callCount = 0;
  const toolStatusEvents: Array<{ toolName: string; phase: string }> = [];
  const unsub = eventBus.subscribe('action:tool-status', (ev) => {
    const payload = (ev.payload || {}) as { toolName?: string; phase?: string };
    toolStatusEvents.push({
      toolName: String(payload.toolName || ''),
      phase: String(payload.phase || '')
    });
  });

  // Simular proveedor que excede maxToolIterations=8 llamando herramientas, luego entrega resumen limpio sin tools
  serviceRegistry.register('ai:provider:google', {
    async generateStream(
      messages: Array<{ role: string }>,
      options: { tools?: unknown[] },
      onChunk: (chunk: string) => void
    ) {
      callCount += 1;
      if (options?.tools && options.tools.length > 0) {
        return {
          model: 'gemini-2.5-flash',
          response: '',
          toolCalls: [
            {
              name: 'filesystem_list',
              arguments: { path: '.' }
            }
          ]
        };
      }
      const text = 'He terminado de revisar tu carpeta y dejé el archivo actualizado correctamente.';
      onChunk(text);
      return {
        model: 'gemini-2.5-flash',
        response: text,
        toolCalls: []
      };
    }
  });

  try {
    let streamedText = '';
    let finalResult: IBrainResult | null = null;

    await brainOS.executeChatStream(
      'req_tool_loop_check',
      'Lista los archivos y avísame cuando acabes',
      [],
      process.cwd(),
      (chunk) => {
        streamedText += chunk;
      },
      (res) => {
        finalResult = res;
      }
    );

    // 1. Nunca debe exponer trazas internas "⚙️ *[ActionOS]:..." dentro del texto del chat
    assert.ok(!streamedText.includes('ActionOS'));
    assert.ok(!streamedText.includes('Ejecutando herramienta'));

    // 2. Debe emitir eventos limpios action:tool-status para el indicador visual
    assert.ok(toolStatusEvents.some((e) => e.toolName === 'filesystem_list' && e.phase === 'running'));
    assert.ok(toolStatusEvents.some((e) => e.toolName === 'filesystem_list' && e.phase === 'completed'));

    // 3. Aunque agote las 8 iteraciones con herramientas, garantiza turno final de aviso al usuario
    assert.equal(callCount, 9);
    assert.ok(streamedText.includes('He terminado de revisar'));
    assert.ok(finalResult !== null);

    // 4. Si el modelo devuelve 0 toolCalls y texto vacío tras usar herramientas, también ejecuta turno resumen garantizado
    let secondCaseCalls = 0;
    let sawAssistantUserAlternation = false;
    serviceRegistry.register('ai:provider:google', {
      async generateStream(
        messages: Array<{ role: string; content: string }>,
        options: { tools?: unknown[] },
        onChunk: (chunk: string) => void
      ) {
        secondCaseCalls += 1;
        if (secondCaseCalls === 1) {
          return {
            model: 'gemini-2.5-flash',
            response: '',
            toolCalls: [{ name: 'filesystem_list', arguments: { path: '.' } }]
          };
        }
        if (secondCaseCalls === 2) {
          // Simula respuesta vacía con 0 toolCalls
          return {
            model: 'gemini-2.5-flash',
            response: '',
            toolCalls: []
          };
        }
        // En el turno de resumen sin herramientas, los últimos dos mensajes deben alternar assistant -> user
        const n = messages.length;
        sawAssistantUserAlternation =
          n >= 2 && messages[n - 2].role === 'assistant' && messages[n - 1].role === 'user' && (!options?.tools || options.tools.length === 0);
        const summary = 'He verificado y actualizado tu archivo de ventas sin errores.';
        onChunk(summary);
        return { model: 'gemini-2.5-flash', response: summary, toolCalls: [] };
      }
    });

    let secondStream = '';
    await brainOS.executeChatStream(
      'req_empty_after_tool',
      'Comprueba el archivo',
      [],
      process.cwd(),
      (chunk) => {
        secondStream += chunk;
      },
      () => {}
    );
    assert.equal(secondCaseCalls, 3);
    assert.equal(sawAssistantUserAlternation, true);
    assert.ok(secondStream.includes('actualizado tu archivo de ventas'));

    console.log('ALL BRAIN-OS TOOL LOOP REPLY & CLEAN UI TESTS PASSED');
  } finally {
    unsub();
    if (originalProvider) {
      serviceRegistry.register('ai:provider:google', originalProvider);
    }
  }
}

runToolLoopReplyTests().catch((err) => {
  console.error('BRAIN-OS TOOL LOOP TEST FAILED:', err);
  process.exit(1);
});
