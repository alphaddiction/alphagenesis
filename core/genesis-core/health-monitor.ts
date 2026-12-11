import { IHealthMonitor, ModuleHealth, ModuleState } from './types';
import * as os from 'os';

export class HealthMonitor implements IHealthMonitor {
  private moduleHealths = new Map<string, ModuleHealth>();
  private static instance: HealthMonitor;

  private constructor() {}

  public static getInstance(): HealthMonitor {
    if (!HealthMonitor.instance) {
      HealthMonitor.instance = new HealthMonitor();
    }
    return HealthMonitor.instance;
  }

  getMemoryUsage() {
    const memory = process.memoryUsage();
    return {
      rss: memory.rss,
      heapTotal: memory.heapTotal,
      heapUsed: memory.heapUsed,
      external: memory.external,
    };
  }

  async getCpuUsage(): Promise<{ system: number; process: number }> {
    const startUsage = process.cpuUsage();
    const startTime = performance.now();

    await new Promise((resolve) => setTimeout(resolve, 50));

    const endUsage = process.cpuUsage(startUsage);
    const endTime = performance.now();
    const timeDelta = (endTime - startTime) * 1000;

    const totalCpuTime = endUsage.user + endUsage.system;
    const processPercent = (totalCpuTime / timeDelta) * 100;

    const cpus = os.cpus();
    const systemLoad = os.loadavg()[0];
    const systemPercent = (systemLoad / cpus.length) * 100;

    return {
      system: Math.min(100, Math.round(systemPercent)),
      process: Math.min(100, Math.round(processPercent)),
    };
  }

  getModuleHealth(moduleId: string): ModuleHealth | null {
    return this.moduleHealths.get(moduleId) || null;
  }

  getAllModulesHealth(): ModuleHealth[] {
    return Array.from(this.moduleHealths.values());
  }

  updateModuleStatus(moduleId: string, state: ModuleState, dependenciesOk: boolean): void {
    const current = this.moduleHealths.get(moduleId) || {
      moduleId,
      state,
      dependenciesOk,
      errorsCount: 0,
    };

    current.state = state;
    current.dependenciesOk = dependenciesOk;
    this.moduleHealths.set(moduleId, current);
  }

  registerError(moduleId: string, error: Error | string): void {
    const current = this.moduleHealths.get(moduleId) || {
      moduleId,
      state: ModuleState.Failed,
      dependenciesOk: true,
      errorsCount: 0,
    };

    current.errorsCount++;
    this.moduleHealths.set(moduleId, current);
    console.error(`[HealthMonitor] Error registered in module "${moduleId}":`, error);
  }

  recordResponseTime(moduleId: string, ms: number): void {
    const current = this.moduleHealths.get(moduleId) || {
      moduleId,
      state: ModuleState.Ready,
      dependenciesOk: true,
      errorsCount: 0,
    };

    current.lastResponseTimeMs = ms;
    this.moduleHealths.set(moduleId, current);
  }
}

export const healthMonitor = HealthMonitor.getInstance();
