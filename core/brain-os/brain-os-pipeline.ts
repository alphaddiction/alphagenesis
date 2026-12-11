import { serviceRegistry } from '../genesis-core/service-registry';
import { eventBus } from '../genesis-core/event-bus';
import { logger } from '../genesis-core/logger';
import { providerHealthService } from '../intelligence-orchestrator/provider-health/services/health-service';
import { healthMonitor } from '../genesis-core/health-monitor';
import { identityService } from '../identity-os';
import { sessionManager } from '../identity-os';
import { memoryOS } from '../memory-os';
import { googleAIProvider } from '../ai-provider-os';
import { personaService } from '../persona-engine';
import { ActionToolBridge } from '../action-os/bridge/action-tool-bridge';
import { CreatorAuthority } from '../action-os/creator/creator-authority';
import { userModelManager } from '../user-model';

export interface IBrainContext {
  requestId: string;
  userId: string;
  deviceId: string;
  sessionId: string;
  workspacePath: string;
  workspaceId: string;
  workspaceConfiguration: Record<string, any>;
  timestamp: string;
}

export interface IBrainResult {
  requestId: string;
  response: string;
  provider: string;
  model: string;
  latencyMs: number;
  success: boolean;
}

export class BrainOS {
  private static instance: BrainOS;

  private constructor() {}

  public static getInstance(): BrainOS {
    if (!BrainOS.instance) {
      BrainOS.instance = new BrainOS();
    }
    return BrainOS.instance;
  }

  public async executeChatStream(
    requestId: string,
    message: string,
    history: Array<{ role: 'user' | 'assistant'; content: string }>,
    workspacePath: string,
    onChunk: (text: string) => void,
    onComplete: (result: IBrainResult) => void
  ): Promise<void> {
    const start = Date.now();
    this.logInfo(requestId, `Petición E2E iniciada. Workspace: "${workspacePath}". Prompt: "${message.slice(0, 50)}..."`);
    this.publishEvent('request:received', { requestId, message, workspacePath });

    let userId = 'alberto_genesis_id';
    let deviceId = 'pc_desktop_alberto';
    let sessionId = 'sess_active_desktop';

    // 1. Resolver usuario, dispositivo y sesión mediante Identity OS & Session Manager
    try {
      const activeSessions = await sessionManager.getActiveSessions();
      if (activeSessions.length > 0) {
        const sess = activeSessions[0];
        userId = sess.userId;
        deviceId = sess.deviceId;
        sessionId = sess.sessionId;
      } else {
        // Registrar usuario y sesión por defecto si no existen
        const user = await identityService.getUser(userId) || await identityService.createUser('Alberto', userId);
        const device = await identityService.registerDevice({
          deviceId,
          deviceName: 'Alberto Desktop',
          platform: 'windows',
          version: '1.0.0'
        });
        const sess = await sessionManager.createSession(userId, deviceId, 'Desktop');
        userId = sess.userId;
        deviceId = sess.deviceId;
        sessionId = sess.sessionId;
      }
    } catch (e) {
      // Ignorar fallas de stubs en entornos de desarrollo sin configurar e ir con stubs
    }

    // Resolver Workspace activo mediante Workspace OS
    let workspaceId = 'default_workspace';
    let workspaceConfiguration: Record<string, any> = {};

    try {
      const wsService = serviceRegistry.get<any>('core:workspace-service');
      const activeWS = await wsService.getActiveWorkspace();
      if (activeWS) {
        workspaceId = activeWS.workspaceId;
        workspaceConfiguration = activeWS.configuration || {};
      }
    } catch (e) {
      // Ignorar fallas si Workspace OS no está registrado
    }

    const brainContext: IBrainContext = {
      requestId,
      userId,
      deviceId,
      sessionId,
      workspacePath,
      workspaceId,
      workspaceConfiguration,
      timestamp: new Date().toISOString()
    };

    // 2. Recuperar contexto histórico relevante desde Memory OS y User Model (respetando consentimientos)
    const consentConfigManager = serviceRegistry.get<any>('core:config-manager');
    const userConsents = consentConfigManager?.get?.('userConsents');
    const persistentMemoryAllowed = userConsents?.persistentMemory !== false;
    const adaptiveUserModelAllowed = userConsents?.adaptiveUserModel !== false;

    let historyContext = '';
    if (persistentMemoryAllowed) {
      try {
        const relevant = await memoryOS.searchRelevantMemories(message, {
          workspaceId: workspacePath,
          limit: 6
        });
        if (relevant.length > 0) {
          historyContext = relevant
            .map((m) => `[${m.category}] ${m.title}: ${m.content.slice(0, 320)}`)
            .join('\n');
        }
      } catch (e) {
        this.logError(requestId, 'Fallo al recuperar contexto relevante de Memory OS');
      }
    }

    let userModelContext = '';
    if (adaptiveUserModelAllowed) {
      try {
        await userModelManager.observeInteraction({
          userId,
          message,
          timestamp: new Date(),
          platform: 'desktop',
          workspaceName: workspaceId,
          userName: consentConfigManager?.get?.('username')
        });
        userModelContext = await userModelManager.buildPromptContext(userId);
      } catch (e) {
        this.logError(requestId, 'Fallo al actualizar o leer el perfil adaptativo de UserModel');
      }
    }

    this.publishEvent('request:context-loaded', {
      requestId,
      brainContext,
      historyContextFound: !!historyContext,
      userModelContextFound: !!userModelContext
    });

    // 3. Consultar a Intelligence Orchestrator para selección dinámica
    const { intelligenceOrchestrator } = require('../genesis-core');
    const { category, complexity } = intelligenceOrchestrator.classifyPrompt(message);
    // Leer límite de reintentos de la configuración
    let maxRetries = 3;
    try {
      const configManager = serviceRegistry.get<any>('core:config-manager');
      if (configManager) {
        maxRetries = configManager.get('maxFailoverRetries') ?? 3;
      }
    } catch (e) {}

    let success = false;
    let fullResponseText = '';
    let providerName = '';
    let modelName = '';
    let lastErrorMsg = '';

    for (let attempt = 1; attempt <= maxRetries; attempt++) {
      const selection = intelligenceOrchestrator.selectModel(category, complexity);
      providerName = selection.provider;
      modelName = selection.model;

      this.publishEvent('request:provider-selected', { requestId, provider: providerName, model: modelName });
      this.logInfo(requestId, `[Intento ${attempt}/${maxRetries}] IntelligenceOrchestrator seleccionó: "${providerName}" (Modelo: "${modelName}").`);

      // Componer system instructions con Persona Engine + User Model
      let systemInstructions = 'Tú eres Alpha.';
      try {
        systemInstructions = await personaService.composeSystemInstructions(historyContext, userModelContext);
        this.publishEvent('persona:injected', { requestId, personaId: 'persona_alpha' });
        this.publishEvent('prompt:composed', { requestId });
      } catch (err: any) {
        this.logError(requestId, `Error al componer instrucciones de Persona Engine: ${err.message}`);
      }

      this.publishEvent('request:provider-started', { requestId, provider: providerName, model: modelName });

      const creatorStatus = await CreatorAuthority.getStatus(workspacePath, { verifyRemote: true });
      if (creatorStatus.isCreator) {
        systemInstructions +=
          '\n\n=== PRIVILEGIOS DEL CREADOR VERIFICADO ===\n' +
          'El usuario actual está autenticado como Creador / Alpha Administrator en su entorno local.\n' +
          (creatorStatus.canPublishGithub
            ? '- Puedes usar `creator_git_status_diff` y `creator_github_publish` cuando te pida subir cambios a GitHub o publicar una Release.\n'
            : '- El repositorio Git local aún no está inicializado aquí para publicar cambios en GitHub.\n') +
          (creatorStatus.canIssueCloudTokens
            ? '- Puedes usar `creator_issue_access_token` para generar tokens reales de acceso en Cloudflare Gateway.'
            : '');
      }

      const activeTools = ActionToolBridge.getToolDeclarations({
        canPublishGithub: creatorStatus.canPublishGithub,
        canIssueCloudTokens: creatorStatus.canIssueCloudTokens
      });
      const currentMessages: any[] = [
        { role: 'system', content: systemInstructions },
        ...history.map(h => ({ role: h.role === 'assistant' ? 'assistant' : 'user', content: h.content })),
        { role: 'user', content: message }
      ];

      try {
        const serviceId = `ai:provider:${providerName === 'gemini' ? 'google' : providerName}`;
        
        if (serviceRegistry.has(serviceId)) {
          const provService = serviceRegistry.get<any>(serviceId);
          
          let toolIterations = 0;
          const maxToolIterations = 5;

          while (toolIterations < maxToolIterations) {
            toolIterations++;

            const resObj = await provService.generateStream(
              currentMessages,
              { temperature: 0.7, tools: activeTools },
              (chunk: string) => {
                onChunk(chunk);
                fullResponseText += chunk;
                this.publishEvent('request:streaming', { requestId, chunk });
              }
            );

            modelName = resObj.model;

            // Si no hay llamadas a herramientas, la respuesta conversacional es final
            if (!resObj.toolCalls || resObj.toolCalls.length === 0) {
              break;
            }

            // Reportar tool calls detectadas
            this.logInfo(requestId, `[Tool Calling] ${resObj.toolCalls.length} acciones requeridas: ${resObj.toolCalls.map((tc: any) => tc.name).join(', ')}`);
            this.publishEvent('action:tool-calls-requested', { requestId, toolCalls: resObj.toolCalls });

            // Registrar turno de modelo con las llamadas a herramientas
            currentMessages.push({
              role: 'assistant',
              content: resObj.response || '',
              toolCalls: resObj.toolCalls
            });

            // Ejecutar cada herramienta mediante ActionOS
            for (const tc of resObj.toolCalls) {
              const notice = `\n\n⚙️ *[ActionOS]: Ejecutando herramienta \`${tc.name}\`...*\n\n`;
              onChunk(notice);
              fullResponseText += notice;

              const executionResult = await ActionToolBridge.executeTool(
                tc.name,
                tc.arguments,
                workspacePath,
                requestId
              );

              const { attachment, ...serializableResult } = executionResult || {};

              currentMessages.push({
                role: 'function',
                name: tc.name,
                ...(tc.remoteCallId ? { toolCallId: tc.remoteCallId } : {}),
                content: JSON.stringify(serializableResult),
                ...(attachment?.data ? { attachments: [attachment] } : {})
              });
            }

            // Siguiente iteración: Gemini recibe los resultados de ActionOS y sintetiza la respuesta final
          }

          success = true;
        } else {
          // Fallback Inferencia tradicional síncrona
          const mockResponse = `Alpha Intelligence Engine (Simulado): Recibí tu petición de "${message.slice(0, 20)}". Inyecta un adaptador con stream.`;
          onChunk(mockResponse);
          fullResponseText = mockResponse;
          success = true;
        }

        const latencyMs = Date.now() - start;
        // Registrar éxito en el Health Manager
        await providerHealthService.updateSuccess(providerName, modelName, latencyMs);
        this.publishEvent('request:provider-completed', { requestId, success: true });
        break; // Éxito total, salir del bucle

      } catch (err: any) {
        lastErrorMsg = err.message || 'Error desconocido';
        this.logError(requestId, `[Intento ${attempt} Fallido] Error en modelo ${modelName}: ${lastErrorMsg}`);
        
        // Registrar fallo de salud
        await providerHealthService.updateFailure(providerName, modelName, lastErrorMsg);
        
        // Disparar evento de failover
        if (attempt < maxRetries) {
          eventBus.publish('orchestrator:failover-started', { 
            requestId, 
            failedModel: modelName, 
            attempt, 
            error: lastErrorMsg 
          });
          // Limpiar cualquier residuo de texto
          fullResponseText = '';
        }
      }
    }

    if (!success) {
      this.publishEvent('request:failed', { requestId, error: lastErrorMsg });
      
      const brainResult: IBrainResult = {
        requestId,
        response: `[Error]: Todos los modelos configurados fallaron. Último error: ${lastErrorMsg}`,
        provider: providerName,
        model: modelName,
        latencyMs: Date.now() - start,
        success: false
      };
      
      this.recordLatency(brainResult.latencyMs);
      onComplete(brainResult);
      return;
    }

    const latencyMs = Date.now() - start;
    const brainResult: IBrainResult = {
      requestId,
      response: fullResponseText,
      provider: providerName,
      model: modelName,
      latencyMs,
      success
    };

    const configManager = serviceRegistry.get<any>('core:config-manager');
    const debugEnabled = configManager?.get('developerMode') !== false;
    if (debugEnabled) {
      console.log(`[DEBUG_PIPELINE] responseBuilt - requestId: ${requestId}, length: ${fullResponseText.length}`);
      console.log(`[DEBUG_PIPELINE] responseRendered - requestId: ${requestId}`);
    }

    // 5. Guardado automático persistente de la conversación en Memory OS (si está autorizado)
    if (persistentMemoryAllowed) {
      try {
        await memoryOS.createMemory({
          id: `conv_${Date.now()}`,
          workspaceId: workspacePath,
          userId,
          category: 'Conversation',
          title: message.slice(0, 60),
          content: fullResponseText,
          tags: ['conversation', 'e2e_pipeline'],
          metadata: {
            requestId,
            sessionId,
            provider: providerName,
            model: modelName,
            latencyMs
          },
          importance: 5
        });
        this.publishEvent('request:conversation-stored', { requestId });
      } catch (e: any) {
        this.logError(requestId, `Error al guardar conversación en Memory OS: ${e.message}`);
      }
    }

    this.logInfo(requestId, `Petición E2E completada con éxito en ${latencyMs}ms.`);
    this.publishEvent('request:completed', { requestId, brainResult });
    this.recordLatency(latencyMs);

    onComplete(brainResult);
  }

  private publishEvent(topic: string, payload: any): void {
    try {
      eventBus.publish(topic, payload);
    } catch (e) {}
  }

  private logInfo(requestId: string, msg: string): void {
    try {
      logger.info('BrainOS', `[Req: ${requestId}] ${msg}`);
    } catch (e) {
      console.log(`[BrainOS] [INFO] [Req: ${requestId}] ${msg}`);
    }
  }

  private logError(requestId: string, msg: string): void {
    try {
      logger.error('BrainOS', `[Req: ${requestId}] ${msg}`);
    } catch (e) {
      console.error(`[BrainOS] [ERROR] [Req: ${requestId}] ${msg}`);
    }
  }

  private recordLatency(ms: number): void {
    try {
      healthMonitor.recordResponseTime('BrainOS', ms);
    } catch (e) {}
  }
}

export const brainOS = BrainOS.getInstance();
