import { IWorkspaceService, IWorkspace, IWorkspaceRepository, IWorkspaceStorage } from '../contracts/types';
import { serviceRegistry } from '../../genesis-core/service-registry';

export class WorkspaceService implements IWorkspaceService {
  private repository: IWorkspaceRepository;
  private storage: IWorkspaceStorage;
  private activeWorkspaceId: string | null = null;

  constructor(repository: IWorkspaceRepository, storage: IWorkspaceStorage) {
    this.repository = repository;
    this.storage = storage;
  }

  public async initialize(): Promise<void> {
    // 1. Intentar cargar el ID de workspace activo persistido
    this.activeWorkspaceId = await this.storage.readActiveWorkspaceId();

    // 2. Verificar si hay workspaces existentes. Si no hay ninguno, crear el por defecto.
    const all = await this.repository.getAll();
    if (all.length === 0) {
      const defaultWS = await this.createWorkspace(
        'Mi Workspace Principal',
        'Espacio de trabajo inicial de Alpha',
        'alberto_genesis_id',
        'Sparkles',
        '#6366f1',
        { isDefault: true }
      );
      this.activeWorkspaceId = defaultWS.workspaceId;
      await this.storage.writeActiveWorkspaceId(this.activeWorkspaceId);
    } else if (!this.activeWorkspaceId || !all.some(w => w.workspaceId === this.activeWorkspaceId)) {
      // Si el id guardado no es válido, activar el primero de la lista
      const activeWS = all.filter(w => w.status !== 'deleted')[0] || all[0];
      this.activeWorkspaceId = activeWS.workspaceId;
      await this.storage.writeActiveWorkspaceId(this.activeWorkspaceId);
    }

    this.logInfo(`Workspace OS inicializado con éxito. Workspace activo actual: "${this.activeWorkspaceId}"`);
    this.publishEvent('workspace:loaded', { workspaceId: this.activeWorkspaceId });
    this.recordMetrics();
  }

  public async createWorkspace(
    name: string,
    description: string,
    ownerId: string,
    icon = 'FolderOpen',
    color = '#6366f1',
    configuration: Record<string, any> = {}
  ): Promise<IWorkspace> {
    const workspaceId = `ws_${Date.now()}`;
    const newWorkspace: IWorkspace = {
      workspaceId,
      name,
      description,
      icon,
      color,
      createdAt: new Date().toISOString(),
      updatedAt: new Date().toISOString(),
      ownerId,
      status: 'active',
      configuration,
      metadata: {}
    };

    await this.repository.save(newWorkspace);
    this.logInfo(`Workspace "${name}" (${workspaceId}) creado por "${ownerId}".`);
    this.publishEvent('workspace:created', { workspaceId, name });
    this.recordMetrics();

    return newWorkspace;
  }

  public async updateWorkspace(workspaceId: string, updates: Partial<IWorkspace>): Promise<IWorkspace> {
    const existing = await this.repository.getById(workspaceId);
    if (!existing) {
      throw new Error(`WorkspaceService: No se encontró el workspace con ID "${workspaceId}".`);
    }

    const updated: IWorkspace = {
      ...existing,
      ...updates,
      updatedAt: new Date().toISOString()
    };

    await this.repository.save(updated);
    this.logInfo(`Workspace "${existing.name}" (${workspaceId}) actualizado.`);
    this.publishEvent('workspace:updated', { workspaceId, updates });

    if (updates.configuration) {
      this.publishEvent('workspace:config-changed', { workspaceId, configuration: updates.configuration });
    }

    return updated;
  }

  public async deleteWorkspace(workspaceId: string): Promise<boolean> {
    const existing = await this.repository.getById(workspaceId);
    if (!existing) return false;

    // Marcado lógico
    existing.status = 'deleted';
    await this.repository.save(existing);
    
    this.logInfo(`Workspace "${existing.name}" (${workspaceId}) marcado como eliminado.`);
    this.publishEvent('workspace:deleted', { workspaceId });

    // Si el eliminado era el activo, conmutar a otro
    if (this.activeWorkspaceId === workspaceId) {
      const all = await this.repository.getAll();
      const nextActive = all.find(w => w.status !== 'deleted');
      if (nextActive) {
        await this.setActiveWorkspace(nextActive.workspaceId);
      } else {
        // Si no queda ninguno, crear uno por defecto limpio
        const cleanWS = await this.createWorkspace(
          'Workspace Respaldo',
          'Espacio recreado automáticamente tras eliminación de todos los workspaces',
          existing.ownerId
        );
        await this.setActiveWorkspace(cleanWS.workspaceId);
      }
    }

    this.recordMetrics();
    return true;
  }

  public async duplicateWorkspace(workspaceId: string, newName: string): Promise<IWorkspace> {
    const src = await this.repository.getById(workspaceId);
    if (!src) {
      throw new Error(`WorkspaceService: No se pudo duplicar, origen "${workspaceId}" no existe.`);
    }

    const dup = await this.createWorkspace(
      newName,
      `Duplicado de: ${src.description}`,
      src.ownerId,
      src.icon,
      src.color,
      { ...src.configuration }
    );

    this.logInfo(`Workspace "${src.name}" duplicado con éxito como "${newName}" (${dup.workspaceId}).`);
    return dup;
  }

  public async listWorkspaces(): Promise<IWorkspace[]> {
    const all = await this.repository.getAll();
    return all.filter(w => w.status !== 'deleted');
  }

  public async getActiveWorkspace(): Promise<IWorkspace | null> {
    if (!this.activeWorkspaceId) return null;
    return this.repository.getById(this.activeWorkspaceId);
  }

  public async setActiveWorkspace(workspaceId: string): Promise<void> {
    const existing = await this.repository.getById(workspaceId);
    if (!existing || existing.status === 'deleted') {
      throw new Error(`WorkspaceService: No se puede activar un workspace inexistente o borrado ("${workspaceId}").`);
    }

    const prevActive = this.activeWorkspaceId;
    this.activeWorkspaceId = workspaceId;
    await this.storage.writeActiveWorkspaceId(workspaceId);

    if (prevActive) {
      this.publishEvent('workspace:closed', { workspaceId: prevActive });
    }

    this.logInfo(`Workspace activo cambiado de "${prevActive}" a "${workspaceId}".`);
    this.publishEvent('workspace:selected', { workspaceId });
    this.recordMetrics();
  }

  private publishEvent(topic: string, payload: any): void {
    try {
      const eventBus = serviceRegistry.get<any>('core:event-bus');
      if (eventBus) {
        eventBus.publish(topic, payload);
      }
    } catch (e) {}
  }

  private logInfo(msg: string): void {
    try {
      const logger = serviceRegistry.get<any>('core:logger');
      if (logger) logger.info('WorkspaceOS', msg);
    } catch (e) {
      console.log(`[WorkspaceOS] [INFO] ${msg}`);
    }
  }

  private recordMetrics(): void {
    try {
      const health = serviceRegistry.get<any>('core:health-monitor');
      if (health) {
        this.listWorkspaces().then(list => {
          health.recordResponseTime('WorkspaceOS', list.length);
        });
      }
    } catch (e) {}
  }
}
