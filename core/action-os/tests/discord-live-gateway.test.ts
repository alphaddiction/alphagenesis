import assert from 'assert';
import fs from 'fs';
import os from 'os';
import path from 'path';
import '../../genesis-core/index';
import { ActionToolBridge } from '../bridge/action-tool-bridge';
import { DiscordExecutor, DiscordFetchProvider } from '../executors/discord-executor';
import { DiscordBannerEngine } from '../discord/discord-banner-engine';
import {
  discordGuildStore,
  isDiscordMemberAdminAuthorized
} from '../discord/discord-guild-store';
import {
  buildDiscordConfigMenuPayload,
  DiscordGatewayBotService,
  DiscordGatewaySocketLike
} from '../discord/discord-gateway-bot';
import { capabilityPolicyEngine } from '../../security-os/policy-engine';

function mockJson(data: unknown, status = 200): Response {
  if (status === 204) {
    return new Response(null, { status: 204 });
  }
  return new Response(JSON.stringify(data), {
    status,
    headers: { 'Content-Type': 'application/json' }
  });
}

async function runTests() {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'alpha-discord-live-'));
  const storePath = path.join(tmpDir, 'guild-settings.json');
  discordGuildStore.setStorePathForTests(storePath);

  const apiCalls: Array<{
    url: string;
    method: string;
    reason?: string;
    isMultipart: boolean;
    body?: Record<string, unknown>;
  }> = [];

  try {
    // 1. Verificar generación de banner animado GIF89a y estático PNG
    const animatedGif = await DiscordBannerEngine.renderBanner({
      title: 'LOST COMPANY',
      subtitle: 'Pantano Primal Evolved',
      badgeText: 'OFICIAL',
      theme: 'primal_swamp',
      animated: true,
      width: 360,
      height: 160,
      frameCount: 4
    });
    assert.strictEqual(animatedGif.mimeType, 'image/gif');
    assert.strictEqual(animatedGif.animated, true);
    assert.strictEqual(animatedGif.frameCount, 4);
    assert.strictEqual(animatedGif.buffer.subarray(0, 6).toString('ascii'), 'GIF89a');
    assert.ok(animatedGif.buffer.includes(Buffer.from('NETSCAPE2.0', 'ascii')));
    assert.strictEqual(animatedGif.buffer[animatedGif.buffer.length - 1], 0x3b);
    // Contar Image Descriptors (0x2C) dentro del flujo para confirmar múltiples frames
    let imgDescriptors = 0;
    for (let i = 0; i < animatedGif.buffer.length; i++) {
      if (animatedGif.buffer[i] === 0x2c && i > 780) imgDescriptors++;
    }
    assert.ok(imgDescriptors >= 4, `GIF debe tener 4 descriptores de imagen, vistos: ${imgDescriptors}`);

    const staticPng = await DiscordBannerEngine.renderBanner({
      title: 'NORMAS',
      theme: 'obsidian_purple',
      animated: false,
      width: 360,
      height: 160
    });
    assert.strictEqual(staticPng.mimeType, 'image/png');
    assert.strictEqual(staticPng.animated, false);
    assert.deepStrictEqual(
      Array.from(staticPng.buffer.subarray(0, 8)),
      [137, 80, 78, 71, 13, 10, 26, 10]
    );

    // 2. Verificar políticas estrictas de moderación en Desktop
    const modPolicy = await capabilityPolicyEngine.evaluateTool({
      toolName: 'discord_moderate_member',
      args: { guildId: '333333333333333333', userId: '888888888888888888', action: 'ban' },
      workspacePath: process.cwd(),
      requestId: 'req-mod-pol'
    });
    assert.strictEqual(modPolicy.decision, 'confirm');
    assert.strictEqual(modPolicy.allowSession, false);
    assert.strictEqual(modPolicy.requiresConfirmation, true);

    const purgePolicy = await capabilityPolicyEngine.evaluateTool({
      toolName: 'discord_purge_messages',
      args: { channelId: '444444444444444444', count: 15 },
      workspacePath: process.cwd(),
      requestId: 'req-purge-pol'
    });
    assert.strictEqual(purgePolicy.decision, 'confirm');
    assert.strictEqual(purgePolicy.allowSession, false);

    // 3. Mock HTTP para moderación, purge, banner multipart, interacción y gateway
    const fakeFetch: DiscordFetchProvider = async (url, init) => {
      const urlStr = String(url);
      const method = String(init?.method || 'GET').toUpperCase();
      const headers = (init?.headers || {}) as Record<string, string>;
      const isMultipart = typeof FormData !== 'undefined' && init?.body instanceof FormData;
      let parsedBody: Record<string, unknown> | undefined;
      if (!isMultipart && typeof init?.body === 'string') {
        try {
          parsedBody = JSON.parse(init.body) as Record<string, unknown>;
        } catch {}
      }

      apiCalls.push({
        url: urlStr,
        method,
        reason: headers['X-Audit-Log-Reason'],
        isMultipart,
        body: parsedBody
      });

      if (urlStr.endsWith('/gateway/bot')) {
        return mockJson({ url: 'wss://gateway.discord.gg' });
      }
      if (urlStr.includes('/commands') && method === 'PUT') {
        return mockJson([]);
      }
      if (urlStr.includes('/messages?limit=') && method === 'GET') {
        const recentTs = new Date(Date.now() - 60000).toISOString();
        const oldTs = new Date(Date.now() - 25 * 24 * 60 * 60 * 1000).toISOString();
        return mockJson([
          { id: '701', timestamp: recentTs },
          { id: '702', timestamp: recentTs },
          { id: '703', timestamp: oldTs } // > 14 días, debe filtrarse
        ]);
      }
      if (urlStr.includes('/bulk-delete') && method === 'POST') {
        return mockJson(null, 204);
      }
      if (urlStr.includes('/interactions/') && urlStr.endsWith('/callback')) {
        return mockJson(null, 204);
      }
      if (urlStr.includes('/roles/') && method === 'PUT') {
        return mockJson(null, 204);
      }
      if (urlStr.includes('/messages') && method === 'POST') {
        return mockJson({ id: '991122334455667788' });
      }
      if (urlStr.includes('/guilds/333333333333333333/members/888888888888888888')) {
        return mockJson({ ok: true });
      }
      if (urlStr.includes('/guilds/333333333333333333') && method === 'PATCH' && parsedBody?.banner) {
        return mockJson({ message: 'Missing BANNER feature (Boost Level 2 required)' }, 400);
      }
      return mockJson({ ok: true });
    };

    DiscordExecutor.setFetchForTests(fakeFetch);
    DiscordExecutor.setTokenResolverForTests(() => 'Bot test_live_bot_token');
    ActionToolBridge.resetSessionApprovals();
    ActionToolBridge.setApprovalHandler(async () => 'allow_once');

    // Probar purge filtrando mensajes viejos > 14 días
    const purgeRes = await ActionToolBridge.executeTool(
      'discord_purge_messages',
      { channelId: '444444444444444444', count: 10 },
      process.cwd(),
      'req-purge-exec'
    );
    assert.strictEqual(purgeRes.success, true);
    assert.strictEqual(purgeRes.data.deletedCount, 2);

    // Probar moderación timeout con Audit Log reason
    const timeoutRes = await ActionToolBridge.executeTool(
      'discord_moderate_member',
      {
        guildId: '333333333333333333',
        userId: '888888888888888888',
        action: 'timeout',
        durationMinutes: 15,
        reason: 'Spam en general'
      },
      process.cwd(),
      'req-timeout-exec'
    );
    assert.strictEqual(timeoutRes.success, true);
    const modCall = apiCalls.find((c) => c.url.includes('/members/888888888888888888'));
    assert.ok(modCall && modCall.reason?.includes('Spam'));

    // Probar banner via ActionToolBridge con fallback de Boost hacia canal y multipart
    const bannerBridgeRes = await ActionToolBridge.executeTool(
      'discord_create_banner',
      {
        title: 'LOST COMPANY',
        theme: 'primal_swamp',
        animated: true,
        guildId: '333333333333333333',
        channelId: '444444444444444444',
        applyAs: 'guild_banner'
      },
      process.cwd(),
      'req-banner-exec'
    );
    assert.strictEqual(bannerBridgeRes.success, true);
    assert.strictEqual(bannerBridgeRes.data.bannerAppliedToGuild, false);
    assert.ok(bannerBridgeRes.data.warning);
    assert.strictEqual(bannerBridgeRes.data.base64, undefined, 'No debe filtrar base64 al contexto LLM');
    const multipartCall = apiCalls.find((c) => c.isMultipart && c.url.includes('/channels/444444444444444444/messages'));
    assert.ok(multipartCall, 'Debe haber enviado el banner animado via multipart/form-data');

    // 4. Probar Gateway Bot en vivo simulado: Identificación, Menú /alpha-config, Roles, Entradas, Salidas y Chat
    const gateway = new DiscordGatewayBotService();
    const sentFrames: Array<{ op: number; d: any }> = [];
    let mockSocket!: DiscordGatewaySocketLike;

    gateway.setFetchForTests(fakeFetch);
    gateway.setWebSocketFactoryForTests(() => {
      mockSocket = {
        readyState: 1,
        onopen: null,
        onmessage: null,
        onerror: null,
        onclose: null,
        send: (raw) => {
          sentFrames.push(JSON.parse(raw));
        },
        close: () => {}
      };
      return mockSocket;
    });

    await gateway.start('Bot test_live_bot_token');
    // Simular Hello OP 10
    await gateway.handleRawMessage(JSON.stringify({ op: 10, d: { heartbeat_interval: 45000 } }));
    const identifyFrame = sentFrames.find((f) => f.op === 2);
    assert.ok(identifyFrame, 'Debe enviar OP 2 Identify tras Hello');
    // Comprobar intents GUILD_MEMBERS (2) y MESSAGE_CONTENT (32768)
    assert.ok((identifyFrame.d.intents & (1 << 1)) !== 0);
    assert.ok((identifyFrame.d.intents & (1 << 15)) !== 0);

    // Simular READY + GUILD_CREATE
    await gateway.handleRawMessage(
      JSON.stringify({
        op: 0,
        s: 1,
        t: 'READY',
        d: {
          session_id: 'sess_123',
          user: { id: '222222222222222222', username: 'AlphaBot' }
        }
      })
    );
    await gateway.handleRawMessage(
      JSON.stringify({
        op: 0,
        s: 2,
        t: 'GUILD_CREATE',
        d: {
          id: '333333333333333333',
          name: 'Lost Company',
          owner_id: '100000000000000001',
          member_count: 10
        }
      })
    );
    assert.strictEqual(gateway.getStatus().state, 'online');
    assert.strictEqual(gateway.getStatus().connectedGuildsCount, 1);

    // Comprobar que un usuario sin rol es rechazado en /alpha-config y en chat de comandos
    const memberNoRoleAuth = isDiscordMemberAdminAuthorized({
      userId: '500000000000000005',
      guildOwnerId: '100000000000000001',
      memberPermissions: '0',
      memberRoleIds: ['111'],
      guildConfig: discordGuildStore.getGuildConfig('333333333333333333')
    });
    assert.strictEqual(memberNoRoleAuth, false);

    // Simular que el dueño configura dentro de Discord el canal de entradas, salidas, modlogs, auto-rol y rol admin
    await gateway.dispatchGatewayEvent('INTERACTION_CREATE', {
      id: '910000000000000001',
      token: 'int_tok_1',
      type: 3,
      guild_id: '333333333333333333',
      channel_id: '444444444444444444',
      member: { user: { id: '100000000000000001', username: 'Owner' }, roles: [], permissions: '0' },
      data: { custom_id: 'alpha_cfg_welcome_ch', values: ['777111111111111111'] }
    });
    await gateway.dispatchGatewayEvent('INTERACTION_CREATE', {
      id: '910000000000000002',
      token: 'int_tok_2',
      type: 3,
      guild_id: '333333333333333333',
      channel_id: '444444444444444444',
      member: { user: { id: '100000000000000001', username: 'Owner' }, roles: [], permissions: '0' },
      data: { custom_id: 'alpha_cfg_goodbye_ch', values: ['777222222222222222'] }
    });
    await gateway.dispatchGatewayEvent('INTERACTION_CREATE', {
      id: '910000000000000003',
      token: 'int_tok_3',
      type: 3,
      guild_id: '333333333333333333',
      channel_id: '444444444444444444',
      member: { user: { id: '100000000000000001', username: 'Owner' }, roles: [], permissions: '0' },
      data: { custom_id: 'alpha_cfg_admin_roles', values: ['888111222333444555'] }
    });
    await gateway.dispatchGatewayEvent('INTERACTION_CREATE', {
      id: '910000000000000004',
      token: 'int_tok_4',
      type: 3,
      guild_id: '333333333333333333',
      channel_id: '444444444444444444',
      member: { user: { id: '100000000000000001', username: 'Owner' }, roles: [], permissions: '0' },
      data: { custom_id: 'alpha_cfg_autorole', values: ['999111222333444555'] }
    });

    // Probar slash command /autorol añadiendo un segundo Auto-Rol al entrar
    await gateway.dispatchGatewayEvent('INTERACTION_CREATE', {
      id: '910000000000000006',
      token: 'int_tok_autorol_cmd',
      type: 2,
      guild_id: '333333333333333333',
      channel_id: '444444444444444444',
      member: { user: { id: '100000000000000001', username: 'Owner' }, roles: [], permissions: '0' },
      data: {
        name: 'autorol',
        options: [
          { name: 'accion', value: 'agregar' },
          { name: 'rol', value: '999222333444555666' }
        ]
      }
    });

    const savedCfg = discordGuildStore.getGuildConfig('333333333333333333');
    assert.strictEqual(savedCfg.welcomeChannelId, '777111111111111111');
    assert.strictEqual(savedCfg.welcomeEnabled, true);
    assert.strictEqual(savedCfg.goodbyeChannelId, '777222222222222222');
    assert.strictEqual(savedCfg.goodbyeEnabled, true);
    assert.deepStrictEqual(savedCfg.adminRoleIds, ['888111222333444555']);
    assert.strictEqual(savedCfg.autoRoleEnabled, true);
    assert.deepStrictEqual(savedCfg.autoRoleIds, ['999111222333444555', '999222333444555666']);
    assert.strictEqual(savedCfg.autoRoleId, '999111222333444555');

    // Construir payload del menú y verificar 5 ActionRows interactivas
    const menuPayload = buildDiscordConfigMenuPayload('333333333333333333', 'Lost Company', savedCfg, 1);
    assert.strictEqual(menuPayload.components.length, 5);

    // Usuario sin rol autorizado intenta pulsar el menú -> rechazado con flags: 64 y sin modificar config
    await gateway.dispatchGatewayEvent('INTERACTION_CREATE', {
      id: '910000000000000005',
      token: 'int_tok_denied',
      type: 3,
      guild_id: '333333333333333333',
      channel_id: '444444444444444444',
      member: { user: { id: '500000000000000005', username: 'Intruso' }, roles: ['111'], permissions: '0' },
      data: { custom_id: 'alpha_cfg_toggle_welcome' }
    });
    assert.strictEqual(discordGuildStore.getGuildConfig('333333333333333333').welcomeEnabled, true);
    const deniedCallback = apiCalls.find((c) => c.url.includes('910000000000000005'));
    assert.strictEqual((deniedCallback?.body?.data as { flags?: number })?.flags, 64);

    // Entrada y salida de jugador (GUILD_MEMBER_ADD & GUILD_MEMBER_REMOVE) -> debe asignar ambos Auto-Roles
    await gateway.dispatchGatewayEvent('GUILD_MEMBER_ADD', {
      guild_id: '333333333333333333',
      user: { id: '600000000000000001', username: 'SupervivienteX' }
    });
    const autoRoleCall = apiCalls.find((c) =>
      c.url.includes('/guilds/333333333333333333/members/600000000000000001/roles/999111222333444555')
    );
    const autoRoleCall2 = apiCalls.find((c) =>
      c.url.includes('/guilds/333333333333333333/members/600000000000000001/roles/999222333444555666')
    );
    assert.ok(autoRoleCall && autoRoleCall2, 'Debe asignar ambos Auto-Roles al entrar');

    // Miembro recién unido que acaba de aceptar verificación de reglas (GUILD_MEMBER_UPDATE pending:false)
    await gateway.dispatchGatewayEvent('GUILD_MEMBER_UPDATE', {
      guild_id: '333333333333333333',
      pending: false,
      joined_at: new Date().toISOString(),
      roles: [],
      user: { id: '600000000000000002', username: 'RecienVerificado' }
    });
    const delayedAutoRoleCall = apiCalls.find((c) =>
      c.url.includes('/guilds/333333333333333333/members/600000000000000002/roles/999111222333444555')
    );
    assert.ok(delayedAutoRoleCall, 'Debe asignar Auto-Rol tras superar screening (GUILD_MEMBER_UPDATE)');
    const welcomeCall = apiCalls.find((c) => c.url.includes('/channels/777111111111111111/messages'));
    assert.ok(welcomeCall, 'Debe enviar bienvenida al canal de entradas');

    await gateway.dispatchGatewayEvent('GUILD_MEMBER_REMOVE', {
      guild_id: '333333333333333333',
      user: { id: '600000000000000001', username: 'SupervivienteX' }
    });
    const goodbyeCall = apiCalls.find((c) => c.url.includes('/channels/777222222222222222/messages'));
    assert.ok(goodbyeCall, 'Debe enviar salida al canal de despedidas');

    // Chat con Alpha desde dentro de Discord verificando autorización por el rol configurado
    let aiPromptInvoked = false;
    gateway.setAiRunnerForTests(async ({ prompt, isAuthorizedAdmin }) => {
      aiPromptInvoked = true;
      assert.strictEqual(isAuthorizedAdmin, true);
      assert.match(prompt, /crea canal/i);
      return { text: 'Canal de soporte creado correctamente.', attachments: [] };
    });

    // Sin rol -> NO invoca IA
    await gateway.dispatchGatewayEvent('MESSAGE_CREATE', {
      guild_id: '333333333333333333',
      channel_id: '444444444444444444',
      author: { id: '500000000000000005', username: 'NormalUser' },
      member: { roles: ['111'], permissions: '0' },
      content: '!alpha crea canal soporte'
    });
    assert.strictEqual(aiPromptInvoked, false);

    // Con rol configurado ('888111222333444555') -> SÍ invoca IA y responde en Discord
    await gateway.dispatchGatewayEvent('MESSAGE_CREATE', {
      guild_id: '333333333333333333',
      channel_id: '444444444444444444',
      author: { id: '700000000000000007', username: 'ModConRol' },
      member: { roles: ['888111222333444555'], permissions: '0' },
      content: '!alpha crea canal soporte'
    });
    assert.strictEqual(aiPromptInvoked, true);
    const botReply = apiCalls.find(
      (c) => c.url.includes('/channels/444444444444444444/messages') && c.body?.content === 'Canal de soporte creado correctamente.'
    );
    assert.ok(botReply);

    // 5. Verificar /ayuda + lectura comunitaria para jugadores sin admin y bloqueo estricto de /automod y modales <= 45 chars
    const repoRootDir = path.resolve(__dirname, '..', '..', '..');
    const discordDir = path.join(repoRootDir, 'core', 'action-os', 'discord');
    for (const fileName of fs.readdirSync(discordDir)) {
      if (!fileName.endsWith('.ts')) continue;
      const src = fs.readFileSync(path.join(discordDir, fileName), 'utf8');
      const labelMatches = [...src.matchAll(/label:\s*'([^']+)'/g)];
      for (const m of labelMatches) {
        assert.ok(
          m[1].length >= 1 && m[1].length <= 45,
          `Label > 45 chars en ${fileName}: "${m[1]}" (${m[1].length})`
        );
      }
    }

    // Jugador normal puede usar /ayuda y /tablon listar pero NO /automod
    const beforeHelpCalls = apiCalls.length;
    await gateway.dispatchGatewayEvent('INTERACTION_CREATE', {
      id: '980000000000000001',
      token: 'tok_help_player',
      type: 2,
      guild_id: '333333333333333333',
      channel_id: '444444444444444444',
      member: { user: { id: '799000000000000001', username: 'PlayerTest' }, roles: [], permissions: '0' },
      data: { name: 'ayuda', options: [] }
    });
    const helpReply = apiCalls
      .slice(beforeHelpCalls)
      .find((c) => c.url.includes('/interactions/980000000000000001/'));
    const helpData = (helpReply?.body?.data || {}) as { embeds?: unknown[] };
    assert.ok(Array.isArray(helpData.embeds) && helpData.embeds.length === 1);

    const beforePlayerTablonCalls = apiCalls.length;
    await gateway.dispatchGatewayEvent('INTERACTION_CREATE', {
      id: '980000000000000002',
      token: 'tok_tablon_list_player',
      type: 2,
      guild_id: '333333333333333333',
      channel_id: '444444444444444444',
      member: { user: { id: '799000000000000001', username: 'PlayerTest' }, roles: [], permissions: '0' },
      data: { name: 'tablon', options: [{ name: 'accion', value: 'listar' }] }
    });
    const tablonListReply = apiCalls
      .slice(beforePlayerTablonCalls)
      .find((c) => c.url.includes('/interactions/980000000000000002/'));
    const tablonData = (tablonListReply?.body?.data || {}) as { content?: string };
    assert.strictEqual(String(tablonData.content || '').includes('🔒'), false);

    const beforePlayerAutomodCalls = apiCalls.length;
    await gateway.dispatchGatewayEvent('INTERACTION_CREATE', {
      id: '980000000000000003',
      token: 'tok_automod_blocked',
      type: 2,
      guild_id: '333333333333333333',
      channel_id: '444444444444444444',
      member: { user: { id: '799000000000000001', username: 'PlayerTest' }, roles: [], permissions: '0' },
      data: { name: 'automod', options: [{ name: 'accion', value: 'activar' }] }
    });
    const automodBlockedReply = apiCalls
      .slice(beforePlayerAutomodCalls)
      .find((c) => c.url.includes('/interactions/980000000000000003/'));
    const automodData = (automodBlockedReply?.body?.data || {}) as { content?: string };
    assert.ok(String(automodData.content || '').includes('🔒'));

    // Admin sí activa AutoMod por slash command /automod
    await gateway.dispatchGatewayEvent('INTERACTION_CREATE', {
      id: '980000000000000004',
      token: 'tok_automod_admin',
      type: 2,
      guild_id: '333333333333333333',
      channel_id: '444444444444444444',
      member: { user: { id: '700000000000000007', username: 'ModConRol' }, roles: ['888111222333444555'], permissions: '0' },
      data: { name: 'automod', options: [{ name: 'accion', value: 'antiscam' }, { name: 'activado', value: true }] }
    });
    assert.strictEqual(discordGuildStore.getGuildConfig('333333333333333333').autoMod.enabled, true);

    // Jugador normal pidiendo por chat gestionar su tribu SÍ puede entrar sin admin (isSafePlayerToolIntent)
    aiPromptInvoked = false;
    await gateway.dispatchGatewayEvent('MESSAGE_CREATE', {
      guild_id: '333333333333333333',
      channel_id: '444444444444444444',
      author: { id: '799000000000000001', username: 'PlayerTest' },
      member: { roles: [], permissions: '0' },
      content: '!alpha registra mi tribu Raptores'
    });
    assert.strictEqual(aiPromptInvoked, true);

    // Las herramientas de chat de jugador permiten tribus/alianzas/comunidad pero bloquean herramientas admin
    const { DISCORD_PLAYER_CHAT_TOOLS } = await import('../discord/discord-gateway-bot');
    assert.deepStrictEqual(
      DISCORD_PLAYER_CHAT_TOOLS.map((t) => t.name),
      ['discord_player_tribes', 'discord_manage_alliances', 'discord_player_community']
    );
    await assert.rejects(
      async () =>
        await (gateway as any).executeScopedToolInDiscord({
          guildId: '333333333333333333',
          channelId: '444444444444444444',
          moderatorId: '799000000000000001',
          isAuthorizedAdmin: false,
          toolName: 'discord_manage_channels',
          args: { operation: 'create', name: 'ilegal' },
          attachmentsOut: []
        }),
      /Permiso denegado/
    );
    const helpToolRes = (await (gateway as any).executeScopedToolInDiscord({
      guildId: '333333333333333333',
      channelId: '444444444444444444',
      moderatorId: '799000000000000001',
      isAuthorizedAdmin: false,
      toolName: 'discord_player_community',
      args: { operation: 'help' },
      attachmentsOut: []
    })) as { help?: { title?: string } };
    assert.ok(String(helpToolRes?.help?.title || '').includes('Guía'));

    // Detección limpia de error 4014 Disallowed Intents
    mockSocket.onclose?.({ code: 4014, reason: 'Disallowed intent(s)' });
    assert.strictEqual(gateway.getStatus().intentsError, true);
    assert.strictEqual(gateway.getStatus().state, 'error');

    gateway.stop(true);

    // 6. Verificar una vez más privacidad absoluta en README.md y HelpConsentsModal.tsx
    const rootDir = path.resolve(__dirname, '..', '..', '..');
    assert.strictEqual(/discord/i.test(fs.readFileSync(path.join(rootDir, 'README.md'), 'utf8')), false);
    assert.strictEqual(
      /discord/i.test(
        fs.readFileSync(path.join(rootDir, 'src', 'components', 'alpha', 'HelpConsentsModal.tsx'), 'utf8')
      ),
      false
    );

    console.log('✅ Discord Live Gateway, Moderation, Config Menu & Animated Banner tests passed! API calls:', apiCalls.length);
  } finally {
    discordGuildStore.setStorePathForTests(null);
    DiscordExecutor.setFetchForTests(null);
    DiscordExecutor.setTokenResolverForTests(null);
    ActionToolBridge.resetSessionApprovals();
    ActionToolBridge.setApprovalHandler(null);
    try {
      fs.rmSync(tmpDir, { recursive: true, force: true });
    } catch {}
  }
}

runTests().catch((err) => {
  console.error('❌ Discord Live Gateway test failed:', err);
  process.exit(1);
});
