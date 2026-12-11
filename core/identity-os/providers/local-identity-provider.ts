import { BaseIdentityProvider } from '../contracts/base-identity-provider';
import { IUserProfile, IDevice, ISession } from '../types';
import { resolveAlphaDataDir } from '../../genesis-core/app-paths';
import * as fs from 'fs';
import * as path from 'path';

export class LocalIdentityProvider extends BaseIdentityProvider {
  public id = 'local_identity_fs';
  private filePath: string;

  constructor(customPath?: string) {
    super();
    if (customPath) {
      const dir = path.dirname(customPath);
      if (!fs.existsSync(dir)) {
        try { fs.mkdirSync(dir, { recursive: true }); } catch {}
      }
      this.filePath = customPath;
    } else {
      const dataDir = resolveAlphaDataDir('identity');
      this.filePath = path.join(dataDir, 'identity.json');
    }
  }

  public async saveUser(user: IUserProfile): Promise<void> {
    const data = this.loadData();
    data.users[user.userId] = user;
    this.saveData(data);
  }

  public async getUser(userId: string): Promise<IUserProfile | null> {
    const data = this.loadData();
    return data.users[userId] || null;
  }

  public async saveDevice(device: IDevice): Promise<void> {
    const data = this.loadData();
    data.devices[device.deviceId] = device;
    this.saveData(data);
  }

  public async getDevice(deviceId: string): Promise<IDevice | null> {
    const data = this.loadData();
    return data.devices[deviceId] || null;
  }

  public async deleteDevice(deviceId: string): Promise<boolean> {
    const data = this.loadData();
    if (data.devices[deviceId]) {
      delete data.devices[deviceId];
      this.saveData(data);
      return true;
    }
    return false;
  }

  public async getDevices(): Promise<IDevice[]> {
    const data = this.loadData();
    return Object.values(data.devices);
  }

  public async saveSession(session: ISession): Promise<void> {
    const data = this.loadData();
    data.sessions[session.sessionId] = session;
    this.saveData(data);
  }

  public async getSession(sessionId: string): Promise<ISession | null> {
    const data = this.loadData();
    return data.sessions[sessionId] || null;
  }

  public async getSessions(): Promise<ISession[]> {
    const data = this.loadData();
    return Object.values(data.sessions);
  }

  public async deleteSession(sessionId: string): Promise<boolean> {
    const data = this.loadData();
    if (data.sessions[sessionId]) {
      delete data.sessions[sessionId];
      this.saveData(data);
      return true;
    }
    return false;
  }

  private loadData(): { users: Record<string, IUserProfile>; devices: Record<string, IDevice>; sessions: Record<string, ISession> } {
    if (!fs.existsSync(this.filePath)) {
      return { users: {}, devices: {}, sessions: {} };
    }
    try {
      const content = fs.readFileSync(this.filePath, 'utf8');
      const parsed = JSON.parse(content || '{}');
      return {
        users: parsed.users || {},
        devices: parsed.devices || {},
        sessions: parsed.sessions || {}
      };
    } catch (e) {
      console.error('[LocalIdentityProvider] Error al leer archivo de identidad:', e);
      return { users: {}, devices: {}, sessions: {} };
    }
  }

  private saveData(data: any): void {
    try {
      fs.writeFileSync(this.filePath, JSON.stringify(data, null, 2), 'utf8');
    } catch (e) {
      console.error('[LocalIdentityProvider] Error al guardar archivo de identidad:', e);
    }
  }
}
