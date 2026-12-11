import { MemoryService } from './services/memory-service';
import { MemoryRepository } from './repositories/memory-repository';
import { LocalMemoryProvider } from './providers/local-provider';
import { MemoryCache } from './cache/memory-cache';
import { MemorySearch } from './search/memory-search';
import { serviceRegistry } from '../genesis-core/service-registry';

// Exportaciones públicas
export * from './types';
export * from './contracts/base-provider';
export * from './contracts/base-repository';
export * from './providers/local-provider';
export * from './cache/memory-cache';
export * from './search/memory-search';
export * from './repositories/memory-repository';
export * from './services/memory-service';

export const memoryProvider = new LocalMemoryProvider();
export const memoryRepository = new MemoryRepository(memoryProvider);
export const memoryCache = new MemoryCache();
export const memorySearch = new MemorySearch();

export const memoryOS = new MemoryService(memoryRepository, memoryCache, memorySearch);

// Registrar en el registro central de servicios del Core
serviceRegistry.register('core:memory-os', memoryOS);

console.log('[MemoryOS] Modular Memory OS service registered and initialized with local provider.');
