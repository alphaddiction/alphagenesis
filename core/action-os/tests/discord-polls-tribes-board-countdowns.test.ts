import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { discordGuildStore } from '../discord/discord-guild-store';
import {
  buildSlashCommandDefinitions,
  DiscordGatewayBotService,
  DiscordGatewaySocketLike
} from '../discord/discord-gateway-bot';
import {
  assignMembersToTribe,
  closeOrCancelPollNow,
  createGuildTribe,
  createLiveCountdown,
  createScheduledPoll,
  disbandGuildTribe,
  handleBoardButtonClick,
  handlePollVoteClick,
  handleTribeInviteResponse,
  inviteMemberToTribe,
  leaveOrKickFromTribe,
  parseFlexibleScheduleDate,
  publishStructuredBoardPost,
  removeMembersFromTribe,
  sendGuildTribePanel,
  tickGuildCountdowns,
  tickGuildPolls
} from '../discord/discord-advanced-features';

interface RecordedApiCall {
  method: string;
  url: string;
  body: any;
}

function jsonRes(status: number, body: unknown): Response {
  if (status === 204) {
    return new Response(null, { status: 204 });
  }
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json' }
  });
}

async function runTests(): Promise<void> {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'alpha-discord-adv-'));
  discordGuildStore.setStorePathForTests(path.join(tmpDir, 'guild-settings.json'));

  const apiCalls: RecordedApiCall[] = [];
  const memberRoles = new Map<string, Set<string>>();
  let idCounter = 1000;

  const nextId = () => {
    idCounter += 1;
    return `77000000000000${idCounter}`;
  };

  const ensureMemberRoles = (uid: string) => {
    if (!memberRoles.has(uid)) memberRoles.set(uid, new Set());
    return memberRoles.get(uid)!;
  };

  const ROLE_ISLAND = '800000000000000001';
  const ROLE_RAGNAROK = '800000000000000002';
  const ROLE_VOTER_SHARED = '800000000000000003';
  const ROLE_QUICK = '800000000000000004';

  const mockFetch = async (input: RequestInfo | URL, init?: RequestInit): Promise<Response> => {
    const url = typeof input === 'string' ? input : input.toString();
    const method = (init?.method || 'GET').toUpperCase();
    let parsedBody: any = undefined;
    if (typeof init?.body === 'string') {
      try {
        parsedBody = JSON.parse(init.body);
      } catch {
        parsedBody = init.body;
      }
    } else if (init?.body) {
      parsedBody = '<multipart_binary>';
    }
    apiCalls.push({ method, url, body: parsedBody });

    const roleAssignMatch = /\/guilds\/[^/]+\/members\/([^/]+)\/roles\/([^/?]+)/.exec(url);
    if (roleAssignMatch) {
      const [, uid, rid] = roleAssignMatch;
      if (method === 'PUT') ensureMemberRoles(uid).add(rid);
      if (method === 'DELETE') ensureMemberRoles(uid).delete(rid);
      return jsonRes(204, null);
    }

    if (method === 'GET' && /\/guilds\/[^/]+\/roles$/.test(url)) {
      return jsonRes(200, [
        { id: '800000000000000099', name: '--- TRIBUS ---', color: 0, position: 5 },
        { id: ROLE_ISLAND, name: 'Isla', color: 0, position: 1 },
        { id: ROLE_RAGNAROK, name: 'Ragnarok', color: 0, position: 1 },
        { id: ROLE_VOTER_SHARED, name: 'Votante', color: 0, position: 1 },
        { id: ROLE_QUICK, name: 'Encuesta Rapida', color: 0, position: 1 }
      ]);
    }

    if (method === 'GET' && /\/guilds\/[^/]+\/members\/search\?/.test(url)) {
      const q = new URL(url).searchParams.get('query')?.toLowerCase() || '';
      const directory = [
        { user: { id: '300000000000000024', username: 'carlos_ark', global_name: 'Carlos', bot: false }, roles: [] },
        { user: { id: '300000000000000025', username: 'maria_tek', global_name: 'Maria', bot: false }, roles: [] }
      ];
      return jsonRes(
        200,
        directory.filter(
          (m) =>
            m.user.username.toLowerCase().includes(q) ||
            (m.user.global_name || '').toLowerCase().includes(q)
        )
      );
    }

    if (method === 'PATCH' && /\/guilds\/[^/]+\/roles$/.test(url)) {
      const updates = Array.isArray(parsedBody) ? parsedBody : [];
      return jsonRes(
        200,
        updates.map((u: { id: string; position: number }) => ({ id: u.id, position: u.position }))
      );
    }

    if (method === 'POST' && /\/guilds\/[^/]+\/roles$/.test(url)) {
      return jsonRes(200, { id: nextId(), name: parsedBody?.name, permissions: parsedBody?.permissions, position: 1 });
    }
    if (method === 'DELETE' && /\/guilds\/[^/]+\/roles\/[^/]+$/.test(url)) {
      return jsonRes(204, null);
    }
    if (method === 'POST' && /\/guilds\/[^/]+\/channels$/.test(url)) {
      return jsonRes(200, { id: nextId(), name: parsedBody?.name });
    }
    if (method === 'PATCH' && /\/channels\/[^/]+$/.test(url)) {
      return jsonRes(200, { id: '555555555555555555', name: parsedBody?.name });
    }
    if (method === 'DELETE' && /\/channels\/[^/]+$/.test(url)) {
      return jsonRes(200, { deleted: true });
    }
    if (method === 'POST' && /\/channels\/[^/]+\/messages$/.test(url)) {
      return jsonRes(200, { id: nextId() });
    }
    if (method === 'PATCH' && /\/channels\/[^/]+\/messages\/[^/]+$/.test(url)) {
      return jsonRes(200, { id: '999999999999999999' });
    }
    if (method === 'POST' && /\/interactions\/[^/]+\/[^/]+\/callback$/.test(url)) {
      return jsonRes(204, null);
    }

    return jsonRes(200, { ok: true });
  };

  try {
    const guildId = '111111111111111111';
    const chId = '222222222222222222';
    const adminId = '300000000000000001';
    const player1 = '300000000000000011';
    const player2 = '300000000000000012';
    const leader1 = '300000000000000021';
    const member2 = '300000000000000022';
    const member3 = '300000000000000023';
    const intruder9 = '300000000000000099';
    const trader1 = '300000000000000031';
    const buyer1 = '300000000000000032';
    const botId = '400000000000000001';
    const token = 'test-bot-token';
    const baseNow = Date.UTC(2026, 11, 26, 16, 0, 0);

    // -----------------------------------------------------------------------
    // 1. Parseo flexible de fechas/duraciones
    // -----------------------------------------------------------------------
    assert.strictEqual(parseFlexibleScheduleDate('ahora', { nowMs: baseNow }).getTime(), baseNow);
    assert.strictEqual(parseFlexibleScheduleDate('30m', { nowMs: baseNow }).getTime(), baseNow + 30 * 60_000);
    assert.strictEqual(parseFlexibleScheduleDate('2h', { nowMs: baseNow }).getTime(), baseNow + 2 * 3_600_000);

    // -----------------------------------------------------------------------
    // 2. Encuestas programadas + botones + rol temporal (por nombre y ID) + retirada al cierre
    // -----------------------------------------------------------------------
    const createdPoll = await createScheduledPoll({
      token,
      guildId,
      channelId: chId,
      createdByUserId: adminId,
      title: '¿Qué mapa abrimos el finde?',
      options: [
        { label: 'The Island', tempRoleId: ROLE_ISLAND },
        { label: 'Ragnarok', tempRoleId: 'Ragnarok' } // Prueba resolución automática por nombre
      ],
      startAt: '10m',
      endAt: '40m',
      sharedTempRoleId: 'Votante', // Prueba resolución automática por nombre
      nowMs: baseNow,
      fetchOverride: mockFetch
    });

    assert.strictEqual(createdPoll.publishedImmediately, false);
    assert.strictEqual(createdPoll.poll.status, 'scheduled');
    assert.strictEqual(createdPoll.poll.sharedTempRoleId, ROLE_VOTER_SHARED);
    assert.strictEqual(createdPoll.poll.options[1].tempRoleId, ROLE_RAGNAROK);

    // Intento de voto antes de la hora programada -> rechazado
    const earlyVoteMsg = await handlePollVoteClick({
      token,
      guildId,
      userId: player1,
      pollId: createdPoll.poll.id,
      optionIndex: 0,
      nowMs: baseNow + 2 * 60_000,
      fetchOverride: mockFetch
    });
    assert.ok(earlyVoteMsg.includes('todavía no ha empezado'));

    // Avanzamos +11 min -> el scheduler publica la encuesta automáticamente
    const startTick = await tickGuildPolls({
      token,
      guildId,
      nowMs: baseNow + 11 * 60_000,
      fetchOverride: mockFetch
    });
    assert.strictEqual(startTick.started, 1);

    // Jugador 1 vota Opción 0 (The Island) -> recibe ROLE_VOTER_SHARED + ROLE_ISLAND sin avisos
    const v1 = await handlePollVoteClick({
      token,
      guildId,
      userId: player1,
      pollId: createdPoll.poll.id,
      optionIndex: 0,
      nowMs: baseNow + 12 * 60_000,
      fetchOverride: mockFetch
    });
    assert.ok(v1.includes('Voto guardado'));
    assert.ok(!v1.includes('⚠️'));
    assert.ok(ensureMemberRoles(player1).has(ROLE_VOTER_SHARED));
    assert.ok(ensureMemberRoles(player1).has(ROLE_ISLAND));

    // Jugador 1 cambia voto a Opción 1 (Ragnarok) -> quita ROLE_ISLAND, asigna ROLE_RAGNAROK y mantiene shared
    await handlePollVoteClick({
      token,
      guildId,
      userId: player1,
      pollId: createdPoll.poll.id,
      optionIndex: 1,
      nowMs: baseNow + 15 * 60_000,
      fetchOverride: mockFetch
    });
    assert.strictEqual(ensureMemberRoles(player1).has(ROLE_ISLAND), false);
    assert.strictEqual(ensureMemberRoles(player1).has(ROLE_RAGNAROK), true);
    assert.strictEqual(ensureMemberRoles(player1).has(ROLE_VOTER_SHARED), true);

    // Avanzamos tras el fin (baseNow + 55m) -> cierra encuesta, desactiva botones y quita TODOS los roles temporales
    const endTick = await tickGuildPolls({
      token,
      guildId,
      nowMs: baseNow + 55 * 60_000,
      fetchOverride: mockFetch
    });
    assert.strictEqual(endTick.closed, 1);
    assert.strictEqual(endTick.removedRoles, 2);
    assert.strictEqual(ensureMemberRoles(player1).has(ROLE_RAGNAROK), false);
    assert.strictEqual(ensureMemberRoles(player1).has(ROLE_VOTER_SHARED), false);

    const closedPollState = discordGuildStore.getGuildConfig(guildId).polls.find((p) => p.id === createdPoll.poll.id)!;
    assert.strictEqual(closedPollState.status, 'closed');
    assert.strictEqual(closedPollState.cleanupCompleted, true);
    assert.ok(
      closedPollState.id &&
        discordGuildStore
          .getGuildConfig(guildId)
          .temporaryRoles.filter((tr) => tr.sourceId === closedPollState.id)
          .every((tr) => Boolean(tr.removedAtIso))
    );
    const lastPatchPoll = apiCalls.filter((c) => c.method === 'PATCH' && c.url.includes('/messages/')).pop();
    assert.strictEqual(lastPatchPoll?.body?.components?.[0]?.components?.[0]?.disabled, true);

    // Cierre manual inmediato con limpieza
    const immPoll = await createScheduledPoll({
      token,
      guildId,
      channelId: chId,
      createdByUserId: adminId,
      title: 'Encuesta rápida',
      options: [{ label: 'Sí' }, { label: 'No' }],
      sharedTempRoleId: ROLE_QUICK,
      nowMs: baseNow,
      fetchOverride: mockFetch
    });
    await handlePollVoteClick({
      token,
      guildId,
      userId: player2,
      pollId: immPoll.poll.id,
      optionIndex: 0,
      nowMs: baseNow + 5000,
      fetchOverride: mockFetch
    });
    assert.strictEqual(ensureMemberRoles(player2).has(ROLE_QUICK), true);
    const closedManual = await closeOrCancelPollNow({
      token,
      guildId,
      pollId: immPoll.poll.id,
      nowMs: baseNow + 10000,
      fetchOverride: mockFetch
    });
    assert.strictEqual(closedManual.removedRoles, 1);
    assert.strictEqual(ensureMemberRoles(player2).has(ROLE_QUICK), false);

    // -----------------------------------------------------------------------
    // 3a. Tribus por defecto: Rol estético abajo en la cadena + asignación directa a lista (sin canales)
    // -----------------------------------------------------------------------
    const defaultCfg = discordGuildStore.getGuildConfig(guildId);
    assert.strictEqual(defaultCfg.tribes.allowTextChannel, false);
    assert.strictEqual(defaultCfg.tribes.allowVoiceChannel, false);

    const callsBeforeCosmetic = apiCalls.length;
    const cosmeticTribe = await createGuildTribe({
      token,
      guildId,
      botId,
      founderUserId: adminId,
      name: 'Los Raptores',
      memberList: `<@${member2}>, carlos_ark y ${member3}`,
      isAuthorizedAdmin: true,
      fetchOverride: mockFetch
    });
    const carlosId = '300000000000000024';
    const mariaId = '300000000000000025';

    assert.ok(cosmeticTribe.roleId);
    assert.strictEqual(cosmeticTribe.cosmeticOnly, true);
    assert.strictEqual(cosmeticTribe.textChannelId, undefined);
    assert.strictEqual(cosmeticTribe.voiceChannelId, undefined);
    assert.strictEqual(cosmeticTribe.rolePosition, 1);
    assert.strictEqual(ensureMemberRoles(adminId).has(cosmeticTribe.roleId!), false);
    assert.ok(ensureMemberRoles(member2).has(cosmeticTribe.roleId!));
    assert.ok(ensureMemberRoles(carlosId).has(cosmeticTribe.roleId!));
    assert.ok(ensureMemberRoles(member3).has(cosmeticTribe.roleId!));

    const cosmeticCalls = apiCalls.slice(callsBeforeCosmetic);
    const createdRoleCall = cosmeticCalls.find((c) => c.method === 'POST' && /\/guilds\/[^/]+\/roles$/.test(c.url));
    assert.ok(createdRoleCall);
    assert.strictEqual(createdRoleCall!.body?.permissions, '0');
    assert.strictEqual(createdRoleCall!.body?.hoist, false);
    const reorderCall = cosmeticCalls.find((c) => c.method === 'PATCH' && /\/guilds\/[^/]+\/roles$/.test(c.url));
    assert.ok(reorderCall);
    assert.deepStrictEqual(reorderCall!.body, [{ id: cosmeticTribe.roleId, position: 1 }]);
    assert.strictEqual(
      cosmeticCalls.some((c) => c.method === 'POST' && /\/guilds\/[^/]+\/channels$/.test(c.url)),
      false
    );

    const removedRes = await removeMembersFromTribe({
      token,
      guildId,
      actorUserId: adminId,
      tribeName: 'Los Raptores',
      memberList: member3,
      isAuthorizedAdmin: true,
      fetchOverride: mockFetch
    });
    assert.strictEqual(ensureMemberRoles(member3).has(cosmeticTribe.roleId!), false);
    assert.deepStrictEqual(removedRes.removedUserIds, [member3]);

    const addedAutoTribe = await assignMembersToTribe({
      token,
      guildId,
      botId,
      actorUserId: adminId,
      tribeName: 'Guardianes Pantano',
      memberList: 'maria_tek',
      createIfMissing: true,
      bottomAnchorRoleId: '--- TRIBUS ---',
      isAuthorizedAdmin: true,
      fetchOverride: mockFetch
    });
    assert.strictEqual(addedAutoTribe.rolePosition, 4);
    assert.ok(ensureMemberRoles(mariaId).has(addedAutoTribe.tribe.roleId!));

    const cosmeticDisband = await disbandGuildTribe({
      token,
      guildId,
      actorUserId: adminId,
      isAuthorizedAdmin: true,
      tribeId: cosmeticTribe.id,
      fetchOverride: mockFetch
    });
    assert.ok(cosmeticDisband.includes('rol estético eliminado'));

    await disbandGuildTribe({
      token,
      guildId,
      actorUserId: adminId,
      isAuthorizedAdmin: true,
      tribeId: addedAutoTribe.tribe.id,
      fetchOverride: mockFetch
    });

    // -----------------------------------------------------------------------
    // 3b. Registro automático de Tribus con canales privados opcionales (opt-in)
    // -----------------------------------------------------------------------
    discordGuildStore.updateGuildConfig(guildId, {
      tribes: { enabled: true, maxMembers: 2, allowTextChannel: true, allowVoiceChannel: true, entries: [] }
    });
    const tribe = await createGuildTribe({
      token,
      guildId,
      botId,
      founderUserId: leader1,
      name: 'Apex Dinos',
      fetchOverride: mockFetch
    });
    assert.ok(tribe.roleId);
    assert.ok(tribe.textChannelId);
    assert.ok(tribe.voiceChannelId);
    assert.ok(ensureMemberRoles(leader1).has(tribe.roleId!));

    await inviteMemberToTribe({
      token,
      guildId,
      channelId: chId,
      inviterUserId: leader1,
      targetUserId: member2,
      isAuthorizedAdmin: false,
      fetchOverride: mockFetch
    });

    const hijackedInv = await handleTribeInviteResponse({
      token,
      guildId,
      clickerUserId: intruder9,
      action: 'accept',
      tribeId: tribe.id,
      targetUserId: member2,
      fetchOverride: mockFetch
    });
    assert.ok(hijackedInv.includes('Solo el jugador invitado'));

    const joinedMsg = await handleTribeInviteResponse({
      token,
      guildId,
      clickerUserId: member2,
      action: 'accept',
      tribeId: tribe.id,
      targetUserId: member2,
      fetchOverride: mockFetch
    });
    assert.ok(joinedMsg.includes('Te has unido'));
    assert.ok(ensureMemberRoles(member2).has(tribe.roleId!));

    await assert.rejects(async () => {
      await inviteMemberToTribe({
        token,
        guildId,
        channelId: chId,
        inviterUserId: leader1,
        targetUserId: member3,
        isAuthorizedAdmin: false,
        fetchOverride: mockFetch
      });
    }, /límite máximo/);

    const leaveMsg = await leaveOrKickFromTribe({
      token,
      guildId,
      actorUserId: member2,
      isAuthorizedAdmin: false,
      tribeId: tribe.id,
      fetchOverride: mockFetch
    });
    assert.ok(leaveMsg.includes('Has salido'));
    assert.strictEqual(ensureMemberRoles(member2).has(tribe.roleId!), false);

    const disbandMsg = await disbandGuildTribe({
      token,
      guildId,
      actorUserId: leader1,
      isAuthorizedAdmin: false,
      tribeId: tribe.id,
      fetchOverride: mockFetch
    });
    assert.ok(disbandMsg.includes('disuelta'));

    // -----------------------------------------------------------------------
    // 4. Tablón Estructurado (Busco Tribu & Trade)
    // -----------------------------------------------------------------------
    discordGuildStore.updateGuildConfig(guildId, {
      communityBoard: { enabled: true, lfgChannelId: '333333333333333333', tradeChannelId: '444444444444444444', posts: [] }
    });
    const post = await publishStructuredBoardPost({
      token,
      guildId,
      fallbackChannelId: chId,
      kind: 'trade',
      authorId: trader1,
      authorName: 'TraderUno',
      fields: [
        { name: 'Ofrece', value: 'Rex Tek 450' },
        { name: 'Busca', value: 'Polímero' }
      ],
      fetchOverride: mockFetch
    });
    assert.strictEqual(post.channelId, '444444444444444444');

    const pingMsg = await handleBoardButtonClick({
      token,
      guildId,
      action: 'ping',
      postId: post.id,
      clickerUserId: buyer1,
      isAuthorizedAdmin: false,
      fetchOverride: mockFetch
    });
    assert.ok(pingMsg.includes(`<@${trader1}>`));

    const unauthorizedClose = await handleBoardButtonClick({
      token,
      guildId,
      action: 'close',
      postId: post.id,
      clickerUserId: buyer1,
      isAuthorizedAdmin: false,
      fetchOverride: mockFetch
    });
    assert.ok(unauthorizedClose.includes('Solo el autor'));

    const okClose = await handleBoardButtonClick({
      token,
      guildId,
      action: 'close',
      postId: post.id,
      clickerUserId: trader1,
      isAuthorizedAdmin: false,
      fetchOverride: mockFetch
    });
    assert.ok(okClose.includes('cerrado'));

    // -----------------------------------------------------------------------
    // 5. Cuenta Atrás en Vivo + Banner al llegar a cero
    // -----------------------------------------------------------------------
    const cd = await createLiveCountdown({
      token,
      guildId,
      channelId: chId,
      title: 'Apertura Primal Evolved',
      targetTime: '1h',
      mentionRoleId: 'everyone',
      finishMessage: '¡Bienvenidos a la isla!',
      generateBannerOnFinish: true,
      renameChannelId: '555555555555555555',
      nowMs: baseNow,
      fetchOverride: mockFetch
    });
    assert.strictEqual(cd.status, 'running');

    const midTick = await tickGuildCountdowns({
      token,
      guildId,
      nowMs: baseNow + 15 * 60_000,
      fetchOverride: mockFetch
    });
    assert.strictEqual(midTick.updated, 1);
    assert.strictEqual(midTick.completed, 0);

    const finishTick = await tickGuildCountdowns({
      token,
      guildId,
      nowMs: baseNow + 65 * 60_000,
      fetchOverride: mockFetch
    });
    assert.strictEqual(finishTick.completed, 1);
    const cdAfter = discordGuildStore.getGuildConfig(guildId).countdowns.find((c) => c.id === cd.id)!;
    assert.strictEqual(cdAfter.status, 'completed');
    assert.ok(
      apiCalls.some((c) => c.method === 'POST' && c.url.includes(`/channels/${chId}/messages`) && c.body === '<multipart_binary>')
    );

    // -----------------------------------------------------------------------
    // 6. Integración en Bot Gateway (Slash commands + Panel Botón/Modal de Tribus)
    // -----------------------------------------------------------------------
    discordGuildStore.updateGuildConfig(guildId, {
      tribes: { enabled: true, maxMembers: 3, allowTextChannel: false, allowVoiceChannel: false, entries: [] }
    });

    // Crear tribu con 1 solo jugador y color nombrado ("rojo") sin falsos bloqueos de límite
    const singleMemberTribe = await createGuildTribe({
      token,
      guildId,
      botId,
      founderUserId: adminId,
      name: 'Lobos Solitarios',
      colorHex: 'rojo',
      memberList: 'carlos_ark',
      isAuthorizedAdmin: true,
      fetchOverride: mockFetch
    });
    const singleRoleCall = apiCalls
      .slice(-10)
      .find((c) => c.method === 'POST' && /\/guilds\/[^/]+\/roles$/.test(c.url));
    assert.strictEqual(singleRoleCall?.body?.color, 0xef4444);
    assert.deepStrictEqual(singleMemberTribe.memberIds, [carlosId]);

    const gateway = new DiscordGatewayBotService();
    gateway.setFetchForTests(mockFetch);
    gateway.setWebSocketFactoryForTests(() => {
      const sock: DiscordGatewaySocketLike = {
        readyState: 1,
        onopen: null,
        onmessage: null,
        onerror: null,
        onclose: null,
        send: () => {},
        close: () => {}
      };
      return sock;
    });

    await gateway.start(`Bot ${token}`);
    await gateway.handleRawMessage(JSON.stringify({ op: 10, d: { heartbeat_interval: 45000 } }));
    await gateway.handleRawMessage(
      JSON.stringify({ op: 0, s: 1, t: 'READY', d: { session_id: 's_adv', user: { id: botId, username: 'Alpha' } } })
    );
    await gateway.handleRawMessage(
      JSON.stringify({
        op: 0,
        s: 2,
        t: 'GUILD_CREATE',
        d: { id: guildId, name: 'Lost Company', owner_id: adminId, member_count: 50 }
      })
    );

    // Enviar Panel de Tribus con /tribu accion:enviar_panel
    const beforePanelCalls = apiCalls.length;
    await gateway.dispatchGatewayEvent('INTERACTION_CREATE', {
      id: '930000000000000001',
      token: 'tok_tribe_panel',
      type: 2,
      guild_id: guildId,
      channel_id: chId,
      member: { user: { id: adminId, username: 'Owner' }, roles: [], permissions: '0' },
      data: { name: 'tribu', options: [{ name: 'accion', value: 'enviar_panel' }] }
    });
    const postedPanelCall = apiCalls
      .slice(beforePanelCalls)
      .find((c) => c.method === 'POST' && c.url.endsWith(`/channels/${chId}/messages`));
    assert.ok(postedPanelCall);
    assert.ok(JSON.stringify(postedPanelCall!.body).includes('alpha_tribe_open_register'));

    // Botón Registrar Tribu abre Modal (type: 9)
    const beforeBtnCalls = apiCalls.length;
    await gateway.dispatchGatewayEvent('INTERACTION_CREATE', {
      id: '930000000000000002',
      token: 'tok_tribe_btn',
      type: 3,
      guild_id: guildId,
      channel_id: chId,
      member: { user: { id: player1, username: 'Jugador1' }, roles: [], permissions: '0' },
      data: { custom_id: 'alpha_tribe_open_register' }
    });
    const modalOpenCall = apiCalls
      .slice(beforeBtnCalls)
      .find((c) => c.url.includes('/interactions/930000000000000002/'));
    assert.strictEqual(modalOpenCall?.body?.type, 9);
    assert.strictEqual(modalOpenCall?.body?.data?.custom_id, 'alpha_tribe_modal_register');

    // Enviar Modal como jugador normal con 1 compañero -> crea rol estético abajo y asigna a ambos
    const beforeSubmitCalls = apiCalls.length;
    await gateway.dispatchGatewayEvent('INTERACTION_CREATE', {
      id: '930000000000000003',
      token: 'tok_tribe_sub',
      application_id: botId,
      type: 5,
      guild_id: guildId,
      channel_id: chId,
      member: { user: { id: player1, username: 'Jugador1' }, roles: [], permissions: '0' },
      data: {
        custom_id: 'alpha_tribe_modal_register',
        components: [
          { components: [{ custom_id: 'tribe_name', value: 'Sombras Tek' }] },
          { components: [{ custom_id: 'tribe_members', value: 'maria_tek' }] },
          { components: [{ custom_id: 'tribe_color', value: 'azul' }] }
        ]
      }
    });
    const modalTribe = discordGuildStore.getGuildConfig(guildId).tribes.entries.find((t) => t.name === 'Sombras Tek');
    assert.ok(modalTribe);
    assert.ok(modalTribe!.roleId);
    assert.ok(ensureMemberRoles(player1).has(modalTribe!.roleId!));
    assert.ok(ensureMemberRoles(mariaId).has(modalTribe!.roleId!));
    assert.ok(
      apiCalls
        .slice(beforeSubmitCalls)
        .some((c) => c.method === 'PATCH' && c.url.includes('/webhooks/') && String(c.body?.content || '').includes('Sombras Tek'))
    );

    // Botón Ver Tribus muestra listado
    const beforeListCalls = apiCalls.length;
    await gateway.dispatchGatewayEvent('INTERACTION_CREATE', {
      id: '930000000000000004',
      token: 'tok_tribe_list',
      type: 3,
      guild_id: guildId,
      channel_id: chId,
      member: { user: { id: player1, username: 'Jugador1' }, roles: [], permissions: '0' },
      data: { custom_id: 'alpha_tribe_list_public' }
    });
    const listReplyCall = apiCalls
      .slice(beforeListCalls)
      .find((c) => c.url.includes('/interactions/930000000000000004/'));
    assert.ok(String(listReplyCall?.body?.data?.content || '').includes('Sombras Tek'));

    // --- Test v0.1.23: Botón Mi Tribu (User Select add / String Select remove / Color Modal) + Alianzas ---
    const {
      buildTribeRegistrationPanelPayload,
      buildTribeRegisterModalPayload,
      buildTribeAssignModalPayload,
      buildTribeColorModalPayload,
      createGuildTribe: createTribeFn
    } = await import('../discord/discord-advanced-features');

    // Validar que todos los modales de tribus tienen labels <= 45 chars (requisito estricto Discord API)
    for (const modal of [
      buildTribeRegisterModalPayload(),
      buildTribeAssignModalPayload(),
      buildTribeColorModalPayload(modalTribe!.id)
    ]) {
      const rows = (modal.components as Array<{ components: Array<{ label: string }> }>) || [];
      for (const r of rows) {
        for (const inp of r.components || []) {
          assert.ok(inp.label.length >= 1 && inp.label.length <= 45, `Modal label too long (${inp.label.length}): ${inp.label}`);
        }
      }
    }

    const panel5 = buildTribeRegistrationPanelPayload(discordGuildStore.getGuildConfig(guildId));
    const panelButtons = (panel5.components[0] as { components: Array<{ custom_id: string }> }).components;
    assert.ok(panelButtons.some((b) => b.custom_id === 'alpha_tribe_open_manage'));
    assert.ok(panelButtons.some((b) => b.custom_id === 'alpha_tribe_open_alliances'));

    // Click en Mi Tribu devuelve User Select (type 5) + String Select (type 3) + botón Color
    const beforeManageClick = apiCalls.length;
    await gateway.dispatchGatewayEvent('INTERACTION_CREATE', {
      id: '930000000000000010',
      token: 'tok_tribe_manage',
      type: 3,
      guild_id: guildId,
      channel_id: chId,
      member: { user: { id: player1, username: 'Jugador1' }, roles: [], permissions: '0' },
      data: { custom_id: 'alpha_tribe_open_manage' }
    });
    const manageReply = apiCalls
      .slice(beforeManageClick)
      .find((c) => c.url.includes('/interactions/930000000000000010/'));
    const manageRows = (manageReply?.body?.data?.components as Array<{ components: Array<{ custom_id?: string; type: number }> }>) || [];
    assert.ok(manageRows.some((r) => r.components.some((c) => c.type === 5 && c.custom_id === `alpha_tribe_user_add:${modalTribe!.id}`)));
    assert.ok(manageRows.some((r) => r.components.some((c) => c.type === 3 && c.custom_id === `alpha_tribe_user_remove:${modalTribe!.id}`)));

    // Líder añade tercer jugador mediante User Select y luego intenta añadir un cuarto (debe bloquear por maxMembers=3)
    const player3 = '300000000000000033';
    const player4 = '300000000000000044';
    await gateway.dispatchGatewayEvent('INTERACTION_CREATE', {
      id: '930000000000000011',
      token: 'tok_user_add_ok',
      type: 3,
      guild_id: guildId,
      channel_id: chId,
      member: { user: { id: player1, username: 'Jugador1' }, roles: [], permissions: '0' },
      data: { custom_id: `alpha_tribe_user_add:${modalTribe!.id}`, values: [player3] }
    });
    assert.ok(
      discordGuildStore
        .getGuildConfig(guildId)
        .tribes.entries.find((t) => t.id === modalTribe!.id)!
        .memberIds.includes(player3)
    );
    assert.ok(ensureMemberRoles(player3).has(modalTribe!.roleId!));

    const beforeLimitExceed = apiCalls.length;
    await gateway.dispatchGatewayEvent('INTERACTION_CREATE', {
      id: '930000000000000012',
      token: 'tok_user_add_limit',
      type: 3,
      guild_id: guildId,
      channel_id: chId,
      member: { user: { id: player1, username: 'Jugador1' }, roles: [], permissions: '0' },
      data: { custom_id: `alpha_tribe_user_add:${modalTribe!.id}`, values: [player4] }
    });
    assert.strictEqual(
      discordGuildStore
        .getGuildConfig(guildId)
        .tribes.entries.find((t) => t.id === modalTribe!.id)!
        .memberIds.includes(player4),
      false
    );
    assert.ok(
      apiCalls
        .slice(beforeLimitExceed)
        .some((c) => c.method === 'PATCH' && c.url.includes('/webhooks/') && String(c.body?.content || '').includes('⚠️'))
    );

    // Líder cambia color de tribu por modal
    await gateway.dispatchGatewayEvent('INTERACTION_CREATE', {
      id: '930000000000000013',
      token: 'tok_tribe_color',
      type: 5,
      guild_id: guildId,
      channel_id: chId,
      member: { user: { id: player1, username: 'Jugador1' }, roles: [], permissions: '0' },
      data: {
        custom_id: `alpha_tribe_modal_color:${modalTribe!.id}`,
        components: [{ components: [{ custom_id: 'tribe_color', value: '#ef4444' }] }]
      }
    });
    assert.strictEqual(
      discordGuildStore.getGuildConfig(guildId).tribes.entries.find((t) => t.id === modalTribe!.id)?.colorHex,
      '#ef4444'
    );

    // Crear segunda tribu para probar flujo completo de Alianzas (/alianza proponer -> aceptar -> romper)
    const allyTribe = await createTribeFn({
      token: 'test-token',
      guildId,
      founderUserId: player4,
      name: 'Norte Tek',
      memberList: [player4],
      isAuthorizedAdmin: false,
      fetchOverride: mockFetch as any
    });

    await gateway.dispatchGatewayEvent('INTERACTION_CREATE', {
      id: '930000000000000014',
      token: 'tok_ally_propose',
      type: 2,
      guild_id: guildId,
      channel_id: chId,
      member: { user: { id: player1, username: 'Jugador1' }, roles: [], permissions: '0' },
      data: {
        name: 'alianza',
        options: [
          { name: 'accion', value: 'proponer' },
          { name: 'tribu_destino', value: 'Norte Tek' }
        ]
      }
    });
    const pendingProposals = discordGuildStore.getGuildConfig(guildId).tribes.allianceProposals || [];
    assert.strictEqual(pendingProposals.length, 1);

    // Líder de Norte Tek acepta por botón
    await gateway.dispatchGatewayEvent('INTERACTION_CREATE', {
      id: '930000000000000015',
      token: 'tok_ally_accept',
      type: 3,
      guild_id: guildId,
      channel_id: chId,
      member: { user: { id: player4, username: 'Jugador4' }, roles: [], permissions: '0' },
      data: { custom_id: `alpha_alliance_accept:${pendingProposals[0].id}` }
    });
    const activeAlliances = discordGuildStore.getGuildConfig(guildId).tribes.alliances || [];
    assert.strictEqual(activeAlliances.length, 1);
    assert.ok(activeAlliances[0].roleId);
    assert.ok(ensureMemberRoles(player1).has(activeAlliances[0].roleId!));
    assert.ok(ensureMemberRoles(player4).has(activeAlliances[0].roleId!));
    assert.ok(allyTribe.id.length > 0);

    // Romper alianza con /alianza
    await gateway.dispatchGatewayEvent('INTERACTION_CREATE', {
      id: '930000000000000016',
      token: 'tok_ally_break',
      type: 2,
      guild_id: guildId,
      channel_id: chId,
      member: { user: { id: player4, username: 'Jugador4' }, roles: [], permissions: '0' },
      data: {
        name: 'alianza',
        options: [
          { name: 'accion', value: 'romper' },
          { name: 'tribu_destino', value: 'Sombras Tek' }
        ]
      }
    });
    assert.strictEqual((discordGuildStore.getGuildConfig(guildId).tribes.alliances || []).length, 0);

    gateway.stop(true);

    const slashDefs = buildSlashCommandDefinitions();
    for (const cmdName of [
      'encuesta',
      'tribu',
      'tablon',
      'cuentatras',
      'alianza',
      'automod',
      'voz',
      'bienvenida',
      'ayuda'
    ]) {
      assert.ok(slashDefs.some((c: { name: string }) => c.name === cmdName), `Missing slash command /${cmdName}`);
    }
    for (const def of slashDefs as Array<{ name: string; options?: Array<{ name: string }> }>) {
      assert.match(def.name, /^[a-z0-9_-]{1,32}$/);
      for (const opt of def.options || []) {
        assert.match(opt.name, /^[a-z0-9_-]{1,32}$/, `Invalid option name /${def.name} ${opt.name}`);
      }
    }

    console.log('✅ ALL DISCORD POLLS + TEMP ROLES + TRIBES + BOARD + LIVE COUNTDOWN TESTS PASSED');
  } finally {
    discordGuildStore.setStorePathForTests(null);
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
}

runTests().catch((err) => {
  console.error(err);
  process.exit(1);
});
