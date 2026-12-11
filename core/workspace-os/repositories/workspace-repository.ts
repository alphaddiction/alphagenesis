import { IWorkspaceRepository, IWorkspace, IWorkspaceStorage } from '../contracts/types';

export class WorkspaceRepository implements IWorkspaceRepository {
  private cache = new Map<string, IWorkspace>();
  private storage: IWorkspaceStorage;
  private initialized = false;

  constructor(storage: IWorkspaceStorage) {
    this.storage = storage;
  }

  private async ensureInitialized(): Promise<void> {
    if (this.initialized) return;
    const workspaces = await this.storage.readWorkspaces();
    for (const w of workspaces) {
      this.cache.set(w.workspaceId, w);
    }
    this.initialized = true;
  }

  public async getById(workspaceId: string): Promise<IWorkspace | null> {
    await this.ensureInitialized();
    return this.cache.get(workspaceId) || null;
  }

  public async getAll(): Promise<IWorkspace[]> {
    await this.ensureInitialized();
    return Array.from(this.cache.values());
  }

  public async save(workspace: IWorkspace): Promise<void> {
    await this.ensureInitialized();
    this.cache.set(workspace.workspaceId, workspace);
    await this.storage.writeWorkspaces(Array.from(this.cache.values()));
  }

  public async delete(workspaceId: string): Promise<boolean> {
    await this.ensureInitialized();
    if (!this.cache.has(workspaceId)) return false;
    this.cache.delete(workspaceId);
    await this.storage.writeWorkspaces(Array.from(this.cache.values()));
    return true;
  }
}
