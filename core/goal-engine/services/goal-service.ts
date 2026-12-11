import { IGoalService, IGoalRepository, IGoal, GoalState } from '../contracts/types';
import { serviceRegistry } from '../../genesis-core/service-registry';
import { eventBus } from '../../genesis-core/event-bus';

export class GoalService implements IGoalService {
  private repository: IGoalRepository;

  constructor(repository: IGoalRepository) {
    this.repository = repository;
  }

  public async createGoal(
    title: string,
    description: string,
    ownerId: string,
    priority = 5,
    deadline?: string,
    tags: string[] = [],
    dependencies: string[] = [],
    parentId?: string
  ): Promise<IGoal> {
    const wsService = serviceRegistry.get<any>('core:workspace-service');
    const active = await wsService.getActiveWorkspace();
    const workspaceId = active?.workspaceId || 'default';

    // Determinar estado inicial basado en dependencias
    let status = GoalState.Pending;
    if (dependencies.length > 0) {
      const allGoals = await this.repository.list(workspaceId);
      const activeDeps = dependencies.filter(depId => {
        const depGoal = allGoals.find(g => g.goalId === depId);
        return !depGoal || depGoal.status !== GoalState.Completed;
      });
      if (activeDeps.length > 0) {
        status = GoalState.Blocked;
      }
    }

    const goal: IGoal = {
      goalId: `goal_${Date.now()}_${Math.random().toString(36).substring(2, 6)}`,
      workspaceId,
      ownerId,
      title,
      description,
      priority,
      status,
      progress: 0,
      createdAt: new Date().toISOString(),
      updatedAt: new Date().toISOString(),
      deadline,
      tags,
      metadata: {},
      dependencies,
      parentId
    };

    const created = await this.repository.create(goal);
    this.logInfo(`Objetivo creado: "${created.title}" (ID: ${created.goalId}). Estado: ${created.status}`);
    
    eventBus.publish('goal:created', { workspaceId, goal: created });
    if (created.status === GoalState.Blocked) {
      eventBus.publish('goal:blocked', { workspaceId, goalId: created.goalId });
    }

    // Si tiene padre, recalcular progreso del padre
    if (parentId) {
      await this.recalculateParentProgress(parentId, workspaceId);
    }

    this.recordMetrics(workspaceId);
    return created;
  }

  public async updateGoal(goalId: string, updates: Partial<IGoal>): Promise<IGoal> {
    const goal = await this.repository.getById(goalId);
    if (!goal) throw new Error(`Objetivo con ID ${goalId} no encontrado.`);

    const oldStatus = goal.status;
    const oldProgress = goal.progress;

    // Fusionar cambios
    const nextGoal: IGoal = {
      ...goal,
      ...updates,
      updatedAt: new Date().toISOString()
    };

    // Forzar consistencia de progreso y estado
    if (nextGoal.progress >= 100) {
      nextGoal.progress = 100;
      nextGoal.status = GoalState.Completed;
    } else if (nextGoal.status === GoalState.Completed && nextGoal.progress < 100) {
      nextGoal.progress = 100;
    }

    const updated = await this.repository.update(nextGoal);
    this.logInfo(`Objetivo actualizado: "${updated.title}". Progreso: ${updated.progress}%, Estado: ${updated.status}`);

    // Emitir eventos
    eventBus.publish('goal:updated', { workspaceId: updated.workspaceId, goal: updated });
    
    if (oldProgress !== updated.progress) {
      eventBus.publish('goal:progress-changed', { workspaceId: updated.workspaceId, goalId, progress: updated.progress });
    }

    if (oldStatus !== updated.status) {
      this.handleStatusChangeEvents(updated, oldStatus);
    }

    // Lógica colateral al completar un objetivo: desbloquear dependencias
    if (updated.status === GoalState.Completed && oldStatus !== GoalState.Completed) {
      await this.unlockDependencies(goalId, updated.workspaceId);
    }

    // Recalcular progreso de padres si aplica
    if (updated.parentId) {
      await this.recalculateParentProgress(updated.parentId, updated.workspaceId);
    }

    this.recordMetrics(updated.workspaceId);
    return updated;
  }

  public async deleteGoal(goalId: string): Promise<boolean> {
    const goal = await this.repository.getById(goalId);
    if (!goal) return false;

    const success = await this.repository.delete(goalId);
    if (success) {
      this.logInfo(`Objetivo eliminado: ID ${goalId}`);
      eventBus.publish('goal:deleted', { workspaceId: goal.workspaceId, goalId });
      
      if (goal.parentId) {
        await this.recalculateParentProgress(goal.parentId, goal.workspaceId);
      }
      this.recordMetrics(goal.workspaceId);
    }
    return success;
  }

  public async getGoal(goalId: string): Promise<IGoal | null> {
    return this.repository.getById(goalId);
  }

  public async listGoals(): Promise<IGoal[]> {
    const wsService = serviceRegistry.get<any>('core:workspace-service');
    const active = await wsService.getActiveWorkspace();
    const workspaceId = active?.workspaceId || 'default';
    return this.repository.list(workspaceId);
  }

  public async updateProgress(goalId: string, progress: number): Promise<IGoal> {
    return this.updateGoal(goalId, { progress });
  }

  private async unlockDependencies(completedGoalId: string, workspaceId: string): Promise<void> {
    const allGoals = await this.repository.list(workspaceId);
    for (const goal of allGoals) {
      if (goal.status === GoalState.Blocked && goal.dependencies?.includes(completedGoalId)) {
        // Verificar si todas las dependencias están resueltas
        const unresolved = [];
        for (const depId of (goal.dependencies || [])) {
          const depGoal = allGoals.find(g => g.goalId === depId);
          if (depGoal && depGoal.status !== GoalState.Completed && depGoal.goalId !== completedGoalId) {
            unresolved.push(depId);
          }
        }

        if (unresolved.length === 0) {
          this.logInfo(`Desbloqueando objetivo "${goal.title}" (ID: ${goal.goalId}) ya que todas sus dependencias están completas.`);
          await this.updateGoal(goal.goalId, { status: GoalState.Active });
        }
      }
    }
  }

  private async recalculateParentProgress(parentId: string, workspaceId: string): Promise<void> {
    const allGoals = await this.repository.list(workspaceId);
    const children = allGoals.filter(g => g.parentId === parentId);
    if (children.length === 0) return;

    const totalProgress = children.reduce((acc, curr) => acc + curr.progress, 0);
    const averageProgress = Math.round(totalProgress / children.length);

    const parentGoal = allGoals.find(g => g.goalId === parentId);
    if (parentGoal && parentGoal.progress !== averageProgress) {
      this.logInfo(`Recalculando progreso de objetivo padre "${parentGoal.title}" a ${averageProgress}% debido a cambios en sus subobjetivos.`);
      await this.updateGoal(parentId, { progress: averageProgress });
    }
  }

  private handleStatusChangeEvents(goal: IGoal, oldStatus: GoalState): void {
    const payload = { workspaceId: goal.workspaceId, goalId: goal.goalId };
    
    switch (goal.status) {
      case GoalState.Active:
        eventBus.publish('goal:started', payload);
        break;
      case GoalState.Paused:
        eventBus.publish('goal:paused', payload);
        break;
      case GoalState.Completed:
        eventBus.publish('goal:completed', payload);
        break;
      case GoalState.Cancelled:
        eventBus.publish('goal:cancelled', payload);
        break;
      case GoalState.Blocked:
        eventBus.publish('goal:blocked', payload);
        break;
    }
  }

  private logInfo(msg: string): void {
    try {
      const logger = serviceRegistry.get<any>('core:logger');
      if (logger) logger.info('GoalEngine', msg);
    } catch (e) {
      console.log(`[GoalEngine] [INFO] ${msg}`);
    }
  }

  private recordMetrics(workspaceId: string): void {
    try {
      const health = serviceRegistry.get<any>('core:health-monitor');
      if (health) {
        this.repository.list(workspaceId).then(list => {
          const active = list.filter(g => g.status === GoalState.Active).length;
          const completed = list.filter(g => g.status === GoalState.Completed).length;
          health.recordResponseTime('GoalEngine_ActiveCount', active);
          health.recordResponseTime('GoalEngine_CompletedCount', completed);
        });
      }
    } catch (e) {}
  }
}
