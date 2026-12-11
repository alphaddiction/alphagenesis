import { WorkspaceStorage } from './storage/workspace-storage';
import { WorkspaceRepository } from './repositories/workspace-repository';
import { WorkspaceService } from './services/workspace-service';
import { serviceRegistry } from '../genesis-core/service-registry';

export * from './contracts/types';
export * from './storage/workspace-storage';
export * from './repositories/workspace-repository';
export * from './services/workspace-service';

const workspaceStorage = new WorkspaceStorage();
const workspaceRepository = new WorkspaceRepository(workspaceStorage);
export const workspaceService = new WorkspaceService(workspaceRepository, workspaceStorage);

// Registrar dinámicamente en el ServiceRegistry para que todo módulo pueda resolverlo
serviceRegistry.register('core:workspace-service', workspaceService);

// Inicialización asíncrona no bloqueante
workspaceService.initialize().catch(err => {
  console.error('[WorkspaceOS] Fallo crítico durante la inicialización:', err);
});
