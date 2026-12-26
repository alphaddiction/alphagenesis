import assert from 'assert';
import fs from 'fs';
import os from 'os';
import path from 'path';
import '../../genesis-core/index';
import { DiscordExecutor, DiscordFetchProvider } from '../executors/discord-executor';
import {
  DiscordBannerEngine,
  inferBannerVisualSpecFromPrompt,
  sanitizeCustomSvgScene
} from '../discord/discord-banner-engine';
import { discordGuildStore } from '../discord/discord-guild-store';
import { evaluateMessageAutoMod, resetAutoModRuntimeState } from '../discord/discord-automod';
import {
  buildGuildFaqPromptContext,
  findDirectFaqAutoReplyMatch,
  resetCommunityRuntimeState
} from '../discord/discord-community-features';
import {
  buildDiscordConfigMenuPayload,
  DiscordGatewayBotService,
  DiscordGatewaySocketLike
} from '../discord/discord-gateway-bot';
import { resetStreamMonitorCacheForTests } from '../discord/discord-stream-monitor';
import {
  applyAutoTranslateChannelAssignment,
  resetTranslatorRuntimeState,
  setDiscordTranslatorForTests
} from '../discord/discord-translator';
import { capabilityPolicyEngine } from '../../security-os/policy-engine';
import {
  getLatestDiscordChangelogEntry,
  resetChangelogRuntimeState,
  setChangelogVersionForTests
} from '../discord/discord-changelog';

function mockJson(data: unknown, status = 200, headers?: Record<string, string>): Response {
  if (status === 204) {
    return new Response(null, { status: 204 });
  }
  return new Response(JSON.stringify(data), {
    status,
    headers: { 'Content-Type': 'application/json', ...(headers || {}) }
  });
}

async function runTests() {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'alpha-discord-comm-'));
  discordGuildStore.setStorePathForTests(path.join(tmpDir, 'guild-settings.json'));
  resetAutoModRuntimeState();
  resetCommunityRuntimeState();
  resetStreamMonitorCacheForTests();

  const guildId = '333333333333333333';
  const botId = '222222222222222222';
  const ownerId = '100000000000000001';
  const generalCh = '444444444444444444';
  const spanishCh = '444444444444444701';
  const englishCh = '444444444444444702';
  const bilingualCh = '444444444444444703';
  const logCh = '444444444444444999';
  const streamCh = '444444444444444888';
  const creatorVoiceCh = '555555555555555111';
  const tempVoiceCh = '555555555555555222';
  const ticketCh = '666666666666666111';
  const streamRole = '777777777777777111';
  const rolePc = '888888888888888111';
  const roleMobile = '888888888888888222';
  const roleVerify = '888888888888888333';
  const roleAboveBot = '888888888888888999';
  const roleManaged = '888888888888888998';
  const carlosId = '600000000000000777';

  const mockMembersData = [
    {
      user: { id: carlosId, username: 'carlos_gamer', global_name: 'Carlos', bot: false },
      nick: 'Carlos_Gamer',
      roles: [roleVerify]
    },
    {
      user: { id: '600000000000000009', username: 'jugador', global_name: 'Jugador', bot: false },
      nick: 'Jugador',
      roles: [] as string[]
    }
  ];

  const calls: Array<{
    url: string;
    method: string;
    body?: Record<string, unknown>;
    isMultipart: boolean;
  }> = [];

  const fakeFetch: DiscordFetchProvider = async (url, init) => {
    const urlStr = String(url);
    const method = String(init?.method || 'GET').toUpperCase();
    const isMultipart = typeof FormData !== 'undefined' && init?.body instanceof FormData;
    let body: Record<string, unknown> | undefined;
    if (!isMultipart && typeof init?.body === 'string') {
      try {
        body = JSON.parse(init.body) as Record<string, unknown>;
      } catch {}
    }
    calls.push({ url: urlStr, method, body, isMultipart });

    // Mocks de plataformas de directos
    if (urlStr.startsWith('https://id.twitch.tv/oauth2/token')) {
      return mockJson({ access_token: 'tw_app_tok_123', expires_in: 3600 });
    }
    if (urlStr.startsWith('https://api.twitch.tv/helix/streams')) {
      return mockJson({
        data: [
          {
            id: 'stream_901',
            user_name: 'LostStreamer',
            game_name: 'Roblox',
            title: 'Jugando Lost Company en directo!',
            viewer_count: 142,
            thumbnail_url: 'https://static-cdn.jtvnw.net/live_{width}x{height}.jpg'
          }
        ]
      });
    }
    if (urlStr.startsWith('https://www.youtube.com/')) {
      return new Response(
        '<html><head><meta property="og:title" content="Directo Estreno YT - YouTube"></head><body>{"isLiveNow":true,"videoId":"dQw4w9WgXcQ"}</body></html>',
        { status: 200, headers: { 'Content-Type': 'text/html' } }
      );
    }
    if (urlStr.startsWith('https://kick.com/api/v2/channels/')) {
      return new Response('Cloudflare challenge', {
        status: 403,
        headers: { 'cf-mitigated': 'challenge' }
      });
    }
    if (urlStr.startsWith('https://www.tiktok.com/')) {
      return new Response('<html>captcha verify required</html>', {
        status: 200,
        headers: { 'Content-Type': 'text/html' }
      });
    }

    if (urlStr.startsWith('https://cdn.discordapp.com/attachments/')) {
      return new Response(new Uint8Array([137, 80, 78, 71, 13, 10, 26, 10]), {
        status: 200,
        headers: { 'Content-Type': 'image/png' }
      });
    }

    // Mocks Discord API
    if (urlStr.endsWith('/gateway/bot')) {
      return mockJson({ url: 'wss://gateway.discord.gg' });
    }
    if (urlStr.includes('/commands') && method === 'PUT') {
      return mockJson([]);
    }
    if (urlStr.includes('/interactions/') && urlStr.endsWith('/callback')) {
      return mockJson(null, 204);
    }
    if (urlStr.includes('/webhooks/') && urlStr.includes('/messages/@original')) {
      return mockJson({ id: 'orig_1' });
    }
    if (urlStr.includes(`/guilds/${guildId}/channels`) && method === 'POST') {
      if (body?.type === 2) {
        return mockJson({ id: tempVoiceCh, name: String(body.name || 'Sala') });
      }
      return mockJson({ id: ticketCh, name: String(body?.name || 'ticket-0001') });
    }
    if (urlStr.endsWith(`/channels/${ticketCh}`) && method === 'GET') {
      return mockJson({
        id: ticketCh,
        name: 'ticket-0001-jugador',
        topic: 'Ticket #0001 | Usuario: 600000000000000009 | Categoría: bug'
      });
    }
    if (urlStr.endsWith(`/channels/${generalCh}`) && method === 'GET') {
      return mockJson({ id: generalCh, name: 'general', topic: 'Chat general' });
    }
    if (urlStr.includes(`/channels/${ticketCh}/messages?limit=100`) && method === 'GET') {
      return mockJson([
        {
          id: 'm2',
          timestamp: '2026-12-25T00:05:00Z',
          content: 'Arreglado gracias',
          author: { username: 'Staff', id: ownerId }
        },
        {
          id: 'm1',
          timestamp: '2026-12-25T00:01:00Z',
          content: 'No carga el mapa del pantano',
          author: { username: 'Jugador', id: '600000000000000009' }
        }
      ]);
    }
    if (urlStr.includes(`/channels/${generalCh}/messages?limit=25`) && method === 'GET') {
      return mockJson([
        { id: 'r1', content: 'Los wipes oficiales son todos los viernes a las 19:00 CET.' }
      ]);
    }
    if (urlStr.includes(`/guilds/${guildId}/scheduled-events`) && method === 'POST') {
      return mockJson({ id: 'evt_777', name: String(body?.name || 'Torneo') });
    }
    if (urlStr.includes('/messages') && method === 'POST') {
      return mockJson({ id: 'msg_' + calls.length });
    }
    if (urlStr.includes(`/guilds/${guildId}/roles`) && method === 'GET') {
      return mockJson([
        { id: guildId, name: '@everyone', position: 0 },
        { id: rolePc, name: 'VIP', position: 5 },
        { id: roleMobile, name: 'Cazador', position: 4 },
        { id: roleVerify, name: 'Verificado', position: 2 },
        { id: roleManaged, name: 'BoosterBot', position: 6, managed: true },
        { id: roleAboveBot, name: 'SuperAdmin', position: 50 }
      ]);
    }
    if (urlStr.includes(`/guilds/${guildId}/members/search`) && method === 'GET') {
      const qMatch = /[?&]query=([^&]+)/.exec(urlStr);
      const q = qMatch ? decodeURIComponent(qMatch[1]).toLowerCase() : '';
      return mockJson(
        mockMembersData.filter(
          (m) =>
            m.user.username.toLowerCase().includes(q) ||
            (m.user.global_name || '').toLowerCase().includes(q) ||
            (m.nick || '').toLowerCase().includes(q)
        )
      );
    }
    if (/\/guilds\/\d+\/members\/\d{15,22}$/.test(urlStr) && method === 'GET') {
      const uid = urlStr.split('/').pop() || '';
      const found = mockMembersData.find((m) => m.user.id === uid);
      return found ? mockJson(found) : mockJson({ message: 'Unknown Member' }, 404);
    }
    if (urlStr.includes(`/guilds/${guildId}/members?limit=`) && method === 'GET') {
      return mockJson(mockMembersData);
    }
    if (urlStr.includes('/roles/') && (method === 'PUT' || method === 'DELETE')) {
      const roleMatch = /\/members\/(\d+)\/roles\/(\d+)$/.exec(urlStr);
      if (roleMatch && roleMatch[2] === roleAboveBot) {
        return mockJson({ message: 'Missing Permissions' }, 403);
      }
      if (roleMatch) {
        const targetM = mockMembersData.find((m) => m.user.id === roleMatch[1]);
        if (targetM) {
          if (method === 'PUT' && !targetM.roles.includes(roleMatch[2])) {
            targetM.roles.push(roleMatch[2]);
          } else if (method === 'DELETE') {
            targetM.roles = targetM.roles.filter((r) => r !== roleMatch[2]);
          }
        }
      }
      return mockJson(null, 204);
    }
    if (method === 'DELETE' || method === 'PATCH') {
      return mockJson({ ok: true });
    }
    return mockJson({ ok: true });
  };

  DiscordExecutor.setFetchForTests(fakeFetch);
  DiscordExecutor.setTokenResolverForTests(() => 'Bot mock_token_abc');

  const gateway = new DiscordGatewayBotService();
  gateway.setFetchForTests(fakeFetch);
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

  try {
    await gateway.start('Bot mock_token_abc');
    await gateway.handleRawMessage(JSON.stringify({ op: 10, d: { heartbeat_interval: 45000 } }));
    await gateway.handleRawMessage(
      JSON.stringify({
        op: 0,
        s: 1,
        t: 'READY',
        d: { session_id: 's1', user: { id: botId, username: 'Alpha' } }
      })
    );
    await gateway.handleRawMessage(
      JSON.stringify({
        op: 0,
        s: 2,
        t: 'GUILD_CREATE',
        d: { id: guildId, name: 'Lost Company', owner_id: ownerId, member_count: 50 }
      })
    );

    // Verificar registro de nuevos slash commands desde Discord
    const registerCmdCall = calls.find((c) => c.url.includes('/commands') && c.method === 'PUT');
    assert.ok(registerCmdCall, 'Debe registrar comandos slash');

    // Configurar log channel, páginas 3 y 4 del menú de Discord
    discordGuildStore.updateGuildConfig(guildId, { modLogChannelId: logCh });
    const menuP3 = buildDiscordConfigMenuPayload(guildId, 'Lost Company', discordGuildStore.getGuildConfig(guildId), 3);
    const menuP4 = buildDiscordConfigMenuPayload(guildId, 'Lost Company', discordGuildStore.getGuildConfig(guildId), 4);
    assert.strictEqual(menuP3.components.length, 5);
    assert.strictEqual(menuP4.components.length, 5);

    // ------------------------------------------------------------------
    // TEST 1: Auto-Moderación 24/7 + Anti-Raid en Discord
    // ------------------------------------------------------------------
    await gateway.dispatchGatewayEvent('INTERACTION_CREATE', {
      id: '920000000000000001',
      token: 'tok_am_1',
      type: 3,
      guild_id: guildId,
      channel_id: generalCh,
      member: { user: { id: ownerId, username: 'Owner' }, roles: [], permissions: '0' },
      data: { custom_id: 'alpha_cfg_toggle_automod' }
    });
    await gateway.dispatchGatewayEvent('INTERACTION_CREATE', {
      id: '920000000000000002',
      token: 'tok_am_2',
      type: 3,
      guild_id: guildId,
      channel_id: generalCh,
      member: { user: { id: ownerId, username: 'Owner' }, roles: [], permissions: '0' },
      data: { custom_id: 'alpha_cfg_toggle_antiinvite' }
    });

    // Mensaje scam de usuario normal -> borra + timeout + log en modLogChannelId
    await gateway.dispatchGatewayEvent('MESSAGE_CREATE', {
      id: 'msg_scam_1',
      guild_id: guildId,
      channel_id: generalCh,
      author: { id: '900000000000000001', username: 'ScamBot' },
      member: { roles: [], permissions: '0' },
      content: 'Claim free nitro right now at http://dlscord-gift.example/free'
    });
    assert.ok(calls.some((c) => c.url.endsWith(`/channels/${generalCh}/messages/msg_scam_1`) && c.method === 'DELETE'));
    assert.ok(
      calls.some(
        (c) =>
          c.url.endsWith(`/guilds/${guildId}/members/900000000000000001`) &&
          c.method === 'PATCH' &&
          Boolean(c.body?.communication_disabled_until)
      )
    );
    assert.ok(calls.some((c) => c.url.endsWith(`/channels/${logCh}/messages`) && c.method === 'POST'));

    // Flood spam unitario
    const amCfg = discordGuildStore.getGuildConfig(guildId);
    let floodDecision = evaluateMessageAutoMod(amCfg, {
      guildId,
      userId: '900000000000000002',
      content: 'hola',
      isAuthorizedAdmin: false,
      nowMs: 1000
    });
    assert.strictEqual(floodDecision.triggered, false);
    for (let i = 0; i < 4; i++) {
      floodDecision = evaluateMessageAutoMod(amCfg, {
        guildId,
        userId: '900000000000000002',
        content: `spam_${i}`,
        isAuthorizedAdmin: false,
        nowMs: 1200 + i * 200
      });
    }
    assert.strictEqual(floodDecision.triggered, true);
    assert.strictEqual(floodDecision.rule, 'spam');

    // Anti-Raid tras 5 joins rápidos -> alerta con botón en logCh
    for (let j = 1; j <= 5; j++) {
      await gateway.dispatchGatewayEvent('GUILD_MEMBER_ADD', {
        guild_id: guildId,
        user: { id: `91000000000000000${j}`, username: `Raider${j}` }
      });
    }
    const raidLogMsg = calls.find(
      (c) =>
        c.url.endsWith(`/channels/${logCh}/messages`) &&
        JSON.stringify(c.body || {}).includes('alpha_antiraid_pause_autorole')
    );
    assert.ok(raidLogMsg, 'Debe emitir alerta Anti-Raid con botón en el canal de logs');

    // ------------------------------------------------------------------
    // TEST 2: Avisos de Directos configurados 100% desde Discord (Twitch, YT, Kick, TikTok)
    // ------------------------------------------------------------------
    // Config Twitch privado vía Modal en Discord
    await gateway.dispatchGatewayEvent('INTERACTION_CREATE', {
      id: '920000000000000003',
      token: 'tok_tw_mod',
      type: 5,
      guild_id: guildId,
      channel_id: generalCh,
      member: { user: { id: ownerId, username: 'Owner' }, roles: [], permissions: '0' },
      data: {
        custom_id: 'alpha_streams_twitch_modal',
        components: [
          { components: [{ custom_id: 'twitch_client_id', value: 'tw_client_id_test' }] },
          { components: [{ custom_id: 'twitch_client_secret', value: 'tw_secret_test' }] }
        ]
      }
    });
    assert.strictEqual(discordGuildStore.getGuildConfig(guildId).streams.twitchClientId, 'tw_client_id_test');

    // Añadir streamers via slash command /directos y Modal Discord
    await gateway.dispatchGatewayEvent('INTERACTION_CREATE', {
      id: '920000000000000004',
      token: 'tok_st_1',
      type: 2,
      guild_id: guildId,
      channel_id: streamCh,
      member: { user: { id: ownerId, username: 'Owner' }, roles: [], permissions: '0' },
      data: {
        name: 'directos',
        options: [
          { name: 'accion', value: 'agregar' },
          { name: 'plataforma', value: 'twitch' },
          { name: 'streamer', value: 'https://www.twitch.tv/LostStreamer' },
          { name: 'canal_discord', value: streamCh },
          { name: 'rol_mencion', value: streamRole }
        ]
      }
    });
    await gateway.dispatchGatewayEvent('INTERACTION_CREATE', {
      id: '920000000000000005',
      token: 'tok_st_2',
      type: 2,
      guild_id: guildId,
      channel_id: streamCh,
      member: { user: { id: ownerId, username: 'Owner' }, roles: [], permissions: '0' },
      data: {
        name: 'directos',
        options: [
          { name: 'accion', value: 'agregar' },
          { name: 'plataforma', value: 'youtube' },
          { name: 'streamer', value: '@LostCompanyYT' },
          { name: 'canal_discord', value: streamCh }
        ]
      }
    });
    await gateway.dispatchGatewayEvent('INTERACTION_CREATE', {
      id: '920000000000000006',
      token: 'tok_st_3',
      type: 2,
      guild_id: guildId,
      channel_id: streamCh,
      member: { user: { id: ownerId, username: 'Owner' }, roles: [], permissions: '0' },
      data: {
        name: 'directos',
        options: [
          { name: 'accion', value: 'agregar' },
          { name: 'plataforma', value: 'kick' },
          { name: 'streamer', value: 'elkickero' },
          { name: 'canal_discord', value: streamCh }
        ]
      }
    });
    await gateway.dispatchGatewayEvent('INTERACTION_CREATE', {
      id: '920000000000000007',
      token: 'tok_st_4',
      type: 5,
      guild_id: guildId,
      channel_id: streamCh,
      member: { user: { id: ownerId, username: 'Owner' }, roles: [], permissions: '0' },
      data: {
        custom_id: 'alpha_streams_add_modal',
        components: [
          { components: [{ custom_id: 'stream_platform', value: 'tiktok' }] },
          { components: [{ custom_id: 'stream_handle', value: '@tikstreamer' }] },
          { components: [{ custom_id: 'stream_message', value: 'Live {streamer} {platform} {url}' }] }
        ]
      }
    });

    const streamCfg = discordGuildStore.getGuildConfig(guildId).streams;
    assert.strictEqual(streamCfg.watchers.length, 4);

    // Ejecutar polling: Twitch y YouTube notifican; Kick y TikTok reportan anti-bot limpio sin crashear
    const poll1 = await gateway.pollConnectedGuildStreamsNow(guildId);
    assert.strictEqual(poll1.checked, 4);
    assert.strictEqual(poll1.notified, 2);
    const kickDetail = poll1.details.find((d) => d.platform === 'kick');
    const tiktokDetail = poll1.details.find((d) => d.platform === 'tiktok');
    assert.ok(kickDetail?.statusText.includes('Cloudflare') || kickDetail?.statusText.includes('anti-bot'));
    assert.ok(tiktokDetail?.statusText.includes('anti-bot'));

    // Segundo polling consecutivo no duplica alertas de Twitch ni YouTube
    const poll2 = await gateway.pollConnectedGuildStreamsNow(guildId);
    assert.strictEqual(poll2.notified, 0);

    // Anuncio manual de respaldo (/directos anunciar) para TikTok funciona al instante
    await gateway.dispatchGatewayEvent('INTERACTION_CREATE', {
      id: '920000000000000008',
      token: 'tok_st_manual',
      type: 2,
      guild_id: guildId,
      channel_id: streamCh,
      member: { user: { id: ownerId, username: 'Owner' }, roles: [], permissions: '0' },
      data: {
        name: 'directos',
        options: [
          { name: 'accion', value: 'anunciar' },
          { name: 'plataforma', value: 'tiktok' },
          { name: 'streamer', value: 'tikstreamer' },
          { name: 'canal_discord', value: streamCh },
          { name: 'titulo', value: 'Jugando Survival en TikTok Live' }
        ]
      }
    });
    assert.ok(
      calls.some(
        (c) =>
          c.url.endsWith(`/channels/${streamCh}/messages`) &&
          JSON.stringify(c.body || {}).includes('Jugando Survival en TikTok Live')
      )
    );

    // ------------------------------------------------------------------
    // TEST 3: Tickets (Panel -> Modal -> Canal privado -> Cerrar con Transcripción + Guard no-ticket)
    // ------------------------------------------------------------------
    await gateway.dispatchGatewayEvent('INTERACTION_CREATE', {
      id: '920000000000000009',
      token: 'tok_tk_modal',
      type: 5,
      guild_id: guildId,
      channel_id: generalCh,
      member: { user: { id: '600000000000000009', username: 'Jugador' }, roles: [], permissions: '0' },
      data: {
        custom_id: 'alpha_ticket_modal:bug',
        components: [
          { components: [{ custom_id: 'ticket_subject', value: 'Bug en pantano' }] },
          { components: [{ custom_id: 'ticket_details', value: 'No aparece el portal al sur.' }] }
        ]
      }
    });
    const createdTicketCall = calls.find(
      (c) => c.url.endsWith(`/guilds/${guildId}/channels`) && String(c.body?.name || '').startsWith('ticket-0001-')
    );
    assert.ok(createdTicketCall, 'Debe crear el canal privado de ticket');

    // Proteger canales normales si alguien intenta /ticket cerrar fuera de un ticket
    await gateway.dispatchGatewayEvent('INTERACTION_CREATE', {
      id: '920000000000000010',
      token: 'tok_tk_close_bad',
      type: 2,
      guild_id: guildId,
      channel_id: generalCh,
      member: { user: { id: '600000000000000009', username: 'Jugador' }, roles: [], permissions: '0' },
      data: { name: 'ticket', options: [{ name: 'accion', value: 'cerrar' }] }
    });
    assert.strictEqual(
      calls.some((c) => c.url.endsWith(`/channels/${generalCh}`) && c.method === 'DELETE'),
      false,
      'Nunca debe borrar un canal normal (#general) con /ticket cerrar'
    );

    // Cerrar ticket válido mediante botón -> sube transcripción .txt a logCh y borra canal ticketCh
    await gateway.dispatchGatewayEvent('INTERACTION_CREATE', {
      id: '920000000000000011',
      token: 'tok_tk_close_ok',
      type: 3,
      guild_id: guildId,
      channel_id: ticketCh,
      member: { user: { id: '600000000000000009', username: 'Jugador' }, roles: [], permissions: '0' },
      data: { custom_id: 'alpha_ticket_close:600000000000000009' }
    });
    assert.ok(
      calls.some((c) => c.url.endsWith(`/channels/${logCh}/messages`) && c.isMultipart),
      'Debe adjuntar la transcripción .txt al canal de logs'
    );
    assert.ok(calls.some((c) => c.url.endsWith(`/channels/${ticketCh}`) && c.method === 'DELETE'));

    // ------------------------------------------------------------------
    // TEST 4: Salas de Voz Temporales ("Join to Create")
    // ------------------------------------------------------------------
    await gateway.dispatchGatewayEvent('INTERACTION_CREATE', {
      id: '920000000000000012',
      token: 'tok_vc_sel',
      type: 3,
      guild_id: guildId,
      channel_id: generalCh,
      member: { user: { id: ownerId, username: 'Owner' }, roles: [], permissions: '0' },
      data: { custom_id: 'alpha_cfg_tempvoice_ch', values: [creatorVoiceCh] }
    });
    await gateway.dispatchGatewayEvent('VOICE_STATE_UPDATE', {
      guild_id: guildId,
      user_id: '600000000000000055',
      channel_id: creatorVoiceCh,
      member: { user: { id: '600000000000000055', username: 'Dinosaurio99' } }
    });
    assert.ok(
      calls.some((c) => c.url.endsWith(`/guilds/${guildId}/channels`) && c.body?.type === 2),
      'Debe crear sala de voz temporal al entrar al canal creador'
    );
    assert.ok(
      calls.some(
        (c) =>
          c.url.endsWith(`/guilds/${guildId}/members/600000000000000055`) &&
          c.method === 'PATCH' &&
          c.body?.channel_id === tempVoiceCh
      ),
      'Debe mover al usuario a la sala recién creada'
    );

    // Usuario abandona la sala temporal -> debe borrarse al quedar vacía
    await gateway.dispatchGatewayEvent('VOICE_STATE_UPDATE', {
      guild_id: guildId,
      user_id: '600000000000000055',
      channel_id: null,
      member: { user: { id: '600000000000000055', username: 'Dinosaurio99' } }
    });
    assert.ok(calls.some((c) => c.url.endsWith(`/channels/${tempVoiceCh}`) && c.method === 'DELETE'));

    // ------------------------------------------------------------------
    // TEST 5: Paneles Auto-Rol por Botones (single y toggle)
    // ------------------------------------------------------------------
    await gateway.dispatchGatewayEvent('INTERACTION_CREATE', {
      id: '920000000000000013',
      token: 'tok_rp_create',
      type: 2,
      guild_id: guildId,
      channel_id: generalCh,
      member: { user: { id: ownerId, username: 'Owner' }, roles: [], permissions: '0' },
      data: {
        name: 'panel-roles',
        options: [
          { name: 'titulo', value: 'Elige tu Plataforma' },
          { name: 'modo', value: 'single' },
          { name: 'rol1', value: rolePc },
          { name: 'nombre1', value: 'PC' },
          { name: 'rol2', value: roleMobile },
          { name: 'nombre2', value: 'Móvil' },
          { name: 'rol3', value: roleVerify },
          { name: 'nombre3', value: 'Verificado' }
        ]
      }
    });
    const createdPanel = discordGuildStore.getGuildConfig(guildId).rolePanels[0];
    assert.ok(createdPanel && createdPanel.items.length === 3);

    // Pulsa botón roleMobile teniendo ya rolePc en modo single -> añade roleMobile y quita rolePc
    await gateway.dispatchGatewayEvent('INTERACTION_CREATE', {
      id: '920000000000000014',
      token: 'tok_rp_click',
      type: 3,
      guild_id: guildId,
      channel_id: generalCh,
      member: { user: { id: '600000000000000077', username: 'Player77' }, roles: [rolePc], permissions: '0' },
      data: { custom_id: `alpha_role_btn:${createdPanel.id}:${roleMobile}` }
    });
    assert.ok(
      calls.some(
        (c) =>
          c.url.endsWith(`/guilds/${guildId}/members/600000000000000077/roles/${rolePc}`) && c.method === 'DELETE'
      )
    );
    assert.ok(
      calls.some(
        (c) =>
          c.url.endsWith(`/guilds/${guildId}/members/600000000000000077/roles/${roleMobile}`) && c.method === 'PUT'
      )
    );

    // ------------------------------------------------------------------
    // TEST 6: FAQ Viva + Eventos Programados
    // ------------------------------------------------------------------
    await gateway.dispatchGatewayEvent('INTERACTION_CREATE', {
      id: '920000000000000015',
      token: 'tok_faq_imp',
      type: 2,
      guild_id: guildId,
      channel_id: generalCh,
      member: { user: { id: ownerId, username: 'Owner' }, roles: [], permissions: '0' },
      data: {
        name: 'faq',
        options: [
          { name: 'accion', value: 'importar_reglas' },
          { name: 'canal_reglas', value: generalCh }
        ]
      }
    });
    const faqCtx = buildGuildFaqPromptContext(discordGuildStore.getGuildConfig(guildId), 'cuando son los wipes');
    assert.ok(faqCtx.includes('viernes a las 19:00'), 'La FAQ importada debe inyectarse para responder dudas');

    await gateway.dispatchGatewayEvent('INTERACTION_CREATE', {
      id: '920000000000000016',
      token: 'tok_evt_1',
      type: 2,
      guild_id: guildId,
      channel_id: generalCh,
      member: { user: { id: ownerId, username: 'Owner' }, roles: [], permissions: '0' },
      data: {
        name: 'evento',
        options: [
          { name: 'titulo', value: 'Torneo Primal Nocturno' },
          { name: 'fecha_iso', value: '2026-12-28T20:00:00Z' },
          { name: 'lugar', value: 'Servidor Principal' }
        ]
      }
    });
    assert.ok(
      calls.some(
        (c) =>
          c.url.endsWith(`/guilds/${guildId}/scheduled-events`) &&
          c.method === 'POST' &&
          c.body?.name === 'Torneo Primal Nocturno'
      )
    );

    // ------------------------------------------------------------------
    // TEST 7: Sistema de Banners Mejorado (Dinosaurios, SVG libre IA, AI Art + Fallback y Adjuntos Discord)
    // ------------------------------------------------------------------
    const dinoInfer = inferBannerVisualSpecFromPrompt({
      title: 'LOST COMPANY',
      stylePrompt: 'dinosaurios T-Rex rugiendo en templo pantanoso'
    });
    assert.strictEqual(dinoInfer.motif, 'dino_primal');

    const sarcoInfer = inferBannerVisualSpecFromPrompt({
      title: 'BIENVENIDA',
      stylePrompt: 'Sarcosuchus emergiendo del pantano'
    });
    assert.strictEqual(sarcoInfer.motif, 'sarco_swamp');

    const volcanoInfer = inferBannerVisualSpecFromPrompt({
      title: 'RAID',
      stylePrompt: 'Velociraptor bajo un meteorito y volcan en erupcion'
    });
    assert.strictEqual(volcanoInfer.motif, 'raptor_volcano');
    assert.strictEqual(volcanoInfer.theme, 'jurassic_volcano');

    const sanitizedSvg = sanitizeCustomSvgScene(
      '<g><path d="M 0 0 L 100 100" fill="#14b8a6" onclick="alert(1)"/><script>evil()</script></g>'
    );
    assert.ok(sanitizedSvg.includes('<path d="M 0 0 L 100 100"'));
    assert.strictEqual(sanitizedSvg.includes('<script>'), false);
    assert.strictEqual(sanitizedSvg.includes('onclick'), false);

    // Mock del renderizador Chromium capturando los HTML generados
    const renderedHtmlFrames: string[] = [];
    DiscordBannerEngine.setFrameRenderer(async (html, width, height) => {
      renderedHtmlFrames.push(html);
      return {
        rgba: new Uint8Array(width * height * 4).fill(120),
        pngBuffer: Buffer.from([137, 80, 78, 71, 13, 10, 26, 10])
      };
    });

    // 7a. Arte IA generativo cuando hay cuota -> usa fondo data URI (chromium_ai_bg)
    DiscordExecutor.setBannerArtGeneratorForTests(async () => ({
      mimeType: 'image/png',
      base64Data: 'AAAA'
    }));
    const execInstance = new DiscordExecutor();
    const aiBgRes = (await execInstance.execute({
      actionId: 'ban_ai_1',
      workspaceId: guildId,
      executorId: 'discord',
      name: 'discord:banner-ai',
      description: 'Banner IA',
      status: 'Running' as never,
      parameters: {
        operation: 'create_banner',
        title: 'LOST COMPANY',
        stylePrompt: 'dinosaurios T-Rex en selva pantanosa',
        animated: true,
        guildId,
        channelId: generalCh
      },
      createdAt: '',
      updatedAt: '',
      metadata: {}
    })) as { rendererUsed?: string; animated?: boolean };
    assert.strictEqual(aiBgRes.rendererUsed, 'chromium_ai_bg');
    assert.ok(renderedHtmlFrames.some((h) => h.includes('data:image/png;base64,AAAA')));

    // 7b. Si la cuota de imagen falla -> respaldo silencioso al motor detallado dino_primal sin romper nada
    DiscordExecutor.setBannerArtGeneratorForTests(async () => {
      throw new Error('429 Quota exceeded on free tier');
    });
    renderedHtmlFrames.length = 0;
    const fallbackDinoRes = (await execInstance.execute({
      actionId: 'ban_dino_fb',
      workspaceId: guildId,
      executorId: 'discord',
      name: 'discord:banner-fallback',
      description: 'Banner fallback dinosaurios',
      status: 'Running' as never,
      parameters: {
        operation: 'create_banner',
        title: 'REX SECTOR',
        stylePrompt: 'dinosaurios T-Rex en ruinas antiguas',
        animated: true,
        guildId,
        channelId: generalCh
      },
      createdAt: '',
      updatedAt: '',
      metadata: {}
    })) as { rendererUsed?: string; warning?: string };
    assert.strictEqual(fallbackDinoRes.rendererUsed, 'chromium_svg');
    assert.ok(fallbackDinoRes.warning?.includes('dino_primal'));
    assert.ok(renderedHtmlFrames.some((h) => h.includes('T-Rex') && h.includes('Zigurat')));

    // 7c. /banner con imagen adjunta de Discord -> la descarga y la anima en GIF
    renderedHtmlFrames.length = 0;
    await gateway.dispatchGatewayEvent('INTERACTION_CREATE', {
      id: '920000000000000017',
      token: 'tok_ban_att',
      type: 2,
      guild_id: guildId,
      channel_id: generalCh,
      member: { user: { id: ownerId, username: 'Owner' }, roles: [], permissions: '0' },
      data: {
        name: 'banner',
        options: [
          { name: 'titulo', value: 'MI LOGO' },
          { name: 'fondo_imagen', value: 'att_logo_1' },
          { name: 'animado', value: true }
        ],
        resolved: {
          attachments: {
            att_logo_1: {
              url: 'https://cdn.discordapp.com/attachments/1/2/lost_logo.png',
              content_type: 'image/png'
            }
          }
        }
      }
    });
    assert.ok(
      renderedHtmlFrames.some((h) => h.includes('data:image/png;base64,')),
      'Debe embeber la imagen adjunta en Discord dentro del banner animado'
    );

    DiscordBannerEngine.setFrameRenderer(null);
    DiscordExecutor.setBannerArtGeneratorForTests(null);

    // ------------------------------------------------------------------
    // TEST 8: Roles reales en miembros (/rol, manage_member_role, find_members, 403 jerarquía y policy)
    // ------------------------------------------------------------------
    const foundMembersRes = (await execInstance.execute({
      actionId: 'find_carlos',
      workspaceId: guildId,
      executorId: 'discord',
      name: 'discord:find_members',
      description: 'Buscar jugador',
      status: 'Running' as never,
      parameters: { operation: 'find_members', guildId, query: 'carlos' },
      createdAt: '',
      updatedAt: '',
      metadata: {}
    })) as { total: number; members: Array<{ userId: string; username: string }> };
    assert.strictEqual(foundMembersRes.total, 1);
    assert.strictEqual(foundMembersRes.members[0].userId, carlosId);

    // Política de seguridad: find_members es read-only allow; manage_member_role pide confirmación
    const findPolicy = capabilityPolicyEngine.evaluateTool({
      toolName: 'discord_find_members',
      args: { guildId, query: 'carlos' },
      workspacePath: tmpDir
    });
    assert.strictEqual(findPolicy.decision, 'allow');
    const rolePolicy = capabilityPolicyEngine.evaluateTool({
      toolName: 'discord_manage_member_role',
      args: { guildId, action: 'add', userQuery: 'Carlos', roleName: 'VIP' },
      workspacePath: tmpDir
    });
    assert.strictEqual(rolePolicy.decision, 'confirm');

    // Añadir rol VIP a Carlos por nombre de usuario + nombre de rol -> PUT API + log
    const assignRes = (await execInstance.execute({
      actionId: 'role_add_carlos',
      workspaceId: guildId,
      executorId: 'discord',
      name: 'discord:manage_member_role',
      description: 'Asignar rol VIP',
      status: 'Running' as never,
      parameters: {
        operation: 'manage_member_role',
        guildId,
        action: 'add',
        userQuery: 'Carlos',
        roleName: 'VIP',
        modLogChannelId: logCh
      },
      createdAt: '',
      updatedAt: '',
      metadata: {}
    })) as { ok: boolean; action: string; userId: string; roleId: string; roleIdsAfter: string[] };
    assert.strictEqual(assignRes.ok, true);
    assert.strictEqual(assignRes.action, 'add');
    assert.strictEqual(assignRes.roleId, rolePc);
    assert.ok(assignRes.roleIdsAfter.includes(rolePc));
    assert.ok(
      calls.some(
        (c) => c.method === 'PUT' && c.url.endsWith(`/guilds/${guildId}/members/${carlosId}/roles/${rolePc}`)
      ),
      'Debe llamar PUT /members/{user}/roles/{role}'
    );
    assert.ok(
      calls.some((c) => c.url.endsWith(`/channels/${logCh}/messages`) && JSON.stringify(c.body || {}).includes('Rol Asignado')),
      'Debe registrar auditoría en modLogChannelId'
    );

    // Quitar rol mediante comando /rol dentro de Discord
    await gateway.dispatchGatewayEvent('INTERACTION_CREATE', {
      id: '920000000000000018',
      token: 'tok_rol_remove',
      type: 2,
      guild_id: guildId,
      channel_id: generalCh,
      member: { user: { id: ownerId, username: 'Owner' }, roles: [], permissions: '0' },
      data: {
        name: 'rol',
        options: [
          { name: 'accion', value: 'remove' },
          { name: 'usuario', value: carlosId },
          { name: 'rol', value: rolePc },
          { name: 'motivo', value: 'Fin temporada' }
        ]
      }
    });
    assert.ok(
      calls.some(
        (c) => c.method === 'DELETE' && c.url.endsWith(`/guilds/${guildId}/members/${carlosId}/roles/${rolePc}`)
      ),
      '/rol remove debe ejecutar DELETE /members/{user}/roles/{role}'
    );
    assert.ok(
      calls.some(
        (c) =>
          c.url.includes('/webhooks/') &&
          c.url.includes('tok_rol_remove') &&
          String(c.body?.content || '').includes('retirado correctamente')
      )
    );

    // Error 403 por jerarquía superior debe reportarse claramente sin mentir
    await assert.rejects(
      () =>
        execInstance.execute({
          actionId: 'role_403',
          workspaceId: guildId,
          executorId: 'discord',
          name: 'discord:role_403',
          description: 'Rol jerarquía 403',
          status: 'Running' as never,
          parameters: {
            operation: 'manage_member_role',
            guildId,
            action: 'add',
            userId: carlosId,
            roleName: 'SuperAdmin'
          },
          createdAt: '',
          updatedAt: '',
          metadata: {}
        }),
      /POSICIONADO POR ENCIMA.*SuperAdmin/i
    );

    // Rol gestionado por bot/integración rechazado limpiamente
    await assert.rejects(
      () =>
        execInstance.execute({
          actionId: 'role_managed',
          workspaceId: guildId,
          executorId: 'discord',
          name: 'discord:role_managed',
          description: 'Rol gestionado',
          status: 'Running' as never,
          parameters: {
            operation: 'manage_member_role',
            guildId,
            action: 'add',
            userId: carlosId,
            roleName: 'BoosterBot'
          },
          createdAt: '',
          updatedAt: '',
          metadata: {}
        }),
      /gestionado automáticamente/i
    );

    // ------------------------------------------------------------------
    // TEST 9: Auto-Traducción ES <-> EN (Panel Pág 5, /traductor, filtros y menciones)
    // ------------------------------------------------------------------
    const trCalls: Array<{ text: string; targetLang: string }> = [];
    setDiscordTranslatorForTests(async ({ text, targetLang }) => {
      trCalls.push({ text, targetLang });
      if (targetLang === 'es') {
        return {
          targetLang: 'es',
          detectedLang: 'en',
          translatedText: text.replace('Hello everyone, where is the boss today?', 'Hola a todos, ¿dónde está el jefe hoy?').replace('Good luck [[ALPHA_TOK_0]]', 'Buena suerte [[ALPHA_TOK_0]]')
        };
      }
      return {
        targetLang: 'en',
        detectedLang: 'es',
        translatedText: text.includes('torneo')
          ? 'Does anyone know what time today\'s tournament starts?'
          : 'Welcome to the server [[ALPHA_TOK_0]]!'
      };
    });

    // Abrir página 5 desde navegación del menú /alpha-config y seleccionar canales hispanos/ingleses
    const page4Menu = buildDiscordConfigMenuPayload(guildId, 'TestGuild', discordGuildStore.getGuildConfig(guildId), 4);
    assert.ok(JSON.stringify(page4Menu.components).includes('alpha_cfg_page_5'));

    await gateway.dispatchGatewayEvent('INTERACTION_CREATE', {
      id: '920000000000000019',
      token: 'tok_tr_es',
      type: 3,
      guild_id: guildId,
      channel_id: generalCh,
      member: { user: { id: ownerId, username: 'Owner' }, roles: [], permissions: '0' },
      data: { custom_id: 'alpha_cfg_tr_es_chs', values: [spanishCh] }
    });
    await gateway.dispatchGatewayEvent('INTERACTION_CREATE', {
      id: '920000000000000020',
      token: 'tok_tr_en',
      type: 3,
      guild_id: guildId,
      channel_id: generalCh,
      member: { user: { id: ownerId, username: 'Owner' }, roles: [], permissions: '0' },
      data: { custom_id: 'alpha_cfg_tr_en_chs', values: [englishCh] }
    });

    // Configurar canal bilingüe mediante slash /traductor
    await gateway.dispatchGatewayEvent('INTERACTION_CREATE', {
      id: '920000000000000021',
      token: 'tok_tr_bi',
      type: 2,
      guild_id: guildId,
      channel_id: bilingualCh,
      member: { user: { id: ownerId, username: 'Owner' }, roles: [], permissions: '0' },
      data: {
        name: 'traductor',
        options: [{ name: 'accion', value: 'bilingual' }]
      }
    });

    // Exclusividad entre grupos (mover canal sin duplicarlo)
    const assignedConflictCheck = applyAutoTranslateChannelAssignment(
      discordGuildStore.getGuildConfig(guildId).autoTranslate,
      'spanish',
      [spanishCh, englishCh]
    );
    assert.strictEqual(assignedConflictCheck.englishChannelIds.includes(englishCh), false);

    // 9a. Mensaje en inglés dentro de canal hispano -> traduce al español referenciando mensaje
    const prevCalls = calls.length;
    await gateway.handleRawMessage(
      JSON.stringify({
        op: 0,
        s: 201,
        t: 'MESSAGE_CREATE',
        d: {
          id: '500000000000000001',
          guild_id: guildId,
          channel_id: spanishCh,
          content: 'Hello everyone, where is the boss today?',
          author: { id: carlosId, username: 'carlos_gamer', global_name: 'Carlos', bot: false },
          member: { roles: [], permissions: '0' }
        }
      })
    );
    const trEsPost = calls.slice(prevCalls).find((c) => c.method === 'POST' && c.url.endsWith(`/channels/${spanishCh}/messages`));
    assert.ok(trEsPost, 'Debe publicar traducción EN->ES en canal hispano');
    assert.ok(String(trEsPost!.body?.content || '').includes('🇪🇸 ES'));
    assert.strictEqual((trEsPost!.body?.message_reference as { message_id?: string })?.message_id, '500000000000000001');
    assert.strictEqual((trEsPost!.body?.allowed_mentions as { replied_user?: boolean })?.replied_user, false);

    // 9b. Mensaje ya en español dentro de canal hispano -> se ignora sin llamar al traductor
    const beforeSameLangCalls = trCalls.length;
    await gateway.handleRawMessage(
      JSON.stringify({
        op: 0,
        s: 202,
        t: 'MESSAGE_CREATE',
        d: {
          id: '500000000000000002',
          guild_id: guildId,
          channel_id: spanishCh,
          content: 'Hola chicos, ¿alguien quiere ir a por recursos ahora?',
          author: { id: carlosId, username: 'carlos_gamer', global_name: 'Carlos', bot: false },
          member: { roles: [], permissions: '0' }
        }
      })
    );
    assert.strictEqual(trCalls.length, beforeSameLangCalls, 'Mensaje en español en canal hispano NO debe llamar traductor');

    // 9c. Mensaje en español dentro de canal inglés -> traduce al inglés
    await gateway.handleRawMessage(
      JSON.stringify({
        op: 0,
        s: 203,
        t: 'MESSAGE_CREATE',
        d: {
          id: '500000000000000003',
          guild_id: guildId,
          channel_id: englishCh,
          content: '¿Alguien sabe a qué hora empieza el torneo de hoy?',
          author: { id: carlosId, username: 'carlos_gamer', global_name: 'Carlos', bot: false },
          member: { roles: [], permissions: '0' }
        }
      })
    );
    assert.ok(
      calls.some(
        (c) =>
          c.method === 'POST' &&
          c.url.endsWith(`/channels/${englishCh}/messages`) &&
          String(c.body?.content || '').includes('🇬🇧 EN')
      ),
      'Debe traducir ES->EN en canal inglés'
    );

    // 9d. Canal bilingüe conserva menciones <@id> y salta "gg", links y bots
    await gateway.handleRawMessage(
      JSON.stringify({
        op: 0,
        s: 204,
        t: 'MESSAGE_CREATE',
        d: {
          id: '500000000000000004',
          guild_id: guildId,
          channel_id: bilingualCh,
          content: `Good luck <@${carlosId}>`,
          author: { id: '600000000000000009', username: 'jugador', bot: false },
          member: { roles: [], permissions: '0' }
        }
      })
    );
    assert.ok(
      calls.some(
        (c) =>
          c.method === 'POST' &&
          c.url.endsWith(`/channels/${bilingualCh}/messages`) &&
          String(c.body?.content || '').includes(`Buena suerte <@${carlosId}>`)
      ),
      'Canal bilingüe debe traducir y preservar menciones <@id>'
    );

    const beforeNoiseCount = trCalls.length;
    for (const noise of [
      { id: '500000000000000005', content: 'gg', bot: false },
      { id: '500000000000000006', content: 'https://twitch.tv/lost', bot: false },
      { id: '500000000000000007', content: '!alpha status', bot: false },
      { id: '500000000000000008', content: 'Hello everyone, this is a bot!', bot: true }
    ]) {
      await gateway.handleRawMessage(
        JSON.stringify({
          op: 0,
          s: 210,
          t: 'MESSAGE_CREATE',
          d: {
            id: noise.id,
            guild_id: guildId,
            channel_id: bilingualCh,
            content: noise.content,
            author: { id: botId, username: 'Noise', bot: noise.bot },
            member: { roles: [], permissions: '0' }
          }
        })
      );
    }
    assert.strictEqual(trCalls.length, beforeNoiseCount, 'Bots, comandos, links y "gg" no deben traducirse');

    // ------------------------------------------------------------------
    // TEST 10: Auto-respuesta FAQ en chat abierto sin @mención, Responder sin @ping, y allowPublicChat:false
    // ------------------------------------------------------------------
    discordGuildStore.updateGuildConfig(guildId, {
      allowPublicChat: false,
      knowledgeFaq: {
        enabled: true,
        autoReplyInChat: true,
        entries: [
          {
            id: 'faq_limite_de_tribu',
            topic: 'Límite de Tribu',
            keywords: ['cuantos podemos ser en la tribu', 'limite de tribu', 'tribu', 'miembros tribu'],
            answer: 'Máximo 3 miembros activos por tribu.',
            updatedAt: new Date().toISOString()
          }
        ]
      }
    });

    // 10a. Jugador normal pregunta sin @mencionar en un canal normal -> responde automáticamente la FAQ
    const faqCallsBefore = calls.length;
    await gateway.handleRawMessage(
      JSON.stringify({
        op: 0,
        s: 220,
        t: 'MESSAGE_CREATE',
        d: {
          id: '500000000000000020',
          guild_id: guildId,
          channel_id: generalCh,
          content: 'cuantos podemos ser en la tribu?',
          author: { id: '600000000000000009', username: 'jugador', bot: false },
          member: { roles: [], permissions: '0' }
        }
      })
    );
    const faqAutoPost = calls.slice(faqCallsBefore).find(
      (c) =>
        c.method === 'POST' &&
        c.url.endsWith(`/channels/${generalCh}/messages`) &&
        String(c.body?.content || '').includes('Máximo 3 miembros activos por tribu')
    );
    assert.ok(faqAutoPost, 'Debe responder FAQ automáticamente en chat abierto sin @mención');
    assert.strictEqual(
      (faqAutoPost!.body?.message_reference as { message_id?: string })?.message_id,
      '500000000000000020'
    );

    // 10b. Cooldown evita spam inmediato en el mismo canal si repiten enseguida
    const faqCooldownBefore = calls.length;
    await gateway.handleRawMessage(
      JSON.stringify({
        op: 0,
        s: 221,
        t: 'MESSAGE_CREATE',
        d: {
          id: '500000000000000021',
          guild_id: guildId,
          channel_id: generalCh,
          content: 'cuantos caben por tribu?',
          author: { id: carlosId, username: 'carlos_gamer', bot: false },
          member: { roles: [], permissions: '0' }
        }
      })
    );
    assert.strictEqual(
      calls.slice(faqCooldownBefore).some((c) => c.method === 'POST' && c.url.endsWith(`/channels/${generalCh}/messages`)),
      false,
      'Cooldown debe evitar responder dos veces en segundos al mismo tema en el mismo canal'
    );

    // 10c. Jugador menciona a @Alpha con pregunta FAQ incluso con allowPublicChat:false -> responde FAQ sin candado
    const faqMentionBefore = calls.length;
    await gateway.handleRawMessage(
      JSON.stringify({
        op: 0,
        s: 222,
        t: 'MESSAGE_CREATE',
        d: {
          id: '500000000000000022',
          guild_id: guildId,
          channel_id: generalCh,
          content: `<@${botId}> cuantos podemos ser en la tribu?`,
          author: { id: '600000000000000009', username: 'jugador', bot: false },
          member: { roles: [], permissions: '0' }
        }
      })
    );
    assert.ok(
      calls
        .slice(faqMentionBefore)
        .some(
          (c) =>
            c.method === 'POST' &&
            c.url.endsWith(`/channels/${generalCh}/messages`) &&
            String(c.body?.content || '').includes('Máximo 3 miembros activos por tribu')
        ),
      'Mención de usuario no-admin con pregunta FAQ debe recibir respuesta en lugar de bloqueo'
    );

    // 10d. Frase casual no interrogativa ("mi tribu esta farmeando") NO debe disparar auto-FAQ
    assert.strictEqual(
      findDirectFaqAutoReplyMatch(
        discordGuildStore.getGuildConfig(guildId),
        'mi tribu esta farmeando metal cerca del pantano'
      ),
      null
    );

    // 10e. Citar/Responder a un mensaje del bot sin @ping en texto activa isReplyToBot (pasa si allowPublicChat:true o FAQ)
    const replyNoPingBefore = calls.length;
    await gateway.handleRawMessage(
      JSON.stringify({
        op: 0,
        s: 223,
        t: 'MESSAGE_CREATE',
        d: {
          id: '500000000000000023',
          guild_id: guildId,
          channel_id: generalCh,
          content: 'cuantos podemos ser en la tribu?',
          referenced_message: { author: { id: botId }, content: '¿En qué te ayudo?' },
          author: { id: '600000000000000009', username: 'jugador', bot: false },
          member: { roles: [], permissions: '0' }
        }
      })
    );
    assert.ok(
      calls
        .slice(replyNoPingBefore)
        .some(
          (c) =>
            c.method === 'POST' &&
            c.url.endsWith(`/channels/${generalCh}/messages`) &&
            String(c.body?.content || '').includes('Máximo 3 miembros activos por tribu')
        ),
      'Responder/citar al bot debe detectarse incluso sin @ping'
    );

    // 10f. Toggle Auto-Chat FAQ OFF en Página 4 desactiva respuesta espontánea sin mención
    await gateway.dispatchGatewayEvent('INTERACTION_CREATE', {
      id: '920000000000000025',
      token: 'tok_faq_auto_toggle',
      type: 3,
      guild_id: guildId,
      channel_id: generalCh,
      member: { user: { id: ownerId, username: 'Owner' }, roles: [], permissions: '0' },
      data: { custom_id: 'alpha_cfg_toggle_faq_autoreply' }
    });
    assert.strictEqual(discordGuildStore.getGuildConfig(guildId).knowledgeFaq.autoReplyInChat, false);

    // ------------------------------------------------------------------
    // TEST 11: Auto-Changelog Solo-Discord (/alpha-config Pág 6, /changelog, sin duplicar y solo cambios Discord)
    // ------------------------------------------------------------------
    const menuP5 = buildDiscordConfigMenuPayload(guildId, 'Lost Company', discordGuildStore.getGuildConfig(guildId), 5);
    const menuP6 = buildDiscordConfigMenuPayload(guildId, 'Lost Company', discordGuildStore.getGuildConfig(guildId), 6);
    assert.ok(JSON.stringify(menuP5.components).includes('alpha_cfg_page_6'));
    assert.ok(JSON.stringify(menuP6.components).includes('alpha_cfg_changelog_ch'));
    assert.ok(JSON.stringify(menuP6.components).includes('alpha_cfg_test_changelog'));

    // Política de seguridad: discord_configure_changelog exige confirmación en Desktop
    const clPolicy = capabilityPolicyEngine.evaluateTool({
      toolName: 'discord_configure_changelog',
      args: { guildId, channelId: streamCh, enabled: true },
      workspacePath: tmpDir
    });
    assert.strictEqual(clPolicy.decision, 'confirm');

    // Configurar canal de changelog mediante Página 6 del menú interactivo
    await gateway.dispatchGatewayEvent('INTERACTION_CREATE', {
      id: '920000000000000026',
      token: 'tok_cl_ch',
      type: 3,
      guild_id: guildId,
      channel_id: generalCh,
      member: { user: { id: ownerId, username: 'Owner' }, roles: [], permissions: '0' },
      data: { custom_id: 'alpha_cfg_changelog_ch', values: [streamCh] }
    });
    assert.strictEqual(discordGuildStore.getGuildConfig(guildId).changelog.enabled, true);
    assert.strictEqual(discordGuildStore.getGuildConfig(guildId).changelog.channelId, streamCh);

    // Botón Probar Último Changelog -> envía embed filtrado (solo Discord) sin bloquear auto-anuncio real
    const clPreviewBefore = calls.length;
    await gateway.dispatchGatewayEvent('INTERACTION_CREATE', {
      id: '920000000000000027',
      token: 'tok_cl_preview',
      type: 3,
      guild_id: guildId,
      channel_id: generalCh,
      member: { user: { id: ownerId, username: 'Owner' }, roles: [], permissions: '0' },
      data: { custom_id: 'alpha_cfg_test_changelog' }
    });
    const previewPost = calls
      .slice(clPreviewBefore)
      .find((c) => c.method === 'POST' && c.url.endsWith(`/channels/${streamCh}/messages`));
    assert.ok(previewPost, 'Debe enviar prueba del changelog solo-Discord al canal configurado');
    const previewEmbedStr = JSON.stringify(previewPost!.body || {});
    assert.ok(previewEmbedStr.includes(`v${getLatestDiscordChangelogEntry().version}`));
    assert.strictEqual(previewEmbedStr.includes('Android'), false, 'No debe filtrar cambios de Android/PC al canal Discord');

    // 11a. Si la versión nueva de Alpha NO toca Discord (ej. 0.9.99-pc-only) -> NO publica nada
    setChangelogVersionForTests('0.9.99-pc-only');
    const pcOnlyBefore = calls.length;
    await gateway.handleRawMessage(
      JSON.stringify({
        op: 0,
        s: 230,
        t: 'GUILD_CREATE',
        d: { id: guildId, name: 'Lost Company', owner_id: ownerId, member_count: 50 }
      })
    );
    assert.strictEqual(
      calls
        .slice(pcOnlyBefore)
        .some(
          (c) =>
            c.method === 'POST' &&
            c.url.endsWith(`/channels/${streamCh}/messages`) &&
            JSON.stringify(c.body || {}).includes('Nueva Actualización de Alpha Bot')
        ),
      false,
      'Versiones sin novedades de Discord NO deben publicar en Discord'
    );

    // 11b. Al detectar actualización v0.1.15 (con cambios de Discord) -> publica una sola vez y guarda lastAnnouncedVersion
    setChangelogVersionForTests('0.1.15');
    const v15Before = calls.length;
    await gateway.handleRawMessage(
      JSON.stringify({
        op: 0,
        s: 231,
        t: 'GUILD_CREATE',
        d: { id: guildId, name: 'Lost Company', owner_id: ownerId, member_count: 50 }
      })
    );
    assert.ok(
      calls
        .slice(v15Before)
        .some(
          (c) =>
            c.method === 'POST' &&
            c.url.endsWith(`/channels/${streamCh}/messages`) &&
            JSON.stringify(c.body || {}).includes('Nueva Actualización de Alpha Bot · v0.1.15')
        ),
      'Debe anunciar automáticamente las novedades de Discord al detectar nueva versión'
    );
    assert.strictEqual(discordGuildStore.getGuildConfig(guildId).changelog.lastAnnouncedVersion, '0.1.15');

    // Reinicio posterior en la misma versión NO duplica
    const repeatBootBefore = calls.length;
    await gateway.handleRawMessage(
      JSON.stringify({
        op: 0,
        s: 232,
        t: 'GUILD_CREATE',
        d: { id: guildId, name: 'Lost Company', owner_id: ownerId, member_count: 50 }
      })
    );
    assert.strictEqual(
      calls
        .slice(repeatBootBefore)
        .some(
          (c) =>
            c.method === 'POST' &&
            c.url.endsWith(`/channels/${streamCh}/messages`) &&
            JSON.stringify(c.body || {}).includes('Nueva Actualización de Alpha Bot')
        ),
      false,
      'No debe repetir el anuncio en reinicios posteriores de la misma versión'
    );

    // Slash /changelog desactivar & estado funciona sin errores
    await gateway.dispatchGatewayEvent('INTERACTION_CREATE', {
      id: '920000000000000028',
      token: 'tok_cl_off',
      type: 2,
      guild_id: guildId,
      channel_id: generalCh,
      member: { user: { id: ownerId, username: 'Owner' }, roles: [], permissions: '0' },
      data: { name: 'changelog', options: [{ name: 'accion', value: 'desactivar' }] }
    });
    assert.strictEqual(discordGuildStore.getGuildConfig(guildId).changelog.enabled, false);

    setChangelogVersionForTests(null);

    gateway.stop(true);
    console.log('✅ Discord Auto-Mod, Live Streams, Tickets, Temp Voice, Role Panels, Live Roles (/rol), Auto-Translate (/traductor ES<->EN), FAQ Auto-Chat, Update Changelog & Banners tests passed! Calls:', calls.length);
  } finally {
    DiscordBannerEngine.setFrameRenderer(null);
    DiscordExecutor.setBannerArtGeneratorForTests(null);
    discordGuildStore.setStorePathForTests(null);
    DiscordExecutor.setFetchForTests(null);
    DiscordExecutor.setTokenResolverForTests(null);
    resetAutoModRuntimeState();
    resetCommunityRuntimeState();
    resetStreamMonitorCacheForTests();
    resetTranslatorRuntimeState();
    resetChangelogRuntimeState();
    try {
      fs.rmSync(tmpDir, { recursive: true, force: true });
    } catch {}
  }
}

runTests().catch((err) => {
  console.error('❌ Discord Community & Streams test failed:', err);
  process.exit(1);
});
