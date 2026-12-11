import { IGoal } from '../contracts/types';
import * as fs from 'fs';
import * as path from 'path';

export class GoalStorage {
  private filePath: string;

  constructor() {
    const appData = process.env.APPDATA || path.join(process.env.HOME || '', '.config');
    const rootDir = path.join(appData, 'alpha-addiction');
    if (!fs.existsSync(rootDir)) {
      fs.mkdirSync(rootDir, { recursive: true });
    }
    this.filePath = path.join(rootDir, 'goals.json');
  }

  public async readGoals(): Promise<IGoal[]> {
    if (!fs.existsSync(this.filePath)) {
      return [];
    }
    try {
      const data = await fs.promises.readFile(this.filePath, 'utf8');
      return JSON.parse(data) as IGoal[];
    } catch (e) {
      console.error('[GoalStorage] Error al leer goals.json:', e);
      return [];
    }
  }

  public async writeGoals(goals: IGoal[]): Promise<void> {
    try {
      await fs.promises.writeFile(this.filePath, JSON.stringify(goals, null, 2), 'utf8');
    } catch (e) {
      console.error('[GoalStorage] Error al escribir goals.json:', e);
    }
  }
}
export const goalStorage = new GoalStorage();
