export interface IWorkspace {
  workspaceId: string;
  name: string;
  description: string;
  icon: string;
  color: string;
  createdAt: string;
  updatedAt: string;
  ownerId: string;
  status: 'active' | 'archived' | 'deleted';
  configuration: Record<string, any>;
  metadata: Record<string, any>;
}

export interface IWorkspaceContext {
  workspaceId: string;
  name: string;
  configuration: Record<string, any>;
}

export interface IWorkspaceStorage {
  readWorkspaces(): Promise<IWorkspace[]>;
  writeWorkspaces(workspaces: IWorkspace[]): Promise<void>;
  readActiveWorkspaceId(): Promise<string | null>;
  writeActiveWorkspaceId(workspaceId: string | null): Promise<void>;
}

export interface IWorkspaceRepository {
  getById(workspaceId: string): Promise<IWorkspace | null>;
  getAll(): Promise<IWorkspace[]>;
  save(workspace: IWorkspace): Promise<void>;
  delete(workspaceId: string): Promise<boolean>;
}

export interface IWorkspaceService {
  createWorkspace(
    name: string,
    description: string,
    ownerId: string,
    icon?: string,
    color?: string,
    configuration?: Record<string, any>
  ): Promise<IWorkspace>;
  updateWorkspace(workspaceId: string, updates: Partial<IWorkspace>): Promise<IWorkspace>;
  deleteWorkspace(workspaceId: string): Promise<boolean>;
  duplicateWorkspace(workspaceId: string, newName: string): Promise<IWorkspace>;
  listWorkspaces(): Promise<IWorkspace[]>;
  getActiveWorkspace(): Promise<IWorkspace | null>;
  setActiveWorkspace(workspaceId: string): Promise<void>;
}
