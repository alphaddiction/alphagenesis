import { IGoalRepository, IGoal } from '../contracts/types';
import { goalStorage } from '../storage/goal-storage';

export class GoalRepository implements IGoalRepository {
  private cache: IGoal[] = [];
  private initialized = false;

  private async ensureInitialized(): Promise<void> {
    if (!this.initialized) {
      this.cache = await goalStorage.readGoals();
      this.initialized = true;
    }
  }

  public async create(goal: IGoal): Promise<IGoal> {
    await this.ensureInitialized();
    this.cache.push(goal);
    await goalStorage.writeGoals(this.cache);
    return goal;
  }

  public async update(goal: IGoal): Promise<IGoal> {
    await this.ensureInitialized();
    const idx = this.cache.findIndex(g => g.goalId === goal.goalId);
    if (idx !== -1) {
      this.cache[idx] = goal;
      await goalStorage.writeGoals(this.cache);
    }
    return goal;
  }

  public async delete(goalId: string): Promise<boolean> {
    await this.ensureInitialized();
    const lenBefore = this.cache.length;
    this.cache = this.cache.filter(g => g.goalId !== goalId);
    if (this.cache.length !== lenBefore) {
      await goalStorage.writeGoals(this.cache);
      return true;
    }
    return false;
  }

  public async getById(goalId: string): Promise<IGoal | null> {
    await this.ensureInitialized();
    return this.cache.find(g => g.goalId === goalId) || null;
  }

  public async list(workspaceId: string): Promise<IGoal[]> {
    await this.ensureInitialized();
    return this.cache.filter(g => g.workspaceId === workspaceId);
  }
}
export const goalRepository = new GoalRepository();
