import {
  IVoiceOptions,
  ITranscribeAudioRequest,
  ITranscribeAudioResponse,
  IVoiceIdentityProfile,
  IVoiceIdentityStatus
} from './types';
import { voiceProfileManager } from './voice-profile-manager';
import { sttOrchestrator, ISTTPreferences, WhisperModelId, IWhisperInstallStatus } from './stt';
import {
  ttsOrchestrator,
  ITTSPreferences,
  ITTSRequest,
  ITTSResult,
  ITTSVoiceDescriptor
} from './tts';
import {
  sanitizeTextForSpeech as sanitizeSpeechShared,
  ISpeechPreferences
} from '../../shared/utils/speech-sanitizer';
import { serviceRegistry } from '../genesis-core/service-registry';
import { eventBus } from '../genesis-core/event-bus';

export class VoiceService {
  private static instance: VoiceService;
  private defaultOptions: IVoiceOptions = {
    language: 'es-ES',
    rate: 1.05,
    pitch: 1.0,
    volume: 1.0,
    autoSpeak: true
  };

  private constructor() {
    this.registerWithRegistry();
  }

  public static getInstance(): VoiceService {
    if (!VoiceService.instance) {
      VoiceService.instance = new VoiceService();
    }
    return VoiceService.instance;
  }

  private registerWithRegistry(): void {
    try {
      if (serviceRegistry && !serviceRegistry.has('core:voice-service')) {
        serviceRegistry.register('core:voice-service', this);
      }
    } catch {}
  }

  public getOptions(): IVoiceOptions {
    try {
      const configManager = serviceRegistry.get<any>('core:config-manager');
      if (configManager) {
        return {
          ...this.defaultOptions,
          ...(configManager.get('voiceOptions') || {})
        };
      }
    } catch {}
    return { ...this.defaultOptions };
  }

  public updateOptions(updates: Partial<IVoiceOptions>): IVoiceOptions {
    this.defaultOptions = { ...this.defaultOptions, ...updates };
    try {
      const configManager = serviceRegistry.get<any>('core:config-manager');
      if (configManager) {
        configManager.set('voiceOptions', this.defaultOptions);
      }
    } catch {}
    eventBus.publish('voice:options-updated', this.defaultOptions);
    return { ...this.defaultOptions };
  }

  /**
   * Limpia y acondiciona texto en lenguaje natural para el sintetizador de voz (TTS).
   * Aplica las preferencias de pronunciación en caliente (`speechPreferences`) si están configuradas.
   */
  public sanitizeTextForSpeech(
    rawText: string,
    overridePrefs?: Partial<ISpeechPreferences>
  ): string {
    let storedPrefs: Partial<ISpeechPreferences> | undefined;
    try {
      const configManager = serviceRegistry.get<any>('core:config-manager');
      const cfgPrefs = configManager?.get?.('speechPreferences');
      if (cfgPrefs && typeof cfgPrefs === 'object') {
        storedPrefs = cfgPrefs;
      }
    } catch {}

    const effective = { ...(storedPrefs || {}), ...(overridePrefs || {}) };
    return sanitizeSpeechShared(rawText, {
      codeBlockPlaceholder: ' [Bloque de código omitido] ',
      ...effective
    });
  }

  /**
   * Subsistema STT (Voz a Texto): delega en STTOrchestrator (Whisper Local -> Fallback Google AI Studio)
   */
  public async transcribeAudio(request: ITranscribeAudioRequest): Promise<ITranscribeAudioResponse> {
    const result = await sttOrchestrator.transcribe(request);
    return {
      transcript: result.transcript,
      confidence: result.confidence,
      language: result.language,
      provider: result.provider,
      model: result.model,
      latencyMs: result.latencyMs,
      fallbackUsed: result.fallbackUsed
    };
  }

  public getSTTPreferences(): ISTTPreferences {
    return sttOrchestrator.getPreferences();
  }

  public updateSTTPreferences(updates: Partial<ISTTPreferences>): ISTTPreferences {
    return sttOrchestrator.updatePreferences(updates);
  }

  public getSTTStatus(modelName?: WhisperModelId): IWhisperInstallStatus {
    return sttOrchestrator.getWhisperStatus(modelName);
  }

  public async installWhisperLocal(modelName?: WhisperModelId): Promise<IWhisperInstallStatus> {
    return sttOrchestrator.installWhisper(modelName);
  }

  /**
   * Identifica dispositivo + controlador activo y decide si se requiere muestra de voz (sin bucles)
   */
  public getVoiceIdentityStatus(username: string): IVoiceIdentityStatus {
    const deviceContext = voiceProfileManager.getRuntimeContext();
    const profile = voiceProfileManager.getProfileForController(username);
    const shouldPromptSample = voiceProfileManager.shouldPromptVoiceSample(username);
    return {
      deviceContext,
      profile,
      shouldPromptSample
    };
  }

  public getOwnerVoiceprint(username: string) {
    return voiceProfileManager.getOwnerVoiceprint(username);
  }

  public listVoiceProfiles(): IVoiceIdentityProfile[] {
    return voiceProfileManager.listProfiles();
  }

  public skipVoiceSample(username: string): IVoiceIdentityProfile {
    return voiceProfileManager.markSkipped(username);
  }

  public updateVoiceProfileSettings(
    username: string,
    updates: Partial<
      Pick<
        IVoiceIdentityProfile,
        | 'voiceStudioEndpoint'
        | 'voiceStudioClonePath'
        | 'voiceStudioTtsPath'
        | 'voiceStudioVoiceId'
        | 'clonedVoiceEnabled'
      >
    >
  ): IVoiceIdentityProfile {
    return voiceProfileManager.updateProfileSettings(username, updates);
  }

  /**
   * Guarda la muestra de voz de 10s localmente y la envía a Voice Studio si está activo
   */
  public async registerVoiceSampleWithStudio(params: {
    username: string;
    audioBase64: string;
    mimeType: string;
    durationSec: number;
    voiceStudioEndpoint?: string;
    voiceStudioClonePath?: string;
    voiceStudioTtsPath?: string;
  }): Promise<{
    savedLocally: boolean;
    syncedToStudio: boolean;
    pendingSync: boolean;
    message: string;
    profile: IVoiceIdentityProfile;
  }> {
    const profile = voiceProfileManager.saveVoiceSample(params);
    return await this.syncProfileSampleToStudio(profile, params.audioBase64);
  }

  public async syncStoredSampleToVoiceStudio(
    username: string,
    overrides?: { voiceStudioEndpoint?: string; voiceStudioClonePath?: string; voiceStudioTtsPath?: string }
  ): Promise<{
    savedLocally: boolean;
    syncedToStudio: boolean;
    pendingSync: boolean;
    message: string;
    profile: IVoiceIdentityProfile;
  }> {
    let profile = voiceProfileManager.getProfileForController(username);
    if (!profile) {
      throw new Error('No hay ninguna muestra de voz registrada para este usuario en este equipo.');
    }
    if (overrides) {
      profile = voiceProfileManager.updateProfileSettings(username, overrides);
    }
    const base64 = voiceProfileManager.readSampleBase64(profile);
    if (!base64) {
      throw new Error('No se encontró el archivo de audio local de la muestra de 10 segundos.');
    }
    return await this.syncProfileSampleToStudio(profile, base64);
  }

  public async checkVoiceStudioStatus(endpointOverride?: string): Promise<{
    online: boolean;
    endpoint: string;
    version?: string;
    engine?: string;
    device?: string;
    profiles: Array<{ id: string; name: string; kind?: string; language?: string; isDemo?: boolean }>;
    error?: string;
  }> {
    const baseUrl = (endpointOverride || 'http://127.0.0.1:3900').trim().replace(/\/+$/, '');
    try {
      const healthRes = await fetch(`${baseUrl}/health`, {
        method: 'GET',
        signal: AbortSignal.timeout(3000)
      });
      if (!healthRes.ok) {
        return {
          online: false,
          endpoint: baseUrl,
          profiles: [],
          error: `Voice Studio devolvió HTTP ${healthRes.status} en /health`
        };
      }
      const health: any = await healthRes.json().catch(() => ({}));
      let profiles: Array<{ id: string; name: string; kind?: string; language?: string; isDemo?: boolean }> = [];
      try {
        const profRes = await fetch(`${baseUrl}/profiles`, {
          method: 'GET',
          signal: AbortSignal.timeout(4000)
        });
        if (profRes.ok) {
          const profJson: any = await profRes.json().catch(() => []);
          const list = Array.isArray(profJson) ? profJson : Array.isArray(profJson?.value) ? profJson.value : [];
          profiles = list.map((p: any) => ({
            id: String(p.id),
            name: String(p.name || p.id),
            kind: p.kind,
            language: p.language,
            isDemo: Boolean(p.is_demo)
          }));
        }
      } catch {
        // /health ok aunque /profiles falle
      }

      return {
        online: true,
        endpoint: baseUrl,
        version: health.version,
        engine: health.engine,
        device: health.device,
        profiles
      };
    } catch (err: any) {
      return {
        online: false,
        endpoint: baseUrl,
        profiles: [],
        error: err?.message || 'No se pudo conectar con Voice Studio'
      };
    }
  }

  private async syncProfileSampleToStudio(
    profile: IVoiceIdentityProfile,
    audioBase64: string
  ): Promise<{
    savedLocally: boolean;
    syncedToStudio: boolean;
    pendingSync: boolean;
    message: string;
    profile: IVoiceIdentityProfile;
  }> {
    const baseUrl = (profile.voiceStudioEndpoint || 'http://127.0.0.1:3900').replace(/\/+$/, '');
    const clonePath = (profile.voiceStudioClonePath || '/profiles').startsWith('/')
      ? profile.voiceStudioClonePath || '/profiles'
      : `/${profile.voiceStudioClonePath}`;
    const targetUrl = `${baseUrl}${clonePath}`;

    try {
      const audioBytes = Buffer.from(audioBase64, 'base64');
      const ext = (profile.sampleMimeType || '').includes('wav') ? 'wav' : 'webm';
      const profileName = `${profile.username}_${profile.deviceId}`;
      const audioBlob = new Blob([audioBytes], { type: profile.sampleMimeType || 'audio/wav' });

      let res: Response | null = null;
      if (profile.voiceStudioVoiceId && clonePath === '/profiles' && profile.voiceStudioVoiceId !== 'demo0001') {
        let canUpdateInPlace = false;
        try {
          const checkRes = await fetch(`${baseUrl}/profiles/${encodeURIComponent(profile.voiceStudioVoiceId)}`, {
            method: 'GET',
            signal: AbortSignal.timeout(3000)
          });
          if (checkRes.ok) {
            const existing: any = await checkRes.json().catch(() => null);
            if (existing && !existing.is_demo && existing.kind === 'clone') {
              canUpdateInPlace = true;
            }
          }
        } catch {
          canUpdateInPlace = false;
        }

        if (canUpdateInPlace) {
          const putForm = new FormData();
          putForm.append('name', profileName);
          putForm.append('language', 'Spanish');
          putForm.append('ref_audio', audioBlob, `sample.${ext}`);
          const putRes = await fetch(`${baseUrl}/profiles/${encodeURIComponent(profile.voiceStudioVoiceId)}/audio`, {
            method: 'PUT',
            body: putForm,
            signal: AbortSignal.timeout(15000)
          });
          if (putRes.status !== 404) {
            res = putRes;
          }
        }
      }

      if (!res) {
        const postForm = new FormData();
        postForm.append('name', profileName);
        postForm.append('kind', 'clone');
        postForm.append('language', 'Spanish');
        postForm.append('ref_audio', audioBlob, `sample.${ext}`);
        // Compatibilidad adicional si se usa un endpoint custom distinto de /profiles
        if (clonePath !== '/profiles') {
          postForm.append('username', profile.username);
          postForm.append('device_id', profile.deviceId);
          postForm.append('audio', audioBlob, `sample.${ext}`);
        }
        res = await fetch(targetUrl, {
          method: 'POST',
          body: postForm,
          signal: AbortSignal.timeout(12000)
        });
      }

      if (!res.ok) {
        const errBody = await res.text().catch(() => '');
        const updated = voiceProfileManager.updateProfileSettings(profile.username, {
          lastError: `Voice Studio devolvió HTTP ${res.status}: ${errBody.slice(0, 120)}`
        });
        return {
          savedLocally: true,
          syncedToStudio: false,
          pendingSync: true,
          message: `Muestra guardada localmente. Voice Studio respondió HTTP ${res.status}; podrás sincronizarla en Configuración.`,
          profile: updated
        };
      }

      const data: any = await res.json().catch(() => ({}));
      const voiceId = data.id || data.voice_id || data.voiceId || data.name || profile.voiceStudioVoiceId || profileName;
      const updated = voiceProfileManager.updateProfileSettings(profile.username, {
        sampleStatus: 'synced_voice_studio',
        voiceStudioVoiceId: String(voiceId),
        clonedVoiceEnabled: true,
        lastError: undefined
      });

      eventBus.publish('voice:studio-cloned', { username: profile.username, voiceId });
      return {
        savedLocally: true,
        syncedToStudio: true,
        pendingSync: false,
        message: `Muestra enviada y vinculada en Voice Studio (ID: ${voiceId}).`,
        profile: updated
      };
    } catch (err: any) {
      const updated = voiceProfileManager.updateProfileSettings(profile.username, {
        lastError: `Voice Studio no accesible en ${targetUrl}: ${err.message}`
      });
      return {
        savedLocally: true,
        syncedToStudio: false,
        pendingSync: true,
        message: 'Muestra de 10s guardada localmente. Cuando tengas Voice Studio iniciado, pulsa "Sincronizar" en Configuración.',
        profile: updated
      };
    }
  }

  /**
   * Sintetiza voz usando Voice Studio clonado si está configurado y en línea
   */
  public async synthesizeWithVoiceStudio(params: {
    username: string;
    text: string;
    language?: string;
  }): Promise<{ audioBase64: string; mimeType: string } | null> {
    const profile = voiceProfileManager.getProfileForController(params.username);
    if (!profile || !profile.clonedVoiceEnabled || !profile.voiceStudioVoiceId) {
      return null;
    }

    const cleanText = this.sanitizeTextForSpeech(params.text);
    if (!cleanText) return null;

    const baseUrl = (profile.voiceStudioEndpoint || 'http://127.0.0.1:3900').replace(/\/+$/, '');
    const ttsPath = (profile.voiceStudioTtsPath || '/v1/audio/speech').startsWith('/')
      ? profile.voiceStudioTtsPath || '/v1/audio/speech'
      : `/${profile.voiceStudioTtsPath}`;

    const isOpenAICompat = ttsPath === '/v1/audio/speech';
    const payload = isOpenAICompat
      ? {
          model: 'tts-1',
          input: cleanText.slice(0, 4096),
          voice: profile.voiceStudioVoiceId,
          response_format: 'wav',
          speed: 1.0
        }
      : {
          text: cleanText,
          voice_id: profile.voiceStudioVoiceId,
          voiceId: profile.voiceStudioVoiceId,
          language: params.language || 'es'
        };

    try {
      const res = await fetch(`${baseUrl}${ttsPath}`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload),
        signal: AbortSignal.timeout(60000)
      });

      if (!res.ok) return null;

      const contentType = res.headers.get('content-type') || 'audio/wav';
      if (contentType.includes('application/json')) {
        const json: any = await res.json();
        const b64 = json.audioBase64 || json.audio_base64 || json.audio;
        if (!b64) return null;
        return { audioBase64: b64, mimeType: json.mimeType || 'audio/wav' };
      }

      const arrBuf = await res.arrayBuffer();
      return {
        audioBase64: Buffer.from(arrBuf).toString('base64'),
        mimeType: contentType.split(';')[0].trim() || 'audio/wav'
      };
    } catch {
      return null;
    }
  }

  public getTTSCatalog(): ITTSVoiceDescriptor[] {
    return ttsOrchestrator.listVoices();
  }

  public getTTSPreferences(): ITTSPreferences {
    return ttsOrchestrator.getPreferences();
  }

  public updateTTSPreferences(updates: Partial<ITTSPreferences>): ITTSPreferences {
    return ttsOrchestrator.updatePreferences(updates);
  }

  public async synthesizeSpeech(request: ITTSRequest): Promise<ITTSResult | null> {
    ttsOrchestrator.setVoiceStudioHandler((params) => this.synthesizeWithVoiceStudio(params));
    const cleanText = this.sanitizeTextForSpeech(request.text || '');
    if (!cleanText) return null;
    return ttsOrchestrator.synthesize({
      ...request,
      text: cleanText
    });
  }
}

export const voiceService = VoiceService.getInstance();
