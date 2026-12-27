import { serviceRegistry } from '../../genesis-core/service-registry';

export const BASE_ALPHA_VOCABULARY = [
  'Alpha',
  'Alpha Genesis',
  'workspace',
  'Notion',
  'Gmail',
  'Google Calendar',
  'Excel',
  'Word',
  'PDF',
  'VS Code',
  'Groq',
  'OpenRouter',
  'Android',
  'Windows',
  'Briefing',
  'Reunión'
];

const PHANTOM_HALLUCINATION_RE =
  /^(?:gracias por ver(?:\s+el\s+v[ií]deo)?|suscr[ií]bete(?:\s+al\s+canal)?|subt[ií]tulos\s+(?:realizados|creados)\s+por.*|amara\.org|thank you for watching\.?|thanks for watching\.?|music|\.+|,+|¡+gracias!+)$/i;

export interface IVerboseAudioSegment {
  no_speech_prob?: number;
  avg_logprob?: number;
  text?: string;
}

/**
 * Limpia etiquetas de ruido o alucinaciones típicas de Whisper sobre silencio breve.
 */
export function sanitizeSTTTranscript(rawText: string, segments?: IVerboseAudioSegment[]): string {
  if (Array.isArray(segments) && segments.length > 0) {
    const keptSegments = segments.filter((seg) => {
      const noSpeech = typeof seg.no_speech_prob === 'number' ? seg.no_speech_prob : 0;
      const text = String(seg.text || '').trim();
      return Boolean(text) && noSpeech < 0.82;
    });
    if (keptSegments.length === 0) {
      return '';
    }
  }

  let cleaned = String(rawText || '')
    .replace(/\[BLANK_AUDIO\]/gi, '')
    .replace(/\[(?:m[úu]sica|music|silencio|ruido|sonido|aplausos|risas|noise|silence)\]/gi, '')
    .replace(/\((?:m[úu]sica|music|silencio|ruido|sonido|aplausos|risas)\)/gi, '')
    .replace(/\s+/g, ' ')
    .trim();

  if (!cleaned) return '';
  if (PHANTOM_HALLUCINATION_RE.test(cleaned)) {
    return '';
  }

  return cleaned;
}

/**
 * Construye un prompt breve de vocabulario esperado para mejorar nombres propios y tecnicismos
 * en Whisper/Groq/Gemini sin enviar etiquetas emocionales ni credenciales.
 */
export function buildSTTVocabularyPrompt(options?: {
  username?: string;
  customHints?: string;
  maxChars?: number;
}): string {
  const maxChars = Math.min(800, Math.max(120, options?.maxChars ?? 520));
  const terms: string[] = [...BASE_ALPHA_VOCABULARY];

  let username = String(options?.username || '').trim();
  let customHints = String(options?.customHints || '').trim();

  try {
    if (serviceRegistry.has('core:config-manager')) {
      const cfg = serviceRegistry.get<any>('core:config-manager');
      if (!username) {
        username = String(cfg?.get?.('username') || cfg?.get?.('account')?.username || '').trim();
      }
      if (!customHints) {
        customHints = String(cfg?.get?.('sttPreferences')?.vocabularyHints || '').trim();
      }
    }
  } catch {}

  if (username) {
    terms.push(username.slice(0, 48));
  }

  if (customHints) {
    for (const part of customHints.split(/[,;\n]+/)) {
      const token = part.trim().slice(0, 48);
      if (token) terms.push(token);
    }
  }

  try {
    if (serviceRegistry.has('core:memory-os')) {
      const memoryOs = serviceRegistry.get<any>('core:memory-os');
      const allMemories = typeof memoryOs?.listMemories === 'function' ? memoryOs.listMemories() : [];
      if (Array.isArray(allMemories)) {
        for (const mem of allMemories.slice(0, 10)) {
          const cat = String(mem?.category || '').toLowerCase();
          if (cat === 'emotion' || cat === 'mood') continue;
          const title = String(mem?.title || '').trim();
          if (title && title.length >= 2 && title.length <= 36 && !/[={}\[\]<>]/.test(title)) {
            terms.push(title);
          }
        }
      }
    }
  } catch {}

  const deduped: string[] = [];
  const seen = new Set<string>();
  for (const term of terms) {
    const clean = term.replace(/\s+/g, ' ').trim();
    if (!clean) continue;
    const key = clean.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    deduped.push(clean);
  }

  let out = `Vocabulario frecuente: ${deduped.join(', ')}.`;
  if (out.length > maxChars) {
    out = out.slice(0, maxChars - 1).trimEnd();
  }
  return out;
}
