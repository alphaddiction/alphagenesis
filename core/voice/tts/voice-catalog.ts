import { ITTSVoiceDescriptor } from './types';

export const DEFAULT_ES_VOICE_ID = 'es-ES-AlvaroNeural';
export const DEFAULT_EN_VOICE_ID = 'en-US-AndrewMultilingualNeural';

export const DEFAULT_ALPHA_VOICES: ITTSVoiceDescriptor[] = [
  {
    id: 'es-ES-AlvaroNeural',
    name: 'Álvaro (España · Neural)',
    provider: 'edge-neural',
    providerVoiceName: 'es-ES-AlvaroNeural',
    language: 'es-ES',
    gender: 'male',
    tier: 'free',
    description: 'Voz masculina española cálida, natural y sin latencia alta. Ideal por defecto para Alpha.'
  },
  {
    id: 'es-ES-ElviraNeural',
    name: 'Elvira (España · Neural)',
    provider: 'edge-neural',
    providerVoiceName: 'es-ES-ElviraNeural',
    language: 'es-ES',
    gender: 'female',
    tier: 'free',
    description: 'Voz femenina española clara, profesional y natural.'
  },
  {
    id: 'es-ES-XimenaNeural',
    name: 'Ximena (España · Expresiva)',
    provider: 'edge-neural',
    providerVoiceName: 'es-ES-XimenaNeural',
    language: 'es-ES',
    gender: 'female',
    tier: 'free',
    description: 'Voz femenina española moderna y expresiva para conversación fluida.'
  },
  {
    id: 'es-MX-JorgeNeural',
    name: 'Jorge (Latinoamérica · Neural)',
    provider: 'edge-neural',
    providerVoiceName: 'es-MX-JorgeNeural',
    language: 'es-MX',
    gender: 'male',
    tier: 'free',
    description: 'Voz masculina neutra latinoamericana, pausada y nítida.'
  },
  {
    id: 'es-MX-DaliaNeural',
    name: 'Dalia (Latinoamérica · Neural)',
    provider: 'edge-neural',
    providerVoiceName: 'es-MX-DaliaNeural',
    language: 'es-MX',
    gender: 'female',
    tier: 'free',
    description: 'Voz femenina neutra latinoamericana con entonación amable.'
  },
  {
    id: 'en-US-AndrewMultilingualNeural',
    name: 'Andrew (Multilingual · Neural)',
    provider: 'edge-neural',
    providerVoiceName: 'en-US-AndrewMultilingualNeural',
    language: 'en-US',
    gender: 'male',
    tier: 'free',
    description: 'Voz masculina multilingüe muy natural (excelente en inglés y términos técnicos).'
  },
  {
    id: 'en-US-AvaMultilingualNeural',
    name: 'Ava (Multilingual · Neural)',
    provider: 'edge-neural',
    providerVoiceName: 'en-US-AvaMultilingualNeural',
    language: 'en-US',
    gender: 'female',
    tier: 'free',
    description: 'Voz femenina multilingüe fluida en inglés y español técnico.'
  },
  {
    id: 'en-US-AriaNeural',
    name: 'Aria (English US · Neural)',
    provider: 'edge-neural',
    providerVoiceName: 'en-US-AriaNeural',
    language: 'en-US',
    gender: 'female',
    tier: 'free',
    description: 'Voz femenina en inglés estadounidense natural.'
  },
  {
    id: 'gemini:Puck',
    name: 'Puck Studio HD (Gemini IA)',
    provider: 'gemini-tts',
    providerVoiceName: 'Puck',
    language: 'es-ES',
    gender: 'male',
    tier: 'pro',
    description: 'Voz masculina generativa de estudio HD (usa cuota del Gateway Gemini).'
  },
  {
    id: 'gemini:Fenrir',
    name: 'Fenrir Studio HD (Gemini IA)',
    provider: 'gemini-tts',
    providerVoiceName: 'Fenrir',
    language: 'es-ES',
    gender: 'male',
    tier: 'pro',
    description: 'Voz masculina profunda cinematográfica HD (usa cuota del Gateway Gemini).'
  },
  {
    id: 'gemini:Kore',
    name: 'Kore Studio HD (Gemini IA)',
    provider: 'gemini-tts',
    providerVoiceName: 'Kore',
    language: 'es-ES',
    gender: 'female',
    tier: 'pro',
    description: 'Voz femenina cálida de estudio HD (usa cuota del Gateway Gemini).'
  },
  {
    id: 'gemini:Aoede',
    name: 'Aoede Studio HD (Gemini IA)',
    provider: 'gemini-tts',
    providerVoiceName: 'Aoede',
    language: 'es-ES',
    gender: 'female',
    tier: 'pro',
    description: 'Voz femenina nítida HD para lecturas y briefings (usa cuota del Gateway Gemini).'
  },
  {
    id: 'gemini:Zephyr',
    name: 'Zephyr Studio HD (Gemini IA)',
    provider: 'gemini-tts',
    providerVoiceName: 'Zephyr',
    language: 'es-ES',
    gender: 'female',
    tier: 'pro',
    description: 'Voz dinámica y natural de estudio HD (usa cuota del Gateway Gemini).'
  }
];

export function resolveVoiceDescriptor(
  voiceId?: string,
  language?: string,
  catalog: ITTSVoiceDescriptor[] = DEFAULT_ALPHA_VOICES
): ITTSVoiceDescriptor {
  if (voiceId) {
    const exact = catalog.find((v) => v.id === voiceId || v.providerVoiceName === voiceId);
    if (exact) return exact;
  }

  const normalizedLang = (language || 'es-ES').toLowerCase();
  if (normalizedLang.startsWith('en')) {
    return catalog.find((v) => v.id === DEFAULT_EN_VOICE_ID) || catalog[0];
  }

  return catalog.find((v) => v.id === DEFAULT_ES_VOICE_ID) || catalog[0];
}
