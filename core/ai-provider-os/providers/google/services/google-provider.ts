import { IAIProvider, IAIMessage, IAIProviderOptions, IAIResponse } from '../../../types';
import { GoogleAuthentication } from '../client/google-authentication';
import { GoogleModelRegistry } from '../models/google-model-registry';
import { GoogleRequestMapper } from '../mapping/google-request-mapper';
import { GoogleResponseMapper } from '../mapping/google-response-mapper';
import { GoogleErrorHandler } from '../errors/google-error-handler';
import { serviceRegistry } from '../../../../genesis-core/service-registry';

const LEGACY_MODEL_FALLBACKS: Record<string, string[]> = {
  'gemini-2.5-flash': [
    'gemini-3.5-flash',
    'gemini-3.5-flash-lite',
    'gemini-flash-latest',
    'gemini-2.5-flash-lite',
    'gemini-flash-lite-latest',
    'gemini-2.0-flash'
  ],
  'gemini-3.5-flash': [
    'gemini-3.5-flash-lite',
    'gemini-3.6-flash',
    'gemini-3.7-flash',
    'gemini-3.8-flash',
    'gemini-2.5-flash',
    'gemini-2.5-flash-lite',
    'gemini-3.1-flash-lite',
    'gemini-flash-latest',
    'gemini-flash-lite-latest'
  ],
  'gemini-3.5-flash-lite': [
    'gemini-2.5-flash-lite',
    'gemini-flash-lite-latest',
    'gemini-2.5-flash',
    'gemini-3.5-flash',
    'gemini-flash-latest',
    'gemini-2.0-flash'
  ],
  'gemini-2.0-flash': [
    'gemini-3.5-flash-lite',
    'gemini-2.5-flash-lite',
    'gemini-flash-lite-latest',
    'gemini-3.5-flash',
    'gemini-flash-latest'
  ],
  'gemini-2.5-flash-lite': [
    'gemini-3.5-flash-lite',
    'gemini-flash-lite-latest',
    'gemini-2.5-flash',
    'gemini-3.5-flash',
    'gemini-2.0-flash'
  ],
  'gemini-2.5-pro': [
    'gemini-pro-latest',
    'gemini-3.1-pro-preview',
    'gemini-3.5-flash',
    'gemini-3.5-flash-lite',
    'gemini-2.5-flash'
  ],
  'gemini-2.0-flash-exp': [
    'gemini-3.5-flash',
    'gemini-3.5-flash-lite',
    'gemini-flash-latest',
    'gemini-2.5-flash-lite'
  ]
};

const DEFAULT_CHAT_ROTATION_CHAIN = [
  'gemini-3.5-flash',
  'gemini-3.5-flash-lite',
  'gemini-3.6-flash',
  'gemini-3.7-flash',
  'gemini-3.8-flash',
  'gemini-2.5-flash',
  'gemini-2.5-flash-lite',
  'gemini-3.1-flash-lite',
  'gemini-flash-latest',
  'gemini-flash-lite-latest'
];

export class GoogleAIProvider implements IAIProvider {
  public id = 'google';

  private resolveModelFallbackCandidates(model: string): string[] {
    const clean = String(model || '').trim();
    if (/tts|image/i.test(clean)) return [];
    const mapped = LEGACY_MODEL_FALLBACKS[clean];
    const pool = mapped ? mapped : DEFAULT_CHAT_ROTATION_CHAIN;
    return Array.from(new Set(pool.filter((candidate) => candidate && candidate !== clean)));
  }

  private resolveInferenceTarget(
    model: string,
    action: 'generateContent' | 'streamGenerateContent'
  ): { url: string; headers: Record<string, string>; targetLabel: string } {
    if (GoogleAuthentication.isCloudGatewayPreferred()) {
      const cloud = GoogleAuthentication.getCloudGatewayConfig();
      return {
        url: `${cloud.url}/v1/gemini/${encodeURIComponent(model)}:${action}`,
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${cloud.token}`,
          'X-Alpha-Device-Id': GoogleAuthentication.getDeviceId()
        },
        targetLabel: `Alpha Cloud Gateway (${cloud.url})`
      };
    }

    const apiKey = GoogleAuthentication.getApiKey();
    if (!apiKey) {
      throw GoogleErrorHandler.handleError({
        status: 401,
        message: 'Falta API Key local o configuración de Alpha Cloud Gateway.'
      });
    }

    return {
      url: `https://generativelanguage.googleapis.com/v1beta/models/${model}:${action}?key=${apiKey}`,
      headers: { 'Content-Type': 'application/json' },
      targetLabel: `Google AI Studio (...${GoogleAuthentication.getMaskedKey()})`
    };
  }

  public async generateChatResponse(
    messages: IAIMessage[],
    options?: IAIProviderOptions
  ): Promise<IAIResponse> {
    const start = Date.now();
    const configManager = serviceRegistry.has('core:config-manager')
      ? serviceRegistry.get<any>('core:config-manager')
      : null;
    let activeModel = options?.model || configManager?.get('aiModel') || process.env.AI_MODEL || 'gemini-2.5-flash';
    const maxRetries = Math.max(0, options?.maxRetries ?? 3);

    const mappedBody = GoogleRequestMapper.mapRequest(messages, options);
    const bodyPayload = JSON.stringify(mappedBody);
    const fallbackQueue = this.resolveModelFallbackCandidates(activeModel);
    let fallbackIndex = 0;
    let modelSwitches = 0;
    let sameModelRetries = 0;

    let target = this.resolveInferenceTarget(activeModel, 'generateContent');
    this.logInfo(`Iniciando inferencia. Modelo: "${activeModel}". Destino: ${target.targetLabel}`);

    let lastErr: any = null;

    for (let attempt = 0; attempt <= maxRetries + fallbackQueue.length + 1; attempt++) {
      if (options?.signal?.aborted) {
        throw GoogleErrorHandler.handleError({ message: 'AbortError: solicitud cancelada' });
      }

      try {
        const response = await fetch(target.url, {
          method: 'POST',
          headers: target.headers,
          body: bodyPayload,
          signal: options?.signal
        });

        if (!response.ok) {
          const errText = await response.text();
          let errJson: any = {};
          try { errJson = JSON.parse(errText); } catch (e) {}
          throw { status: response.status, message: errJson?.error?.message || errJson?.error || errText };
        }

        const responseBody = await response.json();
        const latencyMs = Date.now() - start;
        const mappedResponse = GoogleResponseMapper.mapResponse(responseBody, activeModel, latencyMs);

        this.logInfo(`Inferencia exitosa. Latencia: ${latencyMs}ms. Tokens estimados: ${mappedResponse.tokensEstimated || 'N/A'}`);
        this.recordLatency(latencyMs);

        return mappedResponse;
      } catch (err: any) {
        lastErr = err;
        if (
          GoogleErrorHandler.isModelSwitchableError(err) &&
          fallbackIndex < fallbackQueue.length &&
          !options?.signal?.aborted
        ) {
          const nextModel = fallbackQueue[fallbackIndex++];
          modelSwitches++;
          this.logError(
            `Modelo "${activeModel}" devolvió ${err?.status || 'cuota/error'} (${String(err?.message || '').slice(0, 120)}). Rotando automáticamente a "${nextModel}" (${modelSwitches}/${fallbackQueue.length})...`
          );
          activeModel = nextModel;
          target = this.resolveInferenceTarget(activeModel, 'generateContent');
          continue;
        }
        const canRetry =
          sameModelRetries < maxRetries &&
          GoogleErrorHandler.isTransientError(err) &&
          !GoogleErrorHandler.isAlphaPlanLimitError(err) &&
          !options?.signal?.aborted;
        if (!canRetry) {
          break;
        }
        sameModelRetries++;
        const backoffMs = Math.round(700 * Math.pow(2, sameModelRetries - 1) + Math.random() * 250);
        this.logError(`Error temporal (${err?.status || err?.message}) en ${activeModel}. Reintento ${sameModelRetries}/${maxRetries} en ${backoffMs}ms...`);
        await new Promise((resolve) => setTimeout(resolve, backoffMs));
      }
    }

    const handledError = GoogleErrorHandler.handleError(lastErr);
    this.logError(`Fallo en inferencia de Google AI Studio: ${handledError.message}`);
    throw handledError;
  }

  public async generateStream(
    messages: IAIMessage[],
    options: IAIProviderOptions,
    onChunk: (text: string) => void
  ): Promise<IAIResponse> {
    const start = Date.now();
    const configManager = serviceRegistry.has('core:config-manager')
      ? serviceRegistry.get<any>('core:config-manager')
      : null;
    let model = options?.model || configManager?.get('aiModel') || process.env.AI_MODEL || 'gemini-2.5-flash';
    let target = this.resolveInferenceTarget(model, 'streamGenerateContent');
    const mappedBody = GoogleRequestMapper.mapRequest(messages, options);
    const bodyPayload = JSON.stringify(mappedBody);
    const fallbackQueue = this.resolveModelFallbackCandidates(model);
    let fallbackIndex = 0;

    this.logInfo(`Iniciando stream de inferencia. Modelo: "${model}" (${target.targetLabel})`);

    const maxStreamRetries = Math.max(0, options?.maxRetries ?? 2);

    try {
      const debugEnabled = configManager?.get('developerMode') !== false;

      const providerRequestStarted = Date.now();
      if (debugEnabled) {
        console.log(`[DEBUG_PIPELINE] providerRequestStarted: ${providerRequestStarted}`);
      }

      let response: Response | null = null;
      let streamConnectErr: any = null;
      let sameModelRetries = 0;

      for (let attempt = 0; attempt <= maxStreamRetries + fallbackQueue.length + 1; attempt++) {
        if (options?.signal?.aborted) {
          throw GoogleErrorHandler.handleError({ message: 'AbortError: solicitud cancelada' });
        }
        try {
          const candidateRes = await fetch(target.url, {
            method: 'POST',
            headers: target.headers,
            body: bodyPayload,
            signal: options.signal
          });

          if (!candidateRes.ok) {
            const errText = await candidateRes.text();
            let errJson: any = {};
            try { errJson = JSON.parse(errText); } catch (e) {}
            throw { status: candidateRes.status, message: errJson?.error?.message || errJson?.error || errText };
          }

          response = candidateRes;
          break;
        } catch (attemptErr: any) {
          streamConnectErr = attemptErr;
          if (
            GoogleErrorHandler.isModelSwitchableError(attemptErr) &&
            fallbackIndex < fallbackQueue.length &&
            !options?.signal?.aborted
          ) {
            const nextModel = fallbackQueue[fallbackIndex++];
            this.logError(
              `Stream "${model}" devolvió ${attemptErr?.status || 'cuota/error'}. Rotando automáticamente a "${nextModel}"...`
            );
            model = nextModel;
            target = this.resolveInferenceTarget(model, 'streamGenerateContent');
            continue;
          }
          const canRetry =
            sameModelRetries < maxStreamRetries &&
            GoogleErrorHandler.isTransientError(attemptErr) &&
            !GoogleErrorHandler.isAlphaPlanLimitError(attemptErr) &&
            !options?.signal?.aborted;
          if (!canRetry) {
            throw attemptErr;
          }
          sameModelRetries++;
          const backoffMs = Math.round(600 * Math.pow(2, sameModelRetries - 1) + Math.random() * 200);
          this.logError(
            `Error temporal en stream (${attemptErr?.status || attemptErr?.message}) con ${model}. Reintento ${sameModelRetries}/${maxStreamRetries} en ${backoffMs}ms...`
          );
          await new Promise((resolve) => setTimeout(resolve, backoffMs));
        }
      }

      if (!response) {
        throw streamConnectErr || new Error('No se recibió respuesta del stream de Google AI Studio.');
      }

      const reader = response.body?.getReader();
      if (!reader) {
        throw new Error('El stream no está disponible en la respuesta de Google AI Studio.');
      }

      const decoder = new TextDecoder('utf-8');
      let accumulatedResponseText = '';
      let sentText = '';
      const streamId = `stream_${Date.now()}`;
      let chunkCount = 0;

      if (debugEnabled) {
        console.log(`[DEBUG_PIPELINE] streamStarted - streamId: ${streamId}`);
      }

      const unescapeJsonString = (str: string) => {
        return str
          .replace(/\\n/g, '\n')
          .replace(/\\r/g, '\r')
          .replace(/\\t/g, '\t')
          .replace(/\\"/g, '"')
          .replace(/\\\\/g, '\\');
      };

      while (true) {
        const { done, value } = await reader.read();
        if (done) break;

        accumulatedResponseText += decoder.decode(value, { stream: true });
        
        try {
          const textRegex = /"text"\s*:\s*"((?:[^"\\]|\\.)*)"/g;
          let match;
          let currentTotalText = '';
          
          while ((match = textRegex.exec(accumulatedResponseText)) !== null) {
            if (match[1]) {
              currentTotalText += unescapeJsonString(match[1]);
            }
          }

          if (currentTotalText.length > sentText.length) {
            const delta = currentTotalText.slice(sentText.length);
            chunkCount++;
            if (debugEnabled) {
              console.log(`[DEBUG_PIPELINE] chunkReceived - streamId: ${streamId}, chunkId: ${chunkCount}, chunkLength: ${delta.length}, totalLength: ${currentTotalText.length}`);
            }
            onChunk(delta);
            sentText = currentTotalText;
          }
        } catch (e) {
          // Ignorar errores menores
        }
      }

      const fullResponseText = sentText;

      // Extracción de llamadas a herramientas (Function Calls) conservando thoughtSignature e id
      const toolCalls: any[] = [];
      try {
        let cleaned = accumulatedResponseText.trim();
        if (cleaned.startsWith('[') && !cleaned.endsWith(']')) {
          cleaned += ']';
        }
        const chunks = JSON.parse(cleaned);
        if (Array.isArray(chunks)) {
          for (const chunk of chunks) {
            const parts = chunk.candidates?.[0]?.content?.parts || [];
            const extracted = GoogleResponseMapper.extractFromParts(parts);
            if (extracted.toolCalls.length > 0) {
              toolCalls.push(...extracted.toolCalls);
            }
          }
        }
      } catch {
        const fnRegex = /"functionCall"\s*:\s*\{\s*"name"\s*:\s*"([^"]+)"(?:\s*,\s*"args"\s*:\s*(\{[\s\S]*?\}))?(?:\s*,\s*"id"\s*:\s*"([^"]+)")?\s*\}(?:\s*,\s*"thoughtSignature"\s*:\s*"([^"]+)")?/g;
        let fnMatch;
        while ((fnMatch = fnRegex.exec(accumulatedResponseText)) !== null) {
          let args = {};
          if (fnMatch[2]) {
            try { args = JSON.parse(fnMatch[2]); } catch {}
          }
          const remoteId = fnMatch[3];
          const thoughtSignature = fnMatch[4];
          toolCalls.push({
            id: remoteId || `call_${Date.now()}_${Math.random().toString(36).substring(2, 7)}`,
            ...(remoteId ? { remoteCallId: remoteId } : {}),
            name: fnMatch[1],
            arguments: args,
            ...(thoughtSignature ? { thoughtSignature } : {})
          });
        }
      }

      const latencyMs = Date.now() - start;
      const providerRequestCompleted = Date.now();
      if (debugEnabled) {
        console.log(`[DEBUG_PIPELINE] streamCompleted - streamId: ${streamId}, totalChunks: ${chunkCount}, toolCalls: ${toolCalls.length}`);
        console.log(`[DEBUG_PIPELINE] providerRequestCompleted: ${providerRequestCompleted}, latency: ${latencyMs}ms`);
      }
      this.logInfo(`Stream completado con éxito. Latencia: ${latencyMs}ms.`);
      this.recordLatency(latencyMs);

      return {
        response: fullResponseText,
        model,
        provider: 'google',
        latencyMs,
        ...(toolCalls.length > 0 ? { toolCalls } : {})
      };
    } catch (err: any) {
      const handledError = GoogleErrorHandler.handleError(err);
      this.logError(`Fallo en stream de Google AI Studio: ${handledError.message}`);
      throw handledError;
    }
  }

  public listModels(): string[] {
    return GoogleModelRegistry.listModels();
  }

  public getModelCapabilities(modelId: string) {
    return GoogleModelRegistry.getCapabilities(modelId);
  }

  /**
   * Genera una imagen mediante Gemini Image (`gemini-2.5-flash-image`) vía Gateway o API Key directa.
   */
  public async generateImage(
    prompt: string,
    options?: { model?: string; aspectRatio?: string; signal?: AbortSignal }
  ): Promise<{
    mimeType: string;
    base64Data: string;
    caption: string;
    model: string;
    latencyMs: number;
    remainingWeeklyImages?: string | null;
  }> {
    const start = Date.now();
    const cleanPrompt = String(prompt || '').trim();
    if (!cleanPrompt) {
      throw new Error('Debes indicar una descripción para generar la imagen.');
    }

    const model = options?.model || 'gemini-2.5-flash-image';
    const aspectRatio = options?.aspectRatio || '1:1';
    const target = this.resolveInferenceTarget(model, 'generateContent');

    const payload: Record<string, unknown> = {
      contents: [
        {
          role: 'user',
          parts: [{ text: cleanPrompt }]
        }
      ],
      generationConfig: {
        responseModalities: ['TEXT', 'IMAGE'],
        imageConfig: {
          aspectRatio
        }
      }
    };

    this.logInfo(`Generando imagen con "${model}" (${aspectRatio}). Destino: ${target.targetLabel}`);

    const response = await fetch(target.url, {
      method: 'POST',
      headers: target.headers,
      body: JSON.stringify(payload),
      signal: options?.signal
    });

    if (!response.ok) {
      const errText = await response.text();
      let errJson: any = {};
      try {
        errJson = JSON.parse(errText);
      } catch {}
      const msg = errJson?.error?.message || errJson?.error || errText;
      if (response.status === 429 && typeof msg === 'string' && msg.trim()) {
        throw new Error(msg);
      }
      throw GoogleErrorHandler.handleError({ status: response.status, message: msg });
    }

    const json = (await response.json()) as any;
    const parts = Array.isArray(json?.candidates?.[0]?.content?.parts)
      ? json.candidates[0].content.parts
      : [];

    let mimeType = '';
    let base64Data = '';
    const textParts: string[] = [];

    for (const part of parts) {
      const inline = part?.inlineData || part?.inline_data;
      if (inline?.data && !base64Data) {
        base64Data = String(inline.data);
        mimeType = String(inline.mimeType || inline.mime_type || 'image/png');
      }
      if (typeof part?.text === 'string' && part.text.trim()) {
        textParts.push(part.text.trim());
      }
    }

    if (!base64Data) {
      throw new Error('El modelo no devolvió datos de imagen en la respuesta.');
    }

    const latencyMs = Date.now() - start;
    this.recordLatency(latencyMs);

    return {
      mimeType: mimeType || 'image/png',
      base64Data,
      caption: textParts.join('\n').trim(),
      model,
      latencyMs,
      remainingWeeklyImages: response.headers.get('X-Alpha-Images-Remaining')
    };
  }

  private logInfo(msg: string): void {
    try {
      const logger = serviceRegistry.get<any>('core:logger');
      if (logger) logger.info('GoogleAIProvider', msg);
    } catch (e) {
      console.log(`[GoogleAIProvider] [INFO] ${msg}`);
    }
  }

  private logError(msg: string): void {
    try {
      const logger = serviceRegistry.get<any>('core:logger');
      if (logger) logger.error('GoogleAIProvider', msg);
    } catch (e) {
      console.error(`[GoogleAIProvider] [ERROR] ${msg}`);
    }
  }

  private recordLatency(ms: number): void {
    try {
      const health = serviceRegistry.get<any>('core:health-monitor');
      if (health) health.recordResponseTime('GoogleAIProvider', ms);
    } catch (e) {}
  }
}
