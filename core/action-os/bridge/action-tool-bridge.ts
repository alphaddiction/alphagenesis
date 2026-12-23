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
import { desktopTimerService } from '../timers/desktop-timer-service';
import { agendaReminderService } from '../timers/agenda-reminder-service';
import { diagnosticsCollector } from '../../diagnostics';
import {
  capabilityPolicyEngine,
  isUntrustedExternalTool,
  turnTaintRegistry
} from '../../security-os/policy-engine';
import { resolveSafeWorkspacePath } from '../../security-os/path-guard';
import { findUserDocumentsSafe } from '../../security-os/document-finder';
import { emergencyModeManager } from '../../security-os/emergency-mode';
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

export class ActionToolBridge {
  private static approvalHandler: ToolApprovalHandler | null = null;
  private static sessionApprovedTools = new Set<string>();
  private static mainAuthorizedReadFiles = new Set<string>();

  public static setApprovalHandler(handler: ToolApprovalHandler | null): void {
    this.approvalHandler = handler;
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
    rawPath: unknown
  ): void {
    const filePath = typeof rawPath === 'string' ? rawPath.trim() : '';
    if (!filePath) return;
    const folderPath = kind === 'folder' ? filePath : path.dirname(filePath);
    eventBus.publish('action:created-file', {
      requestId,
      kind,
      filePath,
      fileName: path.basename(filePath) || filePath,
      folderPath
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
    imageGenerationEnabled?: boolean;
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
    requestId?: string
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

      const authorizedRoots = this.resolveAuthorizedRoots(workspacePath);
      const baseAuthorizedReadFiles = this.getAuthorizedReadFiles();
      const policy = capabilityPolicyEngine.evaluateTool({
        toolName,
        args: toolArgs,
        workspacePath,
        authorizedRoots,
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
        policy.allowSession && !policy.taintedTurn && this.sessionApprovedTools.has(toolName);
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
          arguments: toolArgs,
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
              authorizedReadFiles: effectiveAuthorizedReadFiles
            },
            requestId,
            toolName
          });
          break;
        }

        case 'filesystem_write': {
          this.syncFilesystemRoot(workspacePath);
          const targetPath =
            policy.resolvedPaths?.target?.canonicalPath ||
            this.resolveSafePath(workspacePath, toolArgs.path, 'write');
          result = await this.runExecutorAction({
            executorId: 'filesystem',
            name: `write:${path.basename(targetPath)}`,
            description: `Escritura de archivo ${targetPath}`,
            workspacePath,
            parameters: {
              operation: 'write',
              path: targetPath,
              content: toolArgs.content,
              authorizedRoots
            },
            requestId,
            toolName
          });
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
          const targetPath =
            policy.resolvedPaths?.target?.canonicalPath ||
            (toolArgs.path ? this.resolveSafePath(workspacePath, toolArgs.path, 'list') : workspacePath);
          result = await this.runExecutorAction({
            executorId: 'filesystem',
            name: `list:${path.basename(targetPath) || 'root'}`,
            description: `Listado de directorio ${targetPath}`,
            workspacePath,
            parameters: { operation: 'list', path: targetPath, authorizedRoots },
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
          const { memoryOS } = require('../../memory-os');
          const { pushSharedCloudMemory } = require('../../memory-os/cloud-memory-sync');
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
