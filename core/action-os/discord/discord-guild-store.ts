import fs from 'fs';
import path from 'path';
import os from 'os';

export type DiscordStreamPlatform = 'twitch' | 'youtube' | 'kick' | 'tiktok';

export interface IDiscordStreamWatcher {
  id: string;
  platform: DiscordStreamPlatform;
  handle: string;
  displayName: string;
  channelId: string;
  mentionRoleId?: string;
  customMessage: string;
  enabled: boolean;
  isLive: boolean;
  lastStreamKey?: string;
  lastStartedAt?: string;
  lastNotifiedAt?: string;
  lastCheckStatus?: string;
  lastCheckAt?: string;
}

export interface IDiscordStreamSettings {
  enabled: boolean;
  defaultChannelId?: string;
  defaultMentionRoleId?: string;
  pollIntervalSeconds: number;
  twitchClientId?: string;
  twitchClientSecret?: string;
  watchers: IDiscordStreamWatcher[];
}

export interface IDiscordAutoModSettings {
  enabled: boolean;
  antiScamEnabled: boolean;
  antiInviteEnabled: boolean;
  antiSpamEnabled: boolean;
  antiRaidEnabled: boolean;
  aiContextFilterEnabled: boolean;
  raidJoinThreshold: number;
  raidWindowSeconds: number;
  timeoutMinutes: number;
  blockedWords: string[];
  exemptRoleIds: string[];
}

export interface IDiscordTicketCategory {
  id: string;
  label: string;
  emoji?: string;
  description?: string;
}

export interface IDiscordTicketSettings {
  enabled: boolean;
  categoryId?: string;
  logChannelId?: string;
  panelChannelId?: string;
  supportRoleIds: string[];
  nextTicketNumber: number;
  categories: IDiscordTicketCategory[];
}

export interface IDiscordActiveTempVoice {
  ownerId: string;
  createdAt: string;
  name: string;
  locked?: boolean;
}

export interface IDiscordTempVoiceSettings {
  enabled: boolean;
  creatorChannelId?: string;
  categoryId?: string;
  nameTemplate: string;
  defaultUserLimit: number;
  activeChannels: Record<string, IDiscordActiveTempVoice>;
}

export interface IDiscordRolePanelItem {
  roleId: string;
  label: string;
  emoji?: string;
  style?: number;
}

export interface IDiscordRolePanel {
  id: string;
  title: string;
  description?: string;
  channelId?: string;
  messageId?: string;
  mode: 'toggle' | 'single' | 'verify';
  items: IDiscordRolePanelItem[];
}

export interface IDiscordFaqEntry {
  id: string;
  topic: string;
  keywords: string[];
  answer: string;
  updatedAt: string;
}

export interface IDiscordKnowledgeFaqSettings {
  enabled: boolean;
  autoReplyInChat: boolean;
  rulesChannelId?: string;
  entries: IDiscordFaqEntry[];
}

export interface IDiscordAutoTranslateSettings {
  enabled: boolean;
  spanishChannelIds: string[];
  englishChannelIds: string[];
  bilingualChannelIds: string[];
  ignoreShortMessages: boolean;
  replyAsEmbed: boolean;
}

export interface IDiscordChangelogSettings {
  enabled: boolean;
  channelId?: string;
  mentionRoleId?: string;
  lastAnnouncedVersion?: string;
}

export interface IDiscordPollOption {
  id: string;
  label: string;
  emoji?: string;
  tempRoleId?: string;
  votes: string[];
}

export interface IDiscordPollTempRoleGrant {
  userId: string;
  roleId: string;
}

export interface IDiscordScheduledPoll {
  id: string;
  guildId: string;
  channelId: string;
  messageId?: string;
  title: string;
  description?: string;
  options: IDiscordPollOption[];
  sharedTempRoleId?: string;
  allowMultiple?: boolean;
  allowVoteChange: boolean;
  mentionRoleId?: string;
  startAtIso: string;
  endAtIso: string;
  status: 'scheduled' | 'active' | 'closed' | 'cancelled';
  createdByUserId: string;
  grantedTempRoles: IDiscordPollTempRoleGrant[];
  cleanupCompleted: boolean;
  createdAt: string;
  closedAt?: string;
}

export interface IDiscordTemporaryRoleGrant {
  id: string;
  userId: string;
  roleId: string;
  source: string;
  sourceId?: string;
  expiresAtIso: string;
  reason?: string;
  removedAtIso?: string;
}

export interface IDiscordTribeRecord {
  id: string;
  name: string;
  slug: string;
  leaderId: string;
  memberIds: string[];
  roleId?: string;
  colorHex?: string;
  cosmeticOnly?: boolean;
  textChannelId?: string;
  voiceChannelId?: string;
  panelMessageId?: string;
  createdAt: string;
}

export interface IDiscordAllianceRecord {
  id: string;
  name: string;
  tribeIds: string[];
  roleId?: string;
  createdByUserId: string;
  createdAt: string;
}

export interface IDiscordAllianceProposal {
  id: string;
  fromTribeId: string;
  toTribeId: string;
  proposerUserId: string;
  proposedName?: string;
  channelId?: string;
  messageId?: string;
  createdAt: string;
}

export interface IDiscordTribeSettings {
  enabled: boolean;
  maxMembers: number;
  maxAlliances?: number;
  createAllianceRoles?: boolean;
  requireInviteAccept?: boolean;
  categoryId?: string;
  allowTextChannel: boolean;
  allowVoiceChannel: boolean;
  cosmeticBottomRole?: boolean;
  bottomAnchorRoleId?: string;
  panelChannelId?: string;
  panelMessageId?: string;
  logChannelId?: string;
  entries: IDiscordTribeRecord[];
  alliances?: IDiscordAllianceRecord[];
  allianceProposals?: IDiscordAllianceProposal[];
}

export interface IDiscordBoardPost {
  id: string;
  kind: 'lfg' | 'trade';
  authorId: string;
  authorName: string;
  channelId: string;
  messageId?: string;
  status: 'open' | 'closed';
  fields: Array<{ name: string; value: string }>;
  createdAt: string;
}

export interface IDiscordCommunityBoardSettings {
  enabled: boolean;
  lfgChannelId?: string;
  tradeChannelId?: string;
  panelChannelId?: string;
  panelMessageId?: string;
  posts: IDiscordBoardPost[];
}

export interface IDiscordLiveCountdown {
  id: string;
  guildId: string;
  channelId: string;
  messageId?: string;
  title: string;
  description?: string;
  targetAtIso: string;
  mentionRoleId?: string;
  finishMessage?: string;
  generateBannerOnFinish?: boolean;
  theme?: string;
  renameChannelId?: string;
  status: 'running' | 'completed' | 'cancelled';
  lastMessageUpdateAtMs?: number;
  lastChannelRenameAtMs?: number;
  createdAt: string;
  completedAt?: string;
}

export interface IDiscordGuildConfig {
  guildId: string;
  guildName?: string;
  adminRoleIds: string[];
  commandChannelId?: string;
  chatEnabled: boolean;
  allowPublicChat: boolean;
  welcomeEnabled: boolean;
  welcomeChannelId?: string;
  welcomeTitle: string;
  welcomeMessage: string;
  welcomeSendBanner: boolean;
  autoRoleEnabled: boolean;
  autoRoleIds: string[];
  autoRoleId?: string;
  goodbyeEnabled: boolean;
  goodbyeChannelId?: string;
  goodbyeTitle: string;
  goodbyeMessage: string;
  modLogChannelId?: string;
  autoMod: IDiscordAutoModSettings;
  tickets: IDiscordTicketSettings;
  tempVoice: IDiscordTempVoiceSettings;
  rolePanels: IDiscordRolePanel[];
  knowledgeFaq: IDiscordKnowledgeFaqSettings;
  streams: IDiscordStreamSettings;
  autoTranslate: IDiscordAutoTranslateSettings;
  changelog: IDiscordChangelogSettings;
  polls: IDiscordScheduledPoll[];
  temporaryRoles: IDiscordTemporaryRoleGrant[];
  tribes: IDiscordTribeSettings;
  communityBoard: IDiscordCommunityBoardSettings;
  countdowns: IDiscordLiveCountdown[];
  updatedAt: string;
}

const DEFAULT_WELCOME_TITLE = '¡Nuevo superviviente en {server}!';
const DEFAULT_WELCOME_MESSAGE =
  'Bienvenido/a {user} a **{server}**. Ahora somos **{memberCount}** miembros en el servidor.';
const DEFAULT_GOODBYE_TITLE = 'Un miembro abandonó {server}';
const DEFAULT_GOODBYE_MESSAGE =
  '**{username}** ha salido de **{server}**. Quedan **{memberCount}** miembros.';

const DEFAULT_TICKET_CATEGORIES: IDiscordTicketCategory[] = [
  { id: 'soporte', label: 'Soporte General', emoji: '🎫', description: 'Ayuda general del servidor' },
  { id: 'reporte', label: 'Reportar Jugador', emoji: '🚨', description: 'Conductas o trampas' },
  { id: 'bug', label: 'Reportar Bug', emoji: '🐛', description: 'Fallos técnicos o del mapa' },
  { id: 'apelacion', label: 'Apelar Sanción', emoji: '⚖️', description: 'Revisión de expulsión o silencio' }
];

export function createDefaultAutoModSettings(): IDiscordAutoModSettings {
  return {
    enabled: false,
    antiScamEnabled: true,
    antiInviteEnabled: false,
    antiSpamEnabled: true,
    antiRaidEnabled: true,
    aiContextFilterEnabled: false,
    raidJoinThreshold: 5,
    raidWindowSeconds: 15,
    timeoutMinutes: 10,
    blockedWords: [],
    exemptRoleIds: []
  };
}

export function createDefaultTicketSettings(): IDiscordTicketSettings {
  return {
    enabled: true,
    supportRoleIds: [],
    nextTicketNumber: 1,
    categories: DEFAULT_TICKET_CATEGORIES.map((c) => ({ ...c }))
  };
}

export function createDefaultTempVoiceSettings(): IDiscordTempVoiceSettings {
  return {
    enabled: false,
    nameTemplate: '🎧 Sala de {username}',
    defaultUserLimit: 0,
    activeChannels: {}
  };
}

export function createDefaultKnowledgeFaqSettings(): IDiscordKnowledgeFaqSettings {
  return {
    enabled: true,
    autoReplyInChat: true,
    entries: []
  };
}

export function createDefaultStreamSettings(): IDiscordStreamSettings {
  return {
    enabled: true,
    pollIntervalSeconds: 90,
    watchers: []
  };
}

export function createDefaultAutoTranslateSettings(): IDiscordAutoTranslateSettings {
  return {
    enabled: false,
    spanishChannelIds: [],
    englishChannelIds: [],
    bilingualChannelIds: [],
    ignoreShortMessages: true,
    replyAsEmbed: false
  };
}

export function createDefaultChangelogSettings(): IDiscordChangelogSettings {
  return {
    enabled: false,
    channelId: undefined,
    mentionRoleId: undefined,
    lastAnnouncedVersion: undefined
  };
}

export function createDefaultTribeSettings(): IDiscordTribeSettings {
  return {
    enabled: true,
    maxMembers: 3,
    maxAlliances: 1,
    createAllianceRoles: true,
    requireInviteAccept: false,
    allowTextChannel: false,
    allowVoiceChannel: false,
    cosmeticBottomRole: true,
    entries: [],
    alliances: [],
    allianceProposals: []
  };
}

export function createDefaultCommunityBoardSettings(): IDiscordCommunityBoardSettings {
  return {
    enabled: true,
    posts: []
  };
}

export function createDefaultGuildConfig(guildId: string, guildName?: string): IDiscordGuildConfig {
  return {
    guildId,
    ...(guildName ? { guildName } : {}),
    adminRoleIds: [],
    chatEnabled: true,
    allowPublicChat: false,
    welcomeEnabled: false,
    welcomeTitle: DEFAULT_WELCOME_TITLE,
    welcomeMessage: DEFAULT_WELCOME_MESSAGE,
    welcomeSendBanner: false,
    autoRoleEnabled: false,
    autoRoleIds: [],
    goodbyeEnabled: false,
    goodbyeTitle: DEFAULT_GOODBYE_TITLE,
    goodbyeMessage: DEFAULT_GOODBYE_MESSAGE,
    autoMod: createDefaultAutoModSettings(),
    tickets: createDefaultTicketSettings(),
    tempVoice: createDefaultTempVoiceSettings(),
    rolePanels: [],
    knowledgeFaq: createDefaultKnowledgeFaqSettings(),
    streams: createDefaultStreamSettings(),
    autoTranslate: createDefaultAutoTranslateSettings(),
    changelog: createDefaultChangelogSettings(),
    polls: [],
    temporaryRoles: [],
    tribes: createDefaultTribeSettings(),
    communityBoard: createDefaultCommunityBoardSettings(),
    countdowns: [],
    updatedAt: new Date().toISOString()
  };
}

export function formatMemberEventTemplate(
  template: string,
  vars: {
    userMention: string;
    username: string;
    serverName: string;
    memberCount: number | string;
  }
): string {
  return String(template || '')
    .replace(/\{user\}/gi, vars.userMention)
    .replace(/\{username\}/gi, vars.username)
    .replace(/\{server\}/gi, vars.serverName)
    .replace(/\{memberCount\}/gi, String(vars.memberCount));
}

export function isDiscordMemberAdminAuthorized(input: {
  userId: string;
  guildOwnerId?: string;
  memberPermissions?: string;
  memberRoleIds?: string[];
  guildConfig: IDiscordGuildConfig;
}): boolean {
  const uid = String(input.userId || '').trim();
  if (!uid) return false;
  if (input.guildOwnerId && uid === String(input.guildOwnerId).trim()) {
    return true;
  }

  try {
    const perms = BigInt(input.memberPermissions || '0');
    const ADMIN_BIT = BigInt(8);
    if ((perms & ADMIN_BIT) === ADMIN_BIT) {
      return true;
    }
  } catch {}

  const configuredRoles = new Set((input.guildConfig.adminRoleIds || []).map((r) => String(r).trim()));
  if (configuredRoles.size === 0) {
    return false;
  }
  return (input.memberRoleIds || []).some((roleId) => configuredRoles.has(String(roleId).trim()));
}

function mergeGuildConfig(
  current: IDiscordGuildConfig,
  patch: Partial<IDiscordGuildConfig>
): IDiscordGuildConfig {
  let nextAutoRoleIds = current.autoRoleIds || (current.autoRoleId ? [current.autoRoleId] : []);
  if (Array.isArray(patch.autoRoleIds)) {
    nextAutoRoleIds = Array.from(
      new Set(patch.autoRoleIds.map((r) => String(r).trim()).filter(Boolean))
    );
  } else if ('autoRoleId' in patch) {
    nextAutoRoleIds = patch.autoRoleId ? [String(patch.autoRoleId).trim()] : [];
  }

  const nextAutoMod: IDiscordAutoModSettings = {
    ...createDefaultAutoModSettings(),
    ...(current.autoMod || {}),
    ...(patch.autoMod || {}),
    blockedWords: Array.isArray(patch.autoMod?.blockedWords)
      ? Array.from(new Set(patch.autoMod.blockedWords.map((w) => String(w).trim()).filter(Boolean)))
      : current.autoMod?.blockedWords || [],
    exemptRoleIds: Array.isArray(patch.autoMod?.exemptRoleIds)
      ? Array.from(new Set(patch.autoMod.exemptRoleIds.map((r) => String(r).trim()).filter(Boolean)))
      : current.autoMod?.exemptRoleIds || []
  };

  const nextTickets: IDiscordTicketSettings = {
    ...createDefaultTicketSettings(),
    ...(current.tickets || {}),
    ...(patch.tickets || {}),
    supportRoleIds: Array.isArray(patch.tickets?.supportRoleIds)
      ? Array.from(new Set(patch.tickets.supportRoleIds.map((r) => String(r).trim()).filter(Boolean)))
      : current.tickets?.supportRoleIds || [],
    categories:
      Array.isArray(patch.tickets?.categories) && patch.tickets.categories.length > 0
        ? patch.tickets.categories
        : current.tickets?.categories || createDefaultTicketSettings().categories
  };

  const nextTempVoice: IDiscordTempVoiceSettings = {
    ...createDefaultTempVoiceSettings(),
    ...(current.tempVoice || {}),
    ...(patch.tempVoice || {}),
    activeChannels:
      patch.tempVoice?.activeChannels && typeof patch.tempVoice.activeChannels === 'object'
        ? patch.tempVoice.activeChannels
        : current.tempVoice?.activeChannels || {}
  };

  const nextKnowledgeFaq: IDiscordKnowledgeFaqSettings = {
    ...createDefaultKnowledgeFaqSettings(),
    ...(current.knowledgeFaq || {}),
    ...(patch.knowledgeFaq || {}),
    entries: Array.isArray(patch.knowledgeFaq?.entries)
      ? patch.knowledgeFaq.entries
      : current.knowledgeFaq?.entries || []
  };

  const nextStreams: IDiscordStreamSettings = {
    ...createDefaultStreamSettings(),
    ...(current.streams || {}),
    ...(patch.streams || {}),
    watchers: Array.isArray(patch.streams?.watchers)
      ? patch.streams.watchers
      : current.streams?.watchers || []
  };

  const cleanChannelIds = (list: unknown, fallback: string[]) =>
    Array.isArray(list)
      ? Array.from(new Set(list.map((c) => String(c).trim()).filter(Boolean)))
      : fallback;

  const nextAutoTranslate: IDiscordAutoTranslateSettings = {
    ...createDefaultAutoTranslateSettings(),
    ...(current.autoTranslate || {}),
    ...(patch.autoTranslate || {}),
    spanishChannelIds: cleanChannelIds(
      patch.autoTranslate?.spanishChannelIds,
      current.autoTranslate?.spanishChannelIds || []
    ),
    englishChannelIds: cleanChannelIds(
      patch.autoTranslate?.englishChannelIds,
      current.autoTranslate?.englishChannelIds || []
    ),
    bilingualChannelIds: cleanChannelIds(
      patch.autoTranslate?.bilingualChannelIds,
      current.autoTranslate?.bilingualChannelIds || []
    )
  };

  const nextChangelog: IDiscordChangelogSettings = {
    ...createDefaultChangelogSettings(),
    ...(current.changelog || {}),
    ...(patch.changelog || {}),
    channelId:
      patch.changelog && 'channelId' in patch.changelog
        ? patch.changelog.channelId
          ? String(patch.changelog.channelId).trim()
          : undefined
        : current.changelog?.channelId,
    mentionRoleId:
      patch.changelog && 'mentionRoleId' in patch.changelog
        ? patch.changelog.mentionRoleId
          ? String(patch.changelog.mentionRoleId).trim()
          : undefined
        : current.changelog?.mentionRoleId,
    lastAnnouncedVersion:
      patch.changelog && 'lastAnnouncedVersion' in patch.changelog
        ? patch.changelog.lastAnnouncedVersion
          ? String(patch.changelog.lastAnnouncedVersion).trim()
          : undefined
        : current.changelog?.lastAnnouncedVersion
  };

  const nextRolePanels = Array.isArray(patch.rolePanels)
    ? patch.rolePanels
    : Array.isArray(current.rolePanels)
      ? current.rolePanels
      : [];

  const nextPolls = Array.isArray(patch.polls)
    ? patch.polls
    : Array.isArray(current.polls)
      ? current.polls
      : [];

  const nextTemporaryRoles = Array.isArray(patch.temporaryRoles)
    ? patch.temporaryRoles
    : Array.isArray(current.temporaryRoles)
      ? current.temporaryRoles
      : [];

  const nextTribes: IDiscordTribeSettings = {
    ...createDefaultTribeSettings(),
    ...(current.tribes || {}),
    ...(patch.tribes || {}),
    entries: Array.isArray(patch.tribes?.entries)
      ? patch.tribes.entries
      : current.tribes?.entries || [],
    alliances: Array.isArray(patch.tribes?.alliances)
      ? patch.tribes.alliances
      : current.tribes?.alliances || [],
    allianceProposals: Array.isArray(patch.tribes?.allianceProposals)
      ? patch.tribes.allianceProposals
      : current.tribes?.allianceProposals || []
  };

  const nextCommunityBoard: IDiscordCommunityBoardSettings = {
    ...createDefaultCommunityBoardSettings(),
    ...(current.communityBoard || {}),
    ...(patch.communityBoard || {}),
    posts: Array.isArray(patch.communityBoard?.posts)
      ? patch.communityBoard.posts
      : current.communityBoard?.posts || []
  };

  const nextCountdowns = Array.isArray(patch.countdowns)
    ? patch.countdowns
    : Array.isArray(current.countdowns)
      ? current.countdowns
      : [];

  return {
    ...current,
    ...patch,
    guildId: current.guildId,
    adminRoleIds: Array.isArray(patch.adminRoleIds)
      ? Array.from(new Set(patch.adminRoleIds.map((r) => String(r).trim()).filter(Boolean)))
      : Array.isArray(current.adminRoleIds)
        ? current.adminRoleIds.map((r) => String(r))
        : [],
    autoRoleIds: nextAutoRoleIds,
    autoRoleId: nextAutoRoleIds[0] || undefined,
    autoRoleEnabled:
      typeof patch.autoRoleEnabled === 'boolean'
        ? patch.autoRoleEnabled
        : nextAutoRoleIds.length > 0
          ? Array.isArray(patch.autoRoleIds) || 'autoRoleId' in patch
            ? true
            : current.autoRoleEnabled
          : false,
    autoMod: nextAutoMod,
    tickets: nextTickets,
    tempVoice: nextTempVoice,
    rolePanels: nextRolePanels,
    knowledgeFaq: nextKnowledgeFaq,
    streams: nextStreams,
    autoTranslate: nextAutoTranslate,
    changelog: nextChangelog,
    polls: nextPolls,
    temporaryRoles: nextTemporaryRoles,
    tribes: nextTribes,
    communityBoard: nextCommunityBoard,
    countdowns: nextCountdowns,
    updatedAt: patch.updatedAt || new Date().toISOString()
  };
}

class DiscordGuildStoreManager {
  private customStorePath: string | null = null;
  private cache = new Map<string, IDiscordGuildConfig>();
  private loadedFromPath: string | null = null;

  public setStorePathForTests(filePath: string | null): void {
    this.customStorePath = filePath;
    this.cache.clear();
    this.loadedFromPath = null;
  }

  private resolveStoreFilePath(): string {
    if (this.customStorePath) {
      return this.customStorePath;
    }
    const appData =
      process.env.APPDATA ||
      (process.platform === 'darwin'
        ? path.join(os.homedir(), 'Library', 'Application Support')
        : path.join(os.homedir(), '.config'));
    return path.join(appData, 'Alpha', 'discord-guild-settings.json');
  }

  private ensureLoaded(): void {
    const targetPath = this.resolveStoreFilePath();
    if (this.loadedFromPath === targetPath) {
      return;
    }
    this.cache.clear();
    this.loadedFromPath = targetPath;
    try {
      if (!fs.existsSync(targetPath)) return;
      const raw = fs.readFileSync(targetPath, 'utf8');
      const parsed = JSON.parse(raw) as Record<string, Partial<IDiscordGuildConfig>>;
      if (parsed && typeof parsed === 'object') {
        for (const [guildId, entry] of Object.entries(parsed)) {
          if (!guildId || !entry || typeof entry !== 'object') continue;
          const base = createDefaultGuildConfig(guildId, entry.guildName);
          const merged = mergeGuildConfig(base, entry);
          if (typeof entry.autoRoleEnabled !== 'boolean') {
            merged.autoRoleEnabled = merged.autoRoleIds.length > 0;
          }
          this.cache.set(guildId, merged);
        }
      }
    } catch {}
  }

  private persist(): void {
    const targetPath = this.resolveStoreFilePath();
    const dir = path.dirname(targetPath);
    if (!fs.existsSync(dir)) {
      fs.mkdirSync(dir, { recursive: true });
    }
    const serializable: Record<string, IDiscordGuildConfig> = {};
    for (const [guildId, cfg] of this.cache.entries()) {
      serializable[guildId] = cfg;
    }
    const tmpPath = `${targetPath}.tmp-${process.pid}-${Date.now()}`;
    fs.writeFileSync(tmpPath, JSON.stringify(serializable, null, 2), 'utf8');
    fs.renameSync(tmpPath, targetPath);
  }

  public getGuildConfig(guildId: string, guildName?: string): IDiscordGuildConfig {
    this.ensureLoaded();
    const cleanId = String(guildId || '').trim();
    const existing = this.cache.get(cleanId);
    if (existing) {
      return existing;
    }
    return createDefaultGuildConfig(cleanId, guildName);
  }

  public updateGuildConfig(
    guildId: string,
    patch: Partial<IDiscordGuildConfig>
  ): IDiscordGuildConfig {
    this.ensureLoaded();
    const cleanId = String(guildId || '').trim();
    const current = this.getGuildConfig(cleanId, patch.guildName);
    const next = mergeGuildConfig(current, {
      ...patch,
      updatedAt: new Date().toISOString()
    });
    this.cache.set(cleanId, next);
    this.persist();
    return next;
  }

  public listAllGuildConfigs(): IDiscordGuildConfig[] {
    this.ensureLoaded();
    return Array.from(this.cache.values());
  }
}

export const discordGuildStore = new DiscordGuildStoreManager();
