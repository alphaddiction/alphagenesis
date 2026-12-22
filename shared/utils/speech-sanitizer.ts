/**
 * Utilidad compartida para limpiar respuestas de chat antes de enviarlas a síntesis de voz (TTS).
 * Elimina sintaxis Markdown, bloques de estado de ActionOS, emojis Unicode y emoticonos textuales
 * sin alterar los mensajes mostrados en pantalla.
 */

const KEYCAP_EMOJI_REGEX = /[0-9#*]\uFE0F?\u20E3/g;

// Construido con new RegExp para mantener compatibilidad estática con target ES2017 en tsconfig.json
const UNICODE_EMOJI_REGEX = new RegExp(
  [
    '[\\u{1F1E0}-\\u{1F1FF}', // Banderas regionales
    '\\u{1F300}-\\u{1FAFF}',  // Emojis, pictografías, objetos, transporte, símbolos 1Fxxx
    '\\u{2300}-\\u{23FF}',    // Relojes y símbolos técnicos (p. ej. ⏰)
    '\\u{2600}-\\u{27BF}',    // Símbolos varios y dingbats (p. ej. ⚙️, ✅, ❌, ⚡, ✨)
    '\\u{2B00}-\\u{2BFF}',    // Flechas y estrellas (p. ej. ⭐)
    '\\uFE0E\\uFE0F\\u200D\\u20E3]', // Selectores de variación, ZWJ y modificadores
    '|\\p{Extended_Pictographic}'
  ].join(''),
  'gu'
);

const TEXT_EMOTICON_REGEX = /(^|\s)(?:[:;][-']?[)D(Pp]|xD|XD|<3)(?=\s|$|[.,!?])/g;
const DATE_TOKEN_REGEX = /\b\d{1,2}\/\d{1,2}(?:\/\d{2,4})?\b/g;

export type SpeechSlashMode = 'barra' | 'omit' | 'raw';

export interface ISpeechReplacementRule {
  from: string;
  to: string;
}

export interface ISpeechPreferences {
  omitParentheses: boolean;
  slashMode: SpeechSlashMode;
  stripMarkdownSymbols: boolean;
  customReplacements: ISpeechReplacementRule[];
}

export const DEFAULT_SPEECH_PREFERENCES: ISpeechPreferences = {
  omitParentheses: true,
  slashMode: 'barra',
  stripMarkdownSymbols: true,
  customReplacements: []
};

export interface ISpeechSanitizeOptions extends Partial<ISpeechPreferences> {
  codeBlockPlaceholder?: string;
}

export function normalizeSpeechPreferences(
  raw?: Partial<ISpeechPreferences> | null
): ISpeechPreferences {
  const slashMode: SpeechSlashMode =
    raw?.slashMode === 'barra' || raw?.slashMode === 'omit' || raw?.slashMode === 'raw'
      ? raw.slashMode
      : DEFAULT_SPEECH_PREFERENCES.slashMode;

  const customReplacements: ISpeechReplacementRule[] = [];
  if (Array.isArray(raw?.customReplacements)) {
    for (const item of raw.customReplacements) {
      if (
        item &&
        typeof item === 'object' &&
        typeof item.from === 'string' &&
        typeof item.to === 'string'
      ) {
        const from = item.from.trim().slice(0, 80);
        const to = item.to.slice(0, 120);
        if (from) {
          customReplacements.push({ from, to });
        }
      }
      if (customReplacements.length >= 30) break;
    }
  }

  return {
    omitParentheses:
      typeof raw?.omitParentheses === 'boolean'
        ? raw.omitParentheses
        : DEFAULT_SPEECH_PREFERENCES.omitParentheses,
    slashMode,
    stripMarkdownSymbols:
      typeof raw?.stripMarkdownSymbols === 'boolean'
        ? raw.stripMarkdownSymbols
        : DEFAULT_SPEECH_PREFERENCES.stripMarkdownSymbols,
    customReplacements
  };
}

function escapeRegExpLiteral(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

export function stripEmojisForSpeech(text: string): string {
  if (!text) return '';
  return text
    .replace(KEYCAP_EMOJI_REGEX, ' ')
    .replace(UNICODE_EMOJI_REGEX, ' ')
    .replace(TEXT_EMOTICON_REGEX, '$1 ');
}

export function sanitizeTextForSpeech(
  rawText: string,
  options?: ISpeechSanitizeOptions
): string {
  if (!rawText) return '';
  const codePlaceholder = options?.codeBlockPlaceholder ?? ' [Bloque de código omitido] ';
  const omitParentheses = options?.omitParentheses ?? false;
  const slashMode: SpeechSlashMode =
    options?.slashMode === 'barra' || options?.slashMode === 'omit' || options?.slashMode === 'raw'
      ? options.slashMode
      : 'raw';
  const stripMarkdown = options?.stripMarkdownSymbols !== false;

  let cleaned = rawText
    // 1. Ocultar trazas de ejecución ActionOS antes de retirar el emoji ⚙️
    .replace(/⚙️.*?(\r?\n|$)/g, ' ')
    // 2. Bloques de código e inline code
    .replace(/```[\s\S]*?```/g, codePlaceholder)
    .replace(/`([^`]+)`/g, '$1')
    // 3. Enlaces Markdown y URLs sueltas
    .replace(/\[([^\]]+)\]\([^)]+\)/g, '$1')
    .replace(/https?:\/\/\S+/g, '');

  if (stripMarkdown) {
    cleaned = cleaned
      // 4. Encabezados, estilos Markdown, citas y viñetas
      .replace(/^#{1,6}\s+/gm, '')
      .replace(/^>\s?/gm, '')
      .replace(/^[-*_]{3,}\s*$/gm, ' ')
      .replace(/\*\*([^*]+)\*\*/g, '$1')
      .replace(/\*([^*]+)\*/g, '$1')
      .replace(/__([^_]+)__/g, '$1')
      .replace(/_([^_]+)_/g, '$1')
      .replace(/^\s*[-*+]\s+/gm, '')
      .replace(/^\s*\d+\.\s+/gm, '');
  }

  // 5. Omitir aclaraciones entre paréntesis cuando está activado en caliente
  if (omitParentheses) {
    cleaned = cleaned.replace(/\s*\([^()]*\)/g, ' ').replace(/\s*\([^()]*\)/g, ' ');
  }

  // 6. Reglas personalizadas de reemplazo (B4)
  if (Array.isArray(options?.customReplacements)) {
    for (const rule of options.customReplacements) {
      const from = typeof rule?.from === 'string' ? rule.from.trim() : '';
      if (!from) continue;
      const rx = new RegExp(escapeRegExpLiteral(from), 'gi');
      cleaned = cleaned.replace(rx, rule.to || '');
    }
  }

  // 7. Tratamiento configurable de '/' preservando fechas dd/mm(/yyyy)
  if (slashMode !== 'raw') {
    const protectedDates: string[] = [];
    cleaned = cleaned.replace(DATE_TOKEN_REGEX, (match) => {
      const token = `__ALPHA_DATE_${protectedDates.length}__`;
      protectedDates.push(match);
      return token;
    });
    cleaned = cleaned.replace(/\//g, slashMode === 'barra' ? ' barra ' : ' ');
    protectedDates.forEach((orig, idx) => {
      cleaned = cleaned.replace(`__ALPHA_DATE_${idx}__`, orig);
    });
  }

  return stripEmojisForSpeech(cleaned)
    .replace(/\s+([.,!?;:])/g, '$1')
    .replace(/\s+/g, ' ')
    .trim();
}
