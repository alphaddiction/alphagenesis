import { serviceRegistry } from '../genesis-core/service-registry';
import { isEmotionalLabelOrDiagnosis } from '../persona-engine/affective-cues';

export interface CloudSharedMemoryItem {
  id: string;
  category: string;
  title: string;
  content: string;
  source: 'desktop' | 'android' | 'unknown';
  importance: number;
  createdAt: string;
  updatedAt: string;
}

interface CloudSyncConfigSnapshot {
  gatewayUrl: string;
  token: string;
  deviceId: string;
  persistentMemoryAllowed: boolean;
}

let cachedItems: CloudSharedMemoryItem[] = [];
let cachedAtMs = 0;
let cachedTokenHashHint = '';
const CACHE_TTL_MS = 45_000;

function resolveDesktopDeviceId(): string {
  try {
    const { voiceProfileManager } = require('../voice/voice-profile-manager');
    const ctx = voiceProfileManager?.getRuntimeContext?.();
    if (ctx?.deviceId) return String(ctx.deviceId);
  } catch {}
  try {
    const os = require('os');
    const crypto = require('crypto');
    let osUser = 'user';
    try {
      osUser = os.userInfo().username || 'user';
    } catch {}
    const raw = `${os.hostname() || 'unknown-host'}|${osUser}|${os.platform()}|${os.arch()}`;
    return `dev_${crypto.createHash('sha256').update(raw).digest('hex').slice(0, 12)}`;
  } catch {
    return 'dev_desktop';
  }
}

function getRuntimeSyncConfig(): CloudSyncConfigSnapshot | null {
  try {
    const cfgMgr = serviceRegistry.get<{ get?: <T>(key: string, fallback?: T) => T }>('core:config-manager');
    if (!cfgMgr?.get) return null;
    const consents = cfgMgr.get<{ persistentMemory?: boolean }>('userConsents');
    if (consents && consents.persistentMemory === false) {
      return null;
    }
    const token = String(cfgMgr.get<string>('cloudGatewayToken') || '').trim();
    if (!token) return null;
    const gatewayUrl = String(
      cfgMgr.get<string>('cloudGatewayUrl') || 'https://alpha-cloud-gateway.alphagenesis.workers.dev'
    )
      .trim()
      .replace(/\/+$/, '');
    return {
      gatewayUrl,
      token,
      deviceId: resolveDesktopDeviceId(),
      persistentMemoryAllowed: true
    };
  } catch {
    return null;
  }
}

export async function fetchSharedCloudMemories(options?: {
  forceRefresh?: boolean;
  queryText?: string;
  limit?: number;
}): Promise<CloudSharedMemoryItem[]> {
  const cfg = getRuntimeSyncConfig();
  if (!cfg) return [];

  const tokenHint = cfg.token.slice(-8);
  const now = Date.now();
  if (
    !options?.forceRefresh &&
    cachedTokenHashHint === tokenHint &&
    now - cachedAtMs < CACHE_TTL_MS &&
    cachedItems.length > 0
  ) {
    return filterAndLimit(cachedItems, options?.queryText, options?.limit);
  }

  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 2500);
  try {
    const res = await fetch(`${cfg.gatewayUrl}/v1/memory`, {
      method: 'GET',
      headers: {
        Authorization: `Bearer ${cfg.token}`,
        'X-Alpha-Device-Id': cfg.deviceId,
        'X-Alpha-Platform': 'windows'
      },
      signal: controller.signal
    });
    if (!res.ok) return [];
    const payload = (await res.json()) as { items?: CloudSharedMemoryItem[] };
    const items = Array.isArray(payload?.items) ? payload.items : [];
    cachedItems = items;
    cachedAtMs = Date.now();
    cachedTokenHashHint = tokenHint;
    return filterAndLimit(items, options?.queryText, options?.limit);
  } catch {
    return filterAndLimit(cachedItems, options?.queryText, options?.limit);
  } finally {
    clearTimeout(timeout);
  }
}

export async function pushSharedCloudMemory(entry: {
  id?: string;
  category?: string;
  title?: string;
  content: string;
  importance?: number;
}): Promise<boolean> {
  const cfg = getRuntimeSyncConfig();
  if (!cfg) return false;
  const cleanTitle = String(entry.title || '').trim();
  const cleanContent = String(entry.content || '').trim().slice(0, 500);
  if (!cleanContent) return false;
  if (isEmotionalLabelOrDiagnosis(cleanTitle) || isEmotionalLabelOrDiagnosis(cleanContent)) {
    return false;
  }

  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 3000);
  try {
    const res = await fetch(`${cfg.gatewayUrl}/v1/memory`, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${cfg.token}`,
        'Content-Type': 'application/json',
        'X-Alpha-Device-Id': cfg.deviceId,
        'X-Alpha-Platform': 'windows'
      },
      body: JSON.stringify({
        id: entry.id,
        category: entry.category || 'Knowledge',
        title: String(entry.title || cleanContent.slice(0, 60)).slice(0, 120),
        content: cleanContent,
        source: 'desktop',
        importance: entry.importance ?? 7
      }),
      signal: controller.signal
    });
    if (!res.ok) return false;
    const payload = (await res.json()) as { items?: CloudSharedMemoryItem[] };
    if (Array.isArray(payload?.items)) {
      cachedItems = payload.items;
      cachedAtMs = Date.now();
      cachedTokenHashHint = cfg.token.slice(-8);
    }
    return true;
  } catch {
    return false;
  } finally {
    clearTimeout(timeout);
  }
}

export function resetSharedCloudMemoryCache(): void {
  cachedItems = [];
  cachedAtMs = 0;
  cachedTokenHashHint = '';
}

function filterAndLimit(
  items: CloudSharedMemoryItem[],
  queryText?: string,
  limit = 6
): CloudSharedMemoryItem[] {
  const cleanQuery = (queryText || '').trim().toLowerCase();
  if (!cleanQuery) return items.slice(0, limit);
  const terms = cleanQuery
    .split(/\s+/)
    .filter((t) => t.length >= 3);
  if (terms.length === 0) return items.slice(0, limit);

  const scored = items.map((item) => {
    const hay = `${item.title} ${item.content} ${item.category}`.toLowerCase();
    let score = item.source === 'android' ? 1 : 0; // Ligera prioridad a recuerdos capturados en movilidad
    for (const term of terms) {
      if (hay.includes(term)) score += 3;
    }
    return { item, score };
  });

  return scored
    .sort((a, b) => b.score - a.score)
    .slice(0, limit)
    .map((s) => s.item);
}
