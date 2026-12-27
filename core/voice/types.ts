export interface IVoiceOptions {
  language: string;
  rate: number;
  pitch: number;
  volume: number;
  voiceName?: string;
  autoSpeak: boolean;
}

export interface ITranscribeAudioRequest {
  audioBuffer?: Buffer | ArrayBuffer | Uint8Array;
  audioBase64?: string;
  mimeType: string;
  language?: string;
  isolatePrimarySpeaker?: boolean;
  prompt?: string;
  preferLocalOnly?: boolean;
}

export interface ITranscribeAudioResponse {
  transcript: string;
  confidence: number;
  language: string;
  provider?: string;
  model?: string;
  latencyMs?: number;
  fallbackUsed?: boolean;
}

export interface ISynthesizeSpeechRequest {
  text: string;
  options?: Partial<IVoiceOptions>;
}

export interface ISynthesizeSpeechResponse {
  audioUrl?: string;
  audioBase64?: string;
  mimeType?: string;
  durationMs?: number;
}

export type VoiceSampleStatus = 'none' | 'recorded_local' | 'synced_voice_studio' | 'skipped';

export interface IDeviceRuntimeContext {
  deviceId: string;
  hostname: string;
  osUsername: string;
  platform: string;
  arch: string;
}

export interface IVoiceIdentityProfile {
  profileId: string;
  username: string;
  normalizedUser: string;
  deviceId: string;
  hostname: string;
  osUsername: string;
  platform: string;
  sampleStatus: VoiceSampleStatus;
  sampleDurationSec: number;
  sampleAudioPath: string | null;
  sampleMimeType: string | null;
  voiceStudioEndpoint: string;
  voiceStudioClonePath: string;
  voiceStudioTtsPath: string;
  voiceStudioVoiceId: string | null;
  clonedVoiceEnabled: boolean;
  lastError?: string;
  createdAt: string;
  updatedAt: string;
  lastSeenAt: string;
}

export interface IVoiceIdentityStatus {
  deviceContext: IDeviceRuntimeContext;
  profile: IVoiceIdentityProfile | null;
  shouldPromptSample: boolean;
}
