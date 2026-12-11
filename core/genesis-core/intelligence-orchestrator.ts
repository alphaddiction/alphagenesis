import { IIntelligenceOrchestrator, OrchestratorDecisionLog } from './types';
import { serviceRegistry } from './service-registry';
import { providerHealthService } from '../intelligence-orchestrator/provider-health/services/health-service';
import { ModelHealthStatus } from '../intelligence-orchestrator/provider-health/contracts/types';
import { eventBus } from './event-bus';

export class IntelligenceOrchestrator implements IIntelligenceOrchestrator {
  private decisionHistory: OrchestratorDecisionLog[] = [];
  private static instance: IntelligenceOrchestrator;
  private activeProvider: string = 'gemini';
  private activeModel: string = 'gemini-2.5-flash';

  public getActiveProvider(): string {
    return this.activeProvider;
  }

  public getActiveModel(): string {
    return this.activeModel;
  }

  private constructor() {}

  public static getInstance(): IntelligenceOrchestrator {
    if (!IntelligenceOrchestrator.instance) {
      IntelligenceOrchestrator.instance = new IntelligenceOrchestrator();
    }
    return IntelligenceOrchestrator.instance;
  }

  /**
   * Analiza el prompt y lo clasifica por categoría y complejidad.
   */
  public classifyPrompt(prompt: string): { category: string; complexity: 'Baja' | 'Media' | 'Alta' } {
    const text = prompt.toLowerCase();
    
    // Heurísticas de clasificación por palabras clave
    let category = 'Conversación';
    if (
      text.includes('function') || 
      text.includes('const ') || 
      text.includes('let ') || 
      text.includes('class ') || 
      text.includes('def ') || 
      text.includes('import ') || 
      text.includes('git ') || 
      text.includes('código') || 
      text.includes('code') || 
      text.includes('bug') || 
      text.includes('script') || 
      text.includes('typescript') || 
      text.includes('python')
    ) {
      category = 'Programación';
    } else if (
      text.includes('analiza') || 
      text.includes('explicar') || 
      text.includes('por qué') || 
      text.includes('calcular') || 
      text.includes('complejidad') || 
      text.includes('optimizar') || 
      text.includes('comparar') ||
      text.includes('evaluar')
    ) {
      category = 'Razonamiento Complejo';
    } else if (
      text.includes('poema') || 
      text.includes('historia') || 
      text.includes('crea una campaña') || 
      text.includes('canción') || 
      text.includes('inventa') ||
      text.includes('eslogan')
    ) {
      category = 'Creatividad';
    } else if (
      text.includes('busca') || 
      text.includes('encuentra') || 
      text.includes('investiga') || 
      text.includes('google') ||
      text.includes('noticias')
    ) {
      category = 'Búsqueda';
    } else if (
      text.includes('genera imagen') || 
      text.includes('dibuja') || 
      text.includes('crea un dibujo') || 
      text.includes('crea una imagen')
    ) {
      category = 'Generación de Imágenes';
    }

    // Heurísticas de complejidad
    let complexity: 'Baja' | 'Media' | 'Alta' = 'Baja';
    if (prompt.length > 350 || text.includes('{') || text.includes('}') || text.includes('import ')) {
      complexity = 'Alta';
    } else if (prompt.length > 100) {
      complexity = 'Media';
    }

    return { category, complexity };
  }

  /**
   * Selecciona el proveedor y modelo en base a la categoría, complejidad y configuración del sistema.
   */
  public selectModel(category: string, complexity: 'Baja' | 'Media' | 'Alta'): { provider: string; model: string } {
    let customPriority: string[] = [];
    try {
      const configManager = serviceRegistry.get<any>('core:config-manager');
      if (configManager) {
        customPriority = configManager.get('modelPriorityOrder') || [];
      }
    } catch (e) {}

    // Consultar el estado de salud de todos los modelos de forma síncrona
    const allModels = providerHealthService.listModelHealthsSync();
    
    // Filtrar los modelos disponibles (no rate-limited, no deshabilitados)
    const available = allModels.filter(h => 
      h.enabled && 
      (h.status === ModelHealthStatus.AVAILABLE || h.status === ModelHealthStatus.DEGRADED)
    );

    if (available.length > 0) {
      // Ordenar priorizando modelos sanos (AVAILABLE) sobre degradados, respetando prioridad configurada
      available.sort((a, b) => {
        const aDegraded = a.status === ModelHealthStatus.DEGRADED ? 1 : 0;
        const bDegraded = b.status === ModelHealthStatus.DEGRADED ? 1 : 0;
        if (aDegraded !== bDegraded) return aDegraded - bDegraded;

        if (customPriority.length > 0) {
          const idxA = customPriority.indexOf(a.model);
          const idxB = customPriority.indexOf(b.model);
          
          if (idxA !== -1 && idxB !== -1) return idxA - idxB;
          if (idxA !== -1) return -1;
          if (idxB !== -1) return 1;
        }
        return a.priority - b.priority;
      });

      const selected = available[0];
      
      // Publicar eventos de selección
      eventBus.publish('orchestrator:provider-selected', { provider: selected.provider });
      eventBus.publish('orchestrator:model-selected', { provider: selected.provider, model: selected.model });

      this.activeProvider = selected.provider;
      this.activeModel = selected.model;

      return { provider: selected.provider, model: selected.model };
    }

    // Fallback si no hay ningún modelo disponible o todos están en cooldown
    eventBus.publish('orchestrator:provider-unavailable', { reason: 'No hay modelos disponibles en el pool de salud.' });
    const emergencyModel = this.activeModel === 'gemini-2.5-flash' ? 'gemini-2.0-flash' : 'gemini-2.5-flash';
    return { provider: 'gemini', model: emergencyModel };
  }

  /**
   * Inferencia con redundancia y tolerancia a fallos.
   */
  public async executeChatInference(
    prompt: string,
    history: any[],
    aiProviderAdapter: (provider: string, model: string, userMessage: string, history: any[]) => Promise<any>
  ): Promise<{ response: string; latencyMs: number; provider: string; model: string; fallbackUsed: boolean }> {
    const startTime = performance.now();
    const { category, complexity } = this.classifyPrompt(prompt);
    
    const selection = this.selectModel(category, complexity);
    let currentProvider = selection.provider;
    let currentModel = selection.model;

    const fallbackProviders = ['gemini', 'openai', 'claude', 'local'].filter(p => p !== currentProvider);
    
    let response = '';
    let success = false;
    let fallbackUsed = false;
    let errorMsg = '';
    let finalLatency = 0;

    const providersToTry = [currentProvider, ...fallbackProviders];

    for (let i = 0; i < providersToTry.length; i++) {
      const provider = providersToTry[i];
      let model = currentModel;
      if (provider !== currentProvider) {
        if (provider === 'gemini') model = 'gemini-2.0-flash';
        else if (provider === 'openai') model = 'gpt-4o-mini';
        else if (provider === 'claude') model = 'claude-3-5-sonnet-20241022';
        else if (provider === 'local') model = 'llama3';
      }

      try {
        console.log(`[IntelligenceOrchestrator] Intentando inferencia con ${provider} (Modelo: ${model})...`);
        
        // Descubrimiento dinámico de proveedores de IA registrados en el ServiceRegistry
        const serviceId = `ai:provider:${provider === 'gemini' ? 'google' : provider}`;
        if (serviceRegistry.has(serviceId)) {
          const provService = serviceRegistry.get<any>(serviceId);
          const formattedMessages = [
            ...history.map(h => ({ role: h.role as 'user'|'assistant'|'system', content: h.content })),
            { role: 'user' as const, content: prompt }
          ];
          const resObj = await provService.generateChatResponse(formattedMessages, { model, temperature: 0.7 });
          if (resObj && resObj.response) {
            response = resObj.response;
            currentProvider = provider;
            currentModel = resObj.model;
            success = true;
            if (i > 0) {
              fallbackUsed = true;
              console.log(`[IntelligenceOrchestrator] Fallback exitoso a ${provider} modular.`);
            }
            break;
          } else {
            throw new Error('Respuesta del proveedor modular vacía.');
          }
        } else {
          // Fallback a los adaptadores tradicionales
          const result = await aiProviderAdapter(provider, model, prompt, history);
          if (result && !result.error) {
            response = result.response;
            currentProvider = provider;
            currentModel = model;
            success = true;
            if (i > 0) {
              fallbackUsed = true;
              console.log(`[IntelligenceOrchestrator] Fallback exitoso a ${provider} tradicional.`);
            }
            break;
          } else {
            errorMsg = result?.error || 'Respuesta tradicional inválida';
            console.warn(`[IntelligenceOrchestrator] Proveedor tradicional ${provider} falló: ${errorMsg}`);
          }
        }
      } catch (err: any) {
        errorMsg = err.message || 'Excepción no controlada';
        console.warn(`[IntelligenceOrchestrator] Excepción en proveedor ${provider}:`, err);
      }
    }

    finalLatency = Math.round(performance.now() - startTime);

    if (!success) {
      response = 'Disculpa, todos los proveedores de inteligencia de Alpha se encuentran inaccesibles en este momento. Por favor verifica tus credenciales y conexión de red en la sección de Configuración.';
    }

    const decisionLog: OrchestratorDecisionLog = {
      timestamp: new Date().toISOString(),
      userPromptLength: prompt.length,
      classifiedCategory: category,
      calculatedComplexity: complexity,
      selectedProvider: currentProvider,
      selectedModel: currentModel,
      latencyMs: finalLatency,
      reason: `Clasificado como ${category} (${complexity}). Fallback: ${fallbackUsed ? 'Sí' : 'No'}.`,
      success,
      fallbackUsed,
      error: success ? undefined : errorMsg
    };

    this.decisionHistory.push(decisionLog);
    if (this.decisionHistory.length > 100) {
      this.decisionHistory.shift();
    }

    try {
      const eventBus = serviceRegistry.get<any>('core:event-bus');
      if (eventBus) {
        eventBus.publish('orchestrator:decision', decisionLog);
      }
    } catch (e) {
      // Ignorar fallos de publicación de eventos
    }

    return {
      response,
      latencyMs: finalLatency,
      provider: currentProvider,
      model: currentModel,
      fallbackUsed
    };
  }

  /**
   * Obtiene la bitácora histórica de decisiones.
   */
  public getDecisionHistory(): OrchestratorDecisionLog[] {
    return this.decisionHistory;
  }
}

export const intelligenceOrchestrator = IntelligenceOrchestrator.getInstance();
