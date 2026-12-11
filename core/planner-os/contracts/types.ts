export enum PlanStatus {
  Draft = 'Draft',
  Ready = 'Ready',
  Running = 'Running',
  Waiting = 'Waiting',
  Paused = 'Paused',
  Completed = 'Completed',
  Cancelled = 'Cancelled',
  Failed = 'Failed'
}

export interface IPlanStep {
  stepId: string;
  planId: string;
  title: string;
  description: string;
  status: PlanStatus;
  order: number;
  priority: number;
  estimatedDuration: number; // en minutos
  dependencies: string[]; // stepIds
  requiresConfirmation: boolean;
  canRunAutomatically: boolean;
  metadata: Record<string, any>;
}

export interface IPlan {
  planId: string;
  workspaceId: string;
  goalId: string;
  ownerId: string;
  title: string;
  description: string;
  status: PlanStatus;
  priority: number;
  createdAt: string;
  updatedAt: string;
  metadata: Record<string, any>;
  steps: IPlanStep[];
}

export interface IPlanningStrategy {
  name: string;
  generatePlan(goalId: string, title: string, description: string, priority: number): Promise<IPlanStep[]>;
}

export interface IPlanRepository {
  create(plan: IPlan): Promise<IPlan>;
  update(plan: IPlan): Promise<IPlan>;
  delete(planId: string): Promise<boolean>;
  getById(planId: string): Promise<IPlan | null>;
  getByGoalId(goalId: string): Promise<IPlan | null>;
  list(workspaceId: string): Promise<IPlan[]>;
}

export interface IPlannerService {
  createPlan(goalId: string, title: string, description: string, priority?: number): Promise<IPlan>;
  updatePlan(planId: string, updates: Partial<IPlan>): Promise<IPlan>;
  deletePlan(planId: string): Promise<boolean>;
  getPlan(planId: string): Promise<IPlan | null>;
  listPlans(): Promise<IPlan[]>;
  updateStepStatus(planId: string, stepId: string, status: PlanStatus): Promise<IPlan>;
  reorderSteps(planId: string, stepIdsOrder: string[]): Promise<IPlan>;
  recalculatePlan(planId: string): Promise<IPlan>;
}
