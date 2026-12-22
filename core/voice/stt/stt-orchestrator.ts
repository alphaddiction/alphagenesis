import { eventBus } from '../../genesis-core/event-bus';
import { serviceRegistry } from '../../genesis-core/service-registry';
import { ISTTPreferences, ISTTProvider, ISTTRequest, ISTTResult, STTProviderId, WhisperModelId } from './types';
import { WhisperLocalSTTProvider } from './providers/whisper-local-provider';
import { GoogleSTTProvider } from './providers/google-stt-provider';
import { whisperInstaller } from './whisper-installer';

export class STTOrchestrator {
  private static instance: STTOrchestrator;
  private providers: Map<STTProviderId, ISTTProvider> = new Map();
  private defaultPrefs: ISTTPreferences = {
    primaryProvider: 'whisper_local',
    allowCloudFallback: true,
    whisperModel: 'base-q5_1',
    maxRetries: 3
  };

  private constructor() {
    this.providers.set('whisper_local', new WhisperLocalSTTProvider());
    this.providers.set('google_ai_studio', new GoogleSTTProvider());
  }

  public static getInstance(): STTOrchestrator {
    if (!STTOrchestrator.instance) {
      STTOrchestrator.instance = new STTOrchestrator();
    }
    return STTOrchestrator.instance;
  }

  public getPreferences(): ISTTPreferences {
    try {
      const configManager = serviceRegistry.get<any>('core:config-manager');
      if (configManager) {
        return {
          ...this.defaultPrefs,
          ...(configManager.get('sttPreferences') || {})
        };
      }
    } catch {}
    return { ...this.defaultPrefs };
  }

  public updatePreferences(updates: Partial<ISTTPreferences>): ISTTPreferences {
    this.defaultPrefs = { ...this.defaultPrefs, ...updates };
    try {
      const configManager = serviceRegistry.get<any>('core:config-manager');
      if (configManager) {
        configManager.set('sttPreferences', this.defaultPrefs);
      }
    } catch {}
    eventBus.publish('voice:stt-preferences-updated', this.defaultPrefs);
    return { ...this.defaultPrefs };
  }

  public getWhisperStatus(modelName?: WhisperModelId) {
    const prefs = this.getPreferences();
    return whisperInstaller.getStatus(modelName || prefs.whisperModel);
  }

  public async installWhisper(modelName?: WhisperModelId) {
    const prefs = this.getPreferences();
    const targetModel = modelName || prefs.whisperModel;
    const status = await whisperInstaller.installWhisper(targetModel);
    if (modelName) {
      this.updatePreferences({ whisperModel: modelName });
    }
    return status;
  }

  public getVoicePrivacyConsents(): {
    voiceCaptureAllowed: boolean;
    cloudTransmissionAllowed: boolean;
  } {
    try {
      const configManager = serviceRegistry.has('core:config-manager')
        ? serviceRegistry.get<any>('core:config-manager')
        : null;
      const consents = configManager?.get?.('userConsents') || {};
      const voiceCaptureAllowed = consents.voiceCapture !== false;
      const cloudTransmissionAllowed =
        consents.audioCloudTransmission !== false && consents.cloudFallback !== false;
      return { voiceCaptureAllowed, cloudTransmissionAllowed };
    } catch {
      return { voiceCaptureAllowed: true, cloudTransmissionAllowed: true };
    }
  }

  public async transcribe(request: ISTTRequest): Promise<ISTTResult> {
    const prefs = this.getPreferences();
    const consents = this.getVoicePrivacyConsents();

    if (!consents.voiceCaptureAllowed) {
      const errMsg = 'La captura y transcripción de voz está desactivada en tus consentimientos de privacidad.';
      eventBus.publish('voice:transcription-failed', { error: errMsg, details: [] });
      throw new Error(errMsg);
    }

    const cloudAllowed = Boolean(prefs.allowCloudFallback && consents.cloudTransmissionAllowed);
    let order: STTProviderId[];
    if (!cloudAllowed) {
      // Nunca enviar audio a la nube si el usuario desactivó la transmisión cloud
      order = ['whisper_local'];
    } else if (prefs.primaryProvider === 'google_ai_studio') {
      order = ['google_ai_studio', 'whisper_local'];
    } else {
      order = ['whisper_local', 'google_ai_studio'];
    }

    eventBus.publish('voice:transcription-started', {
      mimeType: request.mimeType,
      order,
      allowCloudFallback: cloudAllowed
    });

    const errors: Array<{ provider: STTProviderId; message: string }> = [];

    for (let i = 0; i < order.length; i++) {
      const providerId = order[i];
      const provider = this.providers.get(providerId);
      if (!provider) continue;

      const available =
        providerId === 'whisper_local'
          ? await (provider as WhisperLocalSTTProvider).isAvailable(prefs.whisperModel)
          : await provider.isAvailable();

      if (!available) {
        const reason =
          providerId === 'whisper_local'
            ? 'Whisper local o su modelo aún no está instalado.'
            : 'API Key de Google AI Studio no configurada.';
        errors.push({ provider: providerId, message: reason });
        console.warn(`[STTOrchestrator] Proveedor ${providerId} no disponible: ${reason}`);
        continue;
      }

      try {
        const result = await provider.transcribe({
          ...request,
          model: providerId === 'whisper_local' ? prefs.whisperModel : request.model
        });
        result.fallbackUsed = i > 0;
        eventBus.publish('voice:transcription-completed', {
          transcript: result.transcript,
          provider: result.provider,
          model: result.model,
          fallbackUsed: result.fallbackUsed
        });
        return result;
      } catch (err: any) {
        const msg = err?.message || String(err);
        errors.push({ provider: providerId, message: msg });
        console.error(`[STTOrchestrator] Fallo en ${providerId}:`, msg);
      }
    }

    const userFriendly = this.formatUserFriendlyError(errors, {
      ...prefs,
      allowCloudFallback: cloudAllowed
    });
    eventBus.publish('voice:transcription-failed', { error: userFriendly, details: errors });
    throw new Error(userFriendly);
  }

  private formatUserFriendlyError(
    errors: Array<{ provider: STTProviderId; message: string }>,
    prefs: ISTTPreferences
  ): string {
    if (!prefs.allowCloudFallback) {
      const localErr = errors.find((e) => e.provider === 'whisper_local')?.message || '';
      return `No se pudo transcribir en dispositivo local (${localErr}). El envío de audio a la nube está desactivado en Privacidad; instala Whisper local o habilita el respaldo en la nube.`;
    }
    return `No se pudo transcribir el audio en este momento (ni en local ni en la nube). Tu grabación se ha conservado para que puedas reintentar sin volver a hablar.`;
  }
}

export const sttOrchestrator = STTOrchestrator.getInstance();
