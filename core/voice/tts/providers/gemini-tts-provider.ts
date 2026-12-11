import { GoogleAuthentication } from '../../../ai-provider-os/providers/google/client/google-authentication';
import { ITTSAudioPayload, ITTSProvider, ITTSVoiceDescriptor } from '../types';
import { parsePcmMimeMetadata, pcm16ToWavBase64 } from '../wav-encoder';

const GEMINI_TTS_MODEL = 'gemini-2.5-flash-preview-tts';
const GEMINI_DIRECT_ORIGIN = 'https://generativelanguage.googleapis.com';

export interface IGeminiTTSAuthSnapshot {
  apiKey: string;
  gatewayEnabled: boolean;
  gatewayUrl: string;
  gatewayToken: string;
}

export type GeminiFetchFn = typeof fetch;

export interface IGeminiTTSDeps {
  fetchFn?: GeminiFetchFn;
  getAuth?: () => IGeminiTTSAuthSnapshot;
  timeoutMs?: number;
}

interface IGeminiAudioPart {
  inlineData?: {
    mimeType?: string;
    data?: string;
  };
}

interface IGeminiGenerateResponse {
  candidates?: Array<{
    content?: {
      parts?: IGeminiAudioPart[];
    };
  }>;
  error?: {
    message?: string;
  };
}

function readDefaultAuth(): IGeminiTTSAuthSnapshot {
  const gw = GoogleAuthentication.getCloudGatewayConfig();
  return {
    apiKey: GoogleAuthentication.getApiKey() || '',
    gatewayEnabled: gw.enabled,
    gatewayUrl: gw.url,
    gatewayToken: gw.token
  };
}

export class GeminiTTSProvider implements ITTSProvider {
  public readonly id = 'gemini-tts' as const;
  public readonly name = 'Gemini Studio HD Audio';
  private readonly fetchFn: GeminiFetchFn;
  private readonly getAuth: () => IGeminiTTSAuthSnapshot;
  private readonly timeoutMs: number;

  constructor(deps?: IGeminiTTSDeps) {
    this.fetchFn = deps?.fetchFn || fetch;
    this.getAuth = deps?.getAuth || readDefaultAuth;
    this.timeoutMs = deps?.timeoutMs ?? 15000;
  }

  public async isAvailable(): Promise<boolean> {
    const auth = this.getAuth();
    return Boolean((auth.gatewayEnabled && auth.gatewayUrl && auth.gatewayToken) || auth.apiKey);
  }

  public async synthesize(
    text: string,
    voice: ITTSVoiceDescriptor
  ): Promise<ITTSAudioPayload> {
    const cleanText = (text || '').trim();
    if (!cleanText) {
      throw new Error('Texto vacío para síntesis Gemini TTS.');
    }

    const auth = this.getAuth();
    const useGateway = Boolean(auth.gatewayEnabled && auth.gatewayUrl && auth.gatewayToken);
    if (!useGateway && !auth.apiKey) {
      throw new Error('Ni Gateway Alpha Cloud ni API Key de Gemini configurados para Gemini TTS.');
    }

    const targetUrl = useGateway
      ? `${auth.gatewayUrl.replace(/\/+$/, '')}/v1beta/models/${GEMINI_TTS_MODEL}:generateContent`
      : `${GEMINI_DIRECT_ORIGIN}/v1beta/models/${GEMINI_TTS_MODEL}:generateContent`;

    const headers: Record<string, string> = {
      'Content-Type': 'application/json'
    };
    if (useGateway) {
      headers['X-Alpha-Token'] = auth.gatewayToken;
    } else {
      headers['x-goog-api-key'] = auth.apiKey;
    }

    const voiceName = voice.provider === 'gemini-tts' ? voice.providerVoiceName : 'Puck';
    const bodyPayload = {
      contents: [{ parts: [{ text: cleanText }] }],
      generationConfig: {
        responseModalities: ['AUDIO'],
        speechConfig: {
          voiceConfig: {
            prebuiltVoiceConfig: {
              voiceName
            }
          }
        }
      }
    };

    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), this.timeoutMs);

    try {
      const response = await this.fetchFn(targetUrl, {
        method: 'POST',
        headers,
        body: JSON.stringify(bodyPayload),
        signal: controller.signal
      });

      const rawText = await response.text();
      let parsed: IGeminiGenerateResponse = {};
      try {
        parsed = rawText ? (JSON.parse(rawText) as IGeminiGenerateResponse) : {};
      } catch {
        parsed = {};
      }

      if (!response.ok) {
        const msg = parsed?.error?.message || `HTTP ${response.status} desde ${GEMINI_TTS_MODEL}`;
        throw new Error(msg);
      }

      const parts = parsed?.candidates?.[0]?.content?.parts || [];
      const audioPart = parts.find((p) => p.inlineData?.data);
      const rawData = audioPart?.inlineData?.data;
      if (!rawData) {
        throw new Error('Gemini TTS no devolvió audio inlineData.');
      }

      const rawMime = audioPart?.inlineData?.mimeType || 'audio/L16;rate=24000';
      const pcmMeta = parsePcmMimeMetadata(rawMime);
      if (pcmMeta.isRawPcm) {
        return {
          audioBase64: pcm16ToWavBase64(
            rawData,
            pcmMeta.sampleRate,
            pcmMeta.channels,
            pcmMeta.bitsPerSample
          ),
          mimeType: 'audio/wav'
        };
      }

      return {
        audioBase64: rawData,
        mimeType: rawMime.split(';')[0].trim() || 'audio/wav'
      };
    } finally {
      clearTimeout(timer);
    }
  }
}
