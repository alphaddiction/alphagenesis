import { IIdentityService, IUserProfile, IDevice, IIdentityProvider } from '../types';
import { emitUserCreated, emitUserUpdated, emitDeviceRegistered, emitDeviceRemoved, emitDeviceTrusted } from '../events/identity-events';
import { serviceRegistry } from '../../genesis-core/service-registry';

export class IdentityService implements IIdentityService {
  private provider: IIdentityProvider;

  constructor(provider: IIdentityProvider) {
    this.provider = provider;
  }

  public async createUser(username: string, userId: string, preferences: any = {}): Promise<IUserProfile> {
    const start = Date.now();
    const now = new Date().toISOString();
    const user: IUserProfile = {
      userId,
      username,
      preferences,
      createdAt: now,
      updatedAt: now
    };

    try {
      await this.provider.saveUser(user);
      emitUserCreated(user);
      this.logInfo(`Usuario unificado creado: "${username}" (ID: ${userId})`);
      this.recordLatency(Date.now() - start);
      return user;
    } catch (err: any) {
      this.logError(`Error al crear usuario ${userId}: ${err.message}`);
      this.registerError(err);
      throw err;
    }
  }

  public async getUser(userId: string): Promise<IUserProfile | null> {
    const start = Date.now();
    try {
      const user = await this.provider.getUser(userId);
      this.recordLatency(Date.now() - start);
      return user;
    } catch (err: any) {
      this.logError(`Error al recuperar usuario ${userId}: ${err.message}`);
      this.registerError(err);
      throw err;
    }
  }

  public async updateUser(
    userId: string,
    updates: Partial<Omit<IUserProfile, 'userId' | 'createdAt'>>
  ): Promise<IUserProfile | null> {
    const start = Date.now();
    try {
      const user = await this.getUser(userId);
      if (!user) return null;

      const updatedUser: IUserProfile = {
        ...user,
        ...updates,
        updatedAt: new Date().toISOString()
      };

      await this.provider.saveUser(updatedUser);
      emitUserUpdated(updatedUser);
      this.logInfo(`Usuario unificado actualizado: "${user.username}"`);
      this.recordLatency(Date.now() - start);
      return updatedUser;
    } catch (err: any) {
      this.logError(`Error al actualizar usuario ${userId}: ${err.message}`);
      this.registerError(err);
      throw err;
    }
  }

  public async registerDevice(deviceData: Omit<IDevice, 'trusted' | 'lastConnection'>): Promise<IDevice> {
    const start = Date.now();
    try {
      const existing = await this.provider.getDevice(deviceData.deviceId);
      
      const device: IDevice = {
        ...deviceData,
        trusted: existing ? existing.trusted : true, // Los dispositivos registrados inicialmente son trusted para simular fluidez
        lastConnection: new Date().toISOString()
      };

      await this.provider.saveDevice(device);
      if (!existing) {
        emitDeviceRegistered(device);
        this.logInfo(`Nuevo dispositivo registrado: "${device.deviceName}" (${device.platform})`);
      }
      this.recordLatency(Date.now() - start);
      return device;
    } catch (err: any) {
      this.logError(`Error al registrar dispositivo ${deviceData.deviceId}: ${err.message}`);
      this.registerError(err);
      throw err;
    }
  }

  public async trustDevice(deviceId: string, trust: boolean): Promise<boolean> {
    const start = Date.now();
    try {
      const device = await this.provider.getDevice(deviceId);
      if (!device) return false;

      device.trusted = trust;
      await this.provider.saveDevice(device);
      emitDeviceTrusted(deviceId, trust);
      this.logInfo(`Dispositivo de confianza configurado en ${trust}: "${device.deviceName}"`);
      this.recordLatency(Date.now() - start);
      return true;
    } catch (err: any) {
      this.logError(`Error al cambiar confianza del dispositivo ${deviceId}: ${err.message}`);
      this.registerError(err);
      throw err;
    }
  }

  public async removeDevice(deviceId: string): Promise<boolean> {
    const start = Date.now();
    try {
      const deleted = await this.provider.deleteDevice(deviceId);
      if (deleted) {
        emitDeviceRemoved(deviceId);
        this.logInfo(`Dispositivo removido: ${deviceId}`);
      }
      this.recordLatency(Date.now() - start);
      return deleted;
    } catch (err: any) {
      this.logError(`Error al remover dispositivo ${deviceId}: ${err.message}`);
      this.registerError(err);
      throw err;
    }
  }

  public async getDevices(): Promise<IDevice[]> {
    return this.provider.getDevices();
  }

  private logInfo(msg: string): void {
    try {
      const logger = serviceRegistry.get<any>('core:logger');
      if (logger) logger.info('IdentityOS', msg);
    } catch (e) {
      console.log(`[IdentityOS] [INFO] ${msg}`);
    }
  }

  private logError(msg: string): void {
    try {
      const logger = serviceRegistry.get<any>('core:logger');
      if (logger) logger.error('IdentityOS', msg);
    } catch (e) {
      console.error(`[IdentityOS] [ERROR] ${msg}`);
    }
  }

  private recordLatency(ms: number): void {
    try {
      const health = serviceRegistry.get<any>('core:health-monitor');
      if (health) health.recordResponseTime('IdentityOS', ms);
    } catch (e) {}
  }

  private registerError(err: Error): void {
    try {
      const health = serviceRegistry.get<any>('core:health-monitor');
      if (health) health.registerError('IdentityOS', err);
    } catch (e) {}
  }
}
