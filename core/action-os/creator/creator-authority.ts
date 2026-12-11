import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import * as crypto from 'crypto';
import { serviceRegistry } from '../../genesis-core/service-registry';

const DEFAULT_CLOUD_GATEWAY_URL = 'https://alpha-cloud-gateway.alphagenesis.workers.dev';
const ADMIN_VERIFY_CACHE_TTL_MS = 5 * 60 * 1000;

export interface ICreatorAuthorityStatus {
  isCreator: boolean;
  isPackaged: boolean;
  hasGitRepo: boolean;
  adminConfigured: boolean;
  adminVerified: boolean;
  canPublishGithub: boolean;
  canIssueCloudTokens: boolean;
  gatewayUrl: string;
  reason?: string;
}

export type RemoteAdminVerifier = (
  gatewayUrl: string,
  adminSecret: string
) => Promise<{ ok: boolean; error?: string }>;

export class CreatorAuthority {
  private static verifyCache = new Map<string, { ok: boolean; expiresAt: number; error?: string }>();
  private static customVerifier: RemoteAdminVerifier | null = null;

  public static setRemoteVerifierForTests(verifier: RemoteAdminVerifier | null): void {
    this.customVerifier = verifier;
    this.verifyCache.clear();
  }

  public static clearCache(): void {
    this.verifyCache.clear();
  }

  public static isRunningPackaged(): boolean {
    if (process.env.ALPHA_PACKAGED === '1') return true;
    const normalizedDir = path.normalize(__dirname).toLowerCase();
    if (
      normalizedDir.includes(`${path.sep}app.asar${path.sep}`) ||
      normalizedDir.includes(`${path.sep}resources${path.sep}app${path.sep}`) ||
      normalizedDir.includes(`${path.sep}win-unpacked${path.sep}`)
    ) {
      return true;
    }
    return false;
  }

  public static hasCreatorGitRepo(workspacePath: string): boolean {
    if (!workspacePath) return false;
    try {
      const gitPath = path.join(workspacePath, '.git');
      const pkgPath = path.join(workspacePath, 'package.json');
      return fs.existsSync(gitPath) && fs.existsSync(pkgPath);
    } catch {
      return false;
    }
  }

  public static readAdminCredentials(): { gatewayUrl: string; adminSecret: string } {
    let gatewayUrl = '';
    let adminSecret = '';

    try {
      if (serviceRegistry.has('core:config-manager')) {
        const cfgMgr = serviceRegistry.get<any>('core:config-manager');
        gatewayUrl = String(cfgMgr?.get?.('cloudGatewayUrl') || '').trim();
        adminSecret = String(cfgMgr?.get?.('cloudAdminSecret') || '').trim();
      }
    } catch {}

    if (!gatewayUrl || !adminSecret) {
      try {
        const appData =
          process.env.APPDATA ||
          (process.platform === 'darwin'
            ? path.join(os.homedir(), 'Library', 'Application Support')
            : path.join(os.homedir(), '.config'));
        const cfgPath = path.join(appData, 'alpha-addiction', 'config.json');
        if (fs.existsSync(cfgPath)) {
          const parsed = JSON.parse(fs.readFileSync(cfgPath, 'utf8') || '{}');
          if (!gatewayUrl && typeof parsed.cloudGatewayUrl === 'string') {
            gatewayUrl = parsed.cloudGatewayUrl.trim();
          }
          if (!adminSecret && typeof parsed.cloudAdminSecret === 'string') {
            adminSecret = parsed.cloudAdminSecret.trim();
          }
        }
      } catch {}
    }

    if (!gatewayUrl) {
      gatewayUrl = (process.env.ALPHA_CLOUD_URL || DEFAULT_CLOUD_GATEWAY_URL).trim();
    }
    if (!adminSecret) {
      adminSecret = (process.env.ALPHA_ADMIN_SECRET || '').trim();
    }

    return {
      gatewayUrl: gatewayUrl.replace(/\/+$/, ''),
      adminSecret
    };
  }

  private static async verifyWithGateway(
    gatewayUrl: string,
    adminSecret: string,
    force = false
  ): Promise<{ ok: boolean; error?: string }> {
    const cacheKey = crypto
      .createHash('sha256')
      .update(`${gatewayUrl}|${adminSecret}`)
      .digest('hex');

    if (!force) {
      const cached = this.verifyCache.get(cacheKey);
      if (cached && cached.expiresAt > Date.now()) {
        return { ok: cached.ok, error: cached.error };
      }
    }

    if (this.customVerifier) {
      const res = await this.customVerifier(gatewayUrl, adminSecret);
      this.verifyCache.set(cacheKey, {
        ok: res.ok,
        error: res.error,
        expiresAt: Date.now() + ADMIN_VERIFY_CACHE_TTL_MS
      });
      return res;
    }

    try {
      const response = await fetch(`${gatewayUrl}/v1/admin/verify`, {
        method: 'GET',
        headers: {
          'X-Alpha-Admin': adminSecret
        },
        signal: AbortSignal.timeout(8000)
      });
      const data = (await response.json().catch(() => ({}))) as Record<string, any>;
      const ok = Boolean(response.ok && data?.ok && data?.admin);
      const error = ok ? undefined : data?.error || `HTTP ${response.status}`;

      this.verifyCache.set(cacheKey, {
        ok,
        error,
        expiresAt: Date.now() + (ok ? ADMIN_VERIFY_CACHE_TTL_MS : 15000)
      });
      return { ok, error };
    } catch (err: any) {
      return {
        ok: false,
        error: `No se pudo verificar Alpha Administrator en Cloudflare (${err?.message || 'red'}).`
      };
    }
  }

  public static async getStatus(
    workspacePath: string,
    options?: { verifyRemote?: boolean; forceRemoteVerify?: boolean }
  ): Promise<ICreatorAuthorityStatus> {
    const isPackaged = this.isRunningPackaged();
    const hasGitRepo = this.hasCreatorGitRepo(workspacePath);
    const { gatewayUrl, adminSecret } = this.readAdminCredentials();
    const adminConfigured = Boolean(adminSecret);

    if (isPackaged) {
      return {
        isCreator: false,
        isPackaged: true,
        hasGitRepo,
        adminConfigured: false,
        adminVerified: false,
        canPublishGithub: false,
        canIssueCloudTokens: false,
        gatewayUrl,
        reason: 'Modo Creador deshabilitado en copias empaquetadas de usuario.'
      };
    }

    if (!adminConfigured) {
      return {
        isCreator: false,
        isPackaged: false,
        hasGitRepo,
        adminConfigured: false,
        adminVerified: false,
        canPublishGithub: false,
        canIssueCloudTokens: false,
        gatewayUrl,
        reason: 'Falta verificar la clave de Alpha Administrator en Ajustes.'
      };
    }

    let adminVerified = false;
    let verifyError: string | undefined;

    if (options?.verifyRemote !== false) {
      const check = await this.verifyWithGateway(gatewayUrl, adminSecret, Boolean(options?.forceRemoteVerify));
      adminVerified = check.ok;
      verifyError = check.error;
    }

    const canIssueCloudTokens = !isPackaged && adminConfigured && adminVerified;
    const canPublishGithub = canIssueCloudTokens && hasGitRepo;

    return {
      isCreator: canIssueCloudTokens,
      isPackaged: false,
      hasGitRepo,
      adminConfigured,
      adminVerified,
      canPublishGithub,
      canIssueCloudTokens,
      gatewayUrl,
      reason: verifyError || (!hasGitRepo ? 'El workspace actual aún no tiene un repositorio Git (.git).' : undefined)
    };
  }

  public static async assertCreatorAuthorized(
    workspacePath: string,
    capability: 'github' | 'tokens',
    options?: { forceRemoteVerify?: boolean }
  ): Promise<{ gatewayUrl: string; adminSecret: string }> {
    const status = await this.getStatus(workspacePath, {
      verifyRemote: true,
      forceRemoteVerify: Boolean(options?.forceRemoteVerify)
    });

    if (status.isPackaged) {
      throw new Error('Acceso denegado: esta función exclusiva del Creador no está disponible en copias de usuario.');
    }
    if (!status.adminConfigured || !status.adminVerified) {
      throw new Error(
        `Acceso denegado: solo el Creador autenticado como Alpha Administrator puede ejecutar esta acción (${status.reason || 'clave no verificada'}).`
      );
    }
    if (capability === 'github' && !status.hasGitRepo) {
      throw new Error(
        'Este directorio aún no tiene repositorio Git inicializado (.git). Inicializa Git primero y vuelve a intentarlo.'
      );
    }

    const { gatewayUrl, adminSecret } = this.readAdminCredentials();
    return { gatewayUrl, adminSecret };
  }
}
