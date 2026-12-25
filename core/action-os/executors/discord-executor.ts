import { IAction, IActionExecutor } from '../contracts/types';
import { googleAIProvider } from '../../ai-provider-os';
import { serviceRegistry } from '../../genesis-core/service-registry';
import {
  DiscordBannerAnimationStyle,
  DiscordBannerEngine,
  DiscordBannerMotif,
  DiscordBannerTheme,
  inferBannerVisualSpecFromPrompt
} from '../discord/discord-banner-engine';

export type DiscordFetchResponse = {
  ok: boolean;
  status: number;
  headers?: { get?(name: string): string | null };
  text(): Promise<string>;
  arrayBuffer?: () => Promise<ArrayBuffer>;
};

export type DiscordBannerArtGenerator = (prompt: string, aspectRatio: string) => Promise<{
  mimeType: string;
  base64Data: string;
} | null>;

export type DiscordFetchProvider = (
  url: string,
  init?: RequestInit
) => Promise<DiscordFetchResponse>;

export type DiscordTokenResolver = () => string;

interface ConfigManagerLike {
  get(key: string): unknown;
}

export interface DiscordEmbedFieldInput {
  name: string;
  value: string;
  inline?: boolean;
}

export interface DiscordEmbedInput {
  title?: string;
  description?: string;
  color?: string | number;
  footer?: string;
  thumbnailUrl?: string;
  imageUrl?: string;
  fields?: DiscordEmbedFieldInput[];
}

export interface DiscordOverwriteInput {
  target: string; // '@everyone', nombre de rol o roleId snowflake
  preset?: 'hidden' | 'read_only' | 'full_access';
  allow?: string | string[] | number;
  deny?: string | string[] | number;
}

export interface DiscordBlueprintRoleInput {
  name: string;
  color?: string | number;
  hoist?: boolean;
  mentionable?: boolean;
  permissions?: string | string[] | number;
}

export interface DiscordBlueprintChannelMessageInput {
  content?: string;
  embeds?: DiscordEmbedInput[];
  pin?: boolean;
}

export interface DiscordBlueprintChannelInput {
  name: string;
  type?: 'text' | 'voice' | 'announcement' | 'forum';
  topic?: string;
  slowmodeSeconds?: number;
  userLimit?: number;
  nsfw?: boolean;
  visibility?: 'public' | 'read_only' | 'private_roles' | 'staff_only';
  allowedRoles?: string[];
  overwrites?: DiscordOverwriteInput[];
  initialMessage?: DiscordBlueprintChannelMessageInput;
}

export interface DiscordBlueprintCategoryInput {
  name: string;
  visibility?: 'public' | 'read_only' | 'private_roles' | 'staff_only';
  allowedRoles?: string[];
  overwrites?: DiscordOverwriteInput[];
  channels: DiscordBlueprintChannelInput[];
}

interface DiscordApiRole {
  id: string;
  name: string;
  color: number;
  hoist?: boolean;
  mentionable?: boolean;
  position?: number;
  managed?: boolean;
  permissions?: string;
}

interface DiscordApiChannel {
  id: string;
  name: string;
  type: number;
  parent_id?: string | null;
  position?: number;
  topic?: string | null;
}

export interface IDiscordMemberSummary {
  userId: string;
  username: string;
  globalName?: string;
  nick?: string;
  displayName: string;
  bot: boolean;
  roleIds: string[];
}

export interface IDiscordManageMemberRoleResult {
  ok: true;
  action: 'add' | 'remove';
  guildId: string;
  userId: string;
  memberDisplay: string;
  username: string;
  roleId: string;
  roleName: string;
  alreadyInState: boolean;
  roleIdsAfter: string[];
  reason?: string;
}

const DISCORD_API_BASE = 'https://discord.com/api/v10';
const DISCORD_USER_AGENT = 'DiscordBot (https://alphagenesis.local, 1.0)';
const SNOWFLAKE_RE = /^\d{15,22}$/;
const MAX_READ_MESSAGES = 50;

// Flags de permisos Discord API v10 (usando BigInt dinámico para superar 32 bits sin requerir ES2020)
const bitFlag = (shift: number): bigint => BigInt(1) << BigInt(shift);

const DISCORD_PERMISSION_FLAGS: Record<string, bigint> = {
  KICK_MEMBERS: bitFlag(1),
  BAN_MEMBERS: bitFlag(2),
  ADMINISTRATOR: bitFlag(3),
  MANAGE_CHANNELS: bitFlag(4),
  MANAGE_GUILD: bitFlag(5),
  ADD_REACTIONS: bitFlag(6),
  VIEW_AUDIT_LOG: bitFlag(7),
  PRIORITY_SPEAKER: bitFlag(8),
  STREAM: bitFlag(9),
  VIEW_CHANNEL: bitFlag(10),
  SEND_MESSAGES: bitFlag(11),
  SEND_TTS_MESSAGES: bitFlag(12),
  MANAGE_MESSAGES: bitFlag(13),
  EMBED_LINKS: bitFlag(14),
  ATTACH_FILES: bitFlag(15),
  READ_MESSAGE_HISTORY: bitFlag(16),
  MENTION_EVERYONE: bitFlag(17),
  USE_EXTERNAL_EMOJIS: bitFlag(18),
  CONNECT: bitFlag(20),
  SPEAK: bitFlag(21),
  MUTE_MEMBERS: bitFlag(22),
  DEAFEN_MEMBERS: bitFlag(23),
  MOVE_MEMBERS: bitFlag(24),
  MANAGE_NICKNAMES: bitFlag(27),
  MANAGE_ROLES: bitFlag(28),
  MANAGE_WEBHOOKS: bitFlag(29),
  CREATE_PUBLIC_THREADS: bitFlag(35),
  CREATE_PRIVATE_THREADS: bitFlag(36),
  SEND_MESSAGES_IN_THREADS: bitFlag(38),
  MODERATE_MEMBERS: bitFlag(40)
};

const NAMED_COLORS: Record<string, number> = {
  red: 0xef4444,
  rojo: 0xef4444,
  orange: 0xf97316,
  naranja: 0xf97316,
  gold: 0xf59e0b,
  oro: 0xf59e0b,
  yellow: 0xeab308,
  amarillo: 0xeab308,
  green: 0x22c55e,
  verde: 0x22c55e,
  emerald: 0x10b981,
  esmeralda: 0x10b981,
  cyan: 0x06b6d4,
  cian: 0x06b6d4,
  blue: 0x3b82f6,
  azul: 0x3b82f6,
  indigo: 0x6366f1,
  purple: 0xa855f7,
  morado: 0xa855f7,
  violet: 0x8b5cf6,
  pink: 0xec4899,
  rosa: 0xec4899,
  slate: 0x64748b,
  gris: 0x64748b,
  white: 0xf8fafc,
  blanco: 0xf8fafc
};

export function normalizeDiscordBotToken(raw: string): string {
  return String(raw || '')
    .trim()
    .replace(/^Bot\s+/i, '')
    .trim();
}

export function assertDiscordSnowflake(value: unknown, label = 'ID de Discord'): string {
  const clean = String(value ?? '').trim();
  if (!SNOWFLAKE_RE.test(clean)) {
    throw new Error(`${label} inválido ("${clean}"). Debe ser un Snowflake numérico válido de Discord.`);
  }
  return clean;
}

export function parseDiscordColor(input: string | number | undefined, fallback = 0x5865f2): number {
  if (typeof input === 'number' && Number.isFinite(input) && input >= 0) {
    return Math.min(0xffffff, Math.floor(input));
  }
  const clean = String(input || '').trim().toLowerCase();
  if (!clean) return fallback;
  if (clean in NAMED_COLORS) {
    return NAMED_COLORS[clean];
  }
  const hexMatch = /^(?:#|0x)?([0-9a-f]{6})$/i.exec(clean);
  if (hexMatch) {
    return parseInt(hexMatch[1], 16);
  }
  return fallback;
}

function combineFlags(flagNames: string[]): bigint {
  let mask = BigInt(0);
  for (const name of flagNames) {
    const bit = DISCORD_PERMISSION_FLAGS[String(name).trim().toUpperCase()];
    if (bit !== undefined) {
      mask |= bit;
    }
  }
  return mask;
}

export function resolvePermissionBitfield(input: string | string[] | number | undefined): string {
  if (input === undefined || input === null || input === '') {
    return '0';
  }
  if (typeof input === 'number' && Number.isFinite(input) && input >= 0) {
    return String(Math.floor(input));
  }
  if (Array.isArray(input)) {
    return combineFlags(input.map((x) => String(x))).toString();
  }
  const raw = String(input).trim();
  if (/^\d+$/.test(raw)) {
    return raw;
  }

  const key = raw.toLowerCase();
  if (key === 'admin' || key === 'administrator') {
    return DISCORD_PERMISSION_FLAGS.ADMINISTRATOR.toString();
  }
  if (key === 'mod' || key === 'moderator' || key === 'staff') {
    return combineFlags([
      'VIEW_CHANNEL',
      'SEND_MESSAGES',
      'SEND_MESSAGES_IN_THREADS',
      'CREATE_PUBLIC_THREADS',
      'READ_MESSAGE_HISTORY',
      'EMBED_LINKS',
      'ATTACH_FILES',
      'ADD_REACTIONS',
      'MANAGE_MESSAGES',
      'KICK_MEMBERS',
      'MODERATE_MEMBERS',
      'CONNECT',
      'SPEAK',
      'STREAM',
      'MUTE_MEMBERS',
      'MOVE_MEMBERS'
    ]).toString();
  }
  if (key === 'member' || key === 'verified' || key === 'standard') {
    return combineFlags([
      'VIEW_CHANNEL',
      'SEND_MESSAGES',
      'SEND_MESSAGES_IN_THREADS',
      'CREATE_PUBLIC_THREADS',
      'READ_MESSAGE_HISTORY',
      'EMBED_LINKS',
      'ATTACH_FILES',
      'ADD_REACTIONS',
      'CONNECT',
      'SPEAK',
      'STREAM'
    ]).toString();
  }
  if (key === 'readonly' || key === 'read_only') {
    return combineFlags(['VIEW_CHANNEL', 'READ_MESSAGE_HISTORY', 'ADD_REACTIONS']).toString();
  }

  // Permitir cadena separada por comas de flags explícitos
  const parts = raw
    .split(/[,\s|+]+/)
    .map((s) => s.trim())
    .filter(Boolean);
  return combineFlags(parts).toString();
}

function mapChannelTypeToDiscord(type: string | undefined): number {
  switch (String(type || 'text').toLowerCase()) {
    case 'voice':
    case 'voz':
    case '2':
      return 2;
    case 'category':
    case 'categoria':
    case '4':
      return 4;
    case 'announcement':
    case 'announcements':
    case 'news':
    case 'anuncios':
    case '5':
      return 5;
    case 'forum':
    case 'foro':
    case '15':
      return 15;
    case 'text':
    case 'texto':
    case '0':
    default:
      return 0;
  }
}

function formatChannelTypeLabel(typeNum: number): string {
  switch (typeNum) {
    case 2:
      return 'voice';
    case 4:
      return 'category';
    case 5:
      return 'announcement';
    case 15:
      return 'forum';
    case 0:
    default:
      return 'text';
  }
}

function normalizeDiscordSlug(name: string, isTextStyle: boolean): string {
  const clean = String(name || 'canal')
    .trim()
    .slice(0, 95);
  if (!isTextStyle) {
    return clean || 'Sala';
  }
  return (
    clean
      .toLowerCase()
      .normalize('NFD')
      .replace(/[\u0300-\u036f]/g, '')
      .replace(/[^\p{L}\p{N}\s_-]/gu, '')
      .replace(/\s+/g, '-')
      .replace(/-+/g, '-')
      .replace(/^-|-$/g, '') || 'canal'
  );
}

function buildOverwritesFromBlueprint(
  opts: {
    visibility?: 'public' | 'read_only' | 'private_roles' | 'staff_only';
    allowedRoles?: string[];
    overwrites?: DiscordOverwriteInput[];
  },
  roleIdByNameLower: Map<string, string>,
  guildId: string,
  staffRoleIds: string[]
): Array<{ id: string; type: 0; allow: string; deny: string }> {
  const map = new Map<string, { id: string; type: 0; allow: bigint; deny: bigint }>();
  const ensureEntry = (roleId: string) => {
    let entry = map.get(roleId);
    if (!entry) {
      entry = { id: roleId, type: 0, allow: BigInt(0), deny: BigInt(0) };
      map.set(roleId, entry);
    }
    return entry;
  };

  const resolveRoleTargetId = (target: string): string | null => {
    const t = String(target || '').trim();
    if (!t) return null;
    if (t === '@everyone' || t.toLowerCase() === 'everyone') {
      return guildId;
    }
    if (SNOWFLAKE_RE.test(t)) {
      return t;
    }
    return roleIdByNameLower.get(t.toLowerCase()) || null;
  };

  const allowFullBits = combineFlags([
    'VIEW_CHANNEL',
    'SEND_MESSAGES',
    'SEND_MESSAGES_IN_THREADS',
    'CREATE_PUBLIC_THREADS',
    'READ_MESSAGE_HISTORY',
    'EMBED_LINKS',
    'ATTACH_FILES',
    'CONNECT',
    'SPEAK',
    'STREAM'
  ]);
  const readOnlyAllowBits = combineFlags(['VIEW_CHANNEL', 'READ_MESSAGE_HISTORY', 'ADD_REACTIONS']);
  const readOnlyDenyBits = combineFlags([
    'SEND_MESSAGES',
    'SEND_MESSAGES_IN_THREADS',
    'CREATE_PUBLIC_THREADS'
  ]);

  if (opts.visibility === 'read_only') {
    const everyone = ensureEntry(guildId);
    everyone.allow |= readOnlyAllowBits;
    everyone.deny |= readOnlyDenyBits;
    for (const rid of staffRoleIds) {
      const staff = ensureEntry(rid);
      staff.allow |= allowFullBits | DISCORD_PERMISSION_FLAGS.MANAGE_MESSAGES;
    }
  } else if (opts.visibility === 'private_roles' || opts.visibility === 'staff_only') {
    const everyone = ensureEntry(guildId);
    everyone.deny |= DISCORD_PERMISSION_FLAGS.VIEW_CHANNEL;

    const grantedRoleIds = new Set<string>(
      opts.visibility === 'staff_only' ? staffRoleIds : []
    );
    for (const roleName of opts.allowedRoles || []) {
      const resolved = resolveRoleTargetId(roleName);
      if (resolved) grantedRoleIds.add(resolved);
    }
    for (const rid of grantedRoleIds) {
      const entry = ensureEntry(rid);
      entry.allow |= allowFullBits;
    }
  }

  for (const ov of opts.overwrites || []) {
    const roleId = resolveRoleTargetId(ov.target);
    if (!roleId) continue;
    const entry = ensureEntry(roleId);

    if (ov.preset === 'hidden') {
      entry.deny |= DISCORD_PERMISSION_FLAGS.VIEW_CHANNEL;
    } else if (ov.preset === 'read_only') {
      entry.allow |= readOnlyAllowBits;
      entry.deny |= readOnlyDenyBits;
    } else if (ov.preset === 'full_access') {
      entry.allow |= allowFullBits;
    }

    if (ov.allow !== undefined) {
      entry.allow |= BigInt(resolvePermissionBitfield(ov.allow));
    }
    if (ov.deny !== undefined) {
      entry.deny |= BigInt(resolvePermissionBitfield(ov.deny));
    }
  }

  return Array.from(map.values()).map((e) => ({
    id: e.id,
    type: 0,
    allow: e.allow.toString(),
    deny: e.deny.toString()
  }));
}

function formatDiscordEmbeds(embeds: DiscordEmbedInput[] | undefined): Array<Record<string, unknown>> {
  if (!Array.isArray(embeds)) return [];
  return embeds.slice(0, 10).map((emb) => {
    const out: Record<string, unknown> = {};
    if (emb.title) out.title = String(emb.title).slice(0, 256);
    if (emb.description) out.description = String(emb.description).slice(0, 4000);
    if (emb.color !== undefined) out.color = parseDiscordColor(emb.color, 0x7c3aed);
    if (emb.footer) out.footer = { text: String(emb.footer).slice(0, 2000) };
    if (emb.thumbnailUrl) out.thumbnail = { url: String(emb.thumbnailUrl).slice(0, 1024) };
    if (emb.imageUrl) out.image = { url: String(emb.imageUrl).slice(0, 1024) };
    if (Array.isArray(emb.fields) && emb.fields.length > 0) {
      out.fields = emb.fields.slice(0, 25).map((f) => ({
        name: String(f.name || '-').slice(0, 256),
        value: String(f.value || '-').slice(0, 1024),
        inline: Boolean(f.inline)
      }));
    }
    return out;
  });
}

function defaultSleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

/**
 * Ejecutor personal de ActionOS para Discord Bot REST API v10.
 * Permite inspeccionar servidores vacíos donde el bot fue invitado y construir
 * la arquitectura completa (roles, permisos, categorías, canales, embeds y webhooks).
 */
export class DiscordExecutor implements IActionExecutor {
  public executorId = 'discord';
  private static customFetch: DiscordFetchProvider | null = null;
  private static customBannerArtGenerator: DiscordBannerArtGenerator | null = null;
  private static tokenResolver: DiscordTokenResolver | null = null;
  private static sleepFn: (ms: number) => Promise<void> = defaultSleep;

  public static setFetchForTests(fetchFn: DiscordFetchProvider | null): void {
    this.customFetch = fetchFn;
  }

  public static setBannerArtGeneratorForTests(genFn: DiscordBannerArtGenerator | null): void {
    this.customBannerArtGenerator = genFn;
  }

  public static getFetchForTests(): DiscordFetchProvider | null {
    return this.customFetch;
  }

  public static setTokenResolverForTests(resolver: DiscordTokenResolver | null): void {
    this.tokenResolver = resolver;
  }

  public static setSleepForTests(sleepFn: ((ms: number) => Promise<void>) | null): void {
    this.sleepFn = sleepFn || defaultSleep;
  }

  public static resolveConfiguredToken(): string {
    if (DiscordExecutor.tokenResolver) {
      return normalizeDiscordBotToken(DiscordExecutor.tokenResolver());
    }
    try {
      const cfgMgr = serviceRegistry.get<ConfigManagerLike>('core:config-manager');
      const enabled = cfgMgr?.get?.('discordEnabled') === true;
      if (!enabled) {
        return '';
      }
      return normalizeDiscordBotToken(String(cfgMgr?.get?.('discordBotToken') || ''));
    } catch {
      return '';
    }
  }

  public static isConfiguredAndEnabled(): boolean {
    return Boolean(DiscordExecutor.resolveConfiguredToken());
  }

  public static async testConnection(
    rawToken: string,
    fetchOverride?: DiscordFetchProvider
  ): Promise<{
    ok: boolean;
    botId?: string;
    botUsername?: string;
    inviteUrl?: string;
    guildsCount?: number;
    guilds?: Array<{ id: string; name: string; owner: boolean }>;
    error?: string;
  }> {
    const cleanToken = normalizeDiscordBotToken(rawToken);
    if (!cleanToken) {
      return { ok: false, error: 'Introduce tu Bot Token de Discord.' };
    }

    try {
      const me = (await DiscordExecutor.request(
        cleanToken,
        '/users/@me',
        { method: 'GET' },
        fetchOverride
      )) as { id?: string; username?: string; global_name?: string; bot?: boolean };

      if (!me?.id) {
        return { ok: false, error: 'Discord no devolvió un usuario bot válido.' };
      }
      if (me.bot === false) {
        return {
          ok: false,
          error: 'El token no corresponde a una cuenta Bot oficial. Solo se permiten Bot Tokens.'
        };
      }

      let guilds: Array<{ id: string; name: string; owner: boolean }> = [];
      try {
        const guildList = (await DiscordExecutor.request(
          cleanToken,
          '/users/@me/guilds',
          { method: 'GET' },
          fetchOverride
        )) as Array<{ id: string; name: string; owner?: boolean }>;
        if (Array.isArray(guildList)) {
          guilds = guildList.map((g) => ({
            id: String(g.id),
            name: String(g.name || 'Servidor'),
            owner: Boolean(g.owner)
          }));
        }
      } catch {}

      return {
        ok: true,
        botId: String(me.id),
        botUsername: me.global_name || me.username || 'Alpha Discord Bot',
        inviteUrl: `https://discord.com/oauth2/authorize?client_id=${encodeURIComponent(
          String(me.id)
        )}&permissions=8&scope=${encodeURIComponent('bot applications.commands')}`,
        guildsCount: guilds.length,
        guilds
      };
    } catch (err: unknown) {
      const message = err instanceof Error ? err.message : 'No se pudo conectar con Discord API v10.';
      return { ok: false, error: message };
    }
  }

  public static async apiRequest(
    token: string,
    apiPath: string,
    opts: { method?: string; body?: unknown; reason?: string } = {},
    fetchOverride?: DiscordFetchProvider
  ): Promise<unknown> {
    return DiscordExecutor.request(token, apiPath, opts, fetchOverride);
  }

  public static async sendMultipartMessage(
    token: string,
    channelId: string,
    payload: {
      content?: string;
      embeds?: DiscordEmbedInput[];
      components?: unknown[];
      filename: string;
      fileBuffer: Buffer | Uint8Array;
      mimeType: string;
      pin?: boolean;
    },
    fetchOverride?: DiscordFetchProvider
  ): Promise<{ id: string; pinned: boolean }> {
    const fetchFn = fetchOverride || DiscordExecutor.customFetch || globalThis.fetch;
    if (typeof fetchFn !== 'function') {
      throw new Error('Fetch no disponible en este runtime.');
    }
    const cleanToken = normalizeDiscordBotToken(token);
    if (!cleanToken) throw new Error('Bot Token de Discord vacío.');
    const cleanChannelId = assertDiscordSnowflake(channelId, 'channelId');

    const form = new FormData();
    const jsonPayload: Record<string, unknown> = {};
    if (payload.content) jsonPayload.content = String(payload.content).slice(0, 1990);
    const formattedEmbeds = formatDiscordEmbeds(payload.embeds);
    if (formattedEmbeds.length > 0) jsonPayload.embeds = formattedEmbeds;
    if (Array.isArray(payload.components) && payload.components.length > 0) {
      jsonPayload.components = payload.components;
    }
    jsonPayload.attachments = [{ id: 0, filename: payload.filename }];
    form.append('payload_json', JSON.stringify(jsonPayload));

    const uint8Copy = new Uint8Array(payload.fileBuffer);
    form.append('files[0]', new Blob([uint8Copy], { type: payload.mimeType }), payload.filename);

    const res = await fetchFn(`${DISCORD_API_BASE}/channels/${cleanChannelId}/messages`, {
      method: 'POST',
      headers: {
        Authorization: `Bot ${cleanToken}`,
        'User-Agent': DISCORD_USER_AGENT
      },
      body: form as unknown as BodyInit,
      signal: AbortSignal.timeout(25000)
    });

    const rawText = await res.text();
    let parsed: { id?: string; message?: string } = {};
    try {
      parsed = rawText ? (JSON.parse(rawText) as { id?: string; message?: string }) : {};
    } catch {}
    if (!res.ok) {
      throw new Error(`Discord multipart error ${res.status}: ${parsed.message || rawText || 'Error subiendo archivo'}`);
    }

    let pinned = false;
    if (payload.pin && parsed.id) {
      try {
        await DiscordExecutor.request(
          cleanToken,
          `/channels/${cleanChannelId}/pins/${assertDiscordSnowflake(parsed.id, 'messageId')}`,
          { method: 'PUT' },
          fetchOverride
        );
        pinned = true;
      } catch {
        pinned = false;
      }
    }

    return { id: String(parsed.id || ''), pinned };
  }

  public static async getGatewayBotUrl(
    token: string,
    fetchOverride?: DiscordFetchProvider
  ): Promise<string> {
    const data = (await DiscordExecutor.request(
      token,
      '/gateway/bot',
      { method: 'GET' },
      fetchOverride
    )) as { url?: string };
    const base = String(data?.url || 'wss://gateway.discord.gg').replace(/\/+$/, '');
    return `${base}/?v=10&encoding=json`;
  }

  public static async registerApplicationCommands(
    token: string,
    applicationId: string,
    commands: unknown[],
    guildId?: string,
    fetchOverride?: DiscordFetchProvider
  ): Promise<void> {
    const appId = assertDiscordSnowflake(applicationId, 'applicationId');
    const apiPath = guildId
      ? `/applications/${appId}/guilds/${assertDiscordSnowflake(guildId, 'guildId')}/commands`
      : `/applications/${appId}/commands`;
    await DiscordExecutor.request(
      token,
      apiPath,
      { method: 'PUT', body: commands },
      fetchOverride
    );
  }

  public static async respondInteraction(
    interactionId: string,
    interactionToken: string,
    payload: unknown,
    fetchOverride?: DiscordFetchProvider
  ): Promise<void> {
    const fetchFn = fetchOverride || DiscordExecutor.customFetch || globalThis.fetch;
    if (typeof fetchFn !== 'function') return;
    const cleanId = assertDiscordSnowflake(interactionId, 'interactionId');
    const res = await fetchFn(
      `${DISCORD_API_BASE}/interactions/${cleanId}/${encodeURIComponent(interactionToken)}/callback`,
      {
        method: 'POST',
        headers: {
          'User-Agent': DISCORD_USER_AGENT,
          'Content-Type': 'application/json'
        },
        body: JSON.stringify(payload),
        signal: AbortSignal.timeout(15000)
      }
    );
    if (!res.ok) {
      const txt = await res.text().catch(() => '');
      throw new Error(`Discord interaction callback error ${res.status}: ${txt.slice(0, 200)}`);
    }
  }

  public static async editOriginalInteractionResponse(
    applicationId: string,
    interactionToken: string,
    payload: Record<string, unknown>,
    fetchOverride?: DiscordFetchProvider
  ): Promise<void> {
    const fetchFn = fetchOverride || DiscordExecutor.customFetch || globalThis.fetch;
    if (typeof fetchFn !== 'function') return;
    const appId = assertDiscordSnowflake(applicationId, 'applicationId');
    const res = await fetchFn(
      `${DISCORD_API_BASE}/webhooks/${appId}/${encodeURIComponent(interactionToken)}/messages/@original`,
      {
        method: 'PATCH',
        headers: {
          'User-Agent': DISCORD_USER_AGENT,
          'Content-Type': 'application/json'
        },
        body: JSON.stringify(payload),
        signal: AbortSignal.timeout(20000)
      }
    );
    if (!res.ok) {
      const txt = await res.text().catch(() => '');
      throw new Error(`Discord followup edit error ${res.status}: ${txt.slice(0, 200)}`);
    }
  }

  public static extractSnowflake(raw: unknown): string | null {
    const clean = String(raw ?? '').trim();
    if (!clean) return null;
    const mentionOrId = /^(?:<[@#][!&]?(\d{15,22})>|(\d{15,22}))$/.exec(clean);
    if (mentionOrId) {
      return mentionOrId[1] || mentionOrId[2] || null;
    }
    const embeddedMention = /<[@#][!&]?(\d{15,22})>/.exec(clean);
    return embeddedMention ? embeddedMention[1] : null;
  }

  public static normalizeMemberRecord(raw: unknown): IDiscordMemberSummary | null {
    if (!raw || typeof raw !== 'object') return null;
    const rec = raw as {
      user?: { id?: string; username?: string; global_name?: string; bot?: boolean };
      nick?: string | null;
      roles?: string[];
    };
    const userId = String(rec.user?.id || '').trim();
    if (!SNOWFLAKE_RE.test(userId)) return null;
    const username = String(rec.user?.username || 'usuario').trim();
    const globalName = rec.user?.global_name ? String(rec.user.global_name).trim() : undefined;
    const nick = rec.nick ? String(rec.nick).trim() : undefined;
    const displayName = nick || globalName || username;
    return {
      userId,
      username,
      ...(globalName ? { globalName } : {}),
      ...(nick ? { nick } : {}),
      displayName,
      bot: Boolean(rec.user?.bot),
      roleIds: Array.isArray(rec.roles) ? rec.roles.map((r) => String(r).trim()).filter(Boolean) : []
    };
  }

  public static async findGuildMembers(
    token: string,
    guildId: string,
    query?: string,
    limit = 15,
    fetchOverride?: DiscordFetchProvider
  ): Promise<IDiscordMemberSummary[]> {
    const gId = assertDiscordSnowflake(guildId, 'guildId');
    const safeLimit = Math.min(Math.max(Math.floor(Number(limit) || 15), 1), 50);
    const rawQuery = String(query ?? '').trim();
    const directId = DiscordExecutor.extractSnowflake(rawQuery);

    if (directId) {
      try {
        const rawMember = await DiscordExecutor.request(
          token,
          `/guilds/${gId}/members/${directId}`,
          { method: 'GET' },
          fetchOverride
        );
        const normalized = DiscordExecutor.normalizeMemberRecord(rawMember);
        return normalized ? [normalized] : [];
      } catch (err) {
        const msg = err instanceof Error ? err.message : String(err);
        if (msg.includes('404')) {
          return [];
        }
        throw err;
      }
    }

    const cleanQuery = rawQuery.replace(/^@+/, '').trim();
    const filterMatches = (items: IDiscordMemberSummary[], needle: string) => {
      const lower = needle.toLowerCase();
      return items
        .filter((m) => {
          const hay = [m.userId, m.username, m.globalName || '', m.nick || '', m.displayName]
            .join(' ')
            .toLowerCase();
          return hay.includes(lower);
        })
        .slice(0, safeLimit);
    };

    if (cleanQuery) {
      try {
        const searched = (await DiscordExecutor.request(
          token,
          `/guilds/${gId}/members/search?query=${encodeURIComponent(cleanQuery)}&limit=${safeLimit}`,
          { method: 'GET' },
          fetchOverride
        )) as unknown[];
        if (Array.isArray(searched)) {
          const normalized = searched
            .map((m) => DiscordExecutor.normalizeMemberRecord(m))
            .filter((m): m is IDiscordMemberSummary => Boolean(m));
          if (normalized.length > 0) {
            return normalized.slice(0, safeLimit);
          }
        }
      } catch {
        // Fallback abajo usando listado /members?limit=100 si el endpoint search falla o requiere paginado
      }

      const listedRaw = (await DiscordExecutor.request(
        token,
        `/guilds/${gId}/members?limit=100`,
        { method: 'GET' },
        fetchOverride
      )) as unknown[];
      const all = Array.isArray(listedRaw)
        ? listedRaw
            .map((m) => DiscordExecutor.normalizeMemberRecord(m))
            .filter((m): m is IDiscordMemberSummary => Boolean(m))
        : [];
      return filterMatches(all, cleanQuery);
    }

    const listedRaw = (await DiscordExecutor.request(
      token,
      `/guilds/${gId}/members?limit=${safeLimit}`,
      { method: 'GET' },
      fetchOverride
    )) as unknown[];
    return Array.isArray(listedRaw)
      ? listedRaw
          .map((m) => DiscordExecutor.normalizeMemberRecord(m))
          .filter((m): m is IDiscordMemberSummary => Boolean(m))
          .slice(0, safeLimit)
      : [];
  }

  public static async resolveGuildRole(
    token: string,
    guildId: string,
    input: { roleId?: string; roleName?: string },
    fetchOverride?: DiscordFetchProvider
  ): Promise<DiscordApiRole> {
    const gId = assertDiscordSnowflake(guildId, 'guildId');
    const rolesRaw = (await DiscordExecutor.request(
      token,
      `/guilds/${gId}/roles`,
      { method: 'GET' },
      fetchOverride
    )) as DiscordApiRole[];
    const roles = Array.isArray(rolesRaw) ? rolesRaw : [];

    const candidateId =
      DiscordExecutor.extractSnowflake(input.roleId) ||
      DiscordExecutor.extractSnowflake(input.roleName);
    if (candidateId) {
      const byId = roles.find((r) => String(r.id) === candidateId);
      if (byId) return byId;
      throw new Error(`No existe ningún rol con ID "${candidateId}" en el servidor ${gId}.`);
    }

    const rawName = String(input.roleName || '')
      .trim()
      .replace(/^@+/, '')
      .trim();
    if (!rawName) {
      throw new Error('Debes indicar roleId o roleName para identificar el rol.');
    }

    const assignableRoles = roles.filter((r) => String(r.id) !== gId);
    const lower = rawName.toLowerCase();

    const exact = assignableRoles.filter((r) => String(r.name || '').trim().toLowerCase() === lower);
    if (exact.length === 1) return exact[0];
    if (exact.length > 1) return exact[0];

    const starts = assignableRoles.filter((r) =>
      String(r.name || '').trim().toLowerCase().startsWith(lower)
    );
    if (starts.length === 1) return starts[0];

    const partial = assignableRoles.filter((r) =>
      String(r.name || '').trim().toLowerCase().includes(lower)
    );
    if (partial.length === 1) return partial[0];
    if (partial.length > 1) {
      const sample = partial
        .slice(0, 6)
        .map((r) => `${r.name} (${r.id})`)
        .join(', ');
      throw new Error(`Hay varios roles que coinciden con "${rawName}": ${sample}. Indica el nombre exacto o el ID.`);
    }

    const available = assignableRoles
      .slice()
      .sort((a, b) => (b.position || 0) - (a.position || 0))
      .slice(0, 12)
      .map((r) => r.name)
      .join(', ');
    throw new Error(
      `No encontré el rol "${rawName}" en el servidor. Roles disponibles: ${available || '(ninguno)'}.`
    );
  }

  public static async assignMemberRole(
    token: string,
    guildId: string,
    userId: string,
    roleId: string,
    reason?: string,
    fetchOverride?: DiscordFetchProvider
  ): Promise<void> {
    const gId = assertDiscordSnowflake(guildId, 'guildId');
    const uId = assertDiscordSnowflake(userId, 'userId');
    const rId = assertDiscordSnowflake(roleId, 'roleId');
    await DiscordExecutor.request(
      token,
      `/guilds/${gId}/members/${uId}/roles/${rId}`,
      {
        method: 'PUT',
        reason
      },
      fetchOverride
    );
  }

  public static async removeMemberRole(
    token: string,
    guildId: string,
    userId: string,
    roleId: string,
    reason?: string,
    fetchOverride?: DiscordFetchProvider
  ): Promise<void> {
    const gId = assertDiscordSnowflake(guildId, 'guildId');
    const uId = assertDiscordSnowflake(userId, 'userId');
    const rId = assertDiscordSnowflake(roleId, 'roleId');
    await DiscordExecutor.request(
      token,
      `/guilds/${gId}/members/${uId}/roles/${rId}`,
      {
        method: 'DELETE',
        reason
      },
      fetchOverride
    );
  }

  public static async resolveAndManageMemberRole(
    token: string,
    guildId: string,
    input: {
      operation?: string;
      userId?: string;
      userQuery?: string;
      roleId?: string;
      roleName?: string;
      reason?: string;
      modLogChannelId?: string;
      actorLabel?: string;
    },
    fetchOverride?: DiscordFetchProvider
  ): Promise<IDiscordManageMemberRoleResult> {
    const gId = assertDiscordSnowflake(guildId, 'guildId');
    const rawOp = String(input.operation || 'add').trim().toLowerCase();
    const op: 'add' | 'remove' =
      rawOp === 'remove' || rawOp === 'quitar' || rawOp === 'remover' || rawOp === 'delete'
        ? 'remove'
        : 'add';

    let member: IDiscordMemberSummary | null = null;
    const directUserId =
      DiscordExecutor.extractSnowflake(input.userId) ||
      DiscordExecutor.extractSnowflake(input.userQuery);

    if (directUserId) {
      const found = await DiscordExecutor.findGuildMembers(token, gId, directUserId, 1, fetchOverride);
      member = found[0] || null;
      if (!member) {
        throw new Error(`No encontré al usuario con ID ${directUserId} dentro del servidor.`);
      }
    } else {
      const q = String(input.userQuery || input.userId || '').trim().replace(/^@+/, '');
      if (!q) {
        throw new Error('Debes indicar userId (@mención/ID) o userQuery (nombre del jugador) para cambiar su rol.');
      }
      const candidates = await DiscordExecutor.findGuildMembers(token, gId, q, 15, fetchOverride);
      if (candidates.length === 0) {
        throw new Error(`No encontré ningún jugador que coincida con "${q}" en este servidor.`);
      }
      const qLower = q.toLowerCase();
      const exact = candidates.filter(
        (m) =>
          m.username.toLowerCase() === qLower ||
          (m.globalName && m.globalName.toLowerCase() === qLower) ||
          (m.nick && m.nick.toLowerCase() === qLower)
      );
      if (exact.length === 1) {
        member = exact[0];
      } else if (candidates.length === 1) {
        member = candidates[0];
      } else {
        const list = (exact.length > 1 ? exact : candidates)
          .slice(0, 6)
          .map((m) => `${m.displayName} (@${m.username} · ID: ${m.userId})`)
          .join(', ');
        throw new Error(
          `Encontré varios usuarios que coinciden con "${q}": ${list}. Menciona con @usuario o indica el ID exacto.`
        );
      }
    }

    const role = await DiscordExecutor.resolveGuildRole(
      token,
      gId,
      { roleId: input.roleId, roleName: input.roleName },
      fetchOverride
    );

    if (role.id === gId) {
      throw new Error('El rol @everyone no se puede asignar ni quitar manualmente.');
    }
    if (role.managed) {
      throw new Error(
        `El rol "${role.name}" está gestionado automáticamente por una integración/bot de Discord y no se puede asignar manualmente a usuarios.`
      );
    }

    const alreadyHasRole = member.roleIds.includes(String(role.id));
    const reason =
      String(input.reason || `Rol ${op === 'add' ? 'asignado' : 'retirado'} por Alpha`).trim().slice(0, 400);

    try {
      if (op === 'add') {
        await DiscordExecutor.assignMemberRole(token, gId, member.userId, role.id, reason, fetchOverride);
      } else {
        await DiscordExecutor.removeMemberRole(token, gId, member.userId, role.id, reason, fetchOverride);
      }
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      if (msg.includes('(403)') || msg.includes('Permisos insuficientes')) {
        throw new Error(
          `Discord rechazó (403) ${op === 'add' ? 'asignar' : 'quitar'} el rol "${role.name}" a ${member.displayName}. Motivo: el rol del bot Alpha debe tener permiso "Gestionar Roles" (o Administrador) y estar POSICIONADO POR ENCIMA de "${role.name}" en Ajustes del Servidor -> Roles.`
        );
      }
      throw err;
    }

    const roleIdsAfter =
      op === 'add'
        ? Array.from(new Set([...member.roleIds, String(role.id)]))
        : member.roleIds.filter((r) => r !== String(role.id));

    if (input.modLogChannelId && SNOWFLAKE_RE.test(String(input.modLogChannelId).trim())) {
      try {
        await DiscordExecutor.request(
          token,
          `/channels/${String(input.modLogChannelId).trim()}/messages`,
          {
            method: 'POST',
            body: {
              embeds: [
                {
                  title: op === 'add' ? '🏷️ Rol Asignado' : '🏷️ Rol Retirado',
                  color: op === 'add' ? 0x10b981 : 0xf59e0b,
                  description: `${op === 'add' ? 'Se añadió' : 'Se retiró'} el rol **${role.name}** (<@&${role.id}>) ${op === 'add' ? 'a' : 'de'} <@${member.userId}> (${member.displayName}).`,
                  fields: [
                    ...(input.actorLabel
                      ? [{ name: 'Ejecutado por', value: input.actorLabel, inline: true }]
                      : []),
                    { name: 'Motivo', value: reason, inline: true }
                  ],
                  timestamp: new Date().toISOString()
                }
              ]
            }
          },
          fetchOverride
        );
      } catch {
        // Log opcional no bloqueante
      }
    }

    return {
      ok: true,
      action: op,
      guildId: gId,
      userId: member.userId,
      memberDisplay: member.displayName,
      username: member.username,
      roleId: String(role.id),
      roleName: String(role.name),
      alreadyInState: op === 'add' ? alreadyHasRole : !alreadyHasRole,
      roleIdsAfter,
      reason
    };
  }

  private static async request(
    token: string,
    apiPath: string,
    opts: { method?: string; body?: unknown; reason?: string } = {},
    fetchOverride?: DiscordFetchProvider
  ): Promise<unknown> {
    const fetchFn = fetchOverride || DiscordExecutor.customFetch || globalThis.fetch;
    if (typeof fetchFn !== 'function') {
      throw new Error('Fetch no disponible en este runtime.');
    }

    const cleanToken = normalizeDiscordBotToken(token);
    if (!cleanToken) {
      throw new Error('Bot Token de Discord vacío.');
    }

    const url = `${DISCORD_API_BASE}${apiPath}`;
    const maxAttempts = 4;

    for (let attempt = 1; attempt <= maxAttempts; attempt++) {
      const headers: Record<string, string> = {
        Authorization: `Bot ${cleanToken}`,
        'User-Agent': DISCORD_USER_AGENT,
        'Content-Type': 'application/json'
      };
      if (opts.reason && String(opts.reason).trim()) {
        headers['X-Audit-Log-Reason'] = encodeURIComponent(String(opts.reason).trim().slice(0, 400));
      }

      const res = await fetchFn(url, {
        method: opts.method || 'GET',
        headers,
        ...(opts.body !== undefined ? { body: JSON.stringify(opts.body) } : {}),
        signal: AbortSignal.timeout(20000)
      });

      if (res.status === 204) {
        return { ok: true };
      }

      const rawText = await res.text();
      let parsed: Record<string, unknown> | unknown[] | null = null;
      try {
        parsed = rawText ? (JSON.parse(rawText) as Record<string, unknown> | unknown[]) : null;
      } catch {
        parsed = rawText ? { message: rawText } : null;
      }

      if (res.status === 429 && attempt < maxAttempts) {
        const parsedObj =
          parsed && !Array.isArray(parsed) ? (parsed as Record<string, unknown>) : undefined;
        const headerRetry = Number(res.headers?.get?.('retry-after'));
        const bodyRetry = Number(parsedObj?.retry_after);
        const waitSeconds = Number.isFinite(bodyRetry)
          ? bodyRetry
          : Number.isFinite(headerRetry)
            ? headerRetry
            : 0.5;
        const waitMs = Math.min(Math.max(Math.ceil(waitSeconds * 1000), 10), 10000);
        await DiscordExecutor.sleepFn(waitMs);
        continue;
      }

      if ((res.status === 502 || res.status === 503) && attempt < maxAttempts) {
        await DiscordExecutor.sleepFn(350 * attempt);
        continue;
      }

      if (!res.ok) {
        const parsedObj =
          parsed && !Array.isArray(parsed) ? (parsed as Record<string, unknown>) : undefined;
        if (res.status === 401) {
          throw new Error('Bot Token de Discord inválido o revocado.');
        }
        if (res.status === 403) {
          throw new Error(
            'Permisos insuficientes en Discord (403). Verifica que el bot tiene rol Administrador / Gestionar Servidor, Canales y Roles por encima de los roles a crear.'
          );
        }
        if (res.status === 404) {
          throw new Error('Recurso de Discord no encontrado (404). Comprueba el ID del servidor o canal.');
        }
        const detail =
          parsedObj?.errors !== undefined
            ? ` | Detalle: ${JSON.stringify(parsedObj.errors).slice(0, 320)}`
            : '';
        throw new Error(
          `Discord API error ${res.status}: ${String(parsedObj?.message || 'Error desconocido')}${detail}`
        );
      }

      return parsed;
    }

    throw new Error('Discord API excedió el número máximo de reintentos por rate limit.');
  }

  private static async sendChannelMessageInternal(
    token: string,
    channelId: string,
    msg: DiscordBlueprintChannelMessageInput
  ): Promise<{ id: string; pinned: boolean }> {
    const cleanChannelId = assertDiscordSnowflake(channelId, 'channelId');
    const content = msg.content ? String(msg.content).slice(0, 1990) : undefined;
    const embeds = formatDiscordEmbeds(msg.embeds);

    if (!content && embeds.length === 0) {
      throw new Error('Debes proporcionar content o al menos un embed para enviar el mensaje en Discord.');
    }

    const created = (await DiscordExecutor.request(token, `/channels/${cleanChannelId}/messages`, {
      method: 'POST',
      body: {
        ...(content ? { content } : {}),
        ...(embeds.length > 0 ? { embeds } : {})
      }
    })) as { id: string };

    let pinned = false;
    if (msg.pin && created?.id) {
      try {
        await DiscordExecutor.request(
          token,
          `/channels/${cleanChannelId}/pins/${assertDiscordSnowflake(created.id, 'messageId')}`,
          { method: 'PUT' }
        );
        pinned = true;
      } catch {
        pinned = false;
      }
    }

    return { id: String(created?.id || ''), pinned };
  }

  public async execute(action: IAction): Promise<unknown> {
    const token = DiscordExecutor.resolveConfiguredToken();
    if (!token) {
      throw new Error(
        'Discord Personal no está conectado o habilitado. Configura tu Bot Token en Ajustes / Marketplace.'
      );
    }

    const rawAction = action as unknown as { parameters?: Record<string, unknown>; params?: Record<string, unknown>; operation?: string };
    const params = (action.parameters || rawAction.params || {}) as Record<string, unknown>;
    const op = String(params.operation || rawAction.operation || '').toLowerCase();

    switch (op) {
      case 'list_guilds': {
        const rawGuilds = (await DiscordExecutor.request(token, '/users/@me/guilds', {
          method: 'GET'
        })) as Array<{ id: string; name: string; owner?: boolean; permissions?: string }>;
        const guilds = Array.isArray(rawGuilds)
          ? rawGuilds.map((g) => ({
              id: String(g.id),
              name: String(g.name || 'Servidor'),
              owner: Boolean(g.owner)
            }))
          : [];
        return { total: guilds.length, guilds };
      }

      case 'inspect_server': {
        const guildId = assertDiscordSnowflake(params.guildId, 'guildId');
        const [guild, rolesRaw, channelsRaw] = await Promise.all([
          DiscordExecutor.request(token, `/guilds/${guildId}?with_counts=true`, { method: 'GET' }) as Promise<
            Record<string, unknown>
          >,
          DiscordExecutor.request(token, `/guilds/${guildId}/roles`, { method: 'GET' }) as Promise<
            DiscordApiRole[]
          >,
          DiscordExecutor.request(token, `/guilds/${guildId}/channels`, { method: 'GET' }) as Promise<
            DiscordApiChannel[]
          >
        ]);

        const roles = Array.isArray(rolesRaw)
          ? rolesRaw
              .slice()
              .sort((a, b) => (b.position || 0) - (a.position || 0))
              .map((r) => ({
                id: String(r.id),
                name: r.name,
                colorHex: `#${Number(r.color || 0).toString(16).padStart(6, '0')}`,
                hoist: Boolean(r.hoist),
                managed: Boolean(r.managed)
              }))
          : [];

        const channelsList = Array.isArray(channelsRaw) ? channelsRaw : [];
        const categories = channelsList
          .filter((c) => c.type === 4)
          .sort((a, b) => (a.position || 0) - (b.position || 0))
          .map((cat) => ({
            id: String(cat.id),
            name: cat.name,
            channels: channelsList
              .filter((ch) => ch.parent_id === cat.id)
              .sort((a, b) => (a.position || 0) - (b.position || 0))
              .map((ch) => ({
                id: String(ch.id),
                name: ch.name,
                type: formatChannelTypeLabel(ch.type),
                topic: ch.topic || ''
              }))
          }));

        const uncategorizedChannels = channelsList
          .filter((c) => c.type !== 4 && !c.parent_id)
          .sort((a, b) => (a.position || 0) - (b.position || 0))
          .map((ch) => ({
            id: String(ch.id),
            name: ch.name,
            type: formatChannelTypeLabel(ch.type),
            topic: ch.topic || ''
          }));

        return {
          guildId: String(guild.id || guildId),
          name: String(guild.name || ''),
          description: guild.description || '',
          approximateMemberCount: guild.approximate_member_count ?? null,
          roles,
          categories,
          uncategorizedChannels
        };
      }

      case 'read_messages': {
        const channelId = assertDiscordSnowflake(params.channelId, 'channelId');
        const limit = Math.min(Math.max(Number(params.limit) || 15, 1), MAX_READ_MESSAGES);
        const rawMsgs = (await DiscordExecutor.request(
          token,
          `/channels/${channelId}/messages?limit=${limit}`,
          { method: 'GET' }
        )) as Array<{
          id: string;
          content?: string;
          timestamp?: string;
          pinned?: boolean;
          author?: { id?: string; username?: string; global_name?: string; bot?: boolean };
        }>;

        const messages = Array.isArray(rawMsgs)
          ? rawMsgs.map((m) => ({
              id: String(m.id),
              author: m.author?.global_name || m.author?.username || 'Usuario',
              isBot: Boolean(m.author?.bot),
              pinned: Boolean(m.pinned),
              timestamp: m.timestamp || '',
              content: String(m.content || '').slice(0, 1200)
            }))
          : [];

        return { channelId, count: messages.length, messages };
      }

      case 'create_role': {
        const guildId = assertDiscordSnowflake(params.guildId, 'guildId');
        const name = String(params.name || '').trim().slice(0, 95);
        if (!name) throw new Error('Debes indicar el nombre del rol (name).');

        const created = (await DiscordExecutor.request(token, `/guilds/${guildId}/roles`, {
          method: 'POST',
          body: {
            name,
            color: parseDiscordColor(params.color as string | number | undefined, 0x6366f1),
            hoist: Boolean(params.hoist),
            mentionable: Boolean(params.mentionable),
            ...(params.permissions !== undefined
              ? {
                  permissions: resolvePermissionBitfield(
                    params.permissions as string | string[] | number
                  )
                }
              : {})
          }
        })) as DiscordApiRole;

        return {
          created: true,
          id: String(created.id),
          name: created.name,
          colorHex: `#${Number(created.color || 0).toString(16).padStart(6, '0')}`
        };
      }

      case 'create_channel': {
        const guildId = assertDiscordSnowflake(params.guildId, 'guildId');
        const channelType = mapChannelTypeToDiscord(params.type as string | undefined);
        const rawName = String(params.name || '').trim();
        if (!rawName) throw new Error('Debes indicar el nombre del canal (name).');
        const normalizedName = normalizeDiscordSlug(rawName, channelType === 0 || channelType === 5 || channelType === 15);

        let parentId: string | undefined;
        if (params.categoryId) {
          parentId = assertDiscordSnowflake(params.categoryId, 'categoryId');
        } else if (params.categoryName && channelType !== 4) {
          const allChannels = (await DiscordExecutor.request(token, `/guilds/${guildId}/channels`, {
            method: 'GET'
          })) as DiscordApiChannel[];
          const foundCat = (allChannels || []).find(
            (c) =>
              c.type === 4 &&
              c.name.trim().toLowerCase() === String(params.categoryName).trim().toLowerCase()
          );
          if (foundCat) parentId = String(foundCat.id);
        }

        let overwritesPayload: Array<{ id: string; type: 0; allow: string; deny: string }> = [];
        if (params.visibility || params.allowedRoles || params.overwrites) {
          const rolesRaw = (await DiscordExecutor.request(token, `/guilds/${guildId}/roles`, {
            method: 'GET'
          })) as DiscordApiRole[];
          const roleMap = new Map<string, string>();
          const staffIds: string[] = [];
          for (const r of rolesRaw || []) {
            const lower = r.name.trim().toLowerCase();
            roleMap.set(lower, String(r.id));
            if (/(admin|mod|staff|founder|owner|equipo|director)/i.test(lower)) {
              staffIds.push(String(r.id));
            }
          }
          overwritesPayload = buildOverwritesFromBlueprint(
            {
              visibility: params.visibility as DiscordBlueprintChannelInput['visibility'],
              allowedRoles: Array.isArray(params.allowedRoles)
                ? (params.allowedRoles as string[])
                : undefined,
              overwrites: Array.isArray(params.overwrites)
                ? (params.overwrites as DiscordOverwriteInput[])
                : undefined
            },
            roleMap,
            guildId,
            staffIds
          );
        }

        const created = (await DiscordExecutor.request(token, `/guilds/${guildId}/channels`, {
          method: 'POST',
          body: {
            name: normalizedName,
            type: channelType,
            ...(parentId && channelType !== 4 ? { parent_id: parentId } : {}),
            ...(params.topic && (channelType === 0 || channelType === 5 || channelType === 15)
              ? { topic: String(params.topic).slice(0, 1024) }
              : {}),
            ...(typeof params.slowmodeSeconds === 'number' &&
            (channelType === 0 || channelType === 15)
              ? { rate_limit_per_user: Math.min(Math.max(Math.floor(params.slowmodeSeconds), 0), 21600) }
              : {}),
            ...(typeof params.userLimit === 'number' && channelType === 2
              ? { user_limit: Math.min(Math.max(Math.floor(params.userLimit), 0), 99) }
              : {}),
            ...(typeof params.nsfw === 'boolean' ? { nsfw: params.nsfw } : {}),
            ...(overwritesPayload.length > 0 ? { permission_overwrites: overwritesPayload } : {})
          }
        })) as DiscordApiChannel;

        return {
          created: true,
          id: String(created.id),
          name: created.name,
          type: formatChannelTypeLabel(created.type),
          parentId: created.parent_id || null
        };
      }

      case 'update_channel_or_role': {
        const targetType = String(params.targetType || '').toLowerCase();
        if (targetType === 'guild') {
          const guildId = assertDiscordSnowflake(params.guildId || params.targetId, 'guildId');
          const patch: Record<string, unknown> = {};
          if (params.name) patch.name = String(params.name).trim().slice(0, 100);
          if (params.description !== undefined) {
            patch.description = params.description ? String(params.description).slice(0, 120) : null;
          }
          const updated = (await DiscordExecutor.request(token, `/guilds/${guildId}`, {
            method: 'PATCH',
            body: patch
          })) as { id: string; name: string };
          return { updated: true, targetType: 'guild', id: String(updated.id), name: updated.name };
        }

        if (targetType === 'role') {
          const guildId = assertDiscordSnowflake(params.guildId, 'guildId');
          const roleId = assertDiscordSnowflake(params.targetId, 'roleId');
          const patch: Record<string, unknown> = {};
          if (params.name) patch.name = String(params.name).trim().slice(0, 95);
          if (params.color !== undefined) {
            patch.color = parseDiscordColor(params.color as string | number);
          }
          if (typeof params.hoist === 'boolean') patch.hoist = params.hoist;
          if (typeof params.mentionable === 'boolean') patch.mentionable = params.mentionable;
          if (params.permissions !== undefined) {
            patch.permissions = resolvePermissionBitfield(
              params.permissions as string | string[] | number
            );
          }
          const updated = (await DiscordExecutor.request(token, `/guilds/${guildId}/roles/${roleId}`, {
            method: 'PATCH',
            body: patch
          })) as DiscordApiRole;
          return { updated: true, targetType: 'role', id: String(updated.id), name: updated.name };
        }

        if (targetType === 'channel') {
          const channelId = assertDiscordSnowflake(params.targetId, 'channelId');
          const patch: Record<string, unknown> = {};
          if (params.name) patch.name = String(params.name).trim().slice(0, 95);
          if (params.topic !== undefined) {
            patch.topic = params.topic ? String(params.topic).slice(0, 1024) : '';
          }
          if (typeof params.slowmodeSeconds === 'number') {
            patch.rate_limit_per_user = Math.min(Math.max(Math.floor(params.slowmodeSeconds), 0), 21600);
          }
          if (typeof params.nsfw === 'boolean') patch.nsfw = params.nsfw;
          if (params.categoryId) {
            patch.parent_id = assertDiscordSnowflake(params.categoryId, 'categoryId');
          }
          const updated = (await DiscordExecutor.request(token, `/channels/${channelId}`, {
            method: 'PATCH',
            body: patch
          })) as DiscordApiChannel;
          return { updated: true, targetType: 'channel', id: String(updated.id), name: updated.name };
        }

        throw new Error('targetType inválido. Usa "guild", "role" o "channel".');
      }

      case 'send_message': {
        const channelId = assertDiscordSnowflake(params.channelId, 'channelId');
        const sent = await DiscordExecutor.sendChannelMessageInternal(token, channelId, {
          content: params.content ? String(params.content) : undefined,
          embeds: Array.isArray(params.embeds) ? (params.embeds as DiscordEmbedInput[]) : undefined,
          pin: Boolean(params.pin)
        });
        return { sent: true, channelId, messageId: sent.id, pinned: sent.pinned };
      }

      case 'setup_webhook': {
        const channelId = assertDiscordSnowflake(params.channelId, 'channelId');
        const name = String(params.name || 'Alpha Webhook').trim().slice(0, 80);
        const created = (await DiscordExecutor.request(token, `/channels/${channelId}/webhooks`, {
          method: 'POST',
          body: { name }
        })) as { id: string; name: string; channel_id: string; url?: string };
        return {
          created: true,
          id: String(created.id),
          name: created.name,
          channelId: String(created.channel_id || channelId),
          url: created.url || ''
        };
      }

      case 'delete_resource': {
        const resourceType = String(params.resourceType || '').toLowerCase();
        const targetId = assertDiscordSnowflake(params.targetId, 'targetId');
        if (resourceType === 'channel') {
          await DiscordExecutor.request(token, `/channels/${targetId}`, { method: 'DELETE' });
          return { deleted: true, resourceType: 'channel', targetId };
        }
        if (resourceType === 'role') {
          const guildId = assertDiscordSnowflake(params.guildId, 'guildId');
          await DiscordExecutor.request(token, `/guilds/${guildId}/roles/${targetId}`, {
            method: 'DELETE'
          });
          return { deleted: true, resourceType: 'role', guildId, targetId };
        }
        throw new Error('resourceType inválido. Usa "channel" o "role".');
      }

      case 'build_server_blueprint': {
        const guildId = assertDiscordSnowflake(params.guildId, 'guildId');
        const serverName = params.serverName ? String(params.serverName).trim().slice(0, 100) : '';
        const description =
          typeof params.description === 'string' ? String(params.description).trim().slice(0, 120) : undefined;
        const cleanExistingChannels = params.cleanExistingChannels === true;
        const rolesInput = Array.isArray(params.roles)
          ? (params.roles as DiscordBlueprintRoleInput[])
          : [];
        const categoriesInput = Array.isArray(params.categories)
          ? (params.categories as DiscordBlueprintCategoryInput[])
          : [];

        const warnings: string[] = [];
        const deletedStarterChannels: Array<{ id: string; name: string }> = [];

        // 1. Inspeccionar estado actual del servidor
        const [guildInfo, existingRolesRaw, existingChannelsRaw] = await Promise.all([
          DiscordExecutor.request(token, `/guilds/${guildId}`, { method: 'GET' }) as Promise<{
            id: string;
            name: string;
          }>,
          DiscordExecutor.request(token, `/guilds/${guildId}/roles`, { method: 'GET' }) as Promise<
            DiscordApiRole[]
          >,
          DiscordExecutor.request(token, `/guilds/${guildId}/channels`, { method: 'GET' }) as Promise<
            DiscordApiChannel[]
          >
        ]);

        // 2. Actualizar nombre o descripción del servidor si se especificó
        let effectiveGuildName = String(guildInfo?.name || 'Servidor Discord');
        if (serverName || description !== undefined) {
          try {
            const updatedGuild = (await DiscordExecutor.request(token, `/guilds/${guildId}`, {
              method: 'PATCH',
              body: {
                ...(serverName ? { name: serverName } : {}),
                ...(description !== undefined ? { description: description || null } : {})
              }
            })) as { name?: string };
            if (updatedGuild?.name) effectiveGuildName = updatedGuild.name;
          } catch (err: unknown) {
            warnings.push(
              `No se pudo actualizar metadatos del servidor: ${err instanceof Error ? err.message : 'Error'}`
            );
          }
        }

        // 3. Limpiar canales iniciales si el usuario lo aprobó explícitamente
        if (cleanExistingChannels && Array.isArray(existingChannelsRaw)) {
          for (const ch of existingChannelsRaw) {
            try {
              await DiscordExecutor.request(token, `/channels/${ch.id}`, { method: 'DELETE' });
              deletedStarterChannels.push({ id: String(ch.id), name: ch.name });
            } catch (err: unknown) {
              warnings.push(
                `No se pudo eliminar canal previo "${ch.name}": ${
                  err instanceof Error ? err.message : 'Error'
                }`
              );
            }
          }
        }

        // 4. Crear o reutilizar roles
        const roleIdByNameLower = new Map<string, string>();
        const existingByNameLower = new Map<string, DiscordApiRole>();
        const staffRoleIds: string[] = [];

        for (const r of existingRolesRaw || []) {
          const key = r.name.trim().toLowerCase();
          existingByNameLower.set(key, r);
          roleIdByNameLower.set(key, String(r.id));
          if (/(admin|mod|staff|founder|owner|equipo|director)/i.test(key)) {
            staffRoleIds.push(String(r.id));
          }
        }

        const createdRoles: Array<{ id: string; name: string; colorHex: string; reused: boolean }> = [];
        for (const roleDef of rolesInput) {
          const cleanRoleName = String(roleDef?.name || '').trim().slice(0, 95);
          if (!cleanRoleName) continue;
          const key = cleanRoleName.toLowerCase();
          const existing = existingByNameLower.get(key);

          if (existing && !existing.managed) {
            roleIdByNameLower.set(key, String(existing.id));
            if (/(admin|mod|staff|founder|owner|equipo|director)/i.test(key)) {
              staffRoleIds.push(String(existing.id));
            }
            createdRoles.push({
              id: String(existing.id),
              name: existing.name,
              colorHex: `#${Number(existing.color || 0).toString(16).padStart(6, '0')}`,
              reused: true
            });
            continue;
          }

          try {
            const colorVal = parseDiscordColor(roleDef.color, 0x6366f1);
            const permVal =
              roleDef.permissions !== undefined
                ? resolvePermissionBitfield(roleDef.permissions)
                : resolvePermissionBitfield('member');
            const newRole = (await DiscordExecutor.request(token, `/guilds/${guildId}/roles`, {
              method: 'POST',
              body: {
                name: cleanRoleName,
                color: colorVal,
                hoist: roleDef.hoist !== false,
                mentionable: Boolean(roleDef.mentionable),
                permissions: permVal
              }
            })) as DiscordApiRole;

            const rid = String(newRole.id);
            roleIdByNameLower.set(key, rid);
            if (
              /(admin|mod|staff|founder|owner|equipo|director)/i.test(key) ||
              String(roleDef.permissions || '').toLowerCase() === 'admin' ||
              String(roleDef.permissions || '').toLowerCase() === 'mod' ||
              String(roleDef.permissions || '').toLowerCase() === 'staff'
            ) {
              staffRoleIds.push(rid);
            }
            createdRoles.push({
              id: rid,
              name: newRole.name,
              colorHex: `#${Number(newRole.color || colorVal).toString(16).padStart(6, '0')}`,
              reused: false
            });
          } catch (err: unknown) {
            warnings.push(
              `No se pudo crear rol "${cleanRoleName}": ${err instanceof Error ? err.message : 'Error'}`
            );
          }
        }

        // 5. Crear categorías, canales y mensajes/embeds iniciales
        const createdCategories: Array<{ id: string; name: string }> = [];
        const createdChannels: Array<{
          id: string;
          name: string;
          type: string;
          categoryName: string;
        }> = [];
        const postedMessages: Array<{ channelId: string; channelName: string; messageId: string; pinned: boolean }> =
          [];

        for (const catDef of categoriesInput) {
          const catName = String(catDef?.name || '').trim().slice(0, 95);
          if (!catName) continue;

          const catOverwrites = buildOverwritesFromBlueprint(
            {
              visibility: catDef.visibility,
              allowedRoles: catDef.allowedRoles,
              overwrites: catDef.overwrites
            },
            roleIdByNameLower,
            guildId,
            staffRoleIds
          );

          let categoryId = '';
          try {
            const createdCat = (await DiscordExecutor.request(token, `/guilds/${guildId}/channels`, {
              method: 'POST',
              body: {
                name: catName,
                type: 4,
                ...(catOverwrites.length > 0 ? { permission_overwrites: catOverwrites } : {})
              }
            })) as DiscordApiChannel;
            categoryId = String(createdCat.id);
            createdCategories.push({ id: categoryId, name: createdCat.name });
          } catch (err: unknown) {
            warnings.push(
              `No se pudo crear categoría "${catName}": ${err instanceof Error ? err.message : 'Error'}`
            );
            continue;
          }

          for (const chDef of catDef.channels || []) {
            const chTypeNum = mapChannelTypeToDiscord(chDef.type);
            const chName = normalizeDiscordSlug(
              chDef.name,
              chTypeNum === 0 || chTypeNum === 5 || chTypeNum === 15
            );
            const effectiveVisibility = chDef.visibility || catDef.visibility;
            const effectiveAllowedRoles = chDef.allowedRoles || catDef.allowedRoles;
            const effectiveOverwrites = chDef.overwrites || catDef.overwrites;

            const chOverwrites = buildOverwritesFromBlueprint(
              {
                visibility: effectiveVisibility,
                allowedRoles: effectiveAllowedRoles,
                overwrites: effectiveOverwrites
              },
              roleIdByNameLower,
              guildId,
              staffRoleIds
            );

            try {
              const createdCh = (await DiscordExecutor.request(token, `/guilds/${guildId}/channels`, {
                method: 'POST',
                body: {
                  name: chName,
                  type: chTypeNum,
                  parent_id: categoryId,
                  ...(chDef.topic && (chTypeNum === 0 || chTypeNum === 5 || chTypeNum === 15)
                    ? { topic: String(chDef.topic).slice(0, 1024) }
                    : {}),
                  ...(typeof chDef.slowmodeSeconds === 'number' && (chTypeNum === 0 || chTypeNum === 15)
                    ? {
                        rate_limit_per_user: Math.min(
                          Math.max(Math.floor(chDef.slowmodeSeconds), 0),
                          21600
                        )
                      }
                    : {}),
                  ...(typeof chDef.userLimit === 'number' && chTypeNum === 2
                    ? { user_limit: Math.min(Math.max(Math.floor(chDef.userLimit), 0), 99) }
                    : {}),
                  ...(typeof chDef.nsfw === 'boolean' ? { nsfw: chDef.nsfw } : {}),
                  ...(chOverwrites.length > 0 ? { permission_overwrites: chOverwrites } : {})
                }
              })) as DiscordApiChannel;

              const newChId = String(createdCh.id);
              createdChannels.push({
                id: newChId,
                name: createdCh.name,
                type: formatChannelTypeLabel(createdCh.type),
                categoryName: catName
              });

              if (
                chDef.initialMessage &&
                chTypeNum !== 2 &&
                (chDef.initialMessage.content || (chDef.initialMessage.embeds || []).length > 0)
              ) {
                try {
                  const sent = await DiscordExecutor.sendChannelMessageInternal(
                    token,
                    newChId,
                    chDef.initialMessage
                  );
                  postedMessages.push({
                    channelId: newChId,
                    channelName: createdCh.name,
                    messageId: sent.id,
                    pinned: sent.pinned
                  });
                } catch (err: unknown) {
                  warnings.push(
                    `Canal "${createdCh.name}" creado, pero falló mensaje inicial: ${
                      err instanceof Error ? err.message : 'Error'
                    }`
                  );
                }
              }
            } catch (err: unknown) {
              warnings.push(
                `No se pudo crear canal "${chName}" en "${catName}": ${
                  err instanceof Error ? err.message : 'Error'
                }`
              );
            }
          }
        }

        return {
          built: true,
          guildId,
          serverName: effectiveGuildName,
          rolesCount: createdRoles.length,
          categoriesCount: createdCategories.length,
          channelsCount: createdChannels.length,
          postedMessagesCount: postedMessages.length,
          deletedStarterChannelsCount: deletedStarterChannels.length,
          createdRoles,
          createdCategories,
          createdChannels,
          postedMessages,
          warnings
        };
      }

      case 'moderate_member': {
        const guildId = assertDiscordSnowflake(params.guildId, 'guildId');
        const userId = assertDiscordSnowflake(params.userId, 'userId');
        const modAction = String(params.action || 'timeout').toLowerCase();
        const reason = String(params.reason || 'Moderación aplicada por Alpha').trim().slice(0, 400);

        if (modAction === 'timeout' || modAction === 'mute') {
          const minutes = Math.min(Math.max(Number(params.durationMinutes) || 10, 1), 40320);
          const untilIso = new Date(Date.now() + minutes * 60 * 1000).toISOString();
          await DiscordExecutor.request(token, `/guilds/${guildId}/members/${userId}`, {
            method: 'PATCH',
            body: { communication_disabled_until: untilIso },
            reason
          });
          return { moderated: true, action: 'timeout', guildId, userId, durationMinutes: minutes, untilIso, reason };
        }

        if (modAction === 'untimeout' || modAction === 'unmute') {
          await DiscordExecutor.request(token, `/guilds/${guildId}/members/${userId}`, {
            method: 'PATCH',
            body: { communication_disabled_until: null },
            reason
          });
          return { moderated: true, action: 'untimeout', guildId, userId, reason };
        }

        if (modAction === 'kick') {
          await DiscordExecutor.request(token, `/guilds/${guildId}/members/${userId}`, {
            method: 'DELETE',
            reason
          });
          return { moderated: true, action: 'kick', guildId, userId, reason };
        }

        if (modAction === 'ban') {
          const delSecs = Math.min(Math.max(Number(params.deleteMessageSeconds) || 0, 0), 604800);
          await DiscordExecutor.request(token, `/guilds/${guildId}/bans/${userId}`, {
            method: 'PUT',
            body: { delete_message_seconds: delSecs },
            reason
          });
          return { moderated: true, action: 'ban', guildId, userId, reason };
        }

        if (modAction === 'unban') {
          await DiscordExecutor.request(token, `/guilds/${guildId}/bans/${userId}`, {
            method: 'DELETE',
            reason
          });
          return { moderated: true, action: 'unban', guildId, userId, reason };
        }

        if (modAction === 'warn') {
          return { moderated: true, action: 'warn', guildId, userId, reason };
        }

        throw new Error(`Acción de moderación no soportada: "${modAction}".`);
      }

      case 'purge_messages': {
        const channelId = assertDiscordSnowflake(params.channelId, 'channelId');
        const count = Math.min(Math.max(Math.floor(Number(params.count) || 10), 1), 100);
        const rawMsgs = (await DiscordExecutor.request(
          token,
          `/channels/${channelId}/messages?limit=${count}`,
          { method: 'GET' }
        )) as Array<{ id: string; timestamp?: string }>;

        const twoWeeksAgoMs = Date.now() - 13.8 * 24 * 60 * 60 * 1000;
        const eligibleIds = (Array.isArray(rawMsgs) ? rawMsgs : [])
          .filter((m) => {
            if (!m?.id) return false;
            if (!m.timestamp) return true;
            const ts = Date.parse(m.timestamp);
            return Number.isNaN(ts) || ts > twoWeeksAgoMs;
          })
          .map((m) => String(m.id));

        if (eligibleIds.length === 0) {
          return { purged: true, channelId, deletedCount: 0, note: 'No hay mensajes recientes (< 14 días) para borrar.' };
        }
        if (eligibleIds.length === 1) {
          await DiscordExecutor.request(token, `/channels/${channelId}/messages/${eligibleIds[0]}`, {
            method: 'DELETE'
          });
          return { purged: true, channelId, deletedCount: 1 };
        }

        await DiscordExecutor.request(token, `/channels/${channelId}/messages/bulk-delete`, {
          method: 'POST',
          body: { messages: eligibleIds.slice(0, 100) }
        });
        return { purged: true, channelId, deletedCount: eligibleIds.length };
      }

      case 'create_banner': {
        const title = String(params.title || 'ALPHA BANNER').trim();
        const subtitle = params.subtitle ? String(params.subtitle).trim() : undefined;
        const badgeText = params.badgeText ? String(params.badgeText).trim() : undefined;
        const stylePrompt = params.stylePrompt ? String(params.stylePrompt).trim() : undefined;
        const customSvgScene = params.customSvgScene ? String(params.customSvgScene).trim() : undefined;
        const rawBgUrl = params.backgroundImageUrl ? String(params.backgroundImageUrl).trim() : '';
        let backgroundDataUri = params.backgroundDataUri ? String(params.backgroundDataUri).trim() : '';

        const inferred = inferBannerVisualSpecFromPrompt({
          title,
          subtitle,
          stylePrompt,
          theme: params.theme ? (String(params.theme) as DiscordBannerTheme) : undefined,
          motif: params.motif ? (String(params.motif) as DiscordBannerMotif) : undefined,
          animationStyle: params.animationStyle
            ? (String(params.animationStyle) as DiscordBannerAnimationStyle)
            : undefined
        });

        const animated = params.animated !== false;
        const width = typeof params.width === 'number' ? params.width : animated ? 720 : 960;
        const height = typeof params.height === 'number' ? params.height : animated ? 300 : 420;
        const applyAs = String(params.applyAs || (params.channelId ? 'channel' : 'guild_banner')).toLowerCase();

        // Modo 3: Imagen adjunta o URL HTTPS segura usada como fondo del banner
        if (!backgroundDataUri && /^https:\/\/[^\s]+$/i.test(rawBgUrl)) {
          try {
            const fetchFn = DiscordExecutor.customFetch || globalThis.fetch;
            if (typeof fetchFn === 'function') {
              const imgRes = await fetchFn(rawBgUrl, {
                method: 'GET',
                signal: AbortSignal.timeout(15000)
              });
              if (imgRes.ok) {
                const rawCt = String(imgRes.headers?.get?.('content-type') || 'image/png').split(';')[0].trim().toLowerCase();
                if (rawCt.startsWith('image/')) {
                  let imgBuf: Buffer | null = null;
                  if (typeof (imgRes as { arrayBuffer?: () => Promise<ArrayBuffer> }).arrayBuffer === 'function') {
                    const ab = await (imgRes as { arrayBuffer: () => Promise<ArrayBuffer> }).arrayBuffer();
                    if (ab.byteLength > 0 && ab.byteLength <= 8 * 1024 * 1024) {
                      imgBuf = Buffer.from(ab);
                    }
                  } else {
                    const rawTxt = await imgRes.text();
                    if (rawTxt && rawTxt.length <= 8 * 1024 * 1024) {
                      imgBuf = Buffer.from(rawTxt, 'binary');
                    }
                  }
                  if (imgBuf && imgBuf.length > 0) {
                    backgroundDataUri = `data:${rawCt};base64,${imgBuf.toString('base64')}`;
                  }
                }
              }
            }
          } catch {}
        }

        // Modo 1: Arte IA generativo opcional (con caída automática sin errores si no hay cuota/imagen)
        let aiArtFallbackReason = '';
        const shouldTryAiArt =
          !backgroundDataUri &&
          !customSvgScene &&
          (params.useAiArt === true || (Boolean(stylePrompt) && params.useAiArt !== false));

        if (shouldTryAiArt) {
          const scenePrompt =
            `Epic wide atmospheric illustration background artwork for a gaming Discord banner: ` +
            `${stylePrompt || `${title} ${subtitle || ''}`}. ` +
            `Dramatic volumetric lighting, rich environment details, ancient ruins or lush depth, NO text, NO letters, NO watermark.`;
          const aspectRatio = width > height ? '16:9' : '1:1';
          try {
            const artOut = DiscordExecutor.customBannerArtGenerator
              ? await DiscordExecutor.customBannerArtGenerator(scenePrompt, aspectRatio)
              : await googleAIProvider.generateImage(scenePrompt, { aspectRatio });
            if (artOut?.base64Data && artOut?.mimeType?.startsWith('image/')) {
              backgroundDataUri = `data:${artOut.mimeType};base64,${artOut.base64Data}`;
            }
          } catch (err: unknown) {
            aiArtFallbackReason = err instanceof Error ? err.message : 'Sin cuota de imagen';
          }
        }

        const rendered = await DiscordBannerEngine.renderBanner({
          title,
          subtitle,
          badgeText,
          theme: inferred.theme,
          stylePrompt,
          primaryColor: params.primaryColor ? String(params.primaryColor) : undefined,
          secondaryColor: params.secondaryColor ? String(params.secondaryColor) : undefined,
          accentColor: params.accentColor ? String(params.accentColor) : undefined,
          animated,
          animationStyle: inferred.animationStyle,
          motif: inferred.motif,
          backgroundDataUri: backgroundDataUri || undefined,
          customSvgScene,
          width,
          height
        });

        const base64DataUri = `data:${rendered.mimeType};base64,${rendered.buffer.toString('base64')}`;
        let bannerAppliedToGuild = false;
        let iconAppliedToGuild = false;
        let guildApplyWarning = aiArtFallbackReason
          ? `Usado motor vectorial ilustrado (${inferred.motif}) como respaldo automático.`
          : '';
        let sentMessageId = '';
        let pinned = false;

        if ((applyAs === 'guild_banner' || applyAs === 'both') && params.guildId) {
          const guildId = assertDiscordSnowflake(params.guildId, 'guildId');
          try {
            await DiscordExecutor.request(token, `/guilds/${guildId}`, {
              method: 'PATCH',
              body: { banner: base64DataUri }
            });
            bannerAppliedToGuild = true;
          } catch (err: unknown) {
            guildApplyWarning =
              err instanceof Error
                ? err.message
                : 'El servidor de Discord requiere nivel de Boost (Nivel 2/3) para banner de perfil; puedes enviarlo en cualquier canal sin Boost.';
          }
        }

        if (applyAs === 'guild_icon' && params.guildId) {
          const guildId = assertDiscordSnowflake(params.guildId, 'guildId');
          await DiscordExecutor.request(token, `/guilds/${guildId}`, {
            method: 'PATCH',
            body: { icon: base64DataUri }
          });
          iconAppliedToGuild = true;
        }

        const shouldPostToChannel =
          Boolean(params.channelId) &&
          (applyAs === 'channel' || applyAs === 'both' || (!bannerAppliedToGuild && applyAs === 'guild_banner'));

        if (shouldPostToChannel && params.channelId) {
          const channelId = assertDiscordSnowflake(params.channelId, 'channelId');
          const sent = await DiscordExecutor.sendMultipartMessage(token, channelId, {
            content: params.caption ? String(params.caption) : undefined,
            embeds:
              params.embedTitle || params.embedDescription
                ? [
                    {
                      title: String(params.embedTitle || title),
                      description: params.embedDescription ? String(params.embedDescription) : subtitle,
                      color: params.accentColor ? String(params.accentColor) : '#14b8a6',
                      imageUrl: `attachment://${rendered.filename}`
                    }
                  ]
                : undefined,
            filename: rendered.filename,
            fileBuffer: rendered.buffer,
            mimeType: rendered.mimeType,
            pin: Boolean(params.pin)
          });
          sentMessageId = sent.id;
          pinned = sent.pinned;
        }

        return {
          created: true,
          filename: rendered.filename,
          mimeType: rendered.mimeType,
          width: rendered.width,
          height: rendered.height,
          animated: rendered.animated,
          frameCount: rendered.frameCount,
          bytes: rendered.bytes,
          rendererUsed: rendered.rendererUsed,
          base64: rendered.buffer.toString('base64'),
          bannerAppliedToGuild,
          iconAppliedToGuild,
          messageId: sentMessageId || undefined,
          pinned,
          warning: guildApplyWarning || undefined
        };
      }

      case 'find_members': {
        const guildId = assertDiscordSnowflake(params.guildId, 'guildId');
        const query = params.query ? String(params.query) : undefined;
        const limit = typeof params.limit === 'number' ? params.limit : 15;
        const members = await DiscordExecutor.findGuildMembers(token, guildId, query, limit);
        return {
          guildId,
          total: members.length,
          members
        };
      }

      case 'manage_member_role': {
        const guildId = assertDiscordSnowflake(params.guildId, 'guildId');
        return await DiscordExecutor.resolveAndManageMemberRole(token, guildId, {
          operation: params.action ? String(params.action) : params.mode ? String(params.mode) : 'add',
          userId: params.userId ? String(params.userId) : undefined,
          userQuery: params.userQuery ? String(params.userQuery) : undefined,
          roleId: params.roleId ? String(params.roleId) : undefined,
          roleName: params.roleName ? String(params.roleName) : undefined,
          reason: params.reason ? String(params.reason) : undefined,
          modLogChannelId: params.modLogChannelId ? String(params.modLogChannelId) : undefined,
          actorLabel: params.actorLabel ? String(params.actorLabel) : 'Alpha Desktop'
        });
      }

      default:
        throw new Error(`Operación de Discord no soportada: "${op}".`);
    }
  }
}
