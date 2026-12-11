import { eventBus } from '../../genesis-core/event-bus';
import { serviceRegistry } from '../../genesis-core/service-registry';
import {
  ITTSAudioPayload,
  ITTSPreferences,
  ITTSProvider,
  ITTSRequest,
  ITTSResult,
  ITTSVoiceDescriptor,
  TTSEngineMode
} from './types';
import {
  DEFAULT_ALPHA_VOICES,
  DEFAULT_EN_VOICE_ID,
  DEFAULT_ES_VOICE_ID,
  resolveVoiceDescriptor
} from './voice-catalog';
import { clampRate, EdgeNeuralTTSProvider } from './providers/edge-neural-provider';
import { GeminiTTSProvider } from './providers/gemini-tts-provider';

export interface ITTSConfigStore {
  get<T>(key: string, defaultValue?: T): T;
  set?(key: string, value: unknown): unknown;
}

export type VoiceStudioSynthesizerFn = (params: {
  username: string;
  text: string;
  language?: string;
}) => Promise<ITTSAudioPayload | null>;

export interface ITTSOrchestratorDeps {
  edgeProvider?: ITTSProvider;
  geminiProvider?: ITTSProvider;
  voiceStudioHandler?: VoiceStudioSynthesizerFn | null;
  configStoreResolver?: () => ITTSConfigStore | null;
  catalog?: ITTSVoiceDescriptor[];
}

const VALID_MODES = new Set<TTSEngineMode>(['auto', 'alpha-cloud', 'voicestudio-local', 'system']);

function defaultConfigStoreResolver(): ITTSConfigStore | null {
  try {
    return serviceRegistry.get<ITTSConfigStore>('core:config-manager') || null;
  } catch {
    return null;
  }
}

export class TTSOrchestrator {
  private static instance: TTSOrchestrator;

  private readonly edgeProvider: ITTSProvider;
  private readonly geminiProvider: ITTSProvider;
  private readonly configStoreResolver: () => ITTSConfigStore | null;
  private readonly catalog: ITTSVoiceDescriptor[];
  private voiceStudioHandler: VoiceStudioSynthesizerFn | null;

  private defaultPrefs: ITTSPreferences = {
    mode: 'auto',
    voiceId: DEFAULT_ES_VOICE_ID,
    englishVoiceId: DEFAULT_EN_VOICE_ID,
    rate: 1.05,
    allowGeminiFallback: true
  };

  constructor(deps?: ITTSOrchestratorDeps) {
    this.edgeProvider = deps?.edgeProvider || new EdgeNeuralTTSProvider();
    this.geminiProvider = deps?.geminiProvider || new GeminiTTSProvider();
    this.voiceStudioHandler = deps?.voiceStudioHandler || null;
    this.configStoreResolver = deps?.configStoreResolver || defaultConfigStoreResolver;
    this.catalog = deps?.catalog || DEFAULT_ALPHA_VOICES;
  }

  public static getInstance(): TTSOrchestrator {
    if (!TTSOrchestrator.instance) {
      TTSOrchestrator.instance = new TTSOrchestrator();
    }
    return TTSOrchestrator.instance;
  }

  public setVoiceStudioHandler(handler: VoiceStudioSynthesizerFn | null): void {
    this.voiceStudioHandler = handler;
  }

  public listVoices(): ITTSVoiceDescriptor[] {
    return this.catalog.map((v) => ({ ...v }));
  }

  public getPreferences(): ITTSPreferences {
    const store = this.configStoreResolver();
    if (!store) {
      return { ...this.defaultPrefs };
    }

    const nested = store.get<Partial<ITTSPreferences> | undefined>('ttsPreferences');
    const flatMode = store.get<TTSEngineMode | undefined>('ttsEngine');
    const flatVoiceId = store.get<string | undefined>('ttsVoiceId');
    const flatEnglishVoiceId = store.get<string | undefined>('ttsEnglishVoiceId');
    const flatRate = store.get<number | undefined>('ttsRate');

    const candidateMode = nested?.mode ?? flatMode ?? this.defaultPrefs.mode;
    const mode: TTSEngineMode = VALID_MODES.has(candidateMode) ? candidateMode : 'auto';

    return {
      mode,
      voiceId: nested?.voiceId || flatVoiceId || this.defaultPrefs.voiceId,
      englishVoiceId: nested?.englishVoiceId || flatEnglishVoiceId || this.defaultPrefs.englishVoiceId,
      rate: clampRate(nested?.rate ?? flatRate ?? this.defaultPrefs.rate),
      allowGeminiFallback:
        nested?.allowGeminiFallback ?? this.defaultPrefs.allowGeminiFallback
    };
  }

  public updatePreferences(updates: Partial<ITTSPreferences>): ITTSPreferences {
    const current = this.getPreferences();
    const nextMode = updates.mode && VALID_MODES.has(updates.mode) ? updates.mode : current.mode;
    const next: ITTSPreferences = {
      mode: nextMode,
      voiceId: updates.voiceId || current.voiceId,
      englishVoiceId: updates.englishVoiceId || current.englishVoiceId,
      rate: clampRate(updates.rate ?? current.rate),
      allowGeminiFallback: updates.allowGeminiFallback ?? current.allowGeminiFallback
    };

    this.defaultPrefs = next;

    const store = this.configStoreResolver();
    if (store?.set) {
      try {
        store.set('ttsPreferences', next);
        store.set('ttsEngine', next.mode);
        store.set('ttsVoiceId', next.voiceId);
        store.set('ttsEnglishVoiceId', next.englishVoiceId);
        store.set('ttsRate', next.rate);
      } catch {
        // Ignorar fallos de escritura en configStore en tests sin setter
      }
    }

    eventBus.publish('voice:tts-preferences-updated', next);
    return { ...next };
  }

  public resolveTargetVoice(requestVoiceId?: string, language?: string, prefs?: ITTSPreferences): ITTSVoiceDescriptor {
    const activePrefs = prefs || this.getPreferences();
    if (requestVoiceId) {
      return resolveVoiceDescriptor(requestVoiceId, language, this.catalog);
    }

    const lang = (language || 'es-ES').toLowerCase();
    const chosenId =
      lang.startsWith('en') && activePrefs.voiceId.startsWith('es-')
        ? activePrefs.englishVoiceId
        : activePrefs.voiceId;

    return resolveVoiceDescriptor(chosenId, language, this.catalog);
  }

  public async synthesize(request: ITTSRequest): Promise<ITTSResult | null> {
    const cleanText = (request.text || '').trim();
    if (!cleanText) return null;

    const startTime = Date.now();
    const prefs = this.getPreferences();
    const effectiveMode: TTSEngineMode =
      request.mode && VALID_MODES.has(request.mode) ? request.mode : prefs.mode;
    const effectiveRate = clampRate(request.rate ?? prefs.rate);
    const effectiveLang = request.language || 'es-ES';

    if (effectiveMode === 'system') {
      return null;
    }

    let attemptedVoiceStudio = false;

    // 1. Voice Studio Clonado (en modo 'voicestudio-local' o 'auto' cuando esté disponible)
    if (
      (effectiveMode === 'voicestudio-local' || effectiveMode === 'auto') &&
      request.username &&
      this.voiceStudioHandler
    ) {
      attemptedVoiceStudio = true;
      try {
        const cloned = await this.voiceStudioHandler({
          username: request.username,
          text: cleanText,
          language: effectiveLang.slice(0, 2)
        });
        if (cloned?.audioBase64) {
          const result: ITTSResult = {
            audioBase64: cloned.audioBase64,
            mimeType: cloned.mimeType || 'audio/wav',
            provider: 'voicestudio-local',
            voiceId: 'voicestudio',
            latencyMs: Date.now() - startTime,
            fallbackUsed: false,
            engineLabel: 'Voice Studio (Voz Clonada)',
            preserveRateMultiplier: 1
          };
          eventBus.publish('voice:tts-synthesized', {
            provider: result.provider,
            voiceId: result.voiceId,
            latencyMs: result.latencyMs,
            fallbackUsed: result.fallbackUsed
          });
          return result;
        }
      } catch (err) {
        console.warn('[TTSOrchestrator] Fallo en Voice Studio:', err instanceof Error ? err.message : err);
      }

      if (effectiveMode === 'voicestudio-local') {
        return null;
      }
    } else if (effectiveMode === 'voicestudio-local') {
      return null;
    }

    // 2. Motor Neural Alpha Cloud (Edge Neural y Gemini Studio HD con fallback cruzado)
    const primaryVoice = this.resolveTargetVoice(request.voiceId, effectiveLang, prefs);
    const attempts: ITTSVoiceDescriptor[] = [primaryVoice];

    if (primaryVoice.provider === 'edge-neural' && prefs.allowGeminiFallback) {
      const geminiFallback = this.catalog.find((v) => v.provider === 'gemini-tts');
      if (geminiFallback) attempts.push(geminiFallback);
    } else if (primaryVoice.provider === 'gemini-tts') {
      const fallbackEdgeId = effectiveLang.toLowerCase().startsWith('en')
        ? DEFAULT_EN_VOICE_ID
        : DEFAULT_ES_VOICE_ID;
      const edgeFallback = resolveVoiceDescriptor(fallbackEdgeId, effectiveLang, this.catalog);
      attempts.push(edgeFallback);
    }

    for (let idx = 0; idx < attempts.length; idx++) {
      const candidateVoice = attempts[idx];
      const provider =
        candidateVoice.provider === 'gemini-tts' ? this.geminiProvider : this.edgeProvider;

      try {
        const available = await provider.isAvailable();
        if (!available) continue;

        const payload = await provider.synthesize(cleanText, candidateVoice, {
          rate: effectiveRate,
          language: effectiveLang
        });

        if (payload?.audioBase64) {
          const fallbackUsed = attemptedVoiceStudio || idx > 0;
          const result: ITTSResult = {
            audioBase64: payload.audioBase64,
            mimeType: payload.mimeType,
            provider: candidateVoice.provider,
            voiceId: candidateVoice.id,
            latencyMs: Date.now() - startTime,
            fallbackUsed,
            engineLabel:
              candidateVoice.provider === 'gemini-tts'
                ? 'Gemini Studio HD Audio'
                : 'Alpha Cloud Neural',
            preserveRateMultiplier: candidateVoice.provider === 'gemini-tts' ? effectiveRate : 1
          };

          eventBus.publish('voice:tts-synthesized', {
            provider: result.provider,
            voiceId: result.voiceId,
            latencyMs: result.latencyMs,
            fallbackUsed: result.fallbackUsed
          });
          return result;
        }
      } catch (err) {
        console.warn(
          `[TTSOrchestrator] Fallo en ${candidateVoice.provider} (${candidateVoice.id}):`,
          err instanceof Error ? err.message : err
        );
      }
    }

    // 3. Sin conexión ni proveedores cloud: devolver null para que Renderer use System TTS
    return null;
  }
}

export const ttsOrchestrator = TTSOrchestrator.getInstance();
