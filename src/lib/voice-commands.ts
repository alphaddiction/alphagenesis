import { normalizeSpeechForMatch } from './voice-manager';

export type AlphaTabId = 'chat' | 'workspaces' | 'objectives' | 'planner' | 'agents' | 'marketplace' | 'settings';

export type InstantVoiceCommand =
  | { type: 'stop_listening'; label: string }
  | { type: 'navigate_tab'; tab: AlphaTabId; label: string }
  | { type: 'window_control'; mode: 'minimize' | 'hide-to-tray' | 'show'; label: string }
  | { type: 'set_jarvis_mode'; enabled: boolean; label: string };

const TAB_PHRASES: Array<{ tab: AlphaTabId; phrases: string[]; label: string }> = [
  { tab: 'settings', phrases: ['abre ajustes', 'abre configuracion', 've a ajustes', 'abrir ajustes'], label: 'Ajustes' },
  { tab: 'chat', phrases: ['abre chat', 've al chat', 'abrir chat'], label: 'Chat' },
  { tab: 'workspaces', phrases: ['abre workspaces', 'abre espacios de trabajo', 've a workspaces'], label: 'Workspaces' },
  { tab: 'objectives', phrases: ['abre objetivos', 've a objetivos', 'abre metas'], label: 'Objetivos' },
  { tab: 'planner', phrases: ['abre planificador', 'abre el planificador', 've al planificador'], label: 'Planificador' },
  { tab: 'agents', phrases: ['abre agentes', 've a agentes'], label: 'Agentes' },
  { tab: 'marketplace', phrases: ['abre marketplace', 'abre conectores'], label: 'Marketplace' }
];

const STOP_LISTENING_PHRASES = [
  'desconecta la escucha',
  'desactiva la escucha',
  'para de escuchar',
  'deja de escuchar',
  'silenciate',
  'deten la voz'
];

const MINIMIZE_PHRASES = ['minimizate', 'minimiza alpha', 'minimiza la ventana'];
const TRAY_PHRASES = ['oculta la ventana', 'ocultate a la bandeja', 'pasa a segundo plano', 'vete a la bandeja'];
const SHOW_PHRASES = ['muestra la ventana', 'abre la ventana', 'vuelve a aparecer'];
const JARVIS_ON_PHRASES = ['activa modo voz', 'entra en modo voz', 'activa modo jarvis', 'pon modo voz'];
const JARVIS_OFF_PHRASES = ['desactiva modo voz', 'sal del modo voz', 'salir del modo voz', 'volver al chat normal'];

/**
 * Detecta órdenes locales directas de escritorio sin latencia ni consumo de cuota IA.
 * Solo actúa con frases cortas inequívocas para no interceptar preguntas reales al asistente.
 */
export function matchInstantVoiceCommand(rawTranscript: string): InstantVoiceCommand | null {
  const norm = normalizeSpeechForMatch(rawTranscript)
    .replace(/^(oye\s+)?(alpha|alfa)\s+/, '')
    .trim();

  if (!norm || norm.length > 48) {
    return null;
  }

  if (STOP_LISTENING_PHRASES.includes(norm)) {
    return { type: 'stop_listening', label: 'Desactivar escucha y voz' };
  }

  if (MINIMIZE_PHRASES.includes(norm)) {
    return { type: 'window_control', mode: 'minimize', label: 'Minimizar ventana' };
  }

  if (TRAY_PHRASES.includes(norm)) {
    return { type: 'window_control', mode: 'hide-to-tray', label: 'Ocultar a bandeja' };
  }

  if (SHOW_PHRASES.includes(norm)) {
    return { type: 'window_control', mode: 'show', label: 'Mostrar ventana' };
  }

  if (JARVIS_ON_PHRASES.includes(norm)) {
    return { type: 'set_jarvis_mode', enabled: true, label: 'Activar Modo Voz' };
  }

  if (JARVIS_OFF_PHRASES.includes(norm)) {
    return { type: 'set_jarvis_mode', enabled: false, label: 'Salir de Modo Voz' };
  }

  for (const item of TAB_PHRASES) {
    if (item.phrases.includes(norm)) {
      return { type: 'navigate_tab', tab: item.tab, label: `Abrir ${item.label}` };
    }
  }

  return null;
}
