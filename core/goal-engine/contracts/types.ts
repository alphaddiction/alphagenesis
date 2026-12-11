export enum GoalState {
  Pending = 'Pending',
  Active = 'Active',
  Blocked = 'Blocked',
  Paused = 'Paused',
  Completed = 'Completed',
  Cancelled = 'Cancelled',
  Archived = 'Archived'
}

export interface IGoal {
  goalId: string;
  workspaceId: string;
  ownerId: string;
  title: string;
  description: string;
  priority: number;
  status: GoalState;
  progress: number;
  createdAt: string;
  updatedAt: string;
  deadline?: string;
  tags: string[];
  metadata: Record<string, any>;
  dependencies?: string[];
  parentId?: string;
}

export interface IGoalRepository {
  create(goal: IGoal): Promise<IGoal>;
  update(goal: IGoal): Promise<IGoal>;
  delete(goalId: string): Promise<boolean>;
  getById(goalId: string): Promise<IGoal | null>;
  list(workspaceId: string): Promise<IGoal[]>;
}

export interface IGoalService {
  createGoal(
    title: string,
    description: string,
    ownerId: string,
    priority?: number,
    deadline?: string,
    tags?: string[],
    dependencies?: string[],
    parentId?: string
  ): Promise<IGoal>;
  
  updateGoal(goalId: string, updates: Partial<IGoal>): Promise<IGoal>;
  deleteGoal(goalId: string): Promise<boolean>;
  getGoal(goalId: string): Promise<IGoal | null>;
  listGoals(): Promise<IGoal[]>;
  updateProgress(goalId: string, progress: number): Promise<IGoal>;
}
