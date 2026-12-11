import { LocalIdentityProvider } from './providers/local-identity-provider';
import { IdentityService } from './services/identity-service';
import { SessionManager } from './sessions/session-manager';
import { serviceRegistry } from '../genesis-core/service-registry';

// Exportaciones públicas
export * from './types';
export * from './contracts/base-identity-provider';
export * from './contracts/base-auth-provider';
export * from './providers/local-identity-provider';
export * from './services/identity-service';
export * from './sessions/session-manager';
export * from './events/identity-events';
export * from './auth-gate/pre-session-auth';

export const identityProvider = new LocalIdentityProvider();
export const identityService = new IdentityService(identityProvider);
export const sessionManager = new SessionManager(identityProvider);

// Registrar servicios en el registry central del Core
serviceRegistry.register('core:identity-service', identityService);
serviceRegistry.register('core:session-manager', sessionManager);

console.log('[IdentityOS] Identity OS and Session Manager services registered and initialized.');
