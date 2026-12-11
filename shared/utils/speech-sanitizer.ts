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

export interface ISpeechSanitizeOptions {
  codeBlockPlaceholder?: string;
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

  const cleaned = rawText
    // 1. Ocultar trazas de ejecución ActionOS antes de retirar el emoji ⚙️
    .replace(/⚙️.*?(\r?\n|$)/g, ' ')
    // 2. Bloques de código e inline code
    .replace(/```[\s\S]*?```/g, codePlaceholder)
    .replace(/`([^`]+)`/g, '$1')
    // 3. Enlaces Markdown y URLs sueltas
    .replace(/\[([^\]]+)\]\([^)]+\)/g, '$1')
    .replace(/https?:\/\/\S+/g, '')
    // 4. Encabezados, estilos Markdown y viñetas
    .replace(/^#{1,6}\s+/gm, '')
    .replace(/\*\*([^*]+)\*\*/g, '$1')
    .replace(/\*([^*]+)\*/g, '$1')
    .replace(/__([^_]+)__/g, '$1')
    .replace(/_([^_]+)_/g, '$1')
    .replace(/^\s*[-*+]\s+/gm, '')
    .replace(/^\s*\d+\.\s+/gm, '');

  return stripEmojisForSpeech(cleaned)
    .replace(/\s+([.,!?;:])/g, '$1')
    .replace(/\s+/g, ' ')
    .trim();
}
