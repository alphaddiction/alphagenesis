import * as assert from 'assert';
import * as fs from 'fs';
import * as path from 'path';
import * as os from 'os';
import { execSync } from 'child_process';
import { voiceService, whisperInstaller, sttOrchestrator, GroqSTTProvider, buildSTTVocabularyPrompt, sanitizeSTTTranscript } from '../index';
import { GoogleAIProvider } from '../../ai-provider-os/providers/google/services/google-provider';
import { GoogleRequestMapper } from '../../ai-provider-os/providers/google/mapping/google-request-mapper';

async function runTests() {
  console.log('🧪 Iniciando pruebas E2E del subsistema STT/TTS y resiliencia...');

  // 1. Verificar detección de Whisper.cpp + FFmpeg + modelo cuantizado
  const sttStatus = whisperInstaller.getStatus('base-q5_1');
  console.log('1. Estado Whisper Local:', {
    installed: sttStatus.installed,
    binaryPath: sttStatus.binaryPath,
    ffmpegPath: sttStatus.ffmpegPath,
    modelPath: sttStatus.modelPath
  });
  assert.strictEqual(sttStatus.installed, true, 'Whisper local, FFmpeg y ggml-base-q5_1.bin deben estar instalados');

  // 2. Generar audio real en español (WebM) usando SAPI + FFmpeg y transcribir offline con Whisper.cpp
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'alpha-stt-test-'));
  try {
    const wavSample = path.join(tmpDir, 'speech.wav');
    const webmSample = path.join(tmpDir, 'speech.webm');

    const psScript = `
      Add-Type -AssemblyName System.Speech;
      $s = New-Object System.Speech.Synthesis.SpeechSynthesizer;
      $s.SetOutputToWaveFile('${wavSample.replace(/\\/g, '\\\\')}');
      $s.Speak('Hola Alpha, prueba de transcripción local completada.');
      $s.Dispose();
    `.replace(/\n/g, ' ');

    execSync(`powershell -NoProfile -Command "${psScript}"`, { stdio: 'pipe' });
    execSync(`"${sttStatus.ffmpegPath}" -y -i "${wavSample}" -c:a libopus "${webmSample}"`, { stdio: 'pipe' });

    const webmBase64 = fs.readFileSync(webmSample).toString('base64');
    sttOrchestrator.updatePreferences({
      primaryProvider: 'whisper_local',
      allowCloudFallback: false,
      whisperModel: 'base-q5_1'
    });

    const sttResult = await voiceService.transcribeAudio({
      audioBase64: webmBase64,
      mimeType: 'audio/webm;codecs=opus',
      language: 'es-ES'
    });

    console.log('2. Resultado STT Offline (Whisper):', sttResult);
    assert.strictEqual(sttResult.provider, 'whisper_local');
    assert.ok(sttResult.transcript.length > 5, 'La transcripción offline no debe estar vacía');
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }

  // 3. Verificar reintentos con backoff exponencial en GoogleAIProvider ante errores 503
  const originalFetch = global.fetch;
  const originalKeyEnv = process.env.GEMINI_API_KEY;
  process.env.GEMINI_API_KEY = 'AIzaSyTestMockKeyForRetryVerification';
  let callCount = 0;

  (global as any).fetch = async () => {
    callCount++;
    if (callCount < 3) {
      return {
        ok: false,
        status: 503,
        text: async () => JSON.stringify({ error: { message: 'The model is overloaded. Please try again later.' } })
      };
    }
    return {
      ok: true,
      status: 200,
      json: async () => ({
        candidates: [{ content: { parts: [{ text: 'Transcripción recuperada tras 503' }] } }],
        usageMetadata: { promptTokenCount: 10, candidatesTokenCount: 5 }
      })
    };
  };

  try {
    const provider = new GoogleAIProvider();
    const res = await provider.generateChatResponse(
      [{ role: 'user', content: 'Hola' }],
      { model: 'gemini-2.5-flash', maxRetries: 2 }
    );
    console.log('3. Reintentos 503 -> éxito en intento:', callCount, '| respuesta:', res.response);
    assert.strictEqual(callCount, 3, 'Debe reintentar 2 veces tras errores 503 y triunfar al 3º');
    assert.strictEqual(res.response, 'Transcripción recuperada tras 503');
  } finally {
    global.fetch = originalFetch;
    if (originalKeyEnv === undefined) delete process.env.GEMINI_API_KEY;
    else process.env.GEMINI_API_KEY = originalKeyEnv;
  }

  // 4. Verificar separación TTS (sanitización) y comunicación por texto
  const sanitized = voiceService.sanitizeTextForSpeech('**Hola Alberto**, revisa `src/app/alpha/page.tsx`');
  assert.strictEqual(sanitized, 'Hola Alberto, revisa src/app/alpha/page.tsx');

  const textMapped = GoogleRequestMapper.mapRequest([
    { role: 'system', content: 'Eres Alpha.' },
    { role: 'user', content: 'Comprobación de texto' }
  ]);
  assert.strictEqual(textMapped.contents[0].parts[0].text, 'Comprobación de texto');
  console.log('4. Separación STT/TTS y mapeo de texto verificados.');

  // 5. GroqSTTProvider (whisper-large-v3-turbo), vocabulario contextual y filtrado de alucinaciones
  let groqCalls = 0;
  let capturedPromptField = '';
  let capturedModelField = '';
  GroqSTTProvider.setKeyResolverForTests(() => 'gsk_test_mock_stt_key');
  GroqSTTProvider.setFetchForTests((async (_input: RequestInfo | URL, init?: RequestInit) => {
    groqCalls += 1;
    const body = init?.body as FormData | undefined;
    if (body && typeof body.get === 'function') {
      capturedPromptField = String(body.get('prompt') || '');
      capturedModelField = String(body.get('model') || '');
    }
    return new Response(
      JSON.stringify({
        text: 'Abre Notion y revisa el workspace con Groq',
        segments: [{ no_speech_prob: 0.04, text: 'Abre Notion y revisa el workspace con Groq' }]
      }),
      { status: 200, headers: { 'Content-Type': 'application/json' } }
    );
  }) as any);

  try {
    sttOrchestrator.getGroqProvider().resetCooldowns();
    const hintPrompt = buildSTTVocabularyPrompt({
      username: 'Alberto',
      customHints: 'Primal Evolved, VS Code'
    });
    assert.ok(hintPrompt.includes('Alberto') && hintPrompt.includes('Primal Evolved'));

    sttOrchestrator.updatePreferences({
      primaryProvider: 'groq_whisper',
      allowCloudFallback: true,
      whisperModel: 'base-q5_1',
      vocabularyHints: 'Primal Evolved'
    });

    const groqRes = await voiceService.transcribeAudio({
      audioBuffer: Buffer.from('fake-webm-audio-payload'),
      mimeType: 'audio/webm',
      language: 'es-ES'
    });
    assert.strictEqual(groqRes.provider, 'groq_whisper');
    assert.strictEqual(groqRes.model, 'whisper-large-v3-turbo');
    assert.strictEqual(groqRes.transcript, 'Abre Notion y revisa el workspace con Groq');
    assert.strictEqual(capturedModelField, 'whisper-large-v3-turbo');
    assert.ok(capturedPromptField.includes('Primal Evolved'));

    // 6. Protección anti-cuota en WakeWord (preferLocalOnly = 0 peticiones a Groq) y rotación 429 -> Gemini
    const groqBeforeWake = groqCalls;
    const wavSample = path.join(os.tmpdir(), 'speech-wake-local.wav');
    const psWake = `
      Add-Type -AssemblyName System.Speech;
      $s = New-Object System.Speech.Synthesis.SpeechSynthesizer;
      $s.SetOutputToWaveFile('${wavSample.replace(/\\/g, '\\\\')}');
      $s.Speak('Oye Alpha abre Notion.');
      $s.Dispose();
    `.replace(/\n/g, ' ');
    try {
      execSync(`powershell -NoProfile -Command "${psWake}"`, { stdio: 'pipe' });
      const wakeRes = await voiceService.transcribeAudio({
        audioBase64: fs.readFileSync(wavSample).toString('base64'),
        mimeType: 'audio/wav',
        language: 'es-ES',
        preferLocalOnly: true
      });
      assert.strictEqual(wakeRes.provider, 'whisper_local');
      assert.strictEqual(groqCalls, groqBeforeWake, 'Wake word local NO debe consumir peticiones Groq');
    } finally {
      try { fs.rmSync(wavSample, { force: true }); } catch {}
    }

    assert.strictEqual(sanitizeSTTTranscript('Gracias por ver el video'), '');
    assert.strictEqual(
      sanitizeSTTTranscript('Texto fantasma', [{ no_speech_prob: 0.92, text: 'Texto fantasma' }]),
      ''
    );

    // Simular 429 de Groq -> enfriamiento automático + respaldo inmediato en Google Gemini Audio
    sttOrchestrator.getGroqProvider().resetCooldowns();
    GroqSTTProvider.setFetchForTests((async () => {
      return new Response(JSON.stringify({ error: { message: 'rate limit' } }), {
        status: 429,
        headers: { 'Retry-After': '60' }
      });
    }) as any);

    const prevFetch = global.fetch;
    const prevGeminiKey = process.env.GEMINI_API_KEY;
    process.env.GEMINI_API_KEY = 'AIzaSyTestSttFallbackMockKey';
    (global as any).fetch = async () =>
      new Response(
        JSON.stringify({
          candidates: [{ content: { parts: [{ text: 'Transcrito tras límite de Groq' }] } }]
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } }
      );
    try {
      const failoverRes = await voiceService.transcribeAudio({
        audioBuffer: Buffer.from('fake-audio-429'),
        mimeType: 'audio/webm',
        language: 'es-ES'
      });
      assert.strictEqual(failoverRes.provider, 'google_ai_studio');
      assert.strictEqual(failoverRes.fallbackUsed, true);
      assert.strictEqual(failoverRes.transcript, 'Transcrito tras límite de Groq');
    } finally {
      global.fetch = prevFetch;
      if (prevGeminiKey === undefined) delete process.env.GEMINI_API_KEY;
      else process.env.GEMINI_API_KEY = prevGeminiKey;
    }

    console.log('5-6. Groq Whisper STT, glosario contextual, protección WakeWord y failover 429 verificados.');
  } finally {
    GroqSTTProvider.setFetchForTests(null);
    GroqSTTProvider.setKeyResolverForTests(null);
    GroqSTTProvider.setGatewayResolverForTests(null);
    sttOrchestrator.getGroqProvider().resetCooldowns();
    sttOrchestrator.updatePreferences({
      primaryProvider: 'groq_whisper',
      allowCloudFallback: true,
      whisperModel: 'base-q5_1',
      vocabularyHints: ''
    });
  }

  console.log('✅ TODAS LAS PRUEBAS PASARON CORRECTAMENTE.');
}

runTests().catch((err) => {
  console.error('❌ Error en pruebas:', err);
  process.exit(1);
});
