import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import { eventBus } from '../genesis-core/event-bus';
import { isEmotionalLabelOrDiagnosis } from '../persona-engine/affective-cues';
import {
  IExplicitPreferenceUpdate,
  IObserveInteractionInput,
  IUserModelManager,
  IUserObservation,
  IUserProfile,
  IUserRoutine,
  IVocabularyItem
} from './user-profile';

const MAX_OBSERVATIONS = 300;
const MAX_VOCABULARY_ITEMS = 30;
const MAX_CUSTOM_NOTES = 20;

const SLANG_AND_CLOSENESS_LEXICON: ReadonlyArray<string> = [
  'tio', 'tia', 'crack', 'brutal', 'guay', 'venga', 'ostras', 'jaja', 'jeje',
  'currar', 'curro', 'de locos', 'mola', 'mole', 'colega', 'compi', 'tronco',
  'buenas', 'que pasa', 'echame un cable', 'al lio', 'a tope', 'flipas',
  'macho', 'genial', 'perfecto', 'vale', 'na'
];

interface StyleRule {
  pattern: RegExp;
  apply: (profile: IUserProfile) => string;
}

const STYLE_RULES: ReadonlyArray<StyleRule> = [
  {
    pattern: /\b(al grano|resumelo|resumido|mas corto|en pocas palabras|sin rodeos|breve)\b/i,
    apply: (p) => {
      p.toneProfile.preferredLength = 'conciso';
      p.toneProfile.directness = 'directo';
      return 'Prefiere respuestas directas y concisas';
    }
  },
  {
    pattern: /\b(paso a paso|con detalle|explicame bien|detallado|a fondo)\b/i,
    apply: (p) => {
      p.toneProfile.preferredLength = 'detallado';
      p.toneProfile.directness = 'didactico';
      return 'Prefiere explicaciones detalladas paso a paso';
    }
  },
  {
    pattern: /\b(en codigo|nivel tecnico|arquitectura|typescript|sin adornos)\b/i,
    apply: (p) => {
      p.communicationPreference.format = 'detailed_technical';
      return 'Prefiere enfoque técnico';
    }
  },
  {
    pattern: /\b(vinetas|bullets|lista resumida|resumen ejecutivo)\b/i,
    apply: (p) => {
      p.communicationPreference.format = 'bullet_points_executive';
      return 'Prefiere resúmenes en lista/viñetas';
    }
  },
  {
    pattern: /\b(tuteame|hablame de tu|mas cercano|como un colega|natural)\b/i,
    apply: (p) => {
      p.toneProfile.closeness = 'cercano';
      return 'Prefiere trato cercano de tú';
    }
  },
  {
    pattern: /\b(mas formal|de usted|tono serio|corporativo)\b/i,
    apply: (p) => {
      p.toneProfile.closeness = 'formal';
      return 'Prefiere tono formal';
    }
  }
];

const TOPIC_LEXICON: ReadonlyArray<{ topic: string; keywords: string[] }> = [
  { topic: 'voz y audio', keywords: ['voz', 'whisper', 'voicestudio', 'audio', 'microfono', 'tts', 'stt', 'clonar'] },
  { topic: 'diseno y ui', keywords: ['ui', 'logo', 'icono', 'orbe', 'pantalla', 'interfaz', 'color', 'estilo'] },
  { topic: 'seguridad y accesos', keywords: ['token', 'semilla', 'contrasena', 'permiso', 'consentimiento', 'seguridad', 'auth'] },
  { topic: 'codigo y arquitectura', keywords: ['typescript', 'electron', 'nextjs', 'pipeline', 'api', 'codigo', 'test', 'bug'] },
  { topic: 'memoria y habitos', keywords: ['memoria', 'recordar', 'habito', 'rutina', 'preferencia', 'reunion'] }
];

const TIME_SLOTS: ReadonlyArray<{ label: string; range: string; start: number; end: number }> = [
  { label: 'Actividad nocturna / madrugada', range: '00:00-06:59', start: 0, end: 6 },
  { label: 'Sesiones de mañana', range: '07:00-12:59', start: 7, end: 12 },
  { label: 'Sesiones de tarde', range: '13:00-19:59', start: 13, end: 19 },
  { label: 'Sesiones de noche', range: '20:00-23:59', start: 20, end: 23 }
];

function normalizeText(text: string): string {
  return (text || '')
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '');
}

function escapeRegExp(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

function upsertVocabularyItem(list: IVocabularyItem[], phrase: string, nowIso: string): void {
  const existing = list.find((item) => item.phrase === phrase);
  if (existing) {
    existing.count += 1;
    existing.lastSeenAt = nowIso;
  } else {
    list.push({ phrase, count: 1, lastSeenAt: nowIso });
  }
  list.sort((a, b) => b.count - a.count || b.lastSeenAt.localeCompare(a.lastSeenAt));
  if (list.length > MAX_VOCABULARY_ITEMS) {
    list.length = MAX_VOCABULARY_ITEMS;
  }
}

export class UserModelManager implements IUserModelManager {
  private baseDir: string = '';
  private profileFilePath: string = '';
  private observationsFilePath: string = '';

  constructor(options?: { baseDir?: string }) {
    this.initStorageDir(options?.baseDir);
  }

  private initStorageDir(customDir?: string): void {
    const candidates = customDir
      ? [customDir]
      : [
          path.join(
            process.env.APPDATA ||
              (process.platform === 'darwin'
                ? path.join(os.homedir(), 'Library/Application Support')
                : path.join(os.homedir(), '.config')),
            'alpha-addiction',
            'user-model'
          ),
          path.join(process.cwd(), '.alpha-data', 'user-model')
        ];

    for (const dir of candidates) {
      try {
        if (!fs.existsSync(dir)) {
          fs.mkdirSync(dir, { recursive: true });
        }
        this.baseDir = dir;
        this.profileFilePath = path.join(dir, 'user-profile.json');
        this.observationsFilePath = path.join(dir, 'user-observations.json');
        return;
      } catch {
        // Probar siguiente ruta con permisos de escritura
      }
    }
  }

  /**
   * Permite redirigir el almacenamiento a un directorio temporal en tests automatizados.
   */
  public setStorageDirForTests(dirPath: string): void {
    this.initStorageDir(dirPath);
  }

  private defaultProfile(userId: string, name = 'Usuario'): IUserProfile {
    return {
      userId,
      name,
      communicationPreference: {
        format: 'conversational_friendly',
        languagePreference: 'es-ES',
        estimatedReadingSpeedWordsPerMinute: 200
      },
      toneProfile: {
        closeness: 'cercano',
        preferredLength: 'equilibrado',
        directness: 'directo',
        usesHumor: false
      },
      vocabulary: {
        slangAndPhrases: [],
        recurringTopics: [],
        customNotes: []
      },
      inferredHabits: {
        peakActivityHourStart: 9,
        peakActivityHourEnd: 21,
        preferredPlatforms: ['desktop'],
        activeHoursHistogram: {},
        routines: []
      },
      businessGoals: [
        {
          id: 'goal_alpha_core',
          description: 'Evolucionar Alpha Genesis Lab como asistente personal autónomo',
          priority: 'high',
          status: 'in_progress'
        }
      ],
      detectedPatterns: [],
      interactionCount: 0,
      updatedAt: new Date().toISOString()
    };
  }

  private normalizeProfile(raw: Partial<IUserProfile>, userId: string): IUserProfile {
    const def = this.defaultProfile(userId, raw.name || 'Usuario');
    const goals = Array.isArray(raw.businessGoals)
      ? raw.businessGoals.map((g) =>
          g.description === 'Revisar objetivos semanales de Alpha Addiction'
            ? { ...g, description: def.businessGoals[0].description }
            : g
        )
      : def.businessGoals;

    return {
      userId: raw.userId || userId,
      name: raw.name || def.name,
      communicationPreference: {
        ...def.communicationPreference,
        ...(raw.communicationPreference || {})
      },
      toneProfile: {
        ...def.toneProfile,
        ...(raw.toneProfile || {})
      },
      vocabulary: {
        slangAndPhrases: Array.isArray(raw.vocabulary?.slangAndPhrases) ? raw.vocabulary!.slangAndPhrases : [],
        recurringTopics: Array.isArray(raw.vocabulary?.recurringTopics) ? raw.vocabulary!.recurringTopics : [],
        customNotes: Array.isArray(raw.vocabulary?.customNotes) ? raw.vocabulary!.customNotes : []
      },
      inferredHabits: {
        ...def.inferredHabits,
        ...(raw.inferredHabits || {}),
        preferredPlatforms: Array.isArray(raw.inferredHabits?.preferredPlatforms)
          ? raw.inferredHabits!.preferredPlatforms
          : def.inferredHabits.preferredPlatforms,
        activeHoursHistogram: raw.inferredHabits?.activeHoursHistogram || {},
        routines: Array.isArray(raw.inferredHabits?.routines) ? raw.inferredHabits!.routines : []
      },
      businessGoals: goals,
      detectedPatterns: Array.isArray(raw.detectedPatterns) ? raw.detectedPatterns : [],
      ...(raw.styleClone ? { styleClone: raw.styleClone } : {}),
      interactionCount: typeof raw.interactionCount === 'number' ? raw.interactionCount : 0,
      updatedAt: raw.updatedAt || def.updatedAt
    };
  }

  /**
   * Obtiene el perfil dinámico actual del usuario.
   */
  public async getProfile(userId: string): Promise<IUserProfile> {
    try {
      if (this.profileFilePath && fs.existsSync(this.profileFilePath)) {
        const fileContent = fs.readFileSync(this.profileFilePath, 'utf-8');
        const parsed = JSON.parse(fileContent) as Partial<IUserProfile>;
        if (!parsed.userId || parsed.userId === userId) {
          return this.normalizeProfile(parsed, userId);
        }
      }
    } catch (err) {
      console.error('❌ [UserModelManager] Failed to read user profile:', err);
    }

    const def = this.defaultProfile(userId);
    await this.saveProfile(def);
    return def;
  }

  /**
   * Guarda los cambios del perfil del usuario.
   */
  public async saveProfile(profile: IUserProfile): Promise<void> {
    if (!this.profileFilePath) return;
    try {
      profile.updatedAt = new Date().toISOString();
      if (!fs.existsSync(this.baseDir)) {
        fs.mkdirSync(this.baseDir, { recursive: true });
      }
      fs.writeFileSync(this.profileFilePath, JSON.stringify(profile, null, 2), 'utf-8');
    } catch (err) {
      console.error('❌ [UserModelManager] Failed to write user profile:', err);
    }
  }

  /**
   * Agrega una observación pasiva al log de comportamiento (acotado en tamaño).
   */
  public async addObservation(observation: IUserObservation): Promise<void> {
    if (!this.observationsFilePath) return;
    if (
      isEmotionalLabelOrDiagnosis(observation.inferredValue) ||
      /^(emotion|mood|affective|sentiment|diagnosis):/i.test(String(observation.inferredValue || '').trim())
    ) {
      return;
    }
    try {
      let observations: IUserObservation[] = [];
      if (fs.existsSync(this.observationsFilePath)) {
        const fileContent = fs.readFileSync(this.observationsFilePath, 'utf-8');
        observations = JSON.parse(fileContent) as IUserObservation[];
      }
      observations.push(observation);
      if (observations.length > MAX_OBSERVATIONS) {
        observations = observations.slice(-MAX_OBSERVATIONS);
      }
      fs.writeFileSync(this.observationsFilePath, JSON.stringify(observations, null, 2), 'utf-8');
    } catch (err) {
      console.error('❌ [UserModelManager] Failed to add observation:', err);
    }
  }

  /**
   * Analiza de forma pasiva y sin llamadas LLM cada mensaje del usuario para
   * aprender jerga, temas recurrentes, preferencias de estilo y horarios de uso.
   */
  public async observeInteraction(input: IObserveInteractionInput): Promise<IUserProfile> {
    const profile = await this.getProfile(input.userId);
    const now = input.timestamp instanceof Date ? input.timestamp : new Date();
    const nowIso = now.toISOString();
    const normalized = normalizeText(input.message);
    const observationsToLog: IUserObservation[] = [];

    if (input.userName && input.userName.trim()) {
      profile.name = input.userName.trim();
    }

    profile.interactionCount += 1;

    // 1. Plataforma y horario activo
    if (input.platform && !profile.inferredHabits.preferredPlatforms.includes(input.platform)) {
      profile.inferredHabits.preferredPlatforms.push(input.platform);
    }

    const hour = now.getHours();
    const hourKey = String(hour);
    profile.inferredHabits.activeHoursHistogram[hourKey] =
      (profile.inferredHabits.activeHoursHistogram[hourKey] || 0) + 1;

    this.recomputePeakHoursAndRoutines(profile);

    observationsToLog.push({
      id: `obs_hour_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
      timestamp: nowIso,
      userId: input.userId,
      observedAction: 'active_session',
      inferredValue: `hour:${hour}`,
      confidence: 0.9
    });

    // 2. Detección de jerga, expresiones coloquiales y humor
    let slangHits = 0;
    for (const phrase of SLANG_AND_CLOSENESS_LEXICON) {
      const regex = new RegExp(`\\b${escapeRegExp(phrase)}\\b`, 'i');
      if (regex.test(normalized)) {
        slangHits += 1;
        upsertVocabularyItem(profile.vocabulary.slangAndPhrases, phrase, nowIso);
        if (phrase === 'jaja' || phrase === 'jeje') {
          profile.toneProfile.usesHumor = true;
        }
      }
    }

    if (slangHits > 0 && profile.toneProfile.closeness === 'formal') {
      profile.toneProfile.closeness = 'equilibrado';
    } else if (slangHits >= 1 && profile.vocabulary.slangAndPhrases.length >= 2) {
      profile.toneProfile.closeness = 'cercano';
    }

    // 3. Reglas explícitas de estilo o formato detectadas en el lenguaje natural
    for (const rule of STYLE_RULES) {
      if (rule.pattern.test(normalized)) {
        const patternLabel = rule.apply(profile);
        if (!profile.detectedPatterns.includes(patternLabel)) {
          profile.detectedPatterns.push(patternLabel);
        }
        observationsToLog.push({
          id: `obs_style_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
          timestamp: nowIso,
          userId: input.userId,
          observedAction: 'behavior_pattern',
          inferredValue: patternLabel,
          confidence: 0.9
        });
      }
    }

    // 4. Temas recurrentes de conversación
    for (const entry of TOPIC_LEXICON) {
      const matched = entry.keywords.some((kw) => new RegExp(`\\b${escapeRegExp(kw)}\\b`, 'i').test(normalized));
      if (matched) {
        upsertVocabularyItem(profile.vocabulary.recurringTopics, entry.topic, nowIso);
      }
    }

    // Guardar observaciones en lote y persistir perfil
    for (const obs of observationsToLog) {
      await this.addObservation(obs);
    }

    await this.saveProfile(profile);
    this.publishEvent('user-model:updated', {
      userId: profile.userId,
      interactionCount: profile.interactionCount,
      closeness: profile.toneProfile.closeness
    });

    return profile;
  }

  private recomputePeakHoursAndRoutines(profile: IUserProfile): void {
    const histogram = profile.inferredHabits.activeHoursHistogram;
    const entries = Object.entries(histogram)
      .map(([h, count]) => ({ hour: Number(h), count: Number(count) }))
      .filter((e) => !Number.isNaN(e.hour) && e.count > 0);

    const total = entries.reduce((sum, e) => sum + e.count, 0);
    if (total === 0) return;

    // Franja principal basada en las horas con mayor actividad
    const significant = entries.filter((e) => e.count >= 2 || total < 4);
    const pool = significant.length > 0 ? significant : entries;
    const hours = pool.map((e) => e.hour);
    profile.inferredHabits.peakActivityHourStart = Math.min(...hours);
    profile.inferredHabits.peakActivityHourEnd = Math.max(...hours);

    // Rutinas por tramo horario cuando haya suficiente señal (>= 3 mensajes)
    if (total >= 3) {
      const routines: IUserRoutine[] = [];
      for (const slot of TIME_SLOTS) {
        const slotCount = entries
          .filter((e) => e.hour >= slot.start && e.hour <= slot.end)
          .reduce((sum, e) => sum + e.count, 0);
        if (slotCount > 0) {
          const confidence = Number(Math.min(0.95, slotCount / total).toFixed(2));
          if (confidence >= 0.25) {
            routines.push({
              label: slot.label,
              typicalHourRange: slot.range,
              confidence
            });
          }
        }
      }
      routines.sort((a, b) => b.confidence - a.confidence);
      profile.inferredHabits.routines = routines;
    }
  }

  /**
   * Actualiza preferencias explícitas indicadas por el usuario o invocadas desde BrainOS.
   */
  public async updateExplicitPreferences(update: IExplicitPreferenceUpdate): Promise<IUserProfile> {
    const userId = update.userId || 'alberto_genesis_id';
    const profile = await this.getProfile(userId);

    if (update.name && update.name.trim()) {
      profile.name = update.name.trim();
    }
    if (update.closeness) {
      profile.toneProfile.closeness = update.closeness;
    }
    if (update.preferredLength) {
      profile.toneProfile.preferredLength = update.preferredLength;
    }
    if (update.directness) {
      profile.toneProfile.directness = update.directness;
    }
    if (typeof update.usesHumor === 'boolean') {
      profile.toneProfile.usesHumor = update.usesHumor;
    }
    if (update.format) {
      profile.communicationPreference.format = update.format;
    }
    if (update.note && update.note.trim()) {
      const cleanNote = update.note.trim();
      if (!isEmotionalLabelOrDiagnosis(cleanNote) && !profile.vocabulary.customNotes.includes(cleanNote)) {
        profile.vocabulary.customNotes.push(cleanNote);
        if (profile.vocabulary.customNotes.length > MAX_CUSTOM_NOTES) {
          profile.vocabulary.customNotes = profile.vocabulary.customNotes.slice(-MAX_CUSTOM_NOTES);
        }
      }
    }
    if (update.addGoal && update.addGoal.description.trim() && !isEmotionalLabelOrDiagnosis(update.addGoal.description)) {
      profile.businessGoals.push({
        id: `goal_${Date.now()}`,
        description: update.addGoal.description.trim(),
        priority: update.addGoal.priority || 'normal',
        status: 'in_progress'
      });
    }

    await this.saveProfile(profile);
    this.publishEvent('user-model:preferences-updated', { userId: profile.userId });
    return profile;
  }

  /**
   * Refina el perfil consolidando observaciones mediante thresholds estadísticos.
   */
  public async consolidateUserProfile(userId: string): Promise<IUserProfile> {
    const profile = await this.getProfile(userId);
    try {
      if (this.observationsFilePath && fs.existsSync(this.observationsFilePath)) {
        const fileContent = fs.readFileSync(this.observationsFilePath, 'utf-8');
        const observations = JSON.parse(fileContent) as IUserObservation[];
        const userObs = observations.filter((o) => o.userId === userId && o.confidence > 0.7);

        const patterns = userObs
          .filter((o) => o.observedAction === 'behavior_pattern' && !isEmotionalLabelOrDiagnosis(o.inferredValue))
          .map((o) => o.inferredValue);

        profile.detectedPatterns = Array.from(new Set([...profile.detectedPatterns, ...patterns])).filter(
          (p) => !isEmotionalLabelOrDiagnosis(p)
        );
        this.recomputePeakHoursAndRoutines(profile);
        await this.saveProfile(profile);
      }
    } catch (err) {
      console.error('❌ [UserModelManager] Failed to consolidate profile:', err);
    }
    return profile;
  }

  /**
   * Construye un bloque compacto con la identidad, tono, jerga y rutinas del usuario
   * para inyectarlo en PersonaEngine / BrainOS sin inflar el prompt.
   */
  public async buildPromptContext(userId: string): Promise<string> {
    const profile = await this.getProfile(userId);
    const lines: string[] = [
      `Usuario principal: ${profile.name} (Idioma: ${profile.communicationPreference.languagePreference})`,
      `Estilo y cercanía: trato ${profile.toneProfile.closeness}, longitud ${profile.toneProfile.preferredLength}, enfoque ${profile.toneProfile.directness}, formato ${profile.communicationPreference.format}${profile.toneProfile.usesHumor ? ', admite humor ligero y cómplice' : ''}.`,
      `Franja habitual de actividad: ${String(profile.inferredHabits.peakActivityHourStart).padStart(2, '0')}:00-${String(profile.inferredHabits.peakActivityHourEnd).padStart(2, '0')}:00h.`
    ];

    if (profile.inferredHabits.routines.length > 0) {
      const topRoutines = profile.inferredHabits.routines
        .slice(0, 2)
        .map((r) => `${r.label} (${r.typicalHourRange})`)
        .join(', ');
      lines.push(`Rutinas observadas: ${topRoutines}.`);
    }

    if (profile.vocabulary.slangAndPhrases.length > 0) {
      const topSlang = profile.vocabulary.slangAndPhrases
        .slice(0, 6)
        .map((s) => `"${s.phrase}"`)
        .join(', ');
      lines.push(`Expresiones y jerga habitual del usuario (entiéndelas y úsalas con naturalidad sin forzar): ${topSlang}.`);
    }

    if (profile.vocabulary.recurringTopics.length > 0) {
      const topTopics = profile.vocabulary.recurringTopics
        .slice(0, 5)
        .map((t) => t.phrase)
        .join(', ');
      lines.push(`Temas frecuentes: ${topTopics}.`);
    }

    if (profile.vocabulary.customNotes.length > 0) {
      lines.push(`Preferencias explícitas: ${profile.vocabulary.customNotes.slice(-5).join(' | ')}.`);
    }

    if (profile.styleClone?.summaryText) {
      lines.push(`Clonador de Estilo (correos/mensajes del usuario): ${profile.styleClone.summaryText}`);
    }

    const activeGoals = profile.businessGoals.filter((g) => g.status !== 'achieved').slice(0, 3);
    if (activeGoals.length > 0) {
      lines.push(`Metas activas: ${activeGoals.map((g) => g.description).join('; ')}.`);
    }

    return lines.join('\n');
  }

  /**
   * Analiza textos reales escritos por el usuario (emails, presupuestos, WhatsApps)
   * y destila su firma de saludo, cierre, longitud y tono para redactar como él.
   */
  public async extractStyleFromSamples(userId: string, samples: string[]): Promise<IUserProfile> {
    const cleanSamples = (samples || []).map((s) => String(s || '').trim()).filter((s) => s.length >= 12);
    if (cleanSamples.length === 0) {
      throw new Error('Incluye al menos un ejemplo real de email o mensaje para clonar tu estilo.');
    }

    const profile = await this.getProfile(userId);
    let totalWords = 0;
    let emojiHits = 0;
    let formalHits = 0;
    let informalHits = 0;
    const greetings: string[] = [];
    const closings: string[] = [];

    for (const s of cleanSamples) {
      const lines = s.split(/\r?\n/).map((l) => l.trim()).filter(Boolean);
      totalWords += s.split(/\s+/).length;
      if (/[\u{1F300}-\u{1FAFF}]/u.test(s)) emojiHits += 1;
      if (/\b(estimado|atentamente|cordialmente|le\s+saluda|su\s+disposici[oó]n)\b/i.test(s)) formalHits += 1;
      if (/\b(hola|buenas|ey|qué\s+tal|genial|un\s+abrazo|graciass?|vale)\b/i.test(s)) informalHits += 1;

      if (lines[0] && lines[0].length <= 45) greetings.push(lines[0]);
      if (lines.length >= 2 && lines[lines.length - 1].length <= 50) {
        closings.push(lines[lines.length - 1]);
      }
    }

    const avgWords = Math.round(totalWords / cleanSamples.length);
    const detectedLength = avgWords <= 35 ? 'conciso' : avgWords >= 95 ? 'detallado' : 'equilibrado';
    const detectedCloseness =
      formalHits > informalHits ? 'formal' : informalHits > formalHits ? 'cercano' : 'equilibrado';
    const typicalGreeting = greetings[0] || undefined;
    const typicalClosing = closings[0] || undefined;
    const usesEmojis = emojiHits > 0;

    const parts = [
      `Tono ${detectedCloseness}, extensión media ${avgWords} palabras (${detectedLength})`,
      typicalGreeting ? `suele empezar con "${typicalGreeting}"` : '',
      typicalClosing ? `suele cerrar con "${typicalClosing}"` : '',
      usesEmojis ? 'admite emojis discretos' : 'sin emojis habituales'
    ].filter(Boolean);

    profile.toneProfile.closeness = detectedCloseness;
    profile.toneProfile.preferredLength = detectedLength;
    profile.styleClone = {
      detectedCloseness,
      detectedLength,
      ...(typicalGreeting ? { typicalGreeting } : {}),
      ...(typicalClosing ? { typicalClosing } : {}),
      usesEmojis,
      sampleCount: cleanSamples.length,
      summaryText: parts.join(', ')
    };
    await this.saveProfile(profile);
    this.publishEvent('user-model:style-cloned', { userId, sampleCount: cleanSamples.length });
    return profile;
  }

  /**
   * Restablece los hábitos y vocabulario aprendidos manteniendo el perfil base.
   */
  public async resetProfile(userId: string): Promise<IUserProfile> {
    const fresh = this.defaultProfile(userId);
    await this.saveProfile(fresh);
    if (this.observationsFilePath && fs.existsSync(this.observationsFilePath)) {
      try {
        fs.writeFileSync(this.observationsFilePath, '[]', 'utf-8');
      } catch {}
    }
    this.publishEvent('user-model:reset', { userId });
    return fresh;
  }

  private publishEvent(topic: string, payload: unknown): void {
    try {
      eventBus.publish(topic, payload);
    } catch {}
  }
}
