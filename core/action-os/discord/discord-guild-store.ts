import fs from 'fs';
import path from 'path';
import os from 'os';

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
  updatedAt: string;
}

const DEFAULT_WELCOME_TITLE = '¡Nuevo superviviente en {server}!';
const DEFAULT_WELCOME_MESSAGE =
  'Bienvenido/a {user} a **{server}**. Ahora somos **{memberCount}** miembros en el servidor.';
const DEFAULT_GOODBYE_TITLE = 'Un miembro abandonó {server}';
const DEFAULT_GOODBYE_MESSAGE =
  '**{username}** ha salido de **{server}**. Quedan **{memberCount}** miembros.';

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
          this.cache.set(guildId, {
            ...base,
            ...entry,
            guildId,
            adminRoleIds: Array.isArray(entry.adminRoleIds)
              ? entry.adminRoleIds.map((r) => String(r))
              : [],
            autoRoleIds: Array.isArray(entry.autoRoleIds)
              ? entry.autoRoleIds.map((r) => String(r))
              : entry.autoRoleId
                ? [String(entry.autoRoleId)]
                : [],
            autoRoleEnabled:
              typeof entry.autoRoleEnabled === 'boolean'
                ? entry.autoRoleEnabled
                : Boolean(entry.autoRoleId || (Array.isArray(entry.autoRoleIds) && entry.autoRoleIds.length > 0))
          });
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
    let nextAutoRoleIds = current.autoRoleIds || (current.autoRoleId ? [current.autoRoleId] : []);
    if (Array.isArray(patch.autoRoleIds)) {
      nextAutoRoleIds = Array.from(
        new Set(patch.autoRoleIds.map((r) => String(r).trim()).filter(Boolean))
      );
    } else if ('autoRoleId' in patch) {
      nextAutoRoleIds = patch.autoRoleId ? [String(patch.autoRoleId).trim()] : [];
    }

    const next: IDiscordGuildConfig = {
      ...current,
      ...patch,
      guildId: cleanId,
      adminRoleIds: Array.isArray(patch.adminRoleIds)
        ? Array.from(new Set(patch.adminRoleIds.map((r) => String(r).trim()).filter(Boolean)))
        : current.adminRoleIds,
      autoRoleIds: nextAutoRoleIds,
      autoRoleId: nextAutoRoleIds[0] || undefined,
      autoRoleEnabled:
        typeof patch.autoRoleEnabled === 'boolean'
          ? patch.autoRoleEnabled
          : nextAutoRoleIds.length > 0
            ? (Array.isArray(patch.autoRoleIds) || 'autoRoleId' in patch ? true : current.autoRoleEnabled)
            : false,
      updatedAt: new Date().toISOString()
    };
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
