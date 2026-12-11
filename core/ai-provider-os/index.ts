import { GoogleAIProvider } from './providers/google/services/google-provider';
import { serviceRegistry } from '../genesis-core/service-registry';

// Exportaciones públicas
export * from './types';
export * from './providers/google/client/google-authentication';
export * from './providers/google/models/google-model-registry';
export * from './providers/google/mapping/google-request-mapper';
export * from './providers/google/mapping/google-response-mapper';
export * from './providers/google/errors/google-error-handler';
export * from './providers/google/services/google-provider';

export const googleAIProvider = new GoogleAIProvider();

// Registrar dinámicamente en el ServiceRegistry para que IntelligenceOrchestrator lo descubra
serviceRegistry.register('ai:provider:google', googleAIProvider);

console.log('[AIProviderOS] Google AI Studio provider successfully registered in ServiceRegistry.');
