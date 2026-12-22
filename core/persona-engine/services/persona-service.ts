import { IComposePersonaOptions, IPersonaService, IPersonaProfile, IPersonaRepository, IPersonaComposer } from '../contracts/types';
import { serviceRegistry } from '../../genesis-core/service-registry';
import { eventBus } from '../../genesis-core/event-bus';

export class PersonaService implements IPersonaService {
  private repository: IPersonaRepository;
  private composer: IPersonaComposer;
  private activeProfileId = 'persona_alpha';

  constructor(repository: IPersonaRepository, composer: IPersonaComposer) {
    this.repository = repository;
    this.composer = composer;
  }

  public async getActiveProfile(): Promise<IPersonaProfile> {
    const profile = await this.repository.getProfile(this.activeProfileId);
    if (!profile) {
      throw new Error(`Fallo crítico: Perfil de personalidad "${this.activeProfileId}" no encontrado.`);
    }
    return profile;
  }

  public async setActiveProfile(personaId: string): Promise<void> {
    const exists = await this.repository.getProfile(personaId);
    if (!exists) {
      throw new Error(`El perfil de personalidad "${personaId}" no existe.`);
    }
    const prev = this.activeProfileId;
    this.activeProfileId = personaId;
    
    this.logInfo(`Cambiado perfil de personalidad de "${prev}" a "${personaId}".`);
    eventBus.publish('persona:changed', { from: prev, to: personaId });
    this.recordMetrics();
  }

  public async composeSystemInstructions(
    recoveredMemoryContext?: string,
    userModelContext?: string,
    options?: IComposePersonaOptions
  ): Promise<string> {
    const profile = await this.getActiveProfile();
    
    // Resolver workspace activo dinámicamente
    let activeWorkspaceName = 'Default Workspace';
    try {
      const wsService = serviceRegistry.get<any>('core:workspace-service');
      const active = await wsService.getActiveWorkspace();
      if (active) {
        activeWorkspaceName = active.name;
      }
    } catch (e) {}

    const start = Date.now();
    const systemInstructions = await this.composer.composeSystemInstructions(
      profile,
      activeWorkspaceName,
      recoveredMemoryContext,
      userModelContext,
      options
    );
    const latency = Date.now() - start;

    this.logInfo(`System instructions compuestas con éxito. Persona: "${profile.name}" v${profile.version}. Tiempo: ${latency}ms.`);
    eventBus.publish('persona:composed', { personaId: profile.personaId, latencyMs: latency });
    
    return systemInstructions;
  }

  private logInfo(msg: string): void {
    try {
      const logger = serviceRegistry.get<any>('core:logger');
      if (logger) logger.info('PersonaEngine', msg);
    } catch (e) {
      console.log(`[PersonaEngine] [INFO] ${msg}`);
    }
  }

  private recordMetrics(): void {
    try {
      const health = serviceRegistry.get<any>('core:health-monitor');
      if (health) {
        health.recordResponseTime('PersonaEngine_ActiveProfile', 1);
      }
    } catch (e) {}
  }
}
