import { eventBus } from '../../genesis-core/event-bus';

export interface IDesktopTimer {
  timerId: string;
  title: string;
  message: string;
  delaySeconds: number;
  status: 'scheduled' | 'triggered' | 'cancelled';
  createdAt: string;
  triggerAt: string;
  triggeredAt?: string;
}

export type TimerTriggerHandler = (timer: IDesktopTimer) => Promise<void> | void;

const MAX_DELAY_SECONDS = 24 * 60 * 60; // 24 horas

export class DesktopTimerService {
  private static instance: DesktopTimerService;
  private timers = new Map<string, IDesktopTimer>();
  private handles = new Map<string, ReturnType<typeof setTimeout>>();
  private onTriggerHandler: TimerTriggerHandler | null = null;

  private constructor() {}

  public static getInstance(): DesktopTimerService {
    if (!DesktopTimerService.instance) {
      DesktopTimerService.instance = new DesktopTimerService();
    }
    return DesktopTimerService.instance;
  }

  public setTriggerHandler(handler: TimerTriggerHandler | null): void {
    this.onTriggerHandler = handler;
  }

  public scheduleTimer(params: {
    title?: string;
    message?: string;
    delaySeconds?: number;
    minutes?: number;
  }): IDesktopTimer {
    const rawSec =
      typeof params.delaySeconds === 'number' && Number.isFinite(params.delaySeconds)
        ? params.delaySeconds
        : typeof params.minutes === 'number' && Number.isFinite(params.minutes)
          ? Math.round(params.minutes * 60)
          : 0;

    const delaySeconds = Math.round(rawSec);
    if (delaySeconds < 1 || delaySeconds > MAX_DELAY_SECONDS) {
      throw new Error('La duración del temporizador debe estar entre 1 segundo y 24 horas.');
    }

    const title = String(params.title || 'Recordatorio de Alpha').trim() || 'Recordatorio de Alpha';
    const message = String(params.message || title).trim() || title;
    const nowMs = Date.now();
    const timerId = `tmr_${nowMs}_${Math.random().toString(36).slice(2, 6)}`;

    const record: IDesktopTimer = {
      timerId,
      title,
      message,
      delaySeconds,
      status: 'scheduled',
      createdAt: new Date(nowMs).toISOString(),
      triggerAt: new Date(nowMs + delaySeconds * 1000).toISOString()
    };

    this.timers.set(timerId, record);

    const handle = setTimeout(async () => {
      this.handles.delete(timerId);
      const current = this.timers.get(timerId);
      if (!current || current.status !== 'scheduled') return;

      current.status = 'triggered';
      current.triggeredAt = new Date().toISOString();
      eventBus.publish('timer:triggered', current);

      if (this.onTriggerHandler) {
        try {
          await this.onTriggerHandler(current);
        } catch (err) {
          console.error('[DesktopTimerService] Error en triggerHandler:', err);
        }
      }
    }, delaySeconds * 1000);

    this.handles.set(timerId, handle);
    eventBus.publish('timer:scheduled', record);
    return { ...record };
  }

  public listTimers(): IDesktopTimer[] {
    return Array.from(this.timers.values())
      .sort((a, b) => Date.parse(b.createdAt) - Date.parse(a.createdAt))
      .map((t) => ({ ...t }));
  }

  public cancelTimer(timerId: string): boolean {
    const handle = this.handles.get(timerId);
    if (handle) {
      clearTimeout(handle);
      this.handles.delete(timerId);
    }
    const record = this.timers.get(timerId);
    if (!record || record.status !== 'scheduled') {
      return false;
    }
    record.status = 'cancelled';
    eventBus.publish('timer:cancelled', { timerId });
    return true;
  }

  public clearAllForTests(): void {
    for (const h of this.handles.values()) {
      clearTimeout(h);
    }
    this.handles.clear();
    this.timers.clear();
    this.onTriggerHandler = null;
  }
}

export const desktopTimerService = DesktopTimerService.getInstance();
