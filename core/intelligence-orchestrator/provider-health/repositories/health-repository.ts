import { IModelHealth } from '../contracts/types';
import * as fs from 'fs';
import * as path from 'path';

export class HealthRepository {
  private filePath: string;

  constructor() {
    const appData = process.env.APPDATA || path.join(process.env.HOME || '', '.config');
    const rootDir = path.join(appData, 'alpha-addiction');
    if (!fs.existsSync(rootDir)) {
      fs.mkdirSync(rootDir, { recursive: true });
    }
    this.filePath = path.join(rootDir, 'provider_health.json');
  }

  public async readHealths(): Promise<IModelHealth[]> {
    if (!fs.existsSync(this.filePath)) {
      return [];
    }
    try {
      const data = await fs.promises.readFile(this.filePath, 'utf8');
      return JSON.parse(data) as IModelHealth[];
    } catch (e) {
      console.error('[HealthRepository] Error al leer provider_health.json:', e);
      return [];
    }
  }

  public async writeHealths(healths: IModelHealth[]): Promise<void> {
    try {
      await fs.promises.writeFile(this.filePath, JSON.stringify(healths, null, 2), 'utf8');
    } catch (e) {
      console.error('[HealthRepository] Error al escribir provider_health.json:', e);
    }
  }
}
export const healthRepository = new HealthRepository();
