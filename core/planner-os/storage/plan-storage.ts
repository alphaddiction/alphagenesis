import { IPlan } from '../contracts/types';
import * as fs from 'fs';
import * as path from 'path';

export class PlanStorage {
  private filePath: string;

  constructor() {
    const appData = process.env.APPDATA || path.join(process.env.HOME || '', '.config');
    const rootDir = path.join(appData, 'alpha-addiction');
    if (!fs.existsSync(rootDir)) {
      fs.mkdirSync(rootDir, { recursive: true });
    }
    this.filePath = path.join(rootDir, 'plans.json');
  }

  public async readPlans(): Promise<IPlan[]> {
    if (!fs.existsSync(this.filePath)) {
      return [];
    }
    try {
      const data = await fs.promises.readFile(this.filePath, 'utf8');
      return JSON.parse(data) as IPlan[];
    } catch (e) {
      console.error('[PlanStorage] Error al leer plans.json:', e);
      return [];
    }
  }

  public async writePlans(plans: IPlan[]): Promise<void> {
    try {
      await fs.promises.writeFile(this.filePath, JSON.stringify(plans, null, 2), 'utf8');
    } catch (e) {
      console.error('[PlanStorage] Error al escribir plans.json:', e);
    }
  }
}
export const planStorage = new PlanStorage();
