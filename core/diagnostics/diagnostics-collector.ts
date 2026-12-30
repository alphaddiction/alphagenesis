import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import * as crypto from 'crypto';
import { ContextSanitizer } from '../../shared/utils/sanitizer';
import { serviceRegistry } from '../genesis-core/service-registry';
import { eventBus } from '../genesis-core/event-bus';
import { computeLocalDeviceIdentity } from '../identity-os/auth-gate/pre-session-auth';
import {
  DiagnosticSeverity,
  DiagnosticSource,
  IDiagnosticEntry,
  IDiagnosticRecordInput,
  IDiagnosticsRuntimeSnapshot
} from './types';

const DEFAULT_GATEWAY_URL = 'https://alpha-cloud-gateway.alphagenesis.workers.dev';
const MAX_LOCAL_ENTRIES = 150;
const DEDUP_WINDOW_MS = 10 * 60 * 1000;
const MAX_CLOUD_REPORTS_PER_HOUR = 25;

let cachedPackageVersion: string | null = null;

function readPackageVersion(): string {
  if (cachedPackageVersion) return cachedPackageVersion;
  try {
    const pkgPath = path.resolve(__dirname, '../../package.json');
    if (fs.existsSync(pkgPath)) {
      const parsed = JSON.parse(fs.readFileSync(pkgPath, 'utf8')) as { version?: string };
      if (parsed?.version) {
        cachedPackageVersion = String(parsed.version);
        return cachedPackageVersion;
      }
    }
  } catch {}
  cachedPackageVersion = '0.1.1';
  return cachedPackageVersion;
}

export function sanitizeDiagnosticText(raw: string): string {
  if (!raw) return '';
  let clean = ContextSanitizer.sanitizeText(String(raw));

  // Enmascarar secretos específicos de Alpha, Google, Notion y rutas de usuario
  clean = clean
    .replace(/\bALPHA-[A-Z0-9._-]{4,}/gi, '[ALPHA_TOKEN]')
    .replace(/\bAIza[0-9A-Za-z_-]{12,}\b/g, '[GOOGLE_API_KEY]')
    .replace(/\bntn_[0-9A-Za-z_-]{6,}\b/g, '[NOTION_TOKEN]')
    .replace(/\bsecret_[0-9A-Za-z_-]{6,}\b/g, '[NOTION_SECRET]')
    .replace(/\bya29\.[0-9A-Za-z._-]{10,}\b/g, '[GOOGLE_OAUTH_ACCESS]')
    .replace(/\b1\/\/[0-9A-Za-z._-]{10,}\b/g, '[GOOGLE_OAUTH_REFRESH]')
    .replace(/(X-Alpha-Admin|X-Alpha-Token|Authorization|x-goog-api-key)\s*[:=]\s*[^\s,;]+/gi, '$1=[REDACTED]')
    .replace(/([A-Za-z]:\\Users\\)([^\\/\r\n\s]+)/gi, '$1[USER]')
    .replace(/(\/(?:Users|home)\/)([^/\r\n\s]+)/g, '$1[USER]');

  return clean;
}

function sanitizeContext(
  ctx?: Record<string, string | number | boolean>
): Record<string, string | number | boolean> | undefined {
  if (!ctx || typeof ctx !== 'object') return undefined;
  const out: Record<string, string | number | boolean> = {};
  for (const [key, val] of Object.entries(ctx)) {
    const lower = key.toLowerCase();
    if (
      lower.includes('token') ||
      lower.includes('secret') ||
      lower.includes('password') ||
      lower.includes('key') ||
      lower.includes('auth')
    ) {
      out[key] = '[REDACTED]';
      continue;
    }
    if (typeof val === 'string') {
      out[key] = sanitizeDiagnosticText(val).slice(0, 300);
    } else if (typeof val === 'number' || typeof val === 'boolean') {
      out[key] = val;
    }
  }
  return Object.keys(out).length > 0 ? out : undefined;
}

function inferToolDiagnosticSource(toolName: string): DiagnosticSource {
  const lower = (toolName || '').toLowerCase();
  if (lower.startsWith('google_')) return 'google';
  if (lower.startsWith('notion_')) return 'notion';
  if (lower.startsWith('office_')) return 'office';
  if (lower.includes('voice') || lower.includes('tts') || lower.includes('stt')) return 'voice';
  return 'action-os';
}

function defaultRuntimeSnapshot(): IDiagnosticsRuntimeSnapshot {
  let cloudGatewayUrl = DEFAULT_GATEWAY_URL;
  let cloudGatewayToken = '';
  let telemetryConsentGranted = true;

  try {
    const cfgMgr = serviceRegistry.get<{ get?: <T>(key: string, fallback?: T) => T }>('core:config-manager');
    if (cfgMgr?.get) {
      const url = cfgMgr.get<string>('cloudGatewayUrl');
      const token = cfgMgr.get<string>('cloudGatewayToken');
      const consents = cfgMgr.get<{ errorTelemetry?: boolean }>('userConsents');
      if (url && String(url).trim()) cloudGatewayUrl = String(url).trim().replace(/\/+$/, '');
      if (token && String(token).trim()) cloudGatewayToken = String(token).trim();
      if (consents && consents.errorTelemetry === false) telemetryConsentGranted = false;
    }
  } catch {}

  const localDevice = computeLocalDeviceIdentity();
  return {
    cloudGatewayUrl,
    cloudGatewayToken,
    telemetryConsentGranted,
    appVersion: readPackageVersion(),
    deviceId: localDevice.deviceId,
    deviceName: localDevice.hostname
  };
}

export interface IDiagnosticsCollectorDeps {
  storagePath?: string;
  fetchFn?: typeof fetch;
  runtimeSnapshotFn?: () => IDiagnosticsRuntimeSnapshot;
  subscribeEventBus?: boolean;
}

export class DiagnosticsCollector {
  private static instance: DiagnosticsCollector;

  private entries: IDiagnosticEntry[] = [];
  private storageFilePath: string = '';
  private readonly fetchFn: typeof fetch;
  private readonly runtimeSnapshotFn: () => IDiagnosticsRuntimeSnapshot;
  private readonly dedupTimestamps = new Map<string, number>();
  private hourlySendTimestamps: number[] = [];
  private pendingUploads = new Set<Promise<void>>();

  constructor(deps?: IDiagnosticsCollectorDeps) {
    this.fetchFn = deps?.fetchFn || fetch;
    this.runtimeSnapshotFn = deps?.runtimeSnapshotFn || defaultRuntimeSnapshot;
    this.initStoragePath(deps?.storagePath);
    this.loadFromDisk();

    if (deps?.subscribeEventBus !== false) {
      this.attachEventBusListeners();
    }
  }

  public static getInstance(): DiagnosticsCollector {
    if (!DiagnosticsCollector.instance) {
      DiagnosticsCollector.instance = new DiagnosticsCollector();
    }
    return DiagnosticsCollector.instance;
  }

  private initStoragePath(explicitPath?: string): void {
    if (explicitPath) {
      this.storageFilePath = explicitPath;
      return;
    }

    const candidates = [
      path.join(
        process.env.APPDATA ||
          (process.platform === 'darwin'
            ? path.join(os.homedir(), 'Library/Application Support')
            : path.join(os.homedir(), '.config')),
        'alpha-addiction',
        'diagnostics.log.json'
      ),
      path.join(process.cwd(), '.alpha-data', 'diagnostics.log.json')
    ];

    for (const candidate of candidates) {
      try {
        const dir = path.dirname(candidate);
        if (!fs.existsSync(dir)) {
          fs.mkdirSync(dir, { recursive: true });
        }
        this.storageFilePath = candidate;
        return;
      } catch {
        // Probar siguiente ruta si hay EPERM en sandbox
      }
    }
  }

  private loadFromDisk(): void {
    if (!this.storageFilePath || !fs.existsSync(this.storageFilePath)) return;
    try {
      const raw = fs.readFileSync(this.storageFilePath, 'utf8');
      const parsed = JSON.parse(raw || '[]');
      if (Array.isArray(parsed)) {
        this.entries = parsed.slice(-MAX_LOCAL_ENTRIES) as IDiagnosticEntry[];
      }
    } catch {
      this.entries = [];
    }
  }

  private saveToDisk(): void {
    if (!this.storageFilePath) return;
    try {
      const dir = path.dirname(this.storageFilePath);
      if (!fs.existsSync(dir)) {
        fs.mkdirSync(dir, { recursive: true });
      }
      fs.writeFileSync(this.storageFilePath, JSON.stringify(this.entries.slice(-MAX_LOCAL_ENTRIES), null, 2), 'utf8');
    } catch {
      // Ignorar errores EPERM en sandbox o discos de solo lectura
    }
  }

  private attachEventBusListeners(): void {
    eventBus.subscribe('action:tool-execution-failed', (ev) => {
      const payload = (ev?.payload || {}) as {
        toolName?: string;
        error?: string;
        durationMs?: number;
        requestId?: string;
      };
      const toolName = String(payload.toolName || 'unknown');
      const errorMsg = String(payload.error || 'Error desconocido en herramienta');
      // No subir como error fatal si el usuario simplemente denegó confirmación
      if (/denegad[ao]|cancelad[ao]|no aprob/i.test(errorMsg)) {
        return;
      }
      this.record({
        severity: 'error',
        source: inferToolDiagnosticSource(toolName),
        code: `TOOL_${toolName.toUpperCase()}`,
        message: `Fallo en herramienta "${toolName}": ${errorMsg}`,
        context: {
          toolName,
          ...(typeof payload.durationMs === 'number' ? { durationMs: payload.durationMs } : {})
        }
      });
    });
  }

  public record(input: IDiagnosticRecordInput): IDiagnosticEntry {
    const snap = this.runtimeSnapshotFn();
    const localDevice = !snap.deviceId || !snap.deviceName ? computeLocalDeviceIdentity() : null;
    const deviceId = String(snap.deviceId || localDevice?.deviceId || '').trim().slice(0, 64);
    const deviceName = String(snap.deviceName || localDevice?.hostname || '').trim().slice(0, 80);
    const cleanMessage = sanitizeDiagnosticText(input.message || 'Error desconocido').slice(0, 800);
    const cleanStack = input.stack ? sanitizeDiagnosticText(input.stack).slice(0, 2800) : undefined;
    const entry: IDiagnosticEntry = {
      id: `diag_${Date.now()}_${crypto.randomBytes(3).toString('hex')}`,
      timestamp: new Date().toISOString(),
      severity: input.severity,
      source: input.source,
      ...(input.code ? { code: String(input.code).slice(0, 64) } : {}),
      message: cleanMessage,
      ...(cleanStack ? { stack: cleanStack } : {}),
      context: sanitizeContext(input.context),
      appVersion: snap.appVersion,
      platform: process.platform,
      arch: process.arch,
      ...(deviceId ? { deviceId } : {}),
      ...(deviceName ? { deviceName } : {}),
      sentToCloud: false
    };

    this.entries.push(entry);
    if (this.entries.length > MAX_LOCAL_ENTRIES) {
      this.entries = this.entries.slice(-MAX_LOCAL_ENTRIES);
    }
    this.saveToDisk();

    if (
      !input.skipCloudUpload &&
      (entry.severity === 'error' || entry.severity === 'fatal') &&
      snap.telemetryConsentGranted &&
      snap.cloudGatewayUrl &&
      snap.cloudGatewayToken
    ) {
      const task = this.forwardEntryToGateway(entry, snap).finally(() => {
        this.pendingUploads.delete(task);
      });
      this.pendingUploads.add(task);
    }

    return entry;
  }

  private canForwardToCloud(entry: IDiagnosticEntry): boolean {
    const now = Date.now();
    this.hourlySendTimestamps = this.hourlySendTimestamps.filter((ts) => now - ts < 60 * 60 * 1000);
    if (this.hourlySendTimestamps.length >= MAX_CLOUD_REPORTS_PER_HOUR) {
      return false;
    }

    const fingerprint = `${entry.source}::${entry.code || ''}::${entry.message.slice(0, 120)}`;
    const lastSent = this.dedupTimestamps.get(fingerprint) || 0;
    if (now - lastSent < DEDUP_WINDOW_MS) {
      return false;
    }

    this.dedupTimestamps.set(fingerprint, now);
    this.hourlySendTimestamps.push(now);
    return true;
  }

  private async forwardEntryToGateway(
    entry: IDiagnosticEntry,
    snap: IDiagnosticsRuntimeSnapshot
  ): Promise<void> {
    if (!this.canForwardToCloud(entry)) return;

    try {
      const response = await this.fetchFn(
        `${snap.cloudGatewayUrl.replace(/\/+$/, '')}/v1/telemetry/errors`,
        {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            'X-Alpha-Token': snap.cloudGatewayToken,
            ...(entry.deviceId ? { 'X-Alpha-Device-Id': entry.deviceId } : {}),
            'X-Alpha-Platform': entry.platform
          },
          body: JSON.stringify({
            id: entry.id,
            timestamp: entry.timestamp,
            severity: entry.severity,
            source: entry.source,
            code: entry.code,
            message: entry.message,
            stack: entry.stack,
            context: entry.context,
            appVersion: entry.appVersion,
            platform: entry.platform,
            arch: entry.arch,
            ...(entry.deviceId ? { deviceId: entry.deviceId } : {}),
            ...(entry.deviceName ? { deviceName: entry.deviceName } : {})
          }),
          signal: AbortSignal.timeout(6000)
        }
      );

      if (response.ok) {
        entry.sentToCloud = true;
        this.saveToDisk();
      }
    } catch {
      // Fallo de telemetría nunca debe provocar otro error ni bloquear la app
    }
  }

  public async flushPendingTelemetry(): Promise<void> {
    if (this.pendingUploads.size === 0) return;
    await Promise.allSettled(Array.from(this.pendingUploads));
  }

  public getRecent(limit = 30, severityFilter?: DiagnosticSeverity): IDiagnosticEntry[] {
    const safeLimit = Math.min(150, Math.max(1, limit || 30));
    const filtered = severityFilter
      ? this.entries.filter((e) => e.severity === severityFilter)
      : this.entries;
    return filtered.slice(-safeLimit).reverse().map((e) => ({ ...e }));
  }

  public clearLocal(): void {
    this.entries = [];
    this.saveToDisk();
  }
}

export const diagnosticsCollector = DiagnosticsCollector.getInstance();
