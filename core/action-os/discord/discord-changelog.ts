import fs from 'fs';
import path from 'path';
import { DiscordExecutor, DiscordFetchProvider } from '../executors/discord-executor';
import { discordGuildStore, IDiscordGuildConfig } from './discord-guild-store';

export interface IDiscordReleaseChangelogEntry {
  version: string;
  date: string;
  title: string;
  highlights: string[];
}

/**
 * Registro exclusivo de novedades del bot y funciones de Discord por versión de Alpha.
 * Si una versión nueva de Alpha no aparece aquí (porque solo cambió PC/Móvil/Ofimática),
 * no se publicará ningún aviso automático en Discord.
 */
export const DISCORD_RELEASE_NOTES: IDiscordReleaseChangelogEntry[] = [
  {
    version: '0.1.23',
    date: '2026-12-27',
    title: 'Tribus Interactivas v2, Alianzas y Paridad Total Comandos ↔ Chat',
    highlights: [
      '🛡️ **Panel de Tribus Renovado (`/tribu` y Botones):** Nuevo botón **🎛️ Mi Tribu / Miembros** con selector nativo de jugadores Discord para añadir o quitar compañeros al instante respetando el máximo por tribu, **🎨 Color** en modal, **🤝 Alianzas** y **📋 Ver Tribus**. Corregido el límite de 45 caracteres de Discord en todos los modales.',
      '🤝 **Sistema Completo de Alianzas (`/alianza`, Botones y @Alpha):** Propón, acepta, rechaza o rompe alianzas entre tribus registradas con rol estético automático abajo en la jerarquía y límite configurable (`max_alianzas` y canal log opcional).',
      '🗣️ **Paridad Total Comandos `/` ↔ Chat Natural + Acceso Jugadores:** Añadidos `/alianza`, `/automod`, `/voz`, `/bienvenida` y `/ayuda`; lectura habilitada en `/faq listar`, `/encuesta listar`, `/tablon listar` y `/cuentatras listar`; y herramientas seguras para que los jugadores gestionen sus propias tribus, alianzas, tablón y sala de voz desde el chat sin permisos admin.'
    ]
  },
  {
    version: '0.1.19',
    date: '2026-12-26',
    title: 'Panel Interactivo de Tribus con Botones y Registro Directo',
    highlights: [
      '🛡️ **Panel con Botón `Registrar Tribu` (`/tribu accion:enviar_panel` y @Alpha):** Formulario rápido con nombre, jugadores y color por nombre (`verde`, `rojo`, `azul`...) o `#HEX`, asignando el rol estético abajo en la jerarquía al instante.',
      '👥 **Botones `Añadir / Dar Rol a Tribu` y `Ver Tribus`:** Gestión directa desde el propio canal sin depender del chat.',
      '✅ **Creación con 1 solo jugador y búsqueda ampliada:** Corregido el falso bloqueo de límite al crear tribus con un único miembro y ampliado el respaldo de búsqueda de usuarios hasta 500 miembros.'
    ]
  },
  {
    version: '0.1.18',
    date: '2026-12-26',
    title: 'Encuestas Programadas con Roles Temporales, Tribus, Tablón y Cuenta Atrás',
    highlights: [
      '📊 **Encuestas Programadas (`/encuesta` y @Alpha):** Inicio y fin programables, votación con botones en vivo y asignación automática de rol temporal (único o por opción) que se retira solo al terminar.',
      "🛡️ **Tribus con Rol Estético (`/tribu` y @Alpha):** Crea roles meramente estéticos abajo en la cadena de roles (sin canales privados por defecto) y los asigna al instante a las personas listadas.",
      '📌 **Tablón Estructurado (`/tablon`):** Formularios modales rápidos para *Busco Tribu / Reclutar* e *Intercambios*, con botones de interés y cierre.',
      '⏳ **Cuenta Atrás en Vivo (`/cuentatras` y @Alpha):** Reloj visual en tiempo real hasta aperturas/wipes/eventos con aviso y banner automático al llegar a cero.'
    ]
  },
  {
    version: '0.1.15',
    date: '2026-12-25',
    title: 'FAQ Inteligente sin @mención y Canal de Updates Discord',
    highlights: [
      '💬 **Auto-Respuesta FAQ en Chat Abierto:** Alpha detecta preguntas configuradas en la FAQ aunque no la @mencionen (con filtro anti-falsos positivos y cooldown de 20 s).',
      '🔓 **Paso Libre FAQ + Citas sin `@ping`:** Si un jugador normal pregunta una duda de la FAQ mencionando o citando al bot con Chat Público en OFF, recibe la respuesta oficial.',
      '🚀 **Canal de Novedades del Bot (`/changelog` y `/alpha-config` Pág 6):** Publicación automática al actualizar Alpha mostrando solo funciones nuevas de Discord y su versión.'
    ]
  },
  {
    version: '0.1.14',
    date: '2026-12-25',
    title: 'Roles Reales en Vivo (/rol) y Auto-Traductor ES ↔ EN',
    highlights: [
      '🏷️ **Gestión Real de Roles (`/rol` y por chat):** Búsqueda de jugadores y asignación o retirada real de roles mediante Discord API, con log de auditoría y avisos claros de jerarquía.',
      '🌐 **Auto-Traducción ES ↔ EN (`/traductor` y `/alpha-config` Pág 5):** Canales Hispanos, Ingleses y Bilingües que traducen silenciosamente conservando menciones y enlaces.'
    ]
  },
  {
    version: '0.1.13',
    date: '2026-12-24',
    title: 'Motor Visual de Banners Dinosaurios/Primal e Imágenes Adjuntas',
    highlights: [
      '🦖 **Estética Dino/Primal e IA en `/banner`:** Nuevos estilos visuales (`dino_primal`, `sarco_swamp`, `raptor_volcano`, `ziggurat_ruins`), escenas vectoriales y animación GIF a partir de imágenes adjuntas.'
    ]
  }
];

let versionOverrideForTests: string | null = null;
const sessionAnnouncedKeys = new Set<string>();

export function setChangelogVersionForTests(version: string | null): void {
  versionOverrideForTests = version ? normalizeVersionTag(version) : null;
}

export function resetChangelogRuntimeState(): void {
  versionOverrideForTests = null;
  sessionAnnouncedKeys.clear();
}

export function normalizeVersionTag(raw: unknown): string {
  return String(raw ?? '')
    .trim()
    .replace(/^v/i, '');
}

/**
 * Resuelve la versión instalada de Alpha leyendo package.json sin acoplarse a una ruta rígida.
 */
export function resolveCurrentAlphaVersion(): string {
  if (versionOverrideForTests) {
    return versionOverrideForTests;
  }

  const candidatePaths = [
    path.resolve(__dirname, '../../../package.json'),
    path.resolve(process.cwd(), 'package.json')
  ];

  for (const pkgPath of candidatePaths) {
    try {
      if (!fs.existsSync(pkgPath)) continue;
      const raw = fs.readFileSync(pkgPath, 'utf8');
      const parsed = JSON.parse(raw) as { version?: string };
      const ver = normalizeVersionTag(parsed?.version);
      if (ver) return ver;
    } catch {
      // Probar siguiente ruta
    }
  }

  return DISCORD_RELEASE_NOTES[0]?.version || '0.1.15';
}

export function getDiscordChangelogForVersion(version: string): IDiscordReleaseChangelogEntry | null {
  const target = normalizeVersionTag(version);
  if (!target) return null;
  return (
    DISCORD_RELEASE_NOTES.find((entry) => normalizeVersionTag(entry.version) === target) || null
  );
}

export function getLatestDiscordChangelogEntry(): IDiscordReleaseChangelogEntry {
  return DISCORD_RELEASE_NOTES[0];
}

export function buildDiscordChangelogEmbedPayload(
  entry: IDiscordReleaseChangelogEntry,
  guildName: string,
  mentionRoleId?: string
): Record<string, unknown> {
  let content: string | undefined;
  let allowedMentions: Record<string, unknown> = { parse: [] };

  const cleanRole = String(mentionRoleId || '').trim();
  if (cleanRole === 'everyone') {
    content = '@everyone';
    allowedMentions = { parse: ['everyone'] };
  } else if (cleanRole === 'here') {
    content = '@here';
    allowedMentions = { parse: ['everyone'] };
  } else if (/^\d{15,22}$/.test(cleanRole)) {
    content = `<@&${cleanRole}>`;
    allowedMentions = { roles: [cleanRole] };
  }

  return {
    ...(content ? { content } : {}),
    allowed_mentions: allowedMentions,
    embeds: [
      {
        title: `🚀 Nueva Actualización de Alpha Bot · v${entry.version}`,
        description:
          `**${entry.title}**\n\n` +
          entry.highlights.map((h) => `• ${h}`).join('\n').slice(0, 3500),
        color: 0x6366f1,
        fields: [
          { name: '📦 Versión de Alpha', value: `\`v${entry.version}\``, inline: true },
          { name: '📅 Fecha', value: entry.date, inline: true }
        ],
        footer: {
          text: `Alpha Updates (Solo funciones de Discord) · ${guildName || 'Servidor'}`.slice(0, 180)
        },
        timestamp: new Date().toISOString()
      }
    ]
  };
}

export interface IAnnounceChangelogResult {
  announced: boolean;
  reason: string;
  version?: string;
  channelId?: string;
}

/**
 * Envía automáticamente al canal configurado las novedades exclusivas de Discord cuando cambia la versión de Alpha.
 */
export async function maybeAnnounceDiscordChangelogForGuild(params: {
  token: string;
  guildId: string;
  guildName: string;
  guildConfig?: IDiscordGuildConfig;
  forcePreview?: boolean;
  fetchOverride?: DiscordFetchProvider;
}): Promise<IAnnounceChangelogResult> {
  const cfg = params.guildConfig || discordGuildStore.getGuildConfig(params.guildId, params.guildName);
  const changelogCfg = cfg.changelog;
  const cleanChannelId = String(changelogCfg?.channelId || '').trim();

  if (!cleanChannelId || !/^\d{15,22}$/.test(cleanChannelId)) {
    return { announced: false, reason: 'no_channel_configured' };
  }

  if (!params.forcePreview && !changelogCfg?.enabled) {
    return { announced: false, reason: 'disabled' };
  }

  const currentVersion = resolveCurrentAlphaVersion();
  const entry = params.forcePreview
    ? getDiscordChangelogForVersion(currentVersion) || getLatestDiscordChangelogEntry()
    : getDiscordChangelogForVersion(currentVersion);

  if (!entry) {
    return { announced: false, reason: 'no_discord_changes_in_version', version: currentVersion };
  }

  const sessionKey = `${params.guildId}:${entry.version}`;
  if (!params.forcePreview) {
    if (normalizeVersionTag(changelogCfg?.lastAnnouncedVersion) === entry.version) {
      return { announced: false, reason: 'already_announced', version: entry.version };
    }
    if (sessionAnnouncedKeys.has(sessionKey)) {
      return { announced: false, reason: 'already_announced_session', version: entry.version };
    }
  }

  const payload = buildDiscordChangelogEmbedPayload(
    entry,
    params.guildName || cfg.guildName || 'Servidor',
    changelogCfg?.mentionRoleId
  );

  await DiscordExecutor.apiRequest(
    params.token,
    `/channels/${cleanChannelId}/messages`,
    {
      method: 'POST',
      body: payload
    },
    params.fetchOverride
  );

  if (!params.forcePreview) {
    sessionAnnouncedKeys.add(sessionKey);
    discordGuildStore.updateGuildConfig(params.guildId, {
      changelog: {
        ...changelogCfg,
        lastAnnouncedVersion: entry.version
      }
    });
  }

  return {
    announced: true,
    reason: params.forcePreview ? 'preview_sent' : 'announced_new_version',
    version: entry.version,
    channelId: cleanChannelId
  };
}
