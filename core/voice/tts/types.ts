export type TTSEngineMode = 'auto' | 'alpha-cloud' | 'voicestudio-local' | 'system';

export type TTSProviderId = 'voicestudio-local' | 'edge-neural' | 'gemini-tts' | 'system';

export type TTSTier = 'free' | 'pro';

export interface ITTSVoiceDescriptor {
  id: string;
  name: string;
  provider: 'edge-neural' | 'gemini-tts';
  providerVoiceName: string;
  language: string;
  gender: 'male' | 'female' | 'neutral';
  tier: TTSTier;
  description: string;
}

export interface ITTSPreferences {
  mode: TTSEngineMode;
  voiceId: string;
  englishVoiceId: string;
  rate: number;
  allowGeminiFallback: boolean;
}

export interface ITTSRequest {
  text: string;
  language?: string;
  voiceId?: string;
  mode?: TTSEngineMode;
  rate?: number;
  username?: string;
}

export interface ITTSAudioPayload {
  audioBase64: string;
  mimeType: string;
}

export interface ITTSResult extends ITTSAudioPayload {
  provider: TTSProviderId;
  voiceId: string;
  latencyMs: number;
  fallbackUsed: boolean;
  engineLabel: string;
  preserveRateMultiplier?: number;
}

export interface ITTSProvider {
  id: 'edge-neural' | 'gemini-tts';
  name: string;
  isAvailable(): Promise<boolean>;
  synthesize(
    text: string,
    voice: ITTSVoiceDescriptor,
    options?: { rate?: number; language?: string }
  ): Promise<ITTSAudioPayload>;
}
