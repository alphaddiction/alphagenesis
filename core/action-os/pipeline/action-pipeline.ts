import { IActionPipeline, IActionResult, IAction, ActionState } from '../contracts/types';
import { ActionRegistry } from '../registry/action-registry';
import { actionRepository } from '../repositories/action-repository';
import { eventBus } from '../../genesis-core/event-bus';
import { serviceRegistry } from '../../genesis-core/service-registry';

export class ActionPipeline implements IActionPipeline {
  private registry: ActionRegistry;

  constructor(registry: ActionRegistry) {
    this.registry = registry;
  }

  public async execute(action: IAction): Promise<IActionResult> {
    const startTime = new Date().toISOString();
    const startMs = Date.now();

    // 1. Fase de Validación
    action.status = ActionState.Validating;
    action.updatedAt = new Date().toISOString();
    eventBus.publish('action:updated', { actionId: action.actionId, status: action.status });

    if (!action.executorId || !action.name) {
      return this.finalizeFailed(action, 'Falta executorId o nombre en los parámetros de la acción.', startMs, startTime);
    }

    // 2. Fase de Autorización (Validar permisos con Session Manager)
    try {
      const sessionMgr = serviceRegistry.has('core:session-manager')
        ? serviceRegistry.get<any>('core:session-manager')
        : null;
      if (sessionMgr && typeof sessionMgr.getActiveSessions === 'function') {
        const sessions = await sessionMgr.getActiveSessions();
        const session = Array.isArray(sessions) && sessions.length > 0 ? sessions[0] : null;
        if (action.metadata?.requireAdmin && (!session || session.role !== 'admin')) {
          eventBus.publish('action:permission-denied', { actionId: action.actionId, executorId: action.executorId });
          return this.finalizeFailed(action, 'Permiso denegado: Se requiere rol administrador.', startMs, startTime);
        }
      }
    } catch (e: any) {
      console.warn('[ActionPipeline] Advertencia en autorización:', e.message);
    }

    // 3. Fase de Preparación
    action.status = ActionState.Running;
    action.updatedAt = new Date().toISOString();
    eventBus.publish('action:started', { actionId: action.actionId, status: action.status });

    // 4. Fase de Ejecución
    const executor = this.registry.resolve(action.executorId);
    if (!executor) {
      return this.finalizeFailed(action, `No se encontró ningún ejecutor registrado para: "${action.executorId}"`, startMs, startTime);
    }

    try {
      const output = await executor.execute(action);

      // 5. Fase de Postprocesado (Completo con éxito)
      action.status = ActionState.Completed;
      action.updatedAt = new Date().toISOString();

      const duration = Date.now() - startMs;
      const result: IActionResult = {
        actionId: action.actionId,
        status: action.status,
        success: true,
        startTime,
        endTime: new Date().toISOString(),
        duration,
        output
      };

      action.result = result;

      // 6. Fase de Persistencia
      await this.persistAction(action);

      // 7. Fase de Eventos
      eventBus.publish('action:completed', { actionId: action.actionId, result });
      this.updateHealthMetrics(duration, true);

      return result;
    } catch (err: any) {
      return this.finalizeFailed(action, err.message || 'Error desconocido durante la ejecución.', startMs, startTime);
    }
  }

  private async finalizeFailed(action: IAction, errorMsg: string, startMs: number, startTime: string): Promise<IActionResult> {
    action.status = ActionState.Failed;
    action.updatedAt = new Date().toISOString();

    const duration = Date.now() - startMs;
    const result: IActionResult = {
      actionId: action.actionId,
      status: action.status,
      success: false,
      startTime,
      endTime: new Date().toISOString(),
      duration,
      error: errorMsg
    };

    action.result = result;

    await this.persistAction(action);
    eventBus.publish('action:failed', { actionId: action.actionId, error: errorMsg, result });
    this.updateHealthMetrics(duration, false);

    return result;
  }

  private async persistAction(action: IAction) {
    try {
      const actions = await actionRepository.readActions();
      const existingIdx = actions.findIndex(a => a.actionId === action.actionId);
      if (existingIdx !== -1) {
        actions[existingIdx] = action;
      } else {
        actions.push(action);
      }
      await actionRepository.writeActions(actions);
    } catch (e: any) {
      console.error('[ActionPipeline] Error al persistir acción:', e.message);
    }
  }

  private updateHealthMetrics(duration: number, success: boolean) {
    try {
      const healthMonitor = serviceRegistry.get<any>('core:health-monitor');
      if (healthMonitor) {
        // Registrar llamadas y telemetría en el monitor global
        healthMonitor.registerMetric('actions_executed', 1);
        if (!success) {
          healthMonitor.registerMetric('actions_errors', 1);
        }
        healthMonitor.registerMetric('actions_latency_ms', duration);
      }
    } catch (e) {}
  }
}
