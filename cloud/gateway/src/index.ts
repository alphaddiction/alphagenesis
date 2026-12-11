/**
 * Alpha Cloud Gateway (Cloudflare Workers)
 *
 * Proxy ligero con coste 0 € que:
 * - Protege tu GEMINI_API_KEY en la nube.
 * - Valida tokens emitidos por Alpha Administrator (KV + HMAC-SHA256 + lista estática heredada).
 * - Expone endpoints privados `/v1/admin/*` protegidos con `ALPHA_ADMIN_SECRET`.
 * - Valida activaciones únicas `/v1/activation/redeem` sin depender de tokens locales (Dev).
 */

export interface KVNamespaceListResult {
  keys: Array<{ name: string; expiration?: number; metadata?: unknown }>;
  list_complete: boolean;
  cursor?: string;
}

export interface KVNamespaceLike {
  get(key: string, type?: 'text'): Promise<string | null>;
  put(key: string, value: string, options?: { expirationTtl?: number }): Promise<void>;
  delete(key: string): Promise<void>;
  list(options?: { prefix?: string; limit?: number; cursor?: string }): Promise<KVNamespaceListResult>;
}

export interface GatewayEnv {
  GEMINI_API_KEY: string;
  ALPHA_GATEWAY_TOKENS?: string;
  ALPHA_GATEWAY_TOKEN?: string;
  ALPHA_ADMIN_SECRET?: string;
  GOOGLE_OAUTH_CLIENT_ID?: string;
  GOOGLE_OAUTH_CLIENT_SECRET?: string;
  ALLOWED_MODELS?: string;
  DAILY_LIMIT_PER_TOKEN?: string;
  ALPHA_TOKENS_KV?: KVNamespaceLike;
}

export type TokenPlan = 'free' | 'pro' | 'enterprise';
export type TokenRole = 'user' | 'admin';

export interface CloudTokenActivationInfo {
  username: string;
  email: string;
  deviceId: string;
  activatedAt: string;
}

export interface StoredCloudTokenRecord {
  tokenId: string;
  tokenHash: string;
  tokenPrefix: string;
  plan: TokenPlan;
  role: TokenRole;
  dailyLimit: number;
  singleUseActivation: boolean;
  activatedBy?: CloudTokenActivationInfo;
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
  'gemini-2.5-flash-preview-tts',
  'gemini-2.0-flash-exp',
  'gemini-1.5-flash',
  'gemini-1.5-pro'
];

const DEFAULT_DAILY_LIMIT = 250;
const MAX_PAYLOAD_BYTES = 8 * 1024 * 1024;
const TOKEN_CHARSET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';

const tokenDailyUsage = new Map<string, { day: string; count: number }>();

function corsHeaders(extra: Record<string, string> = {}): Record<string, string> {
  return {
    'Access-Control-Allow-Origin': '*',
    'Access-Control-Allow-Methods': 'GET, POST, OPTIONS',
    'Access-Control-Allow-Headers': 'Content-Type, Authorization, X-Alpha-Token, X-Alpha-Admin',
    ...extra
  };
}

function jsonResponse(payload: unknown, status = 200): Response {
  return new Response(JSON.stringify(payload), {
    status,
    headers: corsHeaders({ 'Content-Type': 'application/json; charset=utf-8' })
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
      authConfigured: staticTokens.length > 0 || adminConfigured || kvConfigured,
      adminConfigured,
      kvConfigured,
      googleOAuthConfigured: Boolean(env.GOOGLE_OAUTH_CLIENT_ID && env.GOOGLE_OAUTH_CLIENT_ID.trim()),
      allowedModels
    });
  }

  // 2. Rutas privadas de Alpha Administrator (/v1/admin/*)
  if (pathname.startsWith('/v1/admin/')) {
    const adminError = checkAdminAuth(request, env);
    if (adminError) return adminError;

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
        tokens: records.map((r) => ({
          tokenId: r.tokenId,
          tokenPrefix: r.tokenPrefix,
          plan: r.plan,
          role: r.role,
          dailyLimit: r.dailyLimit,
          singleUseActivation: r.singleUseActivation,
          activatedBy: r.activatedBy || null,
          note: r.note || '',
          createdAt: r.createdAt,
          revoked: r.revoked,
          revokedAt: r.revokedAt || null
        }))
      });
    }

    if (request.method === 'POST' && pathname === '/v1/admin/tokens') {
      const body = await safeParseJsonBody(request);
      const plan = sanitizePlan(body.plan);
      const role = sanitizeRole(body.role);
      const tokenDailyLimit = Math.max(1, Number(body.dailyLimit || dailyLimit) || dailyLimit);
      const singleUseActivation = body.singleUseActivation !== false;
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
          singleUseActivation,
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
      const reports: StoredErrorTelemetryRecord[] = [];
      for (const entry of listed.keys) {
        const raw = await env.ALPHA_TOKENS_KV.get(entry.name);
        if (!raw) continue;
        try {
          reports.push(JSON.parse(raw) as StoredErrorTelemetryRecord);
        } catch {}
      }
      reports.sort((a, b) => Date.parse(b.receivedAt || b.timestamp) - Date.parse(a.receivedAt || a.timestamp));

      return jsonResponse({
        ok: true,
        kvConfigured: true,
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

  // 3. Autenticación obligatoria por token de usuario
  const clientToken = extractRequestToken(request);
  const tokenCtx = await resolveTokenContext(clientToken, env, dailyLimit);
  if (!tokenCtx.valid || !tokenCtx.usageKey) {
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

    const record: StoredErrorTelemetryRecord = {
      id: reportId,
      receivedAt: nowIso,
      timestamp: typeof body.timestamp === 'string' ? body.timestamp.slice(0, 40) : nowIso,
      tokenId: tokenCtx.kvRecord?.tokenId || tokenCtx.usageKey || 'static',
      tokenPrefix: clientToken ? `${clientToken.slice(0, 10)}...` : 'ALPHA-***',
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
      arch: typeof body.arch === 'string' ? body.arch.slice(0, 24) : 'unknown'
    };

    const kvKey = `err:${Date.now()}:${reportId}`;
    await env.ALPHA_TOKENS_KV.put(kvKey, JSON.stringify(record), {
      expirationTtl: 14 * 24 * 60 * 60
    });

    return jsonResponse({ ok: true, stored: true, id: reportId });
  }

  const effectiveLimit = tokenCtx.dailyLimit || dailyLimit;

  // 4. Verificación rápida de token para botón "Probar Conexión"
  if (request.method === 'GET' && pathname === '/v1/verify') {
    return jsonResponse({
      ok: true,
      valid: true,
      plan: tokenCtx.plan,
      role: tokenCtx.role,
      source: tokenCtx.source,
      remainingToday: getRemainingQuota(tokenCtx.usageKey, effectiveLimit),
      dailyLimit: effectiveLimit,
      allowedModels
    });
  }

  // 5. Activación de licencia remota (/v1/activation/redeem)
  if (request.method === 'POST' && pathname === '/v1/activation/redeem') {
    const body = await safeParseJsonBody(request);
    const username = typeof body.username === 'string' ? body.username.trim().slice(0, 80) : '';
    const email = typeof body.email === 'string' ? body.email.trim().toLowerCase().slice(0, 120) : '';
    const deviceId = typeof body.deviceId === 'string' ? body.deviceId.trim().slice(0, 64) : '';

    if (tokenCtx.kvKey && tokenCtx.kvRecord && env.ALPHA_TOKENS_KV) {
      if (tokenCtx.kvRecord.singleUseActivation && tokenCtx.kvRecord.activatedBy) {
        return jsonResponse(
          { error: 'Este token de activación ya fue utilizado en otra cuenta o dispositivo.' },
          409
        );
      }

      tokenCtx.kvRecord.activatedBy = {
        username: username || 'usuario',
        email: email || 'sin-correo',
        deviceId: deviceId || 'dispositivo',
        activatedAt: new Date().toISOString()
      };
      await env.ALPHA_TOKENS_KV.put(tokenCtx.kvKey, JSON.stringify(tokenCtx.kvRecord));
    }

    return jsonResponse({
      ok: true,
      valid: true,
      plan: tokenCtx.plan || 'pro',
      role: tokenCtx.role || 'user',
      source: tokenCtx.source,
      dailyLimit: effectiveLimit,
      remainingToday: getRemainingQuota(tokenCtx.usageKey, effectiveLimit)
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

  // 6. Proxy hacia Gemini API (/v1/gemini/<model>:<action>)
  if (request.method === 'POST' && pathname.startsWith('/v1/gemini/')) {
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

    const quota = consumeDailyQuota(tokenCtx.usageKey, effectiveLimit);
    if (!quota.allowed) {
      return jsonResponse({ error: 'Límite diario de peticiones alcanzado para este token.' }, 429);
    }

    const upstreamUrl = `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(model)}:${action}?key=${encodeURIComponent(env.GEMINI_API_KEY)}`;

    const upstream = await fetch(upstreamUrl, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json'
      },
      body: request.body
    });

    const responseHeaders = corsHeaders({
      'Content-Type': upstream.headers.get('Content-Type') || 'application/json; charset=utf-8',
      'X-Alpha-Remaining-Today': String(quota.remaining),
      'Cache-Control': 'no-store'
    });

    return new Response(upstream.body, {
      status: upstream.status,
      headers: responseHeaders
    });
  }

  return jsonResponse({ error: 'Endpoint no encontrado en Alpha Cloud Gateway.' }, 404);
}

const worker = {
  async fetch(request: Request, env: GatewayEnv): Promise<Response> {
    return handleGatewayRequest(request, env);
  }
};

export default worker;
