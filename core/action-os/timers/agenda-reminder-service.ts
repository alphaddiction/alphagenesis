import * as fs from 'fs';
import * as path from 'path';
import { eventBus } from '../../genesis-core/event-bus';
import { resolveAlphaDataDir } from '../../genesis-core/app-paths';
import { GoogleOAuthService } from '../executors/google-oauth-service';
import { GoogleWorkspaceExecutor } from '../executors/google-workspace-executor';

export interface IAgendaReminder {
  reminderId: string;
  title: string;
  description: string;
  startAt: string;
  notifyMinutesBefore: number;
  triggerAt: string;
  calendarEventId?: string;
  status: 'scheduled' | 'notified' | 'cancelled';
  createdAt: string;
  notifiedAt?: string;
}

export interface IAgendaAlert {
  source: 'local-reminder' | 'google-calendar';
  id: string;
  title: string;
  startAt: string;
  message: string;
}

export type AgendaAlertHandler = (alert: IAgendaAlert) => Promise<void> | void;

const DEFAULT_CALENDAR_POLL_MS = 120_000;
const CALENDAR_ALERT_WINDOW_MINUTES = 15;
const MAX_LOCAL_STALE_WINDOW_MS = 12 * 60 * 60 * 1000;

function parseDateTimeInput(rawInput: string): Date {
  const clean = String(rawInput || '').trim();
  if (!clean) {
    throw new Error('Debes indicar la fecha y hora exacta (ej: "2026-12-15T17:30:00").');
  }
  const normalized = /^\d{4}-\d{2}-\d{2}\s+\d{2}:\d{2}/.test(clean)
    ? clean.replace(/\s+/, 'T')
    : /^\d{4}-\d{2}-\d{2}$/.test(clean)
      ? `${clean}T09:00:00`
      : clean;
  const parsed = new Date(normalized);
  if (Number.isNaN(parsed.getTime())) {
    throw new Error(`Fecha/hora no válida: "${clean}". Usa formato ISO como "2026-12-15T17:30:00".`);
  }
  return parsed;
}

function formatHourEs(isoOrDate: string): string {
  const dt = new Date(isoOrDate);
  if (Number.isNaN(dt.getTime())) return '';
  return dt.toLocaleTimeString('es-ES', { hour: '2-digit', minute: '2-digit' });
}

/**
 * Servicio persistente de recordatorios multi-día por fecha/hora y vigilante proactivo
 * de eventos de Google Calendar para avisar mediante notificación nativa y voz en Alpha.
 */
export class AgendaReminderService {
  private static instance: AgendaReminderService;
  private storageFilePath: string | null = null;
  private reminders = new Map<string, IAgendaReminder>();
  private loaded = false;
  private watcherHandle: ReturnType<typeof setInterval> | null = null;
  private onAlertHandler: AgendaAlertHandler | null = null;
  private notifiedCalendarKeys = new Set<string>();
  private lastCalendarPollMs = 0;

  private constructor() {}

  public static getInstance(): AgendaReminderService {
    if (!AgendaReminderService.instance) {
      AgendaReminderService.instance = new AgendaReminderService();
    }
    return AgendaReminderService.instance;
  }

  public setStoragePathForTests(filePath: string | null): void {
    this.storageFilePath = filePath;
    this.reminders.clear();
    this.notifiedCalendarKeys.clear();
    this.lastCalendarPollMs = 0;
    this.loaded = false;
  }

  public setAlertHandler(handler: AgendaAlertHandler | null): void {
    this.onAlertHandler = handler;
  }

  private resolveStoragePath(): string {
    if (this.storageFilePath) return this.storageFilePath;
    return path.join(resolveAlphaDataDir(), 'agenda-reminders.json');
  }

  private ensureLoaded(): void {
    if (this.loaded) return;
    this.loaded = true;
    const filePath = this.resolveStoragePath();
    try {
      if (fs.existsSync(filePath)) {
        const raw = fs.readFileSync(filePath, 'utf8');
        const arr = JSON.parse(raw);
        if (Array.isArray(arr)) {
          for (const item of arr) {
            if (item?.reminderId) {
              this.reminders.set(String(item.reminderId), item as IAgendaReminder);
            }
          }
        }
      }
    } catch {
      // Si el archivo está vacío o corrupto empezamos limpio
    }
  }

  private persist(): void {
    const filePath = this.resolveStoragePath();
    try {
      const dir = path.dirname(filePath);
      if (!fs.existsSync(dir)) {
        fs.mkdirSync(dir, { recursive: true });
      }
      const list = Array.from(this.reminders.values()).slice(-200);
      fs.writeFileSync(filePath, JSON.stringify(list, null, 2), 'utf8');
    } catch (err) {
      console.error('[AgendaReminderService] Error guardando recordatorios:', err);
    }
  }

  public scheduleReminder(params: {
    title: string;
    startAt: string;
    description?: string;
    notifyMinutesBefore?: number;
    calendarEventId?: string;
  }): IAgendaReminder {
    this.ensureLoaded();
    const title = String(params.title || '').trim();
    if (!title) {
      throw new Error('Debes indicar un título para el recordatorio.');
    }

    const startDate = parseDateTimeInput(params.startAt);
    const notifyMinutesBefore = Math.max(
      0,
      Math.min(10_080, params.notifyMinutesBefore !== undefined ? Number(params.notifyMinutesBefore) : 15)
    );
    const triggerMs = startDate.getTime() - notifyMinutesBefore * 60_000;
    const nowMs = Date.now();

    if (startDate.getTime() < nowMs - 60_000) {
      throw new Error('No puedes programar un recordatorio en una fecha pasada.');
    }

    const effectiveTriggerMs = Math.max(nowMs + 1000, triggerMs);
    const reminderId = `rem_${nowMs}_${Math.random().toString(36).slice(2, 6)}`;
    const record: IAgendaReminder = {
      reminderId,
      title,
      description: String(params.description || '').trim(),
      startAt: startDate.toISOString(),
      notifyMinutesBefore,
      triggerAt: new Date(effectiveTriggerMs).toISOString(),
      ...(params.calendarEventId ? { calendarEventId: String(params.calendarEventId) } : {}),
      status: 'scheduled',
      createdAt: new Date(nowMs).toISOString()
    };

    this.reminders.set(reminderId, record);
    this.persist();
    eventBus.publish('agenda:reminder-scheduled', record);
    return { ...record };
  }

  public listReminders(includePastOrNotified = false): IAgendaReminder[] {
    this.ensureLoaded();
    const items = Array.from(this.reminders.values());
    const filtered = includePastOrNotified
      ? items
      : items.filter((r) => r.status === 'scheduled');
    return filtered
      .sort((a, b) => Date.parse(a.startAt) - Date.parse(b.startAt))
      .map((r) => ({ ...r }));
  }

  public cancelReminder(reminderId: string): boolean {
    this.ensureLoaded();
    const record = this.reminders.get(String(reminderId || '').trim());
    if (!record || record.status !== 'scheduled') {
      return false;
    }
    record.status = 'cancelled';
    this.persist();
    eventBus.publish('agenda:reminder-cancelled', { reminderId: record.reminderId });
    return true;
  }

  /**
   * Comprueba una pasada de recordatorios locales vencidos y citas inminentes en Google Calendar.
   */
  public async pollDueAlerts(nowMs = Date.now(), forceCalendarCheck = false): Promise<IAgendaAlert[]> {
    this.ensureLoaded();
    const fired: IAgendaAlert[] = [];
    let dirty = false;

    // 1. Revisar recordatorios locales persistentes
    for (const rem of this.reminders.values()) {
      if (rem.status !== 'scheduled') continue;
      const triggerMs = Date.parse(rem.triggerAt);
      const startMs = Date.parse(rem.startAt);
      if (Number.isNaN(triggerMs)) continue;

      if (nowMs >= triggerMs) {
        rem.status = 'notified';
        rem.notifiedAt = new Date(nowMs).toISOString();
        dirty = true;

        // Si el equipo estuvo apagado días enteros tras pasar el evento, evitar ruido extemporáneo (>12h tarde)
        if (!Number.isNaN(startMs) && nowMs - startMs <= MAX_LOCAL_STALE_WINDOW_MS) {
          const minsLeft = Math.max(0, Math.round((startMs - nowMs) / 60_000));
          const whenText =
            minsLeft > 1
              ? `en ${minsLeft} minutos (a las ${formatHourEs(rem.startAt)})`
              : `ahora (${formatHourEs(rem.startAt)})`;
          const alert: IAgendaAlert = {
            source: 'local-reminder',
            id: rem.reminderId,
            title: rem.title,
            startAt: rem.startAt,
            message: `Recordatorio de Alpha: ${rem.title}, ${whenText}.`
          };
          fired.push(alert);
        }
      }
    }

    if (dirty) {
      this.persist();
    }

    // 2. Revisar próximos eventos de Google Calendar (si está conectado)
    if (
      GoogleOAuthService.isConnected() &&
      (forceCalendarCheck || nowMs - this.lastCalendarPollMs >= DEFAULT_CALENDAR_POLL_MS)
    ) {
      this.lastCalendarPollMs = nowMs;
      try {
        const timeMin = new Date(nowMs - 2 * 60_000).toISOString();
        const timeMax = new Date(nowMs + CALENDAR_ALERT_WINDOW_MINUTES * 60_000).toISOString();
        const res = await GoogleWorkspaceExecutor.listUpcomingEvents({
          timeMin,
          timeMax,
          limit: 10
        });
        for (const ev of res.events) {
          // Solo eventos con hora concreta (ignorar eventos de día completo YYYY-MM-DD para no dar falsos avisos)
          if (!ev.start || !ev.start.includes('T')) continue;
          const evStartMs = Date.parse(ev.start);
          if (Number.isNaN(evStartMs)) continue;
          const diffMin = Math.round((evStartMs - nowMs) / 60_000);
          if (diffMin < -2 || diffMin > CALENDAR_ALERT_WINDOW_MINUTES) continue;

          const dedupKey = `${ev.id}@${ev.start}`;
          if (this.notifiedCalendarKeys.has(dedupKey)) continue;
          this.notifiedCalendarKeys.add(dedupKey);

          const whenText =
            diffMin > 1
              ? `en ${diffMin} minutos (${formatHourEs(ev.start)})`
              : `comienza ahora (${formatHourEs(ev.start)})`;
          const locSuffix = ev.location ? ` en ${ev.location}` : '';

          fired.push({
            source: 'google-calendar',
            id: ev.id,
            title: ev.summary,
            startAt: ev.start,
            message: `Cita de Google Calendar: ${ev.summary}, ${whenText}${locSuffix}.`
          });
        }

        if (this.notifiedCalendarKeys.size > 300) {
          const recent = Array.from(this.notifiedCalendarKeys).slice(-150);
          this.notifiedCalendarKeys = new Set(recent);
        }
      } catch (err) {
        console.warn('[AgendaReminderService] Error consultando Google Calendar:', (err as Error)?.message || err);
      }
    }

    for (const alert of fired) {
      eventBus.publish('agenda:alert-triggered', alert);
      if (this.onAlertHandler) {
        try {
          await this.onAlertHandler(alert);
        } catch (err) {
          console.error('[AgendaReminderService] Error en alertHandler:', err);
        }
      }
    }

    return fired;
  }

  public startWatcher(intervalMs = 30_000): void {
    this.ensureLoaded();
    if (this.watcherHandle) {
      clearInterval(this.watcherHandle);
    }
    const safeMs = Math.max(10_000, intervalMs);
    this.watcherHandle = setInterval(() => {
      this.pollDueAlerts().catch(() => {});
    }, safeMs);
    if (typeof this.watcherHandle.unref === 'function') {
      this.watcherHandle.unref();
    }
  }

  public stopWatcher(): void {
    if (this.watcherHandle) {
      clearInterval(this.watcherHandle);
      this.watcherHandle = null;
    }
  }
}

export const agendaReminderService = AgendaReminderService.getInstance();
