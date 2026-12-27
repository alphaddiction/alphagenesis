import { DiscordExecutor, DiscordFetchProvider } from '../executors/discord-executor';
import { DiscordBannerEngine, DiscordBannerTheme } from './discord-banner-engine';
import {
  discordGuildStore,
  IDiscordAllianceProposal,
  IDiscordAllianceRecord,
  IDiscordBoardPost,
  IDiscordGuildConfig,
  IDiscordLiveCountdown,
  IDiscordPollTempRoleGrant,
  IDiscordScheduledPoll,
  IDiscordTemporaryRoleGrant,
  IDiscordTribeRecord
} from './discord-guild-store';

const VIEW_CHANNEL_BIT = '1024';
const SEND_MESSAGES_BIT = '2048';
const READ_HISTORY_BIT = '65536';
const ATTACH_FILES_BIT = '32768';
const CONNECT_BIT = '1048576';
const SPEAK_BIT = '2097152';

function makeId(prefix: string): string {
  return `${prefix}_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 6)}`;
}

function slugifyName(raw: string): string {
  return String(raw || '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 32) || 'tribu';
}

function formatMention(rawRoleId?: string): string {
  const clean = String(rawRoleId || '').trim();
  if (!clean) return '';
  if (clean === 'everyone' || clean === '@everyone') return '@everyone';
  if (clean === 'here' || clean === '@here') return '@here';
  return `<@&${clean.replace(/[<@&>]/g, '')}>`;
}

async function resolveOptionalRoleId(
  token: string,
  guildId: string,
  rawRoleInput: string | undefined,
  fetchOverride?: DiscordFetchProvider
): Promise<string | undefined> {
  const clean = String(rawRoleInput || '').trim();
  if (!clean) return undefined;
  const extracted = clean.replace(/[<@&!>]/g, '').trim();
  if (/^\d{15,22}$/.test(extracted)) {
    return extracted;
  }
  const resolved = await DiscordExecutor.resolveGuildRole(
    token,
    guildId,
    { roleName: clean },
    fetchOverride
  );
  return String(resolved.id);
}

/**
 * Parsea fechas ISO, "DD/MM/YYYY HH:mm", "YYYY-MM-DD HH:mm", "ahora"/"now" o duraciones relativas ("30m", "2h", "1d").
 */
export function parseFlexibleScheduleDate(
  rawInput: string | number | undefined,
  options?: { nowMs?: number; defaultOffsetMinutes?: number }
): Date {
  const nowMs = options?.nowMs ?? Date.now();
  if (rawInput === undefined || rawInput === null || String(rawInput).trim() === '') {
    const mins = options?.defaultOffsetMinutes ?? 0;
    return new Date(nowMs + mins * 60_000);
  }

  if (typeof rawInput === 'number' && Number.isFinite(rawInput)) {
    return new Date(nowMs + rawInput * 60_000);
  }

  const clean = String(rawInput).trim();
  const low = clean.toLowerCase();
  if (low === 'now' || low === 'ahora' || low === 'ya' || low === 'inmediato') {
    return new Date(nowMs);
  }

  // Solo número = minutos
  if (/^\d+(?:\.\d+)?$/.test(clean)) {
    return new Date(nowMs + Math.round(Number(clean) * 60_000));
  }

  // Expresión relativa como "1h 30m", "45m", "2d", "120s"
  const relRegex = /(\d+(?:\.\d+)?)\s*(s|sec|seg|m|min|h|hr|hora|horas|d|dia|días|dias)/gi;
  let totalDeltaMs = 0;
  let matchedRel = false;
  let stripped = clean;
  let m: RegExpExecArray | null;
  while ((m = relRegex.exec(clean)) !== null) {
    matchedRel = true;
    const val = Number(m[1]);
    const unit = m[2].toLowerCase();
    if (unit.startsWith('s')) totalDeltaMs += val * 1000;
    else if (unit.startsWith('m')) totalDeltaMs += val * 60_000;
    else if (unit.startsWith('h')) totalDeltaMs += val * 3_600_000;
    else if (unit.startsWith('d')) totalDeltaMs += val * 86_400_000;
    stripped = stripped.replace(m[0], '');
  }
  if (matchedRel && stripped.replace(/[+,\sy]/gi, '').trim() === '') {
    return new Date(nowMs + Math.round(totalDeltaMs));
  }

  // Formato europeo DD/MM/YYYY[ HH:mm[:ss]]
  const euMatch = /^(\d{1,2})[\/\-](\d{1,2})[\/\-](\d{4})(?:[ T](\d{1,2}):(\d{2})(?::(\d{2}))?)?$/.exec(clean);
  if (euMatch) {
    const day = Number(euMatch[1]);
    const month = Number(euMatch[2]) - 1;
    const year = Number(euMatch[3]);
    const hour = euMatch[4] ? Number(euMatch[4]) : 0;
    const minute = euMatch[5] ? Number(euMatch[5]) : 0;
    const sec = euMatch[6] ? Number(euMatch[6]) : 0;
    const d = new Date(year, month, day, hour, minute, sec);
    if (!Number.isNaN(d.getTime())) return d;
  }

  // Formato YYYY-MM-DD HH:mm
  const isoLike = /^(\d{4})-(\d{2})-(\d{2})\s+(\d{1,2}):(\d{2})(?::(\d{2}))?$/.exec(clean);
  if (isoLike) {
    const d = new Date(
      Number(isoLike[1]),
      Number(isoLike[2]) - 1,
      Number(isoLike[3]),
      Number(isoLike[4]),
      Number(isoLike[5]),
      isoLike[6] ? Number(isoLike[6]) : 0
    );
    if (!Number.isNaN(d.getTime())) return d;
  }

  const parsed = new Date(clean);
  if (!Number.isNaN(parsed.getTime())) {
    return parsed;
  }

  throw new Error(
    `No entendí la fecha/duración "${clean}". Usa p. ej. "30m", "2h", "1d", "27/12/2026 20:00" o formato ISO.`
  );
}

function buildProgressBar(ratio: number, width = 12): string {
  const clamped = Math.min(1, Math.max(0, ratio));
  const filled = Math.round(clamped * width);
  return `${'█'.repeat(filled)}${'░'.repeat(Math.max(0, width - filled))}`;
}

function formatDurationHuman(msRemaining: number): string {
  if (msRemaining <= 0) return '0s';
  const totalSec = Math.floor(msRemaining / 1000);
  const days = Math.floor(totalSec / 86400);
  const hours = Math.floor((totalSec % 86400) / 3600);
  const mins = Math.floor((totalSec % 3600) / 60);
  const secs = totalSec % 60;
  const parts: string[] = [];
  if (days > 0) parts.push(`${days}d`);
  if (hours > 0 || days > 0) parts.push(`${hours}h`);
  parts.push(`${mins}m`);
  if (days === 0 && hours === 0) parts.push(`${secs}s`);
  return parts.join(' ');
}

// ===========================================================================
// 1. ENCUESTAS PROGRAMADAS CON BOTONES Y ROL TEMPORAL AUTOMÁTICO
// ===========================================================================

export function buildPollMessagePayload(poll: IDiscordScheduledPoll): {
  content?: string;
  embeds: unknown[];
  components: unknown[];
} {
  const uniqueVoters = new Set<string>();
  let totalVotes = 0;
  for (const opt of poll.options) {
    for (const uid of opt.votes || []) {
      uniqueVoters.add(uid);
      totalVotes++;
    }
  }

  const endEpoch = Math.floor(new Date(poll.endAtIso).getTime() / 1000);
  const isClosed = poll.status === 'closed' || poll.status === 'cancelled';
  const maxVotes = Math.max(0, ...poll.options.map((o) => (o.votes || []).length));

  const optionLines = poll.options.map((opt, idx) => {
    const count = (opt.votes || []).length;
    const pct = totalVotes > 0 ? Math.round((count / totalVotes) * 100) : 0;
    const bar = buildProgressBar(totalVotes > 0 ? count / totalVotes : 0, 10);
    const isWinner = isClosed && maxVotes > 0 && count === maxVotes;
    const prefix = opt.emoji ? `${opt.emoji} ` : `${idx + 1}️⃣ `;
    const roleTag = opt.tempRoleId ? ` · 🏷️ <@&${opt.tempRoleId}>` : '';
    return `${isWinner ? '🏆 ' : ''}**${prefix}${opt.label}**${roleTag}\n\`${bar}\` **${pct}%** (${count} ${count === 1 ? 'voto' : 'votos'})`;
  });

  const tempRoleNotes: string[] = [];
  if (poll.sharedTempRoleId) {
    tempRoleNotes.push(`Participantes: <@&${poll.sharedTempRoleId}>`);
  }
  const perOptionRoles = poll.options.filter((o) => o.tempRoleId);
  if (perOptionRoles.length > 0) {
    tempRoleNotes.push(
      `Por elección: ${perOptionRoles.map((o) => `${o.label} → <@&${o.tempRoleId}>`).join(' · ')}`
    );
  }

  const statusLine =
    poll.status === 'cancelled'
      ? '🚫 **Encuesta cancelada**'
      : poll.status === 'closed'
        ? `🔒 **Encuesta finalizada** · ${
            poll.cleanupCompleted ? 'Roles temporales retirados' : 'Retirando roles temporales...'
          }`
        : `⏳ Cierra <t:${endEpoch}:R> (<t:${endEpoch}:f>)`;

  const fields: Array<{ name: string; value: string; inline?: boolean }> = [
    {
      name: 'Participación',
      value: `👥 **${uniqueVoters.size}** votantes (${totalVotes} votos) · ${
        poll.allowMultiple ? 'Selección múltiple' : poll.allowVoteChange ? 'Cambio permitido' : 'Voto único'
      }`,
      inline: false
    },
    {
      name: 'Horario',
      value: statusLine,
      inline: false
    }
  ];

  if (tempRoleNotes.length > 0) {
    fields.push({
      name: isClosed ? 'Rol temporal (Retirado al cierre)' : 'Rol temporal mientras dura la encuesta',
      value: tempRoleNotes.join('\n'),
      inline: false
    });
  }

  const rows: Array<{ type: number; components: unknown[] }> = [];
  for (let i = 0; i < poll.options.length; i += 5) {
    const slice = poll.options.slice(i, i + 5);
    rows.push({
      type: 1,
      components: slice.map((opt, localIdx) => {
        const idx = i + localIdx;
        return {
          type: 2,
          style: isClosed ? 2 : idx % 2 === 0 ? 1 : 3,
          label: `${opt.emoji ? `${opt.emoji} ` : ''}${opt.label}`.slice(0, 75),
          custom_id: `alpha_poll_vote:${poll.id}:${idx}`,
          disabled: isClosed
        };
      })
    });
  }

  const mention = formatMention(poll.mentionRoleId);

  return {
    ...(mention && !isClosed ? { content: mention } : {}),
    embeds: [
      {
        title: `📊 ${poll.title}`.slice(0, 240),
        description: `${poll.description ? `${poll.description}\n\n` : ''}${optionLines.join('\n\n')}`,
        color: poll.status === 'closed' ? 0x10b981 : poll.status === 'cancelled' ? 0x64748b : 0x6366f1,
        fields,
        footer: { text: `Alpha Polls · ID ${poll.id}` },
        timestamp: new Date().toISOString()
      }
    ],
    components: rows
  };
}

function recordTempRoleGrantInStore(
  guildId: string,
  userId: string,
  roleId: string,
  sourceId: string,
  expiresAtIso: string,
  reason: string
): void {
  const cfg = discordGuildStore.getGuildConfig(guildId);
  const existing = (cfg.temporaryRoles || []).filter(
    (g) => !(g.source === 'poll' && g.sourceId === sourceId && g.userId === userId && g.roleId === roleId && !g.removedAtIso)
  );
  const nextGrant: IDiscordTemporaryRoleGrant = {
    id: makeId('trole'),
    userId,
    roleId,
    source: 'poll',
    sourceId,
    expiresAtIso,
    reason
  };
  discordGuildStore.updateGuildConfig(guildId, {
    temporaryRoles: [...existing, nextGrant]
  });
}

export async function createScheduledPoll(params: {
  token: string;
  guildId: string;
  channelId: string;
  createdByUserId: string;
  title: string;
  description?: string;
  options: Array<{ label: string; emoji?: string; tempRoleId?: string }>;
  startAt?: string;
  endAt?: string;
  durationMinutes?: number;
  sharedTempRoleId?: string;
  allowMultiple?: boolean;
  allowVoteChange?: boolean;
  mentionRoleId?: string;
  nowMs?: number;
  fetchOverride?: DiscordFetchProvider;
}): Promise<{ poll: IDiscordScheduledPoll; publishedImmediately: boolean }> {
  const nowMs = params.nowMs ?? Date.now();
  const rawOpts = (params.options || [])
    .map((o) => ({
      label: String(o.label || '').trim().slice(0, 75),
      ...(o.emoji ? { emoji: String(o.emoji).trim() } : {}),
      ...(o.tempRoleId ? { tempRoleId: String(o.tempRoleId).trim() } : {})
    }))
    .filter((o) => o.label.length > 0)
    .slice(0, 10);

  if (rawOpts.length < 2) {
    throw new Error('Debes indicar al menos 2 opciones válidas para crear la encuesta.');
  }

  const cleanOpts: IDiscordScheduledPoll['options'] = [];
  for (let idx = 0; idx < rawOpts.length; idx++) {
    const o = rawOpts[idx];
    const resolvedOptRoleId = o.tempRoleId
      ? await resolveOptionalRoleId(params.token, params.guildId, o.tempRoleId, params.fetchOverride)
      : undefined;
    cleanOpts.push({
      id: `opt_${idx + 1}`,
      label: o.label,
      ...(o.emoji ? { emoji: o.emoji } : {}),
      ...(resolvedOptRoleId ? { tempRoleId: resolvedOptRoleId } : {}),
      votes: []
    });
  }

  const resolvedSharedTempRoleId = await resolveOptionalRoleId(
    params.token,
    params.guildId,
    params.sharedTempRoleId,
    params.fetchOverride
  );

  const startDate = parseFlexibleScheduleDate(params.startAt, { nowMs, defaultOffsetMinutes: 0 });
  let endDate: Date;
  if (params.endAt && String(params.endAt).trim()) {
    endDate = parseFlexibleScheduleDate(params.endAt, { nowMs: startDate.getTime() });
  } else {
    const mins = Math.max(1, Number(params.durationMinutes || 60));
    endDate = new Date(startDate.getTime() + mins * 60_000);
  }

  if (endDate.getTime() <= startDate.getTime() + 5000) {
    throw new Error('La fecha/hora de fin de la encuesta debe ser posterior al inicio.');
  }

  const shouldPublishNow = startDate.getTime() <= nowMs + 10_000;
  const poll: IDiscordScheduledPoll = {
    id: makeId('poll'),
    guildId: params.guildId,
    channelId: params.channelId,
    title: String(params.title || 'Encuesta').trim().slice(0, 200),
    ...(params.description ? { description: String(params.description).trim().slice(0, 1000) } : {}),
    options: cleanOpts,
    ...(resolvedSharedTempRoleId ? { sharedTempRoleId: resolvedSharedTempRoleId } : {}),
    allowMultiple: Boolean(params.allowMultiple),
    allowVoteChange: params.allowVoteChange !== false,
    ...(params.mentionRoleId ? { mentionRoleId: String(params.mentionRoleId).trim() } : {}),
    startAtIso: startDate.toISOString(),
    endAtIso: endDate.toISOString(),
    status: shouldPublishNow ? 'active' : 'scheduled',
    createdByUserId: params.createdByUserId,
    grantedTempRoles: [],
    cleanupCompleted: false,
    createdAt: new Date(nowMs).toISOString()
  };

  if (shouldPublishNow) {
    const payload = buildPollMessagePayload(poll);
    const posted = (await DiscordExecutor.apiRequest(
      params.token,
      `/channels/${poll.channelId}/messages`,
      { method: 'POST', body: payload },
      params.fetchOverride
    )) as { id?: string };
    poll.messageId = posted?.id;
  }

  const cfg = discordGuildStore.getGuildConfig(params.guildId);
  discordGuildStore.updateGuildConfig(params.guildId, {
    polls: [...(cfg.polls || []), poll]
  });

  return { poll, publishedImmediately: shouldPublishNow };
}

export async function handlePollVoteClick(params: {
  token: string;
  guildId: string;
  userId: string;
  pollId: string;
  optionIndex: number;
  nowMs?: number;
  fetchOverride?: DiscordFetchProvider;
}): Promise<string> {
  const nowMs = params.nowMs ?? Date.now();
  const cfg = discordGuildStore.getGuildConfig(params.guildId);
  const poll = (cfg.polls || []).find((p) => p.id === params.pollId);
  if (!poll) {
    return '⚠️ Esta encuesta ya no existe en el registro.';
  }

  if (poll.status === 'scheduled') {
    const startEpoch = Math.floor(new Date(poll.startAtIso).getTime() / 1000);
    return `⏳ Esta encuesta todavía no ha empezado (inicia <t:${startEpoch}:R>).`;
  }

  if (poll.status !== 'active') {
    return '🔒 Esta encuesta ya está cerrada y no admite más votos.';
  }

  if (nowMs >= new Date(poll.endAtIso).getTime()) {
    await tickGuildPolls({
      token: params.token,
      guildId: params.guildId,
      nowMs,
      fetchOverride: params.fetchOverride
    });
    return '🔒 El tiempo de esta encuesta acaba de terminar.';
  }

  const targetOpt = poll.options[params.optionIndex];
  if (!targetOpt) {
    return '⚠️ Opción de encuesta no válida.';
  }

  const alreadyInTarget = targetOpt.votes.includes(params.userId);
  const previousIndices = poll.options
    .map((o, idx) => (o.votes.includes(params.userId) ? idx : -1))
    .filter((i) => i >= 0);

  if (!poll.allowMultiple && !poll.allowVoteChange && previousIndices.length > 0) {
    return '⚠️ Ya votaste en esta encuesta y no se permite cambiar el voto.';
  }

  const rolesToRemoveNow = new Set<string>();
  const rolesToEnsureNow = new Set<string>();

  if (poll.allowMultiple) {
    if (alreadyInTarget) {
      targetOpt.votes = targetOpt.votes.filter((u) => u !== params.userId);
      if (targetOpt.tempRoleId) rolesToRemoveNow.add(targetOpt.tempRoleId);
    } else {
      targetOpt.votes.push(params.userId);
      if (targetOpt.tempRoleId) rolesToEnsureNow.add(targetOpt.tempRoleId);
    }
  } else {
    if (alreadyInTarget) {
      const hasShared = poll.sharedTempRoleId ? `<@&${poll.sharedTempRoleId}>` : '';
      return `✅ Tu voto ya está registrado en **${targetOpt.label}**${hasShared ? ` (rol temporal ${hasShared})` : ''}.`;
    }
    for (const prevIdx of previousIndices) {
      const prevOpt = poll.options[prevIdx];
      prevOpt.votes = prevOpt.votes.filter((u) => u !== params.userId);
      if (prevOpt.tempRoleId && prevOpt.tempRoleId !== targetOpt.tempRoleId) {
        rolesToRemoveNow.add(prevOpt.tempRoleId);
      }
    }
    targetOpt.votes.push(params.userId);
    if (targetOpt.tempRoleId) rolesToEnsureNow.add(targetOpt.tempRoleId);
  }

  const userStillHasAnyVote = poll.options.some((o) => o.votes.includes(params.userId));
  if (poll.sharedTempRoleId) {
    if (userStillHasAnyVote) rolesToEnsureNow.add(poll.sharedTempRoleId);
    else rolesToRemoveNow.add(poll.sharedTempRoleId);
  }

  // Asegurar que no quitamos un rol que sigue activo en otra opción seleccionada
  for (const activeRole of rolesToEnsureNow) {
    rolesToRemoveNow.delete(activeRole);
  }

  const roleWarnings: string[] = [];
  const grantedSet = new Map<string, IDiscordPollTempRoleGrant>();
  for (const g of poll.grantedTempRoles || []) {
    grantedSet.set(`${g.userId}:${g.roleId}`, g);
  }

  for (const rId of rolesToRemoveNow) {
    try {
      await DiscordExecutor.removeMemberRole(
        params.token,
        params.guildId,
        params.userId,
        rId,
        `Cambio/retirada de voto en encuesta "${poll.title}"`,
        params.fetchOverride
      );
      grantedSet.delete(`${params.userId}:${rId}`);
      const curCfgForLedger = discordGuildStore.getGuildConfig(params.guildId);
      const cleanNowIso = new Date(nowMs).toISOString();
      discordGuildStore.updateGuildConfig(params.guildId, {
        temporaryRoles: (curCfgForLedger.temporaryRoles || []).map((tr) =>
          tr.source === 'poll' && tr.sourceId === poll.id && tr.userId === params.userId && tr.roleId === rId && !tr.removedAtIso
            ? { ...tr, removedAtIso: cleanNowIso }
            : tr
        )
      });
    } catch (err: unknown) {
      roleWarnings.push(`No pude retirar <@&${rId}>: ${err instanceof Error ? err.message : '403'}`);
    }
  }

  const assignedMentions: string[] = [];
  for (const rId of rolesToEnsureNow) {
    assignedMentions.push(`<@&${rId}>`);
    if (grantedSet.has(`${params.userId}:${rId}`)) continue;
    try {
      await DiscordExecutor.assignMemberRole(
        params.token,
        params.guildId,
        params.userId,
        rId,
        `Rol temporal por encuesta "${poll.title}"`,
        params.fetchOverride
      );
      grantedSet.set(`${params.userId}:${rId}`, { userId: params.userId, roleId: rId });
      recordTempRoleGrantInStore(
        params.guildId,
        params.userId,
        rId,
        poll.id,
        poll.endAtIso,
        `Encuesta: ${poll.title}`
      );
    } catch (err: unknown) {
      roleWarnings.push(`No pude asignar rol temporal <@&${rId}> (revisa jerarquía de roles): ${err instanceof Error ? err.message : 'error'}`);
    }
  }

  poll.grantedTempRoles = Array.from(grantedSet.values());

  const updatedPolls = (cfg.polls || []).map((p) => (p.id === poll.id ? poll : p));
  discordGuildStore.updateGuildConfig(params.guildId, { polls: updatedPolls });

  if (poll.messageId) {
    try {
      const nextPayload = buildPollMessagePayload(poll);
      await DiscordExecutor.apiRequest(
        params.token,
        `/channels/${poll.channelId}/messages/${poll.messageId}`,
        { method: 'PATCH', body: nextPayload },
        params.fetchOverride
      );
    } catch {}
  }

  const baseMsg = userStillHasAnyVote
    ? `✅ Voto guardado en **${targetOpt.label}**.${
        assignedMentions.length > 0
          ? ` 🏷️ Rol temporal asignado hasta finalizar: ${assignedMentions.join(', ')}.`
          : ''
      }`
    : `✅ Tu voto en **${targetOpt.label}** fue retirado.`;

  return roleWarnings.length > 0 ? `${baseMsg}\n⚠️ ${roleWarnings.join(' · ')}` : baseMsg;
}

async function cleanupPollTemporaryRoles(params: {
  token: string;
  guildId: string;
  poll: IDiscordScheduledPoll;
  fetchOverride?: DiscordFetchProvider;
}): Promise<{ removedCount: number; remaining: IDiscordPollTempRoleGrant[] }> {
  const remaining: IDiscordPollTempRoleGrant[] = [];
  let removedCount = 0;

  for (const grant of params.poll.grantedTempRoles || []) {
    try {
      await DiscordExecutor.removeMemberRole(
        params.token,
        params.guildId,
        grant.userId,
        grant.roleId,
        `Fin de encuesta "${params.poll.title}" — rol temporal expirado`,
        params.fetchOverride
      );
      removedCount++;
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : String(err);
      // Si el usuario ya salió del servidor o el rol fue borrado, no reintentar indefinidamente
      if (msg.includes('404') || msg.includes('Unknown')) {
        removedCount++;
      } else {
        remaining.push(grant);
      }
    }
  }

  return { removedCount, remaining };
}

export async function closeOrCancelPollNow(params: {
  token: string;
  guildId: string;
  pollId: string;
  cancel?: boolean;
  nowMs?: number;
  fetchOverride?: DiscordFetchProvider;
}): Promise<{ poll: IDiscordScheduledPoll; removedRoles: number }> {
  const nowMs = params.nowMs ?? Date.now();
  const cfg = discordGuildStore.getGuildConfig(params.guildId);
  const target = (cfg.polls || []).find((p) => p.id === params.pollId);
  if (!target) {
    throw new Error(`No encontré ninguna encuesta con ID "${params.pollId}".`);
  }

  target.status = params.cancel ? 'cancelled' : 'closed';
  target.closedAt = new Date(nowMs).toISOString();

  const cleanup = await cleanupPollTemporaryRoles({
    token: params.token,
    guildId: params.guildId,
    poll: target,
    fetchOverride: params.fetchOverride
  });
  target.grantedTempRoles = cleanup.remaining;
  target.cleanupCompleted = cleanup.remaining.length === 0;

  const nowIso = new Date(nowMs).toISOString();
  const nextTempLedger = (cfg.temporaryRoles || []).map((tr) =>
    tr.source === 'poll' && tr.sourceId === target.id && !tr.removedAtIso
      ? { ...tr, removedAtIso: nowIso }
      : tr
  );

  discordGuildStore.updateGuildConfig(params.guildId, {
    polls: (cfg.polls || []).map((p) => (p.id === target.id ? target : p)),
    temporaryRoles: nextTempLedger
  });

  if (target.messageId) {
    try {
      await DiscordExecutor.apiRequest(
        params.token,
        `/channels/${target.channelId}/messages/${target.messageId}`,
        { method: 'PATCH', body: buildPollMessagePayload(target) },
        params.fetchOverride
      );
    } catch {}
  }

  return { poll: target, removedRoles: cleanup.removedCount };
}

export async function tickGuildPolls(params: {
  token: string;
  guildId: string;
  nowMs?: number;
  fetchOverride?: DiscordFetchProvider;
}): Promise<{ started: number; closed: number; removedRoles: number }> {
  const nowMs = params.nowMs ?? Date.now();
  const cfg = discordGuildStore.getGuildConfig(params.guildId);
  const polls = cfg.polls || [];
  let started = 0;
  let closed = 0;
  let removedRoles = 0;
  let dirty = false;

  const updatedPolls: IDiscordScheduledPoll[] = [];
  const cleanedGrantKeys = new Set<string>();
  const registerRemovedGrants = (pollId: string, before: Array<{ userId: string; roleId: string }>, remaining: Array<{ userId: string; roleId: string }>) => {
    const remainingKeys = new Set(remaining.map((r) => `${r.userId}:${r.roleId}`));
    for (const b of before) {
      const k = `${b.userId}:${b.roleId}`;
      if (!remainingKeys.has(k)) {
        cleanedGrantKeys.add(`${pollId}:${k}`);
      }
    }
  };

  for (const rawPoll of polls) {
    const poll: IDiscordScheduledPoll = {
      ...rawPoll,
      options: (rawPoll.options || []).map((o) => ({ ...o, votes: [...(o.votes || [])] })),
      grantedTempRoles: [...(rawPoll.grantedTempRoles || [])]
    };

    const startMs = new Date(poll.startAtIso).getTime();
    const endMs = new Date(poll.endAtIso).getTime();

    if (poll.status === 'scheduled' && nowMs >= startMs && nowMs < endMs) {
      poll.status = 'active';
      try {
        const posted = (await DiscordExecutor.apiRequest(
          params.token,
          `/channels/${poll.channelId}/messages`,
          { method: 'POST', body: buildPollMessagePayload(poll) },
          params.fetchOverride
        )) as { id?: string };
        poll.messageId = posted?.id;
        started++;
        dirty = true;
      } catch {
        poll.status = 'scheduled';
      }
    } else if (
      (poll.status === 'active' || poll.status === 'scheduled') &&
      nowMs >= endMs
    ) {
      const wasActiveOrScheduled = poll.status === 'active';
      poll.status = 'closed';
      poll.closedAt = new Date(nowMs).toISOString();

      const beforeGrants = [...poll.grantedTempRoles];
      const cleanup = await cleanupPollTemporaryRoles({
        token: params.token,
        guildId: params.guildId,
        poll,
        fetchOverride: params.fetchOverride
      });
      registerRemovedGrants(poll.id, beforeGrants, cleanup.remaining);
      removedRoles += cleanup.removedCount;
      poll.grantedTempRoles = cleanup.remaining;
      poll.cleanupCompleted = cleanup.remaining.length === 0;
      closed++;
      dirty = true;

      if (wasActiveOrScheduled && poll.messageId) {
        try {
          await DiscordExecutor.apiRequest(
            params.token,
            `/channels/${poll.channelId}/messages/${poll.messageId}`,
            { method: 'PATCH', body: buildPollMessagePayload(poll) },
            params.fetchOverride
          );
          const maxV = Math.max(0, ...poll.options.map((o) => o.votes.length));
          const winners =
            maxV > 0 ? poll.options.filter((o) => o.votes.length === maxV).map((o) => `**${o.label}**`) : [];
          await DiscordExecutor.apiRequest(
            params.token,
            `/channels/${poll.channelId}/messages`,
            {
              method: 'POST',
              body: {
                embeds: [
                  {
                    title: `🏁 Encuesta Finalizada: ${poll.title}`,
                    description:
                      winners.length > 0
                        ? `Ganador(es): ${winners.join(' · ')} (${maxV} votos).`
                        : 'No se registraron votos en esta encuesta.',
                    color: 0x10b981,
                    ...(cleanup.removedCount > 0
                      ? {
                          footer: {
                            text: `Se retiraron ${cleanup.removedCount} roles temporales automáticamente`
                          }
                        }
                      : {})
                  }
                ]
              }
            },
            params.fetchOverride
          );
        } catch {}
      }
    } else if (
      (poll.status === 'closed' || poll.status === 'cancelled') &&
      !poll.cleanupCompleted &&
      poll.grantedTempRoles.length > 0
    ) {
      const beforeGrants = [...poll.grantedTempRoles];
      const cleanup = await cleanupPollTemporaryRoles({
        token: params.token,
        guildId: params.guildId,
        poll,
        fetchOverride: params.fetchOverride
      });
      registerRemovedGrants(poll.id, beforeGrants, cleanup.remaining);
      removedRoles += cleanup.removedCount;
      poll.grantedTempRoles = cleanup.remaining;
      poll.cleanupCompleted = cleanup.remaining.length === 0;
      dirty = true;
    }

    updatedPolls.push(poll);
  }

  // También expirar cualquier rol temporal suelto del ledger cuyo expiresAtIso haya vencido
  const nowIso = new Date(nowMs).toISOString();
  const nextTempLedger: IDiscordTemporaryRoleGrant[] = [];
  for (const grant of cfg.temporaryRoles || []) {
    if (
      !grant.removedAtIso &&
      grant.source === 'poll' &&
      grant.sourceId &&
      cleanedGrantKeys.has(`${grant.sourceId}:${grant.userId}:${grant.roleId}`)
    ) {
      nextTempLedger.push({ ...grant, removedAtIso: nowIso });
      dirty = true;
      continue;
    }
    if (!grant.removedAtIso && nowMs >= new Date(grant.expiresAtIso).getTime()) {
      try {
        await DiscordExecutor.removeMemberRole(
          params.token,
          params.guildId,
          grant.userId,
          grant.roleId,
          grant.reason ? `Expirado: ${grant.reason}` : 'Rol temporal expirado',
          params.fetchOverride
        );
        removedRoles++;
        nextTempLedger.push({ ...grant, removedAtIso: nowIso });
        dirty = true;
        continue;
      } catch (err: unknown) {
        const msg = err instanceof Error ? err.message : '';
        if (msg.includes('404') || msg.includes('Unknown')) {
          nextTempLedger.push({ ...grant, removedAtIso: nowIso });
          dirty = true;
          continue;
        }
      }
    }
    nextTempLedger.push(grant);
  }

  if (dirty) {
    discordGuildStore.updateGuildConfig(params.guildId, {
      polls: updatedPolls,
      temporaryRoles: nextTempLedger
    });
  }

  return { started, closed, removedRoles };
}

// ===========================================================================
// 2. REGISTRO AUTOMÁTICO DE TRIBUS (ROL + CANAL PRIVADO + INVITACIONES)
// ===========================================================================

export function buildTribePanelPayload(tribe: IDiscordTribeRecord, maxMembers: number): {
  embeds: unknown[];
  components: unknown[];
} {
  if (tribe.textChannelId || tribe.voiceChannelId) {
    return {
      embeds: [
        {
          title: `🛡️ Tribu ${tribe.name}`,
          description:
            `Bienvenido/a a la base privada de **${tribe.name}**.\n` +
            `Usa \`/tribu invitar @jugador\` en cualquier canal para invitar nuevos miembros (máximo **${maxMembers}**).`,
          color: 0x10b981,
          fields: [
            { name: '👑 Líder', value: `<@${tribe.leaderId}>`, inline: true },
            { name: '👥 Miembros', value: `${tribe.memberIds.length}/${maxMembers}`, inline: true },
            {
              name: 'Lista de miembros',
              value: tribe.memberIds.map((id) => `• <@${id}>${id === tribe.leaderId ? ' 👑' : ''}`).join('\n') || 'Sin miembros',
              inline: false
            }
          ],
          footer: { text: `Alpha Tribus · ID ${tribe.id}` }
        }
      ],
      components: [
        {
          type: 1,
          components: [
            {
              type: 2,
              style: 1,
              label: '📋 Ver Miembros',
              custom_id: `alpha_tribe_info:${tribe.id}`
            },
            {
              type: 2,
              style: 4,
              label: '🚪 Salir de la Tribu',
              custom_id: `alpha_tribe_leave:${tribe.id}`
            }
          ]
        }
      ]
    };
  }

  return {
    embeds: [
      {
        title: `🛡️ Tribu ${tribe.name}`,
        description: `Rol estético de tribu ${tribe.roleId ? `<@&${tribe.roleId}>` : ''}`,
        color: 0x10b981,
        fields: [
          { name: '👥 Miembros', value: `${tribe.memberIds.length}`, inline: true },
          {
            name: 'Lista',
            value: tribe.memberIds.map((id) => `• <@${id}>`).join('\n') || 'Sin miembros',
            inline: false
          }
        ],
        footer: { text: `Alpha Tribus · ID ${tribe.id}` }
      }
    ],
    components: []
  };
}

export function parseMemberListTokens(input: string | string[] | undefined): string[] {
  if (!input) return [];
  const rawChunks = Array.isArray(input) ? input.map((v) => String(v || '')) : [String(input)];
  const tokens: string[] = [];
  const seen = new Set<string>();

  const pushToken = (val: string) => {
    const cleaned = val.trim().replace(/^@+/, '').trim();
    if (!cleaned || seen.has(cleaned.toLowerCase())) return;
    seen.add(cleaned.toLowerCase());
    tokens.push(cleaned);
  };

  for (const raw of rawChunks) {
    let working = String(raw || '').trim();
    if (!working) continue;

    // 1. Extraer menciones <@id> / <@!id> y snowflakes directos antes de partir separadores
    working = working.replace(/<@!?(\d{15,22})>|(?<!\d)(\d{15,22})(?!\d)/g, (_full, g1, g2) => {
      const id = String(g1 || g2 || '').trim();
      if (id) pushToken(id);
      return ',';
    });

    // 2. Separar por comas, punto y coma, saltos de línea, barras o conjunciones explícitas
    const segments = working
      .split(/[,;\r\n|]+/)
      .map((s) => s.trim())
      .filter(Boolean);

    for (const rawSeg of segments) {
      const seg = rawSeg
        .replace(/^(?:y|e|and|&)\s+/i, '')
        .replace(/\s+(?:y|e|and|&)$/i, '')
        .trim();
      if (!seg || /^(?:y|e|and|&)$/i.test(seg)) continue;

      // Separar múltiples @menciones en la misma línea (@juan @pedro)
      const byAt = seg.split(/\s+(?=@)/).map((s) => s.trim()).filter(Boolean);
      for (const piece of byAt) {
        if (/^(?:y|e|and|&)$/i.test(piece)) continue;
        // Manejar "Nombre1 y Nombre2" o "Nombre1 and Nombre2" cuando son identificadores simples
        const conjMatch = /^([^\s@]+)\s+(?:y|e|and|&)\s+([^\s@]+)$/i.exec(piece);
        if (conjMatch) {
          pushToken(conjMatch[1]);
          pushToken(conjMatch[2]);
        } else {
          pushToken(piece);
        }
      }
    }
  }

  return tokens;
}

export async function resolveListedMemberIds(params: {
  token: string;
  guildId: string;
  memberInputs: string | string[] | undefined;
  fetchOverride?: DiscordFetchProvider;
}): Promise<{ resolvedIds: string[]; unresolved: string[] }> {
  const rawTokens = parseMemberListTokens(params.memberInputs);
  const resolvedIds: string[] = [];
  const unresolved: string[] = [];
  const seenIds = new Set<string>();

  for (const tok of rawTokens) {
    const directId = DiscordExecutor.extractSnowflake(tok);
    if (directId) {
      if (!seenIds.has(directId)) {
        seenIds.add(directId);
        resolvedIds.push(directId);
      }
      continue;
    }

    try {
      const matches = (
        await DiscordExecutor.findGuildMembers(params.token, params.guildId, tok, 10, params.fetchOverride)
      ).filter((m) => !m.bot);

      if (matches.length === 1) {
        if (!seenIds.has(matches[0].userId)) {
          seenIds.add(matches[0].userId);
          resolvedIds.push(matches[0].userId);
        }
        continue;
      }

      if (matches.length > 1) {
        const lower = tok.toLowerCase();
        const exact = matches.filter(
          (m) =>
            m.username.toLowerCase() === lower ||
            (m.globalName || '').toLowerCase() === lower ||
            (m.nick || '').toLowerCase() === lower ||
            m.displayName.toLowerCase() === lower
        );
        if (exact.length === 1) {
          if (!seenIds.has(exact[0].userId)) {
            seenIds.add(exact[0].userId);
            resolvedIds.push(exact[0].userId);
          }
          continue;
        }
      }

      unresolved.push(tok);
    } catch {
      unresolved.push(tok);
    }
  }

  return { resolvedIds, unresolved };
}

async function placeRoleAtBottomOfChain(params: {
  token: string;
  guildId: string;
  roleId: string;
  anchorRoleIdOrName?: string;
  fetchOverride?: DiscordFetchProvider;
}): Promise<number> {
  let targetPosition = 1;

  if (params.anchorRoleIdOrName) {
    try {
      const cleanAnchor = params.anchorRoleIdOrName.replace(/[<@&>]/g, '').trim();
      const rolesRaw = (await DiscordExecutor.apiRequest(
        params.token,
        `/guilds/${params.guildId}/roles`,
        { method: 'GET' },
        params.fetchOverride
      )) as Array<{ id?: string; name?: string; position?: number }>;
      if (Array.isArray(rolesRaw)) {
        const lower = cleanAnchor.toLowerCase();
        const anchor = rolesRaw.find(
          (r) =>
            String(r.id) !== params.guildId &&
            (String(r.id) === cleanAnchor || String(r.name || '').trim().toLowerCase() === lower)
        );
        if (anchor && typeof anchor.position === 'number') {
          targetPosition = Math.max(1, Number(anchor.position) - 1);
        }
      }
    } catch {}
  }

  try {
    await DiscordExecutor.apiRequest(
      params.token,
      `/guilds/${params.guildId}/roles`,
      {
        method: 'PATCH',
        body: [{ id: params.roleId, position: targetPosition }],
        reason: 'Ubicar rol estético de tribu abajo en la jerarquía de roles'
      },
      params.fetchOverride
    );
  } catch {
    // Mejor esfuerzo: si Discord ya lo ubicó en posición 1 o falta permiso de reordenar, continuar sin romper
  }

  return targetPosition;
}

const TRIBE_NAMED_COLORS: Record<string, number> = {
  verde: 0x10b981,
  green: 0x10b981,
  esmeralda: 0x10b981,
  azul: 0x3b82f6,
  blue: 0x3b82f6,
  cyan: 0x06b6d4,
  cian: 0x06b6d4,
  celeste: 0x0ea5e9,
  rojo: 0xef4444,
  red: 0xef4444,
  morado: 0x8b5cf6,
  violeta: 0x8b5cf6,
  purple: 0x8b5cf6,
  dorado: 0xf59e0b,
  amarillo: 0xeab308,
  gold: 0xf59e0b,
  naranja: 0xf97316,
  orange: 0xf97316,
  rosa: 0xec4899,
  pink: 0xec4899,
  blanco: 0xf8fafc,
  white: 0xf8fafc,
  negro: 0x1e293b,
  black: 0x1e293b
};

function parseTribeColor(rawColor?: string): number {
  const clean = String(rawColor || '').trim().toLowerCase();
  if (!clean) return 0x10b981;
  if (clean in TRIBE_NAMED_COLORS) return TRIBE_NAMED_COLORS[clean];
  if (/^#?[0-9a-f]{6}$/i.test(clean)) {
    return parseInt(clean.replace('#', ''), 16);
  }
  return 0x10b981;
}

export function buildTribeRegistrationPanelPayload(cfg: IDiscordGuildConfig): {
  embeds: unknown[];
  components: unknown[];
} {
  const maxMembers = Math.max(1, Number(cfg.tribes?.maxMembers || 3));
  const maxAlliances = Math.max(0, Number(cfg.tribes?.maxAlliances ?? 1));
  const totalTribes = (cfg.tribes?.entries || []).length;
  const totalAlliances = (cfg.tribes?.alliances || []).length;
  const usesChannels = Boolean(cfg.tribes?.allowTextChannel || cfg.tribes?.allowVoiceChannel);

  return {
    embeds: [
      {
        title: `🛡️ Registro de Tribus y Alianzas · ${cfg.guildName || 'Servidor'}`,
        description:
          'Pulsa **🛡️ Registrar Tribu** para crear el **rol estético oficial** de tu tribu y recibirlo al instante.\n' +
          `• Usa **🎛️ Mi Tribu / Miembros** para añadir o quitar compañeros directamente desde la lista de Discord (**hasta ${maxMembers}**).\n` +
          `• Usa **🤝 Alianzas** para proponer, aceptar o romper alianzas con otras tribus (**máx. ${maxAlliances}** por tribu).`,
        color: 0x10b981,
        fields: [
          { name: '👥 Límite por tribu', value: `Hasta **${maxMembers}** miembros`, inline: true },
          {
            name: '🤝 Alianzas',
            value: maxAlliances > 0 ? `Hasta **${maxAlliances}** por tribu` : 'Desactivadas',
            inline: true
          },
          {
            name: '📋 Registradas',
            value: `**${totalTribes}** tribus · **${totalAlliances}** alianzas`,
            inline: true
          },
          {
            name: '🎨 Rol generado',
            value: usesChannels ? 'Rol de tribu + canales privados' : 'Rol estético abajo en la jerarquía',
            inline: false
          }
        ],
        footer: { text: 'Alpha Tribus & Alianzas · También disponible con /tribu, /alianza o mencionando a @Alpha' }
      }
    ],
    components: [
      {
        type: 1,
        components: [
          {
            type: 2,
            style: 3,
            label: '🛡️ Registrar Tribu',
            custom_id: 'alpha_tribe_open_register'
          },
          {
            type: 2,
            style: 1,
            label: '🎛️ Mi Tribu / Miembros',
            custom_id: 'alpha_tribe_open_manage'
          },
          {
            type: 2,
            style: 2,
            label: '👥 Dar Rol (Lista)',
            custom_id: 'alpha_tribe_open_assign'
          },
          {
            type: 2,
            style: 1,
            label: '🤝 Alianzas',
            custom_id: 'alpha_tribe_open_alliances'
          },
          {
            type: 2,
            style: 2,
            label: '📋 Ver Tribus',
            custom_id: 'alpha_tribe_list_public'
          }
        ]
      }
    ]
  };
}

export function buildTribeManageEphemeralPayload(params: {
  cfg: IDiscordGuildConfig;
  userId: string;
  isAuthorizedAdmin: boolean;
  tribeIdOverride?: string;
}): Record<string, unknown> {
  const entries = params.cfg.tribes?.entries || [];
  const alliances = params.cfg.tribes?.alliances || [];
  const maxMembers = Math.max(1, Number(params.cfg.tribes?.maxMembers || 3));

  const targetTribe = params.tribeIdOverride
    ? entries.find((t) => t.id === params.tribeIdOverride)
    : entries.find((t) => t.leaderId === params.userId) ||
      entries.find((t) => t.memberIds.includes(params.userId));

  if (!targetTribe) {
    return {
      embeds: [
        {
          title: '🛡️ No perteneces a ninguna tribu aún',
          description:
            'Pulsa **🛡️ Registrar Tribu** en el panel principal (o escribe `/tribu accion:Crear tribu / rol estético nombre:TuTribu`) para crear tu tribu al instante.',
          color: 0xf59e0b
        }
      ],
      components: [
        {
          type: 1,
          components: [
            {
              type: 2,
              style: 3,
              label: '🛡️ Registrar Mi Tribu Ahora',
              custom_id: 'alpha_tribe_open_register'
            },
            {
              type: 2,
              style: 2,
              label: '📋 Ver Tribus',
              custom_id: 'alpha_tribe_list_public'
            }
          ]
        }
      ]
    };
  }

  const isLeaderOrAdmin = targetTribe.leaderId === params.userId || params.isAuthorizedAdmin;
  const tribeAlliances = alliances.filter((a) => a.tribeIds.includes(targetTribe.id));
  const alliedNames = tribeAlliances.map((a) => {
    const otherId = a.tribeIds.find((id) => id !== targetTribe.id);
    const other = entries.find((t) => t.id === otherId);
    return `${other?.name || a.name}${a.roleId ? ` (<@&${a.roleId}>)` : ''}`;
  });

  const remainingSlots = Math.max(0, maxMembers - targetTribe.memberIds.length);
  const removableIds = targetTribe.memberIds.filter(
    (id) => params.isAuthorizedAdmin || id !== targetTribe.leaderId
  );

  const embed = {
    title: `🛡️ Gestión de Tribu: ${targetTribe.name}`,
    description:
      `**Rol:** ${targetTribe.roleId ? `<@&${targetTribe.roleId}>` : 'Sin rol'}\n` +
      `**👑 Líder:** <@${targetTribe.leaderId}>\n` +
      `**👥 Miembros (${targetTribe.memberIds.length}/${maxMembers}):** ${
        targetTribe.memberIds.map((id) => `<@${id}>`).join(', ') || 'Ninguno'
      }\n` +
      `**🤝 Alianzas:** ${alliedNames.length > 0 ? alliedNames.join(', ') : 'Sin alianzas'}`,
    color: parseTribeColor(targetTribe.colorHex),
    footer: { text: `Alpha Tribus · ID ${targetTribe.id}` }
  };

  const components: unknown[] = [];

  if (isLeaderOrAdmin) {
    if (params.isAuthorizedAdmin || remainingSlots > 0) {
      components.push({
        type: 1,
        components: [
          {
            type: 5, // Discord User Select Menu
            custom_id: `alpha_tribe_user_add:${targetTribe.id}`,
            placeholder: params.isAuthorizedAdmin
              ? `➕ Seleccionar jugadores para añadir a ${targetTribe.name}...`.slice(0, 100)
              : `➕ Añadir compañeros (${remainingSlots} hueco(s) libre(s))...`.slice(0, 100),
            min_values: 1,
            max_values: params.isAuthorizedAdmin ? 25 : Math.min(25, remainingSlots)
          }
        ]
      });
    }

    if (removableIds.length > 0) {
      components.push({
        type: 1,
        components: [
          {
            type: 3, // String Select con miembros actuales
            custom_id: `alpha_tribe_user_remove:${targetTribe.id}`,
            placeholder: '➖ Quitar o expulsar un miembro de la tribu...',
            min_values: 1,
            max_values: Math.min(removableIds.length, 25),
            options: removableIds.slice(0, 25).map((uid) => ({
              label: `Quitar miembro (${uid.slice(-6)})`,
              description: uid === targetTribe.leaderId ? 'Líder de tribu' : 'Miembro de tribu',
              value: uid
            }))
          }
        ]
      });
    }

    components.push({
      type: 1,
      components: [
        {
          type: 2,
          style: 1,
          label: '🤝 Alianzas',
          custom_id: 'alpha_tribe_open_alliances'
        },
        {
          type: 2,
          style: 2,
          label: '🎨 Color',
          custom_id: `alpha_tribe_open_color:${targetTribe.id}`
        },
        {
          type: 2,
          style: 2,
          label: '📝 Dar Rol (Lista)',
          custom_id: 'alpha_tribe_open_assign'
        },
        {
          type: 2,
          style: 4,
          label: '🗑️ Disolver Tribu',
          custom_id: `alpha_tribe_disband:${targetTribe.id}`
        }
      ]
    });
  } else {
    components.push({
      type: 1,
      components: [
        {
          type: 2,
          style: 1,
          label: '🤝 Ver Alianzas',
          custom_id: 'alpha_tribe_open_alliances'
        },
        {
          type: 2,
          style: 4,
          label: '🚪 Salir de la Tribu',
          custom_id: `alpha_tribe_leave:${targetTribe.id}`
        }
      ]
    });
  }

  return { embeds: [embed], components };
}

export function buildAllianceManagerPayload(params: {
  cfg: IDiscordGuildConfig;
  userId: string;
  isAuthorizedAdmin: boolean;
}): Record<string, unknown> {
  const entries = params.cfg.tribes?.entries || [];
  const alliances = params.cfg.tribes?.alliances || [];
  const proposals = params.cfg.tribes?.allianceProposals || [];
  const maxAlliances = Math.max(0, Number(params.cfg.tribes?.maxAlliances ?? 1));

  const myTribe =
    entries.find((t) => t.leaderId === params.userId) ||
    entries.find((t) => t.memberIds.includes(params.userId));

  const activeText =
    alliances.length === 0
      ? 'Ninguna alianza activa todavía.'
      : alliances
          .slice(0, 12)
          .map((a) => {
            const names = a.tribeIds
              .map((tid) => entries.find((t) => t.id === tid)?.name || tid)
              .join(' 🤝 ');
            return `• **${names}**${a.roleId ? ` — Rol: <@&${a.roleId}>` : ''}`;
          })
          .join('\n');

  if (!myTribe) {
    return {
      embeds: [
        {
          title: '🤝 Alianzas entre Tribus',
          description:
            `Para proponer o aceptar alianzas primero debes pertenecer a una tribu registrada (usa **🛡️ Registrar Tribu**).\n\n**Alianzas activas (${alliances.length}):**\n${activeText}`,
          color: 0x0ea5e9
        }
      ],
      components: [
        {
          type: 1,
          components: [
            { type: 2, style: 3, label: '🛡️ Registrar Tribu', custom_id: 'alpha_tribe_open_register' }
          ]
        }
      ]
    };
  }

  const isLeaderOrAdmin = myTribe.leaderId === params.userId || params.isAuthorizedAdmin;
  const myAlliances = alliances.filter((a) => a.tribeIds.includes(myTribe.id));
  const incomingProposals = proposals.filter((p) => p.toTribeId === myTribe.id);
  const outgoingProposals = proposals.filter((p) => p.fromTribeId === myTribe.id);

  const alliedTribeIds = new Set<string>();
  for (const a of myAlliances) {
    for (const tid of a.tribeIds) alliedTribeIds.add(tid);
  }
  const eligibleTargets = entries.filter(
    (t) =>
      t.id !== myTribe.id &&
      !alliedTribeIds.has(t.id) &&
      !outgoingProposals.some((p) => p.toTribeId === t.id)
  );

  const embed = {
    title: `🤝 Alianzas · ${myTribe.name}`,
    description:
      `**Tus alianzas (${myAlliances.length}/${maxAlliances}):** ${
        myAlliances.length > 0
          ? myAlliances
              .map((a) => {
                const otherId = a.tribeIds.find((id) => id !== myTribe.id);
                const other = entries.find((t) => t.id === otherId);
                return `**${other?.name || a.name}**${a.roleId ? ` (<@&${a.roleId}>)` : ''}`;
              })
              .join(', ')
          : 'Ninguna'
      }\n` +
      (incomingProposals.length > 0
        ? `\n📨 **Propuestas entrantes:** ${incomingProposals
            .map((p) => `**${entries.find((t) => t.id === p.fromTribeId)?.name || 'Tribu'}**`)
            .join(', ')}`
        : '') +
      `\n\n**Alianzas en el servidor (${alliances.length}):**\n${activeText}`,
    color: 0x0ea5e9,
    footer: {
      text: isLeaderOrAdmin
        ? 'Como líder puedes proponer, aceptar o romper alianzas'
        : 'Solo el líder de tu tribu puede proponer o aceptar alianzas'
    }
  };

  const components: unknown[] = [];

  if (isLeaderOrAdmin && incomingProposals.length > 0) {
    const first = incomingProposals[0];
    const fromName = entries.find((t) => t.id === first.fromTribeId)?.name || 'Tribu';
    components.push({
      type: 1,
      components: [
        {
          type: 2,
          style: 3,
          label: `✅ Aceptar: ${fromName}`.slice(0, 75),
          custom_id: `alpha_alliance_accept:${first.id}`
        },
        {
          type: 2,
          style: 4,
          label: `❌ Rechazar: ${fromName}`.slice(0, 75),
          custom_id: `alpha_alliance_decline:${first.id}`
        }
      ]
    });
  }

  if (
    isLeaderOrAdmin &&
    maxAlliances > 0 &&
    (params.isAuthorizedAdmin || myAlliances.length < maxAlliances) &&
    eligibleTargets.length > 0
  ) {
    components.push({
      type: 1,
      components: [
        {
          type: 3,
          custom_id: `alpha_alliance_propose_select:${myTribe.id}`,
          placeholder: '🤝 Elegir una tribu para proponer alianza...',
          min_values: 1,
          max_values: 1,
          options: eligibleTargets.slice(0, 25).map((t) => ({
            label: t.name.slice(0, 95),
            description: `${t.memberIds.length} miembro(s)`,
            value: t.id
          }))
        }
      ]
    });
  }

  if (isLeaderOrAdmin && myAlliances.length > 0) {
    components.push({
      type: 1,
      components: [
        {
          type: 3,
          custom_id: `alpha_alliance_break_select:${myTribe.id}`,
          placeholder: '💔 Romper una alianza activa...',
          min_values: 1,
          max_values: 1,
          options: myAlliances.slice(0, 25).map((a) => {
            const otherId = a.tribeIds.find((id) => id !== myTribe.id);
            const otherName = entries.find((t) => t.id === otherId)?.name || a.name;
            return {
              label: `Romper alianza con ${otherName}`.slice(0, 95),
              description: `ID ${a.id}`,
              value: a.id
            };
          })
        }
      ]
    });
  }

  return { embeds: [embed], components };
}

export async function refreshGuildTribePanel(
  token: string,
  guildId: string,
  fetchOverride?: DiscordFetchProvider
): Promise<void> {
  const cfg = discordGuildStore.getGuildConfig(guildId);
  const chId = cfg.tribes?.panelChannelId;
  const msgId = cfg.tribes?.panelMessageId;
  if (!chId || !msgId) return;
  try {
    await DiscordExecutor.apiRequest(
      token,
      `/channels/${chId}/messages/${msgId}`,
      { method: 'PATCH', body: buildTribeRegistrationPanelPayload(cfg) },
      fetchOverride
    );
  } catch {}
}

export async function sendGuildTribePanel(params: {
  token: string;
  guildId: string;
  channelId: string;
  fetchOverride?: DiscordFetchProvider;
}): Promise<{ channelId: string; messageId?: string }> {
  const cfg = discordGuildStore.getGuildConfig(params.guildId);
  const posted = (await DiscordExecutor.apiRequest(
    params.token,
    `/channels/${params.channelId}/messages`,
    { method: 'POST', body: buildTribeRegistrationPanelPayload(cfg) },
    params.fetchOverride
  )) as { id?: string };

  discordGuildStore.updateGuildConfig(params.guildId, {
    tribes: {
      ...cfg.tribes,
      enabled: true,
      panelChannelId: params.channelId,
      ...(posted?.id ? { panelMessageId: posted.id } : {})
    }
  });

  return { channelId: params.channelId, ...(posted?.id ? { messageId: posted.id } : {}) };
}

export function buildTribeRegisterModalPayload(): Record<string, unknown> {
  return {
    custom_id: 'alpha_tribe_modal_register',
    title: 'Registrar Tribu / Rol Estético',
    components: [
      {
        type: 1,
        components: [
          {
            type: 4,
            custom_id: 'tribe_name',
            label: 'Nombre de la tribu',
            style: 1,
            placeholder: 'Ej: Los Raptores',
            min_length: 2,
            max_length: 48,
            required: true
          }
        ]
      },
      {
        type: 1,
        components: [
          {
            type: 4,
            custom_id: 'tribe_members',
            label: 'Compañeros (opcional: @menciones o IDs)',
            style: 1,
            placeholder: 'Ej: Carlos, Maria (vacío = solo tú)',
            max_length: 300,
            required: false
          }
        ]
      },
      {
        type: 1,
        components: [
          {
            type: 4,
            custom_id: 'tribe_color',
            label: 'Color opcional (verde, azul o #HEX)',
            style: 1,
            placeholder: 'Ej: verde, rojo, dorado o #10b981',
            max_length: 20,
            required: false
          }
        ]
      }
    ]
  };
}

export function buildTribeAssignModalPayload(): Record<string, unknown> {
  return {
    custom_id: 'alpha_tribe_modal_assign',
    title: 'Dar Rol de Tribu a Jugadores',
    components: [
      {
        type: 1,
        components: [
          {
            type: 4,
            custom_id: 'tribe_name',
            label: 'Nombre de la tribu',
            style: 1,
            placeholder: 'Ej: Los Raptores (opcional si ya tienes tribu)',
            max_length: 48,
            required: false
          }
        ]
      },
      {
        type: 1,
        components: [
          {
            type: 4,
            custom_id: 'tribe_members',
            label: 'Jugadores (nombres, @menciones o IDs)',
            style: 2,
            placeholder: 'Ej: Carlos, Maria, 300000000000000022',
            max_length: 400,
            required: true
          }
        ]
      },
      {
        type: 1,
        components: [
          {
            type: 4,
            custom_id: 'tribe_color',
            label: 'Color si se crea nueva (opcional)',
            style: 1,
            placeholder: 'Ej: morado o #8b5cf6',
            max_length: 20,
            required: false
          }
        ]
      }
    ]
  };
}

export function buildTribeColorModalPayload(tribeId: string): Record<string, unknown> {
  return {
    custom_id: `alpha_tribe_modal_color:${tribeId}`,
    title: 'Cambiar Color de Tribu',
    components: [
      {
        type: 1,
        components: [
          {
            type: 4,
            custom_id: 'tribe_color',
            label: 'Color nuevo (verde, azul, rojo o #HEX)',
            style: 1,
            placeholder: 'Ej: rojo, dorado, morado o #06b6d4',
            min_length: 2,
            max_length: 20,
            required: true
          }
        ]
      }
    ]
  };
}

async function createCosmeticTribeRole(params: {
  token: string;
  guildId: string;
  cleanName: string;
  colorHex?: string;
  hoist?: boolean;
  mentionable?: boolean;
  anchorRoleIdOrName?: string;
  actorDesc: string;
  fetchOverride?: DiscordFetchProvider;
}): Promise<{ roleId: string | undefined; rolePosition: number }> {
  const colorNum = parseTribeColor(params.colorHex);

  const roleRes = (await DiscordExecutor.apiRequest(
    params.token,
    `/guilds/${params.guildId}/roles`,
    {
      method: 'POST',
      body: {
        name: `Tribu ${params.cleanName}`.slice(0, 100),
        color: colorNum,
        mentionable: params.mentionable === true,
        hoist: params.hoist === true,
        permissions: '0'
      },
      reason: `Rol estético de tribu "${params.cleanName}" (${params.actorDesc})`
    },
    params.fetchOverride
  )) as { id?: string };

  const roleId = roleRes?.id ? String(roleRes.id) : undefined;
  let rolePosition = 1;
  if (roleId) {
    rolePosition = await placeRoleAtBottomOfChain({
      token: params.token,
      guildId: params.guildId,
      roleId,
      anchorRoleIdOrName: params.anchorRoleIdOrName,
      fetchOverride: params.fetchOverride
    });
  }

  return { roleId, rolePosition };
}

export interface ITribeBatchAssignResult {
  tribe: IDiscordTribeRecord;
  assignedUserIds: string[];
  unresolvedMembers: string[];
  failedAssignments: Array<{ userId: string; reason: string }>;
  rolePosition: number;
}

export async function createGuildTribe(params: {
  token: string;
  guildId: string;
  botId?: string;
  founderUserId: string;
  name: string;
  colorHex?: string;
  memberList?: string | string[];
  includeFounder?: boolean;
  isAuthorizedAdmin?: boolean;
  createPrivateChannels?: boolean;
  bottomAnchorRoleId?: string;
  hoist?: boolean;
  mentionable?: boolean;
  fetchOverride?: DiscordFetchProvider;
}): Promise<
  IDiscordTribeRecord & {
    assignedUserIds: string[];
    unresolvedMembers: string[];
    failedAssignments: Array<{ userId: string; reason: string }>;
    rolePosition: number;
  }
> {
  const cfg = discordGuildStore.getGuildConfig(params.guildId);
  if (!cfg.tribes?.enabled) {
    throw new Error('El registro automático de tribus está desactivado en este servidor.');
  }

  const cleanName = String(params.name || '').trim().slice(0, 48);
  if (cleanName.length < 2) {
    throw new Error('El nombre de la tribu debe tener al menos 2 caracteres.');
  }

  const slug = slugifyName(cleanName);
  const existing = cfg.tribes.entries || [];
  if (existing.some((t) => t.slug === slug || t.name.toLowerCase() === cleanName.toLowerCase())) {
    throw new Error(`Ya existe una tribu registrada con el nombre "${cleanName}".`);
  }

  const hasExplicitMemberInput = Array.isArray(params.memberList)
    ? params.memberList.some((m) => String(m || '').trim().length > 0)
    : Boolean(String(params.memberList || '').trim());

  const { resolvedIds, unresolved } = await resolveListedMemberIds({
    token: params.token,
    guildId: params.guildId,
    memberInputs: params.memberList,
    fetchOverride: params.fetchOverride
  });

  if (hasExplicitMemberInput && resolvedIds.length === 0) {
    throw new Error(
      `No encontré en el servidor a ninguno de los usuarios indicados (${unresolved.join(', ')}). No se creó el rol.`
    );
  }

  // Si un administrador pasa una lista concreta sin incluirse a sí mismo, no lo metemos a la fuerza
  const shouldIncludeFounder =
    typeof params.includeFounder === 'boolean'
      ? params.includeFounder
      : !(params.isAuthorizedAdmin && hasExplicitMemberInput && !resolvedIds.includes(params.founderUserId));

  const targetUserIds: string[] = [];
  const pushUniqueUser = (uid: string) => {
    if (uid && !targetUserIds.includes(uid)) targetUserIds.push(uid);
  };
  if (shouldIncludeFounder && params.founderUserId) {
    pushUniqueUser(params.founderUserId);
  }
  for (const uid of resolvedIds) {
    pushUniqueUser(uid);
  }

  const maxM = Math.max(1, Number(cfg.tribes.maxMembers || 3));
  if (!params.isAuthorizedAdmin) {
    if (targetUserIds.length > maxM) {
      throw new Error(`El límite máximo de miembros por tribu es **${maxM}** (indicaste ${targetUserIds.length}).`);
    }
    const alreadyMember = existing.find((t) => t.memberIds.includes(params.founderUserId));
    if (alreadyMember) {
      throw new Error(
        `Ya perteneces a la tribu **${alreadyMember.name}**. Sal de tu tribu actual con \`/tribu salir\` antes de crear otra.`
      );
    }
  }

  const leaderId = targetUserIds[0] || params.founderUserId;

  // 1. Crear rol estético de la tribu (permissions: '0') y colocarlo abajo en la cadena de roles
  const { roleId, rolePosition } = await createCosmeticTribeRole({
    token: params.token,
    guildId: params.guildId,
    cleanName,
    colorHex: params.colorHex,
    hoist: params.hoist,
    mentionable: params.mentionable,
    anchorRoleIdOrName: params.bottomAnchorRoleId || cfg.tribes.bottomAnchorRoleId,
    actorDesc: `creador ${params.founderUserId}`,
    fetchOverride: params.fetchOverride
  });

  // 2. Asignar el rol directamente a todas las personas listadas
  const assignedUserIds: string[] = [];
  const failedAssignments: Array<{ userId: string; reason: string }> = [];
  if (roleId) {
    for (const uid of targetUserIds) {
      try {
        await DiscordExecutor.assignMemberRole(
          params.token,
          params.guildId,
          uid,
          roleId,
          `Rol estético de tribu "${cleanName}"`,
          params.fetchOverride
        );
        assignedUserIds.push(uid);
      } catch (err: unknown) {
        failedAssignments.push({
          userId: uid,
          reason: err instanceof Error ? err.message : 'Error asignando rol'
        });
      }
    }
  }

  // 3. Canales privados SOLO si están habilitados explícitamente (por defecto: solo rol estético)
  const shouldCreateTextChannel =
    typeof params.createPrivateChannels === 'boolean'
      ? params.createPrivateChannels
      : cfg.tribes.allowTextChannel === true;
  const shouldCreateVoiceChannel =
    typeof params.createPrivateChannels === 'boolean'
      ? params.createPrivateChannels
      : cfg.tribes.allowVoiceChannel === true;

  let textChannelId: string | undefined;
  let voiceChannelId: string | undefined;

  if (shouldCreateTextChannel || shouldCreateVoiceChannel) {
    const allowText = (
      BigInt(VIEW_CHANNEL_BIT) |
      BigInt(SEND_MESSAGES_BIT) |
      BigInt(READ_HISTORY_BIT) |
      BigInt(ATTACH_FILES_BIT)
    ).toString();
    const allowVoice = (BigInt(VIEW_CHANNEL_BIT) | BigInt(CONNECT_BIT) | BigInt(SPEAK_BIT)).toString();

    const textOverwrites: Array<{ id: string; type: number; allow?: string; deny?: string }> = [
      { id: params.guildId, type: 0, deny: VIEW_CHANNEL_BIT },
      ...(roleId ? [{ id: roleId, type: 0, allow: allowText }] : [{ id: leaderId, type: 1, allow: allowText }]),
      ...(params.botId ? [{ id: params.botId, type: 1, allow: allowText }] : [])
    ];
    const voiceOverwrites: Array<{ id: string; type: number; allow?: string; deny?: string }> = [
      { id: params.guildId, type: 0, deny: VIEW_CHANNEL_BIT },
      ...(roleId ? [{ id: roleId, type: 0, allow: allowVoice }] : [{ id: leaderId, type: 1, allow: allowVoice }]),
      ...(params.botId ? [{ id: params.botId, type: 1, allow: allowVoice }] : [])
    ];
    for (const adminRoleId of cfg.adminRoleIds || []) {
      textOverwrites.push({ id: adminRoleId, type: 0, allow: allowText });
      voiceOverwrites.push({ id: adminRoleId, type: 0, allow: allowVoice });
    }

    let parentCategoryId = cfg.tribes.categoryId;
    if (!parentCategoryId) {
      try {
        const catRes = (await DiscordExecutor.apiRequest(
          params.token,
          `/guilds/${params.guildId}/channels`,
          { method: 'POST', body: { name: `🛡️ ${cleanName}`.slice(0, 95), type: 4 } },
          params.fetchOverride
        )) as { id?: string };
        parentCategoryId = catRes?.id;
      } catch {}
    }

    if (shouldCreateTextChannel) {
      const ch = (await DiscordExecutor.apiRequest(
        params.token,
        `/guilds/${params.guildId}/channels`,
        {
          method: 'POST',
          body: {
            name: `💬-${slug}`.slice(0, 95),
            type: 0,
            ...(parentCategoryId ? { parent_id: parentCategoryId } : {}),
            topic: `Canal privado de la tribu ${cleanName} · Líder: ${leaderId}`,
            permission_overwrites: textOverwrites
          }
        },
        params.fetchOverride
      )) as { id?: string };
      textChannelId = ch?.id;
    }

    if (shouldCreateVoiceChannel) {
      const vch = (await DiscordExecutor.apiRequest(
        params.token,
        `/guilds/${params.guildId}/channels`,
        {
          method: 'POST',
          body: {
            name: `🔊 ${cleanName}`.slice(0, 95),
            type: 2,
            ...(parentCategoryId ? { parent_id: parentCategoryId } : {}),
            user_limit: Math.max(0, Math.min(99, Number(cfg.tribes.maxMembers || 3) + 2)),
            permission_overwrites: voiceOverwrites
          }
        },
        params.fetchOverride
      )) as { id?: string };
      voiceChannelId = vch?.id;
    }
  }

  const finalMemberIds = assignedUserIds.length > 0 || !roleId ? targetUserIds : [];
  const tribe: IDiscordTribeRecord = {
    id: makeId('tribe'),
    name: cleanName,
    slug,
    leaderId,
    memberIds: finalMemberIds,
    ...(roleId ? { roleId } : {}),
    ...(params.colorHex ? { colorHex: String(params.colorHex).trim() } : {}),
    cosmeticOnly: !textChannelId && !voiceChannelId,
    ...(textChannelId ? { textChannelId } : {}),
    ...(voiceChannelId ? { voiceChannelId } : {}),
    createdAt: new Date().toISOString()
  };

  if (textChannelId) {
    try {
      const panelMsg = (await DiscordExecutor.apiRequest(
        params.token,
        `/channels/${textChannelId}/messages`,
        {
          method: 'POST',
          body: {
            content: `<@${leaderId}>`,
            ...buildTribePanelPayload(tribe, cfg.tribes.maxMembers || 3)
          }
        },
        params.fetchOverride
      )) as { id?: string };
      tribe.panelMessageId = panelMsg?.id;
    } catch {}
  }

  discordGuildStore.updateGuildConfig(params.guildId, {
    tribes: {
      ...cfg.tribes,
      entries: [...existing, tribe]
    }
  });
  await refreshGuildTribePanel(params.token, params.guildId, params.fetchOverride);
  await sendTribeLogMessage({
    token: params.token,
    cfg: discordGuildStore.getGuildConfig(params.guildId),
    text: `🛡️ Tribu **${tribe.name}** registrada por <@${params.founderUserId}> · Miembros (${finalMemberIds.length}): ${finalMemberIds
      .map((m) => `<@${m}>`)
      .join(', ')}`,
    fetchOverride: params.fetchOverride
  });

  return {
    ...tribe,
    assignedUserIds,
    unresolvedMembers: unresolved,
    failedAssignments,
    rolePosition
  };
}

export async function assignMembersToTribe(params: {
  token: string;
  guildId: string;
  botId?: string;
  actorUserId: string;
  tribeId?: string;
  tribeName?: string;
  memberList: string | string[];
  createIfMissing?: boolean;
  colorHex?: string;
  bottomAnchorRoleId?: string;
  isAuthorizedAdmin: boolean;
  fetchOverride?: DiscordFetchProvider;
}): Promise<ITribeBatchAssignResult> {
  const cfg = discordGuildStore.getGuildConfig(params.guildId);
  const tribes = cfg.tribes?.entries || [];
  const cleanName = String(params.tribeName || '').trim();
  const targetTribe = params.tribeId
    ? tribes.find((t) => t.id === params.tribeId)
    : cleanName
      ? tribes.find(
          (t) =>
            t.name.toLowerCase() === cleanName.toLowerCase() || t.slug === slugifyName(cleanName)
        )
      : tribes.find((t) => t.leaderId === params.actorUserId);

  if (!targetTribe) {
    if (params.createIfMissing && cleanName) {
      const created = await createGuildTribe({
        token: params.token,
        guildId: params.guildId,
        botId: params.botId,
        founderUserId: params.actorUserId,
        name: cleanName,
        colorHex: params.colorHex,
        memberList: params.memberList,
        includeFounder: false,
        isAuthorizedAdmin: params.isAuthorizedAdmin,
        createPrivateChannels: false,
        bottomAnchorRoleId: params.bottomAnchorRoleId,
        fetchOverride: params.fetchOverride
      });
      return {
        tribe: created,
        assignedUserIds: created.assignedUserIds,
        unresolvedMembers: created.unresolvedMembers,
        failedAssignments: created.failedAssignments,
        rolePosition: created.rolePosition
      };
    }
    throw new Error('No encontré la tribu indicada. Especifica su nombre o créala primero.');
  }

  if (!params.isAuthorizedAdmin && targetTribe.leaderId !== params.actorUserId) {
    throw new Error('Solo un administrador o el líder de la tribu puede asignar el rol a una lista.');
  }

  const { resolvedIds, unresolved } = await resolveListedMemberIds({
    token: params.token,
    guildId: params.guildId,
    memberInputs: params.memberList,
    fetchOverride: params.fetchOverride
  });

  if (resolvedIds.length === 0) {
    throw new Error(
      `No se encontró ningún usuario válido en el servidor${unresolved.length ? ` (${unresolved.join(', ')})` : ''}.`
    );
  }

  const maxM = Math.max(1, Number(cfg.tribes?.maxMembers || 3));
  if (!params.isAuthorizedAdmin) {
    const projectedMembers = Array.from(new Set([...targetTribe.memberIds, ...resolvedIds]));
    if (projectedMembers.length > maxM) {
      throw new Error(
        `La tribu **${targetTribe.name}** tiene un límite máximo de **${maxM}** miembros (quedarían ${projectedMembers.length}).`
      );
    }
    const conflictUid = resolvedIds.find((uid) =>
      tribes.some((t) => t.id !== targetTribe.id && t.memberIds.includes(uid))
    );
    if (conflictUid) {
      const conflictTribe = tribes.find((t) => t.id !== targetTribe.id && t.memberIds.includes(conflictUid));
      throw new Error(`<@${conflictUid}> ya pertenece a otra tribu (**${conflictTribe?.name || 'otra'}**).`);
    }
  }

  let roleId = targetTribe.roleId;
  let rolePosition = 1;
  if (!roleId) {
    const roleCreated = await createCosmeticTribeRole({
      token: params.token,
      guildId: params.guildId,
      cleanName: targetTribe.name,
      colorHex: params.colorHex,
      anchorRoleIdOrName: params.bottomAnchorRoleId || cfg.tribes.bottomAnchorRoleId,
      actorDesc: `asignación a lista por ${params.actorUserId}`,
      fetchOverride: params.fetchOverride
    });
    roleId = roleCreated.roleId;
    rolePosition = roleCreated.rolePosition;
  }

  const assignedUserIds: string[] = [];
  const failedAssignments: Array<{ userId: string; reason: string }> = [];
  const nextMembers = [...targetTribe.memberIds];

  if (roleId) {
    for (const uid of resolvedIds) {
      try {
        await DiscordExecutor.assignMemberRole(
          params.token,
          params.guildId,
          uid,
          roleId,
          `Rol de tribu "${targetTribe.name}" asignado a lista`,
          params.fetchOverride
        );
        assignedUserIds.push(uid);
        if (!nextMembers.includes(uid)) {
          nextMembers.push(uid);
        }
      } catch (err: unknown) {
        failedAssignments.push({
          userId: uid,
          reason: err instanceof Error ? err.message : 'Error asignando rol'
        });
      }
    }
  }

  const updatedTribe: IDiscordTribeRecord = {
    ...targetTribe,
    ...(roleId ? { roleId } : {}),
    memberIds: nextMembers
  };

  discordGuildStore.updateGuildConfig(params.guildId, {
    tribes: {
      ...cfg.tribes,
      entries: tribes.map((t) => (t.id === updatedTribe.id ? updatedTribe : t))
    }
  });

  await syncAllianceRolesForMembers({
    token: params.token,
    guildId: params.guildId,
    cfg,
    tribeId: updatedTribe.id,
    userIds: assignedUserIds,
    action: 'add',
    fetchOverride: params.fetchOverride
  });
  await refreshGuildTribePanel(params.token, params.guildId, params.fetchOverride);
  await sendTribeLogMessage({
    token: params.token,
    cfg: discordGuildStore.getGuildConfig(params.guildId),
    text: `👥 Miembros añadidos a **${updatedTribe.name}** por <@${params.actorUserId}>: ${assignedUserIds
      .map((m) => `<@${m}>`)
      .join(', ')}`,
    fetchOverride: params.fetchOverride
  });

  if (updatedTribe.textChannelId && updatedTribe.panelMessageId) {
    try {
      await DiscordExecutor.apiRequest(
        params.token,
        `/channels/${updatedTribe.textChannelId}/messages/${updatedTribe.panelMessageId}`,
        { method: 'PATCH', body: buildTribePanelPayload(updatedTribe, cfg.tribes.maxMembers || 3) },
        params.fetchOverride
      );
    } catch {}
  }

  return {
    tribe: updatedTribe,
    assignedUserIds,
    unresolvedMembers: unresolved,
    failedAssignments,
    rolePosition
  };
}

export async function removeMembersFromTribe(params: {
  token: string;
  guildId: string;
  actorUserId: string;
  tribeId?: string;
  tribeName?: string;
  memberList: string | string[];
  isAuthorizedAdmin: boolean;
  fetchOverride?: DiscordFetchProvider;
}): Promise<{ tribe: IDiscordTribeRecord; removedUserIds: string[]; unresolvedMembers: string[] }> {
  const cfg = discordGuildStore.getGuildConfig(params.guildId);
  const tribes = cfg.tribes?.entries || [];
  const cleanName = String(params.tribeName || '').trim();
  const targetTribe = params.tribeId
    ? tribes.find((t) => t.id === params.tribeId)
    : cleanName
      ? tribes.find(
          (t) =>
            t.name.toLowerCase() === cleanName.toLowerCase() || t.slug === slugifyName(cleanName)
        )
      : tribes.find((t) => t.leaderId === params.actorUserId);

  if (!targetTribe) {
    throw new Error('No encontré la tribu indicada.');
  }
  if (!params.isAuthorizedAdmin && targetTribe.leaderId !== params.actorUserId) {
    throw new Error('Solo un administrador o el líder de la tribu puede retirar miembros.');
  }

  const { resolvedIds, unresolved } = await resolveListedMemberIds({
    token: params.token,
    guildId: params.guildId,
    memberInputs: params.memberList,
    fetchOverride: params.fetchOverride
  });

  const removedUserIds: string[] = [];
  for (const uid of resolvedIds) {
    if (targetTribe.roleId) {
      try {
        await DiscordExecutor.removeMemberRole(
          params.token,
          params.guildId,
          uid,
          targetTribe.roleId,
          `Retirado rol de tribu "${targetTribe.name}"`,
          params.fetchOverride
        );
      } catch {}
    }
    if (targetTribe.memberIds.includes(uid)) {
      removedUserIds.push(uid);
    }
  }

  const updatedTribe: IDiscordTribeRecord = {
    ...targetTribe,
    memberIds: targetTribe.memberIds.filter((id) => !resolvedIds.includes(id))
  };

  discordGuildStore.updateGuildConfig(params.guildId, {
    tribes: {
      ...cfg.tribes,
      entries: tribes.map((t) => (t.id === updatedTribe.id ? updatedTribe : t))
    }
  });

  await syncAllianceRolesForMembers({
    token: params.token,
    guildId: params.guildId,
    cfg,
    tribeId: updatedTribe.id,
    userIds: removedUserIds,
    action: 'remove',
    fetchOverride: params.fetchOverride
  });
  await refreshGuildTribePanel(params.token, params.guildId, params.fetchOverride);
  if (removedUserIds.length > 0) {
    await sendTribeLogMessage({
      token: params.token,
      cfg: discordGuildStore.getGuildConfig(params.guildId),
      text: `➖ Miembros retirados de **${updatedTribe.name}** por <@${params.actorUserId}>: ${removedUserIds
        .map((m) => `<@${m}>`)
        .join(', ')}`,
      fetchOverride: params.fetchOverride
    });
  }

  return {
    tribe: updatedTribe,
    removedUserIds,
    unresolvedMembers: unresolved
  };
}

export async function inviteMemberToTribe(params: {
  token: string;
  guildId: string;
  channelId: string;
  inviterUserId: string;
  targetUserId: string;
  tribeId?: string;
  tribeName?: string;
  isAuthorizedAdmin: boolean;
  fetchOverride?: DiscordFetchProvider;
}): Promise<{ tribe: IDiscordTribeRecord }> {
  const cfg = discordGuildStore.getGuildConfig(params.guildId);
  const tribes = cfg.tribes?.entries || [];
  const cleanName = String(params.tribeName || '').trim();
  const tribe = params.tribeId
    ? tribes.find((t) => t.id === params.tribeId)
    : cleanName
      ? tribes.find(
          (t) =>
            t.name.toLowerCase() === cleanName.toLowerCase() || t.slug === slugifyName(cleanName)
        )
      : tribes.find(
          (t) => t.leaderId === params.inviterUserId || (params.isAuthorizedAdmin && t.memberIds.includes(params.inviterUserId))
        );
  if (!tribe) {
    throw new Error('Debes indicar una tribu existente o ser líder de una tribu registrada (`/tribu crear`).');
  }
  const maxM = Math.max(1, Number(cfg.tribes?.maxMembers || 3));
  if (!params.isAuthorizedAdmin && tribe.memberIds.length >= maxM) {
    throw new Error(`Tu tribu **${tribe.name}** ya alcanzó el límite máximo de **${maxM}** miembros.`);
  }
  if (tribe.memberIds.includes(params.targetUserId)) {
    throw new Error(`<@${params.targetUserId}> ya forma parte de **${tribe.name}**.`);
  }
  const targetOtherTribe = tribes.find((t) => t.memberIds.includes(params.targetUserId));
  if (targetOtherTribe) {
    throw new Error(`<@${params.targetUserId}> ya pertenece a otra tribu (**${targetOtherTribe.name}**).`);
  }

  await DiscordExecutor.apiRequest(
    params.token,
    `/channels/${params.channelId}/messages`,
    {
      method: 'POST',
      body: {
        content: `<@${params.targetUserId}>`,
        embeds: [
          {
            title: `🛡️ Invitación a Tribu: ${tribe.name}`,
            description: `<@${params.inviterUserId}> te ha invitado a unirte a **${tribe.name}** (${tribe.memberIds.length}/${maxM} miembros).`,
            color: 0x10b981
          }
        ],
        components: [
          {
            type: 1,
            components: [
              {
                type: 2,
                style: 3,
                label: '✅ Unirme a la Tribu',
                custom_id: `alpha_tribe_inv:accept:${tribe.id}:${params.targetUserId}`
              },
              {
                type: 2,
                style: 2,
                label: '❌ Rechazar',
                custom_id: `alpha_tribe_inv:decline:${tribe.id}:${params.targetUserId}`
              }
            ]
          }
        ]
      }
    },
    params.fetchOverride
  );

  return { tribe };
}

export async function handleTribeInviteResponse(params: {
  token: string;
  guildId: string;
  clickerUserId: string;
  action: 'accept' | 'decline';
  tribeId: string;
  targetUserId: string;
  fetchOverride?: DiscordFetchProvider;
}): Promise<string> {
  if (params.clickerUserId !== params.targetUserId) {
    return '🔒 Solo el jugador invitado puede aceptar o rechazar esta invitación.';
  }

  if (params.action === 'decline') {
    return '❌ Invitación rechazada.';
  }

  const cfg = discordGuildStore.getGuildConfig(params.guildId);
  const tribes = cfg.tribes?.entries || [];
  const tribe = tribes.find((t) => t.id === params.tribeId);
  if (!tribe) {
    return '⚠️ Esa tribu ya fue disuelta o no existe.';
  }
  const existingTribe = tribes.find((t) => t.memberIds.includes(params.clickerUserId));
  if (existingTribe) {
    return `⚠️ Ya perteneces a **${existingTribe.name}**. Sal primero con \`/tribu salir\`.`;
  }
  const maxM = Math.max(1, Number(cfg.tribes?.maxMembers || 3));
  if (tribe.memberIds.length >= maxM) {
    return `⚠️ La tribu **${tribe.name}** ya alcanzó su límite de **${maxM}** miembros.`;
  }

  if (tribe.roleId) {
    await DiscordExecutor.assignMemberRole(
      params.token,
      params.guildId,
      params.clickerUserId,
      tribe.roleId,
      `Ingreso a tribu "${tribe.name}"`,
      params.fetchOverride
    );
  }

  tribe.memberIds = [...tribe.memberIds, params.clickerUserId];
  discordGuildStore.updateGuildConfig(params.guildId, {
    tribes: {
      ...cfg.tribes,
      entries: tribes.map((t) => (t.id === tribe.id ? tribe : t))
    }
  });

  await syncAllianceRolesForMembers({
    token: params.token,
    guildId: params.guildId,
    cfg,
    tribeId: tribe.id,
    userIds: [params.clickerUserId],
    action: 'add',
    fetchOverride: params.fetchOverride
  });
  await refreshGuildTribePanel(params.token, params.guildId, params.fetchOverride);
  await sendTribeLogMessage({
    token: params.token,
    cfg: discordGuildStore.getGuildConfig(params.guildId),
    text: `✅ <@${params.clickerUserId}> aceptó invitación y se unió a **${tribe.name}**.`,
    fetchOverride: params.fetchOverride
  });

  if (tribe.textChannelId) {
    try {
      await DiscordExecutor.apiRequest(
        params.token,
        `/channels/${tribe.textChannelId}/messages`,
        {
          method: 'POST',
          body: { content: `🎉 ¡<@${params.clickerUserId}> se ha unido a la tribu **${tribe.name}**!` }
        },
        params.fetchOverride
      );
      if (tribe.panelMessageId) {
        await DiscordExecutor.apiRequest(
          params.token,
          `/channels/${tribe.textChannelId}/messages/${tribe.panelMessageId}`,
          { method: 'PATCH', body: buildTribePanelPayload(tribe, maxM) },
          params.fetchOverride
        );
      }
    } catch {}
  }

  return `✅ Te has unido a **${tribe.name}**${tribe.textChannelId ? ` (<#${tribe.textChannelId}>)` : ''}.`;
}

export async function leaveOrKickFromTribe(params: {
  token: string;
  guildId: string;
  actorUserId: string;
  targetUserId?: string;
  isAuthorizedAdmin: boolean;
  tribeId?: string;
  fetchOverride?: DiscordFetchProvider;
}): Promise<string> {
  const cfg = discordGuildStore.getGuildConfig(params.guildId);
  const tribes = cfg.tribes?.entries || [];
  const targetId = params.targetUserId || params.actorUserId;
  const isSelf = targetId === params.actorUserId;

  const tribe = params.tribeId
    ? tribes.find((t) => t.id === params.tribeId)
    : tribes.find((t) => t.memberIds.includes(targetId));

  if (!tribe || !tribe.memberIds.includes(targetId)) {
    return isSelf ? 'ℹ️ No perteneces a ninguna tribu actualmente.' : '⚠️ Ese jugador no está en esa tribu.';
  }

  if (!isSelf && tribe.leaderId !== params.actorUserId && !params.isAuthorizedAdmin) {
    return '🔒 Solo el líder de la tribu o un administrador puede expulsar miembros.';
  }

  if (targetId === tribe.leaderId && tribe.memberIds.length > 1) {
    // Si es auto-salida del líder o expulsión con otros miembros: transferir liderazgo o exigir disolver
    if (isSelf) {
      return '⚠️ Eres el líder y hay otros miembros en la tribu. Expulsa primero o usa `/tribu disolver`.';
    }
  }

  if (tribe.roleId) {
    try {
      await DiscordExecutor.removeMemberRole(
        params.token,
        params.guildId,
        targetId,
        tribe.roleId,
        `Salida/expulsión de tribu "${tribe.name}"`,
        params.fetchOverride
      );
    } catch {}
  }

  tribe.memberIds = tribe.memberIds.filter((id) => id !== targetId);
  if (tribe.memberIds.length === 0) {
    await disbandGuildTribe({
      token: params.token,
      guildId: params.guildId,
      actorUserId: params.actorUserId,
      isAuthorizedAdmin: true,
      tribeId: tribe.id,
      fetchOverride: params.fetchOverride
    });
    return `🗑️ Has salido y, al quedar vacía, la tribu **${tribe.name}** ha sido disuelta.`;
  }

  discordGuildStore.updateGuildConfig(params.guildId, {
    tribes: {
      ...cfg.tribes,
      entries: tribes.map((t) => (t.id === tribe.id ? tribe : t))
    }
  });

  await syncAllianceRolesForMembers({
    token: params.token,
    guildId: params.guildId,
    cfg,
    tribeId: tribe.id,
    userIds: [targetId],
    action: 'remove',
    fetchOverride: params.fetchOverride
  });
  await refreshGuildTribePanel(params.token, params.guildId, params.fetchOverride);
  await sendTribeLogMessage({
    token: params.token,
    cfg: discordGuildStore.getGuildConfig(params.guildId),
    text: isSelf
      ? `🚪 <@${targetId}> salió de **${tribe.name}**.`
      : `🥾 <@${targetId}> fue expulsado de **${tribe.name}** por <@${params.actorUserId}>.`,
    fetchOverride: params.fetchOverride
  });

  if (tribe.textChannelId && tribe.panelMessageId) {
    try {
      await DiscordExecutor.apiRequest(
        params.token,
        `/channels/${tribe.textChannelId}/messages/${tribe.panelMessageId}`,
        { method: 'PATCH', body: buildTribePanelPayload(tribe, cfg.tribes.maxMembers || 3) },
        params.fetchOverride
      );
    } catch {}
  }

  return isSelf
    ? `🚪 Has salido de la tribu **${tribe.name}**.`
    : `🥾 <@${targetId}> ha sido expulsado de **${tribe.name}**.`;
}

export async function disbandGuildTribe(params: {
  token: string;
  guildId: string;
  actorUserId: string;
  isAuthorizedAdmin: boolean;
  tribeId?: string;
  tribeName?: string;
  fetchOverride?: DiscordFetchProvider;
}): Promise<string> {
  const cfg = discordGuildStore.getGuildConfig(params.guildId);
  const tribes = cfg.tribes?.entries || [];
  const tribe = params.tribeId
    ? tribes.find((t) => t.id === params.tribeId)
    : params.tribeName
      ? tribes.find((t) => t.name.toLowerCase() === params.tribeName!.toLowerCase() || t.slug === slugifyName(params.tribeName!))
      : tribes.find((t) => t.leaderId === params.actorUserId);

  if (!tribe) {
    throw new Error('No encontré la tribu a disolver.');
  }
  if (tribe.leaderId !== params.actorUserId && !params.isAuthorizedAdmin) {
    throw new Error('Solo el líder de la tribu o un administrador puede disolverla.');
  }

  for (const chId of [tribe.textChannelId, tribe.voiceChannelId].filter(Boolean) as string[]) {
    try {
      await DiscordExecutor.apiRequest(params.token, `/channels/${chId}`, { method: 'DELETE' }, params.fetchOverride);
    } catch {}
  }
  if (tribe.roleId) {
    try {
      await DiscordExecutor.apiRequest(
        params.token,
        `/guilds/${params.guildId}/roles/${tribe.roleId}`,
        { method: 'DELETE' },
        params.fetchOverride
      );
    } catch {}
  }

  const affectedAlliances = (cfg.tribes?.alliances || []).filter((a) => a.tribeIds.includes(tribe.id));
  for (const al of affectedAlliances) {
    if (al.roleId) {
      try {
        await DiscordExecutor.apiRequest(
          params.token,
          `/guilds/${params.guildId}/roles/${al.roleId}`,
          { method: 'DELETE' },
          params.fetchOverride
        );
      } catch {}
    }
  }

  discordGuildStore.updateGuildConfig(params.guildId, {
    tribes: {
      ...cfg.tribes,
      entries: tribes.filter((t) => t.id !== tribe.id),
      alliances: (cfg.tribes?.alliances || []).filter((a) => !a.tribeIds.includes(tribe.id)),
      allianceProposals: (cfg.tribes?.allianceProposals || []).filter(
        (p) => p.fromTribeId !== tribe.id && p.toTribeId !== tribe.id
      )
    }
  });
  await refreshGuildTribePanel(params.token, params.guildId, params.fetchOverride);
  await sendTribeLogMessage({
    token: params.token,
    cfg: discordGuildStore.getGuildConfig(params.guildId),
    text: `🗑️ Tribu **${tribe.name}** disuelta por <@${params.actorUserId}>.`,
    fetchOverride: params.fetchOverride
  });

  const hadChannels = Boolean(tribe.textChannelId || tribe.voiceChannelId);
  return hadChannels
    ? `🗑️ Tribu **${tribe.name}** disuelta (rol y canales privados eliminados).`
    : `🗑️ Tribu **${tribe.name}** disuelta (rol estético eliminado).`;
}

async function sendTribeLogMessage(params: {
  token: string;
  cfg: IDiscordGuildConfig;
  text: string;
  fetchOverride?: DiscordFetchProvider;
}): Promise<void> {
  const chId = params.cfg.tribes?.logChannelId || params.cfg.modLogChannelId;
  if (!chId) return;
  try {
    await DiscordExecutor.apiRequest(
      params.token,
      `/channels/${chId}/messages`,
      { method: 'POST', body: { content: params.text.slice(0, 1900), allowed_mentions: { parse: [] } } },
      params.fetchOverride
    );
  } catch {}
}

async function syncAllianceRolesForMembers(params: {
  token: string;
  guildId: string;
  cfg: IDiscordGuildConfig;
  tribeId: string;
  userIds: string[];
  action: 'add' | 'remove';
  fetchOverride?: DiscordFetchProvider;
}): Promise<void> {
  if (params.userIds.length === 0) return;
  const alliances = (params.cfg.tribes?.alliances || []).filter(
    (a) => a.tribeIds.includes(params.tribeId) && a.roleId
  );
  for (const al of alliances) {
    if (!al.roleId) continue;
    for (const uid of params.userIds) {
      try {
        if (params.action === 'add') {
          await DiscordExecutor.assignMemberRole(
            params.token,
            params.guildId,
            uid,
            al.roleId,
            `Miembro añadido a tribu aliada (${al.name})`,
            params.fetchOverride
          );
        } else {
          await DiscordExecutor.removeMemberRole(
            params.token,
            params.guildId,
            uid,
            al.roleId,
            `Miembro retirado de tribu aliada (${al.name})`,
            params.fetchOverride
          );
        }
      } catch {}
    }
  }
}

function findTribeByQueryOrActor(
  entries: IDiscordTribeRecord[],
  query: string | undefined,
  actorUserId?: string
): IDiscordTribeRecord | undefined {
  const clean = String(query || '').trim();
  if (clean) {
    const cleanLower = clean.toLowerCase();
    const cleanSlug = slugifyName(clean);
    return entries.find(
      (t) => t.id === clean || t.name.toLowerCase() === cleanLower || t.slug === cleanSlug
    );
  }
  if (actorUserId) {
    return (
      entries.find((t) => t.leaderId === actorUserId) ||
      entries.find((t) => t.memberIds.includes(actorUserId))
    );
  }
  return undefined;
}

export async function updateGuildTribeColor(params: {
  token: string;
  guildId: string;
  actorUserId: string;
  tribeId?: string;
  tribeName?: string;
  colorHex: string;
  isAuthorizedAdmin: boolean;
  fetchOverride?: DiscordFetchProvider;
}): Promise<{ tribe: IDiscordTribeRecord; colorHex: string }> {
  const cfg = discordGuildStore.getGuildConfig(params.guildId);
  const tribes = cfg.tribes?.entries || [];
  const target = findTribeByQueryOrActor(tribes, params.tribeId || params.tribeName, params.actorUserId);
  if (!target) {
    throw new Error('No encontré tu tribu para cambiar el color.');
  }
  if (!params.isAuthorizedAdmin && target.leaderId !== params.actorUserId) {
    throw new Error('Solo el líder de la tribu o un administrador puede cambiar el color.');
  }
  const colorNum = parseTribeColor(params.colorHex);
  if (target.roleId) {
    await DiscordExecutor.apiRequest(
      params.token,
      `/guilds/${params.guildId}/roles/${target.roleId}`,
      {
        method: 'PATCH',
        body: { color: colorNum },
        reason: `Cambio de color de tribu "${target.name}"`
      },
      params.fetchOverride
    );
  }
  const cleanColor = String(params.colorHex || '').trim();
  const updated: IDiscordTribeRecord = { ...target, colorHex: cleanColor };
  discordGuildStore.updateGuildConfig(params.guildId, {
    tribes: {
      ...cfg.tribes,
      entries: tribes.map((t) => (t.id === updated.id ? updated : t))
    }
  });
  await refreshGuildTribePanel(params.token, params.guildId, params.fetchOverride);
  return { tribe: updated, colorHex: cleanColor };
}

async function finalizeAllianceCreation(params: {
  token: string;
  guildId: string;
  cfg: IDiscordGuildConfig;
  fromTribe: IDiscordTribeRecord;
  toTribe: IDiscordTribeRecord;
  actorUserId: string;
  proposedName?: string;
  proposalIdToRemove?: string;
  fetchOverride?: DiscordFetchProvider;
}): Promise<IDiscordAllianceRecord> {
  const existingAlliances = params.cfg.tribes?.alliances || [];
  const maxAlliances = Math.max(0, Number(params.cfg.tribes?.maxAlliances ?? 1));
  const fromCount = existingAlliances.filter((a) => a.tribeIds.includes(params.fromTribe.id)).length;
  const toCount = existingAlliances.filter((a) => a.tribeIds.includes(params.toTribe.id)).length;
  if (maxAlliances <= 0) {
    throw new Error('Las alianzas están desactivadas en este servidor (máximo 0).');
  }
  if (fromCount >= maxAlliances) {
    throw new Error(`La tribu **${params.fromTribe.name}** ya alcanzó el límite de **${maxAlliances}** alianza(s).`);
  }
  if (toCount >= maxAlliances) {
    throw new Error(`La tribu **${params.toTribe.name}** ya alcanzó el límite de **${maxAlliances}** alianza(s).`);
  }
  const duplicate = existingAlliances.find(
    (a) => a.tribeIds.includes(params.fromTribe.id) && a.tribeIds.includes(params.toTribe.id)
  );
  if (duplicate) {
    throw new Error(`**${params.fromTribe.name}** y **${params.toTribe.name}** ya están aliadas.`);
  }

  const allianceName = String(
    params.proposedName || `${params.fromTribe.name} + ${params.toTribe.name}`
  )
    .trim()
    .slice(0, 80);

  let allianceRoleId: string | undefined;
  if (params.cfg.tribes?.createAllianceRoles !== false) {
    const roleRes = (await DiscordExecutor.apiRequest(
      params.token,
      `/guilds/${params.guildId}/roles`,
      {
        method: 'POST',
        body: {
          name: `Alianza ${allianceName}`.slice(0, 100),
          color: 0x0ea5e9,
          mentionable: false,
          hoist: false,
          permissions: '0'
        },
        reason: `Rol estético de alianza "${allianceName}"`
      },
      params.fetchOverride
    )) as { id?: string };

    allianceRoleId = roleRes?.id ? String(roleRes.id) : undefined;
    if (allianceRoleId) {
      await placeRoleAtBottomOfChain({
        token: params.token,
        guildId: params.guildId,
        roleId: allianceRoleId,
        anchorRoleIdOrName: params.cfg.tribes?.bottomAnchorRoleId,
        fetchOverride: params.fetchOverride
      });
      const allUsers = Array.from(
        new Set([...params.fromTribe.memberIds, ...params.toTribe.memberIds])
      );
      for (const uid of allUsers) {
        try {
          await DiscordExecutor.assignMemberRole(
            params.token,
            params.guildId,
            uid,
            allianceRoleId,
            `Alianza "${allianceName}"`,
            params.fetchOverride
          );
        } catch {}
      }
    }
  }

  const alliance: IDiscordAllianceRecord = {
    id: makeId('ally'),
    name: allianceName,
    tribeIds: [params.fromTribe.id, params.toTribe.id],
    ...(allianceRoleId ? { roleId: allianceRoleId } : {}),
    createdByUserId: params.actorUserId,
    createdAt: new Date().toISOString()
  };

  discordGuildStore.updateGuildConfig(params.guildId, {
    tribes: {
      ...params.cfg.tribes,
      alliances: [...existingAlliances, alliance],
      allianceProposals: (params.cfg.tribes?.allianceProposals || []).filter(
        (p) =>
          p.id !== params.proposalIdToRemove &&
          !(
            (p.fromTribeId === params.fromTribe.id && p.toTribeId === params.toTribe.id) ||
            (p.fromTribeId === params.toTribe.id && p.toTribeId === params.fromTribe.id)
          )
      )
    }
  });

  await refreshGuildTribePanel(params.token, params.guildId, params.fetchOverride);
  await sendTribeLogMessage({
    token: params.token,
    cfg: discordGuildStore.getGuildConfig(params.guildId),
    text: `🤝 Nueva alianza formada: **${params.fromTribe.name}** 🤝 **${params.toTribe.name}**${
      allianceRoleId ? ` (Rol <@&${allianceRoleId}>)` : ''
    }.`,
    fetchOverride: params.fetchOverride
  });

  return alliance;
}

export async function proposeTribeAlliance(params: {
  token: string;
  guildId: string;
  channelId: string;
  actorUserId: string;
  fromTribeQuery?: string;
  toTribeQuery: string;
  proposedName?: string;
  immediate?: boolean;
  isAuthorizedAdmin: boolean;
  fetchOverride?: DiscordFetchProvider;
}): Promise<{ immediate: boolean; alliance?: IDiscordAllianceRecord; proposal?: IDiscordAllianceProposal; fromTribe: IDiscordTribeRecord; toTribe: IDiscordTribeRecord }> {
  const cfg = discordGuildStore.getGuildConfig(params.guildId);
  const tribes = cfg.tribes?.entries || [];
  const fromTribe = findTribeByQueryOrActor(tribes, params.fromTribeQuery, params.actorUserId);
  const toTribe = findTribeByQueryOrActor(tribes, params.toTribeQuery);

  if (!fromTribe) {
    throw new Error('Debes tener una tribu registrada (o indicar la tribu origen) para formar una alianza.');
  }
  if (!toTribe) {
    throw new Error(`No encontré la tribu "${params.toTribeQuery}".`);
  }
  if (fromTribe.id === toTribe.id) {
    throw new Error('Una tribu no puede aliarse consigo misma.');
  }
  if (!params.isAuthorizedAdmin && fromTribe.leaderId !== params.actorUserId) {
    throw new Error(`Solo el líder de **${fromTribe.name}** o un administrador puede proponer alianzas.`);
  }

  const maxAlliances = Math.max(0, Number(cfg.tribes?.maxAlliances ?? 1));
  const alliances = cfg.tribes?.alliances || [];
  if (!params.isAuthorizedAdmin) {
    if (maxAlliances <= 0) {
      throw new Error('Las alianzas están desactivadas en este servidor.');
    }
    if (alliances.filter((a) => a.tribeIds.includes(fromTribe.id)).length >= maxAlliances) {
      throw new Error(`Tu tribu **${fromTribe.name}** ya alcanzó el máximo de **${maxAlliances}** alianza(s).`);
    }
    if (alliances.filter((a) => a.tribeIds.includes(toTribe.id)).length >= maxAlliances) {
      throw new Error(`La tribu **${toTribe.name}** ya alcanzó el máximo de **${maxAlliances}** alianza(s).`);
    }
  } else if (params.immediate) {
    const alliance = await finalizeAllianceCreation({
      token: params.token,
      guildId: params.guildId,
      cfg,
      fromTribe,
      toTribe,
      actorUserId: params.actorUserId,
      proposedName: params.proposedName,
      fetchOverride: params.fetchOverride
    });
    return { immediate: true, alliance, fromTribe, toTribe };
  }

  if (alliances.some((a) => a.tribeIds.includes(fromTribe.id) && a.tribeIds.includes(toTribe.id))) {
    throw new Error(`**${fromTribe.name}** y **${toTribe.name}** ya están aliadas.`);
  }

  const proposals = cfg.tribes?.allianceProposals || [];
  const existingProp = proposals.find(
    (p) => p.fromTribeId === fromTribe.id && p.toTribeId === toTribe.id
  );
  if (existingProp) {
    throw new Error(`Ya hay una propuesta de alianza pendiente hacia **${toTribe.name}**.`);
  }

  const proposal: IDiscordAllianceProposal = {
    id: makeId('aprop'),
    fromTribeId: fromTribe.id,
    toTribeId: toTribe.id,
    proposerUserId: params.actorUserId,
    ...(params.proposedName ? { proposedName: String(params.proposedName).trim().slice(0, 80) } : {}),
    channelId: params.channelId,
    createdAt: new Date().toISOString()
  };

  const posted = (await DiscordExecutor.apiRequest(
    params.token,
    `/channels/${params.channelId}/messages`,
    {
      method: 'POST',
      body: {
        content: `<@${toTribe.leaderId}>`,
        embeds: [
          {
            title: `🤝 Propuesta de Alianza: ${fromTribe.name} ➔ ${toTribe.name}`,
            description:
              `<@${params.actorUserId}> (líder de **${fromTribe.name}**) propone formar una alianza oficial con **${toTribe.name}**.\n` +
              `Pulsa un botón o usa \`/alianza aceptar\`.`,
            color: 0x0ea5e9,
            footer: { text: `Alpha Alianzas · Propuesta ${proposal.id}` }
          }
        ],
        components: [
          {
            type: 1,
            components: [
              {
                type: 2,
                style: 3,
                label: '✅ Aceptar Alianza',
                custom_id: `alpha_alliance_accept:${proposal.id}`
              },
              {
                type: 2,
                style: 4,
                label: '❌ Rechazar',
                custom_id: `alpha_alliance_decline:${proposal.id}`
              }
            ]
          }
        ]
      }
    },
    params.fetchOverride
  )) as { id?: string };

  proposal.messageId = posted?.id;
  discordGuildStore.updateGuildConfig(params.guildId, {
    tribes: {
      ...cfg.tribes,
      allianceProposals: [...proposals, proposal]
    }
  });

  return { immediate: false, proposal, fromTribe, toTribe };
}

export async function respondTribeAllianceProposal(params: {
  token: string;
  guildId: string;
  clickerUserId: string;
  proposalId?: string;
  action: 'accept' | 'decline';
  isAuthorizedAdmin: boolean;
  fetchOverride?: DiscordFetchProvider;
}): Promise<string> {
  const cfg = discordGuildStore.getGuildConfig(params.guildId);
  const tribes = cfg.tribes?.entries || [];
  const proposals = cfg.tribes?.allianceProposals || [];

  const proposal = params.proposalId
    ? proposals.find((p) => p.id === params.proposalId)
    : proposals.find((p) => {
        const toTr = tribes.find((t) => t.id === p.toTribeId);
        return toTr && (toTr.leaderId === params.clickerUserId || params.isAuthorizedAdmin);
      });

  if (!proposal) {
    return '⚠️ No se encontró ninguna propuesta de alianza pendiente para tu tribu.';
  }

  const fromTribe = tribes.find((t) => t.id === proposal.fromTribeId);
  const toTribe = tribes.find((t) => t.id === proposal.toTribeId);
  if (!fromTribe || !toTribe) {
    discordGuildStore.updateGuildConfig(params.guildId, {
      tribes: {
        ...cfg.tribes,
        allianceProposals: proposals.filter((p) => p.id !== proposal.id)
      }
    });
    return '⚠️ Una de las tribus de esta propuesta ya no existe.';
  }

  if (!params.isAuthorizedAdmin && toTribe.leaderId !== params.clickerUserId) {
    return `🔒 Solo <@${toTribe.leaderId}> (líder de **${toTribe.name}**) puede aceptar o rechazar esta alianza.`;
  }

  if (params.action === 'decline') {
    discordGuildStore.updateGuildConfig(params.guildId, {
      tribes: {
        ...cfg.tribes,
        allianceProposals: proposals.filter((p) => p.id !== proposal.id)
      }
    });
    if (proposal.channelId && proposal.messageId) {
      try {
        await DiscordExecutor.apiRequest(
          params.token,
          `/channels/${proposal.channelId}/messages/${proposal.messageId}`,
          {
            method: 'PATCH',
            body: {
              embeds: [
                {
                  title: `❌ Propuesta rechazada: ${fromTribe.name} ✕ ${toTribe.name}`,
                  description: `Rechazada por <@${params.clickerUserId}>.`,
                  color: 0xef4444
                }
              ],
              components: []
            }
          },
          params.fetchOverride
        );
      } catch {}
    }
    return `❌ Propuesta de alianza con **${fromTribe.name}** rechazada.`;
  }

  const alliance = await finalizeAllianceCreation({
    token: params.token,
    guildId: params.guildId,
    cfg,
    fromTribe,
    toTribe,
    actorUserId: params.clickerUserId,
    proposedName: proposal.proposedName,
    proposalIdToRemove: proposal.id,
    fetchOverride: params.fetchOverride
  });

  if (proposal.channelId && proposal.messageId) {
    try {
      await DiscordExecutor.apiRequest(
        params.token,
        `/channels/${proposal.channelId}/messages/${proposal.messageId}`,
        {
          method: 'PATCH',
          body: {
            embeds: [
              {
                title: `🤝 ¡Alianza Sellada!: ${fromTribe.name} 🤝 ${toTribe.name}`,
                description:
                  `Alianza oficial aceptada por <@${params.clickerUserId}>.` +
                  (alliance.roleId ? `\nRol asignado a ambas tribus: <@&${alliance.roleId}>` : ''),
                color: 0x10b981
              }
            ],
            components: []
          }
        },
        params.fetchOverride
      );
    } catch {}
  }

  return `🤝 ¡Alianza formada entre **${fromTribe.name}** y **${toTribe.name}**!${
    alliance.roleId ? ` Rol asignado: <@&${alliance.roleId}>.` : ''
  }`;
}

export async function breakTribeAlliance(params: {
  token: string;
  guildId: string;
  actorUserId: string;
  allianceId?: string;
  targetTribeQuery?: string;
  isAuthorizedAdmin: boolean;
  fetchOverride?: DiscordFetchProvider;
}): Promise<string> {
  const cfg = discordGuildStore.getGuildConfig(params.guildId);
  const tribes = cfg.tribes?.entries || [];
  const alliances = cfg.tribes?.alliances || [];

  const actorTribe = findTribeByQueryOrActor(tribes, undefined, params.actorUserId);
  const otherTribe = params.targetTribeQuery
    ? findTribeByQueryOrActor(tribes, params.targetTribeQuery)
    : undefined;

  const targetAlliance = params.allianceId
    ? alliances.find((a) => a.id === params.allianceId)
    : otherTribe && actorTribe
      ? alliances.find((a) => a.tribeIds.includes(actorTribe.id) && a.tribeIds.includes(otherTribe.id))
      : otherTribe
        ? alliances.find((a) => a.tribeIds.includes(otherTribe.id))
        : actorTribe
          ? alliances.find((a) => a.tribeIds.includes(actorTribe.id))
          : undefined;

  if (!targetAlliance) {
    throw new Error('No encontré la alianza indicada.');
  }

  const involvesActorLeader = targetAlliance.tribeIds.some((tid) => {
    const tr = tribes.find((t) => t.id === tid);
    return tr && tr.leaderId === params.actorUserId;
  });

  if (!params.isAuthorizedAdmin && !involvesActorLeader) {
    throw new Error('Solo el líder de una de las tribus aliadas o un administrador puede romper la alianza.');
  }

  if (targetAlliance.roleId) {
    try {
      await DiscordExecutor.apiRequest(
        params.token,
        `/guilds/${params.guildId}/roles/${targetAlliance.roleId}`,
        { method: 'DELETE' },
        params.fetchOverride
      );
    } catch {}
  }

  discordGuildStore.updateGuildConfig(params.guildId, {
    tribes: {
      ...cfg.tribes,
      alliances: alliances.filter((a) => a.id !== targetAlliance.id)
    }
  });
  await refreshGuildTribePanel(params.token, params.guildId, params.fetchOverride);
  await sendTribeLogMessage({
    token: params.token,
    cfg: discordGuildStore.getGuildConfig(params.guildId),
    text: `💔 Alianza **${targetAlliance.name}** disuelta por <@${params.actorUserId}>.`,
    fetchOverride: params.fetchOverride
  });

  return `💔 Alianza **${targetAlliance.name}** rota correctamente.`;
}

export function formatTribesAndAlliancesSummary(cfg: IDiscordGuildConfig): string {
  const entries = cfg.tribes?.entries || [];
  const alliances = cfg.tribes?.alliances || [];
  const maxMembers = Math.max(1, Number(cfg.tribes?.maxMembers || 3));
  if (entries.length === 0) {
    return 'ℹ️ Todavía no hay tribus registradas en este servidor. Pulsa **🛡️ Registrar Tribu** o usa `/tribu accion:Crear tribu`.';
  }
  const tribeLines = entries
    .slice(0, 15)
    .map((t) => {
      const alliedNames = alliances
        .filter((a) => a.tribeIds.includes(t.id))
        .map((a) => {
          const otherId = a.tribeIds.find((id) => id !== t.id);
          return entries.find((x) => x.id === otherId)?.name || a.name;
        });
      return (
        `• **${t.name}** ${t.roleId ? `<@&${t.roleId}>` : ''} — ${t.memberIds.length}/${maxMembers}: ${
          t.memberIds.map((m) => `<@${m}>`).join(', ') || 'sin miembros'
        }` + (alliedNames.length ? ` · 🤝 Aliada con: **${alliedNames.join(', ')}**` : '')
      );
    })
    .join('\n');

  const allianceSummary =
    alliances.length > 0
      ? `\n\n🤝 **Alianzas activas (${alliances.length}):**\n` +
        alliances
          .slice(0, 10)
          .map((a) => {
            const names = a.tribeIds.map((id) => entries.find((t) => t.id === id)?.name || id).join(' 🤝 ');
            return `• **${names}**${a.roleId ? ` (<@&${a.roleId}>)` : ''}`;
          })
          .join('\n')
      : '';

  return `📋 **Tribus registradas (${entries.length}):**\n${tribeLines}${allianceSummary}`.slice(0, 1950);
}

// ===========================================================================
// 3. TABLÓN ESTRUCTURADO: BUSCO TRIBU E INTERCAMBIOS (LFG & TRADE)
// ===========================================================================

export function buildBoardLauncherPayload(): { embeds: unknown[]; components: unknown[] } {
  return {
    embeds: [
      {
        title: '📌 Tablón de Comunidad: Tribus e Intercambios',
        description:
          'Publica anuncios ordenados con formulario rápido para encontrar compañeros o comerciar dentro del servidor sin perderte en el chat.',
        color: 0x0ea5e9,
        fields: [
          {
            name: '🦖 Busco Tribu / Reclutamiento',
            value: 'Indica plataforma/mapa, horario, idioma y experiencia.',
            inline: true
          },
          {
            name: '💱 Intercambios y Mercado',
            value: 'Indica qué ofreces, qué buscas, servidor y contacto.',
            inline: true
          }
        ],
        footer: { text: 'Alpha Community Board · Pulsa un botón para publicar' }
      }
    ],
    components: [
      {
        type: 1,
        components: [
          {
            type: 2,
            style: 3,
            label: '🦖 Buscar Tribu / Reclutar',
            custom_id: 'alpha_board_open:lfg'
          },
          {
            type: 2,
            style: 1,
            label: '💱 Publicar Intercambio',
            custom_id: 'alpha_board_open:trade'
          }
        ]
      }
    ]
  };
}

export function buildBoardModalPayload(kind: 'lfg' | 'trade'): Record<string, unknown> {
  if (kind === 'trade') {
    return {
      custom_id: 'alpha_board_modal:trade',
      title: 'Publicar Intercambio / Trade',
      components: [
        {
          type: 1,
          components: [
            {
              type: 4,
              custom_id: 'field_1',
              label: 'Qué ofreces',
              style: 1,
              placeholder: 'Ej: Huevos Rex Top / Planos / Lingotes',
              required: true
            }
          ]
        },
        {
          type: 1,
          components: [
            {
              type: 4,
              custom_id: 'field_2',
              label: 'Qué buscas a cambio',
              style: 1,
              placeholder: 'Ej: Polímero / Cryopods / Dinos de utilidad',
              required: true
            }
          ]
        },
        {
          type: 1,
          components: [
            {
              type: 4,
              custom_id: 'field_3',
              label: 'Mapa / Servidor y Horario',
              style: 1,
              placeholder: 'Ej: The Island · Tardes EU (ES/EN)',
              required: true
            }
          ]
        },
        {
          type: 1,
          components: [
            {
              type: 4,
              custom_id: 'field_4',
              label: 'Notas o forma de contacto',
              style: 2,
              placeholder: 'Detalles extra o MD directo...',
              required: false
            }
          ]
        }
      ]
    };
  }

  return {
    custom_id: 'alpha_board_modal:lfg',
    title: 'Anuncio: Busco Tribu / Reclutamiento',
    components: [
      {
        type: 1,
        components: [
          {
            type: 4,
            custom_id: 'field_1',
            label: 'Buscas tribu o reclutas miembros',
            style: 1,
            placeholder: 'Ej: Busco tribu activa / Recluto 1 miembro',
            required: true
          }
        ]
      },
      {
        type: 1,
        components: [
          {
            type: 4,
            custom_id: 'field_2',
            label: 'Mapa / Plataforma e Idioma',
            style: 1,
            placeholder: 'Ej: Primal Evolved · PC/Crossplay · ES / EN',
            required: true
          }
        ]
      },
      {
        type: 1,
        components: [
          {
            type: 4,
            custom_id: 'field_3',
            label: 'Horario y Experiencia',
            style: 1,
            placeholder: 'Ej: 18:00-23:00 CET · 1200h PvP/PvE',
            required: true
          }
        ]
      },
      {
        type: 1,
        components: [
          {
            type: 4,
            custom_id: 'field_4',
            label: 'Descripción / Lo que aportas',
            style: 2,
            placeholder: 'Cuéntanos qué rol juegas (farmeo, crianza, raids)...',
            required: false
          }
        ]
      }
    ]
  };
}

function buildBoardPostPayload(post: IDiscordBoardPost): {
  content?: string;
  embeds: unknown[];
  components: unknown[];
} {
  const isTrade = post.kind === 'trade';
  const isClosed = post.status === 'closed';
  return {
    embeds: [
      {
        title: `${isClosed ? '✅ [CERRADO] ' : ''}${isTrade ? '💱 Intercambio / Trade' : '🦖 Busco Tribu / Reclutamiento'}`,
        description: `Publicado por <@${post.authorId}> (**${post.authorName}**)`,
        color: isClosed ? 0x64748b : isTrade ? 0xf59e0b : 0x10b981,
        fields: post.fields.map((f) => ({ name: f.name, value: f.value || '—', inline: false })),
        footer: { text: `Alpha Tablón · ID ${post.id}` },
        timestamp: post.createdAt
      }
    ],
    components: [
      {
        type: 1,
        components: [
          {
            type: 2,
            style: 1,
            label: '📩 Mostrar Interés',
            custom_id: `alpha_board_ping:${post.id}`,
            disabled: isClosed
          },
          {
            type: 2,
            style: 4,
            label: isClosed ? 'Anuncio Cerrado' : '🔒 Marcar Cerrado',
            custom_id: `alpha_board_close:${post.id}`,
            disabled: isClosed
          }
        ]
      }
    ]
  };
}

export async function publishStructuredBoardPost(params: {
  token: string;
  guildId: string;
  fallbackChannelId: string;
  kind: 'lfg' | 'trade';
  authorId: string;
  authorName: string;
  fields: Array<{ name: string; value: string }>;
  fetchOverride?: DiscordFetchProvider;
}): Promise<IDiscordBoardPost> {
  const cfg = discordGuildStore.getGuildConfig(params.guildId);
  const targetChannelId =
    (params.kind === 'trade' ? cfg.communityBoard?.tradeChannelId : cfg.communityBoard?.lfgChannelId) ||
    params.fallbackChannelId;

  const post: IDiscordBoardPost = {
    id: makeId('post'),
    kind: params.kind,
    authorId: params.authorId,
    authorName: params.authorName,
    channelId: targetChannelId,
    status: 'open',
    fields: params.fields.filter((f) => f.name && f.value),
    createdAt: new Date().toISOString()
  };

  const created = (await DiscordExecutor.apiRequest(
    params.token,
    `/channels/${targetChannelId}/messages`,
    { method: 'POST', body: buildBoardPostPayload(post) },
    params.fetchOverride
  )) as { id?: string };

  post.messageId = created?.id;

  const prevPosts = cfg.communityBoard?.posts || [];
  discordGuildStore.updateGuildConfig(params.guildId, {
    communityBoard: {
      ...cfg.communityBoard,
      enabled: true,
      posts: [...prevPosts.slice(-49), post]
    }
  });

  return post;
}

export async function handleBoardButtonClick(params: {
  token: string;
  guildId: string;
  action: 'ping' | 'close';
  postId: string;
  clickerUserId: string;
  isAuthorizedAdmin: boolean;
  fetchOverride?: DiscordFetchProvider;
}): Promise<string> {
  const cfg = discordGuildStore.getGuildConfig(params.guildId);
  const posts = cfg.communityBoard?.posts || [];
  const post = posts.find((p) => p.id === params.postId);
  if (!post) {
    return '⚠️ Este anuncio ya no está registrado.';
  }

  if (params.action === 'ping') {
    if (post.status === 'closed') {
      return '⚠️ Este anuncio ya está cerrado.';
    }
    if (params.clickerUserId === post.authorId) {
      return 'ℹ️ Este anuncio es tuyo. Pulsa **🔒 Marcar Cerrado** cuando termines.';
    }
    await DiscordExecutor.apiRequest(
      params.token,
      `/channels/${post.channelId}/messages`,
      {
        method: 'POST',
        body: {
          content: `📩 <@${post.authorId}>: <@${params.clickerUserId}> está interesado en tu anuncio (**${
            post.fields[0]?.value?.slice(0, 60) || post.kind.toUpperCase()
          }**).`
        }
      },
      params.fetchOverride
    );
    return `✅ Avisé a <@${post.authorId}> en <#${post.channelId}> de tu interés.`;
  }

  if (post.authorId !== params.clickerUserId && !params.isAuthorizedAdmin) {
    return '🔒 Solo el autor del anuncio o un administrador puede cerrarlo.';
  }

  post.status = 'closed';
  discordGuildStore.updateGuildConfig(params.guildId, {
    communityBoard: {
      ...cfg.communityBoard,
      posts: posts.map((p) => (p.id === post.id ? post : p))
    }
  });

  if (post.messageId) {
    try {
      await DiscordExecutor.apiRequest(
        params.token,
        `/channels/${post.channelId}/messages/${post.messageId}`,
        { method: 'PATCH', body: buildBoardPostPayload(post) },
        params.fetchOverride
      );
    } catch {}
  }

  return '✅ Anuncio marcado como **cerrado**.';
}

// ===========================================================================
// 4. CUENTA ATRÁS EN VIVO PARA APERTURAS, EVENTOS O WIPES
// ===========================================================================

export function buildCountdownEmbedPayload(
  cd: IDiscordLiveCountdown,
  nowMs = Date.now()
): { embeds: unknown[] } {
  const createdMs = new Date(cd.createdAt).getTime();
  const targetMs = new Date(cd.targetAtIso).getTime();
  const remainingMs = Math.max(0, targetMs - nowMs);
  const totalSpan = Math.max(1000, targetMs - createdMs);
  const progress = remainingMs <= 0 ? 1 : 1 - remainingMs / totalSpan;
  const epoch = Math.floor(targetMs / 1000);
  const finished = cd.status === 'completed' || remainingMs <= 0;

  return {
    embeds: [
      {
        title: finished
          ? `🔥 ¡LLEGÓ LA HORA! · ${cd.title}`
          : cd.status === 'cancelled'
            ? `🚫 Cancelada · ${cd.title}`
            : `⏳ Cuenta Atrás · ${cd.title}`,
        description: finished
          ? cd.finishMessage || `**${cd.title}** acaba de comenzar.`
          : `${cd.description ? `${cd.description}\n\n` : ''}⏰ **Falta:** \`${formatDurationHuman(remainingMs)}\` (<t:${epoch}:R>)\n📅 **Fecha exacta:** <t:${epoch}:F>\n\n\`${buildProgressBar(progress, 14)}\` **${Math.round(progress * 100)}%**`,
        color: finished ? 0x10b981 : cd.status === 'cancelled' ? 0x64748b : 0x06b6d4,
        footer: { text: `Alpha Live Countdown · ID ${cd.id}` },
        timestamp: new Date(nowMs).toISOString()
      }
    ]
  };
}

export async function createLiveCountdown(params: {
  token: string;
  guildId: string;
  channelId: string;
  title: string;
  targetTime: string;
  description?: string;
  mentionRoleId?: string;
  finishMessage?: string;
  generateBannerOnFinish?: boolean;
  theme?: string;
  renameChannelId?: string;
  nowMs?: number;
  fetchOverride?: DiscordFetchProvider;
}): Promise<IDiscordLiveCountdown> {
  const nowMs = params.nowMs ?? Date.now();
  const targetDate = parseFlexibleScheduleDate(params.targetTime, { nowMs });
  if (targetDate.getTime() <= nowMs + 5000) {
    throw new Error('La fecha/hora objetivo de la cuenta atrás debe ser futura.');
  }

  const cd: IDiscordLiveCountdown = {
    id: makeId('cd'),
    guildId: params.guildId,
    channelId: params.channelId,
    title: String(params.title || 'Apertura / Evento').trim().slice(0, 180),
    ...(params.description ? { description: String(params.description).trim().slice(0, 800) } : {}),
    targetAtIso: targetDate.toISOString(),
    ...(params.mentionRoleId ? { mentionRoleId: String(params.mentionRoleId).trim() } : {}),
    ...(params.finishMessage ? { finishMessage: String(params.finishMessage).trim().slice(0, 800) } : {}),
    generateBannerOnFinish: Boolean(params.generateBannerOnFinish),
    ...(params.theme ? { theme: String(params.theme).trim() } : {}),
    ...(params.renameChannelId ? { renameChannelId: String(params.renameChannelId).trim() } : {}),
    status: 'running',
    lastMessageUpdateAtMs: nowMs,
    createdAt: new Date(nowMs).toISOString()
  };

  const posted = (await DiscordExecutor.apiRequest(
    params.token,
    `/channels/${cd.channelId}/messages`,
    { method: 'POST', body: buildCountdownEmbedPayload(cd, nowMs) },
    params.fetchOverride
  )) as { id?: string };

  cd.messageId = posted?.id;

  const cfg = discordGuildStore.getGuildConfig(params.guildId);
  discordGuildStore.updateGuildConfig(params.guildId, {
    countdowns: [...(cfg.countdowns || []), cd]
  });

  return cd;
}

export async function tickGuildCountdowns(params: {
  token: string;
  guildId: string;
  nowMs?: number;
  fetchOverride?: DiscordFetchProvider;
}): Promise<{ updated: number; completed: number }> {
  const nowMs = params.nowMs ?? Date.now();
  const cfg = discordGuildStore.getGuildConfig(params.guildId);
  const items = cfg.countdowns || [];
  let updated = 0;
  let completed = 0;
  let dirty = false;

  const nextItems: IDiscordLiveCountdown[] = [];
  for (const raw of items) {
    const cd: IDiscordLiveCountdown = { ...raw };
    if (cd.status !== 'running') {
      nextItems.push(cd);
      continue;
    }

    const targetMs = new Date(cd.targetAtIso).getTime();
    const remainingMs = targetMs - nowMs;

    if (remainingMs <= 0) {
      cd.status = 'completed';
      cd.completedAt = new Date(nowMs).toISOString();
      completed++;
      dirty = true;

      if (cd.messageId) {
        try {
          await DiscordExecutor.apiRequest(
            params.token,
            `/channels/${cd.channelId}/messages/${cd.messageId}`,
            { method: 'PATCH', body: buildCountdownEmbedPayload(cd, nowMs) },
            params.fetchOverride
          );
        } catch {}
      }

      if (cd.renameChannelId) {
        try {
          await DiscordExecutor.apiRequest(
            params.token,
            `/channels/${cd.renameChannelId}`,
            { method: 'PATCH', body: { name: `🔥-${slugifyName(cd.title)}-activo`.slice(0, 95) } },
            params.fetchOverride
          );
        } catch {}
      }

      const mention = formatMention(cd.mentionRoleId);
      const announceText = `${mention ? `${mention} ` : ''}🔥 **¡${cd.title}!**\n${
        cd.finishMessage || 'La espera ha terminado.'
      }`.trim();

      try {
        if (cd.generateBannerOnFinish) {
          const rendered = await DiscordBannerEngine.renderBanner({
            title: cd.title.slice(0, 32).toUpperCase(),
            subtitle: cd.finishMessage ? cd.finishMessage.slice(0, 48) : '¡YA DISPONIBLE!',
            theme: (cd.theme || 'primal_swamp') as DiscordBannerTheme,
            animated: true
          });
          await DiscordExecutor.sendMultipartMessage(
            params.token,
            cd.channelId,
            {
              content: announceText,
              embeds: [
                {
                  title: `🔥 ${cd.title}`,
                  description: cd.finishMessage || '¡La cuenta atrás ha llegado a cero!',
                  color: 0x10b981,
                  imageUrl: `attachment://${rendered.filename}`
                }
              ],
              filename: rendered.filename,
              fileBuffer: rendered.buffer,
              mimeType: rendered.mimeType
            },
            params.fetchOverride
          );
        } else {
          await DiscordExecutor.apiRequest(
            params.token,
            `/channels/${cd.channelId}/messages`,
            {
              method: 'POST',
              body: {
                content: announceText,
                embeds: [
                  {
                    title: `🔥 ${cd.title}`,
                    description: cd.finishMessage || '¡La cuenta atrás ha llegado a cero!',
                    color: 0x10b981
                  }
                ]
              }
            },
            params.fetchOverride
          );
        }
      } catch {}

      nextItems.push(cd);
      continue;
    }

    // Frecuencia adaptativa para evitar saturar la API al editar mensajes
    const minMsgIntervalMs = remainingMs <= 5 * 60_000 ? 30_000 : remainingMs <= 2 * 3_600_000 ? 60_000 : 300_000;
    if (cd.messageId && nowMs - (cd.lastMessageUpdateAtMs || 0) >= minMsgIntervalMs) {
      try {
        await DiscordExecutor.apiRequest(
          params.token,
          `/channels/${cd.channelId}/messages/${cd.messageId}`,
          { method: 'PATCH', body: buildCountdownEmbedPayload(cd, nowMs) },
          params.fetchOverride
        );
        cd.lastMessageUpdateAtMs = nowMs;
        updated++;
        dirty = true;
      } catch {}
    }

    // Discord permite máx 2 renombrados de canal cada 10 min -> throttle mínimo de 10 min
    if (cd.renameChannelId && nowMs - (cd.lastChannelRenameAtMs || 0) >= 10 * 60_000) {
      try {
        await DiscordExecutor.apiRequest(
          params.token,
          `/channels/${cd.renameChannelId}`,
          { method: 'PATCH', body: { name: `⏳-${formatDurationHuman(remainingMs).replace(/\s+/g, '-')}`.slice(0, 95) } },
          params.fetchOverride
        );
        cd.lastChannelRenameAtMs = nowMs;
        dirty = true;
      } catch {}
    }

    nextItems.push(cd);
  }

  if (dirty) {
    discordGuildStore.updateGuildConfig(params.guildId, { countdowns: nextItems });
  }

  return { updated, completed };
}
