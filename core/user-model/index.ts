import { serviceRegistry } from '../genesis-core/service-registry';
import { UserModelManager } from './user-model-manager';

export * from './user-profile';
export { UserModelManager } from './user-model-manager';

export const userModelManager = new UserModelManager();

try {
  if (!serviceRegistry.has('core:user-model')) {
    serviceRegistry.register('core:user-model', userModelManager);
  }
} catch {}
