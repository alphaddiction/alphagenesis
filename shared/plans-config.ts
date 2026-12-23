export type AlphaPublicPlanKey = 'free' | 'pro' | 'enterprise';
export type AlphaPlanKey = AlphaPublicPlanKey | 'owner';
export type AlphaRoleKey = 'user' | 'admin';

export interface IAlphaPlanSpec {
  id: AlphaPlanKey;
  displayName: string;
  tagline: string;
  priceEurMonthly: number;
  dailyTextLimit: number | null;
  weeklyImageLimit: number | null;
  maxDevices: number | null;
  unlimited: boolean;
}

/**
 * Definición centralizada de planes, precios base y cuotas de Alpha Genesis.
 * Puedes ajustar aquí precios y límites sin dispersarlos por el código.
 */
export const ALPHA_PLANS: Record<AlphaPlanKey, IAlphaPlanSpec> = {
  free: {
    id: 'free',
    displayName: 'Alpha Seed',
    tagline: 'Plan inicial gratuito para comenzar con Alpha',
    priceEurMonthly: 0,
    dailyTextLimit: 50,
    weeklyImageLimit: 10,
    maxDevices: 1,
    unlimited: false
  },
  pro: {
    id: 'pro',
    displayName: 'Alpha Pulse',
    tagline: 'Plan avanzado para uso intensivo personal y productividad',
    priceEurMonthly: 19,
    dailyTextLimit: 250,
    weeklyImageLimit: 60,
    maxDevices: 2,
    unlimited: false
  },
  enterprise: {
    id: 'enterprise',
    displayName: 'Alpha Enterprise',
    tagline: 'Plan empresarial y equipos con alta capacidad',
    priceEurMonthly: 79,
    dailyTextLimit: 1000,
    weeklyImageLimit: 300,
    maxDevices: 5,
    unlimited: false
  },
  owner: {
    id: 'owner',
    displayName: 'Alpha Core',
    tagline: 'Edición exclusiva del propietario / creador sin límites de uso',
    priceEurMonthly: 0,
    dailyTextLimit: null,
    weeklyImageLimit: null,
    maxDevices: null,
    unlimited: true
  }
};

export const DEFAULT_IMAGE_MODEL = 'gemini-2.5-flash-image';

/**
 * Interruptor central de generación de imágenes: la capacidad ya está integrada en Alpha,
 * pero permanece deshabilitada hasta habilitarla de forma general en el despliegue.
 */
export const IMAGE_GENERATION_ENABLED = false;

export function resolvePlanDescriptor(
  plan: unknown,
  role: unknown
): IAlphaPlanSpec {
  if (role === 'admin' || plan === 'owner') {
    return ALPHA_PLANS.owner;
  }
  if (plan === 'free' || plan === 'pro' || plan === 'enterprise') {
    return ALPHA_PLANS[plan];
  }
  return ALPHA_PLANS.pro;
}

export function isImageGenerationModel(modelId: string): boolean {
  const clean = String(modelId || '').trim().toLowerCase();
  return clean.includes('-image') || clean.startsWith('imagen-') || clean === DEFAULT_IMAGE_MODEL;
}

/**
 * Calcula la clave de semana ISO UTC (`YYYY-Www`) para reiniciar cuotas semanales de imágenes.
 */
export function getIsoWeekKey(date: Date = new Date()): string {
  const utc = new Date(Date.UTC(date.getUTCFullYear(), date.getUTCMonth(), date.getUTCDate()));
  const dayNum = utc.getUTCDay() || 7;
  utc.setUTCDate(utc.getUTCDate() + 4 - dayNum);
  const yearStart = new Date(Date.UTC(utc.getUTCFullYear(), 0, 1));
  const weekNo = Math.ceil(((utc.getTime() - yearStart.getTime()) / 86400000 + 1) / 7);
  return `${utc.getUTCFullYear()}-W${String(weekNo).padStart(2, '0')}`;
}
