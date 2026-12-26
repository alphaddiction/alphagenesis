import { serviceRegistry } from '../../genesis-core/service-registry';
import { DiscordExecutor, DiscordFetchProvider } from '../executors/discord-executor';
import { IDiscordAutoTranslateSettings, IDiscordGuildConfig } from './discord-guild-store';

export type DiscordTranslateChannelMode = 'spanish' | 'english' | 'bilingual';
export type DiscordDetectedLanguage = 'es' | 'en' | 'other' | 'neutral';

export interface IDiscordTranslationResult {
  translatedText: string;
  targetLang: 'es' | 'en';
  detectedLang?: 'es' | 'en' | 'other';
  sameLanguage?: boolean;
}

export type DiscordTranslatorProvider = (input: {
  text: string;
  targetLang: 'es' | 'en' | 'auto';
  sourceHint?: 'es' | 'en' | 'auto';
}) => Promise<IDiscordTranslationResult | null>;

let customTranslatorForTests: DiscordTranslatorProvider | null = null;
const recentlyTranslatedMessageIds = new Set<string>();
const MAX_TRANSLATION_CACHE = 400;

export function setDiscordTranslatorForTests(fn: DiscordTranslatorProvider | null): void {
  customTranslatorForTests = fn;
}

export function resetTranslatorRuntimeState(): void {
  recentlyTranslatedMessageIds.clear();
  customTranslatorForTests = null;
}

const NEUTRAL_SHORT_TOKENS = new Set<string>([
  'ok',
  'okay',
  'okey',
  'kk',
  'k',
  'gg',
  'ggwp',
  'wp',
  'gl',
  'hf',
  'glhf',
  'lol',
  'lmao',
  'lmfao',
  'rofl',
  'xd',
  'xdd',
  'xddd',
  'thx',
  'ty',
  'tyvm',
  'np',
  'yw',
  'omg',
  'wtf',
  'idk',
  'idc',
  'imo',
  'imho',
  'brb',
  'afk',
  'gtg',
  'g2g',
  'rip',
  'ez',
  'ff',
  'mb',
  'sry',
  'plz',
  'pls',
  'op',
  'lag',
  'ping',
  'fps',
  'hp',
  'xp',
  'lvl',
  'bro',
  'bruh',
  'f',
  'w',
  'l',
  'no',
  'si',
  'sí',
  'ya',
  'va',
  'jaja',
  'jajaja',
  'jajajaja',
  'haha',
  'hahaha',
  'hehe',
  'uwu',
  'owo',
  'nice',
  'pro',
  'noob',
  'bot',
  'afk'
]);

const SPANISH_MARKER_WORDS = new Set<string>([
  'que',
  'qué',
  'como',
  'cómo',
  'para',
  'por',
  'con',
  'una',
  'uno',
  'unos',
  'unas',
  'los',
  'las',
  'del',
  'pero',
  'porque',
  'estoy',
  'esta',
  'está',
  'estan',
  'están',
  'hola',
  'buenas',
  'buenos',
  'dias',
  'días',
  'tardes',
  'noches',
  'gracias',
  'alguien',
  'puedo',
  'puede',
  'pueden',
  'quien',
  'quién',
  'donde',
  'dónde',
  'cuando',
  'cuándo',
  'necesito',
  'quiero',
  'ayuda',
  'servidor',
  'jugador',
  'jugadores',
  'canal',
  'canales',
  'jefe',
  'ahora',
  'mañana',
  'hoy',
  'ayer',
  'tengo',
  'tiene',
  'tienen',
  'vamos',
  'somos',
  'aqui',
  'aquí',
  'tambien',
  'también',
  'otro',
  'otra',
  'todos',
  'todas',
  'nada',
  'algo',
  'siempre',
  'nunca',
  'antes',
  'despues',
  'después',
  'entre',
  'sobre',
  'bueno',
  'malo',
  'eso',
  'esto',
  'muy',
  'mas',
  'más',
  'menos',
  'hay',
  'jugar',
  'entrar',
  'salir',
  'decir',
  'porfa',
  'favor',
  'chicos',
  'gente',
  'amigo',
  'amigos',
  'tribus',
  'tribu',
  'alguno',
  'alguna',
  'ninguno'
]);

const ENGLISH_MARKER_WORDS = new Set<string>([
  'the',
  'and',
  'for',
  'are',
  'with',
  'this',
  'that',
  'from',
  'have',
  'has',
  'had',
  'was',
  'were',
  'will',
  'would',
  'could',
  'should',
  'can',
  'hello',
  'hey',
  'thanks',
  'thank',
  'please',
  'someone',
  'anyone',
  'everyone',
  'where',
  'when',
  'what',
  'which',
  'who',
  'why',
  'how',
  'need',
  'want',
  'help',
  'server',
  'player',
  'players',
  'channel',
  'channels',
  'today',
  'tomorrow',
  'yesterday',
  'now',
  'here',
  'there',
  'also',
  'only',
  'very',
  'more',
  'less',
  'always',
  'never',
  'before',
  'after',
  'between',
  'about',
  'just',
  'good',
  'great',
  'awesome',
  'play',
  'playing',
  'join',
  'give',
  'make',
  'know',
  'think',
  'take',
  'come',
  'look',
  'work',
  'your',
  'our',
  'their',
  'his',
  'her',
  'its',
  'into',
  'you',
  'guys',
  'morning',
  'night',
  'evening',
  'does',
  'did',
  'doing',
  'been',
  'being'
]);

const ENGLISH_CONTRACTION_RE =
  /\b(?:i'm|you're|we're|they're|it's|that's|there's|what's|who's|can't|won't|don't|doesn't|didn't|isn't|aren't|wasn't|weren't|haven't|hasn't|wouldn't|couldn't|shouldn't|i've|you've|we've|they've|i'll|you'll|we'll|he's|she's)\b/i;

/**
 * Resuelve el modo de auto-traducción asignado a un canal concreto del servidor.
 */
export function resolveChannelTranslateMode(
  cfg: IDiscordGuildConfig,
  channelId: string
): DiscordTranslateChannelMode | null {
  const settings = cfg.autoTranslate;
  if (!settings || !settings.enabled) return null;
  const cleanId = String(channelId || '').trim();
  if (!cleanId) return null;

  if (Array.isArray(settings.bilingualChannelIds) && settings.bilingualChannelIds.includes(cleanId)) {
    return 'bilingual';
  }
  if (Array.isArray(settings.spanishChannelIds) && settings.spanishChannelIds.includes(cleanId)) {
    return 'spanish';
  }
  if (Array.isArray(settings.englishChannelIds) && settings.englishChannelIds.includes(cleanId)) {
    return 'english';
  }
  return null;
}

/**
 * Aplica actualización exclusiva de un grupo de canales (ES, EN o Bilingüe) evitando duplicados entre modos.
 */
export function applyAutoTranslateChannelAssignment(
  current: IDiscordAutoTranslateSettings,
  bucket: 'spanish' | 'english' | 'bilingual',
  channelIds: string[]
): IDiscordAutoTranslateSettings {
  const cleanIds = Array.from(new Set(channelIds.map((c) => String(c).trim()).filter(Boolean)));
  const selectedSet = new Set(cleanIds);
  const filterOut = (list: string[]) => (list || []).filter((id) => !selectedSet.has(id));

  if (bucket === 'spanish') {
    return {
      ...current,
      spanishChannelIds: cleanIds,
      englishChannelIds: filterOut(current.englishChannelIds),
      bilingualChannelIds: filterOut(current.bilingualChannelIds)
    };
  }
  if (bucket === 'english') {
    return {
      ...current,
      englishChannelIds: cleanIds,
      spanishChannelIds: filterOut(current.spanishChannelIds),
      bilingualChannelIds: filterOut(current.bilingualChannelIds)
    };
  }
  return {
    ...current,
    bilingualChannelIds: cleanIds,
    spanishChannelIds: filterOut(current.spanishChannelIds),
    englishChannelIds: filterOut(current.englishChannelIds)
  };
}

/**
 * Analiza si un mensaje debe saltarse (comandos, links sueltos, emojis o muletillas neutras).
 */
export function evaluateTranslatableText(
  rawText: string,
  ignoreShortMessages = true
): { skip: boolean; reason?: string; strippedText: string } {
  const raw = String(rawText || '').trim();
  if (!raw) {
    return { skip: true, reason: 'empty', strippedText: '' };
  }
  if (/^(?:!|\/alpha\b|\/rol\b|\/traductor\b)/i.test(raw)) {
    return { skip: true, reason: 'command', strippedText: '' };
  }

  // Elimina URLs, menciones Discord y emojis custom para evaluar solo lenguaje humano
  const withoutTokens = raw
    .replace(/https?:\/\/[^\s]+/gi, ' ')
    .replace(/<[@#][!&]?\d{15,22}>/g, ' ')
    .replace(/<a?:[a-zA-Z0-9_]{1,64}:\d{15,22}>/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();

  if (!withoutTokens) {
    return { skip: true, reason: 'tokens_only', strippedText: '' };
  }

  // Elimina puntuación, números y emojis Unicode básicos para ver si quedan letras reales
  const lettersOnly = withoutTokens.replace(/[^a-zA-ZÀ-ÿñÑüÜ\u0400-\u04FF]/g, '');
  if (lettersOnly.length < 2) {
    return { skip: true, reason: 'no_letters', strippedText: withoutTokens };
  }

  if (ignoreShortMessages) {
    const normalizedWords = withoutTokens
      .toLowerCase()
      .replace(/[.,!?¡¿"'`~*_()[\]{}:;]/g, ' ')
      .split(/\s+/)
      .filter(Boolean);

    if (normalizedWords.length === 1) {
      const single = normalizedWords[0];
      if (NEUTRAL_SHORT_TOKENS.has(single) || single.length <= 2) {
        return { skip: true, reason: 'neutral_short_token', strippedText: withoutTokens };
      }
    } else if (
      normalizedWords.length > 0 &&
      normalizedWords.length <= 3 &&
      normalizedWords.every((w) => NEUTRAL_SHORT_TOKENS.has(w))
    ) {
      return { skip: true, reason: 'neutral_short_phrase', strippedText: withoutTokens };
    }
  }

  return { skip: false, strippedText: withoutTokens };
}

/**
 * Clasificación heurística rápida para evitar llamadas innecesarias a la IA cuando el idioma coincide con el canal.
 */
export function classifyMessageLanguageHeuristic(cleanText: string): {
  detected: DiscordDetectedLanguage;
  esScore: number;
  enScore: number;
} {
  const text = String(cleanText || '').trim();
  if (!text) return { detected: 'neutral', esScore: 0, enScore: 0 };

  let esScore = 0;
  let enScore = 0;

  if (/[¿¡áéíóúüñÁÉÍÓÚÜÑ]/.test(text)) {
    esScore += 2;
  }
  if (ENGLISH_CONTRACTION_RE.test(text)) {
    enScore += 2;
  }

  const words = text
    .toLowerCase()
    .replace(/[.,!?¡¿"'`~*_()[\]{}:;<>]/g, ' ')
    .split(/\s+/)
    .filter(Boolean);

  for (const w of words) {
    if (SPANISH_MARKER_WORDS.has(w)) esScore += 1;
    if (ENGLISH_MARKER_WORDS.has(w)) enScore += 1;
  }

  if (esScore >= 2 && enScore === 0) {
    return { detected: 'es', esScore, enScore };
  }
  if (enScore >= 2 && esScore === 0) {
    return { detected: 'en', esScore, enScore };
  }
  if (esScore >= 3 && esScore >= enScore * 2) {
    return { detected: 'es', esScore, enScore };
  }
  if (enScore >= 3 && enScore >= esScore * 2) {
    return { detected: 'en', esScore, enScore };
  }
  return { detected: 'other', esScore, enScore };
}

interface ProtectedTokensResult {
  maskedText: string;
  restore: (translated: string) => string;
}

function protectDiscordTokens(raw: string): ProtectedTokensResult {
  const tokens: string[] = [];
  const maskToken = (match: string): string => {
    const idx = tokens.length;
    tokens.push(match);
    return `[[ALPHA_TOK_${idx}]]`;
  };

  const maskedText = raw
    .replace(/```[\s\S]*?```/g, maskToken)
    .replace(/<a?:[a-zA-Z0-9_]{1,64}:\d{15,22}>/g, maskToken)
    .replace(/<[@#][!&]?\d{15,22}>/g, maskToken)
    .replace(/https?:\/\/[^\s]+/gi, maskToken);

  const restore = (translated: string): string => {
    let out = String(translated || '');
    for (let i = 0; i < tokens.length; i++) {
      out = out.replaceAll(`[[ALPHA_TOK_${i}]]`, tokens[i]);
    }
    return out
      .replace(/@everyone/gi, '@\u200beveryone')
      .replace(/@here/gi, '@\u200bhere')
      .trim();
  };

  return { maskedText, restore };
}

function parseTranslationJsonResponse(raw: string): {
  sameLanguage?: boolean;
  detectedLang?: 'es' | 'en' | 'other';
  targetLang?: 'es' | 'en';
  translatedText?: string;
} | null {
  const cleaned = String(raw || '')
    .trim()
    .replace(/^```json\s*/i, '')
    .replace(/^```\s*/i, '')
    .replace(/```$/i, '')
    .trim();
  if (!cleaned) return null;

  try {
    const jsonMatch = /\{[\s\S]*\}/.exec(cleaned);
    const parsed = JSON.parse(jsonMatch ? jsonMatch[0] : cleaned) as Record<string, unknown>;
    const sameLanguage = Boolean(parsed.sameLanguage);
    const rawDetected = String(parsed.detectedLang || parsed.detected || '').toLowerCase();
    const detectedLang: 'es' | 'en' | 'other' | undefined =
      rawDetected === 'es' || rawDetected === 'en' ? rawDetected : rawDetected ? 'other' : undefined;
    const rawTarget = String(parsed.targetLang || parsed.target || '').toLowerCase();
    const targetLang: 'es' | 'en' | undefined =
      rawTarget === 'es' || rawTarget === 'en' ? rawTarget : undefined;
    const translatedText =
      typeof parsed.translation === 'string'
        ? parsed.translation
        : typeof parsed.translatedText === 'string'
          ? parsed.translatedText
          : undefined;
    return { sameLanguage, detectedLang, targetLang, translatedText };
  } catch {
    return null;
  }
}

async function runDefaultAiTranslation(input: {
  text: string;
  targetLang: 'es' | 'en' | 'auto';
  sourceHint?: 'es' | 'en' | 'auto';
}): Promise<IDiscordTranslationResult | null> {
  if (customTranslatorForTests) {
    return await customTranslatorForTests(input);
  }

  const provService = serviceRegistry.has('ai:provider:google')
    ? serviceRegistry.get<any>('ai:provider:google')
    : null;
  if (!provService || typeof provService.generateChatResponse !== 'function') {
    return null;
  }

  const cfgMgr = serviceRegistry.has('core:config-manager')
    ? serviceRegistry.get<any>('core:config-manager')
    : null;
  const model = String(cfgMgr?.get?.('aiModel') || 'gemini-2.5-flash');

  const instruction =
    input.targetLang === 'auto'
      ? 'Eres un traductor instantáneo para un chat bilingüe Español <-> Inglés.\n' +
        'Detecta si el mensaje está principalmente en español ("es") o en inglés ("en"). Si está en español, tradúcelo al inglés natural ("targetLang":"en"). Si está en inglés u otro idioma, tradúcelo al español natural ("targetLang":"es").\n' +
        'Si es ambiguo o intraducible (solo nombres propios o jerga neutra), responde {"sameLanguage":true}.\n' +
        'Mantén intactos los marcadores [[ALPHA_TOK_n]] y el tono informal/gaming del usuario.\n' +
        'Responde ÚNICAMENTE JSON válido: {"sameLanguage":false,"detectedLang":"es|en|other","targetLang":"es|en","translation":"..."}'
      : `Eres un traductor instantáneo para Discord.\n` +
        `Idioma destino del canal: ${input.targetLang === 'es' ? 'ESPAÑOL ("es")' : 'INGLÉS ("en")'}.\n` +
        `Si el mensaje YA está escrito principalmente en ${input.targetLang === 'es' ? 'español' : 'inglés'} o son solo nombres propios sin nada que traducir, responde ÚNICAMENTE JSON: {"sameLanguage":true,"detectedLang":"${input.targetLang}"}.\n` +
        `En caso contrario, tradúcelo de forma natural y fiel al ${input.targetLang === 'es' ? 'español' : 'inglés'} conservando intactos los marcadores [[ALPHA_TOK_n]] y la intención.\n` +
        `Responde ÚNICAMENTE JSON válido: {"sameLanguage":false,"detectedLang":"es|en|other","targetLang":"${input.targetLang}","translation":"..."}`;

  try {
    const { executeResilientChatResponse } = require('../../ai-provider-os');
    const res = await executeResilientChatResponse(
      [
        { role: 'system', content: instruction },
        { role: 'user', content: input.text.slice(0, 1500) }
      ],
      {
        model,
        temperature: 0.15
      }
    );
    const parsed = parseTranslationJsonResponse(String(res?.response || ''));
    if (!parsed) return null;
    if (parsed.sameLanguage) {
      return {
        sameLanguage: true,
        translatedText: '',
        targetLang: input.targetLang === 'auto' ? 'es' : input.targetLang,
        detectedLang: parsed.detectedLang
      };
    }
    const cleanOut = String(parsed.translatedText || '').trim();
    if (!cleanOut) return null;
    const resolvedTarget =
      parsed.targetLang ||
      (input.targetLang === 'auto'
        ? parsed.detectedLang === 'es'
          ? 'en'
          : 'es'
        : input.targetLang);

    return {
      sameLanguage: false,
      translatedText: cleanOut,
      targetLang: resolvedTarget,
      detectedLang: parsed.detectedLang
    };
  } catch {
    return null;
  }
}

export interface IMaybeAutoTranslateInput {
  token: string;
  guildId: string;
  channelId: string;
  messageId: string;
  authorId: string;
  authorDisplay: string;
  isBot: boolean;
  content: string;
  guildConfig: IDiscordGuildConfig;
  fetchOverride?: DiscordFetchProvider;
}

export interface IMaybeAutoTranslateOutcome {
  translated: boolean;
  reason: string;
  targetLang?: 'es' | 'en';
  translatedText?: string;
}

/**
 * Procesa un mensaje de Discord y responde silenciosamente con su traducción cuando aplica según el canal.
 */
export async function maybeAutoTranslateDiscordMessage(
  input: IMaybeAutoTranslateInput
): Promise<IMaybeAutoTranslateOutcome> {
  if (input.isBot) {
    return { translated: false, reason: 'bot_author' };
  }

  const msgId = String(input.messageId || '').trim();
  if (msgId && recentlyTranslatedMessageIds.has(msgId)) {
    return { translated: false, reason: 'duplicate_message' };
  }

  const mode = resolveChannelTranslateMode(input.guildConfig, input.channelId);
  if (!mode) {
    return { translated: false, reason: 'channel_not_configured' };
  }

  const ignoreShort = input.guildConfig.autoTranslate?.ignoreShortMessages !== false;
  const check = evaluateTranslatableText(input.content, ignoreShort);
  if (check.skip) {
    return { translated: false, reason: check.reason || 'skipped' };
  }

  const heuristic = classifyMessageLanguageHeuristic(check.strippedText);
  let targetLang: 'es' | 'en' | 'auto';
  let sourceHint: 'es' | 'en' | 'auto' = 'auto';

  if (mode === 'spanish') {
    if (heuristic.detected === 'es') {
      return { translated: false, reason: 'already_channel_language_es' };
    }
    targetLang = 'es';
    if (heuristic.detected === 'en') sourceHint = 'en';
  } else if (mode === 'english') {
    if (heuristic.detected === 'en') {
      return { translated: false, reason: 'already_channel_language_en' };
    }
    targetLang = 'en';
    if (heuristic.detected === 'es') sourceHint = 'es';
  } else {
    // Modo bilingüe ES <-> EN
    if (heuristic.esScore > heuristic.enScore) {
      targetLang = 'en';
      sourceHint = 'es';
    } else if (heuristic.enScore > heuristic.esScore) {
      targetLang = 'es';
      sourceHint = 'en';
    } else {
      targetLang = 'auto';
      sourceHint = 'auto';
    }
  }

  const { maskedText, restore } = protectDiscordTokens(String(input.content || '').trim());
  const aiResult = await runDefaultAiTranslation({
    text: maskedText,
    targetLang,
    sourceHint
  });

  if (!aiResult || aiResult.sameLanguage || !aiResult.translatedText) {
    return { translated: false, reason: aiResult?.sameLanguage ? 'same_language' : 'translator_unavailable' };
  }

  const restoredText = restore(aiResult.translatedText);
  if (!restoredText || restoredText.toLowerCase() === String(input.content || '').trim().toLowerCase()) {
    return { translated: false, reason: 'identical_output' };
  }

  if (msgId) {
    recentlyTranslatedMessageIds.add(msgId);
    if (recentlyTranslatedMessageIds.size > MAX_TRANSLATION_CACHE) {
      const oldest = recentlyTranslatedMessageIds.values().next().value;
      if (oldest) recentlyTranslatedMessageIds.delete(oldest);
    }
  }

  const finalTarget = aiResult.targetLang;
  const dirBadge = finalTarget === 'es' ? '🇪🇸 ES' : '🇬🇧 EN';
  const replyAsEmbed = Boolean(input.guildConfig.autoTranslate?.replyAsEmbed);

  const messagePayload: Record<string, unknown> = {
    ...(replyAsEmbed
      ? {
          embeds: [
            {
              description: `🌐 **${dirBadge}** · ${restoredText.slice(0, 1850)}`,
              color: finalTarget === 'es' ? 0xf59e0b : 0x3b82f6,
              footer: { text: `Traducción de ${input.authorDisplay}`.slice(0, 120) }
            }
          ]
        }
      : {
          content: `🌐 **${dirBadge} · ${input.authorDisplay}:** ${restoredText}`.slice(0, 1950)
        }),
    allowed_mentions: {
      parse: [],
      replied_user: false
    },
    ...(msgId
      ? {
          message_reference: {
            message_id: msgId,
            channel_id: input.channelId,
            guild_id: input.guildId,
            fail_if_not_exists: false
          }
        }
      : {})
  };

  await DiscordExecutor.apiRequest(
    input.token,
    `/channels/${input.channelId}/messages`,
    {
      method: 'POST',
      body: messagePayload
    },
    input.fetchOverride
  );

  return {
    translated: true,
    reason: `translated_to_${finalTarget}`,
    targetLang: finalTarget,
    translatedText: restoredText
  };
}
