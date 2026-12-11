import { IModuleLoader, IModule, ModuleState } from './types';
import { lifecycleManager } from './lifecycle-manager';

export class ModuleLoader implements IModuleLoader {
  private static instance: ModuleLoader;

  private constructor() {}

  public static getInstance(): ModuleLoader {
    if (!ModuleLoader.instance) {
      ModuleLoader.instance = new ModuleLoader();
    }
    return ModuleLoader.instance;
  }

  async loadModules(modules: IModule[]): Promise<void> {
    for (const mod of modules) {
      if (!lifecycleManager.getModule(mod.id)) {
        lifecycleManager.registerModule(mod);
      }
    }

    const loadOrder = this.resolveLoadOrder(modules);

    console.log(
      `[ModuleLoader] Resolved module load order: ${loadOrder.map((m) => m.id).join(' -> ')}`
    );

    for (const mod of loadOrder) {
      try {
        console.log(`[ModuleLoader] Starting lifecycle for module: "${mod.id}"`);
        await lifecycleManager.transitionTo(mod.id, ModuleState.Loading);
        await lifecycleManager.transitionTo(mod.id, ModuleState.Initializing);
        await lifecycleManager.transitionTo(mod.id, ModuleState.Ready);
        console.log(`[ModuleLoader] Module "${mod.id}" is now READY.`);
      } catch (err) {
        console.error(`[ModuleLoader] Failed to load module "${mod.id}".`);
        if (lifecycleManager.getModuleState(mod.id) !== ModuleState.Failed) {
          await lifecycleManager.transitionTo(mod.id, ModuleState.Failed).catch(() => {});
        }
        throw new Error(`[ModuleLoader] Chain failed at module "${mod.id}": ${err}`);
      }
    }
  }

  private resolveLoadOrder(modules: IModule[]): IModule[] {
    const visited = new Map<string, 'visiting' | 'visited'>();
    const order: IModule[] = [];
    const modulesMap = new Map<string, IModule>(modules.map((m) => [m.id, m]));

    const visit = (modId: string) => {
      const state = visited.get(modId);
      if (state === 'visiting') {
        throw new Error(`[ModuleLoader] Circular dependency detected involving module "${modId}"`);
      }
      if (state === 'visited') return;

      visited.set(modId, 'visiting');

      const mod = modulesMap.get(modId);
      if (mod) {
        for (const depId of mod.dependencies) {
          if (!modulesMap.has(depId)) {
            throw new Error(`[ModuleLoader] Module "${modId}" depends on missing module "${depId}"`);
          }
          visit(depId);
        }
        order.push(mod);
      }

      visited.set(modId, 'visited');
    };

    for (const mod of modules) {
      if (!visited.has(mod.id)) {
        visit(mod.id);
      }
    }

    return order;
  }
}

export const moduleLoader = ModuleLoader.getInstance();
