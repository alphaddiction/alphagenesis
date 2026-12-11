import { serviceRegistry } from '../genesis-core/service-registry';
import { goalRepository } from './repositories/goal-repository';
import { GoalService } from './services/goal-service';

export const goalService = new GoalService(goalRepository);

// Auto-registro dinámico
serviceRegistry.register('core:goal-service', goalService);
export * from './contracts/types';
export { GoalState } from './contracts/types';
export { goalRepository } from './repositories/goal-repository';
