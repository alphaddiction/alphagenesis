import { DiscordExecutor, DiscordFetchProvider } from '../executors/discord-executor';
import {
  discordGuildStore,
  DiscordStreamPlatform,
  IDiscordGuildConfig,
  IDiscordStreamWatcher
} from './discord-guild-store';

export interface IStreamLiveResult {
  ok: boolean;
  live: boolean;
  blockedByAntiBot?: boolean;
  streamKey?: string;
  title?: string;
  gameOrCategory?: string;
  viewerCount?: number;
  url: string;
  thumbnailUrl?: string;
  avatarUrl?: string;
  statusText: string;
}

interface TwitchAppTokenCache {
  token: string;
  expiresAtMs: number;
}

const twitchTokenCache = new Map<string, TwitchAppTokenCache>();

const PLATFORM_META: Record<
  DiscordStreamPlatform,
  { label: string; color: number; baseUrl: (handle: string) => string }
> = {
  twitch: {
    label: 'Twitch',
    color: 0x9146ff,
    baseUrl: (h) => `https://www.twitch.tv/${encodeURIComponent(h)}`
  },
  youtube: {
    label: 'YouTube',
    color: 0xff0000,
    baseUrl: (h) =>
      h.startsWith('UC')
        ? `https://www.youtube.com/channel/${encodeURIComponent(h)}/live`
        : `https://www.youtube.com/@${encodeURIComponent(h.replace(/^@/, ''))}/live`
  },
  kick: {
    label: 'Kick',
    color: 0x53fc18,
    baseUrl: (h) => `https://kick.com/${encodeURIComponent(h)}`
  },
  tiktok: {
    label: 'TikTok',
    color: 0xfe2c55,
    baseUrl: (h) => `https://www.tiktok.com/@${encodeURIComponent(h.replace(/^@/, ''))}/live`
  }
};

export function resetStreamMonitorCacheForTests(): void {
  twitchTokenCache.clear();
}

async function parseJsonResponse<T>(res: Awaited<ReturnType<DiscordFetchProvider>>): Promise<T> {
  const raw = await res.text();
  return JSON.parse(raw) as T;
}

/**
 * Normaliza handles o URLs completas de Twitch, YouTube, Kick y TikTok.
 */
export function normalizeStreamTarget(
  platform: DiscordStreamPlatform,
  rawInput: string
): string {
  let clean = String(rawInput || '').trim();
  if (!clean) return '';

  try {
    if (/^https?:\/\//i.test(clean)) {
      const parsed = new URL(clean);
      const parts = parsed.pathname.split('/').filter(Boolean);
      if (platform === 'youtube') {
        if (parts[0] === 'channel' && parts[1]) return parts[1];
        if (parts[0] && parts[0].startsWith('@')) return parts[0].slice(1);
        if (parts[0]) return parts[0].replace(/^@/, '');
      } else if (platform === 'tiktok') {
        const atPart = parts.find((p) => p.startsWith('@'));
        if (atPart) return atPart.slice(1).toLowerCase();
        if (parts[0]) return parts[0].replace(/^@/, '').toLowerCase();
      } else if (parts[0]) {
        return parts[0].replace(/^@/, '').toLowerCase();
      }
    }
  } catch {}

  clean = clean.replace(/^@+/, '').replace(/\/live$/i, '').replace(/\/+$/, '');
  return platform === 'youtube' && clean.startsWith('UC') ? clean : clean.toLowerCase();
}

function getPlatformMeta(platform: DiscordStreamPlatform) {
  return PLATFORM_META[platform] || PLATFORM_META.twitch;
}

function buildPlatformUrl(platform: DiscordStreamPlatform, handle: string, streamKey?: string): string {
  if (platform === 'youtube' && streamKey && /^[a-zA-Z0-9_-]{8,16}$/.test(streamKey)) {
    return `https://www.youtube.com/watch?v=${streamKey}`;
  }
  return getPlatformMeta(platform).baseUrl(handle);
}

async function resolveTwitchAppToken(
  clientId: string,
  clientSecret: string,
  fetchFn: DiscordFetchProvider
): Promise<string> {
  const cacheKey = `${clientId}:${clientSecret.slice(0, 6)}`;
  const cached = twitchTokenCache.get(cacheKey);
  if (cached && cached.expiresAtMs - Date.now() > 60_000) {
    return cached.token;
  }

  const body = new URLSearchParams({
    client_id: clientId,
    client_secret: clientSecret,
    grant_type: 'client_credentials'
  });
  const res = await fetchFn('https://id.twitch.tv/oauth2/token', {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: body.toString(),
    signal: AbortSignal.timeout(15000)
  });
  if (!res.ok) {
    const errText = await res.text().catch(() => '');
    throw new Error(`Twitch OAuth ${res.status}: ${errText.slice(0, 140)}`);
  }
  const data = await parseJsonResponse<{ access_token?: string; expires_in?: number }>(res);
  if (!data?.access_token) {
    throw new Error('Twitch OAuth no devolvió access_token.');
  }
  const expiresMs = Math.max(Number(data.expires_in || 3600), 120) * 1000;
  twitchTokenCache.set(cacheKey, {
    token: data.access_token,
    expiresAtMs: Date.now() + expiresMs
  });
  return data.access_token;
}

async function checkTwitchLive(
  handle: string,
  cfg: IDiscordGuildConfig,
  fetchFn: DiscordFetchProvider
): Promise<IStreamLiveResult> {
  const url = buildPlatformUrl('twitch', handle);
  const clientId = String(cfg.streams?.twitchClientId || '').trim();
  const clientSecret = String(cfg.streams?.twitchClientSecret || '').trim();
  if (!clientId || !clientSecret) {
    return {
      ok: false,
      live: false,
      url,
      statusText:
        'Falta configurar Twitch Client ID y Secret desde Discord (`/directos config_twitch` o en `/alpha-config` página Directos).'
    };
  }

  const token = await resolveTwitchAppToken(clientId, clientSecret, fetchFn);
  const res = await fetchFn(
    `https://api.twitch.tv/helix/streams?user_login=${encodeURIComponent(handle)}`,
    {
      method: 'GET',
      headers: {
        'Client-ID': clientId,
        Authorization: `Bearer ${token}`
      },
      signal: AbortSignal.timeout(15000)
    }
  );
  if (!res.ok) {
    return {
      ok: false,
      live: false,
      url,
      statusText: `Twitch API error HTTP ${res.status}`
    };
  }

  const json = await parseJsonResponse<{
    data?: Array<{
      id?: string;
      user_name?: string;
      game_name?: string;
      title?: string;
      viewer_count?: number;
      thumbnail_url?: string;
      started_at?: string;
    }>;
  }>(res);
  const active = Array.isArray(json.data) ? json.data[0] : undefined;
  if (!active || !active.id) {
    return { ok: true, live: false, url, statusText: 'Offline en Twitch' };
  }

  const thumb = active.thumbnail_url
    ? active.thumbnail_url.replace('{width}', '1280').replace('{height}', '720') +
      `?cb=${Date.now()}`
    : undefined;

  return {
    ok: true,
    live: true,
    streamKey: `tw_${active.id}`,
    title: active.title || `Directo de ${active.user_name || handle}`,
    gameOrCategory: active.game_name || 'Just Chatting',
    viewerCount: typeof active.viewer_count === 'number' ? active.viewer_count : undefined,
    url,
    thumbnailUrl: thumb,
    statusText: 'EN DIRECTO en Twitch'
  };
}

async function checkYouTubeLive(
  handle: string,
  fetchFn: DiscordFetchProvider
): Promise<IStreamLiveResult> {
  const pageUrl = buildPlatformUrl('youtube', handle);
  const res = await fetchFn(pageUrl, {
    method: 'GET',
    headers: {
      'User-Agent': 'Mozilla/5.0 (compatible; AlphaGenesisBot/1.0)',
      'Accept-Language': 'es-ES,es;q=0.9,en;q=0.8'
    },
    signal: AbortSignal.timeout(15000)
  });

  if (!res.ok) {
    return {
      ok: false,
      live: false,
      url: pageUrl,
      statusText: `YouTube HTTP ${res.status}`
    };
  }

  const html = await res.text();
  const hasLiveSignal =
    /"isLiveNow"\s*:\s*true/i.test(html) ||
    (/"isLive"\s*:\s*true/i.test(html) && /"liveBroadcastDetails"/i.test(html));

  if (!hasLiveSignal) {
    return { ok: true, live: false, url: pageUrl, statusText: 'Sin directo activo en YouTube' };
  }

  const videoIdMatch =
    html.match(/"videoId"\s*:\s*"([a-zA-Z0-9_-]{8,16})"/) ||
    html.match(/<link rel="canonical" href="https:\/\/www\.youtube\.com\/watch\?v=([a-zA-Z0-9_-]{8,16})"/);
  const videoId = videoIdMatch ? videoIdMatch[1] : undefined;
  const titleMatch =
    html.match(/<meta property="og:title" content="([^"]+)"/i) ||
    html.match(/<title>([^<]+)<\/title>/i);
  const cleanTitle = titleMatch ? titleMatch[1].replace(/\s*-\s*YouTube$/i, '').trim() : `Directo de ${handle}`;

  return {
    ok: true,
    live: true,
    streamKey: videoId ? `yt_${videoId}` : `yt_${handle}_${new Date().toISOString().slice(0, 13)}`,
    title: cleanTitle,
    gameOrCategory: 'YouTube Live',
    url: buildPlatformUrl('youtube', handle, videoId),
    thumbnailUrl: videoId ? `https://i.ytimg.com/vi/${videoId}/hqdefault.jpg` : undefined,
    statusText: 'EN DIRECTO en YouTube'
  };
}

async function checkKickLive(
  handle: string,
  fetchFn: DiscordFetchProvider
): Promise<IStreamLiveResult> {
  const url = buildPlatformUrl('kick', handle);
  const res = await fetchFn(`https://kick.com/api/v2/channels/${encodeURIComponent(handle)}`, {
    method: 'GET',
    headers: {
      Accept: 'application/json',
      'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AlphaGenesisBot/1.0'
    },
    signal: AbortSignal.timeout(15000)
  });

  if (res.status === 403 || res.status === 429 || res.headers?.get?.('cf-mitigated')) {
    return {
      ok: false,
      live: false,
      blockedByAntiBot: true,
      url,
      statusText:
        'Kick aplicó protección anti-bot/Cloudflare a la consulta automática. Usa `/directos anunciar` como aviso directo.'
    };
  }
  if (!res.ok) {
    return {
      ok: false,
      live: false,
      url,
      statusText: `Kick API HTTP ${res.status}`
    };
  }

  type KickApiPayload = {
    user?: { profile_pic?: string };
    livestream?: {
      id?: number | string;
      session_title?: string;
      viewer_count?: number;
      thumbnail?: { url?: string };
      categories?: Array<{ name?: string }>;
    } | null;
  };
  let data: KickApiPayload | null = null;

  try {
    data = await parseJsonResponse<KickApiPayload>(res);
  } catch {
    return {
      ok: false,
      live: false,
      blockedByAntiBot: true,
      url,
      statusText: 'Respuesta no JSON de Kick (posible reto anti-bot).'
    };
  }

  if (!data?.livestream) {
    return { ok: true, live: false, url, statusText: 'Offline en Kick' };
  }

  const ls = data.livestream;
  return {
    ok: true,
    live: true,
    streamKey: ls.id ? `kk_${ls.id}` : `kk_${handle}`,
    title: ls.session_title || `Directo de ${handle} en Kick`,
    gameOrCategory: ls.categories?.[0]?.name || 'Kick Live',
    viewerCount: typeof ls.viewer_count === 'number' ? ls.viewer_count : undefined,
    url,
    thumbnailUrl: ls.thumbnail?.url,
    avatarUrl: data.user?.profile_pic,
    statusText: 'EN DIRECTO en Kick'
  };
}

async function checkTikTokLive(
  handle: string,
  fetchFn: DiscordFetchProvider
): Promise<IStreamLiveResult> {
  const url = buildPlatformUrl('tiktok', handle);
  const res = await fetchFn(url, {
    method: 'GET',
    headers: {
      'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AlphaGenesisBot/1.0',
      'Accept-Language': 'es-ES,es;q=0.9'
    },
    signal: AbortSignal.timeout(15000)
  });

  if (res.status === 403 || res.status === 429) {
    return {
      ok: false,
      live: false,
      blockedByAntiBot: true,
      url,
      statusText:
        'TikTok bloqueó la comprobación automática (anti-bot). Usa `/directos anunciar` al empezar directo.'
    };
  }
  if (!res.ok) {
    return { ok: false, live: false, url, statusText: `TikTok HTTP ${res.status}` };
  }

  const bodyText = await res.text();
  if (/captcha|verify|waf/i.test(bodyText) && !/"liveRoom"/i.test(bodyText)) {
    return {
      ok: false,
      live: false,
      blockedByAntiBot: true,
      url,
      statusText:
        'TikTok devolvió verificación anti-bot sin sesión. Usa `/directos anunciar` cuando abras directo.'
    };
  }

  const roomMatch = bodyText.match(/"roomId"\s*:\s*"(\d+)"/);
  const statusMatch = bodyText.match(/"status"\s*:\s*(\d+)/);
  const isLive = Boolean(roomMatch && (!statusMatch || Number(statusMatch[1]) === 2));
  if (!isLive) {
    return { ok: true, live: false, url, statusText: 'Sin directo activo en TikTok' };
  }

  const titleMatch = bodyText.match(/"title"\s*:\s*"([^"]{2,160})"/);
  return {
    ok: true,
    live: true,
    streamKey: `tt_${roomMatch?.[1] || handle}`,
    title: titleMatch ? titleMatch[1] : `Live en TikTok de @${handle}`,
    gameOrCategory: 'TikTok Live',
    url,
    statusText: 'EN DIRECTO en TikTok'
  };
}

/**
 * Consulta si un creador configurado está emitiendo en directo en su plataforma.
 */
export async function checkWatcherLiveStatus(
  watcher: IDiscordStreamWatcher,
  guildCfg: IDiscordGuildConfig,
  fetchOverride?: DiscordFetchProvider
): Promise<IStreamLiveResult> {
  const fetchFn = fetchOverride || DiscordExecutor.getFetchForTests?.() || globalThis.fetch;
  if (typeof fetchFn !== 'function') {
    return {
      ok: false,
      live: false,
      url: buildPlatformUrl(watcher.platform, watcher.handle),
      statusText: 'Fetch no disponible'
    };
  }

  try {
    switch (watcher.platform) {
      case 'twitch':
        return await checkTwitchLive(watcher.handle, guildCfg, fetchFn);
      case 'youtube':
        return await checkYouTubeLive(watcher.handle, fetchFn);
      case 'kick':
        return await checkKickLive(watcher.handle, fetchFn);
      case 'tiktok':
        return await checkTikTokLive(watcher.handle, fetchFn);
      default:
        return {
          ok: false,
          live: false,
          url: buildPlatformUrl(watcher.platform, watcher.handle),
          statusText: 'Plataforma no soportada'
        };
    }
  } catch (err: unknown) {
    return {
      ok: false,
      live: false,
      url: buildPlatformUrl(watcher.platform, watcher.handle),
      statusText: err instanceof Error ? err.message : 'Error consultando plataforma'
    };
  }
}

export function formatMentionToken(mentionRoleId?: string): {
  text: string;
  allowedMentions: Record<string, unknown>;
} {
  const clean = String(mentionRoleId || '').trim();
  if (!clean) {
    return { text: '', allowedMentions: { parse: [] } };
  }
  if (clean === 'everyone') {
    return { text: '@everyone', allowedMentions: { parse: ['everyone'] } };
  }
  if (clean === 'here') {
    return { text: '@here', allowedMentions: { parse: ['everyone'] } };
  }
  return {
    text: `<@&${clean}>`,
    allowedMentions: { parse: [], roles: [clean] }
  };
}

export function buildStreamLiveAnnouncementPayload(
  watcher: IDiscordStreamWatcher,
  info: IStreamLiveResult
): Record<string, unknown> {
  const meta = getPlatformMeta(watcher.platform);
  const mention = formatMentionToken(watcher.mentionRoleId);
  const template =
    watcher.customMessage ||
    '🔴 **{streamer}** está en directo en **{platform}** {mention}\n**{title}**\n{url}';

  const content = template
    .replace(/\{streamer\}/gi, watcher.displayName || watcher.handle)
    .replace(/\{platform\}/gi, meta.label)
    .replace(/\{title\}/gi, info.title || `Directo de ${watcher.displayName || watcher.handle}`)
    .replace(/\{game\}/gi, info.gameOrCategory || meta.label)
    .replace(/\{url\}/gi, info.url)
    .replace(/\{mention\}/gi, mention.text)
    .replace(/\s+\n/g, '\n')
    .trim()
    .slice(0, 1950);

  const embed: Record<string, unknown> = {
    title: `🔴 ${watcher.displayName || watcher.handle} está EN DIRECTO en ${meta.label}`,
    url: info.url,
    description: info.title || `¡Únete ahora al directo en ${meta.label}!`,
    color: meta.color,
    fields: [
      ...(info.gameOrCategory
        ? [{ name: '🎮 Categoría / Juego', value: info.gameOrCategory, inline: true }]
        : []),
      ...(typeof info.viewerCount === 'number'
        ? [{ name: '👀 Espectadores', value: String(info.viewerCount), inline: true }]
        : []),
      { name: '📺 Plataforma', value: meta.label, inline: true }
    ],
    footer: { text: `Alpha Stream Alerts · ${meta.label}` },
    timestamp: new Date().toISOString()
  };

  if (info.thumbnailUrl) {
    embed.image = { url: info.thumbnailUrl };
  }
  if (info.avatarUrl) {
    embed.thumbnail = { url: info.avatarUrl };
  }

  return {
    content,
    embeds: [embed],
    allowed_mentions: mention.allowedMentions,
    components: [
      {
        type: 1,
        components: [
          {
            type: 2,
            style: 5,
            label: `Ver en ${meta.label}`,
            url: info.url
          }
        ]
      }
    ]
  };
}

/**
 * Envía el aviso de directo a Discord evitando duplicados en cortes breves o misma sesión.
 */
export async function pollGuildStreamWatchers(params: {
  token: string;
  guildId: string;
  forceManualWatcherId?: string;
  fetchOverride?: DiscordFetchProvider;
}): Promise<{
  checked: number;
  notified: number;
  details: Array<{ watcherId: string; handle: string; platform: string; live: boolean; statusText: string }>;
}> {
  const cfg = discordGuildStore.getGuildConfig(params.guildId);
  if (!cfg.streams?.enabled || !Array.isArray(cfg.streams.watchers) || cfg.streams.watchers.length === 0) {
    return { checked: 0, notified: 0, details: [] };
  }

  let changed = false;
  let checked = 0;
  let notified = 0;
  const details: Array<{
    watcherId: string;
    handle: string;
    platform: string;
    live: boolean;
    statusText: string;
  }> = [];

  const updatedWatchers = [...cfg.streams.watchers];
  for (let i = 0; i < updatedWatchers.length; i++) {
    const w = updatedWatchers[i];
    if (!w.enabled) continue;
    if (params.forceManualWatcherId && w.id !== params.forceManualWatcherId) continue;

    const targetChannel = w.channelId || cfg.streams.defaultChannelId;
    if (!targetChannel) continue;

    checked++;
    const liveRes = await checkWatcherLiveStatus(w, cfg, params.fetchOverride);
    const nowIso = new Date().toISOString();

    const wasRecentlyNotified =
      w.lastNotifiedAt && Date.now() - Date.parse(w.lastNotifiedAt) < 8 * 60 * 1000;
    const isSameStreamSession =
      Boolean(liveRes.streamKey && w.lastStreamKey && liveRes.streamKey === w.lastStreamKey);

    let nextWatcher: IDiscordStreamWatcher = {
      ...w,
      lastCheckAt: nowIso,
      lastCheckStatus: liveRes.statusText
    };

    if (liveRes.ok && liveRes.live) {
      const shouldNotify = !w.isLive && !isSameStreamSession && !wasRecentlyNotified;
      nextWatcher.isLive = true;
      if (liveRes.streamKey) nextWatcher.lastStreamKey = liveRes.streamKey;
      if (!w.lastStartedAt) nextWatcher.lastStartedAt = nowIso;

      if (shouldNotify) {
        const payload = buildStreamLiveAnnouncementPayload(
          {
            ...nextWatcher,
            channelId: targetChannel,
            mentionRoleId: nextWatcher.mentionRoleId || cfg.streams.defaultMentionRoleId
          },
          liveRes
        );
        await DiscordExecutor.apiRequest(
          params.token,
          `/channels/${targetChannel}/messages`,
          { method: 'POST', body: payload },
          params.fetchOverride
        );
        nextWatcher.lastNotifiedAt = nowIso;
        notified++;
      }
    } else if (liveRes.ok && !liveRes.live) {
      nextWatcher.isLive = false;
      nextWatcher.lastStartedAt = undefined;
    }

    updatedWatchers[i] = nextWatcher;
    changed = true;
    details.push({
      watcherId: nextWatcher.id,
      handle: nextWatcher.handle,
      platform: nextWatcher.platform,
      live: liveRes.live,
      statusText: liveRes.statusText
    });
  }

  if (changed) {
    discordGuildStore.updateGuildConfig(params.guildId, {
      streams: {
        ...cfg.streams,
        watchers: updatedWatchers
      }
    });
  }

  return { checked, notified, details };
}

/**
 * Publica inmediatamente un aviso de directo manualmente (/directos anunciar) o por orden de IA.
 */
export async function announceStreamLiveManually(params: {
  token: string;
  guildId: string;
  platform: DiscordStreamPlatform;
  handleInput: string;
  channelId: string;
  title?: string;
  gameOrCategory?: string;
  mentionRoleId?: string;
  customUrl?: string;
  fetchOverride?: DiscordFetchProvider;
}): Promise<{ url: string; messageId?: string }> {
  const handle = normalizeStreamTarget(params.platform, params.handleInput) || params.handleInput.trim();
  const cfg = discordGuildStore.getGuildConfig(params.guildId);
  const existing = cfg.streams.watchers.find(
    (w) => w.platform === params.platform && w.handle === handle
  );
  const url = params.customUrl || buildPlatformUrl(params.platform, handle);

  const syntheticWatcher: IDiscordStreamWatcher = existing || {
    id: `manual_${params.platform}_${handle}`,
    platform: params.platform,
    handle,
    displayName: handle,
    channelId: params.channelId,
    mentionRoleId: params.mentionRoleId || cfg.streams.defaultMentionRoleId,
    customMessage:
      '🔴 **{streamer}** acaba de empezar directo en **{platform}** {mention}\n**{title}**\n{url}',
    enabled: true,
    isLive: true
  };

  const payload = buildStreamLiveAnnouncementPayload(
    {
      ...syntheticWatcher,
      mentionRoleId: params.mentionRoleId ?? syntheticWatcher.mentionRoleId
    },
    {
      ok: true,
      live: true,
      url,
      title: params.title || `Directo de ${syntheticWatcher.displayName} en ${getPlatformMeta(params.platform).label}`,
      gameOrCategory: params.gameOrCategory || getPlatformMeta(params.platform).label,
      statusText: 'Anunciado manualmente'
    }
  );

  const sent = (await DiscordExecutor.apiRequest(
    params.token,
    `/channels/${params.channelId}/messages`,
    { method: 'POST', body: payload },
    params.fetchOverride
  )) as { id?: string };

  return { url, messageId: sent?.id };
}
