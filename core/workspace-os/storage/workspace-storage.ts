import { IWorkspaceStorage, IWorkspace } from '../contracts/types';
import * as fs from 'fs';
import * as path from 'path';

export class WorkspaceStorage implements IWorkspaceStorage {
  private filePath: string;
  private activePath: string;

  constructor() {
    const appData = process.env.APPDATA || (process.platform === 'darwin' ? (process.env.HOME + '/Library/Application Support') : (process.env.HOME + '/.config'));
    const dir = path.join(appData, 'alpha-addiction');
    if (!fs.existsSync(dir)) {
      fs.mkdirSync(dir, { recursive: true });
    }
    this.filePath = path.join(dir, 'workspaces.json');
    this.activePath = path.join(dir, 'active_workspace.json');
  }

  public async readWorkspaces(): Promise<IWorkspace[]> {
    try {
      if (!fs.existsSync(this.filePath)) {
        return [];
      }
      const data = fs.readFileSync(this.filePath, 'utf8');
      return JSON.parse(data || '[]');
    } catch (e) {
      return [];
    }
  }

  public async writeWorkspaces(workspaces: IWorkspace[]): Promise<void> {
    try {
      fs.writeFileSync(this.filePath, JSON.stringify(workspaces, null, 2), 'utf8');
    } catch (e) {
      throw new Error(`WorkspaceStorage: Error escribiendo workspaces.json: ${(e as Error).message}`);
    }
  }

  public async readActiveWorkspaceId(): Promise<string | null> {
    try {
      if (!fs.existsSync(this.activePath)) {
        return null;
      }
      const data = fs.readFileSync(this.activePath, 'utf8');
      const parsed = JSON.parse(data || '{}');
      return parsed.activeWorkspaceId || null;
    } catch (e) {
      return null;
    }
  }

  public async writeActiveWorkspaceId(workspaceId: string | null): Promise<void> {
    try {
      fs.writeFileSync(this.activePath, JSON.stringify({ activeWorkspaceId: workspaceId }, null, 2), 'utf8');
    } catch (e) {
      throw new Error(`WorkspaceStorage: Error escribiendo active_workspace.json: ${(e as Error).message}`);
    }
  }
}
