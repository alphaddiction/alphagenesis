import { agendaReminderService } from '../action-os/timers/agenda-reminder-service';
import { GoogleOAuthService } from '../action-os/executors/google-oauth-service';
import { GoogleWorkspaceExecutor } from '../action-os/executors/google-workspace-executor';
import { userModelManager } from '../user-model';

export interface ICalendarSlotItem {
  id?: string;
  summary: string;
  start: string;
  end: string;
}

export interface IBreakProposal {
  suggestedStartIso: string;
  suggestedEndIso: string;
  durationMinutes: number;
  title: string;
  reason: string;
}

export interface IAntiBurnoutAuditResult {
  enabled: boolean;
  dateChecked: string;
  totalScheduledMinutes: number;
  meetingCount: number;
  longestContinuousStreakMinutes: number;
  backToBackTransitions: number;
  lateNightActivityDetected: boolean;
  overloadLevel: 'balanced' | 'moderate' | 'high' | 'burnout_risk';
  overloadScore: number;
  alerts: string[];
  breakProposals: IBreakProposal[];
  requiresOptInNotice?: string;
}

function toMs(iso: string): number {
  const t = new Date(iso).getTime();
  return Number.isNaN(t) ? 0 : t;
}

function formatHour(iso: string): string {
  const dt = new Date(iso);
  if (Number.isNaN(dt.getTime())) return iso;
  return dt.toLocaleTimeString('es-ES', { hour: '2-digit', minute: '2-digit' });
}

export function analyzeDailyWorkloadAndBreaks(params: {
  events: ICalendarSlotItem[];
  dateIso?: string;
  lateNightHoursActive?: number[];
}): Omit<IAntiBurnoutAuditResult, 'enabled' | 'requiresOptInNotice'> {
  const targetDay = (params.dateIso || new Date().toISOString()).slice(0, 10);

  const normalized = (params.events || [])
    .map((ev) => {
      const sMs = toMs(ev.start);
      let eMs = toMs(ev.end);
      if (sMs <= 0) return null;
      if (eMs <= sMs) eMs = sMs + 30 * 60 * 1000; // Eventos sin hora de fin -> 30 min base
      return {
        summary: String(ev.summary || 'Bloque ocupado').trim(),
        start: new Date(sMs).toISOString(),
        end: new Date(eMs).toISOString(),
        sMs,
        eMs
      };
    })
    .filter((x): x is NonNullable<typeof x> => Boolean(x))
    .sort((a, b) => a.sMs - b.sMs);

  let totalScheduledMinutes = 0;
  let longestContinuousStreakMinutes = 0;
  let currentStreakStart = 0;
  let currentStreakEnd = 0;
  let backToBackTransitions = 0;
  const breakProposals: IBreakProposal[] = [];

  for (let i = 0; i < normalized.length; i++) {
    const cur = normalized[i];
    const durMin = Math.round((cur.eMs - cur.sMs) / 60000);
    totalScheduledMinutes += Math.max(0, durMin);

    if (i === 0) {
      currentStreakStart = cur.sMs;
      currentStreakEnd = cur.eMs;
    } else {
      const gapMinutes = Math.round((cur.sMs - currentStreakEnd) / 60000);
      if (gapMinutes < 15) {
        backToBackTransitions += 1;
        currentStreakEnd = Math.max(currentStreakEnd, cur.eMs);
      } else {
        const streakMin = Math.round((currentStreakEnd - currentStreakStart) / 60000);
        longestContinuousStreakMinutes = Math.max(longestContinuousStreakMinutes, streakMin);
        currentStreakStart = cur.sMs;
        currentStreakEnd = cur.eMs;
      }
    }

    // Si dos bloques tienen <= 10 min entre sí y superan 90 min acumulados, proponer pausa justo al terminar
    if (i + 1 < normalized.length) {
      const next = normalized[i + 1];
      const gap = Math.round((next.sMs - cur.eMs) / 60000);
      const accumulatedMin = Math.round((cur.eMs - currentStreakStart) / 60000);
      if (gap <= 10 && accumulatedMin >= 90 && breakProposals.length < 3) {
        const breakStart = cur.eMs;
        const breakEnd = breakStart + 15 * 60000;
        breakProposals.push({
          suggestedStartIso: new Date(breakStart).toISOString(),
          suggestedEndIso: new Date(breakEnd).toISOString(),
          durationMinutes: 15,
          title: 'Pausa de recuperación y estiramiento',
          reason: `Llevas ${accumulatedMin} min seguidos tras "${cur.summary}" (${formatHour(cur.end)}) antes del siguiente bloque.`
        });
      }
    }
  }

  if (normalized.length > 0) {
    const lastStreak = Math.round((currentStreakEnd - currentStreakStart) / 60000);
    longestContinuousStreakMinutes = Math.max(longestContinuousStreakMinutes, lastStreak);
  }

  const lateHours = (params.lateNightHoursActive || []).filter((h) => h >= 22 || h <= 5);
  const lateEvents = normalized.filter((e) => {
    const hr = new Date(e.sMs).getHours();
    return hr >= 21 || hr < 7;
  });
  const lateNightActivityDetected = lateHours.length >= 2 || lateEvents.length > 0;

  let score = 0;
  const alerts: string[] = [];

  if (longestContinuousStreakMinutes >= 240) {
    score += 45;
    alerts.push(`Maratón detectada: ${longestContinuousStreakMinutes} minutos seguidos sin pausa >= 15 min.`);
  } else if (longestContinuousStreakMinutes >= 150) {
    score += 28;
    alerts.push(`Bloque continuo exigente: ${longestContinuousStreakMinutes} minutos encadenados.`);
  }

  if (totalScheduledMinutes >= 420) {
    score += 30;
    alerts.push(`Carga diaria muy alta: ${(totalScheduledMinutes / 60).toFixed(1)} horas ocupadas.`);
  } else if (totalScheduledMinutes >= 300) {
    score += 18;
  }

  if (backToBackTransitions >= 3) {
    score += 20;
    alerts.push(`${backToBackTransitions} transiciones seguidas sin respiro entre citas.`);
  }

  if (lateNightActivityDetected) {
    score += 15;
    alerts.push('Actividad o eventos en franja nocturna (después de las 21:00h). Conviene proteger descanso.');
  }

  if (normalized.length > 0 && breakProposals.length === 0 && longestContinuousStreakMinutes >= 150) {
    const endLast = normalized[normalized.length - 1].eMs;
    breakProposals.push({
      suggestedStartIso: new Date(endLast).toISOString(),
      suggestedEndIso: new Date(endLast + 20 * 60000).toISOString(),
      durationMinutes: 20,
      title: 'Descanso y desconexión breve',
      reason: `Tras ${longestContinuousStreakMinutes} min de trabajo continuo conviene desconectar 20 min.`
    });
  }

  score = Math.min(100, score);
  const overloadLevel: IAntiBurnoutAuditResult['overloadLevel'] =
    score >= 70 ? 'burnout_risk' : score >= 45 ? 'high' : score >= 20 ? 'moderate' : 'balanced';

  if (alerts.length === 0) {
    alerts.push('Ritmo equilibrado: tienes márgenes saludables entre bloques.');
  }

  return {
    dateChecked: targetDay,
    totalScheduledMinutes,
    meetingCount: normalized.length,
    longestContinuousStreakMinutes,
    backToBackTransitions,
    lateNightActivityDetected,
    overloadLevel,
    overloadScore: score,
    alerts,
    breakProposals
  };
}

export async function runLiveAntiBurnoutAudit(options: {
  enabled: boolean;
  dateIso?: string;
  userId?: string;
}): Promise<IAntiBurnoutAuditResult> {
  const targetDay = (options.dateIso || new Date().toISOString()).slice(0, 10);
  if (!options.enabled) {
    return {
      enabled: false,
      dateChecked: targetDay,
      totalScheduledMinutes: 0,
      meetingCount: 0,
      longestContinuousStreakMinutes: 0,
      backToBackTransitions: 0,
      lateNightActivityDetected: false,
      overloadLevel: 'balanced',
      overloadScore: 0,
      alerts: [],
      breakProposals: [],
      requiresOptInNotice:
        'El Director Anti-Burnout es opcional (Opt-in) y está desactivado actualmente. Actívalo en Privacidad/Bienestar si quieres que vigile tus bloques sin pausas.'
    };
  }

  const events: ICalendarSlotItem[] = [];

  try {
    const reminders = agendaReminderService.listReminders(false);
    for (const r of reminders) {
      if (String(r.startAt || '').startsWith(targetDay)) {
        events.push({
          id: r.reminderId,
          summary: r.title,
          start: r.startAt,
          end: ''
        });
      }
    }
  } catch {}

  if (GoogleOAuthService.isConnected()) {
    try {
      const startOfDay = new Date(`${targetDay}T00:00:00`).toISOString();
      const endOfDay = new Date(`${targetDay}T23:59:59`).toISOString();
      const calRes = await GoogleWorkspaceExecutor.listUpcomingEvents({
        timeMin: startOfDay,
        timeMax: endOfDay,
        limit: 25
      });
      for (const item of calRes?.events || []) {
        events.push({
          id: item.id,
          summary: item.summary || 'Reunión',
          start: item.start || startOfDay,
          end: item.end || ''
        });
      }
    } catch {}
  }

  let lateHoursActive: number[] = [];
  try {
    const profile = await userModelManager.getProfile(options.userId || 'alberto_genesis_id');
    const hist = profile?.inferredHabits?.activeHoursHistogram || {};
    lateHoursActive = Object.entries(hist)
      .filter(([, count]) => Number(count) >= 3)
      .map(([h]) => Number(h))
      .filter((h) => Number.isFinite(h));
  } catch {}

  const computed = analyzeDailyWorkloadAndBreaks({
    events,
    dateIso: targetDay,
    lateNightHoursActive: lateHoursActive
  });

  return {
    enabled: true,
    ...computed
  };
}
