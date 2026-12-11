import { IModelHealth } from '../contracts/types';
import * as fs from 'fs';
import * as path from 'path';

export class HealthRepository {
  private filePath: string;
  private writeQueue: Promise<void> = Promise.resolve();

  constructor() {
    const appData = process.env.APPDATA || path.join(process.env.HOME || '', '.config');
    const rootDir = path.join(appData, 'alpha-addiction');
    if (!fs.existsSync(rootDir)) {
      fs.mkdirSync(rootDir, { recursive: true });
    }
    this.filePath = path.join(rootDir, 'provider_health.json');
  }

  public readHealthsSync(): IModelHealth[] {
    if (!fs.existsSync(this.filePath)) {
      return [];
    }
    try {
      const data = fs.readFileSync(this.filePath, 'utf8');
      if (!data.trim()) return [];
      const parsed = JSON.parse(data);
      return Array.isArray(parsed) ? (parsed as IModelHealth[]) : [];
    } catch {
      return [];
    }
  }

  public async readHealths(): Promise<IModelHealth[]> {
    await this.writeQueue;
    if (!fs.existsSync(this.filePath)) {
      return [];
    }
    try {
      const data = await fs.promises.readFile(this.filePath, 'utf8');
      if (!data.trim()) return [];
      const parsed = JSON.parse(data);
      return Array.isArray(parsed) ? (parsed as IModelHealth[]) : [];
    } catch (e) {
      console.error('[HealthRepository] Error al leer provider_health.json:', e);
      return [];
    }
  }

  public writeHealths(healths: IModelHealth[]): Promise<void> {
    const serialized = JSON.stringify(healths, null, 2);
    const tmpPath = `${this.filePath}.${process.pid}.tmp`;
    const nextWrite = this.writeQueue.then(async () => {
      try {
        await fs.promises.writeFile(tmpPath, serialized, 'utf8');
        await fs.promises.rename(tmpPath, this.filePath);
      } catch (e) {
        try {
          if (fs.existsSync(tmpPath)) {
            await fs.promises.unlink(tmpPath);
          }
        } catch {}
        console.error('[HealthRepository] Error al escribir provider_health.json:', e);
      }
    });
    this.writeQueue = nextWrite.catch(() => {});
    return nextWrite;
  }
}
export const healthRepository = new HealthRepository();
