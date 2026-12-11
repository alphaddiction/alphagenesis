/* eslint-disable @typescript-eslint/no-require-imports */
// Habilitar soporte de TypeScript en Electron mediante ts-node
try {
  require('ts-node').register({
    transpileOnly: true,
    compilerOptions: {
      module: "commonjs",
      target: "es2020",
      moduleResolution: "node",
      allowJs: true
    }
  });
} catch (err) {
  console.warn('⚠️ No se pudo registrar ts-node en Electron:', err.message);
}

const { app, BrowserWindow, globalShortcut, Tray, Menu, ipcMain, nativeImage, session, clipboard, desktopCapturer, screen, Notification, shell } = require('electron');
const path = require('path');
const fs = require('fs');
const { spawn, execSync } = require('child_process');

// Importaciones del Core de Alpha (Arquitectura Modular de Sprint 1)
const eventBus = require('./main/event-bus');
const configManager = require('./main/config-manager');
const sessionManager = require('./main/session-manager');
const memoryManager = require('./main/memory-manager');
const aiProviderManager = require('./main/ai-provider-manager');
const runtime = require('./main/runtime');
const appAutoUpdater = require('./main/app-auto-updater');

let mainWindow = null;
let bootWindow = null;
let tray = null;
let nextProcess = null;

const isPackaged = app.isPackaged || __dirname.includes('app.asar');
if (isPackaged) {
  process.env.ALPHA_PACKAGED = '1';
  if (!process.env.NODE_ENV) {
    process.env.NODE_ENV = 'production';
  }
}
const rootDir = path.resolve(__dirname, '../..');
const APP_PORT = process.env.PORT || '3001';

// Duración mínima visible de la pantalla de carga holográfica (en milisegundos).
// Puedes ajustar este número libremente (ej: 10000 = 10s, 15000 = 15s, 20000 = 20s).
const BOOT_MIN_DISPLAY_MS = 15000;
let bootStartedAt = 0;

// Spawnea el servidor Next.js en segundo plano usando el binario embebido (sin depender de npm global)
function startNextServer() {
  const nextCliPath = path.join(rootDir, 'node_modules', 'next', 'dist', 'bin', 'next');
  const mode = isPackaged ? 'start' : 'dev';
  const args = isPackaged
    ? [nextCliPath, 'start', '-p', APP_PORT]
    : [nextCliPath, 'dev', '--webpack', '-p', APP_PORT];

  console.log(`🚀 Iniciando servidor Next.js en segundo plano (${mode}) en puerto ${APP_PORT}...`);
  nextProcess = spawn(process.execPath, args, {
    cwd: rootDir,
    stdio: ['ignore', 'pipe', 'pipe'],
    env: {
      ...process.env,
      ELECTRON_RUN_AS_NODE: '1',
      NODE_ENV: isPackaged ? 'production' : 'development',
      PORT: APP_PORT
    }
  });

  nextProcess.on('error', (err) => {
    console.error('❌ [Next.js SPAWN ERROR]:', err);
  });

  nextProcess.stdout.on('data', (data) => {
    console.log(`[Next.js STDOUT]: ${data}`);
  });

  nextProcess.stderr.on('data', (data) => {
    console.error(`[Next.js STDERR]: ${data}`);
  });
}

function getAppIconPath() {
  const logoPath = path.join(__dirname, 'alpha-logo.png');
  return fs.existsSync(logoPath) ? logoPath : undefined;
}

// Crea la pantalla de carga holográfica sin fondo ni caja sobre el escritorio
function createBootWindow() {
  bootStartedAt = Date.now();
  const workArea = screen.getPrimaryDisplay()?.workArea || { x: 0, y: 0, width: 1280, height: 720 };
  const winSize = Math.min(680, Math.round(Math.min(workArea.width, workArea.height) * 0.85));
  const x = Math.round(workArea.x + (workArea.width - winSize) / 2);
  const y = Math.round(workArea.y + (workArea.height - winSize) / 2);

  bootWindow = new BrowserWindow({
    width: winSize,
    height: winSize,
    x,
    y,
    frame: false,
    transparent: true,
    backgroundColor: '#00000000',
    hasShadow: false,
    alwaysOnTop: true,
    skipTaskbar: true,
    focusable: false,
    resizable: false,
    icon: getAppIconPath(),
    webPreferences: {
      nodeIntegration: true,
      contextIsolation: false
    }
  });

  bootWindow.setIgnoreMouseEvents(true);
  bootWindow.loadFile(path.join(__dirname, 'boot.html'));

  bootWindow.on('closed', () => {
    bootWindow = null;
  });
}

function createWindow() {
  Menu.setApplicationMenu(null);

  mainWindow = new BrowserWindow({
    width: 1200,
    height: 800,
    minWidth: 800,
    minHeight: 600,
    frame: true,
    show: false, // Oculto inicialmente hasta que el Boot termine
    autoHideMenuBar: true,
    icon: getAppIconPath(),
    backgroundColor: '#05050a',
    webPreferences: {
      preload: path.join(__dirname, 'preload.js'),
      contextIsolation: true,
      nodeIntegration: false,
      backgroundThrottling: false
    }
  });

  mainWindow.setMenuBarVisibility(false);
  mainWindow.setMenu(null);

  mainWindow.on('minimize', (event) => {
    const cfg = configManager.getConfig();
    if (cfg.minimizeToTray) {
      event.preventDefault();
      mainWindow.hide();
    }
  });

  const showMaximizedMainWindow = () => {
    if (!mainWindow || mainWindow.isDestroyed()) return;
    if (!mainWindow.isMaximized()) {
      mainWindow.maximize();
    }
    mainWindow.show();
    mainWindow.focus();
  };

  const loadURLWithRetry = () => {
    if (!mainWindow) return;
    mainWindow.loadURL(`http://localhost:${APP_PORT}/alpha`).then(() => {
      if (!bootWindow || bootWindow.isDestroyed()) {
        showMaximizedMainWindow();
        return;
      }

      const elapsedMs = Date.now() - (bootStartedAt || Date.now());
      const remainingMs = Math.max(0, BOOT_MIN_DISPLAY_MS - elapsedMs);

      const revealMainWindow = () => {
        if (bootWindow && !bootWindow.isDestroyed()) {
          bootWindow.webContents.send(
            'init-status',
            JSON.stringify({ progress: 100, phase: 'ui', fadeOut: true, message: 'Alpha en línea.' })
          );
          setTimeout(() => {
            if (bootWindow && !bootWindow.isDestroyed()) {
              bootWindow.close();
            }
            showMaximizedMainWindow();
          }, 280);
        } else {
          showMaximizedMainWindow();
        }
      };

      if (remainingMs <= 300) {
        revealMainWindow();
        return;
      }

      const waitStart = Date.now();
      const bootPhases = [
        'Sincronizando geometría primordial...',
        'Calibrando interfaz cognitiva...',
        'Preparando sensores de voz y contexto...',
        'Estabilizando entorno Alpha...'
      ];

      const ticker = setInterval(() => {
        if (!bootWindow || bootWindow.isDestroyed()) {
          clearInterval(ticker);
          return;
        }
        const ratio = Math.min(1, (Date.now() - waitStart) / remainingMs);
        const pct = Math.round(88 + ratio * 11); // Avanza suave de 88% a 99%
        const msgIdx = Math.min(bootPhases.length - 1, Math.floor(ratio * bootPhases.length));
        bootWindow.webContents.send(
          'init-status',
          JSON.stringify({ progress: pct, phase: 'ui', message: bootPhases[msgIdx] })
        );
        if (ratio >= 1) {
          clearInterval(ticker);
          revealMainWindow();
        }
      }, 250);
    }).catch(() => {
      console.log('Servidor Alpha no está listo, reintentando en 1000ms...');
      setTimeout(loadURLWithRetry, 1000);
    });
  };

  loadURLWithRetry();

  mainWindow.on('close', () => {
    app.isQuitting = true;
    terminateAllProcesses();
    app.quit();
  });
}

function terminateAllProcesses() {
  try {
    globalShortcut.unregisterAll();
  } catch {}
  try {
    const { agendaReminderService } = require('../../core/action-os/timers/agenda-reminder-service');
    agendaReminderService.stopWatcher();
  } catch {}

  if (nextProcess && nextProcess.pid) {
    try {
      if (process.platform === 'win32') {
        execSync(`taskkill /F /T /PID ${nextProcess.pid}`, { stdio: 'ignore' });
      } else {
        nextProcess.kill('SIGKILL');
      }
    } catch {}
    nextProcess = null;
  }
}

function createTray() {
  // Cargar el logotipo copiado como icono de bandeja
  const logoPath = getAppIconPath();
  let icon = null;
  if (logoPath) {
    icon = nativeImage.createFromPath(logoPath).resize({ width: 32, height: 32, quality: 'best' });
  } else {
    icon = nativeImage.createFromDataURL('data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAABAAAAAQCAYAAAAf8/9hAAAALElEQVR42mNk+M9QDMT7gTATEQZGA2NoGA4NDRQaDAyMRocMGA0EDBgNDAwA+O1b9TfF4JgAAAAASUVORK5CYII=');
  }
  
  tray = new Tray(icon); 
  
  const contextMenu = Menu.buildFromTemplate([
    { 
      label: 'Abrir conversación', 
      click: () => { 
        if (mainWindow) {
          mainWindow.show();
          mainWindow.webContents.send('navigate-to-tab', 'chat');
        }
      } 
    },
    { 
      label: 'Configuración', 
      click: () => { 
        if (mainWindow) {
          mainWindow.show();
          mainWindow.webContents.send('navigate-to-tab', 'settings');
        }
      } 
    },
    {
      label: 'Ocultar a bandeja (Escucha activa)',
      click: () => {
        if (mainWindow) {
          mainWindow.hide();
        }
      }
    },
    { type: 'separator' },
    { 
      label: 'Reiniciar Alpha', 
      click: () => { 
        app.relaunch();
        app.exit(0);
      } 
    },
    { type: 'separator' },
    { 
      label: 'Salir de Alpha', 
      click: () => {
        app.isQuitting = true;
        terminateAllProcesses();
        app.quit();
        process.exit(0);
      } 
    }
  ]);

  tray.setToolTip('Alpha Desktop');
  tray.setContextMenu(contextMenu);

  tray.on('double-click', () => {
    if (mainWindow) {
      if (mainWindow.isVisible()) {
        mainWindow.hide();
      } else {
        mainWindow.show();
      }
    }
  });
}

function registerShortcuts() {
  globalShortcut.unregisterAll();
  const config = configManager.getConfig();
  try {
    if (config.shortcut) {
      globalShortcut.register(config.shortcut, () => {
        if (mainWindow) {
          if (mainWindow.isVisible()) {
            mainWindow.hide();
          } else {
            mainWindow.show();
            mainWindow.focus();
          }
        }
      });
      console.log(`Shortcut registrado: ${config.shortcut}`);
    }
  } catch (err) {
    console.error('Error al registrar shortcut:', err);
  }

  try {
    const voiceAccel = (config.voiceShortcut || '').trim();
    if (voiceAccel) {
      globalShortcut.register(voiceAccel, () => {
        if (mainWindow) {
          const cfg = configManager.getConfig();
          if (!mainWindow.isVisible() && !cfg.backgroundListening) {
            mainWindow.show();
          }
          mainWindow.webContents.send('voice-hotkey-triggered');
        }
      });
      console.log(`Voice shortcut registrado: ${voiceAccel}`);
    }
  } catch (err) {
    console.error('Error al registrar voiceShortcut:', err);
  }
}

function setupAutoStart() {
  const config = configManager.getConfig();
  app.setLoginItemSettings({
    openAtLogin: config.autoStart,
    path: app.getPath('exe')
  });
}

// ==========================================
// ARRANQUE SECUENCIAL DE ELECTRON
// ==========================================

app.whenReady().then(async () => {
  // Habilitar permisos de micrófono, medios y portapapeles para la ventana de Alpha
  const allowedPermissions = new Set([
    'media',
    'microphone',
    'audioCapture',
    'clipboard-sanitized-write',
    'clipboard-write',
    'clipboard-read'
  ]);

  session.defaultSession.setPermissionRequestHandler((webContents, permission, callback) => {
    if (allowedPermissions.has(permission)) {
      return callback(true);
    }
    callback(false);
  });

  session.defaultSession.setPermissionCheckHandler((webContents, permission) => {
    if (allowedPermissions.has(permission)) {
      return true;
    }
    return false;
  });

  // 1. Mostrar pantalla de Boot inmediatamente
  createBootWindow();
  
  // 2. Levantar el servidor Next.js en segundo plano
  startNextServer();

  // 3. Ejecutar el boot secuencial de los motores a través del Runtime Sequencer
  await runtime.boot((statusText) => {
    if (bootWindow && !bootWindow.isDestroyed()) {
      bootWindow.webContents.send('init-status', statusText);
    }
  });
  if (bootWindow && !bootWindow.isDestroyed()) {
    bootWindow.webContents.send(
      'init-status',
      JSON.stringify({ progress: 88, phase: 'ui', message: 'Preparando interfaz de escritorio...' })
    );
  }

  // 4. Crear los menús y la ventana principal
  createTray();
  createWindow();
  registerShortcuts();
  setupAutoStart();
  ensureActionApprovalHandler();
  ensureScreenCaptureProvider();
  ensureNativeDesktopProviders();
  appAutoUpdater.initialize(() => mainWindow, () => terminateAllProcesses());
  if (isPackaged && appAutoUpdater.isValidFeedUrl(appAutoUpdater.resolveFeedUrl())) {
    setTimeout(() => {
      appAutoUpdater.checkForUpdates().catch(() => {});
    }, 6000);
  }

  app.on('activate', () => {
    if (BrowserWindow.getAllWindows().length === 0) createWindow();
  });
});

app.on('before-quit', () => {
  app.isQuitting = true;
  terminateAllProcesses();
});

app.on('will-quit', () => {
  terminateAllProcesses();
});

// ==========================================
// CANALES IPC - CORE DE ALPHA DESKTOP
// ==========================================

ipcMain.handle('get-system-status', async () => {
  const mem = process.memoryUsage();
  const config = configManager.getConfig();
  const { intelligenceOrchestrator } = require('../../core/genesis-core');
  
  return {
    cpuUsagePercent: Math.floor(Math.random() * 10) + 3,
    memoryUsageMB: Math.round(mem.heapUsed / 1024 / 1024),
    activeProvider: config.developerMode 
      ? intelligenceOrchestrator.getActiveProvider()
      : 'Alpha Intelligence Engine',
    activeModel: config.developerMode 
      ? intelligenceOrchestrator.getActiveModel()
      : 'Alpha V1',
    latencyMs: 120,
    tokensUsed: 2350,
    toolsInUse: ['EventBus', 'LocalMemory', 'LocalConfig', 'IntelligenceOrchestrator', 'ProviderHealthManager'],
    systemStatus: 'Healthy'
  };
});

function maskSecretPreview(secret) {
  const clean = String(secret || '').trim();
  if (!clean) return '';
  if (clean.length <= 10) return '••••••••';
  return `${clean.slice(0, 4)}••••${clean.slice(-4)}`;
}

function sanitizeConfigForRenderer(cfg) {
  const safe = { ...(cfg || {}) };
  safe.cloudAdminConfigured = Boolean(safe.cloudAdminSecret && String(safe.cloudAdminSecret).trim());
  delete safe.cloudAdminSecret;
  safe.notionConfigured = Boolean(safe.notionToken && String(safe.notionToken).trim());
  safe.notionEnabled = Boolean(safe.notionConfigured && safe.notionEnabled !== false);
  safe.notionTokenPreview = safe.notionConfigured ? maskSecretPreview(safe.notionToken) : '';
  delete safe.notionToken;

  const hasGoogleRefresh = Boolean(safe.googleRefreshToken && String(safe.googleRefreshToken).trim());
  const hasGoogleAccess = Boolean(safe.googleAccessToken && String(safe.googleAccessToken).trim());
  safe.googleClientId = String(safe.googleClientId || '').trim();
  safe.googleOAuthConfigured = Boolean(safe.googleClientId);
  safe.googleClientSecretConfigured = Boolean(safe.googleClientSecret && String(safe.googleClientSecret).trim());
  safe.googleClientSecretPreview = safe.googleClientSecretConfigured ? maskSecretPreview(safe.googleClientSecret) : '';
  safe.googleConfigured = Boolean(hasGoogleRefresh || hasGoogleAccess);
  safe.googleEnabled = Boolean(safe.googleConfigured && safe.googleEnabled !== false);
  safe.googleUserEmail = String(safe.googleUserEmail || '').trim();
  delete safe.googleClientSecret;
  delete safe.googleAccessToken;
  delete safe.googleRefreshToken;
  return safe;
}

ipcMain.handle('get-config', async () => {
  return sanitizeConfigForRenderer(configManager.getConfig());
});

ipcMain.handle('save-config', async (event, newConfig) => {
  const cleanPatch = { ...(newConfig || {}) };
  delete cleanPatch.cloudAdminConfigured;
  delete cleanPatch.notionConfigured;
  delete cleanPatch.notionTokenPreview;
  delete cleanPatch.googleOAuthConfigured;
  delete cleanPatch.googleClientSecretConfigured;
  delete cleanPatch.googleClientSecretPreview;
  delete cleanPatch.googleConfigured;
  if (cleanPatch.cloudAdminSecret === undefined) {
    delete cleanPatch.cloudAdminSecret;
  }
  if (cleanPatch.notionToken === undefined) {
    delete cleanPatch.notionToken;
  }
  if (cleanPatch.googleClientSecret === undefined) {
    delete cleanPatch.googleClientSecret;
  }
  if (cleanPatch.googleAccessToken === undefined) {
    delete cleanPatch.googleAccessToken;
  }
  if (cleanPatch.googleRefreshToken === undefined) {
    delete cleanPatch.googleRefreshToken;
  }
  const updated = configManager.saveConfig(cleanPatch);
  try {
    const { configManager: coreConfigManager } = require('../../core/genesis-core');
    coreConfigManager.loadInitialConfigs({ user: updated });
    if (
      cleanPatch.ttsEngine !== undefined ||
      cleanPatch.ttsVoiceId !== undefined ||
      cleanPatch.ttsEnglishVoiceId !== undefined ||
      cleanPatch.ttsRate !== undefined
    ) {
      const { voiceService } = require('../../core/voice');
      voiceService.updateTTSPreferences({
        ...(cleanPatch.ttsEngine !== undefined ? { mode: cleanPatch.ttsEngine } : {}),
        ...(cleanPatch.ttsVoiceId !== undefined ? { voiceId: cleanPatch.ttsVoiceId } : {}),
        ...(cleanPatch.ttsEnglishVoiceId !== undefined
          ? { englishVoiceId: cleanPatch.ttsEnglishVoiceId }
          : {}),
        ...(cleanPatch.ttsRate !== undefined ? { rate: cleanPatch.ttsRate } : {})
      });
    }
  } catch {}
  if (newConfig.shortcut !== undefined || newConfig.voiceShortcut !== undefined) {
    registerShortcuts();
  }
  if (newConfig.autoStart !== undefined) {
    setupAutoStart();
  }
  return sanitizeConfigForRenderer(updated);
});

ipcMain.handle('get-genesis-docs', async () => {
  const genesisDir = path.join(rootDir, 'docs/PROJECT_GENESIS');
  if (!fs.existsSync(genesisDir)) return [];
  const files = fs.readdirSync(genesisDir).filter(f => f.endsWith('.md'));
  
  return files.map(file => {
    try {
      const content = fs.readFileSync(path.join(genesisDir, file), 'utf8');
      let status = 'Desarrollo';
      if (/estado:\s*frozen/i.test(content) || /status:\s*frozen/i.test(content) || /## ESTADO:\s*FROZEN/i.test(content)) {
        status = 'Frozen';
      } else if (/estado:\s*revisi/i.test(content) || /status:\s*revisi/i.test(content)) {
        status = 'Revisión';
      }
      return { name: file, status };
    } catch {
      return { name: file, status: 'Desarrollo' };
    }
  });
});

ipcMain.handle('get-genesis-doc-content', async (event, fileName) => {
  const filePath = path.join(rootDir, 'docs/PROJECT_GENESIS', fileName);
  if (!fs.existsSync(filePath)) return '';
  return fs.readFileSync(filePath, 'utf8');
});

ipcMain.handle('ingest-project-metadata', async () => {
  let latestCommitHash = 'unknown';
  let latestCommitAuthor = 'unknown';
  let untrackedFilesCount = 0;
  let modifiedFilesCount = 0;
  let totalProjectFiles = 0;

  try {
    latestCommitHash = execSync('git log -1 --format="%h"', { cwd: rootDir }).toString().trim();
    latestCommitAuthor = execSync('git log -1 --format="%an"', { cwd: rootDir }).toString().trim();
    
    const statusOutput = execSync('git status --porcelain', { cwd: rootDir }).toString();
    const statusLines = statusOutput.split('\n').filter(Boolean);
    
    modifiedFilesCount = statusLines.filter(line => line.startsWith(' M') || line.startsWith('M')).length;
    untrackedFilesCount = statusLines.filter(line => line.startsWith('??')).length;
    
    const filesOutput = execSync('git ls-files', { cwd: rootDir }).toString();
    totalProjectFiles = filesOutput.split('\n').filter(Boolean).length;
  } catch (err) {
    console.error('⚠️ [Electron main] Failed to fetch git metadata:', err.message);
  }

  return {
    latestCommitHash,
    latestCommitAuthor,
    untrackedFilesCount,
    modifiedFilesCount,
    totalProjectFiles
  };
});

// Pipeline de conversación del Core local utilizando Intelligence Orchestrator, AI Provider Manager y Memory Manager
ipcMain.handle('alpha-core-chat', async (event, { message, history }) => {
  const conversationId = 'default_desktop';
  const { intelligenceOrchestrator } = require('../../core/genesis-core');
  
  // 1. Guardar mensaje del usuario en memoria local
  memoryManager.saveMessage(conversationId, { role: 'user', content: message });

  // 2. Solicitar inferencia al Intelligence Orchestrator
  const reply = await intelligenceOrchestrator.executeChatInference(
    message,
    history,
    async (provider, model, msg, hist) => {
      return aiProviderManager.generateChatResponse(msg, hist, provider, model);
    }
  );

  // 3. Guardar respuesta del asistente en memoria local
  memoryManager.saveMessage(conversationId, { role: 'assistant', content: reply.response });

  return reply;
});

const pendingToolApprovals = new Map();
let lastCaptureWindowPref = {
  wasHidden: false,
  wasMinimized: false,
  capturedFromBackground: false,
  expiresAt: 0
};

function ensureActionApprovalHandler() {
  try {
    const { ActionToolBridge } = require('../../core/action-os/bridge/action-tool-bridge');
    ActionToolBridge.setApprovalHandler((req) => {
      return new Promise((resolve) => {
        if (!mainWindow || mainWindow.isDestroyed()) {
          return resolve('deny');
        }
        const wasHidden = !mainWindow.isVisible();
        const wasMinimized = mainWindow.isMinimized();

        const timer = setTimeout(() => {
          pendingToolApprovals.delete(req.approvalId);
          resolve('deny');
        }, 120000);

        pendingToolApprovals.set(req.approvalId, {
          toolName: req.toolName,
          wasHidden,
          wasMinimized,
          resolve: (decision) => {
            clearTimeout(timer);
            resolve(decision);
          }
        });

        if (wasMinimized) mainWindow.restore();
        if (wasHidden) mainWindow.show();
        mainWindow.webContents.send('action-approval-required', req);
      });
    });
  } catch (e) {
    console.error('[Main] No se pudo registrar approvalHandler en ActionToolBridge:', e);
  }
}

function ensureScreenCaptureProvider() {
  try {
    const { ScreenCaptureExecutor } = require('../../core/action-os/executors/screen-capture-executor');
    ScreenCaptureExecutor.setCaptureProvider(async ({ target, windowTitle }) => {
      let temporarilyMinimized = false;

      if (target === 'screen' && mainWindow && !mainWindow.isDestroyed()) {
        const bgPrefActive =
          lastCaptureWindowPref.expiresAt > Date.now() &&
          lastCaptureWindowPref.capturedFromBackground;

        if (bgPrefActive) {
          lastCaptureWindowPref.expiresAt = 0;
          if (lastCaptureWindowPref.wasHidden && mainWindow.isVisible()) {
            mainWindow.hide();
          } else if (lastCaptureWindowPref.wasMinimized && !mainWindow.isMinimized()) {
            mainWindow.minimize();
          }
          await new Promise((r) => setTimeout(r, 340));
        } else if (mainWindow.isVisible() && !mainWindow.isMinimized()) {
          temporarilyMinimized = true;
          mainWindow.minimize();
          await new Promise((r) => setTimeout(r, 340));
        }
      }

      try {
        const primary = screen.getPrimaryDisplay();
        const dipSize = primary?.size || { width: 1280, height: 720 };
        const scale = Math.min(1, 1440 / Math.max(1, dipSize.width), 900 / Math.max(1, dipSize.height));
        const thumbWidth = Math.max(640, Math.round(dipSize.width * scale));
        const thumbHeight = Math.max(360, Math.round(dipSize.height * scale));

        const sources = await desktopCapturer.getSources({
          types: target === 'window' ? ['window', 'screen'] : ['screen'],
          thumbnailSize: { width: thumbWidth, height: thumbHeight }
        });

        if (!sources || sources.length === 0) {
          throw new Error('No se encontraron pantallas o ventanas activas para capturar.');
        }

        let selected = sources[0];
        if (target === 'window') {
          const externalWindows = sources.filter(
            (s) => s.id.startsWith('window:') && !/^Alpha(\s|$)/i.test((s.name || '').trim())
          );
          if (windowTitle) {
            const needle = windowTitle.toLowerCase();
            selected =
              externalWindows.find((s) => (s.name || '').toLowerCase().includes(needle)) ||
              sources.find((s) => (s.name || '').toLowerCase().includes(needle)) ||
              externalWindows[0] ||
              sources[0];
          } else {
            selected = externalWindows[0] || sources[0];
          }
        }

        const jpegBuf = selected.thumbnail.toJPEG(85);
        const imgSize = selected.thumbnail.getSize();
        return {
          sourceName: selected.name || 'Pantalla Principal',
          target,
          mimeType: 'image/jpeg',
          width: imgSize.width || thumbWidth,
          height: imgSize.height || thumbHeight,
          base64: jpegBuf.toString('base64'),
          byteLength: jpegBuf.length
        };
      } finally {
        if (temporarilyMinimized && mainWindow && !mainWindow.isDestroyed()) {
          mainWindow.restore();
        }
      }
    });
  } catch (e) {
    console.error('[Main] No se pudo registrar ScreenCaptureExecutor:', e);
  }
}

let globalDiagnosticsAttached = false;

function ensureNativeDesktopProviders() {
  try {
    const { diagnosticsCollector } = require('../../core/diagnostics');
    if (!globalDiagnosticsAttached) {
      globalDiagnosticsAttached = true;
      process.on('uncaughtException', (err) => {
        try {
          diagnosticsCollector.record({
            severity: 'fatal',
            source: 'electron-main',
            code: 'UNCAUGHT_EXCEPTION',
            message: err?.message || String(err),
            stack: err?.stack
          });
        } catch {}
        console.error('[Main] UncaughtException capturada:', err);
      });
      process.on('unhandledRejection', (reason) => {
        try {
          const msg = reason instanceof Error ? reason.message : String(reason);
          const stack = reason instanceof Error ? reason.stack : undefined;
          diagnosticsCollector.record({
            severity: 'error',
            source: 'electron-main',
            code: 'UNHANDLED_REJECTION',
            message: msg,
            stack
          });
        } catch {}
      });
    }

    const iconPath = getAppIconPath();
    const { NotificationExecutor } = require('../../core/action-os/executors/notification-executor');
    NotificationExecutor.setNotificationProvider(({ title, body, sound }) => {
      if (Notification.isSupported()) {
        new Notification({
          title: title || 'Alpha',
          body: body || '',
          icon: iconPath,
          silent: !sound
        }).show();
      }
    });

    const { BrowserExecutor } = require('../../core/action-os/executors/browser-executor');
    BrowserExecutor.setExternalOpener((url) => shell.openExternal(url));

    const { desktopTimerService } = require('../../core/action-os/timers/desktop-timer-service');
    desktopTimerService.setTriggerHandler((timer) => {
      if (Notification.isSupported()) {
        new Notification({
          title: timer.title || 'Recordatorio de Alpha',
          body: timer.message || '',
          icon: iconPath,
          silent: false
        }).show();
      }
      if (mainWindow && !mainWindow.isDestroyed()) {
        mainWindow.webContents.send('desktop-timer-triggered', timer);
      }
    });

    const { GoogleOAuthService } = require('../../core/action-os/executors/google-oauth-service');
    GoogleOAuthService.setPersistenceAdapter({
      getConfig: () => configManager.getConfig(),
      saveConfig: (patch) => {
        const updated = configManager.saveConfig(patch);
        syncUpdatedConfigToCore(updated);
      }
    });

    const { agendaReminderService } = require('../../core/action-os/timers/agenda-reminder-service');
    agendaReminderService.setAlertHandler((alert) => {
      if (Notification.isSupported()) {
        new Notification({
          title: alert.title || 'Recordatorio de Alpha',
          body: alert.message || '',
          icon: iconPath,
          silent: false
        }).show();
      }
      if (mainWindow && !mainWindow.isDestroyed()) {
        mainWindow.webContents.send('desktop-timer-triggered', {
          title: alert.title,
          message: alert.message,
          source: alert.source
        });
      }
    });
    agendaReminderService.startWatcher(30000);
  } catch (e) {
    console.error('[Main] No se pudieron registrar proveedores nativos de escritorio:', e);
  }
}

ipcMain.handle('action-approval-respond', async (event, { approvalId, decision }) => {
  const entry = pendingToolApprovals.get(approvalId);
  if (entry) {
    pendingToolApprovals.delete(approvalId);
    const chosen = decision || 'deny';
    if (
      entry.toolName === 'screen_capture_analyze' &&
      (entry.wasHidden || entry.wasMinimized) &&
      mainWindow &&
      !mainWindow.isDestroyed()
    ) {
      if (chosen !== 'deny') {
        lastCaptureWindowPref = {
          wasHidden: entry.wasHidden,
          wasMinimized: entry.wasMinimized,
          capturedFromBackground: true,
          expiresAt: Date.now() + 30000
        };
      }
      if (entry.wasHidden) {
        mainWindow.hide();
      } else if (entry.wasMinimized) {
        mainWindow.minimize();
      }
    }
    entry.resolve(chosen);
    return true;
  }
  return false;
});

ipcMain.on('alpha-core-chat-stream', async (event, { requestId, message, history, workspaceDir }) => {
  ensureActionApprovalHandler();
  ensureScreenCaptureProvider();
  ensureNativeDesktopProviders();
  const { brainOS } = require('../../core/brain-os');
  const { eventBus: coreEventBus } = require('../../core/genesis-core');
  const candidateWs = (workspaceDir && workspaceDir.trim()) || configManager.getConfig().workspaceDir || '';
  const effectiveWorkspaceDir = candidateWs && fs.existsSync(candidateWs) ? candidateWs : rootDir;
  const unsubToolStatus = coreEventBus.subscribe('action:tool-status', (ev) => {
    const payload = ev?.payload || {};
    if (payload.requestId !== requestId) return;
    const statusLabel =
      payload.phase === 'running' ? `Ejecutando ${payload.toolName}...` : '';
    try {
      event.sender.send('chat-stream-chunk', {
        requestId,
        text: '',
        done: false,
        toolStatus: statusLabel
      });
    } catch {}
  });
  try {
    await brainOS.executeChatStream(
      requestId,
      message,
      history,
      effectiveWorkspaceDir,
      (chunk) => {
        // Enviar fragmento al renderizador
        event.sender.send('chat-stream-chunk', { requestId, text: chunk, done: false });
      },
      (finalResult) => {
        // Enviar confirmación de completado
        event.sender.send('chat-stream-chunk', {
          requestId,
          text: finalResult.success === false ? (finalResult.response || '[Error en respuesta]') : '',
          done: true,
          toolStatus: '',
          provider: finalResult.provider,
          model: finalResult.model,
          latencyMs: finalResult.latencyMs
        });
      }
    );
  } catch (err) {
    try {
      const { diagnosticsCollector } = require('../../core/diagnostics');
      diagnosticsCollector.record({
        severity: 'error',
        source: 'electron-main',
        code: 'CHAT_STREAM_CRASH',
        message: err?.message || String(err),
        stack: err?.stack
      });
    } catch {}
    event.sender.send('chat-stream-chunk', { requestId, text: `[Error]: ${err.message}`, done: true, toolStatus: '' });
  } finally {
    if (typeof unsubToolStatus === 'function') {
      unsubToolStatus();
    }
  }
});

ipcMain.handle('get-orchestrator-history', async () => {
  const { intelligenceOrchestrator } = require('../../core/genesis-core');
  return intelligenceOrchestrator.getDecisionHistory();
});

ipcMain.handle('execute-action', async (event, actionData) => {
  const { actionOS } = require('../../core/genesis-core');
  return actionOS.execute(actionData);
});

ipcMain.handle('get-action-queue', async () => {
  const { actionOS } = require('../../core/genesis-core');
  return {
    queue: actionOS.getQueue(),
    history: actionOS.getHistory()
  };
});

ipcMain.handle('cancel-action', async (event, actionId) => {
  const { actionOS } = require('../../core/genesis-core');
  return actionOS.cancel(actionId);
});

// Handlers IPC para Workspace OS
ipcMain.handle('workspace-list', async () => {
  const { workspaceService } = require('../../core/genesis-core');
  return workspaceService.listWorkspaces();
});

ipcMain.handle('workspace-create', async (event, { name, description, icon, color }) => {
  const { workspaceService } = require('../../core/genesis-core');
  return workspaceService.createWorkspace(name, description, 'alberto_genesis_id', icon, color);
});

ipcMain.handle('workspace-update', async (event, { workspaceId, updates }) => {
  const { workspaceService } = require('../../core/genesis-core');
  return workspaceService.updateWorkspace(workspaceId, updates);
});

ipcMain.handle('workspace-delete', async (event, workspaceId) => {
  const { workspaceService } = require('../../core/genesis-core');
  return workspaceService.deleteWorkspace(workspaceId);
});

ipcMain.handle('workspace-duplicate', async (event, { workspaceId, newName }) => {
  const { workspaceService } = require('../../core/genesis-core');
  return workspaceService.duplicateWorkspace(workspaceId, newName);
});

ipcMain.handle('workspace-get-active', async () => {
  const { workspaceService } = require('../../core/genesis-core');
  return workspaceService.getActiveWorkspace();
});

ipcMain.handle('workspace-set-active', async (event, workspaceId) => {
  const { workspaceService } = require('../../core/genesis-core');
  return workspaceService.setActiveWorkspace(workspaceId);
});

// Handlers IPC para Filesystem OS
ipcMain.handle('fs-read-file', async (event, path) => {
  const { filesystemOS } = require('../../core/genesis-core');
  return filesystemOS.readFile(path);
});

ipcMain.handle('fs-write-file', async (event, { path, content }) => {
  const { filesystemOS } = require('../../core/genesis-core');
  return filesystemOS.writeFile(path, content);
});

ipcMain.handle('fs-delete', async (event, path) => {
  const { filesystemOS } = require('../../core/genesis-core');
  return filesystemOS.delete(path);
});

ipcMain.handle('fs-list-directory', async (event, path) => {
  const { filesystemOS } = require('../../core/genesis-core');
  return filesystemOS.listDirectory(path);
});

ipcMain.handle('fs-search-files', async (event, query) => {
  const { filesystemOS } = require('../../core/genesis-core');
  return filesystemOS.searchFiles(query);
});

// Handlers IPC para Goal Engine
ipcMain.handle('goal-list', async () => {
  const { goalService } = require('../../core/genesis-core');
  return goalService.listGoals();
});

ipcMain.handle('goal-create', async (event, { title, description, ownerId, priority, deadline, tags, dependencies, parentId }) => {
  const { goalService } = require('../../core/genesis-core');
  return goalService.createGoal(title, description, ownerId, priority, deadline, tags, dependencies, parentId);
});

ipcMain.handle('goal-update', async (event, { goalId, updates }) => {
  const { goalService } = require('../../core/genesis-core');
  return goalService.updateGoal(goalId, updates);
});

ipcMain.handle('goal-delete', async (event, goalId) => {
  const { goalService } = require('../../core/genesis-core');
  return goalService.deleteGoal(goalId);
});

// Handlers IPC para Planner OS
ipcMain.handle('plan-list', async () => {
  const { plannerService } = require('../../core/genesis-core');
  return plannerService.listPlans();
});

ipcMain.handle('plan-create', async (event, { goalId, title, description, priority }) => {
  const { plannerService } = require('../../core/genesis-core');
  return plannerService.createPlan(goalId, title, description, priority);
});

ipcMain.handle('plan-update', async (event, { planId, updates }) => {
  const { plannerService } = require('../../core/genesis-core');
  return plannerService.updatePlan(planId, updates);
});

ipcMain.handle('plan-delete', async (event, planId) => {
  const { plannerService } = require('../../core/genesis-core');
  return plannerService.deletePlan(planId);
});

ipcMain.handle('plan-step-update', async (event, { planId, stepId, status }) => {
  const { plannerService } = require('../../core/genesis-core');
  return plannerService.updateStepStatus(planId, stepId, status);
});

ipcMain.handle('plan-reorder', async (event, { planId, stepIdsOrder }) => {
  const { plannerService } = require('../../core/genesis-core');
  return plannerService.reorderSteps(planId, stepIdsOrder);
});

// Handlers IPC para Action OS
ipcMain.handle('action-list', async (event, workspaceId) => {
  const { actionOS } = require('../../core/genesis-core');
  return actionOS.listActions(workspaceId);
});

ipcMain.handle('action-register', async (event, { executorId, name, description, parameters, workspaceId, planId, goalId, requestId, metadata }) => {
  const { actionOS } = require('../../core/genesis-core');
  return actionOS.registerAction({ executorId, name, description, parameters, workspaceId, planId, goalId, requestId, metadata });
});

ipcMain.handle('action-execute', async (event, actionId) => {
  const { actionOS } = require('../../core/genesis-core');
  return actionOS.executeAction(actionId);
});

ipcMain.handle('action-cancel', async (event, actionId) => {
  const { actionOS } = require('../../core/genesis-core');
  return actionOS.cancelAction(actionId);
});

// Handlers IPC para Provider Health Manager
ipcMain.handle('model-health-list', async () => {
  const { providerHealthService } = require('../../core/intelligence-orchestrator/provider-health/services/health-service');
  return providerHealthService.listModelHealths();
});

ipcMain.handle('model-health-reset', async () => {
  const { providerHealthService } = require('../../core/intelligence-orchestrator/provider-health/services/health-service');
  return providerHealthService.resetCooldowns();
});

// Handlers IPC para Voice Subsystem (STT & TTS)
ipcMain.handle('voice-get-options', async () => {
  const { voiceService } = require('../../core/voice');
  return voiceService.getOptions();
});

ipcMain.handle('voice-save-options', async (event, updates) => {
  const { voiceService } = require('../../core/voice');
  return voiceService.updateOptions(updates);
});

ipcMain.handle('voice-sanitize-text', async (event, text) => {
  const { voiceService } = require('../../core/voice');
  return voiceService.sanitizeTextForSpeech(text);
});

ipcMain.handle('voice-transcribe-audio', async (event, { audioBuffer, audioBase64, mimeType, language }) => {
  const { voiceService } = require('../../core/voice');
  return voiceService.transcribeAudio({ audioBuffer, audioBase64, mimeType, language });
});

// Handlers IPC para Subsistema STT (Whisper Local + Preferencias de Privacidad)
ipcMain.handle('voice-stt-status', async (event, modelName) => {
  const { voiceService } = require('../../core/voice');
  return voiceService.getSTTStatus(modelName);
});

ipcMain.handle('voice-stt-install-whisper', async (event, modelName) => {
  const { voiceService } = require('../../core/voice');
  return voiceService.installWhisperLocal(modelName);
});

ipcMain.handle('voice-stt-get-preferences', async () => {
  const { voiceService } = require('../../core/voice');
  return voiceService.getSTTPreferences();
});

ipcMain.handle('voice-stt-update-preferences', async (event, updates) => {
  const { voiceService } = require('../../core/voice');
  return voiceService.updateSTTPreferences(updates);
});

// Handlers IPC para Identidad Vocal, Muestra 10s y Voice Studio
ipcMain.handle('voice-identity-status', async (event, username) => {
  const { voiceService } = require('../../core/voice');
  return voiceService.getVoiceIdentityStatus(username);
});

ipcMain.handle('voice-profiles-list', async () => {
  const { voiceService } = require('../../core/voice');
  return voiceService.listVoiceProfiles();
});

ipcMain.handle('voice-sample-register', async (event, payload) => {
  const { voiceService } = require('../../core/voice');
  return voiceService.registerVoiceSampleWithStudio(payload);
});

ipcMain.handle('voice-sample-skip', async (event, username) => {
  const { voiceService } = require('../../core/voice');
  return voiceService.skipVoiceSample(username);
});

ipcMain.handle('voice-profile-update', async (event, { username, updates }) => {
  const { voiceService } = require('../../core/voice');
  return voiceService.updateVoiceProfileSettings(username, updates);
});

ipcMain.handle('voice-studio-status', async (event, endpoint) => {
  const { voiceService } = require('../../core/voice');
  return voiceService.checkVoiceStudioStatus(endpoint);
});

ipcMain.handle('voice-studio-sync', async (event, { username, overrides }) => {
  const { voiceService } = require('../../core/voice');
  return voiceService.syncStoredSampleToVoiceStudio(username, overrides);
});

ipcMain.handle('voice-studio-tts', async (event, payload) => {
  const { voiceService } = require('../../core/voice');
  return voiceService.synthesizeWithVoiceStudio(payload);
});

// Handlers IPC para Alpha Cloud Voice Gateway / TTSOrchestrator
ipcMain.handle('voice-tts-catalog', async () => {
  const { voiceService } = require('../../core/voice');
  return voiceService.getTTSCatalog();
});

ipcMain.handle('voice-tts-get-preferences', async () => {
  const { voiceService } = require('../../core/voice');
  return voiceService.getTTSPreferences();
});

ipcMain.handle('voice-tts-update-preferences', async (event, updates) => {
  const { voiceService } = require('../../core/voice');
  const saved = voiceService.updateTTSPreferences(updates || {});
  const cfgUpdated = configManager.saveConfig({
    ttsEngine: saved.mode,
    ttsVoiceId: saved.voiceId,
    ttsEnglishVoiceId: saved.englishVoiceId,
    ttsRate: saved.rate,
    ttsPreferences: saved
  });
  syncUpdatedConfigToCore(cfgUpdated);
  return saved;
});

ipcMain.handle('voice-tts-synthesize', async (event, payload) => {
  const { voiceService } = require('../../core/voice');
  return voiceService.synthesizeSpeech(payload || {});
});

// Handlers IPC para Puerta de Acceso Pre-Sesión, Tokens Únicos y 12 Palabras
ipcMain.handle('auth-gate-status', async () => {
  const { preSessionAuth } = require('../../core/identity-os');
  return preSessionAuth.getStatus();
});

ipcMain.handle('auth-gate-activate', async (event, payload) => {
  const { preSessionAuth } = require('../../core/identity-os');
  const cfg = configManager.getConfig();
  const res = await preSessionAuth.activateWithGateway(payload, {
    gatewayUrl: cfg.cloudGatewayUrl
  });

  if (res?.success && res.cloudValidated && payload?.activationToken) {
    const updated = configManager.saveConfig({
      cloudGatewayToken: String(payload.activationToken).trim(),
      aiProvider: 'alpha-cloud',
      username: payload.username ? String(payload.username).trim() : cfg.username
    });
    try {
      const { configManager: coreConfigManager } = require('../../core/genesis-core');
      coreConfigManager.loadInitialConfigs({ user: updated });
    } catch {}
  }

  return res;
});

ipcMain.handle('auth-gate-login', async (event, payload) => {
  const { preSessionAuth } = require('../../core/identity-os');
  return preSessionAuth.loginWithCredentials(payload);
});

ipcMain.handle('auth-gate-recover', async (event, payload) => {
  const { preSessionAuth } = require('../../core/identity-os');
  return preSessionAuth.recoverWithSeedPhrase(payload);
});

ipcMain.handle('auth-gate-revoke-lock', async (event, payload) => {
  const { preSessionAuth } = require('../../core/identity-os');
  return preSessionAuth.revokeAndLockWithSeed(payload);
});

ipcMain.handle('auth-gate-logout', async () => {
  const { preSessionAuth } = require('../../core/identity-os');
  return preSessionAuth.logout();
});

ipcMain.handle('auth-gate-issue-token', async (event, options) => {
  const { preSessionAuth } = require('../../core/identity-os');
  return preSessionAuth.issueActivationToken({ ...(options || {}), allowBootstrap: false });
});

ipcMain.handle('auth-gate-list-tokens', async () => {
  const { preSessionAuth } = require('../../core/identity-os');
  return preSessionAuth.listActivationTokens();
});

// Handler IPC para comprobación de actualizaciones de Electron y componentes
ipcMain.handle('system-check-updates', async () => {
  const { AlphaUpdater } = require('./updater');
  const updater = new AlphaUpdater({ rootDir });
  return updater.checkForUpdates();
});

// Handlers IPC para Auto-Update de Alpha Desktop (.exe)
ipcMain.handle('app-update-get-state', async () => {
  return appAutoUpdater.getState();
});

ipcMain.handle('app-update-check', async (event, feedUrl) => {
  return appAutoUpdater.checkForUpdates(feedUrl);
});

ipcMain.handle('app-update-download', async () => {
  return appAutoUpdater.downloadUpdate();
});

ipcMain.handle('app-update-install', async () => {
  return appAutoUpdater.installUpdate();
});

ipcMain.handle('cloud-gateway-test', async (event, { url, token }) => {
  const { GoogleAuthentication } = require('../../core/ai-provider-os');
  return GoogleAuthentication.testCloudGateway(url, token);
});

const cloudAdminClient = require('./main/cloud-admin-client');

function syncUpdatedConfigToCore(updated) {
  try {
    const { configManager: coreConfigManager } = require('../../core/genesis-core');
    coreConfigManager.loadInitialConfigs({ user: updated });
  } catch {}
}

ipcMain.handle('cloud-admin-verify', async (event, { gatewayUrl, adminSecret }) => {
  const cfg = configManager.getConfig();
  const targetUrl = (gatewayUrl || cfg.cloudGatewayUrl || '').trim();
  const targetSecret = (adminSecret || cfg.cloudAdminSecret || '').trim();
  const res = await cloudAdminClient.verifyAdminSecret(targetUrl, targetSecret);
  if (res.ok) {
    const updated = configManager.saveConfig({
      ...(targetUrl ? { cloudGatewayUrl: targetUrl.replace(/\/+$/, '') } : {}),
      cloudAdminSecret: targetSecret
    });
    syncUpdatedConfigToCore(updated);
  }
  return res;
});

ipcMain.handle('cloud-admin-clear', async () => {
  const updated = configManager.saveConfig({ cloudAdminSecret: '' });
  syncUpdatedConfigToCore(updated);
  return { ok: true };
});

ipcMain.handle('cloud-admin-issue-token', async (event, options) => {
  const cfg = configManager.getConfig();
  return cloudAdminClient.issueAdminToken(cfg.cloudGatewayUrl, cfg.cloudAdminSecret, options);
});

ipcMain.handle('cloud-admin-list-tokens', async () => {
  const cfg = configManager.getConfig();
  if (!cfg.cloudAdminSecret) {
    return { ok: false, tokens: [], kvConfigured: false, error: 'Admin no verificado.' };
  }
  return cloudAdminClient.listAdminTokens(cfg.cloudGatewayUrl, cfg.cloudAdminSecret);
});

ipcMain.handle('cloud-admin-revoke-token', async (event, payload) => {
  const cfg = configManager.getConfig();
  return cloudAdminClient.revokeAdminToken(cfg.cloudGatewayUrl, cfg.cloudAdminSecret, payload);
});

ipcMain.handle('cloud-admin-telemetry-list', async () => {
  const cfg = configManager.getConfig();
  if (!cfg.cloudAdminSecret) {
    return { ok: false, reports: [], kvConfigured: false, error: 'Admin no verificado.' };
  }
  return cloudAdminClient.listTelemetryReports(cfg.cloudGatewayUrl, cfg.cloudAdminSecret);
});

ipcMain.handle('cloud-admin-telemetry-clear', async (event, payload) => {
  const cfg = configManager.getConfig();
  return cloudAdminClient.clearTelemetryReports(cfg.cloudGatewayUrl, cfg.cloudAdminSecret, payload?.id);
});

ipcMain.handle('diagnostics-get-recent', async (event, payload) => {
  const { diagnosticsCollector } = require('../../core/diagnostics');
  return diagnosticsCollector.getRecent(payload?.limit, payload?.severity);
});

ipcMain.handle('diagnostics-report-error', async (event, payload) => {
  const { diagnosticsCollector } = require('../../core/diagnostics');
  return diagnosticsCollector.record({
    severity: payload?.severity === 'warn' || payload?.severity === 'fatal' ? payload.severity : 'error',
    source: payload?.source || 'renderer',
    code: payload?.code,
    message: payload?.message || 'Error en interfaz',
    stack: payload?.stack,
    context: payload?.context
  });
});

ipcMain.handle('creator-authority-status', async (event, workspaceDir) => {
  try {
    const { CreatorAuthority } = require('../../core/action-os/creator/creator-authority');
    const candidateWs = (workspaceDir && String(workspaceDir).trim()) || configManager.getConfig().workspaceDir || rootDir;
    const effectiveWs = candidateWs && fs.existsSync(candidateWs) ? candidateWs : rootDir;
    return await CreatorAuthority.getStatus(effectiveWs, { verifyRemote: true });
  } catch (err) {
    return { isCreator: false, isPackaged, hasGitRepo: false, adminConfigured: false, adminVerified: false, reason: err?.message || 'Error' };
  }
});

// Conectores reales del Marketplace: Notion Sync
ipcMain.handle('notion-status', async (event, options) => {
  const cfg = configManager.getConfig();
  const configured = Boolean(cfg.notionToken && String(cfg.notionToken).trim());
  const enabled = Boolean(configured && cfg.notionEnabled !== false);
  const baseStatus = {
    configured,
    enabled,
    workspaceName: cfg.notionWorkspaceName || '',
    botName: cfg.notionBotName || '',
    tokenPreview: configured ? maskSecretPreview(cfg.notionToken) : ''
  };

  if (!configured || !options?.refresh) {
    return { ok: true, ...baseStatus };
  }

  try {
    const { NotionExecutor } = require('../../core/action-os/executors/notion-executor');
    const check = await NotionExecutor.testConnection(cfg.notionToken);
    if (check.ok) {
      const updated = configManager.saveConfig({
        notionWorkspaceName: check.workspaceName || baseStatus.workspaceName,
        notionBotName: check.botName || baseStatus.botName
      });
      syncUpdatedConfigToCore(updated);
    }
    return {
      ...baseStatus,
      ...check,
      workspaceName: check.workspaceName || baseStatus.workspaceName,
      botName: check.botName || baseStatus.botName
    };
  } catch (err) {
    return { ok: false, ...baseStatus, error: err?.message || 'Error verificando Notion.' };
  }
});

ipcMain.handle('notion-connect', async (event, payload) => {
  const cleanToken = String(payload?.token || '').trim();
  if (!cleanToken) {
    return { ok: false, error: 'Introduce tu Integration Token de Notion.' };
  }

  try {
    const { NotionExecutor } = require('../../core/action-os/executors/notion-executor');
    const res = await NotionExecutor.testConnection(cleanToken);
    if (!res.ok) {
      return res;
    }

    const updated = configManager.saveConfig({
      notionToken: cleanToken,
      notionEnabled: true,
      notionWorkspaceName: res.workspaceName || 'Workspace de Notion',
      notionBotName: res.botName || 'Alpha Notion Bot'
    });
    syncUpdatedConfigToCore(updated);

    return {
      ok: true,
      configured: true,
      enabled: true,
      workspaceName: updated.notionWorkspaceName,
      botName: updated.notionBotName,
      tokenPreview: maskSecretPreview(cleanToken),
      accessibleCount: res.accessibleCount || 0,
      sampleItems: res.sampleItems || []
    };
  } catch (err) {
    return { ok: false, error: err?.message || 'No se pudo conectar con Notion.' };
  }
});

ipcMain.handle('notion-disconnect', async () => {
  const updated = configManager.saveConfig({
    notionToken: '',
    notionEnabled: false,
    notionWorkspaceName: '',
    notionBotName: ''
  });
  syncUpdatedConfigToCore(updated);
  return { ok: true, configured: false, enabled: false };
});

// Conectores reales del Marketplace: Google Calendar & Gmail (OAuth 2.0 + Agenda Watcher)
ipcMain.handle('google-status', async (event, options) => {
  const cfg = configManager.getConfig();
  const hasToken = Boolean(cfg.googleRefreshToken || cfg.googleAccessToken);
  const configured = Boolean(hasToken && cfg.googleEnabled !== false);

  let gatewayOAuthReady = false;
  if (cfg.cloudGatewayUrl && cfg.cloudGatewayToken && (options?.checkGateway || options?.refresh || !cfg.googleClientId)) {
    try {
      const { GoogleOAuthService } = require('../../core/action-os/executors/google-oauth-service');
      const gwCfg = await GoogleOAuthService.fetchGatewayOAuthConfig(cfg.cloudGatewayUrl, cfg.cloudGatewayToken);
      gatewayOAuthReady = Boolean(gwCfg.configured);
    } catch {}
  }

  const baseStatus = {
    ok: true,
    gatewayOAuthReady,
    authMode: cfg.googleAuthMode || (cfg.googleClientId ? 'local' : ''),
    oauthConfigured: Boolean(cfg.googleClientId && String(cfg.googleClientId).trim()),
    clientId: String(cfg.googleClientId || '').trim(),
    clientSecretConfigured: Boolean(cfg.googleClientSecret && String(cfg.googleClientSecret).trim()),
    clientSecretPreview: cfg.googleClientSecret ? maskSecretPreview(cfg.googleClientSecret) : '',
    configured,
    enabled: configured,
    userEmail: String(cfg.googleUserEmail || '').trim()
  };

  if (!configured || !options?.refresh) {
    return baseStatus;
  }

  try {
    const { GoogleWorkspaceExecutor } = require('../../core/action-os/executors/google-workspace-executor');
    const upcoming = await GoogleWorkspaceExecutor.listUpcomingEvents({ limit: 6 });
    return {
      ...baseStatus,
      ok: true,
      upcomingCount: upcoming.total,
      upcomingEvents: upcoming.events
    };
  } catch (err) {
    return {
      ...baseStatus,
      ok: false,
      error: err?.message || 'Error consultando Google Calendar.'
    };
  }
});

ipcMain.handle('google-save-oauth-app', async (event, payload) => {
  const clientId = String(payload?.clientId || '').trim();
  const clientSecretInput = payload?.clientSecret !== undefined ? String(payload.clientSecret).trim() : undefined;
  if (!clientId) {
    return { ok: false, error: 'Introduce tu Google OAuth Client ID.' };
  }

  const patch = { googleClientId: clientId };
  if (clientSecretInput !== undefined && clientSecretInput !== '') {
    patch.googleClientSecret = clientSecretInput;
  }
  const updated = configManager.saveConfig(patch);
  syncUpdatedConfigToCore(updated);
  return {
    ok: true,
    oauthConfigured: true,
    clientId: updated.googleClientId,
    clientSecretConfigured: Boolean(updated.googleClientSecret && String(updated.googleClientSecret).trim()),
    clientSecretPreview: updated.googleClientSecret ? maskSecretPreview(updated.googleClientSecret) : ''
  };
});

ipcMain.handle('google-connect', async (event, payload) => {
  const cfg = configManager.getConfig();
  const { GoogleOAuthService } = require('../../core/action-os/executors/google-oauth-service');

  const localClientId = String(payload?.clientId || cfg.googleClientId || '').trim();
  const localClientSecret = String(
    payload?.clientSecret !== undefined && String(payload.clientSecret).trim()
      ? payload.clientSecret
      : cfg.googleClientSecret || ''
  ).trim();

  let useGatewayBroker = false;
  let resolvedGatewayClientId = '';
  if (!payload?.useLocalApp && cfg.cloudGatewayUrl && cfg.cloudGatewayToken) {
    const gwCfg = await GoogleOAuthService.fetchGatewayOAuthConfig(cfg.cloudGatewayUrl, cfg.cloudGatewayToken);
    if (gwCfg.configured && gwCfg.clientId) {
      useGatewayBroker = true;
      resolvedGatewayClientId = gwCfg.clientId;
    }
  }

  if (!useGatewayBroker && !localClientId) {
    return {
      ok: false,
      error:
        'Aún no se han subido GOOGLE_OAUTH_CLIENT_ID / SECRET a Cloudflare Gateway. Añádelos en Cloudflare (o abre Modo Avanzado para usar tus credenciales locales).'
    };
  }

  try {
    if (!useGatewayBroker && localClientId) {
      const preUpdated = configManager.saveConfig({
        googleClientId: localClientId,
        ...(localClientSecret ? { googleClientSecret: localClientSecret } : {})
      });
      syncUpdatedConfigToCore(preUpdated);
    }

    const authRes = await GoogleOAuthService.startInteractiveOAuth({
      authMode: useGatewayBroker ? 'gateway' : 'local',
      clientId: useGatewayBroker ? resolvedGatewayClientId : localClientId,
      clientSecret: useGatewayBroker ? undefined : localClientSecret,
      cloudGatewayUrl: cfg.cloudGatewayUrl,
      cloudGatewayToken: cfg.cloudGatewayToken,
      openExternalUrl: (url) => shell.openExternal(url)
    });

    if (!authRes.ok) {
      return authRes;
    }

    const updated = configManager.saveConfig({
      googleEnabled: true,
      googleAuthMode: useGatewayBroker ? 'gateway' : 'local',
      googleAccessToken: authRes.accessToken || '',
      googleRefreshToken: authRes.refreshToken || cfg.googleRefreshToken || '',
      googleAccessExpiresAt: authRes.expiresAt || 0,
      googleUserEmail: authRes.userEmail || cfg.googleUserEmail || ''
    });
    syncUpdatedConfigToCore(updated);

    let upcomingEvents = [];
    let upcomingCount = 0;
    try {
      const { GoogleWorkspaceExecutor } = require('../../core/action-os/executors/google-workspace-executor');
      const calRes = await GoogleWorkspaceExecutor.listUpcomingEvents({ limit: 6 });
      upcomingEvents = calRes.events || [];
      upcomingCount = calRes.total || 0;
    } catch {}

    try {
      const { agendaReminderService } = require('../../core/action-os/timers/agenda-reminder-service');
      agendaReminderService.pollDueAlerts(Date.now(), true).catch(() => {});
    } catch {}

    return {
      ok: true,
      authMode: updated.googleAuthMode,
      gatewayOAuthReady: useGatewayBroker,
      configured: true,
      enabled: true,
      userEmail: updated.googleUserEmail,
      upcomingCount,
      upcomingEvents
    };
  } catch (err) {
    return { ok: false, error: err?.message || 'Error iniciando OAuth con Google.' };
  }
});

ipcMain.handle('google-disconnect', async () => {
  const cfg = configManager.getConfig();
  try {
    const { GoogleOAuthService } = require('../../core/action-os/executors/google-oauth-service');
    await GoogleOAuthService.revokeTokensIfPossible(cfg.googleRefreshToken || cfg.googleAccessToken || '');
  } catch {}
  const updated = configManager.saveConfig({
    googleEnabled: false,
    googleAuthMode: '',
    googleAccessToken: '',
    googleRefreshToken: '',
    googleAccessExpiresAt: 0,
    googleUserEmail: ''
  });
  syncUpdatedConfigToCore(updated);
  return { ok: true, configured: false, enabled: false };
});

ipcMain.handle('agenda-reminders-list', async () => {
  try {
    const { agendaReminderService } = require('../../core/action-os/timers/agenda-reminder-service');
    return agendaReminderService.listReminders(false);
  } catch {
    return [];
  }
});

// Handler IPC para User Model adaptativo
async function resolveActiveUserId() {
  const { sessionManager } = require('../../core/genesis-core');
  try {
    const sessions = await sessionManager.getActiveSessions();
    if (Array.isArray(sessions) && sessions.length > 0 && sessions[0]?.userId) {
      return sessions[0].userId;
    }
  } catch {}
  return 'alberto_genesis_id';
}

ipcMain.handle('user-model-get', async () => {
  const { userModelManager } = require('../../core/genesis-core');
  return userModelManager.getProfile(await resolveActiveUserId());
});

ipcMain.handle('user-model-reset', async () => {
  const { userModelManager } = require('../../core/genesis-core');
  return userModelManager.resetProfile(await resolveActiveUserId());
});

ipcMain.handle('copy-text-to-clipboard', async (event, text) => {
  try {
    clipboard.writeText(String(text ?? ''));
    return true;
  } catch {
    return false;
  }
});

ipcMain.handle('window-control', async (event, mode) => {
  if (!mainWindow || mainWindow.isDestroyed()) return false;
  if (mode === 'minimize') {
    mainWindow.minimize();
    return true;
  }
  if (mode === 'hide-to-tray') {
    mainWindow.hide();
    return true;
  }
  if (mode === 'show') {
    if (mainWindow.isMinimized()) mainWindow.restore();
    mainWindow.show();
    mainWindow.focus();
    return true;
  }
  return false;
});

// Handler IPC para Salir limpiamente de Alpha y matar subprocesos
ipcMain.handle('quit-app', async () => {
  app.isQuitting = true;
  terminateAllProcesses();
  app.quit();
  setTimeout(() => {
    process.exit(0);
  }, 300);
  return true;
});
