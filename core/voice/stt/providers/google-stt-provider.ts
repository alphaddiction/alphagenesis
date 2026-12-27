import { ISTTProvider, ISTTRequest, ISTTResult } from '../types';
import { sanitizeSTTTranscript } from '../vocabulary-priming';
import { GoogleAuthentication } from '../../../ai-provider-os/providers/google/client/google-authentication';

const GOOGLE_STT_MODELS = ['gemini-2.5-flash', 'gemini-3.5-flash', 'gemini-flash-latest', 'gemini-2.0-flash'];

export class GoogleSTTProvider implements ISTTProvider {
  public id = 'google_ai_studio' as const;
  public name = 'Google AI Studio (Gemini)';
  public isLocal = false;

  public async isAvailable(): Promise<boolean> {
    return Boolean(GoogleAuthentication.getApiKey() || GoogleAuthentication.getCloudGatewayConfig().enabled);
  }

  public async transcribe(request: ISTTRequest): Promise<ISTTResult> {
    const start = Date.now();
    const { googleAIProvider } = await import('../../../ai-provider-os');

    let base64Data = request.audioBase64 || '';
    if (!base64Data && request.audioBuffer) {
      if (Buffer.isBuffer(request.audioBuffer)) {
        base64Data = request.audioBuffer.toString('base64');
      } else if (request.audioBuffer instanceof Uint8Array) {
        base64Data = Buffer.from(request.audioBuffer).toString('base64');
      } else {
        base64Data = Buffer.from(new Uint8Array(request.audioBuffer)).toString('base64');
      }
    }

    if (!base64Data) {
      throw new Error('No se recibió audio válido para transcribir.');
    }

    const cleanMimeType = (request.mimeType || 'audio/webm').split(';')[0].trim() || 'audio/webm';
    const langLabel = (request.language || 'es-ES').startsWith('en') ? 'inglés' : 'español';
    const glossaryNote =
      request.prompt && request.prompt.trim()
        ? ` Referencia de términos/nombres probables (úsalos solo si realmente se pronuncian): ${request.prompt.trim().slice(0, 420)}.`
        : '';
    const prompt = request.isolatePrimarySpeaker
      ? `Transcribe exactamente el mensaje principal de voz en ${langLabel}. Si escuchas una voz cercana principal y voces secundarias, murmullos o televisión de fondo, transcribe ÚNICAMENTE la voz principal cercana e ignora comentarios ajenos o de fondo. Si solo se escuchan voces lejanas de fondo sin hablante principal claro, devuelve una cadena vacía. Devuelve únicamente el texto transcrito sin comentarios ni comillas.${glossaryNote}`
      : `Transcribe exactamente el siguiente mensaje de voz a texto en ${langLabel}. Devuelve únicamente la transcripción literal sin comentarios ni comillas.${glossaryNote}`;

    const modelsToTry = request.model
      ? [request.model, ...GOOGLE_STT_MODELS.filter((m) => m !== request.model)]
      : GOOGLE_STT_MODELS;

    let lastError: any = null;

    for (const model of modelsToTry) {
      try {
        const response = await googleAIProvider.generateChatResponse(
          [
            {
              role: 'user',
              content: [
                { type: 'text', text: prompt },
                {
                  inlineData: {
                    mimeType: cleanMimeType,
                    data: base64Data
                  }
                }
              ] as any
            }
          ],
          { model, maxRetries: 2 }
        );

        const transcript = sanitizeSTTTranscript(response.response);
        return {
          transcript,
          confidence: transcript ? 0.95 : 0.0,
          language: request.language || 'es-ES',
          provider: 'google_ai_studio',
          model,
          latencyMs: Date.now() - start
        };
      } catch (err: any) {
        lastError = err;
        console.warn(`[GoogleSTTProvider] Modelo ${model} falló en transcripción: ${err?.message || err}`);
      }
    }

    throw lastError || new Error('Google AI Studio no pudo completar la transcripción.');
  }
}
