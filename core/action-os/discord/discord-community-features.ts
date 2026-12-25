import { DiscordExecutor, DiscordFetchProvider } from '../executors/discord-executor';
import {
  discordGuildStore,
  IDiscordFaqEntry,
  IDiscordGuildConfig,
  IDiscordRolePanel,
  IDiscordRolePanelItem
} from './discord-guild-store';

const VIEW_CHANNEL_BIT = '1024'; // 1 << 10
const SEND_MESSAGES_BIT = '2048'; // 1 << 11
const READ_HISTORY_BIT = '65536'; // 1 << 16
const ATTACH_FILES_BIT = '32768'; // 1 << 15
const CONNECT_BIT = '1048576'; // 1 << 20
const MANAGE_CHANNELS_BIT = '16'; // 1 << 4
const MOVE_MEMBERS_BIT = '16777216'; // 1 << 24

// Mapa en RAM: guildId -> channelId -> Set<userId>
const voiceOccupancy = new Map<string, Map<string, Set<string>>>();
// Mapa en RAM: guildId:userId -> channelId anterior
const userCurrentVoiceChannel = new Map<string, string>();
// Cooldown anti-spam para auto-respuestas FAQ en chat abierto: guildId:channelId:entryId -> timestamp
const faqAutoReplyCooldowns = new Map<string, number>();

export function resetCommunityRuntimeState(): void {
  voiceOccupancy.clear();
  userCurrentVoiceChannel.clear();
  faqAutoReplyCooldowns.clear();
}

function getGuildVoiceMap(guildId: string): Map<string, Set<string>> {
  let gMap = voiceOccupancy.get(guildId);
  if (!gMap) {
    gMap = new Map<string, Set<string>>();
    voiceOccupancy.set(guildId, gMap);
  }
  return gMap;
}

// ---------------------------------------------------------------------------
// 1. SISTEMA DE TICKETS CON MODALS Y TRANSCRIPCIÓN .TXT AUTOMÁTICA
// ---------------------------------------------------------------------------

export function buildTicketPanelPayload(
  guildName: string,
  cfg: IDiscordGuildConfig
): { embeds: unknown[]; components: unknown[] } {
  const categories = (cfg.tickets?.categories || []).slice(0, 5);
  const supportText =
    cfg.tickets?.supportRoleIds?.length > 0
      ? cfg.tickets.supportRoleIds.map((id) => `<@&${id}>`).join(', ')
      : 'Administradores y roles autorizados';

  return {
    embeds: [
      {
        title: `🎫 Centro de Soporte y Tickets · ${guildName}`,
        description:
          'Pulsa el botón según tu consulta para abrir un **canal privado** con el equipo.\n' +
          'Al finalizar, cualquiera del ticket podrá cerrarlo y Alpha guardará automáticamente la **transcripción completa** en los logs.',
        color: 0x0ea5e9,
        fields: [
          {
            name: 'Categorías disponibles',
            value: categories.map((c) => `${c.emoji || '🎫'} **${c.label}** — ${c.description || ''}`).join('\n') || 'Soporte General',
            inline: false
          },
          { name: '🛡️ Atención', value: supportText, inline: true }
        ],
        footer: { text: 'Alpha Support System · Privado y automático' }
      }
    ],
    components: [
      {
        type: 1,
        components: categories.map((cat, idx) => ({
          type: 2,
          style: idx === 1 ? 4 : idx === 0 ? 1 : 2,
          label: `${cat.emoji ? `${cat.emoji} ` : ''}${cat.label}`.slice(0, 80),
          custom_id: `alpha_ticket_open:${cat.id}`
        }))
      }
    ]
  };
}

export function buildOpenTicketModalPayload(categoryId: string, categoryLabel: string): Record<string, unknown> {
  return {
    custom_id: `alpha_ticket_modal:${categoryId}`,
    title: `Abrir Ticket · ${categoryLabel}`.slice(0, 45),
    components: [
      {
        type: 1,
        components: [
          {
            type: 4,
            custom_id: 'ticket_subject',
            label: 'Asunto corto o nombre del jugador',
            style: 1,
            placeholder: 'Ej: Bug en mapa pantano / Reporte contra usuario',
            min_length: 3,
            max_length: 100,
            required: true
          }
        ]
      },
      {
        type: 1,
        components: [
          {
            type: 4,
            custom_id: 'ticket_details',
            label: 'Explica qué ocurrió y aporta detalles útiles',
            style: 2,
            placeholder: 'Describe el problema, hora aproximada o pruebas...',
            min_length: 5,
            max_length: 1000,
            required: true
          }
        ]
      }
    ]
  };
}

export async function createPrivateTicketChannel(params: {
  token: string;
  botId?: string;
  guildId: string;
  userId: string;
  username: string;
  categoryId: string;
  subject: string;
  details: string;
  fetchOverride?: DiscordFetchProvider;
}): Promise<{ channelId: string; ticketNumber: number; name: string }> {
  const cfg = discordGuildStore.getGuildConfig(params.guildId);
  const ticketNum = Math.max(1, Number(cfg.tickets?.nextTicketNumber || 1));
  const padded = String(ticketNum).padStart(4, '0');
  const safeUser = params.username
    .toLowerCase()
    .replace(/[^a-z0-9]/g, '')
    .slice(0, 14) || 'jugador';
  const channelName = `ticket-${padded}-${safeUser}`;

  const supportRoles = Array.from(
    new Set([...(cfg.tickets?.supportRoleIds || []), ...(cfg.adminRoleIds || [])])
  ).filter(Boolean);

  const allowUserPerms = (
    BigInt(VIEW_CHANNEL_BIT) |
    BigInt(SEND_MESSAGES_BIT) |
    BigInt(READ_HISTORY_BIT) |
    BigInt(ATTACH_FILES_BIT)
  ).toString();

  const overwrites: Array<{ id: string; type: number; allow?: string; deny?: string }> = [
    { id: params.guildId, type: 0, deny: VIEW_CHANNEL_BIT },
    { id: params.userId, type: 1, allow: allowUserPerms }
  ];
  if (params.botId) {
    overwrites.push({ id: params.botId, type: 1, allow: allowUserPerms });
  }
  for (const roleId of supportRoles) {
    overwrites.push({ id: roleId, type: 0, allow: allowUserPerms });
  }

  const created = (await DiscordExecutor.apiRequest(
    params.token,
    `/guilds/${params.guildId}/channels`,
    {
      method: 'POST',
      body: {
        name: channelName,
        type: 0,
        ...(cfg.tickets?.categoryId ? { parent_id: cfg.tickets.categoryId } : {}),
        topic: `Ticket #${padded} | Usuario: ${params.userId} | Categoría: ${params.categoryId}`,
        permission_overwrites: overwrites
      },
      reason: `Ticket #${padded} abierto por ${params.username}`
    },
    params.fetchOverride
  )) as { id: string; name: string };

  discordGuildStore.updateGuildConfig(params.guildId, {
    tickets: {
      ...cfg.tickets,
      nextTicketNumber: ticketNum + 1
    }
  });

  const catObj = cfg.tickets?.categories?.find((c) => c.id === params.categoryId);
  const catLabel = catObj ? `${catObj.emoji || '🎫'} ${catObj.label}` : params.categoryId;
  const staffMention =
    supportRoles.length > 0 ? supportRoles.map((r) => `<@&${r}>`).join(' ') : '';

  await DiscordExecutor.apiRequest(
    params.token,
    `/channels/${created.id}/messages`,
    {
      method: 'POST',
      body: {
        content: `<@${params.userId}> ${staffMention}`.trim(),
        embeds: [
          {
            title: `🎫 Ticket #${padded} · ${params.subject}`.slice(0, 240),
            description: params.details.slice(0, 1900),
            color: 0x0ea5e9,
            fields: [
              { name: 'Categoría', value: catLabel, inline: true },
              { name: 'Abierto por', value: `<@${params.userId}>`, inline: true }
            ],
            footer: { text: 'Alpha Support · Pulsa el botón inferior al terminar' },
            timestamp: new Date().toISOString()
          }
        ],
        components: [
          {
            type: 1,
            components: [
              {
                type: 2,
                style: 4,
                label: '🔒 Cerrar y Guardar Transcripción',
                custom_id: `alpha_ticket_close:${params.userId}`
              }
            ]
          }
        ]
      }
    },
    params.fetchOverride
  );

  return { channelId: String(created.id), ticketNumber: ticketNum, name: created.name || channelName };
}

export async function closeAndTranscribeTicket(params: {
  token: string;
  guildId: string;
  channelId: string;
  closedByUserId: string;
  closedByUsername: string;
  isAuthorizedStaff?: boolean;
  fetchOverride?: DiscordFetchProvider;
}): Promise<{ transcriptMessages: number; archivedToChannelId?: string }> {
  const cfg = discordGuildStore.getGuildConfig(params.guildId);
  const logCh = cfg.tickets?.logChannelId || cfg.modLogChannelId;

  const chInfo = (await DiscordExecutor.apiRequest(
    params.token,
    `/channels/${params.channelId}`,
    { method: 'GET' },
    params.fetchOverride
  )) as { id?: string; name?: string; topic?: string; guild_id?: string };

  const looksLikeTicket =
    /^ticket-\d+/i.test(String(chInfo?.name || '')) ||
    /^Ticket #\d+/i.test(String(chInfo?.topic || ''));
  if (!looksLikeTicket) {
    throw new Error('Este canal no es un ticket abierto por Alpha.');
  }

  const isTicketOwner = String(chInfo?.topic || '').includes(`Usuario: ${params.closedByUserId}`);
  if (params.isAuthorizedStaff === false && !isTicketOwner) {
    throw new Error('Solo el creador del ticket o el staff autorizado puede cerrarlo.');
  }

  let messagesRaw: Array<{
    id: string;
    timestamp?: string;
    content?: string;
    author?: { username?: string; global_name?: string; id?: string; bot?: boolean };
    embeds?: Array<{ title?: string; description?: string }>;
  }> = [];

  try {
    const fetched = await DiscordExecutor.apiRequest(
      params.token,
      `/channels/${params.channelId}/messages?limit=100`,
      { method: 'GET' },
      params.fetchOverride
    );
    if (Array.isArray(fetched)) {
      messagesRaw = fetched as typeof messagesRaw;
    }
  } catch {}

  const chronological = [...messagesRaw].reverse();
  const lines: string[] = [
    `=== TRANSCRIPCIÓN TICKET ALPHA ===`,
    `Servidor: ${params.guildId}`,
    `Canal ID: ${params.channelId}`,
    `Cerrado por: ${params.closedByUsername} (${params.closedByUserId})`,
    `Fecha cierre: ${new Date().toISOString()}`,
    `Mensajes capturados: ${chronological.length}`,
    `==================================`,
    ''
  ];

  for (const m of chronological) {
    const ts = m.timestamp || '';
    const author = m.author?.global_name || m.author?.username || m.author?.id || 'Desconocido';
    const bodyParts: string[] = [];
    if (m.content) bodyParts.push(m.content);
    if (Array.isArray(m.embeds) && m.embeds.length > 0) {
      for (const e of m.embeds) {
        if (e.title || e.description) {
          bodyParts.push(`[Embed] ${e.title || ''} ${e.description || ''}`.trim());
        }
      }
    }
    lines.push(`[${ts}] ${author}: ${bodyParts.join(' | ') || '(sin texto)'}`);
  }

  const transcriptText = lines.join('\n');
  if (logCh) {
    await DiscordExecutor.sendMultipartMessage(
      params.token,
      logCh,
      {
        embeds: [
          {
            title: '📁 Ticket Cerrado y Archivado',
            description: `El canal de soporte \`${params.channelId}\` fue cerrado por <@${params.closedByUserId}>.`,
            color: '#64748b',
            fields: [
              { name: 'Mensajes registrados', value: String(chronological.length), inline: true },
              { name: 'Archivo adjunto', value: `\`transcript-${params.channelId}.txt\``, inline: true }
            ],
            footer: `Cerrado por ${params.closedByUsername}`
          }
        ],
        filename: `transcript-${params.channelId}.txt`,
        fileBuffer: Buffer.from(transcriptText, 'utf8'),
        mimeType: 'text/plain; charset=utf-8'
      },
      params.fetchOverride
    );
  }

  await DiscordExecutor.apiRequest(
    params.token,
    `/channels/${params.channelId}`,
    {
      method: 'DELETE',
      reason: `Ticket cerrado por ${params.closedByUsername}`
    },
    params.fetchOverride
  );

  return {
    transcriptMessages: chronological.length,
    ...(logCh ? { archivedToChannelId: logCh } : {})
  };
}

// ---------------------------------------------------------------------------
// 2. SALAS DE VOZ TEMPORALES ("JOIN TO CREATE" / ESCUADRONES)
// ---------------------------------------------------------------------------

export function buildTempVoiceControlPayload(
  ownerId: string,
  channelName: string,
  locked = false
): Record<string, unknown> {
  return {
    embeds: [
      {
        title: `🎧 Panel de Sala Temporal · ${channelName}`.slice(0, 240),
        description: `Propietario actual: <@${ownerId}>.\nCuando todos salgan de la sala, Alpha la borrará automáticamente.`,
        color: 0x8b5cf6
      }
    ],
    components: [
      {
        type: 1,
        components: [
          {
            type: 2,
            style: 1,
            label: '✏️ Renombrar Sala',
            custom_id: `alpha_vc_rename:${ownerId}`
          },
          {
            type: 2,
            style: 2,
            label: '👥 Límite Usuarios',
            custom_id: `alpha_vc_limit:${ownerId}`
          },
          {
            type: 2,
            style: locked ? 3 : 4,
            label: locked ? '🔓 Abrir Sala' : '🔒 Bloquear Sala',
            custom_id: `alpha_vc_toggle_lock:${ownerId}`
          }
        ]
      }
    ]
  };
}

export async function handleGuildVoiceStateUpdate(params: {
  token: string;
  guildId: string;
  data: Record<string, unknown>;
  fetchOverride?: DiscordFetchProvider;
}): Promise<{ createdChannelId?: string; deletedChannelIds: string[] }> {
  const { guildId, data } = params;
  const userId = String(data.user_id || '').trim();
  const member = data.member as { user?: { username?: string; global_name?: string; bot?: boolean } } | undefined;
  if (!guildId || !userId || member?.user?.bot) {
    return { deletedChannelIds: [] };
  }

  const nextChannelId = data.channel_id ? String(data.channel_id).trim() : '';
  const stateKey = `${guildId}:${userId}`;
  const prevChannelId = userCurrentVoiceChannel.get(stateKey) || '';
  const gMap = getGuildVoiceMap(guildId);

  if (prevChannelId && prevChannelId !== nextChannelId) {
    const prevSet = gMap.get(prevChannelId);
    if (prevSet) {
      prevSet.delete(userId);
      if (prevSet.size === 0) gMap.delete(prevChannelId);
    }
  }
  if (nextChannelId) {
    let nextSet = gMap.get(nextChannelId);
    if (!nextSet) {
      nextSet = new Set<string>();
      gMap.set(nextChannelId, nextSet);
    }
    nextSet.add(userId);
    userCurrentVoiceChannel.set(stateKey, nextChannelId);
  } else {
    userCurrentVoiceChannel.delete(stateKey);
  }

  const cfg = discordGuildStore.getGuildConfig(guildId);
  const deletedChannelIds: string[] = [];
  let createdChannelId: string | undefined;

  // Limpiar sala temporal previa si quedó vacía
  if (
    prevChannelId &&
    prevChannelId !== nextChannelId &&
    cfg.tempVoice?.activeChannels?.[prevChannelId] &&
    (!gMap.get(prevChannelId) || gMap.get(prevChannelId)!.size === 0)
  ) {
    try {
      await DiscordExecutor.apiRequest(
        params.token,
        `/channels/${prevChannelId}`,
        { method: 'DELETE', reason: 'Sala de voz temporal vacía' },
        params.fetchOverride
      );
      deletedChannelIds.push(prevChannelId);
    } catch {}
    const nextActive = { ...(cfg.tempVoice.activeChannels || {}) };
    delete nextActive[prevChannelId];
    discordGuildStore.updateGuildConfig(guildId, {
      tempVoice: {
        ...cfg.tempVoice,
        activeChannels: nextActive
      }
    });
  }

  // Crear nueva sala si entró en el canal disparador
  const latestCfg = discordGuildStore.getGuildConfig(guildId);
  if (
    nextChannelId &&
    nextChannelId !== prevChannelId &&
    latestCfg.tempVoice?.enabled &&
    latestCfg.tempVoice?.creatorChannelId &&
    nextChannelId === latestCfg.tempVoice.creatorChannelId
  ) {
    const username =
      member?.user?.global_name || member?.user?.username || `Jugador_${userId.slice(-4)}`;
    const roomName = (latestCfg.tempVoice.nameTemplate || '🎧 Sala de {username}')
      .replace(/\{username\}/gi, username)
      .slice(0, 95);
    const ownerPerms = (
      BigInt(MANAGE_CHANNELS_BIT) |
      BigInt(MOVE_MEMBERS_BIT) |
      BigInt(CONNECT_BIT)
    ).toString();

    const created = (await DiscordExecutor.apiRequest(
      params.token,
      `/guilds/${guildId}/channels`,
      {
        method: 'POST',
        body: {
          name: roomName,
          type: 2, // GUILD_VOICE
          ...(latestCfg.tempVoice.categoryId ? { parent_id: latestCfg.tempVoice.categoryId } : {}),
          ...(latestCfg.tempVoice.defaultUserLimit > 0
            ? { user_limit: Math.min(latestCfg.tempVoice.defaultUserLimit, 99) }
            : {}),
          permission_overwrites: [{ id: userId, type: 1, allow: ownerPerms }]
        },
        reason: `Sala temporal creada para ${username}`
      },
      params.fetchOverride
    )) as { id: string; name?: string };

    createdChannelId = String(created.id);
    // Registrar movimiento en mapa local antes/junto con la API para que el siguiente evento sea consistente
    const cSet = new Set<string>([userId]);
    gMap.get(nextChannelId)?.delete(userId);
    gMap.set(createdChannelId, cSet);
    userCurrentVoiceChannel.set(stateKey, createdChannelId);

    const nextActive = {
      ...(latestCfg.tempVoice.activeChannels || {}),
      [createdChannelId]: {
        ownerId: userId,
        createdAt: new Date().toISOString(),
        name: roomName,
        locked: false
      }
    };
    discordGuildStore.updateGuildConfig(guildId, {
      tempVoice: {
        ...latestCfg.tempVoice,
        activeChannels: nextActive
      }
    });

    try {
      await DiscordExecutor.apiRequest(
        params.token,
        `/guilds/${guildId}/members/${userId}`,
        { method: 'PATCH', body: { channel_id: createdChannelId } },
        params.fetchOverride
      );
    } catch {}

    try {
      await DiscordExecutor.apiRequest(
        params.token,
        `/channels/${createdChannelId}/messages`,
        {
          method: 'POST',
          body: buildTempVoiceControlPayload(userId, roomName, false)
        },
        params.fetchOverride
      );
    } catch {}
  }

  return { createdChannelId, deletedChannelIds };
}

// ---------------------------------------------------------------------------
// 3. PANELES AUTO-ROL Y VERIFICACIÓN POR BOTONES
// ---------------------------------------------------------------------------

export function buildRolePanelMessagePayload(panel: IDiscordRolePanel): {
  embeds: unknown[];
  components: unknown[];
} {
  const items = (panel.items || []).slice(0, 10);
  const modeHint =
    panel.mode === 'verify'
      ? 'Pulsa el botón para aceptar las normas y desbloquear los canales del servidor.'
      : panel.mode === 'single'
        ? 'Elige una opción (cambiará tu rol anterior de este panel automáticamente).'
        : 'Pulsa los botones para añadir o quitar cada rol cuando quieras.';

  const rows: Array<{ type: number; components: unknown[] }> = [];
  for (let i = 0; i < items.length; i += 5) {
    const slice = items.slice(i, i + 5);
    rows.push({
      type: 1,
      components: slice.map((item: IDiscordRolePanelItem) => ({
        type: 2,
        style: item.style || (panel.mode === 'verify' ? 3 : 1),
        label: `${item.emoji ? `${item.emoji} ` : ''}${item.label}`.slice(0, 80),
        custom_id: `alpha_role_btn:${panel.id}:${item.roleId}`
      }))
    });
  }

  return {
    embeds: [
      {
        title: panel.title,
        description: `${panel.description ? `${panel.description}\n\n` : ''}${modeHint}`,
        color: panel.mode === 'verify' ? 0x10b981 : 0x6366f1,
        fields: [
          {
            name: panel.mode === 'verify' ? 'Verificación' : 'Roles disponibles',
            value: items.map((it) => `• ${it.emoji ? `${it.emoji} ` : ''}<@&${it.roleId}> — **${it.label}**`).join('\n') || 'Sin roles',
            inline: false
          }
        ],
        footer: { text: 'Alpha Role Panels · Automático al instante' }
      }
    ],
    components: rows
  };
}

export async function handleRolePanelButtonClick(params: {
  token: string;
  guildId: string;
  userId: string;
  currentMemberRoleIds: string[];
  panelId: string;
  roleId: string;
  fetchOverride?: DiscordFetchProvider;
}): Promise<string> {
  const cfg = discordGuildStore.getGuildConfig(params.guildId);
  const panel = (cfg.rolePanels || []).find((p) => p.id === params.panelId);
  const hasRole = (params.currentMemberRoleIds || []).includes(params.roleId);

  if (panel?.mode === 'verify') {
    if (hasRole) {
      return `✅ Ya estás verificado/a con el rol <@&${params.roleId}>.`;
    }
    await DiscordExecutor.assignMemberRole(
      params.token,
      params.guildId,
      params.userId,
      params.roleId,
      'Verificación por botón en Discord',
      params.fetchOverride
    );
    return `✅ ¡Verificación completada! Se te ha asignado el rol <@&${params.roleId}>.`;
  }

  if (panel?.mode === 'single') {
    const siblingRoleIds = panel.items
      .map((i) => i.roleId)
      .filter((rid) => rid !== params.roleId && params.currentMemberRoleIds.includes(rid));
    for (const oldRoleId of siblingRoleIds) {
      try {
        await DiscordExecutor.apiRequest(
          params.token,
          `/guilds/${params.guildId}/members/${params.userId}/roles/${oldRoleId}`,
          { method: 'DELETE', reason: 'Cambio de rol exclusivo en panel' },
          params.fetchOverride
        );
      } catch {}
    }
    if (!hasRole) {
      await DiscordExecutor.assignMemberRole(
        params.token,
        params.guildId,
        params.userId,
        params.roleId,
        'Selección de rol en panel Discord',
        params.fetchOverride
      );
      return `🎖️ Rol actualizado: ahora tienes <@&${params.roleId}>.`;
    }
    return `🎖️ Ya tenías activo el rol <@&${params.roleId}>.`;
  }

  // Modo toggle por defecto
  if (hasRole) {
    await DiscordExecutor.apiRequest(
      params.token,
      `/guilds/${params.guildId}/members/${params.userId}/roles/${params.roleId}`,
      { method: 'DELETE', reason: 'Rol retirado por botón en panel' },
      params.fetchOverride
    );
    return `➖ Rol <@&${params.roleId}> retirado.`;
  }

  await DiscordExecutor.assignMemberRole(
    params.token,
    params.guildId,
    params.userId,
    params.roleId,
    'Rol asignado por botón en panel',
    params.fetchOverride
  );
  return `➕ Rol <@&${params.roleId}> añadido.`;
}

// ---------------------------------------------------------------------------
// 4. BASE DE CONOCIMIENTO / FAQ VIVO DEL SERVIDOR
// ---------------------------------------------------------------------------

const FAQ_STOPWORDS = new Set<string>([
  'de', 'del', 'la', 'el', 'los', 'las', 'un', 'una', 'unos', 'unas', 'en', 'y', 'o', 'a', 'al',
  'que', 'como', 'cual', 'cuales', 'donde', 'cuando', 'cuanto', 'cuanta', 'cuantos', 'cuantas',
  'quien', 'quienes', 'por', 'para', 'con', 'sin', 'sobre', 'se', 'me', 'te', 'nos', 'os', 'le', 'les',
  'es', 'son', 'hay', 'ser', 'estar', 'esta', 'estan', 'tener', 'tengo', 'tiene', 'tienen',
  'poder', 'puedo', 'puede', 'podemos', 'pueden', 'alguien', 'algun', 'alguna', 'sabe', 'saben', 'sabes',
  'hola', 'buenas', 'buenos', 'dias', 'tardes', 'noches', 'porfa', 'favor', 'gracias', 'oye', 'hey',
  'the', 'and', 'for', 'are', 'with', 'this', 'that', 'can', 'how', 'many', 'much', 'what', 'when', 'where',
  'servidor', 'server', 'juego', 'alpha', 'bot'
]);

const FAQ_QUESTION_INTENT_RE =
  /[?¿]|\b(?:cuant[oa]s?|com[oa]|cual(?:es)?|donde|cuando|quien(?:es)?|que\s+(?:es|son|hay|tal|pasa|hacemos)|se\s+puede[n]?|podemos|puedo|pueden|limite|maximo|minimo|permitid[oa]s?|prohibid[oa]s?|reglas?|normas?|alguien\s+sabe|sab[ei]s|funciona|horario|hay\s+que|how\s+many|what\s+is|can\s+we|rules?)\b/i;

function normalizeFaqText(raw: string): string {
  return String(raw || '')
    .replace(/https?:\/\/[^\s]+/gi, ' ')
    .replace(/<[@#][!&]?\d{15,22}>/g, ' ')
    .replace(/<a?:[a-zA-Z0-9_]{1,64}:\d{15,22}>/g, ' ')
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[^a-z0-9\s]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

function stemFaqToken(t: string): string {
  if (t.length <= 3) return t;
  if (t.length >= 6 && t.endsWith('es') && !t.endsWith('tes') && !t.endsWith('ses')) {
    return t.slice(0, -2);
  }
  if (t.length >= 5 && t.endsWith('s') && !t.endsWith('ss')) {
    return t.slice(0, -1);
  }
  return t;
}

function tokenizeFaqContent(raw: string): string[] {
  const norm = normalizeFaqText(raw);
  if (!norm) return [];
  const rawWords = norm.split(/\s+/).filter(Boolean);
  const filtered = rawWords
    .filter((w) => w.length >= 2 && !FAQ_STOPWORDS.has(w))
    .map(stemFaqToken);
  return Array.from(new Set(filtered));
}

export function canTriggerFaqAutoReply(
  guildId: string,
  channelId: string,
  entryId: string,
  cooldownMs = 20000,
  nowMs = Date.now()
): boolean {
  const key = `${guildId}:${channelId}:${entryId}`;
  const last = faqAutoReplyCooldowns.get(key) || 0;
  return nowMs - last >= cooldownMs;
}

export function markFaqAutoReplyTriggered(
  guildId: string,
  channelId: string,
  entryId: string,
  nowMs = Date.now()
): void {
  const key = `${guildId}:${channelId}:${entryId}`;
  faqAutoReplyCooldowns.set(key, nowMs);
  if (faqAutoReplyCooldowns.size > 500) {
    const oldest = faqAutoReplyCooldowns.keys().next().value;
    if (oldest) faqAutoReplyCooldowns.delete(oldest);
  }
}

/**
 * Busca una coincidencia precisa en la FAQ para responder automáticamente en chat abierto sin falsos positivos.
 */
export function findDirectFaqAutoReplyMatch(
  cfg: IDiscordGuildConfig,
  rawMessage: string
): IDiscordFaqEntry | null {
  if (!cfg.knowledgeFaq?.enabled || cfg.knowledgeFaq.autoReplyInChat === false) {
    return null;
  }
  const entries = Array.isArray(cfg.knowledgeFaq.entries) ? cfg.knowledgeFaq.entries : [];
  if (entries.length === 0) return null;

  const raw = String(rawMessage || '').trim();
  if (!raw || /^(?:!|\/)/i.test(raw)) return null;

  const normMsg = normalizeFaqText(raw);
  if (!normMsg || normMsg.length < 3) return null;

  const isQuestionIntent = FAQ_QUESTION_INTENT_RE.test(raw) || FAQ_QUESTION_INTENT_RE.test(normMsg);
  const msgTokens = new Set<string>(tokenizeFaqContent(raw));

  let bestEntry: IDiscordFaqEntry | null = null;
  let bestScore = 0;

  for (const entry of entries) {
    if (!entry?.topic || !entry?.answer) continue;
    let score = 0;
    let strongPhraseHit = false;
    let matchedCoreTokens = 0;

    const coreKeywords = Array.isArray(entry.keywords) ? entry.keywords : [];
    for (const rawKw of coreKeywords) {
      const normKw = normalizeFaqText(rawKw);
      if (!normKw || normKw.length < 3) continue;
      const kwWords = normKw.split(/\s+/).filter(Boolean);
      const stemmedKwTokens = tokenizeFaqContent(rawKw);

      if (kwWords.length >= 2) {
        if (` ${normMsg} `.includes(` ${normKw} `)) {
          score += 12;
          strongPhraseHit = true;
        } else if (
          stemmedKwTokens.length >= 2 &&
          stemmedKwTokens.every((t) => msgTokens.has(t))
        ) {
          score += 9;
          strongPhraseHit = true;
        }
      } else {
        const stemKw = stemFaqToken(normKw);
        if (!FAQ_STOPWORDS.has(normKw) && (msgTokens.has(stemKw) || ` ${normMsg} `.includes(` ${normKw} `))) {
          score += 5;
          matchedCoreTokens += 1;
        }
      }
    }

    const topicTokens = tokenizeFaqContent(entry.topic);
    let matchedTopic = 0;
    for (const tt of topicTokens) {
      if (msgTokens.has(tt)) {
        matchedTopic += 1;
        matchedCoreTokens += 1;
      }
    }
    if (matchedTopic > 0) {
      score += matchedTopic * 4;
      if (topicTokens.length >= 2 && matchedTopic === topicTokens.length) {
        strongPhraseHit = true;
        score += 4;
      }
    }

    const eligible = strongPhraseHit || (isQuestionIntent && matchedCoreTokens >= 1 && score >= 4);
    if (eligible && score > bestScore) {
      bestScore = score;
      bestEntry = entry;
    }
  }

  return bestEntry;
}

export function searchGuildFaqEntries(
  cfg: IDiscordGuildConfig,
  query: string,
  limit = 4
): IDiscordFaqEntry[] {
  if (!cfg.knowledgeFaq?.enabled || !Array.isArray(cfg.knowledgeFaq.entries)) {
    return [];
  }
  const tokens = tokenizeFaqContent(query);

  if (tokens.length === 0) {
    return cfg.knowledgeFaq.entries.slice(0, limit);
  }

  const scored = cfg.knowledgeFaq.entries
    .map((entry) => {
      const hayTokens = new Set<string>(
        tokenizeFaqContent(`${entry.topic} ${entry.keywords.join(' ')} ${entry.answer}`)
      );
      const normHay = normalizeFaqText(`${entry.topic} ${entry.keywords.join(' ')} ${entry.answer}`);
      let score = 0;
      for (const t of tokens) {
        if (hayTokens.has(t) || normHay.includes(t)) score += 1;
      }
      return { entry, score };
    })
    .filter((x) => x.score > 0)
    .sort((a, b) => b.score - a.score);

  if (scored.length === 0) {
    return cfg.knowledgeFaq.entries.slice(0, Math.min(limit, 3));
  }
  return scored.slice(0, limit).map((x) => x.entry);
}

export function buildGuildFaqPromptContext(cfg: IDiscordGuildConfig, query: string): string {
  const matches = searchGuildFaqEntries(cfg, query, 5);
  if (matches.length === 0) return '';
  return (
    '\n\n=== BASE DE CONOCIMIENTO / FAQ DEL SERVIDOR (Úsala para responder preguntas con exactitud) ===\n' +
    matches.map((m) => `- [${m.topic}]: ${m.answer}`).join('\n')
  );
}

export async function importFaqFromDiscordChannel(params: {
  token: string;
  guildId: string;
  channelId: string;
  fetchOverride?: DiscordFetchProvider;
}): Promise<{ importedCount: number }> {
  const msgs = (await DiscordExecutor.apiRequest(
    params.token,
    `/channels/${params.channelId}/messages?limit=25`,
    { method: 'GET' },
    params.fetchOverride
  )) as Array<{ id: string; content?: string; embeds?: Array<{ title?: string; description?: string }> }>;

  if (!Array.isArray(msgs) || msgs.length === 0) {
    return { importedCount: 0 };
  }

  const cfg = discordGuildStore.getGuildConfig(params.guildId);
  const existing = [...(cfg.knowledgeFaq?.entries || [])];
  let importedCount = 0;

  for (const m of msgs.reverse()) {
    const rawText = [
      m.content || '',
      ...(m.embeds || []).map((e) => `${e.title || ''}: ${e.description || ''}`)
    ]
      .join('\n')
      .trim();
    if (!rawText || rawText.length < 12) continue;

    const firstLine = rawText.split('\n')[0].replace(/[*#`]/g, '').trim().slice(0, 60);
    const topic = firstLine || `Regla/Info ${importedCount + 1}`;
    const entryId = `rules_${m.id}`;
    const keywords = topic
      .toLowerCase()
      .split(/\s+/)
      .filter((w) => w.length >= 3)
      .slice(0, 8);

    const newEntry: IDiscordFaqEntry = {
      id: entryId,
      topic,
      keywords,
      answer: rawText.slice(0, 800),
      updatedAt: new Date().toISOString()
    };

    const idx = existing.findIndex((e) => e.id === entryId);
    if (idx >= 0) existing[idx] = newEntry;
    else existing.push(newEntry);
    importedCount++;
  }

  discordGuildStore.updateGuildConfig(params.guildId, {
    knowledgeFaq: {
      ...cfg.knowledgeFaq,
      enabled: true,
      rulesChannelId: params.channelId,
      entries: existing
    }
  });

  return { importedCount };
}

// ---------------------------------------------------------------------------
// 5. EVENTOS PROGRAMADOS EN DISCORD
// ---------------------------------------------------------------------------

export async function createDiscordScheduledEvent(params: {
  token: string;
  guildId: string;
  name: string;
  description?: string;
  startIso: string;
  durationMinutes?: number;
  voiceChannelId?: string;
  locationLabel?: string;
  coverImageDataUri?: string;
  fetchOverride?: DiscordFetchProvider;
}): Promise<{ id: string; name: string; startIso: string }> {
  const startMs = Date.parse(params.startIso);
  if (!Number.isFinite(startMs)) {
    throw new Error('Fecha de inicio inválida. Usa formato ISO o YYYY-MM-DD HH:mm.');
  }
  const durationMs = Math.min(Math.max(Number(params.durationMinutes || 90), 15), 1440) * 60 * 1000;
  const scheduledStart = new Date(Math.max(startMs, Date.now() + 60_000)).toISOString();
  const scheduledEnd = new Date(Math.max(startMs, Date.now() + 60_000) + durationMs).toISOString();

  const isVoice = Boolean(params.voiceChannelId && String(params.voiceChannelId).trim());
  const payload: Record<string, unknown> = {
    name: String(params.name || 'Evento Alpha').trim().slice(0, 100),
    privacy_level: 2, // GUILD_ONLY
    scheduled_start_time: scheduledStart,
    scheduled_end_time: scheduledEnd,
    description: params.description ? String(params.description).trim().slice(0, 1000) : undefined,
    entity_type: isVoice ? 2 : 3,
    ...(isVoice
      ? { channel_id: String(params.voiceChannelId).trim() }
      : { entity_metadata: { location: String(params.locationLabel || 'Discord / Servidor Oficial').slice(0, 100) } }),
    ...(params.coverImageDataUri ? { image: params.coverImageDataUri } : {})
  };

  const created = (await DiscordExecutor.apiRequest(
    params.token,
    `/guilds/${params.guildId}/scheduled-events`,
    { method: 'POST', body: payload },
    params.fetchOverride
  )) as { id: string; name: string };

  return {
    id: String(created.id),
    name: created.name || String(payload.name),
    startIso: scheduledStart
  };
}
