import { serviceRegistry } from '../genesis-core/service-registry';
import { planRepository } from './repositories/plan-repository';
import { defaultPlanningStrategy } from './strategies/default-planning-strategy';
import { PlannerService } from './services/planner-service';

export const plannerService = new PlannerService(planRepository, defaultPlanningStrategy);

// Auto-registro en ServiceRegistry
serviceRegistry.register('core:planner-service', plannerService);

export * from './contracts/types';
export { PlanStatus } from './contracts/types';
export { planRepository } from './repositories/plan-repository';
