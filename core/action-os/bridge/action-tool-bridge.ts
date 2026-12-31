import fs from 'fs';
import path from 'path';
import { IToolDeclaration } from '../../ai-provider-os/types';
import { serviceRegistry } from '../../genesis-core/service-registry';
import { eventBus } from '../../genesis-core/event-bus';
import {
  inspectCreatorGitStatus,
  publishCreatorUpdateToGithub,
  issueCloudAccessTokenAsCreator,
  fetchCreatorTelemetryReports,
  clearCreatorTelemetryReports
} from '../creator/creator-tools';
import { ScreenCaptureExecutor } from '../executors/screen-capture-executor';
import { PdfDesignInspector } from '../executors/pdf-clone-analyzer';
import { NotionExecutor } from '../executors/notion-executor';
import { GoogleOAuthService } from '../executors/google-oauth-service';
import { DiscordExecutor } from '../executors/discord-executor';
import { discordGuildStore } from '../discord/discord-guild-store';
import { CreatorAuthority } from '../creator/creator-authority';
import { desktopTimerService } from '../timers/desktop-timer-service';
import { agendaReminderService } from '../timers/agenda-reminder-service';
import { routineBriefingService } from '../timers/routine-briefing-service';
import { scheduledMissionsService } from '../timers/scheduled-missions-service';
import { meetingService } from '../meetings/meeting-service';
import { customSkillsRegistry } from '../skills/custom-skills-registry';
import { academyStore } from '../../knowledge/academy-store';
import { timeMachineService } from '../../security-os/time-machine';
import {
  continuityVaultService,
  generateRecoveryPhrase12
} from '../../security-os/continuity-vault';
import { runLiveAntiBurnoutAudit } from '../../wellbeing/anti-burnout-director';
import {
  auditContractDiff,
  crossCheckContradictions,
  scanPhishingAndIban,
  buildCouncilOfThreePerspectives,
  parseLegalFinePrint
} from '../executors/intelligence-shields';
import { radarMonthlyGaps, radarSubscriptionsAndAnomalies } from '../executors/financial-radar';
import { diagnosticsCollector } from '../../diagnostics';
import {
  capabilityPolicyEngine,
  frameExternalUntrustedData,
  isUntrustedExternalTool,
  turnTaintRegistry
} from '../../security-os/policy-engine';
import { resolveSafeWorkspacePath } from '../../security-os/path-guard';
import { findUserDocumentsSafe } from '../../security-os/document-finder';
import { emergencyModeManager } from '../../security-os/emergency-mode';
import { runSecurityRedTeamAudit } from '../../security-os/redteam-audit';
import { vscodeBridgeService } from '../../mcp';
import { IMAGE_GENERATION_ENABLED } from '../../../shared/plans-config';

export type ToolApprovalDecision = 'allow_once' | 'allow_session' | 'deny';

export interface IToolApprovalRequest {
  approvalId: string;
  toolName: string;
  arguments: any;
  workspacePath: string;
  requestId?: string;
  allowSession?: boolean;
  riskReason?: string;
  taintedTurn?: boolean;
}

export type ToolApprovalHandler = (req: IToolApprovalRequest) => Promise<ToolApprovalDecision>;

export interface IMobileFileUploadResult {
  fileId: string;
  fileName: string;
  mimeType: string;
  sizeBytes: number;
}

export type MobileFileUploader = (params: {
  filePath: string;
  fileName: string;
  mimeType: string;
  sizeBytes: number;
  requestId?: string;
}) => Promise<IMobileFileUploadResult>;

export class ActionToolBridge {
  private static approvalHandler: ToolApprovalHandler | null = null;
  private static mobileFileUploader: MobileFileUploader | null = null;
  private static sessionApprovedTools = new Set<string>();
  private static mainAuthorizedReadFiles = new Set<string>();

  public static setApprovalHandler(handler: ToolApprovalHandler | null): void {
    this.approvalHandler = handler;
  }

  public static setMobileFileUploader(uploader: MobileFileUploader | null): void {
    this.mobileFileUploader = uploader;
  }

  private static sessionAuthorizedWriteFolders = new Set<string>();

  public static resetSessionApprovals(): void {
    this.sessionApprovedTools.clear();
    this.sessionAuthorizedWriteFolders.clear();
  }

  public static addSessionAuthorizedWriteFolder(folderPath: string): void {
    if (typeof folderPath === 'string' && folderPath.trim()) {
      this.sessionAuthorizedWriteFolders.add(folderPath.trim());
    }
  }

  public static getSessionAuthorizedWriteFolders(): string[] {
    return Array.from(this.sessionAuthorizedWriteFolders);
  }

  private static publishCreatedFileEvent(
    requestId: string | undefined,
    kind: 'file' | 'folder' | 'excel' | 'word' | 'pdf',
    rawPath: unknown,
    extra?: { fileId?: string; mimeType?: string; sizeBytes?: number }
  ): void {
    const filePath = typeof rawPath === 'string' ? rawPath.trim() : '';
    if (!filePath) return;
    const folderPath = kind === 'folder' ? filePath : path.dirname(filePath);
    eventBus.publish('action:created-file', {
      requestId,
      kind,
      filePath,
      fileName: path.basename(filePath) || filePath,
      folderPath,
      ...(extra?.fileId ? { mobileFileId: extra.fileId } : {}),
      ...(extra?.mimeType ? { mimeType: extra.mimeType } : {}),
      ...(typeof extra?.sizeBytes === 'number' ? { sizeBytes: extra.sizeBytes } : {})
    });
  }

  public static setAuthorizedReadFiles(files: string[]): void {
    this.mainAuthorizedReadFiles.clear();
    for (const f of files || []) {
      if (typeof f === 'string' && f.trim()) {
        this.mainAuthorizedReadFiles.add(f.trim());
      }
    }
  }

  public static addAuthorizedReadFile(filePath: string): void {
    if (typeof filePath === 'string' && filePath.trim()) {
      this.mainAuthorizedReadFiles.add(filePath.trim());
    }
  }

  public static clearAuthorizedReadFiles(): void {
    this.mainAuthorizedReadFiles.clear();
  }

  public static getAuthorizedReadFiles(): string[] {
    return Array.from(this.mainAuthorizedReadFiles);
  }

  public static isSensitiveTool(toolName: string): boolean {
    const sampleEval = capabilityPolicyEngine.evaluateTool({
      toolName,
      args: {},
      workspacePath: process.cwd()
    });
    return sampleEval.requiresConfirmation || sampleEval.decision === 'confirm';
  }
  /**
   * Catálogo de herramientas operativas que Alpha puede invocar.
   * Las herramientas de Creador solo se exponen cuando CreatorAuthority verifica al propietario.
   */
  public static getToolDeclarations(options?: {
    canPublishGithub?: boolean;
    canIssueCloudTokens?: boolean;
    notionEnabled?: boolean;
    googleEnabled?: boolean;
    vscodeBridgeEnabled?: boolean;
    imageGenerationEnabled?: boolean;
    discordEnabled?: boolean;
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
        name: 'filesystem_create_folder',
        description:
          'Crea una nueva carpeta o proyecto dentro del workspace o en una carpeta personal (Escritorio, Documentos o Descargas) para organizar y guardar archivos o documentos Office después.',
        parameters: {
          type: 'OBJECT',
          properties: {
            path: {
              type: 'STRING',
              description: 'Nombre o ruta de la carpeta a crear (ej: "ProyectoFacturas" o "Clientes/Acme").'
            },
            location: {
              type: 'STRING',
              description: 'Ubicación opcional: "workspace" (por defecto), "desktop", "documents" o "downloads".'
            }
          },
          required: ['path']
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
        },
        {
          name: 'reminder_schedule_datetime',
          description:
            'Guarda un recordatorio persistente en Alpha para una fecha y hora futura concreta (incluso dentro de días o semanas). Alpha avisará con notificación y voz al llegar el momento.',
          parameters: {
            type: 'OBJECT',
            properties: {
              title: {
                type: 'STRING',
                description: 'Título de la cita o recordatorio (ej: "Dentista", "Reunión equipo").'
              },
              startAt: {
                type: 'STRING',
                description: 'Fecha y hora exacta en formato ISO (ej: "2026-12-15T17:30:00").'
              },
              notifyMinutesBefore: {
                type: 'NUMBER',
                description: 'Minutos de antelación para avisar en PC (por defecto 15).'
              },
              description: {
                type: 'STRING',
                description: 'Detalles o notas opcionales del recordatorio.'
              }
            },
            required: ['title', 'startAt']
          }
        },
        {
          name: 'reminder_list',
          description: 'Lista los recordatorios por fecha/hora programados en la agenda local de Alpha.',
          parameters: {
            type: 'OBJECT',
            properties: {
              includePast: {
                type: 'BOOLEAN',
                description: 'Incluir ya notificados/cancelados (por defecto false).'
              }
            }
          }
        },
        {
          name: 'reminder_cancel',
          description: 'Cancela un recordatorio de fecha/hora guardado en Alpha indicando su reminderId.',
          parameters: {
            type: 'OBJECT',
            properties: {
              reminderId: {
                type: 'STRING',
                description: 'ID del recordatorio devuelto por reminder_schedule_datetime o reminder_list.'
              }
            },
            required: ['reminderId']
          }
        },
        {
          name: 'office_read_document',
          description:
            'Lee e inspecciona documentos reales de oficina (.xlsx, .xlsm, .csv, .docx, .pdf) extrayendo hojas, filas, fórmulas de Excel, variables/marcadores de plantilla Word o texto de PDF.',
          parameters: {
            type: 'OBJECT',
            properties: {
              path: {
                type: 'STRING',
                description: 'Ruta relativa al workspace o ruta absoluta del documento (.xlsx, .csv, .docx, .pdf).'
              },
              sheetName: {
                type: 'STRING',
                description: 'Opcional (solo Excel): nombre concreto de la hoja a leer.'
              },
              maxRows: {
                type: 'NUMBER',
                description: 'Opcional (Excel/CSV): máximo de filas a devolver (por defecto 150).'
              }
            },
            required: ['path']
          }
        },
        {
          name: 'office_create_excel',
          description:
            'Crea o rellena un libro Excel (.xlsx) real con hojas, encabezados, filas numéricas, formatos de moneda y fórmulas reales (=SUM, =AVERAGE, =IF en inglés). Permite pasar templatePath para copiar una plantilla de empresa conservando sus estilos y diseño. Requiere confirmación del usuario.',
          parameters: {
            type: 'OBJECT',
            properties: {
              outputPath: {
                type: 'STRING',
                description: 'Ruta destino o nombre del archivo .xlsx (ej: "Informes/Cuentas_Diciembre.xlsx").'
              },
              projectFolder: {
                type: 'STRING',
                description: 'Opcional: carpeta/proyecto donde guardar el archivo si outputPath es solo el nombre.'
              },
              templatePath: {
                type: 'STRING',
                description: 'Opcional: ruta de un archivo .xlsx existente para usar como plantilla base sin perder formato.'
              },
              companyInfo: {
                type: 'OBJECT',
                description: 'Opcional: datos ficticios/corporativos y logotipo automático en cabecera.',
                properties: {
                  name: { type: 'STRING', description: 'Nombre de la empresa.' },
                  cif: { type: 'STRING', description: 'CIF o NIF ficticio/real.' },
                  address: { type: 'STRING', description: 'Dirección física.' },
                  phone: { type: 'STRING', description: 'Teléfono de contacto.' },
                  email: { type: 'STRING', description: 'Email de contacto.' },
                  website: { type: 'STRING', description: 'Sitio web opcional.' },
                  includeLogo: { type: 'BOOLEAN', description: 'Incrustar logotipo PNG corporativo en la cabecera.' },
                  logoPath: { type: 'STRING', description: 'Ruta opcional a PNG/JPG existente para el logo.' }
                }
              },
              sheets: {
                type: 'ARRAY',
                description: 'Lista de hojas a crear o rellenar en el Excel.',
                items: {
                  type: 'OBJECT',
                  properties: {
                    name: { type: 'STRING', description: 'Nombre de la hoja (máx 31 caracteres).' },
                    title: { type: 'STRING', description: 'Título superior opcional.' },
                    headers: {
                      type: 'ARRAY',
                      description: 'Encabezados de columna.',
                      items: { type: 'STRING' }
                    },
                    rows: {
                      type: 'ARRAY',
                      description:
                        'Filas de datos. Pasa SIEMPRE cada fila como objeto { cells: [...] } con celdas limpias en el orden exacto de columns (A=1, B=2, C=3, D=4, E=5). Usa "{ROW}" en fórmulas (ej: "=C{ROW}*D{ROW}") y comprueba sumar la columna correcta (ej: "=SUM(E8:E12)").',
                      items: {
                        type: 'OBJECT',
                        properties: {
                          cells: {
                            type: 'ARRAY',
                            description: 'Celdas de esta fila (ej: ["FAC-001", "Neumático 225/45", "4", "85.50", "=C{ROW}*D{ROW}"]).',
                            items: { type: 'STRING' }
                          }
                        },
                        required: ['cells']
                      }
                    },
                    startRow: { type: 'NUMBER', description: 'Opcional: fila inicial 1-based al rellenar una plantilla.' },
                    currencyColumns: {
                      type: 'ARRAY',
                      description: 'Opcional: números de columna 1-based con formato moneda.',
                      items: { type: 'NUMBER' }
                    },
                    currencyFormat: { type: 'STRING', description: 'Opcional: formato Excel, ej. "#,##0.00 €".' },
                    summaryRowLabel: {
                      type: 'STRING',
                      description: 'Opcional: texto de fila resumen automática al final (ej. "TOTAL") con fórmulas SUM.'
                    },
                    cellUpdatesList: {
                      type: 'ARRAY',
                      description: 'Opcional: celdas concretas a actualizar (ideal para plantillas), ej. [{ cell: "D12", value: "=SUM(D2:D11)" }].',
                      items: {
                        type: 'OBJECT',
                        properties: {
                          cell: { type: 'STRING', description: 'Referencia de celda (ej. "B4").' },
                          value: { type: 'STRING', description: 'Valor o fórmula (ej. "=B2+B3").' }
                        },
                        required: ['cell', 'value']
                      }
                    }
                  },
                  required: ['name']
                }
              }
            },
            required: ['outputPath', 'sheets']
          }
        },
        {
          name: 'office_edit_excel_cells',
          description:
            'Edita celdas o fórmulas concretas (=SUM, =AVERAGE, importes o textos) dentro de un archivo Excel (.xlsx) existente sin reconstruir ni perder el diseño del libro. Requiere confirmación del usuario.',
          parameters: {
            type: 'OBJECT',
            properties: {
              path: { type: 'STRING', description: 'Ruta del archivo .xlsx a modificar.' },
              sheetName: { type: 'STRING', description: 'Opcional: nombre de la hoja (por defecto la primera).' },
              updates: {
                type: 'ARRAY',
                description: 'Lista de cambios de celdas [{ cell: "D5", value: "450" }, { cell: "E12", value: "=SUM(E5:E11)" }].',
                items: {
                  type: 'OBJECT',
                  properties: {
                    cell: { type: 'STRING', description: 'Referencia de celda (ej: "C8").' },
                    value: { type: 'STRING', description: 'Nuevo valor numérico, texto o fórmula (=...).' },
                    numFmt: { type: 'STRING', description: 'Opcional: formato Excel (ej: "#,##0.00 €").' }
                  },
                  required: ['cell', 'value']
                }
              }
            },
            required: ['path', 'updates']
          }
        },
        {
          name: 'office_create_word',
          description:
            'Crea o rellena un documento Microsoft Word (.docx) profesional con secciones, listas y tablas, o rellena una plantilla .docx existente con {{variables}} manteniendo diseño y encabezados. Requiere confirmación del usuario.',
          parameters: {
            type: 'OBJECT',
            properties: {
              outputPath: { type: 'STRING', description: 'Ruta destino o nombre del archivo .docx.' },
              projectFolder: {
                type: 'STRING',
                description: 'Opcional: carpeta/proyecto donde guardar el documento si outputPath es solo el nombre.'
              },
              templatePath: {
                type: 'STRING',
                description: 'Opcional: ruta a un .docx plantilla con marcadores {var} o {{var}}.'
              },
              templateVariables: {
                type: 'ARRAY',
                description: 'Pares clave/valor cuando se usa templatePath.',
                items: {
                  type: 'OBJECT',
                  properties: {
                    key: { type: 'STRING' },
                    value: { type: 'STRING' }
                  },
                  required: ['key', 'value']
                }
              },
              title: { type: 'STRING', description: 'Título del documento Word.' },
              subtitle: { type: 'STRING', description: 'Subtítulo o fecha opcional.' },
              footerText: { type: 'STRING', description: 'Pie de documento opcional.' },
              companyInfo: {
                type: 'OBJECT',
                description: 'Opcional: logotipo y datos de empresa/contacto en cabecera.',
                properties: {
                  name: { type: 'STRING' },
                  cif: { type: 'STRING' },
                  address: { type: 'STRING' },
                  phone: { type: 'STRING' },
                  email: { type: 'STRING' },
                  website: { type: 'STRING' },
                  includeLogo: { type: 'BOOLEAN' },
                  logoPath: { type: 'STRING' }
                }
              },
              sections: {
                type: 'ARRAY',
                description: 'Secciones de contenido estructurado.',
                items: {
                  type: 'OBJECT',
                  properties: {
                    heading: { type: 'STRING' },
                    paragraphs: { type: 'ARRAY', items: { type: 'STRING' } },
                    bullets: { type: 'ARRAY', items: { type: 'STRING' } },
                    table: {
                      type: 'OBJECT',
                      properties: {
                        headers: { type: 'ARRAY', items: { type: 'STRING' } },
                        rows: {
                          type: 'ARRAY',
                          items: {
                            type: 'OBJECT',
                            properties: {
                              cells: { type: 'ARRAY', items: { type: 'STRING' } }
                            },
                            required: ['cells']
                          }
                        }
                      },
                      required: ['headers', 'rows']
                    }
                  }
                }
              }
            },
            required: ['outputPath']
          }
        },
        {
          name: 'office_create_pdf',
          description:
            'Genera un documento PDF (.pdf). Para clonar el diseño exacto de otro PDF (con su logo, colores, cajas, tablas y espaciado), pasa el documento HTML+CSS completo en "html" junto con "assetPaths" (opcionalmente "saveTemplateName" para reutilizarlo) o usa "templateName"/"templatePath" + "templateVariables"/"lineItems". Para informes simples sin plantilla usa "title" y "sections".',
          parameters: {
            type: 'OBJECT',
            properties: {
              outputPath: { type: 'STRING', description: 'Ruta destino o nombre del archivo .pdf.' },
              projectFolder: {
                type: 'STRING',
                description: 'Opcional: carpeta/proyecto donde guardar el PDF si outputPath es solo el nombre.'
              },
              html: {
                type: 'STRING',
                description:
                  'Modo clonado fiel / diseño libre: documento HTML+CSS completo para renderizar a PDF vectorial exacto. Usa <img src="<relativePath>" /> para logos extraídos y pásalos en assetPaths.'
              },
              pageSize: {
                type: 'STRING',
                description: 'Opcional en modo HTML/plantilla: "A4" (por defecto), "Letter" o "Custom".'
              },
              pageWidthPt: {
                type: 'NUMBER',
                description: 'Opcional: ancho exacto en puntos tipográficos (pt) del PDF original (ej. 595.28).'
              },
              pageHeightPt: {
                type: 'NUMBER',
                description: 'Opcional: alto exacto en puntos tipográficos (pt) del PDF original (ej. 841.89).'
              },
              landscape: {
                type: 'BOOLEAN',
                description: 'Opcional en modo HTML/plantilla: true para horizontal.'
              },
              assetPaths: {
                type: 'ARRAY',
                description: 'Lista de rutas de imágenes/logos autorizados a incrustar en el HTML.',
                items: { type: 'STRING' }
              },
              templateName: {
                type: 'STRING',
                description: 'Opcional: nombre de una plantilla PDF guardada previamente con saveTemplateName.'
              },
              templatePath: {
                type: 'STRING',
                description: 'Opcional: ruta de una plantilla .html o .json en el workspace.'
              },
              templateVariables: {
                type: 'ARRAY',
                description: 'Opcional: pares clave/valor para rellenar {{variables}} en la plantilla HTML.',
                items: {
                  type: 'OBJECT',
                  properties: {
                    key: { type: 'STRING' },
                    value: { type: 'STRING' }
                  },
                  required: ['key', 'value']
                }
              },
              lineItems: {
                type: 'ARRAY',
                description: 'Opcional: filas repetibles para rellenar bloques {{#items}}...{{/items}} en una plantilla.',
                items: {
                  type: 'OBJECT',
                  properties: {
                    fields: {
                      type: 'ARRAY',
                      items: {
                        type: 'OBJECT',
                        properties: {
                          key: { type: 'STRING' },
                          value: { type: 'STRING' }
                        },
                        required: ['key', 'value']
                      }
                    }
                  },
                  required: ['fields']
                }
              },
              saveTemplateName: {
                type: 'STRING',
                description: 'Opcional: guarda este diseño HTML como plantilla reutilizable con este nombre (ej: "presupuesto_taller").'
              },
              templateDescription: {
                type: 'STRING',
                description: 'Opcional: descripción breve si se usa saveTemplateName.'
              },
              title: { type: 'STRING', description: 'Título del documento PDF (obligatorio solo en modo clásico con sections).' },
              subtitle: { type: 'STRING', description: 'Subtítulo opcional en la cabecera.' },
              footerText: { type: 'STRING', description: 'Texto opcional al pie de cada página.' },
              companyInfo: {
                type: 'OBJECT',
                description: 'Opcional: logotipo y datos de empresa/contacto en cabecera.',
                properties: {
                  name: { type: 'STRING' },
                  cif: { type: 'STRING' },
                  address: { type: 'STRING' },
                  phone: { type: 'STRING' },
                  email: { type: 'STRING' },
                  website: { type: 'STRING' },
                  includeLogo: { type: 'BOOLEAN' },
                  logoPath: { type: 'STRING' }
                }
              },
              sections: {
                type: 'ARRAY',
                description: 'Secciones de texto, viñetas y tablas del PDF (solo modo clásico sin html/template).',
                items: {
                  type: 'OBJECT',
                  properties: {
                    heading: { type: 'STRING' },
                    paragraphs: { type: 'ARRAY', items: { type: 'STRING' } },
                    bullets: { type: 'ARRAY', items: { type: 'STRING' } },
                    table: {
                      type: 'OBJECT',
                      properties: {
                        headers: { type: 'ARRAY', items: { type: 'STRING' } },
                        rows: {
                          type: 'ARRAY',
                          items: {
                            type: 'OBJECT',
                            properties: {
                              cells: { type: 'ARRAY', items: { type: 'STRING' } }
                            },
                            required: ['cells']
                          }
                        }
                      },
                      required: ['headers', 'rows']
                    }
                  }
                }
              }
            },
            required: ['outputPath']
          }
        },
        {
          name: 'office_inspect_pdf_design',
          description:
            'Inspecciona visual y geométricamente un PDF existente para clonar su diseño al 99.9%: obtiene imagen visual, fuentes reales, cajas/líneas con #hex, columnas de tabla, logos limpios con placementPt exacto y capa cleanBackgroundAsset (fondo sin texto).',
          parameters: {
            type: 'OBJECT',
            properties: {
              path: {
                type: 'STRING',
                description: 'Ruta del archivo .pdf cuyo diseño/logo quieres inspeccionar y clonar.'
              },
              page: {
                type: 'NUMBER',
                description: 'Número de página 1-based a analizar (por defecto 1).'
              },
              pages: {
                type: 'ARRAY',
                description: 'Opcional: lista de páginas a inspeccionar a la vez en documentos multipágina (ej: [1, 2], máx. 4).',
                items: { type: 'NUMBER' }
              },
              saveAssets: {
                type: 'BOOLEAN',
                description: 'Extraer y guardar los logos/imágenes embebidas y fondo limpio en el workspace (por defecto true).'
              }
            },
            required: ['path']
          }
        },
        {
          name: 'office_preview_pdf_draft',
          description:
            'Audita un borrador HTML de clonación PDF ANTES de guardar el PDF definitivo: lo renderiza internamente, comprueba si coincide el número de páginas, mide la similitud visual por bandas frente a sourcePdfPath y te devuelve una imagen comparativa Lado-a-Lado (Original | Clon | Rojo donde haya diferencias) para corregir cualquier desajuste.',
          parameters: {
            type: 'OBJECT',
            properties: {
              sourcePdfPath: {
                type: 'STRING',
                description: 'Ruta del PDF original para comparar lado a lado y medir paginación y diferencias.'
              },
              html: {
                type: 'STRING',
                description: 'Documento HTML+CSS completo del borrador a verificar.'
              },
              assetPaths: {
                type: 'ARRAY',
                description: 'Rutas de activos/logos/cleanBackground utilizados en html.',
                items: { type: 'STRING' }
              },
              templateName: { type: 'STRING', description: 'Opcional: plantilla guardada a previsualizar.' },
              templatePath: { type: 'STRING', description: 'Opcional: ruta de plantilla a previsualizar.' },
              templateVariables: {
                type: 'ARRAY',
                items: {
                  type: 'OBJECT',
                  properties: { key: { type: 'STRING' }, value: { type: 'STRING' } },
                  required: ['key', 'value']
                }
              },
              lineItems: {
                type: 'ARRAY',
                items: {
                  type: 'OBJECT',
                  properties: {
                    fields: {
                      type: 'ARRAY',
                      items: {
                        type: 'OBJECT',
                        properties: { key: { type: 'STRING' }, value: { type: 'STRING' } },
                        required: ['key', 'value']
                      }
                    }
                  },
                  required: ['fields']
                }
              },
              page: { type: 'NUMBER', description: 'Página 1-based a comparar (por defecto 1).' },
              pageSize: { type: 'STRING', description: '"A4", "Letter" o "Custom".' },
              pageWidthPt: { type: 'NUMBER', description: 'Ancho exacto en pt del PDF original.' },
              pageHeightPt: { type: 'NUMBER', description: 'Alto exacto en pt del PDF original.' },
              landscape: { type: 'BOOLEAN', description: 'true si el documento es horizontal.' }
            }
          }
        },
        {
          name: 'office_list_pdf_templates',
          description: 'Lista las plantillas PDF clonadas/guardadas disponibles para reutilizar en el workspace.',
          parameters: {
            type: 'OBJECT',
            properties: {}
          }
        },
        {
          name: 'diagnostics_get_recent',
          description:
            'Consulta la Caja Negra local de Alpha para diagnosticar errores recientes (herramientas, conectores Google/Notion, voz, IA o Electron) con sus trazas sanitizadas.',
          parameters: {
            type: 'OBJECT',
            properties: {
              limit: { type: 'NUMBER', description: 'Cantidad máxima de registros a mostrar (por defecto 20).' },
              severity: { type: 'STRING', description: 'Filtro opcional: "warn", "error" o "fatal".' }
            }
          }
        },
        {
          name: 'document_find_user_file',
          description:
            'Busca documentos humanos por nombre aproximado (.pdf, .docx, .xlsx, .csv, .txt, .md, imágenes) en el workspace y en Documentos/Escritorio/Descargas sin leer su contenido ni pedirle rutas al usuario.',
          parameters: {
            type: 'OBJECT',
            properties: {
              query: {
                type: 'STRING',
                description: 'Nombre o palabras clave del archivo (ej: "factura neumaticos", "ventas").'
              },
              maxResults: {
                type: 'NUMBER',
                description: 'Máximo de resultados (por defecto 6).'
              }
            },
            required: ['query']
          }
        }
    ];

    const allowImageGen = options?.imageGenerationEnabled ?? IMAGE_GENERATION_ENABLED;
    if (allowImageGen) {
      baseTools.push({
        name: 'media_create_image',
        description:
          'Genera una imagen con IA (logo, ilustración, diagrama, cartel, portada) y la guarda en el espacio autorizado, devolviéndola también para mostrarla en el chat. Sujeto al cupo del plan activo del usuario.',
        parameters: {
          type: 'OBJECT',
          properties: {
            prompt: {
              type: 'STRING',
              description: 'Descripción detallada en lenguaje natural de la imagen a crear.'
            },
            outputPath: {
              type: 'STRING',
              description: 'Ruta relativa o nombre de archivo destino (ej: "logo_empresa.png").'
            },
            aspectRatio: {
              type: 'STRING',
              description: 'Opcional: relación de aspecto ("1:1", "16:9", "9:16", "4:3", "3:4").'
            }
          },
          required: ['prompt', 'outputPath']
        }
      });
    }

    const isNotionEnabled =
      options?.notionEnabled !== undefined
        ? Boolean(options.notionEnabled)
        : Boolean(NotionExecutor.resolveConfiguredToken());

    if (isNotionEnabled) {
      baseTools.push(
        {
          name: 'notion_search',
          description:
            'Busca páginas y bases de datos en el espacio de trabajo de Notion conectado por el usuario (útil para encontrar IDs y esquemas de columnas antes de leer o crear elementos).',
          parameters: {
            type: 'OBJECT',
            properties: {
              query: {
                type: 'STRING',
                description: 'Texto o título aproximado a buscar en Notion (déjalo vacío para listar elementos recientes).'
              },
              filter: {
                type: 'STRING',
                description: 'Opcional: "page" para solo páginas o "database" para solo bases de datos/tableros.'
              },
              limit: {
                type: 'NUMBER',
                description: 'Máximo de resultados a devolver (por defecto 12).'
              }
            }
          }
        },
        {
          name: 'notion_read_page',
          description:
            'Lee las propiedades y el contenido en texto de una página concreta de Notion a partir de su pageId o URL.',
          parameters: {
            type: 'OBJECT',
            properties: {
              pageId: {
                type: 'STRING',
                description: 'ID o URL de la página de Notion.'
              }
            },
            required: ['pageId']
          }
        },
        {
          name: 'notion_query_database',
          description:
            'Consulta filas/tareas/eventos dentro de una base de datos o tablero de Notion, devolviendo además sus columnas y opciones disponibles.',
          parameters: {
            type: 'OBJECT',
            properties: {
              databaseId: {
                type: 'STRING',
                description: 'ID o URL de la base de datos de Notion.'
              },
              limit: {
                type: 'NUMBER',
                description: 'Máximo de elementos a leer (por defecto 20).'
              }
            },
            required: ['databaseId']
          }
        },
        {
          name: 'notion_create_item',
          description:
            'Crea una nueva entrada/tarea/reunión en una base de datos de Notion o una subpágina dentro de una página de Notion (requiere confirmación previa del usuario).',
          parameters: {
            type: 'OBJECT',
            properties: {
              parentId: {
                type: 'STRING',
                description: 'ID o URL de la base de datos o página padre en Notion (obtenido con notion_search).'
              },
              parentType: {
                type: 'STRING',
                description: 'Opcional: "database" o "page".'
              },
              title: {
                type: 'STRING',
                description: 'Título de la tarea, nota o reunión.'
              },
              content: {
                type: 'STRING',
                description: 'Cuerpo o descripción en texto/markdown sencillo que se añadirá dentro de la página.'
              },
              date: {
                type: 'STRING',
                description: 'Fecha ISO opcional si el tablero tiene columna de fecha (ej: "2026-12-15" o "2026-12-15T17:00:00").'
              },
              status: {
                type: 'STRING',
                description: 'Estado o etiqueta select opcional coincidente con el esquema del tablero.'
              },
              completed: {
                type: 'BOOLEAN',
                description: 'Valor checkbox opcional si la base de datos tiene casilla de completado.'
              }
            },
            required: ['parentId', 'title']
          }
        },
        {
          name: 'notion_update_page',
          description:
            'Actualiza propiedades (estado, fecha, checkbox, título) y/o añade bloques de texto al final de una página existente de Notion (requiere confirmación previa).',
          parameters: {
            type: 'OBJECT',
            properties: {
              pageId: {
                type: 'STRING',
                description: 'ID o URL de la página de Notion a actualizar.'
              },
              title: {
                type: 'STRING',
                description: 'Nuevo título opcional.'
              },
              date: {
                type: 'STRING',
                description: 'Nueva fecha ISO opcional.'
              },
              status: {
                type: 'STRING',
                description: 'Nuevo estado/select opcional.'
              },
              completed: {
                type: 'BOOLEAN',
                description: 'Marcar o desmarcar checkbox opcional.'
              },
              appendContent: {
                type: 'STRING',
                description: 'Texto o lista markdown para añadir al final del contenido de la página.'
              }
            },
            required: ['pageId']
          }
        }
      );
    }

    const isGoogleEnabled =
      options?.googleEnabled !== undefined
        ? Boolean(options.googleEnabled)
        : GoogleOAuthService.isConnected();

    if (isGoogleEnabled) {
      baseTools.push(
        {
          name: 'google_calendar_list_events',
          description:
            'Consulta eventos y citas reales del Google Calendar principal del usuario en un rango de fechas.',
          parameters: {
            type: 'OBJECT',
            properties: {
              timeMin: {
                type: 'STRING',
                description: 'Inicio del rango en formato ISO (opcional, por defecto ahora).'
              },
              timeMax: {
                type: 'STRING',
                description: 'Fin del rango en formato ISO (opcional, por defecto +7 días).'
              },
              query: {
                type: 'STRING',
                description: 'Filtro opcional de búsqueda por texto.'
              },
              limit: {
                type: 'NUMBER',
                description: 'Máximo de eventos a devolver (por defecto 15).'
              }
            }
          }
        },
        {
          name: 'google_calendar_create_event',
          description:
            'Crea un evento, reunión o cita real en Google Calendar con recordatorios para móvil y escritorio (requiere confirmación previa).',
          parameters: {
            type: 'OBJECT',
            properties: {
              summary: {
                type: 'STRING',
                description: 'Título de la cita o reunión (ej: "Dentista", "Reunión proyecto").'
              },
              start: {
                type: 'STRING',
                description: 'Fecha y hora de inicio en formato ISO (ej: "2026-12-15T17:30:00" o "2026-12-15" si es día completo).'
              },
              end: {
                type: 'STRING',
                description: 'Fin opcional en ISO. Si se omite en cita con hora, dura 60 minutos.'
              },
              durationMinutes: {
                type: 'NUMBER',
                description: 'Duración en minutos si no se pasa end (por defecto 60).'
              },
              location: {
                type: 'STRING',
                description: 'Ubicación o enlace de videollamada opcional.'
              },
              description: {
                type: 'STRING',
                description: 'Notas adicionales del evento.'
              },
              reminderMinutes: {
                type: 'NUMBER',
                description: 'Minutos antes para el aviso en Google Calendar (por defecto 30).'
              }
            },
            required: ['summary', 'start']
          }
        },
        {
          name: 'google_calendar_update_event',
          description: 'Modifica fecha, título o detalles de un evento existente en Google Calendar (requiere confirmación).',
          parameters: {
            type: 'OBJECT',
            properties: {
              eventId: {
                type: 'STRING',
                description: 'ID del evento devuelto por google_calendar_list_events.'
              },
              summary: { type: 'STRING', description: 'Nuevo título opcional.' },
              start: { type: 'STRING', description: 'Nueva fecha/hora de inicio ISO opcional.' },
              end: { type: 'STRING', description: 'Nueva fecha/hora fin ISO opcional.' },
              durationMinutes: { type: 'NUMBER', description: 'Nueva duración en minutos.' },
              location: { type: 'STRING', description: 'Nueva ubicación.' },
              description: { type: 'STRING', description: 'Nueva descripción.' }
            },
            required: ['eventId']
          }
        },
        {
          name: 'google_calendar_delete_event',
          description: 'Elimina o cancela un evento de Google Calendar indicando su eventId (requiere confirmación).',
          parameters: {
            type: 'OBJECT',
            properties: {
              eventId: {
                type: 'STRING',
                description: 'ID del evento en Google Calendar.'
              }
            },
            required: ['eventId']
          }
        },
        {
          name: 'google_gmail_search',
          description:
            'Busca correos en Gmail usando consultas estándar (ej: "is:unread", "from:carlos", "reunión").',
          parameters: {
            type: 'OBJECT',
            properties: {
              query: {
                type: 'STRING',
                description: 'Filtro Gmail (opcional; vacío devuelve los más recientes).'
              },
              limit: {
                type: 'NUMBER',
                description: 'Máximo de correos a listar (por defecto 8, máx 12).'
              }
            }
          }
        },
        {
          name: 'google_gmail_read',
          description: 'Lee el contenido completo, asunto, remitente y adjuntos de un correo concreto en Gmail.',
          parameters: {
            type: 'OBJECT',
            properties: {
              messageId: {
                type: 'STRING',
                description: 'ID del correo devuelto por google_gmail_search.'
              }
            },
            required: ['messageId']
          }
        },
        {
          name: 'google_gmail_create_draft',
          description: 'Crea un borrador en Gmail para que el usuario lo revise o envíe cuando quiera.',
          parameters: {
            type: 'OBJECT',
            properties: {
              to: { type: 'STRING', description: 'Correo destinatario.' },
              subject: { type: 'STRING', description: 'Asunto del correo.' },
              body: { type: 'STRING', description: 'Cuerpo en texto del correo.' },
              cc: { type: 'STRING', description: 'Copia opcional.' },
              threadId: { type: 'STRING', description: 'ThreadId si es respuesta a un hilo.' }
            },
            required: ['to', 'subject', 'body']
          }
        },
        {
          name: 'google_gmail_send',
          description:
            'Envía un correo electrónico real desde el Gmail del usuario. SIEMPRE requiere confirmación explícita en el modal de aprobación.',
          parameters: {
            type: 'OBJECT',
            properties: {
              to: { type: 'STRING', description: 'Correo destinatario.' },
              subject: { type: 'STRING', description: 'Asunto del correo.' },
              body: { type: 'STRING', description: 'Cuerpo exacto del correo.' },
              cc: { type: 'STRING', description: 'Copia opcional.' },
              threadId: { type: 'STRING', description: 'ThreadId opcional.' }
            },
            required: ['to', 'subject', 'body']
          }
        }
      );
    }

    baseTools.push(
      {
        name: 'meeting_minutes',
        description:
          'Modo Reuniones: analiza notas o transcripción de una reunión para extraer resumen ejecutivo, acuerdos, responsables y plazos, y exporta un acta real en Word (.docx) o PDF (.pdf) en el workspace (y opcionalmente Notion o Calendar).',
        parameters: {
          type: 'OBJECT',
          properties: {
            operation: {
              type: 'STRING',
              description: '"analyze_and_export" (defecto), "analyze" o "list".'
            },
            title: { type: 'STRING', description: 'Título de la reunión.' },
            transcript: { type: 'STRING', description: 'Notas o transcripción completa de la reunión.' },
            format: { type: 'STRING', description: '"word" (defecto) o "pdf".' },
            outputPath: { type: 'STRING', description: 'Nombre o ruta opcional del archivo de acta.' },
            exportToNotion: { type: 'BOOLEAN', description: 'Publicar también en Notion si está conectado.' },
            scheduleCalendar: { type: 'BOOLEAN', description: 'Agendar citas y tareas con fecha.' }
          }
        }
      },
      {
        name: 'routine_briefing',
        description:
          'Rutinas y Briefing Diario: genera al instante el resumen matutino/del día (agenda Google Calendar, correos urgentes Gmail, Notion y recordatorios locales) o configura la hora automática del briefing diario.',
        parameters: {
          type: 'OBJECT',
          properties: {
            operation: {
              type: 'STRING',
              description: '"run_now" (generar briefing hoy), "list" (ver rutinas) o "configure" (activar/ajustar hora).'
            },
            enabled: { type: 'BOOLEAN', description: 'Activar o pausar rutina diaria automática.' },
            timeHHmm: { type: 'STRING', description: 'Hora local diaria formato 24h (ej: "08:30").' },
            speakAloud: { type: 'BOOLEAN', description: 'Leer el briefing en voz alta al generarlo.' },
            includeCalendar: { type: 'BOOLEAN' },
            includeGmail: { type: 'BOOLEAN' },
            includeNotion: { type: 'BOOLEAN' },
            includeReminders: { type: 'BOOLEAN' }
          },
          required: ['operation']
        }
      },
      {
        name: 'send_file_to_mobile',
        description:
          'Envía un documento real del PC (PDF, Word, Excel, CSV, texto, imagen, hasta 20 MB) al móvil Android vinculado para que el usuario pueda abrirlo o compartirlo al instante. Si el archivo es personal fuera del workspace, pedirá confirmación.',
        parameters: {
          type: 'OBJECT',
          properties: {
            path: {
              type: 'STRING',
              description: 'Ruta exacta del documento en el PC.'
            }
          },
          required: ['path']
        }
      },
      {
        name: 'chain_plan_execute',
        description:
          'Cadena en 1 Frase (Confirmación Única): encadena de 2 a 8 herramientas seguidas (ej: leer documento -> apuntar en Excel -> enviar resumen por WhatsApp o Gmail) pidiendo UNA única confirmación humana global para todo el plan.',
        parameters: {
          type: 'OBJECT',
          properties: {
            planTitle: { type: 'STRING', description: 'Resumen claro en 1 frase del objetivo de la cadena.' },
            steps: {
              type: 'ARRAY',
              description: 'Lista ordenada de pasos { label, toolName, arguments }.',
              items: {
                type: 'OBJECT',
                properties: {
                  label: { type: 'STRING', description: 'Descripción corta del paso.' },
                  toolName: { type: 'STRING', description: 'Nombre exacto de la herramienta Alpha.' },
                  arguments: { type: 'OBJECT', description: 'Parámetros exactos para esa herramienta.' }
                },
                required: ['toolName', 'arguments']
              }
            }
          },
          required: ['planTitle', 'steps']
        }
      },
      {
        name: 'whatsapp_send_message',
        description:
          'Envía un mensaje o documento PDF real mediante WhatsApp Business Cloud API (si está configurada en el PC). Si usas el móvil Android personal sin Cloud API, la app móvil también ofrece el botón de envío automático por WhatsApp.',
        parameters: {
          type: 'OBJECT',
          properties: {
            to: { type: 'STRING', description: 'Teléfono internacional con código de país (ej: "+34600112233").' },
            message: { type: 'STRING', description: 'Texto del mensaje o pie de foto/documento.' },
            documentPath: { type: 'STRING', description: 'Opcional: ruta a un archivo PDF/Office/imagen del workspace para enviar como adjunto.' },
            caption: { type: 'STRING', description: 'Opcional: texto que acompaña al documento adjunto.' }
          },
          required: ['to']
        }
      },
      {
        name: 'office_append_expense_row',
        description:
          'Añade una fila de ticket o factura a un libro Excel de gastos (creándolo si no existe) con fórmulas reales de Base, IVA (%) y fila TOTAL automática + respaldo Time Machine.',
        parameters: {
          type: 'OBJECT',
          properties: {
            outputPath: { type: 'STRING', description: 'Ruta del Excel de gastos (por defecto "Gastos_Alpha.xlsx").' },
            projectFolder: { type: 'STRING' },
            sheetName: { type: 'STRING', description: 'Nombre de hoja (por defecto "Gastos").' },
            date: { type: 'STRING', description: 'Fecha YYYY-MM-DD.' },
            vendor: { type: 'STRING', description: 'Proveedor o comercio.' },
            concept: { type: 'STRING', description: 'Concepto del gasto.' },
            category: { type: 'STRING', description: 'Categoría contable.' },
            baseAmount: { type: 'NUMBER', description: 'Importe base sin IVA.' },
            totalAmount: { type: 'NUMBER', description: 'Importe total con IVA (si no se pasó baseAmount).' },
            ivaPercent: { type: 'NUMBER', description: 'Porcentaje IVA (por defecto 21).' }
          },
          required: ['vendor', 'concept']
        }
      },
      {
        name: 'office_create_photo_dossier_pdf',
        description:
          'Genera un dossier / parte técnico en PDF corporativo limpio a partir de notas de campo y fotografías adjuntas (del móvil o PC).',
        parameters: {
          type: 'OBJECT',
          properties: {
            outputPath: { type: 'STRING', description: 'Ruta del PDF de salida.' },
            projectFolder: { type: 'STRING' },
            title: { type: 'STRING' },
            subtitle: { type: 'STRING' },
            clientOrSite: { type: 'STRING' },
            summary: { type: 'STRING', description: 'Resumen técnico o dictado de voz.' },
            imagePaths: { type: 'ARRAY', items: { type: 'STRING' } },
            captions: { type: 'ARRAY', items: { type: 'STRING' } }
          },
          required: ['outputPath', 'title']
        }
      },
      {
        name: 'office_time_machine_list',
        description: 'Lista los últimos puntos de restauración guardados antes de editar archivos o documentos Office.',
        parameters: {
          type: 'OBJECT',
          properties: {
            targetPath: { type: 'STRING', description: 'Opcional: filtrar por un archivo concreto.' },
            limit: { type: 'NUMBER' }
          }
        }
      },
      {
        name: 'office_time_machine_diff',
        description: 'Muestra las diferencias exactas (celdas Excel o líneas de texto) entre un punto de restauración y el archivo actual.',
        parameters: {
          type: 'OBJECT',
          properties: {
            snapshotId: { type: 'STRING', description: 'ID del snapshot devuelto por office_time_machine_list o una escritura previa.' }
          },
          required: ['snapshotId']
        }
      },
      {
        name: 'office_time_machine_undo',
        description: 'Restaura en 1 paso un archivo Excel, Word, PDF o texto exactamente a su estado anterior al cambio de Alpha.',
        parameters: {
          type: 'OBJECT',
          properties: {
            snapshotId: { type: 'STRING', description: 'ID exacto del snapshot a restaurar.' }
          },
          required: ['snapshotId']
        }
      },
      {
        name: 'academy_manage_rules',
        description:
          'Alpha Academy: lista reglas/cursos, sugiere una regla nueva en la bandeja pendiente ("suggest"), evalúa roleplay ("roleplay_eval"), o aprueba/importa reglas tras confirmación humana.',
        parameters: {
          type: 'OBJECT',
          properties: {
            operation: {
              type: 'STRING',
              description: '"list", "suggest", "approve", "reject", "import_text", "roleplay_eval".'
            },
            ruleId: { type: 'STRING' },
            courseId: { type: 'STRING' },
            courseTitle: { type: 'STRING' },
            title: { type: 'STRING' },
            content: { type: 'STRING' },
            rawText: { type: 'STRING' },
            scenario: { type: 'STRING' },
            responseDraft: { type: 'STRING' },
            statusFilter: { type: 'STRING', description: '"all", "pending", "approved", "rejected".' }
          },
          required: ['operation']
        }
      },
      {
        name: 'audit_contract_diff',
        description:
          'Inspector de Contratos y Cambios Silenciosos: compara dos borradores o versiones e identifica subidas de precio, porcentajes, fechas y cláusulas de riesgo añadidas.',
        parameters: {
          type: 'OBJECT',
          properties: {
            textA: { type: 'STRING', description: 'Texto original / borrador anterior (opcional si se pasa pathA).' },
            textB: { type: 'STRING', description: 'Texto nuevo / borrador recibido (opcional si se pasa pathB).' },
            pathA: { type: 'STRING', description: 'Opcional: ruta a archivo TXT/MD/CSV anterior.' },
            pathB: { type: 'STRING', description: 'Opcional: ruta a archivo TXT/MD/CSV nuevo.' },
            labelA: { type: 'STRING' },
            labelB: { type: 'STRING' }
          }
        }
      },
      {
        name: 'cross_check_project_contradictions',
        description:
          'Verificador de Contradicciones: cruza precios, IBANs, fechas y reglas de Academy entre los archivos del workspace y notas del turno para detectar incoherencias.',
        parameters: {
          type: 'OBJECT',
          properties: {
            topic: { type: 'STRING', description: 'Cliente, proyecto o tema a auditar.' },
            extraNotes: { type: 'STRING', description: 'Notas o cifras adicionales mencionadas en el chat/llamada.' }
          },
          required: ['topic']
        }
      },
      {
        name: 'verify_iban_and_phishing',
        description:
          'Escudo Anti-Phishing y Fraude Bancario: valida matemáticamente códigos IBAN (MOD-97), detecta cambios de cuenta respecto al historial del workspace y analiza enlaces/urgencias sospechosas.',
        parameters: {
          type: 'OBJECT',
          properties: {
            text: { type: 'STRING', description: 'Cuerpo del email, factura o mensaje recibido.' },
            senderEmail: { type: 'STRING', description: 'Correo del remitente.' },
            claimedName: { type: 'STRING', description: 'Nombre de empresa/proveedor que firma.' }
          },
          required: ['text']
        }
      },
      {
        name: 'council_three_perspectives',
        description:
          'Consejo de 3 Mentes (CFO Financiero · Abogado Riesgos · Estratega Comercial): estructura cualquier dilema importante calculando payback y checklists por perfil.',
        parameters: {
          type: 'OBJECT',
          properties: {
            dilemma: { type: 'STRING' },
            budgetOrAmountEuros: { type: 'NUMBER' },
            monthlyImpactEuros: { type: 'NUMBER' }
          },
          required: ['dilemma']
        }
      },
      {
        name: 'translate_legal_fine_print',
        description:
          'Traductor de Letra Pequeña (Hacienda, DGT, contratos o requerimientos): extrae organismo, expediente, importe, plazo legal y genera un borrador base de alegación.',
        parameters: {
          type: 'OBJECT',
          properties: {
            text: { type: 'STRING', description: 'Texto completo de la notificación o cláusula.' }
          },
          required: ['text']
        }
      },
      {
        name: 'financial_radar_scan',
        description:
          'Radar Financiero y de Huecos Mensuales: detecta facturas recurrentes que faltan en el mes actual ("monthly_gaps") o suscripciones/duplicados/subidas de precio ("subscriptions_anomalies").',
        parameters: {
          type: 'OBJECT',
          properties: {
            mode: { type: 'STRING', description: '"monthly_gaps" o "subscriptions_anomalies".' },
            targetMonth: { type: 'STRING', description: 'Mes YYYY-MM para monthly_gaps.' },
            rawText: { type: 'STRING', description: 'Movimientos o lista de gastos (texto/CSV) para analizar suscripciones.' }
          },
          required: ['mode']
        }
      },
      {
        name: 'scheduled_mission_manage',
        description:
          'Misiones Vivas Programadas: crea, lista, ejecuta ahora o activa/pausa tareas recurrentes automáticas (respetando confirmaciones para cualquier envío o cambio externo).',
        parameters: {
          type: 'OBJECT',
          properties: {
            operation: { type: 'STRING', description: '"list", "upsert", "delete", "run_now".' },
            missionId: { type: 'STRING' },
            title: { type: 'STRING' },
            prompt: { type: 'STRING' },
            scheduleType: { type: 'STRING', description: '"daily", "weekly", "interval_hours".' },
            timeHHmm: { type: 'STRING', description: 'Hora 24h (ej "09:00").' },
            intervalHours: { type: 'NUMBER' },
            enabled: { type: 'BOOLEAN' }
          },
          required: ['operation']
        }
      },
      {
        name: 'custom_skill_manage',
        description:
          'Creador de Auto-Skills en 1 Clic: guarda, lista o ejecuta rutinas personalizadas enseñadas por el usuario ("Cierre del viernes", "Alta de cliente", etc.).',
        parameters: {
          type: 'OBJECT',
          properties: {
            operation: { type: 'STRING', description: '"list", "upsert", "delete", "run".' },
            skillId: { type: 'STRING' },
            name: { type: 'STRING' },
            triggerPhrase: { type: 'STRING' },
            description: { type: 'STRING' },
            stepsTemplate: { type: 'ARRAY', items: { type: 'STRING' } },
            enabled: { type: 'BOOLEAN' }
          },
          required: ['operation']
        }
      },
      {
        name: 'desktop_ui_inspect',
        description:
          'Piloto Visual (Inspección): lista las ventanas abiertas en Windows para orientar una automatización guiada (siempre con confirmación puntual).',
        parameters: {
          type: 'OBJECT',
          properties: {}
        }
      },
      {
        name: 'desktop_ui_act',
        description:
          'Piloto Visual (Acción guiada puntual): enfoca una ventana, hace clic en coordenadas o escribe texto en una ventana de Windows SOLO tras confirmación humana explícita paso a paso.',
        parameters: {
          type: 'OBJECT',
          properties: {
            action: { type: 'STRING', description: '"focus_window", "click_point", "send_text", "key_combo".' },
            windowTitle: { type: 'STRING' },
            x: { type: 'NUMBER' },
            y: { type: 'NUMBER' },
            text: { type: 'STRING' },
            keys: { type: 'STRING' }
          },
          required: ['action']
        }
      },
      {
        name: 'wellbeing_anti_burnout_audit',
        description:
          'Director Anti-Burnout (Opt-in): analiza la carga de citas en Google Calendar y recordatorios del día para detectar maratones sin pausas y proponer bloques de descanso saludables.',
        parameters: {
          type: 'OBJECT',
          properties: {
            dateIso: { type: 'STRING', description: 'Fecha YYYY-MM-DD a auditar (opcional, por defecto hoy).' },
            forceCheck: { type: 'BOOLEAN', description: 'Opcional si el usuario lo pidió expresamente en este turno.' }
          }
        }
      },
      {
        name: 'continuity_vault_manage',
        description:
          'Bóveda de Continuidad / Legado Digital Cifrado (AES-256-GCM): consulta metadatos ("meta"), genera frase de 12 palabras ("generate_phrase"), sella ("seal") o descifra con la frase secreta ("unlock").',
        parameters: {
          type: 'OBJECT',
          properties: {
            operation: { type: 'STRING', description: '"meta", "generate_phrase", "seal", "unlock".' },
            phrase12Words: { type: 'STRING', description: 'Frase secreta de recuperación (12 palabras).' },
            ownerName: { type: 'STRING' },
            trustedContactName: { type: 'STRING' },
            trustedContactChannel: { type: 'STRING' },
            emergencyInstructions: { type: 'STRING' },
            activeAccounts: { type: 'ARRAY', items: { type: 'OBJECT' } },
            recurringObligations: { type: 'ARRAY', items: { type: 'OBJECT' } }
          },
          required: ['operation']
        }
      },
      {
        name: 'security_redteam_audit',
        description:
          'Ejecuta una auditoría de seguridad y pruebas Red Team en modo solo lectura/aislado ("redteam" rápida o "full" batería completa + enlaces) para comprobar defensas sin modificar archivos del núcleo.',
        parameters: {
          type: 'OBJECT',
          properties: {
            scope: {
              type: 'STRING',
              description: '"redteam" (por defecto, solo batería Red Team) o "full" (toda la suite de seguridad, sintaxis y enlaces).'
            }
          }
        }
      }
    );

    const isVscodeEnabled =
      options?.vscodeBridgeEnabled !== undefined
        ? Boolean(options.vscodeBridgeEnabled)
        : vscodeBridgeService.isBridgeEnabled();

    if (isVscodeEnabled) {
      baseTools.push(
        {
          name: 'vscode_get_active_context',
          description:
            'Consulta en tiempo real qué archivo tiene abierto el usuario en VS Code, posición del cursor, texto seleccionado, pestañas abiertas y fragmento visible alrededor del cursor.',
          parameters: {
            type: 'OBJECT',
            properties: {
              includeSnippet: {
                type: 'BOOLEAN',
                description: 'Incluir líneas numeradas alrededor del cursor (por defecto true).'
              }
            }
          }
        },
        {
          name: 'vscode_list_open_tabs',
          description: 'Lista todas las pestañas abiertas en VS Code y cuáles tienen cambios sin guardar.',
          parameters: {
            type: 'OBJECT',
            properties: {}
          }
        },
        {
          name: 'vscode_get_diagnostics',
          description:
            'Lee errores y advertencias del panel Problems de VS Code (TypeScript, ESLint, C#, Python, etc.).',
          parameters: {
            type: 'OBJECT',
            properties: {
              filePath: { type: 'STRING', description: 'Opcional: ruta del archivo concreto a inspeccionar.' },
              severity: { type: 'STRING', description: '"error", "warning" o "all" (por defecto "all").' },
              maxItems: { type: 'NUMBER', description: 'Máximo de diagnósticos a devolver (por defecto 40).' }
            }
          }
        },
        {
          name: 'vscode_read_editor_buffer',
          description:
            'Lee el contenido completo o por rango de líneas de un archivo dentro del editor VS Code (incluyendo cambios no guardados en disco).',
          parameters: {
            type: 'OBJECT',
            properties: {
              filePath: {
                type: 'STRING',
                description: 'Ruta del archivo (relativa o absoluta dentro del workspace). Si se omite, lee el archivo activo.'
              },
              startLine: { type: 'NUMBER', description: 'Línea inicial 1-based (opcional).' },
              endLine: { type: 'NUMBER', description: 'Línea final 1-based (opcional).' }
            }
          }
        },
        {
          name: 'vscode_edit_code',
          description:
            'Edita código DIRECTAMENTE EN VIVO sobre el archivo abierto en pantalla en VS Code usando parches quirúrgicos WorkspaceEdit (resalta las líneas cambiadas en VS Code, conserva Ctrl+Z y devuelve los diagnósticos). NUNCA uses filesystem_write ni crees archivos duplicados cuando edites código existente en VS Code.',
          parameters: {
            type: 'OBJECT',
            properties: {
              filePath: {
                type: 'STRING',
                description:
                  'Ruta del archivo del workspace de VS Code. Si se omite, edita directamente el archivo que el usuario tiene activo en pantalla.'
              },
              edits: {
                type: 'ARRAY',
                description:
                  'Parches quirúrgicos [{ oldText, newText }] o [{ startLine, endLine, newText }] para reemplazar solo las líneas afectadas.',
                items: {
                  type: 'OBJECT',
                  properties: {
                    oldText: { type: 'STRING', description: 'Fragmento exacto único a sustituir.' },
                    newText: { type: 'STRING', description: 'Nuevo código que reemplaza al bloque.' },
                    startLine: { type: 'NUMBER', description: 'Alternativa: línea inicial 1-based.' },
                    endLine: { type: 'NUMBER', description: 'Alternativa: línea final 1-based.' }
                  }
                }
              },
              newContent: {
                type: 'STRING',
                description: 'Contenido completo solo cuando createIfMissing=true o replaceWholeFile=true.'
              },
              replaceWholeFile: {
                type: 'BOOLEAN',
                description: 'Poner en true únicamente si necesitas reemplazar todo el archivo completo.'
              },
              createIfMissing: {
                type: 'BOOLEAN',
                description: 'Permite crear un archivo nuevo si no existe en el workspace de VS Code.'
              },
              saveAfterEdit: {
                type: 'BOOLEAN',
                description:
                  'Guardar en disco tras editar en vivo (por defecto true; pasa false si el usuario pide ver el cambio en vivo sin guardar aún en disco).'
              },
              previewOnly: {
                type: 'BOOLEAN',
                description: 'Si es true, abre una vista Diff comparativa en VS Code sin modificar todavía el archivo.'
              },
              runTypecheck: {
                type: 'BOOLEAN',
                description:
                  'Opcional: ejecutar comprobación de tipos (tsc --noEmit) tras guardar cambios en archivos TypeScript (hereda la configuración del puente si se omite).'
              }
            }
          }
        }
      );
    }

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

    const isDiscordPersonalEnabled =
      options?.discordEnabled !== undefined
        ? Boolean(options.discordEnabled)
        : Boolean(DiscordExecutor.isConfiguredAndEnabled() && !CreatorAuthority.isRunningPackaged());

    if (isDiscordPersonalEnabled) {
      baseTools.push(
        {
          name: 'discord_list_guilds',
          description:
            '[PERSONAL PROPIETARIO] Lista los servidores de Discord en los que está presente tu Bot (con sus guildId y nombres). Úsalo siempre primero si el usuario no indicó el ID del servidor.',
          parameters: {
            type: 'OBJECT',
            properties: {}
          }
        },
        {
          name: 'discord_inspect_server',
          description:
            '[PERSONAL PROPIETARIO] Inspecciona la estructura actual de un servidor de Discord (roles, categorías y canales existentes).',
          parameters: {
            type: 'OBJECT',
            properties: {
              guildId: {
                type: 'STRING',
                description: 'ID Snowflake del servidor de Discord a inspeccionar.'
              }
            },
            required: ['guildId']
          }
        },
        {
          name: 'discord_read_messages',
          description:
            '[PERSONAL PROPIETARIO] Lee los mensajes recientes de un canal concreto de Discord.',
          parameters: {
            type: 'OBJECT',
            properties: {
              channelId: { type: 'STRING', description: 'ID Snowflake del canal de Discord.' },
              limit: { type: 'NUMBER', description: 'Cantidad máxima de mensajes (1 a 50, defecto 15).' }
            },
            required: ['channelId']
          }
        },
        {
          name: 'discord_build_server_blueprint',
          description:
            '[PERSONAL PROPIETARIO] Construye o estructura automáticamente un servidor profesional completo en Discord en una sola operación: roles con colores y permisos, categorías con visibilidad privada/pública/solo lectura, canales de texto/voz/anuncios/foro y mensajes o embeds de bienvenida fijados.',
          parameters: {
            type: 'OBJECT',
            properties: {
              guildId: {
                type: 'STRING',
                description: 'ID Snowflake del servidor vacío de destino donde está invitado tu Bot.'
              },
              serverName: {
                type: 'STRING',
                description: 'Opcional: nuevo nombre profesional del servidor.'
              },
              description: {
                type: 'STRING',
                description: 'Opcional: descripción breve del servidor.'
              },
              cleanExistingChannels: {
                type: 'BOOLEAN',
                description:
                  'Opcional (defecto false): true únicamente si el usuario pidió borrar canales vacíos iniciales (#general) antes de crear la nueva estructura.'
              },
              roles: {
                type: 'ARRAY',
                description: 'Lista ordenada de roles a crear o reutilizar.',
                items: {
                  type: 'OBJECT',
                  properties: {
                    name: { type: 'STRING', description: 'Nombre del rol (ej: "Admin", "Moderador", "Miembro", "VIP").' },
                    color: { type: 'STRING', description: 'Color HEX (#7C3AED) o nombre (gold, blue, emerald, purple, red).' },
                    hoist: { type: 'BOOLEAN', description: 'Mostrar separado en la barra lateral de miembros.' },
                    mentionable: { type: 'BOOLEAN', description: 'Permitir mencionarlo con @.' },
                    permissions: {
                      type: 'STRING',
                      description: 'Preset ("admin", "moderator", "member", "readonly") o flags Discord.'
                    }
                  },
                  required: ['name']
                }
              },
              categories: {
                type: 'ARRAY',
                description: 'Categorías y sus canales hijos.',
                items: {
                  type: 'OBJECT',
                  properties: {
                    name: { type: 'STRING', description: 'Nombre de la categoría (ej: "📢 INFORMACIÓN", "💬 COMUNIDAD", "🛡️ STAFF").' },
                    visibility: {
                      type: 'STRING',
                      description: '"public", "read_only", "private_roles" o "staff_only".'
                    },
                    allowedRoles: {
                      type: 'ARRAY',
                      description: 'Nombres de roles con acceso si visibility="private_roles".',
                      items: { type: 'STRING' }
                    },
                    channels: {
                      type: 'ARRAY',
                      items: {
                        type: 'OBJECT',
                        properties: {
                          name: { type: 'STRING', description: 'Nombre del canal.' },
                          type: {
                            type: 'STRING',
                            description: '"text", "voice", "announcement" o "forum".'
                          },
                          topic: { type: 'STRING', description: 'Descripción o cabecera del canal.' },
                          slowmodeSeconds: { type: 'NUMBER', description: 'Modo lento en segundos (0..21600).' },
                          userLimit: { type: 'NUMBER', description: 'Límite de usuarios en canales de voz.' },
                          visibility: {
                            type: 'STRING',
                            description: 'Sobrescribe visibilidad de la categoría ("public", "read_only", "private_roles", "staff_only").'
                          },
                          allowedRoles: {
                            type: 'ARRAY',
                            items: { type: 'STRING' }
                          },
                          initialMessage: {
                            type: 'OBJECT',
                            description: 'Mensaje o embed profesional inicial a publicar en el canal.',
                            properties: {
                              content: { type: 'STRING' },
                              pin: { type: 'BOOLEAN', description: 'Fijar el mensaje automáticamente en el canal.' },
                              embeds: {
                                type: 'ARRAY',
                                items: {
                                  type: 'OBJECT',
                                  properties: {
                                    title: { type: 'STRING' },
                                    description: { type: 'STRING' },
                                    color: { type: 'STRING' },
                                    footer: { type: 'STRING' },
                                    fields: {
                                      type: 'ARRAY',
                                      items: {
                                        type: 'OBJECT',
                                        properties: {
                                          name: { type: 'STRING' },
                                          value: { type: 'STRING' },
                                          inline: { type: 'BOOLEAN' }
                                        },
                                        required: ['name', 'value']
                                      }
                                    }
                                  }
                                }
                              }
                            }
                          }
                        },
                        required: ['name']
                      }
                    }
                  },
                  required: ['name', 'channels']
                }
              }
            },
            required: ['guildId', 'categories']
          }
        },
        {
          name: 'discord_create_role',
          description: '[PERSONAL PROPIETARIO] Crea un rol suelto adicional en un servidor Discord.',
          parameters: {
            type: 'OBJECT',
            properties: {
              guildId: { type: 'STRING' },
              name: { type: 'STRING' },
              color: { type: 'STRING' },
              hoist: { type: 'BOOLEAN' },
              mentionable: { type: 'BOOLEAN' },
              permissions: { type: 'STRING' }
            },
            required: ['guildId', 'name']
          }
        },
        {
          name: 'discord_create_channel',
          description: '[PERSONAL PROPIETARIO] Crea una categoría o canal individual en un servidor Discord.',
          parameters: {
            type: 'OBJECT',
            properties: {
              guildId: { type: 'STRING' },
              name: { type: 'STRING' },
              type: { type: 'STRING', description: '"text", "voice", "category", "announcement" o "forum".' },
              categoryId: { type: 'STRING' },
              categoryName: { type: 'STRING' },
              topic: { type: 'STRING' },
              slowmodeSeconds: { type: 'NUMBER' },
              userLimit: { type: 'NUMBER' },
              visibility: { type: 'STRING', description: '"public", "read_only", "private_roles" o "staff_only".' },
              allowedRoles: { type: 'ARRAY', items: { type: 'STRING' } }
            },
            required: ['guildId', 'name']
          }
        },
        {
          name: 'discord_update_channel_or_role',
          description: '[PERSONAL PROPIETARIO] Modifica nombre, color, topic, slowmode o permisos de un servidor, rol o canal existente.',
          parameters: {
            type: 'OBJECT',
            properties: {
              targetType: { type: 'STRING', description: '"guild", "role" o "channel".' },
              guildId: { type: 'STRING', description: 'Obligatorio si targetType="guild" o "role".' },
              targetId: { type: 'STRING', description: 'ID Snowflake del canal, rol o servidor a editar.' },
              name: { type: 'STRING' },
              description: { type: 'STRING' },
              topic: { type: 'STRING' },
              color: { type: 'STRING' },
              hoist: { type: 'BOOLEAN' },
              permissions: { type: 'STRING' },
              slowmodeSeconds: { type: 'NUMBER' },
              categoryId: { type: 'STRING' }
            },
            required: ['targetType', 'targetId']
          }
        },
        {
          name: 'discord_send_message',
          description: '[PERSONAL PROPIETARIO] Envía un mensaje o embed decorado a un canal de Discord (y opcionalmente lo fija).',
          parameters: {
            type: 'OBJECT',
            properties: {
              channelId: { type: 'STRING' },
              content: { type: 'STRING' },
              pin: { type: 'BOOLEAN' },
              embeds: {
                type: 'ARRAY',
                items: {
                  type: 'OBJECT',
                  properties: {
                    title: { type: 'STRING' },
                    description: { type: 'STRING' },
                    color: { type: 'STRING' },
                    footer: { type: 'STRING' },
                    fields: {
                      type: 'ARRAY',
                      items: {
                        type: 'OBJECT',
                        properties: {
                          name: { type: 'STRING' },
                          value: { type: 'STRING' },
                          inline: { type: 'BOOLEAN' }
                        },
                        required: ['name', 'value']
                      }
                    }
                  }
                }
              }
            },
            required: ['channelId']
          }
        },
        {
          name: 'discord_setup_webhook',
          description: '[PERSONAL PROPIETARIO] Crea un webhook oficial en un canal de Discord.',
          parameters: {
            type: 'OBJECT',
            properties: {
              channelId: { type: 'STRING' },
              name: { type: 'STRING' }
            },
            required: ['channelId', 'name']
          }
        },
        {
          name: 'discord_delete_resource',
          description: '[PERSONAL PROPIETARIO] Elimina un canal o rol de Discord (siempre requiere confirmación explícita).',
          parameters: {
            type: 'OBJECT',
            properties: {
              resourceType: { type: 'STRING', description: '"channel" o "role".' },
              targetId: { type: 'STRING' },
              guildId: { type: 'STRING', description: 'Obligatorio cuando resourceType="role".' }
            },
            required: ['resourceType', 'targetId']
          }
        },
        {
          name: 'discord_moderate_member',
          description:
            '[PERSONAL PROPIETARIO] Aplica moderación oficial en Discord ("timeout", "untimeout", "kick", "ban", "unban" o "warn") con motivo de auditoría.',
          parameters: {
            type: 'OBJECT',
            properties: {
              guildId: { type: 'STRING', description: 'ID Snowflake del servidor de Discord.' },
              userId: { type: 'STRING', description: 'ID Snowflake del usuario objetivo.' },
              action: {
                type: 'STRING',
                description: '"timeout", "untimeout", "kick", "ban", "unban" o "warn".'
              },
              durationMinutes: { type: 'NUMBER', description: 'Duración del timeout en minutos.' },
              reason: { type: 'STRING', description: 'Motivo registrado en Audit Log.' }
            },
            required: ['guildId', 'userId', 'action']
          }
        },
        {
          name: 'discord_purge_messages',
          description: '[PERSONAL PROPIETARIO] Limpia entre 1 y 100 mensajes recientes de un canal de Discord.',
          parameters: {
            type: 'OBJECT',
            properties: {
              channelId: { type: 'STRING' },
              count: { type: 'NUMBER' }
            },
            required: ['channelId', 'count']
          }
        },
        {
          name: 'discord_create_banner',
          description:
            '[PERSONAL PROPIETARIO] Genera un banner animado (.gif en bucle) o decorado (.png) personalizado para Discord según tu prompt (tema pantano, neon, oro, bosque, obelisco, ruinas, escudo...) y lo publica en un canal o lo aplica en el servidor.',
          parameters: {
            type: 'OBJECT',
            properties: {
              title: { type: 'STRING', description: 'Título principal en el banner.' },
              subtitle: { type: 'STRING', description: 'Subtítulo o lema secundario.' },
              badgeText: { type: 'STRING', description: 'Insignia superior opcional.' },
              theme: {
                type: 'STRING',
                description:
                  '"primal_swamp", "cyber_neon", "obsidian_purple", "molten_gold", "emerald_forest", "crimson_raid" o "custom".'
              },
              primaryColor: { type: 'STRING', description: 'HEX de fondo opcional.' },
              accentColor: { type: 'STRING', description: 'HEX de brillo/borde opcional.' },
              animated: { type: 'BOOLEAN', description: 'true (defecto) para banner GIF animado, false para PNG estático.' },
              animationStyle: {
                type: 'STRING',
                description: '"pulse_aura", "shimmer_scan", "embers_drift" o "fog_glow".'
              },
              motif: {
                type: 'STRING',
                description: '"swamp_ruins", "obelisk", "shield", "fangs", "circuit", "crown" o "none".'
              },
              guildId: { type: 'STRING', description: 'Opcional si applyAs es guild_banner o guild_icon.' },
              channelId: { type: 'STRING', description: 'Canal donde publicar el banner en Discord.' },
              applyAs: {
                type: 'STRING',
                description: '"channel" (defecto si hay channelId), "guild_banner", "guild_icon" o "both".'
              },
              pin: { type: 'BOOLEAN' },
              caption: { type: 'STRING' }
            },
            required: ['title']
          }
        },
        {
          name: 'discord_configure_guild',
          description:
            '[PERSONAL PROPIETARIO] Configura ajustes del Bot de Discord para un servidor: Auto-Rol al entrar (`autoRoleIds`, `autoRoleEnabled`), canales de bienvenida/salida/logs, roles administradores de Alpha y textos.',
          parameters: {
            type: 'OBJECT',
            properties: {
              guildId: { type: 'STRING', description: 'ID Snowflake del servidor Discord.' },
              autoRoleIds: {
                type: 'ARRAY',
                description: 'IDs de roles que se asignarán automáticamente al entrar un jugador.',
                items: { type: 'STRING' }
              },
              autoRoleEnabled: { type: 'BOOLEAN' },
              welcomeEnabled: { type: 'BOOLEAN' },
              welcomeChannelId: { type: 'STRING' },
              goodbyeEnabled: { type: 'BOOLEAN' },
              goodbyeChannelId: { type: 'STRING' },
              modLogChannelId: { type: 'STRING' },
              adminRoleIds: { type: 'ARRAY', items: { type: 'STRING' } },
              welcomeSendBanner: { type: 'BOOLEAN' },
              allowPublicChat: { type: 'BOOLEAN' }
            },
            required: ['guildId']
          }
        },
        {
          name: 'discord_find_members',
          description:
            '[PERSONAL PROPIETARIO] Busca jugadores/miembros en un servidor de Discord por nombre, apodo, @mención o ID Snowflake y devuelve sus userId y roles actuales.',
          parameters: {
            type: 'OBJECT',
            properties: {
              guildId: { type: 'STRING', description: 'ID Snowflake del servidor Discord.' },
              query: { type: 'STRING', description: 'Nombre, apodo, @mención o ID Snowflake a buscar (opcional para listar).' },
              limit: { type: 'NUMBER', description: 'Máximo de resultados (1..50, por defecto 15).' }
            },
            required: ['guildId']
          }
        },
        {
          name: 'discord_manage_member_role',
          description:
            '[PERSONAL PROPIETARIO] Añade o quita un rol real a un miembro existente del servidor Discord (PUT/DELETE API). Resuelve usuario y rol automáticamente por mención/ID/nombre.',
          parameters: {
            type: 'OBJECT',
            properties: {
              guildId: { type: 'STRING', description: 'ID Snowflake del servidor Discord.' },
              action: { type: 'STRING', description: '"add" (añadir) o "remove" (quitar). Por defecto "add".' },
              userId: { type: 'STRING', description: 'ID Snowflake o mención <@id> del usuario.' },
              userQuery: { type: 'STRING', description: 'Nombre visible, usuario o apodo si no sabes su ID exacto.' },
              roleId: { type: 'STRING', description: 'ID Snowflake o <@&id> del rol.' },
              roleName: { type: 'STRING', description: 'Nombre exacto o aproximado del rol si no sabes su ID.' },
              reason: { type: 'STRING', description: 'Motivo en el registro de auditoría.' }
            },
            required: ['guildId']
          }
        },
        {
          name: 'discord_configure_translate',
          description:
            '[PERSONAL PROPIETARIO] Activa o configura la Auto-Traducción ES <-> EN en canales del servidor Discord (canales hispanos, ingleses o bilingües).',
          parameters: {
            type: 'OBJECT',
            properties: {
              guildId: { type: 'STRING', description: 'ID Snowflake del servidor Discord.' },
              enabled: { type: 'BOOLEAN', description: 'Activa o desactiva el traductor automático.' },
              spanishChannelIds: {
                type: 'ARRAY',
                description: 'Canales hispanos: los mensajes en inglés u otro idioma se traducen al español.',
                items: { type: 'STRING' }
              },
              englishChannelIds: {
                type: 'ARRAY',
                description: 'Canales en inglés: los mensajes en español se traducen al inglés.',
                items: { type: 'STRING' }
              },
              bilingualChannelIds: {
                type: 'ARRAY',
                description: 'Canales bilingües ES <-> EN: traduce en ambos sentidos.',
                items: { type: 'STRING' }
              },
              ignoreShortMessages: { type: 'BOOLEAN' },
              replyAsEmbed: { type: 'BOOLEAN' }
            },
            required: ['guildId']
          }
        },
        {
          name: 'discord_configure_changelog',
          description:
            '[PERSONAL PROPIETARIO] Configura el canal donde Alpha publica automáticamente las novedades de Discord y versión de Alpha al actualizarse.',
          parameters: {
            type: 'OBJECT',
            properties: {
              guildId: { type: 'STRING', description: 'ID Snowflake del servidor Discord.' },
              enabled: { type: 'BOOLEAN', description: 'Activa o desactiva avisos automáticos al actualizar.' },
              channelId: { type: 'STRING', description: 'ID del canal donde publicar las novedades de Discord.' },
              mentionRoleId: { type: 'STRING', description: 'Opcional: ID de rol, "everyone", "here" o vacío.' },
              sendPreviewNow: { type: 'BOOLEAN', description: 'Si true, publica ahora las novedades actuales en el canal configurado.' }
            },
            required: ['guildId']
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
      baseTools.push(
        {
          name: 'creator_telemetry_list',
          description:
            '[SOLO CREADOR] Consulta los reportes automáticos de fallos enviados por usuarios/testers hacia Cloudflare Gateway.',
          parameters: {
            type: 'OBJECT',
            properties: {}
          }
        },
        {
          name: 'creator_telemetry_clear',
          description:
            '[SOLO CREADOR] Limpia o marca como resueltos reportes de fallos remotos en Cloudflare Gateway.',
          parameters: {
            type: 'OBJECT',
            properties: {
              id: {
                type: 'STRING',
                description: 'Opcional: ID concreto del fallo a borrar. Si se omite, limpia los actuales.'
              }
            }
          }
        }
      );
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
    requestId?: string,
    execOptions?: { skipApprovalPrompt?: boolean }
  ): Promise<any> {
    const startMs = Date.now();
    eventBus.publish('action:tool-execution-started', {
      requestId,
      toolName,
      arguments: toolArgs
    });

    try {
      if (emergencyModeManager.isFrozen()) {
        return {
          success: false,
          toolName,
          blockedByPolicy: true,
          blockedByEmergencyFreeze: true,
          error:
            'Alpha está en Modo de Emergencia: todas las herramientas están congeladas hasta que el usuario las desbloquee.'
        };
      }

      let effectiveArgs = toolArgs && typeof toolArgs === 'object' ? { ...toolArgs } : {};
      if (
        toolName === 'vscode_edit_code' ||
        toolName === 'vscode_read_editor_buffer' ||
        toolName === 'vscode_get_diagnostics' ||
        ((toolName === 'filesystem_read' || toolName === 'filesystem_write' || toolName === 'filesystem_list') &&
          vscodeBridgeService.isBridgeEnabled())
      ) {
        const rawPathArg =
          typeof effectiveArgs.filePath === 'string'
            ? effectiveArgs.filePath.trim()
            : typeof effectiveArgs.path === 'string'
              ? effectiveArgs.path.trim()
              : '';
        await vscodeBridgeService.syncScopeFromBridgeIfNeeded(rawPathArg);
        if (toolName === 'vscode_edit_code' || toolName === 'vscode_read_editor_buffer') {
          const resolvedIdePath = vscodeBridgeService.resolveIdeTargetPath(rawPathArg);
          if (resolvedIdePath) {
            effectiveArgs.filePath = resolvedIdePath;
          }
        } else if (toolName === 'vscode_get_diagnostics' && rawPathArg) {
          effectiveArgs.filePath = vscodeBridgeService.resolveIdeTargetPath(rawPathArg);
        }
      }

      const authorizedRoots = this.resolveAuthorizedRoots(workspacePath);
      const vscodeScope = vscodeBridgeService.resolveAuthorizedVscodeScope();
      const ideWorkspaceRoots = vscodeScope.workspaceRoots;
      const ideOpenFiles = vscodeScope.openFiles;
      const baseAuthorizedReadFiles = this.getAuthorizedReadFiles();
      const policy = capabilityPolicyEngine.evaluateTool({
        toolName,
        args: effectiveArgs,
        workspacePath,
        authorizedRoots,
        ideWorkspaceRoots,
        ideOpenFiles,
        authorizedReadFiles: baseAuthorizedReadFiles,
        requestId
      });

      if (policy.decision === 'deny') {
        eventBus.publish('action:tool-execution-denied', {
          requestId,
          toolName,
          reason: policy.riskReason
        });
        return {
          success: false,
          toolName,
          blockedByPolicy: true,
          error: policy.riskReason
        };
      }

      const canReuseSession =
        execOptions?.skipApprovalPrompt === true ||
        (policy.allowSession && !policy.taintedTurn && this.sessionApprovedTools.has(toolName));
      if (policy.decision === 'confirm' && !canReuseSession) {
        if (!this.approvalHandler) {
          eventBus.publish('action:tool-execution-denied', {
            requestId,
            toolName,
            reason: 'No hay gestor de confirmación humana disponible.'
          });
          return {
            success: false,
            toolName,
            requiresApproval: true,
            deniedByUser: true,
            error: `Acción "${toolName}" bloqueada de forma segura: falta el canal de confirmación del usuario.`
          };
        }

        const approvalId = `apr_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;
        const decision = await this.approvalHandler({
          approvalId,
          toolName,
          arguments: effectiveArgs,
          workspacePath,
          requestId,
          allowSession: policy.allowSession,
          riskReason: policy.riskReason,
          taintedTurn: policy.taintedTurn
        });

        const approvedOnce = decision === 'allow_once';
        const approvedSession =
          decision === 'allow_session' && policy.allowSession && !policy.taintedTurn;

        if (!approvedOnce && !approvedSession) {
          eventBus.publish('action:tool-execution-denied', {
            requestId,
            toolName,
            reason:
              decision === 'deny'
                ? 'Acción denegada por el usuario en ActionOS.'
                : `Respuesta de confirmación inválida o no permitida (${String(decision)}).`
          });
          return {
            success: false,
            toolName,
            deniedByUser: true,
            error:
              decision === 'deny'
                ? `Acción "${toolName}" denegada por el usuario en ActionOS.`
                : `Acción "${toolName}" bloqueada: respuesta de aprobación inválida o no autorizada por la política.`
          };
        }

        if (approvedSession) {
          this.sessionApprovedTools.add(toolName);
        }
      }

      const effectiveAuthorizedReadFiles = [...baseAuthorizedReadFiles];
      if (
        policy.decision === 'confirm' &&
        (toolName === 'filesystem_read' || toolName === 'office_read_document') &&
        policy.resolvedPaths?.target?.canonicalPath
      ) {
        effectiveAuthorizedReadFiles.push(policy.resolvedPaths.target.canonicalPath);
      }

      let result: any;
      let attachment: { mimeType: string; data: string } | null = null;

      switch (toolName) {
        case 'filesystem_read': {
          this.syncFilesystemRoot(workspacePath);
          const mergedFsRoots = Array.from(new Set([...authorizedRoots, ...ideWorkspaceRoots]));
          const mergedReadFiles = Array.from(new Set([...effectiveAuthorizedReadFiles, ...ideOpenFiles]));
          const targetPath =
            policy.resolvedPaths?.target?.canonicalPath ||
            this.resolveSafePath(workspacePath, toolArgs.path, 'read');
          result = await this.runExecutorAction({
            executorId: 'filesystem',
            name: `read:${path.basename(targetPath)}`,
            description: `Lectura de archivo ${targetPath}`,
            workspacePath,
            parameters: {
              operation: 'read',
              path: targetPath,
              authorizedRoots: mergedFsRoots,
              authorizedReadFiles: mergedReadFiles
            },
            requestId,
            toolName
          });
          break;
        }

        case 'filesystem_write': {
          this.syncFilesystemRoot(workspacePath);
          const mergedFsRoots = Array.from(new Set([...authorizedRoots, ...ideWorkspaceRoots]));
          const targetPath =
            policy.resolvedPaths?.target?.canonicalPath ||
            this.resolveSafePath(workspacePath, toolArgs.path, 'write');
          const preWriteSnap = timeMachineService.captureSnapshot({
            targetPath,
            toolName: 'filesystem_write',
            summary: `Escritura de archivo ${path.basename(targetPath)}`
          });
          result = await this.runExecutorAction({
            executorId: 'filesystem',
            name: `write:${path.basename(targetPath)}`,
            description: `Escritura de archivo ${targetPath}`,
            workspacePath,
            parameters: {
              operation: 'write',
              path: targetPath,
              content: toolArgs.content,
              authorizedRoots: mergedFsRoots,
              authorizedWriteFiles: ideOpenFiles
            },
            requestId,
            toolName
          });
          if (preWriteSnap && result && typeof result === 'object') {
            (result as any).snapshotId = preWriteSnap.snapshotId;
          }
          this.publishCreatedFileEvent(requestId, 'file', (result as any)?.path || targetPath);
          break;
        }

        case 'filesystem_create_folder': {
          this.syncFilesystemRoot(workspacePath);
          const targetPath =
            policy.resolvedPaths?.target?.canonicalPath ||
            this.resolveSafePath(workspacePath, toolArgs.path, 'write');
          const effectiveRoots = Array.from(new Set([...authorizedRoots, targetPath]));
          result = await this.runExecutorAction({
            executorId: 'filesystem',
            name: `mkdir:${path.basename(targetPath)}`,
            description: `Crear carpeta ${targetPath}`,
            workspacePath,
            parameters: {
              operation: 'mkdir',
              path: targetPath,
              authorizedRoots: effectiveRoots
            },
            requestId,
            toolName
          });
          const createdFolderPath = String((result as any)?.path || targetPath);
          this.addSessionAuthorizedWriteFolder(createdFolderPath);
          this.publishCreatedFileEvent(requestId, 'folder', createdFolderPath);
          result = {
            ...(result && typeof result === 'object' ? result : {}),
            path: createdFolderPath,
            sessionAuthorized: true
          };
          break;
        }

        case 'filesystem_list': {
          this.syncFilesystemRoot(workspacePath);
          const mergedFsRoots = Array.from(new Set([...authorizedRoots, ...ideWorkspaceRoots]));
          const targetPath =
            policy.resolvedPaths?.target?.canonicalPath ||
            (toolArgs.path ? this.resolveSafePath(workspacePath, toolArgs.path, 'list') : workspacePath);
          result = await this.runExecutorAction({
            executorId: 'filesystem',
            name: `list:${path.basename(targetPath) || 'root'}`,
            description: `Listado de directorio ${targetPath}`,
            workspacePath,
            parameters: { operation: 'list', path: targetPath, authorizedRoots: mergedFsRoots },
            requestId,
            toolName
          });
          break;
        }

        case 'shell_execute': {
          const { issueShellApprovalGrant } = require('../../security-os/shell-policy');
          const effectiveCwd = policy.shellPolicy?.normalizedCwd || toolArgs.cwd || workspacePath;
          const shellApprovalGrantId =
            policy.decision === 'confirm'
              ? issueShellApprovalGrant(String(toolArgs.command || ''), effectiveCwd)
              : undefined;
          result = await this.runExecutorAction({
            executorId: 'shell',
            name: `shell:${(toolArgs.command || '').slice(0, 20)}`,
            description: `Ejecución de terminal: ${toolArgs.command}`,
            workspacePath,
            parameters: {
              command: toolArgs.command,
              cwd: effectiveCwd,
              workspacePath,
              authorizedRoots,
              taintedTurn: Boolean(policy.taintedTurn),
              requiresApprovalGrant: policy.decision === 'confirm',
              ...(shellApprovalGrantId ? { shellApprovalGrantId } : {})
            },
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
          const { isEmotionalLabelOrDiagnosis } = require('../../persona-engine/affective-cues');
          const rawTitle = String(toolArgs.title || 'Recuerdo').slice(0, 120);
          const rawContent = String(toolArgs.content || '');
          const rawTags = typeof toolArgs.tags === 'string'
            ? toolArgs.tags.split(',').map((t: string) => t.trim()).filter(Boolean)
            : Array.isArray(toolArgs.tags) ? toolArgs.tags.map((t: unknown) => String(t).trim()).filter(Boolean) : [];
          if (
            isEmotionalLabelOrDiagnosis(rawTitle) ||
            isEmotionalLabelOrDiagnosis(rawContent) ||
            rawTags.some((t: string) => /^(emotion|mood|affective|sentiment|diagnostico|etiqueta_emocional)/i.test(t) || isEmotionalLabelOrDiagnosis(t))
          ) {
            result = {
              saved: false,
              blockedReason: 'privacy_no_emotional_profile',
              message: 'Alpha no guarda etiquetas emocionales temporales ni diagnósticos en la memoria persistente.'
            };
            break;
          }
          const { memoryOS } = require('../../memory-os');
          const { pushSharedCloudMemory } = require('../../memory-os/cloud-memory-sync');
          const validCats = new Set(['Knowledge', 'Preference', 'Decision', 'FileInsight', 'Goal', 'Task', 'Workspace']);
          const category = validCats.has(toolArgs.category) ? toolArgs.category : 'Knowledge';
          const importance = Math.max(1, Math.min(10, Number(toolArgs.importance) || 7));
          const created = await memoryOS.createMemory({
            id: `mem_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
            workspaceId: workspacePath,
            userId: 'alberto_genesis_id',
            category,
            title: rawTitle,
            content: rawContent,
            tags: rawTags,
            metadata: { requestId, source: 'action_tool_bridge' },
            importance
          });
          void pushSharedCloudMemory({
            id: created.id,
            category: created.category,
            title: created.title,
            content: created.content,
            importance: created.importance
          });
          result = { saved: true, id: created.id, category: created.category, title: created.title };
          break;
        }

        case 'memory_search': {
          const { memoryOS } = require('../../memory-os');
          const { fetchSharedCloudMemories } = require('../../memory-os/cloud-memory-sync');
          const queryStr = String(toolArgs.query || '');
          const limitNum = Number(toolArgs.limit) || 6;
          const [found, cloudFound] = await Promise.all([
            memoryOS.searchRelevantMemories(queryStr, {
              workspaceId: workspacePath,
              limit: limitNum
            }),
            fetchSharedCloudMemories({ queryText: queryStr, limit: limitNum })
          ]);
          const seen = new Set(found.map((m: any) => String(m.content || '').trim().toLowerCase()));
          const merged = [
            ...found.map((m: any) => ({
              id: m.id,
              category: m.category,
              title: m.title,
              content: m.content,
              importance: m.importance,
              source: 'desktop',
              createdAt: m.createdAt
            })),
            ...cloudFound
              .filter((c: any) => !seen.has(String(c.content || '').trim().toLowerCase()))
              .map((c: any) => ({
                id: c.id,
                category: c.category,
                title: c.title,
                content: c.content,
                importance: c.importance,
                source: c.source,
                createdAt: c.createdAt
              }))
          ].slice(0, limitNum);
          result = merged;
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
          const { isEmotionalLabelOrDiagnosis } = require('../../persona-engine/affective-cues');
          const userId = await this.resolveActiveUserId();
          const validCloseness = new Set(['formal', 'equilibrado', 'cercano']);
          const validLength = new Set(['conciso', 'equilibrado', 'detallado']);
          const validDirectness = new Set(['directo', 'didactico']);
          const validFormat = new Set(['conversational_friendly', 'detailed_technical', 'bullet_points_executive']);

          const safeNote = typeof toolArgs.note === 'string' ? toolArgs.note.trim() : undefined;
          const safeGoal = typeof toolArgs.goalDescription === 'string' ? toolArgs.goalDescription.trim() : undefined;
          if ((safeNote && isEmotionalLabelOrDiagnosis(safeNote)) || (safeGoal && isEmotionalLabelOrDiagnosis(safeGoal))) {
            result = {
              updated: false,
              blockedReason: 'privacy_no_emotional_profile',
              message: 'Alpha no guarda etiquetas emocionales temporales ni diagnósticos en el perfil del usuario.'
            };
            break;
          }

          const updatedProfile = await userModelManager.updateExplicitPreferences({
            userId,
            name: typeof toolArgs.name === 'string' ? toolArgs.name : undefined,
            closeness: validCloseness.has(toolArgs.closeness) ? toolArgs.closeness : undefined,
            preferredLength: validLength.has(toolArgs.preferredLength) ? toolArgs.preferredLength : undefined,
            directness: validDirectness.has(toolArgs.directness) ? toolArgs.directness : undefined,
            format: validFormat.has(toolArgs.format) ? toolArgs.format : undefined,
            note: safeNote,
            addGoal: safeGoal ? { description: safeGoal, priority: 'normal' } : undefined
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

        case 'reminder_schedule_datetime': {
          result = agendaReminderService.scheduleReminder({
            title: String(toolArgs?.title || ''),
            startAt: String(toolArgs?.startAt || ''),
            notifyMinutesBefore:
              toolArgs?.notifyMinutesBefore !== undefined ? Number(toolArgs.notifyMinutesBefore) : undefined,
            description: toolArgs?.description ? String(toolArgs.description) : undefined
          });
          break;
        }

        case 'reminder_list': {
          result = agendaReminderService.listReminders(Boolean(toolArgs?.includePast));
          break;
        }

        case 'reminder_cancel': {
          const cancelled = agendaReminderService.cancelReminder(String(toolArgs?.reminderId || ''));
          result = { cancelled, reminderId: toolArgs?.reminderId };
          break;
        }

        case 'google_calendar_list_events': {
          result = await this.runExecutorAction({
            executorId: 'google_workspace',
            name: 'google:calendar-list',
            description: 'Consulta de próximos eventos en Google Calendar',
            workspacePath,
            parameters: {
              operation: 'calendar_list',
              timeMin: toolArgs?.timeMin,
              timeMax: toolArgs?.timeMax,
              query: toolArgs?.query,
              limit: toolArgs?.limit
            },
            requestId,
            toolName
          });
          break;
        }

        case 'google_calendar_create_event': {
          result = await this.runExecutorAction({
            executorId: 'google_workspace',
            name: `google:calendar-create`,
            description: `Crear evento en Google Calendar: ${toolArgs?.summary || 'evento'}`,
            workspacePath,
            parameters: {
              operation: 'calendar_create',
              summary: toolArgs?.summary,
              start: toolArgs?.start,
              end: toolArgs?.end,
              durationMinutes: toolArgs?.durationMinutes,
              location: toolArgs?.location,
              description: toolArgs?.description,
              reminderMinutes: toolArgs?.reminderMinutes
            },
            requestId,
            toolName
          });
          break;
        }

        case 'google_calendar_update_event': {
          result = await this.runExecutorAction({
            executorId: 'google_workspace',
            name: 'google:calendar-update',
            description: `Actualizar evento en Google Calendar: ${toolArgs?.eventId}`,
            workspacePath,
            parameters: {
              operation: 'calendar_update',
              eventId: toolArgs?.eventId,
              summary: toolArgs?.summary,
              start: toolArgs?.start,
              end: toolArgs?.end,
              durationMinutes: toolArgs?.durationMinutes,
              location: toolArgs?.location,
              description: toolArgs?.description
            },
            requestId,
            toolName
          });
          break;
        }

        case 'google_calendar_delete_event': {
          result = await this.runExecutorAction({
            executorId: 'google_workspace',
            name: 'google:calendar-delete',
            description: `Cancelar evento en Google Calendar: ${toolArgs?.eventId}`,
            workspacePath,
            parameters: {
              operation: 'calendar_delete',
              eventId: toolArgs?.eventId
            },
            requestId,
            toolName
          });
          break;
        }

        case 'google_gmail_search': {
          result = await this.runExecutorAction({
            executorId: 'google_workspace',
            name: 'google:gmail-search',
            description: `Búsqueda en Gmail: ${toolArgs?.query || 'recientes'}`,
            workspacePath,
            parameters: {
              operation: 'gmail_search',
              query: toolArgs?.query,
              limit: toolArgs?.limit
            },
            requestId,
            toolName
          });
          break;
        }

        case 'google_gmail_read': {
          result = await this.runExecutorAction({
            executorId: 'google_workspace',
            name: 'google:gmail-read',
            description: 'Lectura de correo en Gmail',
            workspacePath,
            parameters: {
              operation: 'gmail_read',
              messageId: toolArgs?.messageId
            },
            requestId,
            toolName
          });
          break;
        }

        case 'google_gmail_create_draft': {
          result = await this.runExecutorAction({
            executorId: 'google_workspace',
            name: 'google:gmail-draft',
            description: `Borrador de Gmail para ${toolArgs?.to}`,
            workspacePath,
            parameters: {
              operation: 'gmail_create_draft',
              to: toolArgs?.to,
              subject: toolArgs?.subject,
              body: toolArgs?.body,
              cc: toolArgs?.cc,
              threadId: toolArgs?.threadId
            },
            requestId,
            toolName
          });
          break;
        }

        case 'google_gmail_send': {
          result = await this.runExecutorAction({
            executorId: 'google_workspace',
            name: 'google:gmail-send',
            description: `Enviar Gmail a ${toolArgs?.to}`,
            workspacePath,
            parameters: {
              operation: 'gmail_send',
              to: toolArgs?.to,
              subject: toolArgs?.subject,
              body: toolArgs?.body,
              cc: toolArgs?.cc,
              threadId: toolArgs?.threadId
            },
            requestId,
            toolName
          });
          break;
        }

        case 'notion_search': {
          result = await this.runExecutorAction({
            executorId: 'notion',
            name: `notion:search`,
            description: `Búsqueda en Notion: ${toolArgs?.query || 'recientes'}`,
            workspacePath,
            parameters: {
              operation: 'search',
              query: toolArgs?.query,
              filter: toolArgs?.filter,
              limit: toolArgs?.limit
            },
            requestId,
            toolName
          });
          break;
        }

        case 'notion_read_page': {
          result = await this.runExecutorAction({
            executorId: 'notion',
            name: `notion:read`,
            description: `Lectura de página en Notion`,
            workspacePath,
            parameters: {
              operation: 'read_page',
              pageId: toolArgs?.pageId
            },
            requestId,
            toolName
          });
          break;
        }

        case 'notion_query_database': {
          result = await this.runExecutorAction({
            executorId: 'notion',
            name: `notion:query-db`,
            description: `Consulta de base de datos en Notion`,
            workspacePath,
            parameters: {
              operation: 'query_database',
              databaseId: toolArgs?.databaseId,
              limit: toolArgs?.limit
            },
            requestId,
            toolName
          });
          break;
        }

        case 'notion_create_item': {
          result = await this.runExecutorAction({
            executorId: 'notion',
            name: `notion:create`,
            description: `Crear en Notion: ${toolArgs?.title || 'elemento'}`,
            workspacePath,
            parameters: {
              operation: 'create_item',
              parentId: toolArgs?.parentId,
              parentType: toolArgs?.parentType,
              title: toolArgs?.title,
              content: toolArgs?.content,
              date: toolArgs?.date,
              status: toolArgs?.status,
              tags: toolArgs?.tags,
              completed: toolArgs?.completed,
              properties: toolArgs?.properties
            },
            requestId,
            toolName
          });
          break;
        }

        case 'notion_update_page': {
          result = await this.runExecutorAction({
            executorId: 'notion',
            name: `notion:update`,
            description: `Actualizar página en Notion`,
            workspacePath,
            parameters: {
              operation: 'update_page',
              pageId: toolArgs?.pageId,
              title: toolArgs?.title,
              date: toolArgs?.date,
              status: toolArgs?.status,
              tags: toolArgs?.tags,
              completed: toolArgs?.completed,
              archived: toolArgs?.archived,
              appendContent: toolArgs?.appendContent,
              properties: toolArgs?.properties
            },
            requestId,
            toolName
          });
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

        case 'office_read_document': {
          result = await this.runExecutorAction({
            executorId: 'office',
            name: 'office:read',
            description: `Leer documento ${toolArgs?.path || ''}`,
            workspacePath,
            parameters: {
              operation: 'read_document',
              path: policy.resolvedPaths?.target?.canonicalPath || toolArgs?.path,
              authorizedRoots,
              authorizedReadFiles: effectiveAuthorizedReadFiles,
              sheetName: toolArgs?.sheetName,
              maxRows: toolArgs?.maxRows
            },
            requestId,
            toolName
          });
          break;
        }

        case 'office_inspect_pdf_design': {
          result = await this.runExecutorAction({
            executorId: 'office',
            name: 'office:inspect_pdf_design',
            description: `Inspeccionar diseño y logo de PDF ${toolArgs?.path || ''}`,
            workspacePath,
            parameters: {
              operation: 'inspect_pdf_design',
              path: policy.resolvedPaths?.target?.canonicalPath || toolArgs?.path,
              authorizedRoots,
              authorizedReadFiles: effectiveAuthorizedReadFiles,
              page: toolArgs?.page,
              pages: toolArgs?.pages,
              saveAssets: toolArgs?.saveAssets
            },
            requestId,
            toolName
          });
          if (result?.inspectId) {
            attachment = PdfDesignInspector.takeAttachment(result.inspectId);
          }
          break;
        }

        case 'office_preview_pdf_draft': {
          result = await this.runExecutorAction({
            executorId: 'office',
            name: 'office:preview_pdf_draft',
            description: `Auditar vista previa visual del clon PDF`,
            workspacePath,
            parameters: {
              operation: 'preview_pdf_draft',
              sourcePdfPath: policy.resolvedPaths?.sourcePdfPath?.canonicalPath || toolArgs?.sourcePdfPath,
              authorizedRoots,
              authorizedReadFiles: effectiveAuthorizedReadFiles,
              html: toolArgs?.html,
              assetPaths: toolArgs?.assetPaths,
              templateName: toolArgs?.templateName,
              templatePath: policy.resolvedPaths?.templatePath?.canonicalPath || toolArgs?.templatePath,
              templateVariables: toolArgs?.templateVariables,
              templateData: toolArgs?.templateData,
              lineItems: toolArgs?.lineItems,
              page: toolArgs?.page,
              pageSize: toolArgs?.pageSize,
              pageWidthPt: toolArgs?.pageWidthPt,
              pageHeightPt: toolArgs?.pageHeightPt,
              landscape: toolArgs?.landscape
            },
            requestId,
            toolName
          });
          if (result?.previewId) {
            attachment = PdfDesignInspector.takeAttachment(result.previewId);
          }
          break;
        }

        case 'office_list_pdf_templates': {
          result = await this.runExecutorAction({
            executorId: 'office',
            name: 'office:list_pdf_templates',
            description: 'Listar plantillas PDF guardadas',
            workspacePath,
            parameters: {
              operation: 'list_pdf_templates',
              authorizedRoots
            },
            requestId,
            toolName
          });
          break;
        }

        case 'office_create_excel': {
          result = await this.runExecutorAction({
            executorId: 'office',
            name: 'office:create_excel',
            description: `Crear Excel ${toolArgs?.outputPath || ''}`,
            workspacePath,
            parameters: {
              operation: 'create_excel',
              outputPath: policy.resolvedPaths?.outputPath?.canonicalPath || toolArgs?.outputPath,
              projectFolder: toolArgs?.projectFolder,
              templatePath: policy.resolvedPaths?.templatePath?.canonicalPath || toolArgs?.templatePath,
              authorizedRoots,
              authorizedReadFiles: effectiveAuthorizedReadFiles,
              companyInfo: toolArgs?.companyInfo,
              sheets: toolArgs?.sheets
            },
            requestId,
            toolName
          });
          this.publishCreatedFileEvent(
            requestId,
            'excel',
            (result as any)?.path || policy.resolvedPaths?.outputPath?.canonicalPath
          );
          break;
        }

        case 'office_edit_excel_cells': {
          result = await this.runExecutorAction({
            executorId: 'office',
            name: 'office:edit_excel_cells',
            description: `Editar celdas en Excel ${toolArgs?.path || ''}`,
            workspacePath,
            parameters: {
              operation: 'edit_excel_cells',
              path: policy.resolvedPaths?.target?.canonicalPath || toolArgs?.path,
              authorizedRoots,
              authorizedReadFiles: effectiveAuthorizedReadFiles,
              sheetName: toolArgs?.sheetName,
              updates: toolArgs?.updates
            },
            requestId,
            toolName
          });
          this.publishCreatedFileEvent(
            requestId,
            'excel',
            (result as any)?.path || policy.resolvedPaths?.target?.canonicalPath
          );
          break;
        }

        case 'office_create_word': {
          result = await this.runExecutorAction({
            executorId: 'office',
            name: 'office:create_word',
            description: `Crear Word ${toolArgs?.outputPath || ''}`,
            workspacePath,
            parameters: {
              operation: 'create_word',
              outputPath: policy.resolvedPaths?.outputPath?.canonicalPath || toolArgs?.outputPath,
              projectFolder: toolArgs?.projectFolder,
              templatePath: policy.resolvedPaths?.templatePath?.canonicalPath || toolArgs?.templatePath,
              authorizedRoots,
              authorizedReadFiles: effectiveAuthorizedReadFiles,
              companyInfo: toolArgs?.companyInfo,
              templateData: toolArgs?.templateData,
              templateVariables: toolArgs?.templateVariables,
              title: toolArgs?.title,
              subtitle: toolArgs?.subtitle,
              footerText: toolArgs?.footerText,
              sections: toolArgs?.sections
            },
            requestId,
            toolName
          });
          this.publishCreatedFileEvent(
            requestId,
            'word',
            (result as any)?.path || policy.resolvedPaths?.outputPath?.canonicalPath
          );
          break;
        }

        case 'office_create_pdf': {
          result = await this.runExecutorAction({
            executorId: 'office',
            name: 'office:create_pdf',
            description: `Crear PDF ${toolArgs?.outputPath || ''}`,
            workspacePath,
            parameters: {
              operation: 'create_pdf',
              outputPath: policy.resolvedPaths?.outputPath?.canonicalPath || toolArgs?.outputPath,
              projectFolder: toolArgs?.projectFolder,
              authorizedRoots,
              authorizedReadFiles: effectiveAuthorizedReadFiles,
              html: toolArgs?.html,
              pageSize: toolArgs?.pageSize,
              pageWidthPt: toolArgs?.pageWidthPt,
              pageHeightPt: toolArgs?.pageHeightPt,
              landscape: toolArgs?.landscape,
              assetPaths: toolArgs?.assetPaths,
              templateName: toolArgs?.templateName,
              templatePath: policy.resolvedPaths?.templatePath?.canonicalPath || toolArgs?.templatePath,
              templateVariables: toolArgs?.templateVariables,
              templateData: toolArgs?.templateData,
              lineItems: toolArgs?.lineItems,
              saveTemplateName: toolArgs?.saveTemplateName,
              templateDescription: toolArgs?.templateDescription,
              companyInfo: toolArgs?.companyInfo,
              title: toolArgs?.title,
              subtitle: toolArgs?.subtitle,
              footerText: toolArgs?.footerText,
              sections: toolArgs?.sections
            },
            requestId,
            toolName
          });
          this.publishCreatedFileEvent(
            requestId,
            'pdf',
            (result as any)?.path || policy.resolvedPaths?.outputPath?.canonicalPath
          );
          break;
        }

        case 'document_find_user_file': {
          const matches = findUserDocumentsSafe({
            query: String(toolArgs?.query || ''),
            workspacePath,
            authorizedRoots,
            maxResults: Number(toolArgs?.maxResults || 6)
          });
          result = {
            count: matches.length,
            matches,
            note:
              matches.length > 0
                ? 'Se encontraron archivos. Si alguno está fuera de tu Workspace Autorizado, al intentar leerlo con office_read_document o filesystem_read se pedirá confirmación explícita al usuario.'
                : 'No se encontraron documentos coincidentes en el Workspace ni en Documentos/Escritorio/Descargas.'
          };
          break;
        }

        case 'media_create_image': {
          if (!IMAGE_GENERATION_ENABLED) {
            throw new Error(
              'La generación de imágenes es una función integrada de Alpha, pero actualmente no está habilitada.'
            );
          }
          const imgOut = await this.runExecutorAction({
            executorId: 'image',
            name: `image:${path.basename(String(toolArgs?.outputPath || 'imagen.png'))}`,
            description: `Generar imagen ${toolArgs?.outputPath || ''}`,
            workspacePath,
            parameters: {
              operation: 'create',
              prompt: toolArgs?.prompt,
              outputPath: policy.resolvedPaths?.outputPath?.canonicalPath || toolArgs?.outputPath,
              authorizedRoots,
              workspacePath,
              aspectRatio: toolArgs?.aspectRatio
            },
            requestId,
            toolName
          });
          if (imgOut?.base64 && imgOut?.mimeType) {
            attachment = { mimeType: imgOut.mimeType, data: imgOut.base64 };
            eventBus.publish('action:generated-media', {
              requestId,
              mimeType: imgOut.mimeType,
              base64: imgOut.base64,
              outputPath: imgOut.outputPath,
              model: imgOut.model,
              caption: imgOut.caption,
              remainingWeeklyImages: imgOut.remainingWeeklyImages
            });
          }
          result = {
            created: true,
            outputPath: imgOut?.outputPath,
            mimeType: imgOut?.mimeType,
            bytes: imgOut?.bytes,
            model: imgOut?.model,
            caption: imgOut?.caption,
            remainingWeeklyImages: imgOut?.remainingWeeklyImages
          };
          break;
        }

        case 'diagnostics_get_recent': {
          const entries = diagnosticsCollector.getRecent(toolArgs?.limit, toolArgs?.severity);
          result = { count: entries.length, entries };
          break;
        }

        case 'creator_telemetry_list': {
          result = await fetchCreatorTelemetryReports(workspacePath);
          break;
        }

        case 'creator_telemetry_clear': {
          result = await clearCreatorTelemetryReports(workspacePath, { id: toolArgs?.id });
          break;
        }

        case 'vscode_get_active_context': {
          const rawCtx = await vscodeBridgeService.callBridgeTool('vscode_get_active_context', {
            includeSnippet: toolArgs?.includeSnippet !== false
          });
          result = frameExternalUntrustedData('vscode_active_editor', rawCtx);
          break;
        }

        case 'vscode_list_open_tabs': {
          result = await vscodeBridgeService.callBridgeTool('vscode_list_open_tabs', {});
          break;
        }

        case 'vscode_get_diagnostics': {
          const rawDiag = await vscodeBridgeService.callBridgeTool('vscode_get_diagnostics', {
            filePath: policy.resolvedPaths?.target?.canonicalPath || effectiveArgs?.filePath,
            severity: toolArgs?.severity,
            maxItems: toolArgs?.maxItems
          });
          result = frameExternalUntrustedData('vscode_diagnostics', rawDiag);
          break;
        }

        case 'vscode_read_editor_buffer': {
          const rawBuf = await vscodeBridgeService.callBridgeTool('vscode_read_editor_buffer', {
            filePath: policy.resolvedPaths?.target?.canonicalPath || effectiveArgs?.filePath,
            startLine: toolArgs?.startLine,
            endLine: toolArgs?.endLine
          });
          result = frameExternalUntrustedData('vscode_editor_buffer', rawBuf);
          break;
        }

        case 'vscode_edit_code': {
          const targetPath = policy.resolvedPaths?.target?.canonicalPath || effectiveArgs?.filePath;
          const resolvedRunTypecheck =
            typeof toolArgs?.runTypecheck === 'boolean'
              ? toolArgs.runTypecheck
              : vscodeBridgeService.isAutoTypecheckEnabled()
                ? true
                : undefined;
          result = await vscodeBridgeService.callBridgeTool('vscode_edit_code', {
            filePath: targetPath,
            edits: toolArgs?.edits,
            newContent: toolArgs?.newContent,
            replaceWholeFile: Boolean(toolArgs?.replaceWholeFile),
            createIfMissing: Boolean(toolArgs?.createIfMissing),
            saveAfterEdit: toolArgs?.saveAfterEdit !== false,
            previewOnly: Boolean(toolArgs?.previewOnly),
            ...(typeof resolvedRunTypecheck === 'boolean'
              ? { runTypecheck: resolvedRunTypecheck }
              : {})
          });
          if (result?.applied && typeof targetPath === 'string') {
            const roots = vscodeBridgeService.resolveAuthorizedVscodeRoots();
            const lockRoot =
              roots.find((r) => targetPath.toLowerCase().startsWith(r.toLowerCase())) || workspacePath;
            vscodeBridgeService.writeIdeLockEntry(lockRoot, targetPath, 'alpha');
          }
          break;
        }

        case 'discord_list_guilds': {
          result = await this.runExecutorAction({
            executorId: 'discord',
            name: 'discord:list-guilds',
            description: 'Listar servidores de Discord donde está el bot',
            workspacePath,
            parameters: { operation: 'list_guilds' },
            requestId,
            toolName
          });
          break;
        }

        case 'discord_inspect_server': {
          result = await this.runExecutorAction({
            executorId: 'discord',
            name: 'discord:inspect-server',
            description: `Inspeccionar estructura del servidor Discord ${toolArgs?.guildId || ''}`,
            workspacePath,
            parameters: { operation: 'inspect_server', guildId: toolArgs?.guildId },
            requestId,
            toolName
          });
          break;
        }

        case 'discord_read_messages': {
          result = await this.runExecutorAction({
            executorId: 'discord',
            name: 'discord:read-messages',
            description: `Leer mensajes recientes de Discord (${toolArgs?.channelId || ''})`,
            workspacePath,
            parameters: {
              operation: 'read_messages',
              channelId: toolArgs?.channelId,
              limit: toolArgs?.limit
            },
            requestId,
            toolName
          });
          break;
        }

        case 'discord_build_server_blueprint': {
          result = await this.runExecutorAction({
            executorId: 'discord',
            name: 'discord:build-server',
            description: `Construir servidor profesional en Discord (${toolArgs?.serverName || toolArgs?.guildId || ''})`,
            workspacePath,
            parameters: {
              operation: 'build_server_blueprint',
              guildId: toolArgs?.guildId,
              serverName: toolArgs?.serverName,
              description: toolArgs?.description,
              cleanExistingChannels: Boolean(toolArgs?.cleanExistingChannels),
              roles: toolArgs?.roles,
              categories: toolArgs?.categories
            },
            requestId,
            toolName
          });
          break;
        }

        case 'discord_create_role': {
          result = await this.runExecutorAction({
            executorId: 'discord',
            name: 'discord:create-role',
            description: `Crear rol "${toolArgs?.name || ''}" en Discord`,
            workspacePath,
            parameters: {
              operation: 'create_role',
              guildId: toolArgs?.guildId,
              name: toolArgs?.name,
              color: toolArgs?.color,
              hoist: toolArgs?.hoist,
              mentionable: toolArgs?.mentionable,
              permissions: toolArgs?.permissions
            },
            requestId,
            toolName
          });
          break;
        }

        case 'discord_create_channel': {
          result = await this.runExecutorAction({
            executorId: 'discord',
            name: 'discord:create-channel',
            description: `Crear canal "${toolArgs?.name || ''}" en Discord`,
            workspacePath,
            parameters: {
              operation: 'create_channel',
              guildId: toolArgs?.guildId,
              name: toolArgs?.name,
              type: toolArgs?.type,
              categoryId: toolArgs?.categoryId,
              categoryName: toolArgs?.categoryName,
              topic: toolArgs?.topic,
              slowmodeSeconds: toolArgs?.slowmodeSeconds,
              userLimit: toolArgs?.userLimit,
              visibility: toolArgs?.visibility,
              allowedRoles: toolArgs?.allowedRoles
            },
            requestId,
            toolName
          });
          break;
        }

        case 'discord_update_channel_or_role': {
          result = await this.runExecutorAction({
            executorId: 'discord',
            name: 'discord:update-resource',
            description: `Actualizar ${toolArgs?.targetType || 'recurso'} ${toolArgs?.targetId || ''} en Discord`,
            workspacePath,
            parameters: {
              operation: 'update_channel_or_role',
              targetType: toolArgs?.targetType,
              guildId: toolArgs?.guildId,
              targetId: toolArgs?.targetId,
              name: toolArgs?.name,
              description: toolArgs?.description,
              topic: toolArgs?.topic,
              color: toolArgs?.color,
              hoist: toolArgs?.hoist,
              permissions: toolArgs?.permissions,
              slowmodeSeconds: toolArgs?.slowmodeSeconds,
              categoryId: toolArgs?.categoryId
            },
            requestId,
            toolName
          });
          break;
        }

        case 'discord_send_message': {
          result = await this.runExecutorAction({
            executorId: 'discord',
            name: 'discord:send-message',
            description: `Enviar mensaje/embed en canal Discord ${toolArgs?.channelId || ''}`,
            workspacePath,
            parameters: {
              operation: 'send_message',
              channelId: toolArgs?.channelId,
              content: toolArgs?.content,
              embeds: toolArgs?.embeds,
              pin: Boolean(toolArgs?.pin)
            },
            requestId,
            toolName
          });
          break;
        }

        case 'discord_setup_webhook': {
          result = await this.runExecutorAction({
            executorId: 'discord',
            name: 'discord:setup-webhook',
            description: `Crear webhook "${toolArgs?.name || 'Alpha'}" en canal Discord`,
            workspacePath,
            parameters: {
              operation: 'setup_webhook',
              channelId: toolArgs?.channelId,
              name: toolArgs?.name
            },
            requestId,
            toolName
          });
          break;
        }

        case 'discord_delete_resource': {
          result = await this.runExecutorAction({
            executorId: 'discord',
            name: 'discord:delete-resource',
            description: `Eliminar ${toolArgs?.resourceType || 'recurso'} ${toolArgs?.targetId || ''} en Discord`,
            workspacePath,
            parameters: {
              operation: 'delete_resource',
              resourceType: toolArgs?.resourceType,
              guildId: toolArgs?.guildId,
              targetId: toolArgs?.targetId
            },
            requestId,
            toolName
          });
          break;
        }

        case 'discord_moderate_member': {
          result = await this.runExecutorAction({
            executorId: 'discord',
            name: 'discord:moderate-member',
            description: `Moderar usuario ${toolArgs?.userId || ''} en Discord (${toolArgs?.action || 'timeout'})`,
            workspacePath,
            parameters: {
              operation: 'moderate_member',
              guildId: toolArgs?.guildId,
              userId: toolArgs?.userId,
              action: toolArgs?.action,
              durationMinutes: toolArgs?.durationMinutes,
              reason: toolArgs?.reason
            },
            requestId,
            toolName
          });
          break;
        }

        case 'discord_purge_messages': {
          result = await this.runExecutorAction({
            executorId: 'discord',
            name: 'discord:purge-messages',
            description: `Limpiar mensajes en canal Discord ${toolArgs?.channelId || ''}`,
            workspacePath,
            parameters: {
              operation: 'purge_messages',
              channelId: toolArgs?.channelId,
              count: toolArgs?.count
            },
            requestId,
            toolName
          });
          break;
        }

        case 'discord_create_banner': {
          const bannerOut = (await this.runExecutorAction({
            executorId: 'discord',
            name: 'discord:create-banner',
            description: `Crear banner Discord "${toolArgs?.title || ''}"`,
            workspacePath,
            parameters: {
              operation: 'create_banner',
              title: toolArgs?.title,
              subtitle: toolArgs?.subtitle,
              badgeText: toolArgs?.badgeText,
              theme: toolArgs?.theme,
              primaryColor: toolArgs?.primaryColor,
              accentColor: toolArgs?.accentColor,
              animated: toolArgs?.animated,
              animationStyle: toolArgs?.animationStyle,
              motif: toolArgs?.motif,
              guildId: toolArgs?.guildId,
              channelId: toolArgs?.channelId,
              applyAs: toolArgs?.applyAs,
              pin: Boolean(toolArgs?.pin),
              caption: toolArgs?.caption
            },
            requestId,
            toolName
          })) as Record<string, any>;
          if (bannerOut?.base64 && bannerOut?.mimeType) {
            eventBus.publish('action:generated-media', {
              requestId,
              mimeType: bannerOut.mimeType,
              base64: bannerOut.base64,
              outputPath: bannerOut.filename || 'alpha-banner',
              model: bannerOut.rendererUsed || 'discord-banner-engine',
              caption: `Banner Discord: ${toolArgs?.title || ''} (${bannerOut.animated ? 'GIF animado' : 'PNG'})`
            });
          }
          const { base64: _stripBase64, ...safeBannerSummary } = bannerOut || {};
          result = safeBannerSummary;
          break;
        }

        case 'discord_configure_guild': {
          const guildId = String(toolArgs?.guildId || '').trim();
          if (!/^\d{15,22}$/.test(guildId)) {
            throw new Error('guildId inválido. Indica un ID Snowflake válido de Discord.');
          }
          const cleanRoles = (v: unknown) =>
            Array.isArray(v) ? v.map((x) => String(x).trim()).filter(Boolean) : undefined;
          const autoRoleIds = cleanRoles(toolArgs?.autoRoleIds);
          const adminRoleIds = cleanRoles(toolArgs?.adminRoleIds);
          const next = discordGuildStore.updateGuildConfig(guildId, {
            ...(autoRoleIds !== undefined ? { autoRoleIds } : {}),
            ...(typeof toolArgs?.autoRoleEnabled === 'boolean'
              ? { autoRoleEnabled: toolArgs.autoRoleEnabled }
              : {}),
            ...(typeof toolArgs?.welcomeEnabled === 'boolean'
              ? { welcomeEnabled: toolArgs.welcomeEnabled }
              : {}),
            ...(typeof toolArgs?.welcomeChannelId === 'string'
              ? { welcomeChannelId: toolArgs.welcomeChannelId || undefined }
              : {}),
            ...(typeof toolArgs?.goodbyeEnabled === 'boolean'
              ? { goodbyeEnabled: toolArgs.goodbyeEnabled }
              : {}),
            ...(typeof toolArgs?.goodbyeChannelId === 'string'
              ? { goodbyeChannelId: toolArgs.goodbyeChannelId || undefined }
              : {}),
            ...(typeof toolArgs?.modLogChannelId === 'string'
              ? { modLogChannelId: toolArgs.modLogChannelId || undefined }
              : {}),
            ...(adminRoleIds !== undefined ? { adminRoleIds } : {}),
            ...(typeof toolArgs?.welcomeSendBanner === 'boolean'
              ? { welcomeSendBanner: toolArgs.welcomeSendBanner }
              : {}),
            ...(typeof toolArgs?.allowPublicChat === 'boolean'
              ? { allowPublicChat: toolArgs.allowPublicChat }
              : {})
          });
          result = { updated: true, config: next };
          break;
        }

        case 'discord_find_members': {
          result = await this.runExecutorAction({
            executorId: 'discord',
            name: 'discord:find-members',
            description: 'Buscar miembros/jugadores en servidor Discord',
            workspacePath,
            parameters: {
              operation: 'find_members',
              guildId: toolArgs?.guildId,
              query: toolArgs?.query,
              limit: toolArgs?.limit
            },
            requestId,
            toolName
          });
          break;
        }

        case 'discord_manage_member_role': {
          const guildId = String(toolArgs?.guildId || '').trim();
          const guildCfg = /^\d{15,22}$/.test(guildId)
            ? discordGuildStore.getGuildConfig(guildId)
            : undefined;
          result = await this.runExecutorAction({
            executorId: 'discord',
            name: 'discord:manage-member-role',
            description: `${String(toolArgs?.action || 'add') === 'remove' ? 'Quitar' : 'Añadir'} rol a miembro en Discord`,
            workspacePath,
            parameters: {
              operation: 'manage_member_role',
              guildId,
              action: toolArgs?.action || 'add',
              userId: toolArgs?.userId,
              userQuery: toolArgs?.userQuery,
              roleId: toolArgs?.roleId,
              roleName: toolArgs?.roleName,
              reason: toolArgs?.reason,
              modLogChannelId: guildCfg?.modLogChannelId
            },
            requestId,
            toolName
          });
          break;
        }

        case 'discord_configure_translate': {
          const guildId = String(toolArgs?.guildId || '').trim();
          if (!/^\d{15,22}$/.test(guildId)) {
            throw new Error('guildId inválido. Indica un ID Snowflake válido de Discord.');
          }
          const cleanIds = (v: unknown) =>
            Array.isArray(v)
              ? Array.from(new Set(v.map((x) => String(x).trim()).filter(Boolean)))
              : undefined;
          const prev = discordGuildStore.getGuildConfig(guildId);
          const next = discordGuildStore.updateGuildConfig(guildId, {
            autoTranslate: {
              ...prev.autoTranslate,
              ...(typeof toolArgs?.enabled === 'boolean' ? { enabled: toolArgs.enabled } : {}),
              ...(cleanIds(toolArgs?.spanishChannelIds) !== undefined
                ? { spanishChannelIds: cleanIds(toolArgs?.spanishChannelIds)! }
                : {}),
              ...(cleanIds(toolArgs?.englishChannelIds) !== undefined
                ? { englishChannelIds: cleanIds(toolArgs?.englishChannelIds)! }
                : {}),
              ...(cleanIds(toolArgs?.bilingualChannelIds) !== undefined
                ? { bilingualChannelIds: cleanIds(toolArgs?.bilingualChannelIds)! }
                : {}),
              ...(typeof toolArgs?.ignoreShortMessages === 'boolean'
                ? { ignoreShortMessages: toolArgs.ignoreShortMessages }
                : {}),
              ...(typeof toolArgs?.replyAsEmbed === 'boolean'
                ? { replyAsEmbed: toolArgs.replyAsEmbed }
                : {})
            }
          });
          result = { updated: true, autoTranslate: next.autoTranslate };
          break;
        }

        case 'discord_configure_changelog': {
          const guildId = String(toolArgs?.guildId || '').trim();
          if (!/^\d{15,22}$/.test(guildId)) {
            throw new Error('guildId inválido. Indica un ID Snowflake válido de Discord.');
          }
          const prev = discordGuildStore.getGuildConfig(guildId);
          const channelId =
            typeof toolArgs?.channelId === 'string'
              ? toolArgs.channelId.trim() || undefined
              : prev.changelog?.channelId;
          const next = discordGuildStore.updateGuildConfig(guildId, {
            changelog: {
              ...prev.changelog,
              enabled:
                typeof toolArgs?.enabled === 'boolean'
                  ? toolArgs.enabled
                  : Boolean(channelId || prev.changelog?.enabled),
              channelId,
              ...(typeof toolArgs?.mentionRoleId === 'string'
                ? { mentionRoleId: toolArgs.mentionRoleId.trim() || undefined }
                : {})
            }
          });
          result = { updated: true, changelog: next.changelog };
          break;
        }

        case 'meeting_minutes': {
          const op = String(toolArgs?.operation || 'analyze_and_export').toLowerCase();
          if (op === 'list') {
            result = { meetings: meetingService.listMeetings().slice(0, 10) };
            break;
          }
          const session = await meetingService.finalizeAndAnalyzeMeeting({
            title: toolArgs?.title ? String(toolArgs.title) : undefined,
            rawTranscript: toolArgs?.transcript ? String(toolArgs.transcript) : undefined,
            source: 'desktop'
          });
          let exported: { path: string; fileName: string; format: 'word' | 'pdf' } | null = null;
          if (op !== 'analyze') {
            const fmt = String(toolArgs?.format || 'word').toLowerCase() === 'pdf' ? 'pdf' : 'word';
            exported = await meetingService.exportMeetingDocument({
              meetingId: session.meetingId,
              format: fmt,
              workspacePath,
              authorizedRoots,
              outputPath: policy.resolvedPaths?.outputPath?.canonicalPath || toolArgs?.outputPath
            });
            this.publishCreatedFileEvent(requestId, fmt === 'pdf' ? 'pdf' : 'word', exported.path);
          }
          let notionRes: unknown = null;
          if (toolArgs?.exportToNotion) {
            notionRes = await meetingService.exportMeetingToNotion({ meetingId: session.meetingId });
          }
          let followUpRes: unknown = null;
          if (toolArgs?.scheduleCalendar) {
            followUpRes = await meetingService.scheduleMeetingFollowUps({
              meetingId: session.meetingId,
              createCalendarEvents: true
            });
          }
          result = {
            meeting: session,
            ...(exported ? { exported } : {}),
            ...(notionRes ? { notion: notionRes } : {}),
            ...(followUpRes ? { followUps: followUpRes } : {})
          };
          break;
        }

        case 'routine_briefing': {
          const op = String(toolArgs?.operation || 'run_now').toLowerCase();
          if (op === 'list') {
            result = {
              routines: routineBriefingService.listRoutines(),
              latestBriefing: routineBriefingService.getLatestBriefing()
            };
            break;
          }
          if (op === 'configure') {
            const updated = routineBriefingService.upsertRoutine({
              routineId: 'morning_briefing',
              ...(typeof toolArgs?.enabled === 'boolean' ? { enabled: toolArgs.enabled } : {}),
              ...(typeof toolArgs?.timeHHmm === 'string' ? { timeHHmm: toolArgs.timeHHmm } : {}),
              ...(typeof toolArgs?.speakAloud === 'boolean' ? { speakAloud: toolArgs.speakAloud } : {}),
              ...(typeof toolArgs?.includeCalendar === 'boolean' ? { includeCalendar: toolArgs.includeCalendar } : {}),
              ...(typeof toolArgs?.includeGmail === 'boolean' ? { includeGmail: toolArgs.includeGmail } : {}),
              ...(typeof toolArgs?.includeNotion === 'boolean' ? { includeNotion: toolArgs.includeNotion } : {}),
              ...(typeof toolArgs?.includeReminders === 'boolean' ? { includeReminders: toolArgs.includeReminders } : {})
            });
            result = { updated: true, routine: updated };
            break;
          }
          const report = await routineBriefingService.runBriefingNow({
            speakAloud: typeof toolArgs?.speakAloud === 'boolean' ? toolArgs.speakAloud : undefined
          });
          result = {
            briefingId: report.briefingId,
            generatedAt: report.generatedAt,
            counts: report.counts,
            sourcesUsed: report.sourcesUsed,
            spokenScript: report.spokenScript,
            markdownSummary: report.markdownSummary
          };
          break;
        }

        case 'send_file_to_mobile': {
          const targetPath =
            policy.resolvedPaths?.target?.canonicalPath ||
            this.resolveSafePath(workspacePath, toolArgs?.path, 'read');
          if (!fs.existsSync(targetPath)) {
            throw new Error(`El archivo indicado no existe en el PC: ${targetPath}`);
          }
          const stat = fs.statSync(targetPath);
          if (!stat.isFile()) {
            throw new Error('La ruta indicada es una carpeta; indica un archivo concreto.');
          }
          const maxBytes = 20 * 1024 * 1024;
          if (stat.size <= 0 || stat.size > maxBytes) {
            throw new Error(
              stat.size <= 0
                ? 'El archivo está vacío.'
                : `El archivo (${(stat.size / (1024 * 1024)).toFixed(1)} MB) supera el límite de 20 MB para envío móvil.`
            );
          }
          if (!this.mobileFileUploader) {
            throw new Error('El puente móvil no está activo en este equipo para enviar archivos al teléfono.');
          }
          const ext = path.extname(targetPath).toLowerCase();
          const mimeType =
            ext === '.pdf'
              ? 'application/pdf'
              : ext === '.docx'
                ? 'application/vnd.openxmlformats-officedocument.wordprocessingml.document'
                : ext === '.xlsx' || ext === '.xlsm'
                  ? 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'
                  : ext === '.csv'
                    ? 'text/csv'
                    : ext === '.png'
                      ? 'image/png'
                      : ext === '.jpg' || ext === '.jpeg'
                        ? 'image/jpeg'
                        : ext === '.txt' || ext === '.md'
                          ? 'text/plain'
                          : 'application/octet-stream';
          const fileName = path.basename(targetPath) || 'documento';
          const uploaded = await this.mobileFileUploader({
            filePath: targetPath,
            fileName,
            mimeType,
            sizeBytes: stat.size,
            requestId
          });
          const fileKind: 'pdf' | 'word' | 'excel' | 'file' =
            ext === '.pdf'
              ? 'pdf'
              : ext === '.docx' || ext === '.doc'
                ? 'word'
                : ext === '.xlsx' || ext === '.xlsm' || ext === '.xls' || ext === '.csv'
                  ? 'excel'
                  : 'file';
          this.publishCreatedFileEvent(requestId, fileKind, targetPath, {
            fileId: uploaded.fileId,
            mimeType: uploaded.mimeType,
            sizeBytes: uploaded.sizeBytes
          });
          result = {
            sentToMobile: true,
            fileId: uploaded.fileId,
            fileName: uploaded.fileName,
            mimeType: uploaded.mimeType,
            sizeBytes: uploaded.sizeBytes,
            expiresInSeconds: 900
          };
          break;
        }

        case 'chain_plan_execute': {
          const steps = Array.isArray(toolArgs?.steps) ? toolArgs.steps : [];
          const stepResults: Array<{
            step: number;
            label: string;
            toolName: string;
            success: boolean;
            data?: unknown;
            error?: string;
          }> = [];
          for (let i = 0; i < steps.length; i++) {
            const st = steps[i] || {};
            const subTool = String(st.toolName || '').trim();
            const subArgs = st.arguments && typeof st.arguments === 'object' ? st.arguments : {};
            const label = String(st.label || subTool);
            const subOutcome = await this.executeTool(subTool, subArgs, workspacePath, requestId, {
              skipApprovalPrompt: true
            });
            stepResults.push({
              step: i + 1,
              label,
              toolName: subTool,
              success: Boolean(subOutcome?.success),
              ...(subOutcome?.success ? { data: subOutcome.data } : { error: subOutcome?.error || 'Falló paso' })
            });
            if (!subOutcome?.success) {
              throw new Error(`Cadena detenida en paso ${i + 1} (${label}): ${subOutcome?.error || 'Error'}`);
            }
          }
          result = {
            planTitle: String(toolArgs?.planTitle || 'Cadena multi-paso'),
            completedSteps: stepResults.length,
            totalSteps: steps.length,
            steps: stepResults
          };
          break;
        }

        case 'whatsapp_send_message': {
          result = await this.runExecutorAction({
            executorId: 'whatsapp_cloud',
            name: `whatsapp:${String(toolArgs?.to || '')}`,
            description: `Enviar mensaje WhatsApp a ${toolArgs?.to || ''}`,
            workspacePath,
            parameters: {
              to: toolArgs?.to,
              message: toolArgs?.message,
              documentPath: policy.resolvedPaths?.documentPath?.canonicalPath || toolArgs?.documentPath,
              caption: toolArgs?.caption
            },
            requestId,
            toolName
          });
          break;
        }

        case 'office_append_expense_row': {
          result = await this.runExecutorAction({
            executorId: 'office',
            name: 'office:append_expense_row',
            description: `Apuntar gasto de ${toolArgs?.vendor || 'ticket'} en Excel`,
            workspacePath,
            parameters: {
              operation: 'append_expense_row',
              outputPath: policy.resolvedPaths?.outputPath?.canonicalPath || toolArgs?.outputPath,
              projectFolder: toolArgs?.projectFolder,
              authorizedRoots,
              sheetName: toolArgs?.sheetName,
              date: toolArgs?.date,
              vendor: toolArgs?.vendor,
              concept: toolArgs?.concept,
              category: toolArgs?.category,
              baseAmount: toolArgs?.baseAmount,
              totalAmount: toolArgs?.totalAmount,
              ivaPercent: toolArgs?.ivaPercent
            },
            requestId,
            toolName
          });
          this.publishCreatedFileEvent(requestId, 'excel', (result as any)?.path);
          break;
        }

        case 'office_create_photo_dossier_pdf': {
          result = await this.runExecutorAction({
            executorId: 'office',
            name: 'office:photo_dossier_pdf',
            description: `Crear dossier fotográfico PDF "${toolArgs?.title || ''}"`,
            workspacePath,
            parameters: {
              operation: 'create_photo_dossier_pdf',
              outputPath: policy.resolvedPaths?.outputPath?.canonicalPath || toolArgs?.outputPath,
              projectFolder: toolArgs?.projectFolder,
              authorizedRoots,
              authorizedReadFiles: effectiveAuthorizedReadFiles,
              title: toolArgs?.title,
              subtitle: toolArgs?.subtitle,
              clientOrSite: toolArgs?.clientOrSite,
              summary: toolArgs?.summary,
              imagePaths: toolArgs?.imagePaths,
              captions: toolArgs?.captions
            },
            requestId,
            toolName
          });
          this.publishCreatedFileEvent(requestId, 'pdf', (result as any)?.path);
          break;
        }

        case 'office_time_machine_list': {
          result = {
            snapshots: timeMachineService.listSnapshots({
              targetPath: toolArgs?.targetPath ? String(toolArgs.targetPath) : undefined,
              limit: toolArgs?.limit ? Number(toolArgs.limit) : 25
            })
          };
          break;
        }

        case 'office_time_machine_diff': {
          result = await timeMachineService.diffSnapshot(String(toolArgs?.snapshotId || ''));
          break;
        }

        case 'office_time_machine_undo': {
          result = timeMachineService.undoSnapshot(String(toolArgs?.snapshotId || ''));
          break;
        }

        case 'academy_manage_rules': {
          const op = String(toolArgs?.operation || 'list').toLowerCase();
          if (op === 'list') {
            result = {
              courses: academyStore.listCourses(),
              rules: academyStore.listRules({
                status: (toolArgs?.statusFilter as any) || 'all',
                courseId: toolArgs?.courseId
              })
            };
            break;
          }
          if (op === 'suggest') {
            const added = academyStore.addRule({
              courseId: toolArgs?.courseId,
              title: String(toolArgs?.title || 'Regla sugerida'),
              content: String(toolArgs?.content || ''),
              sourceType: 'conversation',
              status: 'pending'
            });
            eventBus.publish('academy:rule-suggested', { rule: added });
            result = {
              queuedForHumanApproval: true,
              rule: added,
              note: 'Guardada en la bandeja pendiente de Alpha Academy. Se aplicará en cuanto el propietario la apruebe.'
            };
            break;
          }
          if (op === 'approve' || op === 'reject') {
            result = {
              updated: true,
              rule: academyStore.reviewRule(String(toolArgs?.ruleId || ''), op as 'approve' | 'reject')
            };
            break;
          }
          if (op === 'import_text') {
            result = academyStore.importKnowledgeText({
              courseTitle: String(toolArgs?.courseTitle || 'Base de Conocimiento'),
              rawText: String(toolArgs?.rawText || ''),
              autoApprove: false
            });
            break;
          }
          if (op === 'roleplay_eval') {
            result = academyStore.evaluateRoleplayResponse({
              courseId: toolArgs?.courseId,
              scenario: String(toolArgs?.scenario || ''),
              responseDraft: String(toolArgs?.responseDraft || '')
            });
            break;
          }
          throw new Error(`Operación Academy no soportada: "${op}".`);
        }

        case 'audit_contract_diff': {
          let txtA = typeof toolArgs?.textA === 'string' ? toolArgs.textA : '';
          let txtB = typeof toolArgs?.textB === 'string' ? toolArgs.textB : '';
          if (!txtA && toolArgs?.pathA) {
            const safeA = resolveSafeWorkspacePath({
              targetPath: String(toolArgs.pathA),
              workspacePath,
              authorizedRoots,
              authorizedReadFiles: effectiveAuthorizedReadFiles,
              operation: 'read'
            });
            txtA = fs.readFileSync(safeA.canonicalPath, 'utf8');
          }
          if (!txtB && toolArgs?.pathB) {
            const safeB = resolveSafeWorkspacePath({
              targetPath: String(toolArgs.pathB),
              workspacePath,
              authorizedRoots,
              authorizedReadFiles: effectiveAuthorizedReadFiles,
              operation: 'read'
            });
            txtB = fs.readFileSync(safeB.canonicalPath, 'utf8');
          }
          result = auditContractDiff({
            textA: txtA,
            textB: txtB,
            labelA: toolArgs?.labelA,
            labelB: toolArgs?.labelB
          });
          break;
        }

        case 'cross_check_project_contradictions': {
          result = crossCheckContradictions({
            topic: String(toolArgs?.topic || ''),
            workspacePath,
            authorizedRoots,
            extraNotes: toolArgs?.extraNotes ? String(toolArgs.extraNotes) : undefined
          });
          break;
        }

        case 'verify_iban_and_phishing': {
          const scan = scanPhishingAndIban({
            text: String(toolArgs?.text || ''),
            senderEmail: toolArgs?.senderEmail,
            claimedName: toolArgs?.claimedName,
            workspacePath,
            authorizedRoots
          });
          result = frameExternalUntrustedData('verify_iban_and_phishing', scan);
          break;
        }

        case 'council_three_perspectives': {
          result = buildCouncilOfThreePerspectives({
            dilemma: String(toolArgs?.dilemma || ''),
            budgetOrAmountEuros: toolArgs?.budgetOrAmountEuros ? Number(toolArgs.budgetOrAmountEuros) : undefined,
            monthlyImpactEuros: toolArgs?.monthlyImpactEuros ? Number(toolArgs.monthlyImpactEuros) : undefined
          });
          break;
        }

        case 'translate_legal_fine_print': {
          result = parseLegalFinePrint(String(toolArgs?.text || ''));
          break;
        }

        case 'financial_radar_scan': {
          const mode = String(toolArgs?.mode || 'monthly_gaps').toLowerCase();
          if (mode === 'subscriptions_anomalies') {
            result = radarSubscriptionsAndAnomalies({
              rawText: toolArgs?.rawText ? String(toolArgs.rawText) : ''
            });
          } else {
            result = radarMonthlyGaps({
              workspacePath,
              authorizedRoots,
              targetMonth: toolArgs?.targetMonth ? String(toolArgs.targetMonth) : undefined
            });
          }
          break;
        }

        case 'scheduled_mission_manage': {
          const op = String(toolArgs?.operation || 'list').toLowerCase();
          if (op === 'list') {
            result = { missions: scheduledMissionsService.listMissions() };
            break;
          }
          if (op === 'upsert') {
            result = {
              mission: scheduledMissionsService.upsertMission({
                missionId: toolArgs?.missionId,
                title: String(toolArgs?.title || ''),
                prompt: String(toolArgs?.prompt || ''),
                scheduleType: toolArgs?.scheduleType,
                timeHHmm: toolArgs?.timeHHmm,
                intervalHours: toolArgs?.intervalHours,
                enabled: toolArgs?.enabled
              })
            };
            break;
          }
          if (op === 'delete') {
            result = { deleted: scheduledMissionsService.deleteMission(String(toolArgs?.missionId || '')) };
            break;
          }
          if (op === 'run_now') {
            result = { mission: await scheduledMissionsService.runMissionNow(String(toolArgs?.missionId || '')) };
            break;
          }
          throw new Error(`Operación de misión no soportada: "${op}".`);
        }

        case 'custom_skill_manage': {
          const op = String(toolArgs?.operation || 'list').toLowerCase();
          if (op === 'list') {
            result = { skills: customSkillsRegistry.listSkills() };
            break;
          }
          if (op === 'upsert') {
            result = {
              skill: customSkillsRegistry.upsertSkill({
                skillId: toolArgs?.skillId,
                name: String(toolArgs?.name || ''),
                triggerPhrase: String(toolArgs?.triggerPhrase || ''),
                description: toolArgs?.description,
                stepsTemplate: Array.isArray(toolArgs?.stepsTemplate) ? toolArgs.stepsTemplate : [],
                enabled: toolArgs?.enabled
              })
            };
            break;
          }
          if (op === 'delete') {
            result = { deleted: customSkillsRegistry.deleteSkill(String(toolArgs?.skillId || '')) };
            break;
          }
          if (op === 'run') {
            const key = String(toolArgs?.skillId || toolArgs?.name || toolArgs?.triggerPhrase || '');
            const found = customSkillsRegistry.getSkill(key);
            if (!found) throw new Error(`Skill "${key}" no encontrada.`);
            customSkillsRegistry.markSkillExecuted(found.skillId);
            result = {
              skill: found,
              guidance:
                'Ejecuta los pasos de esta Skill utilizando las herramientas correspondientes y pidiendo confirmación cuando corresponda.'
            };
            break;
          }
          throw new Error(`Operación Auto-Skill no soportada: "${op}".`);
        }

        case 'desktop_ui_inspect': {
          result = await this.runExecutorAction({
            executorId: 'desktop_ui_pilot',
            name: 'desktop_ui:inspect',
            description: 'Listar ventanas activas de Windows',
            workspacePath,
            parameters: { mode: 'inspect' },
            requestId,
            toolName
          });
          break;
        }

        case 'desktop_ui_act': {
          result = await this.runExecutorAction({
            executorId: 'desktop_ui_pilot',
            name: `desktop_ui:${String(toolArgs?.action || 'act')}`,
            description: `Ejecutar paso visual guiado (${toolArgs?.action || ''})`,
            workspacePath,
            parameters: {
              mode: 'act',
              action: toolArgs?.action,
              windowTitle: toolArgs?.windowTitle,
              x: toolArgs?.x,
              y: toolArgs?.y,
              text: toolArgs?.text,
              keys: toolArgs?.keys
            },
            requestId,
            toolName
          });
          break;
        }

        case 'wellbeing_anti_burnout_audit': {
          const cfgMgr = serviceRegistry.has('core:config-manager')
            ? serviceRegistry.get<any>('core:config-manager')
            : null;
          const antiBurnoutOptIn =
            cfgMgr?.get?.('userConsents')?.antiBurnoutEnabled === true ||
            Boolean(toolArgs?.forceCheck);
          const userId = await this.resolveActiveUserId();
          result = await runLiveAntiBurnoutAudit({
            enabled: antiBurnoutOptIn,
            dateIso: toolArgs?.dateIso ? String(toolArgs.dateIso) : undefined,
            userId
          });
          break;
        }

        case 'continuity_vault_manage': {
          const op = String(toolArgs?.operation || 'meta').toLowerCase();
          if (op === 'meta') {
            result = continuityVaultService.getMetadata();
            break;
          }
          if (op === 'generate_phrase') {
            result = {
              phrase12Words: generateRecoveryPhrase12(),
              note: 'Guarda esta frase en papel o lugar seguro fuera del ordenador. Sin ella no podrá abrirse la bóveda.'
            };
            break;
          }
          if (op === 'seal') {
            result = continuityVaultService.sealContinuityVault({
              phrase12Words: String(toolArgs?.phrase12Words || ''),
              payload: {
                ownerName: String(toolArgs?.ownerName || 'Propietario'),
                trustedContactName: String(toolArgs?.trustedContactName || ''),
                trustedContactChannel: String(toolArgs?.trustedContactChannel || ''),
                emergencyInstructions: String(toolArgs?.emergencyInstructions || ''),
                activeAccounts: Array.isArray(toolArgs?.activeAccounts) ? toolArgs.activeAccounts : [],
                recurringObligations: Array.isArray(toolArgs?.recurringObligations) ? toolArgs.recurringObligations : []
              }
            });
            break;
          }
          if (op === 'unlock') {
            result = continuityVaultService.unlockContinuityVault(String(toolArgs?.phrase12Words || ''));
            break;
          }
          throw new Error(`Operación de Bóveda de Continuidad no soportada: "${op}".`);
        }

        case 'security_redteam_audit': {
          const scope = String(toolArgs?.scope || 'redteam').toLowerCase() === 'full' ? 'full' : 'redteam';
          result = await runSecurityRedTeamAudit({ scope });
          break;
        }

        default:
          throw new Error(`Herramienta "${toolName}" no reconocida.`);
      }

      const durationMs = Date.now() - startMs;
      if (requestId && isUntrustedExternalTool(toolName)) {
        turnTaintRegistry.markTainted(requestId, toolName);
      }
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
    try {
      if (!serviceRegistry.has('core:config-manager')) {
        return true;
      }
      const cfgMgr = serviceRegistry.get<any>('core:config-manager');
      return cfgMgr?.get?.('userConsents')?.adaptiveUserModel !== false;
    } catch {
      return true;
    }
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

  private static resolveAuthorizedRoots(workspacePath: string): string[] {
    let configuredExtras: unknown;
    try {
      if (serviceRegistry.has('core:config-manager')) {
        const cfgMgr = serviceRegistry.get<any>('core:config-manager');
        configuredExtras = cfgMgr?.get?.('authorizedFolders');
      }
    } catch {}
    const extras = Array.isArray(configuredExtras) ? configuredExtras : [];
    const sessionFolders = Array.from(this.sessionAuthorizedWriteFolders);
    return [workspacePath, ...extras, ...sessionFolders].filter((p) => typeof p === 'string' && p.trim().length > 0);
  }

  /**
   * Resuelve y valida estrictamente la ruta dentro de las carpetas autorizadas.
   */
  private static resolveSafePath(
    workspacePath: string,
    relativePath: string,
    operation: 'read' | 'write' | 'delete' | 'list' = 'read'
  ): string {
    const checked = resolveSafeWorkspacePath({
      targetPath: relativePath,
      workspacePath,
      authorizedRoots: this.resolveAuthorizedRoots(workspacePath),
      operation
    });
    return checked.canonicalPath;
  }
}
