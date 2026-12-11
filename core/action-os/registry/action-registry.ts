import { IActionRegistry, IActionExecutor } from '../contracts/types';

export class ActionRegistry implements IActionRegistry {
  private executors = new Map<string, IActionExecutor>();

  public register(executor: IActionExecutor): void {
    if (this.executors.has(executor.executorId)) {
      console.warn(`[ActionRegistry] El ejecutor "${executor.executorId}" ya está registrado. Sobrescribiendo.`);
    }
    this.executors.set(executor.executorId, executor);
    console.log(`[ActionRegistry] Registrado adaptador para capacidad: "${executor.executorId}"`);
  }

  public deregister(executorId: string): void {
    this.executors.delete(executorId);
  }

  public resolve(executorId: string): IActionExecutor | undefined {
    return this.executors.get(executorId);
  }

  public listExecutors(): string[] {
    return Array.from(this.executors.keys());
  }
}

export const sharedActionRegistry = new ActionRegistry();
