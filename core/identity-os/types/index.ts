export interface IUserProfile {
  userId: string;
  username: string;
  email?: string;
  preferences: any; // temas, idioma, etc.
  createdAt: string;
  updatedAt: string;
}

export interface ISession {
  sessionId: string;
  userId: string;
  deviceId: string;
  createdAt: string;
  lastActivity: string;
  expiresAt: string;
  status: 'Active' | 'Expired' | 'Closed' | 'Revoked';
  clientType: 'Desktop' | 'Mobile' | 'Tablet' | 'Web';
  version: string;
}

export interface IDevice {
  deviceId: string;
  deviceName: string;
  platform: string; // ej: 'windows', 'macos', 'android'
  version: string; // app version
  trusted: boolean;
  lastConnection: string;
}

export interface IIdentityProvider {
  id: string;
  saveUser(user: IUserProfile): Promise<void>;
  getUser(userId: string): Promise<IUserProfile | null>;
  saveDevice(device: IDevice): Promise<void>;
  getDevice(deviceId: string): Promise<IDevice | null>;
  deleteDevice(deviceId: string): Promise<boolean>;
  getDevices(): Promise<IDevice[]>;
  saveSession(session: ISession): Promise<void>;
  getSession(sessionId: string): Promise<ISession | null>;
  getSessions(): Promise<ISession[]>;
  deleteSession(sessionId: string): Promise<boolean>;
}

export interface IIdentityService {
  createUser(username: string, userId: string, preferences?: any): Promise<IUserProfile>;
  getUser(userId: string): Promise<IUserProfile | null>;
  updateUser(userId: string, updates: Partial<Omit<IUserProfile, 'userId' | 'createdAt'>>): Promise<IUserProfile | null>;
  registerDevice(deviceData: Omit<IDevice, 'trusted' | 'lastConnection'>): Promise<IDevice>;
  trustDevice(deviceId: string, trust: boolean): Promise<boolean>;
  removeDevice(deviceId: string): Promise<boolean>;
  getDevices(): Promise<IDevice[]>;
}

export interface ISessionManager {
  createSession(userId: string, deviceId: string, clientType: ISession['clientType'], ttlMs?: number): Promise<ISession>;
  restoreSession(sessionId: string): Promise<ISession | null>;
  closeSession(sessionId: string): Promise<boolean>;
  renewSession(sessionId: string, ttlMs?: number): Promise<ISession | null>;
  getActiveSessions(): Promise<ISession[]>;
  verifySession(sessionId: string): Promise<boolean>;
}

export interface IAuthenticationProvider {
  id: string;
  authenticate(credentials: any): Promise<{ success: boolean; userId?: string; error?: string }>;
}
