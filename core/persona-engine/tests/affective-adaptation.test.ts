import assert from 'node:assert/strict';
import * as fs from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';
import '../../genesis-core/index';
import { serviceRegistry } from '../../genesis-core/service-registry';
import { userModelManager } from '../../user-model';
import { brainOS, IBrainResult } from '../../brain-os/brain-os-pipeline';
import { ActionToolBridge } from '../../action-os/bridge/action-tool-bridge';
import { pushSharedCloudMemory } from '../../memory-os/cloud-memory-sync';
import {
  AffectiveSessionEngine,
  affectiveSessionEngine,
  isEmotionalLabelOrDiagnosis,
  VOICE_PROSODY_PHASE2_ENABLED
} from '../affective-cues';

async function runAffectiveAdaptationTests(): Promise<void> {
  const engine = new AffectiveSessionEngine();

  // 1. Contrato de voz Fase 2 listo y estricto bajo consentimiento explícito
  assert.strictEqual(VOICE_PROSODY_PHASE2_ENABLED, true);
  const voiceOffConsent = engine.evaluateTurn(
    's_voice_off',
    {
      text: 'Revisa los datos',
      voiceSignals: {
        speakingRateWordsPerSec: 1.1,
        pauseRatio: 0.6,
        rmsEnergyMean: 0.02,
        pitchVarianceHz: 3,
        utteranceDurationMs: 2600,
        estimatedSnrDb: 15
      }
    },
    { enabled: true, enableVoiceProsody: false }
  );
  assert.strictEqual(voiceOffConsent.active, false);
  assert.strictEqual(voiceOffConsent.voiceChannelUsed, false);

  // Fase 2 activa: calibra línea base en turno 1 y detecta caída sostenida relativa en turno 2
  const seedBase = engine.evaluateTurn(
    's_voice_phase2',
    {
      text: 'Vamos a revisar el presupuesto de esta semana',
      voiceSignals: {
        speakingRateWordsPerSec: 3.1,
        pauseRatio: 0.1,
        rmsEnergyMean: 0.24,
        pitchVarianceHz: 26,
        utteranceDurationMs: 2500,
        estimatedSnrDb: 15
      }
    },
    { enabled: true, enableVoiceProsody: true }
  );
  assert.strictEqual(seedBase.active, false);
  assert.ok(engine.getVocalBaselineForTests('s_voice_phase2') !== null);

  // Locución ultracorta (<1300 ms) o ruidosa (<5 dB SNR) -> ignorada sin falsos positivos
  const shortVoiceIgnored = engine.evaluateTurn(
    's_voice_phase2',
    {
      text: 'Vale',
      voiceSignals: {
        speakingRateWordsPerSec: 1.0,
        pauseRatio: 0.5,
        rmsEnergyMean: 0.05,
        pitchVarianceHz: 8,
        utteranceDurationMs: 650,
        estimatedSnrDb: 14
      }
    },
    { enabled: true, enableVoiceProsody: true }
  );
  assert.strictEqual(shortVoiceIgnored.voiceChannelUsed, false);

  // Bajada clara de ritmo + pausas + energía respecto a su propia línea base -> adaptación discreta
  const fatiguedShift = engine.evaluateTurn(
    's_voice_phase2',
    {
      text: 'Necesito acabar esto antes de irme',
      voiceSignals: {
        speakingRateWordsPerSec: 2.0,
        pauseRatio: 0.36,
        rmsEnergyMean: 0.14,
        pitchVarianceHz: 14,
        utteranceDurationMs: 3100,
        estimatedSnrDb: 15
      }
    },
    { enabled: true, enableVoiceProsody: true }
  );
  assert.strictEqual(fatiguedShift.active, true);
  assert.strictEqual(fatiguedShift.voiceChannelUsed, true);
  assert.strictEqual(fatiguedShift.candidateSignal, 'tiredness');

  // Aunque la voz suene agitada/lenta, una negación textual explícita MANDA siempre
  const textOverridesProsody = engine.evaluateTurn(
    's_voice_phase2',
    {
      text: 'No estoy cansado ni agobiado, dame solo el total',
      voiceSignals: {
        speakingRateWordsPerSec: 1.9,
        pauseRatio: 0.4,
        rmsEnergyMean: 0.12,
        pitchVarianceHz: 12,
        utteranceDurationMs: 2800,
        estimatedSnrDb: 14
      }
    },
    { enabled: true, enableVoiceProsody: true }
  );
  assert.strictEqual(textOverridesProsody.active, false);
  assert.strictEqual(textOverridesProsody.voiceChannelUsed, false);

  // 2. Comportamiento intacto cuando está desactivado
  const disabledRes = engine.evaluateTurn(
    's_disabled',
    { text: 'Estoy agotado y furioso, no puedo más' },
    { enabled: false }
  );
  assert.strictEqual(disabledRes.active, false);
  assert.strictEqual(disabledRes.suppressionReason, 'disabled');
  assert.strictEqual(disabledRes.ttsRateMultiplier, 1.0);
  assert.strictEqual(engine.getSessionSnapshotForTests('s_disabled'), null);

  // 3. Las 7 señales conversacionales reconocidas de forma discreta
  const signalCases: Array<{
    key: string;
    text: string;
    ctx?: { recentToolErrors?: number };
    expectedSignal: string;
    maxRate?: number;
    minRate?: number;
  }> = [
    {
      key: 'c_tired',
      text: 'Estoy agotado, llevo demasiadas horas y necesito descansar',
      expectedSignal: 'tiredness',
      maxRate: 0.95
    },
    {
      key: 'c_sad',
      text: 'Me siento muy triste hoy, qué bajón tengo',
      expectedSignal: 'sadness',
      maxRate: 0.95
    },
    {
      key: 'c_anger',
      text: 'Qué rabia me da esto, estoy furioso con el fallo',
      expectedSignal: 'anger',
      maxRate: 0.97
    },
    {
      key: 'c_frust_text',
      text: 'Estoy muy frustrado, llevo horas atascado',
      expectedSignal: 'frustration',
      maxRate: 0.97
    },
    {
      key: 'c_frust_ctx',
      text: 'Otra vez vuelve a fallar esto',
      ctx: { recentToolErrors: 2 },
      expectedSignal: 'frustration',
      maxRate: 0.97
    },
    {
      key: 'c_conf',
      text: 'Estoy hecho un lío, no me entero de nada y no sé por dónde empezar',
      expectedSignal: 'confusion',
      maxRate: 0.96
    },
    {
      key: 'c_over',
      text: 'Estoy saturado, tengo la cabeza a mil con demasiada información',
      expectedSignal: 'mental_overload',
      maxRate: 0.95
    },
    {
      key: 'c_ent',
      text: 'Qué ilusión, me encanta la idea y tengo muchas ganas de empezar',
      expectedSignal: 'enthusiasm',
      minRate: 1.03
    }
  ];

  for (const tc of signalCases) {
    const res = engine.evaluateTurn(
      tc.key,
      { text: tc.text, explicitContext: tc.ctx },
      { enabled: true }
    );
    assert.strictEqual(res.active, true, `Debe activar para ${tc.expectedSignal}`);
    assert.strictEqual(res.candidateSignal, tc.expectedSignal);
    assert.ok(res.promptBlock.includes('NO lo verbalices como etiqueta'), 'Debe exigir discreción');
    if (tc.maxRate) assert.ok(res.ttsRateMultiplier <= tc.maxRate);
    if (tc.minRate) assert.ok(res.ttsRateMultiplier >= tc.minRate);
  }

  // 4. Pruebas obligatorias anti-falsos positivos:
  // 4a. Negación
  const negated = engine.evaluateTurn(
    's_neg',
    { text: 'No estoy cansado ni frustrado, pásame los números del mes.' },
    { enabled: true }
  );
  assert.strictEqual(negated.active, false);
  assert.strictEqual(negated.candidateSignal, null);
  assert.strictEqual(negated.suppressionReason, 'negated');

  // 4b. Ironía y bromas
  const ironyNegative = engine.evaluateTurn(
    's_irony1',
    { text: 'Claro jaja estoy súper enfadado 😂 qué drama jajaja' },
    { enabled: true }
  );
  assert.strictEqual(ironyNegative.active, false);
  assert.strictEqual(ironyNegative.suppressionReason, 'irony_or_joking');

  const ironyPositive = engine.evaluateTurn(
    's_irony2',
    { text: 'Sí claro qué ilusión me hace este bug en modo irónico 😂' },
    { enabled: true }
  );
  assert.strictEqual(ironyPositive.active, false);

  // 4c. Citas, bloques pegados y terceros
  const quoted = engine.evaluateTurn(
    's_quote1',
    { text: 'El cliente me escribió: "estoy agotado y furioso con vuestro servicio"' },
    { enabled: true }
  );
  assert.strictEqual(quoted.active, false);
  assert.strictEqual(quoted.candidateSignal, null);
  assert.strictEqual(quoted.suppressionReason, 'quoted_or_third_party');

  const markdownQuote = engine.evaluateTurn(
    's_quote2',
    { text: '> Estoy muy triste y saturado.\n¿Cómo respondo este correo?' },
    { enabled: true }
  );
  assert.strictEqual(markdownQuote.active, false);

  const thirdParty = engine.evaluateTurn(
    's_quote3',
    { text: 'Mi jefe dice que está furioso y agotado por el retraso' },
    { enabled: true }
  );
  assert.strictEqual(thirdParty.active, false);

  // Primera persona mencionando a un cliente SÍ detecta
  const firstPersonClient = engine.evaluateTurn(
    's_fp_client',
    { text: 'Estoy frustrado con el cliente porque sigue sin mandar los datos' },
    { enabled: true }
  );
  assert.strictEqual(firstPersonClient.active, true);
  assert.strictEqual(firstPersonClient.candidateSignal, 'frustration');

  // 4d. Ambigüedad, puntuación, horarios y mensajes cortos
  for (const ambText of [
    'Hola???',
    'VALE!!!',
    'ok',
    '¿Qué significa saturación mental?',
    'Estoy súper emocionado pero también agotado y hecho un lío'
  ]) {
    const res = engine.evaluateTurn(
      `s_amb_${ambText.slice(0, 8)}`,
      { text: ambText, explicitContext: { recentToolErrors: 2, nowMs: Date.UTC(2026, 11, 24, 3, 15) } },
      { enabled: true }
    );
    assert.strictEqual(res.active, false, `Ambiguo/neutro esperado para "${ambText}"`);
    assert.strictEqual(res.candidateSignal, null);
  }

  // 4e. Corrección explícita del usuario -> descarte inmediato de hipótesis
  const preCorrection = engine.evaluateTurn(
    's_corr',
    { text: 'Estoy muy enfadado con este módulo' },
    { enabled: true }
  );
  assert.strictEqual(preCorrection.active, true);
  assert.ok(engine.getSessionSnapshotForTests('s_corr') !== null);

  const corrected = engine.evaluateTurn(
    's_corr',
    { text: 'Malinterpretaste, no estoy enfadado, solo voy con prisa' },
    { enabled: true }
  );
  assert.strictEqual(corrected.active, false);
  assert.strictEqual(corrected.suppressionReason, 'user_corrected');
  assert.strictEqual(engine.getSessionSnapshotForTests('s_corr'), null);

  // 4f. Prioridad absoluta de instrucciones explícitas del usuario
  engine.evaluateTurn('s_override', { text: 'Estoy agotado, no puedo más' }, { enabled: true });
  const overridden = engine.evaluateTurn(
    's_override',
    { text: 'Explícamelo paso a paso con todo detalle y sin resumir' },
    { enabled: true }
  );
  assert.strictEqual(overridden.active, true);
  assert.strictEqual(overridden.respectUserExplicitInstruction, true);
  assert.strictEqual(overridden.lengthDirective, 'user_override');
  assert.ok(overridden.promptBlock.includes('Respeta estrictamente la extensión'));

  // 5. Verificar ConfigManager default opt-in (`emotionalAdaptation === false`)
  // eslint-disable-next-line @typescript-eslint/no-require-imports
  const pathConfigMgr = require.resolve('../../../apps/desktop/main/config-manager');
  const electronMock = { app: { getPath: () => os.tmpdir() } };
  const electronCacheKey = require.resolve('electron');
  const prevElectron = require.cache[electronCacheKey];
  require.cache[electronCacheKey] = {
    id: electronCacheKey,
    filename: electronCacheKey,
    loaded: true,
    exports: electronMock
  } as any;
  delete require.cache[pathConfigMgr];
  const desktopCfgMgr = require(pathConfigMgr);
  const legacyNormalized = desktopCfgMgr.normalizeUserConsents(
    { persistentMemory: true, adaptiveUserModel: true },
    undefined
  );
  assert.strictEqual(legacyNormalized.emotionalAdaptation, false);
  assert.strictEqual(legacyNormalized.voiceProsodyAnalysis, false);
  assert.strictEqual(legacyNormalized.voiceSpeakerVerification, false);
  assert.strictEqual(desktopCfgMgr.getConfig().voicePauseDelayMs, 3300);
  assert.strictEqual(desktopCfgMgr.getConfig().voiceProximityFilterEnabled, true);
  const enabledNormalized = desktopCfgMgr.normalizeUserConsents(legacyNormalized, {
    emotionalAdaptation: true,
    voiceProsodyAnalysis: true
  });
  assert.strictEqual(enabledNormalized.emotionalAdaptation, true);
  assert.strictEqual(enabledNormalized.voiceProsodyAnalysis, true);
  if (prevElectron) {
    require.cache[electronCacheKey] = prevElectron;
  }

  // 6. Integración BrainOS + Auditoría real de CERO fugas persistentes
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'alpha-affective-audit-'));
  userModelManager.setStorageDirForTests(path.join(tmpDir, 'user-model'));

  const originalConfigSvc = serviceRegistry.has('core:config-manager')
    ? serviceRegistry.get<any>('core:config-manager')
    : null;
  const originalAiSvc = serviceRegistry.has('ai:provider:google')
    ? serviceRegistry.get<any>('ai:provider:google')
    : null;

  let runtimeConfig: Record<string, any> = {
    username: 'Alberto',
    developerMode: false,
    userConsents: {
      persistentMemory: true,
      adaptiveUserModel: true,
      emotionalAdaptation: false
    }
  };
  const capturedSystemPrompts: string[] = [];

  serviceRegistry.register('core:config-manager', {
    get: (key: string) => runtimeConfig[key],
    set: (key: string, val: unknown) => {
      runtimeConfig[key] = val;
    }
  });
  serviceRegistry.register('ai:provider:google', {
    async generateStream(
      messages: Array<{ role: string; content: string }>,
      _opts: unknown,
      onChunk: (chunk: string) => void
    ) {
      capturedSystemPrompts.push(String(messages[0]?.content || ''));
      const reply = 'Listo, aquí tienes el paso siguiente.';
      onChunk(reply);
      return { model: 'gemini-2.5-flash', response: reply, toolCalls: [] };
    }
  });

  try {
    // Turno 1: consentimiento en false -> comportamiento idéntico al habitual
    const resOff = await new Promise<IBrainResult>((resolve, reject) => {
      brainOS
        .executeChatStream(
          'req_aff_off',
          'Estoy agotado, llevo demasiadas horas sin parar',
          [],
          tmpDir,
          () => {},
          resolve
        )
        .catch(reject);
    });
    assert.strictEqual(resOff.ttsRateMultiplier, 1.0);
    assert.ok(!capturedSystemPrompts[0].includes('CALIBRACIÓN CONVERSACIONAL DE SESIÓN'));

    // Turno 2: consentimiento en true -> adaptación discreta + ritmo suave
    runtimeConfig = {
      ...runtimeConfig,
      userConsents: {
        persistentMemory: true,
        adaptiveUserModel: true,
        emotionalAdaptation: true
      }
    };
    const resOn = await new Promise<IBrainResult>((resolve, reject) => {
      brainOS
        .executeChatStream(
          'req_aff_on',
          'Estoy agotado, llevo demasiadas horas sin parar',
          [],
          tmpDir,
          () => {},
          resolve
        )
        .catch(reject);
    });
    assert.strictEqual(resOn.ttsRateMultiplier, 0.92);
    assert.ok(capturedSystemPrompts[1].includes('CALIBRACIÓN CONVERSACIONAL DE SESIÓN'));
    assert.ok(capturedSystemPrompts[1].includes('NO lo verbalices como etiqueta'));

    // Turno 3: usuario corrige -> se descarta la hipótesis inmediatamente
    const resCorrected = await new Promise<IBrainResult>((resolve, reject) => {
      brainOS
        .executeChatStream(
          'req_aff_corr',
          'Malinterpretaste, no estoy agotado',
          [],
          tmpDir,
          () => {},
          resolve
        )
        .catch(reject);
    });
    assert.strictEqual(resCorrected.ttsRateMultiplier, 1.0);
    assert.ok(!capturedSystemPrompts[2].includes('CALIBRACIÓN CONVERSACIONAL DE SESIÓN'));

    // Auditoría de archivos escritos en UserModel y MemoryOS (CERO etiquetas o diagnósticos)
    const userModelDir = path.join(tmpDir, 'user-model');
    for (const fileName of ['user-profile.json', 'user-observations.json']) {
      const p = path.join(userModelDir, fileName);
      if (fs.existsSync(p)) {
        const raw = fs.readFileSync(p, 'utf8').toLowerCase();
        for (const forbidden of ['tiredness', 'sadness', 'mental_overload', 'agotado', 'frustrado', 'depresion', 'ansiedad']) {
          assert.ok(!raw.includes(forbidden), `Se filtró "${forbidden}" en ${fileName}`);
        }
      }
    }

    const { memoryOS } = await import('../../memory-os');
    const savedConvs = await memoryOS.searchMemories({ workspaceId: tmpDir, category: 'Conversation' });
    for (const conv of savedConvs) {
      const metaKeys = Object.keys(conv.metadata || {}).map((k) => k.toLowerCase());
      for (const forbiddenKey of ['emotion', 'emotionalstate', 'affectivestate', 'mood', 'sentiment', 'diagnosis']) {
        assert.ok(!metaKeys.includes(forbiddenKey), `Metadata prohibida en MemoryOS: ${forbiddenKey}`);
      }
    }

    const { diagnosticsCollector } = await import('../../diagnostics');
    const diagText = JSON.stringify(diagnosticsCollector.getRecent(25)).toLowerCase();
    for (const forbidden of ['tiredness', 'sadness', 'mental_overload', 'emotionaladaptation']) {
      assert.ok(!diagText.includes(forbidden), `Se filtró "${forbidden}" en diagnosticsCollector`);
    }

    // Bloqueo explícito en ActionToolBridge (`memory_save` y `user_model_update_preference`)
    const blockedMem = await ActionToolBridge.executeTool(
      'memory_save',
      {
        title: 'Estado emocional del usuario',
        content: 'El usuario está frustrado y agotado hoy',
        tags: 'emotion:frustration'
      },
      tmpDir,
      'req_mem_block'
    );
    assert.strictEqual(blockedMem.data?.saved, false);
    assert.strictEqual(blockedMem.data?.blockedReason, 'privacy_no_emotional_profile');

    const blockedPref = await ActionToolBridge.executeTool(
      'user_model_update_preference',
      { note: 'El usuario parece deprimido y con burnout' },
      tmpDir,
      'req_pref_block'
    );
    assert.strictEqual(blockedPref.data?.updated, false);
    assert.strictEqual(blockedPref.data?.blockedReason, 'privacy_no_emotional_profile');

    // Guard directo en memoryOS y cloud-memory-sync
    assert.strictEqual(isEmotionalLabelOrDiagnosis('El usuario está muy triste hoy'), true);
    assert.strictEqual(isEmotionalLabelOrDiagnosis('Preferencia: usar formato factura Norte'), false);

    await assert.rejects(
      () =>
        memoryOS.createMemory({
          id: 'mem_should_fail',
          workspaceId: tmpDir,
          userId: 'u_audit',
          category: 'Knowledge',
          title: 'Perfil emocional',
          content: 'Diagnóstico de burnout leve',
          tags: [],
          metadata: {},
          importance: 5
        }),
      /Privacidad/i
    );
    const cloudBlocked = await pushSharedCloudMemory({
      category: 'Preference',
      title: 'Estado emocional',
      content: 'El usuario está cansado y saturado'
    });
    assert.strictEqual(cloudBlocked, false);
  } finally {
    affectiveSessionEngine.clearAllSessions();
    if (originalConfigSvc) serviceRegistry.register('core:config-manager', originalConfigSvc);
    if (originalAiSvc) serviceRegistry.register('ai:provider:google', originalAiSvc);
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }

  console.log('✅ TODOS LOS TESTS DE ADAPTACIÓN EMOCIONAL DISCRETA Y CERO PERSISTENCIA PASARON.');
}

runAffectiveAdaptationTests().catch((err) => {
  console.error('❌ Fallo en tests de adaptación emocional:', err);
  process.exit(1);
});
