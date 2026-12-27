import { IToolDeclaration } from '../../ai-provider-os/types';
import { executeResilientChatResponse } from '../../ai-provider-os';
import { serviceRegistry } from '../../genesis-core/service-registry';
import { DiscordExecutor, DiscordFetchProvider } from '../executors/discord-executor';
import {
  evaluateMessageAutoMod,
  resetAutoModRuntimeState,
  trackMemberJoinForAntiRaid
} from './discord-automod';
import { DiscordBannerEngine } from './discord-banner-engine';
import {
  buildGuildFaqPromptContext,
  buildOpenTicketModalPayload,
  buildRolePanelMessagePayload,
  buildTicketPanelPayload,
  canTriggerFaqAutoReply,
  closeAndTranscribeTicket,
  createDiscordScheduledEvent,
  createPrivateTicketChannel,
  findDirectFaqAutoReplyMatch,
  handleGuildVoiceStateUpdate,
  handleRolePanelButtonClick,
  importFaqFromDiscordChannel,
  markFaqAutoReplyTriggered,
  resetCommunityRuntimeState,
  searchGuildFaqEntries
} from './discord-community-features';
import {
  discordGuildStore,
  DiscordStreamPlatform,
  formatMemberEventTemplate,
  IDiscordGuildConfig,
  IDiscordRolePanel,
  isDiscordMemberAdminAuthorized
} from './discord-guild-store';
import {
  applyAutoTranslateChannelAssignment,
  maybeAutoTranslateDiscordMessage
} from './discord-translator';
import {
  getLatestDiscordChangelogEntry,
  maybeAnnounceDiscordChangelogForGuild,
  resolveCurrentAlphaVersion
} from './discord-changelog';
import {
  announceStreamLiveManually,
  normalizeStreamTarget,
  pollGuildStreamWatchers,
  resetStreamMonitorCacheForTests
} from './discord-stream-monitor';
import {
  assignMembersToTribe,
  breakTribeAlliance,
  buildAllianceManagerPayload,
  buildBoardLauncherPayload,
  buildBoardModalPayload,
  buildTribeAssignModalPayload,
  buildTribeColorModalPayload,
  buildTribeManageEphemeralPayload,
  buildTribeRegisterModalPayload,
  closeOrCancelPollNow,
  createGuildTribe,
  createLiveCountdown,
  createScheduledPoll,
  disbandGuildTribe,
  formatTribesAndAlliancesSummary,
  handleBoardButtonClick,
  handlePollVoteClick,
  handleTribeInviteResponse,
  inviteMemberToTribe,
  leaveOrKickFromTribe,
  proposeTribeAlliance,
  publishStructuredBoardPost,
  refreshGuildTribePanel,
  removeMembersFromTribe,
  respondTribeAllianceProposal,
  sendGuildTribePanel,
  tickGuildCountdowns,
  tickGuildPolls,
  updateGuildTribeColor
} from './discord-advanced-features';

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
  (1 << 7) | // GUILD_VOICE_STATES (Salas de voz temporales)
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
      'Genera un banner visual épico decorado o animado (.gif animado en bucle o .png de alta definición). Soporta motivos ilustrados de dinosaurios ("dino_primal", "sarco_swamp", "raptor_volcano", "ziggurat_ruins"), escenas SVG personalizadas ("customSvgScene"), fondos de imagen adjuntos ("backgroundImageUrl") o arte IA con respaldo automático.',
    parameters: {
      type: 'OBJECT',
      properties: {
        title: { type: 'STRING', description: 'Título principal en el banner (ej: "LOST COMPANY", "BIENVENIDA").' },
        subtitle: { type: 'STRING', description: 'Subtítulo o lema opcional.' },
        badgeText: { type: 'STRING', description: 'Etiqueta superior corta opcional.' },
        stylePrompt: {
          type: 'STRING',
          description: 'Descripción visual de la escena o estética deseada (ej: "dinosaurios T-Rex y ruinas antiguas en pantano estilo Primal Evolved").'
        },
        theme: {
          type: 'STRING',
          description: '"primal_swamp", "jurassic_volcano", "ancient_jungle", "cyber_neon", "obsidian_purple", "molten_gold", "emerald_forest", "crimson_raid" o "custom".'
        },
        accentColor: { type: 'STRING', description: 'Color HEX opcional para el brillo (#14b8a6).' },
        primaryColor: { type: 'STRING', description: 'Color HEX oscuro opcional para fondo (#07110d).' },
        animated: { type: 'BOOLEAN', description: 'true (defecto) para banner GIF animado, false para PNG estático.' },
        animationStyle: { type: 'STRING', description: '"pulse_aura", "shimmer_scan", "embers_drift" o "fog_glow".' },
        motif: {
          type: 'STRING',
          description: '"dino_primal", "sarco_swamp", "raptor_volcano", "ziggurat_ruins", "swamp_ruins", "obelisk", "shield", "fangs", "circuit", "crown" o "none".'
        },
        customSvgScene: {
          type: 'STRING',
          description: 'Opcional: código vectorial SVG (<g>...</g> con paths sobre 960x420) dibujado por ti para ilustrar escenas únicas cuando el usuario pida algo específico.'
        },
        backgroundImageUrl: {
          type: 'STRING',
          description: 'URL HTTPS de una imagen o logo adjunto en Discord para animarlo como fondo del banner.'
        },
        useAiArt: {
          type: 'BOOLEAN',
          description: 'Intentar generar arte de fondo con modelo de imagen cuando haya cuota disponible (con fallback automático).'
        },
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
  },
  {
    name: 'discord_configure_guild_features',
    description:
      'Configura desde Discord funciones avanzadas del servidor: Auto-Moderación 24/7 (antiScam, antiInvite, antiSpam, antiRaid, palabras bloqueadas, timeoutMinutes), Tickets (categoryId, logChannelId, supportRoleIds) y Salas de Voz Temporales (tempVoiceEnabled, creatorChannelId, voiceCategoryId, voiceTemplate, defaultUserLimit).',
    parameters: {
      type: 'OBJECT',
      properties: {
        autoModEnabled: { type: 'BOOLEAN' },
        antiScamEnabled: { type: 'BOOLEAN' },
        antiInviteEnabled: { type: 'BOOLEAN' },
        antiSpamEnabled: { type: 'BOOLEAN' },
        antiRaidEnabled: { type: 'BOOLEAN' },
        aiContextFilterEnabled: { type: 'BOOLEAN' },
        blockedWords: { type: 'ARRAY', items: { type: 'STRING' } },
        timeoutMinutes: { type: 'NUMBER' },
        ticketsCategoryId: { type: 'STRING' },
        ticketsLogChannelId: { type: 'STRING' },
        ticketsSupportRoleIds: { type: 'ARRAY', items: { type: 'STRING' } },
        tempVoiceEnabled: { type: 'BOOLEAN' },
        tempVoiceCreatorChannelId: { type: 'STRING' },
        tempVoiceCategoryId: { type: 'STRING' },
        tempVoiceNameTemplate: { type: 'STRING' },
        tempVoiceUserLimit: { type: 'NUMBER' }
      }
    }
  },
  {
    name: 'discord_create_ticket_panel',
    description:
      'Publica un panel interactivo con botones para que los jugadores abran tickets privados con formulario y transcripción al cerrar.',
    parameters: {
      type: 'OBJECT',
      properties: {
        channelId: { type: 'STRING', description: 'Canal destino (por defecto el canal actual).' },
        categoryId: { type: 'STRING', description: 'Categoría donde crear los canales privados de ticket.' },
        logChannelId: { type: 'STRING', description: 'Canal donde guardar las transcripciones al cerrar.' },
        supportRoleIds: { type: 'ARRAY', items: { type: 'STRING' } }
      }
    }
  },
  {
    name: 'discord_create_role_panel',
    description:
      'Publica un panel de botones para que los miembros se pongan/quiten roles (facciones, plataforma, notificaciones) o se verifiquen aceptando reglas.',
    parameters: {
      type: 'OBJECT',
      properties: {
        channelId: { type: 'STRING' },
        title: { type: 'STRING' },
        description: { type: 'STRING' },
        mode: { type: 'STRING', description: '"toggle", "single" o "verify".' },
        items: {
          type: 'ARRAY',
          items: {
            type: 'OBJECT',
            properties: {
              roleId: { type: 'STRING' },
              label: { type: 'STRING' },
              emoji: { type: 'STRING' }
            },
            required: ['roleId', 'label']
          }
        }
      },
      required: ['title', 'items']
    }
  },
  {
    name: 'discord_manage_streamers',
    description:
      'Gestiona y comprueba avisos de directos de Twitch, YouTube, Kick o TikTok directamente desde Discord: añadir creador ("add"), quitar ("remove"), listar ("list"), probar ahora ("test") o anunciar manualmente en el acto ("announce").',
    parameters: {
      type: 'OBJECT',
      properties: {
        operation: {
          type: 'STRING',
          description: '"add", "remove", "list", "test", "announce" o "configure_defaults".'
        },
        platform: { type: 'STRING', description: '"twitch", "youtube", "kick" o "tiktok".' },
        handle: { type: 'STRING', description: 'Usuario, @handle, channel_id UC... o URL del canal.' },
        displayName: { type: 'STRING' },
        channelId: { type: 'STRING', description: 'Canal de Discord donde publicar avisos.' },
        mentionRoleId: { type: 'STRING', description: 'ID de rol o "everyone" / "here".' },
        customMessage: { type: 'STRING' },
        title: { type: 'STRING', description: 'Título del directo para anuncio manual.' }
      },
      required: ['operation']
    }
  },
  {
    name: 'discord_manage_faq',
    description:
      'Gestiona la base de conocimiento/FAQ del servidor (reglas, horarios, mecánicas) o importa mensajes de un canal #reglas para que Alpha responda dudas.',
    parameters: {
      type: 'OBJECT',
      properties: {
        operation: { type: 'STRING', description: '"add", "remove", "list" o "import_rules".' },
        topic: { type: 'STRING' },
        answer: { type: 'STRING' },
        keywords: { type: 'ARRAY', items: { type: 'STRING' } },
        entryId: { type: 'STRING' },
        channelId: { type: 'STRING' }
      },
      required: ['operation']
    }
  },
  {
    name: 'discord_create_scheduled_event',
    description:
      'Programa un Evento oficial de Discord (torneo, wipe, evento en canal de voz o externo) con fecha/hora ISO.',
    parameters: {
      type: 'OBJECT',
      properties: {
        name: { type: 'STRING' },
        description: { type: 'STRING' },
        startIso: { type: 'STRING', description: 'Fecha/hora ISO (ej. 2026-12-28T20:00:00Z).' },
        durationMinutes: { type: 'NUMBER' },
        voiceChannelId: { type: 'STRING' },
        locationLabel: { type: 'STRING' },
        generateBannerCover: { type: 'BOOLEAN' }
      },
      required: ['name', 'startIso']
    }
  },
  {
    name: 'discord_find_members',
    description:
      'Busca miembros/jugadores del servidor por nombre, apodo, @mención o ID Snowflake para conocer su userId exacto y los roles que tienen actualmente.',
    parameters: {
      type: 'OBJECT',
      properties: {
        query: { type: 'STRING', description: 'Nombre, apodo, @mención o ID Snowflake del miembro (opcional para listar).' },
        limit: { type: 'NUMBER', description: 'Máximo de resultados (1..50, defecto 15).' }
      }
    }
  },
  {
    name: 'discord_manage_member_role',
    description:
      'Asigna ("add") o quita ("remove") un rol REAL a un miembro existente del servidor mediante la API oficial de Discord. Úsala SIEMPRE que te pidan dar o quitar un rol a un jugador.',
    parameters: {
      type: 'OBJECT',
      properties: {
        action: { type: 'STRING', description: '"add" (añadir) o "remove" (quitar). Defecto "add".' },
        userId: { type: 'STRING', description: 'ID Snowflake o mención <@id> del jugador.' },
        userQuery: { type: 'STRING', description: 'Nombre de usuario o apodo si no se conoce el ID.' },
        roleId: { type: 'STRING', description: 'ID Snowflake o <@&id> del rol.' },
        roleName: { type: 'STRING', description: 'Nombre exacto o parcial del rol si no se conoce el ID.' },
        reason: { type: 'STRING', description: 'Motivo para el log de auditoría.' }
      }
    }
  },
  {
    name: 'discord_configure_translate',
    description:
      'Configura la Auto-Traducción ES <-> EN en canales del servidor directamente desde Discord (canales hispanos, ingleses o bilingües).',
    parameters: {
      type: 'OBJECT',
      properties: {
        enabled: { type: 'BOOLEAN', description: 'Activa o desactiva la auto-traducción.' },
        spanishChannelIds: {
          type: 'ARRAY',
          description: 'Canales hispanos (traduce mensajes en inglés/otros al español).',
          items: { type: 'STRING' }
        },
        englishChannelIds: {
          type: 'ARRAY',
          description: 'Canales en inglés (traduce mensajes en español al inglés).',
          items: { type: 'STRING' }
        },
        bilingualChannelIds: {
          type: 'ARRAY',
          description: 'Canales bilingües ES <-> EN (traduce en ambos sentidos).',
          items: { type: 'STRING' }
        },
        ignoreShortMessages: { type: 'BOOLEAN' },
        replyAsEmbed: { type: 'BOOLEAN' }
      }
    }
  },
  {
    name: 'discord_configure_changelog',
    description:
      'Configura el canal donde Alpha publica automáticamente las novedades de Discord y versión de Alpha al actualizarse.',
    parameters: {
      type: 'OBJECT',
      properties: {
        enabled: { type: 'BOOLEAN', description: 'Activa o desactiva la publicación automática de updates de Discord.' },
        channelId: { type: 'STRING', description: 'Canal de Discord donde publicar los avisos de actualización.' },
        mentionRoleId: { type: 'STRING', description: 'Opcional: ID de rol, "everyone", "here" o "" para quitar mención.' },
        sendPreviewNow: { type: 'BOOLEAN', description: 'Si true, envía ahora el último changelog de Discord en el canal.' }
      }
    }
  },
  {
    name: 'discord_manage_polls',
    description:
      'Crea encuestas interactivas con botones, programación de inicio/fin ("now", "30m", "2h", "27/12/2026 20:00", ISO) y rol temporal automático que se retira al finalizar la encuesta.',
    parameters: {
      type: 'OBJECT',
      properties: {
        operation: { type: 'STRING', description: '"create", "close", "cancel" o "list".' },
        title: { type: 'STRING', description: 'Pregunta o título de la encuesta.' },
        description: { type: 'STRING' },
        options: {
          type: 'ARRAY',
          description: 'Opciones de voto (mínimo 2, máx 10). Puedes poner tempRoleId por opción.',
          items: {
            type: 'OBJECT',
            properties: {
              label: { type: 'STRING' },
              emoji: { type: 'STRING' },
              tempRoleId: { type: 'STRING' }
            },
            required: ['label']
          }
        },
        startAt: { type: 'STRING', description: 'Inicio ("now"/"ahora", "15m", fecha/hora o ISO).' },
        endAt: { type: 'STRING', description: 'Fin exacto o relativo ("2h", "28/12/2026 22:00", ISO).' },
        durationMinutes: { type: 'NUMBER', description: 'Duración alternativa en minutos (defecto 60).' },
        sharedTempRoleId: { type: 'STRING', description: 'ID de rol temporal para cualquiera que vote en la encuesta.' },
        allowMultiple: { type: 'BOOLEAN' },
        allowVoteChange: { type: 'BOOLEAN' },
        channelId: { type: 'STRING' },
        mentionRoleId: { type: 'STRING' },
        pollId: { type: 'STRING' }
      },
      required: ['operation']
    }
  },
  {
    name: 'discord_manage_tribes',
    description:
      'Crea o gestiona tribus con rol puramente estético (0 permisos, situado abajo en la cadena de roles) y lo asigna directamente a una lista de jugadores, sin crear canales privados salvo que se activen explícitamente.',
    parameters: {
      type: 'OBJECT',
      properties: {
        operation: {
          type: 'STRING',
          description:
            '"configure", "send_panel", "create", "assign_members", "remove_members", "invite", "kick", "disband", "change_color" o "list". Usa "send_panel" para publicar el panel interactivo con botón Registrar Tribu. Usa "create" en UN solo paso para crear un rol estético abajo del todo y asignarlo a "memberUserIds" (aunque solo sea 1 jugador).'
        },
        enabled: { type: 'BOOLEAN' },
        maxMembers: { type: 'NUMBER' },
        maxAlliances: { type: 'NUMBER' },
        createAllianceRoles: { type: 'BOOLEAN' },
        logChannelId: { type: 'STRING' },
        categoryId: { type: 'STRING' },
        allowTextChannel: { type: 'BOOLEAN', description: 'false por defecto. Actívalo solo si se desean canales privados.' },
        allowVoiceChannel: { type: 'BOOLEAN', description: 'false por defecto. Actívalo solo si se desea voz privada.' },
        createPrivateChannels: { type: 'BOOLEAN', description: 'false por defecto (solo rol estético). Pon true solo si piden canales privados.' },
        bottomAnchorRoleId: { type: 'STRING', description: 'Opcional: ID o nombre del rol separador debajo del cual colocar roles de tribu.' },
        tribeId: { type: 'STRING' },
        tribeName: { type: 'STRING' },
        leaderUserId: { type: 'STRING' },
        targetUserId: { type: 'STRING' },
        memberUserIds: {
          type: 'ARRAY',
          items: { type: 'STRING' },
          description: 'Lista de IDs, menciones (<@id>) o nombres de usuario a los que asignar/quitar directamente el rol de tribu.'
        },
        createIfMissing: { type: 'BOOLEAN', description: 'Si true en assign_members, crea la tribu estética si aún no existe.' },
        includeFounder: { type: 'BOOLEAN', description: 'Opcional: incluir o no al creador dentro de la tribu cuando pasa una lista.' },
        hoist: { type: 'BOOLEAN', description: 'Mostrar separado en barra lateral (false por defecto).' },
        mentionable: { type: 'BOOLEAN', description: 'Permitir mencionar el rol (false por defecto).' },
        colorHex: { type: 'STRING' },
        channelId: { type: 'STRING' }
      },
      required: ['operation']
    }
  },
  {
    name: 'discord_manage_board',
    description:
      'Configura el Tablón Estructurado de Busco Tribu e Intercambios (panel de botones/formularios o publicación directa).',
    parameters: {
      type: 'OBJECT',
      properties: {
        operation: { type: 'STRING', description: '"send_panel", "configure_channels" o "list".' },
        channelId: { type: 'STRING', description: 'Canal donde enviar el panel interactivo.' },
        lfgChannelId: { type: 'STRING', description: 'Canal destino para anuncios Busco Tribu / Reclutamiento.' },
        tradeChannelId: { type: 'STRING', description: 'Canal destino para Intercambios / Trade.' }
      },
      required: ['operation']
    }
  },
  {
    name: 'discord_manage_countdowns',
    description:
      'Crea o gestiona Cuentas Atrás en Vivo para aperturas, wipes o eventos (se actualizan automáticamente y lanzan anuncio/banner opcional al llegar a cero).',
    parameters: {
      type: 'OBJECT',
      properties: {
        operation: { type: 'STRING', description: '"create", "cancel" o "list".' },
        title: { type: 'STRING' },
        targetTime: { type: 'STRING', description: 'Cuándo termina ("2h", "26/12/2026 22:00", ISO).' },
        description: { type: 'STRING' },
        finishMessage: { type: 'STRING' },
        channelId: { type: 'STRING' },
        mentionRoleId: { type: 'STRING' },
        generateBannerOnFinish: { type: 'BOOLEAN' },
        theme: { type: 'STRING' },
        renameChannelId: { type: 'STRING' },
        countdownId: { type: 'STRING' }
      },
      required: ['operation']
    }
  },
  {
    name: 'discord_manage_alliances',
    description:
      'Propón, acepta, rechaza, rompe, consulta o configura alianzas entre tribus registradas (con rol estético opcional de alianza).',
    parameters: {
      type: 'OBJECT',
      properties: {
        operation: {
          type: 'STRING',
          description: '"propose", "create_direct", "accept", "decline", "break", "info", "list" o "configure".'
        },
        fromTribe: { type: 'STRING', description: 'Tribu origen (opcional si lideras una tribu).' },
        toTribe: { type: 'STRING', description: 'Tribu objetivo o aliada.' },
        allianceName: { type: 'STRING' },
        proposalId: { type: 'STRING' },
        allianceId: { type: 'STRING' },
        maxAlliances: { type: 'NUMBER', description: 'Solo config admin: máximo de alianzas por tribu.' },
        createAllianceRoles: { type: 'BOOLEAN', description: 'Solo config admin: crear rol estético de alianza.' }
      },
      required: ['operation']
    }
  },
  {
    name: 'discord_manage_tickets',
    description: 'Configura o cierra el ticket actual guardando su transcripción en el canal de logs.',
    parameters: {
      type: 'OBJECT',
      properties: {
        operation: { type: 'STRING', description: '"close", "config" o "send_panel".' },
        channelId: { type: 'STRING' },
        categoryId: { type: 'STRING' },
        logChannelId: { type: 'STRING' },
        supportRoleIds: { type: 'ARRAY', items: { type: 'STRING' } }
      },
      required: ['operation']
    }
  },
  {
    name: 'discord_manage_temp_voice',
    description: 'Configura el creador de Salas de Voz Temporales o edita una sala activa (renombrar, límite, bloquear/abrir).',
    parameters: {
      type: 'OBJECT',
      properties: {
        operation: { type: 'STRING', description: '"configure", "rename", "set_limit", "lock", "unlock" o "info".' },
        enabled: { type: 'BOOLEAN' },
        creatorChannelId: { type: 'STRING' },
        categoryId: { type: 'STRING' },
        nameTemplate: { type: 'STRING' },
        defaultUserLimit: { type: 'NUMBER' },
        channelId: { type: 'STRING' },
        name: { type: 'STRING' },
        limit: { type: 'NUMBER' }
      },
      required: ['operation']
    }
  }
];

export const DISCORD_PLAYER_CHAT_TOOLS: IToolDeclaration[] = [
  {
    name: 'discord_player_tribes',
    description:
      'Permite al jugador crear/registrar su propia tribu, ver información o lista de tribus, añadir/quitar compañeros si es líder (respetando límite), invitar, cambiar color, salir o disolver su tribu.',
    parameters: {
      type: 'OBJECT',
      properties: {
        operation: {
          type: 'STRING',
          description: '"info", "list", "create", "assign_members", "remove_members", "invite", "leave", "kick", "disband" o "change_color".'
        },
        tribeName: { type: 'STRING' },
        memberUserIds: { type: 'ARRAY', items: { type: 'STRING' } },
        targetUserId: { type: 'STRING' },
        colorHex: { type: 'STRING' }
      },
      required: ['operation']
    }
  },
  {
    name: 'discord_manage_alliances',
    description: 'Permite proponer, aceptar, rechazar, romper o consultar alianzas de tu tribu con otras tribus.',
    parameters: {
      type: 'OBJECT',
      properties: {
        operation: {
          type: 'STRING',
          description: '"propose", "accept", "decline", "break", "info" o "list".'
        },
        toTribe: { type: 'STRING', description: 'Nombre de la tribu con la que aliarse o romper alianza.' },
        allianceName: { type: 'STRING' },
        proposalId: { type: 'STRING' },
        allianceId: { type: 'STRING' }
      },
      required: ['operation']
    }
  },
  {
    name: 'discord_player_community',
    description:
      'Permite consultar tablón (Busco Tribu / Trade), publicar anuncio, consultar encuestas/cuentas atrás/FAQ, controlar tu propia sala temporal de voz o ver ayuda de comandos.',
    parameters: {
      type: 'OBJECT',
      properties: {
        operation: {
          type: 'STRING',
          description: '"list_board", "post_lfg", "post_trade", "list_polls", "list_countdowns", "faq_search", "temp_voice_rename", "temp_voice_limit", "temp_voice_lock", "temp_voice_unlock" o "help".'
        },
        titleOrRole: { type: 'STRING' },
        platformOrOffer: { type: 'STRING' },
        scheduleOrNeed: { type: 'STRING' },
        notes: { type: 'STRING' },
        query: { type: 'STRING' },
        voiceName: { type: 'STRING' },
        voiceLimit: { type: 'NUMBER' },
        channelId: { type: 'STRING' }
      },
      required: ['operation']
    }
  }
];

export function buildSlashCommandDefinitions() {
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
        { name: 'estilo', type: 3, description: 'Escena/estética libre (ej: dinosaurios T-Rex y templo en ruinas)', required: false },
        {
          name: 'motivo',
          type: 3,
          description: 'Escena ilustrada base',
          required: false,
          choices: [
            { name: 'Dinosaurios Primal (Rex, Raptor y Templo)', value: 'dino_primal' },
            { name: 'Pantano Sarcosuchus', value: 'sarco_swamp' },
            { name: 'Volcán Velociraptor & Meteorito', value: 'raptor_volcano' },
            { name: 'Zigurat en Ruinas', value: 'ziggurat_ruins' },
            { name: 'Ruinas y Obelisco', value: 'swamp_ruins' },
            { name: 'Circuitos Cyber', value: 'circuit' }
          ]
        },
        {
          name: 'tema',
          type: 3,
          description: 'Paleta de color',
          required: false,
          choices: [
            { name: 'Pantano Primal', value: 'primal_swamp' },
            { name: 'Volcán Jurásico', value: 'jurassic_volcano' },
            { name: 'Selva Antigua', value: 'ancient_jungle' },
            { name: 'Cyber Neon', value: 'cyber_neon' },
            { name: 'Obsidiana Morada', value: 'obsidian_purple' },
            { name: 'Oro Fundido', value: 'molten_gold' },
            { name: 'Carmesí Raid', value: 'crimson_raid' }
          ]
        },
        { name: 'fondo_imagen', type: 11, description: 'Imagen o logo adjunto opcional para usar como fondo animado', required: false },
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
    },
    {
      name: 'directos',
      type: 1,
      description: 'Configura avisos de directos (Twitch, YouTube, Kick, TikTok) en Discord',
      options: [
        {
          name: 'accion',
          type: 3,
          description: 'Acción sobre avisos de directos',
          required: true,
          choices: [
            { name: 'Añadir streamer/canal', value: 'agregar' },
            { name: 'Quitar streamer/canal', value: 'quitar' },
            { name: 'Ver lista configurada', value: 'listar' },
            { name: 'Comprobar si están en directo ahora', value: 'probar' },
            { name: 'Anunciar directo ahora manualmente', value: 'anunciar' },
            { name: 'Configurar Twitch API (Modal privado)', value: 'config_twitch' },
            { name: 'Fijar canal/rol por defecto', value: 'canal' }
          ]
        },
        {
          name: 'plataforma',
          type: 3,
          description: 'Plataforma del directo',
          required: false,
          choices: [
            { name: 'Twitch', value: 'twitch' },
            { name: 'YouTube', value: 'youtube' },
            { name: 'Kick', value: 'kick' },
            { name: 'TikTok', value: 'tiktok' }
          ]
        },
        { name: 'streamer', type: 3, description: 'Usuario, @handle, ID UC... o enlace', required: false },
        { name: 'canal_discord', type: 7, description: 'Canal donde publicar los avisos', required: false },
        { name: 'rol_mencion', type: 8, description: 'Rol a mencionar al empezar directo', required: false },
        { name: 'titulo', type: 3, description: 'Título o mensaje personalizado del directo', required: false }
      ]
    },
    {
      name: 'ticket',
      type: 1,
      description: 'Gestiona el sistema de tickets privados y transcripciones',
      options: [
        {
          name: 'accion',
          type: 3,
          description: 'Qué hacer con los tickets',
          required: true,
          choices: [
            { name: 'Enviar panel de abrir tickets aquí', value: 'enviar_panel' },
            { name: 'Cerrar y transcribir este ticket', value: 'cerrar' },
            { name: 'Configurar categoría, logs y rol soporte', value: 'config' }
          ]
        },
        { name: 'canal_panel', type: 7, description: 'Canal donde publicar el panel', required: false },
        { name: 'categoria_tickets', type: 7, description: 'Categoría donde crear los canales ticket', required: false },
        { name: 'canal_logs', type: 7, description: 'Canal para guardar transcripciones', required: false },
        { name: 'rol_soporte', type: 8, description: 'Rol de staff que atiende tickets', required: false }
      ]
    },
    {
      name: 'panel-roles',
      type: 1,
      description: 'Crea un panel interactivo de botones para auto-asignar roles o verificar',
      options: [
        { name: 'titulo', type: 3, description: 'Título del panel', required: true },
        {
          name: 'modo',
          type: 3,
          description: 'Comportamiento del panel',
          required: false,
          choices: [
            { name: 'Múltiple (añadir/quitar cada rol)', value: 'toggle' },
            { name: 'Exclusivo (solo uno del panel)', value: 'single' },
            { name: 'Verificación de reglas', value: 'verify' }
          ]
        },
        { name: 'rol1', type: 8, description: 'Primer rol del panel', required: true },
        { name: 'nombre1', type: 3, description: 'Texto del botón 1', required: false },
        { name: 'rol2', type: 8, description: 'Segundo rol opcional', required: false },
        { name: 'nombre2', type: 3, description: 'Texto del botón 2', required: false },
        { name: 'rol3', type: 8, description: 'Tercer rol opcional', required: false },
        { name: 'nombre3', type: 3, description: 'Texto del botón 3', required: false },
        { name: 'canal', type: 7, description: 'Canal donde enviarlo', required: false },
        { name: 'descripcion', type: 3, description: 'Descripción opcional del panel', required: false }
      ]
    },
    {
      name: 'evento',
      type: 1,
      description: 'Programa un evento oficial en el servidor de Discord',
      options: [
        { name: 'titulo', type: 3, description: 'Nombre del evento', required: true },
        { name: 'fecha_iso', type: 3, description: 'Inicio ISO (ej. 2026-12-28T20:00:00Z)', required: true },
        { name: 'descripcion', type: 3, description: 'Descripción o premios', required: false },
        { name: 'duracion_minutos', type: 4, description: 'Duración en minutos (defecto 90)', required: false },
        { name: 'canal_voz', type: 7, description: 'Canal de voz si es evento en voz', required: false },
        { name: 'lugar', type: 3, description: 'Ubicación si es evento externo', required: false },
        { name: 'con_portada', type: 5, description: 'Generar portada automática con Alpha', required: false }
      ]
    },
    {
      name: 'faq',
      type: 1,
      description: 'Configura la base de conocimiento/FAQ para que Alpha responda dudas',
      options: [
        {
          name: 'accion',
          type: 3,
          description: 'Acción FAQ',
          required: true,
          choices: [
            { name: 'Añadir/Actualizar pregunta o regla', value: 'agregar' },
            { name: 'Quitar entrada por tema', value: 'quitar' },
            { name: 'Listar FAQ guardada', value: 'listar' },
            { name: 'Importar mensajes de un canal #reglas', value: 'importar_reglas' }
          ]
        },
        { name: 'tema', type: 3, description: 'Tema o pregunta corta', required: false },
        { name: 'respuesta', type: 3, description: 'Respuesta oficial que dará Alpha', required: false },
        { name: 'palabras_clave', type: 3, description: 'Palabras clave separadas por comas', required: false },
        { name: 'canal_reglas', type: 7, description: 'Canal del que importar reglas', required: false }
      ]
    },
    {
      name: 'rol',
      type: 1,
      description: 'Añade o quita un rol real a un jugador del servidor en el acto',
      options: [
        {
          name: 'accion',
          type: 3,
          description: 'Añadir o quitar el rol',
          required: true,
          choices: [
            { name: 'Añadir rol al jugador', value: 'add' },
            { name: 'Quitar rol al jugador', value: 'remove' }
          ]
        },
        { name: 'usuario', type: 6, description: 'Jugador al que asignar o quitar el rol', required: true },
        { name: 'rol', type: 8, description: 'Rol de Discord a aplicar', required: true },
        { name: 'motivo', type: 3, description: 'Motivo opcional del cambio', required: false }
      ]
    },
    {
      name: 'traductor',
      type: 1,
      description: 'Configura la Auto-Traducción ES <-> EN en los canales del servidor',
      options: [
        {
          name: 'accion',
          type: 3,
          description: 'Modo del canal o acción del traductor',
          required: true,
          choices: [
            { name: 'Marcar como canal HISPANO (EN → ES)', value: 'spanish' },
            { name: 'Marcar como canal INGLÉS (ES → EN)', value: 'english' },
            { name: 'Marcar como canal BILINGÜE (ES ↔ EN)', value: 'bilingual' },
            { name: 'Activar traductor automático', value: 'enable' },
            { name: 'Desactivar traductor automático', value: 'disable' },
            { name: 'Quitar traducción de este canal', value: 'remove_channel' },
            { name: 'Ver estado actual', value: 'status' },
            { name: 'Limpiar todos los canales', value: 'clear' }
          ]
        },
        {
          name: 'canal',
          type: 7,
          description: 'Canal a configurar (por defecto el canal actual)',
          required: false
        }
      ]
    },
    {
      name: 'changelog',
      type: 1,
      description: 'Configura avisos automáticos al actualizar funciones de Discord en Alpha',
      options: [
        {
          name: 'accion',
          type: 3,
          description: 'Acción a realizar sobre los avisos de actualización',
          required: true,
          choices: [
            { name: 'Configurar canal y activar avisos', value: 'canal' },
            { name: 'Activar avisos automáticos', value: 'activar' },
            { name: 'Desactivar avisos automáticos', value: 'desactivar' },
            { name: 'Elegir o quitar rol de mención', value: 'rol' },
            { name: 'Enviar prueba con las novedades actuales', value: 'probar' },
            { name: 'Ver estado actual', value: 'estado' }
          ]
        },
        {
          name: 'canal',
          type: 7,
          description: 'Canal donde Alpha enviará novedades de Discord (defecto: canal actual)',
          required: false
        },
        {
          name: 'rol',
          type: 8,
          description: 'Rol opcional a mencionar al publicar actualización',
          required: false
        }
      ]
    },
    {
      name: 'encuesta',
      type: 1,
      description: 'Crea encuestas con botones, horario de inicio/fin y rol temporal automático',
      options: [
        {
          name: 'accion',
          type: 3,
          description: 'Qué hacer con la encuesta',
          required: true,
          choices: [
            { name: 'Crear encuesta programada/inmediata', value: 'crear' },
            { name: 'Cerrar encuesta ahora y quitar roles', value: 'cerrar' },
            { name: 'Cancelar encuesta', value: 'cancelar' },
            { name: 'Listar encuestas activas/programadas', value: 'listar' }
          ]
        },
        { name: 'pregunta', type: 3, description: 'Pregunta principal de la encuesta', required: false },
        { name: 'opciones', type: 3, description: 'Opciones separadas por "|" (ej: Día | Noche | Fin de semana)', required: false },
        { name: 'duracion', type: 3, description: 'Duración desde inicio (ej: 30m, 2h, 1d)', required: false },
        { name: 'inicio', type: 3, description: 'Cuándo empieza ("ahora", "15m", "27/12/2026 20:00" o ISO)', required: false },
        { name: 'fin', type: 3, description: 'Fecha/hora exacta de cierre (opcional si pones duración)', required: false },
        { name: 'rol_temporal', type: 8, description: 'Rol temporal para quien vote (se quita al terminar)', required: false },
        { name: 'roles_por_opcion', type: 3, description: 'Opcional: roles IDs separados por "|" para cada botón', required: false },
        { name: 'permitir_cambio', type: 5, description: 'Permitir cambiar voto antes del cierre (true)', required: false },
        { name: 'canal', type: 7, description: 'Canal destino (por defecto actual)', required: false },
        { name: 'rol_mencion', type: 8, description: 'Rol opcional a mencionar al abrirse', required: false },
        { name: 'encuesta_id', type: 3, description: 'ID de encuesta (para cerrar/cancelar)', required: false }
      ]
    },
    {
      name: 'tribu',
      type: 1,
      description: 'Tribus con rol estético abajo en la cadena, panel con botón y asignación a listas',
      options: [
        {
          name: 'accion',
          type: 3,
          description: 'Acción sobre tribus',
          required: true,
          choices: [
            { name: 'Crear tribu / rol estético', value: 'crear' },
            { name: 'Enviar panel con botón de registro (admin)', value: 'enviar_panel' },
            { name: 'Dar rol de tribu a lista (admin)', value: 'asignar_lista' },
            { name: 'Quitar rol de tribu a lista (admin)', value: 'quitar_lista' },
            { name: 'Invitar jugador a mi tribu', value: 'invitar' },
            { name: 'Salir de mi tribu', value: 'salir' },
            { name: 'Expulsar miembro (líder/admin)', value: 'expulsar' },
            { name: 'Cambiar color de tribu (líder/admin)', value: 'cambiar_color' },
            { name: 'Disolver tribu (líder/admin)', value: 'disolver' },
            { name: 'Ver info / lista de tribus', value: 'info' },
            { name: 'Configurar sistema de tribus (admin)', value: 'config' }
          ]
        },
        { name: 'nombre', type: 3, description: 'Nombre de la tribu (crear/asignar/disolver)', required: false },
        { name: 'miembros', type: 3, description: 'Lista de personas (@user1 @user2 o nombres separados por coma)', required: false },
        { name: 'jugador', type: 6, description: 'Jugador individual a invitar o expulsar', required: false },
        { name: 'color_hex', type: 3, description: 'Color del rol (verde, azul o #10b981)', required: false },
        { name: 'canal', type: 7, description: 'Canal destino para enviar el panel de registro de tribus', required: false },
        { name: 'max_miembros', type: 4, description: 'Límite máximo por tribu (solo config admin)', required: false },
        { name: 'max_alianzas', type: 4, description: 'Límite de alianzas por tribu (solo config admin)', required: false },
        { name: 'log_canal', type: 7, description: 'Solo config admin: canal de registro de tribus y alianzas', required: false },
        { name: 'canales_privados', type: 5, description: 'Solo config: crear canales privados además del rol (defecto: false)', required: false },
        { name: 'rol_referencia', type: 8, description: 'Solo config: rol separador debajo del cual colocar roles de tribu', required: false },
        { name: 'categoria', type: 7, description: 'Categoría si activas canales privados (solo config)', required: false }
      ]
    },
    {
      name: 'tablon',
      type: 1,
      description: 'Tablón estructurado de Busco Tribu e Intercambios con formularios',
      options: [
        {
          name: 'accion',
          type: 3,
          description: 'Acción del tablón comunitario',
          required: true,
          choices: [
            { name: 'Enviar panel con botones (Busco Tribu / Trade)', value: 'enviar_panel' },
            { name: 'Configurar canales destino (admin)', value: 'config_canales' },
            { name: 'Listar anuncios abiertos', value: 'listar' }
          ]
        },
        { name: 'canal_panel', type: 7, description: 'Canal donde enviar el panel interactivo', required: false },
        { name: 'canal_busco_tribu', type: 7, description: 'Canal para anuncios Busco Tribu / Reclutamiento', required: false },
        { name: 'canal_intercambios', type: 7, description: 'Canal para anuncios de Intercambio / Trade', required: false }
      ]
    },
    {
      name: 'cuentatras',
      type: 1,
      description: 'Cuenta atrás en vivo para aperturas, wipes o eventos',
      options: [
        {
          name: 'accion',
          type: 3,
          description: 'Acción sobre cuentas atrás',
          required: true,
          choices: [
            { name: 'Crear cuenta atrás en vivo', value: 'crear' },
            { name: 'Cancelar cuenta atrás', value: 'cancelar' },
            { name: 'Listar cuentas atrás activas', value: 'listar' }
          ]
        },
        { name: 'titulo', type: 3, description: 'Título de la apertura / evento / wipe', required: false },
        { name: 'fecha_o_duracion', type: 3, description: 'Objetivo ("2h", "30m", "27/12/2026 20:00" o ISO)', required: false },
        { name: 'mensaje_final', type: 3, description: 'Texto a publicar cuando llegue a cero', required: false },
        { name: 'canal', type: 7, description: 'Canal donde publicar la cuenta atrás', required: false },
        { name: 'rol_mencion', type: 8, description: 'Rol a mencionar al llegar a cero', required: false },
        { name: 'banner_al_terminar', type: 5, description: 'Generar banner animado al llegar a cero', required: false },
        { name: 'canal_contador_nombre', type: 7, description: 'Canal opcional cuyo nombre muestre tiempo restante', required: false },
        { name: 'id', type: 3, description: 'ID de la cuenta atrás (para cancelar)', required: false }
      ]
    },
    {
      name: 'alianza',
      type: 1,
      description: 'Propón, acepta, rompe o configura alianzas entre tribus registradas',
      options: [
        {
          name: 'accion',
          type: 3,
          description: 'Acción sobre alianzas',
          required: true,
          choices: [
            { name: 'Proponer alianza a otra tribu', value: 'proponer' },
            { name: 'Aceptar propuesta entrante', value: 'aceptar' },
            { name: 'Rechazar propuesta entrante', value: 'rechazar' },
            { name: 'Romper alianza activa', value: 'romper' },
            { name: 'Ver alianzas / estado', value: 'info' },
            { name: 'Crear alianza directa (admin)', value: 'crear_directa' },
            { name: 'Configurar límite de alianzas (admin)', value: 'config' }
          ]
        },
        { name: 'tribu_destino', type: 3, description: 'Nombre de la tribu rival o aliada', required: false },
        { name: 'tribu_origen', type: 3, description: 'Opcional/Admin: primera tribu', required: false },
        { name: 'nombre_alianza', type: 3, description: 'Nombre personalizado para el rol de alianza', required: false },
        { name: 'propuesta_id', type: 3, description: 'ID opcional de propuesta', required: false },
        { name: 'max_alianzas', type: 4, description: 'Solo config admin: máximo por tribu (0-20)', required: false },
        { name: 'rol_alianza', type: 5, description: 'Solo config admin: crear rol estético de alianza', required: false }
      ]
    },
    {
      name: 'automod',
      type: 1,
      description: 'Configura Auto-Moderación 24/7 (anti-scam, invites, raid, palabras y timeout)',
      options: [
        {
          name: 'accion',
          type: 3,
          description: 'Ajuste de Auto-Mod a modificar',
          required: true,
          choices: [
            { name: 'Ver estado actual', value: 'estado' },
            { name: 'Activar Auto-Mod', value: 'activar' },
            { name: 'Desactivar Auto-Mod', value: 'desactivar' },
            { name: 'Alternar Anti-Scam', value: 'antiscam' },
            { name: 'Alternar Anti-Invites', value: 'antiinvites' },
            { name: 'Alternar Anti-Spam', value: 'antispam' },
            { name: 'Alternar Anti-Raid', value: 'antiraid' },
            { name: 'Fijar palabras prohibidas', value: 'palabras' },
            { name: 'Fijar minutos de silencio (timeout)', value: 'timeout' }
          ]
        },
        { name: 'activado', type: 5, description: 'Activar (true) o desactivar (false)', required: false },
        { name: 'palabras', type: 3, description: 'Palabras prohibidas separadas por coma', required: false },
        { name: 'minutos', type: 4, description: 'Minutos de timeout automático (0-1440)', required: false }
      ]
    },
    {
      name: 'voz',
      type: 1,
      description: 'Configura Salas de Voz Temporales o edita tu sala de voz actual',
      options: [
        {
          name: 'accion',
          type: 3,
          description: 'Acción sobre salas temporales',
          required: true,
          choices: [
            { name: 'Ver estado / info', value: 'info' },
            { name: 'Configurar canal creador (admin)', value: 'config' },
            { name: 'Renombrar mi sala actual', value: 'renombrar' },
            { name: 'Cambiar límite de usuarios de mi sala', value: 'limite' },
            { name: 'Bloquear mi sala (solo invitados)', value: 'bloquear' },
            { name: 'Abrir mi sala de voz', value: 'abrir' }
          ]
        },
        { name: 'canal_creador', type: 7, description: 'Solo config admin: canal voz Join to Create', required: false },
        { name: 'categoria', type: 7, description: 'Solo config admin: categoría donde crear salas', required: false },
        { name: 'plantilla', type: 3, description: 'Plantilla de nombre (ej: 🔊 Sala de {user})', required: false },
        { name: 'nombre', type: 3, description: 'Nuevo nombre para tu sala actual', required: false },
        { name: 'limite', type: 4, description: 'Máximo de usuarios (0 = sin límite, máx 99)', required: false }
      ]
    },
    {
      name: 'bienvenida',
      type: 1,
      description: 'Configura y prueba mensajes/banners de bienvenida y despedida',
      options: [
        {
          name: 'accion',
          type: 3,
          description: 'Acción sobre entradas y salidas',
          required: true,
          choices: [
            { name: 'Ver configuración actual', value: 'estado' },
            { name: 'Activar bienvenida y canal', value: 'activar_entrada' },
            { name: 'Desactivar bienvenida', value: 'desactivar_entrada' },
            { name: 'Activar despedida y canal', value: 'activar_salida' },
            { name: 'Desactivar despedida', value: 'desactivar_salida' },
            { name: 'Activar/desactivar banner bienvenida', value: 'banner' },
            { name: 'Editar título/mensaje bienvenida', value: 'textos' },
            { name: 'Enviar mensaje de prueba aquí', value: 'probar' }
          ]
        },
        { name: 'canal_entrada', type: 7, description: 'Canal de bienvenidas', required: false },
        { name: 'canal_salida', type: 7, description: 'Canal de despedidas', required: false },
        { name: 'banner_activo', type: 5, description: 'Enviar banner visual al entrar', required: false },
        { name: 'titulo', type: 3, description: 'Título de bienvenida', required: false },
        { name: 'mensaje', type: 3, description: 'Texto de bienvenida ({user}, {server}, {memberCount})', required: false }
      ]
    },
    {
      name: 'ayuda',
      type: 1,
      description: 'Muestra todos los comandos y funciones disponibles para ti en Discord',
      options: [
        {
          name: 'tema',
          type: 3,
          description: 'Categoría de ayuda',
          required: false,
          choices: [
            { name: 'Resumen general', value: 'todo' },
            { name: 'Tribus y Alianzas', value: 'tribus' },
            { name: 'Comunidad (Tablón, Tickets, Voz, Encuestas)', value: 'comunidad' },
            { name: 'Moderación y Administración', value: 'admin' }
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
  page: 1 | 2 | 3 | 4 | 5 | 6 = 1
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

  const autoMod = cfg.autoMod;
  const tickets = cfg.tickets;
  const tempVoice = cfg.tempVoice;
  const streams = cfg.streams;
  const faq = cfg.knowledgeFaq;
  const autoTr = cfg.autoTranslate;
  const changelog = cfg.changelog;

  const pageDescriptions: Record<1 | 2 | 3 | 4 | 5 | 6, string> = {
    1: 'Configura directamente desde Discord los canales de **Entradas/Salidas**, el **canal de Logs**, y qué **Roles** pueden editar el servidor y moderar hablando con Alpha.',
    2: 'Ajustes de **Auto-Rol de entrada**, **canal dedicado de chat IA**, **banners automáticos** y textos personalizados.',
    3: 'Configura desde Discord **Auto-Moderación 24/7** (Anti-Scam, Anti-Invite, Anti-Raid, palabras bloqueadas), **Tickets Privados** y **Salas de Voz Temporales**.',
    4: 'Configura **Avisos de Directos** (Twitch, YouTube, Kick, TikTok) y la **Base de Conocimiento / FAQ Viva** sin salir de Discord.',
    5: 'Configura la **Auto-Traducción ES ↔ EN** directamente desde Discord: elige canales hispanos, ingleses o bilingües y Alpha traducirá en segundo plano.',
    6: 'Configura un canal para que Alpha **publique automáticamente las novedades nuevas solo de Discord** y su número de versión cada vez que se actualice.'
  };

  const fields =
    page <= 2
      ? [
          { name: '🛡️ Roles Autorizados (Editar/Mod)', value: adminRolesText, inline: false },
          { name: '📥 Canal Entradas (Bienvenida)', value: `${welcomeChannelText} (${welcomeStatus})`, inline: true },
          { name: '📤 Canal Salidas (Despedida)', value: `${goodbyeChannelText} (${goodbyeStatus})`, inline: true },
          { name: '⚖️ Canal Logs Moderación', value: modLogText, inline: true },
          { name: '🎖️ Auto-Rol al Entrar', value: autoRoleText, inline: true },
          { name: '💬 Canal IA / Chat Público', value: `${cmdChannelText} · Público: ${cfg.allowPublicChat ? 'ON' : 'OFF'}`, inline: true }
        ]
      : page === 3
        ? [
            {
              name: '🛡️ Auto-Moderación 24/7',
              value:
                `Estado: **${autoMod.enabled ? 'ON' : 'OFF'}** · Scam: ${autoMod.antiScamEnabled ? 'ON' : 'OFF'} · Invites: ${autoMod.antiInviteEnabled ? 'ON' : 'OFF'} · Anti-Raid: ${autoMod.antiRaidEnabled ? 'ON' : 'OFF'} · Timeout: ${autoMod.timeoutMinutes}m · Palabras: ${autoMod.blockedWords.length}`,
              inline: false
            },
            {
              name: '🎫 Sistema de Tickets',
              value:
                `Categoría: ${tickets.categoryId ? `<#${tickets.categoryId}>` : 'Sin categoría'} · Soporte: ${
                  tickets.supportRoleIds.length > 0 ? tickets.supportRoleIds.map((r) => `<@&${r}>`).join(', ') : 'Admins'
                }`,
              inline: true
            },
            {
              name: '🎧 Voz Temporal (Join to Create)',
              value: `Estado: **${tempVoice.enabled ? 'ON' : 'OFF'}** · Canal: ${
                tempVoice.creatorChannelId ? `<#${tempVoice.creatorChannelId}>` : 'Sin seleccionar'
              }`,
              inline: true
            }
          ]
        : page === 4
          ? [
              {
                name: '📡 Avisos de Directos',
                value:
                  `Estado: **${streams.enabled ? 'ON' : 'OFF'}** · Canal defecto: ${
                    streams.defaultChannelId ? `<#${streams.defaultChannelId}>` : 'Sin seleccionar'
                  } · Mención: ${
                    streams.defaultMentionRoleId
                      ? streams.defaultMentionRoleId === 'everyone' || streams.defaultMentionRoleId === 'here'
                        ? `@${streams.defaultMentionRoleId}`
                        : `<@&${streams.defaultMentionRoleId}>`
                      : 'Sin mención'
                  } · Twitch API: ${streams.twitchClientId ? 'Configurada' : 'Pendiente (opcional)'}`,
                inline: false
              },
              {
                name: '🎥 Creadores Vigilados',
                value:
                  streams.watchers.length > 0
                    ? streams.watchers
                        .slice(0, 8)
                        .map((w) => `• **${w.platform.toUpperCase()}** \`${w.handle}\` → <#${w.channelId}> ${w.isLive ? '🔴 LIVE' : '⚪'}`)
                        .join('\n')
                    : 'Ninguno aún. Pulsa **➕ Añadir Streamer** o usa `/directos agregar`.',
                inline: false
              },
              {
                name: '📚 FAQ Viva del Servidor',
                value: `IA FAQ: **${faq.enabled ? 'ON' : 'OFF'}** · Auto-Chat sin mención: **${faq.autoReplyInChat !== false ? 'ON' : 'OFF'}** · Entradas guardadas: **${faq.entries.length}**`,
                inline: false
              }
            ]
          : page === 5
              ? [
                  {
                    name: '🌐 Auto-Traducción ES ↔ EN',
                    value:
                      `Estado: **${autoTr.enabled ? 'ON' : 'OFF'}** · Formato: **${autoTr.replyAsEmbed ? 'Embed' : 'Texto silencioso'}** · Filtrar ok/gg/xd: **${autoTr.ignoreShortMessages ? 'ON' : 'OFF'}**`,
                    inline: false
                  },
                  {
                    name: '🇪🇸 Canales Hispanos (Inglés/Otros → Español)',
                    value:
                      autoTr.spanishChannelIds.length > 0
                        ? autoTr.spanishChannelIds.map((c) => `<#${c}>`).join(', ')
                        : 'Ninguno configurado',
                    inline: false
                  },
                  {
                    name: '🇬🇧 Canales Ingleses (Español → Inglés)',
                    value:
                      autoTr.englishChannelIds.length > 0
                        ? autoTr.englishChannelIds.map((c) => `<#${c}>`).join(', ')
                        : 'Ninguno configurado',
                    inline: false
                  },
                  {
                    name: '🔄 Canales Bilingües (Autodetecta ES ↔ EN)',
                    value:
                      autoTr.bilingualChannelIds.length > 0
                        ? autoTr.bilingualChannelIds.map((c) => `<#${c}>`).join(', ')
                        : 'Ninguno configurado',
                    inline: false
                  }
                ]
              : [
                  {
                    name: '🚀 Avisos de Updates del Bot (Solo Discord)',
                    value:
                      `Estado: **${changelog?.enabled ? 'ON' : 'OFF'}** · Canal: ${
                        changelog?.channelId ? `<#${changelog.channelId}>` : 'Sin seleccionar'
                      } · Mención: ${
                        changelog?.mentionRoleId
                          ? changelog.mentionRoleId === 'everyone' || changelog.mentionRoleId === 'here'
                            ? `@${changelog.mentionRoleId}`
                            : `<@&${changelog.mentionRoleId}>`
                          : 'Sin mención'
                      }`,
                    inline: false
                  },
                  {
                    name: '📦 Versión Actual / Último Aviso',
                    value: `Alpha instalada: \`v${resolveCurrentAlphaVersion()}\` · Última anunciada aquí: ${
                      changelog?.lastAnnouncedVersion ? `\`v${changelog.lastAnnouncedVersion}\`` : 'Ninguna aún'
                    }`,
                    inline: false
                  }
                ];

  const embed = {
    title: `⚙️ Menú de Configuración de Alpha · ${guildName || 'Servidor'}`,
    description: pageDescriptions[page],
    color: page >= 3 ? 0x0ea5e9 : 0x6366f1,
    fields,
    footer: { text: `Alpha Control Panel · Servidor ${guildId} · Página ${page}/6` }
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
            }
          ]
        },
        {
          type: 1,
          components: [
            { type: 2, style: 2, label: '← Pág 1', custom_id: 'alpha_cfg_page_1' },
            { type: 2, style: 1, label: 'AutoMod, Tickets y Voz (Pág 3) →', custom_id: 'alpha_cfg_page_3' },
            { type: 2, style: 1, label: 'Directos y FAQ (Pág 4) →', custom_id: 'alpha_cfg_page_4' },
            { type: 2, style: 1, label: '🌐 Traductor (Pág 5) →', custom_id: 'alpha_cfg_page_5' }
          ]
        }
      ]
    };
  }

  if (page === 3) {
    return {
      embeds: [embed],
      components: [
        {
          type: 1,
          components: [
            {
              type: 8,
              custom_id: 'alpha_cfg_tempvoice_ch',
              placeholder: '🎧 Canal de Voz "Crear Sala" para Salas Temporales...',
              channel_types: [2],
              min_values: 0,
              max_values: 1
            }
          ]
        },
        {
          type: 1,
          components: [
            {
              type: 8,
              custom_id: 'alpha_cfg_tickets_cat',
              placeholder: '🎫 Categoría donde abrir los canales privados de Tickets...',
              channel_types: [4],
              min_values: 0,
              max_values: 1
            }
          ]
        },
        {
          type: 1,
          components: [
            {
              type: 6,
              custom_id: 'alpha_cfg_tickets_roles',
              placeholder: '🛡️ Roles de Staff con acceso a los Tickets...',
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
              style: autoMod.enabled ? 3 : 2,
              label: `Auto-Mod: ${autoMod.enabled ? 'ON' : 'OFF'}`,
              custom_id: 'alpha_cfg_toggle_automod'
            },
            {
              type: 2,
              style: autoMod.antiScamEnabled ? 3 : 2,
              label: `Anti-Scam: ${autoMod.antiScamEnabled ? 'ON' : 'OFF'}`,
              custom_id: 'alpha_cfg_toggle_antiscam'
            },
            {
              type: 2,
              style: autoMod.antiInviteEnabled ? 3 : 2,
              label: `Anti-Invites: ${autoMod.antiInviteEnabled ? 'ON' : 'OFF'}`,
              custom_id: 'alpha_cfg_toggle_antiinvite'
            },
            {
              type: 2,
              style: autoMod.antiRaidEnabled ? 3 : 2,
              label: `Anti-Raid: ${autoMod.antiRaidEnabled ? 'ON' : 'OFF'}`,
              custom_id: 'alpha_cfg_toggle_antiraid'
            },
            {
              type: 2,
              style: tempVoice.enabled ? 3 : 2,
              label: `Voz Temp: ${tempVoice.enabled ? 'ON' : 'OFF'}`,
              custom_id: 'alpha_cfg_toggle_tempvoice'
            }
          ]
        },
        {
          type: 1,
          components: [
            { type: 2, style: 1, label: 'Palabras / Timeout', custom_id: 'alpha_cfg_open_automod_modal' },
            { type: 2, style: 3, label: '🎫 Enviar Panel Tickets', custom_id: 'alpha_cfg_send_ticket_panel' },
            { type: 2, style: 2, label: '← Pág 2', custom_id: 'alpha_cfg_page_2' },
            { type: 2, style: 1, label: 'Directos & FAQ →', custom_id: 'alpha_cfg_page_4' },
            { type: 2, style: 1, label: '🌐 Traductor →', custom_id: 'alpha_cfg_page_5' }
          ]
        }
      ]
    };
  }

  if (page === 4) {
    return {
      embeds: [embed],
      components: [
        {
          type: 1,
          components: [
            {
              type: 8,
              custom_id: 'alpha_cfg_stream_ch',
              placeholder: '📡 Canal por defecto para avisos de Directos...',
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
              type: 6,
              custom_id: 'alpha_cfg_stream_role',
              placeholder: '🔔 Rol a mencionar cuando empiece un Directo...',
              min_values: 0,
              max_values: 1
            }
          ]
        },
        {
          type: 1,
          components: [
            { type: 2, style: 3, label: '➕ Añadir Streamer', custom_id: 'alpha_cfg_open_add_stream_modal' },
            { type: 2, style: 1, label: '🔑 Config Twitch API', custom_id: 'alpha_cfg_open_twitch_modal' },
            { type: 2, style: 1, label: '📡 Comprobar Directos', custom_id: 'alpha_cfg_check_streams_now' },
            {
              type: 2,
              style: streams.enabled ? 3 : 2,
              label: `Directos: ${streams.enabled ? 'ON' : 'OFF'}`,
              custom_id: 'alpha_cfg_toggle_streams'
            }
          ]
        },
        {
          type: 1,
          components: [
            { type: 2, style: 1, label: '➕ Añadir FAQ', custom_id: 'alpha_cfg_open_add_faq_modal' },
            {
              type: 2,
              style: faq.enabled ? 3 : 2,
              label: `FAQ IA: ${faq.enabled ? 'ON' : 'OFF'}`,
              custom_id: 'alpha_cfg_toggle_faq'
            },
            {
              type: 2,
              style: faq.enabled && faq.autoReplyInChat !== false ? 3 : 2,
              label: `Auto-Chat FAQ: ${faq.autoReplyInChat !== false ? 'ON' : 'OFF'}`,
              custom_id: 'alpha_cfg_toggle_faq_autoreply'
            }
          ]
        },
        {
          type: 1,
          components: [
            { type: 2, style: 2, label: '← Pág 3', custom_id: 'alpha_cfg_page_3' },
            { type: 2, style: 1, label: '🌐 Traductor (Pág 5) →', custom_id: 'alpha_cfg_page_5' },
            { type: 2, style: 2, label: '🏠 Pág 1', custom_id: 'alpha_cfg_page_1' }
          ]
        }
      ]
    };
  }

  if (page === 5) {
    return {
      embeds: [embed],
      components: [
        {
          type: 1,
          components: [
            {
              type: 8,
              custom_id: 'alpha_cfg_tr_es_chs',
              placeholder: '🇪🇸 Canales Hispanos (traduce otros idiomas → Español)...',
              channel_types: [0, 5],
              min_values: 0,
              max_values: 10
            }
          ]
        },
        {
          type: 1,
          components: [
            {
              type: 8,
              custom_id: 'alpha_cfg_tr_en_chs',
              placeholder: '🇬🇧 Canales Ingleses (traduce Español → Inglés)...',
              channel_types: [0, 5],
              min_values: 0,
              max_values: 10
            }
          ]
        },
        {
          type: 1,
          components: [
            {
              type: 8,
              custom_id: 'alpha_cfg_tr_bi_chs',
              placeholder: '🔄 Canales Bilingües (autodetecta y traduce ES ↔ EN)...',
              channel_types: [0, 5],
              min_values: 0,
              max_values: 10
            }
          ]
        },
        {
          type: 1,
          components: [
            {
              type: 2,
              style: autoTr.enabled ? 3 : 2,
              label: `Traductor: ${autoTr.enabled ? 'ON' : 'OFF'}`,
              custom_id: 'alpha_cfg_toggle_tr'
            },
            {
              type: 2,
              style: autoTr.ignoreShortMessages ? 3 : 2,
              label: `Filtrar gg/ok: ${autoTr.ignoreShortMessages ? 'ON' : 'OFF'}`,
              custom_id: 'alpha_cfg_toggle_tr_short'
            },
            {
              type: 2,
              style: autoTr.replyAsEmbed ? 3 : 2,
              label: `Modo: ${autoTr.replyAsEmbed ? 'Embed' : 'Texto'}`,
              custom_id: 'alpha_cfg_toggle_tr_embed'
            },
            {
              type: 2,
              style: 4,
              label: 'Limpiar Canales',
              custom_id: 'alpha_cfg_tr_clear'
            }
          ]
        },
        {
          type: 1,
          components: [
            { type: 2, style: 2, label: '← Pág 4', custom_id: 'alpha_cfg_page_4' },
            { type: 2, style: 1, label: '🚀 Updates (Pág 6) →', custom_id: 'alpha_cfg_page_6' },
            { type: 2, style: 2, label: '🏠 Pág 1', custom_id: 'alpha_cfg_page_1' }
          ]
        }
      ]
    };
  }

  if (page === 6) {
    return {
      embeds: [embed],
      components: [
        {
          type: 1,
          components: [
            {
              type: 8,
              custom_id: 'alpha_cfg_changelog_ch',
              placeholder: '🚀 Canal donde publicar novedades de Discord al actualizar Alpha...',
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
              type: 6,
              custom_id: 'alpha_cfg_changelog_role',
              placeholder: '🔔 Rol opcional a mencionar cuando haya nueva versión...',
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
              style: changelog?.enabled ? 3 : 2,
              label: `Updates Discord: ${changelog?.enabled ? 'ON' : 'OFF'}`,
              custom_id: 'alpha_cfg_toggle_changelog'
            },
            {
              type: 2,
              style: 1,
              label: '🧪 Probar Último Changelog',
              custom_id: 'alpha_cfg_test_changelog'
            },
            {
              type: 2,
              style: 4,
              label: 'Quitar Rol Mención',
              custom_id: 'alpha_cfg_clear_changelog_role'
            }
          ]
        },
        {
          type: 1,
          components: [
            { type: 2, style: 2, label: '← Pág 5', custom_id: 'alpha_cfg_page_5' },
            { type: 2, style: 2, label: '🏠 Pág 1', custom_id: 'alpha_cfg_page_1' }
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
            label: 'Pág 2: Auto-Rol →',
            custom_id: 'alpha_cfg_page_2'
          },
          {
            type: 2,
            style: 1,
            label: 'Pág 4: Directos/Mod →',
            custom_id: 'alpha_cfg_page_4'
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
  private streamPollTimer: ReturnType<typeof setInterval> | null = null;
  private lastStreamPollByGuild = new Map<string, number>();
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
    if (this.streamPollTimer) {
      clearInterval(this.streamPollTimer);
      this.streamPollTimer = null;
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
      this.lastStreamPollByGuild.clear();
      resetAutoModRuntimeState();
      resetCommunityRuntimeState();
      resetStreamMonitorCacheForTests();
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
        this.startStreamPollTimer();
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
        const nextGuildCfg = discordGuildStore.updateGuildConfig(gid, { guildName: gName });
        if (
          eventType === 'GUILD_CREATE' &&
          this.token &&
          nextGuildCfg.changelog?.enabled &&
          nextGuildCfg.changelog?.channelId
        ) {
          try {
            await maybeAnnounceDiscordChangelogForGuild({
              token: this.token,
              guildId: gid,
              guildName: gName,
              guildConfig: nextGuildCfg,
              fetchOverride: this.customFetch || undefined
            });
          } catch {}
        }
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

      case 'VOICE_STATE_UPDATE': {
        const gid = String(data.guild_id || '');
        if (gid && this.token) {
          await handleGuildVoiceStateUpdate({
            token: this.token,
            guildId: gid,
            data,
            fetchOverride: this.customFetch || undefined
          });
        }
        break;
      }

      case 'INTERACTION_CREATE': {
        await this.handleInteractionCreate(data);
        break;
      }
    }
  }

  private startStreamPollTimer(): void {
    if (this.streamPollTimer) {
      clearInterval(this.streamPollTimer);
    }
    this.streamPollTimer = setInterval(() => {
      if (this.stoppedManually || !this.token) return;
      void this.pollConnectedGuildStreamsNow();
      void this.pollConnectedGuildSchedulesNow();
    }, 15_000);
    if (typeof this.streamPollTimer.unref === 'function') {
      this.streamPollTimer.unref();
    }
  }

  public async pollConnectedGuildSchedulesNow(
    targetGuildId?: string,
    nowMs = Date.now()
  ): Promise<{
    pollsStarted: number;
    pollsClosed: number;
    removedTempRoles: number;
    countdownsUpdated: number;
    countdownsCompleted: number;
  }> {
    if (!this.token) {
      return {
        pollsStarted: 0,
        pollsClosed: 0,
        removedTempRoles: 0,
        countdownsUpdated: 0,
        countdownsCompleted: 0
      };
    }
    const guildIds = targetGuildId ? [targetGuildId] : Array.from(this.guilds.keys());
    let pollsStarted = 0;
    let pollsClosed = 0;
    let removedTempRoles = 0;
    let countdownsUpdated = 0;
    let countdownsCompleted = 0;

    for (const gid of guildIds) {
      try {
        const pollOut = await tickGuildPolls({
          token: this.token,
          guildId: gid,
          nowMs,
          fetchOverride: this.customFetch || undefined
        });
        pollsStarted += pollOut.started;
        pollsClosed += pollOut.closed;
        removedTempRoles += pollOut.removedRoles;
      } catch {}

      try {
        const cdOut = await tickGuildCountdowns({
          token: this.token,
          guildId: gid,
          nowMs,
          fetchOverride: this.customFetch || undefined
        });
        countdownsUpdated += cdOut.updated;
        countdownsCompleted += cdOut.completed;
      } catch {}
    }

    return {
      pollsStarted,
      pollsClosed,
      removedTempRoles,
      countdownsUpdated,
      countdownsCompleted
    };
  }

  public async pollConnectedGuildStreamsNow(targetGuildId?: string): Promise<{
    checked: number;
    notified: number;
    details: Array<{ watcherId: string; handle: string; platform: string; live: boolean; statusText: string }>;
  }> {
    if (!this.token) return { checked: 0, notified: 0, details: [] };
    const guildIds = targetGuildId ? [targetGuildId] : Array.from(this.guilds.keys());
    let totalChecked = 0;
    let totalNotified = 0;
    const allDetails: Array<{
      watcherId: string;
      handle: string;
      platform: string;
      live: boolean;
      statusText: string;
    }> = [];

    for (const gid of guildIds) {
      const cfg = discordGuildStore.getGuildConfig(gid);
      const minIntervalMs = Math.max(Number(cfg.streams?.pollIntervalSeconds || 90), 30) * 1000;
      const lastAt = this.lastStreamPollByGuild.get(gid) || 0;
      if (!targetGuildId && Date.now() - lastAt < minIntervalMs) {
        continue;
      }
      this.lastStreamPollByGuild.set(gid, Date.now());
      try {
        const res = await pollGuildStreamWatchers({
          token: this.token,
          guildId: gid,
          fetchOverride: this.customFetch || undefined
        });
        totalChecked += res.checked;
        totalNotified += res.notified;
        allDetails.push(...res.details);
      } catch {}
    }

    return { checked: totalChecked, notified: totalNotified, details: allDetails };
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

    if (!isTestPreview) {
      const raidCheck = trackMemberJoinForAntiRaid(cfg, guildId, user.id);
      if (raidCheck.triggered && cfg.modLogChannelId) {
        try {
          await DiscordExecutor.apiRequest(
            this.token,
            `/channels/${cfg.modLogChannelId}/messages`,
            {
              method: 'POST',
              body: {
                embeds: [
                  {
                    title: '🚨 Alerta Anti-Raid en Progreso',
                    description: `Han entrado **${raidCheck.joinCount} miembros** en los últimos **${raidCheck.windowSeconds}s**.`,
                    color: 0xef4444,
                    fields: [
                      {
                        name: 'Últimos usuarios',
                        value: raidCheck.recentUserIds.slice(-8).map((id) => `<@${id}>`).join(' '),
                        inline: false
                      }
                    ],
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
                        label: '⏸️ Pausar Auto-Rol',
                        custom_id: 'alpha_antiraid_pause_autorole'
                      },
                      {
                        type: 2,
                        style: 2,
                        label: '✅ Descartar Alerta',
                        custom_id: 'alpha_antiraid_dismiss'
                      }
                    ]
                  }
                ]
              }
            },
            this.customFetch || undefined
          );
        } catch {}
      }
    }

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
    authorName?: string;
    isAuthorizedAdmin?: boolean;
    toolName: string;
    args: Record<string, unknown>;
    attachmentsOut: Array<{ buffer: Buffer; filename: string; mimeType: string }>;
  }): Promise<unknown> {
    const executor = new DiscordExecutor();
    const { guildId, channelId, toolName, args } = params;
    const isAuthorized = params.isAuthorizedAdmin !== false;
    const PLAYER_SAFE_TOOLS = new Set([
      'discord_player_tribes',
      'discord_manage_alliances',
      'discord_player_community'
    ]);
    if (!isAuthorized && !PLAYER_SAFE_TOOLS.has(toolName)) {
      throw new Error(`Permiso denegado: la herramienta ${toolName} es exclusiva para administradores o roles autorizados.`);
    }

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

      case 'discord_configure_guild_features': {
        const cur = discordGuildStore.getGuildConfig(guildId);
        const toCleanArray = (val: unknown) =>
          Array.isArray(val) ? val.map((x) => String(x).trim()).filter(Boolean) : undefined;
        const blockedWords = toCleanArray(args.blockedWords);
        const supportRoles = toCleanArray(args.ticketsSupportRoleIds);

        const next = discordGuildStore.updateGuildConfig(guildId, {
          autoMod: {
            ...cur.autoMod,
            ...(typeof args.autoModEnabled === 'boolean' ? { enabled: args.autoModEnabled } : {}),
            ...(typeof args.antiScamEnabled === 'boolean' ? { antiScamEnabled: args.antiScamEnabled } : {}),
            ...(typeof args.antiInviteEnabled === 'boolean' ? { antiInviteEnabled: args.antiInviteEnabled } : {}),
            ...(typeof args.antiSpamEnabled === 'boolean' ? { antiSpamEnabled: args.antiSpamEnabled } : {}),
            ...(typeof args.antiRaidEnabled === 'boolean' ? { antiRaidEnabled: args.antiRaidEnabled } : {}),
            ...(typeof args.aiContextFilterEnabled === 'boolean'
              ? { aiContextFilterEnabled: args.aiContextFilterEnabled }
              : {}),
            ...(blockedWords !== undefined ? { blockedWords } : {}),
            ...(typeof args.timeoutMinutes === 'number'
              ? { timeoutMinutes: Math.min(Math.max(Math.floor(args.timeoutMinutes), 0), 10080) }
              : {})
          },
          tickets: {
            ...cur.tickets,
            ...(typeof args.ticketsCategoryId === 'string'
              ? { categoryId: args.ticketsCategoryId || undefined }
              : {}),
            ...(typeof args.ticketsLogChannelId === 'string'
              ? { logChannelId: args.ticketsLogChannelId || undefined }
              : {}),
            ...(supportRoles !== undefined ? { supportRoleIds: supportRoles } : {})
          },
          tempVoice: {
            ...cur.tempVoice,
            ...(typeof args.tempVoiceEnabled === 'boolean' ? { enabled: args.tempVoiceEnabled } : {}),
            ...(typeof args.tempVoiceCreatorChannelId === 'string'
              ? { creatorChannelId: args.tempVoiceCreatorChannelId || undefined }
              : {}),
            ...(typeof args.tempVoiceCategoryId === 'string'
              ? { categoryId: args.tempVoiceCategoryId || undefined }
              : {}),
            ...(typeof args.tempVoiceNameTemplate === 'string' && args.tempVoiceNameTemplate.trim()
              ? { nameTemplate: args.tempVoiceNameTemplate.trim().slice(0, 80) }
              : {}),
            ...(typeof args.tempVoiceUserLimit === 'number'
              ? { defaultUserLimit: Math.min(Math.max(Math.floor(args.tempVoiceUserLimit), 0), 99) }
              : {})
          }
        });
        return {
          updated: true,
          autoMod: next.autoMod,
          tickets: next.tickets,
          tempVoice: next.tempVoice
        };
      }

      case 'discord_create_ticket_panel': {
        const cur = discordGuildStore.getGuildConfig(guildId);
        const targetCh = String(args.channelId || channelId);
        const supportRoles = Array.isArray(args.supportRoleIds)
          ? args.supportRoleIds.map((r) => String(r).trim()).filter(Boolean)
          : cur.tickets.supportRoleIds;
        const next = discordGuildStore.updateGuildConfig(guildId, {
          tickets: {
            ...cur.tickets,
            enabled: true,
            panelChannelId: targetCh,
            ...(typeof args.categoryId === 'string' && args.categoryId ? { categoryId: args.categoryId } : {}),
            ...(typeof args.logChannelId === 'string' && args.logChannelId ? { logChannelId: args.logChannelId } : {}),
            supportRoleIds: supportRoles
          }
        });
        const cached = this.guilds.get(guildId);
        const payload = buildTicketPanelPayload(cached?.name || next.guildName || 'Servidor', next);
        await DiscordExecutor.apiRequest(
          this.token,
          `/channels/${targetCh}/messages`,
          { method: 'POST', body: payload },
          this.customFetch || undefined
        );
        return { sent: true, channelId: targetCh };
      }

      case 'discord_create_role_panel': {
        const cur = discordGuildStore.getGuildConfig(guildId);
        const targetCh = String(args.channelId || channelId);
        const modeRaw = String(args.mode || 'toggle').toLowerCase();
        const mode: 'toggle' | 'single' | 'verify' =
          modeRaw === 'single' || modeRaw === 'verify' ? modeRaw : 'toggle';
        const rawItems = Array.isArray(args.items) ? (args.items as Array<Record<string, unknown>>) : [];
        const items = rawItems
          .map((it) => ({
            roleId: String(it.roleId || '').trim(),
            label: String(it.label || 'Rol').trim().slice(0, 60),
            ...(it.emoji ? { emoji: String(it.emoji).trim() } : {})
          }))
          .filter((it) => /^\d{16,22}$/.test(it.roleId));

        if (items.length === 0) {
          throw new Error('Debes indicar al menos un item con roleId válido y label.');
        }

        const panelId = `rp_${Date.now().toString(36)}`;
        const panel: IDiscordRolePanel = {
          id: panelId,
          title: String(args.title || 'Selector de Roles').trim().slice(0, 120),
          ...(args.description ? { description: String(args.description).trim().slice(0, 600) } : {}),
          channelId: targetCh,
          mode,
          items
        };
        const payload = buildRolePanelMessagePayload(panel);
        const sent = (await DiscordExecutor.apiRequest(
          this.token,
          `/channels/${targetCh}/messages`,
          { method: 'POST', body: payload },
          this.customFetch || undefined
        )) as { id?: string };

        panel.messageId = sent?.id;
        discordGuildStore.updateGuildConfig(guildId, {
          rolePanels: [...(cur.rolePanels || []).filter((p) => p.id !== panelId), panel]
        });
        return { created: true, panelId, channelId: targetCh, itemsCount: items.length };
      }

      case 'discord_manage_streamers': {
        const op = String(args.operation || 'list').toLowerCase();
        const cur = discordGuildStore.getGuildConfig(guildId);
        const platformRaw = String(args.platform || 'twitch').toLowerCase();
        const platform: DiscordStreamPlatform =
          platformRaw === 'youtube' || platformRaw === 'kick' || platformRaw === 'tiktok'
            ? platformRaw
            : 'twitch';

        if (op === 'list') {
          return { watchers: cur.streams.watchers, defaults: { channelId: cur.streams.defaultChannelId, mentionRoleId: cur.streams.defaultMentionRoleId } };
        }
        if (op === 'configure_defaults') {
          const next = discordGuildStore.updateGuildConfig(guildId, {
            streams: {
              ...cur.streams,
              ...(typeof args.channelId === 'string' ? { defaultChannelId: args.channelId || undefined } : {}),
              ...(typeof args.mentionRoleId === 'string' ? { defaultMentionRoleId: args.mentionRoleId || undefined } : {})
            }
          });
          return { updated: true, defaultChannelId: next.streams.defaultChannelId, defaultMentionRoleId: next.streams.defaultMentionRoleId };
        }
        if (op === 'test') {
          return await this.pollConnectedGuildStreamsNow(guildId);
        }
        if (op === 'announce') {
          const handleInput = String(args.handle || '').trim();
          const targetCh = String(args.channelId || cur.streams.defaultChannelId || channelId);
          if (!handleInput) throw new Error('Indica handle/canal para anunciar el directo.');
          return await announceStreamLiveManually({
            token: this.token,
            guildId,
            platform,
            handleInput,
            channelId: targetCh,
            title: args.title ? String(args.title) : undefined,
            mentionRoleId: args.mentionRoleId ? String(args.mentionRoleId) : undefined,
            fetchOverride: this.customFetch || undefined
          });
        }
        if (op === 'remove') {
          const normalized = normalizeStreamTarget(platform, String(args.handle || ''));
          const nextWatchers = cur.streams.watchers.filter(
            (w) => !(w.platform === platform && w.handle === normalized) && w.handle !== normalized
          );
          discordGuildStore.updateGuildConfig(guildId, {
            streams: { ...cur.streams, watchers: nextWatchers }
          });
          return { removed: cur.streams.watchers.length - nextWatchers.length, watchers: nextWatchers };
        }
        if (op === 'add') {
          const normalized = normalizeStreamTarget(platform, String(args.handle || ''));
          if (!normalized) throw new Error('Indica el usuario/handle o enlace del creador.');
          const targetCh = String(args.channelId || cur.streams.defaultChannelId || channelId);
          const id = `${platform}_${normalized}`;
          const nextWatcher = {
            id,
            platform,
            handle: normalized,
            displayName: String(args.displayName || normalized),
            channelId: targetCh,
            ...(args.mentionRoleId
              ? { mentionRoleId: String(args.mentionRoleId) }
              : cur.streams.defaultMentionRoleId
                ? { mentionRoleId: cur.streams.defaultMentionRoleId }
                : {}),
            customMessage: args.customMessage
              ? String(args.customMessage)
              : '🔴 **{streamer}** está en directo en **{platform}** {mention}\n**{title}**\n{url}',
            enabled: true,
            isLive: false
          };
          const filtered = cur.streams.watchers.filter((w) => w.id !== id);
          discordGuildStore.updateGuildConfig(guildId, {
            streams: {
              ...cur.streams,
              enabled: true,
              watchers: [...filtered, nextWatcher]
            }
          });
          return { added: true, watcher: nextWatcher };
        }
        throw new Error(`Operación de directos desconocida: ${op}`);
      }

      case 'discord_manage_faq': {
        const op = String(args.operation || 'list').toLowerCase();
        const cur = discordGuildStore.getGuildConfig(guildId);
        if (op === 'list') {
          return { enabled: cur.knowledgeFaq.enabled, entries: cur.knowledgeFaq.entries };
        }
        if (op === 'import_rules') {
          const targetCh = String(args.channelId || cur.knowledgeFaq.rulesChannelId || channelId);
          return await importFaqFromDiscordChannel({
            token: this.token,
            guildId,
            channelId: targetCh,
            fetchOverride: this.customFetch || undefined
          });
        }
        if (op === 'remove') {
          const targetId = String(args.entryId || args.topic || '').trim().toLowerCase();
          const nextEntries = cur.knowledgeFaq.entries.filter(
            (e) => e.id.toLowerCase() !== targetId && !e.topic.toLowerCase().includes(targetId)
          );
          discordGuildStore.updateGuildConfig(guildId, {
            knowledgeFaq: { ...cur.knowledgeFaq, entries: nextEntries }
          });
          return { removed: cur.knowledgeFaq.entries.length - nextEntries.length, count: nextEntries.length };
        }
        if (op === 'add') {
          const topic = String(args.topic || '').trim();
          const answer = String(args.answer || '').trim();
          if (!topic || !answer) throw new Error('Indica topic y answer para la entrada FAQ.');
          const keywords =
            Array.isArray(args.keywords) && args.keywords.length > 0
              ? args.keywords.map((k) => String(k).trim()).filter(Boolean)
              : topic.toLowerCase().split(/\s+/).filter((w) => w.length >= 3);
          const slug = topic
            .toLowerCase()
            .normalize('NFD')
            .replace(/[\u0300-\u036f]/g, '')
            .replace(/[^a-z0-9]+/g, '_')
            .replace(/^_+|_+$/g, '')
            .slice(0, 40);
          const id = `faq_${slug || Date.now().toString(36)}`;
          const entry = { id, topic, keywords, answer, updatedAt: new Date().toISOString() };
          const nextEntries = [...cur.knowledgeFaq.entries.filter((e) => e.id !== id), entry];
          const autoReplyActive = cur.knowledgeFaq.autoReplyInChat !== false;
          discordGuildStore.updateGuildConfig(guildId, {
            knowledgeFaq: {
              ...cur.knowledgeFaq,
              enabled: true,
              autoReplyInChat: autoReplyActive,
              entries: nextEntries
            }
          });
          return { added: true, autoReplyInChat: autoReplyActive, entry };
        }
        throw new Error(`Operación FAQ desconocida: ${op}`);
      }

      case 'discord_create_scheduled_event': {
        let coverUri: string | undefined;
        if (args.generateBannerCover) {
          try {
            const rendered = await DiscordBannerEngine.renderBanner({
              title: String(args.name || 'EVENTO').slice(0, 36).toUpperCase(),
              subtitle: args.locationLabel ? String(args.locationLabel) : 'Evento Oficial',
              theme: 'primal_swamp',
              animated: false,
              width: 800,
              height: 320
            });
            coverUri = `data:image/png;base64,${rendered.buffer.toString('base64')}`;
          } catch {}
        }
        return await createDiscordScheduledEvent({
          token: this.token,
          guildId,
          name: String(args.name || 'Evento Alpha'),
          description: args.description ? String(args.description) : undefined,
          startIso: String(args.startIso || ''),
          durationMinutes: typeof args.durationMinutes === 'number' ? args.durationMinutes : 90,
          voiceChannelId: args.voiceChannelId ? String(args.voiceChannelId) : undefined,
          locationLabel: args.locationLabel ? String(args.locationLabel) : undefined,
          coverImageDataUri: coverUri,
          fetchOverride: this.customFetch || undefined
        });
      }

      case 'discord_find_members': {
        const members = await DiscordExecutor.findGuildMembers(
          this.token,
          guildId,
          args.query ? String(args.query) : undefined,
          typeof args.limit === 'number' ? args.limit : 15,
          this.customFetch || undefined
        );
        return { guildId, total: members.length, members };
      }

      case 'discord_manage_member_role': {
        const cur = discordGuildStore.getGuildConfig(guildId);
        return await DiscordExecutor.resolveAndManageMemberRole(
          this.token,
          guildId,
          {
            operation: args.action ? String(args.action) : 'add',
            userId: args.userId ? String(args.userId) : undefined,
            userQuery: args.userQuery ? String(args.userQuery) : undefined,
            roleId: args.roleId ? String(args.roleId) : undefined,
            roleName: args.roleName ? String(args.roleName) : undefined,
            reason: args.reason ? String(args.reason) : undefined,
            modLogChannelId: cur.modLogChannelId,
            actorLabel: `<@${params.moderatorId}>`
          },
          this.customFetch || undefined
        );
      }

      case 'discord_configure_translate': {
        const cur = discordGuildStore.getGuildConfig(guildId);
        let nextTr = { ...cur.autoTranslate };
        const cleanArr = (v: unknown) =>
          Array.isArray(v)
            ? Array.from(new Set(v.map((c) => String(c).trim()).filter(Boolean)))
            : undefined;
        const esArr = cleanArr(args.spanishChannelIds);
        const enArr = cleanArr(args.englishChannelIds);
        const biArr = cleanArr(args.bilingualChannelIds);
        if (esArr !== undefined) nextTr = applyAutoTranslateChannelAssignment(nextTr, 'spanish', esArr);
        if (enArr !== undefined) nextTr = applyAutoTranslateChannelAssignment(nextTr, 'english', enArr);
        if (biArr !== undefined) nextTr = applyAutoTranslateChannelAssignment(nextTr, 'bilingual', biArr);
        if (typeof args.enabled === 'boolean') {
          nextTr.enabled = args.enabled;
        } else if (esArr?.length || enArr?.length || biArr?.length) {
          nextTr.enabled = true;
        }
        if (typeof args.ignoreShortMessages === 'boolean') {
          nextTr.ignoreShortMessages = args.ignoreShortMessages;
        }
        if (typeof args.replyAsEmbed === 'boolean') {
          nextTr.replyAsEmbed = args.replyAsEmbed;
        }
        const saved = discordGuildStore.updateGuildConfig(guildId, { autoTranslate: nextTr });
        return { updated: true, autoTranslate: saved.autoTranslate };
      }

      case 'discord_configure_changelog': {
        const cur = discordGuildStore.getGuildConfig(guildId);
        const channelIdNext =
          typeof args.channelId === 'string' ? args.channelId.trim() || undefined : cur.changelog?.channelId;
        const enabledNext =
          typeof args.enabled === 'boolean'
            ? args.enabled
            : channelIdNext
              ? true
              : cur.changelog?.enabled;
        const nextCfg = discordGuildStore.updateGuildConfig(guildId, {
          changelog: {
            ...cur.changelog,
            enabled: Boolean(enabledNext),
            channelId: channelIdNext,
            ...(typeof args.mentionRoleId === 'string'
              ? { mentionRoleId: args.mentionRoleId.trim() || undefined }
              : {})
          }
        });
        let previewResult: unknown = undefined;
        if (args.sendPreviewNow && nextCfg.changelog?.channelId && this.token) {
          const cached = this.guilds.get(guildId);
          previewResult = await maybeAnnounceDiscordChangelogForGuild({
            token: this.token,
            guildId,
            guildName: cached?.name || nextCfg.guildName || 'Servidor',
            guildConfig: nextCfg,
            forcePreview: true,
            fetchOverride: this.customFetch || undefined
          });
        }
        return { updated: true, changelog: nextCfg.changelog, ...(previewResult ? { previewResult } : {}) };
      }

      case 'discord_manage_polls': {
        const op = String(args.operation || 'list').toLowerCase();
        if (op === 'create') {
          const rawOpts = Array.isArray(args.options)
            ? (args.options as Array<{ label?: string; emoji?: string; tempRoleId?: string }>).map((o) => ({
                label: String(o?.label || '').trim(),
                ...(o?.emoji ? { emoji: String(o.emoji) } : {}),
                ...(o?.tempRoleId ? { tempRoleId: String(o.tempRoleId) } : {})
              }))
            : [];
          return await createScheduledPoll({
            token: this.token,
            guildId,
            channelId: args.channelId ? String(args.channelId) : params.channelId,
            createdByUserId: params.moderatorId,
            title: String(args.title || 'Encuesta del Servidor'),
            description: args.description ? String(args.description) : undefined,
            options: rawOpts,
            startAt: args.startAt ? String(args.startAt) : undefined,
            endAt: args.endAt ? String(args.endAt) : undefined,
            durationMinutes: typeof args.durationMinutes === 'number' ? args.durationMinutes : undefined,
            sharedTempRoleId: args.sharedTempRoleId ? String(args.sharedTempRoleId) : undefined,
            allowMultiple: Boolean(args.allowMultiple),
            allowVoteChange: args.allowVoteChange !== false,
            mentionRoleId: args.mentionRoleId ? String(args.mentionRoleId) : undefined,
            fetchOverride: this.customFetch || undefined
          });
        }
        if (op === 'close' || op === 'cancel') {
          return await closeOrCancelPollNow({
            token: this.token,
            guildId,
            pollId: String(args.pollId || ''),
            cancel: op === 'cancel',
            fetchOverride: this.customFetch || undefined
          });
        }
        const curPolls = discordGuildStore.getGuildConfig(guildId).polls || [];
        return { total: curPolls.length, polls: curPolls };
      }

      case 'discord_manage_tribes': {
        const cur = discordGuildStore.getGuildConfig(guildId);
        const op = String(args.operation || 'list').toLowerCase();
        const rawMembersArg =
          Array.isArray(args.memberUserIds) && args.memberUserIds.length > 0
            ? args.memberUserIds.map((v) => String(v || ''))
            : typeof args.memberUserIds === 'string' && args.memberUserIds.trim()
              ? args.memberUserIds
              : typeof args.targetUserId === 'string' && args.targetUserId.trim()
                ? args.targetUserId
                : op === 'create' && typeof args.leaderUserId === 'string' && args.leaderUserId.trim()
                  ? args.leaderUserId
                  : undefined;

        if (op === 'send_panel' || op === 'panel' || op === 'send_launcher' || op === 'launcher') {
          const targetChannel = args.channelId ? String(args.channelId) : params.channelId;
          const sent = await sendGuildTribePanel({
            token: this.token,
            guildId,
            channelId: targetChannel,
            fetchOverride: this.customFetch || undefined
          });
          return { sent: true, ...sent };
        }
        if (op === 'configure') {
          const next = discordGuildStore.updateGuildConfig(guildId, {
            tribes: {
              ...cur.tribes,
              ...(typeof args.enabled === 'boolean' ? { enabled: args.enabled } : {}),
              ...(typeof args.maxMembers === 'number'
                ? { maxMembers: Math.max(1, Math.min(50, Math.floor(args.maxMembers))) }
                : {}),
              ...(typeof args.maxAlliances === 'number'
                ? { maxAlliances: Math.max(0, Math.min(20, Math.floor(args.maxAlliances))) }
                : {}),
              ...(typeof args.createAllianceRoles === 'boolean'
                ? { createAllianceRoles: args.createAllianceRoles }
                : {}),
              ...(typeof args.logChannelId === 'string'
                ? { logChannelId: args.logChannelId.trim() || undefined }
                : {}),
              ...(typeof args.categoryId === 'string'
                ? { categoryId: args.categoryId.trim() || undefined }
                : {}),
              ...(typeof args.bottomAnchorRoleId === 'string'
                ? { bottomAnchorRoleId: args.bottomAnchorRoleId.trim() || undefined }
                : {}),
              ...(typeof args.allowTextChannel === 'boolean'
                ? { allowTextChannel: args.allowTextChannel }
                : {}),
              ...(typeof args.allowVoiceChannel === 'boolean'
                ? { allowVoiceChannel: args.allowVoiceChannel }
                : {})
            }
          });
          return { updated: true, tribes: next.tribes };
        }
        if (op === 'create') {
          const created = await createGuildTribe({
            token: this.token,
            guildId,
            botId: this.status.botId,
            founderUserId: args.leaderUserId ? String(args.leaderUserId) : params.moderatorId,
            name: String(args.tribeName || 'Nueva Tribu'),
            colorHex: args.colorHex ? String(args.colorHex) : undefined,
            memberList: rawMembersArg,
            includeFounder: typeof args.includeFounder === 'boolean' ? args.includeFounder : undefined,
            isAuthorizedAdmin: true,
            createPrivateChannels:
              typeof args.createPrivateChannels === 'boolean' ? args.createPrivateChannels : undefined,
            bottomAnchorRoleId: args.bottomAnchorRoleId ? String(args.bottomAnchorRoleId) : undefined,
            hoist: typeof args.hoist === 'boolean' ? args.hoist : false,
            mentionable: typeof args.mentionable === 'boolean' ? args.mentionable : false,
            fetchOverride: this.customFetch || undefined
          });
          return { created: true, tribe: created };
        }
        if (op === 'assign_members' || op === 'assign' || op === 'add_members') {
          return await assignMembersToTribe({
            token: this.token,
            guildId,
            botId: this.status.botId,
            actorUserId: params.moderatorId,
            tribeId: args.tribeId ? String(args.tribeId) : undefined,
            tribeName: args.tribeName ? String(args.tribeName) : undefined,
            memberList: rawMembersArg || [],
            createIfMissing: args.createIfMissing !== false,
            colorHex: args.colorHex ? String(args.colorHex) : undefined,
            bottomAnchorRoleId: args.bottomAnchorRoleId ? String(args.bottomAnchorRoleId) : undefined,
            isAuthorizedAdmin: true,
            fetchOverride: this.customFetch || undefined
          });
        }
        if (op === 'remove_members' || op === 'remove') {
          return await removeMembersFromTribe({
            token: this.token,
            guildId,
            actorUserId: params.moderatorId,
            tribeId: args.tribeId ? String(args.tribeId) : undefined,
            tribeName: args.tribeName ? String(args.tribeName) : undefined,
            memberList: rawMembersArg || [],
            isAuthorizedAdmin: true,
            fetchOverride: this.customFetch || undefined
          });
        }
        if (op === 'invite') {
          return await inviteMemberToTribe({
            token: this.token,
            guildId,
            channelId: args.channelId ? String(args.channelId) : params.channelId,
            inviterUserId: args.leaderUserId ? String(args.leaderUserId) : params.moderatorId,
            targetUserId: String(args.targetUserId || ''),
            tribeId: args.tribeId ? String(args.tribeId) : undefined,
            tribeName: args.tribeName ? String(args.tribeName) : undefined,
            isAuthorizedAdmin: true,
            fetchOverride: this.customFetch || undefined
          });
        }
        if (op === 'kick') {
          const msg = await leaveOrKickFromTribe({
            token: this.token,
            guildId,
            actorUserId: params.moderatorId,
            targetUserId: String(args.targetUserId || ''),
            isAuthorizedAdmin: true,
            fetchOverride: this.customFetch || undefined
          });
          return { ok: true, message: msg };
        }
        if (op === 'disband') {
          const msg = await disbandGuildTribe({
            token: this.token,
            guildId,
            actorUserId: params.moderatorId,
            isAuthorizedAdmin: true,
            tribeId: args.tribeId ? String(args.tribeId) : undefined,
            tribeName: args.tribeName ? String(args.tribeName) : undefined,
            fetchOverride: this.customFetch || undefined
          });
          return { ok: true, message: msg };
        }
        if (op === 'change_color' || op === 'color') {
          const updated = await updateGuildTribeColor({
            token: this.token,
            guildId,
            actorUserId: params.moderatorId,
            tribeId: args.tribeId ? String(args.tribeId) : undefined,
            tribeName: args.tribeName ? String(args.tribeName) : undefined,
            colorHex: String(args.colorHex || '#10b981'),
            isAuthorizedAdmin: true,
            fetchOverride: this.customFetch || undefined
          });
          return { updated: true, tribe: updated.tribe, colorHex: updated.colorHex };
        }
        return {
          maxMembers: cur.tribes?.maxMembers || 3,
          maxAlliances: cur.tribes?.maxAlliances ?? 1,
          enabled: cur.tribes?.enabled !== false,
          cosmeticBottomRole: !cur.tribes?.allowTextChannel && !cur.tribes?.allowVoiceChannel,
          total: (cur.tribes?.entries || []).length,
          entries: cur.tribes?.entries || [],
          alliances: cur.tribes?.alliances || []
        };
      }

      case 'discord_manage_board': {
        const cur = discordGuildStore.getGuildConfig(guildId);
        const op = String(args.operation || 'list').toLowerCase();
        if (op === 'configure_channels') {
          const next = discordGuildStore.updateGuildConfig(guildId, {
            communityBoard: {
              ...cur.communityBoard,
              enabled: true,
              ...(typeof args.lfgChannelId === 'string'
                ? { lfgChannelId: args.lfgChannelId.trim() || undefined }
                : {}),
              ...(typeof args.tradeChannelId === 'string'
                ? { tradeChannelId: args.tradeChannelId.trim() || undefined }
                : {})
            }
          });
          return { updated: true, communityBoard: next.communityBoard };
        }
        if (op === 'send_panel') {
          const targetCh = args.channelId ? String(args.channelId) : params.channelId;
          const posted = (await DiscordExecutor.apiRequest(
            this.token,
            `/channels/${targetCh}/messages`,
            { method: 'POST', body: buildBoardLauncherPayload() },
            this.customFetch || undefined
          )) as { id?: string };
          discordGuildStore.updateGuildConfig(guildId, {
            communityBoard: {
              ...cur.communityBoard,
              enabled: true,
              panelChannelId: targetCh,
              ...(posted?.id ? { panelMessageId: posted.id } : {})
            }
          });
          return { sent: true, channelId: targetCh, messageId: posted?.id };
        }
        return {
          communityBoard: {
            ...cur.communityBoard,
            postsCount: (cur.communityBoard?.posts || []).length
          }
        };
      }

      case 'discord_manage_countdowns': {
        const cur = discordGuildStore.getGuildConfig(guildId);
        const op = String(args.operation || 'list').toLowerCase();
        if (op === 'create') {
          const created = await createLiveCountdown({
            token: this.token,
            guildId,
            channelId: args.channelId ? String(args.channelId) : params.channelId,
            title: String(args.title || 'Cuenta Atrás'),
            targetTime: String(args.targetTime || '1h'),
            description: args.description ? String(args.description) : undefined,
            finishMessage: args.finishMessage ? String(args.finishMessage) : undefined,
            mentionRoleId: args.mentionRoleId ? String(args.mentionRoleId) : undefined,
            generateBannerOnFinish: Boolean(args.generateBannerOnFinish),
            theme: args.theme ? String(args.theme) : undefined,
            renameChannelId: args.renameChannelId ? String(args.renameChannelId) : undefined,
            fetchOverride: this.customFetch || undefined
          });
          return { created: true, countdown: created };
        }
        if (op === 'cancel') {
          const targetId = String(args.countdownId || '').trim();
          const next = (cur.countdowns || []).map((c) =>
            c.id === targetId ? { ...c, status: 'cancelled' as const } : c
          );
          discordGuildStore.updateGuildConfig(guildId, { countdowns: next });
          return { cancelled: true, countdownId: targetId };
        }
        return { total: (cur.countdowns || []).length, countdowns: cur.countdowns || [] };
      }

      case 'discord_manage_alliances': {
        const cur = discordGuildStore.getGuildConfig(guildId);
        const op = String(args.operation || 'info').toLowerCase();
        if (op === 'configure') {
          if (!isAuthorized) {
            throw new Error('Solo administradores pueden configurar el sistema de alianzas.');
          }
          const next = discordGuildStore.updateGuildConfig(guildId, {
            tribes: {
              ...cur.tribes,
              ...(typeof args.maxAlliances === 'number'
                ? { maxAlliances: Math.max(0, Math.min(20, Math.floor(args.maxAlliances))) }
                : {}),
              ...(typeof args.createAllianceRoles === 'boolean'
                ? { createAllianceRoles: args.createAllianceRoles }
                : {})
            }
          });
          await refreshGuildTribePanel(this.token, guildId, this.customFetch || undefined);
          return { updated: true, maxAlliances: next.tribes.maxAlliances, createAllianceRoles: next.tribes.createAllianceRoles };
        }
        if (op === 'propose' || op === 'create_direct') {
          if (op === 'create_direct' && !isAuthorized) {
            throw new Error('Solo administradores pueden crear alianzas directas sin aceptación.');
          }
          return await proposeTribeAlliance({
            token: this.token,
            guildId,
            channelId,
            actorUserId: params.moderatorId,
            fromTribeQuery: args.fromTribe ? String(args.fromTribe) : undefined,
            toTribeQuery: String(args.toTribe || ''),
            proposedName: args.allianceName ? String(args.allianceName) : undefined,
            immediate: op === 'create_direct',
            isAuthorizedAdmin: isAuthorized,
            fetchOverride: this.customFetch || undefined
          });
        }
        if (op === 'accept' || op === 'decline') {
          const message = await respondTribeAllianceProposal({
            token: this.token,
            guildId,
            clickerUserId: params.moderatorId,
            proposalId: args.proposalId ? String(args.proposalId) : undefined,
            action: op === 'accept' ? 'accept' : 'decline',
            isAuthorizedAdmin: isAuthorized,
            fetchOverride: this.customFetch || undefined
          });
          return { ok: true, message };
        }
        if (op === 'break') {
          const message = await breakTribeAlliance({
            token: this.token,
            guildId,
            actorUserId: params.moderatorId,
            allianceId: args.allianceId ? String(args.allianceId) : undefined,
            targetTribeQuery: args.toTribe ? String(args.toTribe) : undefined,
            isAuthorizedAdmin: isAuthorized,
            fetchOverride: this.customFetch || undefined
          });
          return { ok: true, message };
        }
        return {
          maxAlliances: cur.tribes?.maxAlliances ?? 1,
          alliances: cur.tribes?.alliances || [],
          proposals: cur.tribes?.allianceProposals || [],
          summary: formatTribesAndAlliancesSummary(cur)
        };
      }

      case 'discord_player_tribes': {
        const cur = discordGuildStore.getGuildConfig(guildId);
        const op = String(args.operation || 'info').toLowerCase();
        const memberList = Array.isArray(args.memberUserIds)
          ? args.memberUserIds.map((v) => String(v || ''))
          : typeof args.memberUserIds === 'string' && args.memberUserIds.trim()
            ? args.memberUserIds
            : undefined;
        if (op === 'create') {
          const created = await createGuildTribe({
            token: this.token,
            guildId,
            botId: this.status.botId,
            founderUserId: params.moderatorId,
            name: String(args.tribeName || 'Nueva Tribu'),
            colorHex: args.colorHex ? String(args.colorHex) : undefined,
            memberList,
            includeFounder: true,
            isAuthorizedAdmin: isAuthorized,
            createPrivateChannels: false,
            fetchOverride: this.customFetch || undefined
          });
          return { created: true, tribe: created };
        }
        if (op === 'assign_members') {
          return await assignMembersToTribe({
            token: this.token,
            guildId,
            botId: this.status.botId,
            actorUserId: params.moderatorId,
            tribeName: args.tribeName ? String(args.tribeName) : undefined,
            memberList: memberList || [],
            createIfMissing: false,
            colorHex: args.colorHex ? String(args.colorHex) : undefined,
            isAuthorizedAdmin: isAuthorized,
            fetchOverride: this.customFetch || undefined
          });
        }
        if (op === 'remove_members') {
          return await removeMembersFromTribe({
            token: this.token,
            guildId,
            actorUserId: params.moderatorId,
            tribeName: args.tribeName ? String(args.tribeName) : undefined,
            memberList: memberList || [],
            isAuthorizedAdmin: isAuthorized,
            fetchOverride: this.customFetch || undefined
          });
        }
        if (op === 'invite') {
          return await inviteMemberToTribe({
            token: this.token,
            guildId,
            channelId,
            inviterUserId: params.moderatorId,
            targetUserId: String(args.targetUserId || ''),
            tribeName: args.tribeName ? String(args.tribeName) : undefined,
            isAuthorizedAdmin: isAuthorized,
            fetchOverride: this.customFetch || undefined
          });
        }
        if (op === 'leave' || op === 'kick') {
          const matchedTribe = args.tribeName
            ? (cur.tribes?.entries || []).find(
                (t) => t.name.toLowerCase() === String(args.tribeName).trim().toLowerCase()
              )
            : undefined;
          const msg = await leaveOrKickFromTribe({
            token: this.token,
            guildId,
            actorUserId: params.moderatorId,
            targetUserId: op === 'kick' ? String(args.targetUserId || '') : undefined,
            tribeId: matchedTribe?.id,
            isAuthorizedAdmin: isAuthorized,
            fetchOverride: this.customFetch || undefined
          });
          return { ok: true, message: msg };
        }
        if (op === 'change_color') {
          const res = await updateGuildTribeColor({
            token: this.token,
            guildId,
            actorUserId: params.moderatorId,
            tribeName: args.tribeName ? String(args.tribeName) : undefined,
            colorHex: String(args.colorHex || '#10b981'),
            isAuthorizedAdmin: isAuthorized,
            fetchOverride: this.customFetch || undefined
          });
          return { updated: true, tribe: res.tribe, colorHex: res.colorHex };
        }
        if (op === 'disband') {
          const msg = await disbandGuildTribe({
            token: this.token,
            guildId,
            actorUserId: params.moderatorId,
            tribeName: args.tribeName ? String(args.tribeName) : undefined,
            isAuthorizedAdmin: isAuthorized,
            fetchOverride: this.customFetch || undefined
          });
          return { ok: true, message: msg };
        }
        const mine = (cur.tribes?.entries || []).find((t) => t.memberIds.includes(params.moderatorId));
        return {
          myTribe: mine || null,
          maxMembers: cur.tribes?.maxMembers || 3,
          maxAlliances: cur.tribes?.maxAlliances ?? 1,
          summary: formatTribesAndAlliancesSummary(cur)
        };
      }

      case 'discord_player_community': {
        const cur = discordGuildStore.getGuildConfig(guildId);
        const op = String(args.operation || 'help').toLowerCase();
        if (op === 'list_board') {
          const openPosts = (cur.communityBoard?.posts || []).filter((p) => p.status === 'open');
          return { total: openPosts.length, posts: openPosts.slice(-10) };
        }
        if (op === 'post_lfg' || op === 'post_trade') {
          const kind = op === 'post_trade' ? 'trade' : 'lfg';
          const fields =
            kind === 'lfg'
              ? [
                  { name: 'Rol / Experiencia', value: String(args.titleOrRole || 'Jugador activo') },
                  { name: 'Plataforma / Región', value: String(args.platformOrOffer || 'Por confirmar') },
                  { name: 'Horario habitual', value: String(args.scheduleOrNeed || 'Flexible') },
                  ...(args.notes ? [{ name: 'Notas', value: String(args.notes) }] : [])
                ]
              : [
                  { name: 'Qué ofreces', value: String(args.platformOrOffer || args.titleOrRole || 'Objetos / Dinos') },
                  { name: 'Qué buscas', value: String(args.scheduleOrNeed || 'Ofertas') },
                  ...(args.notes ? [{ name: 'Notas', value: String(args.notes) }] : [])
                ];
          const posted = await publishStructuredBoardPost({
            token: this.token,
            guildId,
            fallbackChannelId: channelId,
            kind,
            authorId: params.moderatorId,
            authorName: params.authorName || params.moderatorId,
            fields,
            fetchOverride: this.customFetch || undefined
          });
          return { published: true, post: posted };
        }
        if (op === 'list_polls') {
          return {
            polls: (cur.polls || []).slice(-10).map((p) => ({
              id: p.id,
              title: p.title,
              status: p.status,
              endAtIso: p.endAtIso
            }))
          };
        }
        if (op === 'list_countdowns') {
          return { countdowns: (cur.countdowns || []).slice(-10) };
        }
        if (op === 'faq_search') {
          const entries = searchGuildFaqEntries(cur, String(args.query || ''), 5);
          return { entries };
        }
        if (
          op === 'temp_voice_rename' ||
          op === 'temp_voice_limit' ||
          op === 'temp_voice_lock' ||
          op === 'temp_voice_unlock'
        ) {
          const actionMap = {
            temp_voice_rename: 'rename',
            temp_voice_limit: 'set_limit',
            temp_voice_lock: 'lock',
            temp_voice_unlock: 'unlock'
          } as const;
          return await this.modifyTempVoiceChannel({
            guildId,
            channelIdFallback: args.channelId ? String(args.channelId) : undefined,
            userId: params.moderatorId,
            isAuthorizedAdmin: isAuthorized,
            action: actionMap[op],
            name: args.voiceName ? String(args.voiceName) : undefined,
            limit: typeof args.voiceLimit === 'number' ? args.voiceLimit : undefined
          });
        }
        const helpEmbed = this.buildPlayerHelpEmbed(isAuthorized, args.query ? String(args.query) : undefined);
        return { help: helpEmbed };
      }

      case 'discord_manage_tickets': {
        const cur = discordGuildStore.getGuildConfig(guildId);
        const op = String(args.operation || 'send_panel').toLowerCase();
        if (op === 'close') {
          const closed = await closeAndTranscribeTicket({
            token: this.token,
            guildId,
            channelId: args.channelId ? String(args.channelId) : channelId,
            closedByUserId: params.moderatorId,
            closedByUsername: params.authorName || params.moderatorId,
            isAuthorizedStaff: true,
            fetchOverride: this.customFetch || undefined
          });
          return { closed: true, ...closed };
        }
        if (op === 'config') {
          const next = discordGuildStore.updateGuildConfig(guildId, {
            tickets: {
              ...cur.tickets,
              enabled: true,
              ...(typeof args.categoryId === 'string' ? { categoryId: args.categoryId || undefined } : {}),
              ...(typeof args.logChannelId === 'string' ? { logChannelId: args.logChannelId || undefined } : {}),
              ...(Array.isArray(args.supportRoleIds)
                ? { supportRoleIds: args.supportRoleIds.map((r) => String(r).trim()).filter(Boolean) }
                : {})
            }
          });
          return { updated: true, tickets: next.tickets };
        }
        const targetCh = args.channelId ? String(args.channelId) : channelId;
        const guildName = this.guilds.get(guildId)?.name || cur.guildName || 'Servidor';
        const posted = (await DiscordExecutor.apiRequest(
          this.token,
          `/channels/${targetCh}/messages`,
          { method: 'POST', body: buildTicketPanelPayload(guildName, cur) },
          this.customFetch || undefined
        )) as { id?: string };
        return { sent: true, channelId: targetCh, messageId: posted?.id };
      }

      case 'discord_manage_temp_voice': {
        const cur = discordGuildStore.getGuildConfig(guildId);
        const op = String(args.operation || 'info').toLowerCase();
        if (op === 'configure') {
          const next = discordGuildStore.updateGuildConfig(guildId, {
            tempVoice: {
              ...cur.tempVoice,
              ...(typeof args.enabled === 'boolean' ? { enabled: args.enabled } : { enabled: true }),
              ...(typeof args.creatorChannelId === 'string' ? { creatorChannelId: args.creatorChannelId || undefined } : {}),
              ...(typeof args.categoryId === 'string' ? { categoryId: args.categoryId || undefined } : {}),
              ...(typeof args.nameTemplate === 'string' ? { nameTemplate: args.nameTemplate || cur.tempVoice.nameTemplate } : {}),
              ...(typeof args.defaultUserLimit === 'number'
                ? { defaultUserLimit: Math.max(0, Math.min(99, Math.floor(args.defaultUserLimit))) }
                : {})
            }
          });
          return { updated: true, tempVoice: next.tempVoice };
        }
        if (op === 'rename' || op === 'set_limit' || op === 'lock' || op === 'unlock') {
          return await this.modifyTempVoiceChannel({
            guildId,
            channelIdFallback: args.channelId ? String(args.channelId) : undefined,
            userId: params.moderatorId,
            isAuthorizedAdmin: isAuthorized,
            action: op,
            name: args.name ? String(args.name) : undefined,
            limit: typeof args.limit === 'number' ? args.limit : undefined
          });
        }
        return { tempVoice: cur.tempVoice };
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
    const guildCfg = discordGuildStore.getGuildConfig(params.guildId, guildName);
    const faqContext = buildGuildFaqPromptContext(guildCfg, params.prompt);
    const attachmentsOut: Array<{ buffer: Buffer; filename: string; mimeType: string }> = [];

    const sysPrompt =
      `Eres Alpha, asistente integrada directamente en el servidor de Discord "${guildName}" (ID: ${params.guildId}). ` +
      `Hablas en español natural, directo y útil. Canal actual: ${params.channelId}. Usuario: ${params.authorName} (ID: ${params.userId}).\n` +
      (params.isAuthorizedAdmin
        ? '- El usuario TIENE PERMISOS DE ADMINISTRACIÓN / ROL AUTORIZADO en este servidor.\n' +
          '- Puedes editar el servidor directamente desde aquí usando las herramientas `discord_*`: crear roles/canales/blueprints, añadir o quitar roles reales a miembros existentes (`discord_manage_member_role` / `discord_find_members`), moderar (kick/ban/timeout/purge), activar Auto-Mod 24/7, Auto-Traducción ES <-> EN por canales (`discord_configure_translate`), Canal de Avisos de Updates solo-Discord (`discord_configure_changelog`), Encuestas programadas con botones y roles temporales (`discord_manage_polls`), Registro automático de Tribus (`discord_manage_tribes`), Tablón Busco Tribu / Intercambios (`discord_manage_board`), Cuentas atrás en vivo (`discord_manage_countdowns`), Salas de Voz Temporales, Paneles de Tickets, Paneles de Roles por Botones, Eventos Programados, FAQ Viva, Avisos de Directos (Twitch/YouTube/Kick/TikTok) o banners animados GIF/PNG.\n' +
          '- REGLA CRÍTICA SOBRE ROLES: Para dar o quitar un rol a un usuario existente, ejecuta SIEMPRE `discord_manage_member_role` (buscando primero con `discord_find_members` si hace falta). NUNCA afirmes haber dado o quitado un rol sin que `discord_manage_member_role` devuelva `{ ok: true }`. Si Discord rechaza la operación (por ejemplo error 403 o jerarquía de roles), explica el error real.\n' +
          '- REGLA SOBRE TRIBUS: Cuando pidan crear una tribu (con 1 o más jugadores) o publicar el panel interactivo de tribus, usa `discord_manage_tribes`. Para crear una tribu llama SIEMPRE en un solo paso a `operation: "create"` pasando `tribeName` y `memberUserIds` (NUNCA llames a `invite` para crear una tribu nueva, ni pienses que hace falta un mínimo de 3 personas: 1 jugador es totalmente válido y como administrador no estás limitado). Si piden un panel con botón para registrar tribus, usa `operation: "send_panel"`.\n' +
          '- Cuando te pidan un banner con estética específica (por ejemplo dinosaurios, T-Rex, Sarco, pantano, volcán, templo antiguo o una escena concreta), usa `discord_create_banner` indicando `stylePrompt`, un `motif` acorde (`dino_primal`, `sarco_swamp`, `raptor_volcano`, `ziggurat_ruins`...) y, si ayuda a enriquecer la ilustración, dibuja además una escena vectorial `<g>...</g>` limpia sobre 960x420 en `customSvgScene` (usando `<path>`, `<circle>`, `<polygon>`). Si el usuario adjuntó una imagen en el mensaje, pasa su URL en `backgroundImageUrl`.\n' +
          '- Nunca modifiques ningún archivo fuera de Discord; tus herramientas están encapsuladas exclusivamente para este servidor Discord.'
        : '- El usuario es un JUGADOR / MIEMBRO ESTÁNDAR (sin permisos administrativos ni de moderación).\n' +
          '- Tiene acceso seguro a herramientas exclusivas para jugadores:\n' +
          '  1) `discord_player_tribes`: registrar su propia tribu, ver información o lista de tribus, añadir/quitar miembros si es líder (respetando límite), cambiar color, invitar, salir o disolver su tribu.\n' +
          '  2) `discord_manage_alliances`: proponer, aceptar, rechazar, romper o consultar alianzas de su tribu con otras tribus.\n' +
          '  3) `discord_player_community`: consultar tablón Busco Tribu / Intercambios o publicar un anuncio, listar encuestas o cuentas atrás, buscar en la FAQ, controlar su propia sala temporal de voz o mostrar `/ayuda`.\n' +
          '- Si el usuario pide cualquier acción de administrador (crear/borrar canales, moderar, automod, roles ajenos, etc.), recházalo educadamente explicando qué sí puede hacer él.') +
      faqContext;

    const messages: Array<Record<string, unknown>> = [
      { role: 'system', content: sysPrompt },
      ...prevHist,
      { role: 'user', content: params.prompt }
    ];

    const tools = params.isAuthorizedAdmin ? DISCORD_SCOPED_CHAT_TOOLS : DISCORD_PLAYER_CHAT_TOOLS;
    let finalReply = '';
    let activeModelForTurn: string | undefined = model;
    let lockedProviderForTurn: string | undefined;

    for (let iter = 0; iter < 6; iter++) {
      const res = await executeResilientChatResponse(messages as any, {
        model: activeModelForTurn,
        preferredProvider: lockedProviderForTurn,
        temperature: 0.65,
        tools
      });
      if (res?.provider) {
        lockedProviderForTurn = res.provider;
      }
      if (res?.model) {
        activeModelForTurn = res.model;
      }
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
            authorName: params.authorName,
            isAuthorizedAdmin: params.isAuthorizedAdmin,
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
    const member = (data.member || {}) as DiscordInteractionMember;
    const isAuthorizedAdmin = isDiscordMemberAdminAuthorized({
      userId: author.id,
      guildOwnerId: cached?.ownerId,
      memberPermissions: member.permissions,
      memberRoleIds: member.roles || [],
      guildConfig: cfg
    });

    // Auto-Moderación 24/7 sobre cualquier mensaje de miembros no autorizados/exentos
    const autoModDecision = evaluateMessageAutoMod(cfg, {
      guildId,
      userId: author.id,
      content: rawContent,
      roleIds: member.roles || [],
      isAuthorizedAdmin
    });
    if (autoModDecision.triggered) {
      const msgId = String(data.id || '').trim();
      if (autoModDecision.deleteMessage && msgId) {
        try {
          await DiscordExecutor.apiRequest(
            this.token,
            `/channels/${channelId}/messages/${msgId}`,
            { method: 'DELETE', reason: `Alpha Auto-Mod (${autoModDecision.rule})` },
            this.customFetch || undefined
          );
        } catch {}
      }
      if (autoModDecision.timeoutMinutes > 0) {
        try {
          const untilIso = new Date(
            Date.now() + autoModDecision.timeoutMinutes * 60 * 1000
          ).toISOString();
          await DiscordExecutor.apiRequest(
            this.token,
            `/guilds/${guildId}/members/${author.id}`,
            {
              method: 'PATCH',
              body: { communication_disabled_until: untilIso },
              reason: `Alpha Auto-Mod (${autoModDecision.rule}): ${autoModDecision.reason}`
            },
            this.customFetch || undefined
          );
        } catch {}
      }
      try {
        await DiscordExecutor.apiRequest(
          this.token,
          `/channels/${channelId}/messages`,
          {
            method: 'POST',
            body: {
              content: `🛡️ <@${author.id}>, mensaje eliminado por Auto-Moderación: **${autoModDecision.reason}**`
            }
          },
          this.customFetch || undefined
        );
      } catch {}
      await this.logModerationAudit({
        guildId,
        action: `automod_${autoModDecision.rule || 'rule'}`,
        moderatorId: this.status.botId || author.id,
        targetLabel: `<@${author.id}> en <#${channelId}>`,
        reason: autoModDecision.reason,
        extra: autoModDecision.timeoutMinutes > 0 ? `Timeout ${autoModDecision.timeoutMinutes} min` : undefined
      });
      return;
    }

    const botId = this.status.botId;
    const mentionRegex = botId ? new RegExp(`^<@!?${botId}>\\s*`, 'i') : null;
    const isPrefix = /^!(alpha|alpha-config)\b/i.test(rawContent);
    const referencedMsg = data.referenced_message as
      | { author?: { id?: string }; content?: string }
      | undefined;
    const isReplyToBot = Boolean(
      botId &&
      referencedMsg?.author?.id === botId &&
      !String(referencedMsg?.content || '').startsWith('🌐') &&
      !String(referencedMsg?.content || '').startsWith('💡')
    );
    const hasMentionObj = Boolean(
      botId &&
      Array.isArray(data.mentions) &&
      (data.mentions as Array<{ id?: string }>).some((m) => String(m?.id || '') === botId)
    );
    const isMention =
      Boolean(mentionRegex && mentionRegex.test(rawContent)) ||
      (botId ? rawContent.includes(`<@${botId}>`) || rawContent.includes(`<@!${botId}>`) : false) ||
      hasMentionObj ||
      isReplyToBot;

    // Auto-Traducción silenciosa ES <-> EN en canales configurados (antes del filtro de mención)
    if (!isPrefix && !isMention && cfg.autoTranslate?.enabled) {
      try {
        await maybeAutoTranslateDiscordMessage({
          token: this.token,
          guildId,
          channelId,
          messageId: String(data.id || ''),
          authorId: author.id,
          authorDisplay: member.nick || author.global_name || author.username || 'Jugador',
          isBot: Boolean(author.bot),
          content: rawContent,
          guildConfig: cfg,
          fetchOverride: this.customFetch || undefined
        });
      } catch {
        // La auto-traducción es auxiliar y no debe interrumpir el flujo del chat
      }
    }

    if (!cfg.chatEnabled) return;

    const isCommandChannel = Boolean(cfg.commandChannelId && cfg.commandChannelId === channelId);
    const cleanTextForFaq = mentionRegex ? rawContent.replace(mentionRegex, '').trim() : rawContent;
    const directFaqMatch = !isPrefix ? findDirectFaqAutoReplyMatch(cfg, cleanTextForFaq) : null;

    // Auto-Respuesta contextual FAQ en cualquier canal sin requerir @mención ni allowPublicChat
    if (!isPrefix && !isMention && !isCommandChannel) {
      if (
        directFaqMatch &&
        canTriggerFaqAutoReply(guildId, channelId, directFaqMatch.id)
      ) {
        markFaqAutoReplyTriggered(guildId, channelId, directFaqMatch.id);
        await DiscordExecutor.apiRequest(
          this.token,
          `/channels/${channelId}/messages`,
          {
            method: 'POST',
            body: {
              content: `💡 **${directFaqMatch.topic}:** ${directFaqMatch.answer}`.slice(0, 1950),
              ...(data.id
                ? {
                    message_reference: {
                      message_id: String(data.id),
                      channel_id: channelId,
                      guild_id: guildId,
                      fail_if_not_exists: false
                    }
                  }
                : {}),
              allowed_mentions: {
                parse: [],
                replied_user: false
              }
            }
          },
          this.customFetch || undefined
        );
      }
      return;
    }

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

    let cleanPrompt = rawContent;
    if (mentionRegex) cleanPrompt = cleanPrompt.replace(mentionRegex, '').trim();
    cleanPrompt = cleanPrompt.replace(/^!alpha(?:-config)?\s*/i, '').trim();

    if (!isAuthorizedAdmin && !cfg.allowPublicChat) {
      // Si un jugador normal menciona/cita a Alpha con una pregunta de la FAQ, respóndela en lugar de bloquearla
      if (directFaqMatch) {
        await DiscordExecutor.apiRequest(
          this.token,
          `/channels/${channelId}/messages`,
          {
            method: 'POST',
            body: {
              content: `💡 **${directFaqMatch.topic}:** ${directFaqMatch.answer}`.slice(0, 1950),
              ...(data.id
                ? {
                    message_reference: {
                      message_id: String(data.id),
                      channel_id: channelId,
                      guild_id: guildId,
                      fail_if_not_exists: false
                    }
                  }
                : {}),
              allowed_mentions: {
                parse: [],
                replied_user: false
              }
            }
          },
          this.customFetch || undefined
        );
        return;
      }
      if (!this.isSafePlayerToolIntent(cleanPrompt)) {
        await DiscordExecutor.apiRequest(
          this.token,
          `/channels/${channelId}/messages`,
          {
            method: 'POST',
            body: {
              content: `🔒 <@${author.id}>, solo los miembros con el rol autorizado en \`/alpha-config\` pueden dar órdenes administrativas a Alpha en este servidor.`
            }
          },
          this.customFetch || undefined
        );
        return;
      }
    }

    if (!cleanPrompt) {
      cleanPrompt = 'Preséntate brevemente y dime cómo puedes ayudarme a gestionar este servidor.';
    }

    const msgAttachments = Array.isArray(data.attachments)
      ? (data.attachments as Array<{ url?: string; content_type?: string; filename?: string }>)
      : [];
    const imageUrls = msgAttachments
      .filter(
        (att) =>
          typeof att?.url === 'string' &&
          /^https:\/\//i.test(att.url) &&
          (String(att.content_type || '').startsWith('image/') ||
            /\.(png|jpe?g|webp|gif)(?:\?|$)/i.test(String(att.filename || att.url)))
      )
      .map((att) => String(att.url));

    if (imageUrls.length > 0) {
      cleanPrompt += `\n[Imagen adjunta en Discord disponible para usar como backgroundImageUrl en discord_create_banner: ${imageUrls[0]}]`;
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

  private async replyEphemeral(
    interactionId: string,
    interactionToken: string,
    content: string
  ): Promise<void> {
    await DiscordExecutor.respondInteraction(
      interactionId,
      interactionToken,
      { type: 4, data: { flags: 64, content } },
      this.customFetch || undefined
    );
  }

  private async replyEphemeralPayload(
    interactionId: string,
    interactionToken: string,
    payload: Record<string, unknown>
  ): Promise<void> {
    await DiscordExecutor.respondInteraction(
      interactionId,
      interactionToken,
      { type: 4, data: { flags: 64, ...payload } },
      this.customFetch || undefined
    );
  }

  private isSafePlayerToolIntent(prompt: string): boolean {
    const trimmed = String(prompt || '').trim();
    if (!trimmed) return false;
    const hasAdminKeyword =
      /\b(canal|canales|categoria|categoría|ban|banea|banear|kick|expulsa del servidor|timeout|silencia|purge|borra mensajes|automod|anti-?scam|anti-?raid|anti-?spam|panel-roles|autorol|bienvenida|despedida|traductor|changelog|streamer|twitch|tiktok|youtube|directo|crea(?:r)?\s+rol(?!\s+de\s+tribu)|asignar\s+rol\s+admin|permisos\s+admin)\b/i.test(
        trimmed
      );
    if (hasAdminKeyword) return false;
    return /\b(tribu|tribus|alianza|alianzas|aliarse|aliado|tablon|tablón|busco\s+tribu|intercambio|trade|lfg|encuesta|encuestas|votacion|votación|cuenta\s+atras|cuenta\s+atrás|wipe|apertura|sala\s+(?:de\s+voz|temporal)|mi\s+sala|ayuda|comandos|faq|reglas)\b/i.test(
      trimmed
    );
  }

  private buildPlayerHelpEmbed(isAuthorizedAdmin: boolean, topic = 'todo'): Record<string, unknown> {
    const t = String(topic || 'todo').toLowerCase();
    const fields: Array<{ name: string; value: string; inline?: boolean }> = [];
    if (t === 'todo' || t === 'tribus') {
      fields.push({
        name: '🛡️ Tribus (Jugadores y Líderes)',
        value:
          '• Botones del panel: **Registrar Tribu**, **Mi Tribu / Miembros** (selector directo), **Dar Rol (Lista)**, **Alianzas**, **Ver Tribus**\n' +
          '• Slash: `/tribu` (`crear`, `invitar`, `cambiar_color`, `salir`, `expulsar`, `disolver`, `info`)\n' +
          '• Chat: `@Alpha registra mi tribu ...`, `@Alpha añade a @Juan a mi tribu`, `@Alpha cambia el color de mi tribu a rojo`',
        inline: false
      });
      fields.push({
        name: '🤝 Alianzas entre Tribus (Líderes)',
        value:
          '• Slash: `/alianza` (`proponer`, `aceptar`, `rechazar`, `romper`, `info`)\n' +
          '• Chat: `@Alpha propón alianza a [Tribu]`, `@Alpha acepta alianza`, `@Alpha rompe nuestra alianza`',
        inline: false
      });
    }
    if (t === 'todo' || t === 'comunidad') {
      fields.push({
        name: '📌 Comunidad (Todos los jugadores)',
        value:
          '• Tablón: Botones **Busco Tribu / Trade**, `/tablon accion:listar` o `@Alpha publica busco tribu`\n' +
          '• FAQ y Encuestas: pregunta normal en el chat, `/faq accion:listar`, `/encuesta accion:listar`, `/cuentatras accion:listar`\n' +
          '• Voz Temporal (dueño de sala): `/voz` (`renombrar`, `limite`, `bloquear`, `abrir`) o `@Alpha bloquea mi sala`\n' +
          '• Tickets: botones del panel de tickets y cierre de tu propio ticket',
        inline: false
      });
    }
    if (isAuthorizedAdmin && (t === 'todo' || t === 'admin')) {
      fields.push({
        name: '⚙️ Administración y Staff (Solo roles autorizados)',
        value:
          '• Panel central: `/alpha-config` y `/alpha [orden libre]`\n' +
          '• Tribu/Alianza admin: `/tribu config` (`max_miembros`, `max_alianzas`, `log_canal`), `/tribu enviar_panel`, `/alianza crear_directa`, `/alianza config`\n' +
          '• Moderación y Seguridad: `/mod`, `/automod`, `/rol`, `/autorol`, `/panel-roles`, `/ticket`, `/voz config`\n' +
          '• Comunidad/Visual: `/faq`, `/encuesta`, `/tablon`, `/cuentatras`, `/evento`, `/directos`, `/bienvenida`, `/banner`, `/traductor`, `/changelog`',
        inline: false
      });
    }
    return {
      title: '📘 Guía de Comandos y Chat Natural de Alpha',
      description: isAuthorizedAdmin
        ? 'Tienes permisos **Staff/Admin**: puedes usar todas las funciones por **comando `/`** o pidiéndolo en el **chat**.'
        : 'Tu rol tiene acceso de **Jugador/Líder** a Tribus, Alianzas, Tablón, FAQ, Encuestas, Voz Temporal y Tickets (tanto por **comando** como por **chat**).',
      color: 0x10b981,
      fields,
      footer: { text: 'Todo está conectado: cada botón, comando y mensaje comparte el mismo estado en vivo.' }
    };
  }

  private async modifyTempVoiceChannel(params: {
    guildId: string;
    channelIdFallback?: string;
    userId: string;
    isAuthorizedAdmin: boolean;
    action: 'rename' | 'set_limit' | 'lock' | 'unlock';
    name?: string;
    limit?: number;
  }): Promise<{ channelId: string; message: string }> {
    const cfg = discordGuildStore.getGuildConfig(params.guildId);
    const activeEntries = Object.entries(cfg.tempVoice?.activeChannels || {});
    const targetEntry =
      (params.channelIdFallback && cfg.tempVoice?.activeChannels?.[params.channelIdFallback]
        ? ([params.channelIdFallback, cfg.tempVoice.activeChannels[params.channelIdFallback]] as const)
        : undefined) || activeEntries.find(([, meta]) => meta.ownerId === params.userId);

    if (!targetEntry) {
      throw new Error('No encontré ninguna sala de voz temporal activa tuya en este servidor.');
    }

    const [targetCh, meta] = targetEntry;
    if (!params.isAuthorizedAdmin && meta.ownerId !== params.userId) {
      throw new Error('Solo el propietario de la sala temporal o un administrador puede modificarla.');
    }

    if (params.action === 'rename') {
      const nextName = String(params.name || '').trim().slice(0, 90);
      if (!nextName) throw new Error('Indica el nuevo nombre para la sala de voz.');
      await DiscordExecutor.apiRequest(
        this.token,
        `/channels/${targetCh}`,
        { method: 'PATCH', body: { name: nextName } },
        this.customFetch || undefined
      );
      discordGuildStore.updateGuildConfig(params.guildId, {
        tempVoice: {
          ...cfg.tempVoice,
          activeChannels: {
            ...cfg.tempVoice.activeChannels,
            [targetCh]: { ...meta, name: nextName }
          }
        }
      });
      return { channelId: targetCh, message: `✏️ Sala <#${targetCh}> renombrada a **${nextName}**.` };
    }

    if (params.action === 'set_limit') {
      const nextLimit = Math.max(0, Math.min(99, Math.floor(Number(params.limit ?? 0))));
      await DiscordExecutor.apiRequest(
        this.token,
        `/channels/${targetCh}`,
        { method: 'PATCH', body: { user_limit: nextLimit } },
        this.customFetch || undefined
      );
      return {
        channelId: targetCh,
        message:
          nextLimit === 0
            ? `👥 Límite de usuarios de <#${targetCh}> quitado (sin límite).`
            : `👥 Límite de <#${targetCh}> fijado en **${nextLimit}** usuario(s).`
      };
    }

    const nextLocked = params.action === 'lock';
    await DiscordExecutor.apiRequest(
      this.token,
      `/channels/${targetCh}`,
      {
        method: 'PATCH',
        body: {
          permission_overwrites: nextLocked
            ? [{ id: params.guildId, type: 0, deny: '1048576' }]
            : [{ id: params.guildId, type: 0, allow: '1048576' }]
        }
      },
      this.customFetch || undefined
    );
    discordGuildStore.updateGuildConfig(params.guildId, {
      tempVoice: {
        ...cfg.tempVoice,
        activeChannels: {
          ...cfg.tempVoice.activeChannels,
          [targetCh]: { ...meta, locked: nextLocked }
        }
      }
    });
    return {
      channelId: targetCh,
      message: nextLocked
        ? `🔒 Sala <#${targetCh}> bloqueada para nuevas entradas.`
        : `🔓 Sala <#${targetCh}> abierta nuevamente.`
    };
  }

  private parseModalFields(data: Record<string, unknown>): Map<string, string> {
    const modalData = (data.data || {}) as {
      components?: Array<{ components?: Array<{ custom_id?: string; value?: string }> }>;
    };
    const fields = new Map<string, string>();
    for (const row of modalData.components || []) {
      for (const input of row.components || []) {
        if (input.custom_id && input.value !== undefined) {
          fields.set(input.custom_id, String(input.value).trim());
        }
      }
    }
    return fields;
  }

  private async openDiscordModal(
    interactionId: string,
    interactionToken: string,
    payload: Record<string, unknown>
  ): Promise<void> {
    await DiscordExecutor.respondInteraction(
      interactionId,
      interactionToken,
      { type: 9, data: payload },
      this.customFetch || undefined
    );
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
    const username = user?.global_name || user?.username || 'Usuario';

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
          await this.replyEphemeral(
            interactionId,
            interactionToken,
            '🔒 Solo administradores o roles autorizados pueden abrir el menú de configuración.'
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

      if (cmdName === 'directos') {
        if (!isAuthorizedAdmin) {
          await this.replyEphemeral(
            interactionId,
            interactionToken,
            '🔒 Solo administradores o roles autorizados pueden configurar avisos de directos.'
          );
          return;
        }
        const action = String(opts.get('accion') || 'listar').toLowerCase();
        if (action === 'config_twitch') {
          await this.openDiscordModal(interactionId, interactionToken, {
            custom_id: 'alpha_streams_twitch_modal',
            title: 'Credenciales Twitch (Privado)',
            components: [
              {
                type: 1,
                components: [
                  {
                    type: 4,
                    custom_id: 'twitch_client_id',
                    label: 'Twitch Client ID (dev.twitch.tv)',
                    style: 1,
                    value: (cfg.streams.twitchClientId || '').slice(0, 100),
                    required: true
                  }
                ]
              },
              {
                type: 1,
                components: [
                  {
                    type: 4,
                    custom_id: 'twitch_client_secret',
                    label: 'Twitch Client Secret (cifrado local)',
                    style: 1,
                    required: true
                  }
                ]
              }
            ]
          });
          return;
        }

        const platform = (opts.get('plataforma') ? String(opts.get('plataforma')).toLowerCase() : 'twitch') as DiscordStreamPlatform;
        const streamerRaw = opts.get('streamer') ? String(opts.get('streamer')) : '';
        const targetCh = opts.get('canal_discord') ? String(opts.get('canal_discord')) : channelId;
        const mentionRole = opts.get('rol_mencion') ? String(opts.get('rol_mencion')) : undefined;
        const customTitle = opts.get('titulo') ? String(opts.get('titulo')) : undefined;

        if (action === 'canal') {
          const next = discordGuildStore.updateGuildConfig(guildId, {
            streams: {
              ...cfg.streams,
              enabled: true,
              ...(opts.get('canal_discord') ? { defaultChannelId: String(opts.get('canal_discord')) } : {}),
              ...(mentionRole ? { defaultMentionRoleId: mentionRole } : {})
            }
          });
          await this.replyEphemeral(
            interactionId,
            interactionToken,
            `✅ Ajustes por defecto de directos guardados: Canal ${
              next.streams.defaultChannelId ? `<#${next.streams.defaultChannelId}>` : 'actual'
            } · Mención ${
              next.streams.defaultMentionRoleId ? `<@&${next.streams.defaultMentionRoleId}>` : 'ninguna'
            }.`
          );
          return;
        }

        if (action === 'listar') {
          const list = cfg.streams.watchers;
          const summary =
            list.length === 0
              ? 'No hay creadores configurados aún. Usa `/directos accion:Añadir streamer/canal` o `/alpha-config` -> Pág 4.'
              : list
                  .map(
                    (w) =>
                      `• **${w.platform.toUpperCase()}** \`${w.handle}\` → <#${w.channelId}> ${
                        w.isLive ? '🔴 EN DIRECTO' : '⚪ Offline'
                      } (${w.lastCheckStatus || 'Sin comprobar'})`
                  )
                  .join('\n');
          await this.replyEphemeral(interactionId, interactionToken, summary);
          return;
        }

        await DiscordExecutor.respondInteraction(
          interactionId,
          interactionToken,
          { type: 5, data: { flags: 64 } },
          this.customFetch || undefined
        );
        try {
          const attachmentsOut: Array<{ buffer: Buffer; filename: string; mimeType: string }> = [];
          const opMap: Record<string, string> = {
            agregar: 'add',
            quitar: 'remove',
            probar: 'test',
            anunciar: 'announce'
          };
          const res = (await this.executeScopedToolInDiscord({
            guildId,
            channelId: targetCh,
            moderatorId: userId,
            toolName: 'discord_manage_streamers',
            args: {
              operation: opMap[action] || 'list',
              platform,
              handle: streamerRaw,
              channelId: targetCh,
              mentionRoleId: mentionRole,
              title: customTitle
            },
            attachmentsOut
          })) as Record<string, unknown>;

          let msg = '✅ Listo.';
          if (action === 'agregar') {
            const w = res.watcher as { platform?: string; handle?: string; channelId?: string } | undefined;
            msg = `✅ Creador añadido: **${w?.platform?.toUpperCase()}** \`${w?.handle}\` → avisos en <#${w?.channelId}>.`;
          } else if (action === 'quitar') {
            msg = `🗑️ Creadores eliminados: ${String(res.removed ?? 0)}.`;
          } else if (action === 'anunciar') {
            msg = `🔴 Directo anunciado en <#${targetCh}> (${String(res.url || '')}).`;
          } else if (action === 'probar') {
            const details = (res.details as Array<{ handle: string; platform: string; live: boolean; statusText: string }>) || [];
            msg =
              details.length === 0
                ? 'ℹ️ No hay streamers habilitados con canal destino para comprobar.'
                : details.map((d) => `• **${d.platform.toUpperCase()}** \`${d.handle}\`: ${d.statusText}`).join('\n');
          }

          await DiscordExecutor.editOriginalInteractionResponse(
            this.status.botId || String(data.application_id || ''),
            interactionToken,
            { content: msg },
            this.customFetch || undefined
          );
        } catch (err: unknown) {
          await DiscordExecutor.editOriginalInteractionResponse(
            this.status.botId || String(data.application_id || ''),
            interactionToken,
            { content: `⚠️ Error en /directos: ${err instanceof Error ? err.message : 'Error'}` },
            this.customFetch || undefined
          );
        }
        return;
      }

      if (cmdName === 'ticket') {
        const action = String(opts.get('accion') || 'enviar_panel').toLowerCase();

        if (action === 'cerrar') {
          const isStaff =
            isAuthorizedAdmin ||
            (cfg.tickets?.supportRoleIds || []).some((r) => (member.roles || []).includes(r));
          await DiscordExecutor.respondInteraction(
            interactionId,
            interactionToken,
            { type: 5, data: { flags: 64 } },
            this.customFetch || undefined
          );
          try {
            const closed = await closeAndTranscribeTicket({
              token: this.token,
              guildId,
              channelId,
              closedByUserId: userId,
              closedByUsername: username,
              isAuthorizedStaff: isStaff,
              fetchOverride: this.customFetch || undefined
            });
            await DiscordExecutor.editOriginalInteractionResponse(
              this.status.botId || String(data.application_id || ''),
              interactionToken,
              {
                content: `✅ Ticket cerrado (${closed.transcriptMessages} mensajes archivados${
                  closed.archivedToChannelId ? ` en <#${closed.archivedToChannelId}>` : ''
                }).`
              },
              this.customFetch || undefined
            );
          } catch (err: unknown) {
            await DiscordExecutor.editOriginalInteractionResponse(
              this.status.botId || String(data.application_id || ''),
              interactionToken,
              { content: `⚠️ No pude cerrar el ticket: ${err instanceof Error ? err.message : 'Error'}` },
              this.customFetch || undefined
            );
          }
          return;
        }

        if (!isAuthorizedAdmin) {
          await this.replyEphemeral(
            interactionId,
            interactionToken,
            '🔒 Solo administradores o roles autorizados pueden configurar o enviar paneles de tickets.'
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
          const panelCh = opts.get('canal_panel') ? String(opts.get('canal_panel')) : channelId;
          const catId = opts.get('categoria_tickets') ? String(opts.get('categoria_tickets')) : undefined;
          const logCh = opts.get('canal_logs') ? String(opts.get('canal_logs')) : undefined;
          const supportRole = opts.get('rol_soporte') ? [String(opts.get('rol_soporte'))] : undefined;
          const attachmentsOut: Array<{ buffer: Buffer; filename: string; mimeType: string }> = [];

          if (action === 'config') {
            await this.executeScopedToolInDiscord({
              guildId,
              channelId,
              moderatorId: userId,
              toolName: 'discord_configure_guild_features',
              args: {
                ...(catId ? { ticketsCategoryId: catId } : {}),
                ...(logCh ? { ticketsLogChannelId: logCh } : {}),
                ...(supportRole ? { ticketsSupportRoleIds: supportRole } : {})
              },
              attachmentsOut
            });
          } else {
            await this.executeScopedToolInDiscord({
              guildId,
              channelId: panelCh,
              moderatorId: userId,
              toolName: 'discord_create_ticket_panel',
              args: {
                channelId: panelCh,
                ...(catId ? { categoryId: catId } : {}),
                ...(logCh ? { logChannelId: logCh } : {}),
                ...(supportRole ? { supportRoleIds: supportRole } : {})
              },
              attachmentsOut
            });
          }

          await DiscordExecutor.editOriginalInteractionResponse(
            this.status.botId || String(data.application_id || ''),
            interactionToken,
            {
              content:
                action === 'config'
                  ? '✅ Configuración de tickets guardada.'
                  : `✅ Panel de tickets publicado en <#${panelCh}>.`
            },
            this.customFetch || undefined
          );
        } catch (err: unknown) {
          await DiscordExecutor.editOriginalInteractionResponse(
            this.status.botId || String(data.application_id || ''),
            interactionToken,
            { content: `⚠️ Error en /ticket: ${err instanceof Error ? err.message : 'Error'}` },
            this.customFetch || undefined
          );
        }
        return;
      }

      if (cmdName === 'panel-roles') {
        if (!isAuthorizedAdmin) {
          await this.replyEphemeral(
            interactionId,
            interactionToken,
            '🔒 Solo administradores o roles autorizados pueden crear paneles de roles.'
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
          const targetCh = opts.get('canal') ? String(opts.get('canal')) : channelId;
          const items: Array<{ roleId: string; label: string }> = [];
          for (const idx of [1, 2, 3]) {
            const rid = opts.get(`rol${idx}`) ? String(opts.get(`rol${idx}`)).trim() : '';
            if (rid) {
              const lbl = opts.get(`nombre${idx}`) ? String(opts.get(`nombre${idx}`)) : `Rol ${idx}`;
              items.push({ roleId: rid, label: lbl });
            }
          }
          const attachmentsOut: Array<{ buffer: Buffer; filename: string; mimeType: string }> = [];
          await this.executeScopedToolInDiscord({
            guildId,
            channelId: targetCh,
            moderatorId: userId,
            toolName: 'discord_create_role_panel',
            args: {
              channelId: targetCh,
              title: String(opts.get('titulo') || 'Elige tus Roles'),
              description: opts.get('descripcion') ? String(opts.get('descripcion')) : undefined,
              mode: String(opts.get('modo') || 'toggle'),
              items
            },
            attachmentsOut
          });
          await DiscordExecutor.editOriginalInteractionResponse(
            this.status.botId || String(data.application_id || ''),
            interactionToken,
            { content: `✅ Panel interactivo de roles publicado en <#${targetCh}>.` },
            this.customFetch || undefined
          );
        } catch (err: unknown) {
          await DiscordExecutor.editOriginalInteractionResponse(
            this.status.botId || String(data.application_id || ''),
            interactionToken,
            { content: `⚠️ Error creando panel de roles: ${err instanceof Error ? err.message : 'Error'}` },
            this.customFetch || undefined
          );
        }
        return;
      }

      if (cmdName === 'evento') {
        if (!isAuthorizedAdmin) {
          await this.replyEphemeral(
            interactionId,
            interactionToken,
            '🔒 Solo administradores o roles autorizados pueden programar eventos.'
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
          const attachmentsOut: Array<{ buffer: Buffer; filename: string; mimeType: string }> = [];
          const created = (await this.executeScopedToolInDiscord({
            guildId,
            channelId,
            moderatorId: userId,
            toolName: 'discord_create_scheduled_event',
            args: {
              name: String(opts.get('titulo') || 'Evento'),
              startIso: String(opts.get('fecha_iso') || ''),
              description: opts.get('descripcion') ? String(opts.get('descripcion')) : undefined,
              durationMinutes: opts.get('duracion_minutos') ? Number(opts.get('duracion_minutos')) : 90,
              voiceChannelId: opts.get('canal_voz') ? String(opts.get('canal_voz')) : undefined,
              locationLabel: opts.get('lugar') ? String(opts.get('lugar')) : undefined,
              generateBannerCover: Boolean(opts.get('con_portada'))
            },
            attachmentsOut
          })) as { id: string; name: string; startIso: string };
          await DiscordExecutor.editOriginalInteractionResponse(
            this.status.botId || String(data.application_id || ''),
            interactionToken,
            { content: `📅 Evento programado: **${created.name}** (${created.startIso}).` },
            this.customFetch || undefined
          );
        } catch (err: unknown) {
          await DiscordExecutor.editOriginalInteractionResponse(
            this.status.botId || String(data.application_id || ''),
            interactionToken,
            { content: `⚠️ Error programando evento: ${err instanceof Error ? err.message : 'Error'}` },
            this.customFetch || undefined
          );
        }
        return;
      }

      if (cmdName === 'faq') {
        const action = String(opts.get('accion') || 'listar').toLowerCase();
        if (!isAuthorizedAdmin && action !== 'listar') {
          await this.replyEphemeral(
            interactionId,
            interactionToken,
            '🔒 Solo administradores o roles autorizados pueden editar la FAQ del servidor.'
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
          const attachmentsOut: Array<{ buffer: Buffer; filename: string; mimeType: string }> = [];
          const opMap: Record<string, string> = {
            agregar: 'add',
            quitar: 'remove',
            listar: 'list',
            importar_reglas: 'import_rules'
          };
          const kwRaw = opts.get('palabras_clave') ? String(opts.get('palabras_clave')) : '';
          const res = (await this.executeScopedToolInDiscord({
            guildId,
            channelId,
            moderatorId: userId,
            toolName: 'discord_manage_faq',
            args: {
              operation: opMap[action] || 'list',
              topic: opts.get('tema') ? String(opts.get('tema')) : undefined,
              answer: opts.get('respuesta') ? String(opts.get('respuesta')) : undefined,
              keywords: kwRaw ? kwRaw.split(',').map((s) => s.trim()).filter(Boolean) : undefined,
              channelId: opts.get('canal_reglas') ? String(opts.get('canal_reglas')) : channelId
            },
            attachmentsOut
          })) as Record<string, unknown>;

          let msg = '✅ FAQ actualizada.';
          if (action === 'listar') {
            const entries = (res.entries as Array<{ topic: string; answer: string }>) || [];
            msg =
              entries.length === 0
                ? 'ℹ️ La base de conocimiento FAQ está vacía.'
                : entries.map((e) => `• **${e.topic}**: ${e.answer.slice(0, 120)}`).join('\n');
          } else if (action === 'importar_reglas') {
            msg = `📚 Importadas **${String(res.importedCount ?? 0)}** entradas de reglas/info a la FAQ viva de Alpha.`;
          } else if (action === 'quitar') {
            msg = `🗑️ Entradas eliminadas: ${String(res.removed ?? 0)}.`;
          }
          await DiscordExecutor.editOriginalInteractionResponse(
            this.status.botId || String(data.application_id || ''),
            interactionToken,
            { content: splitDiscordText(msg)[0] },
            this.customFetch || undefined
          );
        } catch (err: unknown) {
          await DiscordExecutor.editOriginalInteractionResponse(
            this.status.botId || String(data.application_id || ''),
            interactionToken,
            { content: `⚠️ Error en /faq: ${err instanceof Error ? err.message : 'Error'}` },
            this.customFetch || undefined
          );
        }
        return;
      }

      if (cmdName === 'mod') {
        if (!isAuthorizedAdmin) {
          await this.replyEphemeral(
            interactionId,
            interactionToken,
            '🔒 No tienes permisos/rol autorizado para moderar con Alpha.'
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
          await this.replyEphemeral(
            interactionId,
            interactionToken,
            '🔒 Solo administradores o roles autorizados pueden crear banners.'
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
          const cmdResolved = (data.data as {
            resolved?: { attachments?: Record<string, { url?: string; content_type?: string }> };
          })?.resolved;
          const attachedId = opts.get('fondo_imagen') ? String(opts.get('fondo_imagen')) : '';
          const attachedUrl =
            attachedId && cmdResolved?.attachments?.[attachedId]?.url
              ? String(cmdResolved.attachments[attachedId].url)
              : undefined;

          const attachmentsOut: Array<{ buffer: Buffer; filename: string; mimeType: string }> = [];
          const res = (await this.executeScopedToolInDiscord({
            guildId,
            channelId,
            moderatorId: userId,
            toolName: 'discord_create_banner',
            args: {
              title: opts.get('titulo') || 'LOST COMPANY',
              subtitle: opts.get('subtitulo') || undefined,
              stylePrompt: opts.get('estilo') ? String(opts.get('estilo')) : undefined,
              motif: opts.get('motivo') ? String(opts.get('motivo')) : undefined,
              theme: opts.get('tema') ? String(opts.get('tema')) : undefined,
              backgroundImageUrl: attachedUrl,
              useAiArt: Boolean(opts.get('estilo')) && !attachedUrl && !opts.get('motivo'),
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
          await this.replyEphemeral(
            interactionId,
            interactionToken,
            '🔒 Solo administradores o roles autorizados pueden configurar el Auto-Rol.'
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
          msg = 'ℹ️ Indica un rol con `/autorol rol:@TuRol` o elige varios desde `/alpha-config` -> **Pág 2: Auto-Rol**.';
        }

        await this.replyEphemeral(interactionId, interactionToken, msg);
        return;
      }

      if (cmdName === 'alpha') {
        const prompt = String(opts.get('mensaje') || '');
        if (!isAuthorizedAdmin && !cfg.allowPublicChat && !this.isSafePlayerToolIntent(prompt)) {
          await this.replyEphemeral(
            interactionId,
            interactionToken,
            '🔒 Solo administradores o roles configurados en `/alpha-config` pueden ejecutar comandos administrativos aquí.'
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
          const reply = await this.runDiscordAiTurn({
            guildId,
            channelId,
            userId,
            authorName: username,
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

      if (cmdName === 'rol') {
        if (!isAuthorizedAdmin) {
          await this.replyEphemeral(
            interactionId,
            interactionToken,
            '🔒 Solo administradores o roles autorizados pueden asignar o quitar roles a jugadores.'
          );
          return;
        }
        const rolOp = String(opts.get('accion') || 'add').toLowerCase() === 'remove' ? 'remove' : 'add';
        const targetUserId = String(opts.get('usuario') || '').trim();
        const targetRoleId = String(opts.get('rol') || '').trim();
        const motivo = opts.get('motivo') ? String(opts.get('motivo')).trim() : undefined;

        await DiscordExecutor.respondInteraction(
          interactionId,
          interactionToken,
          { type: 5, data: { flags: 64 } },
          this.customFetch || undefined
        );

        try {
          const out = await DiscordExecutor.resolveAndManageMemberRole(
            this.token,
            guildId,
            {
              operation: rolOp,
              userId: targetUserId,
              roleId: targetRoleId,
              reason: motivo,
              modLogChannelId: cfg.modLogChannelId,
              actorLabel: `<@${userId}>`
            },
            this.customFetch || undefined
          );
          const verb = out.action === 'add' ? 'añadido' : 'retirado';
          await DiscordExecutor.editOriginalInteractionResponse(
            this.status.botId || String(data.application_id || ''),
            interactionToken,
            {
              content:
                `✅ Rol <@&${out.roleId}> (**${out.roleName}**) ${verb} correctamente ${out.action === 'add' ? 'a' : 'de'} <@${out.userId}> (${out.memberDisplay}).` +
                (out.alreadyInState ? '\n_(Nota: el usuario ya estaba en ese estado en Discord)._' : '')
            },
            this.customFetch || undefined
          );
        } catch (err: unknown) {
          await DiscordExecutor.editOriginalInteractionResponse(
            this.status.botId || String(data.application_id || ''),
            interactionToken,
            {
              content: `⚠️ No se pudo actualizar el rol: ${err instanceof Error ? err.message : 'Error desconocido'}`
            },
            this.customFetch || undefined
          );
        }
        return;
      }

      if (cmdName === 'traductor') {
        if (!isAuthorizedAdmin) {
          await this.replyEphemeral(
            interactionId,
            interactionToken,
            '🔒 Solo administradores o roles autorizados pueden configurar la auto-traducción.'
          );
          return;
        }
        const act = String(opts.get('accion') || 'status').toLowerCase();
        const targetCh = String(opts.get('canal') || channelId).trim();
        let nextTr = { ...cfg.autoTranslate };
        let msg = '';

        if (act === 'spanish' || act === 'english' || act === 'bilingual') {
          nextTr = applyAutoTranslateChannelAssignment(nextTr, act, [
            ...((act === 'spanish'
              ? nextTr.spanishChannelIds
              : act === 'english'
                ? nextTr.englishChannelIds
                : nextTr.bilingualChannelIds) || []),
            targetCh
          ]);
          nextTr.enabled = true;
          discordGuildStore.updateGuildConfig(guildId, { autoTranslate: nextTr });
          const modeLabel =
            act === 'spanish'
              ? '🇪🇸 HISPANO (traduce Inglés/otros → Español)'
              : act === 'english'
                ? '🇬🇧 INGLÉS (traduce Español → Inglés)'
                : '🔄 BILINGÜE (traduce ES ↔ EN en ambos sentidos)';
          msg = `✅ Canal <#${targetCh}> configurado como **${modeLabel}**. Auto-Traducción activada.`;
        } else if (act === 'enable') {
          nextTr.enabled = true;
          discordGuildStore.updateGuildConfig(guildId, { autoTranslate: nextTr });
          msg = '✅ Auto-Traducción ES ↔ EN **activada**.';
        } else if (act === 'disable') {
          nextTr.enabled = false;
          discordGuildStore.updateGuildConfig(guildId, { autoTranslate: nextTr });
          msg = '⏸️ Auto-Traducción ES ↔ EN **pausada**.';
        } else if (act === 'remove_channel') {
          nextTr = {
            ...nextTr,
            spanishChannelIds: nextTr.spanishChannelIds.filter((c) => c !== targetCh),
            englishChannelIds: nextTr.englishChannelIds.filter((c) => c !== targetCh),
            bilingualChannelIds: nextTr.bilingualChannelIds.filter((c) => c !== targetCh)
          };
          discordGuildStore.updateGuildConfig(guildId, { autoTranslate: nextTr });
          msg = `🗑️ Canal <#${targetCh}> eliminado de la auto-traducción.`;
        } else if (act === 'clear') {
          nextTr = {
            ...nextTr,
            spanishChannelIds: [],
            englishChannelIds: [],
            bilingualChannelIds: []
          };
          discordGuildStore.updateGuildConfig(guildId, { autoTranslate: nextTr });
          msg = '🧹 Se limpiaron todos los canales de auto-traducción.';
        } else {
          msg =
            `🌐 **Estado Auto-Traducción (${cfg.autoTranslate.enabled ? 'ON' : 'OFF'}):**\n` +
            `• Hispanos: ${cfg.autoTranslate.spanishChannelIds.map((c) => `<#${c}>`).join(', ') || 'Ninguno'}\n` +
            `• Ingleses: ${cfg.autoTranslate.englishChannelIds.map((c) => `<#${c}>`).join(', ') || 'Ninguno'}\n` +
            `• Bilingües: ${cfg.autoTranslate.bilingualChannelIds.map((c) => `<#${c}>`).join(', ') || 'Ninguno'}\n` +
            `_También puedes configurarlo visualmente desde \`/alpha-config\` -> **Pág 5: Traductor**._`;
        }

        await this.replyEphemeral(interactionId, interactionToken, msg);
        return;
      }

      if (cmdName === 'changelog') {
        if (!isAuthorizedAdmin) {
          await this.replyEphemeral(
            interactionId,
            interactionToken,
            '🔒 Solo administradores o roles autorizados pueden configurar el canal de novedades.'
          );
          return;
        }
        const act = String(opts.get('accion') || 'estado').toLowerCase();
        const chOpt = opts.get('canal') ? String(opts.get('canal')).trim() : '';
        const roleOpt = opts.get('rol') ? String(opts.get('rol')).trim() : '';
        const curCl = cfg.changelog || { enabled: false };
        let msg = '';

        if (act === 'canal') {
          const targetCh = chOpt || channelId;
          discordGuildStore.updateGuildConfig(guildId, {
            changelog: {
              ...curCl,
              enabled: true,
              channelId: targetCh,
              ...(roleOpt ? { mentionRoleId: roleOpt } : {})
            }
          });
          msg = `✅ **Canal de Novedades configurado:** cuando Alpha se actualice con nuevas funciones de Discord, enviará automáticamente el resumen a <#${targetCh}>.`;
        } else if (act === 'activar') {
          const targetCh = chOpt || curCl.channelId || channelId;
          discordGuildStore.updateGuildConfig(guildId, {
            changelog: { ...curCl, enabled: true, channelId: targetCh }
          });
          msg = `✅ Avisos automáticos de updates de Discord **activados** en <#${targetCh}>.`;
        } else if (act === 'desactivar') {
          discordGuildStore.updateGuildConfig(guildId, {
            changelog: { ...curCl, enabled: false }
          });
          msg = '⏸️ Avisos automáticos de updates de Discord **pausados**.';
        } else if (act === 'rol') {
          discordGuildStore.updateGuildConfig(guildId, {
            changelog: { ...curCl, mentionRoleId: roleOpt || undefined }
          });
          msg = roleOpt
            ? `🔔 Rol de mención en novedades establecido a <@&${roleOpt}>.`
            : '🧹 Se ha quitado la mención de rol en los avisos de actualización.';
        } else if (act === 'probar') {
          const targetCh = chOpt || curCl.channelId || '';
          if (!targetCh) {
            await this.replyEphemeral(
              interactionId,
              interactionToken,
              '⚠️ Configura primero un canal con `/changelog accion:Configurar canal` o desde `/alpha-config` -> **Pág 6**.'
            );
            return;
          }
          const testCfg = discordGuildStore.updateGuildConfig(guildId, {
            changelog: { ...curCl, channelId: targetCh }
          });
          const out = await maybeAnnounceDiscordChangelogForGuild({
            token: this.token,
            guildId,
            guildName: cached?.name || cfg.guildName || 'Servidor',
            guildConfig: testCfg,
            forcePreview: true,
            fetchOverride: this.customFetch || undefined
          });
          msg = out.announced
            ? `🚀 Changelog de **Alpha v${out.version}** enviado de prueba a <#${targetCh}>.`
            : `⚠️ No se pudo enviar la prueba (${out.reason}).`;
        } else {
          const latest = getLatestDiscordChangelogEntry();
          msg =
            `🚀 **Updates del Bot (Solo Discord) · Estado: ${curCl.enabled ? 'ON' : 'OFF'}**\n` +
            `• Canal configurado: ${curCl.channelId ? `<#${curCl.channelId}>` : 'Sin seleccionar'}\n` +
            `• Rol de mención: ${curCl.mentionRoleId ? `<@&${curCl.mentionRoleId}>` : 'Ninguno'}\n` +
            `• Versión Alpha actual: \`v${resolveCurrentAlphaVersion()}\`\n` +
            `• Última versión Discord publicada: \`v${latest.version}\` (${latest.title})\n` +
            `• Última anunciada aquí: ${curCl.lastAnnouncedVersion ? `\`v${curCl.lastAnnouncedVersion}\`` : 'Ninguna aún'}\n` +
            `_También configurable en \`/alpha-config\` -> **Pág 6: Updates**_`;
        }

        await this.replyEphemeral(interactionId, interactionToken, msg);
        return;
      }

      if (cmdName === 'encuesta') {
        const action = String(opts.get('accion') || 'listar').toLowerCase();
        if (action === 'listar') {
          const polls = cfg.polls || [];
          const summary =
            polls.length === 0
              ? 'ℹ️ No hay encuestas registradas aún.'
              : polls
                  .slice(-10)
                  .map(
                    (p) =>
                      `• **${p.title}** (\`${p.id}\`) · Estado: **${p.status}** · Cierra: <t:${Math.floor(
                        new Date(p.endAtIso).getTime() / 1000
                      )}:R>`
                  )
                  .join('\n');
          await this.replyEphemeral(interactionId, interactionToken, summary);
          return;
        }
        if (!isAuthorizedAdmin) {
          await this.replyEphemeral(
            interactionId,
            interactionToken,
            '🔒 Solo administradores o roles autorizados pueden crear o cerrar encuestas.'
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
          if (action === 'cerrar' || action === 'cancelar') {
            const pId = String(opts.get('encuesta_id') || '').trim() || (cfg.polls || []).slice(-1)[0]?.id || '';
            const res = await closeOrCancelPollNow({
              token: this.token,
              guildId,
              pollId: pId,
              cancel: action === 'cancelar',
              fetchOverride: this.customFetch || undefined
            });
            await DiscordExecutor.editOriginalInteractionResponse(
              this.status.botId || String(data.application_id || ''),
              interactionToken,
              {
                content: `✅ Encuesta **${res.poll.title}** (${action === 'cancelar' ? 'cancelada' : 'cerrada'}). Roles temporales retirados: **${res.removedRoles}**.`
              },
              this.customFetch || undefined
            );
            return;
          }

          const rawLabels = String(opts.get('opciones') || '')
            .split('|')
            .map((s) => s.trim())
            .filter(Boolean);
          const rawOptRoles = String(opts.get('roles_por_opcion') || '')
            .split('|')
            .map((s) => s.trim());
          const pollOpts = rawLabels.map((label, idx) => ({
            label,
            ...(rawOptRoles[idx] ? { tempRoleId: rawOptRoles[idx] } : {})
          }));

          const res = await createScheduledPoll({
            token: this.token,
            guildId,
            channelId: opts.get('canal') ? String(opts.get('canal')) : channelId,
            createdByUserId: userId,
            title: String(opts.get('pregunta') || 'Encuesta del Servidor'),
            options: pollOpts,
            startAt: opts.get('inicio') ? String(opts.get('inicio')) : undefined,
            endAt: opts.get('fin') ? String(opts.get('fin')) : opts.get('duracion') ? String(opts.get('duracion')) : '60m',
            sharedTempRoleId: opts.get('rol_temporal') ? String(opts.get('rol_temporal')) : undefined,
            allowVoteChange: opts.get('permitir_cambio') !== false,
            mentionRoleId: opts.get('rol_mencion') ? String(opts.get('rol_mencion')) : undefined,
            fetchOverride: this.customFetch || undefined
          });
          const startEpoch = Math.floor(new Date(res.poll.startAtIso).getTime() / 1000);
          const endEpoch = Math.floor(new Date(res.poll.endAtIso).getTime() / 1000);
          await DiscordExecutor.editOriginalInteractionResponse(
            this.status.botId || String(data.application_id || ''),
            interactionToken,
            {
              content: res.publishedImmediately
                ? `📊 Encuesta publicada en <#${res.poll.channelId}> (ID \`${res.poll.id}\`) · Cierra <t:${endEpoch}:R>.`
                : `⏳ Encuesta programada (ID \`${res.poll.id}\`) · Abrirá en <#${res.poll.channelId}> <t:${startEpoch}:R> y cerrará <t:${endEpoch}:R>.`
            },
            this.customFetch || undefined
          );
        } catch (err: unknown) {
          await DiscordExecutor.editOriginalInteractionResponse(
            this.status.botId || String(data.application_id || ''),
            interactionToken,
            { content: `⚠️ Error en /encuesta: ${err instanceof Error ? err.message : 'Error'}` },
            this.customFetch || undefined
          );
        }
        return;
      }

      if (cmdName === 'tribu') {
        const action = String(opts.get('accion') || 'info').toLowerCase();
        if (action === 'config') {
          if (!isAuthorizedAdmin) {
            await this.replyEphemeral(interactionId, interactionToken, '🔒 Solo admins pueden configurar tribus.');
            return;
          }
          const maxM = opts.get('max_miembros')
            ? Math.max(1, Math.min(50, Number(opts.get('max_miembros'))))
            : cfg.tribes?.maxMembers || 3;
          const maxAl = opts.has('max_alianzas')
            ? Math.max(0, Math.min(20, Number(opts.get('max_alianzas'))))
            : cfg.tribes?.maxAlliances ?? 1;
          const catId = opts.get('categoria') ? String(opts.get('categoria')) : cfg.tribes?.categoryId;
          const logChId = opts.has('log_canal')
            ? String(opts.get('log_canal') || '').trim() || undefined
            : cfg.tribes?.logChannelId;
          const privCh = opts.has('canales_privados') ? Boolean(opts.get('canales_privados')) : undefined;
          const anchorRoleId = opts.has('rol_referencia')
            ? String(opts.get('rol_referencia') || '').trim() || undefined
            : cfg.tribes?.bottomAnchorRoleId;
          const saved = discordGuildStore.updateGuildConfig(guildId, {
            tribes: {
              ...cfg.tribes,
              enabled: true,
              maxMembers: maxM,
              maxAlliances: maxAl,
              ...(catId ? { categoryId: catId } : {}),
              ...(logChId !== undefined ? { logChannelId: logChId } : {}),
              ...(anchorRoleId ? { bottomAnchorRoleId: anchorRoleId } : {}),
              ...(typeof privCh === 'boolean' ? { allowTextChannel: privCh, allowVoiceChannel: privCh } : {})
            }
          });
          await refreshGuildTribePanel(this.token, guildId, this.customFetch || undefined);
          const modeLabel =
            saved.tribes.allowTextChannel || saved.tribes.allowVoiceChannel
              ? `Rol + canales privados (${saved.tribes.categoryId ? `<#${saved.tribes.categoryId}>` : 'auto'})`
              : `Solo rol estético abajo del todo${
                  saved.tribes.bottomAnchorRoleId ? ` (bajo <@&${saved.tribes.bottomAnchorRoleId}>)` : ' (sobre @everyone)'
                }`;
          await this.replyEphemeral(
            interactionId,
            interactionToken,
            `✅ Sistema de Tribus configurado: Máx **${saved.tribes.maxMembers}** miembros · Máx **${saved.tribes.maxAlliances ?? 1}** alianzas · Modo: **${modeLabel}**${
              saved.tribes.logChannelId ? ` · Log: <#${saved.tribes.logChannelId}>` : ''
            }.`
          );
          return;
        }
        if (action === 'enviar_panel') {
          if (!isAuthorizedAdmin) {
            await this.replyEphemeral(interactionId, interactionToken, '🔒 Solo admins pueden enviar el panel de tribus.');
            return;
          }
          const targetCh = opts.get('canal') ? String(opts.get('canal')) : channelId;
          await sendGuildTribePanel({
            token: this.token,
            guildId,
            channelId: targetCh,
            fetchOverride: this.customFetch || undefined
          });
          await this.replyEphemeral(
            interactionId,
            interactionToken,
            `🛡️ Panel interactivo de Registro de Tribus enviado a <#${targetCh}>.`
          );
          return;
        }
        if (action === 'info') {
          const mine = (cfg.tribes?.entries || []).find((t) => t.memberIds.includes(userId));
          const txt = mine
            ? `🛡️ Tu tribu: **${mine.name}** (${mine.memberIds.length}/${cfg.tribes?.maxMembers || 3}) · Rol: ${
                mine.roleId ? `<@&${mine.roleId}>` : 'N/A'
              }${mine.textChannelId ? ` · Canal: <#${mine.textChannelId}>` : ' · Modo: Solo rol estético'}\nMiembros: ${mine.memberIds
                .map((m) => `<@${m}>`)
                .join(', ')}`
            : `ℹ️ No estás en ninguna tribu. Tribus registradas en el servidor: **${
                (cfg.tribes?.entries || []).length
              }** (Máx ${cfg.tribes?.maxMembers || 3} miembros). Usa \`/tribu accion:Crear tribu / rol estético nombre:TuNombre\`.`;
          await this.replyEphemeral(interactionId, interactionToken, txt);
          return;
        }

        await DiscordExecutor.respondInteraction(
          interactionId,
          interactionToken,
          { type: 5, data: { flags: 64 } },
          this.customFetch || undefined
        );
        try {
          let reply = '✅ Listo.';
          const memberListRaw = opts.get('miembros') ? String(opts.get('miembros')) : undefined;
          if (action === 'crear') {
            const tr = await createGuildTribe({
              token: this.token,
              guildId,
              botId: this.status.botId,
              founderUserId: userId,
              name: String(opts.get('nombre') || ''),
              colorHex: opts.get('color_hex') ? String(opts.get('color_hex')) : undefined,
              memberList: memberListRaw,
              isAuthorizedAdmin,
              fetchOverride: this.customFetch || undefined
            });
            const extraParts: string[] = [];
            if (tr.textChannelId) extraParts.push(`Canal: <#${tr.textChannelId}>`);
            if (tr.unresolvedMembers.length > 0) extraParts.push(`⚠️ No encontrados: ${tr.unresolvedMembers.join(', ')}`);
            if (tr.failedAssignments.length > 0) {
              extraParts.push(
                `⚠️ No se pudo asignar a ${tr.failedAssignments.map((f) => `<@${f.userId}>`).join(', ')}`
              );
            }
            reply =
              `🛡️ Tribu **${tr.name}** creada con rol estético ${
                tr.roleId ? `<@&${tr.roleId}>` : ''
              } (pos. **${tr.rolePosition}** abajo en la jerarquía)` +
              `${tr.memberIds.length ? `\n👥 Asignado a: ${tr.memberIds.map((m) => `<@${m}>`).join(', ')}` : ''}` +
              `${extraParts.length ? `\n${extraParts.join(' · ')}` : ''}`;
          } else if (action === 'asignar_lista') {
            if (!memberListRaw) throw new Error('Indica la lista de usuarios en `miembros`.');
            const res = await assignMembersToTribe({
              token: this.token,
              guildId,
              botId: this.status.botId,
              actorUserId: userId,
              tribeName: opts.get('nombre') ? String(opts.get('nombre')) : undefined,
              memberList: memberListRaw,
              createIfMissing: isAuthorizedAdmin,
              colorHex: opts.get('color_hex') ? String(opts.get('color_hex')) : undefined,
              isAuthorizedAdmin,
              fetchOverride: this.customFetch || undefined
            });
            reply =
              `✅ Rol ${res.tribe.roleId ? `<@&${res.tribe.roleId}>` : `**${res.tribe.name}**`} asignado a: ${res.assignedUserIds
                .map((m) => `<@${m}>`)
                .join(', ')}.` +
              (res.unresolvedMembers.length ? `\n⚠️ No encontrados: ${res.unresolvedMembers.join(', ')}` : '');
          } else if (action === 'quitar_lista') {
            if (!memberListRaw) throw new Error('Indica la lista de usuarios en `miembros`.');
            const res = await removeMembersFromTribe({
              token: this.token,
              guildId,
              actorUserId: userId,
              tribeName: opts.get('nombre') ? String(opts.get('nombre')) : undefined,
              memberList: memberListRaw,
              isAuthorizedAdmin,
              fetchOverride: this.customFetch || undefined
            });
            reply =
              `✅ Rol retirado en **${res.tribe.name}** (${res.removedUserIds.map((m) => `<@${m}>`).join(', ') || 'sin bajas'}).` +
              (res.unresolvedMembers.length ? `\n⚠️ No encontrados: ${res.unresolvedMembers.join(', ')}` : '');
          } else if (action === 'invitar') {
            const targetUid = String(opts.get('jugador') || '').trim();
            if (!targetUid) throw new Error('Selecciona el jugador a invitar.');
            const res = await inviteMemberToTribe({
              token: this.token,
              guildId,
              channelId,
              inviterUserId: userId,
              targetUserId: targetUid,
              isAuthorizedAdmin,
              fetchOverride: this.customFetch || undefined
            });
            reply = `📨 Invitación enviada a <@${targetUid}> para unirse a **${res.tribe.name}**.`;
          } else if (action === 'salir') {
            reply = await leaveOrKickFromTribe({
              token: this.token,
              guildId,
              actorUserId: userId,
              isAuthorizedAdmin,
              fetchOverride: this.customFetch || undefined
            });
          } else if (action === 'expulsar') {
            const targetUid = String(opts.get('jugador') || '').trim();
            if (!targetUid) throw new Error('Selecciona el jugador a expulsar.');
            reply = await leaveOrKickFromTribe({
              token: this.token,
              guildId,
              actorUserId: userId,
              targetUserId: targetUid,
              isAuthorizedAdmin,
              fetchOverride: this.customFetch || undefined
            });
          } else if (action === 'cambiar_color') {
            const colorHex = String(opts.get('color_hex') || '').trim();
            if (!colorHex) throw new Error('Indica el color en `color_hex` (verde, azul, rojo o #HEX).');
            const res = await updateGuildTribeColor({
              token: this.token,
              guildId,
              actorUserId: userId,
              tribeName: opts.get('nombre') ? String(opts.get('nombre')) : undefined,
              colorHex,
              isAuthorizedAdmin,
              fetchOverride: this.customFetch || undefined
            });
            reply = `🎨 Color de **${res.tribe.name}** actualizado a \`${res.colorHex}\`.`;
          } else if (action === 'disolver') {
            reply = await disbandGuildTribe({
              token: this.token,
              guildId,
              actorUserId: userId,
              isAuthorizedAdmin,
              tribeName: opts.get('nombre') ? String(opts.get('nombre')) : undefined,
              fetchOverride: this.customFetch || undefined
            });
          }
          await DiscordExecutor.editOriginalInteractionResponse(
            this.status.botId || String(data.application_id || ''),
            interactionToken,
            { content: reply },
            this.customFetch || undefined
          );
        } catch (err: unknown) {
          await DiscordExecutor.editOriginalInteractionResponse(
            this.status.botId || String(data.application_id || ''),
            interactionToken,
            { content: `⚠️ Error en /tribu: ${err instanceof Error ? err.message : 'Error'}` },
            this.customFetch || undefined
          );
        }
        return;
      }

      if (cmdName === 'tablon') {
        const action = String(opts.get('accion') || 'enviar_panel').toLowerCase();
        if (action === 'listar') {
          const openPosts = (cfg.communityBoard?.posts || []).filter((p) => p.status === 'open');
          await this.replyEphemeral(
            interactionId,
            interactionToken,
            openPosts.length === 0
              ? 'ℹ️ No hay anuncios abiertos ahora mismo.'
              : openPosts
                  .slice(-8)
                  .map((p) => `• **${p.kind.toUpperCase()}** por <@${p.authorId}> (${p.fields[0]?.value || ''})`)
                  .join('\n')
          );
          return;
        }
        if (!isAuthorizedAdmin) {
          await this.replyEphemeral(interactionId, interactionToken, '🔒 Solo admins pueden gestionar el tablón.');
          return;
        }
        if (action === 'config_canales') {
          const next = discordGuildStore.updateGuildConfig(guildId, {
            communityBoard: {
              ...cfg.communityBoard,
              enabled: true,
              ...(opts.get('canal_busco_tribu') ? { lfgChannelId: String(opts.get('canal_busco_tribu')) } : {}),
              ...(opts.get('canal_intercambios') ? { tradeChannelId: String(opts.get('canal_intercambios')) } : {})
            }
          });
          await this.replyEphemeral(
            interactionId,
            interactionToken,
            `✅ Canales del tablón actualizados: Busco Tribu ${
              next.communityBoard.lfgChannelId ? `<#${next.communityBoard.lfgChannelId}>` : 'canal donde pulsen'
            } · Intercambios ${
              next.communityBoard.tradeChannelId ? `<#${next.communityBoard.tradeChannelId}>` : 'canal donde pulsen'
            }.`
          );
          return;
        }
        const targetCh = opts.get('canal_panel') ? String(opts.get('canal_panel')) : channelId;
        await DiscordExecutor.apiRequest(
          this.token,
          `/channels/${targetCh}/messages`,
          { method: 'POST', body: buildBoardLauncherPayload() },
          this.customFetch || undefined
        );
        await this.replyEphemeral(interactionId, interactionToken, `📌 Tablón interactivo enviado a <#${targetCh}>.`);
        return;
      }

      if (cmdName === 'cuentatras') {
        const action = String(opts.get('accion') || 'listar').toLowerCase();
        if (action === 'listar') {
          const cds = cfg.countdowns || [];
          const txt =
            cds.length === 0
              ? 'ℹ️ No hay cuentas atrás configuradas.'
              : cds
                  .slice(-8)
                  .map(
                    (c) =>
                      `• **${c.title}** (\`${c.id}\`) · **${c.status}** · <t:${Math.floor(
                        new Date(c.targetAtIso).getTime() / 1000
                      )}:R>`
                  )
                  .join('\n');
          await this.replyEphemeral(interactionId, interactionToken, txt);
          return;
        }
        if (!isAuthorizedAdmin) {
          await this.replyEphemeral(interactionId, interactionToken, '🔒 Solo admins pueden gestionar cuentas atrás.');
          return;
        }
        if (action === 'cancelar') {
          const targetId = String(opts.get('id') || '').trim() || (cfg.countdowns || []).slice(-1)[0]?.id || '';
          discordGuildStore.updateGuildConfig(guildId, {
            countdowns: (cfg.countdowns || []).map((c) => (c.id === targetId ? { ...c, status: 'cancelled' } : c))
          });
          await this.replyEphemeral(interactionId, interactionToken, `🚫 Cuenta atrás \`${targetId}\` cancelada.`);
          return;
        }

        await DiscordExecutor.respondInteraction(
          interactionId,
          interactionToken,
          { type: 5, data: { flags: 64 } },
          this.customFetch || undefined
        );
        try {
          const cd = await createLiveCountdown({
            token: this.token,
            guildId,
            channelId: opts.get('canal') ? String(opts.get('canal')) : channelId,
            title: String(opts.get('titulo') || 'Apertura / Evento'),
            targetTime: String(opts.get('fecha_o_duracion') || '1h'),
            finishMessage: opts.get('mensaje_final') ? String(opts.get('mensaje_final')) : undefined,
            mentionRoleId: opts.get('rol_mencion') ? String(opts.get('rol_mencion')) : undefined,
            generateBannerOnFinish: Boolean(opts.get('banner_al_terminar')),
            renameChannelId: opts.get('canal_contador_nombre') ? String(opts.get('canal_contador_nombre')) : undefined,
            fetchOverride: this.customFetch || undefined
          });
          await DiscordExecutor.editOriginalInteractionResponse(
            this.status.botId || String(data.application_id || ''),
            interactionToken,
            {
              content: `⏳ Cuenta atrás **${cd.title}** creada en <#${cd.channelId}> (ID \`${cd.id}\`).`
            },
            this.customFetch || undefined
          );
        } catch (err: unknown) {
          await DiscordExecutor.editOriginalInteractionResponse(
            this.status.botId || String(data.application_id || ''),
            interactionToken,
            { content: `⚠️ Error en /cuentatras: ${err instanceof Error ? err.message : 'Error'}` },
            this.customFetch || undefined
          );
        }
        return;
      }

      if (cmdName === 'alianza') {
        const action = String(opts.get('accion') || 'info').toLowerCase();
        if (action === 'info') {
          await this.replyEphemeralPayload(
            interactionId,
            interactionToken,
            buildAllianceManagerPayload({ cfg, userId, isAuthorizedAdmin })
          );
          return;
        }
        if (action === 'config') {
          if (!isAuthorizedAdmin) {
            await this.replyEphemeral(interactionId, interactionToken, '🔒 Solo admins pueden configurar alianzas.');
            return;
          }
          const maxAl = opts.has('max_alianzas')
            ? Math.max(0, Math.min(20, Number(opts.get('max_alianzas'))))
            : cfg.tribes?.maxAlliances ?? 1;
          const createRoles = opts.has('rol_alianza')
            ? Boolean(opts.get('rol_alianza'))
            : cfg.tribes?.createAllianceRoles !== false;
          discordGuildStore.updateGuildConfig(guildId, {
            tribes: {
              ...cfg.tribes,
              maxAlliances: maxAl,
              createAllianceRoles: createRoles
            }
          });
          await refreshGuildTribePanel(this.token, guildId, this.customFetch || undefined);
          await this.replyEphemeral(
            interactionId,
            interactionToken,
            `✅ Alianzas configuradas: Máx **${maxAl}** por tribu · Rol estético: **${createRoles ? 'ON' : 'OFF'}**.`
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
          let reply = '✅ Listo.';
          if (action === 'proponer' || action === 'crear_directa') {
            if (action === 'crear_directa' && !isAuthorizedAdmin) {
              throw new Error('Solo administradores pueden crear alianzas directas sin aceptación.');
            }
            const toTribe = String(opts.get('tribu_destino') || '').trim();
            if (!toTribe) throw new Error('Indica la tribu destino en `tribu_destino`.');
            const res = await proposeTribeAlliance({
              token: this.token,
              guildId,
              channelId,
              actorUserId: userId,
              fromTribeQuery: opts.get('tribu_origen') ? String(opts.get('tribu_origen')) : undefined,
              toTribeQuery: toTribe,
              proposedName: opts.get('nombre_alianza') ? String(opts.get('nombre_alianza')) : undefined,
              immediate: action === 'crear_directa',
              isAuthorizedAdmin,
              fetchOverride: this.customFetch || undefined
            });
            reply = res.immediate
              ? `🤝 Alianza directa creada entre **${res.fromTribe.name}** y **${res.toTribe.name}**${
                  res.alliance?.roleId ? ` (<@&${res.alliance.roleId}>)` : ''
                }.`
              : `📨 Propuesta de alianza enviada de **${res.fromTribe.name}** hacia **${res.toTribe.name}**. El líder de **${res.toTribe.name}** puede aceptarla aquí o en el panel 🤝 Alianzas.`;
          } else if (action === 'aceptar' || action === 'rechazar') {
            reply = await respondTribeAllianceProposal({
              token: this.token,
              guildId,
              clickerUserId: userId,
              proposalId: opts.get('propuesta_id') ? String(opts.get('propuesta_id')) : undefined,
              action: action === 'aceptar' ? 'accept' : 'decline',
              isAuthorizedAdmin,
              fetchOverride: this.customFetch || undefined
            });
          } else if (action === 'romper') {
            reply = await breakTribeAlliance({
              token: this.token,
              guildId,
              actorUserId: userId,
              targetTribeQuery: opts.get('tribu_destino') ? String(opts.get('tribu_destino')) : undefined,
              allianceId: opts.get('propuesta_id') ? String(opts.get('propuesta_id')) : undefined,
              isAuthorizedAdmin,
              fetchOverride: this.customFetch || undefined
            });
          }
          await DiscordExecutor.editOriginalInteractionResponse(
            this.status.botId || String(data.application_id || ''),
            interactionToken,
            { content: reply },
            this.customFetch || undefined
          );
        } catch (err: unknown) {
          await DiscordExecutor.editOriginalInteractionResponse(
            this.status.botId || String(data.application_id || ''),
            interactionToken,
            { content: `⚠️ Error en /alianza: ${err instanceof Error ? err.message : 'Error'}` },
            this.customFetch || undefined
          );
        }
        return;
      }

      if (cmdName === 'automod') {
        if (!isAuthorizedAdmin) {
          await this.replyEphemeral(interactionId, interactionToken, '🔒 Solo admins pueden configurar Auto-Mod.');
          return;
        }
        const action = String(opts.get('accion') || 'estado').toLowerCase();
        const am = cfg.autoMod;
        let nextAm = { ...am };
        if (action === 'activar') nextAm.enabled = true;
        else if (action === 'desactivar') nextAm.enabled = false;
        else if (action === 'antiscam')
          nextAm = { ...nextAm, enabled: true, antiScamEnabled: opts.has('activado') ? Boolean(opts.get('activado')) : !am.antiScamEnabled };
        else if (action === 'antiinvites')
          nextAm = { ...nextAm, enabled: true, antiInviteEnabled: opts.has('activado') ? Boolean(opts.get('activado')) : !am.antiInviteEnabled };
        else if (action === 'antispam')
          nextAm = { ...nextAm, enabled: true, antiSpamEnabled: opts.has('activado') ? Boolean(opts.get('activado')) : !am.antiSpamEnabled };
        else if (action === 'antiraid')
          nextAm = { ...nextAm, enabled: true, antiRaidEnabled: opts.has('activado') ? Boolean(opts.get('activado')) : !am.antiRaidEnabled };
        else if (action === 'palabras') {
          const raw = String(opts.get('palabras') || '');
          nextAm.blockedWords = raw.split(',').map((s) => s.trim().toLowerCase()).filter(Boolean);
        } else if (action === 'timeout') {
          nextAm.timeoutMinutes = Math.max(0, Math.min(1440, Number(opts.get('minutos') ?? 10)));
        }

        const saved = action === 'estado' ? cfg : discordGuildStore.updateGuildConfig(guildId, { autoMod: nextAm });
        const curAm = saved.autoMod;
        await this.replyEphemeral(
          interactionId,
          interactionToken,
          `🛡️ **Auto-Mod:** ${curAm.enabled ? 'ON' : 'OFF'} · Anti-Scam: ${curAm.antiScamEnabled ? 'ON' : 'OFF'} · Anti-Invites: ${
            curAm.antiInviteEnabled ? 'ON' : 'OFF'
          } · Anti-Spam: ${curAm.antiSpamEnabled ? 'ON' : 'OFF'} · Anti-Raid: ${curAm.antiRaidEnabled ? 'ON' : 'OFF'} · Timeout: **${
            curAm.timeoutMinutes
          } min** · Palabras: **${curAm.blockedWords.length}**`
        );
        return;
      }

      if (cmdName === 'voz') {
        const action = String(opts.get('accion') || 'info').toLowerCase();
        if (action === 'info') {
          const tv = cfg.tempVoice;
          await this.replyEphemeral(
            interactionId,
            interactionToken,
            `🎧 **Salas Temporales:** ${tv.enabled ? 'ON' : 'OFF'} · Canal Creador: ${
              tv.creatorChannelId ? `<#${tv.creatorChannelId}>` : 'No definido'
            } · Plantilla: \`${tv.nameTemplate}\` · Salas activas: **${Object.keys(tv.activeChannels || {}).length}**`
          );
          return;
        }
        if (action === 'config') {
          if (!isAuthorizedAdmin) {
            await this.replyEphemeral(interactionId, interactionToken, '🔒 Solo admins pueden configurar el creador de salas de voz.');
            return;
          }
          const saved = discordGuildStore.updateGuildConfig(guildId, {
            tempVoice: {
              ...cfg.tempVoice,
              enabled: true,
              ...(opts.get('canal_creador') ? { creatorChannelId: String(opts.get('canal_creador')) } : {}),
              ...(opts.get('categoria') ? { categoryId: String(opts.get('categoria')) } : {}),
              ...(opts.get('plantilla') ? { nameTemplate: String(opts.get('plantilla')) } : {}),
              ...(opts.has('limite') ? { defaultUserLimit: Math.max(0, Math.min(99, Number(opts.get('limite')))) } : {})
            }
          });
          await this.replyEphemeral(
            interactionId,
            interactionToken,
            `✅ Salas Temporales configuradas: Creador ${
              saved.tempVoice.creatorChannelId ? `<#${saved.tempVoice.creatorChannelId}>` : 'sin asignar'
            } · Plantilla \`${saved.tempVoice.nameTemplate}\`.`
          );
          return;
        }
        try {
          const opMap: Record<string, 'rename' | 'set_limit' | 'lock' | 'unlock'> = {
            renombrar: 'rename',
            limite: 'set_limit',
            bloquear: 'lock',
            abrir: 'unlock'
          };
          const mapped = opMap[action];
          if (!mapped) throw new Error(`Acción desconocida en /voz: ${action}`);
          const res = await this.modifyTempVoiceChannel({
            guildId,
            userId,
            isAuthorizedAdmin,
            action: mapped,
            name: opts.get('nombre') ? String(opts.get('nombre')) : undefined,
            limit: opts.has('limite') ? Number(opts.get('limite')) : undefined
          });
          await this.replyEphemeral(interactionId, interactionToken, res.message);
        } catch (err: unknown) {
          await this.replyEphemeral(interactionId, interactionToken, `⚠️ ${err instanceof Error ? err.message : 'Error en /voz'}`);
        }
        return;
      }

      if (cmdName === 'bienvenida') {
        if (!isAuthorizedAdmin) {
          await this.replyEphemeral(interactionId, interactionToken, '🔒 Solo admins pueden configurar bienvenidas y despedidas.');
          return;
        }
        const action = String(opts.get('accion') || 'estado').toLowerCase();
        if (action === 'probar') {
          await this.replyEphemeral(interactionId, interactionToken, '🧪 Enviando mensajes de prueba...');
          if (cfg.welcomeEnabled && cfg.welcomeChannelId) {
            await this.handleMemberJoin({ guild_id: guildId, user }, true);
          }
          if (cfg.goodbyeEnabled && cfg.goodbyeChannelId) {
            await this.handleMemberLeave({ guild_id: guildId, user }, true);
          }
          return;
        }
        const patch: Partial<IDiscordGuildConfig> = {};
        if (action === 'activar_entrada') {
          patch.welcomeEnabled = true;
          if (opts.get('canal_entrada')) patch.welcomeChannelId = String(opts.get('canal_entrada'));
        } else if (action === 'desactivar_entrada') {
          patch.welcomeEnabled = false;
        } else if (action === 'activar_salida') {
          patch.goodbyeEnabled = true;
          if (opts.get('canal_salida')) patch.goodbyeChannelId = String(opts.get('canal_salida'));
        } else if (action === 'desactivar_salida') {
          patch.goodbyeEnabled = false;
        } else if (action === 'banner') {
          patch.welcomeSendBanner = opts.has('banner_activo') ? Boolean(opts.get('banner_activo')) : !cfg.welcomeSendBanner;
        } else if (action === 'textos') {
          if (opts.get('titulo')) patch.welcomeTitle = String(opts.get('titulo'));
          if (opts.get('mensaje')) patch.welcomeMessage = String(opts.get('mensaje'));
        }
        const saved = Object.keys(patch).length > 0 ? discordGuildStore.updateGuildConfig(guildId, patch) : cfg;
        await this.replyEphemeral(
          interactionId,
          interactionToken,
          `👋 **Entradas:** ${saved.welcomeEnabled ? 'ON' : 'OFF'} (${saved.welcomeChannelId ? `<#${saved.welcomeChannelId}>` : 'sin canal'}) · Banner: ${
            saved.welcomeSendBanner ? 'ON' : 'OFF'
          }\n🚪 **Salidas:** ${saved.goodbyeEnabled ? 'ON' : 'OFF'} (${saved.goodbyeChannelId ? `<#${saved.goodbyeChannelId}>` : 'sin canal'})`
        );
        return;
      }

      if (cmdName === 'ayuda') {
        const topic = opts.get('tema') ? String(opts.get('tema')) : 'todo';
        await this.replyEphemeralPayload(interactionId, interactionToken, {
          embeds: [this.buildPlayerHelpEmbed(isAuthorizedAdmin, topic)]
        });
        return;
      }
    }

    // Type 3 = Select Menus y Botones (Menú Config + Tickets + Roles + Voz Temp + Anti-Raid)
    if (interactionType === 3) {
      const compData = (data.data || {}) as {
        custom_id?: string;
        values?: string[];
      };
      const cid = String(compData.custom_id || '');
      const vals = Array.isArray(compData.values) ? compData.values : [];
      const guildName = cached?.name || cfg.guildName || 'Servidor';

      // Acciones interactivas de miembros (Tickets, Roles por botón, Sala de voz del usuario)
      if (cid.startsWith('alpha_ticket_open:')) {
        const catId = cid.slice('alpha_ticket_open:'.length) || 'soporte';
        const cat = cfg.tickets?.categories?.find((c) => c.id === catId);
        await this.openDiscordModal(
          interactionId,
          interactionToken,
          buildOpenTicketModalPayload(catId, cat?.label || catId)
        );
        return;
      }

      if (cid.startsWith('alpha_ticket_close:')) {
        const ticketOwnerId = cid.slice('alpha_ticket_close:'.length);
        const isStaff =
          isAuthorizedAdmin ||
          (cfg.tickets?.supportRoleIds || []).some((r) => (member.roles || []).includes(r));
        if (!isStaff && userId !== ticketOwnerId) {
          await this.replyEphemeral(
            interactionId,
            interactionToken,
            '🔒 Solo el creador del ticket o el staff autorizado puede cerrar este ticket.'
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
          const closed = await closeAndTranscribeTicket({
            token: this.token,
            guildId,
            channelId,
            closedByUserId: userId,
            closedByUsername: username,
            fetchOverride: this.customFetch || undefined
          });
          await DiscordExecutor.editOriginalInteractionResponse(
            this.status.botId || String(data.application_id || ''),
            interactionToken,
            {
              content: `✅ Ticket cerrado (${closed.transcriptMessages} mensajes archivados${
                closed.archivedToChannelId ? ` en <#${closed.archivedToChannelId}>` : ''
              }).`
            },
            this.customFetch || undefined
          );
        } catch (err: unknown) {
          await DiscordExecutor.editOriginalInteractionResponse(
            this.status.botId || String(data.application_id || ''),
            interactionToken,
            { content: `⚠️ Error cerrando ticket: ${err instanceof Error ? err.message : 'Error'}` },
            this.customFetch || undefined
          );
        }
        return;
      }

      if (cid.startsWith('alpha_poll_vote:')) {
        const [, pollId, idxRaw] = cid.split(':');
        const msg = await handlePollVoteClick({
          token: this.token,
          guildId,
          userId,
          pollId: pollId || '',
          optionIndex: Number(idxRaw),
          fetchOverride: this.customFetch || undefined
        });
        await this.replyEphemeral(interactionId, interactionToken, msg);
        return;
      }

      if (cid === 'alpha_tribe_open_register') {
        await this.openDiscordModal(interactionId, interactionToken, buildTribeRegisterModalPayload());
        return;
      }

      if (cid === 'alpha_tribe_open_manage') {
        await this.replyEphemeralPayload(
          interactionId,
          interactionToken,
          buildTribeManageEphemeralPayload({ cfg, userId, isAuthorizedAdmin })
        );
        return;
      }

      if (cid === 'alpha_tribe_open_alliances') {
        await this.replyEphemeralPayload(
          interactionId,
          interactionToken,
          buildAllianceManagerPayload({ cfg, userId, isAuthorizedAdmin })
        );
        return;
      }

      if (cid === 'alpha_tribe_open_assign') {
        const isLeaderOfAny = (cfg.tribes?.entries || []).some((t) => t.leaderId === userId);
        if (!isAuthorizedAdmin && !isLeaderOfAny) {
          await this.replyEphemeral(
            interactionId,
            interactionToken,
            '🔒 Para añadir jugadores con el botón rápido debes ser líder de una tribu o administrador. Usa **🛡️ Registrar Tribu** para crear la tuya.'
          );
          return;
        }
        await this.openDiscordModal(interactionId, interactionToken, buildTribeAssignModalPayload());
        return;
      }

      if (cid === 'alpha_tribe_list_public') {
        const txt = formatTribesAndAlliancesSummary(cfg);
        await this.replyEphemeral(interactionId, interactionToken, txt.slice(0, 1950));
        return;
      }

      if (cid.startsWith('alpha_tribe_open_color:')) {
        const tribeId = cid.slice('alpha_tribe_open_color:'.length);
        const tr = (cfg.tribes?.entries || []).find((t) => t.id === tribeId);
        if (!tr) {
          await this.replyEphemeral(interactionId, interactionToken, '⚠️ Tribu no encontrada.');
          return;
        }
        if (!isAuthorizedAdmin && tr.leaderId !== userId) {
          await this.replyEphemeral(interactionId, interactionToken, '🔒 Solo el líder o un admin puede cambiar el color.');
          return;
        }
        await this.openDiscordModal(interactionId, interactionToken, buildTribeColorModalPayload(tribeId));
        return;
      }

      if (cid.startsWith('alpha_tribe_user_add:')) {
        const tribeId = cid.slice('alpha_tribe_user_add:'.length);
        await DiscordExecutor.respondInteraction(
          interactionId,
          interactionToken,
          { type: 5, data: { flags: 64 } },
          this.customFetch || undefined
        );
        try {
          const res = await assignMembersToTribe({
            token: this.token,
            guildId,
            botId: this.status.botId,
            actorUserId: userId,
            tribeId,
            memberList: vals,
            createIfMissing: false,
            isAuthorizedAdmin,
            fetchOverride: this.customFetch || undefined
          });
          await DiscordExecutor.editOriginalInteractionResponse(
            this.status.botId || String(data.application_id || ''),
            interactionToken,
            {
              content:
                `✅ Miembros añadidos a **${res.tribe.name}** (${res.tribe.memberIds.length}/${cfg.tribes?.maxMembers || 3}): ${res.assignedUserIds
                  .map((m) => `<@${m}>`)
                  .join(', ')}.` +
                (res.failedAssignments.length
                  ? `\n⚠️ Error de rol con: ${res.failedAssignments.map((f) => `<@${f.userId}>`).join(', ')}`
                  : '')
            },
            this.customFetch || undefined
          );
        } catch (err: unknown) {
          await DiscordExecutor.editOriginalInteractionResponse(
            this.status.botId || String(data.application_id || ''),
            interactionToken,
            { content: `⚠️ ${err instanceof Error ? err.message : 'No se pudo añadir miembros.'}` },
            this.customFetch || undefined
          );
        }
        return;
      }

      if (cid.startsWith('alpha_tribe_user_remove:')) {
        const tribeId = cid.slice('alpha_tribe_user_remove:'.length);
        await DiscordExecutor.respondInteraction(
          interactionId,
          interactionToken,
          { type: 5, data: { flags: 64 } },
          this.customFetch || undefined
        );
        try {
          const res = await removeMembersFromTribe({
            token: this.token,
            guildId,
            actorUserId: userId,
            tribeId,
            memberList: vals,
            isAuthorizedAdmin,
            fetchOverride: this.customFetch || undefined
          });
          await DiscordExecutor.editOriginalInteractionResponse(
            this.status.botId || String(data.application_id || ''),
            interactionToken,
            {
              content: `➖ Retirados de **${res.tribe.name}**: ${res.removedUserIds.map((m) => `<@${m}>`).join(', ') || 'ninguno'}.`
            },
            this.customFetch || undefined
          );
        } catch (err: unknown) {
          await DiscordExecutor.editOriginalInteractionResponse(
            this.status.botId || String(data.application_id || ''),
            interactionToken,
            { content: `⚠️ ${err instanceof Error ? err.message : 'No se pudo retirar miembros.'}` },
            this.customFetch || undefined
          );
        }
        return;
      }

      if (cid.startsWith('alpha_tribe_disband:')) {
        const tribeId = cid.slice('alpha_tribe_disband:'.length);
        await DiscordExecutor.respondInteraction(
          interactionId,
          interactionToken,
          { type: 5, data: { flags: 64 } },
          this.customFetch || undefined
        );
        try {
          const msg = await disbandGuildTribe({
            token: this.token,
            guildId,
            actorUserId: userId,
            tribeId,
            isAuthorizedAdmin,
            fetchOverride: this.customFetch || undefined
          });
          await DiscordExecutor.editOriginalInteractionResponse(
            this.status.botId || String(data.application_id || ''),
            interactionToken,
            { content: msg },
            this.customFetch || undefined
          );
        } catch (err: unknown) {
          await DiscordExecutor.editOriginalInteractionResponse(
            this.status.botId || String(data.application_id || ''),
            interactionToken,
            { content: `⚠️ ${err instanceof Error ? err.message : 'No se pudo disolver la tribu.'}` },
            this.customFetch || undefined
          );
        }
        return;
      }

      if (cid.startsWith('alpha_alliance_propose_select:')) {
        const fromTribeId = cid.slice('alpha_alliance_propose_select:'.length);
        const toTribeId = vals[0] || '';
        await DiscordExecutor.respondInteraction(
          interactionId,
          interactionToken,
          { type: 5, data: { flags: 64 } },
          this.customFetch || undefined
        );
        try {
          const res = await proposeTribeAlliance({
            token: this.token,
            guildId,
            channelId,
            actorUserId: userId,
            fromTribeQuery: fromTribeId,
            toTribeQuery: toTribeId,
            immediate: false,
            isAuthorizedAdmin,
            fetchOverride: this.customFetch || undefined
          });
          await DiscordExecutor.editOriginalInteractionResponse(
            this.status.botId || String(data.application_id || ''),
            interactionToken,
            {
              content: `📨 Propuesta de alianza enviada de **${res.fromTribe.name}** hacia **${res.toTribe.name}**.`
            },
            this.customFetch || undefined
          );
        } catch (err: unknown) {
          await DiscordExecutor.editOriginalInteractionResponse(
            this.status.botId || String(data.application_id || ''),
            interactionToken,
            { content: `⚠️ ${err instanceof Error ? err.message : 'No se pudo proponer la alianza.'}` },
            this.customFetch || undefined
          );
        }
        return;
      }

      if (cid.startsWith('alpha_alliance_break_select:')) {
        const allianceId = vals[0] || '';
        await DiscordExecutor.respondInteraction(
          interactionId,
          interactionToken,
          { type: 5, data: { flags: 64 } },
          this.customFetch || undefined
        );
        try {
          const msg = await breakTribeAlliance({
            token: this.token,
            guildId,
            actorUserId: userId,
            allianceId,
            isAuthorizedAdmin,
            fetchOverride: this.customFetch || undefined
          });
          await DiscordExecutor.editOriginalInteractionResponse(
            this.status.botId || String(data.application_id || ''),
            interactionToken,
            { content: msg },
            this.customFetch || undefined
          );
        } catch (err: unknown) {
          await DiscordExecutor.editOriginalInteractionResponse(
            this.status.botId || String(data.application_id || ''),
            interactionToken,
            { content: `⚠️ ${err instanceof Error ? err.message : 'No se pudo romper la alianza.'}` },
            this.customFetch || undefined
          );
        }
        return;
      }

      if (cid.startsWith('alpha_alliance_accept:') || cid.startsWith('alpha_alliance_decline:')) {
        const isAccept = cid.startsWith('alpha_alliance_accept:');
        const proposalId = cid.split(':')[1] || '';
        const msg = await respondTribeAllianceProposal({
          token: this.token,
          guildId,
          clickerUserId: userId,
          proposalId,
          action: isAccept ? 'accept' : 'decline',
          isAuthorizedAdmin,
          fetchOverride: this.customFetch || undefined
        });
        await this.replyEphemeral(interactionId, interactionToken, msg);
        return;
      }

      if (cid.startsWith('alpha_tribe_inv:')) {
        const [, invAction, tribeId, targetUid] = cid.split(':');
        const msg = await handleTribeInviteResponse({
          token: this.token,
          guildId,
          clickerUserId: userId,
          action: invAction === 'accept' ? 'accept' : 'decline',
          tribeId: tribeId || '',
          targetUserId: targetUid || '',
          fetchOverride: this.customFetch || undefined
        });
        await this.replyEphemeral(interactionId, interactionToken, msg);
        return;
      }

      if (cid.startsWith('alpha_tribe_info:')) {
        const tribeId = cid.slice('alpha_tribe_info:'.length);
        const tr = (cfg.tribes?.entries || []).find((t) => t.id === tribeId);
        await this.replyEphemeral(
          interactionId,
          interactionToken,
          tr
            ? `🛡️ **${tr.name}** (${tr.memberIds.length}/${cfg.tribes?.maxMembers || 3}) · Líder: <@${tr.leaderId}>\nMiembros: ${tr.memberIds
                .map((m) => `<@${m}>`)
                .join(', ')}`
            : '⚠️ Tribu no encontrada.'
        );
        return;
      }

      if (cid.startsWith('alpha_tribe_leave:')) {
        const tribeId = cid.slice('alpha_tribe_leave:'.length);
        const msg = await leaveOrKickFromTribe({
          token: this.token,
          guildId,
          actorUserId: userId,
          isAuthorizedAdmin,
          tribeId,
          fetchOverride: this.customFetch || undefined
        });
        await this.replyEphemeral(interactionId, interactionToken, msg);
        return;
      }

      if (cid.startsWith('alpha_board_open:')) {
        const kind = cid.slice('alpha_board_open:'.length) === 'trade' ? 'trade' : 'lfg';
        await this.openDiscordModal(interactionId, interactionToken, buildBoardModalPayload(kind));
        return;
      }

      if (cid.startsWith('alpha_board_ping:') || cid.startsWith('alpha_board_close:')) {
        const action = cid.startsWith('alpha_board_ping:') ? 'ping' : 'close';
        const postId = cid.split(':')[1] || '';
        const msg = await handleBoardButtonClick({
          token: this.token,
          guildId,
          action,
          postId,
          clickerUserId: userId,
          isAuthorizedAdmin,
          fetchOverride: this.customFetch || undefined
        });
        await this.replyEphemeral(interactionId, interactionToken, msg);
        return;
      }

      if (cid.startsWith('alpha_role_btn:')) {
        const [, panelId, roleId] = cid.split(':');
        try {
          const msg = await handleRolePanelButtonClick({
            token: this.token,
            guildId,
            userId,
            currentMemberRoleIds: member.roles || [],
            panelId: panelId || '',
            roleId: roleId || '',
            fetchOverride: this.customFetch || undefined
          });
          await this.replyEphemeral(interactionId, interactionToken, msg);
        } catch (err: unknown) {
          await this.replyEphemeral(
            interactionId,
            interactionToken,
            `⚠️ No pude cambiar tu rol: ${err instanceof Error ? err.message : 'Error de jerarquía de roles'}`
          );
        }
        return;
      }

      if (cid.startsWith('alpha_vc_')) {
        const parts = cid.split(':');
        const ownerId = parts[parts.length - 1] || '';
        if (!isAuthorizedAdmin && userId !== ownerId) {
          await this.replyEphemeral(
            interactionId,
            interactionToken,
            '🔒 Solo el creador de esta sala temporal (o admin) puede editarla.'
          );
          return;
        }
        if (cid.startsWith('alpha_vc_rename:')) {
          await this.openDiscordModal(interactionId, interactionToken, {
            custom_id: `alpha_vc_rename_modal:${channelId}`,
            title: 'Renombrar Sala Temporal',
            components: [
              {
                type: 1,
                components: [
                  {
                    type: 4,
                    custom_id: 'vc_name',
                    label: 'Nuevo nombre de la sala de voz',
                    style: 1,
                    required: true
                  }
                ]
              }
            ]
          });
          return;
        }
        if (cid.startsWith('alpha_vc_limit:')) {
          await this.openDiscordModal(interactionId, interactionToken, {
            custom_id: `alpha_vc_limit_modal:${channelId}`,
            title: 'Límite de Usuarios',
            components: [
              {
                type: 1,
                components: [
                  {
                    type: 4,
                    custom_id: 'vc_limit',
                    label: 'Máximo de usuarios (0 = sin límite, max 99)',
                    style: 1,
                    required: true
                  }
                ]
              }
            ]
          });
          return;
        }
        if (cid.startsWith('alpha_vc_toggle_lock:')) {
          const activeMeta = cfg.tempVoice?.activeChannels?.[channelId];
          const nextLocked = !(activeMeta?.locked === true);
          await DiscordExecutor.apiRequest(
            this.token,
            `/channels/${channelId}`,
            {
              method: 'PATCH',
              body: {
                permission_overwrites: nextLocked
                  ? [{ id: guildId, type: 0, deny: '1048576' }]
                  : [{ id: guildId, type: 0, allow: '1048576' }]
              }
            },
            this.customFetch || undefined
          );
          if (activeMeta) {
            discordGuildStore.updateGuildConfig(guildId, {
              tempVoice: {
                ...cfg.tempVoice,
                activeChannels: {
                  ...cfg.tempVoice.activeChannels,
                  [channelId]: { ...activeMeta, locked: nextLocked }
                }
              }
            });
          }
          await this.replyEphemeral(
            interactionId,
            interactionToken,
            nextLocked ? '🔒 Sala bloqueada para nuevas entradas.' : '🔓 Sala abierta nuevamente.'
          );
          return;
        }
      }

      if (!isAuthorizedAdmin) {
        await this.replyEphemeral(
          interactionId,
          interactionToken,
          '🔒 No tienes el rol autorizado para cambiar la configuración de Alpha.'
        );
        return;
      }

      if (cid === 'alpha_antiraid_pause_autorole') {
        discordGuildStore.updateGuildConfig(guildId, { autoRoleEnabled: false });
        await this.replyEphemeral(
          interactionId,
          interactionToken,
          '⏸️ Auto-Rol al entrar pausado por alerta Anti-Raid. Puedes reactivarlo en `/alpha-config`.'
        );
        return;
      }

      if (cid === 'alpha_antiraid_dismiss') {
        await this.replyEphemeral(interactionId, interactionToken, '✅ Alerta Anti-Raid descartada.');
        return;
      }

      if (cid === 'alpha_cfg_open_modal') {
        await this.openDiscordModal(interactionId, interactionToken, {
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
        });
        return;
      }

      if (cid === 'alpha_cfg_open_automod_modal') {
        await this.openDiscordModal(interactionId, interactionToken, {
          custom_id: 'alpha_automod_words_modal',
          title: 'Auto-Moderación (Palabras y Timeout)',
          components: [
            {
              type: 1,
              components: [
                {
                  type: 4,
                  custom_id: 'blocked_words',
                  label: 'Palabras prohibidas (separadas por coma)',
                  style: 2,
                  value: cfg.autoMod.blockedWords.join(', ').slice(0, 800),
                  required: false
                }
              ]
            },
            {
              type: 1,
              components: [
                {
                  type: 4,
                  custom_id: 'timeout_minutes',
                  label: 'Minutos de silencio automático (0-1440)',
                  style: 1,
                  value: String(cfg.autoMod.timeoutMinutes || 10),
                  required: true
                }
              ]
            }
          ]
        });
        return;
      }

      if (cid === 'alpha_cfg_open_add_stream_modal') {
        await this.openDiscordModal(interactionId, interactionToken, {
          custom_id: 'alpha_streams_add_modal',
          title: 'Añadir Creador para Avisos de Directo',
          components: [
            {
              type: 1,
              components: [
                {
                  type: 4,
                  custom_id: 'stream_platform',
                  label: 'Plataforma: twitch, youtube, kick o tiktok',
                  style: 1,
                  placeholder: 'twitch',
                  required: true
                }
              ]
            },
            {
              type: 1,
              components: [
                {
                  type: 4,
                  custom_id: 'stream_handle',
                  label: 'Usuario, @handle, UC... o URL del canal',
                  style: 1,
                  placeholder: 'Ej: auronplay o @canal',
                  required: true
                }
              ]
            },
            {
              type: 1,
              components: [
                {
                  type: 4,
                  custom_id: 'stream_message',
                  label: 'Mensaje personalizado ({streamer} {url})',
                  style: 2,
                  value: '🔴 **{streamer}** está en directo en **{platform}** {mention}\n**{title}**\n{url}',
                  required: false
                }
              ]
            }
          ]
        });
        return;
      }

      if (cid === 'alpha_cfg_open_twitch_modal') {
        await this.openDiscordModal(interactionId, interactionToken, {
          custom_id: 'alpha_streams_twitch_modal',
          title: 'Credenciales Twitch (Privado)',
          components: [
            {
              type: 1,
              components: [
                {
                  type: 4,
                  custom_id: 'twitch_client_id',
                  label: 'Twitch Client ID',
                  style: 1,
                  value: (cfg.streams.twitchClientId || '').slice(0, 100),
                  required: true
                }
              ]
            },
            {
              type: 1,
              components: [
                {
                  type: 4,
                  custom_id: 'twitch_client_secret',
                  label: 'Twitch Client Secret',
                  style: 1,
                  required: true
                }
              ]
            }
          ]
        });
        return;
      }

      if (cid === 'alpha_cfg_open_add_faq_modal') {
        await this.openDiscordModal(interactionId, interactionToken, {
          custom_id: 'alpha_faq_add_modal',
          title: 'Añadir Regla / FAQ del Servidor',
          components: [
            {
              type: 1,
              components: [
                {
                  type: 4,
                  custom_id: 'faq_topic',
                  label: 'Tema o pregunta corta',
                  style: 1,
                  placeholder: 'Ej: Horario de Wipes / Eventos',
                  required: true
                }
              ]
            },
            {
              type: 1,
              components: [
                {
                  type: 4,
                  custom_id: 'faq_answer',
                  label: 'Respuesta oficial que dará Alpha',
                  style: 2,
                  required: true
                }
              ]
            }
          ]
        });
        return;
      }

      if (cid === 'alpha_cfg_send_ticket_panel') {
        const panelPayload = buildTicketPanelPayload(guildName, cfg);
        await DiscordExecutor.apiRequest(
          this.token,
          `/channels/${channelId}/messages`,
          { method: 'POST', body: panelPayload },
          this.customFetch || undefined
        );
        await this.replyEphemeral(
          interactionId,
          interactionToken,
          `🎫 Panel de tickets enviado en <#${channelId}>.`
        );
        return;
      }

      if (cid === 'alpha_cfg_check_streams_now') {
        await DiscordExecutor.respondInteraction(
          interactionId,
          interactionToken,
          { type: 5, data: { flags: 64 } },
          this.customFetch || undefined
        );
        const res = await this.pollConnectedGuildStreamsNow(guildId);
        const text =
          res.details.length === 0
            ? 'ℹ️ No hay streamers habilitados con canal destino configurado.'
            : res.details.map((d) => `• **${d.platform.toUpperCase()}** \`${d.handle}\`: ${d.statusText}`).join('\n');
        await DiscordExecutor.editOriginalInteractionResponse(
          this.status.botId || String(data.application_id || ''),
          interactionToken,
          { content: text },
          this.customFetch || undefined
        );
        return;
      }

      if (cid === 'alpha_cfg_test_welcome_leave') {
        await this.replyEphemeral(
          interactionId,
          interactionToken,
          cfg.welcomeEnabled || cfg.goodbyeEnabled
            ? '🧪 Enviando mensajes de prueba a los canales de Entrada / Salida configurados...'
            : '⚠️ Activa primero Bienvenidas o Salidas y elige un canal para probar.'
        );
        if (cfg.welcomeEnabled && cfg.welcomeChannelId) {
          await this.handleMemberJoin({ guild_id: guildId, user }, true);
        }
        if (cfg.goodbyeEnabled && cfg.goodbyeChannelId) {
          await this.handleMemberLeave({ guild_id: guildId, user }, true);
        }
        return;
      }

      if (cid === 'alpha_cfg_test_changelog') {
        const targetCh = cfg.changelog?.channelId;
        if (!targetCh) {
          await this.replyEphemeral(
            interactionId,
            interactionToken,
            '⚠️ Selecciona primero arriba el canal donde publicar las novedades del bot de Discord.'
          );
          return;
        }
        const res = await maybeAnnounceDiscordChangelogForGuild({
          token: this.token,
          guildId,
          guildName,
          guildConfig: cfg,
          forcePreview: true,
          fetchOverride: this.customFetch || undefined
        });
        await this.replyEphemeral(
          interactionId,
          interactionToken,
          res.announced
            ? `🚀 Changelog de **Alpha v${res.version}** (solo novedades Discord) enviado a <#${targetCh}>.`
            : `⚠️ No se pudo enviar la prueba (${res.reason}).`
        );
        return;
      }

      let nextCfg = cfg;
      let page: 1 | 2 | 3 | 4 | 5 | 6 = 1;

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
      } else if (cid === 'alpha_cfg_tempvoice_ch') {
        page = 3;
        const ch = vals[0] || '';
        nextCfg = discordGuildStore.updateGuildConfig(guildId, {
          tempVoice: {
            ...cfg.tempVoice,
            creatorChannelId: ch || undefined,
            ...(ch ? { enabled: true } : {})
          }
        });
      } else if (cid === 'alpha_cfg_tickets_cat') {
        page = 3;
        nextCfg = discordGuildStore.updateGuildConfig(guildId, {
          tickets: { ...cfg.tickets, categoryId: vals[0] || undefined }
        });
      } else if (cid === 'alpha_cfg_tickets_roles') {
        page = 3;
        nextCfg = discordGuildStore.updateGuildConfig(guildId, {
          tickets: { ...cfg.tickets, supportRoleIds: vals }
        });
      } else if (cid === 'alpha_cfg_toggle_automod') {
        page = 3;
        nextCfg = discordGuildStore.updateGuildConfig(guildId, {
          autoMod: { ...cfg.autoMod, enabled: !cfg.autoMod.enabled }
        });
      } else if (cid === 'alpha_cfg_toggle_antiscam') {
        page = 3;
        nextCfg = discordGuildStore.updateGuildConfig(guildId, {
          autoMod: { ...cfg.autoMod, antiScamEnabled: !cfg.autoMod.antiScamEnabled }
        });
      } else if (cid === 'alpha_cfg_toggle_antiinvite') {
        page = 3;
        nextCfg = discordGuildStore.updateGuildConfig(guildId, {
          autoMod: { ...cfg.autoMod, antiInviteEnabled: !cfg.autoMod.antiInviteEnabled }
        });
      } else if (cid === 'alpha_cfg_toggle_antiraid') {
        page = 3;
        nextCfg = discordGuildStore.updateGuildConfig(guildId, {
          autoMod: { ...cfg.autoMod, antiRaidEnabled: !cfg.autoMod.antiRaidEnabled }
        });
      } else if (cid === 'alpha_cfg_toggle_tempvoice') {
        page = 3;
        nextCfg = discordGuildStore.updateGuildConfig(guildId, {
          tempVoice: { ...cfg.tempVoice, enabled: !cfg.tempVoice.enabled }
        });
      } else if (cid === 'alpha_cfg_stream_ch') {
        page = 4;
        nextCfg = discordGuildStore.updateGuildConfig(guildId, {
          streams: { ...cfg.streams, defaultChannelId: vals[0] || undefined }
        });
      } else if (cid === 'alpha_cfg_stream_role') {
        page = 4;
        nextCfg = discordGuildStore.updateGuildConfig(guildId, {
          streams: { ...cfg.streams, defaultMentionRoleId: vals[0] || undefined }
        });
      } else if (cid === 'alpha_cfg_toggle_streams') {
        page = 4;
        nextCfg = discordGuildStore.updateGuildConfig(guildId, {
          streams: { ...cfg.streams, enabled: !cfg.streams.enabled }
        });
      } else if (cid === 'alpha_cfg_toggle_faq') {
        page = 4;
        nextCfg = discordGuildStore.updateGuildConfig(guildId, {
          knowledgeFaq: { ...cfg.knowledgeFaq, enabled: !cfg.knowledgeFaq.enabled }
        });
      } else if (cid === 'alpha_cfg_toggle_faq_autoreply') {
        page = 4;
        nextCfg = discordGuildStore.updateGuildConfig(guildId, {
          knowledgeFaq: {
            ...cfg.knowledgeFaq,
            autoReplyInChat: !(cfg.knowledgeFaq.autoReplyInChat !== false)
          }
        });
      } else if (cid === 'alpha_cfg_tr_es_chs') {
        page = 5;
        nextCfg = discordGuildStore.updateGuildConfig(guildId, {
          autoTranslate: {
            ...applyAutoTranslateChannelAssignment(cfg.autoTranslate, 'spanish', vals),
            ...(vals.length > 0 ? { enabled: true } : {})
          }
        });
      } else if (cid === 'alpha_cfg_tr_en_chs') {
        page = 5;
        nextCfg = discordGuildStore.updateGuildConfig(guildId, {
          autoTranslate: {
            ...applyAutoTranslateChannelAssignment(cfg.autoTranslate, 'english', vals),
            ...(vals.length > 0 ? { enabled: true } : {})
          }
        });
      } else if (cid === 'alpha_cfg_tr_bi_chs') {
        page = 5;
        nextCfg = discordGuildStore.updateGuildConfig(guildId, {
          autoTranslate: {
            ...applyAutoTranslateChannelAssignment(cfg.autoTranslate, 'bilingual', vals),
            ...(vals.length > 0 ? { enabled: true } : {})
          }
        });
      } else if (cid === 'alpha_cfg_toggle_tr') {
        page = 5;
        nextCfg = discordGuildStore.updateGuildConfig(guildId, {
          autoTranslate: { ...cfg.autoTranslate, enabled: !cfg.autoTranslate.enabled }
        });
      } else if (cid === 'alpha_cfg_toggle_tr_short') {
        page = 5;
        nextCfg = discordGuildStore.updateGuildConfig(guildId, {
          autoTranslate: {
            ...cfg.autoTranslate,
            ignoreShortMessages: !cfg.autoTranslate.ignoreShortMessages
          }
        });
      } else if (cid === 'alpha_cfg_toggle_tr_embed') {
        page = 5;
        nextCfg = discordGuildStore.updateGuildConfig(guildId, {
          autoTranslate: { ...cfg.autoTranslate, replyAsEmbed: !cfg.autoTranslate.replyAsEmbed }
        });
      } else if (cid === 'alpha_cfg_tr_clear') {
        page = 5;
        nextCfg = discordGuildStore.updateGuildConfig(guildId, {
          autoTranslate: {
            ...cfg.autoTranslate,
            spanishChannelIds: [],
            englishChannelIds: [],
            bilingualChannelIds: []
          }
        });
      } else if (cid === 'alpha_cfg_changelog_ch') {
        page = 6;
        const ch = vals[0] || '';
        nextCfg = discordGuildStore.updateGuildConfig(guildId, {
          changelog: {
            ...cfg.changelog,
            channelId: ch || undefined,
            ...(ch ? { enabled: true } : {})
          }
        });
      } else if (cid === 'alpha_cfg_changelog_role') {
        page = 6;
        nextCfg = discordGuildStore.updateGuildConfig(guildId, {
          changelog: { ...cfg.changelog, mentionRoleId: vals[0] || undefined }
        });
      } else if (cid === 'alpha_cfg_toggle_changelog') {
        page = 6;
        nextCfg = discordGuildStore.updateGuildConfig(guildId, {
          changelog: { ...cfg.changelog, enabled: !cfg.changelog?.enabled }
        });
      } else if (cid === 'alpha_cfg_clear_changelog_role') {
        page = 6;
        nextCfg = discordGuildStore.updateGuildConfig(guildId, {
          changelog: { ...cfg.changelog, mentionRoleId: undefined }
        });
      } else if (cid === 'alpha_cfg_page_6') {
        page = 6;
      } else if (cid === 'alpha_cfg_page_5') {
        page = 5;
      } else if (cid === 'alpha_cfg_page_4') {
        page = 4;
      } else if (cid === 'alpha_cfg_page_3') {
        page = 3;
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

    // Type 5 = Modal Submit
    if (interactionType === 5) {
      const modalData = (data.data || {}) as { custom_id?: string };
      const modalId = String(modalData.custom_id || '');
      const fields = this.parseModalFields(data);

      if (modalId.startsWith('alpha_board_modal:')) {
        const kind = modalId.slice('alpha_board_modal:'.length) === 'trade' ? 'trade' : 'lfg';
        const fieldLabels =
          kind === 'trade'
            ? ['Ofrece', 'Busca a cambio', 'Mapa / Horario', 'Notas']
            : ['Modalidad / Rol', 'Mapa / Plataforma e Idioma', 'Horario y Experiencia', 'Detalles'];
        const boardFields = [
          { name: fieldLabels[0], value: fields.get('field_1') || '' },
          { name: fieldLabels[1], value: fields.get('field_2') || '' },
          { name: fieldLabels[2], value: fields.get('field_3') || '' },
          ...(fields.get('field_4') ? [{ name: fieldLabels[3], value: fields.get('field_4')! }] : [])
        ];
        const post = await publishStructuredBoardPost({
          token: this.token,
          guildId,
          fallbackChannelId: channelId,
          kind,
          authorId: userId,
          authorName: username,
          fields: boardFields,
          fetchOverride: this.customFetch || undefined
        });
        await this.replyEphemeral(
          interactionId,
          interactionToken,
          `📌 Anuncio publicado correctamente en <#${post.channelId}> (ID \`${post.id}\`).`
        );
        return;
      }

      if (modalId.startsWith('alpha_ticket_modal:')) {
        const categoryId = modalId.slice('alpha_ticket_modal:'.length) || 'soporte';
        const subject = fields.get('ticket_subject') || 'Consulta';
        const details = fields.get('ticket_details') || 'Sin descripción';
        await DiscordExecutor.respondInteraction(
          interactionId,
          interactionToken,
          { type: 5, data: { flags: 64 } },
          this.customFetch || undefined
        );
        try {
          const created = await createPrivateTicketChannel({
            token: this.token,
            botId: this.status.botId,
            guildId,
            userId,
            username,
            categoryId,
            subject,
            details,
            fetchOverride: this.customFetch || undefined
          });
          await DiscordExecutor.editOriginalInteractionResponse(
            this.status.botId || String(data.application_id || ''),
            interactionToken,
            { content: `✅ Tu ticket **#${String(created.ticketNumber).padStart(4, '0')}** ha sido abierto en <#${created.channelId}>.` },
            this.customFetch || undefined
          );
        } catch (err: unknown) {
          await DiscordExecutor.editOriginalInteractionResponse(
            this.status.botId || String(data.application_id || ''),
            interactionToken,
            { content: `⚠️ No se pudo abrir el ticket: ${err instanceof Error ? err.message : 'Error'}` },
            this.customFetch || undefined
          );
        }
        return;
      }

      if (modalId.startsWith('alpha_vc_rename_modal:')) {
        const targetCh = modalId.slice('alpha_vc_rename_modal:'.length) || channelId;
        const activeMeta = cfg.tempVoice?.activeChannels?.[targetCh];
        if (!isAuthorizedAdmin && activeMeta?.ownerId !== userId) {
          await this.replyEphemeral(interactionId, interactionToken, '🔒 No autorizado.');
          return;
        }
        const nextName = (fields.get('vc_name') || '').slice(0, 95);
        if (nextName) {
          await DiscordExecutor.apiRequest(
            this.token,
            `/channels/${targetCh}`,
            { method: 'PATCH', body: { name: nextName } },
            this.customFetch || undefined
          );
        }
        await this.replyEphemeral(interactionId, interactionToken, `✏️ Sala renombrada a **${nextName}**.`);
        return;
      }

      if (modalId.startsWith('alpha_vc_limit_modal:')) {
        const targetCh = modalId.slice('alpha_vc_limit_modal:'.length) || channelId;
        const activeMeta = cfg.tempVoice?.activeChannels?.[targetCh];
        if (!isAuthorizedAdmin && activeMeta?.ownerId !== userId) {
          await this.replyEphemeral(interactionId, interactionToken, '🔒 No autorizado.');
          return;
        }
        const parsedLimit = Math.min(Math.max(Math.floor(Number(fields.get('vc_limit') || 0)), 0), 99);
        await DiscordExecutor.apiRequest(
          this.token,
          `/channels/${targetCh}`,
          { method: 'PATCH', body: { user_limit: parsedLimit } },
          this.customFetch || undefined
        );
        await this.replyEphemeral(
          interactionId,
          interactionToken,
          parsedLimit === 0 ? '👥 Límite de usuarios eliminado.' : `👥 Límite fijado en **${parsedLimit}** usuarios.`
        );
        return;
      }

      if (modalId === 'alpha_tribe_modal_register') {
        const tribeName = (fields.get('tribe_name') || '').trim();
        const membersRaw = (fields.get('tribe_members') || '').trim();
        const colorRaw = (fields.get('tribe_color') || '').trim();
        await DiscordExecutor.respondInteraction(
          interactionId,
          interactionToken,
          { type: 5, data: { flags: 64 } },
          this.customFetch || undefined
        );
        try {
          const tr = await createGuildTribe({
            token: this.token,
            guildId,
            botId: this.status.botId,
            founderUserId: userId,
            name: tribeName,
            colorHex: colorRaw || undefined,
            memberList: membersRaw || undefined,
            isAuthorizedAdmin,
            fetchOverride: this.customFetch || undefined
          });
          const warnings: string[] = [];
          if (tr.unresolvedMembers.length > 0) {
            warnings.push(`⚠️ No encontrados: ${tr.unresolvedMembers.join(', ')}`);
          }
          if (tr.failedAssignments.length > 0) {
            warnings.push(
              `⚠️ Error asignando rol a ${tr.failedAssignments.map((f) => `<@${f.userId}>`).join(', ')}`
            );
          }
          await DiscordExecutor.editOriginalInteractionResponse(
            this.status.botId || String(data.application_id || ''),
            interactionToken,
            {
              content:
                `🛡️ Tribu **${tr.name}** registrada con rol estético ${
                  tr.roleId ? `<@&${tr.roleId}>` : ''
                } (abajo en la jerarquía, pos. **${tr.rolePosition}**)\n👥 Asignado a: ${tr.memberIds
                  .map((m) => `<@${m}>`)
                  .join(', ')}` + (warnings.length ? `\n${warnings.join('\n')}` : '')
            },
            this.customFetch || undefined
          );
        } catch (err: unknown) {
          await DiscordExecutor.editOriginalInteractionResponse(
            this.status.botId || String(data.application_id || ''),
            interactionToken,
            { content: `⚠️ No se pudo registrar la tribu: ${err instanceof Error ? err.message : 'Error'}` },
            this.customFetch || undefined
          );
        }
        return;
      }

      if (modalId === 'alpha_tribe_modal_assign') {
        const tribeName = (fields.get('tribe_name') || '').trim();
        const membersRaw = (fields.get('tribe_members') || '').trim();
        const colorRaw = (fields.get('tribe_color') || '').trim();
        await DiscordExecutor.respondInteraction(
          interactionId,
          interactionToken,
          { type: 5, data: { flags: 64 } },
          this.customFetch || undefined
        );
        try {
          const res = await assignMembersToTribe({
            token: this.token,
            guildId,
            botId: this.status.botId,
            actorUserId: userId,
            tribeName,
            memberList: membersRaw,
            createIfMissing: isAuthorizedAdmin,
            colorHex: colorRaw || undefined,
            isAuthorizedAdmin,
            fetchOverride: this.customFetch || undefined
          });
          await refreshGuildTribePanel(this.token, guildId, this.customFetch || undefined);
          await DiscordExecutor.editOriginalInteractionResponse(
            this.status.botId || String(data.application_id || ''),
            interactionToken,
            {
              content:
                `✅ Rol ${res.tribe.roleId ? `<@&${res.tribe.roleId}>` : `**${res.tribe.name}**`} asignado a: ${res.assignedUserIds
                  .map((m) => `<@${m}>`)
                  .join(', ')}.` +
                (res.unresolvedMembers.length ? `\n⚠️ No encontrados: ${res.unresolvedMembers.join(', ')}` : '')
            },
            this.customFetch || undefined
          );
        } catch (err: unknown) {
          await DiscordExecutor.editOriginalInteractionResponse(
            this.status.botId || String(data.application_id || ''),
            interactionToken,
            { content: `⚠️ No se pudo asignar el rol: ${err instanceof Error ? err.message : 'Error'}` },
            this.customFetch || undefined
          );
        }
        return;
      }

      if (modalId.startsWith('alpha_tribe_modal_color:')) {
        const tribeId = modalId.slice('alpha_tribe_modal_color:'.length);
        const colorHex = (fields.get('tribe_color') || '').trim();
        await DiscordExecutor.respondInteraction(
          interactionId,
          interactionToken,
          { type: 5, data: { flags: 64 } },
          this.customFetch || undefined
        );
        try {
          const res = await updateGuildTribeColor({
            token: this.token,
            guildId,
            actorUserId: userId,
            tribeId,
            colorHex,
            isAuthorizedAdmin,
            fetchOverride: this.customFetch || undefined
          });
          await DiscordExecutor.editOriginalInteractionResponse(
            this.status.botId || String(data.application_id || ''),
            interactionToken,
            { content: `🎨 Color de **${res.tribe.name}** actualizado a \`${res.colorHex}\`.` },
            this.customFetch || undefined
          );
        } catch (err: unknown) {
          await DiscordExecutor.editOriginalInteractionResponse(
            this.status.botId || String(data.application_id || ''),
            interactionToken,
            { content: `⚠️ ${err instanceof Error ? err.message : 'No se pudo cambiar el color.'}` },
            this.customFetch || undefined
          );
        }
        return;
      }

      if (!isAuthorizedAdmin) {
        await this.replyEphemeral(interactionId, interactionToken, '🔒 No autorizado.');
        return;
      }

      if (modalId === 'alpha_cfg_texts_modal') {
        discordGuildStore.updateGuildConfig(guildId, {
          ...(fields.get('welcome_title') ? { welcomeTitle: fields.get('welcome_title') } : {}),
          ...(fields.get('welcome_message') ? { welcomeMessage: fields.get('welcome_message') } : {}),
          ...(fields.get('goodbye_title') ? { goodbyeTitle: fields.get('goodbye_title') } : {}),
          ...(fields.get('goodbye_message') ? { goodbyeMessage: fields.get('goodbye_message') } : {})
        });
        await this.replyEphemeral(
          interactionId,
          interactionToken,
          '✅ Textos de bienvenida y salida actualizados correctamente.'
        );
        return;
      }

      if (modalId === 'alpha_automod_words_modal') {
        const wordsRaw = fields.get('blocked_words') || '';
        const blockedWords = wordsRaw
          .split(',')
          .map((w) => w.trim().toLowerCase())
          .filter(Boolean);
        const timeoutMinutes = Math.min(
          Math.max(Math.floor(Number(fields.get('timeout_minutes') || 10)), 0),
          1440
        );
        discordGuildStore.updateGuildConfig(guildId, {
          autoMod: {
            ...cfg.autoMod,
            blockedWords,
            timeoutMinutes
          }
        });
        await this.replyEphemeral(
          interactionId,
          interactionToken,
          `🛡️ Auto-Mod actualizado: **${blockedWords.length}** palabras bloqueadas · Timeout automático **${timeoutMinutes} min**.`
        );
        return;
      }

      if (modalId === 'alpha_streams_twitch_modal') {
        const clientId = fields.get('twitch_client_id') || '';
        const clientSecret = fields.get('twitch_client_secret') || '';
        discordGuildStore.updateGuildConfig(guildId, {
          streams: {
            ...cfg.streams,
            twitchClientId: clientId,
            twitchClientSecret: clientSecret
          }
        });
        await this.replyEphemeral(
          interactionId,
          interactionToken,
          '🔑 Credenciales de Twitch guardadas de forma privada. Ya puedes comprobar/vigilar directos de Twitch desde Discord.'
        );
        return;
      }

      if (modalId === 'alpha_streams_add_modal') {
        const platformRaw = (fields.get('stream_platform') || 'twitch').toLowerCase();
        const platform: DiscordStreamPlatform =
          platformRaw === 'youtube' || platformRaw === 'kick' || platformRaw === 'tiktok'
            ? platformRaw
            : 'twitch';
        const rawHandle = fields.get('stream_handle') || '';
        const handle = normalizeStreamTarget(platform, rawHandle);
        if (!handle) {
          await this.replyEphemeral(interactionId, interactionToken, '⚠️ Indica un usuario o enlace válido.');
          return;
        }
        const targetCh = cfg.streams.defaultChannelId || channelId;
        const customMessage =
          fields.get('stream_message') ||
          '🔴 **{streamer}** está en directo en **{platform}** {mention}\n**{title}**\n{url}';
        const watcherId = `${platform}_${handle}`;
        const nextWatchers = [
          ...cfg.streams.watchers.filter((w) => w.id !== watcherId),
          {
            id: watcherId,
            platform,
            handle,
            displayName: handle,
            channelId: targetCh,
            ...(cfg.streams.defaultMentionRoleId ? { mentionRoleId: cfg.streams.defaultMentionRoleId } : {}),
            customMessage,
            enabled: true,
            isLive: false
          }
        ];
        discordGuildStore.updateGuildConfig(guildId, {
          streams: { ...cfg.streams, enabled: true, watchers: nextWatchers }
        });
        await this.replyEphemeral(
          interactionId,
          interactionToken,
          `📡 Streamer **${platform.toUpperCase()}** \`${handle}\` añadido. Avisos irán a <#${targetCh}>.`
        );
        return;
      }

      if (modalId === 'alpha_faq_add_modal') {
        const topic = fields.get('faq_topic') || '';
        const answer = fields.get('faq_answer') || '';
        if (!topic || !answer) {
          await this.replyEphemeral(interactionId, interactionToken, '⚠️ Rellena tema y respuesta.');
          return;
        }
        const id = `faq_${topic.toLowerCase().replace(/[^a-z0-9]+/g, '_').slice(0, 32)}`;
        const entry = {
          id,
          topic,
          keywords: topic.toLowerCase().split(/\s+/).filter((w) => w.length >= 3),
          answer,
          updatedAt: new Date().toISOString()
        };
        discordGuildStore.updateGuildConfig(guildId, {
          knowledgeFaq: {
            ...cfg.knowledgeFaq,
            enabled: true,
            entries: [...cfg.knowledgeFaq.entries.filter((e) => e.id !== id), entry]
          }
        });
        await this.replyEphemeral(interactionId, interactionToken, `📚 Entrada FAQ guardada: **${topic}**.`);
      }
    }
  }
}

export const discordGatewayBot = new DiscordGatewayBotService();
