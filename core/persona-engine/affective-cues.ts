/**
 * Motor de percepción conversacional efímera para Alpha Genesis (Fase 1).
 *
 * - Analiza únicamente texto y contexto explícito inmediato de sesión.
 * - Mantiene el contrato preparado para señales de voz avanzadas (`IVoiceProsodySignals`),
 *   sin procesar señales acústicas todavía en Fase 1.
 * - Opera estrictamente en memoria volátil (RAM) con decaimiento rápido y sin persistencia:
 *   nunca diagnostica ni genera perfiles emocionales permanentes.
 */

export type AffectiveSignal =
  | 'tiredness'
  | 'sadness'
  | 'anger'
  | 'frustration'
  | 'confusion'
  | 'enthusiasm'
  | 'mental_overload';

export type AdaptationSuppressionReason =
  | 'disabled'
  | 'neutral'
  | 'negated'
  | 'quoted_or_third_party'
  | 'irony_or_joking'
  | 'definitional_question'
  | 'ambiguous'
  | 'user_corrected'
  | 'explicit_override';

/**
 * Contrato de señales acústicas de voz (Fase 2).
 * Se procesan únicamente en RAM cuando el usuario activa su consentimiento específico.
 */
export interface IVoiceProsodySignals {
  speakingRateWordsPerSec?: number;
  pauseRatio?: number;
  rmsEnergyMean?: number;
  rmsEnergyVariance?: number;
  pitchMeanHz?: number;
  pitchVarianceHz?: number;
  utteranceDurationMs?: number;
  estimatedSnrDb?: number;
  speakerQualityOk?: boolean;
  capturedAtMs?: number;
}

export interface IExplicitConversationContext {
  recentToolErrors?: number;
  recentRetries?: number;
  nowMs?: number;
}

export interface IAffectiveTurnInput {
  text: string;
  recentUserMessages?: string[];
  explicitContext?: IExplicitConversationContext;
  /** Reservado para Fase 2: aceptado en interfaz pero no procesado en Fase 1. */
  voiceSignals?: IVoiceProsodySignals | null;
}

export type ResponseLengthDirective =
  | 'ultrashort'
  | 'short'
  | 'balanced'
  | 'detailed'
  | 'user_override';

export type DetailLevelDirective =
  | 'essential'
  | 'step_by_step'
  | 'normal'
  | 'full'
  | 'user_override';

export type ProactivityLevel =
  | 'minimal'
  | 'helpful_takeover'
  | 'low'
  | 'normal'
  | 'high';

export interface IConversationAdaptation {
  active: boolean;
  /** Señal candidata efímera únicamente para modulación en turno actual. */
  candidateSignal: AffectiveSignal | null;
  confidence: number;
  toneDirective: string;
  lengthDirective: ResponseLengthDirective;
  detailLevel: DetailLevelDirective;
  maxQuestions: number;
  proactivityLevel: ProactivityLevel;
  ttsRateMultiplier: number;
  respectUserExplicitInstruction: boolean;
  voiceChannelUsed: boolean;
  suppressionReason?: AdaptationSuppressionReason;
  promptBlock: string;
}

interface IVocalBaselineWindow {
  avgWps: number;
  avgPauseRatio: number;
  avgRmsMean: number;
  avgPitchVar: number;
  sampleCount: number;
  updatedAtMs: number;
}

interface ISignalSpec {
  signal: AffectiveSignal;
  strongPatterns: ReadonlyArray<RegExp>;
  moderatePatterns: ReadonlyArray<RegExp>;
  adaptation: {
    toneDirective: string;
    lengthDirective: Exclude<ResponseLengthDirective, 'user_override'>;
    detailLevel: Exclude<DetailLevelDirective, 'user_override'>;
    maxQuestions: number;
    proactivityLevel: ProactivityLevel;
    ttsRateMultiplier: number;
    behavioralHints: ReadonlyArray<string>;
  };
}

interface IEphemeralSessionWindow {
  signal: AffectiveSignal;
  confidence: number;
  updatedAtMs: number;
  turnsRemaining: number;
}

const SESSION_TTL_MS = 12 * 60 * 1000;
const SESSION_MAX_TURNS = 3;
const CONFIDENCE_THRESHOLD = 0.62;
const AMBIGUITY_GAP_THRESHOLD = 0.14;
const MIN_VOICE_DURATION_MS = 1300;
const MIN_VOICE_SNR_DB = 5.0;

export const VOICE_PROSODY_PHASE2_ENABLED = true;

const NEUTRAL_ADAPTATION: IConversationAdaptation = {
  active: false,
  candidateSignal: null,
  confidence: 0,
  toneDirective: 'natural',
  lengthDirective: 'balanced',
  detailLevel: 'normal',
  maxQuestions: 2,
  proactivityLevel: 'normal',
  ttsRateMultiplier: 1.0,
  respectUserExplicitInstruction: false,
  voiceChannelUsed: false,
  suppressionReason: 'neutral',
  promptBlock: ''
};

const SIGNAL_SPECS: ReadonlyArray<ISignalSpec> = [
  {
    signal: 'tiredness',
    strongPatterns: [
      /\bestoy\s+(?:muy\s+|s[uú]per\s+|bastante\s+)?(?:agotad[oa]|cansad[oa]|reventad[oa]|fundid[oa]|rendid[oa]|hech[oa]\s+polvo|muert[oa](?:\s+de\s+sue[nñ]o)?)\b/i,
      /\b(?:no\s+puedo\s+m[aá]s|no\s+me\s+da\s+la\s+cabeza(?:\s+m[aá]s)?|me\s+quedo\s+sin\s+energ[ií]a|llevo\s+demasiadas?\s+horas(?:\s+sin\s+parar)?|necesito\s+descansar)\b/i
    ],
    moderatePatterns: [
      /\b(?:qu[eé]\s+(?:cansancio|agotamiento|sue[nñ]o\s+tengo)|ando\s+(?:algo\s+|muy\s+)?(?:cansad[oa]|espes[oa]|agotad[oa])|tengo\s+el\s+cuerpo\s+cortado)\b/i
    ],
    adaptation: {
      toneDirective: 'Cercano, suave y sin exigir esfuerzo cognitivo',
      lengthDirective: 'ultrashort',
      detailLevel: 'essential',
      maxQuestions: 1,
      proactivityLevel: 'helpful_takeover',
      ttsRateMultiplier: 0.92,
      behavioralHints: [
        'Responde de forma muy breve, limpia y fácil de seguir.',
        'Ve directo a lo útil sin rodeos y, si procede, ofrécete a encargarte tú de los pasos pesados.',
        'Haz como máximo 1 pregunta sencilla y cerrada (o ninguna si ya tienes lo necesario).'
      ]
    }
  },
  {
    signal: 'sadness',
    strongPatterns: [
      /\b(?:estoy|me\s+siento)\s+(?:muy\s+|bastante\s+|un\s+poco\s+)?(?:triste|hundid[oa]|desanimad[oa]|de\s+baj[oó]n|apagad[oa]|sol[oa]|hech[oa]\s+polvo\s+an[ií]micamente)\b/i,
      /\b(?:qu[eé]\s+tristeza|tengo\s+ganas\s+de\s+llorar|me\s+ha\s+dado\s+un\s+baj[oó]n|llevo\s+un\s+d[ií]a\s+(?:dur[ií]simo|horrible|muy\s+triste))\b/i
    ],
    moderatePatterns: [
      /\b(?:estoy\s+de\s+baj[oó]n|me\s+da\s+mucha\s+pena|hoy\s+no\s+es\s+mi\s+mejor\s+d[ií]a|estoy\s+sin\s+[aá]nimo)\b/i
    ],
    adaptation: {
      toneDirective: 'Cálido, sereno y respetuoso, sin dramatizar ni dar sermones',
      lengthDirective: 'short',
      detailLevel: 'essential',
      maxQuestions: 1,
      proactivityLevel: 'low',
      ttsRateMultiplier: 0.92,
      behavioralHints: [
        'Mantén un tono humano, calmado y cercano, sin exageraciones ni positividad forzada.',
        'Evita respuestas largas o sobrecargadas de sugerencias.',
        'No hagas preguntas invasivas ni consejos psicológicos.'
      ]
    }
  },
  {
    signal: 'anger',
    strongPatterns: [
      /\b(?:estoy|me\s+tiene)\s+(?:muy\s+|s[uú]per\s+)?(?:enfadad[oa]|furios[oa]|cabread[oa]|indignad[oa]|hart[oa]|quemad[oa])\b/i,
      /\b(?:qu[eé]\s+rabia\s+me\s+da|me\s+saca\s+de\s+quicio|me\s+pone\s+de\s+(?:los\s+nervios|mala\s+leche)|estoy\s+que\s+trino)\b/i
    ],
    moderatePatterns: [
      /\b(?:estoy\s+(?:molest[oa]|enojad[oa])|qu[eé]\s+fastidio|menuda\s+faena)\b/i
    ],
    adaptation: {
      toneDirective: 'Templado, respetuoso y resolutivo, sin ponerse a la defensiva',
      lengthDirective: 'short',
      detailLevel: 'essential',
      maxQuestions: 0,
      proactivityLevel: 'minimal',
      ttsRateMultiplier: 0.95,
      behavioralHints: [
        'Mantén la calma total y un tono respetuoso; no discutas ni pidas disculpas repetitivas.',
        'Céntrate de inmediato en hechos y en resolver la petición de forma concisa.',
        'Evita sugerencias no pedidas y reduce preguntas al mínimo indispensable.'
      ]
    }
  },
  {
    signal: 'frustration',
    strongPatterns: [
      /\b(?:estoy|me\s+siento|me\s+tiene)\s+(?:muy\s+|bastante\s+|un\s+poco\s+)?frustrad[oa]\b/i,
      /\b(?:qu[eé]\s+frustraci[oó]n|me\s+estoy\s+desesperando(?:\s+con\s+esto)?|no\s+hay\s+manera\s+de\s+que\s+(?:salga|funcione)|he\s+probado\s+de\s+todo\s+y\s+nada|llevo\s+horas\s+atascad[oa]|otra\s+vez\s+(?:el\s+mismo\s+(?:fallo|error)|igual))\b/i
    ],
    moderatePatterns: [
      /\b(?:sigue\s+sin\s+(?:ir|funcionar)|vuelve\s+a\s+fallar|no\s+sale\s+ni\s+a\s+la\s+de\s+tres|estoy\s+atascad[oa]\s+con\s+esto)\b/i
    ],
    adaptation: {
      toneDirective: 'Calmado, práctico y orientado a desbloquear',
      lengthDirective: 'short',
      detailLevel: 'step_by_step',
      maxQuestions: 1,
      proactivityLevel: 'low',
      ttsRateMultiplier: 0.95,
      behavioralHints: [
        'Mantén serenidad y enfócate en la solución práctica más directa paso a paso.',
        'Evita texto de relleno o listas largas de alternativas teóricas.',
        'Haz como máximo 1 pregunta concreta solo si es imprescindible para desatascar.'
      ]
    }
  },
  {
    signal: 'confusion',
    strongPatterns: [
      /\b(?:estoy\s+(?:hech[oa]\s+un\s+l[ií]o|muy\s+confundid[oa]|confundid[oa]|muy\s+perdid[oa]|perdid[oa]\s+del\s+todo)|no\s+entiendo\s+nada|no\s+me\s+entero(?:\s+de\s+nada)?|no\s+lo\s+pillo|no\s+me\s+aclaro|no\s+s[eé]\s+por\s+d[oó]nde\s+empezar)\b/i
    ],
    moderatePatterns: [
      /\b(?:qu[eé]\s+l[ií]o\s+tengo|estoy\s+(?:algo\s+|un\s+poco\s+)?(?:perdid[oa]|confus[oa])|me\s+he\s+perdido\s+en\s+esto|no\s+me\s+queda\s+claro)\b/i
    ],
    adaptation: {
      toneDirective: 'Paciente, claro y estructurado, sin sonar condescendiente',
      lengthDirective: 'short',
      detailLevel: 'step_by_step',
      maxQuestions: 1,
      proactivityLevel: 'normal',
      ttsRateMultiplier: 0.94,
      behavioralHints: [
        'Explica una idea por punto, en lenguaje llano y con un ejemplo concreto si ayuda.',
        'Comprueba con 1 sola pregunta simple si ese paso queda claro antes de añadir más.'
      ]
    }
  },
  {
    signal: 'mental_overload',
    strongPatterns: [
      /\b(?:estoy|me\s+siento)\s+(?:muy\s+|totalmente\s+)?(?:saturad[oa]|desbordad[oa]|sobrecargad[oa]|agobiad[oa]|colapsad[oa])\b/i,
      /\b(?:tengo\s+la\s+cabeza\s+(?:a\s+mil|saturada|bloqueada)|no\s+doy\s+abasto|demasiada\s+informaci[oó]n|tengo\s+mil\s+(?:cosas|frentes)\s+(?:en\s+la\s+cabeza|abiert[oa]s)|me\s+va\s+a\s+explotar\s+la\s+cabeza)\b/i
    ],
    moderatePatterns: [
      /\b(?:qu[eé]\s+(?:agobio|saturaci[oó]n)|llevo\s+demasiado\s+encima|vamos\s+de\s+una\s+en\s+una\s+que\s+me\s+saturo)\b/i
    ],
    adaptation: {
      toneDirective: 'Sereno y ordenador, bajando la carga mental',
      lengthDirective: 'ultrashort',
      detailLevel: 'essential',
      maxQuestions: 1,
      proactivityLevel: 'helpful_takeover',
      ttsRateMultiplier: 0.91,
      behavioralHints: [
        'Reduce todo a 1 único siguiente paso concreto; no abras varios frentes ni des varias opciones a la vez.',
        'Si hace falta elegir, plantea 1 pregunta binaria muy simple.'
      ]
    }
  },
  {
    signal: 'enthusiasm',
    strongPatterns: [
      /\b(?:qu[eé]\s+ilusi[oó]n|estoy\s+(?:s[uú]per\s+|muy\s+)?(?:emocionad[oa]|entusiasmad[oa]|motivad[ií]sim[oa]|ilusionad[oa])|me\s+encanta\s+(?:la\s+idea|c[oó]mo\s+qued[oó])|qu[eé]\s+ganas\s+tengo\s+de)\b/i,
      /\b(?:ha\s+salido\s+(?:brutal|espectacular|de\s+lujo)|me\s+has\s+alegrado\s+el\s+d[ií]a)\b/i
    ],
    moderatePatterns: [
      /\b(?:qu[eé]\s+alegr[ií]a|vamos\s+con\s+todo|por\s+fin\s+lo\s+tenemos)\b/i
    ],
    adaptation: {
      toneDirective: 'Ágil, cómplice y positivo sin empalagar',
      lengthDirective: 'balanced',
      detailLevel: 'full',
      maxQuestions: 2,
      proactivityLevel: 'high',
      ttsRateMultiplier: 1.06,
      behavioralHints: [
        'Acompaña la energía con agilidad manteniendo claridad y utilidad práctica.',
        'Puedes proponer 1 o 2 pasos siguientes constructivos para aprovechar el impulso.'
      ]
    }
  }
];

const USER_META_CORRECTION_REGEX =
  /\b(?:no\s+me\s+pasa\s+nada|estoy\s+bien,?\s+(?:no\s+te\s+preocupes|tranquil[oa]|en\s+serio)|malinterpretaste|has\s+entendido\s+mal|no\s+interpretes|solo\s+voy\s+con\s+prisa|es\s+mi\s+forma\s+de\s+hablar|no\s+hables\s+tan\s+corto|no\s+adaptes\s+(?:el\s+)?tono|modo\s+normal|no\s+estoy\s+as[ií])\b/i;

const USER_NEGATED_STATE_REGEX =
  /\b(?:no|tampoco|para\s+nada|en\s+absoluto)\s+(?:estoy|me\s+siento|ando)\s+(?:as[ií]|enfadad[oa]|molest[oa]|cabread[oa]|furios[oa]|frustrad[oa]|cansad[oa]|agotad[oa]|triste|desanimad[oa]|saturad[oa]|agobiad[oa]|desbordad[oa]|confundid[oa]|confus[oa]|nervios[oa])\b/i;

const EXPLICIT_LENGTH_DETAILED_REGEX =
  /\b(?:dame\s+(?:todo\s+el\s+)?detalle|expl[ií]ca(?:me)?lo?\s+(?:bien|todo|a\s+fondo|paso\s+a\s+paso|con\s+detalle|detallado)|respuesta\s+larga|no\s+(?:seas|vayas\s+tan)\s+(?:breve|cort[oa])|sin\s+resumir|desarr[oó]llalo|profundiza)\b/i;

const EXPLICIT_LENGTH_SHORT_REGEX =
  /\b(?:s[eé]\s+breve|m[aá]s\s+(?:corto|breve)|en\s+(?:pocas\s+palabras|una\s+l[ií]nea|dos\s+l[ií]neas)|solo\s+el\s+resumen|al\s+grano|res[uú]me(?:me)?lo?)\b/i;

const DEFINITIONAL_OR_META_REGEX =
  /\b(?:qu[eé]\s+(?:es|significa|quiere\s+decir)\s+(?:la\s+|el\s+)?(?:frustraci[oó]n|saturaci[oó]n\s+mental|tristeza|cansancio|enfado|confusi[oó]n|entusiasmo|ansiedad)|c[oó]mo\s+se\s+(?:define|llama|detecta)|pon\s+un\s+ejemplo\s+de)\b/i;

const IRONY_OR_JOKING_REGEX =
  /(?:\b(?:ja+j+a+|je+j+e+|ji+j+i+|xd+|lol|es\s+broma|de\s+broma|es\s+co[nñ]a|en\s+co[nñ]a|sarcasmo|ir[oó]nicamente|modo\s+ir[oó]nico|qu[eé]\s+drama\s+jaja)\b|(?:😂|🤣|😜|😝|🙃))/i;

const NEGATED_AFFECT_CLAUSE_REGEX =
  /\b(?:no|ni|tampoco|nunca|jam[aá]s|para\s+nada|en\s+absoluto|sin)\s+(?:(?:me\s+)?(?:siento|estoy|estaba|ando|vengo|parezco|est[eé]|sentirme|estar)\s+)?(?:muy\s+|tan\s+|nada\s+|un\s+poco\s+|algo\s+|s[uú]per\s+|bastante\s+)?(?:cansad[oa]|agotad[oa]|fundid[oa]|reventad[oa]|triste|hundid[oa]|deprimid[oa]|desanimad[oa]|enfadad[oa]|furios[oa]|cabread[oa]|molest[oa]|indignad[oa]|frustrad[oa]|desesperad[oa]|confundid[oa]|confus[oa]|perdid[oa]|liad[oa]|saturad[oa]|agobiad[oa]|desbordad[oa]|sobrecargad[oa]|entusiasmad[oa]|emocionad[oa]|motivad[oa])(?:\s+(?:ni|o|y)\s+(?:muy\s+|tan\s+|un\s+poco\s+)?(?:cansad[oa]|agotad[oa]|fundid[oa]|reventad[oa]|triste|hundid[oa]|deprimid[oa]|desanimad[oa]|enfadad[oa]|furios[oa]|cabread[oa]|molest[oa]|indignad[oa]|frustrad[oa]|desesperad[oa]|confundid[oa]|confus[oa]|perdid[oa]|liad[oa]|saturad[oa]|agobiad[oa]|desbordad[oa]|sobrecargad[oa]|entusiasmad[oa]|emocionad[oa]|motivad[oa]))*\b/gi;

const HYPOTHETICAL_CLAUSE_REGEX =
  /^\s*(?:si\s+(?:alguien|una\s+persona|un\s+cliente|yo|t[uú])\s+|imagina\s+que\s+|sup[oó]n\s+que\s+|en\s+caso\s+de\s+que\s+)/i;

const THIRD_PARTY_SUBJECT_REGEX =
  /\b(?:(?:el\s+(?:cliente|usuario|proveedor|jefe|equipo|texto|correo|mensaje|pdf|documento|informe)|la\s+(?:clienta|gente|persona|jefa|carta)|mi\s+(?:jefe|jefa|cliente|socio|amigo|amiga|pareja|compa[nñ]ero|hermano|hermana|madre|padre)|un\s+(?:cliente|amigo|compa[nñ]ero)|(?:ellos|ellas))\s+(?:(?:me|nos|le)\s+)?(?:dijo|dec[ií]a|dice|escribe|escribi[oó]|coment[oó]|pone|pon[ií]a|est[aá]n?|estaba|se\s+siente|parece|anda)\b|en\s+el\s+(?:correo|pdf|mensaje|documento|chat)\s+(?:pone|dice|viene)\b)/i;

const POSITIVE_AFFECT_STEM_REGEX =
  /\b(?:emocionad[oa]|entusiasmad[oa]|ilusionad[oa]|qu[eé]\s+ilusi[oó]n|qu[eé]\s+alegr[ií]a|motivad[ií]sim[oa]|me\s+encanta)\b/i;

const NEGATIVE_AFFECT_STEM_REGEX =
  /\b(?:agotad[oa]|cansad[oa]|reventad[oa]|saturad[oa]|agobiad[oa]|desbordad[oa]|sobrecargad[oa]|triste|hundid[oa]|desanimad[oa]|frustrad[oa]|enfadad[oa]|furios[oa]|cabread[oa]|hech[oa]\s+un\s+l[ií]o|confundid[oa]|perdid[oa])\b/i;

function normalizeForMatch(raw: string): string {
  return String(raw || '').replace(/\r\n/g, '\n').trim();
}

/**
 * Elimina fragmentos citados (comillas, bloques `>` o prefijos de texto pegado)
 * para no atribuir al usuario emociones de un correo, PDF o tercero.
 */
export function stripQuotedAndThirdPartyText(rawText: string): {
  cleaned: string;
  hadQuotedOrThirdParty: boolean;
} {
  let text = normalizeForMatch(rawText);
  if (!text) return { cleaned: '', hadQuotedOrThirdParty: false };

  let hadQuotedOrThirdParty = false;

  // Bloques tipo cita markdown (> ...)
  const lines = text.split('\n');
  const keptLines: string[] = [];
  for (const line of lines) {
    if (/^\s*>/.test(line)) {
      hadQuotedOrThirdParty = true;
    } else {
      keptLines.push(line);
    }
  }
  text = keptLines.join('\n');

  // Citas entre comillas dobles, tipográficas, angulares o simples multi-palabra
  const quotePatterns: RegExp[] = [
    /"[^"\n]{3,}"/g,
    /“[^”\n]{3,}”/g,
    /«[^»\n]{3,}»/g,
    /'[^'\n]{5,}'/g
  ];
  for (const qp of quotePatterns) {
    if (qp.test(text)) {
      hadQuotedOrThirdParty = true;
      text = text.replace(qp, ' ');
    }
  }

  // Cláusulas atribuidas explícitamente a terceros
  const clauses = text.split(/(?<=[.?!;\n])\s+|\s+(?:pero|y\s+luego)\s+/i);
  const personalClauses: string[] = [];
  for (const clause of clauses) {
    const trimmed = clause.trim();
    if (!trimmed) continue;
    if (THIRD_PARTY_SUBJECT_REGEX.test(trimmed) || HYPOTHETICAL_CLAUSE_REGEX.test(trimmed)) {
      hadQuotedOrThirdParty = true;
      continue;
    }
    personalClauses.push(trimmed);
  }

  return {
    cleaned: personalClauses.join(' ').replace(/\s+/g, ' ').trim(),
    hadQuotedOrThirdParty
  };
}

function buildDiscreetPromptBlock(adaptation: Omit<IConversationAdaptation, 'promptBlock'>): string {
  const lengthRuleText =
    adaptation.lengthDirective === 'user_override'
      ? 'Respeta estrictamente la extensión y profundidad solicitada explícitamente por el usuario.'
      : adaptation.lengthDirective === 'ultrashort'
        ? 'Muy breve (1 a 3 líneas claras, sin relleno ni introducciones).'
        : adaptation.lengthDirective === 'short'
          ? 'Concisa y al grano, en pocos puntos claros.'
          : adaptation.lengthDirective === 'detailed'
            ? 'Completa y ordenada.'
            : 'Proporcional a la consulta.';

  const detailRuleText =
    adaptation.detailLevel === 'user_override'
      ? 'Nivel de detalle fijado por el usuario.'
      : adaptation.detailLevel === 'essential'
        ? 'Solo información esencial accionable.'
        : adaptation.detailLevel === 'step_by_step'
          ? 'Un paso práctico claro por bloque.'
          : 'Detalle completo si aporta valor.';

  const initiativeText =
    adaptation.proactivityLevel === 'helpful_takeover'
      ? 'Baja frecuencia de sugerencias extra; si alivia carga, ofrece resolver los pasos mecánicos por él/ella.'
      : adaptation.proactivityLevel === 'minimal'
        ? 'No añadas sugerencias ni temas secundarios no pedidos.'
        : adaptation.proactivityLevel === 'low'
          ? 'Sugerencias mínimas, únicamente centradas en resolver lo actual.'
          : adaptation.proactivityLevel === 'high'
            ? 'Puedes proponer 1 o 2 siguientes pasos útiles.'
            : 'Iniciativa normal y equilibrada.';

  return [
    '- Calibración conversacional discreta (estado tentativo de sesión; NO lo verbalices como etiqueta ni hagas diagnósticos):',
    `  * Tono: ${adaptation.toneDirective}.`,
    `  * Extensión: ${lengthRuleText}`,
    `  * Detalle: ${detailRuleText}`,
    `  * Preguntas máximas en este turno: ${adaptation.maxQuestions}.`,
    `  * Iniciativa y sugerencias: ${initiativeText}`,
    '  * Prioridad absoluta: si el usuario pide más detalle, menos texto o te corrige, obedece al usuario al instante y descarta cualquier suposición previa.',
    '  * Nunca afirmes saber cómo se siente con certeza ni menciones términos clínicos o etiquetas permanentes.'
  ].join('\n');
}

/**
 * Impide que se escriban etiquetas emocionales, estados de ánimo temporales
 * o diagnósticos en UserModel, MemoryOS o almacenes persistentes.
 */
const PERSISTENT_EMOTIONAL_LABEL_PATTERNS: ReadonlyArray<RegExp> = [
  /\b(?:diagn[oó]stic[oa]\s+de|trastorno\s+de|padece\s+(?:depresi[oó]n|ansiedad|burnout)|salud\s+mental\s+del\s+usuario)\b/i,
  /\b(?:etiqueta\s+emocional|estado\s+emocional|perfil\s+emocional|humor\s+del\s+usuario|affective_?state|emotion_?label)\b/i,
  /\b(?:el\s+usuario\s+(?:est[aá]|estuvo|parece(?:\s+estar)?|se\s+siente|anda|es)(?:\s+(?:muy|bastante|algo|s[uú]per|un\s+poco|realmente))?|usuario\s*:)\s*(?:triste|deprimid[oa]|ansios[oa]|enfadad[oa]|furios[oa]|cabread[oa]|frustrad[oa]|cansad[oa]|agotad[oa]|saturad[oa]|agobiad[oa]|confundid[oa]|confus[oa]|entusiasmad[oa]|quemad[oa])\b/i,
  /\b(?:depresi[oó]n|ansiedad\s+cl[ií]nica|burnout)\b/i
];

export function isEmotionalLabelOrDiagnosis(text: string): boolean {
  const clean = normalizeForMatch(text);
  if (!clean) return false;
  return PERSISTENT_EMOTIONAL_LABEL_PATTERNS.some((re) => re.test(clean));
}

export class AffectiveSessionEngine {
  private readonly windows = new Map<string, IEphemeralSessionWindow>();
  private readonly vocalBaselines = new Map<string, IVocalBaselineWindow>();

  public clearSession(sessionKey: string): void {
    const key = String(sessionKey || 'default').trim() || 'default';
    this.windows.delete(key);
    this.vocalBaselines.delete(key);
  }

  public clearAllSessions(): void {
    this.windows.clear();
    this.vocalBaselines.clear();
  }

  public getSessionSnapshotForTests(sessionKey: string): IEphemeralSessionWindow | null {
    const key = String(sessionKey || 'default').trim() || 'default';
    const win = this.windows.get(key);
    return win ? { ...win } : null;
  }

  public getVocalBaselineForTests(sessionKey: string): IVocalBaselineWindow | null {
    const key = String(sessionKey || 'default').trim() || 'default';
    const b = this.vocalBaselines.get(key);
    return b ? { ...b } : null;
  }

  private evaluateAcousticSignals(
    key: string,
    voice: IVoiceProsodySignals | null | undefined,
    cleanText: string,
    nowMs: number
  ): { signal: AffectiveSignal | null; boostConfidence: number; voiceUsed: boolean } {
    if (!voice) {
      return { signal: null, boostConfidence: 0, voiceUsed: false };
    }
    const dur = voice.utteranceDurationMs ?? 0;
    const snr = voice.estimatedSnrDb ?? 12;
    if (dur < MIN_VOICE_DURATION_MS || snr < MIN_VOICE_SNR_DB || voice.speakerQualityOk === false) {
      return { signal: null, boostConfidence: 0, voiceUsed: false };
    }

    const wps = voice.speakingRateWordsPerSec;
    const pause = voice.pauseRatio ?? 0;
    const rms = voice.rmsEnergyMean;
    const pitchVar = voice.pitchVarianceHz;

    const prevBase = this.vocalBaselines.get(key);
    if (!prevBase || nowMs - prevBase.updatedAtMs > SESSION_TTL_MS) {
      if (wps && rms && rms > 0) {
        this.vocalBaselines.set(key, {
          avgWps: wps,
          avgPauseRatio: pause,
          avgRmsMean: rms,
          avgPitchVar: pitchVar ?? 18,
          sampleCount: 1,
          updatedAtMs: nowMs
        });
      }
      return { signal: null, boostConfidence: 0, voiceUsed: false };
    }

    const paceRatio = wps && prevBase.avgWps > 0 ? wps / prevBase.avgWps : 1;
    const rmsRatio = rms && prevBase.avgRmsMean > 0 ? rms / prevBase.avgRmsMean : 1;
    const pitchVarRatio =
      pitchVar !== undefined && prevBase.avgPitchVar > 0 ? pitchVar / prevBase.avgPitchVar : 1;
    const pauseIncrease = pause - prevBase.avgPauseRatio;

    const hasProblemWording = /\b(?:falla|fallo|error|otra\s+vez|no\s+va|no\s+funciona|problema|atascad[oa])\b/i.test(cleanText);
    const hasPositiveWording = /\b(?:vamos|listo|perfecto|me\s+encanta|genial|empezar|buena\s+idea|lanzar)\b/i.test(cleanText);

    // 1. Caída sostenida de ritmo + pausas largas + baja energía -> cansancio o saturación leve
    if (paceRatio <= 0.8 && pause >= Math.max(0.28, prevBase.avgPauseRatio + 0.1) && (rmsRatio <= 0.82 || pitchVarRatio <= 0.78)) {
      const targetSignal: AffectiveSignal = pause >= 0.42 ? 'mental_overload' : 'tiredness';
      return { signal: targetSignal, boostConfidence: 0.68, voiceUsed: true };
    }

    // 2. Vacilación marcada + pausas largas con duda textual
    if (paceRatio <= 0.84 && pauseIncrease >= 0.12 && cleanText.includes('?')) {
      return { signal: 'confusion', boostConfidence: 0.65, voiceUsed: true };
    }

    // 3. Ritmo vivo + energía alta + variabilidad vocal clara
    if (paceRatio >= 1.2 && rmsRatio >= 1.18 && pitchVarRatio >= 1.18) {
      if (hasProblemWording) {
        return { signal: 'frustration', boostConfidence: 0.7, voiceUsed: true };
      }
      if (hasPositiveWording) {
        return { signal: 'enthusiasm', boostConfidence: 0.67, voiceUsed: true };
      }
    }

    // Turno neutro: actualizar suavemente la línea base relativa de esa sesión en RAM
    const alpha = 0.28;
    this.vocalBaselines.set(key, {
      avgWps: wps ? prevBase.avgWps * (1 - alpha) + wps * alpha : prevBase.avgWps,
      avgPauseRatio: prevBase.avgPauseRatio * (1 - alpha) + pause * alpha,
      avgRmsMean: rms ? prevBase.avgRmsMean * (1 - alpha) + rms * alpha : prevBase.avgRmsMean,
      avgPitchVar: pitchVar !== undefined ? prevBase.avgPitchVar * (1 - alpha) + pitchVar * alpha : prevBase.avgPitchVar,
      sampleCount: prevBase.sampleCount + 1,
      updatedAtMs: nowMs
    });

    return { signal: null, boostConfidence: 0, voiceUsed: false };
  }

  public evaluateTurn(
    sessionKey: string,
    input: IAffectiveTurnInput,
    options?: { enabled?: boolean; enableVoiceProsody?: boolean }
  ): IConversationAdaptation {
    const key = String(sessionKey || 'default').trim() || 'default';
    if (!options?.enabled) {
      this.windows.delete(key);
      this.vocalBaselines.delete(key);
      return { ...NEUTRAL_ADAPTATION, suppressionReason: 'disabled' };
    }

    const nowMs = input.explicitContext?.nowMs ?? Date.now();
    const rawText = normalizeForMatch(input.text);
    if (!rawText) {
      return { ...NEUTRAL_ADAPTATION };
    }

    const allowVoiceProsody = Boolean(VOICE_PROSODY_PHASE2_ENABLED && options?.enableVoiceProsody === true);
    let voiceChannelUsed = false;

    // 1. Corrección explícita del usuario -> descarta al instante cualquier hipótesis previa
    const wantsDetailedExplicit = EXPLICIT_LENGTH_DETAILED_REGEX.test(rawText);
    const wantsShortExplicit = !wantsDetailedExplicit && EXPLICIT_LENGTH_SHORT_REGEX.test(rawText);
    const hasMetaCorrection = USER_META_CORRECTION_REGEX.test(rawText);
    const hasPriorHypothesis = this.windows.has(key);
    const isNegatedCorrectionOnActiveSession = hasPriorHypothesis && USER_NEGATED_STATE_REGEX.test(rawText);

    if (hasMetaCorrection || isNegatedCorrectionOnActiveSession) {
      this.windows.delete(key);
      if (wantsDetailedExplicit || wantsShortExplicit) {
        return this.buildOverrideOnly(wantsDetailedExplicit ? 'detailed' : 'short');
      }
      return {
        ...NEUTRAL_ADAPTATION,
        voiceChannelUsed,
        respectUserExplicitInstruction: true,
        suppressionReason: 'user_corrected'
      };
    }

    // 3. Pregunta definicional o metalingüística (ej. "¿Qué es la saturación mental?")
    if (DEFINITIONAL_OR_META_REGEX.test(rawText)) {
      return {
        ...NEUTRAL_ADAPTATION,
        voiceChannelUsed,
        suppressionReason: 'definitional_question'
      };
    }

    // 4. Retirar citas y menciones de terceros antes de puntuar léxico personal
    const { cleaned: unquotedText, hadQuotedOrThirdParty } = stripQuotedAndThirdPartyText(rawText);
    if (!unquotedText) {
      if (wantsDetailedExplicit || wantsShortExplicit) {
        return this.buildOverrideOnly(wantsDetailedExplicit ? 'detailed' : 'short');
      }
      return {
        ...NEUTRAL_ADAPTATION,
        voiceChannelUsed,
        suppressionReason: hadQuotedOrThirdParty ? 'quoted_or_third_party' : 'neutral'
      };
    }

    // 5. Detección de negaciones de estado explícitas dentro del texto no citado
    let textWithoutNegations = unquotedText;
    let hadNegatedAffect = false;
    textWithoutNegations = textWithoutNegations.replace(NEGATED_AFFECT_CLAUSE_REGEX, () => {
      hadNegatedAffect = true;
      return ' ';
    });
    textWithoutNegations = textWithoutNegations.replace(/\s+/g, ' ').trim();

    // 6. Ironía / broma: bloquea inferencias negativas
    const hasIronyOrJoke = IRONY_OR_JOKING_REGEX.test(unquotedText);

    // 6b. Señales mixtas opuestas en el mismo turno -> ambigüedad (mantener neutral)
    if (
      POSITIVE_AFFECT_STEM_REGEX.test(textWithoutNegations) &&
      NEGATIVE_AFFECT_STEM_REGEX.test(textWithoutNegations)
    ) {
      this.windows.delete(key);
      if (wantsDetailedExplicit || wantsShortExplicit) {
        return this.buildOverrideOnly(wantsDetailedExplicit ? 'detailed' : 'short');
      }
      return {
        ...NEUTRAL_ADAPTATION,
        voiceChannelUsed,
        suppressionReason: 'ambiguous'
      };
    }

    // 7. Puntuación determinista por señal (sin puntuación suelta, longitud corta ni horario)
    const scores = new Map<AffectiveSignal, number>();
    for (const spec of SIGNAL_SPECS) {
      if (hasIronyOrJoke && spec.signal !== 'enthusiasm') {
        continue;
      }
      if (hasIronyOrJoke && spec.signal === 'enthusiasm' && /\b(?:sarcasmo|ir[oó]nico|es\s+broma|de\s+broma|es\s+co[nñ]a|s[ií]\s+claro)\b/i.test(unquotedText)) {
        continue;
      }

      let score = 0;
      for (const re of spec.strongPatterns) {
        if (re.test(textWithoutNegations)) {
          score = Math.max(score, 0.85);
        }
      }
      for (const re of spec.moderatePatterns) {
        if (re.test(textWithoutNegations)) {
          score = Math.max(score, 0.66);
        }
      }

      // Refuerzo por contexto explícito de errores repetidos (nunca solo por telemetría aislada)
      if (
        spec.signal === 'frustration' &&
        ((input.explicitContext?.recentToolErrors ?? 0) >= 2 || (input.explicitContext?.recentRetries ?? 0) >= 2)
      ) {
        const hasProblemContext =
          /\b(?:falla|fallo|error|no\s+va|no\s+funciona|no\s+sale|atascad[oa]|otra\s+vez|sigue\s+sin)\b/i.test(
            textWithoutNegations
          );
        if (hasProblemContext) {
          score = Math.min(0.95, Math.max(score, 0.42) + 0.34);
        }
      }

      if (score > 0) {
        scores.set(spec.signal, score);
      }
    }

    // 8. Fusión Fase 2 (Voz relativa en RAM): solo cuando está autorizada y el texto NO niega/cita/bromea
    if (allowVoiceProsody && !hadNegatedAffect && !hasIronyOrJoke && !hadQuotedOrThirdParty) {
      const acoustic = this.evaluateAcousticSignals(key, input.voiceSignals, textWithoutNegations, nowMs);
      if (acoustic.voiceUsed && acoustic.signal) {
        voiceChannelUsed = true;
        const prevScore = scores.get(acoustic.signal) ?? 0;
        scores.set(acoustic.signal, Math.max(prevScore, acoustic.boostConfidence));
      }
    }

    // Decaimiento de ventana de sesión solo si no hubo negación/broma/corrección
    if (scores.size === 0) {
      if (hadNegatedAffect || hasIronyOrJoke || hadQuotedOrThirdParty) {
        if (wantsDetailedExplicit || wantsShortExplicit) {
          return this.buildOverrideOnly(wantsDetailedExplicit ? 'detailed' : 'short');
        }
        return {
          ...NEUTRAL_ADAPTATION,
          voiceChannelUsed,
          suppressionReason: hasIronyOrJoke
            ? 'irony_or_joking'
            : hadNegatedAffect
              ? 'negated'
              : 'quoted_or_third_party'
        };
      }

      const prev = this.windows.get(key);
      if (prev && nowMs - prev.updatedAtMs <= SESSION_TTL_MS && prev.turnsRemaining > 0) {
        const decayed = Number((prev.confidence * 0.78).toFixed(2));
        if (decayed >= CONFIDENCE_THRESHOLD) {
          this.windows.set(key, {
            signal: prev.signal,
            confidence: decayed,
            updatedAtMs: nowMs,
            turnsRemaining: prev.turnsRemaining - 1
          });
          return this.finalizeAdaptation(prev.signal, decayed, wantsDetailedExplicit, wantsShortExplicit, voiceChannelUsed);
        }
      }
      this.windows.delete(key);

      if (wantsDetailedExplicit || wantsShortExplicit) {
        return this.buildOverrideOnly(wantsDetailedExplicit ? 'detailed' : 'short');
      }
      return {
        ...NEUTRAL_ADAPTATION,
        voiceChannelUsed,
        suppressionReason: 'ambiguous'
      };
    }

    // Comprobar ambigüedad por señales en conflicto
    const sorted = Array.from(scores.entries()).sort((a, b) => b[1] - a[1]);
    const [topSignal, topScore] = sorted[0];
    if (sorted.length > 1) {
      const secondScore = sorted[1][1];
      const conflictingValence =
        (topSignal === 'enthusiasm' && sorted[1][0] !== 'enthusiasm') ||
        (topSignal !== 'enthusiasm' && sorted[1][0] === 'enthusiasm');
      if (topScore - secondScore < AMBIGUITY_GAP_THRESHOLD && (conflictingValence || topScore < 0.8)) {
        this.windows.delete(key);
        if (wantsDetailedExplicit || wantsShortExplicit) {
          return this.buildOverrideOnly(wantsDetailedExplicit ? 'detailed' : 'short');
        }
        return {
          ...NEUTRAL_ADAPTATION,
          voiceChannelUsed: false,
          suppressionReason: 'ambiguous'
        };
      }
    }

    if (topScore < CONFIDENCE_THRESHOLD) {
      if (wantsDetailedExplicit || wantsShortExplicit) {
        return this.buildOverrideOnly(wantsDetailedExplicit ? 'detailed' : 'short');
      }
      return {
        ...NEUTRAL_ADAPTATION,
        voiceChannelUsed: false,
        suppressionReason: 'ambiguous'
      };
    }

    this.windows.set(key, {
      signal: topSignal,
      confidence: topScore,
      updatedAtMs: nowMs,
      turnsRemaining: SESSION_MAX_TURNS
    });

    return this.finalizeAdaptation(topSignal, topScore, wantsDetailedExplicit, wantsShortExplicit, voiceChannelUsed);
  }

  private buildOverrideOnly(mode: 'detailed' | 'short'): IConversationAdaptation {
    const base: Omit<IConversationAdaptation, 'promptBlock'> = {
      active: true,
      candidateSignal: null,
      confidence: 1,
      toneDirective: 'Directo y respetuoso con la petición del usuario',
      lengthDirective: 'user_override',
      detailLevel: 'user_override',
      maxQuestions: mode === 'short' ? 1 : 2,
      proactivityLevel: 'normal',
      ttsRateMultiplier: 1.0,
      respectUserExplicitInstruction: true,
      voiceChannelUsed: false,
      suppressionReason: 'explicit_override'
    };
    return {
      ...base,
      promptBlock: [
        '- Preferencia explícita del usuario en este turno:',
        mode === 'detailed'
          ? '  * Desarrolla la explicación con detalle completo y pasos claros tal como pidió el usuario.'
          : '  * Mantén la respuesta muy breve y directa tal como pidió el usuario.'
      ].join('\n')
    };
  }

  private finalizeAdaptation(
    signal: AffectiveSignal,
    confidence: number,
    wantsDetailedExplicit: boolean,
    wantsShortExplicit: boolean,
    voiceChannelUsed: boolean
  ): IConversationAdaptation {
    const spec = SIGNAL_SPECS.find((s) => s.signal === signal);
    if (!spec) {
      return { ...NEUTRAL_ADAPTATION };
    }

    const base: Omit<IConversationAdaptation, 'promptBlock'> = {
      active: true,
      candidateSignal: signal,
      confidence,
      toneDirective: spec.adaptation.toneDirective,
      lengthDirective: wantsDetailedExplicit
        ? 'user_override'
        : wantsShortExplicit
          ? 'user_override'
          : spec.adaptation.lengthDirective,
      detailLevel: wantsDetailedExplicit
        ? 'user_override'
        : wantsShortExplicit
          ? 'user_override'
          : spec.adaptation.detailLevel,
      maxQuestions: spec.adaptation.maxQuestions,
      proactivityLevel: spec.adaptation.proactivityLevel,
      ttsRateMultiplier: spec.adaptation.ttsRateMultiplier,
      respectUserExplicitInstruction: wantsDetailedExplicit || wantsShortExplicit,
      voiceChannelUsed
    };

    return {
      ...base,
      promptBlock: buildDiscreetPromptBlock(base)
    };
  }
}

export const affectiveSessionEngine = new AffectiveSessionEngine();
