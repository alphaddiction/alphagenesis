import { GoogleAIProvider } from './providers/google/services/google-provider';
import { OpenAICompatibleProvider } from './providers/openai-compat/openai-compatible-provider';
import { serviceRegistry } from '../genesis-core/service-registry';

// Exportaciones públicas
export * from './types';
export * from './failover-router';
export * from './providers/google/client/google-authentication';
export * from './providers/google/models/google-model-registry';
export * from './providers/google/mapping/google-request-mapper';
export * from './providers/google/mapping/google-response-mapper';
export * from './providers/google/errors/google-error-handler';
export * from './providers/google/services/google-provider';
export * from './providers/openai-compat/openai-compatible-provider';

export const googleAIProvider = new GoogleAIProvider();
export const groqAIProvider = new OpenAICompatibleProvider('groq');
export const openRouterAIProvider = new OpenAICompatibleProvider('openrouter');

// Registrar dinámicamente en el ServiceRegistry para que IntelligenceOrchestrator lo descubra
serviceRegistry.register('ai:provider:google', googleAIProvider);
serviceRegistry.register('ai:provider:groq', groqAIProvider);
serviceRegistry.register('ai:provider:openrouter', openRouterAIProvider);

console.log('[AIProviderOS] Google, Groq & OpenRouter providers successfully registered in ServiceRegistry.');
