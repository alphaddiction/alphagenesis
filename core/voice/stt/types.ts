export type STTProviderId = 'groq_whisper' | 'google_ai_studio' | 'whisper_local';

export type WhisperModelId = 'base-q5_1' | 'small-q5_1' | 'base' | 'small';

export interface ISTTRequest {
  audioBuffer?: Buffer | ArrayBuffer | Uint8Array;
  audioBase64?: string;
  mimeType: string;
  language?: string;
  model?: string;
  isolatePrimarySpeaker?: boolean;
  prompt?: string;
  preferLocalOnly?: boolean;
}

export interface ISTTResult {
  transcript: string;
  confidence: number;
  language: string;
  provider: STTProviderId;
  model: string;
  latencyMs: number;
  fallbackUsed?: boolean;
}

export interface ISTTPreferences {
  primaryProvider: STTProviderId;
  allowCloudFallback: boolean;
  whisperModel: WhisperModelId;
  maxRetries: number;
  vocabularyHints?: string;
}

export interface ISTTProvider {
  id: STTProviderId;
  name: string;
  isLocal: boolean;
  isAvailable(): Promise<boolean>;
  transcribe(request: ISTTRequest): Promise<ISTTResult>;
}

export interface IWhisperInstallStatus {
  installed: boolean;
  binaryPath: string | null;
  ffmpegPath: string | null;
  modelsDir: string;
  modelName: WhisperModelId;
  modelPath: string | null;
  modelInstalled: boolean;
  availableModels: string[];
  missingComponents: string[];
}
