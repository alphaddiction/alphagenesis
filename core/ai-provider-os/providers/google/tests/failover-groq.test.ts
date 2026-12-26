import assert from 'node:assert/strict';
import '../../../../genesis-core/index';
import { serviceRegistry } from '../../../../genesis-core/service-registry';
import {
  OpenAICompatibleProvider,
  executeResilientChatResponse
} from '../../../index';
import { brainOS, IBrainResult } from '../../../../brain-os/brain-os-pipeline';
import { providerHealthService } from '../../../../intelligence-orchestrator/provider-health/services/health-service';

async function runFailoverTests(): Promise<void> {
  const origFetch = globalThis.fetch;
  const origGoogle = serviceRegistry.get('ai:provider:google');
  const origGroq = serviceRegistry.get('ai:provider:groq');
  const origConfigMgr = serviceRegistry.has('core:config-manager')
    ? serviceRegistry.get<any>('core:config-manager')
    : null;

  const seenBodies: Array<{ url: string; body: any }> = [];

  (globalThis as any).fetch = async (urlInput: RequestInfo | URL, init?: RequestInit) => {
    const url = typeof urlInput === 'string' ? urlInput : urlInput.toString();
    const parsedBody = JSON.parse(String(init?.body || '{}'));
    seenBodies.push({ url, body: parsedBody });

    if (url === 'https://api.groq.com/openai/v1/chat/completions') {
      if (parsedBody.model === 'openai/gpt-oss-120b') {
        return new Response(JSON.stringify({ error: { message: 'Rate limit reached' } }), {
          status: 429,
          headers: { 'Content-Type': 'application/json' }
        });
      }
      if (parsedBody.stream) {
        const sse =
          'data: {"choices":[{"delta":{"content":"Respuesta "}}]}\n\n' +
          'data: {"choices":[{"delta":{"content":"desde Groq failover"}}]}\n\n' +
          'data: [DONE]\n\n';
        return new Response(sse, { status: 200, headers: { 'Content-Type': 'text/event-stream' } });
      }
      return new Response(
        JSON.stringify({
          choices: [
            {
              message: {
                role: 'assistant',
                content: 'Respuesta Groq JSON',
                tool_calls: [
                  {
                    id: 'call_groq_1',
                    type: 'function',
                    function: { name: 'filesystem_list', arguments: '{"path":"."}' }
                  }
                ]
              }
            }
          ],
          usage: { total_tokens: 42 }
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } }
      );
    }

    throw new Error(`Unexpected fetch URL: ${url}`);
  };

  try {
    serviceRegistry.register('core:config-manager', {
      get: (k: string) => {
        if (k === 'groqApiKey') return 'gsk_test_mock_key';
        if (k === 'aiProvider') return 'gemini';
        if (k === 'maxFailoverRetries') return 2;
        if (k === 'developerMode') return false;
        return '';
      }
    });

    // 1. OpenAICompatibleProvider normaliza OBJECT->object, rota en 429 dentro de Groq y extrae toolCalls
    const groqProv = new OpenAICompatibleProvider('groq');
    serviceRegistry.register('ai:provider:groq', groqProv);

    const chatOut = await groqProv.generateChatResponse(
      [{ role: 'user', content: 'Lista la carpeta' }],
      {
        tools: [
          {
            name: 'filesystem_list',
            description: 'Lista carpeta',
            parameters: {
              type: 'OBJECT',
              properties: { path: { type: 'STRING', description: 'Ruta' } },
              required: ['path']
            }
          }
        ]
      }
    );

    assert.strictEqual(chatOut.provider, 'groq');
    assert.strictEqual(chatOut.model, 'qwen/qwen3.8-27b');
    assert.strictEqual(chatOut.toolCalls?.[0]?.name, 'filesystem_list');
    assert.strictEqual(seenBodies[0].body.tools?.[0]?.function?.parameters?.type, 'object');
    assert.strictEqual(seenBodies[0].body.tools?.[0]?.function?.parameters?.properties?.path?.type, 'string');

    // 2. executeResilientChatResponse (Discord/Translator): si Google agota cuota 429 -> cae a Groq
    serviceRegistry.register('ai:provider:google', {
      generateChatResponse: async () => {
        throw new Error('Error de Cuota: 429 RESOURCE_EXHAUSTED');
      }
    });
    const resilientOut = await executeResilientChatResponse([{ role: 'user', content: 'Hola Discord' }]);
    assert.strictEqual(resilientOut.provider, 'groq');
    assert.strictEqual(resilientOut.response, 'Respuesta Groq JSON');

    // 3. BrainOSPipeline: si todos los reintentos de Gemini fallan con 429 -> stream failover transparente a Groq
    await providerHealthService.resetCooldowns();
    serviceRegistry.register('ai:provider:google', {
      generateStream: async () => {
        throw new Error('Error de Cuota: Límite de peticiones excedido (429)');
      }
    });

    let streamed = '';
    let finalRes: IBrainResult | null = null as IBrainResult | null;
    await brainOS.executeChatStream(
      'req_groq_failover_test',
      '¿Qué día es hoy?',
      [],
      process.cwd(),
      (chunk) => {
        streamed += chunk;
      },
      (res) => {
        finalRes = res;
      }
    );

    assert.strictEqual(finalRes?.success, true);
    assert.strictEqual(finalRes?.provider, 'groq');
    assert.strictEqual(streamed, 'Respuesta desde Groq failover');

    console.log('✅ ALL GROQ / OPENROUTER & 429 FAILOVER TESTS PASSED');
  } finally {
    (globalThis as any).fetch = origFetch;
    serviceRegistry.register('ai:provider:google', origGoogle);
    serviceRegistry.register('ai:provider:groq', origGroq);
    if (origConfigMgr) {
      serviceRegistry.register('core:config-manager', origConfigMgr);
    }
    await providerHealthService.resetCooldowns();
  }
}

runFailoverTests().catch((err) => {
  console.error(err);
  process.exit(1);
});
