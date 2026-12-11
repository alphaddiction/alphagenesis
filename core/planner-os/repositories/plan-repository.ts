import { IPlanRepository, IPlan } from '../contracts/types';
import { planStorage } from '../storage/plan-storage';

export class PlanRepository implements IPlanRepository {
  private cache: IPlan[] = [];
  private initialized = false;

  private async ensureInitialized(): Promise<void> {
    if (!this.initialized) {
      this.cache = await planStorage.readPlans();
      this.initialized = true;
    }
  }

  public async create(plan: IPlan): Promise<IPlan> {
    await this.ensureInitialized();
    this.cache.push(plan);
    await planStorage.writePlans(this.cache);
    return plan;
  }

  public async update(plan: IPlan): Promise<IPlan> {
    await this.ensureInitialized();
    const idx = this.cache.findIndex(p => p.planId === plan.planId);
    if (idx !== -1) {
      this.cache[idx] = plan;
      await planStorage.writePlans(this.cache);
    }
    return plan;
  }

  public async delete(planId: string): Promise<boolean> {
    await this.ensureInitialized();
    const lenBefore = this.cache.length;
    this.cache = this.cache.filter(p => p.planId !== planId);
    if (this.cache.length !== lenBefore) {
      await planStorage.writePlans(this.cache);
      return true;
    }
    return false;
  }

  public async getById(planId: string): Promise<IPlan | null> {
    await this.ensureInitialized();
    return this.cache.find(p => p.planId === planId) || null;
  }

  public async getByGoalId(goalId: string): Promise<IPlan | null> {
    await this.ensureInitialized();
    return this.cache.find(p => p.goalId === goalId) || null;
  }

  public async list(workspaceId: string): Promise<IPlan[]> {
    await this.ensureInitialized();
    return this.cache.filter(p => p.workspaceId === workspaceId);
  }
}
export const planRepository = new PlanRepository();
