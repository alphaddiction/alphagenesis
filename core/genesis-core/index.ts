import { serviceRegistry } from './service-registry';
import { eventBus } from './event-bus';
import { logger } from './logger';
import { configManager } from './config-manager';
import { taskScheduler } from './task-scheduler';
import { healthMonitor } from './health-monitor';
import { lifecycleManager } from './lifecycle-manager';
import { moduleLoader } from './module-loader';
import { bootManager } from './boot-manager';
import { pluginLoader } from './plugin-loader';
import { intelligenceOrchestrator } from './intelligence-orchestrator';
import { actionOS } from '../action-os';
import { memoryOS } from '../memory-os';
import { identityService, sessionManager } from '../identity-os';
import { brainOS } from '../brain-os';
import { workspaceService } from '../workspace-os';
import { filesystemOS } from '../filesystem-os';
import { goalService } from '../goal-engine';
import { personaService } from '../persona-engine';
import { plannerService } from '../planner-os';
import { userModelManager } from '../user-model';
import {
  behaviorSecurityService,
  dataSecurityService,
  identitySecurityService
} from '../security-os';
import '../ai-provider-os';

export * from './types';

export {
  serviceRegistry,
  eventBus,
  logger,
  configManager,
  taskScheduler,
  healthMonitor,
  lifecycleManager,
  moduleLoader,
  bootManager,
  pluginLoader,
  intelligenceOrchestrator,
  actionOS,
  memoryOS,
  identityService,
  sessionManager,
  brainOS,
  workspaceService,
  filesystemOS,
  goalService,
  personaService,
  plannerService,
  userModelManager,
  behaviorSecurityService,
  dataSecurityService,
  identitySecurityService,
};

serviceRegistry.register('core:event-bus', eventBus);
serviceRegistry.register('core:logger', logger);
serviceRegistry.register('core:config-manager', configManager);
serviceRegistry.register('core:task-scheduler', taskScheduler);
serviceRegistry.register('core:health-monitor', healthMonitor);
serviceRegistry.register('core:lifecycle-manager', lifecycleManager);
serviceRegistry.register('core:module-loader', moduleLoader);
serviceRegistry.register('core:boot-manager', bootManager);
serviceRegistry.register('core:plugin-loader', pluginLoader);
serviceRegistry.register('core:intelligence-orchestrator', intelligenceOrchestrator);
serviceRegistry.register('core:action-os', actionOS);
serviceRegistry.register('core:memory-os', memoryOS);
serviceRegistry.register('core:identity-service', identityService);
serviceRegistry.register('core:session-manager', sessionManager);
serviceRegistry.register('core:brain-os', brainOS);
serviceRegistry.register('core:filesystem-service', filesystemOS);
serviceRegistry.register('core:goal-service', goalService);
serviceRegistry.register('core:persona-service', personaService);
serviceRegistry.register('core:planner-service', plannerService);
serviceRegistry.register('core:user-model', userModelManager);
serviceRegistry.register('core:behavior-security', behaviorSecurityService);
serviceRegistry.register('core:data-security', dataSecurityService);
serviceRegistry.register('core:identity-security', identitySecurityService);

console.log('[GenesisCore] Central services successfully registered in ServiceRegistry.');
