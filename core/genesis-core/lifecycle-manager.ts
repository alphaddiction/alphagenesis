import { ILifecycleManager, IModule, ModuleState } from './types';
import { eventBus } from './event-bus';
import { healthMonitor } from './health-monitor';

export class LifecycleManager implements ILifecycleManager {
  private modules = new Map<string, IModule>();
  private static instance: LifecycleManager;

  private constructor() {}

  public static getInstance(): LifecycleManager {
    if (!LifecycleManager.instance) {
      LifecycleManager.instance = new LifecycleManager();
    }
    return LifecycleManager.instance;
  }

  registerModule(module: IModule): void {
    if (this.modules.has(module.id)) {
      throw new Error(`[LifecycleManager] Module "${module.id}" is already registered.`);
    }
    module.state = ModuleState.Registered;
    this.modules.set(module.id, module);
    healthMonitor.updateModuleStatus(module.id, module.state, true);
    
    eventBus.publish('lifecycle:registered', { moduleId: module.id });
  }

  getModules(): IModule[] {
    return Array.from(this.modules.values());
  }

  getModule(moduleId: string): IModule | null {
    return this.modules.get(moduleId) || null;
  }

  getModuleState(moduleId: string): ModuleState {
    const mod = this.modules.get(moduleId);
    if (!mod) throw new Error(`[LifecycleManager] Module "${moduleId}" not found.`);
    return mod.state;
  }

  async transitionTo(moduleId: string, newState: ModuleState): Promise<void> {
    const mod = this.modules.get(moduleId);
    if (!mod) throw new Error(`[LifecycleManager] Module "${moduleId}" not found.`);

    const oldState = mod.state;
    if (oldState === newState) return;

    this.validateTransition(oldState, newState, moduleId);

    mod.state = newState;
    healthMonitor.updateModuleStatus(moduleId, newState, this.checkDependencies(mod));

    try {
      await this.runStateHook(mod, newState);
    } catch (err: any) {
      console.error(`[LifecycleManager] Error in lifecycle hook for module "${moduleId}" transitioning to "${newState}":`, err);
      mod.state = ModuleState.Failed;
      healthMonitor.updateModuleStatus(moduleId, ModuleState.Failed, false);
      healthMonitor.registerError(moduleId, err);
      eventBus.publish('lifecycle:failed', { moduleId, fromState: oldState, error: err.message || err });
      throw err;
    }

    eventBus.publish('lifecycle:transitioned', {
      moduleId,
      from: oldState,
      to: newState,
    });
  }

  private validateTransition(from: ModuleState, to: ModuleState, moduleId: string): void {
    if (to === ModuleState.Failed) return;

    const allowed = new Map<ModuleState, ModuleState[]>([
      [ModuleState.Registered, [ModuleState.Loading]],
      [ModuleState.Loading, [ModuleState.Initializing, ModuleState.Failed]],
      [ModuleState.Initializing, [ModuleState.Ready, ModuleState.Failed]],
      [ModuleState.Ready, [ModuleState.Paused, ModuleState.Stopping, ModuleState.Restarting, ModuleState.Failed]],
      [ModuleState.Paused, [ModuleState.Ready, ModuleState.Stopping, ModuleState.Failed]],
      [ModuleState.Restarting, [ModuleState.Loading, ModuleState.Failed]],
      [ModuleState.Stopping, [ModuleState.Stopped, ModuleState.Failed]],
      [ModuleState.Stopped, [ModuleState.Loading, ModuleState.Registered]],
      [ModuleState.Failed, [ModuleState.Restarting, ModuleState.Stopping, ModuleState.Stopped]],
    ]);

    const targets = allowed.get(from) || [];
    if (!targets.includes(to)) {
      throw new Error(
        `[LifecycleManager] Invalid lifecycle transition for module "${moduleId}" from "${from}" to "${to}"`
      );
    }
  }

  private async runStateHook(module: IModule, state: ModuleState): Promise<void> {
    switch (state) {
      case ModuleState.Registered:
        if (module.onRegister) await module.onRegister();
        break;
      case ModuleState.Loading:
        if (module.onLoad) await module.onLoad();
        break;
      case ModuleState.Initializing:
        if (module.onInitialize) await module.onInitialize();
        break;
      case ModuleState.Ready:
        if (module.onStart) await module.onStart();
        break;
      case ModuleState.Paused:
        if (module.onPause) await module.onPause();
        break;
      case ModuleState.Stopping:
        if (module.onStop) await module.onStop();
        break;
      case ModuleState.Stopped:
        if (module.onDestroy) await module.onDestroy();
        break;
    }
  }

  private checkDependencies(module: IModule): boolean {
    for (const depId of module.dependencies) {
      const depMod = this.modules.get(depId);
      if (!depMod || depMod.state !== ModuleState.Ready) {
        return false;
      }
    }
    return true;
  }
}

export const lifecycleManager = LifecycleManager.getInstance();
