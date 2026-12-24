import { IToolDeclaration } from '../../ai-provider-os/types';
import { serviceRegistry } from '../../genesis-core/service-registry';
import { DiscordExecutor, DiscordFetchProvider } from '../executors/discord-executor';
import { DiscordBannerEngine } from './discord-banner-engine';
import {
  discordGuildStore,
  formatMemberEventTemplate,
  IDiscordGuildConfig,
  isDiscordMemberAdminAuthorized
} from './discord-guild-store';

export interface DiscordGatewaySocketLike {
  readyState: number;
  onopen: ((ev: unknown) => void) | null;
  onmessage: ((ev: { data: unknown }) => void) | null;
  onerror: ((ev: unknown) => void) | null;
  onclose: ((ev: { code?: number; reason?: string }) => void) | null;
  send(data: string): void;
  close(code?: number, reason?: string): void;
}

export type DiscordWebSocketFactory = (url: string) => DiscordGatewaySocketLike;

export interface IDiscordGatewayStatus {
  state: 'offline' | 'connecting' | 'online' | 'error';
  botId: string;
  botUsername: string;
  intentsError: boolean;
  lastError: string;
  connectedGuildsCount: number;
  connectedGuilds: Array<{ id: string; name: string; memberCount: number }>;
  lastEventAt: string;
  pingMs: number | null;
}

interface CachedGuildInfo {
  id: string;
  name: string;
  ownerId: string;
  memberCount: number;
}

interface DiscordInteractionUser {
  id: string;
  username?: string;
  global_name?: string;
  avatar?: string;
  bot?: boolean;
}

interface DiscordInteractionMember {
  user?: DiscordInteractionUser;
  roles?: string[];
  permissions?: string;
  nick?: string;
}

const DISCORD_GATEWAY_INTENTS =
  (1 << 0) | // GUILDS
  (1 << 1) | // GUILD_MEMBERS (Privileged: Entradas/Salidas y Auto-Rol)
  (1 << 2) | // GUILD_MODERATION
  (1 << 9) | // GUILD_MESSAGES
  (1 << 15); // MESSAGE_CONTENT (Privileged: Leer chat de comandos @Alpha / !alpha)

const DISCORD_SCOPED_CHAT_TOOLS: IToolDeclaration[] = [
  {
    name: 'discord_inspect_server',
    description:
      'Inspecciona la estructura actual de ESTE servidor de Discord (roles, categorías y canales existentes con sus IDs).',
    parameters: { type: 'OBJECT', properties: {} }
  },
  {
    name: 'discord_read_messages',
    description: 'Lee mensajes recientes de un canal concreto de este servidor.',
    parameters: {
      type: 'OBJECT',
      properties: {
        channelId: { type: 'STRING', description: 'ID del canal (si se omite, el canal actual).' },
        limit: { type: 'NUMBER', description: 'Cantidad (1 a 50, defecto 15).' }
      }
    }
  },
  {
    name: 'discord_build_server_blueprint',
    description:
      'Construye o estructura en este servidor roles (con colores y permisos), categorías, canales (text, voice, announcement, forum), visibilidad y mensajes/embeds iniciales fijados.',
    parameters: {
      type: 'OBJECT',
      properties: {
        serverName: { type: 'STRING' },
        description: { type: 'STRING' },
        cleanExistingChannels: { type: 'BOOLEAN' },
        roles: {
          type: 'ARRAY',
          items: {
            type: 'OBJECT',
            properties: {
              name: { type: 'STRING' },
              color: { type: 'STRING' },
              hoist: { type: 'BOOLEAN' },
              mentionable: { type: 'BOOLEAN' },
              permissions: { type: 'STRING' }
            },
            required: ['name']
          }
        },
        categories: {
          type: 'ARRAY',
          items: {
            type: 'OBJECT',
            properties: {
              name: { type: 'STRING' },
              visibility: { type: 'STRING' },
              allowedRoles: { type: 'ARRAY', items: { type: 'STRING' } },
              channels: {
                type: 'ARRAY',
                items: {
                  type: 'OBJECT',
                  properties: {
                    name: { type: 'STRING' },
                    type: { type: 'STRING' },
                    topic: { type: 'STRING' },
                    slowmodeSeconds: { type: 'NUMBER' },
                    userLimit: { type: 'NUMBER' },
                    visibility: { type: 'STRING' },
                    allowedRoles: { type: 'ARRAY', items: { type: 'STRING' } },
                    initialMessage: {
                      type: 'OBJECT',
                      properties: {
                        content: { type: 'STRING' },
                        pin: { type: 'BOOLEAN' },
                        embeds: {
                          type: 'ARRAY',
                          items: {
                            type: 'OBJECT',
                            properties: {
                              title: { type: 'STRING' },
                              description: { type: 'STRING' },
                              color: { type: 'STRING' },
                              footer: { type: 'STRING' }
                            }
                          }
                        }
                      }
                    }
                  },
                  required: ['name']
                }
              }
            },
            required: ['name', 'channels']
          }
        }
      },
      required: ['categories']
    }
  },
  {
    name: 'discord_create_role',
    description: 'Crea un rol en este servidor de Discord.',
    parameters: {
      type: 'OBJECT',
      properties: {
        name: { type: 'STRING' },
        color: { type: 'STRING' },
        hoist: { type: 'BOOLEAN' },
        mentionable: { type: 'BOOLEAN' },
        permissions: { type: 'STRING' }
      },
      required: ['name']
    }
  },
  {
    name: 'discord_create_channel',
    description: 'Crea una categoría o canal en este servidor de Discord.',
    parameters: {
      type: 'OBJECT',
      properties: {
        name: { type: 'STRING' },
        type: { type: 'STRING' },
        categoryId: { type: 'STRING' },
        categoryName: { type: 'STRING' },
        topic: { type: 'STRING' },
        slowmodeSeconds: { type: 'NUMBER' },
        userLimit: { type: 'NUMBER' },
        visibility: { type: 'STRING' },
        allowedRoles: { type: 'ARRAY', items: { type: 'STRING' } }
      },
      required: ['name']
    }
  },
  {
    name: 'discord_update_channel_or_role',
    description: 'Modifica un canal, rol o los metadatos de este servidor.',
    parameters: {
      type: 'OBJECT',
      properties: {
        targetType: { type: 'STRING', description: '"guild", "role" o "channel".' },
        targetId: { type: 'STRING', description: 'ID del canal, rol o servidor.' },
        name: { type: 'STRING' },
        description: { type: 'STRING' },
        topic: { type: 'STRING' },
        color: { type: 'STRING' },
        hoist: { type: 'BOOLEAN' },
        permissions: { type: 'STRING' },
        slowmodeSeconds: { type: 'NUMBER' },
        categoryId: { type: 'STRING' }
      },
      required: ['targetType', 'targetId']
    }
  },
  {
    name: 'discord_send_message',
    description: 'Publica un mensaje o embed decorado en un canal de este servidor.',
    parameters: {
      type: 'OBJECT',
      properties: {
        channelId: { type: 'STRING' },
        content: { type: 'STRING' },
        pin: { type: 'BOOLEAN' },
        embeds: {
          type: 'ARRAY',
          items: {
            type: 'OBJECT',
            properties: {
              title: { type: 'STRING' },
              description: { type: 'STRING' },
              color: { type: 'STRING' },
              footer: { type: 'STRING' }
            }
          }
        }
      },
      required: ['channelId']
    }
  },
  {
    name: 'discord_delete_resource',
    description: 'Elimina un canal o rol concreto de este servidor.',
    parameters: {
      type: 'OBJECT',
      properties: {
        resourceType: { type: 'STRING', description: '"channel" o "role".' },
        targetId: { type: 'STRING' }
      },
      required: ['resourceType', 'targetId']
    }
  },
  {
    name: 'discord_moderate_member',
    description:
      'Aplica moderación real a un miembro de este servidor: "timeout" (silenciar X minutos), "untimeout", "kick", "ban", "unban" o "warn".',
    parameters: {
      type: 'OBJECT',
      properties: {
        userId: { type: 'STRING', description: 'ID numérico del usuario a moderar.' },
        action: { type: 'STRING', description: '"timeout", "untimeout", "kick", "ban", "unban" o "warn".' },
        durationMinutes: { type: 'NUMBER', description: 'Minutos de timeout (ej: 10, 60).' },
        reason: { type: 'STRING', description: 'Motivo de moderación.' }
      },
      required: ['userId', 'action']
    }
  },
  {
    name: 'discord_purge_messages',
    description: 'Borra rápidamente entre 1 y 100 mensajes recientes de un canal.',
    parameters: {
      type: 'OBJECT',
      properties: {
        channelId: { type: 'STRING' },
        count: { type: 'NUMBER' }
      },
      required: ['channelId', 'count']
    }
  },
  {
    name: 'discord_create_banner',
    description:
      'Genera un banner visual decorado o animado (.gif animado en bucle o .png de alta definición) con el texto y estilo pedido y lo publica en Discord o lo aplica como icono/banner del servidor.',
    parameters: {
      type: 'OBJECT',
      properties: {
        title: { type: 'STRING', description: 'Título principal en el banner (ej: "LOST COMPANY", "BIENVENIDA").' },
        subtitle: { type: 'STRING', description: 'Subtítulo o lema opcional.' },
        badgeText: { type: 'STRING', description: 'Etiqueta superior corta opcional.' },
        theme: {
          type: 'STRING',
          description: '"primal_swamp", "cyber_neon", "obsidian_purple", "molten_gold", "emerald_forest", "crimson_raid" o "custom".'
        },
        accentColor: { type: 'STRING', description: 'Color HEX opcional para el brillo (#14b8a6).' },
        primaryColor: { type: 'STRING', description: 'Color HEX oscuro opcional para fondo (#07110d).' },
        animated: { type: 'BOOLEAN', description: 'true (defecto) para banner GIF animado, false para PNG estático.' },
        animationStyle: { type: 'STRING', description: '"pulse_aura", "shimmer_scan", "embers_drift" o "fog_glow".' },
        motif: { type: 'STRING', description: '"swamp_ruins", "obelisk", "shield", "fangs", "circuit", "crown" o "none".' },
        channelId: { type: 'STRING', description: 'Canal donde publicar el banner (por defecto canal actual).' },
        applyAs: { type: 'STRING', description: '"channel", "guild_banner", "guild_icon" o "both".' },
        pin: { type: 'BOOLEAN' }
      },
      required: ['title']
    }
  },
  {
    name: 'discord_open_config_menu',
    description:
      'Abre en este canal de Discord el menú interactivo de configuración (canales de entrada/salida, autorol, logs, roles con permiso y textos).',
    parameters: { type: 'OBJECT', properties: {} }
  },
  {
    name: 'discord_configure_guild',
    description:
      'Guarda configuración de Alpha para este servidor: Auto-Rol automático al entrar un jugador (autoRoleIds / autoRoleEnabled), canal de bienvenidas, canal de salidas, canal de logs, roles administradores de Alpha y textos.',
    parameters: {
      type: 'OBJECT',
      properties: {
        autoRoleIds: {
          type: 'ARRAY',
          description: 'Lista de IDs de roles que Alpha dará automáticamente cuando entre un jugador.',
          items: { type: 'STRING' }
        },
        autoRoleEnabled: { type: 'BOOLEAN', description: 'Activar (true) o desactivar (false) el autorol al entrar.' },
        welcomeEnabled: { type: 'BOOLEAN' },
        welcomeChannelId: { type: 'STRING' },
        goodbyeEnabled: { type: 'BOOLEAN' },
        goodbyeChannelId: { type: 'STRING' },
        modLogChannelId: { type: 'STRING' },
        adminRoleIds: { type: 'ARRAY', items: { type: 'STRING' } },
        welcomeTitle: { type: 'STRING' },
        welcomeMessage: { type: 'STRING' },
        goodbyeTitle: { type: 'STRING' },
        goodbyeMessage: { type: 'STRING' },
        welcomeSendBanner: { type: 'BOOLEAN' },
        allowPublicChat: { type: 'BOOLEAN' }
      }
    }
  }
];

function buildSlashCommandDefinitions() {
  return [
    {
      name: 'alpha',
      type: 1,
      description: 'Pide a Alpha que edite canales/roles, cree banners o responda en Discord',
      options: [
        {
          name: 'mensaje',
          type: 3,
          description: 'Instrucción o petición para Alpha',
          required: true
        }
      ]
    },
    {
      name: 'alpha-config',
      type: 1,
      description: 'Abre el menú interactivo de configuración de Alpha dentro de Discord'
    },
    {
      name: 'autorol',
      type: 1,
      description: 'Configura el rol automático que Alpha da a cada jugador al entrar',
      options: [
        {
          name: 'accion',
          type: 3,
          description: 'Qué hacer con el autorol de entrada',
          required: false,
          choices: [
            { name: 'Establecer / Añadir rol al entrar', value: 'agregar' },
            { name: 'Quitar este rol del autorol', value: 'quitar' },
            { name: 'Activar autorol', value: 'activar' },
            { name: 'Desactivar autorol', value: 'desactivar' },
            { name: 'Limpiar todos los autoroles', value: 'limpiar' }
          ]
        },
        { name: 'rol', type: 8, description: 'Rol a asignar automáticamente al entrar', required: false }
      ]
    },
    {
      name: 'mod',
      type: 1,
      description: 'Herramientas rápidas de moderación de Alpha',
      options: [
        {
          name: 'accion',
          type: 3,
          description: 'Acción a aplicar',
          required: true,
          choices: [
            { name: 'Silenciar (Timeout)', value: 'timeout' },
            { name: 'Quitar Silencio', value: 'untimeout' },
            { name: 'Expulsar (Kick)', value: 'kick' },
            { name: 'Banear (Ban)', value: 'ban' },
            { name: 'Desbanear (Unban)', value: 'unban' },
            { name: 'Advertir (Warn)', value: 'warn' },
            { name: 'Limpiar Mensajes (Purge)', value: 'purge' }
          ]
        },
        { name: 'usuario', type: 6, description: 'Miembro objetivo', required: false },
        { name: 'duracion_minutos', type: 4, description: 'Duración del silencio en minutos (defecto 10)', required: false },
        { name: 'cantidad_mensajes', type: 4, description: 'Mensajes a borrar (1-100, solo purge)', required: false },
        { name: 'razon', type: 3, description: 'Motivo de la acción', required: false }
      ]
    },
    {
      name: 'banner',
      type: 1,
      description: 'Genera un banner animado o decorado dentro del canal de Discord',
      options: [
        { name: 'titulo', type: 3, description: 'Texto principal del banner', required: true },
        { name: 'subtitulo', type: 3, description: 'Subtítulo opcional', required: false },
        {
          name: 'tema',
          type: 3,
          description: 'Estilo visual',
          required: false,
          choices: [
            { name: 'Pantano Primal', value: 'primal_swamp' },
            { name: 'Cyber Neon', value: 'cyber_neon' },
            { name: 'Obsidiana Morada', value: 'obsidian_purple' },
            { name: 'Oro Fundido', value: 'molten_gold' },
            { name: 'Bosque Esmeralda', value: 'emerald_forest' },
            { name: 'Carmesí Raid', value: 'crimson_raid' }
          ]
        },
        { name: 'animado', type: 5, description: 'GIF animado en bucle (true por defecto)', required: false },
        {
          name: 'aplicar',
          type: 3,
          description: 'Dónde aplicarlo',
          required: false,
          choices: [
            { name: 'Enviar al canal', value: 'channel' },
            { name: 'Banner del servidor (requiere Boost Nivel 2)', value: 'guild_banner' },
            { name: 'Icono del servidor', value: 'guild_icon' },
            { name: 'Servidor + Canal', value: 'both' }
          ]
        }
      ]
    }
  ];
}

export function buildDiscordConfigMenuPayload(
  guildId: string,
  guildName: string,
  cfg: IDiscordGuildConfig,
  page: 1 | 2 = 1
): { embeds: unknown[]; components: unknown[] } {
  const adminRolesText =
    cfg.adminRoleIds.length > 0
      ? cfg.adminRoleIds.map((id) => `<@&${id}>`).join(', ')
      : 'Solo Dueño del Servidor y Administradores';
  const welcomeStatus = cfg.welcomeEnabled ? 'ON' : 'OFF';
  const goodbyeStatus = cfg.goodbyeEnabled ? 'ON' : 'OFF';
  const welcomeChannelText = cfg.welcomeChannelId ? `<#${cfg.welcomeChannelId}>` : 'Sin seleccionar';
  const goodbyeChannelText = cfg.goodbyeChannelId ? `<#${cfg.goodbyeChannelId}>` : 'Sin seleccionar';
  const modLogText = cfg.modLogChannelId ? `<#${cfg.modLogChannelId}>` : 'Sin seleccionar';
  const configuredAutoRoles =
    Array.isArray(cfg.autoRoleIds) && cfg.autoRoleIds.length > 0
      ? cfg.autoRoleIds
      : cfg.autoRoleId
        ? [cfg.autoRoleId]
        : [];
  const autoRoleText =
    configuredAutoRoles.length > 0
      ? `${configuredAutoRoles.map((id) => `<@&${id}>`).join(', ')} (${cfg.autoRoleEnabled !== false ? 'ON' : 'OFF'})`
      : 'Ninguno (OFF)';
  const cmdChannelText = cfg.commandChannelId ? `<#${cfg.commandChannelId}>` : 'Solo mención @Alpha o !alpha';

  const embed = {
    title: `⚙️ Menú de Configuración de Alpha · ${guildName || 'Servidor'}`,
    description:
      page === 1
        ? 'Configura directamente desde Discord los canales de **Entradas/Salidas**, el **canal de Logs**, y qué **Roles** pueden editar el servidor y moderar hablando con Alpha.'
        : 'Ajustes avanzados de **Auto-Rol de entrada**, **canal dedicado de chat IA**, **banners automáticos** y textos personalizados.',
    color: 0x6366f1,
    fields: [
      { name: '🛡️ Roles Autorizados (Editar/Mod)', value: adminRolesText, inline: false },
      { name: '📥 Canal Entradas (Bienvenida)', value: `${welcomeChannelText} (${welcomeStatus})`, inline: true },
      { name: '📤 Canal Salidas (Despedida)', value: `${goodbyeChannelText} (${goodbyeStatus})`, inline: true },
      { name: '⚖️ Canal Logs Moderación', value: modLogText, inline: true },
      { name: '🎖️ Auto-Rol al Entrar', value: autoRoleText, inline: true },
      { name: '💬 Canal IA / Chat Público', value: `${cmdChannelText} · Público: ${cfg.allowPublicChat ? 'ON' : 'OFF'}`, inline: true }
    ],
    footer: { text: `Alpha Control Panel · Servidor ${guildId} · Página ${page}/2` }
  };

  if (page === 2) {
    return {
      embeds: [embed],
      components: [
        {
          type: 1,
          components: [
            {
              type: 6, // Role Select (hasta 5 autoroles)
              custom_id: 'alpha_cfg_autorole',
              placeholder: 'Seleccionar Auto-Rol(es) automáticos al entrar un jugador...',
              min_values: 0,
              max_values: 5
            }
          ]
        },
        {
          type: 1,
          components: [
            {
              type: 8, // Channel Select
              custom_id: 'alpha_cfg_cmd_ch',
              placeholder: 'Canal dedicado donde Alpha responde sin @mención...',
              channel_types: [0, 5],
              min_values: 0,
              max_values: 1
            }
          ]
        },
        {
          type: 1,
          components: [
            {
              type: 2,
              style: cfg.autoRoleEnabled && configuredAutoRoles.length > 0 ? 3 : 2,
              label: `Auto-Rol: ${cfg.autoRoleEnabled && configuredAutoRoles.length > 0 ? 'ON' : 'OFF'}`,
              custom_id: 'alpha_cfg_toggle_autorole'
            },
            {
              type: 2,
              style: cfg.welcomeSendBanner ? 3 : 2,
              label: `Banner Bienvenida: ${cfg.welcomeSendBanner ? 'ON' : 'OFF'}`,
              custom_id: 'alpha_cfg_toggle_welcome_banner'
            },
            {
              type: 2,
              style: cfg.allowPublicChat ? 3 : 2,
              label: `Chat Público: ${cfg.allowPublicChat ? 'ON' : 'OFF'}`,
              custom_id: 'alpha_cfg_toggle_public_chat'
            },
            {
              type: 2,
              style: 1,
              label: 'Editar Textos',
              custom_id: 'alpha_cfg_open_modal'
            },
            {
              type: 2,
              style: 2,
              label: '← Menú',
              custom_id: 'alpha_cfg_page_1'
            }
          ]
        }
      ]
    };
  }

  return {
    embeds: [embed],
    components: [
      {
        type: 1,
        components: [
          {
            type: 8, // Channel Select
            custom_id: 'alpha_cfg_welcome_ch',
            placeholder: '📥 Seleccionar canal de Bienvenidas (cuando entra un jugador)...',
            channel_types: [0, 5],
            min_values: 0,
            max_values: 1
          }
        ]
      },
      {
        type: 1,
        components: [
          {
            type: 8, // Channel Select
            custom_id: 'alpha_cfg_goodbye_ch',
            placeholder: '📤 Seleccionar canal de Salidas (cuando sale un jugador)...',
            channel_types: [0, 5],
            min_values: 0,
            max_values: 1
          }
        ]
      },
      {
        type: 1,
        components: [
          {
            type: 8, // Channel Select
            custom_id: 'alpha_cfg_modlog_ch',
            placeholder: '⚖️ Seleccionar canal de Logs de Moderación...',
            channel_types: [0, 5],
            min_values: 0,
            max_values: 1
          }
        ]
      },
      {
        type: 1,
        components: [
          {
            type: 6, // Role Select
            custom_id: 'alpha_cfg_admin_roles',
            placeholder: '🛡️ Elegir Rol(es) con permiso para editar Discord con Alpha...',
            min_values: 0,
            max_values: 5
          }
        ]
      },
      {
        type: 1,
        components: [
          {
            type: 2,
            style: cfg.welcomeEnabled ? 3 : 2,
            label: `Bienvenidas: ${welcomeStatus}`,
            custom_id: 'alpha_cfg_toggle_welcome'
          },
          {
            type: 2,
            style: cfg.goodbyeEnabled ? 3 : 2,
            label: `Salidas: ${goodbyeStatus}`,
            custom_id: 'alpha_cfg_toggle_goodbye'
          },
          {
            type: 2,
            style: 1,
            label: 'Auto-Rol, Chat y Textos →',
            custom_id: 'alpha_cfg_page_2'
          },
          {
            type: 2,
            style: 2,
            label: 'Probar Entrada/Salida',
            custom_id: 'alpha_cfg_test_welcome_leave'
          }
        ]
      }
    ]
  };
}

function buildAvatarUrl(user: DiscordInteractionUser | undefined): string | undefined {
  if (!user?.id) return undefined;
  if (user.avatar) {
    return `https://cdn.discordapp.com/avatars/${user.id}/${user.avatar}.png?size=256`;
  }
  return undefined;
}

function splitDiscordText(text: string, maxLen = 1900): string[] {
  const raw = String(text || '').trim();
  if (!raw) return ['Listo.'];
  const chunks: string[] = [];
  let cursor = 0;
  while (cursor < raw.length) {
    chunks.push(raw.slice(cursor, cursor + maxLen));
    cursor += maxLen;
  }
  return chunks;
}

export class DiscordGatewayBotService {
  private token = '';
  private socket: DiscordGatewaySocketLike | null = null;
  private heartbeatTimer: ReturnType<typeof setInterval> | null = null;
  private reconnectTimer: ReturnType<typeof setTimeout> | null = null;
  private stoppedManually = true;
  private lastSeq: number | null = null;
  private sessionId = '';
  private resumeGatewayUrl = '';
  private reconnectAttempts = 0;
  private commandsRegistered = false;
  private lastHeartbeatSentAt = 0;
  private guilds = new Map<string, CachedGuildInfo>();
  private channelHistory = new Map<string, Array<{ role: 'user' | 'assistant'; content: string }>>();

  private customWsFactory: DiscordWebSocketFactory | null = null;
  private customFetch: DiscordFetchProvider | null = null;
  private customAiRunner:
    | ((params: {
        guildId: string;
        channelId: string;
        prompt: string;
        isAuthorizedAdmin: boolean;
        authorName: string;
        history: Array<{ role: 'user' | 'assistant'; content: string }>;
      }) => Promise<{ text: string; attachments: Array<{ buffer: Buffer; filename: string; mimeType: string }> }>)
    | null = null;

  private status: IDiscordGatewayStatus = {
    state: 'offline',
    botId: '',
    botUsername: '',
    intentsError: false,
    lastError: '',
    connectedGuildsCount: 0,
    connectedGuilds: [],
    lastEventAt: '',
    pingMs: null
  };

  public setWebSocketFactoryForTests(factory: DiscordWebSocketFactory | null): void {
    this.customWsFactory = factory;
  }

  public setFetchForTests(fetchFn: DiscordFetchProvider | null): void {
    this.customFetch = fetchFn;
  }

  public setAiRunnerForTests(
    runner:
      | ((params: {
          guildId: string;
          channelId: string;
          prompt: string;
          isAuthorizedAdmin: boolean;
          authorName: string;
          history: Array<{ role: 'user' | 'assistant'; content: string }>;
        }) => Promise<{ text: string; attachments: Array<{ buffer: Buffer; filename: string; mimeType: string }> }>)
      | null
  ): void {
    this.customAiRunner = runner;
  }

  public getStatus(): IDiscordGatewayStatus {
    const guildList = Array.from(this.guilds.values()).map((g) => ({
      id: g.id,
      name: g.name,
      memberCount: g.memberCount
    }));
    return {
      ...this.status,
      connectedGuildsCount: guildList.length,
      connectedGuilds: guildList
    };
  }

  public async start(rawToken: string): Promise<IDiscordGatewayStatus> {
    const cleanToken = String(rawToken || '')
      .trim()
      .replace(/^Bot\s+/i, '')
      .trim();
    if (!cleanToken) {
      this.status = {
        ...this.status,
        state: 'error',
        lastError: 'Falta Bot Token de Discord.'
      };
      return this.getStatus();
    }

    // Si ya está online con el mismo token, no reiniciar innecesariamente
    if (
      !this.stoppedManually &&
      this.token === cleanToken &&
      this.socket &&
      (this.status.state === 'online' || this.status.state === 'connecting')
    ) {
      return this.getStatus();
    }

    this.stop(true);
    this.token = cleanToken;
    this.stoppedManually = false;
    this.commandsRegistered = false;
    this.status = {
      ...this.status,
      state: 'connecting',
      intentsError: false,
      lastError: ''
    };

    try {
      const wsUrl =
        this.resumeGatewayUrl ||
        (await DiscordExecutor.getGatewayBotUrl(cleanToken, this.customFetch || undefined));
      await this.connectSocket(wsUrl);
    } catch (err: unknown) {
      this.status = {
        ...this.status,
        state: 'error',
        lastError: err instanceof Error ? err.message : 'No se pudo conectar al Gateway de Discord.'
      };
      this.scheduleReconnect();
    }
    return this.getStatus();
  }

  public stop(clearSession = true): IDiscordGatewayStatus {
    this.stoppedManually = true;
    if (this.heartbeatTimer) {
      clearInterval(this.heartbeatTimer);
      this.heartbeatTimer = null;
    }
    if (this.reconnectTimer) {
      clearTimeout(this.reconnectTimer);
      this.reconnectTimer = null;
    }
    if (this.socket) {
      try {
        this.socket.close(1000, 'Alpha Discord Gateway stopped');
      } catch {}
      this.socket = null;
    }
    if (clearSession) {
      this.sessionId = '';
      this.lastSeq = null;
      this.resumeGatewayUrl = '';
      this.guilds.clear();
    }
    this.status = {
      ...this.status,
      state: 'offline',
      pingMs: null
    };
    return this.getStatus();
  }

  private async connectSocket(wsUrl: string): Promise<void> {
    const factory: DiscordWebSocketFactory =
      this.customWsFactory ||
      ((u: string) => new globalThis.WebSocket(u) as unknown as DiscordGatewaySocketLike);

    const sock = factory(wsUrl);
    this.socket = sock;

    sock.onmessage = (ev) => {
      void this.handleRawMessage(ev?.data);
    };

    sock.onerror = () => {
      if (!this.stoppedManually && this.status.state !== 'error') {
        this.status.lastError = 'Error de socket en Gateway Discord.';
      }
    };

    sock.onclose = (ev) => {
      if (this.heartbeatTimer) {
        clearInterval(this.heartbeatTimer);
        this.heartbeatTimer = null;
      }
      if (this.socket === sock) {
        this.socket = null;
      }
      if (this.stoppedManually) {
        this.status.state = 'offline';
        return;
      }

      const code = Number(ev?.code || 0);
      if (code === 4014) {
        this.stoppedManually = true;
        this.status = {
          ...this.status,
          state: 'error',
          intentsError: true,
          lastError:
            'Discord cerró la conexión (4014: Intents no autorizados). Activa "Server Members Intent" y "Message Content Intent" en Discord Developer Portal -> Bot -> Privileged Gateway Intents.'
        };
        return;
      }

      if (code === 4004) {
        this.stoppedManually = true;
        this.status = {
          ...this.status,
          state: 'error',
          lastError: 'Bot Token rechazado por Discord Gateway (4004).'
        };
        return;
      }

      if (code === 4007 || code === 4009) {
        this.sessionId = '';
        this.lastSeq = null;
      }

      this.status.state = 'connecting';
      this.scheduleReconnect();
    };
  }

  private scheduleReconnect(): void {
    if (this.stoppedManually || this.reconnectTimer) return;
    this.reconnectAttempts = Math.min(this.reconnectAttempts + 1, 6);
    const delayMs = Math.min(2000 * Math.pow(2, this.reconnectAttempts - 1), 45000);
    this.reconnectTimer = setTimeout(() => {
      this.reconnectTimer = null;
      if (this.stoppedManually || !this.token) return;
      const targetUrl = this.resumeGatewayUrl || 'wss://gateway.discord.gg/?v=10&encoding=json';
      void this.connectSocket(targetUrl);
    }, delayMs);
  }

  private sendGatewayPayload(op: number, d: unknown): void {
    if (!this.socket) return;
    try {
      this.socket.send(JSON.stringify({ op, d }));
    } catch {}
  }

  private startHeartbeat(intervalMs: number): void {
    if (this.heartbeatTimer) {
      clearInterval(this.heartbeatTimer);
    }
    const safeInterval = Math.max(5000, Number(intervalMs) || 41250);
    this.heartbeatTimer = setInterval(() => {
      this.lastHeartbeatSentAt = Date.now();
      this.sendGatewayPayload(1, this.lastSeq);
    }, safeInterval);
  }

  // Exponer también para pruebas unitarias deterministas
  public async handleRawMessage(rawData: unknown): Promise<void> {
    let payloadStr = '';
    if (typeof rawData === 'string') {
      payloadStr = rawData;
    } else if (rawData instanceof ArrayBuffer) {
      payloadStr = Buffer.from(rawData).toString('utf8');
    } else if (Buffer.isBuffer(rawData)) {
      payloadStr = rawData.toString('utf8');
    } else {
      payloadStr = String(rawData || '');
    }

    let frame: { op?: number; t?: string; s?: number; d?: Record<string, unknown> } = {};
    try {
      frame = JSON.parse(payloadStr);
    } catch {
      return;
    }

    if (typeof frame.s === 'number') {
      this.lastSeq = frame.s;
    }

    const op = frame.op;
    if (op === 10) {
      const interval = Number((frame.d as { heartbeat_interval?: number })?.heartbeat_interval || 41250);
      this.startHeartbeat(interval);
      if (this.sessionId && this.lastSeq !== null) {
        this.sendGatewayPayload(6, {
          token: this.token,
          session_id: this.sessionId,
          seq: this.lastSeq
        });
      } else {
        this.sendGatewayPayload(2, {
          token: this.token,
          intents: DISCORD_GATEWAY_INTENTS,
          properties: {
            os: process.platform,
            browser: 'alpha-genesis',
            device: 'alpha-genesis'
          }
        });
      }
      return;
    }

    if (op === 11) {
      if (this.lastHeartbeatSentAt > 0) {
        this.status.pingMs = Date.now() - this.lastHeartbeatSentAt;
      }
      return;
    }

    if (op === 1) {
      this.sendGatewayPayload(1, this.lastSeq);
      return;
    }

    if (op === 7) {
      if (this.socket) {
        try {
          this.socket.close(4000, 'Reconnect requested');
        } catch {}
      }
      return;
    }

    if (op === 9) {
      const resumable = Boolean(frame.d);
      if (!resumable) {
        this.sessionId = '';
        this.lastSeq = null;
      }
      setTimeout(() => {
        if (!this.stoppedManually) {
          this.sendGatewayPayload(2, {
            token: this.token,
            intents: DISCORD_GATEWAY_INTENTS,
            properties: { os: process.platform, browser: 'alpha-genesis', device: 'alpha-genesis' }
          });
        }
      }, 1500);
      return;
    }

    if (op === 0 && frame.t) {
      this.status.lastEventAt = new Date().toISOString();
      await this.dispatchGatewayEvent(frame.t, frame.d || {});
    }
  }

  public async dispatchGatewayEvent(eventType: string, data: Record<string, unknown>): Promise<void> {
    switch (eventType) {
      case 'READY': {
        const user = data.user as { id?: string; username?: string; global_name?: string } | undefined;
        this.sessionId = String(data.session_id || '');
        if (data.resume_gateway_url) {
          this.resumeGatewayUrl = `${String(data.resume_gateway_url).replace(/\/+$/, '')}/?v=10&encoding=json`;
        }
        this.reconnectAttempts = 0;
        const botId = String(user?.id || '');
        const botUsername = String(user?.global_name || user?.username || 'Alpha Bot');
        this.status = {
          ...this.status,
          state: 'online',
          botId,
          botUsername,
          intentsError: false,
          lastError: ''
        };
        if (botId && !this.commandsRegistered) {
          this.commandsRegistered = true;
          try {
            await DiscordExecutor.registerApplicationCommands(
              this.token,
              botId,
              buildSlashCommandDefinitions(),
              undefined,
              this.customFetch || undefined
            );
          } catch {}
        }
        break;
      }

      case 'GUILD_CREATE':
      case 'GUILD_UPDATE': {
        const gid = String(data.id || '');
        if (!gid) break;
        const gName = String(data.name || 'Servidor Discord');
        this.guilds.set(gid, {
          id: gid,
          name: gName,
          ownerId: String(data.owner_id || ''),
          memberCount: Number(data.member_count || this.guilds.get(gid)?.memberCount || 0)
        });
        discordGuildStore.updateGuildConfig(gid, { guildName: gName });
        break;
      }

      case 'GUILD_DELETE': {
        const gid = String(data.id || '');
        if (gid) this.guilds.delete(gid);
        break;
      }

      case 'GUILD_MEMBER_ADD': {
        await this.handleMemberJoin(data);
        break;
      }

      case 'GUILD_MEMBER_UPDATE': {
        await this.handleMemberUpdateAutoRole(data);
        break;
      }

      case 'GUILD_MEMBER_REMOVE': {
        await this.handleMemberLeave(data);
        break;
      }

      case 'MESSAGE_CREATE': {
        await this.handleMessageCreate(data);
        break;
      }

      case 'INTERACTION_CREATE': {
        await this.handleInteractionCreate(data);
        break;
      }
    }
  }

  private async assignAutoRolesToMember(
    guildId: string,
    userId: string,
    autoRoleIds: string[],
    currentMemberRoles: string[]
  ): Promise<void> {
    const existingSet = new Set((currentMemberRoles || []).map((r) => String(r).trim()));
    for (const roleId of autoRoleIds) {
      const cleanRoleId = String(roleId || '').trim();
      if (!cleanRoleId || existingSet.has(cleanRoleId)) continue;
      try {
        await DiscordExecutor.assignMemberRole(
          this.token,
          guildId,
          userId,
          cleanRoleId,
          'Auto-rol automático de entrada asignado por Alpha',
          this.customFetch || undefined
        );
      } catch (err: unknown) {
        const cfg = discordGuildStore.getGuildConfig(guildId);
        if (cfg.modLogChannelId) {
          const msg = err instanceof Error ? err.message : 'Error asignando rol';
          try {
            await DiscordExecutor.apiRequest(
              this.token,
              `/channels/${cfg.modLogChannelId}/messages`,
              {
                method: 'POST',
                body: {
                  content: `⚠️ No pude asignar automáticamente el rol <@&${cleanRoleId}> a <@${userId}> (${msg}). Comprueba que el rol del Bot está por encima en Ajustes del Servidor -> Roles.`
                }
              },
              this.customFetch || undefined
            );
          } catch {}
        }
      }
    }
  }

  private async handleMemberUpdateAutoRole(data: Record<string, unknown>): Promise<void> {
    const guildId = String(data.guild_id || '');
    const user = data.user as DiscordInteractionUser | undefined;
    if (!guildId || !user?.id || user.bot || data.pending === true) return;

    // Solo aplicar autorol diferido si el miembro acaba de unirse hace poco (< 10 min)
    // para evitar re-asignarlo si un moderador lo retiró manualmente semanas después.
    const joinedAtMs = data.joined_at ? Date.parse(String(data.joined_at)) : NaN;
    if (!Number.isFinite(joinedAtMs) || Date.now() - joinedAtMs > 10 * 60 * 1000) {
      return;
    }

    const cfg = discordGuildStore.getGuildConfig(guildId);
    if (cfg.autoRoleEnabled === false) return;
    const autoRolesToApply =
      cfg.autoRoleIds && cfg.autoRoleIds.length > 0
        ? cfg.autoRoleIds
        : cfg.autoRoleId
          ? [cfg.autoRoleId]
          : [];
    if (autoRolesToApply.length === 0) return;

    const memberRoles = Array.isArray(data.roles) ? data.roles.map((r) => String(r)) : [];
    await this.assignAutoRolesToMember(guildId, user.id, autoRolesToApply, memberRoles);
  }

  private async handleMemberJoin(data: Record<string, unknown>, isTestPreview = false): Promise<void> {
    const guildId = String(data.guild_id || '');
    if (!guildId) return;
    const user = data.user as DiscordInteractionUser | undefined;
    if (!user?.id || user.bot) return;

    const cached = this.guilds.get(guildId);
    if (cached && !isTestPreview) {
      cached.memberCount = (cached.memberCount || 0) + 1;
    }

    const cfg = discordGuildStore.getGuildConfig(guildId, cached?.name);
    const serverName = cached?.name || cfg.guildName || 'el servidor';
    const memberCount = cached?.memberCount || 1;
    const username = user.global_name || user.username || 'Jugador';
    const userMention = `<@${user.id}>`;

    const autoRolesToApply =
      cfg.autoRoleEnabled !== false
        ? cfg.autoRoleIds && cfg.autoRoleIds.length > 0
          ? cfg.autoRoleIds
          : cfg.autoRoleId
            ? [cfg.autoRoleId]
            : []
        : [];

    if (autoRolesToApply.length > 0 && !isTestPreview && data.pending !== true) {
      await this.assignAutoRolesToMember(guildId, user.id, autoRolesToApply, []);
    }

    if (!cfg.welcomeEnabled || !cfg.welcomeChannelId) {
      return;
    }

    const title = formatMemberEventTemplate(cfg.welcomeTitle, {
      userMention,
      username,
      serverName,
      memberCount
    });
    const description = formatMemberEventTemplate(cfg.welcomeMessage, {
      userMention,
      username,
      serverName,
      memberCount
    });
    const avatarUrl = buildAvatarUrl(user);

    if (cfg.welcomeSendBanner) {
      try {
        const rendered = await DiscordBannerEngine.renderBanner({
          title: `BIENVENIDO ${username.toUpperCase()}`,
          subtitle: serverName,
          badgeText: isTestPreview ? 'PRUEBA DE BIENVENIDA' : `MIEMBRO #${memberCount}`,
          theme: 'primal_swamp',
          animated: true
        });
        await DiscordExecutor.sendMultipartMessage(
          this.token,
          cfg.welcomeChannelId,
          {
            content: userMention,
            embeds: [
              {
                title: isTestPreview ? `🧪 [PRUEBA] ${title}` : title,
                description,
                color: '#10b981',
                thumbnailUrl: avatarUrl,
                imageUrl: `attachment://${rendered.filename}`,
                footer: `Entradas · ID ${user.id}`
              }
            ],
            filename: rendered.filename,
            fileBuffer: rendered.buffer,
            mimeType: rendered.mimeType
          },
          this.customFetch || undefined
        );
        return;
      } catch {}
    }

    await DiscordExecutor.apiRequest(
      this.token,
      `/channels/${cfg.welcomeChannelId}/messages`,
      {
        method: 'POST',
        body: {
          content: userMention,
          embeds: [
            {
              title: isTestPreview ? `🧪 [PRUEBA] ${title}` : title,
              description,
              color: 0x10b981,
              ...(avatarUrl ? { thumbnail: { url: avatarUrl } } : {}),
              footer: { text: `Entradas · Miembro #${memberCount} · ID ${user.id}` },
              timestamp: new Date().toISOString()
            }
          ]
        }
      },
      this.customFetch || undefined
    );
  }

  private async handleMemberLeave(data: Record<string, unknown>, isTestPreview = false): Promise<void> {
    const guildId = String(data.guild_id || '');
    if (!guildId) return;
    const user = data.user as DiscordInteractionUser | undefined;
    if (!user?.id || user.bot) return;

    const cached = this.guilds.get(guildId);
    if (cached && !isTestPreview) {
      cached.memberCount = Math.max(0, (cached.memberCount || 1) - 1);
    }

    const cfg = discordGuildStore.getGuildConfig(guildId, cached?.name);
    if (!cfg.goodbyeEnabled || !cfg.goodbyeChannelId) {
      return;
    }

    const serverName = cached?.name || cfg.guildName || 'el servidor';
    const memberCount = cached?.memberCount ?? 0;
    const username = user.global_name || user.username || 'Jugador';
    const userMention = `**${username}**`;

    const title = formatMemberEventTemplate(cfg.goodbyeTitle, {
      userMention,
      username,
      serverName,
      memberCount
    });
    const description = formatMemberEventTemplate(cfg.goodbyeMessage, {
      userMention,
      username,
      serverName,
      memberCount
    });
    const avatarUrl = buildAvatarUrl(user);

    await DiscordExecutor.apiRequest(
      this.token,
      `/channels/${cfg.goodbyeChannelId}/messages`,
      {
        method: 'POST',
        body: {
          embeds: [
            {
              title: isTestPreview ? `🧪 [PRUEBA] ${title}` : title,
              description,
              color: 0xf43f5e,
              ...(avatarUrl ? { thumbnail: { url: avatarUrl } } : {}),
              footer: { text: `Salidas · Quedan ${memberCount} · ID ${user.id}` },
              timestamp: new Date().toISOString()
            }
          ]
        }
      },
      this.customFetch || undefined
    );
  }

  private async logModerationAudit(params: {
    guildId: string;
    action: string;
    moderatorId: string;
    targetLabel: string;
    reason?: string;
    extra?: string;
  }): Promise<void> {
    const cfg = discordGuildStore.getGuildConfig(params.guildId);
    if (!cfg.modLogChannelId) return;
    try {
      await DiscordExecutor.apiRequest(
        this.token,
        `/channels/${cfg.modLogChannelId}/messages`,
        {
          method: 'POST',
          body: {
            embeds: [
              {
                title: `⚖️ Registro de Moderación · ${params.action.toUpperCase()}`,
                color: 0xf59e0b,
                fields: [
                  { name: 'Objetivo', value: params.targetLabel, inline: true },
                  { name: 'Moderador', value: `<@${params.moderatorId}>`, inline: true },
                  ...(params.extra ? [{ name: 'Detalle', value: params.extra, inline: true }] : []),
                  { name: 'Motivo', value: params.reason || 'Sin especificar', inline: false }
                ],
                timestamp: new Date().toISOString()
              }
            ]
          }
        },
        this.customFetch || undefined
      );
    } catch {}
  }

  private async executeScopedToolInDiscord(params: {
    guildId: string;
    channelId: string;
    moderatorId: string;
    toolName: string;
    args: Record<string, unknown>;
    attachmentsOut: Array<{ buffer: Buffer; filename: string; mimeType: string }>;
  }): Promise<unknown> {
    const executor = new DiscordExecutor();
    const { guildId, channelId, toolName, args } = params;

    switch (toolName) {
      case 'discord_configure_guild': {
        const cleanRoles = (v: unknown) =>
          Array.isArray(v) ? v.map((x) => String(x).trim()).filter(Boolean) : undefined;
        const autoRoleIds = cleanRoles(args.autoRoleIds);
        const adminRoleIds = cleanRoles(args.adminRoleIds);
        const next = discordGuildStore.updateGuildConfig(guildId, {
          ...(autoRoleIds !== undefined ? { autoRoleIds } : {}),
          ...(typeof args.autoRoleEnabled === 'boolean' ? { autoRoleEnabled: args.autoRoleEnabled } : {}),
          ...(typeof args.welcomeEnabled === 'boolean' ? { welcomeEnabled: args.welcomeEnabled } : {}),
          ...(typeof args.welcomeChannelId === 'string' ? { welcomeChannelId: args.welcomeChannelId || undefined } : {}),
          ...(typeof args.goodbyeEnabled === 'boolean' ? { goodbyeEnabled: args.goodbyeEnabled } : {}),
          ...(typeof args.goodbyeChannelId === 'string' ? { goodbyeChannelId: args.goodbyeChannelId || undefined } : {}),
          ...(typeof args.modLogChannelId === 'string' ? { modLogChannelId: args.modLogChannelId || undefined } : {}),
          ...(adminRoleIds !== undefined ? { adminRoleIds } : {}),
          ...(typeof args.welcomeTitle === 'string' ? { welcomeTitle: args.welcomeTitle } : {}),
          ...(typeof args.welcomeMessage === 'string' ? { welcomeMessage: args.welcomeMessage } : {}),
          ...(typeof args.goodbyeTitle === 'string' ? { goodbyeTitle: args.goodbyeTitle } : {}),
          ...(typeof args.goodbyeMessage === 'string' ? { goodbyeMessage: args.goodbyeMessage } : {}),
          ...(typeof args.welcomeSendBanner === 'boolean' ? { welcomeSendBanner: args.welcomeSendBanner } : {}),
          ...(typeof args.allowPublicChat === 'boolean' ? { allowPublicChat: args.allowPublicChat } : {})
        });
        return { updated: true, config: next };
      }

      case 'discord_open_config_menu': {
        const cached = this.guilds.get(guildId);
        const cfg = discordGuildStore.getGuildConfig(guildId, cached?.name);
        const menu = buildDiscordConfigMenuPayload(guildId, cached?.name || cfg.guildName || 'Servidor', cfg, 1);
        await DiscordExecutor.apiRequest(
          this.token,
          `/channels/${channelId}/messages`,
          { method: 'POST', body: menu },
          this.customFetch || undefined
        );
        return { opened: true, channelId };
      }

      case 'discord_inspect_server':
        return executor.execute({
          actionId: `dc_${Date.now()}`,
          workspaceId: guildId,
          executorId: 'discord',
          name: 'discord:inspect',
          description: 'Inspeccionar servidor desde Discord',
          status: 'Running' as never,
          parameters: { operation: 'inspect_server', guildId },
          createdAt: '',
          updatedAt: '',
          metadata: {}
        });

      case 'discord_read_messages':
        return executor.execute({
          actionId: `dc_${Date.now()}`,
          workspaceId: guildId,
          executorId: 'discord',
          name: 'discord:read',
          description: 'Leer mensajes desde Discord',
          status: 'Running' as never,
          parameters: {
            operation: 'read_messages',
            channelId: args.channelId || channelId,
            limit: args.limit || 15
          },
          createdAt: '',
          updatedAt: '',
          metadata: {}
        });

      case 'discord_build_server_blueprint':
        return executor.execute({
          actionId: `dc_${Date.now()}`,
          workspaceId: guildId,
          executorId: 'discord',
          name: 'discord:blueprint',
          description: 'Construir servidor desde chat Discord',
          status: 'Running' as never,
          parameters: { ...args, operation: 'build_server_blueprint', guildId },
          createdAt: '',
          updatedAt: '',
          metadata: {}
        });

      case 'discord_create_role':
        return executor.execute({
          actionId: `dc_${Date.now()}`,
          workspaceId: guildId,
          executorId: 'discord',
          name: 'discord:create-role',
          description: 'Crear rol desde Discord',
          status: 'Running' as never,
          parameters: { ...args, operation: 'create_role', guildId },
          createdAt: '',
          updatedAt: '',
          metadata: {}
        });

      case 'discord_create_channel':
        return executor.execute({
          actionId: `dc_${Date.now()}`,
          workspaceId: guildId,
          executorId: 'discord',
          name: 'discord:create-channel',
          description: 'Crear canal desde Discord',
          status: 'Running' as never,
          parameters: { ...args, operation: 'create_channel', guildId },
          createdAt: '',
          updatedAt: '',
          metadata: {}
        });

      case 'discord_update_channel_or_role':
        return executor.execute({
          actionId: `dc_${Date.now()}`,
          workspaceId: guildId,
          executorId: 'discord',
          name: 'discord:update',
          description: 'Actualizar recurso desde Discord',
          status: 'Running' as never,
          parameters: { ...args, operation: 'update_channel_or_role', guildId },
          createdAt: '',
          updatedAt: '',
          metadata: {}
        });

      case 'discord_send_message':
        return executor.execute({
          actionId: `dc_${Date.now()}`,
          workspaceId: guildId,
          executorId: 'discord',
          name: 'discord:send',
          description: 'Enviar mensaje desde Discord',
          status: 'Running' as never,
          parameters: {
            ...args,
            operation: 'send_message',
            channelId: args.channelId || channelId
          },
          createdAt: '',
          updatedAt: '',
          metadata: {}
        });

      case 'discord_delete_resource':
        return executor.execute({
          actionId: `dc_${Date.now()}`,
          workspaceId: guildId,
          executorId: 'discord',
          name: 'discord:delete',
          description: 'Eliminar recurso desde Discord',
          status: 'Running' as never,
          parameters: { ...args, operation: 'delete_resource', guildId },
          createdAt: '',
          updatedAt: '',
          metadata: {}
        });

      case 'discord_moderate_member': {
        const modOut = await executor.execute({
          actionId: `dc_${Date.now()}`,
          workspaceId: guildId,
          executorId: 'discord',
          name: 'discord:moderate',
          description: 'Moderación desde Discord',
          status: 'Running' as never,
          parameters: { ...args, operation: 'moderate_member', guildId },
          createdAt: '',
          updatedAt: '',
          metadata: {}
        });
        await this.logModerationAudit({
          guildId,
          action: String(args.action || 'timeout'),
          moderatorId: params.moderatorId,
          targetLabel: `<@${String(args.userId || '')}>`,
          reason: args.reason ? String(args.reason) : undefined,
          extra: args.durationMinutes ? `${args.durationMinutes} min` : undefined
        });
        return modOut;
      }

      case 'discord_purge_messages': {
        const targetCh = String(args.channelId || channelId);
        const purgeOut = (await executor.execute({
          actionId: `dc_${Date.now()}`,
          workspaceId: guildId,
          executorId: 'discord',
          name: 'discord:purge',
          description: 'Purga de mensajes desde Discord',
          status: 'Running' as never,
          parameters: {
            operation: 'purge_messages',
            channelId: targetCh,
            count: args.count
          },
          createdAt: '',
          updatedAt: '',
          metadata: {}
        })) as { deletedCount?: number };
        await this.logModerationAudit({
          guildId,
          action: 'purge',
          moderatorId: params.moderatorId,
          targetLabel: `<#${targetCh}>`,
          extra: `${purgeOut?.deletedCount ?? 0} mensajes borrados`
        });
        return purgeOut;
      }

      case 'discord_create_banner': {
        const targetCh = String(args.channelId || channelId);
        const applyAs = String(args.applyAs || 'channel').toLowerCase();
        const bannerRes = (await executor.execute({
          actionId: `dc_${Date.now()}`,
          workspaceId: guildId,
          executorId: 'discord',
          name: 'discord:create-banner',
          description: 'Generar banner en Discord',
          status: 'Running' as never,
          parameters: {
            ...args,
            operation: 'create_banner',
            guildId,
            // Si el canal destino es otro canal o applyAs especifica servidor, respeta; si es el canal actual lo enviamos sin duplicar adjunto
            channelId: targetCh !== channelId ? targetCh : undefined,
            applyAs
          },
          createdAt: '',
          updatedAt: '',
          metadata: {}
        })) as {
          filename: string;
          mimeType: string;
          base64?: string;
          bannerAppliedToGuild?: boolean;
          iconAppliedToGuild?: boolean;
          warning?: string;
        };

        if (targetCh === channelId && bannerRes.base64) {
          params.attachmentsOut.push({
            buffer: Buffer.from(bannerRes.base64, 'base64'),
            filename: bannerRes.filename,
            mimeType: bannerRes.mimeType
          });
        }
        const { base64: _dropBase64, ...safeSummary } = bannerRes;
        return safeSummary;
      }

      default:
        throw new Error(`Herramienta no disponible en Discord: ${toolName}`);
    }
  }

  private async runDiscordAiTurn(params: {
    guildId: string;
    channelId: string;
    userId: string;
    authorName: string;
    prompt: string;
    isAuthorizedAdmin: boolean;
  }): Promise<{ text: string; attachments: Array<{ buffer: Buffer; filename: string; mimeType: string }> }> {
    const prevHist = this.channelHistory.get(params.channelId) || [];

    if (this.customAiRunner) {
      const out = await this.customAiRunner({
        guildId: params.guildId,
        channelId: params.channelId,
        prompt: params.prompt,
        isAuthorizedAdmin: params.isAuthorizedAdmin,
        authorName: params.authorName,
        history: prevHist
      });
      this.channelHistory.set(
        params.channelId,
        [
          ...prevHist,
          { role: 'user' as const, content: params.prompt },
          { role: 'assistant' as const, content: out.text }
        ].slice(-12)
      );
      return out;
    }

    const cfgMgr = serviceRegistry.has('core:config-manager')
      ? serviceRegistry.get<any>('core:config-manager')
      : null;
    const model = String(cfgMgr?.get?.('aiModel') || 'gemini-2.5-flash');
    const provService = serviceRegistry.has('ai:provider:google')
      ? serviceRegistry.get<any>('ai:provider:google')
      : null;

    if (!provService) {
      return {
        text: 'Alpha está conectada en Discord, pero el motor de IA local/nube todavía no está inicializado en esta sesión.',
        attachments: []
      };
    }

    const cached = this.guilds.get(params.guildId);
    const guildName = cached?.name || 'este servidor';
    const attachmentsOut: Array<{ buffer: Buffer; filename: string; mimeType: string }> = [];

    const sysPrompt =
      `Eres Alpha, asistente integrada directamente en el servidor de Discord "${guildName}" (ID: ${params.guildId}). ` +
      `Hablas en español natural, directo y útil. Canal actual: ${params.channelId}. Usuario: ${params.authorName} (ID: ${params.userId}).\n` +
      (params.isAuthorizedAdmin
        ? '- El usuario TIENE PERMISOS DE ADMINISTRACIÓN / ROL AUTORIZADO en este servidor.\n' +
          '- Puedes editar el servidor directamente desde aquí usando las herramientas `discord_*` (crear roles, canales, categorías, permisos, moderar con kick/ban/timeout/purge, abrir el menú `/alpha-config` o generar banners animados GIF / decorados con `discord_create_banner`).\n' +
          '- Nunca modifiques ningún archivo fuera de Discord; tus herramientas están encapsuladas exclusivamente para este servidor Discord.'
        : '- El usuario NO tiene rol administrativo para modificar el servidor ni moderar. Responde solo de forma conversacional sin ejecutar acciones sobre el servidor.');

    const messages: Array<Record<string, unknown>> = [
      { role: 'system', content: sysPrompt },
      ...prevHist,
      { role: 'user', content: params.prompt }
    ];

    const tools = params.isAuthorizedAdmin ? DISCORD_SCOPED_CHAT_TOOLS : [];
    let finalReply = '';

    for (let iter = 0; iter < 6; iter++) {
      const res = await provService.generateChatResponse(messages, {
        model,
        temperature: 0.65,
        tools
      });
      finalReply = String(res?.response || '').trim();
      const toolCalls = Array.isArray(res?.toolCalls) ? res.toolCalls : [];
      if (toolCalls.length === 0) {
        break;
      }

      messages.push({
        role: 'assistant',
        content: finalReply,
        toolCalls
      });

      for (const tc of toolCalls) {
        let execResult: unknown;
        try {
          execResult = await this.executeScopedToolInDiscord({
            guildId: params.guildId,
            channelId: params.channelId,
            moderatorId: params.userId,
            toolName: String(tc.name),
            args: (tc.arguments || {}) as Record<string, unknown>,
            attachmentsOut
          });
        } catch (err: unknown) {
          execResult = {
            error: err instanceof Error ? err.message : 'Error ejecutando la acción en Discord.'
          };
        }
        messages.push({
          role: 'function',
          name: tc.name,
          content: JSON.stringify(execResult)
        });
      }
    }

    const replyText = finalReply || (attachmentsOut.length > 0 ? 'Aquí tienes tu banner generado por Alpha.' : 'Listo.');
    this.channelHistory.set(
      params.channelId,
      [
        ...prevHist,
        { role: 'user' as const, content: params.prompt },
        { role: 'assistant' as const, content: replyText }
      ].slice(-12)
    );
    return { text: replyText, attachments: attachmentsOut };
  }

  private async handleMessageCreate(data: Record<string, unknown>): Promise<void> {
    const guildId = String(data.guild_id || '');
    const channelId = String(data.channel_id || '');
    const author = data.author as DiscordInteractionUser | undefined;
    if (!guildId || !channelId || !author?.id || author.bot) return;

    const rawContent = String(data.content || '').trim();
    if (!rawContent) return;

    const cached = this.guilds.get(guildId);
    const cfg = discordGuildStore.getGuildConfig(guildId, cached?.name);
    if (!cfg.chatEnabled) return;

    const botId = this.status.botId;
    const mentionRegex = botId ? new RegExp(`^<@!?${botId}>\\s*`, 'i') : null;
    const isPrefix = /^!(alpha|alpha-config)\b/i.test(rawContent);
    const isMention = Boolean(mentionRegex && mentionRegex.test(rawContent)) || (botId ? rawContent.includes(`<@${botId}>`) || rawContent.includes(`<@!${botId}>`) : false);
    const isCommandChannel = Boolean(cfg.commandChannelId && cfg.commandChannelId === channelId);

    if (!isPrefix && !isMention && !isCommandChannel) {
      return;
    }

    const member = (data.member || {}) as DiscordInteractionMember;
    const isAuthorizedAdmin = isDiscordMemberAdminAuthorized({
      userId: author.id,
      guildOwnerId: cached?.ownerId,
      memberPermissions: member.permissions,
      memberRoleIds: member.roles || [],
      guildConfig: cfg
    });

    // Atajo directo al menú de configuración dentro del chat de Discord
    if (
      /^!alpha-config\b/i.test(rawContent) ||
      /^!(alpha)\s+(config|configurar|menu|menú|ajustes)\s*$/i.test(rawContent)
    ) {
      if (!isAuthorizedAdmin) {
        await DiscordExecutor.apiRequest(
          this.token,
          `/channels/${channelId}/messages`,
          {
            method: 'POST',
            body: {
              content: `🔒 <@${author.id}>, necesitas el rol autorizado del servidor o permisos de Administrador para abrir el menú de configuración de Alpha.`
            }
          },
          this.customFetch || undefined
        );
        return;
      }
      const menu = buildDiscordConfigMenuPayload(
        guildId,
        cached?.name || cfg.guildName || 'Servidor',
        cfg,
        1
      );
      await DiscordExecutor.apiRequest(
        this.token,
        `/channels/${channelId}/messages`,
        { method: 'POST', body: menu },
        this.customFetch || undefined
      );
      return;
    }

    if (!isAuthorizedAdmin && !cfg.allowPublicChat) {
      await DiscordExecutor.apiRequest(
        this.token,
        `/channels/${channelId}/messages`,
        {
          method: 'POST',
          body: {
            content: `🔒 <@${author.id}>, solo los miembros con el rol autorizado en \`/alpha-config\` pueden dar órdenes a Alpha en este servidor.`
          }
        },
        this.customFetch || undefined
      );
      return;
    }

    let cleanPrompt = rawContent;
    if (mentionRegex) cleanPrompt = cleanPrompt.replace(mentionRegex, '').trim();
    cleanPrompt = cleanPrompt.replace(/^!alpha(?:-config)?\s*/i, '').trim();
    if (!cleanPrompt) {
      cleanPrompt = 'Preséntate brevemente y dime cómo puedes ayudarme a gestionar este servidor.';
    }

    try {
      await DiscordExecutor.apiRequest(
        this.token,
        `/channels/${channelId}/typing`,
        { method: 'POST' },
        this.customFetch || undefined
      );
    } catch {}

    try {
      const reply = await this.runDiscordAiTurn({
        guildId,
        channelId,
        userId: author.id,
        authorName: author.global_name || author.username || 'Usuario',
        prompt: cleanPrompt,
        isAuthorizedAdmin
      });

      if (reply.attachments.length > 0) {
        const firstAtt = reply.attachments[0];
        await DiscordExecutor.sendMultipartMessage(
          this.token,
          channelId,
          {
            content: splitDiscordText(reply.text)[0],
            filename: firstAtt.filename,
            fileBuffer: firstAtt.buffer,
            mimeType: firstAtt.mimeType
          },
          this.customFetch || undefined
        );
      } else {
        for (const chunk of splitDiscordText(reply.text)) {
          await DiscordExecutor.apiRequest(
            this.token,
            `/channels/${channelId}/messages`,
            { method: 'POST', body: { content: chunk } },
            this.customFetch || undefined
          );
        }
      }
    } catch (err: unknown) {
      await DiscordExecutor.apiRequest(
        this.token,
        `/channels/${channelId}/messages`,
        {
          method: 'POST',
          body: {
            content: `⚠️ Error procesando tu orden: ${
              err instanceof Error ? err.message : 'Error inesperado'
            }`
          }
        },
        this.customFetch || undefined
      );
    }
  }

  private async handleInteractionCreate(data: Record<string, unknown>): Promise<void> {
    const interactionId = String(data.id || '');
    const interactionToken = String(data.token || '');
    const interactionType = Number(data.type || 0);
    const guildId = String(data.guild_id || '');
    const channelId = String(data.channel_id || '');
    const member = (data.member || {}) as DiscordInteractionMember;
    const user = member.user || (data.user as DiscordInteractionUser | undefined);
    const userId = String(user?.id || '');

    if (!interactionId || !interactionToken || !guildId || !userId) return;

    const cached = this.guilds.get(guildId);
    const cfg = discordGuildStore.getGuildConfig(guildId, cached?.name);
    const isAuthorizedAdmin = isDiscordMemberAdminAuthorized({
      userId,
      guildOwnerId: cached?.ownerId,
      memberPermissions: member.permissions,
      memberRoleIds: member.roles || [],
      guildConfig: cfg
    });

    // Type 2 = Slash Command
    if (interactionType === 2) {
      const cmdData = (data.data || {}) as {
        name?: string;
        options?: Array<{ name: string; value?: unknown }>;
      };
      const cmdName = String(cmdData.name || '').toLowerCase();
      const opts = new Map<string, unknown>();
      for (const o of cmdData.options || []) {
        opts.set(o.name, o.value);
      }

      if (cmdName === 'alpha-config') {
        if (!isAuthorizedAdmin) {
          await DiscordExecutor.respondInteraction(
            interactionId,
            interactionToken,
            {
              type: 4,
              data: {
                flags: 64,
                content: '🔒 Solo administradores o roles autorizados pueden abrir el menú de configuración.'
              }
            },
            this.customFetch || undefined
          );
          return;
        }
        const menu = buildDiscordConfigMenuPayload(
          guildId,
          cached?.name || cfg.guildName || 'Servidor',
          cfg,
          1
        );
        await DiscordExecutor.respondInteraction(
          interactionId,
          interactionToken,
          { type: 4, data: { ...menu, flags: 64 } },
          this.customFetch || undefined
        );
        return;
      }

      if (cmdName === 'mod') {
        if (!isAuthorizedAdmin) {
          await DiscordExecutor.respondInteraction(
            interactionId,
            interactionToken,
            {
              type: 4,
              data: { flags: 64, content: '🔒 No tienes permisos/rol autorizado para moderar con Alpha.' }
            },
            this.customFetch || undefined
          );
          return;
        }

        await DiscordExecutor.respondInteraction(
          interactionId,
          interactionToken,
          { type: 5, data: { flags: 64 } },
          this.customFetch || undefined
        );

        try {
          const action = String(opts.get('accion') || 'timeout');
          const targetUserId = opts.get('usuario') ? String(opts.get('usuario')) : '';
          const durationMinutes = Number(opts.get('duracion_minutos') || 10);
          const count = Number(opts.get('cantidad_mensajes') || 10);
          const reason = opts.get('razon') ? String(opts.get('razon')) : 'Moderación directa (/mod)';

          const attachmentsOut: Array<{ buffer: Buffer; filename: string; mimeType: string }> = [];
          const res =
            action === 'purge'
              ? await this.executeScopedToolInDiscord({
                  guildId,
                  channelId,
                  moderatorId: userId,
                  toolName: 'discord_purge_messages',
                  args: { channelId, count },
                  attachmentsOut
                })
              : await this.executeScopedToolInDiscord({
                  guildId,
                  channelId,
                  moderatorId: userId,
                  toolName: 'discord_moderate_member',
                  args: { userId: targetUserId, action, durationMinutes, reason },
                  attachmentsOut
                });

          await DiscordExecutor.editOriginalInteractionResponse(
            this.status.botId || String(data.application_id || ''),
            interactionToken,
            {
              content:
                action === 'purge'
                  ? `🧹 Purga completada: ${(res as { deletedCount?: number })?.deletedCount ?? 0} mensajes eliminados en <#${channelId}>.`
                  : `✅ Acción **${action}** aplicada sobre <@${targetUserId}> (${reason}).`
            },
            this.customFetch || undefined
          );
        } catch (err: unknown) {
          await DiscordExecutor.editOriginalInteractionResponse(
            this.status.botId || String(data.application_id || ''),
            interactionToken,
            {
              content: `⚠️ Error en moderación: ${err instanceof Error ? err.message : 'Error'}`
            },
            this.customFetch || undefined
          );
        }
        return;
      }

      if (cmdName === 'banner') {
        if (!isAuthorizedAdmin) {
          await DiscordExecutor.respondInteraction(
            interactionId,
            interactionToken,
            {
              type: 4,
              data: { flags: 64, content: '🔒 Solo administradores o roles autorizados pueden crear banners.' }
            },
            this.customFetch || undefined
          );
          return;
        }
        await DiscordExecutor.respondInteraction(
          interactionId,
          interactionToken,
          { type: 5 },
          this.customFetch || undefined
        );
        try {
          const attachmentsOut: Array<{ buffer: Buffer; filename: string; mimeType: string }> = [];
          const res = (await this.executeScopedToolInDiscord({
            guildId,
            channelId,
            moderatorId: userId,
            toolName: 'discord_create_banner',
            args: {
              title: opts.get('titulo') || 'LOST COMPANY',
              subtitle: opts.get('subtitulo') || undefined,
              theme: opts.get('tema') || 'primal_swamp',
              animated: opts.get('animado') !== false,
              applyAs: opts.get('aplicar') || 'channel',
              channelId
            },
            attachmentsOut
          })) as { filename?: string; warning?: string; bannerAppliedToGuild?: boolean; iconAppliedToGuild?: boolean };

          if (attachmentsOut.length > 0) {
            await DiscordExecutor.sendMultipartMessage(
              this.token,
              channelId,
              {
                content: `🎨 Banner creado por Alpha (${res.filename})`,
                filename: attachmentsOut[0].filename,
                fileBuffer: attachmentsOut[0].buffer,
                mimeType: attachmentsOut[0].mimeType
              },
              this.customFetch || undefined
            );
          }

          const statusNote = res.bannerAppliedToGuild
            ? 'Banner aplicado al perfil del servidor.'
            : res.iconAppliedToGuild
              ? 'Icono aplicado al servidor.'
              : res.warning || 'Banner enviado al canal.';

          await DiscordExecutor.editOriginalInteractionResponse(
            this.status.botId || String(data.application_id || ''),
            interactionToken,
            { content: `✅ ${statusNote}` },
            this.customFetch || undefined
          );
        } catch (err: unknown) {
          await DiscordExecutor.editOriginalInteractionResponse(
            this.status.botId || String(data.application_id || ''),
            interactionToken,
            { content: `⚠️ Error creando banner: ${err instanceof Error ? err.message : 'Error'}` },
            this.customFetch || undefined
          );
        }
        return;
      }

      if (cmdName === 'autorol') {
        if (!isAuthorizedAdmin) {
          await DiscordExecutor.respondInteraction(
            interactionId,
            interactionToken,
            {
              type: 4,
              data: { flags: 64, content: '🔒 Solo administradores o roles autorizados pueden configurar el Auto-Rol.' }
            },
            this.customFetch || undefined
          );
          return;
        }
        const roleIdOpt = opts.get('rol') ? String(opts.get('rol')).trim() : '';
        const act = String(opts.get('accion') || (roleIdOpt ? 'agregar' : 'activar')).toLowerCase();
        const existingRoles =
          Array.isArray(cfg.autoRoleIds) && cfg.autoRoleIds.length > 0
            ? cfg.autoRoleIds
            : cfg.autoRoleId
              ? [cfg.autoRoleId]
              : [];

        let nextCfg = cfg;
        let msg = '';
        if (act === 'limpiar') {
          nextCfg = discordGuildStore.updateGuildConfig(guildId, { autoRoleIds: [], autoRoleEnabled: false });
          msg = '🧹 Se han limpiado los roles automáticos de entrada.';
        } else if (act === 'desactivar') {
          nextCfg = discordGuildStore.updateGuildConfig(guildId, { autoRoleEnabled: false });
          msg = '⏸️ Auto-Rol al entrar desactivado temporalmente.';
        } else if (act === 'activar') {
          nextCfg = discordGuildStore.updateGuildConfig(guildId, {
            ...(roleIdOpt ? { autoRoleIds: Array.from(new Set([...existingRoles, roleIdOpt])) } : {}),
            autoRoleEnabled: true
          });
          const activeList = nextCfg.autoRoleIds.map((r) => `<@&${r}>`).join(', ');
          msg = activeList
            ? `✅ Auto-Rol al entrar **activado**: ${activeList}.`
            : '⚠️ Auto-Rol activado, pero aún no has elegido ningún rol. Ejecuta `/autorol rol:@Rol`.';
        } else if (act === 'quitar' && roleIdOpt) {
          const filtered = existingRoles.filter((r) => r !== roleIdOpt);
          nextCfg = discordGuildStore.updateGuildConfig(guildId, {
            autoRoleIds: filtered,
            autoRoleEnabled: filtered.length > 0
          });
          msg = `🗑️ Rol <@&${roleIdOpt}> quitado del Auto-Rol al entrar.`;
        } else if (roleIdOpt) {
          const nextRoles = Array.from(new Set([...existingRoles, roleIdOpt])).slice(0, 5);
          nextCfg = discordGuildStore.updateGuildConfig(guildId, {
            autoRoleIds: nextRoles,
            autoRoleEnabled: true
          });
          msg = `✅ **Auto-Rol configurado**: al entrar un jugador recibirá ${nextRoles.map((r) => `<@&${r}>`).join(', ')}.`;
        } else {
          msg = 'ℹ️ Indica un rol con `/autorol rol:@TuRol` o elige varios desde `/alpha-config` -> **Auto-Rol, Chat y Textos**.';
        }

        await DiscordExecutor.respondInteraction(
          interactionId,
          interactionToken,
          { type: 4, data: { flags: 64, content: msg } },
          this.customFetch || undefined
        );
        return;
      }

      if (cmdName === 'alpha') {
        if (!isAuthorizedAdmin && !cfg.allowPublicChat) {
          await DiscordExecutor.respondInteraction(
            interactionId,
            interactionToken,
            {
              type: 4,
              data: {
                flags: 64,
                content: '🔒 Solo administradores o roles configurados en `/alpha-config` pueden ejecutar Alpha aquí.'
              }
            },
            this.customFetch || undefined
          );
          return;
        }
        await DiscordExecutor.respondInteraction(
          interactionId,
          interactionToken,
          { type: 5 },
          this.customFetch || undefined
        );
        try {
          const prompt = String(opts.get('mensaje') || '');
          const reply = await this.runDiscordAiTurn({
            guildId,
            channelId,
            userId,
            authorName: user?.global_name || user?.username || 'Usuario',
            prompt,
            isAuthorizedAdmin
          });
          await DiscordExecutor.editOriginalInteractionResponse(
            this.status.botId || String(data.application_id || ''),
            interactionToken,
            { content: splitDiscordText(reply.text)[0] },
            this.customFetch || undefined
          );
          if (reply.attachments.length > 0) {
            await DiscordExecutor.sendMultipartMessage(
              this.token,
              channelId,
              {
                filename: reply.attachments[0].filename,
                fileBuffer: reply.attachments[0].buffer,
                mimeType: reply.attachments[0].mimeType
              },
              this.customFetch || undefined
            );
          }
        } catch (err: unknown) {
          await DiscordExecutor.editOriginalInteractionResponse(
            this.status.botId || String(data.application_id || ''),
            interactionToken,
            { content: `⚠️ Error: ${err instanceof Error ? err.message : 'Error'}` },
            this.customFetch || undefined
          );
        }
        return;
      }
    }

    // Type 3 = Select Menus y Botones del Menú de Configuración dentro de Discord
    if (interactionType === 3) {
      if (!isAuthorizedAdmin) {
        await DiscordExecutor.respondInteraction(
          interactionId,
          interactionToken,
          {
            type: 4,
            data: { flags: 64, content: '🔒 No tienes el rol autorizado para cambiar la configuración de Alpha.' }
          },
          this.customFetch || undefined
        );
        return;
      }

      const compData = (data.data || {}) as {
        custom_id?: string;
        values?: string[];
      };
      const cid = String(compData.custom_id || '');
      const vals = Array.isArray(compData.values) ? compData.values : [];
      const guildName = cached?.name || cfg.guildName || 'Servidor';

      if (cid === 'alpha_cfg_open_modal') {
        await DiscordExecutor.respondInteraction(
          interactionId,
          interactionToken,
          {
            type: 9,
            data: {
              custom_id: 'alpha_cfg_texts_modal',
              title: 'Mensajes de Entrada y Salida',
              components: [
                {
                  type: 1,
                  components: [
                    {
                      type: 4,
                      custom_id: 'welcome_title',
                      label: 'Título Bienvenida ({user} {server})',
                      style: 1,
                      value: cfg.welcomeTitle.slice(0, 120),
                      required: true
                    }
                  ]
                },
                {
                  type: 1,
                  components: [
                    {
                      type: 4,
                      custom_id: 'welcome_message',
                      label: 'Texto Bienvenida ({user} {memberCount})',
                      style: 2,
                      value: cfg.welcomeMessage.slice(0, 600),
                      required: true
                    }
                  ]
                },
                {
                  type: 1,
                  components: [
                    {
                      type: 4,
                      custom_id: 'goodbye_title',
                      label: 'Título Salida ({username} {server})',
                      style: 1,
                      value: cfg.goodbyeTitle.slice(0, 120),
                      required: true
                    }
                  ]
                },
                {
                  type: 1,
                  components: [
                    {
                      type: 4,
                      custom_id: 'goodbye_message',
                      label: 'Texto Salida ({username} {memberCount})',
                      style: 2,
                      value: cfg.goodbyeMessage.slice(0, 600),
                      required: true
                    }
                  ]
                }
              ]
            }
          },
          this.customFetch || undefined
        );
        return;
      }

      if (cid === 'alpha_cfg_test_welcome_leave') {
        await DiscordExecutor.respondInteraction(
          interactionId,
          interactionToken,
          {
            type: 4,
            data: {
              flags: 64,
              content:
                cfg.welcomeEnabled || cfg.goodbyeEnabled
                  ? '🧪 Enviando mensajes de prueba a los canales de Entrada / Salida configurados...'
                  : '⚠️ Activa primero Bienvenidas o Salidas y elige un canal para probar.'
            }
          },
          this.customFetch || undefined
        );
        if (cfg.welcomeEnabled && cfg.welcomeChannelId) {
          await this.handleMemberJoin({ guild_id: guildId, user }, true);
        }
        if (cfg.goodbyeEnabled && cfg.goodbyeChannelId) {
          await this.handleMemberLeave({ guild_id: guildId, user }, true);
        }
        return;
      }

      let nextCfg = cfg;
      let page: 1 | 2 = 1;

      if (cid === 'alpha_cfg_welcome_ch') {
        const ch = vals[0] || '';
        nextCfg = discordGuildStore.updateGuildConfig(guildId, {
          welcomeChannelId: ch || undefined,
          ...(ch ? { welcomeEnabled: true } : {})
        });
      } else if (cid === 'alpha_cfg_goodbye_ch') {
        const ch = vals[0] || '';
        nextCfg = discordGuildStore.updateGuildConfig(guildId, {
          goodbyeChannelId: ch || undefined,
          ...(ch ? { goodbyeEnabled: true } : {})
        });
      } else if (cid === 'alpha_cfg_modlog_ch') {
        nextCfg = discordGuildStore.updateGuildConfig(guildId, {
          modLogChannelId: vals[0] || undefined
        });
      } else if (cid === 'alpha_cfg_admin_roles') {
        nextCfg = discordGuildStore.updateGuildConfig(guildId, {
          adminRoleIds: vals
        });
      } else if (cid === 'alpha_cfg_autorole') {
        page = 2;
        nextCfg = discordGuildStore.updateGuildConfig(guildId, {
          autoRoleIds: vals,
          autoRoleEnabled: vals.length > 0
        });
      } else if (cid === 'alpha_cfg_toggle_autorole') {
        page = 2;
        nextCfg = discordGuildStore.updateGuildConfig(guildId, {
          autoRoleEnabled: !cfg.autoRoleEnabled
        });
      } else if (cid === 'alpha_cfg_cmd_ch') {
        page = 2;
        nextCfg = discordGuildStore.updateGuildConfig(guildId, {
          commandChannelId: vals[0] || undefined
        });
      } else if (cid === 'alpha_cfg_toggle_welcome') {
        nextCfg = discordGuildStore.updateGuildConfig(guildId, {
          welcomeEnabled: !cfg.welcomeEnabled
        });
      } else if (cid === 'alpha_cfg_toggle_goodbye') {
        nextCfg = discordGuildStore.updateGuildConfig(guildId, {
          goodbyeEnabled: !cfg.goodbyeEnabled
        });
      } else if (cid === 'alpha_cfg_toggle_welcome_banner') {
        page = 2;
        nextCfg = discordGuildStore.updateGuildConfig(guildId, {
          welcomeSendBanner: !cfg.welcomeSendBanner
        });
      } else if (cid === 'alpha_cfg_toggle_public_chat') {
        page = 2;
        nextCfg = discordGuildStore.updateGuildConfig(guildId, {
          allowPublicChat: !cfg.allowPublicChat
        });
      } else if (cid === 'alpha_cfg_page_2') {
        page = 2;
      } else if (cid === 'alpha_cfg_page_1') {
        page = 1;
      }

      const updatedMenu = buildDiscordConfigMenuPayload(guildId, guildName, nextCfg, page);
      await DiscordExecutor.respondInteraction(
        interactionId,
        interactionToken,
        { type: 7, data: updatedMenu },
        this.customFetch || undefined
      );
      return;
    }

    // Type 5 = Modal Submit (Textos personalizados Entrada / Salida)
    if (interactionType === 5) {
      if (!isAuthorizedAdmin) {
        await DiscordExecutor.respondInteraction(
          interactionId,
          interactionToken,
          { type: 4, data: { flags: 64, content: '🔒 No autorizado.' } },
          this.customFetch || undefined
        );
        return;
      }

      const modalData = (data.data || {}) as {
        custom_id?: string;
        components?: Array<{ components?: Array<{ custom_id?: string; value?: string }> }>;
      };
      if (modalData.custom_id === 'alpha_cfg_texts_modal') {
        const fields = new Map<string, string>();
        for (const row of modalData.components || []) {
          for (const input of row.components || []) {
            if (input.custom_id && input.value !== undefined) {
              fields.set(input.custom_id, String(input.value).trim());
            }
          }
        }
        discordGuildStore.updateGuildConfig(guildId, {
          ...(fields.get('welcome_title') ? { welcomeTitle: fields.get('welcome_title') } : {}),
          ...(fields.get('welcome_message') ? { welcomeMessage: fields.get('welcome_message') } : {}),
          ...(fields.get('goodbye_title') ? { goodbyeTitle: fields.get('goodbye_title') } : {}),
          ...(fields.get('goodbye_message') ? { goodbyeMessage: fields.get('goodbye_message') } : {})
        });

        await DiscordExecutor.respondInteraction(
          interactionId,
          interactionToken,
          {
            type: 4,
            data: {
              flags: 64,
              content: '✅ Textos de bienvenida y salida actualizados correctamente.'
            }
          },
          this.customFetch || undefined
        );
      }
    }
  }
}

export const discordGatewayBot = new DiscordGatewayBotService();
