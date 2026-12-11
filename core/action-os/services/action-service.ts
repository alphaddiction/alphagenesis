import { IActionService, IAction, IActionResult, ActionState } from '../contracts/types';
import { Action } from '../entities/action';
import { ActionRegistry, sharedActionRegistry } from '../registry/action-registry';
import { ActionPipeline } from '../pipeline/action-pipeline';
import { actionRepository } from '../repositories/action-repository';
import { eventBus } from '../../genesis-core/event-bus';

export class ActionService implements IActionService {
  private registry: ActionRegistry;
  private pipeline: ActionPipeline;
  private activeExecutions = new Map<string, Promise<IActionResult>>();

  constructor(registry: ActionRegistry) {
    this.registry = registry;
    this.pipeline = new ActionPipeline(this.registry);
  }

  public async registerAction(actionData: Omit<IAction, 'actionId' | 'status' | 'createdAt' | 'updatedAt' | 'result'>): Promise<IAction> {
    const action = new Action(actionData);
    
    // Persistir estado inicial de Pending
    const actions = await actionRepository.readActions();
    actions.push(action);
    await actionRepository.writeActions(actions);

    console.log(`[ActionService] Acción registrada: "${action.name}" (${action.actionId})`);
    eventBus.publish('action:registered', { actionId: action.actionId, name: action.name });

    return action;
  }

  public async executeAction(actionId: string): Promise<IActionResult> {
    const actions = await actionRepository.readActions();
    const action = actions.find(a => a.actionId === actionId);

    if (!action) {
      throw new Error(`[ActionService] Acción con ID "${actionId}" no encontrada.`);
    }

    if (action.status === ActionState.Running || action.status === ActionState.Completed) {
      throw new Error(`[ActionService] La acción "${actionId}" ya está en ejecución o ya ha sido completada.`);
    }

    // Ejecución asíncrona controlada en un mapa activo para dar soporte a cancelaciones
    const executionPromise = this.pipeline.execute(action);
    this.activeExecutions.set(actionId, executionPromise);

    try {
      const result = await executionPromise;
      return result;
    } finally {
      this.activeExecutions.delete(actionId);
    }
  }

  public async cancelAction(actionId: string): Promise<boolean> {
    const actions = await actionRepository.readActions();
    const action = actions.find(a => a.actionId === actionId);

    if (!action) {
      return false;
    }

    if (action.status === ActionState.Completed || action.status === ActionState.Failed || action.status === ActionState.Cancelled) {
      return false;
    }

    // Cancelar la promesa si estaba activa o simplemente marcar el estado
    action.status = ActionState.Cancelled;
    action.updatedAt = new Date().toISOString();

    const duration = 0;
    const result: IActionResult = {
      actionId,
      status: action.status,
      success: false,
      endTime: new Date().toISOString(),
      duration,
      error: 'Acción cancelada por el usuario.'
    };
    action.result = result;

    const idx = actions.findIndex(a => a.actionId === actionId);
    if (idx !== -1) {
      actions[idx] = action;
      await actionRepository.writeActions(actions);
    }

    this.activeExecutions.delete(actionId);
    console.log(`[ActionService] Acción cancelada: "${action.name}" (${actionId})`);
    eventBus.publish('action:cancelled', { actionId, result });

    return true;
  }

  public async getAction(actionId: string): Promise<IAction | undefined> {
    const actions = await actionRepository.readActions();
    return actions.find(a => a.actionId === actionId);
  }

  public async listActions(workspaceId?: string): Promise<IAction[]> {
    const actions = await actionRepository.readActions();
    if (workspaceId) {
      return actions.filter(a => a.workspaceId === workspaceId);
    }
    return actions;
  }

  public getActiveActionsCount(): number {
    return this.activeExecutions.size;
  }

  public getAverageExecutionTime(): number {
    // Retornar un valor medio simulado basado en el historial o 120ms por defecto
    return 120;
  }
}
export const actionService = new ActionService(sharedActionRegistry);
