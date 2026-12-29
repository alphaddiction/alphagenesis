/**
 * Modelo Cognitivo Dinámico de Usuario.
 *
 * Se actualiza de forma pasiva ante observaciones recogidas durante las
 * interacciones con Alpha y mediante preferencias explícitas del usuario.
 */
export type UserCloseness = 'formal' | 'equilibrado' | 'cercano';
export type UserPreferredLength = 'conciso' | 'equilibrado' | 'detallado';
export type UserDirectness = 'directo' | 'didactico';
export type UserPlatform = 'web' | 'mobile' | 'admin' | 'desktop';

export interface IUserToneProfile {
  closeness: UserCloseness;
  preferredLength: UserPreferredLength;
  directness: UserDirectness;
  usesHumor: boolean;
}

export interface IVocabularyItem {
  phrase: string;
  count: number;
  lastSeenAt: string;
}

export interface IUserVocabularyProfile {
  slangAndPhrases: IVocabularyItem[];
  recurringTopics: IVocabularyItem[];
  customNotes: string[];
}

export interface IUserRoutine {
  label: string;
  typicalHourRange: string;
  confidence: number; // 0.0 - 1.0
}

export interface IUserGoalItem {
  id: string;
  description: string;
  priority: 'low' | 'normal' | 'high';
  status: 'pending' | 'in_progress' | 'achieved';
}

export interface IStyleCloneSummary {
  detectedCloseness: UserCloseness;
  detectedLength: UserPreferredLength;
  typicalGreeting?: string;
  typicalClosing?: string;
  usesEmojis: boolean;
  sampleCount: number;
  summaryText: string;
}

export interface IUserProfile {
  userId: string;
  name: string;
  communicationPreference: {
    format: 'detailed_technical' | 'bullet_points_executive' | 'conversational_friendly';
    languagePreference: string; // ej: "es-ES"
    estimatedReadingSpeedWordsPerMinute: number;
  };
  toneProfile: IUserToneProfile;
  vocabulary: IUserVocabularyProfile;
  inferredHabits: {
    peakActivityHourStart: number; // 0-23
    peakActivityHourEnd: number;
    preferredPlatforms: UserPlatform[];
    activeHoursHistogram: Record<string, number>;
    routines: IUserRoutine[];
  };
  businessGoals: IUserGoalItem[];
  detectedPatterns: string[];
  styleClone?: IStyleCloneSummary;
  interactionCount: number;
  updatedAt: string;
}

export interface IUserObservation {
  id: string;
  timestamp: Date | string;
  userId: string;
  observedAction: string;
  inferredValue: string;
  confidence: number; // 0.0 - 1.0
}

export interface IObserveInteractionInput {
  userId: string;
  message: string;
  timestamp?: Date;
  platform?: UserPlatform;
  workspaceName?: string;
  userName?: string;
}

export interface IExplicitPreferenceUpdate {
  userId?: string;
  name?: string;
  closeness?: UserCloseness;
  preferredLength?: UserPreferredLength;
  directness?: UserDirectness;
  usesHumor?: boolean;
  format?: 'detailed_technical' | 'bullet_points_executive' | 'conversational_friendly';
  note?: string;
  addGoal?: {
    description: string;
    priority?: 'low' | 'normal' | 'high';
  };
}

export interface IUserModelManager {
  /**
   * Obtiene el perfil dinámico actual del usuario.
   */
  getProfile(userId: string): Promise<IUserProfile>;

  /**
   * Agrega una observación pasiva al log de comportamiento.
   */
  addObservation(observation: IUserObservation): Promise<void>;

  /**
   * Analiza una interacción real (mensaje, hora, plataforma) y actualiza hábitos, jerga y tono.
   */
  observeInteraction(input: IObserveInteractionInput): Promise<IUserProfile>;

  /**
   * Aplica una preferencia o ajuste explícito indicado por el usuario o por Alpha.
   */
  updateExplicitPreferences(update: IExplicitPreferenceUpdate): Promise<IUserProfile>;

  /**
   * Refina el perfil consolidando observaciones mediante thresholds estadísticos.
   */
  consolidateUserProfile(userId: string): Promise<IUserProfile>;

  /**
   * Construye un resumen compacto listo para inyectarse en el System Prompt.
   */
  buildPromptContext(userId: string): Promise<string>;
}
