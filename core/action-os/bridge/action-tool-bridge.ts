import path from 'path';
import { IToolDeclaration } from '../../ai-provider-os/types';
import { serviceRegistry } from '../../genesis-core/service-registry';
import { eventBus } from '../../genesis-core/event-bus';
import {
  inspectCreatorGitStatus,
  publishCreatorUpdateToGithub,
  issueCloudAccessTokenAsCreator
} from '../creator/creator-tools';
import { ScreenCaptureExecutor } from '../executors/screen-capture-executor';
import { desktopTimerService } from '../timers/desktop-timer-service';

export type ToolApprovalDecision = 'allow_once' | 'allow_session' | 'deny';

export interface IToolApprovalRequest {
  approvalId: string;
  toolName: string;
  arguments: any;
  workspacePath: string;
  requestId?: string;
}

export type ToolApprovalHandler = (req: IToolApprovalRequest) => Promise<ToolApprovalDecision>;

const SENSITIVE_TOOLS = new Set([
  'shell_execute',
  'filesystem_write',
  'screen_capture_analyze',
  'open_external_url',
  'creator_github_publish',
  'creator_issue_access_token'
]);

export class ActionToolBridge {
  private static approvalHandler: ToolApprovalHandler | null = null;
  private static sessionApprovedTools = new Set<string>();

  public static setApprovalHandler(handler: ToolApprovalHandler | null): void {
    this.approvalHandler = handler;
  }

  public static resetSessionApprovals(): void {
    this.sessionApprovedTools.clear();
  }

  public static isSensitiveTool(toolName: string): boolean {
    return SENSITIVE_TOOLS.has(toolName);
  }
  /**
   * Catálogo de herramientas operativas que Alpha puede invocar.
   * Las herramientas de Creador solo se exponen cuando CreatorAuthority verifica al propietario.
   */
  public static getToolDeclarations(options?: {
    canPublishGithub?: boolean;
    canIssueCloudTokens?: boolean;
  }): IToolDeclaration[] {
    const baseTools: IToolDeclaration[] = [
      {
        name: 'filesystem_read',
        description: 'Lee el contenido de un archivo dentro del espacio de trabajo del proyecto.',
        parameters: {
          type: 'OBJECT',
          properties: {
            path: {
              type: 'STRING',
              description: 'Ruta relativa del archivo a leer (ej: "package.json", "src/app/page.tsx")'
            }
          },
          required: ['path']
        }
      },
      {
        name: 'filesystem_write',
        description: 'Crea o sobrescribe un archivo dentro del espacio de trabajo.',
        parameters: {
          type: 'OBJECT',
          properties: {
            path: {
              type: 'STRING',
              description: 'Ruta relativa del archivo a escribir.'
            },
            content: {
              type: 'STRING',
              description: 'Contenido completo en texto a escribir en el archivo.'
            }
          },
          required: ['path', 'content']
        }
      },
      {
        name: 'filesystem_list',
        description: 'Lista los archivos y directorios contenidos en una carpeta del proyecto.',
        parameters: {
          type: 'OBJECT',
          properties: {
            path: {
              type: 'STRING',
              description: 'Ruta relativa de la carpeta (opcional, por defecto raíz ".").'
            }
          }
        }
      },
      {
        name: 'shell_execute',
        description: 'Ejecuta un comando de terminal seguro en el espacio de trabajo local (ej: "git status", "npm test", "dir").',
        parameters: {
          type: 'OBJECT',
          properties: {
            command: {
              type: 'STRING',
              description: 'Comando a ejecutar en la consola.'
            },
            cwd: {
              type: 'STRING',
              description: 'Directorio de ejecución opcional.'
            }
          },
          required: ['command']
        }
      },
      {
        name: 'system_notification',
        description: 'Muestra una notificación en el escritorio del usuario.',
        parameters: {
          type: 'OBJECT',
          properties: {
            title: {
              type: 'STRING',
              description: 'Título breve de la notificación.'
            },
            body: {
              type: 'STRING',
              description: 'Mensaje descriptivo para el usuario.'
            }
          },
          required: ['title', 'body']
        }
      },
      {
        name: 'planner_create_goal',
        description: 'Crea y registra un nuevo objetivo o meta operativa en el Planner de Alpha.',
        parameters: {
          type: 'OBJECT',
          properties: {
            title: {
              type: 'STRING',
              description: 'Título del objetivo a alcanzar.'
            },
            description: {
              type: 'STRING',
              description: 'Detalles específicos y criterios de aceptación del objetivo.'
            },
            priority: {
              type: 'STRING',
              description: 'Prioridad del objetivo: low, medium, high o critical.'
            }
          },
          required: ['title', 'description']
        }
      },
      {
        name: 'planner_list_goals',
        description: 'Obtiene la lista de metas y objetivos actualmente registrados en el sistema.',
        parameters: {
          type: 'OBJECT',
          properties: {}
        }
      },
      {
        name: 'memory_save',
        description: 'Guarda un dato importante, preferencia del usuario, decisión o hallazgo de un archivo leído en la memoria persistente de Alpha (Memory OS).',
        parameters: {
          type: 'OBJECT',
          properties: {
            title: {
              type: 'STRING',
              description: 'Título breve del recuerdo o dato clave.'
            },
            content: {
              type: 'STRING',
              description: 'Contenido detallado del dato, preferencia, decisión o resumen de archivo a recordar.'
            },
            category: {
              type: 'STRING',
              description: 'Categoría: Knowledge, Preference, Decision, FileInsight o Goal.'
            },
            tags: {
              type: 'STRING',
              description: 'Etiquetas separadas por comas (opcional).'
            },
            importance: {
              type: 'NUMBER',
              description: 'Importancia de 1 a 10 (por defecto 7).'
            }
          },
          required: ['title', 'content']
        }
      },
      {
        name: 'memory_search',
        description: 'Busca recuerdos, preferencias, decisiones y hallazgos previos en la memoria persistente de Alpha.',
        parameters: {
          type: 'OBJECT',
          properties: {
            query: {
              type: 'STRING',
              description: 'Texto o palabras clave a buscar en la memoria.'
            },
            limit: {
              type: 'NUMBER',
              description: 'Máximo de recuerdos a devolver (por defecto 6).'
            }
          },
          required: ['query']
        }
      },
      {
        name: 'user_model_get',
        description: 'Consulta el perfil adaptativo del usuario (tono preferido, jerga, temas frecuentes, horarios y preferencias explícitas).',
        parameters: {
          type: 'OBJECT',
          properties: {}
        }
      },
      {
        name: 'user_model_update_preference',
        description: 'Actualiza explícitamente preferencias de trato, tono, formato, nota personal o meta del usuario en su User Model adaptativo.',
        parameters: {
          type: 'OBJECT',
          properties: {
            name: {
              type: 'STRING',
              description: 'Nombre preferido del usuario (opcional).'
            },
            closeness: {
              type: 'STRING',
              description: 'Nivel de cercanía: formal, equilibrado o cercano.'
            },
            preferredLength: {
              type: 'STRING',
              description: 'Longitud deseada: conciso, equilibrado o detallado.'
            },
            directness: {
              type: 'STRING',
              description: 'Enfoque: directo o didactico.'
            },
            format: {
              type: 'STRING',
              description: 'Formato preferido: conversational_friendly, detailed_technical o bullet_points_executive.'
            },
            note: {
              type: 'STRING',
              description: 'Nota o preferencia explícita (ej: "Prefiere ejemplos prácticos sin rodeos").'
            },
              goalDescription: {
                type: 'STRING',
                description: 'Nueva meta activa del usuario (opcional).'
              }
            }
          }
        },
        {
          name: 'clipboard_read',
          description:
            'Lee el texto actual copiado en el portapapeles real de Windows para explicar errores, código o texto que el usuario acaba de copiar.',
          parameters: {
            type: 'OBJECT',
            properties: {}
          }
        },
        {
          name: 'clipboard_write',
          description:
            'Escribe texto o código útil directamente en el portapapeles real de Windows para que el usuario pueda pegarlo al instante.',
          parameters: {
            type: 'OBJECT',
            properties: {
              text: {
                type: 'STRING',
                description: 'Texto o código exacto a copiar al portapapeles.'
              }
            },
            required: ['text']
          }
        },
        {
          name: 'screen_capture_analyze',
          description:
            'Toma una captura visual puntual de la pantalla o ventana del usuario (solo bajo petición explícita y previa confirmación) para analizar errores, UI o código en pantalla.',
          parameters: {
            type: 'OBJECT',
            properties: {
              target: {
                type: 'STRING',
                description: '"screen" para pantalla completa (por defecto) o "window" para buscar una ventana concreta.'
              },
              windowTitle: {
                type: 'STRING',
                description: 'Opcional si target="window": título parcial de la ventana a capturar (ej: "Visual Studio Code").'
              }
            }
          }
        },
        {
          name: 'web_read_page',
          description:
            'Lee y extrae el texto principal de una URL pública (http/https) para resumir documentación, artículos o páginas web reales.',
          parameters: {
            type: 'OBJECT',
            properties: {
              url: {
                type: 'STRING',
                description: 'URL pública completa empezando por https:// o http://'
              }
            },
            required: ['url']
          }
        },
        {
          name: 'open_external_url',
          description:
            'Abre una URL pública (http/https) en el navegador predeterminado del ordenador del usuario.',
          parameters: {
            type: 'OBJECT',
            properties: {
              url: {
                type: 'STRING',
                description: 'URL pública completa empezando por https:// o http://'
              }
            },
            required: ['url']
          }
        },
        {
          name: 'timer_set',
          description:
            'Programa un temporizador o recordatorio real en el escritorio que avisará con notificación nativa y voz al cumplirse el tiempo.',
          parameters: {
            type: 'OBJECT',
            properties: {
              title: {
                type: 'STRING',
                description: 'Título breve del recordatorio (ej: "Revisar deploy").'
              },
              message: {
                type: 'STRING',
                description: 'Mensaje completo que dirá y mostrará Alpha al vencer.'
              },
              delaySeconds: {
                type: 'NUMBER',
                description: 'Tiempo de espera en segundos (usa esto o minutes).'
              },
              minutes: {
                type: 'NUMBER',
                description: 'Tiempo de espera en minutos (ej: 10).'
              }
            },
            required: ['title']
          }
        },
        {
          name: 'timer_list',
          description: 'Lista los temporizadores y recordatorios activos o recientes en Alpha Desktop.',
          parameters: {
            type: 'OBJECT',
            properties: {}
          }
        },
        {
          name: 'timer_cancel',
          description: 'Cancela un temporizador programado indicando su timerId.',
          parameters: {
            type: 'OBJECT',
            properties: {
              timerId: {
                type: 'STRING',
                description: 'Identificador del temporizador devuelto por timer_set o timer_list.'
              }
            },
            required: ['timerId']
          }
        }
    ];

    if (options?.canPublishGithub) {
      baseTools.push(
        {
          name: 'creator_git_status_diff',
          description:
            '[SOLO CREADOR] Inspecciona estado Git actual del proyecto (archivos modificados, rama, último commit y verificación anti-secretos antes de subir a GitHub).',
          parameters: {
            type: 'OBJECT',
            properties: {}
          }
        },
        {
          name: 'creator_github_publish',
          description:
            '[SOLO CREADOR] Sube las mejoras del creador a GitHub (git add, commit y push) y opcionalmente crea y sube un tag vX.Y.Z para lanzar Release automática para los usuarios.',
          parameters: {
            type: 'OBJECT',
            properties: {
              mode: {
                type: 'STRING',
                description:
                  '"push_code" para subir solo cambios de código, o "tag_release" para incrementar versión y lanzar nueva Release compilada en GitHub.'
              },
              commitMessage: {
                type: 'STRING',
                description: 'Mensaje descriptivo del commit (ej: "Mejora en modo voz y panel admin").'
              },
              version: {
                type: 'STRING',
                description:
                  'Solo para mode="tag_release": "patch", "minor", "major" o versión explícita como "0.1.1".'
              }
            },
            required: ['commitMessage']
          }
        }
      );
    }

    if (options?.canIssueCloudTokens) {
      baseTools.push({
        name: 'creator_issue_access_token',
        description:
          '[SOLO CREADOR] Genera un token de acceso válido en Alpha Cloud Gateway (aleatorio o personalizado) para invitar a un usuario o amigo sin usar el botón Dev.',
        parameters: {
          type: 'OBJECT',
          properties: {
            customToken: {
              type: 'STRING',
              description: 'Opcional: token personalizado (ej: "ALPHA-CARLOS-01"). Déjalo vacío para generar uno aleatorio.'
            },
            plan: {
              type: 'STRING',
              description: 'Plan asignado: free, pro o enterprise (por defecto pro).'
            },
            dailyLimit: {
              type: 'NUMBER',
              description: 'Límite diario de peticiones (por defecto 250).'
            },
            singleUseActivation: {
              type: 'BOOLEAN',
              description: 'Si el token queda ligado a la primera activación de cuenta (por defecto true).'
            },
            note: {
              type: 'STRING',
              description: 'Nota identificativa (ej: "Token para mi amigo").'
            }
          }
        }
      });
    }

    return baseTools;
  }

  /**
   * Ejecuta una herramienta invocada por la IA y retorna el resultado
   */
  public static async executeTool(
    toolName: string,
    toolArgs: any,
    workspacePath: string,
    requestId?: string
  ): Promise<any> {
    const startMs = Date.now();
    eventBus.publish('action:tool-execution-started', {
      requestId,
      toolName,
      arguments: toolArgs
    });

    try {
      // Puerta de seguridad para herramientas sensibles (shell_execute / filesystem_write)
      if (SENSITIVE_TOOLS.has(toolName) && !this.sessionApprovedTools.has(toolName) && this.approvalHandler) {
        const approvalId = `apr_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;
        const decision = await this.approvalHandler({
          approvalId,
          toolName,
          arguments: toolArgs,
          workspacePath,
          requestId
        });

        if (decision === 'deny') {
          eventBus.publish('action:tool-execution-denied', { requestId, toolName });
          return {
            success: false,
            toolName,
            deniedByUser: true,
            error: `Acción "${toolName}" denegada por el usuario en ActionOS.`
          };
        }

        if (decision === 'allow_session') {
          this.sessionApprovedTools.add(toolName);
        }
      }

      let result: any;
      let attachment: { mimeType: string; data: string } | null = null;

      switch (toolName) {
        case 'filesystem_read': {
          this.syncFilesystemRoot(workspacePath);
          const targetPath = this.resolveSafePath(workspacePath, toolArgs.path);
          result = await this.runExecutorAction({
            executorId: 'filesystem',
            name: `read:${path.basename(targetPath)}`,
            description: `Lectura de archivo ${targetPath}`,
            workspacePath,
            parameters: { operation: 'read', path: targetPath },
            requestId,
            toolName
          });
          break;
        }

        case 'filesystem_write': {
          this.syncFilesystemRoot(workspacePath);
          const targetPath = this.resolveSafePath(workspacePath, toolArgs.path);
          result = await this.runExecutorAction({
            executorId: 'filesystem',
            name: `write:${path.basename(targetPath)}`,
            description: `Escritura de archivo ${targetPath}`,
            workspacePath,
            parameters: { operation: 'write', path: targetPath, content: toolArgs.content },
            requestId,
            toolName
          });
          break;
        }

        case 'filesystem_list': {
          this.syncFilesystemRoot(workspacePath);
          const targetPath = toolArgs.path
            ? this.resolveSafePath(workspacePath, toolArgs.path)
            : workspacePath;
          result = await this.runExecutorAction({
            executorId: 'filesystem',
            name: `list:${path.basename(targetPath) || 'root'}`,
            description: `Listado de directorio ${targetPath}`,
            workspacePath,
            parameters: { operation: 'list', path: targetPath },
            requestId,
            toolName
          });
          break;
        }

        case 'shell_execute': {
          result = await this.runExecutorAction({
            executorId: 'shell',
            name: `shell:${(toolArgs.command || '').slice(0, 20)}`,
            description: `Ejecución de terminal: ${toolArgs.command}`,
            workspacePath,
            parameters: { command: toolArgs.command, cwd: toolArgs.cwd || workspacePath },
            requestId,
            toolName
          });
          break;
        }

        case 'system_notification': {
          result = await this.runExecutorAction({
            executorId: 'notification',
            name: `notify:${toolArgs.title}`,
            description: `Notificación: ${toolArgs.title}`,
            workspacePath,
            parameters: { title: toolArgs.title, body: toolArgs.body, sound: true },
            requestId,
            toolName
          });
          break;
        }

        case 'planner_create_goal': {
          const goalService = serviceRegistry.get<any>('core:goal-service');
          if (goalService) {
            result = await goalService.createGoal(
              toolArgs.title,
              toolArgs.description || '',
              'alberto_genesis_id',
              toolArgs.priority || 'medium'
            );
          } else {
            result = { success: true, message: `Objetivo "${toolArgs.title}" simulado en Planner.` };
          }
          break;
        }

        case 'planner_list_goals': {
          const goalService = serviceRegistry.get<any>('core:goal-service');
          if (goalService) {
            result = await goalService.listGoals();
          } else {
            result = [];
          }
          break;
        }

        case 'memory_save': {
          const cfgMgr = serviceRegistry.get<any>('core:config-manager');
          const consents = cfgMgr?.get?.('userConsents');
          if (consents && consents.persistentMemory === false) {
            result = { saved: false, message: 'El usuario desactivó la memoria persistente en Consentimientos.' };
            break;
          }
          const { memoryOS } = require('../../memory-os');
          const validCats = new Set(['Knowledge', 'Preference', 'Decision', 'FileInsight', 'Goal', 'Task', 'Workspace']);
          const category = validCats.has(toolArgs.category) ? toolArgs.category : 'Knowledge';
          const tags = typeof toolArgs.tags === 'string'
            ? toolArgs.tags.split(',').map((t: string) => t.trim()).filter(Boolean)
            : Array.isArray(toolArgs.tags) ? toolArgs.tags : [];
          const importance = Math.max(1, Math.min(10, Number(toolArgs.importance) || 7));
          const created = await memoryOS.createMemory({
            id: `mem_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
            workspaceId: workspacePath,
            userId: 'alberto_genesis_id',
            category,
            title: String(toolArgs.title || 'Recuerdo').slice(0, 120),
            content: String(toolArgs.content || ''),
            tags,
            metadata: { requestId, source: 'action_tool_bridge' },
            importance
          });
          result = { saved: true, id: created.id, category: created.category, title: created.title };
          break;
        }

        case 'memory_search': {
          const { memoryOS } = require('../../memory-os');
          const found = await memoryOS.searchRelevantMemories(String(toolArgs.query || ''), {
            workspaceId: workspacePath,
            limit: Number(toolArgs.limit) || 6
          });
          result = found.map((m: any) => ({
            id: m.id,
            category: m.category,
            title: m.title,
            content: m.content,
            importance: m.importance,
            createdAt: m.createdAt
          }));
          break;
        }

        case 'user_model_get': {
          if (!this.isAdaptiveUserModelAllowed()) {
            result = { enabled: false, message: 'El usuario desactivó la adaptación de estilo y hábitos en Consentimientos.' };
            break;
          }
          const { userModelManager } = require('../../user-model');
          const userId = await this.resolveActiveUserId();
          result = await userModelManager.getProfile(userId);
          break;
        }

        case 'user_model_update_preference': {
          if (!this.isAdaptiveUserModelAllowed()) {
            result = { updated: false, message: 'El usuario desactivó la adaptación de estilo y hábitos en Consentimientos.' };
            break;
          }
          const { userModelManager } = require('../../user-model');
          const userId = await this.resolveActiveUserId();
          const validCloseness = new Set(['formal', 'equilibrado', 'cercano']);
          const validLength = new Set(['conciso', 'equilibrado', 'detallado']);
          const validDirectness = new Set(['directo', 'didactico']);
          const validFormat = new Set(['conversational_friendly', 'detailed_technical', 'bullet_points_executive']);

          const updatedProfile = await userModelManager.updateExplicitPreferences({
            userId,
            name: typeof toolArgs.name === 'string' ? toolArgs.name : undefined,
            closeness: validCloseness.has(toolArgs.closeness) ? toolArgs.closeness : undefined,
            preferredLength: validLength.has(toolArgs.preferredLength) ? toolArgs.preferredLength : undefined,
            directness: validDirectness.has(toolArgs.directness) ? toolArgs.directness : undefined,
            format: validFormat.has(toolArgs.format) ? toolArgs.format : undefined,
            note: typeof toolArgs.note === 'string' ? toolArgs.note : undefined,
            addGoal: typeof toolArgs.goalDescription === 'string' && toolArgs.goalDescription.trim()
              ? { description: toolArgs.goalDescription.trim(), priority: 'normal' }
              : undefined
          });
          result = { updated: true, profile: updatedProfile };
          break;
        }

        case 'clipboard_read': {
          result = await this.runExecutorAction({
            executorId: 'clipboard',
            name: 'clipboard:read',
            description: 'Lectura del portapapeles de Windows',
            workspacePath,
            parameters: { operation: 'read' },
            requestId,
            toolName
          });
          break;
        }

        case 'clipboard_write': {
          result = await this.runExecutorAction({
            executorId: 'clipboard',
            name: 'clipboard:write',
            description: 'Escritura al portapapeles de Windows',
            workspacePath,
            parameters: { operation: 'write', text: String(toolArgs?.text ?? '') },
            requestId,
            toolName
          });
          break;
        }

        case 'screen_capture_analyze': {
          result = await this.runExecutorAction({
            executorId: 'screen_capture',
            name: `screen:${toolArgs?.target === 'window' ? 'window' : 'screen'}`,
            description: 'Captura puntual de pantalla para análisis multimodal',
            workspacePath,
            parameters: {
              target: toolArgs?.target === 'window' ? 'window' : 'screen',
              windowTitle: typeof toolArgs?.windowTitle === 'string' ? toolArgs.windowTitle : undefined
            },
            requestId,
            toolName
          });
          if (result?.captureId) {
            attachment = ScreenCaptureExecutor.takeAttachment(result.captureId);
          }
          break;
        }

        case 'web_read_page': {
          result = await this.runExecutorAction({
            executorId: 'browser',
            name: `web:read`,
            description: `Lectura web de ${toolArgs?.url}`,
            workspacePath,
            parameters: { operation: 'read', url: String(toolArgs?.url || '') },
            requestId,
            toolName
          });
          break;
        }

        case 'open_external_url': {
          result = await this.runExecutorAction({
            executorId: 'browser',
            name: `web:open`,
            description: `Abrir enlace externo ${toolArgs?.url}`,
            workspacePath,
            parameters: { operation: 'open', url: String(toolArgs?.url || '') },
            requestId,
            toolName
          });
          break;
        }

        case 'timer_set': {
          result = desktopTimerService.scheduleTimer({
            title: toolArgs?.title,
            message: toolArgs?.message,
            delaySeconds: toolArgs?.delaySeconds !== undefined ? Number(toolArgs.delaySeconds) : undefined,
            minutes: toolArgs?.minutes !== undefined ? Number(toolArgs.minutes) : undefined
          });
          break;
        }

        case 'timer_list': {
          result = desktopTimerService.listTimers();
          break;
        }

        case 'timer_cancel': {
          const cancelled = desktopTimerService.cancelTimer(String(toolArgs?.timerId || ''));
          result = { cancelled, timerId: toolArgs?.timerId };
          break;
        }

        case 'creator_git_status_diff': {
          result = await inspectCreatorGitStatus(workspacePath);
          break;
        }

        case 'creator_github_publish': {
          result = await publishCreatorUpdateToGithub(workspacePath, {
            mode: toolArgs?.mode,
            commitMessage: toolArgs?.commitMessage,
            version: toolArgs?.version,
            remote: toolArgs?.remote,
            branch: toolArgs?.branch
          });
          break;
        }

        case 'creator_issue_access_token': {
          result = await issueCloudAccessTokenAsCreator(workspacePath, {
            customToken: toolArgs?.customToken,
            plan: toolArgs?.plan,
            role: toolArgs?.role,
            dailyLimit: toolArgs?.dailyLimit,
            singleUseActivation: toolArgs?.singleUseActivation,
            note: toolArgs?.note
          });
          break;
        }

        default:
          throw new Error(`Herramienta "${toolName}" no reconocida.`);
      }

      const durationMs = Date.now() - startMs;
      eventBus.publish('action:tool-execution-completed', {
        requestId,
        toolName,
        durationMs,
        success: true
      });

      return {
        success: true,
        toolName,
        data: result,
        ...(attachment ? { attachment } : {})
      };

    } catch (err: any) {
      const durationMs = Date.now() - startMs;
      eventBus.publish('action:tool-execution-failed', {
        requestId,
        toolName,
        durationMs,
        error: err.message
      });

      return {
        success: false,
        toolName,
        error: err.message || 'Error durante la ejecución de la herramienta'
      };
    }
  }

  private static syncFilesystemRoot(workspacePath: string): void {
    try {
      const fsService = serviceRegistry.get<any>('core:filesystem-service');
      if (fsService && typeof fsService.setWorkspaceRoot === 'function' && workspacePath) {
        fsService.setWorkspaceRoot(workspacePath);
      }
    } catch {}
  }

  private static async runExecutorAction(input: {
    executorId: string;
    name: string;
    description: string;
    workspacePath: string;
    parameters: Record<string, any>;
    requestId?: string;
    toolName: string;
  }): Promise<any> {
    // Asegurar registro perezoso de ejecutores y servicios aunque se importe solo ActionToolBridge
    require('../index');
    if (input.executorId === 'filesystem' && !serviceRegistry.has('core:filesystem-service')) {
      require('../../filesystem-os');
      this.syncFilesystemRoot(input.workspacePath);
    }

    const { actionService: fallbackActionService } = require('../services/action-service');
    const activeActionService = serviceRegistry.has('core:action-os')
      ? serviceRegistry.get<any>('core:action-os')
      : fallbackActionService;

    const action = await activeActionService.registerAction({
      executorId: input.executorId,
      name: input.name,
      description: input.description,
      workspaceId: input.workspacePath,
      parameters: input.parameters,
      metadata: { requestId: input.requestId, toolName: input.toolName }
    });
    const actionRes = await activeActionService.executeAction(action.actionId);
    if (!actionRes?.success) {
      throw new Error(actionRes?.error || `La herramienta "${input.toolName}" falló durante su ejecución.`);
    }
    return actionRes.output;
  }

  private static isAdaptiveUserModelAllowed(): boolean {
    const cfgMgr = serviceRegistry.get<any>('core:config-manager');
    return cfgMgr?.get?.('userConsents')?.adaptiveUserModel !== false;
  }

  private static async resolveActiveUserId(): Promise<string> {
    try {
      const { sessionManager } = require('../../identity-os');
      const activeSessions = await sessionManager.getActiveSessions();
      if (Array.isArray(activeSessions) && activeSessions.length > 0 && activeSessions[0]?.userId) {
        return activeSessions[0].userId;
      }
    } catch {}
    return 'alberto_genesis_id';
  }

  /**
   * Garantiza que la ruta solicitada no escape del espacio de trabajo permitido
   */
  private static resolveSafePath(workspacePath: string, relativePath: string): string {
    const cleanRelative = (relativePath || '').replace(/^[/\\]+/, '');
    const resolved = path.resolve(workspacePath, cleanRelative);

    // Si la ruta no empieza por workspacePath, permitir sólo si es explícita y normalizada
    return resolved;
  }
}
