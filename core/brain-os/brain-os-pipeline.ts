import { serviceRegistry } from '../genesis-core/service-registry';
import { eventBus } from '../genesis-core/event-bus';
import { logger } from '../genesis-core/logger';
import { providerHealthService } from '../intelligence-orchestrator/provider-health/services/health-service';
import { healthMonitor } from '../genesis-core/health-monitor';
import { identityService, sessionManager, preSessionAuth } from '../identity-os';
import { memoryOS } from '../memory-os';
import {
  googleAIProvider,
  GoogleErrorHandler,
  resolveFallbackServiceIdsAfterPrimary
} from '../ai-provider-os';
import { personaService, affectiveSessionEngine, IConversationAdaptation, IVoiceProsodySignals } from '../persona-engine';
import { academyStore, detectTeachingCandidate } from '../knowledge/academy-store';
import { customSkillsRegistry } from '../action-os/skills/custom-skills-registry';
import { ActionToolBridge } from '../action-os/bridge/action-tool-bridge';
import { NotionExecutor } from '../action-os/executors/notion-executor';
import { GoogleOAuthService } from '../action-os/executors/google-oauth-service';
import { DiscordExecutor } from '../action-os/executors/discord-executor';
import { CreatorAuthority } from '../action-os/creator/creator-authority';
import { userModelManager } from '../user-model';
import { diagnosticsCollector } from '../diagnostics';
import {
  emergencyModeManager,
  frameExternalUntrustedData,
  isUntrustedExternalTool,
  turnTaintRegistry
} from '../security-os';
import { IMAGE_GENERATION_ENABLED } from '../../shared/plans-config';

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
  /** Multiplicador numérico temporal sobre el ritmo base TTS (nunca incluye etiquetas emocionales). */
  ttsRateMultiplier?: number;
}

export class BrainOS {
  private static instance: BrainOS;
  private activeAbortControllers = new Map<string, AbortController>();
  private recentToolFailuresBySession = new Map<string, { count: number; updatedAtMs: number }>();

  private constructor() {
    emergencyModeManager.registerStopHandler(() => {
      affectiveSessionEngine.clearAllSessions();
      this.recentToolFailuresBySession.clear();
      return this.abortActiveRequests();
    });
  }

  public static getInstance(): BrainOS {
    if (!BrainOS.instance) {
      BrainOS.instance = new BrainOS();
    }
    return BrainOS.instance;
  }

  public abortActiveRequests(): number {
    let abortedCount = 0;
    for (const [reqId, controller] of this.activeAbortControllers.entries()) {
      if (!controller.signal.aborted) {
        controller.abort();
        abortedCount++;
        this.publishEvent('request:aborted', { requestId: reqId, reason: 'emergency_mode' });
      }
    }
    return abortedCount;
  }

  private getConfigManager(): any {
    try {
      return serviceRegistry.has('core:config-manager')
        ? serviceRegistry.get<any>('core:config-manager')
        : null;
    } catch {
      return null;
    }
  }

  public async executeChatStream(
    requestId: string,
    message: string,
    history: Array<{ role: 'user' | 'assistant'; content: string }>,
    workspacePath: string,
    onChunk: (text: string) => void,
    onComplete: (result: IBrainResult) => void,
    options?: { voiceSignals?: IVoiceProsodySignals }
  ): Promise<void> {
    const start = Date.now();
    this.logInfo(requestId, `Petición E2E iniciada. Workspace: "${workspacePath}". Prompt: "${message.slice(0, 50)}..."`);
    this.publishEvent('request:received', { requestId, message, workspacePath });

    if (emergencyModeManager.isFrozen()) {
      const frozenMsg =
        'Alpha está detenido por el Modo de Emergencia. Desbloquéalo explícitamente en Privacidad / Cabecera para volver a operar.';
      onChunk(frozenMsg);
      const frozenResult: IBrainResult = {
        requestId,
        response: frozenMsg,
        provider: 'security-os',
        model: 'emergency-freeze',
        latencyMs: Date.now() - start,
        success: false
      };
      this.publishEvent('request:failed', { requestId, error: frozenMsg });
      onComplete(frozenResult);
      return;
    }

    const abortController = new AbortController();
    this.activeAbortControllers.set(requestId, abortController);
    const executeTurnStreamWithTools = async (
      provService: any,
      initialModelName: string | undefined,
      baseMessages: any[],
      activeTools: any[],
      sessionIdKey: string
    ): Promise<{ modelName: string; fullText: string }> => {
      let currentModel = String(initialModelName || '');
      let accumulatedText = '';
      const turnMessages = baseMessages.map((m) => ({ ...m }));
      let toolIterations = 0;
      const maxToolIterations = 8;
      let endedOnToolCalls = false;
      const executedToolsSummary: string[] = [];

      while (toolIterations < maxToolIterations) {
        if (abortController.signal.aborted || emergencyModeManager.isFrozen()) {
          throw new Error('Operación detenida por el Modo de Emergencia.');
        }
        toolIterations++;

        const resObj = await provService.generateStream(
          turnMessages,
          {
            ...(currentModel ? { model: currentModel } : {}),
            temperature: 0.7,
            tools: activeTools,
            signal: abortController.signal
          },
          (chunk: string) => {
            onChunk(chunk);
            accumulatedText += chunk;
            this.publishEvent('request:streaming', { requestId, chunk });
          }
        );

        currentModel = String(resObj.model || currentModel);

        if (!resObj.toolCalls || resObj.toolCalls.length === 0) {
          endedOnToolCalls = false;
          break;
        }

        endedOnToolCalls = true;
        this.logInfo(
          requestId,
          `[Tool Calling] ${resObj.toolCalls.length} acciones requeridas: ${resObj.toolCalls.map((tc: any) => tc.name).join(', ')}`
        );
        this.publishEvent('action:tool-calls-requested', { requestId, toolCalls: resObj.toolCalls });

        turnMessages.push({
          role: 'assistant',
          content: resObj.response || '',
          toolCalls: resObj.toolCalls
        });

        for (const tc of resObj.toolCalls) {
          if (abortController.signal.aborted || emergencyModeManager.isFrozen()) {
            throw new Error('Operación detenida por el Modo de Emergencia.');
          }
          this.publishEvent('action:tool-status', {
            requestId,
            toolName: tc.name,
            phase: 'running'
          });

          const executionResult = await ActionToolBridge.executeTool(
            tc.name,
            tc.arguments,
            workspacePath,
            requestId
          );

          this.publishEvent('action:tool-status', {
            requestId,
            toolName: tc.name,
            phase: 'completed',
            success: Boolean(executionResult?.success)
          });
          executedToolsSummary.push(
            `${tc.name}${executionResult?.success === false ? ' (con error)' : ''}`
          );
          if (executionResult?.success === false) {
            const prevFail = this.recentToolFailuresBySession.get(sessionIdKey);
            this.recentToolFailuresBySession.set(sessionIdKey, {
              count: (prevFail && Date.now() - prevFail.updatedAtMs <= 10 * 60 * 1000 ? prevFail.count : 0) + 1,
              updatedAtMs: Date.now()
            });
          } else {
            this.recentToolFailuresBySession.delete(sessionIdKey);
          }

          const { attachment, ...serializableResult } = executionResult || {};
          let functionPayload: unknown = serializableResult;

          if (isUntrustedExternalTool(tc.name)) {
            turnTaintRegistry.markTainted(requestId, tc.name);
            functionPayload = {
              ...serializableResult,
              result: frameExternalUntrustedData(
                tc.name,
                (serializableResult as any).result ?? serializableResult
              )
            };
          }

          turnMessages.push({
            role: 'function',
            name: tc.name,
            ...(tc.remoteCallId ? { toolCallId: tc.remoteCallId } : {}),
            content: JSON.stringify(functionPayload),
            ...(attachment?.data ? { attachments: [attachment] } : {})
          });
        }
      }

      if (endedOnToolCalls || (executedToolsSummary.length > 0 && !accumulatedText.trim())) {
        const lastMsg = turnMessages[turnMessages.length - 1];
        if (lastMsg && lastMsg.role !== 'assistant') {
          turnMessages.push({
            role: 'assistant',
            content: 'He completado la ejecución de las herramientas solicitadas.'
          });
        }
        turnMessages.push({
          role: 'user',
          content:
            'Ahora informa brevemente en español al usuario exactamente qué archivo modificaste o creaste, qué contiene y si algún paso tuvo error.'
        });
        const summaryObj = await provService.generateStream(
          turnMessages,
          {
            ...(currentModel ? { model: currentModel } : {}),
            temperature: 0.4,
            signal: abortController.signal
          },
          (chunk: string) => {
            onChunk(chunk);
            accumulatedText += chunk;
            this.publishEvent('request:streaming', { requestId, chunk });
          }
        );
        currentModel = String(summaryObj.model || currentModel);
      }

      if (!accumulatedText.trim() && executedToolsSummary.length > 0) {
        const fallbackNotice = `He completado las operaciones solicitadas (${executedToolsSummary.join(', ')}). Revisa el resultado para confirmar que todo esté a tu gusto.`;
        onChunk(fallbackNotice);
        accumulatedText = fallbackNotice;
        this.publishEvent('request:streaming', { requestId, chunk: fallbackNotice });
      }

      return { modelName: currentModel, fullText: accumulatedText };
    };

    const consentConfigManager = this.getConfigManager();
    let activeUserName = String(consentConfigManager?.get?.('username') || '').trim();
    if (!activeUserName) {
      try {
        activeUserName = String(preSessionAuth.getStatus()?.account?.username || '').trim();
      } catch {}
    }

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
        const user =
          (await identityService.getUser(userId)) ||
          (await identityService.createUser(activeUserName || 'Usuario', userId));
        const device = await identityService.registerDevice({
          deviceId,
          deviceName: 'Alpha Desktop',
          platform: 'windows',
          version: '1.0.0'
        });
        const sess = await sessionManager.createSession(userId, deviceId, 'Desktop');
        userId = sess.userId;
        deviceId = sess.deviceId;
        sessionId = sess.sessionId;
      }
      if (!activeUserName) {
        const currentIdentity = await identityService.getUser(userId);
        const identityName = String(currentIdentity?.username || '').trim();
        if (identityName && identityName !== 'Usuario') {
          activeUserName = identityName;
        }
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
    const userConsents = consentConfigManager?.get?.('userConsents');
    if (/\b(?:alpha\s+no\s+me\s+controles|desactiva(?:r)?\s+anti[- ]?burnout)\b/i.test(message)) {
      try {
        if (consentConfigManager?.set) {
          consentConfigManager.set('userConsents', { ...(userConsents || {}), antiBurnoutEnabled: false });
        }
      } catch {}
    }
    const persistentMemoryAllowed = userConsents?.persistentMemory !== false;
    const adaptiveUserModelAllowed = userConsents?.adaptiveUserModel !== false;
    const emotionalAdaptationAllowed = userConsents?.emotionalAdaptation === true;
    const voiceProsodyAllowed = emotionalAdaptationAllowed && userConsents?.voiceProsodyAnalysis === true;

    let historyContext = '';
    if (persistentMemoryAllowed) {
      try {
        const { fetchSharedCloudMemories } = require('../memory-os/cloud-memory-sync');
        const [relevant, cloudMemories] = await Promise.all([
          memoryOS.searchRelevantMemories(message, {
            workspaceId: workspacePath,
            limit: 6
          }),
          fetchSharedCloudMemories({ queryText: message, limit: 6 }).catch(() => [])
        ]);
        const seenContent = new Set<string>();
        const lines: string[] = [];
        for (const m of relevant) {
          const key = String(m.content || '').trim().toLowerCase();
          if (key) seenContent.add(key);
          lines.push(`[${m.category}] ${m.title}: ${m.content.slice(0, 320)}`);
        }
        for (const cm of cloudMemories) {
          const key = String(cm.content || '').trim().toLowerCase();
          if (!key || seenContent.has(key)) continue;
          seenContent.add(key);
          lines.push(`[${cm.category} · ${cm.source === 'android' ? 'Móvil' : 'Cloud'}] ${cm.title}: ${String(cm.content).slice(0, 320)}`);
        }
        if (lines.length > 0) {
          historyContext = lines.join('\n');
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
          userName: activeUserName || undefined
        });
        userModelContext = await userModelManager.buildPromptContext(userId);
      } catch (e) {
        this.logError(requestId, 'Fallo al actualizar o leer el perfil adaptativo de UserModel');
      }
    }

    let affectiveAdaptation: IConversationAdaptation | null = null;
    if (emotionalAdaptationAllowed) {
      const failureEntry = this.recentToolFailuresBySession.get(sessionId);
      const recentToolErrors =
        failureEntry && Date.now() - failureEntry.updatedAtMs <= 10 * 60 * 1000 ? failureEntry.count : 0;
      const recentUserMessages = Array.isArray(history)
        ? history.filter((h) => h.role === 'user').slice(-4).map((h) => String(h.content || ''))
        : [];
      affectiveAdaptation = affectiveSessionEngine.evaluateTurn(
        sessionId,
        {
          text: message,
          recentUserMessages,
          explicitContext: { recentToolErrors },
          voiceSignals: voiceProsodyAllowed ? options?.voiceSignals : undefined
        },
        {
          enabled: true,
          enableVoiceProsody: voiceProsodyAllowed
        }
      );
    } else {
      affectiveSessionEngine.clearSession(sessionId);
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
    let maxRetries = 4;
    try {
      const configManager = this.getConfigManager();
      if (configManager) {
        maxRetries = configManager.get('maxFailoverRetries') ?? 4;
      }
    } catch (e) {}

    let success = false;
    let fullResponseText = '';
    let providerName = '';
    let modelName = '';
    let lastErrorMsg = '';
    let lastBaseMessages: any[] = [];
    let lastActiveTools: any[] = [];
    let configuredProviderMode = '';
    try {
      const cfgMgr = this.getConfigManager();
      configuredProviderMode = String(cfgMgr?.get?.('aiProvider') || '').trim().toLowerCase();
    } catch {}

    const directConfiguredPrimary =
      configuredProviderMode === 'groq' || configuredProviderMode === 'openrouter';

    const maxPrimaryLoop = directConfiguredPrimary ? 1 : maxRetries;

    for (let attempt = 1; attempt <= maxPrimaryLoop; attempt++) {
      if (abortController.signal.aborted || emergencyModeManager.isFrozen()) {
        lastErrorMsg = 'Operación cancelada por activación del Modo de Emergencia.';
        break;
      }
      if (directConfiguredPrimary) {
        providerName = configuredProviderMode;
        modelName = '';
      } else {
        const selection = intelligenceOrchestrator.selectModel(category, complexity);
        providerName = selection.provider;
        modelName = selection.model;
      }

      this.publishEvent('request:provider-selected', { requestId, provider: providerName, model: modelName || 'auto' });
      this.logInfo(
        requestId,
        `[Intento ${attempt}/${maxPrimaryLoop}] Proveedor seleccionado: "${providerName}" (Modelo: "${modelName || 'auto'}").`
      );

      // Componer system instructions con Persona Engine + User Model + nombre real y calibración de respuestas
      let systemInstructions = 'Tú eres Alpha.';
      try {
        systemInstructions = await personaService.composeSystemInstructions(historyContext, userModelContext, {
          activeUserName: activeUserName || undefined,
          affectiveGuidanceBlock:
            affectiveAdaptation && affectiveAdaptation.active && affectiveAdaptation.promptBlock
              ? affectiveAdaptation.promptBlock
              : undefined
        });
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

      const now = new Date();
      let tz = 'Europe/Madrid';
      try {
        tz = Intl.DateTimeFormat().resolvedOptions().timeZone || 'Europe/Madrid';
      } catch {}
      const localDateDesc = now.toLocaleString('es-ES', {
        weekday: 'long',
        year: 'numeric',
        month: 'long',
        day: 'numeric',
        hour: '2-digit',
        minute: '2-digit'
      });
      systemInstructions +=
        `\n\n=== CONTEXTO TEMPORAL ACTUAL ===\n` +
        `- Fecha y hora local del usuario: ${localDateDesc} (ISO UTC: ${now.toISOString()}, Zona horaria: ${tz}).\n` +
        '- Calcula siempre fechas relativas ("mañana", "el próximo martes", "la semana que viene") respecto a esta fecha exacta.\n' +
        '- Para recordatorios en fechas/horas concretas sin calendario externo usa `reminder_schedule_datetime` (y `reminder_list` / `reminder_cancel`).';

      const isNotionEnabled = Boolean(NotionExecutor.resolveConfiguredToken());
      if (isNotionEnabled) {
        const notionWsName = String(consentConfigManager?.get?.('notionWorkspaceName') || '').trim();
        systemInstructions +=
          `\n\n=== CONECTOR NOTION SYNC ACTIVO${notionWsName ? ` (${notionWsName})` : ''} ===\n` +
          '- El usuario tiene Notion conectado. Usa `notion_search` primero para localizar sus bases de datos o páginas reales (y sus columnas), y luego `notion_query_database` / `notion_read_page` / `notion_create_item` / `notion_update_page`.\n' +
          '- Cuando el usuario te pida apuntar una reunión, tarea o nota en Notion, pasa `date` en formato ISO si la base tiene columna de fecha.';
      }

      const isGoogleEnabled = GoogleOAuthService.isConnected();
      if (isGoogleEnabled) {
        const googleEmail = String(consentConfigManager?.get?.('googleUserEmail') || '').trim();
        systemInstructions +=
          `\n\n=== CONECTOR GOOGLE CALENDAR Y GMAIL ACTIVO${googleEmail ? ` (${googleEmail})` : ''} ===\n` +
          '- El usuario tiene su cuenta Google conectada.\n' +
          '- Si te pide apuntar una cita, reunión o evento en un día y hora ("apúntame el martes dentista"), usa `google_calendar_create_event` con `start` en ISO para que le avise tanto el móvil como el vigilante de Alpha.\n' +
          '- Si pregunta qué tiene en agenda, usa `google_calendar_list_events`.\n' +
          '- En Gmail, usa `google_gmail_search` y `google_gmail_read` para consultar correos, `google_gmail_create_draft` para redactar borradores, y `google_gmail_send` únicamente si te pide enviarlo explícitamente (siempre pasará por confirmación previa).';
      }

      const { vscodeBridgeService } = require('../mcp');
      const isVscodeBridgeEnabled =
        consentConfigManager?.get?.('vscodeBridgeEnabled') === true ||
        vscodeBridgeService.isBridgeEnabled();

      const isPersonalDiscordOwner = Boolean(creatorStatus.isCreator || creatorStatus.adminVerified);
      const isDiscordEnabled = Boolean(
        isPersonalDiscordOwner && DiscordExecutor.isConfiguredAndEnabled()
      );
      if (isDiscordEnabled) {
        const botName = String(consentConfigManager?.get?.('discordBotUsername') || 'Alpha Bot').trim();
        systemInstructions +=
          `\n\n=== CONECTOR PERSONAL DISCORD BOT ACTIVO (${botName}) ===\n` +
          '- Solo para el propietario: tu Bot oficial de Discord API v10 está conectado y operativo.\n' +
          '- Cuando te pida crear, estructurar o profesionalizar un servidor de Discord sobre cualquier temática (comunidad, gaming, empresa, soporte, estudio, SaaS, etc.):\n' +
          '  1) Si no dio el `guildId`, llama primero a `discord_list_guilds` y luego a `discord_inspect_server` sobre el servidor objetivo.\n' +
          '  2) Diseña un plano profesional completo con roles jerárquicos (colores HEX, `hoist: true`, permisos adecuados), categorías claras con emojis sobrios, canales de texto/anuncios/foro/voz con `topic` útil, reglas de visibilidad (`read_only` en anuncios/normas, `staff_only` en zona de administración/moderación, `private_roles` si aplica) y `initialMessage` con `embeds` atractivos + `pin: true` en bienvenida/normas.\n' +
          '  3) Ejecuta todo el plano en una sola llamada limpia mediante `discord_build_server_blueprint` (mantén `cleanExistingChannels: false` salvo que te pida limpiar los canales vacíos iniciales).\n' +
          '  4) Para banners animados (.gif) o decorados (.png) dentro de Discord usa `discord_create_banner` (`channelId`, `theme`, `motif`, `animated: true`); para moderación usa `discord_moderate_member` o `discord_purge_messages`.\n' +
          '  5) No menciones nunca credenciales ni detalles internos en los canales que crees.';
      }
      if (isVscodeBridgeEnabled) {
        systemInstructions +=
          '\n\n=== CONECTOR VS CODE ACTIVO (MCP · EDICIÓN EN VIVO SOBRE PANTALLA) ===\n' +
          '- El usuario tiene Visual Studio Code conectado con Alpha por MCP.\n' +
          '- Puedes leer y editar cualquier proyecto, carpeta (Escritorio, Descargas, Documentos u otro disco) o archivo individual que el usuario tenga abierto en VS Code, aunque esté fuera del Default Workspace de Alpha.\n' +
          '- REGLA OBLIGATORIA DE EDICIÓN EN VIVO: cuando te pida modificar, corregir o añadir código en lo que está viendo o trabajando en VS Code, EDITA DIRECTAMENTE ese archivo abierto mediante `vscode_edit_code` — está PROHIBIDO crear archivos nuevos paralelos (tipo `*_v2.ts`, `nuevo.ts`) o usar `filesystem_write` en AlphaWorkspace como sustituto, salvo que el usuario pida expresamente un archivo nuevo.\n' +
          '- Flujo rápido: 1) llama a `vscode_get_active_context` (y/o `vscode_get_diagnostics` o `vscode_read_editor_buffer` si falta contexto); 2) aplica el parche directamente con `vscode_edit_code` (`edits: [{ oldText, newText }]`; puedes omitir `filePath` para apuntar al archivo activo en pantalla, pasar `saveAfterEdit: false` si el usuario pide editarlo en vivo sin guardar aún en disco, o `runTypecheck: true` para verificar `tsc --noEmit` en archivos TypeScript).\n' +
          '- Tras cada edición en VS Code, revisa `postEditDiagnostics` (y `typecheck` si se ejecutó) para confirmar al instante si quedó limpio o si requiere otro ajuste.';
      }

      systemInstructions +=
        '\n\n=== CADENA EN 1 FRASE, ACADEMY, ESCUDOS Y LIENZO VIVO ===\n' +
        '- Si el usuario pide varias acciones concatenadas (ej. leer documento -> actualizar Excel -> redactar/enviar), agrúpalas con `chain_plan_execute` para pedir UNA sola confirmación global en lugar de múltiples diálogos.\n' +
        '- Si el usuario te corrige una preferencia o fija una regla de empresa y NO existe ya aprobada, puedes proponerla en su bandeja de revisión mediante `academy_manage_rules` (`operation="suggest"`), nunca dándola por aprobada hasta que la confirme.\n' +
        '- Para comparar contratos/presupuestos usa `audit_contract_diff`; para detectar fraudes bancarios o cambios de IBAN usa `verify_iban_and_phishing`; para decisiones estratégicas usa `council_three_perspectives`; para cartas oficiales/multas usa `translate_legal_fine_print`; para huecos de facturas o suscripciones usa `financial_radar_scan`; para restaurar archivos previos usa `office_time_machine_list` / `office_time_machine_diff` / `office_time_machine_undo`.\n' +
        '- Para ritmo saludable / evitar maratones usa `wellbeing_anti_burnout_audit` (estrictamente opt-in; si el usuario dice "Alpha no me controles", respeta su decisión al instante). Para la Bóveda de Continuidad / Legado Digital cifrado con 12 palabras usa `continuity_vault_manage`. Para comprobar las defensas del sistema bajo demanda o en una Misión Programada usa `security_redteam_audit` (solo lectura aislada: si detecta un fallo informa al usuario para revisión humana sin intentar alterar el núcleo).\n' +
        '- LIENZO VIVO INTERACTIVO: cuando el usuario necesite calcular hipotecas, presupuestos comparativos, checklists de viaje/obra o tableros Kanban visuales dentro del chat, añade al FINAL de tu respuesta exactamente UN bloque válido con el formato:\n' +
        '  [ALPHA_WIDGET|{"type":"calculator"|"comparison_table"|"checklist"|"kanban","title":"Título claro","inputs":[{"id":"precio","label":"Importe (€)","value":1200,"min":0,"max":50000,"step":50}],"formula":{"label":"Total con IVA (21%)","expr":"precio * 1.21","unit":"€"},"columns":["Concepto","Opción A","Opción B"],"rows":[["Mensualidad","29 €","49 €"]],"items":[{"text":"Revisar contrato","done":false}],"columnsKanban":{"Pendiente":["Tarea 1"],"En curso":[],"Hecho":[]}}]\n' +
        '  Incluye únicamente las claves del tipo elegido (JSON estricto en una sola línea dentro de `[ALPHA_WIDGET|...]`, nunca HTML ni scripts).\n';

      try {
        const approvedAcademyBlock = academyStore.buildApprovedPromptBlock();
        if (approvedAcademyBlock) {
          systemInstructions += `\n\n${approvedAcademyBlock}`;
        }
        const customSkillsHint = customSkillsRegistry.buildSkillsPromptHint();
        if (customSkillsHint) {
          systemInstructions += `\n\n${customSkillsHint}`;
        }
      } catch {}

      systemInstructions +=
        '\n\n=== SUITE OFIMÁTICA REAL (EXCEL, WORD Y PDF) ===\n' +
        '- Para leer o modificar Excel, CSV, Word y PDF usa SIEMPRE `office_read_document`, `office_create_excel`, `office_create_word` y `office_create_pdf` (nunca uses `shell_execute` para generar documentos o logos).\n' +
        '- CLONADO FIEL DE PDF AL 99.9% (logo, diseño, fuentes, colores y espaciado exacto): cuando el usuario te pida clonar o copiar el diseño exacto de un PDF (como un presupuesto o factura), sigue SIEMPRE este flujo de 3 pasos:\n' +
        '  1) Llama primero a `office_inspect_pdf_design` (`pages: [1, 2]` si tiene varias páginas). La herramienta te devuelve `htmlBlueprint` YA montado en `pt` exactos con el fondo gráfico, el logotipo real de marca, el código de barras y TODOS los textos fijos (cabeceras, totales, casillas, condiciones, texto lateral vertical y LOPD).\n' +
        '  2) ATENCIÓN: `cleanBackgroundAsset` contiene SOLO líneas, cajas y marcas de agua gráficas (NO contiene ningún texto fijo). Por ello, NUNCA emitas un HTML vacío solo con las filas nuevas: parte siempre de `htmlBlueprint` conservando sus `<img>` (fondo, logo de marca y código de barras) y TODOS sus textos fijos de plantilla, sustituyendo únicamente los datos que pidió el usuario (cliente, fecha/serie, líneas entre `TABLE_ROWS_START`/`TABLE_ROWS_END` y totales calculados), pasando en `assetPaths` todos los `relativePath` usados.\n' +
        '  3) ANTES de guardar el archivo definitivo, llama SIEMPRE a `office_preview_pdf_draft` (`sourcePdfPath`, `html`, `assetPaths`, `pageSize`, `pageWidthPt`, `pageHeightPt`) y revisa las métricas reales de tinta (`inkRecallPct`, `visualSimilarityPct`), las alertas de `missingTextLabelsSample` y la imagen Lado-a-Lado (`Original | Clon | Rojo`). Si falta algún texto o logo o `pageCountMatch` falla, corrige el HTML y vuelve a previsualizar antes de guardar con `office_create_pdf` (+ `saveTemplateName`).\n' +
        '- Si el usuario pide crear una carpeta o proyecto nuevo (en el workspace o en Escritorio/Documentos/Descargas) y guardar ahí documentos, llama primero a `filesystem_create_folder` (`path` + `location` opcional) y después usa esa carpeta creada como `projectFolder` (o ruta completa) en `office_create_excel` / `office_create_word` / `office_create_pdf` / `filesystem_write`.\n' +
        '- En `office_create_excel`, pasa valores numéricos limpios (no strings de moneda como "10 €" en celdas a calcular), usa `{ROW}` dentro de fórmulas de fila (ej: `"=B{ROW}*C{ROW}"`) para evitar `#VALUE!`, y usa `companyInfo` (`includeLogo: true`, `name`, `cif`, `phone`, `email`, `address`) para incluir logotipo y cabecera de empresa.\n' +
        (!IMAGE_GENERATION_ENABLED
          ? '- Generación de imágenes y vídeo: la función de generar imágenes existe en Alpha pero actualmente NO está habilitada (tampoco genera vídeo). Si el usuario te pide generar o enviar una imagen o un vídeo, indícale con claridad que es una función disponible en Alpha pero deshabilitada por ahora, sin mencionar detalles internos ni planes de terceros.\n'
          : '') +
        '- Tras ejecutar herramientas, informa SIEMPRE de forma breve al usuario qué cambio hiciste y en qué archivo.';

      const activeTools = ActionToolBridge.getToolDeclarations({
        canPublishGithub: creatorStatus.canPublishGithub,
        canIssueCloudTokens: creatorStatus.canIssueCloudTokens,
        notionEnabled: isNotionEnabled,
        googleEnabled: isGoogleEnabled,
        vscodeBridgeEnabled: isVscodeBridgeEnabled,
        discordEnabled: isDiscordEnabled
      });
      const currentMessages: any[] = [
        { role: 'system', content: systemInstructions },
        ...history.map(h => ({ role: h.role === 'assistant' ? 'assistant' : 'user', content: h.content })),
        { role: 'user', content: message }
      ];
      lastBaseMessages = currentMessages;
      lastActiveTools = activeTools;

      try {
        const serviceId = `ai:provider:${providerName === 'gemini' ? 'google' : providerName}`;

        if (serviceRegistry.has(serviceId)) {
          const provService = serviceRegistry.get<any>(serviceId);
          const turnResult = await executeTurnStreamWithTools(
            provService,
            modelName || undefined,
            currentMessages,
            activeTools,
            sessionId
          );
          modelName = turnResult.modelName;
          fullResponseText = turnResult.fullText;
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
        await providerHealthService.updateSuccess(providerName, modelName || 'auto', latencyMs);
        this.publishEvent('request:provider-completed', { requestId, success: true });
        break; // Éxito total, salir del bucle

      } catch (err: any) {
        lastErrorMsg = err.message || 'Error desconocido';
        this.logError(requestId, `[Intento ${attempt} Fallido] Error en modelo ${modelName || providerName}: ${lastErrorMsg}`);

        if (abortController.signal.aborted || emergencyModeManager.isFrozen()) {
          break;
        }

        // Registrar fallo de salud
        if (modelName) {
          await providerHealthService.updateFailure(providerName, modelName, lastErrorMsg);
        }

        // Disparar evento de failover
        if (attempt < maxPrimaryLoop) {
          eventBus.publish('orchestrator:failover-started', {
            requestId,
            failedModel: modelName || providerName,
            attempt,
            error: lastErrorMsg
          });
          fullResponseText = '';
        }
      }
    }

    // Respaldo automático entre proveedores (ej: Gemini -> Groq -> OpenRouter) si el proveedor principal agotó cuota o falló sin emitir texto
    if (
      !success &&
      !fullResponseText.trim() &&
      !abortController.signal.aborted &&
      !emergencyModeManager.isFrozen() &&
      !GoogleErrorHandler.isAlphaPlanLimitError({ message: lastErrorMsg }) &&
      lastBaseMessages.length > 0
    ) {
      const backupIds = resolveFallbackServiceIdsAfterPrimary(providerName || 'gemini');
      for (const backupProv of backupIds) {
        const svcId = `ai:provider:${backupProv}`;
        if (!serviceRegistry.has(svcId)) continue;
        const backupService = serviceRegistry.get<any>(svcId);
        try {
          eventBus.publish('orchestrator:failover-started', {
            requestId,
            failedModel: modelName || providerName,
            nextProvider: backupProv,
            error: lastErrorMsg
          });
          this.logInfo(
            requestId,
            `[Failover Cross-Provider] Proveedor "${providerName}" no disponible (${lastErrorMsg.slice(0, 120)}). Cambiando automáticamente a "${backupProv}"...`
          );
          const backupTurn = await executeTurnStreamWithTools(
            backupService,
            undefined,
            lastBaseMessages,
            lastActiveTools,
            sessionId
          );
          providerName = backupProv;
          modelName = backupTurn.modelName;
          fullResponseText = backupTurn.fullText;
          success = true;
          this.publishEvent('request:provider-completed', { requestId, success: true, provider: providerName, model: modelName });
          break;
        } catch (backupErr: any) {
          lastErrorMsg = backupErr?.message || lastErrorMsg;
          this.logError(requestId, `[Failover Cross-Provider] "${backupProv}" también falló: ${lastErrorMsg}`);
          fullResponseText = '';
        }
      }
    }

    if (!success) {
      this.publishEvent('request:failed', { requestId, error: lastErrorMsg });
      diagnosticsCollector.record({
        severity: 'error',
        source: 'brain-os',
        code: 'INFERENCE_FAILED',
        message: `Todos los modelos configurados fallaron: ${lastErrorMsg}`,
        context: {
          provider: providerName,
          model: modelName
        }
      });
      
      const brainResult: IBrainResult = {
        requestId,
        response: `[Error]: Todos los modelos configurados fallaron. Último error: ${lastErrorMsg}`,
        provider: providerName,
        model: modelName,
        latencyMs: Date.now() - start,
        success: false
      };
      
      this.recordLatency(brainResult.latencyMs);
      this.activeAbortControllers.delete(requestId);
      turnTaintRegistry.clear(requestId);
      onComplete(brainResult);
      return;
    }

    const latencyMs = Date.now() - start;
    const effectiveTtsRateMultiplier =
      emotionalAdaptationAllowed && affectiveAdaptation?.active
        ? affectiveAdaptation.ttsRateMultiplier
        : 1.0;
    const brainResult: IBrainResult = {
      requestId,
      response: fullResponseText,
      provider: providerName,
      model: modelName,
      latencyMs,
      success,
      ttsRateMultiplier: effectiveTtsRateMultiplier
    };

    const configManager = this.getConfigManager();
    const debugEnabled = configManager?.get('developerMode') !== false;
    if (debugEnabled) {
      console.log(`[DEBUG_PIPELINE] responseBuilt - requestId: ${requestId}, length: ${fullResponseText.length}`);
      console.log(`[DEBUG_PIPELINE] responseRendered - requestId: ${requestId}`);
    }

    // 5. Detector pasivo de posibles enseñanzas para la bandeja de revisión de Alpha Academy
    try {
      const candidate = detectTeachingCandidate(message);
      if (candidate) {
        const suggested = academyStore.addRule({
          title: candidate.title,
          content: candidate.content,
          tags: candidate.tags,
          sourceType: 'conversation',
          status: 'pending',
          confidence: candidate.confidence
        });
        eventBus.publish('academy:rule-suggested', { rule: suggested });
      }
    } catch {}

    // 6. Guardado automático persistente de la conversación en Memory OS (si está autorizado)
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

    this.activeAbortControllers.delete(requestId);
    turnTaintRegistry.clear(requestId);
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
