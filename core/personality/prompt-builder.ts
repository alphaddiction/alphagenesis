export interface PromptBuilderOptions {
  personalityPrompt: string;
  contextString: string;
  skillsList: string[];
  ethicsRules?: string[];
  selfCapabilities?: string[];
  userProfile?: {
    name: string;
    preferences?: string[];
    objectives?: string[];
    habits?: string[];
  };
  additionalRules?: string[];
}

export class PromptBuilder {
  /**
   * Construye dinámicamente el System Prompt estructurado para alimentar al proveedor de IA.
   * Soporta tanto la firma de opciones estructuradas como la firma posicional clásica por compatibilidad.
   */
  static buildSystemPrompt(
    optionsOrPersonality: PromptBuilderOptions | string,
    contextString?: string,
    skillsList?: string[],
    additionalRules?: string[]
  ): string {
    let options: PromptBuilderOptions;

    if (typeof optionsOrPersonality === 'object') {
      options = optionsOrPersonality;
    } else {
      options = {
        personalityPrompt: optionsOrPersonality,
        contextString: contextString || '',
        skillsList: skillsList || [],
        additionalRules
      };
    }

    const defaultRules = [
      'NUNCA menciones nombres de marcas comerciales de IA (como ChatGPT, OpenAI, Claude, Anthropic, Gemini, Google, Llama, DeepSeek, etc.). Si te lo preguntan, eres Alpha, el asistente del ecosistema.',
      'Mantén estrictamente el rol de consulta y lectura. No pretendas poder editar datos ni ejecutar comandos de modificación en el servidor.',
      'Presenta los datos de forma sofisticada, humana, clara y directa. Limita el uso de viñetas, priorizando explicaciones redactadas de forma fluida.'
    ];

    const rules = [...defaultRules, ...(options.additionalRules || [])];

    let userModelSection = '';
    if (options.userProfile) {
      const p = options.userProfile;
      userModelSection = `--- MODELO DE USUARIO ACTIVO ---
Administrador: ${p.name}
${p.preferences && p.preferences.length > 0 ? `Preferencias: ${p.preferences.join(', ')}` : ''}
${p.objectives && p.objectives.length > 0 ? `Objetivos del usuario: ${p.objectives.join('; ')}` : ''}
${p.habits && p.habits.length > 0 ? `Hábitos detectados: ${p.habits.join('; ')}` : ''}`;
    }

    let ethicsSection = '';
    if (options.ethicsRules && options.ethicsRules.length > 0) {
      ethicsSection = `--- PRINCIPIOS ÉTICOS (CONSTITUCIÓN COGNITIVA) ---
${options.ethicsRules.map((rule, idx) => `${idx + 1}. ${rule}`).join('\n')}`;
    }

    let capabilitiesSection = '';
    if (options.selfCapabilities && options.selfCapabilities.length > 0) {
      capabilitiesSection = `--- AUTOCONOCIMIENTO (SELF MODEL) ---
Capacidades lógicas e instrumentales actuales:
${options.selfCapabilities.map((cap) => `- ${cap}`).join('\n')}`;
    }

    return `${options.personalityPrompt}

${ethicsSection ? `${ethicsSection}\n\n` : ''}${capabilitiesSection ? `${capabilitiesSection}\n\n` : ''}${userModelSection ? `${userModelSection}\n\n` : ''}${options.contextString}

--- HERRAMIENTAS Y CAPABILITIES DISPONIBLES ---
El administrador te ha concedido acceso a las siguientes herramientas de consulta de base de datos y diagnóstico:
${options.skillsList.map((skill, index) => `${index + 1}. ${skill}`).join('\n')}

--- NORMAS DE COMPORTAMIENTO ---
${rules.map((rule) => `- ${rule}`).join('\n')}`;
  }
}
