import * as crypto from 'crypto';
import * as http from 'http';
import { serviceRegistry } from '../../genesis-core/service-registry';

export type GoogleFetchProvider = typeof fetch;

export interface GoogleTokenBundle {
  authMode: 'local' | 'gateway';
  clientId: string;
  clientSecret: string;
  cloudGatewayUrl: string;
  cloudGatewayToken: string;
  accessToken: string;
  refreshToken: string;
  expiresAt: number;
  userEmail: string;
  enabled: boolean;
}

export interface GoogleTokenPersistence {
  getConfig: () => Partial<{
    googleEnabled: boolean;
    googleAuthMode: string;
    googleClientId: string;
    googleClientSecret: string;
    cloudGatewayUrl: string;
    cloudGatewayToken: string;
    googleAccessToken: string;
    googleRefreshToken: string;
    googleAccessExpiresAt: number;
    googleUserEmail: string;
  }>;
  saveConfig: (patch: Record<string, unknown>) => void;
}

interface ConfigManagerLike {
  get?: (key: string) => unknown;
  set?: (key: string, value: unknown) => void;
}

const GOOGLE_AUTH_ENDPOINT = 'https://accounts.google.com/o/oauth2/v2/auth';
const GOOGLE_TOKEN_ENDPOINT = 'https://oauth2.googleapis.com/token';
const GOOGLE_USERINFO_ENDPOINT = 'https://www.googleapis.com/oauth2/v2/userinfo';
const GOOGLE_REVOKE_ENDPOINT = 'https://oauth2.googleapis.com/revoke';

export const GOOGLE_WORKSPACE_SCOPES = [
  'https://www.googleapis.com/auth/calendar.events',
  'https://www.googleapis.com/auth/gmail.readonly',
  'https://www.googleapis.com/auth/gmail.compose',
  'https://www.googleapis.com/auth/gmail.send',
  'https://www.googleapis.com/auth/userinfo.email'
];

function base64UrlEncode(buf: Buffer): string {
  return buf.toString('base64').replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/g, '');
}

function createPkcePair(): { verifier: string; challenge: string } {
  const verifier = base64UrlEncode(crypto.randomBytes(32));
  const challenge = base64UrlEncode(crypto.createHash('sha256').update(verifier).digest());
  return { verifier, challenge };
}

function escapeHtml(raw: string): string {
  return raw
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

function renderCallbackHtml(ok: boolean, detail: string): string {
  const title = ok ? 'Google conectado con Alpha' : 'No se pudo completar la conexión';
  const accent = ok ? '#34d399' : '#fb7185';
  const subtitle = escapeHtml(detail);
  return `<!DOCTYPE html>
<html lang="es">
<head>
  <meta charset="utf-8" />
  <title>${escapeHtml(title)}</title>
  <style>
    body { margin:0; font-family: system-ui, -apple-system, sans-serif; background:#070811; color:#f3f4f6; display:flex; align-items:center; justify-content:center; height:100vh; }
    .card { max-width:460px; padding:32px; border-radius:20px; background:#0d1020; border:1px solid rgba(255,255,255,0.12); text-align:center; box-shadow:0 20px 60px rgba(0,0,0,0.55); }
    .badge { display:inline-block; padding:6px 14px; border-radius:999px; font-size:12px; font-weight:700; letter-spacing:0.08em; text-transform:uppercase; color:${accent}; border:1px solid ${accent}44; background:${accent}18; margin-bottom:14px; }
    h1 { font-size:20px; margin:0 0 10px; }
    p { font-size:14px; color:#9ca3af; line-height:1.55; margin:0; }
  </style>
</head>
<body>
  <div class="card">
    <div class="badge">${ok ? 'Autorizado' : 'Error OAuth'}</div>
    <h1>${escapeHtml(title)}</h1>
    <p>${subtitle}</p>
  </div>
</body>
</html>`;
}

/**
 * Gestiona el flujo OAuth 2.0 Desktop (loopback + PKCE) y refresco silencioso de tokens de Google.
 */
export class GoogleOAuthService {
  private static customFetch: GoogleFetchProvider | null = null;
  private static tokenResolver: (() => Partial<GoogleTokenBundle>) | null = null;
  private static persistenceAdapter: GoogleTokenPersistence | null = null;

  public static setFetchForTests(fetchFn: GoogleFetchProvider | null): void {
    this.customFetch = fetchFn;
  }

  public static setTokenResolverForTests(resolver: (() => Partial<GoogleTokenBundle>) | null): void {
    this.tokenResolver = resolver;
  }

  public static setPersistenceAdapter(adapter: GoogleTokenPersistence | null): void {
    this.persistenceAdapter = adapter;
  }

  public static readCurrentBundle(): GoogleTokenBundle {
    if (this.tokenResolver) {
      const t = this.tokenResolver();
      return {
        authMode: t.authMode === 'gateway' ? 'gateway' : 'local',
        clientId: String(t.clientId || '').trim(),
        clientSecret: String(t.clientSecret || '').trim(),
        cloudGatewayUrl: String(t.cloudGatewayUrl || '').trim().replace(/\/+$/, ''),
        cloudGatewayToken: String(t.cloudGatewayToken || '').trim(),
        accessToken: String(t.accessToken || '').trim(),
        refreshToken: String(t.refreshToken || '').trim(),
        expiresAt: Number(t.expiresAt || 0),
        userEmail: String(t.userEmail || '').trim(),
        enabled: t.enabled !== false && Boolean(t.refreshToken || t.accessToken)
      };
    }

    if (this.persistenceAdapter) {
      const cfg = this.persistenceAdapter.getConfig();
      const refresh = String(cfg.googleRefreshToken || '').trim();
      const access = String(cfg.googleAccessToken || '').trim();
      return {
        authMode: cfg.googleAuthMode === 'gateway' ? 'gateway' : 'local',
        clientId: String(cfg.googleClientId || '').trim(),
        clientSecret: String(cfg.googleClientSecret || '').trim(),
        cloudGatewayUrl: String(cfg.cloudGatewayUrl || '').trim().replace(/\/+$/, ''),
        cloudGatewayToken: String(cfg.cloudGatewayToken || '').trim(),
        accessToken: access,
        refreshToken: refresh,
        expiresAt: Number(cfg.googleAccessExpiresAt || 0),
        userEmail: String(cfg.googleUserEmail || '').trim(),
        enabled: cfg.googleEnabled !== false && Boolean(refresh || access)
      };
    }

    try {
      const cfgMgr = serviceRegistry.get<ConfigManagerLike>('core:config-manager');
      const refresh = String(cfgMgr?.get?.('googleRefreshToken') || '').trim();
      const access = String(cfgMgr?.get?.('googleAccessToken') || '').trim();
      const enabledFlag = cfgMgr?.get?.('googleEnabled');
      return {
        authMode: cfgMgr?.get?.('googleAuthMode') === 'gateway' ? 'gateway' : 'local',
        clientId: String(cfgMgr?.get?.('googleClientId') || '').trim(),
        clientSecret: String(cfgMgr?.get?.('googleClientSecret') || '').trim(),
        cloudGatewayUrl: String(cfgMgr?.get?.('cloudGatewayUrl') || '').trim().replace(/\/+$/, ''),
        cloudGatewayToken: String(cfgMgr?.get?.('cloudGatewayToken') || '').trim(),
        accessToken: access,
        refreshToken: refresh,
        expiresAt: Number(cfgMgr?.get?.('googleAccessExpiresAt') || 0),
        userEmail: String(cfgMgr?.get?.('googleUserEmail') || '').trim(),
        enabled: enabledFlag !== false && Boolean(refresh || access)
      };
    } catch {
      return {
        authMode: 'local',
        clientId: '',
        clientSecret: '',
        cloudGatewayUrl: '',
        cloudGatewayToken: '',
        accessToken: '',
        refreshToken: '',
        expiresAt: 0,
        userEmail: '',
        enabled: false
      };
    }
  }

  public static async checkGatewayHealthOAuth(
    cloudGatewayUrl: string,
    fetchOverride?: GoogleFetchProvider
  ): Promise<boolean> {
    const baseUrl = String(cloudGatewayUrl || '').trim().replace(/\/+$/, '');
    if (!baseUrl) return false;
    const fetchFn = fetchOverride || this.customFetch || globalThis.fetch;
    if (typeof fetchFn !== 'function') return false;

    try {
      const res = await fetchFn(`${baseUrl}/health`, {
        method: 'GET',
        signal: AbortSignal.timeout(3_500)
      });
      if (!res.ok) return false;
      const data = (await res.json().catch(() => ({}))) as { googleOAuthConfigured?: boolean };
      return Boolean(data.googleOAuthConfigured);
    } catch {
      return false;
    }
  }

  public static async fetchGatewayOAuthConfig(
    cloudGatewayUrl: string,
    cloudGatewayToken: string,
    fetchOverride?: GoogleFetchProvider
  ): Promise<{ configured: boolean; clientId?: string }> {
    const baseUrl = String(cloudGatewayUrl || '').trim().replace(/\/+$/, '');
    const token = String(cloudGatewayToken || '').trim();
    if (!baseUrl || !token) return { configured: false };
    const fetchFn = fetchOverride || this.customFetch || globalThis.fetch;
    if (typeof fetchFn !== 'function') return { configured: false };

    try {
      const res = await fetchFn(`${baseUrl}/v1/oauth/google/config`, {
        method: 'GET',
        headers: { Authorization: `Bearer ${token}` },
        signal: AbortSignal.timeout(5_000)
      });
      if (!res.ok) return { configured: false };
      const data = (await res.json().catch(() => ({}))) as { configured?: boolean; clientId?: string };
      return {
        configured: Boolean(data.configured && data.clientId),
        clientId: data.clientId ? String(data.clientId).trim() : undefined
      };
    } catch {
      return { configured: false };
    }
  }

  private static persistPatch(patch: Record<string, unknown>): void {
    if (this.persistenceAdapter) {
      this.persistenceAdapter.saveConfig(patch);
      return;
    }
    try {
      const cfgMgr = serviceRegistry.get<ConfigManagerLike>('core:config-manager');
      if (cfgMgr?.set) {
        for (const [k, v] of Object.entries(patch)) {
          cfgMgr.set(k, v);
        }
      }
    } catch {}
  }

  public static isConnected(): boolean {
    const bundle = this.readCurrentBundle();
    return Boolean(bundle.enabled && (bundle.refreshToken || bundle.accessToken));
  }

  /**
   * Obtiene un access token válido, renovándolo automáticamente con el refresh_token si caducó.
   */
  public static async getValidAccessToken(fetchOverride?: GoogleFetchProvider): Promise<string> {
    const bundle = this.readCurrentBundle();
    if (!bundle.enabled || (!bundle.accessToken && !bundle.refreshToken)) {
      throw new Error('Google Calendar y Gmail no están conectados. Conéctalos primero en el Marketplace.');
    }

    const nowMs = Date.now();
    if (bundle.accessToken && (!bundle.expiresAt || bundle.expiresAt - nowMs > 60_000)) {
      return bundle.accessToken;
    }

    if (!bundle.refreshToken) {
      if (bundle.accessToken) return bundle.accessToken;
      throw new Error('Falta refresh_token de Google. Reconecta Google Workspace en el Marketplace.');
    }

    const useGatewayRefresh =
      (bundle.authMode === 'gateway' || !bundle.clientId) &&
      Boolean(bundle.cloudGatewayUrl && bundle.cloudGatewayToken);

    if (!useGatewayRefresh && !bundle.clientId) {
      throw new Error('Falta Client ID OAuth de Google (o configuración en Alpha Cloud Gateway) para renovar el acceso.');
    }

    const fetchFn = fetchOverride || this.customFetch || globalThis.fetch;
    if (typeof fetchFn !== 'function') {
      throw new Error('Fetch no disponible para renovar token de Google.');
    }

    let res: Response;
    if (useGatewayRefresh) {
      res = await fetchFn(`${bundle.cloudGatewayUrl}/v1/oauth/google/refresh`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${bundle.cloudGatewayToken}`
        },
        body: JSON.stringify({ refreshToken: bundle.refreshToken }),
        signal: AbortSignal.timeout(15_000)
      });
    } else {
      const form = new URLSearchParams({
        client_id: bundle.clientId,
        grant_type: 'refresh_token',
        refresh_token: bundle.refreshToken
      });
      if (bundle.clientSecret) {
        form.set('client_secret', bundle.clientSecret);
      }

      res = await fetchFn(GOOGLE_TOKEN_ENDPOINT, {
        method: 'POST',
        headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
        body: form.toString(),
        signal: AbortSignal.timeout(15_000)
      });
    }

    const data = (await res.json().catch(() => ({}))) as {
      access_token?: string;
      expires_in?: number;
      refresh_token?: string;
      error?: string;
      error_description?: string;
    };

    if (!res.ok || !data.access_token) {
      if (data.error === 'invalid_grant') {
        this.persistPatch({ googleEnabled: false, googleAccessToken: '' });
        throw new Error('La sesión OAuth de Google expiró o fue revocada. Reconecta Google en el Marketplace.');
      }
      throw new Error(
        `No se pudo renovar el acceso de Google (${res.status}): ${data.error_description || data.error || 'Error OAuth'}`
      );
    }

    const newExpiresAt = Date.now() + Math.max(60, Number(data.expires_in || 3600)) * 1000;
    this.persistPatch({
      googleAccessToken: data.access_token,
      googleAccessExpiresAt: newExpiresAt,
      ...(data.refresh_token ? { googleRefreshToken: data.refresh_token } : {})
    });

    return data.access_token;
  }

  /**
   * Inicia el flujo OAuth 2.0 loopback (127.0.0.1) abriendo el navegador del usuario y esperando la autorización.
   */
  public static async startInteractiveOAuth(options: {
    clientId?: string;
    clientSecret?: string;
    cloudGatewayUrl?: string;
    cloudGatewayToken?: string;
    authMode?: 'local' | 'gateway';
    openExternalUrl: (url: string) => Promise<void> | void;
    timeoutMs?: number;
  }): Promise<{
    ok: boolean;
    authMode?: 'local' | 'gateway';
    accessToken?: string;
    refreshToken?: string;
    expiresAt?: number;
    userEmail?: string;
    error?: string;
  }> {
    const useGatewayBroker = options.authMode === 'gateway';
    let clientId = String(options.clientId || '').trim();
    const clientSecret = String(options.clientSecret || '').trim();
    const gatewayUrl = String(options.cloudGatewayUrl || '').trim().replace(/\/+$/, '');
    const gatewayToken = String(options.cloudGatewayToken || '').trim();

    if (useGatewayBroker) {
      if (!gatewayUrl || !gatewayToken) {
        return { ok: false, error: 'Falta token de Alpha Cloud Gateway para OAuth en 1 clic.' };
      }
      if (!clientId) {
        const remoteCfg = await this.fetchGatewayOAuthConfig(gatewayUrl, gatewayToken);
        if (!remoteCfg.configured || !remoteCfg.clientId) {
          return {
            ok: false,
            error: 'El servidor Gateway aún no tiene configurado GOOGLE_OAUTH_CLIENT_ID.'
          };
        }
        clientId = remoteCfg.clientId;
      }
    } else if (!clientId) {
      return { ok: false, error: 'Introduce tu Google OAuth Client ID o activa el Gateway.' };
    }

    const { verifier, challenge } = createPkcePair();
    const state = base64UrlEncode(crypto.randomBytes(18));
    const timeoutMs = Math.max(30_000, Math.min(300_000, Number(options.timeoutMs || 180_000)));

    let server: http.Server | null = null;
    let timer: ReturnType<typeof setTimeout> | null = null;

    try {
      const codePromise = new Promise<{ code: string; redirectUri: string }>((resolve, reject) => {
        server = http.createServer((req, res) => {
          try {
            const urlObj = new URL(req.url || '/', 'http://127.0.0.1');
            if (!urlObj.pathname.startsWith('/oauth/google/callback')) {
              res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' });
              res.end('Not found');
              return;
            }

            const errParam = urlObj.searchParams.get('error');
            const returnedState = urlObj.searchParams.get('state') || '';
            const code = urlObj.searchParams.get('code') || '';

            if (errParam) {
              res.writeHead(400, { 'Content-Type': 'text/html; charset=utf-8' });
              res.end(renderCallbackHtml(false, `Google devolvió: ${errParam}`));
              reject(new Error(`Autorización cancelada o rechazada en Google (${errParam}).`));
              return;
            }

            if (returnedState !== state || !code) {
              res.writeHead(400, { 'Content-Type': 'text/html; charset=utf-8' });
              res.end(renderCallbackHtml(false, 'Parámetro state o código de autorización inválido.'));
              reject(new Error('Validación de seguridad OAuth (state) fallida.'));
              return;
            }

            const addr = server?.address();
            const port = typeof addr === 'object' && addr ? addr.port : 0;
            const redirectUri = `http://127.0.0.1:${port}/oauth/google/callback`;

            res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
            res.end(renderCallbackHtml(true, 'Ya puedes cerrar esta pestaña y volver a Alpha Desktop.'));
            resolve({ code, redirectUri });
          } catch (err: unknown) {
            const msg = err instanceof Error ? err.message : 'Error OAuth';
            res.writeHead(500, { 'Content-Type': 'text/plain; charset=utf-8' });
            res.end('Internal error');
            reject(new Error(msg));
          }
        });

        server.listen(0, '127.0.0.1', () => {
          const addr = server?.address();
          if (!addr || typeof addr !== 'object') {
            reject(new Error('No se pudo abrir puerto local 127.0.0.1 para callback OAuth.'));
            return;
          }
          const redirectUri = `http://127.0.0.1:${addr.port}/oauth/google/callback`;
          const authUrl = new URL(GOOGLE_AUTH_ENDPOINT);
          authUrl.searchParams.set('client_id', clientId);
          authUrl.searchParams.set('redirect_uri', redirectUri);
          authUrl.searchParams.set('response_type', 'code');
          authUrl.searchParams.set('scope', GOOGLE_WORKSPACE_SCOPES.join(' '));
          authUrl.searchParams.set('code_challenge', challenge);
          authUrl.searchParams.set('code_challenge_method', 'S256');
          authUrl.searchParams.set('state', state);
          authUrl.searchParams.set('access_type', 'offline');
          authUrl.searchParams.set('prompt', 'consent select_account');

          Promise.resolve(options.openExternalUrl(authUrl.toString())).catch((openErr: unknown) => {
            const msg = openErr instanceof Error ? openErr.message : 'No se pudo abrir el navegador.';
            reject(new Error(msg));
          });
        });

        timer = setTimeout(() => {
          reject(new Error('Tiempo de espera agotado esperando la autorización en Google.'));
        }, timeoutMs);
      });

      const { code, redirectUri } = await codePromise;
      const fetchFn = this.customFetch || globalThis.fetch;

      let tokenRes: Response;
      if (useGatewayBroker) {
        tokenRes = await fetchFn(`${gatewayUrl}/v1/oauth/google/exchange`, {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            Authorization: `Bearer ${gatewayToken}`
          },
          body: JSON.stringify({
            code,
            codeVerifier: verifier,
            redirectUri
          }),
          signal: AbortSignal.timeout(15_000)
        });
      } else {
        const form = new URLSearchParams({
          client_id: clientId,
          code,
          code_verifier: verifier,
          grant_type: 'authorization_code',
          redirect_uri: redirectUri
        });
        if (clientSecret) {
          form.set('client_secret', clientSecret);
        }

        tokenRes = await fetchFn(GOOGLE_TOKEN_ENDPOINT, {
          method: 'POST',
          headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
          body: form.toString(),
          signal: AbortSignal.timeout(15_000)
        });
      }

      const tokenData = (await tokenRes.json().catch(() => ({}))) as {
        access_token?: string;
        refresh_token?: string;
        expires_in?: number;
        error?: string;
        error_description?: string;
      };

      if (!tokenRes.ok || !tokenData.access_token) {
        return {
          ok: false,
          error:
            tokenData.error_description ||
            tokenData.error ||
            `Error intercambiando código OAuth en Google (HTTP ${tokenRes.status}).`
        };
      }

      let userEmail = '';
      try {
        const infoRes = await fetchFn(GOOGLE_USERINFO_ENDPOINT, {
          method: 'GET',
          headers: { Authorization: `Bearer ${tokenData.access_token}` },
          signal: AbortSignal.timeout(10_000)
        });
        if (infoRes.ok) {
          const infoData = (await infoRes.json().catch(() => ({}))) as { email?: string };
          userEmail = String(infoData.email || '').trim();
        }
      } catch {}

      const expiresAt = Date.now() + Math.max(60, Number(tokenData.expires_in || 3600)) * 1000;
      return {
        ok: true,
        authMode: useGatewayBroker ? 'gateway' : 'local',
        accessToken: tokenData.access_token,
        refreshToken: tokenData.refresh_token || '',
        expiresAt,
        userEmail
      };
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : 'Error conectando con Google OAuth.';
      return { ok: false, error: msg };
    } finally {
      if (timer) clearTimeout(timer);
      if (server) {
        try {
          (server as http.Server).close();
        } catch {}
      }
    }
  }

  public static async revokeTokensIfPossible(token: string): Promise<void> {
    const clean = String(token || '').trim();
    if (!clean) return;
    const fetchFn = this.customFetch || globalThis.fetch;
    if (typeof fetchFn !== 'function') return;
    try {
      await fetchFn(`${GOOGLE_REVOKE_ENDPOINT}?token=${encodeURIComponent(clean)}`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
        signal: AbortSignal.timeout(6_000)
      });
    } catch {}
  }
}
