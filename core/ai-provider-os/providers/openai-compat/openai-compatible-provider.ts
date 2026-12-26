import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import { IAIProvider, IAIMessage, IAIProviderOptions, IAIResponse, IToolCall } from '../../types';
import { serviceRegistry } from '../../../genesis-core/service-registry';

export type OpenAICompatibleKind = 'groq' | 'openrouter';

const PROVIDER_METADATA: Record<
  OpenAICompatibleKind,
  {
    endpoint: string;
    envKeyName: string;
    envModelName: string;
    configKeyName: string;
    configModelName: string;
    defaultModels: string[];
    displayName: string;
  }
> = {
  groq: {
    endpoint: 'https://api.groq.com/openai/v1/chat/completions',
    envKeyName: 'GROQ_API_KEY',
    envModelName: 'GROQ_MODEL',
    configKeyName: 'groqApiKey',
    configModelName: 'groqModel',
    defaultModels: [
      'openai/gpt-oss-120b',
      'qwen/qwen3.8-27b',
      'openai/gpt-oss-20b',
      'llama-3.3-70b-versatile',
      'llama-3.1-8b-instant'
    ],
    displayName: 'Groq'
  },
  openrouter: {
    endpoint: 'https://openrouter.ai/api/v1/chat/completions',
    envKeyName: 'OPENROUTER_API_KEY',
    envModelName: 'OPENROUTER_MODEL',
    configKeyName: 'openRouterApiKey',
    configModelName: 'openRouterModel',
    defaultModels: [
      'meta-llama/llama-3.3-70b-instruct:free',
      'qwen/qwen3-32b:free',
      'google/gemma-3-27b-it:free',
      'openrouter/free'
    ],
    displayName: 'OpenRouter'
  }
};

function readPersistedDesktopConfig(): Record<string, any> {
  try {
    const appData =
      process.env.APPDATA ||
      (process.platform === 'darwin'
        ? path.join(os.homedir(), 'Library', 'Application Support')
        : path.join(os.homedir(), '.config'));
    const configPath = path.join(appData, 'alpha-addiction', 'config.json');
    if (fs.existsSync(configPath)) {
      return JSON.parse(fs.readFileSync(configPath, 'utf8') || '{}');
    }
  } catch {}
  return {};
}

function readLocalEnvVarFallback(varName: string): string {
  try {
    const candidates = [
      path.join(process.cwd(), '.env.local'),
      path.resolve(__dirname, '../../../..', '.env.local')
    ];
    for (const envPath of candidates) {
      if (!fs.existsSync(envPath)) continue;
      const content = fs.readFileSync(envPath, 'utf8');
      const regex = new RegExp(`^${varName}\\s*=\\s*(.*)$`, 'm');
      const match = regex.exec(content);
      if (match && match[1] !== undefined) {
        return match[1].trim().replace(/^['"]|['"]$/g, '');
      }
    }
  } catch {}
  return '';
}

function normalizeJsonSchemaForOpenAI(schema: any): any {
  if (!schema || typeof schema !== 'object') return schema;
  if (Array.isArray(schema)) {
    return schema.map(normalizeJsonSchemaForOpenAI);
  }
  const cloned: Record<string, any> = {};
  for (const [k, v] of Object.entries(schema)) {
    if (k === 'type' && typeof v === 'string') {
      cloned[k] = v.toLowerCase();
    } else if (k === 'properties' && v && typeof v === 'object' && !Array.isArray(v)) {
      const nextProps: Record<string, any> = {};
      for (const [pk, pv] of Object.entries(v)) {
        nextProps[pk] = normalizeJsonSchemaForOpenAI(pv);
      }
      cloned[k] = nextProps;
    } else {
      cloned[k] = normalizeJsonSchemaForOpenAI(v);
    }
  }
  return cloned;
}

export class OpenAICompatibleProvider implements IAIProvider {
  public readonly id: string;
  private readonly kind: OpenAICompatibleKind;

  constructor(kind: OpenAICompatibleKind) {
    this.kind = kind;
    this.id = kind;
  }

  private readSetting(...keys: string[]): string {
    try {
      if (serviceRegistry.has('core:config-manager')) {
        const cfg = serviceRegistry.get<any>('core:config-manager');
        for (const k of keys) {
          const val = cfg?.get?.(k);
          if (typeof val === 'string' && val.trim()) {
            return val.trim();
          }
        }
      }
    } catch {}
    const persisted = readPersistedDesktopConfig();
    for (const k of keys) {
      const val = persisted[k];
      if (typeof val === 'string' && val.trim()) {
        return val.trim();
      }
    }
    return '';
  }

  public getApiKey(): string {
    const meta = PROVIDER_METADATA[this.kind];
    const fromConfig = this.readSetting(meta.configKeyName);
    if (fromConfig) return fromConfig;

    // Si el usuario seleccionó explícitamente este proveedor y puso su clave en apiKey
    const activeProv = this.readSetting('aiProvider');
    if (activeProv === this.kind) {
      const genericKey = this.readSetting('apiKey', 'ai_api_key');
      if (genericKey) return genericKey;
    }

    const fromEnv = (process.env[meta.envKeyName] || '').trim();
    if (fromEnv) return fromEnv;

    return readLocalEnvVarFallback(meta.envKeyName);
  }

  public isConfigured(): boolean {
    return Boolean(this.getApiKey());
  }

  private discoveredModelsCache: { keyPrefix: string; models: string[]; expiresAt: number } | null = null;

  private async discoverChatModels(apiKey: string): Promise<string[]> {
    const keyPrefix = apiKey.slice(0, 12);
    if (
      this.discoveredModelsCache &&
      this.discoveredModelsCache.keyPrefix === keyPrefix &&
      Date.now() < this.discoveredModelsCache.expiresAt
    ) {
      return this.discoveredModelsCache.models;
    }

    const modelsUrl =
      this.kind === 'groq'
        ? 'https://api.groq.com/openai/v1/models'
        : 'https://openrouter.ai/api/v1/models';

    try {
      const res = await fetch(modelsUrl, {
        method: 'GET',
        headers: this.buildHeaders(apiKey),
        signal: AbortSignal.timeout(5000)
      });
      if (!res.ok) return [];
      const json = (await res.json()) as any;
      const list = Array.isArray(json?.data) ? json.data : [];
      const chatIds = list
        .map((m: any) => String(m?.id || '').trim())
        .filter(
          (id: string) =>
            id &&
            !/whisper|orpheus|guard|safeguard|tts|transcribe|embedding|image|moderation|rerank|vision-preview/i.test(id)
        );
      this.discoveredModelsCache = {
        keyPrefix,
        models: chatIds,
        expiresAt: Date.now() + 15 * 60 * 1000
      };
      return chatIds;
    } catch {
      return [];
    }
  }

  private resolveModelCandidates(preferredModel?: string, extraDiscovered: string[] = []): string[] {
    const meta = PROVIDER_METADATA[this.kind];
    const fromSetting = this.readSetting(meta.configModelName);
    const fromEnv = (process.env[meta.envModelName] || '').trim();
    const candidates = [
      preferredModel && !preferredModel.startsWith('gemini-') ? preferredModel.trim() : '',
      fromSetting,
      fromEnv,
      ...meta.defaultModels,
      ...extraDiscovered
    ].filter(Boolean);
    return Array.from(new Set(candidates));
  }

  private buildMessagesPayload(messages: IAIMessage[]): Array<Record<string, any>> {
    const out: Array<Record<string, any>> = [];
    for (let i = 0; i < messages.length; i++) {
      const m = messages[i];
      if (m.role === 'function' || m.role === 'tool') {
        out.push({
          role: 'tool',
          tool_call_id: m.toolCallId || `call_auto_${i}`,
          ...(m.name ? { name: m.name } : {}),
          content: typeof m.content === 'string' ? m.content : JSON.stringify(m.content || {})
        });
        continue;
      }

      if (m.role === 'assistant') {
        const msg: Record<string, any> = {
          role: 'assistant',
          content: m.content || (Array.isArray(m.toolCalls) && m.toolCalls.length > 0 ? null : '')
        };
        if (Array.isArray(m.toolCalls) && m.toolCalls.length > 0) {
          msg.tool_calls = m.toolCalls.map((tc, idx) => ({
            id: tc.remoteCallId || tc.id || `call_${i}_${idx}`,
            type: 'function',
            function: {
              name: tc.name,
              arguments:
                typeof tc.arguments === 'string' ? tc.arguments : JSON.stringify(tc.arguments || {})
            }
          }));
        }
        out.push(msg);
        continue;
      }

      if (m.role === 'system') {
        out.push({
          role: 'system',
          content: typeof m.content === 'string' ? m.content : JSON.stringify(m.content || '')
        });
        continue;
      }

      const imageAtts = Array.isArray(m.attachments)
        ? m.attachments.filter((att) => att?.data && String(att.mimeType || '').startsWith('image/'))
        : [];
      if (imageAtts.length > 0) {
        const contentParts: any[] = [{ type: 'text', text: String(m.content || '') }];
        for (const att of imageAtts) {
          const cleanMime = String(att.mimeType || 'image/jpeg').split(';')[0].trim();
          contentParts.push({
            type: 'image_url',
            image_url: { url: `data:${cleanMime};base64,${att.data}` }
          });
        }
        out.push({ role: 'user', content: contentParts });
      } else {
        out.push({
          role: 'user',
          content: typeof m.content === 'string' ? m.content : JSON.stringify(m.content || '')
        });
      }
    }
    return out;
  }

  private buildRequestBody(
    model: string,
    messages: IAIMessage[],
    options: IAIProviderOptions | undefined,
    stream: boolean,
    includeTools = true
  ): Record<string, any> {
    const body: Record<string, any> = {
      model,
      messages: this.buildMessagesPayload(messages),
      temperature: options?.temperature ?? 0.7,
      max_tokens: options?.maxTokens ?? 2048,
      stream
    };

    if (includeTools && Array.isArray(options?.tools) && options!.tools.length > 0) {
      body.tools = options!.tools.map((t) => ({
        type: 'function',
        function: {
          name: t.name,
          description: t.description,
          parameters: normalizeJsonSchemaForOpenAI(t.parameters)
        }
      }));
      body.tool_choice = 'auto';
    }
    return body;
  }

  private buildHeaders(apiKey: string): Record<string, string> {
    const headers: Record<string, string> = {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${apiKey}`
    };
    if (this.kind === 'openrouter') {
      headers['HTTP-Referer'] = 'https://alphaddiction.com';
      headers['X-Title'] = 'Alpha Genesis';
    }
    return headers;
  }

  private isModelFallbackEligibleError(status: number, rawMsg: string): boolean {
    if (status === 404 || status === 429 || status === 408 || status >= 500) return true;
    const low = rawMsg.toLowerCase();
    return (
      low.includes('rate limit') ||
      low.includes('quota') ||
      low.includes('overloaded') ||
      low.includes('model_not_found') ||
      low.includes('does not exist') ||
      low.includes('decommissioned')
    );
  }

  private isToolSchemaOrCallRejection(status: number, rawMsg: string): boolean {
    if (status !== 400 && status !== 422) return false;
    const low = rawMsg.toLowerCase();
    return (
      low.includes('tool_use_failed') ||
      low.includes('tool use') ||
      low.includes('tools') ||
      low.includes('function') ||
      low.includes('schema')
    );
  }

  private parseToolCalls(rawToolCalls: any[]): IToolCall[] {
    const parsed: IToolCall[] = [];
    for (const tc of rawToolCalls || []) {
      const fn = tc?.function || {};
      const name = String(fn.name || '').trim();
      if (!name) continue;
      let args: Record<string, any> = {};
      if (typeof fn.arguments === 'string' && fn.arguments.trim()) {
        try {
          args = JSON.parse(fn.arguments);
        } catch {
          args = {};
        }
      } else if (fn.arguments && typeof fn.arguments === 'object') {
        args = fn.arguments;
      }
      const remoteCallId = typeof tc.id === 'string' ? tc.id : undefined;
      parsed.push({
        id: remoteCallId || `call_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`,
        ...(remoteCallId ? { remoteCallId } : {}),
        name,
        arguments: args
      });
    }
    return parsed;
  }

  public async generateChatResponse(
    messages: IAIMessage[],
    options?: IAIProviderOptions
  ): Promise<IAIResponse> {
    const start = Date.now();
    const meta = PROVIDER_METADATA[this.kind];
    const apiKey = this.getApiKey();
    if (!apiKey) {
      throw new Error(`Falta API Key para ${meta.displayName} (${meta.envKeyName}).`);
    }

    const candidates = this.resolveModelCandidates(options?.model);
    const triedModels = new Set<string>();
    const hasTools = Boolean(options?.tools && options.tools.length > 0);
    let lastErrMsg = '';
    let discoveredFetched = false;

    for (let idx = 0; idx < candidates.length; idx++) {
      const model = candidates[idx];
      if (triedModels.has(model)) continue;
      triedModels.add(model);
      for (const useTools of hasTools ? [true, false] : [false]) {
        if (options?.signal?.aborted) {
          throw new Error('AbortError: solicitud cancelada');
        }
        try {
          const response = await fetch(meta.endpoint, {
            method: 'POST',
            headers: this.buildHeaders(apiKey),
            body: JSON.stringify(this.buildRequestBody(model, messages, options, false, useTools)),
            signal: options?.signal
          });

          if (!response.ok) {
            const errText = await response.text();
            let errMsg = errText;
            try {
              const parsedErr = JSON.parse(errText);
              errMsg = parsedErr?.error?.message || errText;
            } catch {}
            lastErrMsg = `${meta.displayName} (${model}) HTTP ${response.status}: ${errMsg}`;

            if (response.status === 404 && !discoveredFetched) {
              discoveredFetched = true;
              const liveModels = await this.discoverChatModels(apiKey);
              for (const lm of liveModels) {
                if (!triedModels.has(lm) && !candidates.includes(lm)) candidates.push(lm);
              }
            }
            if (useTools && this.isToolSchemaOrCallRejection(response.status, errMsg)) {
              console.warn(`[${meta.displayName}] ${model} rechazó tools (${response.status}), probando sin tools...`);
              continue;
            }
            if (this.isModelFallbackEligibleError(response.status, errMsg)) {
              console.warn(`[${meta.displayName}] ${model} devolvió ${response.status}. Probando siguiente modelo...`);
              break;
            }
            throw new Error(lastErrMsg);
          }

          const body = (await response.json()) as any;
          const choice = body?.choices?.[0]?.message || {};
          const content = typeof choice.content === 'string' ? choice.content : '';
          const toolCalls = this.parseToolCalls(choice.tool_calls || []);
          const latencyMs = Date.now() - start;

          return {
            response: content,
            model,
            provider: this.kind,
            latencyMs,
            tokensEstimated: body?.usage?.total_tokens,
            ...(toolCalls.length > 0 ? { toolCalls } : {})
          };
        } catch (err: any) {
          if (err?.name === 'AbortError' || options?.signal?.aborted) {
            throw err;
          }
          lastErrMsg = err?.message || String(err);
          break;
        }
      }
    }

    throw new Error(lastErrMsg || `Todos los modelos de ${meta.displayName} fallaron.`);
  }

  public async generateStream(
    messages: IAIMessage[],
    options: IAIProviderOptions,
    onChunk: (text: string) => void
  ): Promise<IAIResponse> {
    const start = Date.now();
    const meta = PROVIDER_METADATA[this.kind];
    const apiKey = this.getApiKey();
    if (!apiKey) {
      throw new Error(`Falta API Key para ${meta.displayName} (${meta.envKeyName}).`);
    }

    const candidates = this.resolveModelCandidates(options?.model);
    const triedModels = new Set<string>();
    const hasTools = Boolean(options?.tools && options.tools.length > 0);
    let lastErrMsg = '';
    let discoveredFetched = false;

    for (let idx = 0; idx < candidates.length; idx++) {
      const model = candidates[idx];
      if (triedModels.has(model)) continue;
      triedModels.add(model);
      for (const useTools of hasTools ? [true, false] : [false]) {
        if (options?.signal?.aborted) {
          throw new Error('AbortError: solicitud cancelada');
        }
        try {
          const response = await fetch(meta.endpoint, {
            method: 'POST',
            headers: this.buildHeaders(apiKey),
            body: JSON.stringify(this.buildRequestBody(model, messages, options, true, useTools)),
            signal: options?.signal
          });

          if (!response.ok) {
            const errText = await response.text();
            let errMsg = errText;
            try {
              const parsedErr = JSON.parse(errText);
              errMsg = parsedErr?.error?.message || errText;
            } catch {}
            lastErrMsg = `${meta.displayName} Stream (${model}) HTTP ${response.status}: ${errMsg}`;

            if (response.status === 404 && !discoveredFetched) {
              discoveredFetched = true;
              const liveModels = await this.discoverChatModels(apiKey);
              for (const lm of liveModels) {
                if (!triedModels.has(lm) && !candidates.includes(lm)) candidates.push(lm);
              }
            }
            if (useTools && this.isToolSchemaOrCallRejection(response.status, errMsg)) {
              console.warn(`[${meta.displayName}] Stream ${model} rechazó tools (${response.status}), probando sin tools...`);
              continue;
            }
            if (this.isModelFallbackEligibleError(response.status, errMsg)) {
              console.warn(`[${meta.displayName}] Stream ${model} devolvió ${response.status}. Probando siguiente modelo...`);
              break;
            }
            throw new Error(lastErrMsg);
          }

          const reader = response.body?.getReader();
          if (!reader) {
            throw new Error(`Stream no disponible en la respuesta de ${meta.displayName}.`);
          }

          const decoder = new TextDecoder('utf-8');
          let buffer = '';
          let fullText = '';
          const toolCallAccumulators = new Map<
            number,
            { id: string; name: string; arguments: string }
          >();

          while (true) {
            const { done, value } = await reader.read();
            if (done) break;
            buffer += decoder.decode(value, { stream: true });

            let newlineIdx: number;
            while ((newlineIdx = buffer.indexOf('\n')) !== -1) {
              const rawLine = buffer.slice(0, newlineIdx).trim();
              buffer = buffer.slice(newlineIdx + 1);
              if (!rawLine || !rawLine.startsWith('data:')) continue;
              const jsonPayload = rawLine.slice(5).trim();
              if (!jsonPayload || jsonPayload === '[DONE]') continue;

              let chunkObj: any;
              try {
                chunkObj = JSON.parse(jsonPayload);
              } catch {
                continue;
              }

              const delta = chunkObj?.choices?.[0]?.delta;
              if (!delta) continue;

              if (typeof delta.content === 'string' && delta.content.length > 0) {
                fullText += delta.content;
                onChunk(delta.content);
              }

              if (Array.isArray(delta.tool_calls)) {
                for (const tcDelta of delta.tool_calls) {
                  const idx = Number(tcDelta.index ?? 0);
                  const entry = toolCallAccumulators.get(idx) || {
                    id: '',
                    name: '',
                    arguments: ''
                  };
                  if (typeof tcDelta.id === 'string' && tcDelta.id) {
                    entry.id = tcDelta.id;
                  }
                  if (typeof tcDelta.function?.name === 'string' && tcDelta.function.name) {
                    entry.name += tcDelta.function.name;
                  }
                  if (typeof tcDelta.function?.arguments === 'string' && tcDelta.function.arguments) {
                    entry.arguments += tcDelta.function.arguments;
                  }
                  toolCallAccumulators.set(idx, entry);
                }
              }
            }
          }

          const assembledToolCalls = Array.from(toolCallAccumulators.entries())
            .sort((a, b) => a[0] - b[0])
            .map(([, entry]) => ({
              id: entry.id,
              function: {
                name: entry.name,
                arguments: entry.arguments
              }
            }));

          const toolCalls = this.parseToolCalls(assembledToolCalls);
          return {
            response: fullText,
            model,
            provider: this.kind,
            latencyMs: Date.now() - start,
            ...(toolCalls.length > 0 ? { toolCalls } : {})
          };
        } catch (err: any) {
          if (err?.name === 'AbortError' || options?.signal?.aborted) {
            throw err;
          }
          lastErrMsg = err?.message || String(err);
          break;
        }
      }
    }

    throw new Error(lastErrMsg || `Stream de ${meta.displayName} falló en todos los modelos.`);
  }

  public listModels(): string[] {
    return PROVIDER_METADATA[this.kind].defaultModels;
  }

  public getModelCapabilities(): {
    maxContextTokens: number;
    supportsStreaming: boolean;
    supportsVision: boolean;
    supportsTools: boolean;
  } {
    return {
      maxContextTokens: 131072,
      supportsStreaming: true,
      supportsVision: this.kind === 'groq' || this.kind === 'openrouter',
      supportsTools: true
    };
  }
}
