import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import { serviceRegistry } from '../../../../genesis-core/service-registry';
import { computeLocalDeviceIdentity } from '../../../../identity-os/auth-gate/pre-session-auth';

const DEFAULT_CLOUD_GATEWAY_URL = 'https://alpha-cloud-gateway.alphagenesis.workers.dev';

export interface ICloudGatewayConfig {
  enabled: boolean;
  url: string;
  token: string;
}

export interface ICloudGatewayTestResult {
  ok: boolean;
  valid?: boolean;
  plan?: string;
  planId?: string;
  planName?: string;
  priceEurMonthly?: number;
  unlimited?: boolean;
  role?: string;
  source?: string;
  remainingToday?: number | null;
  dailyLimit?: number | null;
  imageWeek?: string;
  weeklyImageLimit?: number | null;
  imagesUsedThisWeek?: number;
  imagesRemainingThisWeek?: number | null;
  persistentQuota?: boolean;
  allowedModels?: string[];
  error?: string;
}

export class GoogleAuthentication {
  private static readPersistedConfig(): Record<string, any> {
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
    } catch {
      // Ignorar fallo de lectura fuera de workspace
    }
    return {};
  }

  private static readSetting(...keys: string[]): string {
    try {
      if (serviceRegistry.has('core:config-manager')) {
        const configManager = serviceRegistry.get<any>('core:config-manager');
        for (const k of keys) {
          const val = configManager?.get?.(k);
          if (typeof val === 'string' && val.trim()) {
            return val.trim();
          }
        }
      }
    } catch {}

    const persisted = this.readPersistedConfig();
    for (const k of keys) {
      const val = persisted[k];
      if (typeof val === 'string' && val.trim()) {
        return val.trim();
      }
    }
    return '';
  }

  public static getApiKey(): string {
    const configured = this.readSetting('apiKey', 'ai_api_key');
    if (configured) return configured;

    return process.env.GEMINI_API_KEY || process.env.GOOGLE_API_KEY || '';
  }

  public static getAiProviderMode(): string {
    return this.readSetting('aiProvider') || 'gemini';
  }

  public static getCloudGatewayConfig(): ICloudGatewayConfig {
    const rawUrl =
      this.readSetting('cloudGatewayUrl') ||
      (process.env.ALPHA_CLOUD_URL || '').trim() ||
      DEFAULT_CLOUD_GATEWAY_URL;
    const rawToken = this.readSetting('cloudGatewayToken') || (process.env.ALPHA_CLOUD_TOKEN || '').trim();
    const url = rawUrl.replace(/\/+$/, '');
    const token = rawToken;
    return {
      enabled: Boolean(url && token),
      url,
      token
    };
  }

  public static getDeviceId(): string {
    return computeLocalDeviceIdentity().deviceId;
  }

  public static isCloudGatewayPreferred(): boolean {
    const cloud = this.getCloudGatewayConfig();
    if (!cloud.enabled) return false;
    if (this.getAiProviderMode() === 'alpha-cloud') return true;
    return !this.getApiKey();
  }

  public static async testCloudGateway(url: string, token: string): Promise<ICloudGatewayTestResult> {
    const cleanUrl = (url || '').trim().replace(/\/+$/, '');
    const cleanToken = (token || '').trim();
    if (!cleanUrl || !cleanToken) {
      return { ok: false, error: 'Introduce la URL del Gateway y el token de acceso.' };
    }

    try {
      const response = await fetch(`${cleanUrl}/v1/verify`, {
        method: 'GET',
        headers: {
          Authorization: `Bearer ${cleanToken}`,
          'X-Alpha-Device-Id': this.getDeviceId()
        },
        signal: AbortSignal.timeout(8000)
      });

      const body = await response.json().catch(() => ({} as any));
      if (!response.ok) {
        return {
          ok: false,
          error: body?.error || `Error HTTP ${response.status} al validar el Gateway.`
        };
      }

      return {
        ok: true,
        valid: !!body?.valid,
        plan: body?.plan,
        planId: body?.planId,
        planName: body?.planName,
        priceEurMonthly: body?.priceEurMonthly,
        unlimited: Boolean(body?.unlimited),
        role: body?.role,
        source: body?.source,
        remainingToday: body?.remainingToday,
        dailyLimit: body?.dailyLimit,
        imageWeek: body?.imageWeek,
        weeklyImageLimit: body?.weeklyImageLimit ?? null,
        imagesUsedThisWeek: typeof body?.imagesUsedThisWeek === 'number' ? body.imagesUsedThisWeek : 0,
        imagesRemainingThisWeek: body?.imagesRemainingThisWeek ?? null,
        persistentQuota: Boolean(body?.persistentQuota),
        allowedModels: Array.isArray(body?.allowedModels) ? body.allowedModels : []
      };
    } catch (err: any) {
      return {
        ok: false,
        error: err?.message || 'No se pudo conectar con Alpha Cloud Gateway.'
      };
    }
  }

  /**
   * Retorna una versión enmascarada para logs de desarrollo, protegiendo la clave real.
   */
  public static getMaskedKey(): string {
    const key = this.getApiKey();
    if (!key) return '[NOT_CONFIGURED]';
    if (key.length <= 8) return '****';
    return `${key.slice(0, 4)}...${key.slice(-4)}`;
  }
}
