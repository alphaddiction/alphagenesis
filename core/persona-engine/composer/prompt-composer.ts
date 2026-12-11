import { IPersonaComposer, IPersonaProfile } from '../contracts/types';

export class PromptComposer implements IPersonaComposer {
  public async composeSystemInstructions(
    profile: IPersonaProfile,
    activeWorkspaceName?: string,
    recoveredMemoryContext?: string,
    userModelContext?: string
  ): Promise<string> {
    const start = Date.now();

    const sections = [
      `=== IDENTIDAD Y PERSONALIDAD (PERSONA) ===`,
      `Nombre: ${profile.name} (Versión: ${profile.version})`,
      `Misión Principal: ${profile.mission}`,
      `Estilo de Comunicación: ${profile.communicationStyle}`,
      `Estilo de Razonamiento: ${profile.reasoningStyle}`,
      `Directiva de Identidad Stricta: ${profile.identity}`,
      
      `=== REGLAS DE COMPORTAMIENTO ===`,
      profile.behaviorRules.map(r => `- ${r}`).join('\n'),

      `=== VALORES NÚCLEO ===`,
      profile.coreValues.map(v => `- ${v}`).join('\n'),

      `=== RESPUESTAS RESTRINGIDAS ===`,
      profile.restrictedResponses.map(res => `- ${res}`).join('\n'),
    ];

    if (activeWorkspaceName) {
      sections.push(
        `=== WORKSPACE ACTIVO ===`,
        `Actualmente estás operando dentro del Workspace: "${activeWorkspaceName}". Toda acción, memoria y archivo leído pertenece a este contexto.`
      );
    }

    if (userModelContext && userModelContext.trim()) {
      sections.push(
        `=== PERFIL ADAPTATIVO DEL USUARIO ===`,
        `Adapta tu cercanía, vocabulario, longitud y formato de respuesta al perfil aprendido del usuario (usa expresiones naturales sin forzarlas):`,
        userModelContext
      );
    }

    if (recoveredMemoryContext) {
      sections.push(
        `=== MEMORIA SEMÁNTICA RECUPERADA ===`,
        `La siguiente información contextual ha sido recuperada de interacciones pasadas para ayudarte a responder con precisión:`,
        recoveredMemoryContext
      );
    }

    const compiled = sections.join('\n\n');
    return compiled;
  }
}
export const promptComposer = new PromptComposer();
