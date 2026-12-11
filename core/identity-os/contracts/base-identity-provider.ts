import { IIdentityProvider, IUserProfile, IDevice, ISession } from '../types';

export abstract class BaseIdentityProvider implements IIdentityProvider {
  public abstract id: string;

  public abstract saveUser(user: IUserProfile): Promise<void>;
  public abstract getUser(userId: string): Promise<IUserProfile | null>;
  public abstract saveDevice(device: IDevice): Promise<void>;
  public abstract getDevice(deviceId: string): Promise<IDevice | null>;
  public abstract deleteDevice(deviceId: string): Promise<boolean>;
  public abstract getDevices(): Promise<IDevice[]>;
  public abstract saveSession(session: ISession): Promise<void>;
  public abstract getSession(sessionId: string): Promise<ISession | null>;
  public abstract getSessions(): Promise<ISession[]>;
  public abstract deleteSession(sessionId: string): Promise<boolean>;
}
