import { IDiscordGuildConfig } from './discord-guild-store';

export type DiscordAutoModRule =
  | 'scam'
  | 'invite'
  | 'blocked_word'
  | 'spam'
  | 'toxicity'
  | 'raid';

export interface IDiscordAutoModDecision {
  triggered: boolean;
  rule?: DiscordAutoModRule;
  reason: string;
  deleteMessage: boolean;
  timeoutMinutes: number;
}

export interface IDiscordRaidCheckResult {
  triggered: boolean;
  joinCount: number;
  windowSeconds: number;
  recentUserIds: string[];
}

interface SpamRecord {
  timestamps: number[];
  lastMessages: Array<{ normalized: string; at: number }>;
}

const SCAM_PATTERNS: RegExp[] = [
  /\b(?:free\s+nitro|discord\s+nitro\s+free|steam\s+gift|claim\s+airdrop|free\s+robux|robux\s+gratis)\b/i,
  /https?:\/\/[^\s]*(?:dlscord|discorcl|disc0rd|steamcommunlty|nitro-?gift|airdrop-?claim)[^\s]*/i,
  /@(?:everyone|here)[^\n]*https?:\/\/[^\s]+/i
];

const INVITE_PATTERN =
  /(?:https?:\/\/)?(?:www\.)?(?:discord\.gg|discord(?:app)?\.com\/invite|dsc\.gg)\/([a-zA-Z0-9-]{2,32})/i;

const SEVERE_TOXICITY_PATTERNS: RegExp[] = [
  /\b(?:kys|kill\s+yourself|suicid(?:ate|io)|doxx?(?:eo|ear)|te\s+voy\s+a\s+doxear|mu[eé]rete)\b/i
];

const spamHistory = new Map<string, SpamRecord>();
const joinHistory = new Map<string, Array<{ userId: string; at: number }>>();
const lastRaidAlertByGuild = new Map<string, number>();

export function resetAutoModRuntimeState(): void {
  spamHistory.clear();
  joinHistory.clear();
  lastRaidAlertByGuild.clear();
}

function isAutoModExempt(
  cfg: IDiscordGuildConfig,
  input: { userId: string; isAuthorizedAdmin: boolean; roleIds: string[] }
): boolean {
  if (input.isAuthorizedAdmin) return true;
  const exemptSet = new Set((cfg.autoMod?.exemptRoleIds || []).map((r) => String(r).trim()));
  return (input.roleIds || []).some((r) => exemptSet.has(String(r).trim()));
}

/**
 * Evalúa un mensaje en tiempo real contra las reglas de auto-moderación activas en el servidor.
 */
export function evaluateMessageAutoMod(
  cfg: IDiscordGuildConfig,
  input: {
    guildId: string;
    userId: string;
    content: string;
    roleIds?: string[];
    isAuthorizedAdmin: boolean;
    nowMs?: number;
  }
): IDiscordAutoModDecision {
  const autoMod = cfg.autoMod;
  if (!autoMod || !autoMod.enabled) {
    return { triggered: false, reason: '', deleteMessage: false, timeoutMinutes: 0 };
  }
  if (
    isAutoModExempt(cfg, {
      userId: input.userId,
      isAuthorizedAdmin: input.isAuthorizedAdmin,
      roleIds: input.roleIds || []
    })
  ) {
    return { triggered: false, reason: '', deleteMessage: false, timeoutMinutes: 0 };
  }

  const content = String(input.content || '').trim();
  if (!content) {
    return { triggered: false, reason: '', deleteMessage: false, timeoutMinutes: 0 };
  }
  const timeoutMinutes = Math.min(Math.max(Number(autoMod.timeoutMinutes || 10), 0), 10080);

  if (autoMod.antiScamEnabled && SCAM_PATTERNS.some((re) => re.test(content))) {
    return {
      triggered: true,
      rule: 'scam',
      reason: 'Posible enlace fraudulento / phishing o spam masivo con mención.',
      deleteMessage: true,
      timeoutMinutes: Math.max(timeoutMinutes, 15)
    };
  }

  if (autoMod.antiInviteEnabled && INVITE_PATTERN.test(content)) {
    return {
      triggered: true,
      rule: 'invite',
      reason: 'Invitación externa de Discord no permitida en el servidor.',
      deleteMessage: true,
      timeoutMinutes
    };
  }

  if (Array.isArray(autoMod.blockedWords) && autoMod.blockedWords.length > 0) {
    const normalized = content.toLowerCase();
    for (const rawWord of autoMod.blockedWords) {
      const w = String(rawWord || '').trim().toLowerCase();
      if (w.length >= 2 && normalized.includes(w)) {
        return {
          triggered: true,
          rule: 'blocked_word',
          reason: `Palabra o expresión bloqueada detectada ("${w}").`,
          deleteMessage: true,
          timeoutMinutes
        };
      }
    }
  }

  if (autoMod.aiContextFilterEnabled && SEVERE_TOXICITY_PATTERNS.some((re) => re.test(content))) {
    return {
      triggered: true,
      rule: 'toxicity',
      reason: 'Lenguaje hostil grave o amenaza detectada por el filtro contextual.',
      deleteMessage: true,
      timeoutMinutes: Math.max(timeoutMinutes, 30)
    };
  }

  if (autoMod.antiSpamEnabled) {
    const nowMs = typeof input.nowMs === 'number' ? input.nowMs : Date.now();
    const key = `${input.guildId}:${input.userId}`;
    const prev = spamHistory.get(key) || { timestamps: [], lastMessages: [] };
    const recentTimestamps = prev.timestamps.filter((t) => nowMs - t <= 6500);
    recentTimestamps.push(nowMs);

    const normalizedMsg = content.toLowerCase().replace(/\s+/g, ' ').slice(0, 180);
    const recentMessages = prev.lastMessages.filter((m) => nowMs - m.at <= 20000);
    recentMessages.push({ normalized: normalizedMsg, at: nowMs });
    spamHistory.set(key, { timestamps: recentTimestamps, lastMessages: recentMessages });

    const mentionMatches = content.match(/<@!?\d+>/g) || [];
    if (mentionMatches.length >= 6) {
      return {
        triggered: true,
        rule: 'spam',
        reason: `Menciones masivas en un mensaje (${mentionMatches.length} menciones).`,
        deleteMessage: true,
        timeoutMinutes
      };
    }

    if (recentTimestamps.length >= 5) {
      return {
        triggered: true,
        rule: 'spam',
        reason: 'Flood rápido de mensajes en pocos segundos.',
        deleteMessage: true,
        timeoutMinutes
      };
    }

    const repeatCount = recentMessages.filter((m) => m.normalized === normalizedMsg).length;
    if (normalizedMsg.length >= 4 && repeatCount >= 3) {
      return {
        triggered: true,
        rule: 'spam',
        reason: 'Repetición idéntica consecutiva del mismo mensaje (spam).',
        deleteMessage: true,
        timeoutMinutes
      };
    }
  }

  return { triggered: false, reason: '', deleteMessage: false, timeoutMinutes: 0 };
}

/**
 * Registra nuevas entradas de miembros y dispara alerta Anti-Raid si se supera el umbral configurado.
 */
export function trackMemberJoinForAntiRaid(
  cfg: IDiscordGuildConfig,
  guildId: string,
  userId: string,
  nowMs = Date.now()
): IDiscordRaidCheckResult {
  const autoMod = cfg.autoMod;
  const threshold = Math.min(Math.max(Number(autoMod?.raidJoinThreshold || 5), 3), 50);
  const windowSeconds = Math.min(Math.max(Number(autoMod?.raidWindowSeconds || 15), 5), 120);

  if (!autoMod || !autoMod.enabled || !autoMod.antiRaidEnabled) {
    return { triggered: false, joinCount: 0, windowSeconds, recentUserIds: [] };
  }

  const windowMs = windowSeconds * 1000;
  const prev = joinHistory.get(guildId) || [];
  const next = prev.filter((item) => nowMs - item.at <= windowMs);
  if (!next.some((item) => item.userId === userId)) {
    next.push({ userId, at: nowMs });
  }
  joinHistory.set(guildId, next);

  if (next.length < threshold) {
    return {
      triggered: false,
      joinCount: next.length,
      windowSeconds,
      recentUserIds: next.map((x) => x.userId)
    };
  }

  const lastAlert = lastRaidAlertByGuild.get(guildId) || 0;
  if (nowMs - lastAlert < 90_000) {
    return {
      triggered: false,
      joinCount: next.length,
      windowSeconds,
      recentUserIds: next.map((x) => x.userId)
    };
  }
  lastRaidAlertByGuild.set(guildId, nowMs);

  return {
    triggered: true,
    joinCount: next.length,
    windowSeconds,
    recentUserIds: next.map((x) => x.userId)
  };
}
