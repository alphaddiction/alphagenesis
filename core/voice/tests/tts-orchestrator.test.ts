import assert from 'node:assert/strict';
import {
  TTSOrchestrator,
  EdgeNeuralTTSProvider,
  GeminiTTSProvider,
  formatEdgeRatePercent,
  pcm16ToWavBase64,
  parsePcmMimeMetadata,
  DEFAULT_ALPHA_VOICES
} from '../tts';

function createMemoryConfigStore(initial: Record<string, unknown> = {}) {
  const data: Record<string, unknown> = { ...initial };
  return {
    data,
    get<T>(key: string, defaultValue?: T): T {
      return (key in data ? data[key] : defaultValue) as T;
    },
    set(key: string, value: unknown): void {
      data[key] = value;
    }
  };
}

async function runTests(): Promise<void> {
  // 1. Validar conversión de velocidad SSML para Edge Neural
  assert.equal(formatEdgeRatePercent(1.0), '+0%');
  assert.equal(formatEdgeRatePercent(1.05), '+5%');
  assert.equal(formatEdgeRatePercent(0.85), '-15%');
  assert.equal(formatEdgeRatePercent(3.0), '+80%');
  assert.equal(formatEdgeRatePercent(0.2), '-40%');

  // 2. Validar parser y empaquetador RIFF WAV para audio PCM crudo de Gemini
  const mimeMeta = parsePcmMimeMetadata('audio/L16;codec=pcm;rate=24000;channels=1');
  assert.equal(mimeMeta.isRawPcm, true);
  assert.equal(mimeMeta.sampleRate, 24000);
  assert.equal(mimeMeta.channels, 1);

  const rawPcm = Buffer.from([0x01, 0x02, 0x03, 0x04]).toString('base64');
  const wavBase64 = pcm16ToWavBase64(rawPcm, 24000, 1, 16);
  const wavBuf = Buffer.from(wavBase64, 'base64');
  assert.equal(wavBuf.subarray(0, 4).toString('ascii'), 'RIFF');
  assert.equal(wavBuf.subarray(8, 12).toString('ascii'), 'WAVE');
  assert.equal(wavBuf.readUInt32LE(24), 24000);
  assert.equal(wavBuf.readUInt32LE(40), 4);
  assert.equal(wavBuf.length, 48);

  // 3. Validar provider Gemini TTS con fetch mockeado usando Gateway Alpha Cloud y PCM->WAV
  const seenUrls: string[] = [];
  const seenHeaders: Record<string, string>[] = [];
  const geminiProvider = new GeminiTTSProvider({
    getAuth: () => ({
      apiKey: '',
      gatewayEnabled: true,
      gatewayUrl: 'https://alpha-cloud-gateway.alphagenesis.workers.dev/',
      gatewayToken: 'alpha-tok-test'
    }),
    fetchFn: (async (url, init) => {
      seenUrls.push(String(url));
      seenHeaders.push((init?.headers as Record<string, string>) || {});
      return new Response(
        JSON.stringify({
          candidates: [
            {
              content: {
                parts: [
                  {
                    inlineData: {
                      mimeType: 'audio/L16;codec=pcm;rate=24000',
                      data: rawPcm
                    }
                  }
                ]
              }
            }
          ]
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } }
      );
    }) as typeof fetch
  });

  const geminiVoice = DEFAULT_ALPHA_VOICES.find((v) => v.id === 'gemini:Puck');
  assert.ok(geminiVoice, 'Debe existir gemini:Puck en el catálogo');
  const geminiAudio = await geminiProvider.synthesize('Hola mundo', geminiVoice);
  assert.equal(
    seenUrls[0],
    'https://alpha-cloud-gateway.alphagenesis.workers.dev/v1beta/models/gemini-2.5-flash-preview-tts:generateContent'
  );
  assert.equal(seenHeaders[0]['X-Alpha-Token'], 'alpha-tok-test');
  assert.equal(geminiAudio.mimeType, 'audio/wav');
  assert.equal(Buffer.from(geminiAudio.audioBase64, 'base64').subarray(0, 4).toString('ascii'), 'RIFF');

  // 4. Validar orquestador: modo 'auto' prioriza Voice Studio si responde y cae a Edge Neural si falla
  const configStore = createMemoryConfigStore();
  let edgeCalls = 0;
  let geminiCalls = 0;
  let studioShouldWork = true;

  const mockEdge = new EdgeNeuralTTSProvider(async ({ voiceName }) => {
    edgeCalls += 1;
    if (voiceName === 'fail-edge') {
      throw new Error('Edge error simulado');
    }
    return Buffer.from(`MP3:${voiceName}`);
  });

  const mockGemini = new GeminiTTSProvider({
    getAuth: () => ({
      apiKey: 'fake-key',
      gatewayEnabled: false,
      gatewayUrl: '',
      gatewayToken: ''
    }),
    fetchFn: (async () => {
      geminiCalls += 1;
      return new Response(
        JSON.stringify({
          candidates: [
            {
              content: {
                parts: [{ inlineData: { mimeType: 'audio/L16;rate=24000', data: rawPcm } }]
              }
            }
          ]
        }),
        { status: 200 }
      );
    }) as typeof fetch
  });

  const orchestrator = new TTSOrchestrator({
    edgeProvider: mockEdge,
    geminiProvider: mockGemini,
    configStoreResolver: () => configStore,
    voiceStudioHandler: async () =>
      studioShouldWork ? { audioBase64: Buffer.from('STUDIO').toString('base64'), mimeType: 'audio/wav' } : null
  });

  // 4a. Voice Studio activo -> se usa primero sin tocar Edge ni Gemini
  const studioRes = await orchestrator.synthesize({ text: 'Hola', username: 'alberto' });
  assert.ok(studioRes);
  assert.equal(studioRes.provider, 'voicestudio-local');
  assert.equal(edgeCalls, 0);

  // 4b. Voice Studio devuelve null -> cae transparentemente a Edge Neural (es-ES-AlvaroNeural)
  studioShouldWork = false;
  const edgeFallbackRes = await orchestrator.synthesize({ text: 'Hola Alberto', username: 'alberto' });
  assert.ok(edgeFallbackRes);
  assert.equal(edgeFallbackRes.provider, 'edge-neural');
  assert.equal(edgeFallbackRes.voiceId, 'es-ES-AlvaroNeural');
  assert.equal(edgeFallbackRes.fallbackUsed, true);
  assert.equal(edgeCalls, 1);

  // 4c. Idioma inglés sin voiceId explícito usa automáticamente englishVoiceId
  const enRes = await orchestrator.synthesize({ text: 'Hello world', language: 'en-US' });
  assert.ok(enRes);
  assert.equal(enRes.voiceId, 'en-US-AndrewMultilingualNeural');

  // 4d. Modo 'alpha-cloud' omite Voice Studio incluso si está online y usa Gemini HD cuando se selecciona
  studioShouldWork = true;
  orchestrator.updatePreferences({ mode: 'alpha-cloud', voiceId: 'gemini:Kore', rate: 1.15 });
  const cloudGeminiRes = await orchestrator.synthesize({ text: 'Prueba HD', username: 'alberto' });
  assert.ok(cloudGeminiRes);
  assert.equal(cloudGeminiRes.provider, 'gemini-tts');
  assert.equal(cloudGeminiRes.voiceId, 'gemini:Kore');
  assert.equal(cloudGeminiRes.preserveRateMultiplier, 1.15);
  assert.equal(geminiCalls, 1);

  // 4e. Fallback si Gemini falla -> cae automáticamente a Edge Neural sin cortar la voz
  const failingGemini = new GeminiTTSProvider({
    getAuth: () => ({
      apiKey: 'fake-key',
      gatewayEnabled: false,
      gatewayUrl: '',
      gatewayToken: ''
    }),
    fetchFn: (async () => new Response(JSON.stringify({ error: { message: '503' } }), { status: 503 })) as typeof fetch
  });
  const resilienceOrch = new TTSOrchestrator({
    edgeProvider: mockEdge,
    geminiProvider: failingGemini,
    configStoreResolver: () => configStore
  });
  const recoveredRes = await resilienceOrch.synthesize({ text: 'Recuperado', voiceId: 'gemini:Puck' });
  assert.ok(recoveredRes);
  assert.equal(recoveredRes.provider, 'edge-neural');
  assert.equal(recoveredRes.fallbackUsed, true);

  // 4f. Modo 'system' devuelve null para delegar en speechSynthesis
  orchestrator.updatePreferences({ mode: 'system' });
  const sysRes = await orchestrator.synthesize({ text: 'Solo sistema' });
  assert.equal(sysRes, null);

  console.log('ALL TTS ORCHESTRATOR TESTS PASSED');
}

runTests().catch((err) => {
  console.error('TTS ORCHESTRATOR TEST FAILED:', err);
  process.exit(1);
});
