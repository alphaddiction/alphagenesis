import { ISessionManager, ISession, IIdentityProvider } from '../types';
import { emitSessionCreated, emitSessionRestored, emitSessionExpired, emitSessionClosed } from '../events/identity-events';
import { serviceRegistry } from '../../genesis-core/service-registry';

export class SessionManager implements ISessionManager {
  private provider: IIdentityProvider;
  private defaultTtlMs = 30 * 24 * 60 * 60 * 1000; // 30 días

  constructor(provider: IIdentityProvider) {
    this.provider = provider;
  }

  public async createSession(
    userId: string,
    deviceId: string,
    clientType: ISession['clientType'],
    ttlMs?: number
  ): Promise<ISession> {
    const start = Date.now();
    const now = new Date();
    const expires = new Date(now.getTime() + (ttlMs !== undefined ? ttlMs : this.defaultTtlMs));

    const session: ISession = {
      sessionId: `sess_${Date.now()}_${Math.floor(Math.random() * 1000)}`,
      userId,
      deviceId,
      createdAt: now.toISOString(),
      lastActivity: now.toISOString(),
      expiresAt: expires.toISOString(),
      status: 'Active',
      clientType,
      version: '1.0.0'
    };

    try {
      await this.provider.saveSession(session);
      emitSessionCreated(session);
      this.logInfo(`Sesión creada para usuario ${userId} en dispositivo ${deviceId}`);
      this.recordLatency(Date.now() - start);
      return session;
    } catch (err: any) {
      this.logError(`Error al crear sesión para ${userId}: ${err.message}`);
      this.registerError(err);
      throw err;
    }
  }

  public async restoreSession(sessionId: string): Promise<ISession | null> {
    const start = Date.now();
    try {
      const session = await this.provider.getSession(sessionId);
      if (!session) {
        this.recordLatency(Date.now() - start);
        return null;
      }

      if (session.status !== 'Active') {
        this.recordLatency(Date.now() - start);
        return null;
      }

      // Verificar expiración
      if (Date.now() > new Date(session.expiresAt).getTime()) {
        session.status = 'Expired';
        await this.provider.saveSession(session);
        emitSessionExpired(sessionId, session.userId);
        this.logInfo(`Sesión expirada: ${sessionId}`);
        this.recordLatency(Date.now() - start);
        return null;
      }

      // Restauración exitosa -> Actualizar actividad
      session.lastActivity = new Date().toISOString();
      await this.provider.saveSession(session);
      emitSessionRestored(session);
      this.logInfo(`Sesión restaurada: ${sessionId} (Usuario: ${session.userId})`);
      this.recordLatency(Date.now() - start);
      return session;
    } catch (err: any) {
      this.logError(`Error al restaurar sesión ${sessionId}: ${err.message}`);
      this.registerError(err);
      throw err;
    }
  }

  public async closeSession(sessionId: string): Promise<boolean> {
    const start = Date.now();
    try {
      const session = await this.provider.getSession(sessionId);
      if (!session) return false;

      session.status = 'Closed';
      await this.provider.saveSession(session);
      emitSessionClosed(sessionId, session.userId);
      this.logInfo(`Sesión cerrada voluntariamente: ${sessionId}`);
      this.recordLatency(Date.now() - start);
      return true;
    } catch (err: any) {
      this.logError(`Error al cerrar sesión ${sessionId}: ${err.message}`);
      this.registerError(err);
      throw err;
    }
  }

  public async renewSession(sessionId: string, ttlMs?: number): Promise<ISession | null> {
    const start = Date.now();
    try {
      const session = await this.provider.getSession(sessionId);
      if (!session || session.status !== 'Active') return null;

      const now = new Date();
      const expires = new Date(now.getTime() + (ttlMs !== undefined ? ttlMs : this.defaultTtlMs));

      session.expiresAt = expires.toISOString();
      session.lastActivity = now.toISOString();

      await this.provider.saveSession(session);
      this.logInfo(`Sesión renovada: ${sessionId}`);
      this.recordLatency(Date.now() - start);
      return session;
    } catch (err: any) {
      this.logError(`Error al renovar sesión ${sessionId}: ${err.message}`);
      this.registerError(err);
      throw err;
    }
  }

  public async getActiveSessions(): Promise<ISession[]> {
    const sessions = await this.provider.getSessions();
    return sessions.filter(s => s.status === 'Active');
  }

  public async verifySession(sessionId: string): Promise<boolean> {
    const session = await this.provider.getSession(sessionId);
    if (!session) return false;
    if (session.status !== 'Active') return false;
    if (Date.now() > new Date(session.expiresAt).getTime()) {
      session.status = 'Expired';
      await this.provider.saveSession(session);
      emitSessionExpired(sessionId, session.userId);
      return false;
    }
    return true;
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
