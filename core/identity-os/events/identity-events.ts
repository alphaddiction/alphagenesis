import { IUserProfile, ISession, IDevice } from '../types';
import { serviceRegistry } from '../../genesis-core/service-registry';

function publish(topic: string, payload: any): void {
  try {
    const eventBus = serviceRegistry.get<any>('core:event-bus');
    if (eventBus) {
      eventBus.publish(topic, payload);
    }
  } catch (err) {
    // Ignorar fallas silenciosamente
  }
}

export function emitUserCreated(user: IUserProfile): void {
  publish('identity:user-created', { userId: user.userId, username: user.username });
}

export function emitUserUpdated(user: IUserProfile): void {
  publish('identity:user-updated', { userId: user.userId });
}

export function emitSessionCreated(session: ISession): void {
  publish('identity:session-created', { sessionId: session.sessionId, userId: session.userId, deviceId: session.deviceId });
}

export function emitSessionRestored(session: ISession): void {
  publish('identity:session-restored', { sessionId: session.sessionId, userId: session.userId });
}

export function emitSessionExpired(sessionId: string, userId: string): void {
  publish('identity:session-expired', { sessionId, userId });
}

export function emitSessionClosed(sessionId: string, userId: string): void {
  publish('identity:session-closed', { sessionId, userId });
}

export function emitDeviceRegistered(device: IDevice): void {
  publish('identity:device-registered', { deviceId: device.deviceId, deviceName: device.deviceName });
}

export function emitDeviceRemoved(deviceId: string): void {
  publish('identity:device-removed', { deviceId });
}

export function emitDeviceTrusted(deviceId: string, trusted: boolean): void {
  publish('identity:device-trusted', { deviceId, trusted });
}

export function emitDeviceDisconnected(deviceId: string): void {
  publish('identity:device-disconnected', { deviceId });
}
