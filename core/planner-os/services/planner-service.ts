import { IPlannerService, IPlanRepository, IPlan, IPlanStep, PlanStatus, IPlanningStrategy } from '../contracts/types';
import { serviceRegistry } from '../../genesis-core/service-registry';
import { eventBus } from '../../genesis-core/event-bus';

export class PlannerService implements IPlannerService {
  private repository: IPlanRepository;
  private strategy: IPlanningStrategy;

  constructor(repository: IPlanRepository, strategy: IPlanningStrategy) {
    this.repository = repository;
    this.strategy = strategy;
    this.subscribeToEvents();
  }

  private subscribeToEvents(): void {
    // Escuchar eventos en caliente para replanificar automáticamente
    eventBus.subscribe('goal:progress-changed', async (event: any) => {
      this.logInfo(`Replanificación reactiva detectada por cambio de progreso en objetivo: ${event.goalId}`);
      const plan = await this.repository.getByGoalId(event.goalId);
      if (plan) {
        await this.recalculatePlan(plan.planId);
      }
    });

    eventBus.subscribe('goal:completed', async (event: any) => {
      this.logInfo(`Completación de objetivo recibida: ${event.goalId}. Finalizando plan correspondiente.`);
      const plan = await this.repository.getByGoalId(event.goalId);
      if (plan && plan.status !== PlanStatus.Completed) {
        await this.updatePlan(plan.planId, { status: PlanStatus.Completed });
      }
    });
  }

  public async createPlan(goalId: string, title: string, description: string, priority = 5): Promise<IPlan> {
    const wsService = serviceRegistry.get<any>('core:workspace-service');
    const active = await wsService.getActiveWorkspace();
    const workspaceId = active?.workspaceId || 'default';

    const planId = `plan_${Date.now()}_${Math.random().toString(36).substring(2, 6)}`;
    const steps = await this.strategy.generatePlan(goalId, title, description, priority);
    
    // Vincular pasos al plan
    steps.forEach(s => s.planId = planId);

    const plan: IPlan = {
      planId,
      workspaceId,
      goalId,
      ownerId: 'alberto_genesis_id',
      title,
      description,
      status: PlanStatus.Ready,
      priority,
      createdAt: new Date().toISOString(),
      updatedAt: new Date().toISOString(),
      metadata: {},
      steps
    };

    const created = await this.repository.create(plan);
    this.logInfo(`Plan creado: "${created.title}" con ${created.steps.length} pasos.`);
    eventBus.publish('plan:created', { workspaceId, plan: created });
    
    created.steps.forEach(step => {
      eventBus.publish('step:created', { workspaceId, planId, stepId: step.stepId });
    });

    this.recordMetrics(workspaceId);
    return created;
  }

  public async updatePlan(planId: string, updates: Partial<IPlan>): Promise<IPlan> {
    const plan = await this.repository.getById(planId);
    if (!plan) throw new Error(`Plan con ID ${planId} no encontrado.`);

    const merged: IPlan = {
      ...plan,
      ...updates,
      updatedAt: new Date().toISOString()
    };

    const updated = await this.repository.update(merged);
    this.logInfo(`Plan actualizado: "${updated.title}". Estado: ${updated.status}`);
    eventBus.publish('plan:updated', { workspaceId: updated.workspaceId, plan: updated });
    
    this.recordMetrics(updated.workspaceId);
    return updated;
  }

  public async deletePlan(planId: string): Promise<boolean> {
    const plan = await this.repository.getById(planId);
    if (!plan) return false;

    const success = await this.repository.delete(planId);
    if (success) {
      this.logInfo(`Plan eliminado: ID ${planId}`);
      eventBus.publish('plan:deleted', { workspaceId: plan.workspaceId, planId });
      this.recordMetrics(plan.workspaceId);
    }
    return success;
  }

  public async getPlan(planId: string): Promise<IPlan | null> {
    return this.repository.getById(planId);
  }

  public async listPlans(): Promise<IPlan[]> {
    const wsService = serviceRegistry.get<any>('core:workspace-service');
    const active = await wsService.getActiveWorkspace();
    const workspaceId = active?.workspaceId || 'default';
    return this.repository.list(workspaceId);
  }

  public async updateStepStatus(planId: string, stepId: string, status: PlanStatus): Promise<IPlan> {
    const plan = await this.repository.getById(planId);
    if (!plan) throw new Error(`Plan con ID ${planId} no encontrado.`);

    const step = plan.steps.find(s => s.stepId === stepId);
    if (!step) throw new Error(`Paso con ID ${stepId} no encontrado en el plan.`);

    const oldStatus = step.status;
    step.status = status;
    plan.updatedAt = new Date().toISOString();

    this.logInfo(`Paso "${step.title}" de plan "${plan.title}" modificado a: ${status}`);

    if (status === PlanStatus.Completed) {
      eventBus.publish('step:completed', { workspaceId: plan.workspaceId, planId, stepId });
      // Intentar desbloquear dependencias
      this.unlockNextSteps(plan, stepId);
    } else if (status === PlanStatus.Failed) {
      eventBus.publish('step:blocked', { workspaceId: plan.workspaceId, planId, stepId });
    }

    // Verificar si todos los pasos terminaron
    const allCompleted = plan.steps.every(s => s.status === PlanStatus.Completed);
    if (allCompleted) {
      plan.status = PlanStatus.Completed;
      this.logInfo(`Plan "${plan.title}" completado con éxito al finalizar todos sus pasos.`);
      eventBus.publish('plan:completed', { workspaceId: plan.workspaceId, planId });

      // Propagar opcionalmente a Goal Engine para marcarlo completo
      try {
        const goalService = serviceRegistry.get<any>('core:goal-service');
        if (goalService) {
          await goalService.updateProgress(plan.goalId, 100);
        }
      } catch (e) {}
    } else {
      plan.status = PlanStatus.Running;
    }

    const updated = await this.repository.update(plan);
    eventBus.publish('plan:updated', { workspaceId: plan.workspaceId, plan: updated });
    return updated;
  }

  public async reorderSteps(planId: string, stepIdsOrder: string[]): Promise<IPlan> {
    const plan = await this.repository.getById(planId);
    if (!plan) throw new Error(`Plan con ID ${planId} no encontrado.`);

    // Reordenar
    const reordered: IPlanStep[] = [];
    stepIdsOrder.forEach((id, idx) => {
      const step = plan.steps.find(s => s.stepId === id);
      if (step) {
        step.order = idx + 1;
        reordered.push(step);
      }
    });

    // Añadir los que falten por error
    plan.steps.forEach(s => {
      if (!reordered.find(r => r.stepId === s.stepId)) {
        s.order = reordered.length + 1;
        reordered.push(s);
      }
    });

    plan.steps = reordered;
    plan.updatedAt = new Date().toISOString();
    
    const updated = await this.repository.update(plan);
    this.logInfo(`Pasos de plan "${plan.title}" reordenados.`);
    eventBus.publish('plan:recalculated', { workspaceId: plan.workspaceId, planId });
    return updated;
  }

  public async recalculatePlan(planId: string): Promise<IPlan> {
    const plan = await this.repository.getById(planId);
    if (!plan) throw new Error(`Plan con ID ${planId} no encontrado.`);

    // Recalcular dependencias rotas y activar pasos sin dependencias
    plan.steps.forEach(step => {
      if (step.status === PlanStatus.Draft || step.status === PlanStatus.Failed) {
        const unresolved = step.dependencies.filter(depId => {
          const depStep = plan.steps.find(s => s.stepId === depId);
          return !depStep || depStep.status !== PlanStatus.Completed;
        });

        if (unresolved.length === 0) {
          step.status = PlanStatus.Ready;
        } else {
          step.status = PlanStatus.Draft;
        }
      }
    });

    plan.updatedAt = new Date().toISOString();
    const updated = await this.repository.update(plan);
    this.logInfo(`Plan "${plan.title}" recalculado.`);
    eventBus.publish('plan:recalculated', { workspaceId: plan.workspaceId, planId });
    return updated;
  }

  private unlockNextSteps(plan: IPlan, completedStepId: string): void {
    plan.steps.forEach(step => {
      if (step.dependencies.includes(completedStepId)) {
        const unresolved = step.dependencies.filter(depId => {
          const depStep = plan.steps.find(s => s.stepId === depId);
          return !depStep || depStep.status !== PlanStatus.Completed;
        });

        if (unresolved.length === 0 && step.status !== PlanStatus.Completed) {
          step.status = PlanStatus.Ready;
          this.logInfo(`Desbloqueado paso "${step.title}" ya que sus dependencias se resolvieron.`);
        }
      }
    });
  }

  private logInfo(msg: string): void {
    try {
      const logger = serviceRegistry.get<any>('core:logger');
      if (logger) logger.info('PlannerOS', msg);
    } catch (e) {
      console.log(`[PlannerOS] [INFO] ${msg}`);
    }
  }

  private recordMetrics(workspaceId: string): void {
    try {
      const health = serviceRegistry.get<any>('core:health-monitor');
      if (health) {
        this.repository.list(workspaceId).then(list => {
          const active = list.filter(p => p.status === PlanStatus.Running).length;
          const completed = list.filter(p => p.status === PlanStatus.Completed).length;
          health.recordResponseTime('PlannerOS_ActiveCount', active);
          health.recordResponseTime('PlannerOS_CompletedCount', completed);
        });
      }
    } catch (e) {}
  }
}
