import { IBootManager, ModuleState } from './types';
import { moduleLoader } from './module-loader';
import { eventBus } from './event-bus';
import { lifecycleManager } from './lifecycle-manager';

export class BootManager implements IBootManager {
  private bootProgress = 0;
  private bootLogs: string[] = [];
  private static instance: BootManager;

  private constructor() {}

  public static getInstance(): BootManager {
    if (!BootManager.instance) {
      BootManager.instance = new BootManager();
    }
    return BootManager.instance;
  }

  getBootProgress(): number {
    return this.bootProgress;
  }

  getBootLogs(): string[] {
    return this.bootLogs;
  }

  async boot(): Promise<boolean> {
    const log = (msg: string) => {
      const formatted = `[BootManager] ${msg}`;
      console.log(formatted);
      this.bootLogs.push(formatted);
      eventBus.publish('boot:log', { message: msg, progress: this.bootProgress });
    };

    log('Iniciando secuencia de arranque de Alpha...');
    this.bootProgress = 10;

    const modules = lifecycleManager.getModules();
    if (modules.length === 0) {
      log('No hay módulos registrados en el sistema. Arranque vacío.');
      this.bootProgress = 100;
      eventBus.publish('boot:success', { progress: 100 });
      return true;
    }

    log(`Detectados ${modules.length} módulos para cargar.`);
    this.bootProgress = 20;

    try {
      let processedCount = 0;
      const totalSteps = modules.length * 3;
      
      const unsubscribe = eventBus.subscribe<any>('lifecycle:transitioned', (ev) => {
        processedCount++;
        this.bootProgress = Math.min(90, Math.round(20 + (processedCount / totalSteps) * 70));
        log(`Módulo "${ev.payload.moduleId}" cambió de ${ev.payload.from} a ${ev.payload.to}`);
      });

      await moduleLoader.loadModules(modules);
      
      unsubscribe();
      
      this.bootProgress = 100;
      log('Secuencia de arranque completada con éxito.');
      eventBus.publish('boot:success', { progress: 100 });
      return true;
    } catch (err: any) {
      log(`FALLO CRÍTICO EN ARRANQUE: ${err.message || err}`);
      eventBus.publish('boot:failed', { error: err.message || err });

      log('Iniciando plan de recuperación (arranque degradado)...');
      this.bootProgress = 95;
      
      const registeredModules = lifecycleManager.getModules();
      for (const mod of registeredModules) {
        if (mod.state !== ModuleState.Ready && mod.state !== ModuleState.Failed) {
          await lifecycleManager.transitionTo(mod.id, ModuleState.Stopping).catch(() => {});
          await lifecycleManager.transitionTo(mod.id, ModuleState.Stopped).catch(() => {});
        }
      }
      
      log('Alpha levantado en modo de recuperación (Funcionalidad Degradada).');
      this.bootProgress = 100;
      return false;
    }
  }
}

export const bootManager = BootManager.getInstance();
