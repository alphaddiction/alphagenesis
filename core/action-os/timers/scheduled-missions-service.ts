import * as crypto from 'crypto';
import * as fs from 'fs';
import * as path from 'path';
import { resolveAlphaDataDir } from '../../genesis-core/app-paths';
import { eventBus } from '../../genesis-core/event-bus';
import { emergencyModeManager } from '../../security-os/emergency-mode';

export interface IScheduledMission {
  missionId: string;
  title: string;
  prompt: string;
  scheduleType: 'daily' | 'weekly' | 'interval_hours';
  timeHHmm: string;
  daysOfWeek: number[];
  intervalHours: number;
  enabled: boolean;
  requireConfirmationForWrites: boolean;
  lastRunAt?: string;
  lastStatus?: 'ok' | 'error' | 'skipped_frozen';
  lastSummary?: string;
  createdAt: string;
  updatedAt: string;
}

export type MissionRunnerFn = (mission: IScheduledMission) => Promise<{
  summary: string;
}>;

class ScheduledMissionsService {
  private filePath = '';
  private timer: NodeJS.Timeout | null = null;
  private runner: MissionRunnerFn | null = null;

  constructor(customDir?: string) {
    this.initStorageDir(customDir);
  }

  private initStorageDir(customDir?: string): void {
    const dir = customDir ? path.resolve(customDir) : resolveAlphaDataDir('missions');
    try {
      if (!fs.existsSync(dir)) fs.mkdirSync(dir, { recursive: true });
    } catch {}
    this.filePath = path.join(dir, 'scheduled-missions.json');
  }

  public setStorageDirForTests(dirPath: string): void {
    this.initStorageDir(dirPath);
  }

  public setRunner(runner: MissionRunnerFn | null): void {
    this.runner = runner;
  }

  private readAll(): IScheduledMission[] {
    try {
      if (!fs.existsSync(this.filePath)) return [];
      const parsed = JSON.parse(fs.readFileSync(this.filePath, 'utf8'));
      return Array.isArray(parsed) ? parsed : [];
    } catch {
      return [];
    }
  }

  private writeAll(items: IScheduledMission[]): void {
    try {
      const parent = path.dirname(this.filePath);
      if (!fs.existsSync(parent)) fs.mkdirSync(parent, { recursive: true });
      fs.writeFileSync(this.filePath, JSON.stringify(items.slice(0, 60), null, 2), 'utf8');
    } catch (err) {
      console.error('[ScheduledMissionsService] Error guardando misiones:', err);
    }
  }

  public listMissions(): IScheduledMission[] {
    return this.readAll();
  }

  public upsertMission(input: {
    missionId?: string;
    title: string;
    prompt: string;
    scheduleType?: 'daily' | 'weekly' | 'interval_hours';
    timeHHmm?: string;
    daysOfWeek?: number[];
    intervalHours?: number;
    enabled?: boolean;
  }): IScheduledMission {
    const title = String(input.title || '').trim().slice(0, 100);
    const prompt = String(input.prompt || '').trim().slice(0, 800);
    if (!title || !prompt) {
      throw new Error('La misión necesita título e instrucción clara.');
    }

    const all = this.readAll();
    const now = new Date().toISOString();
    const missionId = input.missionId?.trim() || `mission_${crypto.randomBytes(4).toString('hex')}`;
    const idx = all.findIndex((m) => m.missionId === missionId);
    const prev = idx >= 0 ? all[idx] : null;

    const mission: IScheduledMission = {
      missionId,
      title,
      prompt,
      scheduleType: input.scheduleType || prev?.scheduleType || 'daily',
      timeHHmm: /^\d{2}:\d{2}$/.test(String(input.timeHHmm || ''))
        ? String(input.timeHHmm)
        : prev?.timeHHmm || '09:00',
      daysOfWeek:
        Array.isArray(input.daysOfWeek) && input.daysOfWeek.length > 0
          ? input.daysOfWeek
          : prev?.daysOfWeek || [1, 2, 3, 4, 5],
      intervalHours: Math.max(1, Math.min(168, Number(input.intervalHours || prev?.intervalHours || 24))),
      enabled: typeof input.enabled === 'boolean' ? input.enabled : prev ? prev.enabled : true,
      requireConfirmationForWrites: true,
      ...(prev?.lastRunAt ? { lastRunAt: prev.lastRunAt } : {}),
      ...(prev?.lastStatus ? { lastStatus: prev.lastStatus } : {}),
      ...(prev?.lastSummary ? { lastSummary: prev.lastSummary } : {}),
      createdAt: prev?.createdAt || now,
      updatedAt: now
    };

    if (idx >= 0) all[idx] = mission;
    else all.push(mission);
    this.writeAll(all);
    return mission;
  }

  public deleteMission(missionId: string): boolean {
    const all = this.readAll();
    const next = all.filter((m) => m.missionId !== missionId);
    if (next.length !== all.length) {
      this.writeAll(next);
      return true;
    }
    return false;
  }

  public isDue(mission: IScheduledMission, now: Date): boolean {
    if (!mission.enabled) return false;
    const lastDt = mission.lastRunAt ? new Date(mission.lastRunAt) : null;
    if (mission.scheduleType === 'interval_hours') {
      if (!lastDt || Number.isNaN(lastDt.getTime())) return true;
      const elapsedMs = now.getTime() - lastDt.getTime();
      return elapsedMs >= mission.intervalHours * 3600 * 1000;
    }

    const day = now.getDay();
    if (!mission.daysOfWeek.includes(day)) return false;
    const [hh, mm] = mission.timeHHmm.split(':').map((n) => Number(n));
    const nowHHmm = now.getHours() * 60 + now.getMinutes();
    const targetHHmm = hh * 60 + mm;
    if (nowHHmm < targetHHmm) return false;

    if (!lastDt || Number.isNaN(lastDt.getTime())) return true;
    const sameDay =
      lastDt.getFullYear() === now.getFullYear() &&
      lastDt.getMonth() === now.getMonth() &&
      lastDt.getDate() === now.getDate();
    return !sameDay;
  }

  public async runMissionNow(missionId: string): Promise<IScheduledMission> {
    const all = this.readAll();
    const idx = all.findIndex((m) => m.missionId === missionId);
    if (idx === -1) {
      throw new Error(`Misión "${missionId}" no encontrada.`);
    }

    const mission = { ...all[idx] };
    const nowIso = new Date().toISOString();

    if (emergencyModeManager.isFrozen()) {
      mission.lastRunAt = nowIso;
      mission.lastStatus = 'skipped_frozen';
      mission.lastSummary = 'Omitida porque el Modo Emergencia está activo.';
      all[idx] = mission;
      this.writeAll(all);
      return mission;
    }

    try {
      const outcome = this.runner
        ? await this.runner(mission)
        : {
            summary: `Misión "${mission.title}" preparada para ejecución segura (${mission.prompt.slice(0, 120)}).`
          };
      mission.lastRunAt = nowIso;
      mission.lastStatus = 'ok';
      mission.lastSummary = String(outcome?.summary || 'Completada').slice(0, 800);
      mission.updatedAt = nowIso;
      all[idx] = mission;
      this.writeAll(all);
      eventBus.publish('mission:executed', { mission });
      return mission;
    } catch (err: any) {
      mission.lastRunAt = nowIso;
      mission.lastStatus = 'error';
      mission.lastSummary = String(err?.message || 'Error ejecutando misión').slice(0, 400);
      mission.updatedAt = nowIso;
      all[idx] = mission;
      this.writeAll(all);
      return mission;
    }
  }

  public async checkDueMissions(now = new Date()): Promise<IScheduledMission[]> {
    const all = this.readAll();
    const executed: IScheduledMission[] = [];
    for (const m of all) {
      if (this.isDue(m, now)) {
        const res = await this.runMissionNow(m.missionId);
        executed.push(res);
      }
    }
    return executed;
  }

  public start(): void {
    if (this.timer) return;
    this.timer = setInterval(() => {
      void this.checkDueMissions(new Date());
    }, 60 * 1000);
  }

  public stop(): void {
    if (this.timer) {
      clearInterval(this.timer);
      this.timer = null;
    }
  }
}

export const scheduledMissionsService = new ScheduledMissionsService();
