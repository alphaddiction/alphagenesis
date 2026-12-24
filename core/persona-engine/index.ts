import { serviceRegistry } from '../genesis-core/service-registry';
import { personaRepository } from './repositories/persona-repository';
import { promptComposer } from './composer/prompt-composer';
import { PersonaService } from './services/persona-service';

export const personaService = new PersonaService(personaRepository, promptComposer);

// Auto-registro en el ServiceRegistry
serviceRegistry.register('core:persona-service', personaService);

export * from './contracts/types';
export * from './affective-cues';
export { personaRepository } from './repositories/persona-repository';
export { promptComposer } from './composer/prompt-composer';
