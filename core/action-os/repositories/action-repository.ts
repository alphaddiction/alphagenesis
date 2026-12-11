import { IAction } from '../contracts/types';
import * as fs from 'fs';
import * as path from 'path';

export class ActionRepository {
  private filePath: string;
  private memoryActions: IAction[] = [];

  constructor() {
    try {
      const appData = process.env.APPDATA || path.join(process.env.HOME || '', '.config');
      const rootDir = path.join(appData, 'alpha-addiction');
      if (!fs.existsSync(rootDir)) {
        fs.mkdirSync(rootDir, { recursive: true });
      }
      this.filePath = path.join(rootDir, 'actions.json');
    } catch {
      this.filePath = '';
    }
  }

  public async readActions(): Promise<IAction[]> {
    if (!this.filePath || !fs.existsSync(this.filePath)) {
      return this.memoryActions;
    }
    try {
      const data = await fs.promises.readFile(this.filePath, 'utf8');
      const parsed = JSON.parse(data) as IAction[];
      return parsed.length > 0 ? parsed : this.memoryActions;
    } catch (e) {
      console.error('[ActionRepository] Error al leer actions.json, usando memoria:', e);
      return this.memoryActions;
    }
  }

  public async writeActions(actions: IAction[]): Promise<void> {
    this.memoryActions = [...actions];
    if (!this.filePath) return;
    try {
      await fs.promises.writeFile(this.filePath, JSON.stringify(actions, null, 2), 'utf8');
    } catch (e) {
      console.error('[ActionRepository] Error al escribir actions.json (respaldado en memoria):', e);
    }
  }
}
export const actionRepository = new ActionRepository();
