import { ISTTProvider, ISTTRequest, ISTTResult } from '../types';
import { sanitizeSTTTranscript, IVerboseAudioSegment } from '../vocabulary-priming';
import { OpenAICompatibleProvider } from '../../../ai-provider-os/providers/openai-compat/openai-compatible-provider';
import { GoogleAuthentication } from '../../../ai-provider-os/providers/google/client/google-authentication';

const GROQ_TRANSCRIBE_ENDPOINT = 'https://api.groq.com/openai/v1/audio/transcriptions';
const GROQ_STT_MODELS = ['whisper-large-v3-turbo', 'whisper-large-v3'];

export type GroqSTTFetch = (input: RequestInfo | URL, init?: RequestInit) => Promise<Response>;

export class GroqSTTProvider implements ISTTProvider {
  public readonly id = 'groq_whisper' as const;
  public readonly name = 'Groq Whisper Large v3 Turbo';
  public readonly isLocal = false;

  private static fetchOverride: GroqSTTFetch | null = null;
  private static apiKeyResolverOverride: (() => string) | null = null;
  private static gatewayConfigResolverOverride:
    | (() => { enabled: boolean; url: string; token: string })
    | null = null;

  private rateLimitCooldownUntilMs = 0;
  private gatewayMissingCooldownUntilMs = 0;

  public static setFetchForTests(fn: GroqSTTFetch | null): void {
    GroqSTTProvider.fetchOverride = fn;
  }

  public static setKeyResolverForTests(fn: (() => string) | null): void {
    GroqSTTProvider.apiKeyResolverOverride = fn;
  }

  public static setGatewayResolverForTests(
    fn: (() => { enabled: boolean; url: string; token: string }) | null
  ): void {
    GroqSTTProvider.gatewayConfigResolverOverride = fn;
  }

  private getFetch(): GroqSTTFetch {
    return GroqSTTProvider.fetchOverride || fetch;
  }

  private resolveDirectApiKey(): string {
    if (GroqSTTProvider.apiKeyResolverOverride) {
      return String(GroqSTTProvider.apiKeyResolverOverride() || '').trim();
    }
    try {
      return new OpenAICompatibleProvider('groq').getApiKey();
    } catch {
      return String(process.env.GROQ_API_KEY || '').trim();
    }
  }

  private resolveGatewayConfig(): { enabled: boolean; url: string; token: string } {
    if (GroqSTTProvider.gatewayConfigResolverOverride) {
      return GroqSTTProvider.gatewayConfigResolverOverride();
    }
    return GoogleAuthentication.getCloudGatewayConfig();
  }

  public resetCooldowns(): void {
    this.rateLimitCooldownUntilMs = 0;
    this.gatewayMissingCooldownUntilMs = 0;
  }

  public async isAvailable(): Promise<boolean> {
    const now = Date.now();
    if (now < this.rateLimitCooldownUntilMs) {
      return false;
    }
    if (this.resolveDirectApiKey()) {
      return true;
    }
    if (now < this.gatewayMissingCooldownUntilMs) {
      return false;
    }
    const gw = this.resolveGatewayConfig();
    return Boolean(gw.enabled && gw.token);
  }

  private extractAudioBytesAndMeta(request: ISTTRequest): {
    bytes: Uint8Array;
    base64: string;
    mimeType: string;
    ext: string;
  } {
    let rawBytes: Uint8Array | null = null;
    if (request.audioBuffer) {
      if (Buffer.isBuffer(request.audioBuffer)) {
        rawBytes = new Uint8Array(request.audioBuffer);
      } else if (request.audioBuffer instanceof Uint8Array) {
        rawBytes = request.audioBuffer;
      } else {
        rawBytes = new Uint8Array(request.audioBuffer);
      }
    } else if (request.audioBase64) {
      rawBytes = new Uint8Array(Buffer.from(request.audioBase64, 'base64'));
    }

    if (!rawBytes || rawBytes.byteLength === 0) {
      throw new Error('Audio vacío para transcripción con Groq Whisper.');
    }

    const cleanMime = (request.mimeType || 'audio/webm').split(';')[0].trim().toLowerCase() || 'audio/webm';
    const ext = cleanMime.includes('wav')
      ? 'wav'
      : cleanMime.includes('mp4') || cleanMime.includes('m4a')
        ? 'm4a'
        : cleanMime.includes('ogg')
          ? 'ogg'
          : cleanMime.includes('mpeg') || cleanMime.includes('mp3')
            ? 'mp3'
            : 'webm';
    const base64 = request.audioBase64 || Buffer.from(rawBytes).toString('base64');

    return { bytes: rawBytes, base64, mimeType: cleanMime, ext };
  }

  private applyRateLimitCooldown(retryAfterHeader: string | null): void {
    const parsedSec = Number(retryAfterHeader || '');
    const waitMs =
      Number.isFinite(parsedSec) && parsedSec > 0
        ? Math.min(180_000, Math.max(10_000, Math.round(parsedSec * 1000)))
        : 45_000;
    this.rateLimitCooldownUntilMs = Date.now() + waitMs;
  }

  public async transcribe(request: ISTTRequest): Promise<ISTTResult> {
    const start = Date.now();
    const { bytes, base64, mimeType, ext } = this.extractAudioBytesAndMeta(request);
    const langCode = (request.language || 'es-ES').slice(0, 2).toLowerCase() || 'es';
    const directKey = this.resolveDirectApiKey();
    const doFetch = this.getFetch();

    if (directKey) {
      const models = request.model
        ? [request.model, ...GROQ_STT_MODELS.filter((m) => m !== request.model)]
        : GROQ_STT_MODELS;

      let lastErr: Error | null = null;
      for (const model of models) {
        const form = new FormData();
        const arrayBuf = bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength) as ArrayBuffer;
        form.append('file', new Blob([arrayBuf], { type: mimeType }), `dictation.${ext}`);
        form.append('model', model);
        form.append('language', langCode);
        form.append('temperature', '0');
        form.append('response_format', 'verbose_json');
        if (request.prompt && request.prompt.trim()) {
          form.append('prompt', request.prompt.trim().slice(0, 600));
        }

        const res = await doFetch(GROQ_TRANSCRIBE_ENDPOINT, {
          method: 'POST',
          headers: {
            Authorization: `Bearer ${directKey}`
          },
          body: form
        });

        if (res.status === 429) {
          this.applyRateLimitCooldown(res.headers?.get?.('retry-after') || null);
          const errText = await res.text().catch(() => '');
          throw new Error(`Groq STT alcanzó su límite temporal (429): ${errText.slice(0, 160)}`);
        }

        if (!res.ok) {
          const errText = await res.text().catch(() => '');
          lastErr = new Error(`Groq STT HTTP ${res.status}: ${errText.slice(0, 180)}`);
          if (res.status === 401 || res.status === 403) {
            throw lastErr;
          }
          continue;
        }

        const data = (await res.json()) as {
          text?: string;
          segments?: IVerboseAudioSegment[];
        };
        const transcript = sanitizeSTTTranscript(data?.text || '', data?.segments);
        return {
          transcript,
          confidence: transcript ? 0.97 : 0.0,
          language: request.language || 'es-ES',
          provider: 'groq_whisper',
          model,
          latencyMs: Date.now() - start
        };
      }

      if (lastErr) throw lastErr;
    }

    // Respaldo vía Alpha Cloud Gateway (/v1/stt/transcribe) cuando no hay clave Groq local
    const gw = this.resolveGatewayConfig();
    if (!gw.enabled || !gw.token) {
      throw new Error('Groq STT no configurado (sin API key local ni Cloud Gateway activo).');
    }

    const gwRes = await doFetch(`${gw.url}/v1/stt/transcribe`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${gw.token}`
      },
      body: JSON.stringify({
        audioBase64: base64,
        mimeType,
        language: request.language || 'es-ES',
        prompt: request.prompt || '',
        isolatePrimarySpeaker: request.isolatePrimarySpeaker
      })
    });

    if (gwRes.status === 404) {
      this.gatewayMissingCooldownUntilMs = Date.now() + 10 * 60_000;
      throw new Error('Cloud Gateway aún no tiene habilitada la ruta /v1/stt/transcribe.');
    }

    if (gwRes.status === 429) {
      this.applyRateLimitCooldown(gwRes.headers?.get?.('retry-after') || null);
      const errText = await gwRes.text().catch(() => '');
      throw new Error(`Cloud Gateway STT alcanzó límite (429): ${errText.slice(0, 160)}`);
    }

    if (!gwRes.ok) {
      const errText = await gwRes.text().catch(() => '');
      throw new Error(`Cloud Gateway STT HTTP ${gwRes.status}: ${errText.slice(0, 180)}`);
    }

    const payload = (await gwRes.json()) as {
      transcript?: string;
      model?: string;
      segments?: IVerboseAudioSegment[];
    };
    const transcript = sanitizeSTTTranscript(payload?.transcript || '', payload?.segments);
    return {
      transcript,
      confidence: transcript ? 0.96 : 0.0,
      language: request.language || 'es-ES',
      provider: 'groq_whisper',
      model: payload?.model || 'whisper-large-v3-turbo',
      latencyMs: Date.now() - start
    };
  }
}
