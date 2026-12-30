/**
 * Alpha Cloud Gateway (Cloudflare Workers)
 *
 * Proxy ligero con coste 0 € que:
 * - Protege tu GEMINI_API_KEY en la nube.
 * - Valida tokens emitidos por Alpha Administrator (KV + HMAC-SHA256 + lista estática heredada).
 * - Expone endpoints privados `/v1/admin/*` protegidos con `ALPHA_ADMIN_SECRET`.
 * - Valida activaciones únicas `/v1/activation/redeem` sin depender de tokens locales (Dev).
 */

import {
  resolvePlanDescriptor,
  getIsoWeekKey,
  isImageGenerationModel
} from '../../../shared/plans-config';

export interface KVNamespaceListResult {
  keys: Array<{ name: string; expiration?: number; metadata?: unknown }>;
  list_complete: boolean;
  cursor?: string;
}

export interface KVNamespaceLike {
  get(key: string): Promise<string | null>;
  put(
    key: string,
    value: string | ArrayBuffer | ArrayBufferView,
    options?: { expirationTtl?: number }
  ): Promise<void>;
  delete(key: string): Promise<void>;
  list(options?: { prefix?: string; limit?: number; cursor?: string }): Promise<KVNamespaceListResult>;
}

export interface KVNamespaceBinaryLike extends KVNamespaceLike {
  get(key: string, type?: 'text'): Promise<string | null>;
  get(key: string, type: 'arrayBuffer'): Promise<ArrayBuffer | null>;
}

export interface DurableObjectStorageLike {
  get<T = unknown>(key: string): Promise<T | undefined>;
  put<T = unknown>(key: string, value: T): Promise<void>;
  delete(key: string): Promise<boolean | void>;
  list<T = unknown>(options?: { prefix?: string; limit?: number }): Promise<Map<string, T>>;
}

export interface DurableObjectStateLike {
  storage: DurableObjectStorageLike;
  acceptWebSocket(ws: WebSocket, tags?: string[]): void;
  getWebSockets(tag?: string): WebSocket[];
}

export interface DurableObjectStubLike {
  fetch(input: RequestInfo | URL, init?: RequestInit): Promise<Response>;
}

export interface DurableObjectNamespaceLike {
  idFromName(name: string): unknown;
  get(id: unknown): DurableObjectStubLike;
}

export interface GatewayEnv {
  GEMINI_API_KEY: string;
  GROQ_API_KEY?: string;
  OPENROUTER_API_KEY?: string;
  GROQ_MODEL?: string;
  OPENROUTER_MODEL?: string;
  ALPHA_GATEWAY_TOKENS?: string;
  ALPHA_GATEWAY_TOKEN?: string;
  ALPHA_ADMIN_SECRET?: string;
  GOOGLE_OAUTH_CLIENT_ID?: string;
  GOOGLE_OAUTH_CLIENT_SECRET?: string;
  ALLOWED_MODELS?: string;
  DAILY_LIMIT_PER_TOKEN?: string;
  ALPHA_TOKENS_KV?: KVNamespaceLike;
  BRIDGE_DO?: DurableObjectNamespaceLike;
}

export type TokenPlan = 'free' | 'pro' | 'enterprise';
export type TokenRole = 'user' | 'admin';

export interface CloudTokenActivationInfo {
  username: string;
  email: string;
  deviceId: string;
  platform?: string;
  deviceName?: string;
  activatedAt: string;
  lastSeenAt?: string;
}

export interface StoredCloudTokenRecord {
  tokenId: string;
  tokenHash: string;
  tokenPrefix: string;
  plan: TokenPlan;
  role: TokenRole;
  dailyLimit: number;
  maxDevices?: number | null;
  singleUseActivation: boolean;
  activatedBy?: CloudTokenActivationInfo;
  activatedDevices?: CloudTokenActivationInfo[];
  note?: string;
  createdAt: string;
  revoked: boolean;
  revokedAt?: string;
}

export interface StoredErrorTelemetryRecord {
  id: string;
  receivedAt: string;
  timestamp: string;
  tokenId: string;
  tokenPrefix: string;
  plan: TokenPlan;
  severity: 'warn' | 'error' | 'fatal';
  source: string;
  code?: string;
  message: string;
  stack?: string;
  context?: Record<string, string | number | boolean>;
  appVersion: string;
  platform: string;
  arch: string;
  deviceId?: string;
  deviceName?: string;
  tokenNote?: string;
  activatedUsername?: string;
  activatedEmail?: string;
  tokenSealed?: string;
}

interface HmacTokenPayload {
  id: string;
  role: TokenRole;
  plan: TokenPlan;
  limit: number;
  iat: number;
}

const DEFAULT_ALLOWED_MODELS = [
  'gemini-2.5-flash',
  'gemini-2.0-flash',
  'gemini-2.5-flash-lite',
  'gemini-2.5-pro',
  'gemini-3.5-flash',
  'gemini-3.5-flash-lite',
  'gemini-3.6-flash',
  'gemini-3.7-flash',
  'gemini-3.8-flash',
  'gemini-3.1-flash-lite',
  'gemini-3.1-flash-lite-preview',
  'gemini-flash-latest',
  'gemini-flash-lite-latest',
  'gemini-pro-latest',
  'gemini-3-flash-preview',
  'gemini-3.1-pro-preview',
  'gemini-2.5-flash-preview-tts',
  'gemini-3.8-flash-tts',
  'gemini-2.5-flash-image',
  'gemini-3.1-flash-image',
  'gemini-2.0-flash-exp',
  'gemini-1.5-flash',
  'gemini-1.5-pro'
];

const LEGACY_GEMINI_MODEL_FALLBACK: Record<string, string> = {
  'gemini-2.5-flash': 'gemini-3.5-flash',
  'gemini-2.0-flash': 'gemini-3.5-flash-lite',
  'gemini-2.5-flash-lite': 'gemini-3.5-flash-lite',
  'gemini-2.5-pro': 'gemini-pro-latest',
  'gemini-2.0-flash-exp': 'gemini-3.5-flash',
  'gemini-1.5-flash': 'gemini-3.5-flash',
  'gemini-1.5-pro': 'gemini-pro-latest'
};

const GATEWAY_CHAT_FALLBACK_CHAIN = [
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

const DEFAULT_GROQ_MODELS = [
  'openai/gpt-oss-120b',
  'qwen/qwen3.8-27b',
  'openai/gpt-oss-20b',
  'llama-3.3-70b-versatile',
  'llama-3.1-8b-instant'
];

const DEFAULT_OPENROUTER_MODELS = [
  'meta-llama/llama-3.3-70b-instruct:free',
  'qwen/qwen3-32b:free',
  'openrouter/free'
];

function resolveGatewayGeminiFallbackModels(requestedModel: string, allowedModels: string[]): string[] {
  if (isImageGenerationModel(requestedModel) || /tts/i.test(requestedModel)) {
    return [requestedModel];
  }
  const legacyTarget = LEGACY_GEMINI_MODEL_FALLBACK[requestedModel];
  const raw = [requestedModel, ...(legacyTarget ? [legacyTarget] : []), ...GATEWAY_CHAT_FALLBACK_CHAIN];
  const allowedSet = new Set(allowedModels);
  return Array.from(new Set(raw.filter((m) => m && allowedSet.has(m))));
}

function normalizeSchemaTypes(schema: any): any {
  if (!schema || typeof schema !== 'object') return schema;
  if (Array.isArray(schema)) return schema.map(normalizeSchemaTypes);
  const out: Record<string, any> = {};
  for (const [k, v] of Object.entries(schema)) {
    if (k === 'type' && typeof v === 'string') {
      out[k] = v.toLowerCase();
    } else if (k === 'properties' && v && typeof v === 'object' && !Array.isArray(v)) {
      const nextProps: Record<string, any> = {};
      for (const [pk, pv] of Object.entries(v)) {
        nextProps[pk] = normalizeSchemaTypes(pv);
      }
      out[k] = nextProps;
    } else {
      out[k] = normalizeSchemaTypes(v);
    }
  }
  return out;
}

function convertGeminiRequestToOpenAI(
  geminiBodyText: string,
  targetModel: string,
  stream: boolean,
  includeTools: boolean
): Record<string, unknown> {
  let parsed: any = {};
  try {
    parsed = JSON.parse(geminiBodyText || '{}');
  } catch {}

  const messages: Array<Record<string, any>> = [];
  const sysParts = parsed?.systemInstruction?.parts;
  if (Array.isArray(sysParts)) {
    const sysText = sysParts.map((p: any) => String(p?.text || '')).filter(Boolean).join('\n');
    if (sysText) messages.push({ role: 'system', content: sysText });
  }

  const contents = Array.isArray(parsed?.contents) ? parsed.contents : [];
  for (let cIdx = 0; cIdx < contents.length; cIdx++) {
    const item = contents[cIdx] || {};
    const parts = Array.isArray(item.parts) ? item.parts : [];

    const fnResponses = parts.filter((p: any) => p?.functionResponse);
    if (fnResponses.length > 0) {
      for (let rIdx = 0; rIdx < fnResponses.length; rIdx++) {
        const fr = fnResponses[rIdx].functionResponse;
        messages.push({
          role: 'tool',
          tool_call_id: fr.id || `call_${cIdx}_${rIdx}`,
          ...(fr.name ? { name: fr.name } : {}),
          content: typeof fr.response === 'string' ? fr.response : JSON.stringify(fr.response ?? {})
        });
      }
      continue;
    }

    if (item.role === 'model') {
      const text = parts.map((p: any) => String(p?.text || '')).filter(Boolean).join('');
      const fnCalls = parts.filter((p: any) => p?.functionCall);
      const msg: Record<string, any> = {
        role: 'assistant',
        content: text || (fnCalls.length > 0 ? null : '')
      };
      if (fnCalls.length > 0) {
        msg.tool_calls = fnCalls.map((p: any, fIdx: number) => ({
          id: p.functionCall.id || `call_${cIdx}_${fIdx}`,
          type: 'function',
          function: {
            name: p.functionCall.name,
            arguments: JSON.stringify(p.functionCall.args || {})
          }
        }));
      }
      messages.push(msg);
      continue;
    }

    const contentParts: any[] = [];
    let hasInlineMedia = false;
    for (const p of parts) {
      const inline = p?.inlineData || p?.inline_data;
      if (inline?.data && String(inline.mimeType || inline.mime_type || '').startsWith('image/')) {
        hasInlineMedia = true;
        const mime = String(inline.mimeType || inline.mime_type || 'image/jpeg').split(';')[0].trim();
        contentParts.push({ type: 'image_url', image_url: { url: `data:${mime};base64,${inline.data}` } });
      } else if (typeof p?.text === 'string') {
        contentParts.push({ type: 'text', text: p.text });
      }
    }

    if (hasInlineMedia) {
      messages.push({ role: 'user', content: contentParts });
    } else {
      const joined = contentParts.map((p) => p.text || '').join('\n');
      messages.push({ role: 'user', content: joined || 'Hola' });
    }
  }

  const genCfg = parsed?.generationConfig || {};
  const payload: Record<string, unknown> = {
    model: targetModel,
    messages: messages.length > 0 ? messages : [{ role: 'user', content: 'Hola' }],
    temperature: typeof genCfg.temperature === 'number' ? genCfg.temperature : 0.7,
    max_tokens: typeof genCfg.maxOutputTokens === 'number' ? genCfg.maxOutputTokens : 2048,
    stream
  };

  if (includeTools && Array.isArray(parsed?.tools)) {
    const decls: any[] = [];
    for (const tGroup of parsed.tools) {
      if (Array.isArray(tGroup?.functionDeclarations)) {
        decls.push(...tGroup.functionDeclarations);
      }
    }
    if (decls.length > 0) {
      payload.tools = decls.map((fn) => ({
        type: 'function',
        function: {
          name: fn.name,
          description: fn.description || '',
          parameters: normalizeSchemaTypes(fn.parameters || { type: 'object', properties: {} })
        }
      }));
      payload.tool_choice = 'auto';
    }
  }

  return payload;
}

function buildGeminiCandidateChunk(parts: Array<Record<string, unknown>>, finishReason?: string) {
  return {
    candidates: [
      {
        content: {
          role: 'model',
          parts
        },
        ...(finishReason ? { finishReason } : {})
      }
    ]
  };
}

function convertOpenAIJsonToGeminiBody(body: any): Record<string, unknown> {
  const choice = body?.choices?.[0]?.message || {};
  const parts: Array<Record<string, unknown>> = [];
  if (typeof choice.content === 'string' && choice.content.length > 0) {
    parts.push({ text: choice.content });
  }
  if (Array.isArray(choice.tool_calls)) {
    for (const tc of choice.tool_calls) {
      const fn = tc?.function || {};
      let args = {};
      if (typeof fn.arguments === 'string' && fn.arguments.trim()) {
        try { args = JSON.parse(fn.arguments); } catch {}
      } else if (fn.arguments && typeof fn.arguments === 'object') {
        args = fn.arguments;
      }
      parts.push({
        functionCall: {
          name: String(fn.name || ''),
          args,
          ...(tc.id ? { id: String(tc.id) } : {})
        }
      });
    }
  }
  if (parts.length === 0) parts.push({ text: '' });

  const usage = body?.usage;
  return {
    candidates: [
      {
        content: { role: 'model', parts },
        finishReason: 'STOP'
      }
    ],
    ...(usage
      ? {
          usageMetadata: {
            promptTokenCount: usage.prompt_tokens || 0,
            candidatesTokenCount: usage.completion_tokens || 0,
            totalTokenCount: usage.total_tokens || 0
          }
        }
      : {})
  };
}

function convertOpenAIStreamToGeminiStream(
  upstreamBody: ReadableStream<Uint8Array>,
  isSse: boolean
): ReadableStream<Uint8Array> {
  const encoder = new TextEncoder();
  const decoder = new TextDecoder('utf-8');
  let buffer = '';
  let emittedArrayPrefix = false;
  let hasArrayItem = false;
  const toolAccumulators = new Map<number, { id: string; name: string; arguments: string }>();

  const emitChunkObject = (controller: TransformStreamDefaultController<Uint8Array>, obj: unknown) => {
    if (isSse) {
      controller.enqueue(encoder.encode(`data: ${JSON.stringify(obj)}\n\n`));
    } else {
      const prefix = !emittedArrayPrefix ? '[' : ',';
      emittedArrayPrefix = true;
      hasArrayItem = true;
      controller.enqueue(encoder.encode(`${prefix}${JSON.stringify(obj)}`));
    }
  };

  return upstreamBody.pipeThrough(
    new TransformStream<Uint8Array, Uint8Array>({
      transform(chunk, controller) {
        buffer += decoder.decode(chunk, { stream: true });
        let nlIdx: number;
        while ((nlIdx = buffer.indexOf('\n')) !== -1) {
          const line = buffer.slice(0, nlIdx).trim();
          buffer = buffer.slice(nlIdx + 1);
          if (!line || !line.startsWith('data:')) continue;
          const payload = line.slice(5).trim();
          if (!payload || payload === '[DONE]') continue;

          let parsed: any;
          try {
            parsed = JSON.parse(payload);
          } catch {
            continue;
          }
          const delta = parsed?.choices?.[0]?.delta;
          if (!delta) continue;

          if (typeof delta.content === 'string' && delta.content.length > 0) {
            emitChunkObject(controller, buildGeminiCandidateChunk([{ text: delta.content }]));
          }

          if (Array.isArray(delta.tool_calls)) {
            for (const tc of delta.tool_calls) {
              const idx = Number(tc.index ?? 0);
              const entry = toolAccumulators.get(idx) || { id: '', name: '', arguments: '' };
              if (typeof tc.id === 'string' && tc.id) entry.id = tc.id;
              if (typeof tc.function?.name === 'string' && tc.function.name) entry.name += tc.function.name;
              if (typeof tc.function?.arguments === 'string' && tc.function.arguments) entry.arguments += tc.function.arguments;
              toolAccumulators.set(idx, entry);
            }
          }
        }
      },
      flush(controller) {
        if (toolAccumulators.size > 0) {
          const fnParts = Array.from(toolAccumulators.entries())
            .sort((a, b) => a[0] - b[0])
            .map(([, entry]) => {
              let args = {};
              if (entry.arguments.trim()) {
                try { args = JSON.parse(entry.arguments); } catch {}
              }
              return {
                functionCall: {
                  name: entry.name,
                  args,
                  ...(entry.id ? { id: entry.id } : {})
                }
              };
            });
          emitChunkObject(controller, buildGeminiCandidateChunk(fnParts, 'STOP'));
        }
        if (!isSse) {
          if (!emittedArrayPrefix) {
            controller.enqueue(encoder.encode('[]'));
          } else if (hasArrayItem) {
            controller.enqueue(encoder.encode(']'));
          }
        }
      }
    })
  );
}

async function tryGatewayOpenAICompatFallback(params: {
  env: GatewayEnv;
  bodyText: string;
  action: 'generateContent' | 'streamGenerateContent';
  isSse: boolean;
}): Promise<{ response: Response; provider: string; model: string } | null> {
  const providers: Array<{
    name: 'groq' | 'openrouter';
    apiKey: string;
    endpoint: string;
    models: string[];
    extraHeaders?: Record<string, string>;
  }> = [];

  if (params.env.GROQ_API_KEY && params.env.GROQ_API_KEY.trim()) {
    const customModel = (params.env.GROQ_MODEL || '').trim();
    providers.push({
      name: 'groq',
      apiKey: params.env.GROQ_API_KEY.trim(),
      endpoint: 'https://api.groq.com/openai/v1/chat/completions',
      models: Array.from(new Set([...(customModel ? [customModel] : []), ...DEFAULT_GROQ_MODELS]))
    });
  }
  if (params.env.OPENROUTER_API_KEY && params.env.OPENROUTER_API_KEY.trim()) {
    const customModel = (params.env.OPENROUTER_MODEL || '').trim();
    providers.push({
      name: 'openrouter',
      apiKey: params.env.OPENROUTER_API_KEY.trim(),
      endpoint: 'https://openrouter.ai/api/v1/chat/completions',
      models: Array.from(new Set([...(customModel ? [customModel] : []), ...DEFAULT_OPENROUTER_MODELS])),
      extraHeaders: {
        'HTTP-Referer': 'https://alphaddiction.com',
        'X-Title': 'Alpha Genesis'
      }
    });
  }

  const stream = params.action === 'streamGenerateContent';
  let hasTools = false;
  try {
    const p = JSON.parse(params.bodyText || '{}');
    hasTools = Array.isArray(p?.tools) && p.tools.length > 0;
  } catch {}

  for (const prov of providers) {
    for (const candidateModel of prov.models) {
      for (const useTools of hasTools ? [true, false] : [false]) {
        const reqBody = convertGeminiRequestToOpenAI(params.bodyText, candidateModel, stream, useTools);
        const res = await fetch(prov.endpoint, {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            Authorization: `Bearer ${prov.apiKey}`,
            ...(prov.extraHeaders || {})
          },
          body: JSON.stringify(reqBody)
        });

        if (!res.ok) {
          const errStatus = res.status;
          try { await res.body?.cancel?.(); } catch {}
          if (useTools && (errStatus === 400 || errStatus === 422)) {
            continue;
          }
          break;
        }

        if (stream && res.body) {
          const geminiStream = convertOpenAIStreamToGeminiStream(res.body, params.isSse);
          return {
            provider: prov.name,
            model: candidateModel,
            response: new Response(geminiStream, {
              status: 200,
              headers: {
                'Content-Type': params.isSse
                  ? 'text/event-stream; charset=utf-8'
                  : 'application/json; charset=utf-8'
              }
            })
          };
        }

        const rawJson = await res.json();
        const geminiPayload = convertOpenAIJsonToGeminiBody(rawJson);
        return {
          provider: prov.name,
          model: candidateModel,
          response: new Response(JSON.stringify(geminiPayload), {
            status: 200,
            headers: { 'Content-Type': 'application/json; charset=utf-8' }
          })
        };
      }
    }
  }

  return null;
}

const DEFAULT_DAILY_LIMIT = 250;
const MAX_PAYLOAD_BYTES = 8 * 1024 * 1024;
const TOKEN_CHARSET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';

const tokenDailyUsage = new Map<string, { day: string; count: number }>();
const tokenWeeklyImageUsage = new Map<string, { week: string; count: number }>();
const authRateLimitMemory = new Map<string, { failures: number; windowStart: number; blockedUntil: number }>();
const MAX_AUTH_FAILURES = 5;
const AUTH_FAILURE_WINDOW_MS = 15 * 60 * 1000;
const AUTH_LOCKOUT_MS = 15 * 60 * 1000;

export function __resetGatewayMemoryCachesForTests(): void {
  tokenDailyUsage.clear();
  tokenWeeklyImageUsage.clear();
  authRateLimitMemory.clear();
}

function corsHeaders(extra: Record<string, string> = {}): Record<string, string> {
  return {
    'Access-Control-Allow-Origin': '*',
    'Access-Control-Allow-Methods': 'GET, POST, OPTIONS',
    'Access-Control-Allow-Headers': 'Content-Type, Authorization, X-Alpha-Token, X-Alpha-Admin, X-Alpha-Device-Id, X-Alpha-Platform',
    ...extra
  };
}

function jsonResponse(
  payload: unknown,
  status = 200,
  extraHeaders?: Record<string, string>
): Response {
  return new Response(JSON.stringify(payload), {
    status,
    headers: corsHeaders({
      'Content-Type': 'application/json; charset=utf-8',
      ...(extraHeaders || {})
    })
  });
}

function constantTimeEquals(a: string, b: string): boolean {
  const encoder = new TextEncoder();
  const bytesA = encoder.encode(a);
  const bytesB = encoder.encode(b);
  const maxLen = Math.max(bytesA.length, bytesB.length);
  let diff = bytesA.length ^ bytesB.length;
  for (let i = 0; i < maxLen; i++) {
    const va = i < bytesA.length ? bytesA[i] : 0;
    const vb = i < bytesB.length ? bytesB[i] : 0;
    diff |= va ^ vb;
  }
  return diff === 0;
}

function normalizeToken(raw: string): string {
  return (raw || '').trim().toUpperCase().replace(/\s+/g, '');
}

function extractRequestToken(request: Request): string {
  const auth = request.headers.get('Authorization') || '';
  if (auth.toLowerCase().startsWith('bearer ')) {
    return auth.slice(7).trim();
  }
  return (request.headers.get('X-Alpha-Token') || '').trim();
}

function extractAdminSecret(request: Request): string {
  const headerSecret = (request.headers.get('X-Alpha-Admin') || '').trim();
  if (headerSecret) return headerSecret;
  const auth = request.headers.get('Authorization') || '';
  if (auth.toLowerCase().startsWith('bearer ')) {
    return auth.slice(7).trim();
  }
  return '';
}

function parseConfiguredTokens(env: GatewayEnv): string[] {
  const raw = [env.ALPHA_GATEWAY_TOKENS || '', env.ALPHA_GATEWAY_TOKEN || ''].join(',');
  return raw
    .split(',')
    .map((t) => t.trim())
    .filter(Boolean);
}

function isStaticTokenMatch(token: string, validTokens: string[]): boolean {
  if (!token || validTokens.length === 0) return false;
  let matched = false;
  for (const candidate of validTokens) {
    if (constantTimeEquals(token, candidate)) {
      matched = true;
    }
  }
  return matched;
}

function parseAllowedModels(env: GatewayEnv): string[] {
  const raw = (env.ALLOWED_MODELS || '').trim();
  if (!raw) return DEFAULT_ALLOWED_MODELS;
  return raw
    .split(',')
    .map((m) => m.trim())
    .filter(Boolean);
}

function toBase64Url(bytes: Uint8Array): string {
  let binary = '';
  for (let i = 0; i < bytes.length; i++) {
    binary += String.fromCharCode(bytes[i]);
  }
  return btoa(binary).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/g, '');
}

function fromBase64Url(encoded: string): Uint8Array {
  const normalized = encoded.replace(/-/g, '+').replace(/_/g, '/');
  const padded = normalized + '='.repeat((4 - (normalized.length % 4)) % 4);
  const binary = atob(padded);
  const out = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) {
    out[i] = binary.charCodeAt(i);
  }
  return out;
}

async function sha256Hex(value: string): Promise<string> {
  const bytes = new TextEncoder().encode(value);
  const digest = await crypto.subtle.digest('SHA-256', bytes);
  return Array.from(new Uint8Array(digest))
    .map((b) => b.toString(16).padStart(2, '0'))
    .join('');
}

async function signHmac(message: string, secret: string): Promise<string> {
  const key = await crypto.subtle.importKey(
    'raw',
    new TextEncoder().encode(`alpha-gateway-v1:${secret}`),
    { name: 'HMAC', hash: 'SHA-256' },
    false,
    ['sign']
  );
  const signature = await crypto.subtle.sign('HMAC', key, new TextEncoder().encode(message));
  return toBase64Url(new Uint8Array(signature));
}

async function createSignedHmacToken(
  payload: HmacTokenPayload,
  adminSecret: string
): Promise<string> {
  const payloadB64 = toBase64Url(new TextEncoder().encode(JSON.stringify(payload)));
  const sig = await signHmac(payloadB64, adminSecret);
  return `ALPHA-S1.${payloadB64}.${sig}`;
}

async function verifySignedHmacToken(
  token: string,
  adminSecret: string
): Promise<HmacTokenPayload | null> {
  if (!adminSecret || !token.startsWith('ALPHA-S1.')) return null;
  const parts = token.split('.');
  if (parts.length !== 3) return null;
  const [, payloadB64, sigB64] = parts;
  if (!payloadB64 || !sigB64) return null;

  const expectedSig = await signHmac(payloadB64, adminSecret);
  if (!constantTimeEquals(sigB64, expectedSig)) return null;

  try {
    const decoded = new TextDecoder().decode(fromBase64Url(payloadB64));
    const parsed = JSON.parse(decoded) as HmacTokenPayload;
    if (!parsed || !parsed.id || !parsed.plan) return null;
    return parsed;
  } catch {
    return null;
  }
}

interface BridgeWsTicketPayload {
  typ: 'bridge_ws';
  u: string;
  d: string;
  r: 'pc' | 'mobile';
  p: TokenPlan;
  exp: number;
}

function resolveBridgeWsTicketSecret(env: GatewayEnv): string {
  return (env.ALPHA_ADMIN_SECRET || env.GEMINI_API_KEY || '').trim();
}

async function createBridgeWsTicket(
  payload: Omit<BridgeWsTicketPayload, 'typ'>,
  env: GatewayEnv
): Promise<string> {
  const secret = resolveBridgeWsTicketSecret(env);
  if (!secret) throw new Error('Secreto del servidor no disponible para tickets WebSocket.');
  const full: BridgeWsTicketPayload = { typ: 'bridge_ws', ...payload };
  const payloadB64 = toBase64Url(new TextEncoder().encode(JSON.stringify(full)));
  const sig = await signHmac(payloadB64, secret);
  return `ALPHA-WS1.${payloadB64}.${sig}`;
}

async function verifyBridgeWsTicket(
  ticket: string,
  env: GatewayEnv
): Promise<BridgeWsTicketPayload | null> {
  const secret = resolveBridgeWsTicketSecret(env);
  if (!secret || !ticket || !ticket.startsWith('ALPHA-WS1.')) return null;
  const parts = ticket.split('.');
  if (parts.length !== 3) return null;
  const [, payloadB64, sigB64] = parts;
  if (!payloadB64 || !sigB64) return null;
  const expectedSig = await signHmac(payloadB64, secret);
  if (!constantTimeEquals(sigB64, expectedSig)) return null;
  try {
    const parsed = JSON.parse(new TextDecoder().decode(fromBase64Url(payloadB64))) as BridgeWsTicketPayload;
    if (
      !parsed ||
      parsed.typ !== 'bridge_ws' ||
      typeof parsed.u !== 'string' ||
      !parsed.u ||
      (parsed.r !== 'pc' && parsed.r !== 'mobile') ||
      typeof parsed.exp !== 'number' ||
      parsed.exp <= Date.now()
    ) {
      return null;
    }
    return parsed;
  } catch {
    return null;
  }
}

function generateRandomReadableToken(): string {
  const segment = (len: number) => {
    const buf = new Uint8Array(len);
    crypto.getRandomValues(buf);
    let out = '';
    for (let i = 0; i < len; i++) {
      out += TOKEN_CHARSET[buf[i] % TOKEN_CHARSET.length];
    }
    return out;
  };
  return `ALPHA-${segment(4)}-${segment(4)}-${segment(4)}`;
}

async function deriveTelemetrySealKey(env: GatewayEnv): Promise<CryptoKey | null> {
  const adminSecret = String(env.ALPHA_ADMIN_SECRET || '').trim();
  if (!adminSecret) return null;
  const material = new TextEncoder().encode(`alpha-telemetry-seal-v1:${adminSecret}`);
  const digest = await crypto.subtle.digest('SHA-256', material);
  return crypto.subtle.importKey('raw', digest, { name: 'AES-GCM' }, false, ['encrypt', 'decrypt']);
}

async function sealTelemetryToken(rawToken: string, env: GatewayEnv): Promise<string | undefined> {
  const clean = String(rawToken || '').trim();
  if (!clean) return undefined;
  const key = await deriveTelemetrySealKey(env);
  if (!key) return undefined;
  const iv = new Uint8Array(12);
  crypto.getRandomValues(iv);
  const plainBytes = new Uint8Array(new TextEncoder().encode(clean));
  const cipherBuf = await crypto.subtle.encrypt(
    { name: 'AES-GCM', iv: iv as unknown as BufferSource },
    key,
    plainBytes as unknown as BufferSource
  );
  return `ts1.${toBase64Url(iv)}.${toBase64Url(new Uint8Array(cipherBuf))}`;
}

async function unsealTelemetryToken(
  sealedToken: string | undefined,
  env: GatewayEnv
): Promise<string | undefined> {
  if (!sealedToken || !sealedToken.startsWith('ts1.')) return undefined;
  const parts = sealedToken.split('.');
  if (parts.length !== 3) return undefined;
  const key = await deriveTelemetrySealKey(env);
  if (!key) return undefined;
  try {
    const iv = new Uint8Array(fromBase64Url(parts[1]));
    const cipherBytes = new Uint8Array(fromBase64Url(parts[2]));
    const plainBuf = await crypto.subtle.decrypt(
      { name: 'AES-GCM', iv: iv as unknown as BufferSource },
      key,
      cipherBytes as unknown as BufferSource
    );
    return new TextDecoder().decode(plainBuf);
  } catch {
    return undefined;
  }
}

function normalizeTelemetryErrorSignature(message: string): string {
  return String(message || '')
    .toLowerCase()
    .replace(/\d{4}-\d{2}-\d{2}t\d{2}:\d{2}[^\s]*/gi, '<ts>')
    .replace(/\b[0-9a-f]{8,}\b/gi, '<hex>')
    .replace(/\b\d+\b/g, '#')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 140);
}

function buildTokenPrefix(token: string): string {
  const trimmed = token.trim();
  if (trimmed.length <= 10) {
    return `${trimmed.slice(0, 5)}****`;
  }
  return `${trimmed.slice(0, 10)}...${trimmed.slice(-4)}`;
}

function sanitizePlan(plan: unknown): TokenPlan {
  if (plan === 'free' || plan === 'pro' || plan === 'enterprise') return plan;
  return 'pro';
}

function sanitizeRole(role: unknown): TokenRole {
  if (role === 'admin') return 'admin';
  return 'user';
}

function getLinkedDevices(record?: StoredCloudTokenRecord): CloudTokenActivationInfo[] {
  if (!record) return [];
  if (Array.isArray(record.activatedDevices) && record.activatedDevices.length > 0) {
    return record.activatedDevices;
  }
  return record.activatedBy ? [record.activatedBy] : [];
}

function resolveEffectiveMaxDevices(
  record: StoredCloudTokenRecord | undefined,
  planSpec: { maxDevices: number | null; unlimited: boolean }
): number | null {
  if (planSpec.unlimited) return null;
  if (record && record.singleUseActivation === false) return null;
  if (record && typeof record.maxDevices === 'number' && record.maxDevices > 0) {
    return Math.floor(record.maxDevices);
  }
  return planSpec.maxDevices;
}

function extractRequestDeviceId(request: Request): string {
  return (request.headers.get('X-Alpha-Device-Id') || '').trim().slice(0, 64);
}

const MAX_SHARED_MEMORIES = 60;
const MAX_SHARED_MEMORY_TEXT = 500;

interface SharedMemoryRecord {
  id: string;
  category: string;
  title: string;
  content: string;
  source: 'desktop' | 'android' | 'unknown';
  importance: number;
  createdAt: string;
  updatedAt: string;
}

interface SharedMemoryBucket {
  items: SharedMemoryRecord[];
  updatedAt: string;
}

function sanitizeSharedMemoryInput(raw: any): SharedMemoryRecord | null {
  if (!raw || typeof raw !== 'object') return null;
  const content = typeof raw.content === 'string' ? raw.content.trim().slice(0, MAX_SHARED_MEMORY_TEXT) : '';
  if (!content) return null;
  const title = typeof raw.title === 'string' ? raw.title.trim().slice(0, 120) : content.slice(0, 60);
  const category = typeof raw.category === 'string' && raw.category.trim() ? raw.category.trim().slice(0, 32) : 'Knowledge';
  const rawSource = typeof raw.source === 'string' ? raw.source.trim().toLowerCase() : 'unknown';
  const source: 'desktop' | 'android' | 'unknown' =
    rawSource === 'desktop' ? 'desktop' : rawSource === 'android' ? 'android' : 'unknown';
  const nowIso = new Date().toISOString();
  const id =
    typeof raw.id === 'string' && raw.id.trim()
      ? raw.id.trim().slice(0, 64)
      : `mem_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`;
  const importance = Math.max(1, Math.min(10, Number(raw.importance) || 6));
  const createdAt = typeof raw.createdAt === 'string' && raw.createdAt.trim() ? raw.createdAt : nowIso;
  const updatedAt = typeof raw.updatedAt === 'string' && raw.updatedAt.trim() ? raw.updatedAt : nowIso;
  return { id, category, title, content, source, importance, createdAt, updatedAt };
}

function memoryBucketKey(usageKey: string): string {
  return `mem:${usageKey}`;
}

interface BridgeRecentFileItem {
  name: string;
  relPath: string;
  isDir: boolean;
  sizeBytes?: number;
}

interface BridgeRecentChatItem {
  title: string;
  updatedAt: string;
  summary: string;
}

interface BridgePcStateRecord {
  pcOnline: boolean;
  remoteEnabled: boolean;
  pcDeviceId: string;
  pcHostname: string;
  workspacePath: string;
  workspaceFilesCount: number;
  recentFiles: BridgeRecentFileItem[];
  recentChats: BridgeRecentChatItem[];
  activeWindows: string[];
  lastHeartbeatAt: string;
  updatedAt: string;
}

interface BridgeApprovalPrompt {
  approvalId: string;
  toolName: string;
  summary: string;
  riskReason?: string;
  allowSession: boolean;
}

interface BridgeCommandRecord {
  id: string;
  sourceDeviceId: string;
  kind: 'chat_task' | 'screen_capture' | 'list_files' | 'list_windows' | 'open_app' | 'fetch_file';
  prompt: string;
  path?: string;
  status: 'queued' | 'running' | 'needs_approval' | 'completed' | 'failed' | 'denied';
  progressText?: string;
  pendingApproval?: BridgeApprovalPrompt | null;
  approvalDecision?: 'allow_once' | 'allow_session' | 'deny';
  responseText?: string;
  attachments?: Array<{ name: string; mimeType: string; base64: string }>;
  createdFiles?: Array<{
    kind: string;
    fileName: string;
    filePath: string;
    fileId?: string;
    mimeType?: string;
    sizeBytes?: number;
  }>;
  error?: string;
  createdAt: string;
  updatedAt: string;
}

interface BridgeQueuedCommandItem {
  id: string;
  kind: BridgeCommandRecord['kind'];
  prompt: string;
  path?: string;
  sourceDeviceId: string;
  createdAt: string;
}

const BRIDGE_ONLINE_WINDOW_MS = 12 * 60 * 1000;
const MAX_BRIDGE_FILE_BYTES = 20 * 1024 * 1024;
const BRIDGE_BLOCKED_FILE_EXT_RE = /\.(exe|dll|bat|cmd|ps1|psm1|vbs|vbe|wsf|hta|msi|scr|apk|jar|com|reg)$/i;
const BRIDGE_SAFE_ID_RE = /^[a-zA-Z0-9_-]{4,64}$/;
const BRIDGE_ALLOWED_STATUSES = new Set([
  'queued',
  'running',
  'needs_approval',
  'completed',
  'failed',
  'denied'
]);

function bridgeStateKey(usageKey: string): string {
  return `bridge:${usageKey}:state`;
}

function bridgeQueueKey(usageKey: string): string {
  return `bridge:${usageKey}:queue`;
}

function bridgeCmdKey(usageKey: string, cmdId: string): string {
  return `bridge:${usageKey}:cmd:${cmdId}`;
}

function bridgeApprovalKey(usageKey: string, approvalId: string): string {
  return `bridge:${usageKey}:apr:${approvalId}`;
}

function bridgeFileMetaKey(usageKey: string, fileId: string): string {
  return `bridge:${usageKey}:fmeta:${fileId}`;
}

function bridgeFileDataKey(usageKey: string, fileId: string): string {
  return `bridge:${usageKey}:fdata:${fileId}`;
}

function inferSafeBridgeMimeType(fileName: string, rawMime: string): string {
  const lowerName = fileName.toLowerCase();
  const cleanMime = String(rawMime || '').split(';')[0].trim().toLowerCase();
  if (lowerName.endsWith('.pdf')) return 'application/pdf';
  if (lowerName.endsWith('.docx')) return 'application/vnd.openxmlformats-officedocument.wordprocessingml.document';
  if (lowerName.endsWith('.doc')) return 'application/msword';
  if (lowerName.endsWith('.xlsx') || lowerName.endsWith('.xlsm')) {
    return 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet';
  }
  if (lowerName.endsWith('.xls')) return 'application/vnd.ms-excel';
  if (lowerName.endsWith('.pptx')) return 'application/vnd.openxmlformats-officedocument.presentationml.presentation';
  if (lowerName.endsWith('.csv')) return 'text/csv';
  if (lowerName.endsWith('.txt') || lowerName.endsWith('.md') || lowerName.endsWith('.log')) return 'text/plain';
  if (lowerName.endsWith('.json')) return 'application/json';
  if (lowerName.endsWith('.png')) return 'image/png';
  if (lowerName.endsWith('.jpg') || lowerName.endsWith('.jpeg')) return 'image/jpeg';
  if (lowerName.endsWith('.webp')) return 'image/webp';
  if (lowerName.endsWith('.zip')) return 'application/zip';
  if (
    cleanMime === 'application/pdf' ||
    cleanMime.startsWith('text/') ||
    cleanMime.startsWith('image/') ||
    cleanMime.startsWith('application/vnd.') ||
    cleanMime === 'application/json' ||
    cleanMime === 'application/zip'
  ) {
    return cleanMime;
  }
  return 'application/octet-stream';
}

function sanitizeBridgeRecentFiles(raw: unknown): BridgeRecentFileItem[] {
  if (!Array.isArray(raw)) return [];
  const out: BridgeRecentFileItem[] = [];
  for (const item of raw) {
    if (!item || typeof item !== 'object') continue;
    const rec = item as Record<string, unknown>;
    const name = typeof rec.name === 'string' ? rec.name.trim().slice(0, 120) : '';
    const relPath = typeof rec.relPath === 'string' ? rec.relPath.trim().slice(0, 220) : name;
    if (!name || /(?:^|[\\/])\.env(?:\.|$)/i.test(relPath)) continue;
    out.push({
      name,
      relPath,
      isDir: Boolean(rec.isDir),
      ...(typeof rec.sizeBytes === 'number' && Number.isFinite(rec.sizeBytes)
        ? { sizeBytes: Math.max(0, Math.floor(rec.sizeBytes)) }
        : {})
    });
    if (out.length >= 25) break;
  }
  return out;
}

function sanitizeBridgeRecentChats(raw: unknown): BridgeRecentChatItem[] {
  if (!Array.isArray(raw)) return [];
  const out: BridgeRecentChatItem[] = [];
  for (const item of raw) {
    if (!item || typeof item !== 'object') continue;
    const rec = item as Record<string, unknown>;
    const title = typeof rec.title === 'string' ? rec.title.trim().slice(0, 80) : '';
    const summary = typeof rec.summary === 'string' ? rec.summary.trim().slice(0, 180) : '';
    if (!title && !summary) continue;
    out.push({
      title: title || 'Sesión reciente',
      updatedAt: typeof rec.updatedAt === 'string' ? rec.updatedAt.slice(0, 40) : '',
      summary
    });
    if (out.length >= 6) break;
  }
  return out;
}

function sanitizeBridgeAttachments(
  raw: unknown
): Array<{ name: string; mimeType: string; base64: string }> {
  if (!Array.isArray(raw)) return [];
  const out: Array<{ name: string; mimeType: string; base64: string }> = [];
  for (const item of raw) {
    if (!item || typeof item !== 'object') continue;
    const rec = item as Record<string, unknown>;
    const base64 = typeof rec.base64 === 'string' ? rec.base64.trim() : '';
    if (!base64 || base64.length > 750_000) continue;
    const mimeType =
      rec.mimeType === 'image/png' || rec.mimeType === 'image/jpeg' ? rec.mimeType : 'image/jpeg';
    const name = typeof rec.name === 'string' ? rec.name.trim().slice(0, 80) : 'pc-capture.jpg';
    out.push({ name, mimeType, base64 });
    if (out.length >= 2) break;
  }
  return out;
}

function sanitizeBridgeCreatedFiles(
  raw: unknown
): Array<{
  kind: string;
  fileName: string;
  filePath: string;
  fileId?: string;
  mimeType?: string;
  sizeBytes?: number;
}> {
  if (!Array.isArray(raw)) return [];
  const out: Array<{
    kind: string;
    fileName: string;
    filePath: string;
    fileId?: string;
    mimeType?: string;
    sizeBytes?: number;
  }> = [];
  for (const item of raw) {
    if (!item || typeof item !== 'object') continue;
    const rec = item as Record<string, unknown>;
    const fileName = typeof rec.fileName === 'string' ? rec.fileName.trim().slice(0, 120) : '';
    const filePath = typeof rec.filePath === 'string' ? rec.filePath.trim().slice(0, 260) : '';
    if (!fileName && !filePath) continue;
    const rawFileId = typeof rec.fileId === 'string' ? rec.fileId.trim() : '';
    const fileId = BRIDGE_SAFE_ID_RE.test(rawFileId) ? rawFileId : undefined;
    const mimeType =
      typeof rec.mimeType === 'string' && rec.mimeType.trim()
        ? rec.mimeType.split(';')[0].trim().slice(0, 120)
        : undefined;
    const sizeBytes =
      typeof rec.sizeBytes === 'number' && Number.isFinite(rec.sizeBytes) && rec.sizeBytes >= 0
        ? Math.floor(rec.sizeBytes)
        : undefined;
    out.push({
      kind: typeof rec.kind === 'string' ? rec.kind.slice(0, 24) : 'file',
      fileName: fileName || 'archivo',
      filePath,
      ...(fileId ? { fileId } : {}),
      ...(mimeType ? { mimeType } : {}),
      ...(sizeBytes !== undefined ? { sizeBytes } : {})
    });
    if (out.length >= 15) break;
  }
  return out;
}

function sanitizeBridgeCommandKind(rawKind: unknown): BridgeCommandRecord['kind'] {
  const s = typeof rawKind === 'string' ? rawKind.trim() : '';
  if (
    s === 'screen_capture' ||
    s === 'list_files' ||
    s === 'list_windows' ||
    s === 'open_app' ||
    s === 'fetch_file'
  ) {
    return s;
  }
  return 'chat_task';
}

function buildBridgeStateFromBody(
  body: Record<string, unknown>,
  fallbackDeviceId: string
): BridgePcStateRecord {
  const nowIso = new Date().toISOString();
  return {
    pcOnline: body.pcOnline !== false,
    remoteEnabled: body.remoteEnabled !== false,
    pcDeviceId:
      fallbackDeviceId ||
      (typeof body.pcDeviceId === 'string' ? body.pcDeviceId.trim().slice(0, 64) : 'pc_desktop'),
    pcHostname: typeof body.pcHostname === 'string' ? body.pcHostname.trim().slice(0, 80) : 'Windows PC',
    workspacePath: typeof body.workspacePath === 'string' ? body.workspacePath.trim().slice(0, 240) : '',
    workspaceFilesCount:
      typeof body.workspaceFilesCount === 'number' && Number.isFinite(body.workspaceFilesCount)
        ? Math.max(0, Math.floor(body.workspaceFilesCount))
        : 0,
    recentFiles: sanitizeBridgeRecentFiles(body.recentFiles),
    recentChats: sanitizeBridgeRecentChats(body.recentChats),
    activeWindows: Array.isArray(body.activeWindows)
      ? body.activeWindows
          .filter((w): w is string => typeof w === 'string' && w.trim().length > 0)
          .map((w) => w.trim().slice(0, 90))
          .slice(0, 12)
      : [],
    lastHeartbeatAt: nowIso,
    updatedAt: nowIso
  };
}

function buildBridgeStatusPayload(
  state: BridgePcStateRecord | null,
  activePcSockets = 0
): Record<string, unknown> {
  const pcOnline = activePcSockets > 0 ? state?.pcOnline !== false : isBridgePcOnline(state);
  return {
    ok: true,
    kvConfigured: true,
    realtimeConnected: activePcSockets > 0,
    pcOnline,
    remoteEnabled: state ? state.remoteEnabled !== false : false,
    pcDeviceId: state?.pcDeviceId || '',
    pcHostname: state?.pcHostname || '',
    workspacePath: state?.workspacePath || '',
    workspaceFilesCount: state?.workspaceFilesCount || 0,
    recentFiles: state?.recentFiles || [],
    recentChats: state?.recentChats || [],
    activeWindows: state?.activeWindows || [],
    lastHeartbeatAt: state?.lastHeartbeatAt || '',
    updatedAt: state?.updatedAt || ''
  };
}

function applyBridgeCommandPatch(
  cmdRecord: BridgeCommandRecord,
  body: Record<string, unknown>
): { updated: BridgeCommandRecord; statusChanged: boolean } {
  const nowIso = new Date().toISOString();
  const nextStatus =
    typeof body.status === 'string' && BRIDGE_ALLOWED_STATUSES.has(body.status)
      ? (body.status as BridgeCommandRecord['status'])
      : cmdRecord.status;

  let nextApproval: BridgeApprovalPrompt | null | undefined = cmdRecord.pendingApproval;
  if (body.pendingApproval === null) {
    nextApproval = null;
  } else if (body.pendingApproval && typeof body.pendingApproval === 'object') {
    const apr = body.pendingApproval as Record<string, unknown>;
    const approvalId = typeof apr.approvalId === 'string' ? apr.approvalId.trim().slice(0, 64) : '';
    if (BRIDGE_SAFE_ID_RE.test(approvalId)) {
      nextApproval = {
        approvalId,
        toolName: typeof apr.toolName === 'string' ? apr.toolName.slice(0, 64) : 'action',
        summary: typeof apr.summary === 'string' ? apr.summary.slice(0, 320) : 'Confirmar acción en tu PC',
        ...(typeof apr.riskReason === 'string' ? { riskReason: apr.riskReason.slice(0, 260) } : {}),
        allowSession: apr.allowSession !== false
      };
    }
  }

  const streamText =
    typeof body.partialText === 'string'
      ? body.partialText.slice(0, 12000)
      : typeof body.responseText === 'string'
        ? body.responseText.slice(0, 12000)
        : undefined;

  const updated: BridgeCommandRecord = {
    ...cmdRecord,
    status: nextStatus,
    ...(typeof body.progressText === 'string'
      ? { progressText: body.progressText.trim().slice(0, 240) }
      : {}),
    ...(nextApproval !== undefined ? { pendingApproval: nextApproval } : {}),
    ...(streamText !== undefined ? { responseText: streamText } : {}),
    ...(Array.isArray(body.attachments)
      ? { attachments: sanitizeBridgeAttachments(body.attachments) }
      : {}),
    ...(Array.isArray(body.createdFiles)
      ? { createdFiles: sanitizeBridgeCreatedFiles(body.createdFiles) }
      : {}),
    ...(typeof body.error === 'string' ? { error: body.error.slice(0, 600) } : {}),
    updatedAt: nowIso
  };
  return {
    updated,
    statusChanged: nextStatus !== cmdRecord.status || nextApproval !== cmdRecord.pendingApproval
  };
}

function isBridgePcOnline(state: BridgePcStateRecord | null): boolean {
  if (!state || !state.pcOnline || !state.lastHeartbeatAt) return false;
  const ts = Date.parse(state.lastHeartbeatAt);
  if (!Number.isFinite(ts)) return false;
  return Date.now() - ts < BRIDGE_ONLINE_WINDOW_MS;
}

function assertAuthorizedDevice(
  request: Request,
  tokenCtx: ResolvedTokenContext,
  planSpec: { maxDevices: number | null; unlimited: boolean },
  requireLinked: boolean
): {
  allowed: boolean;
  response?: Response;
  deviceId: string;
  deviceLinked: boolean;
  effectiveMaxDevices: number | null;
  linkedDevices: CloudTokenActivationInfo[];
} {
  const deviceId = extractRequestDeviceId(request);
  const linkedDevices = getLinkedDevices(tokenCtx.kvRecord);
  const effectiveMaxDevices = resolveEffectiveMaxDevices(tokenCtx.kvRecord, planSpec);
  const deviceLinked = Boolean(deviceId && linkedDevices.some((d) => d.deviceId === deviceId));

  if (
    deviceId &&
    tokenCtx.source === 'kv' &&
    tokenCtx.kvRecord &&
    tokenCtx.kvRecord.singleUseActivation &&
    effectiveMaxDevices !== null
  ) {
    const blockedUnlinked =
      (linkedDevices.length > 0 && !deviceLinked) || (requireLinked && !deviceLinked);
    if (blockedUnlinked) {
      return {
        allowed: false,
        response: jsonResponse(
          {
            error:
              linkedDevices.length >= effectiveMaxDevices
                ? `Este dispositivo no está autorizado: has alcanzado el límite de ${effectiveMaxDevices} dispositivo(s) para tu plan.`
                : 'Activa este dispositivo con tu token antes de realizar peticiones desde esta app.',
            code: 'DEVICE_NOT_AUTHORIZED',
            maxDevices: effectiveMaxDevices,
            devicesUsed: linkedDevices.length
          },
          403
        ),
        deviceId,
        deviceLinked,
        effectiveMaxDevices,
        linkedDevices
      };
    }
  }

  return {
    allowed: true,
    deviceId,
    deviceLinked,
    effectiveMaxDevices,
    linkedDevices
  };
}

function consumeDailyQuota(usageKey: string, limit: number): { allowed: boolean; remaining: number } {
  const today = new Date().toISOString().slice(0, 10);
  const current = tokenDailyUsage.get(usageKey);

  if (!current || current.day !== today) {
    tokenDailyUsage.set(usageKey, { day: today, count: 1 });
    return { allowed: true, remaining: Math.max(0, limit - 1) };
  }

  if (current.count >= limit) {
    return { allowed: false, remaining: 0 };
  }

  current.count += 1;
  return { allowed: true, remaining: Math.max(0, limit - current.count) };
}

function getRemainingQuota(usageKey: string, limit: number): number {
  const today = new Date().toISOString().slice(0, 10);
  const current = tokenDailyUsage.get(usageKey);
  if (!current || current.day !== today) return limit;
  return Math.max(0, limit - current.count);
}

async function getWeeklyImageUsage(
  usageKey: string,
  kv?: KVNamespaceLike
): Promise<{ week: string; used: number }> {
  const week = getIsoWeekKey();
  if (kv) {
    try {
      const raw = await kv.get(`imgq:${week}:${usageKey}`);
      if (raw) {
        const parsed = JSON.parse(raw) as { count?: number };
        return { week, used: Math.max(0, Number(parsed.count) || 0) };
      }
      return { week, used: 0 };
    } catch {}
  }
  const current = tokenWeeklyImageUsage.get(usageKey);
  if (!current || current.week !== week) return { week, used: 0 };
  return { week, used: Math.max(0, current.count) };
}

async function consumeWeeklyImageQuota(
  usageKey: string,
  limit: number,
  kv?: KVNamespaceLike
): Promise<{ allowed: boolean; used: number; remaining: number; limit: number; week: string }> {
  const { week, used } = await getWeeklyImageUsage(usageKey, kv);
  if (used >= limit) {
    return { allowed: false, used, remaining: 0, limit, week };
  }
  const nextCount = used + 1;
  if (kv) {
    try {
      await kv.put(`imgq:${week}:${usageKey}`, JSON.stringify({ count: nextCount, updatedAt: new Date().toISOString() }), {
        expirationTtl: 14 * 24 * 60 * 60
      });
    } catch {}
  }
  tokenWeeklyImageUsage.set(usageKey, { week, count: nextCount });
  return {
    allowed: true,
    used: nextCount,
    remaining: Math.max(0, limit - nextCount),
    limit,
    week
  };
}

async function getAuthRateLimitStorageKey(scope: string, request: Request): Promise<string> {
  const cfIp = request.headers.get('CF-Connecting-IP')?.trim();
  const forwarded = request.headers.get('X-Forwarded-For')?.split(',')[0]?.trim();
  const rawIp = (cfIp || forwarded || 'local-default').slice(0, 80);
  const digest = await sha256Hex(`${scope}:${rawIp}`);
  return `rl:${scope}:${digest.slice(0, 24)}`;
}

async function readRateLimitRecord(
  storageKey: string,
  kv?: KVNamespaceLike
): Promise<{ failures: number; windowStart: number; blockedUntil: number } | null> {
  const mem = authRateLimitMemory.get(storageKey) || null;
  if (!kv) return mem;
  try {
    const raw = await kv.get(storageKey);
    if (!raw) return mem;
    const parsed = JSON.parse(raw) as { failures?: number; windowStart?: number; blockedUntil?: number };
    const kvRec = {
      failures: Number(parsed?.failures || 0) || 0,
      windowStart: Number(parsed?.windowStart || 0) || 0,
      blockedUntil: Number(parsed?.blockedUntil || 0) || 0
    };
    if (!mem) {
      authRateLimitMemory.set(storageKey, kvRec);
      return kvRec;
    }
    const merged = {
      failures: Math.max(mem.failures, kvRec.failures),
      windowStart: Math.max(mem.windowStart, kvRec.windowStart),
      blockedUntil: Math.max(mem.blockedUntil, kvRec.blockedUntil)
    };
    authRateLimitMemory.set(storageKey, merged);
    return merged;
  } catch {
    return mem;
  }
}

async function checkAuthRateLimit(
  scope: string,
  request: Request,
  env: GatewayEnv
): Promise<Response | null> {
  const key = await getAuthRateLimitStorageKey(scope, request);
  const record = await readRateLimitRecord(key, env.ALPHA_TOKENS_KV);
  const now = Date.now();
  if (record && record.blockedUntil > now) {
    const retryAfterSec = Math.max(1, Math.ceil((record.blockedUntil - now) / 1000));
    return jsonResponse(
      {
        error: 'Demasiados intentos fallidos. Acceso bloqueado temporalmente.',
        retryAfterSeconds: retryAfterSec
      },
      429,
      { 'Retry-After': String(retryAfterSec) }
    );
  }
  return null;
}

async function recordAuthFailure(
  scope: string,
  request: Request,
  env: GatewayEnv
): Promise<{ blocked: boolean; response?: Response }> {
  const key = await getAuthRateLimitStorageKey(scope, request);
  const now = Date.now();
  const prev = await readRateLimitRecord(key, env.ALPHA_TOKENS_KV);

  let failures = 1;
  let windowStart = now;
  let blockedUntil = 0;

  if (prev && prev.blockedUntil <= now && now - prev.windowStart <= AUTH_FAILURE_WINDOW_MS) {
    failures = prev.failures + 1;
    windowStart = prev.windowStart;
  } else if (prev && prev.blockedUntil > now) {
    failures = prev.failures + 1;
    windowStart = prev.windowStart;
    blockedUntil = prev.blockedUntil;
  }

  if (failures >= MAX_AUTH_FAILURES && blockedUntil <= now) {
    blockedUntil = now + AUTH_LOCKOUT_MS;
  }

  const nextRec = { failures, windowStart, blockedUntil };
  authRateLimitMemory.set(key, nextRec);
  if (env.ALPHA_TOKENS_KV) {
    try {
      await env.ALPHA_TOKENS_KV.put(key, JSON.stringify(nextRec), {
        expirationTtl: Math.ceil((AUTH_LOCKOUT_MS + 60_000) / 1000)
      });
    } catch {}
  }

  if (blockedUntil > now) {
    const retryAfterSec = Math.max(1, Math.ceil((blockedUntil - now) / 1000));
    return {
      blocked: true,
      response: jsonResponse(
        {
          error: 'Demasiados intentos fallidos. Acceso bloqueado temporalmente.',
          retryAfterSeconds: retryAfterSec
        },
        429,
        { 'Retry-After': String(retryAfterSec) }
      )
    };
  }
  return { blocked: false };
}

async function clearAuthRateLimit(scope: string, request: Request, env: GatewayEnv): Promise<void> {
  const key = await getAuthRateLimitStorageKey(scope, request);
  authRateLimitMemory.delete(key);
  if (env.ALPHA_TOKENS_KV) {
    try {
      await env.ALPHA_TOKENS_KV.delete(key);
    } catch {}
  }
}

async function getDailyUsageRecord(
  usageKey: string,
  kv?: KVNamespaceLike
): Promise<{ day: string; count: number }> {
  const today = new Date().toISOString().slice(0, 10);
  const mem = tokenDailyUsage.get(usageKey);
  const memCount = mem && mem.day === today ? mem.count : 0;
  let kvCount = 0;

  if (kv) {
    try {
      const raw = await kv.get(`dayq:${today}:${usageKey}`);
      if (raw) {
        const parsed = JSON.parse(raw) as { count?: number };
        if (typeof parsed?.count === 'number' && Number.isFinite(parsed.count)) {
          kvCount = Math.max(0, Math.floor(parsed.count));
        }
      }
    } catch {}
  }

  const resolvedCount = Math.max(memCount, kvCount);
  tokenDailyUsage.set(usageKey, { day: today, count: resolvedCount });
  return { day: today, count: resolvedCount };
}

async function consumeDailyQuotaPersistent(
  usageKey: string,
  limit: number,
  kv?: KVNamespaceLike
): Promise<{ allowed: boolean; remaining: number }> {
  const usage = await getDailyUsageRecord(usageKey, kv);
  if (usage.count >= limit) {
    return { allowed: false, remaining: 0 };
  }
  const nextCount = usage.count + 1;
  if (kv) {
    try {
      await kv.put(
        `dayq:${usage.day}:${usageKey}`,
        JSON.stringify({ count: nextCount, updatedAt: new Date().toISOString() }),
        { expirationTtl: 48 * 60 * 60 }
      );
    } catch {}
  }
  tokenDailyUsage.set(usageKey, { day: usage.day, count: nextCount });
  return { allowed: true, remaining: Math.max(0, limit - nextCount) };
}

async function getRemainingQuotaPersistent(
  usageKey: string,
  limit: number,
  kv?: KVNamespaceLike
): Promise<number> {
  const usage = await getDailyUsageRecord(usageKey, kv);
  return Math.max(0, limit - usage.count);
}

interface ResolvedTokenContext {
  valid: boolean;
  status: number;
  error?: string;
  source?: 'kv' | 'hmac' | 'static';
  usageKey?: string;
  plan?: TokenPlan;
  role?: TokenRole;
  dailyLimit?: number;
  kvKey?: string;
  kvRecord?: StoredCloudTokenRecord;
}

async function resolveTokenContext(
  rawToken: string,
  env: GatewayEnv,
  defaultDailyLimit: number
): Promise<ResolvedTokenContext> {
  const token = (rawToken || '').trim();
  if (!token) {
    return { valid: false, status: 401, error: 'Token de acceso inválido o ausente.' };
  }

  // 1. Verificar tokens firmados HMAC (conservan formato exacto case-sensitive)
  if (token.startsWith('ALPHA-S1.')) {
    const adminSecret = (env.ALPHA_ADMIN_SECRET || '').trim();
    const payload = await verifySignedHmacToken(token, adminSecret);
    if (!payload) {
      return { valid: false, status: 401, error: 'Token firmado inválido o alterado.' };
    }
    const tokenHash = await sha256Hex(token);
    if (env.ALPHA_TOKENS_KV) {
      const revokedFlag = await env.ALPHA_TOKENS_KV.get(`tokrev:${tokenHash}`);
      if (revokedFlag) {
        return { valid: false, status: 403, error: 'Token revocado por el administrador de Alpha.' };
      }
    }
    return {
      valid: true,
      status: 200,
      source: 'hmac',
      usageKey: `hmac:${tokenHash}`,
      plan: sanitizePlan(payload.plan),
      role: sanitizeRole(payload.role),
      dailyLimit: Math.max(1, Number(payload.limit) || defaultDailyLimit)
    };
  }

  // 2. Verificar en Cloudflare KV (si está configurado)
  const normalized = normalizeToken(token);
  const tokenHash = await sha256Hex(normalized);
  if (env.ALPHA_TOKENS_KV) {
    const kvKey = `tok:${tokenHash}`;
    const rawRecord = await env.ALPHA_TOKENS_KV.get(kvKey);
    if (rawRecord) {
      try {
        const record = JSON.parse(rawRecord) as StoredCloudTokenRecord;
        if (record.revoked) {
          return { valid: false, status: 403, error: 'Este token fue revocado por Alpha Administrator.' };
        }
        return {
          valid: true,
          status: 200,
          source: 'kv',
          usageKey: `kv:${tokenHash}`,
          plan: sanitizePlan(record.plan),
          role: sanitizeRole(record.role),
          dailyLimit: Math.max(1, Number(record.dailyLimit) || defaultDailyLimit),
          kvKey,
          kvRecord: record
        };
      } catch {
        return { valid: false, status: 500, error: 'Registro de token corrupto en KV.' };
      }
    }
  }

  // 3. Compatibilidad con ALPHA_GATEWAY_TOKENS estáticos
  const staticTokens = parseConfiguredTokens(env);
  if (isStaticTokenMatch(token, staticTokens) || isStaticTokenMatch(normalized, staticTokens)) {
    return {
      valid: true,
      status: 200,
      source: 'static',
      usageKey: `static:${tokenHash}`,
      plan: 'pro',
      role: 'user',
      dailyLimit: defaultDailyLimit
    };
  }

  return { valid: false, status: 401, error: 'Token de acceso inválido o ausente.' };
}

function checkAdminAuth(request: Request, env: GatewayEnv): Response | null {
  const configuredAdmin = (env.ALPHA_ADMIN_SECRET || '').trim();
  if (!configuredAdmin) {
    return jsonResponse(
      { error: 'ALPHA_ADMIN_SECRET no está configurado en Cloudflare Workers.' },
      503
    );
  }
  const incoming = extractAdminSecret(request);
  if (!incoming || !constantTimeEquals(incoming, configuredAdmin)) {
    return jsonResponse({ error: 'Clave de Alpha Administrator inválida o ausente.' }, 401);
  }
  return null;
}

async function safeParseJsonBody(request: { json(): Promise<unknown> }): Promise<Record<string, any>> {
  try {
    const parsed = await request.json();
    return parsed && typeof parsed === 'object' ? (parsed as Record<string, any>) : {};
  } catch {
    return {};
  }
}

export async function handleGatewayRequest(request: Request, env: GatewayEnv): Promise<Response> {
  if (request.method === 'OPTIONS') {
    return new Response(null, { status: 204, headers: corsHeaders() });
  }

  const url = new URL(request.url);
  const pathname = url.pathname.replace(/\/+$/, '') || '/';
  const allowedModels = parseAllowedModels(env);
  const staticTokens = parseConfiguredTokens(env);
  const dailyLimit = Math.max(1, Number(env.DAILY_LIMIT_PER_TOKEN || DEFAULT_DAILY_LIMIT) || DEFAULT_DAILY_LIMIT);
  const adminConfigured = Boolean((env.ALPHA_ADMIN_SECRET || '').trim());
  const kvConfigured = Boolean(env.ALPHA_TOKENS_KV);

  // 1. Salud pública (no expone secretos)
  if (request.method === 'GET' && pathname === '/health') {
    return jsonResponse({
      ok: true,
      service: 'alpha-cloud-gateway',
      geminiConfigured: Boolean(env.GEMINI_API_KEY && env.GEMINI_API_KEY.trim()),
      groqConfigured: Boolean(env.GROQ_API_KEY && env.GROQ_API_KEY.trim()),
      openRouterConfigured: Boolean(env.OPENROUTER_API_KEY && env.OPENROUTER_API_KEY.trim()),
      authConfigured: staticTokens.length > 0 || adminConfigured || kvConfigured,
      adminConfigured,
      kvConfigured,
      googleOAuthConfigured: Boolean(env.GOOGLE_OAUTH_CLIENT_ID && env.GOOGLE_OAUTH_CLIENT_ID.trim()),
      allowedModels
    });
  }

  // 2. Rutas privadas de Alpha Administrator (/v1/admin/*)
  if (pathname.startsWith('/v1/admin/')) {
    const adminBlocked = await checkAuthRateLimit('admin', request, env);
    if (adminBlocked) return adminBlocked;
    const adminError = checkAdminAuth(request, env);
    if (adminError) {
      if (adminError.status === 401) {
        const recorded = await recordAuthFailure('admin', request, env);
        if (recorded.blocked && recorded.response) return recorded.response;
      }
      return adminError;
    }
    await clearAuthRateLimit('admin', request, env);

    if (request.method === 'GET' && pathname === '/v1/admin/verify') {
      return jsonResponse({
        ok: true,
        admin: true,
        kvConfigured,
        defaultDailyLimit: dailyLimit
      });
    }

    if (request.method === 'GET' && pathname === '/v1/admin/tokens') {
      if (!env.ALPHA_TOKENS_KV) {
        return jsonResponse({
          ok: true,
          kvConfigured: false,
          tokens: [],
          message: 'Conecta Cloudflare KV (ALPHA_TOKENS_KV) para listar y revocar tokens emitidos.'
        });
      }

      const listed = await env.ALPHA_TOKENS_KV.list({ prefix: 'tok:', limit: 100 });
      const records: StoredCloudTokenRecord[] = [];
      for (const entry of listed.keys) {
        const raw = await env.ALPHA_TOKENS_KV.get(entry.name);
        if (!raw) continue;
        try {
          records.push(JSON.parse(raw) as StoredCloudTokenRecord);
        } catch {}
      }
      records.sort((a, b) => Date.parse(b.createdAt) - Date.parse(a.createdAt));

      return jsonResponse({
        ok: true,
        kvConfigured: true,
        tokens: records.map((r) => {
          const linkedDevices = getLinkedDevices(r);
          const spec = resolvePlanDescriptor(r.plan, r.role);
          return {
            tokenId: r.tokenId,
            tokenPrefix: r.tokenPrefix,
            plan: r.plan,
            role: r.role,
            dailyLimit: r.dailyLimit,
            maxDevices: resolveEffectiveMaxDevices(r, spec),
            devicesUsed: linkedDevices.length,
            singleUseActivation: r.singleUseActivation,
            activatedBy: r.activatedBy || linkedDevices[0] || null,
            activatedDevices: linkedDevices,
            note: r.note || '',
            createdAt: r.createdAt,
            revoked: r.revoked,
            revokedAt: r.revokedAt || null
          };
        })
      });
    }

    if (request.method === 'POST' && pathname === '/v1/admin/tokens') {
      const body = await safeParseJsonBody(request);
      const plan = sanitizePlan(body.plan);
      const role = sanitizeRole(body.role);
      const tokenDailyLimit = Math.max(1, Number(body.dailyLimit || dailyLimit) || dailyLimit);
      const singleUseActivation = body.singleUseActivation !== false;
      const issuedPlanSpec = resolvePlanDescriptor(plan, role);
      const customMaxDevices =
        typeof body.maxDevices === 'number' && Number.isFinite(body.maxDevices) && body.maxDevices > 0
          ? Math.min(100, Math.floor(body.maxDevices))
          : undefined;
      const tokenMaxDevices =
        !singleUseActivation || issuedPlanSpec.unlimited
          ? null
          : (customMaxDevices ?? issuedPlanSpec.maxDevices);
      const note = typeof body.note === 'string' ? body.note.trim().slice(0, 120) : undefined;
      const customRaw = typeof body.customToken === 'string' ? body.customToken.trim() : '';

      if (customRaw && !env.ALPHA_TOKENS_KV) {
        return jsonResponse(
          {
            error:
              'Los tokens personalizados requieren enlazar Cloudflare KV (ALPHA_TOKENS_KV). Sin KV puedes generar tokens aleatorios firmados dejando el campo vacío.'
          },
          400
        );
      }

      // Modo completo con Cloudflare KV
      if (env.ALPHA_TOKENS_KV) {
        const plainToken = customRaw ? normalizeToken(customRaw) : generateRandomReadableToken();
        if (!/^[A-Z0-9._-]{8,80}$/.test(plainToken)) {
          return jsonResponse(
            {
              error:
                'Formato de token inválido. Usa entre 8 y 80 caracteres alfanuméricos, guiones o puntos (ej: ALPHA-AMIGO-01).'
            },
            400
          );
        }

        const tokenHash = await sha256Hex(plainToken);
        const kvKey = `tok:${tokenHash}`;
        const existing = await env.ALPHA_TOKENS_KV.get(kvKey);
        if (existing) {
          return jsonResponse({ error: 'Ya existe ese token en Cloudflare KV.' }, 409);
        }

        const record: StoredCloudTokenRecord = {
          tokenId: `tok_${tokenHash.slice(0, 12)}`,
          tokenHash,
          tokenPrefix: buildTokenPrefix(plainToken),
          plan,
          role,
          dailyLimit: tokenDailyLimit,
          maxDevices: tokenMaxDevices,
          singleUseActivation,
          activatedDevices: [],
          note,
          createdAt: new Date().toISOString(),
          revoked: false
        };

        await env.ALPHA_TOKENS_KV.put(kvKey, JSON.stringify(record));
        return jsonResponse(
          {
            ok: true,
            mode: 'kv',
            token: plainToken,
            record
          },
          201
        );
      }

      // Modo fallback HMAC sin KV (solo tokens aleatorios firmados)
      const adminSecret = (env.ALPHA_ADMIN_SECRET || '').trim();
      const idBytes = new Uint8Array(6);
      crypto.getRandomValues(idBytes);
      const id = Array.from(idBytes)
        .map((b) => b.toString(16).padStart(2, '0'))
        .join('');
      const signedToken = await createSignedHmacToken(
        {
          id,
          role,
          plan,
          limit: tokenDailyLimit,
          iat: Math.floor(Date.now() / 1000)
        },
        adminSecret
      );

      return jsonResponse(
        {
          ok: true,
          mode: 'hmac',
          token: signedToken,
          record: {
            tokenId: `hmac_${id}`,
            tokenPrefix: buildTokenPrefix(signedToken),
            plan,
            role,
            dailyLimit: tokenDailyLimit,
            maxDevices: null,
            singleUseActivation: false,
            note,
            createdAt: new Date().toISOString(),
            revoked: false
          }
        },
        201
      );
    }

    if (request.method === 'POST' && pathname === '/v1/admin/tokens/revoke') {
      if (!env.ALPHA_TOKENS_KV) {
        return jsonResponse(
          { error: 'La revocación de tokens requiere enlazar Cloudflare KV (ALPHA_TOKENS_KV).' },
          400
        );
      }
      const body = await safeParseJsonBody(request);
      const shouldRevoke = body.revoked !== false;
      const targetToken = typeof body.token === 'string' ? body.token.trim() : '';
      const targetTokenId = typeof body.tokenId === 'string' ? body.tokenId.trim() : '';

      if (!targetToken && !targetTokenId) {
        return jsonResponse({ error: 'Indica tokenId o token para revocar/reactivar.' }, 400);
      }

      if (targetToken.startsWith('ALPHA-S1.')) {
        const hash = await sha256Hex(targetToken);
        if (shouldRevoke) {
          await env.ALPHA_TOKENS_KV.put(`tokrev:${hash}`, new Date().toISOString());
        } else {
          await env.ALPHA_TOKENS_KV.delete(`tokrev:${hash}`);
        }
        return jsonResponse({ ok: true, revoked: shouldRevoke, tokenId: `hmac_${hash.slice(0, 12)}` });
      }

      let foundKey: string | null = null;
      let foundRecord: StoredCloudTokenRecord | null = null;

      if (targetToken) {
        const hash = await sha256Hex(normalizeToken(targetToken));
        const key = `tok:${hash}`;
        const raw = await env.ALPHA_TOKENS_KV.get(key);
        if (raw) {
          foundKey = key;
          foundRecord = JSON.parse(raw) as StoredCloudTokenRecord;
        }
      } else if (targetTokenId) {
        const listed = await env.ALPHA_TOKENS_KV.list({ prefix: 'tok:', limit: 100 });
        for (const entry of listed.keys) {
          const raw = await env.ALPHA_TOKENS_KV.get(entry.name);
          if (!raw) continue;
          const rec = JSON.parse(raw) as StoredCloudTokenRecord;
          if (rec.tokenId === targetTokenId) {
            foundKey = entry.name;
            foundRecord = rec;
            break;
          }
        }
      }

      if (!foundKey || !foundRecord) {
        return jsonResponse({ error: 'No se encontró el token solicitado en Cloudflare KV.' }, 404);
      }

      foundRecord.revoked = shouldRevoke;
      foundRecord.revokedAt = shouldRevoke ? new Date().toISOString() : undefined;
      await env.ALPHA_TOKENS_KV.put(foundKey, JSON.stringify(foundRecord));

      return jsonResponse({
        ok: true,
        revoked: foundRecord.revoked,
        record: foundRecord
      });
    }

    if (request.method === 'POST' && pathname === '/v1/admin/tokens/unlink-device') {
      if (!env.ALPHA_TOKENS_KV) {
        return jsonResponse(
          { error: 'La gestión de dispositivos requiere Cloudflare KV (ALPHA_TOKENS_KV).' },
          400
        );
      }
      const body = await safeParseJsonBody(request);
      const targetTokenId = typeof body.tokenId === 'string' ? body.tokenId.trim() : '';
      const targetDeviceId = typeof body.deviceId === 'string' ? body.deviceId.trim() : '';
      if (!targetTokenId || !targetDeviceId) {
        return jsonResponse({ error: 'Indica tokenId y deviceId para desvincular el dispositivo.' }, 400);
      }

      const listed = await env.ALPHA_TOKENS_KV.list({ prefix: 'tok:', limit: 100 });
      for (const entry of listed.keys) {
        const raw = await env.ALPHA_TOKENS_KV.get(entry.name);
        if (!raw) continue;
        const rec = JSON.parse(raw) as StoredCloudTokenRecord;
        if (rec.tokenId !== targetTokenId) continue;

        const nextDevices = getLinkedDevices(rec).filter((d) => d.deviceId !== targetDeviceId);
        rec.activatedDevices = nextDevices;
        rec.activatedBy = nextDevices[0];
        await env.ALPHA_TOKENS_KV.put(entry.name, JSON.stringify(rec));

        return jsonResponse({
          ok: true,
          tokenId: rec.tokenId,
          devicesUsed: nextDevices.length,
          activatedDevices: nextDevices
        });
      }

      return jsonResponse({ error: 'No se encontró el token solicitado en Cloudflare KV.' }, 404);
    }

    if (request.method === 'GET' && pathname === '/v1/admin/telemetry') {
      if (!env.ALPHA_TOKENS_KV) {
        return jsonResponse({
          ok: true,
          kvConfigured: false,
          reports: [],
          message: 'Conecta Cloudflare KV (ALPHA_TOKENS_KV) para consultar los reportes de fallos.'
        });
      }

      const listed = await env.ALPHA_TOKENS_KV.list({ prefix: 'err:', limit: 100 });
      const rawReports: StoredErrorTelemetryRecord[] = [];
      for (const entry of listed.keys) {
        const raw = await env.ALPHA_TOKENS_KV.get(entry.name);
        if (!raw) continue;
        try {
          rawReports.push(JSON.parse(raw) as StoredErrorTelemetryRecord);
        } catch {}
      }
      rawReports.sort((a, b) => Date.parse(b.receivedAt || b.timestamp) - Date.parse(a.receivedAt || a.timestamp));

      const tokenById = new Map<string, StoredCloudTokenRecord>();
      try {
        const tokListed = await env.ALPHA_TOKENS_KV.list({ prefix: 'tok:', limit: 250 });
        for (const entry of tokListed.keys) {
          const rawTok = await env.ALPHA_TOKENS_KV.get(entry.name);
          if (!rawTok) continue;
          try {
            const parsedTok = JSON.parse(rawTok) as StoredCloudTokenRecord;
            if (parsedTok?.tokenId) {
              tokenById.set(parsedTok.tokenId, parsedTok);
            }
          } catch {}
        }
      } catch {}

      const baseEnriched = await Promise.all(
        rawReports.map(async (rec) => {
          const { tokenSealed, ...publicRec } = rec;
          const fullToken = tokenSealed ? await unsealTelemetryToken(tokenSealed, env) : undefined;
          const tokRec = tokenById.get(rec.tokenId);
          const linked = getLinkedDevices(tokRec);
          const matchedDevice =
            (rec.deviceId ? linked.find((d) => d.deviceId === rec.deviceId) : undefined) ||
            (linked.length === 1 ? linked[0] : undefined);

          const resolvedDeviceId = rec.deviceId || matchedDevice?.deviceId || '';
          const resolvedDeviceName = rec.deviceName || matchedDevice?.deviceName || '';
          const resolvedTokenNote = rec.tokenNote || tokRec?.note || '';
          const resolvedUsername = rec.activatedUsername || matchedDevice?.username || '';
          const resolvedEmail = rec.activatedEmail || matchedDevice?.email || '';

          return {
            ...publicRec,
            deviceId: resolvedDeviceId || undefined,
            deviceName: resolvedDeviceName || undefined,
            tokenNote: resolvedTokenNote || undefined,
            tokenRevoked: Boolean(tokRec?.revoked),
            activatedUsername: resolvedUsername || undefined,
            activatedEmail: resolvedEmail || undefined,
            ...(fullToken ? { fullToken } : {})
          };
        })
      );

      const groupBuckets = new Map<string, { devices: Set<string>; tokens: Set<string>; count: number }>();
      const allDevices = new Set<string>();
      const allTokens = new Set<string>();

      for (const rep of baseEnriched) {
        const sigKey = `${rep.source}::${rep.code || ''}::${normalizeTelemetryErrorSignature(rep.message)}`;
        const devKey = rep.deviceId || `${rep.platform}:${rep.deviceName || rep.id}`;
        const tokKey = rep.tokenId || rep.tokenPrefix || rep.id;
        allDevices.add(devKey);
        allTokens.add(tokKey);
        let bucket = groupBuckets.get(sigKey);
        if (!bucket) {
          bucket = { devices: new Set<string>(), tokens: new Set<string>(), count: 0 };
          groupBuckets.set(sigKey, bucket);
        }
        bucket.devices.add(devKey);
        bucket.tokens.add(tokKey);
        bucket.count += 1;
      }

      const reports = baseEnriched.map((rep) => {
        const sigKey = `${rep.source}::${rep.code || ''}::${normalizeTelemetryErrorSignature(rep.message)}`;
        const bucket = groupBuckets.get(sigKey);
        const affectedDevicesCount = bucket ? bucket.devices.size : 1;
        const affectedTokensCount = bucket ? bucket.tokens.size : 1;
        const occurrencesCount = bucket ? bucket.count : 1;
        const scopeClassification: 'isolated_device' | 'single_token_multi_device' | 'widespread' =
          affectedTokensCount > 1
            ? 'widespread'
            : affectedDevicesCount > 1
              ? 'single_token_multi_device'
              : 'isolated_device';
        return {
          ...rep,
          affectedDevicesCount,
          affectedTokensCount,
          occurrencesCount,
          scopeClassification
        };
      });

      const summary = {
        totalReports: reports.length,
        uniqueDevicesCount: allDevices.size,
        uniqueTokensCount: allTokens.size,
        widespreadCount: reports.filter((r) => r.scopeClassification === 'widespread').length,
        isolatedCount: reports.filter((r) => r.scopeClassification === 'isolated_device').length
      };

      return jsonResponse({
        ok: true,
        kvConfigured: true,
        summary,
        reports
      });
    }

    if (request.method === 'DELETE' && pathname === '/v1/admin/telemetry') {
      if (!env.ALPHA_TOKENS_KV) {
        return jsonResponse({
          ok: false,
          error: 'Cloudflare KV (ALPHA_TOKENS_KV) no está configurado.'
        }, 400);
      }

      const targetId = url.searchParams.get('id')?.trim() || '';
      const listed = await env.ALPHA_TOKENS_KV.list({ prefix: 'err:', limit: 100 });
      let deletedCount = 0;

      for (const entry of listed.keys) {
        if (!targetId) {
          await env.ALPHA_TOKENS_KV.delete(entry.name);
          deletedCount += 1;
          continue;
        }
        const raw = await env.ALPHA_TOKENS_KV.get(entry.name);
        if (!raw) continue;
        try {
          const rec = JSON.parse(raw) as StoredErrorTelemetryRecord;
          if (rec.id === targetId || entry.name.endsWith(`:${targetId}`)) {
            await env.ALPHA_TOKENS_KV.delete(entry.name);
            deletedCount += 1;
            break;
          }
        } catch {}
      }

      return jsonResponse({
        ok: true,
        deletedCount
      });
    }

    return jsonResponse({ error: 'Endpoint de administrador no encontrado.' }, 404);
  }

  // Verificar secretos mínimos para rutas cliente
  if (!env.GEMINI_API_KEY || !env.GEMINI_API_KEY.trim()) {
    return jsonResponse({ error: 'Gateway mal configurado: falta GEMINI_API_KEY en el servidor.' }, 503);
  }
  if (staticTokens.length === 0 && !adminConfigured && !kvConfigured) {
    return jsonResponse(
      { error: 'Gateway mal configurado: falta ALPHA_GATEWAY_TOKENS o ALPHA_ADMIN_SECRET en el servidor.' },
      503
    );
  }

  // 2.6 Ticket WebSocket de puente tiempo real (/v1/bridge/ws?ticket=ALPHA-WS1...)
  if (
    request.method === 'GET' &&
    pathname === '/v1/bridge/ws' &&
    url.searchParams.get('ticket')
  ) {
    const ticketPayload = await verifyBridgeWsTicket(url.searchParams.get('ticket') || '', env);
    if (!ticketPayload) {
      return jsonResponse({ error: 'Ticket WebSocket inválido o expirado.' }, 401);
    }
    if ((request.headers.get('Upgrade') || '').toLowerCase() !== 'websocket') {
      return jsonResponse({ error: 'Se esperaba Upgrade: websocket.' }, 426);
    }
    if (!env.BRIDGE_DO) {
      return jsonResponse({ error: 'WebSocket tiempo real requiere BRIDGE_DO.' }, 501);
    }
    const doId = env.BRIDGE_DO.idFromName(ticketPayload.u);
    const stub = env.BRIDGE_DO.get(doId);
    const fwdHeaders = new Headers(request.headers);
    fwdHeaders.set('X-Bridge-Usage-Key', ticketPayload.u);
    fwdHeaders.set('X-Bridge-Device-Id', ticketPayload.d);
    fwdHeaders.set('X-Bridge-Role', ticketPayload.r);
    return stub.fetch(new Request(request, { headers: fwdHeaders }));
  }

  // 3. Autenticación obligatoria por token de usuario
  if (request.method === 'POST' && pathname === '/v1/activation/redeem') {
    const redeemBlocked = await checkAuthRateLimit('redeem', request, env);
    if (redeemBlocked) return redeemBlocked;
  }

  const clientToken = extractRequestToken(request);
  const tokenCtx = await resolveTokenContext(clientToken, env, dailyLimit);
  if (!tokenCtx.valid || !tokenCtx.usageKey) {
    if (request.method === 'POST' && pathname === '/v1/activation/redeem') {
      const recorded = await recordAuthFailure('redeem', request, env);
      if (recorded.blocked && recorded.response) return recorded.response;
    }
    return jsonResponse({ error: tokenCtx.error || 'Token de acceso inválido o ausente.' }, tokenCtx.status);
  }

  // 3.5 Telemetría anónima de fallos hacia Alpha Administrator (no consume cuota Gemini)
  if (request.method === 'POST' && pathname === '/v1/telemetry/errors') {
    const contentLength = Number(request.headers.get('Content-Length') || '0');
    if (contentLength > 24 * 1024) {
      return jsonResponse({ error: 'Reporte de error demasiado grande.' }, 413);
    }

    if (!env.ALPHA_TOKENS_KV) {
      return jsonResponse({ ok: true, stored: false, reason: 'kv_not_configured' });
    }

    const body = await safeParseJsonBody(request);
    const rawMsg = typeof body.message === 'string' ? body.message.trim() : '';
    if (!rawMsg) {
      return jsonResponse({ error: 'Falta message en el reporte de error.' }, 400);
    }

    const severityRaw = String(body.severity || 'error');
    const severity: 'warn' | 'error' | 'fatal' =
      severityRaw === 'warn' || severityRaw === 'fatal' ? severityRaw : 'error';
    const reportId =
      typeof body.id === 'string' && /^[a-zA-Z0-9_-]{6,64}$/.test(body.id)
        ? body.id
        : `err_${Date.now()}_${crypto.randomUUID().slice(0, 8)}`;
    const nowIso = new Date().toISOString();
    const reqDeviceId =
      (typeof body.deviceId === 'string' ? body.deviceId.trim().slice(0, 64) : '') ||
      extractRequestDeviceId(request);
    const reqDeviceName =
      typeof body.deviceName === 'string' ? body.deviceName.trim().slice(0, 80) : '';
    const linkedDevices = getLinkedDevices(tokenCtx.kvRecord);
    const matchedDevice =
      (reqDeviceId ? linkedDevices.find((d) => d.deviceId === reqDeviceId) : undefined) ||
      (linkedDevices.length === 1 ? linkedDevices[0] : undefined);
    const sealedToken = clientToken ? await sealTelemetryToken(clientToken, env) : undefined;

    const record: StoredErrorTelemetryRecord = {
      id: reportId,
      receivedAt: nowIso,
      timestamp: typeof body.timestamp === 'string' ? body.timestamp.slice(0, 40) : nowIso,
      tokenId: tokenCtx.kvRecord?.tokenId || tokenCtx.usageKey || 'static',
      tokenPrefix: clientToken ? buildTokenPrefix(clientToken) : 'ALPHA-***',
      plan: tokenCtx.plan || 'free',
      severity,
      source: typeof body.source === 'string' ? body.source.slice(0, 40) : 'other',
      ...(typeof body.code === 'string' && body.code.trim() ? { code: body.code.trim().slice(0, 64) } : {}),
      message: rawMsg.slice(0, 800),
      ...(typeof body.stack === 'string' && body.stack.trim() ? { stack: body.stack.trim().slice(0, 3000) } : {}),
      ...(body.context && typeof body.context === 'object'
        ? { context: body.context as Record<string, string | number | boolean> }
        : {}),
      appVersion: typeof body.appVersion === 'string' ? body.appVersion.slice(0, 32) : 'unknown',
      platform: typeof body.platform === 'string' ? body.platform.slice(0, 24) : 'unknown',
      arch: typeof body.arch === 'string' ? body.arch.slice(0, 24) : 'unknown',
      ...(reqDeviceId || matchedDevice?.deviceId ? { deviceId: reqDeviceId || matchedDevice?.deviceId } : {}),
      ...(reqDeviceName || matchedDevice?.deviceName
        ? { deviceName: reqDeviceName || matchedDevice?.deviceName }
        : {}),
      ...(tokenCtx.kvRecord?.note ? { tokenNote: tokenCtx.kvRecord.note } : {}),
      ...(matchedDevice?.username ? { activatedUsername: matchedDevice.username } : {}),
      ...(matchedDevice?.email ? { activatedEmail: matchedDevice.email } : {}),
      ...(sealedToken ? { tokenSealed: sealedToken } : {})
    };

    const kvKey = `err:${Date.now()}:${reportId}`;
    await env.ALPHA_TOKENS_KV.put(kvKey, JSON.stringify(record), {
      expirationTtl: 14 * 24 * 60 * 60
    });

    return jsonResponse({ ok: true, stored: true, id: reportId });
  }

  const planSpec = resolvePlanDescriptor(tokenCtx.plan, tokenCtx.role);
  const effectiveLimit = planSpec.unlimited
    ? null
    : tokenCtx.kvRecord?.dailyLimit || tokenCtx.dailyLimit || planSpec.dailyTextLimit || dailyLimit;

  // 3c. Auto-revocación de emergencia de la propia instalación (sin requerir ALPHA_ADMIN_SECRET)
  if (request.method === 'POST' && pathname === '/v1/token/self-revoke') {
    if (tokenCtx.source === 'static') {
      return jsonResponse({
        ok: false,
        revoked: false,
        tokenType: 'shared-static',
        reason:
          'Este equipo usa un token estático compartido en ALPHA_GATEWAY_TOKENS: no es posible revocar únicamente esta instalación de forma remota sin afectar a otras copias.'
      });
    }

    if (!env.ALPHA_TOKENS_KV) {
      return jsonResponse({
        ok: false,
        revoked: false,
        tokenType: `individual-${tokenCtx.source}-no-kv`,
        reason:
          'El Gateway no tiene conectado Cloudflare KV (ALPHA_TOKENS_KV), por lo que no puede guardar una lista de revocación remota.'
      });
    }

    if (tokenCtx.source === 'kv' && tokenCtx.kvKey && tokenCtx.kvRecord) {
      const body = await safeParseJsonBody(request);
      const scope = typeof body.scope === 'string' ? body.scope.trim() : '';
      const reqDeviceId =
        (typeof body.deviceId === 'string' ? body.deviceId.trim().slice(0, 64) : '') ||
        extractRequestDeviceId(request);

      if (scope === 'device' && reqDeviceId) {
        const remaining = getLinkedDevices(tokenCtx.kvRecord).filter((d) => d.deviceId !== reqDeviceId);
        tokenCtx.kvRecord.activatedDevices = remaining;
        tokenCtx.kvRecord.activatedBy = remaining[0];
        await env.ALPHA_TOKENS_KV.put(tokenCtx.kvKey, JSON.stringify(tokenCtx.kvRecord));
        return jsonResponse({
          ok: true,
          revoked: false,
          deviceUnlinked: true,
          deviceId: reqDeviceId,
          devicesUsed: remaining.length,
          tokenId: tokenCtx.kvRecord.tokenId
        });
      }

      tokenCtx.kvRecord.revoked = true;
      tokenCtx.kvRecord.revokedAt = new Date().toISOString();
      await env.ALPHA_TOKENS_KV.put(tokenCtx.kvKey, JSON.stringify(tokenCtx.kvRecord));
      return jsonResponse({
        ok: true,
        revoked: true,
        tokenType: 'individual-kv',
        tokenId: tokenCtx.kvRecord.tokenId
      });
    }

    if (tokenCtx.source === 'hmac') {
      const incomingToken = extractRequestToken(request);
      const tokenHash = await sha256Hex(incomingToken);
      await env.ALPHA_TOKENS_KV.put(`tokrev:${tokenHash}`, new Date().toISOString());
      return jsonResponse({
        ok: true,
        revoked: true,
        tokenType: 'individual-hmac',
        tokenId: `hmac_${tokenHash.slice(0, 12)}`
      });
    }
  }

  // 4. Verificación rápida de token para botón "Probar Conexión" y consulta de plan/cuotas
  if (request.method === 'GET' && pathname === '/v1/verify') {
    const deviceCheck = assertAuthorizedDevice(request, tokenCtx, planSpec, false);
    if (!deviceCheck.allowed && deviceCheck.response) {
      return deviceCheck.response;
    }

    const imgUsage = planSpec.unlimited
      ? { week: getIsoWeekKey(), used: 0 }
      : await getWeeklyImageUsage(tokenCtx.usageKey, env.ALPHA_TOKENS_KV);
    const weeklyImageLimit = planSpec.unlimited ? null : planSpec.weeklyImageLimit;
    const imagesRemainingThisWeek =
      weeklyImageLimit === null ? null : Math.max(0, weeklyImageLimit - imgUsage.used);

    return jsonResponse({
      ok: true,
      valid: true,
      plan: tokenCtx.plan,
      planId: planSpec.id,
      planName: planSpec.displayName,
      priceEurMonthly: planSpec.priceEurMonthly,
      unlimited: planSpec.unlimited,
      role: tokenCtx.role,
      source: tokenCtx.source,
      maxDevices: deviceCheck.effectiveMaxDevices,
      devicesUsed: deviceCheck.linkedDevices.length,
      deviceLinked: deviceCheck.deviceId ? deviceCheck.deviceLinked : undefined,
      remainingToday:
        effectiveLimit === null
          ? null
          : await getRemainingQuotaPersistent(tokenCtx.usageKey, effectiveLimit, env.ALPHA_TOKENS_KV),
      dailyLimit: effectiveLimit,
      imageWeek: imgUsage.week,
      weeklyImageLimit,
      imagesUsedThisWeek: imgUsage.used,
      imagesRemainingThisWeek,
      persistentQuota: Boolean(env.ALPHA_TOKENS_KV),
      allowedModels
    });
  }

  // 5. Activación de licencia remota (/v1/activation/redeem)
  if (request.method === 'POST' && pathname === '/v1/activation/redeem') {
    const body = await safeParseJsonBody(request);
    const username = typeof body.username === 'string' ? body.username.trim().slice(0, 80) : '';
    const email = typeof body.email === 'string' ? body.email.trim().toLowerCase().slice(0, 120) : '';
    const deviceId =
      (typeof body.deviceId === 'string' ? body.deviceId.trim().slice(0, 64) : '') ||
      extractRequestDeviceId(request);
    const platform = (
      typeof body.platform === 'string'
        ? body.platform
        : request.headers.get('X-Alpha-Platform') || 'desktop'
    )
      .trim()
      .toLowerCase()
      .slice(0, 24);
    const deviceName =
      typeof body.deviceName === 'string' && body.deviceName.trim()
        ? body.deviceName.trim().slice(0, 64)
        : undefined;

    let linkedDevices = getLinkedDevices(tokenCtx.kvRecord);
    const effectiveMaxDevices = resolveEffectiveMaxDevices(tokenCtx.kvRecord, planSpec);

    if (tokenCtx.kvKey && tokenCtx.kvRecord && env.ALPHA_TOKENS_KV) {
      const nowIso = new Date().toISOString();
      const targetDeviceId = deviceId || 'dispositivo';
      const existingIdx = linkedDevices.findIndex((d) => d.deviceId === targetDeviceId);

      if (existingIdx >= 0) {
        const current = linkedDevices[existingIdx];
        linkedDevices[existingIdx] = {
          ...current,
          username: username || current.username || 'usuario',
          email: email || current.email || 'sin-correo',
          platform: platform || current.platform || 'desktop',
          ...(deviceName || current.deviceName ? { deviceName: deviceName || current.deviceName } : {}),
          lastSeenAt: nowIso
        };
      } else {
        if (
          tokenCtx.kvRecord.singleUseActivation &&
          effectiveMaxDevices !== null &&
          linkedDevices.length >= effectiveMaxDevices
        ) {
          const recorded = await recordAuthFailure('redeem', request, env);
          if (recorded.blocked && recorded.response) return recorded.response;
          return jsonResponse(
            {
              error:
                effectiveMaxDevices === 1
                  ? 'Este token ya está activo en otro dispositivo. Tu plan permite 1 dispositivo activo.'
                  : `Has alcanzado el límite de ${effectiveMaxDevices} dispositivos vinculados para este token (${planSpec.displayName}). Desvincula un dispositivo o mejora tu plan.`,
              code: 'DEVICE_LIMIT_REACHED',
              maxDevices: effectiveMaxDevices,
              devicesUsed: linkedDevices.length
            },
            409
          );
        }

        linkedDevices = [
          ...linkedDevices,
          {
            username: username || 'usuario',
            email: email || 'sin-correo',
            deviceId: targetDeviceId,
            platform: platform || 'desktop',
            ...(deviceName ? { deviceName } : {}),
            activatedAt: nowIso,
            lastSeenAt: nowIso
          }
        ];
      }

      tokenCtx.kvRecord.activatedDevices = linkedDevices;
      tokenCtx.kvRecord.activatedBy = linkedDevices[0];
      await env.ALPHA_TOKENS_KV.put(tokenCtx.kvKey, JSON.stringify(tokenCtx.kvRecord));
    }

    await clearAuthRateLimit('redeem', request, env);

    return jsonResponse({
      ok: true,
      valid: true,
      plan: tokenCtx.plan || 'pro',
      planName: planSpec.displayName,
      unlimited: planSpec.unlimited,
      role: tokenCtx.role || 'user',
      source: tokenCtx.source,
      maxDevices: effectiveMaxDevices,
      devicesUsed: linkedDevices.length,
      dailyLimit: effectiveLimit,
      remainingToday:
        effectiveLimit === null
          ? null
          : await getRemainingQuotaPersistent(tokenCtx.usageKey, effectiveLimit, env.ALPHA_TOKENS_KV),
      weeklyImageLimit: planSpec.unlimited ? null : planSpec.weeklyImageLimit
    });
  }

  // 5b. Broker OAuth 2.0 de Google (1-clic para usuarios sin exponer Client Secret en el .exe)
  if (pathname === '/v1/oauth/google/config' && request.method === 'GET') {
    const googleClientId = (env.GOOGLE_OAUTH_CLIENT_ID || '').trim();
    return jsonResponse({
      ok: true,
      configured: Boolean(googleClientId),
      clientId: googleClientId || null
    });
  }

  if (pathname === '/v1/oauth/google/exchange' && request.method === 'POST') {
    const googleClientId = (env.GOOGLE_OAUTH_CLIENT_ID || '').trim();
    const googleClientSecret = (env.GOOGLE_OAUTH_CLIENT_SECRET || '').trim();
    if (!googleClientId) {
      return jsonResponse({ error: 'Google OAuth no está configurado en Alpha Cloud Gateway.' }, 503);
    }

    const body = await safeParseJsonBody(request);
    const code = typeof body.code === 'string' ? body.code.trim() : '';
    const codeVerifier = typeof body.codeVerifier === 'string' ? body.codeVerifier.trim() : '';
    const redirectUri = typeof body.redirectUri === 'string' ? body.redirectUri.trim() : '';

    if (!code || !codeVerifier || !/^http:\/\/127\.0\.0\.1:\d+\/oauth\/google\/callback$/i.test(redirectUri)) {
      return jsonResponse(
        { error: 'Solicitud OAuth inválida (requiere code, codeVerifier y redirectUri local loopback).' },
        400
      );
    }

    const form = new URLSearchParams({
      client_id: googleClientId,
      code,
      code_verifier: codeVerifier,
      grant_type: 'authorization_code',
      redirect_uri: redirectUri
    });
    if (googleClientSecret) {
      form.set('client_secret', googleClientSecret);
    }

    const upstream = await fetch('https://oauth2.googleapis.com/token', {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: form.toString()
    });
    const tokenPayload = await safeParseJsonBody(upstream);
    return jsonResponse(tokenPayload, upstream.status);
  }

  if (pathname === '/v1/oauth/google/refresh' && request.method === 'POST') {
    const googleClientId = (env.GOOGLE_OAUTH_CLIENT_ID || '').trim();
    const googleClientSecret = (env.GOOGLE_OAUTH_CLIENT_SECRET || '').trim();
    if (!googleClientId) {
      return jsonResponse({ error: 'Google OAuth no está configurado en Alpha Cloud Gateway.' }, 503);
    }

    const body = await safeParseJsonBody(request);
    const refreshToken = typeof body.refreshToken === 'string' ? body.refreshToken.trim() : '';
    if (!refreshToken) {
      return jsonResponse({ error: 'Falta refreshToken en la petición.' }, 400);
    }

    const form = new URLSearchParams({
      client_id: googleClientId,
      grant_type: 'refresh_token',
      refresh_token: refreshToken
    });
    if (googleClientSecret) {
      form.set('client_secret', googleClientSecret);
    }

    const upstream = await fetch('https://oauth2.googleapis.com/token', {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: form.toString()
    });
    const tokenPayload = await safeParseJsonBody(upstream);
    return jsonResponse(tokenPayload, upstream.status);
  }

  // 5c. Memoria compartida entre PC y Móvil (/v1/memory, ligada al token de usuario en KV)
  if (pathname === '/v1/memory') {
    const deviceCheck = assertAuthorizedDevice(request, tokenCtx, planSpec, true);
    if (!deviceCheck.allowed && deviceCheck.response) {
      return deviceCheck.response;
    }

    if (!env.ALPHA_TOKENS_KV) {
      return jsonResponse({
        ok: true,
        kvConfigured: false,
        items: [],
        message: 'Conecta Cloudflare KV (ALPHA_TOKENS_KV) para sincronizar recuerdos entre PC y móvil.'
      });
    }

    const kvKey = memoryBucketKey(tokenCtx.usageKey);
    const readBucket = async (): Promise<SharedMemoryBucket> => {
      try {
        const raw = await env.ALPHA_TOKENS_KV!.get(kvKey);
        if (!raw) return { items: [], updatedAt: new Date().toISOString() };
        const parsed = JSON.parse(raw) as Partial<SharedMemoryBucket>;
        const items = Array.isArray(parsed.items)
          ? parsed.items.map(sanitizeSharedMemoryInput).filter((x): x is SharedMemoryRecord => x !== null)
          : [];
        return {
          items: items.slice(0, MAX_SHARED_MEMORIES),
          updatedAt: typeof parsed.updatedAt === 'string' ? parsed.updatedAt : new Date().toISOString()
        };
      } catch {
        return { items: [], updatedAt: new Date().toISOString() };
      }
    };

    if (request.method === 'GET') {
      const bucket = await readBucket();
      return jsonResponse({
        ok: true,
        kvConfigured: true,
        items: bucket.items,
        updatedAt: bucket.updatedAt
      });
    }

    if (request.method === 'POST') {
      const body = await safeParseJsonBody(request);
      const incomingRaw = Array.isArray(body.items) ? body.items : [body];
      const incoming = incomingRaw
        .map(sanitizeSharedMemoryInput)
        .filter((x): x is SharedMemoryRecord => x !== null);
      if (incoming.length === 0) {
        return jsonResponse({ error: 'Se requiere al menos un recuerdo con contenido válido.' }, 400);
      }

      const currentBucket = await readBucket();
      const merged = [...currentBucket.items];
      for (const item of incoming) {
        const normContent = item.content.toLowerCase();
        const existingIdx = merged.findIndex(
          (m) => m.id === item.id || m.content.toLowerCase() === normContent
        );
        if (existingIdx >= 0) {
          merged[existingIdx] = {
            ...merged[existingIdx],
            ...item,
            createdAt: merged[existingIdx].createdAt || item.createdAt,
            updatedAt: new Date().toISOString()
          };
        } else {
          merged.unshift(item);
        }
      }

      const trimmed = merged
        .sort((a, b) => Date.parse(b.updatedAt || b.createdAt) - Date.parse(a.updatedAt || a.createdAt))
        .slice(0, MAX_SHARED_MEMORIES);
      const updatedAt = new Date().toISOString();
      await env.ALPHA_TOKENS_KV.put(kvKey, JSON.stringify({ items: trimmed, updatedAt }));

      return jsonResponse({
        ok: true,
        kvConfigured: true,
        savedCount: incoming.length,
        items: trimmed,
        updatedAt
      });
    }

    if (request.method === 'DELETE') {
      const clearAll = url.searchParams.get('all') === 'true' || url.searchParams.get('all') === '1';
      if (clearAll) {
        await env.ALPHA_TOKENS_KV.delete(kvKey);
        return jsonResponse({ ok: true, cleared: true, items: [] });
      }
      const targetId = (url.searchParams.get('id') || '').trim();
      const body = !targetId ? await safeParseJsonBody(request) : {};
      const deleteAllFromBody = body.all === true;
      if (deleteAllFromBody) {
        await env.ALPHA_TOKENS_KV.delete(kvKey);
        return jsonResponse({ ok: true, cleared: true, items: [] });
      }
      const resolvedId = targetId || (typeof body.id === 'string' ? body.id.trim() : '');
      if (!resolvedId) {
        return jsonResponse({ error: 'Indica id del recuerdo o ?all=true para limpiar.' }, 400);
      }

      const currentBucket = await readBucket();
      const nextItems = currentBucket.items.filter((m) => m.id !== resolvedId);
      const updatedAt = new Date().toISOString();
      if (nextItems.length === 0) {
        await env.ALPHA_TOKENS_KV.delete(kvKey);
      } else {
        await env.ALPHA_TOKENS_KV.put(kvKey, JSON.stringify({ items: nextItems, updatedAt }));
      }
      return jsonResponse({
        ok: true,
        deletedId: resolvedId,
        items: nextItems,
        updatedAt
      });
    }

    return jsonResponse({ error: 'Método no soportado en /v1/memory.' }, 405);
  }

  // 5d. Puente Remoto en Vivo PC <-> Móvil (/v1/bridge/*, ligado al token del usuario en KV)
  if (pathname.startsWith('/v1/bridge/')) {
    const deviceCheck = assertAuthorizedDevice(request, tokenCtx, planSpec, true);
    if (!deviceCheck.allowed && deviceCheck.response) {
      return deviceCheck.response;
    }

    const usageKey = tokenCtx.usageKey;

    if (pathname === '/v1/bridge/ws-ticket' && request.method === 'POST') {
      const body = await safeParseJsonBody(request);
      const roleRaw = typeof body.role === 'string' ? body.role.trim().toLowerCase() : 'pc';
      const role: 'pc' | 'mobile' = roleRaw === 'mobile' ? 'mobile' : 'pc';
      const ticket = await createBridgeWsTicket(
        {
          u: usageKey,
          d: deviceCheck.deviceId || (role === 'pc' ? 'pc_desktop' : 'mobile'),
          r: role,
          p: tokenCtx.plan || 'pro',
          exp: Date.now() + 45_000
        },
        env
      );
      return jsonResponse({
        ok: true,
        ticket,
        wsSupported: Boolean(env.BRIDGE_DO),
        expiresInMs: 45_000
      });
    }

    if (pathname === '/v1/bridge/file' && request.method === 'POST') {
      if (!env.ALPHA_TOKENS_KV) {
        return jsonResponse({ ok: false, error: 'KV no disponible para transferir archivos.' }, 503);
      }
      const kv = env.ALPHA_TOKENS_KV;
      let decodedName = 'documento';
      try {
        const rawHdr = request.headers.get('X-File-Name') || 'documento';
        decodedName = decodeURIComponent(rawHdr).replace(/[\\/:*?"<>|\r\n]+/g, '_').trim().slice(0, 120) || 'documento';
      } catch {
        decodedName = 'documento';
      }
      if (BRIDGE_BLOCKED_FILE_EXT_RE.test(decodedName)) {
        return jsonResponse({ error: 'Tipo de archivo ejecutable bloqueado por seguridad.' }, 400);
      }

      const rawMime = request.headers.get('X-File-Mime') || request.headers.get('Content-Type') || 'application/octet-stream';
      const contentLenHeader = Number(request.headers.get('Content-Length') || '0');
      if (contentLenHeader > MAX_BRIDGE_FILE_BYTES + 1024) {
        return jsonResponse({ error: `Archivo demasiado grande (máx. ${Math.round(MAX_BRIDGE_FILE_BYTES / (1024 * 1024))} MB).` }, 413);
      }

      const fileBytes = await request.arrayBuffer();
      if (!fileBytes || fileBytes.byteLength === 0) {
        return jsonResponse({ error: 'El archivo recibido está vacío.' }, 400);
      }
      if (fileBytes.byteLength > MAX_BRIDGE_FILE_BYTES) {
        return jsonResponse({ error: `El archivo supera el límite seguro de ${Math.round(MAX_BRIDGE_FILE_BYTES / (1024 * 1024))} MB.` }, 413);
      }

      const mimeType = inferSafeBridgeMimeType(decodedName, rawMime);
      const fileId = `bf_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 8)}`;
      const meta = {
        fileId,
        fileName: decodedName,
        mimeType,
        sizeBytes: fileBytes.byteLength,
        createdAt: new Date().toISOString()
      };

      await kv.put(bridgeFileMetaKey(usageKey, fileId), JSON.stringify(meta), { expirationTtl: 900 });
      await kv.put(bridgeFileDataKey(usageKey, fileId), fileBytes, { expirationTtl: 900 });
      return jsonResponse({ ok: true, ...meta }, 201);
    }

    if (pathname.startsWith('/v1/bridge/file/') && request.method === 'GET') {
      if (!env.ALPHA_TOKENS_KV) {
        return jsonResponse({ ok: false, error: 'KV no disponible.' }, 503);
      }
      const fileId = pathname.slice('/v1/bridge/file/'.length).trim();
      if (!BRIDGE_SAFE_ID_RE.test(fileId)) {
        return jsonResponse({ error: 'Identificador de archivo inválido.' }, 400);
      }
      const kv = env.ALPHA_TOKENS_KV;
      const rawMeta = await kv.get(bridgeFileMetaKey(usageKey, fileId));
      const dataBuf = await (kv as KVNamespaceBinaryLike).get(bridgeFileDataKey(usageKey, fileId), 'arrayBuffer');
      if (!rawMeta || !dataBuf) {
        return jsonResponse({ error: 'El archivo expiró o ya fue entregado.' }, 404);
      }
      let meta: { fileName?: string; mimeType?: string; sizeBytes?: number } = {};
      try {
        meta = JSON.parse(rawMeta);
      } catch {}
      const fileName = String(meta.fileName || 'documento');
      const mimeType = String(meta.mimeType || 'application/octet-stream');
      const safeAscii = fileName.replace(/[^\x20-\x7E]/g, '_').replace(/["\\]/g, '_');
      return new Response(dataBuf, {
        status: 200,
        headers: corsHeaders({
          'Content-Type': mimeType,
          'Content-Disposition': `attachment; filename="${safeAscii}"; filename*=UTF-8''${encodeURIComponent(fileName)}`,
          'X-Alpha-File-Name': encodeURIComponent(fileName),
          'X-Alpha-File-Size': String(dataBuf.byteLength),
          'Cache-Control': 'no-store'
        })
      });
    }

    if (pathname.startsWith('/v1/bridge/file/') && request.method === 'DELETE') {
      if (!env.ALPHA_TOKENS_KV) {
        return jsonResponse({ ok: true, deleted: false });
      }
      const fileId = pathname.slice('/v1/bridge/file/'.length).trim();
      if (!BRIDGE_SAFE_ID_RE.test(fileId)) {
        return jsonResponse({ error: 'Identificador de archivo inválido.' }, 400);
      }
      const kv = env.ALPHA_TOKENS_KV;
      await Promise.allSettled([
        kv.delete(bridgeFileMetaKey(usageKey, fileId)),
        kv.delete(bridgeFileDataKey(usageKey, fileId))
      ]);
      return jsonResponse({ ok: true, deleted: true });
    }

    if (env.BRIDGE_DO) {
      const doId = env.BRIDGE_DO.idFromName(usageKey);
      const stub = env.BRIDGE_DO.get(doId);
      const fwdHeaders = new Headers(request.headers);
      fwdHeaders.set('X-Bridge-Usage-Key', usageKey);
      fwdHeaders.set('X-Bridge-Device-Id', deviceCheck.deviceId || 'unknown');
      return stub.fetch(new Request(request, { headers: fwdHeaders }));
    }

    if (pathname === '/v1/bridge/ws') {
      return jsonResponse({ error: 'WebSocket tiempo real requiere BRIDGE_DO.' }, 501);
    }

    if (!env.ALPHA_TOKENS_KV) {
      return jsonResponse({
        ok: false,
        kvConfigured: false,
        pcOnline: false,
        error: 'Conecta Cloudflare KV (ALPHA_TOKENS_KV) para habilitar el puente remoto PC <-> Móvil.'
      }, 503);
    }

    const kv = env.ALPHA_TOKENS_KV;

    if (pathname === '/v1/bridge/status' && request.method === 'GET') {
      let state: BridgePcStateRecord | null = null;
      try {
        const raw = await kv.get(bridgeStateKey(usageKey));
        if (raw) state = JSON.parse(raw) as BridgePcStateRecord;
      } catch {}
      return jsonResponse(buildBridgeStatusPayload(state, 0));
    }

    if (pathname === '/v1/bridge/heartbeat' && request.method === 'POST') {
      const body = await safeParseJsonBody(request);
      const nextState = buildBridgeStateFromBody(body, deviceCheck.deviceId);
      await kv.put(bridgeStateKey(usageKey), JSON.stringify(nextState), { expirationTtl: 1800 });
      return jsonResponse({ ok: true, pcOnline: nextState.pcOnline, updatedAt: nextState.updatedAt });
    }

    if (pathname === '/v1/bridge/poll' && request.method === 'GET') {
      const rawQueue = await kv.get(bridgeQueueKey(usageKey));
      if (!rawQueue) {
        return jsonResponse({ ok: true, commands: [] });
      }
      let queue: BridgeQueuedCommandItem[] = [];
      try {
        const parsed = JSON.parse(rawQueue);
        if (Array.isArray(parsed)) queue = parsed;
      } catch {}
      await kv.delete(bridgeQueueKey(usageKey));
      return jsonResponse({ ok: true, commands: queue });
    }

    if (pathname === '/v1/bridge/command' && request.method === 'POST') {
      const body = await safeParseJsonBody(request);
      const prompt = typeof body.prompt === 'string' ? body.prompt.trim().slice(0, 2000) : '';
      const kind = sanitizeBridgeCommandKind(body.kind);

      if (!prompt && kind !== 'screen_capture' && kind !== 'list_files' && kind !== 'list_windows' && kind !== 'fetch_file') {
        return jsonResponse({ error: 'Indica qué quieres consultar o hacer en tu PC.' }, 400);
      }

      let state: BridgePcStateRecord | null = null;
      try {
        const rawState = await kv.get(bridgeStateKey(usageKey));
        if (rawState) state = JSON.parse(rawState) as BridgePcStateRecord;
      } catch {}

      if (!isBridgePcOnline(state)) {
        return jsonResponse(
          {
            ok: false,
            pcOnline: false,
            error: 'Tu PC aparece desconectado ahora mismo. Abre Alpha en Windows para usar el control remoto.'
          },
          409
        );
      }
      if (state && state.remoteEnabled === false) {
        return jsonResponse(
          {
            ok: false,
            pcOnline: true,
            remoteEnabled: false,
            error: 'El acceso remoto desde el móvil está apagado en los Ajustes de Alpha en tu PC.'
          },
          403
        );
      }

      const nowIso = new Date().toISOString();
      const cmdId = `rpc_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 7)}`;
      const effectivePrompt =
        prompt ||
        (kind === 'screen_capture'
          ? 'Captura mi pantalla actual del PC y dime qué hay abierto.'
          : kind === 'list_windows'
            ? 'Lista qué ventanas y programas están abiertos ahora mismo en mi PC.'
            : kind === 'fetch_file'
              ? `Enviar archivo al móvil: ${typeof body.path === 'string' ? body.path : ''}`
              : 'Lista los archivos y carpetas principales del workspace de mi PC.');

      const cmdRecord: BridgeCommandRecord = {
        id: cmdId,
        sourceDeviceId: deviceCheck.deviceId || 'mobile',
        kind,
        prompt: effectivePrompt,
        ...(typeof body.path === 'string' && body.path.trim() ? { path: body.path.trim().slice(0, 1000) } : {}),
        status: 'queued',
        progressText: 'Enviando orden a tu PC...',
        createdAt: nowIso,
        updatedAt: nowIso
      };

      await kv.put(bridgeCmdKey(usageKey, cmdId), JSON.stringify(cmdRecord), { expirationTtl: 900 });

      let curQueue: unknown[] = [];
      try {
        const rawQ = await kv.get(bridgeQueueKey(usageKey));
        if (rawQ) {
          const parsedQ = JSON.parse(rawQ);
          if (Array.isArray(parsedQ)) curQueue = parsedQ;
        }
      } catch {}

      const nextQueue = [
        ...curQueue.slice(-9),
        {
          id: cmdId,
          kind,
          prompt: effectivePrompt,
          ...(cmdRecord.path ? { path: cmdRecord.path } : {}),
          sourceDeviceId: cmdRecord.sourceDeviceId,
          createdAt: nowIso
        }
      ];
      await kv.put(bridgeQueueKey(usageKey), JSON.stringify(nextQueue), { expirationTtl: 600 });

      return jsonResponse({ ok: true, command: cmdRecord }, 202);
    }

    if (pathname.startsWith('/v1/bridge/command/')) {
      const cmdId = pathname.slice('/v1/bridge/command/'.length).trim();
      if (!BRIDGE_SAFE_ID_RE.test(cmdId)) {
        return jsonResponse({ error: 'ID de comando remoto inválido.' }, 400);
      }

      const rawCmd = await kv.get(bridgeCmdKey(usageKey, cmdId));
      if (!rawCmd) {
        return jsonResponse({ error: 'Comando remoto no encontrado o expirado.' }, 404);
      }

      let cmdRecord: BridgeCommandRecord;
      try {
        cmdRecord = JSON.parse(rawCmd) as BridgeCommandRecord;
      } catch {
        return jsonResponse({ error: 'Registro de comando remoto corrupto.' }, 500);
      }

      if (request.method === 'GET') {
        return jsonResponse({ ok: true, command: cmdRecord });
      }

      if (request.method === 'POST') {
        const body = await safeParseJsonBody(request);
        const { updated } = applyBridgeCommandPatch(cmdRecord, body);
        await kv.put(bridgeCmdKey(usageKey, cmdId), JSON.stringify(updated), { expirationTtl: 900 });
        return jsonResponse({ ok: true, command: updated });
      }
    }

    if (pathname === '/v1/bridge/approval' && request.method === 'POST') {
      const body = await safeParseJsonBody(request);
      const commandId = typeof body.commandId === 'string' ? body.commandId.trim() : '';
      const approvalId = typeof body.approvalId === 'string' ? body.approvalId.trim() : '';
      const decisionRaw = typeof body.decision === 'string' ? body.decision.trim() : '';
      const decision: 'allow_once' | 'allow_session' | 'deny' =
        decisionRaw === 'allow_once' || decisionRaw === 'allow_session' ? decisionRaw : 'deny';

      if (!BRIDGE_SAFE_ID_RE.test(commandId) || !BRIDGE_SAFE_ID_RE.test(approvalId)) {
        return jsonResponse({ error: 'Identificadores de aprobación inválidos.' }, 400);
      }

      const nowIso = new Date().toISOString();
      await kv.put(
        bridgeApprovalKey(usageKey, approvalId),
        JSON.stringify({
          approvalId,
          commandId,
          decision,
          sourceDeviceId: deviceCheck.deviceId || 'mobile',
          decidedAt: nowIso
        }),
        { expirationTtl: 300 }
      );

      const rawCmd = await kv.get(bridgeCmdKey(usageKey, commandId));
      if (rawCmd) {
        try {
          const cur = JSON.parse(rawCmd) as BridgeCommandRecord;
          const next: BridgeCommandRecord = {
            ...cur,
            status: 'running',
            pendingApproval: null,
            approvalDecision: decision,
            progressText:
              decision === 'deny' ? 'Acción rechazada desde tu móvil...' : 'Autorizado desde tu móvil, ejecutando...',
            updatedAt: nowIso
          };
          await kv.put(bridgeCmdKey(usageKey, commandId), JSON.stringify(next), { expirationTtl: 900 });
        } catch {}
      }

      return jsonResponse({ ok: true, decision, approvalId });
    }

    if (pathname.startsWith('/v1/bridge/approval/') && request.method === 'GET') {
      const approvalId = pathname.slice('/v1/bridge/approval/'.length).trim();
      if (!BRIDGE_SAFE_ID_RE.test(approvalId)) {
        return jsonResponse({ error: 'ID de aprobación inválido.' }, 400);
      }
      const rawApr = await kv.get(bridgeApprovalKey(usageKey, approvalId));
      if (!rawApr) {
        return jsonResponse({ ok: true, resolved: false, decision: null });
      }
      try {
        const parsed = JSON.parse(rawApr) as { decision?: string };
        return jsonResponse({ ok: true, resolved: true, decision: parsed.decision || 'deny' });
      } catch {
        return jsonResponse({ ok: true, resolved: true, decision: 'deny' });
      }
    }

    return jsonResponse({ error: 'Ruta /v1/bridge no válida.' }, 404);
  }

  // 6. Proxy hacia Gemini API (/v1/gemini/<model>:<action>)
  if (request.method === 'POST' && pathname.startsWith('/v1/gemini/')) {
    const deviceCheck = assertAuthorizedDevice(request, tokenCtx, planSpec, true);
    if (!deviceCheck.allowed && deviceCheck.response) {
      return deviceCheck.response;
    }

    const target = pathname.slice('/v1/gemini/'.length);
    const match = /^([a-zA-Z0-9._-]+):(generateContent|streamGenerateContent)$/.exec(target);

    if (!match) {
      return jsonResponse({ error: 'Ruta o acción de modelo no válida.' }, 400);
    }

    const [, model, action] = match;
    if (!allowedModels.includes(model)) {
      return jsonResponse({ error: `Modelo "${model}" no permitido en este Gateway.` }, 403);
    }

    const contentLength = Number(request.headers.get('Content-Length') || '0');
    if (contentLength > MAX_PAYLOAD_BYTES) {
      return jsonResponse({ error: 'Payload demasiado grande para el Gateway.' }, 413);
    }

    let remainingTodayHeader = 'unlimited';
    let remainingImagesHeader = planSpec.unlimited ? 'unlimited' : String(planSpec.weeklyImageLimit ?? 10);

    if (!planSpec.unlimited) {
      if (isImageGenerationModel(model)) {
        const weeklyLimit = Math.max(1, Number(planSpec.weeklyImageLimit ?? 10));
        const imgQuota = await consumeWeeklyImageQuota(
          tokenCtx.usageKey,
          weeklyLimit,
          env.ALPHA_TOKENS_KV
        );
        if (!imgQuota.allowed) {
          return jsonResponse(
            {
              error: `Has alcanzado tu límite semanal de imágenes para el plan ${planSpec.displayName} (${weeklyLimit} imágenes/semana).`,
              planName: planSpec.displayName,
              weeklyImageLimit: weeklyLimit,
              imagesRemainingThisWeek: 0,
              week: imgQuota.week
            },
            429
          );
        }
        remainingImagesHeader = String(imgQuota.remaining);
      } else if (effectiveLimit !== null) {
        const quota = await consumeDailyQuotaPersistent(
          tokenCtx.usageKey,
          effectiveLimit,
          env.ALPHA_TOKENS_KV
        );
        if (!quota.allowed) {
          return jsonResponse({ error: 'Límite diario de peticiones alcanzado para este token.' }, 429);
        }
        remainingTodayHeader = String(quota.remaining);
      }
    }

    const isSse = action === 'streamGenerateContent' && url.searchParams.get('alt') === 'sse';
    const altParam = isSse ? '&alt=sse' : '';
    const buildUpstreamUrl = (targetModel: string) =>
      `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(targetModel)}:${action}?key=${encodeURIComponent(env.GEMINI_API_KEY)}${altParam}`;

    const bodyText = await request.text();
    const geminiCandidates = resolveGatewayGeminiFallbackModels(model, allowedModels);
    let upstream: Response | null = null;
    let servedProvider = 'google';
    let servedModel = model;

    for (let idx = 0; idx < geminiCandidates.length; idx++) {
      const candidateModel = geminiCandidates[idx];
      const candidateRes = await fetch(buildUpstreamUrl(candidateModel), {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json'
        },
        body: bodyText
      });

      upstream = candidateRes;
      servedModel = candidateModel;

      const shouldRotate =
        candidateRes.status === 404 ||
        candidateRes.status === 429 ||
        candidateRes.status >= 500;

      if (!shouldRotate || idx === geminiCandidates.length - 1) {
        if (!candidateRes.ok && shouldRotate && !isImageGenerationModel(model) && !/tts/i.test(model)) {
          try { await candidateRes.body?.cancel?.(); } catch {}
          const fallbackRes = await tryGatewayOpenAICompatFallback({
            env,
            bodyText,
            action: action as 'generateContent' | 'streamGenerateContent',
            isSse
          });
          if (fallbackRes) {
            upstream = fallbackRes.response;
            servedProvider = fallbackRes.provider;
            servedModel = fallbackRes.model;
          }
        }
        break;
      }

      try {
        await candidateRes.body?.cancel?.();
      } catch {}
    }

    if (!upstream) {
      return jsonResponse({ error: 'No se pudo obtener respuesta de ningún proveedor configurado.' }, 502);
    }

    const responseHeaders = corsHeaders({
      'Content-Type': upstream.headers.get('Content-Type') || 'application/json; charset=utf-8',
      'X-Alpha-Plan': planSpec.displayName,
      'X-Alpha-Remaining-Today': remainingTodayHeader,
      'X-Alpha-Images-Remaining': remainingImagesHeader,
      'X-Alpha-Served-Provider': servedProvider,
      'X-Alpha-Served-Model': servedModel,
      'Cache-Control': 'no-store'
    });

    return new Response(upstream.body, {
      status: upstream.status,
      headers: responseHeaders
    });
  }

  // 6b. Transcripción STT de alta precisión (/v1/stt/transcribe: Groq Whisper Large v3 Turbo -> Gemini Audio)
  if (request.method === 'POST' && pathname === '/v1/stt/transcribe') {
    const deviceCheck = assertAuthorizedDevice(request, tokenCtx, planSpec, true);
    if (!deviceCheck.allowed && deviceCheck.response) {
      return deviceCheck.response;
    }

    const contentLength = Number(request.headers.get('Content-Length') || '0');
    if (contentLength > MAX_PAYLOAD_BYTES) {
      return jsonResponse({ error: 'Audio demasiado grande para el Gateway.' }, 413);
    }

    const body = await safeParseJsonBody(request);
    const rawBase64 = typeof body.audioBase64 === 'string' ? body.audioBase64.trim() : '';
    if (!rawBase64) {
      return jsonResponse({ error: 'Falta audioBase64 para transcribir.' }, 400);
    }
    const cleanBase64 = rawBase64.includes('base64,') ? rawBase64.split('base64,').pop()!.trim() : rawBase64;
    if (cleanBase64.length > MAX_PAYLOAD_BYTES) {
      return jsonResponse({ error: 'Audio codificado excede el tamaño máximo permitido.' }, 413);
    }

    let remainingTodayHeader = 'unlimited';
    if (!planSpec.unlimited && effectiveLimit !== null) {
      const quota = await consumeDailyQuotaPersistent(
        tokenCtx.usageKey,
        effectiveLimit,
        env.ALPHA_TOKENS_KV
      );
      if (!quota.allowed) {
        return jsonResponse({ error: 'Límite diario de peticiones alcanzado para este token.' }, 429);
      }
      remainingTodayHeader = String(quota.remaining);
    }

    const mimeType =
      typeof body.mimeType === 'string' && body.mimeType.trim()
        ? body.mimeType.split(';')[0].trim().toLowerCase()
        : 'audio/webm';
    const language = typeof body.language === 'string' && body.language.trim() ? body.language.trim() : 'es-ES';
    const langCode = language.slice(0, 2).toLowerCase() || 'es';
    const promptHint = typeof body.prompt === 'string' ? body.prompt.trim().slice(0, 520) : '';
    const isolatePrimary = body.isolatePrimarySpeaker === true;
    const ext = mimeType.includes('wav')
      ? 'wav'
      : mimeType.includes('mp4') || mimeType.includes('m4a')
        ? 'm4a'
        : mimeType.includes('ogg')
          ? 'ogg'
          : mimeType.includes('mpeg') || mimeType.includes('mp3')
            ? 'mp3'
            : 'webm';
    const startedAtMs = Date.now();

    // 1) Groq Whisper Large v3 Turbo (rápido y preciso)
    if (env.GROQ_API_KEY && env.GROQ_API_KEY.trim()) {
      let audioBytes: Uint8Array;
      try {
        const binaryStr = atob(cleanBase64);
        audioBytes = new Uint8Array(binaryStr.length);
        for (let i = 0; i < binaryStr.length; i++) {
          audioBytes[i] = binaryStr.charCodeAt(i);
        }
      } catch {
        return jsonResponse({ error: 'audioBase64 inválido.' }, 400);
      }
      const arrayBuf = audioBytes.buffer.slice(
        audioBytes.byteOffset,
        audioBytes.byteOffset + audioBytes.byteLength
      ) as ArrayBuffer;
      for (const sttModel of ['whisper-large-v3-turbo', 'whisper-large-v3']) {
        const form = new FormData();
        form.append('file', new Blob([arrayBuf], { type: mimeType }), `audio.${ext}`);
        form.append('model', sttModel);
        form.append('language', langCode);
        form.append('temperature', '0');
        form.append('response_format', 'verbose_json');
        if (promptHint) {
          form.append('prompt', promptHint);
        }

        const groqRes = await fetch('https://api.groq.com/openai/v1/audio/transcriptions', {
          method: 'POST',
          headers: { Authorization: `Bearer ${env.GROQ_API_KEY.trim()}` },
          body: form
        });

        if (groqRes.ok) {
          const data = (await groqRes.json()) as {
            text?: string;
            segments?: Array<{ no_speech_prob?: number; text?: string }>;
          };
          const transcript = String(data?.text || '').trim();
          return jsonResponse(
            {
              ok: true,
              transcript,
              segments: Array.isArray(data?.segments) ? data.segments : undefined,
              provider: 'groq_whisper',
              model: sttModel,
              latencyMs: Date.now() - startedAtMs
            },
            200,
            {
              'X-Alpha-Plan': planSpec.displayName,
              'X-Alpha-Remaining-Today': remainingTodayHeader,
              'X-Alpha-Served-Provider': 'groq_whisper',
              'X-Alpha-Served-Model': sttModel
            }
          );
        }

        const errStatus = groqRes.status;
        try {
          await groqRes.body?.cancel?.();
        } catch {}
        if (errStatus === 429 || errStatus === 401 || errStatus === 403) {
          break;
        }
      }
    }

    // 2) Respaldo automático en Gemini Audio si Groq alcanzó límite o no está disponible
    if (env.GEMINI_API_KEY && env.GEMINI_API_KEY.trim()) {
      const langLabel = langCode === 'en' ? 'inglés' : 'español';
      const glossarySuffix = promptHint ? ` Glosario probable: ${promptHint}.` : '';
      const geminiPrompt = isolatePrimary
        ? `Transcribe exactamente el mensaje principal de voz en ${langLabel}. Ignora murmullos o voces secundarias de fondo. Devuelve únicamente el texto transcrito sin comentarios ni comillas.${glossarySuffix}`
        : `Transcribe exactamente el audio a texto en ${langLabel}. Devuelve únicamente el texto transcrito sin comentarios ni comillas.${glossarySuffix}`;

      const gRes = await fetch(
        `https://generativelanguage.googleapis.com/v1beta/models/gemini-2.5-flash:generateContent?key=${encodeURIComponent(env.GEMINI_API_KEY.trim())}`,
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            contents: [
              {
                role: 'user',
                parts: [
                  { text: geminiPrompt },
                  { inlineData: { mimeType, data: cleanBase64 } }
                ]
              }
            ]
          })
        }
      );

      if (gRes.ok) {
        const gJson = (await gRes.json()) as {
          candidates?: Array<{ content?: { parts?: Array<{ text?: string }> } }>;
        };
        const transcript = String(gJson?.candidates?.[0]?.content?.parts?.[0]?.text || '').trim();
        return jsonResponse(
          {
            ok: true,
            transcript,
            provider: 'google_ai_studio',
            model: 'gemini-2.5-flash',
            latencyMs: Date.now() - startedAtMs
          },
          200,
          {
            'X-Alpha-Plan': planSpec.displayName,
            'X-Alpha-Remaining-Today': remainingTodayHeader,
            'X-Alpha-Served-Provider': 'google_ai_studio',
            'X-Alpha-Served-Model': 'gemini-2.5-flash'
          }
        );
      }
      try {
        await gRes.body?.cancel?.();
      } catch {}
    }

    return jsonResponse({ error: 'No se pudo transcribir el audio en ningún proveedor de voz cloud.' }, 502);
  }

  return jsonResponse({ error: 'Endpoint no encontrado en Alpha Cloud Gateway.' }, 404);
}

export class BridgeRelayDO {
  private state: DurableObjectStateLike;
  private loaded = false;
  private cachedState: BridgePcStateRecord | null = null;
  private queue: BridgeQueuedCommandItem[] = [];
  private commands = new Map<string, BridgeCommandRecord>();
  private approvals = new Map<string, { approvalId: string; commandId: string; decision: string; decidedAt: string }>();

  constructor(state: DurableObjectStateLike) {
    this.state = state;
  }

  private async ensureLoaded(): Promise<void> {
    if (this.loaded) return;
    try {
      const savedState = await this.state.storage.get<BridgePcStateRecord>('state');
      if (savedState) this.cachedState = savedState;
    } catch {}
    try {
      const savedQ = await this.state.storage.get<BridgeQueuedCommandItem[]>('queue');
      if (Array.isArray(savedQ)) this.queue = savedQ;
    } catch {}
    try {
      const cmdEntries = await this.state.storage.list<BridgeCommandRecord>({ prefix: 'cmd:', limit: 40 });
      for (const [k, v] of cmdEntries.entries()) {
        const id = k.slice('cmd:'.length);
        if (id && v) this.commands.set(id, v);
      }
    } catch {}
    try {
      const aprEntries = await this.state.storage.list<{
        approvalId: string;
        commandId: string;
        decision: string;
        decidedAt: string;
      }>({ prefix: 'apr:', limit: 40 });
      for (const [k, v] of aprEntries.entries()) {
        const id = k.slice('apr:'.length);
        if (id && v) this.approvals.set(id, v);
      }
    } catch {}
    this.loaded = true;
  }

  private broadcastRole(role: 'pc' | 'mobile', payload: unknown, skipWs?: WebSocket): number {
    const serialized = JSON.stringify(payload);
    let sent = 0;
    for (const sock of this.state.getWebSockets(role)) {
      if (sock === skipWs) continue;
      try {
        sock.send(serialized);
        sent += 1;
      } catch {}
    }
    return sent;
  }

  private buildStatus(): Record<string, unknown> {
    return buildBridgeStatusPayload(this.cachedState, this.state.getWebSockets('pc').length);
  }

  private async saveState(nextState: BridgePcStateRecord): Promise<void> {
    this.cachedState = nextState;
    await this.state.storage.put('state', nextState);
    this.broadcastRole('mobile', { type: 'bridge_status', status: this.buildStatus() });
  }

  private async pruneCommands(): Promise<void> {
    if (this.commands.size <= 30) return;
    const sorted = Array.from(this.commands.entries()).sort((a, b) =>
      String(a[1].updatedAt || '').localeCompare(String(b[1].updatedAt || ''))
    );
    while (sorted.length > 30) {
      const oldest = sorted.shift();
      if (!oldest) break;
      this.commands.delete(oldest[0]);
      await this.state.storage.delete(`cmd:${oldest[0]}`);
    }
  }

  private async enqueueCommand(
    body: Record<string, unknown>,
    sourceDeviceId: string
  ): Promise<{ ok: true; command: BridgeCommandRecord } | { ok: false; status: number; body: Record<string, unknown> }> {
    const prompt = typeof body.prompt === 'string' ? body.prompt.trim().slice(0, 2000) : '';
    const kind = sanitizeBridgeCommandKind(body.kind);
    if (!prompt && kind !== 'screen_capture' && kind !== 'list_files' && kind !== 'list_windows' && kind !== 'fetch_file') {
      return { ok: false, status: 400, body: { error: 'Indica qué quieres consultar o hacer en tu PC.' } };
    }

    const pcConnectedCount = this.state.getWebSockets('pc').length;
    const pcOnline = pcConnectedCount > 0 ? this.cachedState?.pcOnline !== false : isBridgePcOnline(this.cachedState);
    if (!pcOnline) {
      return {
        ok: false,
        status: 409,
        body: {
          ok: false,
          pcOnline: false,
          error: 'Tu PC aparece desconectado ahora mismo. Abre Alpha en Windows para usar el control remoto.'
        }
      };
    }
    if (this.cachedState && this.cachedState.remoteEnabled === false) {
      return {
        ok: false,
        status: 403,
        body: {
          ok: false,
          pcOnline: true,
          remoteEnabled: false,
          error: 'El acceso remoto desde el móvil está apagado en los Ajustes de Alpha en tu PC.'
        }
      };
    }

    const nowIso = new Date().toISOString();
    const cmdId = `rpc_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 7)}`;
    const effectivePrompt =
      prompt ||
      (kind === 'screen_capture'
        ? 'Captura mi pantalla actual del PC y dime qué hay abierto.'
        : kind === 'list_windows'
          ? 'Lista qué ventanas y programas están abiertos ahora mismo en mi PC.'
          : kind === 'fetch_file'
            ? `Enviar archivo al móvil: ${typeof body.path === 'string' ? body.path : ''}`
            : 'Lista los archivos y carpetas principales del workspace de mi PC.');

    const cmdRecord: BridgeCommandRecord = {
      id: cmdId,
      sourceDeviceId: sourceDeviceId || 'mobile',
      kind,
      prompt: effectivePrompt,
      ...(typeof body.path === 'string' && body.path.trim() ? { path: body.path.trim().slice(0, 1000) } : {}),
      status: 'queued',
      progressText: 'Enviando orden a tu PC...',
      createdAt: nowIso,
      updatedAt: nowIso
    };

    this.commands.set(cmdId, cmdRecord);
    await this.state.storage.put(`cmd:${cmdId}`, cmdRecord);
    await this.pruneCommands();

    const queueItem: BridgeQueuedCommandItem = {
      id: cmdId,
      kind,
      prompt: effectivePrompt,
      ...(cmdRecord.path ? { path: cmdRecord.path } : {}),
      sourceDeviceId: cmdRecord.sourceDeviceId,
      createdAt: nowIso
    };

    let deliveredViaWs = false;
    const pcSockets = this.state.getWebSockets('pc');
    if (pcSockets.length > 0) {
      const targetSock = pcSockets[pcSockets.length - 1];
      try {
        targetSock.send(JSON.stringify({ type: 'bridge_commands', commands: [queueItem] }));
        deliveredViaWs = true;
      } catch {}
    }

    if (!deliveredViaWs) {
      this.queue = [...this.queue.slice(-9), queueItem];
      await this.state.storage.put('queue', this.queue);
    }

    this.broadcastRole('mobile', { type: 'command_update', command: cmdRecord });
    return { ok: true, command: cmdRecord };
  }

  private async updateCommand(
    cmdId: string,
    body: Record<string, unknown>,
    streamingOnly = false
  ): Promise<BridgeCommandRecord | null> {
    const existing = this.commands.get(cmdId);
    if (!existing) return null;
    const { updated, statusChanged } = applyBridgeCommandPatch(existing, body);
    this.commands.set(cmdId, updated);
    if (!streamingOnly || statusChanged) {
      await this.state.storage.put(`cmd:${cmdId}`, updated);
    }
    this.broadcastRole('mobile', { type: 'command_update', command: updated });
    return updated;
  }

  private async resolveApproval(
    body: Record<string, unknown>,
    sourceDeviceId: string
  ): Promise<{ ok: true; approvalId: string; decision: 'allow_once' | 'allow_session' | 'deny' } | { ok: false; status: number; body: Record<string, unknown> }> {
    const commandId = typeof body.commandId === 'string' ? body.commandId.trim() : '';
    const approvalId = typeof body.approvalId === 'string' ? body.approvalId.trim() : '';
    const decisionRaw = typeof body.decision === 'string' ? body.decision.trim() : '';
    const decision: 'allow_once' | 'allow_session' | 'deny' =
      decisionRaw === 'allow_once' || decisionRaw === 'allow_session' ? decisionRaw : 'deny';

    if (!BRIDGE_SAFE_ID_RE.test(commandId) || !BRIDGE_SAFE_ID_RE.test(approvalId)) {
      return { ok: false, status: 400, body: { error: 'Identificadores de aprobación inválidos.' } };
    }

    const nowIso = new Date().toISOString();
    const resolution = { approvalId, commandId, decision, decidedAt: nowIso };
    this.approvals.set(approvalId, resolution);
    await this.state.storage.put(`apr:${approvalId}`, resolution);

    const existingCmd = this.commands.get(commandId);
    if (existingCmd) {
      const nextCmd: BridgeCommandRecord = {
        ...existingCmd,
        status: 'running',
        pendingApproval: null,
        approvalDecision: decision,
        progressText:
          decision === 'deny' ? 'Acción rechazada desde tu móvil...' : 'Autorizado desde tu móvil, ejecutando...',
        updatedAt: nowIso
      };
      this.commands.set(commandId, nextCmd);
      await this.state.storage.put(`cmd:${commandId}`, nextCmd);
      this.broadcastRole('mobile', { type: 'command_update', command: nextCmd });
    }

    this.broadcastRole('pc', { type: 'bridge_approval', commandId, approvalId, decision, sourceDeviceId });
    return { ok: true, approvalId, decision };
  }

  async fetch(request: Request): Promise<Response> {
    await this.ensureLoaded();
    const url = new URL(request.url);
    const pathname = url.pathname;
    const deviceId = (request.headers.get('X-Bridge-Device-Id') || '').trim().slice(0, 64);

    if (pathname === '/v1/bridge/ws') {
      if ((request.headers.get('Upgrade') || '').toLowerCase() !== 'websocket') {
        return jsonResponse({ error: 'Se esperaba Upgrade: websocket.' }, 426);
      }
      const roleHeader = (request.headers.get('X-Bridge-Role') || '').trim().toLowerCase();
      const roleParam = (url.searchParams.get('role') || roleHeader || 'pc').trim().toLowerCase();
      const role: 'pc' | 'mobile' = roleParam === 'mobile' ? 'mobile' : 'pc';
      const commandIdFilter = (url.searchParams.get('commandId') || '').trim();

      const PairCtor = (globalThis as unknown as {
        WebSocketPair: new () => { 0: WebSocket; 1: WebSocket };
      }).WebSocketPair;
      const pair = new PairCtor();
      const client = pair[0];
      const server = pair[1];
      this.state.acceptWebSocket(server, [role]);
      try {
        (server as unknown as { serializeAttachment?: (v: unknown) => void }).serializeAttachment?.({
          role,
          deviceId,
          commandId: commandIdFilter
        });
      } catch {}

      if (role === 'pc') {
        if (this.cachedState && !this.cachedState.pcOnline) {
          await this.saveState({
            ...this.cachedState,
            pcOnline: true,
            lastHeartbeatAt: new Date().toISOString(),
            updatedAt: new Date().toISOString()
          });
        } else {
          this.broadcastRole('mobile', { type: 'bridge_status', status: this.buildStatus() });
        }
        if (this.queue.length > 0) {
          const pending = [...this.queue];
          this.queue = [];
          await this.state.storage.put('queue', []);
          try {
            server.send(JSON.stringify({ type: 'bridge_commands', commands: pending }));
          } catch {}
        }
      } else {
        try {
          server.send(JSON.stringify({ type: 'bridge_status', status: this.buildStatus() }));
          if (commandIdFilter && this.commands.has(commandIdFilter)) {
            server.send(
              JSON.stringify({ type: 'command_update', command: this.commands.get(commandIdFilter) })
            );
          }
        } catch {}
      }

      return new Response(null, { status: 101, webSocket: client } as ResponseInit);
    }

    if (pathname === '/v1/bridge/status' && request.method === 'GET') {
      return jsonResponse(this.buildStatus());
    }

    if (pathname === '/v1/bridge/heartbeat' && request.method === 'POST') {
      const body = await safeParseJsonBody(request);
      const nextState = buildBridgeStateFromBody(body, deviceId);
      await this.saveState(nextState);
      return jsonResponse({ ok: true, pcOnline: nextState.pcOnline, updatedAt: nextState.updatedAt });
    }

    if (pathname === '/v1/bridge/poll' && request.method === 'GET') {
      if (this.queue.length === 0) {
        return jsonResponse({ ok: true, commands: [] });
      }
      const pending = [...this.queue];
      this.queue = [];
      await this.state.storage.put('queue', []);
      return jsonResponse({ ok: true, commands: pending });
    }

    if (pathname === '/v1/bridge/command' && request.method === 'POST') {
      const body = await safeParseJsonBody(request);
      const res = await this.enqueueCommand(body, deviceId);
      if (!res.ok) return jsonResponse(res.body, res.status);
      return jsonResponse({ ok: true, command: res.command }, 202);
    }

    if (pathname.startsWith('/v1/bridge/command/')) {
      const cmdId = pathname.slice('/v1/bridge/command/'.length).trim();
      if (!BRIDGE_SAFE_ID_RE.test(cmdId)) {
        return jsonResponse({ error: 'ID de comando remoto inválido.' }, 400);
      }
      if (!this.commands.has(cmdId)) {
        return jsonResponse({ error: 'Comando remoto no encontrado o expirado.' }, 404);
      }
      if (request.method === 'GET') {
        return jsonResponse({ ok: true, command: this.commands.get(cmdId) });
      }
      if (request.method === 'POST') {
        const body = await safeParseJsonBody(request);
        const streamingOnly = Boolean(body.partialText) && (!body.status || body.status === 'running');
        const updated = await this.updateCommand(cmdId, body, streamingOnly);
        return jsonResponse({ ok: true, command: updated });
      }
    }

    if (pathname === '/v1/bridge/approval' && request.method === 'POST') {
      const body = await safeParseJsonBody(request);
      const res = await this.resolveApproval(body, deviceId);
      if (!res.ok) return jsonResponse(res.body, res.status);
      return jsonResponse({ ok: true, decision: res.decision, approvalId: res.approvalId });
    }

    if (pathname.startsWith('/v1/bridge/approval/') && request.method === 'GET') {
      const approvalId = pathname.slice('/v1/bridge/approval/'.length).trim();
      if (!BRIDGE_SAFE_ID_RE.test(approvalId)) {
        return jsonResponse({ error: 'ID de aprobación inválido.' }, 400);
      }
      const res = this.approvals.get(approvalId);
      if (!res) {
        return jsonResponse({ ok: true, resolved: false, decision: null });
      }
      return jsonResponse({ ok: true, resolved: true, decision: res.decision || 'deny' });
    }

    return jsonResponse({ error: 'Ruta /v1/bridge no válida.' }, 404);
  }

  async webSocketMessage(ws: WebSocket, rawMessage: string | ArrayBuffer): Promise<void> {
    await this.ensureLoaded();
    const text = typeof rawMessage === 'string' ? rawMessage : new TextDecoder().decode(rawMessage);
    let msg: Record<string, unknown>;
    try {
      msg = JSON.parse(text) as Record<string, unknown>;
    } catch {
      return;
    }

    let att: { role?: string; deviceId?: string } = {};
    try {
      att = ((ws as unknown as { deserializeAttachment?: () => unknown }).deserializeAttachment?.() || {}) as {
        role?: string;
        deviceId?: string;
      };
    } catch {}
    const role = att.role === 'mobile' ? 'mobile' : 'pc';
    const deviceId = String(att.deviceId || role);
    const type = String(msg.type || '');

    if (type === 'ping') {
      try {
        ws.send(JSON.stringify({ type: 'pong', ts: Date.now() }));
      } catch {}
      return;
    }

    if (type === 'heartbeat' && role === 'pc') {
      const payload = (msg.payload && typeof msg.payload === 'object' ? msg.payload : msg) as Record<string, unknown>;
      await this.saveState(buildBridgeStateFromBody(payload, deviceId));
      return;
    }

    if (type === 'command_update' && role === 'pc') {
      const cmdId = typeof msg.commandId === 'string' ? msg.commandId.trim() : '';
      if (!BRIDGE_SAFE_ID_RE.test(cmdId)) return;
      const streamingOnly = Boolean(msg.streaming) || (Boolean(msg.partialText) && (!msg.status || msg.status === 'running'));
      await this.updateCommand(cmdId, msg, streamingOnly);
      return;
    }

    if (type === 'create_command' && role === 'mobile') {
      const res = await this.enqueueCommand(msg, deviceId);
      try {
        ws.send(
          res.ok
            ? JSON.stringify({ type: 'command_update', command: res.command })
            : JSON.stringify({ type: 'bridge_error', status: res.status, ...res.body })
        );
      } catch {}
      return;
    }

    if (type === 'approval' && role === 'mobile') {
      const res = await this.resolveApproval(msg, deviceId);
      if (!res.ok) {
        try {
          ws.send(JSON.stringify({ type: 'bridge_error', status: res.status, ...res.body }));
        } catch {}
      }
    }
  }

  async webSocketClose(ws: WebSocket, code: number, reason: string): Promise<void> {
    await this.ensureLoaded();
    let att: { role?: string } = {};
    try {
      att = ((ws as unknown as { deserializeAttachment?: () => unknown }).deserializeAttachment?.() || {}) as {
        role?: string;
      };
    } catch {}
    if (att.role === 'pc') {
      const remaining = this.state.getWebSockets('pc').filter((s) => s !== ws);
      if (remaining.length === 0 && (code === 1000 || reason === 'client_stop') && this.cachedState) {
        await this.saveState({
          ...this.cachedState,
          pcOnline: false,
          updatedAt: new Date().toISOString()
        });
      }
    }
  }

  async webSocketError(ws: WebSocket): Promise<void> {
    await this.webSocketClose(ws, 1006, 'error');
  }
}

const worker = {
  async fetch(request: Request, env: GatewayEnv): Promise<Response> {
    return handleGatewayRequest(request, env);
  }
};

export default worker;
