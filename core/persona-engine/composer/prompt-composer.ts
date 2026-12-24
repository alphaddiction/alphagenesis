import { IComposePersonaOptions, IPersonaComposer, IPersonaProfile } from '../contracts/types';

export class PromptComposer implements IPersonaComposer {
  public async composeSystemInstructions(
    profile: IPersonaProfile,
    activeWorkspaceName?: string,
    recoveredMemoryContext?: string,
    userModelContext?: string,
    options?: IComposePersonaOptions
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

    const activeUserName = options?.activeUserName?.trim();
    const calibrationLines = [
      activeUserName
        ? `- Usuario autenticado de esta cuenta: "${activeUserName}". Usa su nombre ("${activeUserName}") cuando sea natural al saludar o atender su llamada, sin repetirlo artificialmente en cada línea.`
        : `- Usuario actual: sin nombre configurado todavía. No inventes ni asumas ningún nombre propio.`,
      `- Atención rápida ("Oye, Alpha", "Alpha", "¿estás ahí?"): responde de inmediato en 1 sola frase corta y natural (ej.: "${activeUserName ? `Sí, ${activeUserName}, dime.` : 'Sí, dime.'}"). Nunca respondas con varios párrafos a un saludo o llamada breve.`,
      `- Calibración proporcional de respuestas (OBLIGATORIA): adapta siempre la extensión a la pregunta:`,
      `  * Saludos, confirmaciones o preguntas breves -> 1 a 2 líneas directas y naturales.`,
      `  * Resúmenes o peticiones concretas ("resúmeme", "apúntame", "haz esto") -> ve al grano en pocos puntos claros, sin introducciones ni despedidas largas.`,
      `  * Preguntas abiertas, técnicas, análisis o guías detalladas -> desarrolla con profundidad y estructura completa.`
    ];
    sections.push(
      `=== USUARIO ACTUAL Y CALIBRACIÓN DE RESPUESTA ===`,
      calibrationLines.join('\n')
    );

    if (options?.affectiveGuidanceBlock && options.affectiveGuidanceBlock.trim()) {
      sections.push(
        `=== CALIBRACIÓN CONVERSACIONAL DE SESIÓN ===`,
        options.affectiveGuidanceBlock.trim()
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
