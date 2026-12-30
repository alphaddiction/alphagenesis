const fs = require('fs');
const os = require('os');
const path = require('path');
const { pathToFileURL } = require('url');
const { z } = require('zod');
const {
  assertNotBlockedSensitivePath,
  buildAuthorizedRoots,
  resolveCanonicalPath,
  resolveSafeWorkspacePath
} = require('../../../core/security-os/path-guard');
const {
  isReadableHumanDocumentExtension,
  isInsideStandardUserDocumentFolder
} = require('../../../core/security-os/document-finder');

/**
 * Verifica que el origen pertenezca estrictamente al servidor local loopback de Alpha.
 */
function isLoopbackAppOrigin(rawUrl, getAppPort) {
  if (!rawUrl || typeof rawUrl !== 'string') return false;
  try {
    const parsed = new URL(rawUrl);
    const expectedPort = String(typeof getAppPort === 'function' ? getAppPort() : getAppPort);
    const validHost = parsed.hostname === '127.0.0.1' || parsed.hostname === 'localhost';
    return parsed.protocol === 'http:' && validHost && parsed.port === expectedPort;
  } catch {
    return false;
  }
}

/**
 * Comprueba recursivamente que ningún argumento de cadena incluya bytes nulos (`\0`).
 */
function assertNoNullBytes(value, depth = 0) {
  if (depth > 8 || value === null || value === undefined) return;
  if (typeof value === 'string') {
    if (value.includes('\0')) {
      throw new Error('Carga IPC rechazada: contiene caracteres nulos inválidos.');
    }
    return;
  }
  if (Array.isArray(value)) {
    for (let i = 0; i < value.length && i < 250; i++) {
      assertNoNullBytes(value[i], depth + 1);
    }
    return;
  }
  if (typeof value === 'object') {
    const keys = Object.keys(value);
    for (let i = 0; i < keys.length && i < 200; i++) {
      assertNoNullBytes(value[keys[i]], depth + 1);
    }
  }
}

const IPC_PAYLOAD_SCHEMAS = {
  'save-config': z.tuple([z.record(z.string(), z.unknown())]),
  'get-genesis-doc-content': z.tuple([
    z
      .string()
      .min(1)
      .max(200)
      .refine(
        (v) => !v.includes('..') && !v.includes('/') && !v.includes('\\') && v.endsWith('.md'),
        'Nombre de documento Markdown inválido.'
      )
  ]),
  'alpha-core-chat': z.tuple([
    z.object({
      message: z.string().min(1).max(100000),
      history: z.array(z.unknown()).nullish()
    })
  ]),
  'alpha-core-chat-stream': z.tuple([
    z.object({
      requestId: z.string().min(1).max(160),
      message: z.string().min(1).max(100000),
      history: z.array(z.unknown()).nullish(),
      workspaceDir: z.string().max(1024).nullish()
    })
  ]),
  'action-approval-respond': z.tuple([
    z.object({
      approvalId: z.string().min(1).max(160),
      decision: z.enum(['deny', 'allow_once', 'allow_session'])
    })
  ]),
  'execute-action': z.tuple([z.record(z.string(), z.unknown())]),
  'action-register': z.tuple([
    z.object({
      executorId: z.enum([
        'filesystem',
        'shell',
        'browser',
        'notification',
        'clipboard',
        'office',
        'notion',
        'google_workspace',
        'screen_capture',
        'image'
      ]),
      name: z.string().min(1).max(200),
      description: z.string().max(2000).nullish(),
      parameters: z.record(z.string(), z.unknown()).nullish(),
      workspaceId: z.string().max(512).nullish(),
      planId: z.string().max(200).nullish(),
      goalId: z.string().max(200).nullish(),
      requestId: z.string().max(200).nullish(),
      metadata: z.record(z.string(), z.unknown()).nullish()
    })
  ]),
  'action-execute': z.tuple([z.string().min(1).max(200)]),
  'fs-read-file': z.tuple([z.string().min(1).max(1024)]),
  'fs-write-file': z.tuple([
    z.object({
      path: z.string().min(1).max(1024),
      content: z.string()
    })
  ]),
  'fs-delete': z.tuple([z.string().min(1).max(1024)]),
  'fs-list-directory': z.tuple([z.string().max(1024).nullish()]).or(z.tuple([])),
  'fs-search-files': z.tuple([z.string().max(512)]),
  'cloud-gateway-test': z.tuple([
    z.object({
      url: z.string().max(1024).nullish(),
      token: z.string().max(1024).nullish()
    })
  ]),
  'cloud-admin-verify': z
    .tuple([
      z
        .object({
          gatewayUrl: z.string().max(1024).nullish(),
          adminSecret: z.string().max(1024).nullish()
        })
        .nullish()
    ])
    .or(z.tuple([])),
  'cloud-admin-revoke-token': z.tuple([
    z
      .object({
        id: z.string().min(1).max(256).nullish(),
        token: z.string().min(1).max(512).nullish()
      })
      .refine((v) => Boolean(v.id || v.token), 'Debes indicar un id o token a revocar.')
  ]),
  'notion-connect': z.tuple([
    z.object({
      token: z.string().min(1).max(1024)
    })
  ]),
  'google-save-oauth-app': z.tuple([
    z.object({
      clientId: z.string().max(512).nullish(),
      clientSecret: z.string().max(512).nullish()
    })
  ]),
  'select-directory': z
    .tuple([
      z
        .object({
          title: z.string().max(200).nullish(),
          defaultPath: z.string().max(1024).nullish()
        })
        .nullish()
    ])
    .or(z.tuple([])),
  'select-file': z
    .tuple([
      z
        .object({
          title: z.string().max(200).nullish(),
          defaultPath: z.string().max(1024).nullish(),
          multiple: z.boolean().nullish()
        })
        .nullish()
    ])
    .or(z.tuple([])),
  'select-profile-avatar': z.tuple([]),
  'authorize-dropped-files': z.tuple([
    z.object({
      filePaths: z.array(z.string().min(1).max(1024)).min(1).max(20)
    })
  ]),
  'security-emergency-freeze': z
    .tuple([
      z
        .object({
          reason: z.string().max(400).nullish()
        })
        .nullish()
    ])
    .or(z.tuple([])),
  'security-emergency-unfreeze': z.tuple([]),
  'voice-speech-get-preferences': z.tuple([]),
  'voice-speech-update-preferences': z.tuple([z.record(z.string(), z.unknown())]),
  'open-authorized-path': z.tuple([
    z.object({
      targetPath: z.string().min(1).max(1024),
      revealFolder: z.boolean().optional()
    })
  ]),
  'security-emergency-status': z.tuple([]),
  'memory-list': z
    .tuple([
      z
        .object({
          workspaceId: z.string().max(512).nullish(),
          category: z.string().max(80).nullish(),
          query: z.string().max(300).nullish()
        })
        .nullish()
    ])
    .or(z.tuple([])),
  'memory-update': z.tuple([
    z.object({
      id: z.string().min(1).max(200),
      title: z.string().max(300).nullish(),
      content: z.string().min(1).max(50000),
      tags: z.array(z.string().max(64)).max(25).nullish()
    })
  ]),
  'memory-delete': z.tuple([z.string().min(1).max(200)]),
  'memory-clear-all': z
    .tuple([
      z
        .object({
          workspaceId: z.string().max(512).nullish()
        })
        .nullish()
    ])
    .or(z.tuple([])),
  'cloud-plan-status': z
    .tuple([
      z
        .object({
          url: z.string().max(1024).nullish(),
          token: z.string().max(1024).nullish()
        })
        .nullish()
    ])
    .or(z.tuple([])),
  'copy-text-to-clipboard': z.tuple([z.union([z.string(), z.number()])]),
  'window-control': z.tuple([z.enum(['minimize', 'hide-to-tray', 'show'])]),
  'auth-gate-status': z.tuple([]),
  'auth-gate-activate': z.tuple([
    z.object({
      username: z.string().trim().min(2).max(120),
      email: z.string().trim().email().max(254),
      password: z.string().min(8).max(512),
      activationToken: z.string().trim().min(4).max(512),
      rememberSession: z.boolean().optional()
    })
  ]),
  'auth-gate-login': z.tuple([
    z.object({
      identifier: z.string().trim().min(1).max(254),
      password: z.string().min(1).max(512),
      rememberSession: z.boolean().optional()
    })
  ]),
  'auth-gate-recover': z.tuple([
    z.object({
      identifier: z.string().trim().min(1).max(254),
      recoveryWords: z.union([
        z.string().trim().min(1).max(1024),
        z.array(z.string().trim().min(1).max(64)).min(1).max(24)
      ]),
      newPassword: z.string().min(8).max(512)
    })
  ]),
  'auth-gate-revoke-lock': z.tuple([
    z.object({
      identifier: z.string().trim().min(1).max(254),
      recoveryWords: z.union([
        z.string().trim().min(1).max(1024),
        z.array(z.string().trim().min(1).max(64)).min(1).max(24)
      ])
    })
  ]),
  'auth-gate-logout': z.tuple([]),
  'auth-gate-issue-token': z
    .tuple([
      z
        .object({
          plan: z.enum(['free', 'pro', 'enterprise']).optional(),
          note: z.string().max(300).nullish(),
          allowBootstrap: z.boolean().optional()
        })
        .nullish()
    ])
    .or(z.tuple([])),
  'auth-gate-list-tokens': z.tuple([]),
  'app-update-get-state': z.tuple([]),
  'app-update-check': z
    .tuple([z.string().max(1024).nullish()])
    .or(z.tuple([])),
  'app-update-download': z.tuple([]),
  'app-update-install': z.tuple([]),
  'discord-connect': z
    .tuple([
      z
        .object({
          token: z.string().max(1024).nullish(),
          workspaceDir: z.string().max(1024).nullish()
        })
        .nullish()
    ])
    .or(z.tuple([])),
  'office-preview-file': z.tuple([
    z.object({
      targetPath: z.string().trim().min(1).max(1024),
      sheetName: z.string().max(120).nullish()
    })
  ]),
  'office-update-excel-cell': z.tuple([
    z
      .object({
        targetPath: z.string().trim().min(1).max(1024),
        sheetName: z.string().max(120).nullish(),
        cell: z.string().trim().min(1).max(32).nullish(),
        value: z.union([z.string().max(20000), z.number(), z.boolean(), z.null()]).optional(),
        updates: z
          .array(
            z.object({
              cell: z.string().trim().min(1).max(32),
              value: z.union([z.string().max(20000), z.number(), z.boolean(), z.null()]),
              numFmt: z.string().max(120).nullish()
            })
          )
          .max(500)
          .optional()
      })
      .refine((v) => Boolean(v.cell || (Array.isArray(v.updates) && v.updates.length > 0)), 'Indica celda o lista de cambios.')
  ]),
  'whatsapp-cloud-save': z.tuple([
    z.object({
      phoneNumberId: z.string().trim().min(3).max(120),
      accessToken: z.string().max(2048),
      enabled: z.boolean().optional()
    })
  ]),
  'whatsapp-cloud-disconnect': z.tuple([]),
  'academy-list': z.tuple([]),
  'academy-upsert-course': z.tuple([
    z
      .object({
        courseId: z.string().max(160).nullish(),
        id: z.string().max(160).nullish(),
        title: z.string().trim().min(1).max(200),
        category: z.string().max(120).nullish(),
        description: z.string().max(4000).nullish()
      })
      .passthrough()
  ]),
  'academy-add-rule': z.tuple([
    z
      .object({
        courseId: z.string().max(160).nullish(),
        title: z.string().trim().min(1).max(240),
        content: z.string().trim().min(1).max(12000),
        category: z.string().max(120).nullish(),
        status: z.enum(['pending', 'approved', 'rejected']).optional(),
        sourceType: z.string().max(80).nullish()
      })
      .passthrough()
  ]),
  'academy-review-rule': z.tuple([
    z.object({
      ruleId: z.string().trim().min(1).max(160),
      decision: z.enum(['approve', 'reject', 'edit']),
      patch: z
        .object({
          title: z.string().max(240).optional(),
          content: z.string().max(12000).optional(),
          category: z.string().max(120).optional()
        })
        .optional()
    })
  ]),
  'academy-delete-rule': z.tuple([z.string().trim().min(1).max(160)]),
  'academy-import-text': z.tuple([
    z.object({
      courseTitle: z.string().trim().min(1).max(200),
      rawText: z.string().trim().min(1).max(200000),
      category: z.string().max(120).nullish(),
      autoApprove: z.boolean().nullish()
    })
  ]),
  'academy-roleplay-eval': z.tuple([
    z.object({
      courseId: z.string().max(160).nullish(),
      scenario: z.string().trim().min(1).max(4000),
      responseDraft: z.string().trim().min(1).max(8000)
    })
  ]),
  'user-model-clone-style': z.tuple([
    z.object({
      samples: z.array(z.string().max(20000)).min(1).max(30)
    })
  ]),
  'time-machine-list': z
    .tuple([
      z
        .object({
          targetPath: z.string().max(1024).nullish(),
          limit: z.number().int().min(1).max(200).nullish()
        })
        .nullish()
    ])
    .or(z.tuple([])),
  'time-machine-diff': z.tuple([z.object({ snapshotId: z.string().trim().min(1).max(160) })]),
  'time-machine-undo': z.tuple([z.object({ snapshotId: z.string().trim().min(1).max(160) })]),
  'missions-list': z.tuple([]),
  'missions-upsert': z.tuple([
    z
      .object({
        missionId: z.string().max(160).nullish(),
        id: z.string().max(160).nullish(),
        title: z.string().trim().min(1).max(200),
        prompt: z.string().trim().min(1).max(8000),
        scheduleType: z.string().max(64).nullish(),
        timeHHmm: z.string().max(16).nullish(),
        dailyTimeHHmm: z.string().max(16).nullish(),
        intervalMinutes: z.number().min(1).max(43200).nullish(),
        enabled: z.boolean().optional()
      })
      .passthrough()
  ]),
  'missions-delete': z.tuple([z.string().trim().min(1).max(160)]),
  'missions-run-now': z.tuple([z.string().trim().min(1).max(160)]),
  'custom-skills-list': z.tuple([]),
  'custom-skills-upsert': z.tuple([
    z
      .object({
        skillId: z.string().max(160).nullish(),
        id: z.string().max(160).nullish(),
        name: z.string().trim().min(1).max(160),
        triggerPhrase: z.string().max(240).nullish(),
        stepsTemplate: z.array(z.string().max(1000)).max(30).optional(),
        steps: z.array(z.string().max(1000)).max(30).optional(),
        enabled: z.boolean().optional()
      })
      .passthrough()
  ]),
  'custom-skills-delete': z.tuple([z.string().trim().min(1).max(160)]),
  'financial-radar-scan': z.tuple([
    z.object({
      mode: z.enum(['monthly_gaps', 'subscriptions_anomalies']),
      targetMonth: z.string().max(32).nullish(),
      rawText: z.string().max(200000).nullish(),
      entries: z.array(z.unknown()).max(1000).nullish()
    })
  ]),
  'shield-analyze': z.tuple([
    z.object({
      kind: z.enum(['iban_phishing', 'contract_diff', 'contradictions', 'legal_fine_print', 'council']),
      payload: z.record(z.string(), z.unknown())
    })
  ]),
  'wellbeing-audit-burnout': z
    .tuple([
      z
        .object({
          dateIso: z.string().max(64).nullish(),
          forceCheck: z.boolean().nullish()
        })
        .nullish()
    ])
    .or(z.tuple([])),
  'continuity-vault-meta': z.tuple([]),
  'continuity-vault-generate-phrase': z.tuple([]),
  'continuity-vault-seal': z.tuple([
    z.object({
      phrase12Words: z.string().trim().min(12).max(1024),
      ownerName: z.string().max(160).nullish(),
      trustedContactName: z.string().max(160).nullish(),
      trustedContactChannel: z.string().max(240).nullish(),
      emergencyInstructions: z.string().max(12000).nullish(),
      activeAccounts: z.array(z.record(z.string(), z.unknown())).max(100).optional(),
      recurringObligations: z.array(z.record(z.string(), z.unknown())).max(100).optional()
    })
  ]),
  'continuity-vault-unlock': z.tuple([
    z.object({
      phrase12Words: z.string().trim().min(12).max(1024)
    })
  ])
};

/**
 * Valida origen del frame remitente (solo mainFrame loopback autorizado) y esquema Zod del canal IPC.
 */
function assertAuthorizedIpcEvent(event, channel, args, getAppPort) {
  const sender = event && event.sender;
  if (!sender || (typeof sender.isDestroyed === 'function' && sender.isDestroyed())) {
    throw new Error(`IPC bloqueado en "${channel}": remitente inválido.`);
  }

  if (sender.mainFrame && event.senderFrame && event.senderFrame !== sender.mainFrame) {
    throw new Error(`IPC bloqueado en "${channel}": las llamadas desde subframes no están permitidas.`);
  }

  const senderUrl =
    (event.senderFrame && event.senderFrame.url) ||
    (typeof sender.getURL === 'function' ? sender.getURL() : '');

  if (!isLoopbackAppOrigin(senderUrl, getAppPort)) {
    throw new Error(`IPC bloqueado en "${channel}": origen no autorizado (${senderUrl || 'vacío'}).`);
  }

  assertNoNullBytes(args);

  const schema = IPC_PAYLOAD_SCHEMAS[channel];
  if (schema) {
    const parsed = schema.safeParse(args);
    if (!parsed.success) {
      const detail = parsed.error?.issues?.[0]?.message || 'Parámetros IPC inválidos.';
      throw new Error(`IPC "${channel}" rechazado: ${detail}`);
    }
  }
}

/**
 * Envuelve `ipcMain.handle` e `ipcMain.on` para aplicar autorización de origen y validación Zod
 * automáticamente sobre todos los canales registrados.
 */
function installAuthorizedIpcGuard(ipcMain, getAppPort) {
  if (!ipcMain || ipcMain.__alphaSecurityWrapped) return;
  ipcMain.__alphaSecurityWrapped = true;

  const originalHandle = ipcMain.handle.bind(ipcMain);
  const originalOn = ipcMain.on.bind(ipcMain);

  ipcMain.handle = (channel, listener) => {
    return originalHandle(channel, async (event, ...args) => {
      assertAuthorizedIpcEvent(event, channel, args, getAppPort);
      return await listener(event, ...args);
    });
  };

  ipcMain.on = (channel, listener) => {
    return originalOn(channel, (event, ...args) => {
      try {
        assertAuthorizedIpcEvent(event, channel, args, getAppPort);
      } catch (err) {
        console.warn(`[IPC Security] Evento "${channel}" bloqueado:`, err?.message || err);
        return;
      }
      return listener(event, ...args);
    });
  };
}

/**
 * Resuelve de forma segura un documento dentro de `docs/PROJECT_GENESIS`.
 */
function resolveSafeGenesisDocPath(docsDir, fileName) {
  const cleanName = String(fileName || '').trim();
  if (!cleanName || cleanName.includes('..') || cleanName.includes('/') || cleanName.includes('\\')) {
    throw new Error('Acceso denegado: nombre de documento inválido.');
  }
  const baseRoot = path.resolve(docsDir);
  const resolved = path.resolve(baseRoot, cleanName);
  const prefix = process.platform === 'win32'
    ? baseRoot.toLowerCase() + path.sep
    : baseRoot + path.sep;
  const compareTarget = process.platform === 'win32' ? resolved.toLowerCase() : resolved;
  if (!compareTarget.startsWith(prefix) || !cleanName.endsWith('.md')) {
    throw new Error('Acceso denegado: ruta fuera de docs/PROJECT_GENESIS.');
  }
  return resolved;
}

/**
 * Adjunta protecciones de navegación, popups y webview a una BrowserWindow de Electron.
 */
function attachWindowSecurityGuards(win, getAppPort, options = {}) {
  if (!win || !win.webContents) return;
  const wc = win.webContents;

  const allowedBootUrl = options.bootHtmlPath
    ? pathToFileURL(path.resolve(options.bootHtmlPath)).href.toLowerCase()
    : '';

  wc.on('will-attach-webview', (event) => {
    event.preventDefault();
  });

  wc.setWindowOpenHandler(() => {
    return { action: 'deny' };
  });

  wc.on('will-navigate', (event, targetUrl) => {
    if (options.isBootWindow) {
      const normalized = String(targetUrl || '').split('#')[0].split('?')[0].toLowerCase();
      if (!allowedBootUrl || normalized !== allowedBootUrl) {
        console.warn('[Window Security] Navegación bloqueada en bootWindow:', targetUrl);
        event.preventDefault();
      }
      return;
    }

    if (!isLoopbackAppOrigin(targetUrl, getAppPort)) {
      console.warn('[Window Security] Navegación externa bloqueada en mainWindow:', targetUrl);
      event.preventDefault();
    }
  });
}

/**
 * Construye una política CSP de defensa en profundidad para la interfaz local de Alpha.
 */
function buildDesktopCspHeader({ appPort, isPackaged }) {
  const port = String(appPort || '3001');
  const scriptDirectives = isPackaged
    ? "script-src 'self' 'unsafe-inline'"
    : "script-src 'self' 'unsafe-inline' 'unsafe-eval'";
  const connectDirectives = isPackaged
    ? "connect-src 'self'"
    : `connect-src 'self' ws://127.0.0.1:${port} ws://localhost:${port}`;

  return [
    "default-src 'self'",
    scriptDirectives,
    "style-src 'self' 'unsafe-inline'",
    "img-src 'self' data: blob:",
    "font-src 'self' data:",
    "media-src 'self' data: blob:",
    connectDirectives,
    "frame-ancestors 'none'",
    "base-uri 'self'",
    "object-src 'none'"
  ].join('; ');
}

/**
 * Comprueba si una ruta apunta exactamente al directorio personal raíz (`os.homedir()`).
 */
function isHomeDirectoryPath(candidatePath) {
  if (!candidatePath || typeof candidatePath !== 'string' || !candidatePath.trim()) return false;
  const normCandidate = resolveCanonicalPath(candidatePath).replace(/[\\/]+$/, '');
  const normHome = resolveCanonicalPath(os.homedir()).replace(/[\\/]+$/, '');
  return process.platform === 'win32'
    ? normCandidate.toLowerCase() === normHome.toLowerCase()
    : normCandidate === normHome;
}

/**
 * Valida una ruta candidata para configurarse como carpeta de trabajo.
 */
function validateWorkspaceDirectoryCandidate(candidateDir, options = {}) {
  const clean = String(candidateDir || '').trim();
  if (!clean) {
    throw new Error('Debes indicar una carpeta de trabajo válida.');
  }
  if (clean.includes('\0')) {
    throw new Error('Ruta de workspace inválida.');
  }
  if (/^\\\\/.test(clean)) {
    throw new Error('Acceso denegado: no se permiten rutas de red UNC como workspace.');
  }

  const canonical = resolveCanonicalPath(clean);
  assertNotBlockedSensitivePath(canonical, 'list');

  const parsedRoot = path.parse(canonical).root;
  const cmpCanonical = process.platform === 'win32' ? canonical.toLowerCase() : canonical;
  const cmpRoot = process.platform === 'win32' ? parsedRoot.toLowerCase() : parsedRoot;
  if (cmpCanonical === cmpRoot) {
    throw new Error('Por seguridad no se puede usar la raíz completa de la unidad como workspace.');
  }

  if (fs.existsSync(canonical)) {
    const stat = fs.statSync(canonical);
    if (!stat.isDirectory()) {
      throw new Error('La ruta elegida para el workspace debe ser una carpeta existente o nueva.');
    }
  }

  if (isHomeDirectoryPath(canonical) && options.allowHomeDirectory !== true) {
    throw new Error(
      'Usar tu directorio personal completo como workspace requiere autorización explícita del usuario.'
    );
  }

  return canonical;
}

/**
 * Valida en Main que un `workspaceDir` recibido por IPC esté contenido dentro del espacio autorizado
 * por la configuración local, sin confiar jamás en la ruta enviada por el renderer como permiso.
 */
function resolveAuthorizedWorkspaceForIpc(candidateWorkspace, currentConfig, defaultWorkspaceDir) {
  const cfg = currentConfig || {};
  const rawConfigured =
    typeof cfg.workspaceDir === 'string' && cfg.workspaceDir.trim() ? cfg.workspaceDir.trim() : '';

  let primaryWorkspace = defaultWorkspaceDir;
  if (rawConfigured) {
    const allowedHome = cfg.homeWorkspaceAuthorized === true;
    if (!isHomeDirectoryPath(rawConfigured) || allowedHome) {
      try {
        primaryWorkspace = validateWorkspaceDirectoryCandidate(rawConfigured, {
          allowHomeDirectory: allowedHome
        });
      } catch {
        primaryWorkspace = defaultWorkspaceDir;
      }
    }
  }

  const authorizedFolders = Array.isArray(cfg.authorizedFolders)
    ? cfg.authorizedFolders.filter((f) => typeof f === 'string' && f.trim())
    : [];
  const authorizedRoots = buildAuthorizedRoots(primaryWorkspace, authorizedFolders);

  const requested = typeof candidateWorkspace === 'string' ? candidateWorkspace.trim() : '';
  if (!requested) {
    return primaryWorkspace;
  }

  const check = resolveSafeWorkspacePath({
    targetPath: requested,
    workspacePath: primaryWorkspace,
    authorizedRoots,
    operation: 'list'
  });
  return check.canonicalPath;
}

const MAIN_FOLDER_GRANT_TTL_MS = 10 * 60 * 1000;
const mainFolderGrants = new Map();

function normalizeFolderKey(canonicalDir) {
  const clean = path.resolve(String(canonicalDir || '')).replace(/[\\/]+$/, '');
  return process.platform === 'win32' ? clean.toLowerCase() : clean;
}

/**
 * Registra en Main un permiso temporal de carpeta tras interacción directa con diálogos nativos.
 */
function issueMainFolderPermission(canonicalDir, options = {}) {
  const key = normalizeFolderKey(canonicalDir);
  const ttlMs = Number(options.ttlMs) > 0 ? Number(options.ttlMs) : MAIN_FOLDER_GRANT_TTL_MS;
  mainFolderGrants.set(key, {
    canonicalPath: path.resolve(canonicalDir),
    homeConfirmed: options.homeConfirmed === true,
    source: options.source || 'native-confirm',
    expiresAt: Date.now() + ttlMs
  });
}

function hasValidMainFolderPermission(canonicalDir, options = {}) {
  const key = normalizeFolderKey(canonicalDir);
  const grant = mainFolderGrants.get(key);
  if (!grant) return false;
  if (Date.now() > grant.expiresAt) {
    mainFolderGrants.delete(key);
    return false;
  }
  if (options.requireHomeConfirmed && grant.homeConfirmed !== true) {
    return false;
  }
  return true;
}

function clearMainFolderPermissions() {
  mainFolderGrants.clear();
}

/**
 * Valida y autoriza en Main una carpeta candidata para `workspaceDir` o `authorizedFolders`.
 * Ignora booleanos provenientes del renderer: exige permiso previo en config de Main (validado),
 * selección directa del usuario en `select-directory` (para subcarpetas concretas) o confirmación
 * nativa ejecutada en el propio proceso Main (`confirmInMain`).
 */
async function authorizeWorkspaceOrFolderInMain(candidateDir, options = {}) {
  const canonicalPath = validateWorkspaceDirectoryCandidate(candidateDir, {
    allowHomeDirectory: true
  });
  const isHome = isHomeDirectoryPath(canonicalPath);
  const targetKey = normalizeFolderKey(canonicalPath);

  const cfg = options.currentConfig || {};
  const defaultDir = options.defaultWorkspaceDir ? path.resolve(options.defaultWorkspaceDir) : '';
  const homePersistedInMain = cfg.homeWorkspaceAuthorized === true;

  const alreadyTrustedKeys = new Set();
  if (defaultDir && !isHomeDirectoryPath(defaultDir)) {
    alreadyTrustedKeys.add(normalizeFolderKey(defaultDir));
  }
  if (typeof cfg.workspaceDir === 'string' && cfg.workspaceDir.trim()) {
    try {
      const wsCanonical = validateWorkspaceDirectoryCandidate(cfg.workspaceDir, {
        allowHomeDirectory: homePersistedInMain
      });
      alreadyTrustedKeys.add(normalizeFolderKey(wsCanonical));
    } catch {}
  }
  if (Array.isArray(cfg.authorizedFolders)) {
    for (const entry of cfg.authorizedFolders) {
      if (typeof entry !== 'string' || !entry.trim()) continue;
      try {
        const entryCanonical = validateWorkspaceDirectoryCandidate(entry, {
          allowHomeDirectory: homePersistedInMain
        });
        alreadyTrustedKeys.add(normalizeFolderKey(entryCanonical));
      } catch {}
    }
  }

  if (alreadyTrustedKeys.has(targetKey)) {
    return {
      canonicalPath,
      isHome,
      homeConfirmedByMain: isHome && homePersistedInMain,
      source: 'persisted'
    };
  }

  if (hasValidMainFolderPermission(canonicalPath, { requireHomeConfirmed: isHome })) {
    return {
      canonicalPath,
      isHome,
      homeConfirmedByMain: isHome,
      source: 'main-grant'
    };
  }

  if (typeof options.confirmInMain !== 'function') {
    throw new Error(
      isHome
        ? 'Autorizar el directorio personal completo requiere confirmación nativa del proceso Main.'
        : `La carpeta "${canonicalPath}" requiere confirmación nativa en el proceso Main.`
    );
  }

  const confirmed = await options.confirmInMain({
    canonicalPath,
    isHome,
    kind: options.kind || 'workspace'
  });

  if (confirmed !== true) {
    throw new Error(
      isHome
        ? 'Autorización cancelada: el directorio personal completo requiere confirmación nativa explícita.'
        : `Autorización cancelada para la carpeta "${canonicalPath}".`
    );
  }

  issueMainFolderPermission(canonicalPath, {
    homeConfirmed: isHome,
    source: 'native-confirm'
  });

  return {
    canonicalPath,
    isHome,
    homeConfirmedByMain: isHome,
    source: 'native-confirm'
  };
}

const MAIN_FILE_READ_GRANT_TTL_MS = 30 * 60 * 1000;
const MAX_MAIN_FILE_READ_GRANTS = 50;
const MAX_ATTACHED_DOCUMENT_BYTES = 50 * 1024 * 1024;
const mainFileReadGrants = new Map();

/**
 * Valida en Electron Main que un documento adjuntado o arrastrado es un archivo humano seguro
 * (no directorio, no enlace simbólico con extensión falsa, no ruta del sistema/credenciales,
 * ni ejecutables o scripts).
 */
function validateAttachedDocumentCandidate(candidatePath) {
  const raw = typeof candidatePath === 'string' ? candidatePath.trim() : '';
  if (!raw || raw.includes('\0')) {
    throw new Error('Ruta de documento adjunto inválida.');
  }
  const absInput = path.resolve(raw);
  if (!fs.existsSync(absInput)) {
    throw new Error(`El archivo "${path.basename(absInput)}" no existe.`);
  }
  const lstat = fs.lstatSync(absInput);
  const canonicalPath = resolveCanonicalPath(absInput);
  if (!fs.existsSync(canonicalPath)) {
    throw new Error(`El archivo "${path.basename(absInput)}" no es accesible.`);
  }
  const stat = fs.statSync(canonicalPath);
  if (!stat.isFile()) {
    throw new Error(`Solo se pueden adjuntar archivos individuales, no carpetas ("${path.basename(canonicalPath)}").`);
  }
  if (lstat.isSymbolicLink()) {
    const inputExt = path.extname(absInput).toLowerCase();
    const realExt = path.extname(canonicalPath).toLowerCase();
    if (inputExt && realExt && inputExt !== realExt) {
      throw new Error('Enlace simbólico rechazado por discrepancia de extensión.');
    }
  }
  assertNotBlockedSensitivePath(canonicalPath, 'read');
  if (!isReadableHumanDocumentExtension(canonicalPath)) {
    throw new Error(
      `Tipo de archivo no permitido para lectura directa ("${path.basename(canonicalPath)}"). Solo se aceptan documentos humanos (.pdf, .docx, .xlsx, .csv, .txt, .md, imágenes).`
    );
  }
  if (stat.size > MAX_ATTACHED_DOCUMENT_BYTES) {
    throw new Error(`El archivo "${path.basename(canonicalPath)}" supera el límite de 50 MB.`);
  }
  return {
    canonicalPath,
    name: path.basename(canonicalPath),
    ext: path.extname(canonicalPath).toLowerCase(),
    sizeBytes: stat.size
  };
}

function purgeExpiredFileReadGrants() {
  const now = Date.now();
  for (const [k, grant] of mainFileReadGrants.entries()) {
    if (!grant || now > grant.expiresAt) {
      mainFileReadGrants.delete(k);
    }
  }
}

function issueMainFileReadGrant(candidatePath, options = {}) {
  purgeExpiredFileReadGrants();
  const validated = validateAttachedDocumentCandidate(candidatePath);
  const key = normalizeFolderKey(validated.canonicalPath);
  if (mainFileReadGrants.size >= MAX_MAIN_FILE_READ_GRANTS && !mainFileReadGrants.has(key)) {
    const oldestKey = mainFileReadGrants.keys().next().value;
    if (oldestKey) mainFileReadGrants.delete(oldestKey);
  }
  const ttlMs = Number(options.ttlMs) > 0 ? Number(options.ttlMs) : MAIN_FILE_READ_GRANT_TTL_MS;
  mainFileReadGrants.set(key, {
    canonicalPath: validated.canonicalPath,
    source: options.source || 'file-picker',
    expiresAt: Date.now() + ttlMs
  });
  return validated;
}

function getMainAuthorizedReadFiles() {
  purgeExpiredFileReadGrants();
  return Array.from(mainFileReadGrants.values()).map((g) => g.canonicalPath);
}

function clearMainFileReadGrants() {
  mainFileReadGrants.clear();
}

const MAX_MAIN_CREATED_PATH_GRANTS = 100;
const mainCreatedPathGrants = new Set();
const BLOCKED_DIRECT_OPEN_EXTENSIONS = new Set([
  '.exe',
  '.dll',
  '.bat',
  '.cmd',
  '.ps1',
  '.psm1',
  '.vbs',
  '.vbe',
  '.wsf',
  '.hta',
  '.msi',
  '.scr',
  '.com',
  '.pif',
  '.lnk',
  '.js',
  '.jse',
  '.mjs',
  '.cjs',
  '.reg',
  '.jar'
]);

/**
 * Registra una ruta recién creada por Alpha para habilitar "Abrir archivo / Abrir carpeta" de forma segura.
 */
function recordAuthorizedCreatedPath(filePath, folderPath) {
  for (const candidate of [filePath, folderPath]) {
    if (typeof candidate === 'string' && candidate.trim()) {
      try {
        const canonical = resolveCanonicalPath(path.resolve(candidate.trim()));
        const key = normalizeFolderKey(canonical);
        if (mainCreatedPathGrants.size >= MAX_MAIN_CREATED_PATH_GRANTS && !mainCreatedPathGrants.has(key)) {
          const oldest = mainCreatedPathGrants.values().next().value;
          if (oldest) mainCreatedPathGrants.delete(oldest);
        }
        mainCreatedPathGrants.add(key);
      } catch {}
    }
  }
}

function clearMainCreatedPathGrants() {
  mainCreatedPathGrants.clear();
}

/**
 * Valida en Electron Main que un archivo o carpeta solicitado desde la UI es seguro para abrir/mostrar.
 * Bloquea secretos del sistema y la ejecución directa de scripts o binarios peligrosos.
 */
function resolveAuthorizedOpenPath(targetPath, revealFolder, options = {}) {
  const raw = typeof targetPath === 'string' ? targetPath.trim() : '';
  if (!raw || raw.includes('\0')) {
    throw new Error('Ruta inválida para abrir.');
  }
  if (/^\\\\/.test(raw)) {
    throw new Error('Acceso denegado: no se permiten rutas de red UNC.');
  }

  const canonicalTarget = resolveCanonicalPath(path.resolve(raw));
  assertNotBlockedSensitivePath(canonicalTarget, 'read');

  if (!fs.existsSync(canonicalTarget)) {
    throw new Error(`El archivo o carpeta ya no existe: ${path.basename(canonicalTarget)}`);
  }

  const targetKey = normalizeFolderKey(canonicalTarget);
  const authorizedByCreation = mainCreatedPathGrants.has(targetKey);
  let insideWorkspaceOrRoots = false;
  if (options.workspaceDir) {
    try {
      const checked = resolveSafeWorkspacePath({
        targetPath: canonicalTarget,
        workspacePath: options.workspaceDir,
        authorizedRoots: Array.isArray(options.authorizedFolders) ? options.authorizedFolders : undefined,
        operation: 'read'
      });
      insideWorkspaceOrRoots = Boolean(checked && checked.withinAuthorizedScope);
    } catch {}
  }
  const insidePersonalDocs = isInsideStandardUserDocumentFolder(canonicalTarget);

  if (!authorizedByCreation && !insideWorkspaceOrRoots && !insidePersonalDocs) {
    throw new Error('Acceso denegado: la ruta está fuera del espacio autorizado.');
  }

  const stat = fs.statSync(canonicalTarget);
  const ext = path.extname(canonicalTarget).toLowerCase();
  if (!revealFolder && stat.isFile() && BLOCKED_DIRECT_OPEN_EXTENSIONS.has(ext)) {
    throw new Error(`Por seguridad, no se pueden ejecutar archivos "${ext}" directamente desde el chat.`);
  }

  return {
    canonicalPath: canonicalTarget,
    isDirectory: stat.isDirectory()
  };
}

const ALLOWED_AVATAR_DATA_URL_RX = /^data:image\/(?:png|jpeg|jpg|webp);base64,[A-Za-z0-9+/=]+$/;

/**
 * Valida que una foto de perfil en formato Data URL sea únicamente raster seguro (PNG/JPEG/WebP)
 * y no supere un tamaño razonable para evitar inyección SVG o inflado de config.json.
 */
function validateProfileAvatarDataUrl(raw) {
  if (raw === '' || raw === null || raw === undefined) return '';
  if (typeof raw !== 'string') {
    throw new Error('Formato de foto de perfil inválido.');
  }
  const trimmed = raw.trim();
  if (!trimmed) return '';
  if (trimmed.length > 600000) {
    throw new Error('La foto de perfil es demasiado grande.');
  }
  if (!ALLOWED_AVATAR_DATA_URL_RX.test(trimmed)) {
    throw new Error('Solo se permiten imágenes PNG, JPG o WebP para la foto de perfil.');
  }
  return trimmed;
}

module.exports = {
  isLoopbackAppOrigin,
  assertAuthorizedIpcEvent,
  installAuthorizedIpcGuard,
  resolveSafeGenesisDocPath,
  attachWindowSecurityGuards,
  buildDesktopCspHeader,
  isHomeDirectoryPath,
  validateWorkspaceDirectoryCandidate,
  resolveAuthorizedWorkspaceForIpc,
  issueMainFolderPermission,
  hasValidMainFolderPermission,
  clearMainFolderPermissions,
  authorizeWorkspaceOrFolderInMain,
  validateAttachedDocumentCandidate,
  issueMainFileReadGrant,
  getMainAuthorizedReadFiles,
  clearMainFileReadGrants,
  recordAuthorizedCreatedPath,
  clearMainCreatedPathGrants,
  resolveAuthorizedOpenPath,
  validateProfileAvatarDataUrl
};
