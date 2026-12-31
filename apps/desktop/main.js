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

const { app, BrowserWindow, globalShortcut, Tray, Menu, ipcMain, nativeImage, session, clipboard, desktopCapturer, screen, Notification, shell, dialog } = require('electron');
const http = require('http');
const os = require('os');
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
const {
  isLoopbackAppOrigin,
  installAuthorizedIpcGuard,
  resolveSafeGenesisDocPath,
  attachWindowSecurityGuards,
  buildDesktopCspHeader,
  isHomeDirectoryPath,
  validateWorkspaceDirectoryCandidate,
  resolveAuthorizedWorkspaceForIpc,
  issueMainFolderPermission,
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
} = require('./main/ipc-security');

let mainWindow = null;
let bootWindow = null;
let tray = null;
let nextProcess = null;
let nextServerReady = false;
let mainPageLoaded = false;
let retryMainLoadFn = null;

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

// Spawnea el servidor Next.js en segundo plano usando el binario embebido (enlazado solo a 127.0.0.1)
function startNextServer() {
  const nextCliPath = path.join(rootDir, 'node_modules', 'next', 'dist', 'bin', 'next');
  const mode = isPackaged ? 'start' : 'dev';
  const args = isPackaged
    ? [nextCliPath, 'start', '-H', '127.0.0.1', '-p', APP_PORT]
    : [nextCliPath, 'dev', '--webpack', '-H', '127.0.0.1', '-p', APP_PORT];

  console.log(`🚀 Iniciando servidor Next.js en segundo plano (${mode}) en http://127.0.0.1:${APP_PORT}...`);
  nextServerReady = false;
  nextProcess = spawn(process.execPath, args, {
    cwd: rootDir,
    stdio: ['ignore', 'pipe', 'pipe'],
    env: {
      ...process.env,
      ELECTRON_RUN_AS_NODE: '1',
      NODE_ENV: isPackaged ? 'production' : 'development',
      HOSTNAME: '127.0.0.1',
      PORT: APP_PORT
    }
  });

  nextProcess.on('error', (err) => {
    console.error('❌ [Next.js SPAWN ERROR]:', err);
  });

  nextProcess.on('exit', (code, signal) => {
    nextServerReady = false;
    if (!app.isQuitting) {
      console.error(`❌ [Next.js EXIT] El servidor salió inesperadamente (code=${code}, signal=${signal}).`);
    }
  });

  nextProcess.stdout.on('data', (data) => {
    const text = String(data);
    if (/Ready in/i.test(text)) {
      nextServerReady = true;
      if (!mainPageLoaded && typeof retryMainLoadFn === 'function') {
        retryMainLoadFn(50);
      }
    }
    console.log(`[Next.js STDOUT]: ${text}`);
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
      preload: path.join(__dirname, 'boot-preload.js'),
      nodeIntegration: false,
      contextIsolation: true,
      sandbox: true,
      webSecurity: true
    }
  });

  attachWindowSecurityGuards(bootWindow, () => APP_PORT, {
    isBootWindow: true,
    bootHtmlPath: path.join(__dirname, 'boot.html')
  });
  bootWindow.webContents.on('did-fail-load', (_event, errorCode, errorDescription) => {
    console.error(`[BootWindow] Fallo cargando boot.html (${errorCode}): ${errorDescription}`);
  });
  bootWindow.setIgnoreMouseEvents(true);
  bootWindow.loadFile(path.join(__dirname, 'boot.html')).catch((err) => {
    console.error('[BootWindow] Error al abrir boot.html:', err?.message || err);
  });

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
      sandbox: true,
      webSecurity: true,
      backgroundThrottling: false
    }
  });

  attachWindowSecurityGuards(mainWindow, () => APP_PORT, { isBootWindow: false });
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
    if (!mainWindow.isVisible()) {
      mainWindow.show();
    }
    mainWindow.focus();
  };

  let revealScheduled = false;
  let activeRetryTimer = null;
  let activeLoadWatchdog = null;
  let loadingAttemptInFlight = false;
  let currentAttemptId = 0;
  mainPageLoaded = false;

  const scheduleRevealMainWindow = () => {
    if (revealScheduled || !mainWindow || mainWindow.isDestroyed()) return;
    revealScheduled = true;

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
  };

  const probeLoopbackHttp = () =>
    new Promise((resolve) => {
      const req = http.request(
        {
          hostname: '127.0.0.1',
          port: Number(APP_PORT),
          path: '/',
          method: 'HEAD',
          timeout: 1500
        },
        (res) => {
          res.resume();
          resolve(Boolean(res.statusCode && res.statusCode < 500));
        }
      );
      req.on('timeout', () => {
        req.destroy();
        resolve(false);
      });
      req.on('error', () => resolve(false));
      req.end();
    });

  const scheduleNextRetry = (delayMs = 1000) => {
    if (mainPageLoaded || app.isQuitting || !mainWindow || mainWindow.isDestroyed()) return;
    if (activeRetryTimer) clearTimeout(activeRetryTimer);
    activeRetryTimer = setTimeout(() => {
      activeRetryTimer = null;
      loadURLWithRetry();
    }, delayMs);
  };

  const loadURLWithRetry = async () => {
    if (!mainWindow || mainWindow.isDestroyed() || mainPageLoaded || loadingAttemptInFlight || app.isQuitting) {
      return;
    }

    // Esperar a que Next.js esté aceptando HTTP en 127.0.0.1 antes de lanzar Chromium loadURL
    if (!nextServerReady) {
      const httpAlive = await probeLoopbackHttp();
      if (!httpAlive) {
        scheduleNextRetry(600);
        return;
      }
      nextServerReady = true;
    }

    const attemptId = ++currentAttemptId;
    loadingAttemptInFlight = true;
    if (activeLoadWatchdog) clearTimeout(activeLoadWatchdog);
    activeLoadWatchdog = setTimeout(() => {
      if (attemptId === currentAttemptId && !mainPageLoaded && loadingAttemptInFlight && mainWindow && !mainWindow.isDestroyed()) {
        console.warn('[MainWindow] Tiempo de carga excedido; reintentando conexión con interfaz local...');
        loadingAttemptInFlight = false;
        scheduleNextRetry(800);
      }
    }, 35000);

    try {
      await mainWindow.loadURL(`http://127.0.0.1:${APP_PORT}/alpha`);
      if (attemptId !== currentAttemptId) return;
      if (activeLoadWatchdog) clearTimeout(activeLoadWatchdog);
      loadingAttemptInFlight = false;
      mainPageLoaded = true;
      scheduleRevealMainWindow();
    } catch (err) {
      if (attemptId !== currentAttemptId) return;
      if (activeLoadWatchdog) clearTimeout(activeLoadWatchdog);
      loadingAttemptInFlight = false;
      console.log(`Servidor Alpha aún preparando interfaz (${err?.code || err?.message || 'reintentando'}), reintentando en 1000ms...`);
      scheduleNextRetry(1000);
    }
  };

  retryMainLoadFn = (delayMs = 500) => {
    if (mainPageLoaded || app.isQuitting || !mainWindow || mainWindow.isDestroyed()) return;
    currentAttemptId += 1;
    loadingAttemptInFlight = false;
    if (activeLoadWatchdog) clearTimeout(activeLoadWatchdog);
    scheduleNextRetry(delayMs);
  };

  mainWindow.webContents.on('did-finish-load', () => {
    const currentUrl = mainWindow && !mainWindow.isDestroyed() ? mainWindow.webContents.getURL() : '';
    if (isLoopbackAppOrigin(currentUrl, () => APP_PORT)) {
      mainPageLoaded = true;
      loadingAttemptInFlight = false;
      if (activeLoadWatchdog) clearTimeout(activeLoadWatchdog);
      scheduleRevealMainWindow();
    }
  });

  mainWindow.webContents.on('did-fail-load', (_event, errorCode, errorDescription, validatedURL) => {
    if (errorCode === -3) return; // ERR_ABORTED normal al reintentar
    console.warn(`[MainWindow] did-fail-load (${errorCode}): ${errorDescription} [${validatedURL}]`);
    if (!mainPageLoaded) {
      currentAttemptId += 1;
      loadingAttemptInFlight = false;
      if (activeLoadWatchdog) clearTimeout(activeLoadWatchdog);
      scheduleNextRetry(1000);
    }
  });

  mainWindow.webContents.on('render-process-gone', (_event, details) => {
    console.error('[MainWindow] Renderer terminado inesperadamente:', details?.reason || 'unknown');
    if (!mainPageLoaded && details?.reason !== 'clean-exit') {
      retryMainLoadFn?.(1000);
    }
  });

  loadURLWithRetry();

  mainWindow.on('close', () => {
    if (activeRetryTimer) clearTimeout(activeRetryTimer);
    if (activeLoadWatchdog) clearTimeout(activeLoadWatchdog);
    app.isQuitting = true;
    terminateAllProcesses();
    app.quit();
  });
}

function ensureRemoteBridgeStarted() {
  try {
    const remoteBridgeWorker = require('./main/remote-bridge-worker');
    remoteBridgeWorker.configure({
      configManager,
      memoryManager,
      resolveWorkspaceDir: (cfgSnapshot) =>
        resolveAuthorizedWorkspaceForIpc(
          cfgSnapshot?.workspaceDir,
          cfgSnapshot || configManager.getConfig(),
          configManager.getDefaultWorkspaceDir()
        ),
      getActiveWindowTitles: async () => {
        try {
          if (!desktopCapturer?.getSources) return [];
          const sources = await desktopCapturer.getSources({
            types: ['window'],
            thumbnailSize: { width: 1, height: 1 }
          });
          return (sources || [])
            .map((s) => String(s?.name || '').trim())
            .filter((name) => name && name !== 'Program Manager' && !name.startsWith('AlphaScreen'))
            .slice(0, 12);
        } catch {
          return [];
        }
      },
      prepareRemoteExecution: () => {
        ensureActionApprovalHandler();
        ensureScreenCaptureProvider();
        ensureNativeDesktopProviders();
        syncUpdatedConfigToCore(configManager.getConfig());
      },
      isFrozen: () => {
        try {
          const { emergencyModeManager } = require('../../core/security-os');
          return emergencyModeManager.isFrozen();
        } catch {
          return false;
        }
      }
    });
    remoteBridgeWorker.syncWithConfig().catch(() => {});
  } catch (e) {
    console.warn('[Main] No se pudo iniciar RemoteBridgeWorker:', e?.message || e);
  }
}

function terminateAllProcesses() {
  try {
    const remoteBridgeWorker = require('./main/remote-bridge-worker');
    remoteBridgeWorker.stop({ offlineHeartbeat: true }).catch(() => {});
  } catch {}
  try {
    globalShortcut.unregisterAll();
  } catch {}
  try {
    const { agendaReminderService } = require('../../core/action-os/timers/agenda-reminder-service');
    agendaReminderService.stopWatcher();
  } catch {}
  try {
    const { routineBriefingService } = require('../../core/action-os/timers/routine-briefing-service');
    routineBriefingService.stopWatcher();
  } catch {}
  try {
    const { scheduledMissionsService } = require('../../core/action-os/timers/scheduled-missions-service');
    scheduledMissionsService.stop();
  } catch {}
  try {
    const { killTrackedShellProcesses } = require('../../core/action-os/executors/shell-executor');
    killTrackedShellProcesses();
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
  try {
    const { safeStorage } = require('electron');
    if (safeStorage && typeof safeStorage.isEncryptionAvailable === 'function' && safeStorage.isEncryptionAvailable()) {
      const { preSessionAuth } = require('../../core/identity-os');
      preSessionAuth.setStorageCodec({
        encrypt: (plain) => safeStorage.encryptString(String(plain || '')).toString('base64'),
        decrypt: (cipherB64) => safeStorage.decryptString(Buffer.from(String(cipherB64 || ''), 'base64'))
      });
    }
  } catch (err) {
    console.warn('[AuthGate] No se pudo enlazar safeStorage DPAPI para auth-gate.json:', err?.message || err);
  }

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
    const senderUrl = webContents ? webContents.getURL() : '';
    if (allowedPermissions.has(permission) && isLoopbackAppOrigin(senderUrl, () => APP_PORT)) {
      return callback(true);
    }
    callback(false);
  });

  session.defaultSession.setPermissionCheckHandler((webContents, permission, requestingOrigin) => {
    const candidateOrigin = requestingOrigin || (webContents ? webContents.getURL() : '');
    if (allowedPermissions.has(permission) && isLoopbackAppOrigin(candidateOrigin, () => APP_PORT)) {
      return true;
    }
    return false;
  });

  const cspHeaderValue = buildDesktopCspHeader({ appPort: APP_PORT, isPackaged });
  session.defaultSession.webRequest.onHeadersReceived(
    { urls: [`http://127.0.0.1:${APP_PORT}/*`, `http://localhost:${APP_PORT}/*`] },
    (details, callback) => {
      const nextHeaders = { ...(details.responseHeaders || {}) };
      const existingLower = new Map(Object.keys(nextHeaders).map((k) => [k.toLowerCase(), k]));
      if (!existingLower.has('x-content-type-options')) {
        nextHeaders['X-Content-Type-Options'] = ['nosniff'];
      }
      if (!existingLower.has('x-frame-options')) {
        nextHeaders['X-Frame-Options'] = ['DENY'];
      }
      if (!existingLower.has('referrer-policy')) {
        nextHeaders['Referrer-Policy'] = ['no-referrer'];
      }
      if (!existingLower.has('content-security-policy')) {
        nextHeaders['Content-Security-Policy'] = [cspHeaderValue];
      }
      callback({ responseHeaders: nextHeaders });
    }
  );

  app.on('child-process-gone', (_event, details) => {
    const serviceName = String(details?.serviceName || details?.name || '');
    const isNetworkProc =
      details?.type === 'Utility' && /network/i.test(serviceName);
    if (isNetworkProc) {
      console.warn(`[Main] Servicio de red Chromium reiniciado (${details?.reason || 'crashed'}).`);
      if (!mainPageLoaded && mainWindow && !mainWindow.isDestroyed() && typeof retryMainLoadFn === 'function') {
        retryMainLoadFn(700);
      }
    }
  });

  app.on('web-contents-created', (_, contents) => {
    contents.on('will-attach-webview', (event) => {
      event.preventDefault();
    });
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
  ensureRemoteBridgeStarted();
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
  try {
    const { discordGatewayBot } = require('../../core/action-os/discord/discord-gateway-bot');
    discordGatewayBot.stop(false);
  } catch {}
  terminateAllProcesses();
});

app.on('will-quit', () => {
  terminateAllProcesses();
});

// ==========================================
// CANALES IPC - CORE DE ALPHA DESKTOP
// ==========================================
installAuthorizedIpcGuard(ipcMain, () => APP_PORT);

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

function isEmptyOrMaskedSecretInput(value) {
  if (value === undefined || value === null) return true;
  const clean = String(value).trim();
  if (!clean) return true;
  return clean.includes('••••');
}

function sanitizeConfigForRenderer(cfg) {
  const safe = { ...(cfg || {}) };
  safe.apiKeyConfigured = Boolean(safe.apiKey && String(safe.apiKey).trim());
  safe.apiKeyPreview = safe.apiKeyConfigured ? maskSecretPreview(safe.apiKey) : '';
  delete safe.apiKey;

  safe.groqApiKeyConfigured = Boolean(safe.groqApiKey && String(safe.groqApiKey).trim());
  safe.groqApiKeyPreview = safe.groqApiKeyConfigured ? maskSecretPreview(safe.groqApiKey) : '';
  delete safe.groqApiKey;

  safe.openRouterApiKeyConfigured = Boolean(safe.openRouterApiKey && String(safe.openRouterApiKey).trim());
  safe.openRouterApiKeyPreview = safe.openRouterApiKeyConfigured
    ? maskSecretPreview(safe.openRouterApiKey)
    : '';
  delete safe.openRouterApiKey;

  safe.cloudGatewayTokenConfigured = Boolean(
    safe.cloudGatewayToken && String(safe.cloudGatewayToken).trim()
  );
  safe.cloudGatewayTokenPreview = safe.cloudGatewayTokenConfigured
    ? maskSecretPreview(safe.cloudGatewayToken)
    : '';
  delete safe.cloudGatewayToken;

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

  safe.vscodeBridgeEnabled = Boolean(safe.vscodeBridgeEnabled === true);
  safe.vscodeBridgeAutoTypecheck = Boolean(safe.vscodeBridgeAutoTypecheck === true);
  safe.vscodeBridgeUrl = String(safe.vscodeBridgeUrl || '').trim();
  safe.vscodeBridgeTokenConfigured = Boolean(safe.vscodeBridgeToken && String(safe.vscodeBridgeToken).trim());
  safe.vscodeBridgeTokenPreview = safe.vscodeBridgeTokenConfigured
    ? maskSecretPreview(safe.vscodeBridgeToken)
    : '';
  delete safe.vscodeBridgeToken;

  safe.discordConfigured = Boolean(safe.discordBotToken && String(safe.discordBotToken).trim());
  safe.discordEnabled = Boolean(safe.discordConfigured && safe.discordEnabled === true);
  safe.discordBotUsername = String(safe.discordBotUsername || '').trim();
  safe.discordBotId = String(safe.discordBotId || '').trim();
  safe.discordTokenPreview = safe.discordConfigured ? maskSecretPreview(safe.discordBotToken) : '';
  delete safe.discordBotToken;

  safe.whatsappCloudConfigured = Boolean(
    safe.whatsappPhoneNumberId &&
      String(safe.whatsappPhoneNumberId).trim() &&
      safe.whatsappCloudToken &&
      String(safe.whatsappCloudToken).trim()
  );
  safe.whatsappCloudEnabled = Boolean(safe.whatsappCloudConfigured && safe.whatsappCloudEnabled !== false);
  safe.whatsappPhoneNumberId = String(safe.whatsappPhoneNumberId || '').trim();
  safe.whatsappCloudTokenPreview =
    safe.whatsappCloudToken && String(safe.whatsappCloudToken).trim()
      ? maskSecretPreview(safe.whatsappCloudToken)
      : '';
  delete safe.whatsappCloudToken;

  delete safe.encryptedSecrets;
  delete safe.vaultVersion;
  safe.vaultStatus = configManager.getVaultStatus();
  safe.homeDirectoryPath = os.homedir();
  safe.defaultWorkspaceDir = configManager.getDefaultWorkspaceDir();
  safe.homeWorkspaceAuthorized = Boolean(safe.homeWorkspaceAuthorized === true);
  safe.homeWorkspaceRestrictedWarning = Boolean(configManager.homeWorkspaceWasRestricted);
  return safe;
}

ipcMain.handle('get-config', async () => {
  return sanitizeConfigForRenderer(configManager.getConfig());
});

async function confirmWorkspaceFolderInMain({ canonicalPath, isHome, kind }) {
  if (!mainWindow || mainWindow.isDestroyed()) {
    return false;
  }
  const res = await dialog.showMessageBox(mainWindow, {
    type: isHome ? 'warning' : 'question',
    title: isHome
      ? 'Confirmar alcance completo de carpeta personal'
      : 'Confirmar carpeta autorizada para Alpha',
    message: isHome
      ? '¿Autorizar tu directorio personal completo como espacio de Alpha?'
      : kind === 'authorizedFolder'
        ? '¿Añadir esta carpeta a las rutas autorizadas de Alpha?'
        : '¿Establecer esta carpeta como espacio de trabajo de Alpha?',
    detail: isHome
      ? `Ruta: ${canonicalPath}\n\nAlpha puede leer archivos y crear documentos nuevos dentro del espacio autorizado sin confirmar cada vez. Autorizar toda tu carpeta personal da acceso a Documentos, Escritorio, Descargas y otras subcarpetas.`
      : `Ruta solicitada: ${canonicalPath}\n\nAlpha podrá leer archivos y crear documentos nuevos dentro de esta carpeta sin confirmación repetida.`,
    buttons: ['Cancelar', isHome ? 'Autorizar carpeta personal completa' : 'Autorizar carpeta'],
    defaultId: 0,
    cancelId: 0,
    noLink: true
  });
  return res.response === 1;
}

ipcMain.handle('save-config', async (event, newConfig) => {
  const currentConfig = configManager.getConfig();
  const cleanPatch = { ...(newConfig || {}) };
  const rendererRequestedHomeRevoke = cleanPatch.homeWorkspaceAuthorized === false;
  // Nunca confiar en `homeWorkspaceAuthorized: true` recibido desde el renderer
  delete cleanPatch.homeWorkspaceAuthorized;
  delete cleanPatch.apiKeyConfigured;
  delete cleanPatch.apiKeyPreview;
  delete cleanPatch.groqApiKeyConfigured;
  delete cleanPatch.groqApiKeyPreview;
  delete cleanPatch.openRouterApiKeyConfigured;
  delete cleanPatch.openRouterApiKeyPreview;
  delete cleanPatch.cloudGatewayTokenConfigured;
  delete cleanPatch.cloudGatewayTokenPreview;
  delete cleanPatch.cloudAdminConfigured;
  delete cleanPatch.notionConfigured;
  delete cleanPatch.notionTokenPreview;
  delete cleanPatch.googleOAuthConfigured;
  delete cleanPatch.googleClientSecretConfigured;
  delete cleanPatch.googleClientSecretPreview;
  delete cleanPatch.googleConfigured;
  delete cleanPatch.vaultStatus;
  delete cleanPatch.encryptedSecrets;
  delete cleanPatch.vaultVersion;
  delete cleanPatch.homeDirectoryPath;
  delete cleanPatch.defaultWorkspaceDir;
  delete cleanPatch.homeWorkspaceRestrictedWarning;

  const defaultWsDir = configManager.getDefaultWorkspaceDir();
  let homeAuthorizedByMain = false;

  if (cleanPatch.workspaceDir !== undefined) {
    const cleanWs = String(cleanPatch.workspaceDir || '').trim();
    const effectiveWs = cleanWs || defaultWsDir;
    const authResult = await authorizeWorkspaceOrFolderInMain(effectiveWs, {
      currentConfig,
      defaultWorkspaceDir: defaultWsDir,
      kind: 'workspace',
      confirmInMain: confirmWorkspaceFolderInMain
    });
    cleanPatch.workspaceDir = authResult.canonicalPath;
    if (authResult.isHome && authResult.homeConfirmedByMain) {
      homeAuthorizedByMain = true;
    }
  } else if (rendererRequestedHomeRevoke && isHomeDirectoryPath(currentConfig.workspaceDir)) {
    cleanPatch.workspaceDir = defaultWsDir;
  }

  if (Array.isArray(cleanPatch.authorizedFolders)) {
    const validatedFolders = [];
    for (const dir of cleanPatch.authorizedFolders) {
      if (typeof dir !== 'string' || !dir.trim()) continue;
      if (rendererRequestedHomeRevoke && isHomeDirectoryPath(dir)) continue;
      const authFolder = await authorizeWorkspaceOrFolderInMain(dir, {
        currentConfig,
        defaultWorkspaceDir: defaultWsDir,
        kind: 'authorizedFolder',
        confirmInMain: confirmWorkspaceFolderInMain
      });
      validatedFolders.push(authFolder.canonicalPath);
      if (authFolder.isHome && authFolder.homeConfirmedByMain) {
        homeAuthorizedByMain = true;
      }
    }
    cleanPatch.authorizedFolders = validatedFolders;
  } else if (rendererRequestedHomeRevoke && Array.isArray(currentConfig.authorizedFolders)) {
    cleanPatch.authorizedFolders = currentConfig.authorizedFolders.filter((d) => !isHomeDirectoryPath(d));
  }

  if (rendererRequestedHomeRevoke) {
    cleanPatch.homeWorkspaceAuthorized = false;
  } else if (cleanPatch.workspaceDir !== undefined || cleanPatch.authorizedFolders !== undefined) {
    const nextWs = cleanPatch.workspaceDir !== undefined ? cleanPatch.workspaceDir : currentConfig.workspaceDir;
    const nextExtras =
      cleanPatch.authorizedFolders !== undefined
        ? cleanPatch.authorizedFolders
        : Array.isArray(currentConfig.authorizedFolders)
          ? currentConfig.authorizedFolders
          : [];
    const includesHome = isHomeDirectoryPath(nextWs) || nextExtras.some((d) => isHomeDirectoryPath(d));
    cleanPatch.homeWorkspaceAuthorized = Boolean(
      includesHome && (homeAuthorizedByMain || currentConfig.homeWorkspaceAuthorized === true)
    );
  }

  const protectedSecretKeys = [
    'apiKey',
    'groqApiKey',
    'openRouterApiKey',
    'cloudGatewayToken',
    'cloudAdminSecret',
    'notionToken',
    'googleClientSecret',
    'googleAccessToken',
    'googleRefreshToken',
    'vscodeBridgeToken',
    'discordBotToken',
    'whatsappCloudToken'
  ];
  for (const secretKey of protectedSecretKeys) {
    if (isEmptyOrMaskedSecretInput(cleanPatch[secretKey])) {
      delete cleanPatch[secretKey];
    } else {
      cleanPatch[secretKey] = String(cleanPatch[secretKey]).trim();
    }
  }
  if (cleanPatch.profileAvatarDataUrl !== undefined) {
    cleanPatch.profileAvatarDataUrl = validateProfileAvatarDataUrl(cleanPatch.profileAvatarDataUrl);
  }
  const updated = configManager.saveConfig(cleanPatch);
  try {
    const { configManager: coreConfigManager } = require('../../core/genesis-core');
    coreConfigManager.loadInitialConfigs({ user: updated });
    if (
      updated?.userConsents?.emotionalAdaptation !== true ||
      updated?.userConsents?.voiceProsodyAnalysis !== true
    ) {
      const { affectiveSessionEngine } = require('../../core/persona-engine');
      if (updated?.userConsents?.emotionalAdaptation !== true) {
        affectiveSessionEngine.clearAllSessions();
      }
    }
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
  if (
    newConfig.remoteBridgeEnabled !== undefined ||
    cleanPatch.cloudGatewayToken !== undefined ||
    cleanPatch.cloudGatewayUrl !== undefined ||
    cleanPatch.workspaceDir !== undefined
  ) {
    ensureRemoteBridgeStarted();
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
  const filePath = resolveSafeGenesisDocPath(path.join(rootDir, 'docs/PROJECT_GENESIS'), fileName);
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
    ActionToolBridge.setApprovalHandler(async (req) => {
      try {
        const remoteBridgeWorker = require('./main/remote-bridge-worker');
        const remoteDecision = await remoteBridgeWorker.handleApprovalIfRemote(req);
        if (remoteDecision !== null) {
          return remoteDecision;
        }
      } catch {}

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
          allowSession: req.allowSession !== false,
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
        const resultShot = {
          sourceName: selected.name || 'Pantalla Principal',
          target,
          mimeType: 'image/jpeg',
          width: imgSize.width || thumbWidth,
          height: imgSize.height || thumbHeight,
          base64: jpegBuf.toString('base64'),
          byteLength: jpegBuf.length
        };
        try {
          const remoteBridgeWorker = require('./main/remote-bridge-worker');
          let bridgeBase64 = resultShot.base64;
          if (bridgeBase64.length > 260000 && typeof selected.thumbnail.resize === 'function') {
            try {
              const resized = selected.thumbnail.resize({ width: Math.min(1280, imgSize.width || thumbWidth) });
              bridgeBase64 = resized.toJPEG(72).toString('base64');
            } catch {}
          }
          if (bridgeBase64.length > 480000) {
            bridgeBase64 = selected.thumbnail.toJPEG(58).toString('base64');
          }
          remoteBridgeWorker.recordScreenshotForActiveCommand({
            ...resultShot,
            base64: bridgeBase64
          });
        } catch {}
        return resultShot;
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

    const { OfficeHtmlPdfRenderer } = require('../../core/action-os/executors/pdf-html-renderer');
    const { pathToFileURL } = require('url');
    const activePdfTempUrls = new Set();
    let pdfRenderSessionReady = false;
    OfficeHtmlPdfRenderer.setPdfRenderer(async (sanitizedHtml, renderOpts = {}) => {
      const pdfSession = session.fromPartition('alpha-pdf-render-isolated', { cache: false });
      if (!pdfRenderSessionReady) {
        pdfRenderSessionReady = true;
        pdfSession.webRequest.onBeforeRequest((details, callback) => {
          const reqUrl = String(details.url || '').split('#')[0].split('?')[0].toLowerCase();
          const allowed =
            activePdfTempUrls.has(reqUrl) ||
            /^data:image\/(?:png|jpeg|jpg|webp);base64,/i.test(reqUrl);
          callback({ cancel: !allowed });
        });
      }

      const tmpHtmlPath = path.join(
        app.getPath('temp'),
        `alpha-pdf-render-${Date.now()}-${Math.random().toString(36).slice(2, 8)}.html`
      );
      fs.writeFileSync(tmpHtmlPath, sanitizedHtml, 'utf8');
      const expectedFileUrl = pathToFileURL(tmpHtmlPath).href.toLowerCase();
      activePdfTempUrls.add(expectedFileUrl);

      const rawW = Number(renderOpts.pageWidthPt || 0);
      const rawH = Number(renderOpts.pageHeightPt || 0);
      const hasCustomPt = Number.isFinite(rawW) && Number.isFinite(rawH) && rawW > 72 && rawH > 72;
      const effectiveLandscape = hasCustomPt ? rawW > rawH || Boolean(renderOpts.landscape) : Boolean(renderOpts.landscape);
      const baseWinW = hasCustomPt
        ? Math.round((rawW * 96) / 72)
        : effectiveLandscape
          ? renderOpts.pageSize === 'Letter'
            ? 1056
            : 1123
          : renderOpts.pageSize === 'Letter'
            ? 816
            : 794;
      const baseWinH = hasCustomPt
        ? Math.round((rawH * 96) / 72)
        : effectiveLandscape
          ? renderOpts.pageSize === 'Letter'
            ? 816
            : 794
          : renderOpts.pageSize === 'Letter'
            ? 1056
            : 1123;

      const renderWin = new BrowserWindow({
        show: false,
        width: Math.max(200, Math.min(2400, baseWinW)),
        height: Math.max(200, Math.min(2400, baseWinH)),
        webPreferences: {
          session: pdfSession,
          nodeIntegration: false,
          contextIsolation: true,
          sandbox: true,
          webSecurity: true,
          javascript: false
        }
      });

      try {
        renderWin.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
        renderWin.webContents.on('will-attach-webview', (ev) => ev.preventDefault());
        renderWin.webContents.on('will-navigate', (ev, navUrl) => {
          const cleanNav = String(navUrl || '').split('#')[0].split('?')[0].toLowerCase();
          if (cleanNav !== expectedFileUrl) {
            ev.preventDefault();
          }
        });

        await renderWin.loadFile(tmpHtmlPath);
        await new Promise((r) => setTimeout(r, 80));
        const printPageSize = hasCustomPt
          ? {
              width: Math.min(rawW, rawH) / 72,
              height: Math.max(rawW, rawH) / 72
            }
          : renderOpts.pageSize === 'Letter'
            ? 'Letter'
            : 'A4';
        const pdfBuffer = await renderWin.webContents.printToPDF({
          printBackground: true,
          preferCSSPageSize: true,
          margins: { marginType: 'none' },
          pageSize: printPageSize,
          landscape: effectiveLandscape
        });
        return Buffer.from(pdfBuffer);
      } finally {
        activePdfTempUrls.delete(expectedFileUrl);
        try {
          if (!renderWin.isDestroyed()) renderWin.destroy();
        } catch {}
        try {
          fs.unlinkSync(tmpHtmlPath);
        } catch {}
      }
    });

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

    const { routineBriefingService } = require('../../core/action-os/timers/routine-briefing-service');
    routineBriefingService.setBriefingHandler((report) => {
      if (Notification.isSupported()) {
        new Notification({
          title: report.routineTitle || 'Briefing Diario de Alpha',
          body: (report.spokenScript || '').slice(0, 180),
          icon: iconPath,
          silent: false
        }).show();
      }
      if (mainWindow && !mainWindow.isDestroyed()) {
        mainWindow.webContents.send('routine-briefing-triggered', report);
      }
    });
    routineBriefingService.startWatcher(60000, () => configManager.getConfig()?.username || '');

    const { WhatsAppExecutor } = require('../../core/action-os/executors/whatsapp-executor');
    WhatsAppExecutor.setConfigResolver(() => {
      const c = configManager.getConfig();
      const active = c?.whatsappCloudEnabled !== false;
      return {
        phoneNumberId: active ? String(c?.whatsappPhoneNumberId || '') : '',
        accessToken: active ? String(c?.whatsappCloudToken || '') : ''
      };
    });

    const { scheduledMissionsService } = require('../../core/action-os/timers/scheduled-missions-service');
    scheduledMissionsService.setRunner(async (mission) => {
      const { cfg, workspaceDir } = resolveMainOfficeScope();
      const { brainOS } = require('../../core/genesis-core');
      return new Promise((resolve) => {
        const reqId = `mission_${mission.missionId}_${Date.now()}`;
        const promptText = `[Misión Autónoma Programada: ${mission.title}]\nSolo realiza consultas o borradores seguros (cualquier envío o modificación crítica requiere confirmación explícita).\nInstrucción: ${mission.prompt}`;
        brainOS
          .executeChatStream(
            reqId,
            promptText,
            [],
            workspaceDir,
            () => {},
            (res) => {
              resolve({ summary: String(res?.response || 'Misión completada').slice(0, 800) });
            },
            {
              sessionId: `mission_session_${mission.missionId}`,
              userId: cfg.username || 'alberto_genesis_id',
              activeUserName: cfg.username || ''
            }
          )
          .catch((err) => resolve({ summary: err?.message || 'Error ejecutando misión' }));
      });
    });
    scheduledMissionsService.start();

    coreEventBus.subscribe('mission:executed', (ev) => {
      const mission = ev?.payload?.mission;
      if (!mission) return;
      if (Notification.isSupported()) {
        new Notification({
          title: `Misión Alpha: ${mission.title}`,
          body: String(mission.lastSummary || '').slice(0, 180),
          icon: iconPath
        }).show();
      }
      if (mainWindow && !mainWindow.isDestroyed()) {
        mainWindow.webContents.send('scheduled-mission-triggered', mission);
      }
    });

    coreEventBus.subscribe('academy:rule-suggested', (ev) => {
      if (mainWindow && !mainWindow.isDestroyed()) {
        mainWindow.webContents.send('academy-rule-suggested', ev?.payload?.rule || null);
      }
    });

    // Renderizador aislado Chromium -> RGBA/PNG para banners decorados y GIFs animados de Discord
    const { DiscordBannerEngine } = require('../../core/action-os/discord/discord-banner-engine');
    const activeBannerTempUrls = new Set();
    let bannerSessionReady = false;
    DiscordBannerEngine.setFrameRenderer(async (htmlContent, width, height) => {
      const bannerSession = session.fromPartition('alpha-discord-banner-isolated', { cache: false });
      if (!bannerSessionReady) {
        bannerSessionReady = true;
        bannerSession.webRequest.onBeforeRequest((details, callback) => {
          const reqUrl = String(details.url || '').split('#')[0].split('?')[0].toLowerCase();
          if (reqUrl.startsWith('data:') || activeBannerTempUrls.has(reqUrl)) {
            return callback({ cancel: false });
          }
          callback({ cancel: true });
        });
      }

      const tmpDir = app.getPath('temp');
      const tmpHtmlPath = path.join(tmpDir, `alpha-banner-${Date.now()}-${Math.random().toString(36).slice(2)}.html`);
      const expectedFileUrl = pathToFileURL(tmpHtmlPath).toString().split('#')[0].split('?')[0].toLowerCase();
      activeBannerTempUrls.add(expectedFileUrl);
      fs.writeFileSync(tmpHtmlPath, String(htmlContent || ''), 'utf8');

      const win = new BrowserWindow({
        show: false,
        frame: false,
        useContentSize: true,
        width,
        height,
        enableLargerThanScreen: true,
        webPreferences: {
          session: bannerSession,
          nodeIntegration: false,
          contextIsolation: true,
          sandbox: true,
          webSecurity: true,
          javascript: false
        }
      });

      try {
        win.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
        win.webContents.on('will-attach-webview', (ev) => ev.preventDefault());
        await win.loadFile(tmpHtmlPath);
        await new Promise((r) => setTimeout(r, 35));
        const captured = await win.webContents.capturePage({ x: 0, y: 0, width, height });
        const sz = captured.getSize();
        const exactImg =
          sz.width !== width || sz.height !== height
            ? captured.resize({ width, height, quality: 'best' })
            : captured;
        const bgra = exactImg.toBitmap();
        const rgba = new Uint8Array(bgra.length);
        for (let i = 0; i < bgra.length; i += 4) {
          rgba[i] = bgra[i + 2];
          rgba[i + 1] = bgra[i + 1];
          rgba[i + 2] = bgra[i];
          rgba[i + 3] = bgra[i + 3];
        }
        return {
          rgba,
          pngBuffer: exactImg.toPNG()
        };
      } finally {
        activeBannerTempUrls.delete(expectedFileUrl);
        try {
          if (!win.isDestroyed()) win.destroy();
        } catch {}
        try {
          fs.unlinkSync(tmpHtmlPath);
        } catch {}
      }
    });

    // Arrancar Bot de Discord en vivo si el propietario lo dejó conectado y habilitado
    const bootCfg = configManager.getConfig();
    if (
      bootCfg.discordEnabled === true &&
      bootCfg.discordGatewayAutoStart !== false &&
      bootCfg.discordBotToken &&
      String(bootCfg.discordBotToken).trim()
    ) {
      isPersonalDiscordOwnerAuthorized()
        .then((authorized) => {
          if (!authorized) return;
          const { discordGatewayBot } = require('../../core/action-os/discord/discord-gateway-bot');
          discordGatewayBot.start(bootCfg.discordBotToken).catch(() => {});
        })
        .catch(() => {});
    }

    ensureEmergencyModeBindings();
  } catch (e) {
    console.error('[Main] No se pudieron registrar proveedores nativos de escritorio:', e);
  }
}

let emergencyBindingsRegistered = false;

function broadcastEmergencyState(state) {
  try {
    if (mainWindow && !mainWindow.isDestroyed()) {
      mainWindow.webContents.send('emergency-mode-changed', state);
    }
  } catch {}
}

function ensureEmergencyModeBindings() {
  if (emergencyBindingsRegistered) return;
  emergencyBindingsRegistered = true;
  try {
    const { emergencyModeManager } = require('../../core/security-os');
    const { ActionToolBridge } = require('../../core/action-os/bridge/action-tool-bridge');
    const { desktopTimerService } = require('../../core/action-os/timers/desktop-timer-service');
    const { agendaReminderService } = require('../../core/action-os/timers/agenda-reminder-service');

    emergencyModeManager.registerStopHandler(() => {
      for (const [id, entry] of pendingToolApprovals.entries()) {
        pendingToolApprovals.delete(id);
        try {
          entry.resolve('deny');
        } catch {}
      }
      ActionToolBridge.resetSessionApprovals();
      ActionToolBridge.clearAuthorizedReadFiles();
      clearMainFolderPermissions();
      clearMainFileReadGrants();
      clearMainCreatedPathGrants();
      try {
        const { vscodeBridgeService } = require('../../core/mcp');
        vscodeBridgeService.disconnect();
      } catch {}
      try {
        const { discordGatewayBot } = require('../../core/action-os/discord/discord-gateway-bot');
        discordGatewayBot.stop(false);
      } catch {}
      try {
        const remoteBridgeWorker = require('./main/remote-bridge-worker');
        remoteBridgeWorker.stop({ offlineHeartbeat: true }).catch(() => {});
      } catch {}

      try {
        agendaReminderService.stopWatcher();
      } catch {}
      try {
        const { routineBriefingService } = require('../../core/action-os/timers/routine-briefing-service');
        routineBriefingService.stopWatcher();
      } catch {}
      try {
        const { scheduledMissionsService } = require('../../core/action-os/timers/scheduled-missions-service');
        scheduledMissionsService.stop();
      } catch {}
      try {
        for (const t of desktopTimerService.listTimers()) {
          if (t.status === 'scheduled') {
            desktopTimerService.cancelTimer(t.timerId);
          }
        }
      } catch {}
      try {
        const updated = configManager.saveConfig({
          userConsents: {
            continuousListening: false,
            ambientListening: false
          }
        });
        syncUpdatedConfigToCore(updated);
      } catch {}
      return 0;
    });
  } catch (err) {
    console.error('[Main] No se pudieron enlazar hooks de Modo de Emergencia:', err);
  }
}

async function revokeGatewayInstallationToken(cfg) {
  const gatewayUrl = String(cfg?.cloudGatewayUrl || '').trim().replace(/\/+$/, '');
  const token = String(cfg?.cloudGatewayToken || '').trim();
  if (!gatewayUrl || !token) {
    return {
      attempted: false,
      revoked: false,
      tokenType: 'no-gateway',
      reason: 'Esta instalación no tiene Gateway ni token configurado.'
    };
  }

  try {
    const response = await fetch(`${gatewayUrl}/v1/token/self-revoke`, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${token}`
      },
      signal: AbortSignal.timeout(6000)
    });
    const body = await response.json().catch(() => ({}));
    if (!response.ok) {
      return {
        attempted: true,
        revoked: false,
        tokenType: 'offline-or-error',
        reason: body?.error || `El Gateway respondió HTTP ${response.status} al intentar revocar el token.`
      };
    }
    return {
      attempted: true,
      revoked: Boolean(body?.revoked),
      tokenType: String(body?.tokenType || (body?.revoked ? 'individual-kv' : 'shared-static')),
      ...(body?.reason ? { reason: String(body.reason) } : {}),
      ...(body?.tokenId ? { tokenId: String(body.tokenId) } : {})
    };
  } catch (err) {
    return {
      attempted: true,
      revoked: false,
      tokenType: 'offline-or-error',
      reason: `No se pudo contactar con el Gateway (${err?.message || 'sin conexión'}). El bloqueo local sigue activo.`
    };
  }
}

ipcMain.handle('action-approval-respond', async (event, { approvalId, decision }) => {
  const entry = pendingToolApprovals.get(approvalId);
  if (entry) {
    pendingToolApprovals.delete(approvalId);
    let chosen = decision || 'deny';
    if (chosen === 'allow_session' && entry.allowSession === false) {
      chosen = 'deny';
    }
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

ipcMain.on('alpha-core-chat-stream', async (event, { requestId, message, history, workspaceDir, voiceSignals }) => {
  ensureActionApprovalHandler();
  ensureScreenCaptureProvider();
  ensureNativeDesktopProviders();
  ensureRemoteBridgeStarted();
  const { brainOS } = require('../../core/brain-os');
  const { eventBus: coreEventBus } = require('../../core/genesis-core');
  const { ActionToolBridge } = require('../../core/action-os/bridge/action-tool-bridge');
  let unsubToolStatus = null;
  let unsubGeneratedMedia = null;
  let unsubCreatedFile = null;
  try {
    syncUpdatedConfigToCore(configManager.getConfig());
    const effectiveWorkspaceDir = resolveAuthorizedWorkspaceForIpc(
      workspaceDir,
      configManager.getConfig(),
      configManager.getDefaultWorkspaceDir()
    );
    ActionToolBridge.setAuthorizedReadFiles(getMainAuthorizedReadFiles());

    unsubToolStatus = coreEventBus.subscribe('action:tool-status', (ev) => {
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
    unsubGeneratedMedia = coreEventBus.subscribe('action:generated-media', (ev) => {
      const payload = ev?.payload || {};
      if (payload.requestId !== requestId || !payload.base64) return;
      try {
        event.sender.send('chat-stream-chunk', {
          requestId,
          text: '',
          done: false,
          mediaItem: {
            mimeType: payload.mimeType || 'image/png',
            base64: payload.base64,
            outputPath: payload.outputPath || '',
            model: payload.model,
            caption: payload.caption,
            remainingWeeklyImages: payload.remainingWeeklyImages ?? null
          }
        });
      } catch {}
    });
    unsubCreatedFile = coreEventBus.subscribe('action:created-file', (ev) => {
      const payload = ev?.payload || {};
      if (payload.requestId !== requestId || !payload.filePath) return;
      recordAuthorizedCreatedPath(payload.filePath, payload.folderPath);
      try {
        event.sender.send('chat-stream-chunk', {
          requestId,
          text: '',
          done: false,
          createdFileItem: {
            kind: payload.kind || 'file',
            filePath: payload.filePath,
            fileName: payload.fileName || path.basename(payload.filePath),
            folderPath: payload.folderPath || path.dirname(payload.filePath)
          }
        });
      } catch {}
    });
    const cfgSnapshot = configManager.getConfig();
    const allowVoiceProsody =
      cfgSnapshot?.userConsents?.emotionalAdaptation === true &&
      cfgSnapshot?.userConsents?.voiceProsodyAnalysis === true;
    let safeVoiceSignals;
    if (allowVoiceProsody && voiceSignals && typeof voiceSignals === 'object') {
      safeVoiceSignals = {
        ...(Number.isFinite(voiceSignals.speakingRateWordsPerSec)
          ? { speakingRateWordsPerSec: Number(voiceSignals.speakingRateWordsPerSec) }
          : {}),
        ...(Number.isFinite(voiceSignals.pauseRatio) ? { pauseRatio: Number(voiceSignals.pauseRatio) } : {}),
        ...(Number.isFinite(voiceSignals.rmsEnergyMean) ? { rmsEnergyMean: Number(voiceSignals.rmsEnergyMean) } : {}),
        ...(Number.isFinite(voiceSignals.rmsEnergyVariance)
          ? { rmsEnergyVariance: Number(voiceSignals.rmsEnergyVariance) }
          : {}),
        ...(Number.isFinite(voiceSignals.pitchMeanHz) ? { pitchMeanHz: Number(voiceSignals.pitchMeanHz) } : {}),
        ...(Number.isFinite(voiceSignals.pitchVarianceHz)
          ? { pitchVarianceHz: Number(voiceSignals.pitchVarianceHz) }
          : {}),
        ...(Number.isFinite(voiceSignals.utteranceDurationMs)
          ? { utteranceDurationMs: Number(voiceSignals.utteranceDurationMs) }
          : {}),
        ...(Number.isFinite(voiceSignals.estimatedSnrDb)
          ? { estimatedSnrDb: Number(voiceSignals.estimatedSnrDb) }
          : {}),
        speakerQualityOk: voiceSignals.speakerQualityOk !== false
      };
    }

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
          latencyMs: finalResult.latencyMs,
          ttsRateMultiplier: finalResult.ttsRateMultiplier ?? 1
        });
      },
      safeVoiceSignals ? { voiceSignals: safeVoiceSignals } : undefined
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
    if (typeof unsubGeneratedMedia === 'function') {
      unsubGeneratedMedia();
    }
    if (typeof unsubCreatedFile === 'function') {
      unsubCreatedFile();
    }
  }
});

ipcMain.handle('get-orchestrator-history', async () => {
  const { intelligenceOrchestrator } = require('../../core/genesis-core');
  return intelligenceOrchestrator.getDecisionHistory();
});

ipcMain.handle('execute-action', async (event, actionData) => {
  const cfg = configManager.getConfig();
  const defaultWs = configManager.getDefaultWorkspaceDir();
  const safeData = { ...(actionData || {}) };
  const rawWsId = typeof safeData.workspaceId === 'string' ? safeData.workspaceId.trim() : '';
  const looksLikePath = Boolean(
    rawWsId && (path.isAbsolute(rawWsId) || /[\\/]/.test(rawWsId) || rawWsId.includes('..'))
  );
  const authorizedWs = resolveAuthorizedWorkspaceForIpc(
    looksLikePath ? rawWsId : '',
    cfg,
    defaultWs
  );
  if (looksLikePath) {
    safeData.workspaceId = authorizedWs;
  }

  if (safeData.executorId === 'shell') {
    const { evaluateShellCommand } = require('../../core/security-os/shell-policy');
    const cmd = String(safeData?.parameters?.command || '');
    const shellCheck = evaluateShellCommand(cmd, safeData?.parameters?.cwd, authorizedWs, false);
    if (shellCheck.decision !== 'allow') {
      throw new Error('Ejecución directa de shell restringida fuera del flujo con confirmación ActionToolBridge.');
    }
    safeData.parameters = {
      ...(safeData.parameters || {}),
      workspacePath: authorizedWs,
      cwd: shellCheck.normalizedCwd
    };
  }
  const { actionOS } = require('../../core/genesis-core');
  return actionOS.execute(safeData);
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
  const cleanUpdates = { ...(updates || {}) };
  if (cleanUpdates.configuration && typeof cleanUpdates.configuration.path === 'string' && cleanUpdates.configuration.path.trim()) {
    const cfg = configManager.getConfig();
    const authRes = await authorizeWorkspaceOrFolderInMain(cleanUpdates.configuration.path, {
      currentConfig: cfg,
      defaultWorkspaceDir: configManager.getDefaultWorkspaceDir(),
      kind: 'workspaceUpdate',
      confirmInMain: confirmWorkspaceFolderInMain
    });
    cleanUpdates.configuration = {
      ...cleanUpdates.configuration,
      path: authRes.canonicalPath
    };
  }
  const { workspaceService } = require('../../core/genesis-core');
  return workspaceService.updateWorkspace(workspaceId, cleanUpdates);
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

ipcMain.handle('fs-write-file', async (event, { path: targetPath, content }) => {
  const { safeDirectFsWrite } = require('../../core/filesystem-os/safe-direct-ipc');
  const { filesystemOS } = require('../../core/genesis-core');
  const { cfg, workspaceDir } = resolveMainOfficeScope();
  const authorizedRoots = Array.isArray(cfg?.authorizedFolders) ? cfg.authorizedFolders : [];
  return safeDirectFsWrite({
    targetPath,
    content: String(content ?? ''),
    workspacePath: workspaceDir,
    authorizedRoots,
    writeFn: (resolvedPath, nextContent) => filesystemOS.writeFile(resolvedPath, nextContent)
  });
});

ipcMain.handle('fs-delete', async (event, targetPath) => {
  const { safeDirectFsDelete } = require('../../core/filesystem-os/safe-direct-ipc');
  const { filesystemOS } = require('../../core/genesis-core');
  const { cfg, workspaceDir } = resolveMainOfficeScope();
  const authorizedRoots = Array.isArray(cfg?.authorizedFolders) ? cfg.authorizedFolders : [];
  return safeDirectFsDelete({
    targetPath,
    workspacePath: workspaceDir,
    authorizedRoots,
    deleteFn: (resolvedPath) => filesystemOS.delete(resolvedPath)
  });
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
  const cfg = configManager.getConfig();
  const defaultWs = configManager.getDefaultWorkspaceDir();
  const rawWsId = typeof workspaceId === 'string' ? workspaceId.trim() : '';
  const looksLikePath = Boolean(
    rawWsId && (path.isAbsolute(rawWsId) || /[\\/]/.test(rawWsId) || rawWsId.includes('..'))
  );
  const authorizedWs = resolveAuthorizedWorkspaceForIpc(
    looksLikePath ? rawWsId : '',
    cfg,
    defaultWs
  );
  const safeWorkspaceId = looksLikePath ? authorizedWs : workspaceId;
  let safeParameters = parameters;

  if (executorId === 'shell') {
    const { evaluateShellCommand } = require('../../core/security-os/shell-policy');
    const cmd = String(parameters?.command || '');
    const shellCheck = evaluateShellCommand(cmd, parameters?.cwd, authorizedWs, false);
    if (shellCheck.decision !== 'allow') {
      throw new Error('Registro directo de shell no seguro bloqueado: utiliza la confirmación de ActionToolBridge.');
    }
    safeParameters = {
      ...(parameters || {}),
      workspacePath: authorizedWs,
      cwd: shellCheck.normalizedCwd
    };
  }
  const { actionOS } = require('../../core/genesis-core');
  return actionOS.registerAction({ executorId, name, description, parameters: safeParameters, workspaceId: safeWorkspaceId, planId, goalId, requestId, metadata });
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

ipcMain.handle('voice-transcribe-audio', async (event, { audioBuffer, audioBase64, mimeType, language, isolatePrimarySpeaker, prompt, preferLocalOnly }) => {
  const cfg = configManager.getConfig();
  const consents = cfg.userConsents || {};
  if (consents.voiceCapture === false) {
    throw new Error('La captura y transcripción de voz está desactivada en Privacidad y Consentimientos.');
  }
  const { voiceService } = require('../../core/voice');
  const isolate =
    isolatePrimarySpeaker !== undefined
      ? Boolean(isolatePrimarySpeaker)
      : cfg.voiceProximityFilterEnabled !== false;
  return voiceService.transcribeAudio({
    audioBuffer,
    audioBase64,
    mimeType,
    language,
    isolatePrimarySpeaker: isolate,
    ...(typeof prompt === 'string' ? { prompt } : {}),
    ...(preferLocalOnly !== undefined ? { preferLocalOnly: Boolean(preferLocalOnly) } : {})
  });
});

ipcMain.handle('voice-get-speaker-reference', async (event, username) => {
  const { voiceService } = require('../../core/voice');
  return voiceService.getOwnerVoiceprint(String(username || ''));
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
  const consents = configManager.getConfig().userConsents || {};
  if (consents.voiceCapture === false || consents.audioSampleStorage === false) {
    throw new Error('El guardado de muestras de audio en disco está desactivado en Privacidad y Consentimientos.');
  }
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

ipcMain.handle('voice-speech-get-preferences', async () => {
  const cfg = configManager.getConfig();
  return configManager.normalizeSpeechPreferences(cfg.speechPreferences, null);
});

ipcMain.handle('voice-speech-update-preferences', async (event, updates) => {
  const cfg = configManager.getConfig();
  const normalized = configManager.normalizeSpeechPreferences(cfg.speechPreferences, updates || {});
  const cfgUpdated = configManager.saveConfig({ speechPreferences: normalized });
  syncUpdatedConfigToCore(cfgUpdated);
  return cfgUpdated.speechPreferences;
});

// Handlers IPC para Puerta de Acceso Pre-Sesión, Tokens Únicos y 12 Palabras
ipcMain.handle('auth-gate-status', async () => {
  const { preSessionAuth } = require('../../core/identity-os');
  return preSessionAuth.getStatus();
});

function syncAuthenticatedAccountToConfig(account, extraPatch = {}) {
  const cfg = configManager.getConfig();
  const nextUsername = account?.username ? String(account.username).trim() : cfg.username;
  const patch = {
    ...extraPatch,
    ...(nextUsername ? { username: nextUsername } : {})
  };
  if (Object.keys(patch).length === 0) return cfg;
  const updated = configManager.saveConfig(patch);
  try {
    const { configManager: coreConfigManager } = require('../../core/genesis-core');
    coreConfigManager.loadInitialConfigs({ user: updated });
  } catch {}
  return updated;
}

ipcMain.handle('auth-gate-activate', async (event, payload) => {
  const { preSessionAuth } = require('../../core/identity-os');
  const cfg = configManager.getConfig();
  const res = await preSessionAuth.activateWithGateway(payload, {
    gatewayUrl: cfg.cloudGatewayUrl
  });

  if (res?.success && res.cloudValidated && payload?.activationToken) {
    applyActivationPatchToConfig(res.account, payload);
  } else if (res?.success && res?.account?.username) {
    syncAuthenticatedAccountToConfig(res.account);
  }

  return res;
});

function applyActivationPatchToConfig(account, payload) {
  const extraPatch = {
    cloudGatewayToken: String(payload.activationToken).trim(),
    aiProvider: 'alpha-cloud'
  };
  const fallbackAccount = account?.username ? account : { username: payload?.username };
  const res = syncAuthenticatedAccountToConfig(fallbackAccount, extraPatch);
  ensureRemoteBridgeStarted();
  return res;
}

ipcMain.handle('auth-gate-login', async (event, payload) => {
  const { preSessionAuth } = require('../../core/identity-os');
  const res = await preSessionAuth.loginWithCredentials(payload);
  if (res?.success && res?.account) {
    syncAuthenticatedAccountToConfig(res.account);
  }
  return res;
});

ipcMain.handle('auth-gate-recover', async (event, payload) => {
  const { preSessionAuth } = require('../../core/identity-os');
  const res = await preSessionAuth.recoverWithSeedPhrase(payload);
  if (res?.success && res?.account) {
    syncAuthenticatedAccountToConfig(res.account);
  }
  return res;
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

async function checkGatewayStatusForCredentials(url, token) {
  const { GoogleAuthentication } = require('../../core/ai-provider-os');
  const cfg = configManager.getConfig();
  const effectiveUrl = String(url || cfg.cloudGatewayUrl || '').trim();
  const effectiveToken = isEmptyOrMaskedSecretInput(token)
    ? String(cfg.cloudGatewayToken || '').trim()
    : String(token).trim();
  return GoogleAuthentication.testCloudGateway(effectiveUrl, effectiveToken);
}

ipcMain.handle('cloud-gateway-test', async (event, { url, token }) => {
  return checkGatewayStatusForCredentials(url, token);
});

ipcMain.handle('cloud-plan-status', async (event, options) => {
  return checkGatewayStatusForCredentials(options?.url, options?.token);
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
    const cfg = configManager.getConfig();
    const cleanCandidate = workspaceDir ? String(workspaceDir).trim() : '';
    const effectiveWs = cleanCandidate
      ? resolveAuthorizedWorkspaceForIpc(cleanCandidate, cfg, configManager.getDefaultWorkspaceDir())
      : resolveAuthorizedWorkspaceForIpc('', cfg, configManager.getDefaultWorkspaceDir());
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

// Conector real del Marketplace: VS Code Bridge (MCP local)
ipcMain.handle('vscode-bridge-status', async (event, options) => {
  try {
    const { vscodeBridgeService } = require('../../core/mcp');
    const cfg = configManager.getConfig();
    const status = await vscodeBridgeService.getStatus({
      url: options?.url || undefined,
      token: options?.token || undefined,
      refresh: Boolean(options?.refresh)
    });
    return {
      ...status,
      enabled: Boolean(cfg.vscodeBridgeEnabled === true),
      autoTypecheck: Boolean(cfg.vscodeBridgeAutoTypecheck === true)
    };
  } catch (err) {
    return {
      ok: false,
      configured: false,
      enabled: false,
      connected: false,
      extensionInstalled: false,
      extensionPath: '',
      url: '',
      tokenPreview: '',
      workspaceFolders: [],
      tools: [],
      error: err?.message || 'Error comprobando el puente VS Code MCP.'
    };
  }
});

ipcMain.handle('vscode-bridge-install-extension', async () => {
  try {
    const { vscodeBridgeService } = require('../../core/mcp');
    const installRes = vscodeBridgeService.installExtensionFromRepo(rootDir);
    const status = await vscodeBridgeService.getStatus({ refresh: true });
    return {
      ...status,
      installOk: installRes.ok,
      installMessage: installRes.message,
      error: installRes.ok ? status.error : installRes.error
    };
  } catch (err) {
    return {
      ok: false,
      installOk: false,
      error: err?.message || 'No se pudo instalar la extensión puente en VS Code.'
    };
  }
});

ipcMain.handle('vscode-bridge-connect', async (event, payload) => {
  try {
    const { vscodeBridgeService, isLoopbackHttpUrl } = require('../../core/mcp');
    const customUrl = String(payload?.url || '').trim();
    const customToken = String(payload?.token || '').trim();

    if (customUrl && !isLoopbackHttpUrl(customUrl)) {
      return {
        ok: false,
        connected: false,
        error: 'Por seguridad, el puente VS Code MCP solo permite direcciones locales (http://127.0.0.1 o localhost).'
      };
    }

    const patch = {
      vscodeBridgeEnabled: true,
      ...(typeof payload?.autoTypecheck === 'boolean'
        ? { vscodeBridgeAutoTypecheck: payload.autoTypecheck }
        : {}),
      ...(customUrl ? { vscodeBridgeUrl: customUrl } : {}),
      ...(customToken && !isEmptyOrMaskedSecretInput(customToken)
        ? { vscodeBridgeToken: customToken }
        : {})
    };
    const updated = configManager.saveConfig(patch);
    syncUpdatedConfigToCore(updated);

    const status = await vscodeBridgeService.getStatus({
      url: customUrl || undefined,
      token: customToken || undefined,
      refresh: true
    });
    return {
      ...status,
      enabled: true,
      autoTypecheck: Boolean(updated.vscodeBridgeAutoTypecheck === true),
      ok: Boolean(status.connected)
    };
  } catch (err) {
    return {
      ok: false,
      connected: false,
      error: err?.message || 'No se pudo conectar con el puente MCP de VS Code.'
    };
  }
});

// Conector personal privado del propietario: Discord Bot API v10
async function isPersonalDiscordOwnerAuthorized(workspaceDirOverride) {
  try {
    const { CreatorAuthority } = require('../../core/action-os/creator/creator-authority');
    const cfg = configManager.getConfig();
    const effectiveWs = resolveAuthorizedWorkspaceForIpc(
      workspaceDirOverride || '',
      cfg,
      configManager.getDefaultWorkspaceDir()
    );
    const status = await CreatorAuthority.getStatus(effectiveWs, { verifyRemote: false });
    if (status?.isCreator || status?.adminVerified || Boolean(cfg.cloudAdminSecret && String(cfg.cloudAdminSecret).trim())) {
      return true;
    }
    if (cfg.cloudGatewayToken && cfg.cloudGatewayUrl) {
      const planRes = await checkGatewayStatusForCredentials(cfg.cloudGatewayUrl, cfg.cloudGatewayToken);
      if (
        planRes?.ok &&
        planRes?.valid &&
        (planRes.role === 'admin' || planRes.planId === 'owner' || planRes.unlimited)
      ) {
        return true;
      }
    }
    return false;
  } catch {
    return false;
  }
}

ipcMain.handle('discord-status', async (event, options) => {
  const authorized = await isPersonalDiscordOwnerAuthorized(options?.workspaceDir);
  if (!authorized) {
    return {
      ok: false,
      authorized: false,
      configured: false,
      enabled: false,
      guilds: [],
      guildsCount: 0,
      error: 'Conector disponible únicamente para la edición personal del propietario.'
    };
  }

  const cfg = configManager.getConfig();
  const configured = Boolean(cfg.discordBotToken && String(cfg.discordBotToken).trim());
  const enabled = Boolean(configured && cfg.discordEnabled === true);
  const { discordGatewayBot } = require('../../core/action-os/discord/discord-gateway-bot');
  const { discordGuildStore } = require('../../core/action-os/discord/discord-guild-store');
  const baseStatus = {
    authorized: true,
    configured,
    enabled,
    botId: cfg.discordBotId || '',
    botUsername: cfg.discordBotUsername || '',
    inviteUrl: cfg.discordBotId
      ? `https://discord.com/oauth2/authorize?client_id=${encodeURIComponent(String(cfg.discordBotId))}&permissions=8&scope=${encodeURIComponent('bot applications.commands')}`
      : '',
    tokenPreview: configured ? maskSecretPreview(cfg.discordBotToken) : '',
    guilds: [],
    guildsCount: 0,
    gateway: discordGatewayBot.getStatus(),
    guildConfigs: discordGuildStore.listAllGuildConfigs()
  };

  if (!configured || !options?.refresh) {
    return { ok: true, ...baseStatus };
  }

  try {
    const { DiscordExecutor } = require('../../core/action-os/executors/discord-executor');
    const check = await DiscordExecutor.testConnection(cfg.discordBotToken);
    if (check.ok) {
      const updated = configManager.saveConfig({
        discordBotId: check.botId || baseStatus.botId,
        discordBotUsername: check.botUsername || baseStatus.botUsername
      });
      syncUpdatedConfigToCore(updated);
    }
    return {
      ...baseStatus,
      ...check,
      authorized: true,
      enabled,
      botId: check.botId || baseStatus.botId,
      botUsername: check.botUsername || baseStatus.botUsername,
      inviteUrl: check.inviteUrl || baseStatus.inviteUrl,
      guilds: check.guilds || [],
      guildsCount: typeof check.guildsCount === 'number' ? check.guildsCount : (check.guilds || []).length,
      gateway: discordGatewayBot.getStatus(),
      guildConfigs: discordGuildStore.listAllGuildConfigs()
    };
  } catch (err) {
    return {
      ok: false,
      ...baseStatus,
      error: err?.message || 'Error comprobando el bot de Discord.'
    };
  }
});

ipcMain.handle('discord-connect', async (event, payload) => {
  const authorized = await isPersonalDiscordOwnerAuthorized(payload?.workspaceDir);
  if (!authorized) {
    return {
      ok: false,
      authorized: false,
      configured: false,
      enabled: false,
      error: 'Función privada no autorizada en esta instalación.'
    };
  }

  const cfg = configManager.getConfig();
  const inputToken = String(payload?.token || '').trim();
  const effectiveToken =
    inputToken && !isEmptyOrMaskedSecretInput(inputToken)
      ? inputToken.replace(/^Bot\s+/i, '').trim()
      : String(cfg.discordBotToken || '').replace(/^Bot\s+/i, '').trim();

  if (!effectiveToken) {
    return { ok: false, authorized: true, error: 'Introduce tu Bot Token de Discord.' };
  }

  try {
    const { DiscordExecutor } = require('../../core/action-os/executors/discord-executor');
    const check = await DiscordExecutor.testConnection(effectiveToken);
    if (!check.ok) {
      return { ...check, authorized: true };
    }

    const updated = configManager.saveConfig({
      discordBotToken: effectiveToken,
      discordEnabled: true,
      discordGatewayAutoStart: true,
      discordBotId: check.botId || '',
      discordBotUsername: check.botUsername || 'Alpha Discord Bot'
    });
    syncUpdatedConfigToCore(updated);

    const { discordGatewayBot } = require('../../core/action-os/discord/discord-gateway-bot');
    const gatewayStatus = await discordGatewayBot.start(effectiveToken);

    return {
      ok: true,
      authorized: true,
      configured: true,
      enabled: true,
      botId: updated.discordBotId,
      botUsername: updated.discordBotUsername,
      inviteUrl: check.inviteUrl || '',
      tokenPreview: maskSecretPreview(effectiveToken),
      guilds: check.guilds || [],
      guildsCount: check.guildsCount || 0,
      gateway: gatewayStatus
    };
  } catch (err) {
    return { ok: false, authorized: true, error: err?.message || 'No se pudo conectar el Bot de Discord.' };
  }
});

ipcMain.handle('discord-disconnect', async () => {
  const authorized = await isPersonalDiscordOwnerAuthorized();
  if (!authorized) {
    return { ok: false, authorized: false, configured: false, enabled: false };
  }
  const { discordGatewayBot } = require('../../core/action-os/discord/discord-gateway-bot');
  discordGatewayBot.stop(true);
  const updated = configManager.saveConfig({
    discordBotToken: '',
    discordEnabled: false,
    discordGatewayAutoStart: false,
    discordBotId: '',
    discordBotUsername: ''
  });
  syncUpdatedConfigToCore(updated);
  return {
    ok: true,
    authorized: true,
    configured: false,
    enabled: false,
    guilds: [],
    guildsCount: 0,
    gateway: discordGatewayBot.getStatus()
  };
});

ipcMain.handle('discord-gateway-start', async () => {
  const authorized = await isPersonalDiscordOwnerAuthorized();
  if (!authorized) {
    return { ok: false, authorized: false, error: 'No autorizado.' };
  }
  const cfg = configManager.getConfig();
  if (!cfg.discordBotToken) {
    return { ok: false, authorized: true, error: 'Configura primero tu Bot Token de Discord.' };
  }
  const updated = configManager.saveConfig({ discordEnabled: true, discordGatewayAutoStart: true });
  syncUpdatedConfigToCore(updated);
  const { discordGatewayBot } = require('../../core/action-os/discord/discord-gateway-bot');
  const gateway = await discordGatewayBot.start(cfg.discordBotToken);
  return { ok: gateway.state !== 'error', authorized: true, gateway };
});

ipcMain.handle('discord-gateway-stop', async () => {
  const authorized = await isPersonalDiscordOwnerAuthorized();
  if (!authorized) {
    return { ok: false, authorized: false };
  }
  const updated = configManager.saveConfig({ discordGatewayAutoStart: false });
  syncUpdatedConfigToCore(updated);
  const { discordGatewayBot } = require('../../core/action-os/discord/discord-gateway-bot');
  const gateway = discordGatewayBot.stop(true);
  return { ok: true, authorized: true, gateway };
});

ipcMain.handle('vscode-bridge-disconnect', async (event, options) => {
  const { vscodeBridgeService } = require('../../core/mcp');
  vscodeBridgeService.disconnect();
  const clearCustom = Boolean(options?.clearCustom);
  const updated = configManager.saveConfig({
    vscodeBridgeEnabled: false,
    ...(clearCustom ? { vscodeBridgeUrl: '', vscodeBridgeToken: '' } : {})
  });
  syncUpdatedConfigToCore(updated);
  const status = await vscodeBridgeService.getStatus({ refresh: false });
  return {
    ...status,
    ok: true,
    enabled: false
  };
});

// Conectores reales del Marketplace: Google Calendar & Gmail (OAuth 2.0 + Agenda Watcher)
ipcMain.handle('google-status', async (event, options) => {
  const cfg = configManager.getConfig();
  const hasToken = Boolean(cfg.googleRefreshToken || cfg.googleAccessToken);
  const configured = Boolean(hasToken && cfg.googleEnabled !== false);

  const hasGatewayToken = Boolean(cfg.cloudGatewayToken && String(cfg.cloudGatewayToken).trim());
  let gatewayOAuthReady = false;
  let gatewaySupportsOAuth = false;
  if (cfg.cloudGatewayUrl && (options?.checkGateway || options?.refresh || !cfg.googleClientId)) {
    try {
      const { GoogleOAuthService } = require('../../core/action-os/executors/google-oauth-service');
      if (hasGatewayToken) {
        const gwCfg = await GoogleOAuthService.fetchGatewayOAuthConfig(cfg.cloudGatewayUrl, cfg.cloudGatewayToken);
        gatewayOAuthReady = Boolean(gwCfg.configured);
        gatewaySupportsOAuth = gatewayOAuthReady;
      }
      if (!gatewayOAuthReady) {
        gatewaySupportsOAuth = await GoogleOAuthService.checkGatewayHealthOAuth(cfg.cloudGatewayUrl);
      }
    } catch {}
  }

  const baseStatus = {
    ok: true,
    gatewayOAuthReady,
    gatewaySupportsOAuth,
    hasGatewayToken,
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
  try {
    const { affectiveSessionEngine } = require('../../core/persona-engine');
    affectiveSessionEngine.clearAllSessions();
  } catch {}
  return userModelManager.resetProfile(await resolveActiveUserId());
});

function authorizeFilePathsWithMain(rawPaths, source) {
  const { ActionToolBridge } = require('../../core/action-os/bridge/action-tool-bridge');
  const files = [];
  const rejected = [];
  for (const rawPath of rawPaths || []) {
    try {
      const granted = issueMainFileReadGrant(rawPath, { source });
      files.push(granted);
    } catch (err) {
      rejected.push({
        path: String(rawPath || ''),
        reason: err?.message || 'Archivo rechazado por política de seguridad.'
      });
    }
  }
  ActionToolBridge.setAuthorizedReadFiles(getMainAuthorizedReadFiles());
  return { files, rejected };
}

async function collectMemoriesForWorkspace(options) {
  const { memoryOS } = require('../../core/memory-os');
  const cfg = configManager.getConfig();
  const primaryWorkspace = resolveAuthorizedWorkspaceForIpc(
    options?.workspaceId,
    cfg,
    configManager.getDefaultWorkspaceDir()
  );
  const category = options?.category ? String(options.category) : undefined;
  const query = options?.query ? String(options.query).trim().toLowerCase() : '';

  const entries = await memoryOS.listMemories(primaryWorkspace, category);
  const defaultWsEntries =
    primaryWorkspace !== 'default_workspace'
      ? await memoryOS.listMemories('default_workspace', category)
      : [];

  const seen = new Set();
  const merged = [];
  for (const item of [...entries, ...defaultWsEntries]) {
    if (!item?.id || seen.has(item.id)) continue;
    seen.add(item.id);
    if (query) {
      const hay = `${item.title || ''} ${item.content || ''} ${(item.tags || []).join(' ')} ${item.category || ''}`.toLowerCase();
      if (!hay.includes(query)) continue;
    }
    merged.push(item);
  }
  merged.sort((a, b) => Date.parse(b.updatedAt || b.createdAt || '') - Date.parse(a.updatedAt || a.createdAt || ''));
  return merged;
}

ipcMain.handle('remote-bridge-get-status', async () => {
  try {
    const remoteBridgeWorker = require('./main/remote-bridge-worker');
    return remoteBridgeWorker.getStatus();
  } catch (err) {
    return { enabled: false, connected: false, error: err?.message || 'Error' };
  }
});

ipcMain.handle('security-emergency-status', async () => {
  ensureEmergencyModeBindings();
  const { emergencyModeManager } = require('../../core/security-os');
  return emergencyModeManager.getState();
});

ipcMain.handle('security-emergency-freeze', async (event, payload) => {
  ensureEmergencyModeBindings();
  const { emergencyModeManager } = require('../../core/security-os');
  const activatedState = await emergencyModeManager.activate({
    reason: payload?.reason || 'Activado manualmente desde el botón de Modo de Emergencia.'
  });
  const revocation = await revokeGatewayInstallationToken(configManager.getConfig());
  const finalState = emergencyModeManager.updateGatewayRevocation(revocation);
  broadcastEmergencyState(finalState);

  try {
    if (Notification.isSupported()) {
      new Notification({
        title: 'Modo de Emergencia de Alpha activo',
        body: revocation.revoked
          ? 'Herramientas congeladas, subprocesos detenidos y token de esta instalación revocado en el Gateway.'
          : 'Herramientas congeladas y subprocesos detenidos en este equipo. Revisa el estado del Gateway en Privacidad.',
        icon: getAppIconPath(),
        silent: false
      }).show();
    }
  } catch {}

  return finalState;
});

ipcMain.handle('security-emergency-unfreeze', async () => {
  ensureEmergencyModeBindings();
  const { emergencyModeManager } = require('../../core/security-os');
  const nextState = emergencyModeManager.unfreeze();
  try {
    const iconPath = getAppIconPath();
    const { eventBus: coreEventBus } = require('../../core/genesis-core');
    const { agendaReminderService } = require('../../core/action-os/timers/agenda-reminder-service');
    agendaReminderService.startWatcher(30000);

    const { routineBriefingService } = require('../../core/action-os/timers/routine-briefing-service');
    routineBriefingService.setBriefingHandler((report) => {
      if (Notification.isSupported()) {
        new Notification({
          title: report.routineTitle || 'Briefing Diario de Alpha',
          body: (report.spokenScript || '').slice(0, 180),
          icon: iconPath,
          silent: false
        }).show();
      }
      if (mainWindow && !mainWindow.isDestroyed()) {
        mainWindow.webContents.send('routine-briefing-triggered', report);
      }
    });
    routineBriefingService.startWatcher(60000, () => configManager.getConfig()?.username || '');

    const { WhatsAppExecutor } = require('../../core/action-os/executors/whatsapp-executor');
    WhatsAppExecutor.setConfigResolver(() => {
      const c = configManager.getConfig();
      const active = c?.whatsappCloudEnabled !== false;
      return {
        phoneNumberId: active ? String(c?.whatsappPhoneNumberId || '') : '',
        accessToken: active ? String(c?.whatsappCloudToken || '') : ''
      };
    });

    const { scheduledMissionsService } = require('../../core/action-os/timers/scheduled-missions-service');
    scheduledMissionsService.setRunner(async (mission) => {
      const { cfg, workspaceDir } = resolveMainOfficeScope();
      const { brainOS } = require('../../core/genesis-core');
      return new Promise((resolve) => {
        const reqId = `mission_${mission.missionId}_${Date.now()}`;
        const promptText = `[Misión Autónoma Programada: ${mission.title}]\nSolo realiza consultas o borradores seguros (cualquier envío o modificación crítica requiere confirmación explícita).\nInstrucción: ${mission.prompt}`;
        brainOS
          .executeChatStream(
            reqId,
            promptText,
            [],
            workspaceDir,
            () => {},
            (res) => {
              resolve({ summary: String(res?.response || 'Misión completada').slice(0, 800) });
            },
            {
              sessionId: `mission_session_${mission.missionId}`,
              userId: cfg.username || 'alberto_genesis_id',
              activeUserName: cfg.username || ''
            }
          )
          .catch((err) => resolve({ summary: err?.message || 'Error ejecutando misión' }));
      });
    });
    scheduledMissionsService.start();

    coreEventBus.subscribe('mission:executed', (ev) => {
      const mission = ev?.payload?.mission;
      if (!mission) return;
      if (Notification.isSupported()) {
        new Notification({
          title: `Misión Alpha: ${mission.title}`,
          body: String(mission.lastSummary || '').slice(0, 180),
          icon: iconPath
        }).show();
      }
      if (mainWindow && !mainWindow.isDestroyed()) {
        mainWindow.webContents.send('scheduled-mission-triggered', mission);
      }
    });

    coreEventBus.subscribe('academy:rule-suggested', (ev) => {
      if (mainWindow && !mainWindow.isDestroyed()) {
        mainWindow.webContents.send('academy-rule-suggested', ev?.payload?.rule || null);
      }
    });
  } catch {}
  ensureRemoteBridgeStarted();
  broadcastEmergencyState(nextState);
  return nextState;
});

ipcMain.handle('memory-list', async (event, options) => {
  return collectMemoriesForWorkspace(options);
});

ipcMain.handle('memory-update', async (event, payload) => {
  const { memoryOS } = require('../../core/memory-os');
  return memoryOS.updateMemory(payload.id, {
    ...(payload.title !== undefined && payload.title !== null ? { title: payload.title } : {}),
    content: payload.content,
    ...(Array.isArray(payload.tags) ? { tags: payload.tags } : {})
  });
});

ipcMain.handle('memory-delete', async (event, id) => {
  const { memoryOS } = require('../../core/memory-os');
  return memoryOS.deleteMemory(id);
});

ipcMain.handle('memory-clear-all', async (event, options) => {
  try {
    const { affectiveSessionEngine } = require('../../core/persona-engine');
    affectiveSessionEngine.clearAllSessions();
  } catch {}
  const { memoryOS } = require('../../core/memory-os');
  const all = await collectMemoriesForWorkspace({ workspaceId: options?.workspaceId });
  let deletedCount = 0;
  for (const item of all) {
    try {
      const ok = await memoryOS.deleteMemory(item.id);
      if (ok) deletedCount++;
    } catch {}
  }
  return { deletedCount };
});

ipcMain.handle('select-file', async (event, options) => {
  try {
    const fallbackDefault = os.homedir();
    const defaultPath =
      options && typeof options.defaultPath === 'string' && fs.existsSync(options.defaultPath)
        ? options.defaultPath
        : fallbackDefault;
    const properties = ['openFile'];
    if (options?.multiple !== false) properties.push('multiSelections');

    const res = await dialog.showOpenDialog(mainWindow || undefined, {
      title: (options && options.title) || 'Adjuntar documentos o imágenes para Alpha',
      defaultPath,
      properties,
      filters: [
        {
          name: 'Documentos e Imágenes',
          extensions: ['pdf', 'docx', 'doc', 'xlsx', 'xlsm', 'xls', 'csv', 'txt', 'md', 'rtf', 'odt', 'ods', 'pptx', 'json', 'png', 'jpg', 'jpeg', 'webp']
        },
        { name: 'Todos los archivos', extensions: ['*'] }
      ]
    });
    if (res.canceled || !Array.isArray(res.filePaths) || res.filePaths.length === 0) {
      return { files: [], rejected: [] };
    }
    return authorizeFilePathsWithMain(res.filePaths, 'select-file');
  } catch (err) {
    return {
      files: [],
      rejected: [{ path: '', reason: err?.message || 'Error al seleccionar archivo.' }]
    };
  }
});

ipcMain.handle('authorize-dropped-files', async (event, { filePaths }) => {
  return authorizeFilePathsWithMain(filePaths, 'drag-drop');
});

ipcMain.handle('select-profile-avatar', async () => {
  try {
    const res = await dialog.showOpenDialog(mainWindow || undefined, {
      title: 'Elegir foto de perfil para Alpha',
      defaultPath: os.homedir(),
      properties: ['openFile'],
      filters: [{ name: 'Imágenes', extensions: ['png', 'jpg', 'jpeg', 'webp'] }]
    });
    if (res.canceled || !Array.isArray(res.filePaths) || res.filePaths.length === 0) {
      return { canceled: true };
    }
    const valid = validateAttachedDocumentCandidate(res.filePaths[0]);
    const image = nativeImage.createFromPath(valid.canonicalPath);
    if (!image || image.isEmpty()) {
      return { canceled: false, error: 'No se pudo cargar la imagen seleccionada.' };
    }
    const size = image.getSize();
    const maxDim = Math.max(size?.width || 1, size?.height || 1);
    const resized =
      maxDim > 160
        ? image.resize({
            width: Math.max(1, Math.round(((size.width || 160) * 160) / maxDim)),
            height: Math.max(1, Math.round(((size.height || 160) * 160) / maxDim)),
            quality: 'good'
          })
        : image;
    const pngBuffer = resized.toPNG();
    const dataUrl = validateProfileAvatarDataUrl(
      `data:image/png;base64,${pngBuffer.toString('base64')}`
    );
    configManager.saveConfig({ profileAvatarDataUrl: dataUrl });
    return { canceled: false, dataUrl };
  } catch (err) {
    return {
      canceled: false,
      error: err?.message || 'Error al cargar la foto de perfil.'
    };
  }
});

ipcMain.handle('copy-text-to-clipboard', async (event, text) => {
  try {
    clipboard.writeText(String(text ?? ''));
    return true;
  } catch {
    return false;
  }
});

ipcMain.handle('open-authorized-path', async (event, payload) => {
  try {
    const cfg = configManager.getConfig();
    const resolved = resolveAuthorizedOpenPath(
      payload?.targetPath,
      Boolean(payload?.revealFolder),
      {
        workspaceDir: cfg.workspaceDir || configManager.getDefaultWorkspaceDir(),
        authorizedFolders: cfg.authorizedFolders
      }
    );
    if (payload?.revealFolder) {
      if (resolved.isDirectory) {
        const errMsg = await shell.openPath(resolved.canonicalPath);
        if (errMsg) return { ok: false, error: errMsg };
      } else {
        shell.showItemInFolder(resolved.canonicalPath);
      }
      return { ok: true, path: resolved.canonicalPath };
    }
    const openErr = await shell.openPath(resolved.canonicalPath);
    if (openErr) {
      return { ok: false, error: openErr };
    }
    return { ok: true, path: resolved.canonicalPath };
  } catch (err) {
    return {
      ok: false,
      error: err?.message || 'No se pudo abrir la ruta solicitada.'
    };
  }
});

ipcMain.handle('select-directory', async (event, options) => {
  try {
    const fallbackDefault = configManager.getDefaultWorkspaceDir();
    const defaultPath =
      options && typeof options.defaultPath === 'string' && fs.existsSync(options.defaultPath)
        ? options.defaultPath
        : fallbackDefault;
    const res = await dialog.showOpenDialog(mainWindow || undefined, {
      title: (options && options.title) || 'Elegir carpeta de trabajo para Alpha',
      defaultPath,
      properties: ['openDirectory', 'createDirectory']
    });
    if (res.canceled || !Array.isArray(res.filePaths) || res.filePaths.length === 0) {
      return null;
    }
    const picked = res.filePaths[0];
    const canonicalPicked = validateWorkspaceDirectoryCandidate(picked, { allowHomeDirectory: true });
    // Para carpetas concretas emitimos permiso del selector en Main; si es os.homedir(),
    // `homeConfirmed` queda en `false` para exigir la confirmación nativa explícita en save-config.
    issueMainFolderPermission(canonicalPicked, {
      homeConfirmed: false,
      source: 'select-directory'
    });
    return canonicalPicked;
  } catch (err) {
    console.warn('[select-directory] Carpeta rechazada:', err?.message || err);
    return null;
  }
});

function resolveMainOfficeScope() {
  const cfg = configManager.getConfig();
  syncUpdatedConfigToCore(cfg);
  const workspacePath = resolveAuthorizedWorkspaceForIpc(
    cfg.workspaceDir,
    cfg,
    configManager.getDefaultWorkspaceDir()
  );
  const authorizedRoots = Array.isArray(cfg.authorizedFolders) ? cfg.authorizedFolders : [];
  const authorizedReadFiles = getMainAuthorizedReadFiles();
  return { cfg, workspacePath, authorizedRoots, authorizedReadFiles };
}

ipcMain.handle('office-preview-file', async (_event, payload) => {
  try {
    const { workspacePath, authorizedRoots, authorizedReadFiles } = resolveMainOfficeScope();
    const { renderOfficeLivePreview } = require('../../core/action-os/executors/office-preview-service');
    const preview = await renderOfficeLivePreview({
      targetPath: String(payload?.targetPath || ''),
      workspacePath,
      authorizedRoots,
      authorizedReadFiles,
      sheetName: payload?.sheetName ? String(payload.sheetName) : undefined
    });
    return { ok: true, preview };
  } catch (err) {
    return { ok: false, error: err?.message || 'No se pudo cargar la vista previa del documento.' };
  }
});

ipcMain.handle('office-update-excel-cell', async (_event, payload) => {
  try {
    const { workspacePath, authorizedRoots, authorizedReadFiles } = resolveMainOfficeScope();
    const { updateOfficeExcelCells } = require('../../core/action-os/executors/office-preview-service');
    const updates = Array.isArray(payload?.updates)
      ? payload.updates
      : [{ cell: String(payload?.cell || ''), value: payload?.value ?? null }];
    return await updateOfficeExcelCells({
      targetPath: String(payload?.targetPath || ''),
      workspacePath,
      authorizedRoots,
      authorizedReadFiles,
      sheetName: payload?.sheetName ? String(payload.sheetName) : undefined,
      updates
    });
  } catch (err) {
    return { updated: false, error: err?.message || 'No se pudo actualizar la celda en Excel.' };
  }
});

ipcMain.handle('meeting-list', async () => {
  try {
    const { meetingService } = require('../../core/action-os/meetings/meeting-service');
    return { ok: true, meetings: meetingService.listMeetings() };
  } catch (err) {
    return { ok: false, meetings: [], error: err?.message || 'Error cargando reuniones' };
  }
});

ipcMain.handle('meeting-start', async (_event, payload) => {
  try {
    const { meetingService } = require('../../core/action-os/meetings/meeting-service');
    const session = meetingService.startMeeting({
      title: payload?.title ? String(payload.title) : undefined,
      source: 'desktop'
    });
    return { ok: true, session };
  } catch (err) {
    return { ok: false, error: err?.message || 'No se pudo iniciar la reunión' };
  }
});

ipcMain.handle('meeting-append-segment', async (_event, payload) => {
  try {
    const { meetingService } = require('../../core/action-os/meetings/meeting-service');
    const session = meetingService.appendTranscriptSegment({
      meetingId: String(payload?.meetingId || ''),
      text: String(payload?.text || ''),
      speaker: payload?.speaker ? String(payload.speaker) : undefined,
      isDecision: Boolean(payload?.isDecision)
    });
    return { ok: true, session };
  } catch (err) {
    return { ok: false, error: err?.message || 'No se pudo añadir el fragmento a la reunión' };
  }
});

ipcMain.handle('meeting-finalize', async (_event, payload) => {
  try {
    resolveMainOfficeScope();
    const { meetingService } = require('../../core/action-os/meetings/meeting-service');
    const session = await meetingService.finalizeAndAnalyzeMeeting({
      meetingId: payload?.meetingId ? String(payload.meetingId) : undefined,
      title: payload?.title ? String(payload.title) : undefined,
      rawTranscript: payload?.rawTranscript ? String(payload.rawTranscript) : undefined,
      source: 'desktop'
    });
    return { ok: true, session };
  } catch (err) {
    return { ok: false, error: err?.message || 'No se pudo analizar el acta de la reunión' };
  }
});

ipcMain.handle('meeting-export-doc', async (_event, payload) => {
  try {
    const { workspacePath, authorizedRoots } = resolveMainOfficeScope();
    const { meetingService } = require('../../core/action-os/meetings/meeting-service');
    const fmt = payload?.format === 'pdf' ? 'pdf' : 'word';
    const exported = await meetingService.exportMeetingDocument({
      meetingId: String(payload?.meetingId || ''),
      format: fmt,
      workspacePath,
      authorizedRoots,
      outputPath: payload?.outputPath ? String(payload.outputPath) : undefined
    });
    recordAuthorizedCreatedPath(exported.path, path.dirname(exported.path));
    return { ok: true, ...exported };
  } catch (err) {
    return { ok: false, error: err?.message || 'No se pudo exportar el acta de reunión' };
  }
});

ipcMain.handle('meeting-export-notion', async (_event, payload) => {
  try {
    resolveMainOfficeScope();
    const { meetingService } = require('../../core/action-os/meetings/meeting-service');
    const res = await meetingService.exportMeetingToNotion({
      meetingId: String(payload?.meetingId || ''),
      parentId: payload?.parentId ? String(payload.parentId) : undefined
    });
    return { ok: true, ...res };
  } catch (err) {
    return { ok: false, error: err?.message || 'No se pudo exportar el acta a Notion' };
  }
});

ipcMain.handle('meeting-schedule-followups', async (_event, payload) => {
  try {
    resolveMainOfficeScope();
    const { meetingService } = require('../../core/action-os/meetings/meeting-service');
    const res = await meetingService.scheduleMeetingFollowUps({
      meetingId: String(payload?.meetingId || ''),
      createCalendarEvents: payload?.createCalendarEvents !== false
    });
    return { ok: true, ...res };
  } catch (err) {
    return { ok: false, error: err?.message || 'No se pudieron programar los recordatorios de la reunión' };
  }
});

ipcMain.handle('meeting-delete', async (_event, meetingId) => {
  try {
    const { meetingService } = require('../../core/action-os/meetings/meeting-service');
    return { ok: meetingService.deleteMeeting(String(meetingId || '')) };
  } catch {
    return { ok: false };
  }
});

ipcMain.handle('routine-list', async () => {
  try {
    const { routineBriefingService } = require('../../core/action-os/timers/routine-briefing-service');
    return {
      ok: true,
      routines: routineBriefingService.listRoutines(),
      latestBriefing: routineBriefingService.getLatestBriefing()
    };
  } catch (err) {
    return { ok: false, routines: [], error: err?.message || 'Error cargando rutinas' };
  }
});

ipcMain.handle('routine-upsert', async (_event, patch) => {
  try {
    const { routineBriefingService } = require('../../core/action-os/timers/routine-briefing-service');
    const routine = routineBriefingService.upsertRoutine(patch || {});
    return { ok: true, routine };
  } catch (err) {
    return { ok: false, error: err?.message || 'No se pudo guardar la rutina' };
  }
});

ipcMain.handle('routine-run-now', async (_event, payload) => {
  try {
    const { cfg } = resolveMainOfficeScope();
    const { routineBriefingService } = require('../../core/action-os/timers/routine-briefing-service');
    const report = await routineBriefingService.runBriefingNow({
      routineId: payload?.routineId ? String(payload.routineId) : undefined,
      username: cfg.username || ''
    });
    return { ok: true, report };
  } catch (err) {
    return { ok: false, error: err?.message || 'No se pudo generar el briefing ahora' };
  }
});

// Tandas 1-3: WhatsApp Cloud API, Alpha Academy Viva, Clonador de Estilo, Máquina del Tiempo, Misiones Vivas, Auto-Skills y Escudos
ipcMain.handle('whatsapp-cloud-status', async () => {
  const cfg = configManager.getConfig();
  const configured = Boolean(cfg.whatsappPhoneNumberId && cfg.whatsappCloudToken);
  return {
    ok: true,
    configured,
    enabled: Boolean(configured && cfg.whatsappCloudEnabled !== false),
    phoneNumberId: String(cfg.whatsappPhoneNumberId || ''),
    tokenPreview: cfg.whatsappCloudToken ? maskSecretPreview(cfg.whatsappCloudToken) : ''
  };
});

ipcMain.handle('whatsapp-cloud-save', async (_event, payload) => {
  const phoneNumberId = String(payload?.phoneNumberId || '').trim();
  const rawToken = String(payload?.accessToken || '').trim();
  const cfg = configManager.getConfig();
  const effectiveToken = isEmptyOrMaskedSecretInput(rawToken)
    ? String(cfg.whatsappCloudToken || '').trim()
    : rawToken;
  if (!phoneNumberId || !effectiveToken) {
    return { ok: false, error: 'Indica Phone Number ID y Access Token de Meta WhatsApp Business.' };
  }
  const updated = configManager.saveConfig({
    whatsappPhoneNumberId: phoneNumberId,
    whatsappCloudToken: effectiveToken,
    whatsappCloudEnabled: payload?.enabled !== false
  });
  syncUpdatedConfigToCore(updated);
  return {
    ok: true,
    configured: true,
    enabled: Boolean(updated.whatsappCloudEnabled !== false),
    phoneNumberId: updated.whatsappPhoneNumberId,
    tokenPreview: maskSecretPreview(effectiveToken)
  };
});

ipcMain.handle('whatsapp-cloud-disconnect', async () => {
  const updated = configManager.saveConfig({
    whatsappPhoneNumberId: '',
    whatsappCloudToken: '',
    whatsappCloudEnabled: false
  });
  syncUpdatedConfigToCore(updated);
  return { ok: true, configured: false, enabled: false };
});

ipcMain.handle('academy-list', async () => {
  try {
    const { academyStore } = require('../../core/knowledge/academy-store');
    return {
      ok: true,
      courses: academyStore.listCourses(),
      rules: academyStore.listRules({ status: 'all' })
    };
  } catch (err) {
    return { ok: false, courses: [], rules: [], error: err?.message || 'Error cargando Alpha Academy' };
  }
});

ipcMain.handle('academy-upsert-course', async (_event, payload) => {
  try {
    const { academyStore } = require('../../core/knowledge/academy-store');
    const course = academyStore.upsertCourse(payload || {});
    return { ok: true, course };
  } catch (err) {
    return { ok: false, error: err?.message || 'No se pudo guardar el curso' };
  }
});

ipcMain.handle('academy-add-rule', async (_event, payload) => {
  try {
    const { academyStore } = require('../../core/knowledge/academy-store');
    const rule = academyStore.addRule(payload || {});
    return { ok: true, rule };
  } catch (err) {
    return { ok: false, error: err?.message || 'No se pudo añadir la regla' };
  }
});

ipcMain.handle('academy-review-rule', async (_event, payload) => {
  try {
    const { academyStore } = require('../../core/knowledge/academy-store');
    const rule = academyStore.reviewRule(
      String(payload?.ruleId || ''),
      payload?.decision || 'approve',
      payload?.patch
    );
    return { ok: true, rule };
  } catch (err) {
    return { ok: false, error: err?.message || 'No se pudo revisar la regla' };
  }
});

ipcMain.handle('academy-delete-rule', async (_event, ruleId) => {
  try {
    const { academyStore } = require('../../core/knowledge/academy-store');
    return { ok: academyStore.deleteRule(String(ruleId || '')) };
  } catch {
    return { ok: false };
  }
});

ipcMain.handle('academy-import-text', async (_event, payload) => {
  try {
    const { academyStore } = require('../../core/knowledge/academy-store');
    const res = academyStore.importKnowledgeText({
      courseTitle: String(payload?.courseTitle || 'Base Importada'),
      rawText: String(payload?.rawText || ''),
      category: payload?.category ? String(payload.category) : undefined,
      autoApprove: Boolean(payload?.autoApprove)
    });
    return { ok: true, ...res };
  } catch (err) {
    return { ok: false, error: err?.message || 'Error importando texto' };
  }
});

ipcMain.handle('academy-roleplay-eval', async (_event, payload) => {
  try {
    const { academyStore } = require('../../core/knowledge/academy-store');
    const evalRes = academyStore.evaluateRoleplayResponse({
      courseId: payload?.courseId ? String(payload.courseId) : undefined,
      scenario: String(payload?.scenario || ''),
      responseDraft: String(payload?.responseDraft || '')
    });
    return { ok: true, ...evalRes };
  } catch (err) {
    return { ok: false, error: err?.message || 'Error evaluando roleplay' };
  }
});

ipcMain.handle('user-model-clone-style', async (_event, payload) => {
  try {
    const { userModelManager, sessionManager } = require('../../core/genesis-core');
    const active = await sessionManager.getActiveSessions().catch(() => []);
    const userId = active?.[0]?.userId || 'alberto_genesis_id';
    const profile = await userModelManager.extractStyleFromSamples(
      userId,
      Array.isArray(payload?.samples) ? payload.samples : []
    );
    return { ok: true, profile };
  } catch (err) {
    return { ok: false, error: err?.message || 'No se pudo analizar el estilo' };
  }
});

ipcMain.handle('time-machine-list', async (_event, payload) => {
  try {
    const { timeMachineService } = require('../../core/security-os');
    return {
      ok: true,
      snapshots: timeMachineService.listSnapshots({
        targetPath: payload?.targetPath ? String(payload.targetPath) : undefined,
        limit: payload?.limit ? Number(payload.limit) : 40
      })
    };
  } catch (err) {
    return { ok: false, snapshots: [], error: err?.message || 'Error listando Máquina del Tiempo' };
  }
});

ipcMain.handle('time-machine-diff', async (_event, payload) => {
  try {
    const { timeMachineService } = require('../../core/security-os');
    const diff = await timeMachineService.diffSnapshot(String(payload?.snapshotId || ''));
    return { ok: true, diff };
  } catch (err) {
    return { ok: false, error: err?.message || 'Error calculando diff' };
  }
});

ipcMain.handle('time-machine-undo', async (_event, payload) => {
  try {
    const { timeMachineService } = require('../../core/security-os');
    const result = timeMachineService.undoSnapshot(String(payload?.snapshotId || ''));
    return { ok: true, ...result };
  } catch (err) {
    return { ok: false, error: err?.message || 'No se pudo restaurar el archivo' };
  }
});

ipcMain.handle('missions-list', async () => {
  try {
    const { scheduledMissionsService } = require('../../core/action-os/timers/scheduled-missions-service');
    return { ok: true, missions: scheduledMissionsService.listMissions() };
  } catch (err) {
    return { ok: false, missions: [], error: err?.message || 'Error listando misiones' };
  }
});

ipcMain.handle('missions-upsert', async (_event, payload) => {
  try {
    const { scheduledMissionsService } = require('../../core/action-os/timers/scheduled-missions-service');
    const mission = scheduledMissionsService.upsertMission(payload || {});
    return { ok: true, mission };
  } catch (err) {
    return { ok: false, error: err?.message || 'No se pudo guardar la misión' };
  }
});

ipcMain.handle('missions-delete', async (_event, missionId) => {
  try {
    const { scheduledMissionsService } = require('../../core/action-os/timers/scheduled-missions-service');
    return { ok: scheduledMissionsService.deleteMission(String(missionId || '')) };
  } catch {
    return { ok: false };
  }
});

ipcMain.handle('missions-run-now', async (_event, missionId) => {
  try {
    const { scheduledMissionsService } = require('../../core/action-os/timers/scheduled-missions-service');
    const mission = await scheduledMissionsService.runMissionNow(String(missionId || ''));
    return { ok: true, mission };
  } catch (err) {
    return { ok: false, error: err?.message || 'No se pudo ejecutar la misión' };
  }
});

ipcMain.handle('custom-skills-list', async () => {
  try {
    const { customSkillsRegistry } = require('../../core/action-os/skills/custom-skills-registry');
    return { ok: true, skills: customSkillsRegistry.listSkills() };
  } catch (err) {
    return { ok: false, skills: [], error: err?.message || 'Error listando skills' };
  }
});

ipcMain.handle('custom-skills-upsert', async (_event, payload) => {
  try {
    const { customSkillsRegistry } = require('../../core/action-os/skills/custom-skills-registry');
    const skill = customSkillsRegistry.upsertSkill(payload || {});
    return { ok: true, skill };
  } catch (err) {
    return { ok: false, error: err?.message || 'No se pudo guardar la skill' };
  }
});

ipcMain.handle('custom-skills-delete', async (_event, skillId) => {
  try {
    const { customSkillsRegistry } = require('../../core/action-os/skills/custom-skills-registry');
    return { ok: customSkillsRegistry.deleteSkill(String(skillId || '')) };
  } catch {
    return { ok: false };
  }
});

ipcMain.handle('financial-radar-scan', async (_event, payload) => {
  try {
    const { cfg, workspaceDir } = resolveMainOfficeScope();
    const { radarMonthlyGaps, radarSubscriptionsAndAnomalies } = require('../../core/action-os/executors/financial-radar');
    const authorizedRoots = Array.isArray(cfg.authorizedFolders) ? cfg.authorizedFolders : [];
    const mode = String(payload?.mode || 'monthly_gaps');
    if (mode === 'subscriptions_anomalies') {
      return {
        ok: true,
        result: radarSubscriptionsAndAnomalies({
          rawText: payload?.rawText ? String(payload.rawText) : '',
          entries: Array.isArray(payload?.entries) ? payload.entries : undefined
        })
      };
    }
    return {
      ok: true,
      result: radarMonthlyGaps({
        workspacePath: workspaceDir,
        authorizedRoots,
        targetMonth: payload?.targetMonth ? String(payload.targetMonth) : undefined
      })
    };
  } catch (err) {
    return { ok: false, error: err?.message || 'Error en radar financiero' };
  }
});

ipcMain.handle('shield-analyze', async (_event, payload) => {
  try {
    const { cfg, workspaceDir } = resolveMainOfficeScope();
    const authorizedRoots = Array.isArray(cfg.authorizedFolders) ? cfg.authorizedFolders : [];
    const shields = require('../../core/action-os/executors/intelligence-shields');
    const kind = String(payload?.kind || '');
    const p = payload?.payload || {};
    if (kind === 'iban_phishing') {
      return {
        ok: true,
        result: shields.scanPhishingAndIban({
          text: String(p.text || ''),
          senderEmail: p.senderEmail,
          claimedName: p.claimedName,
          workspacePath: workspaceDir,
          authorizedRoots
        })
      };
    }
    if (kind === 'contract_diff') {
      return {
        ok: true,
        result: shields.auditContractDiff({
          textA: String(p.textA || ''),
          textB: String(p.textB || ''),
          labelA: p.labelA,
          labelB: p.labelB
        })
      };
    }
    if (kind === 'contradictions') {
      return {
        ok: true,
        result: shields.crossCheckContradictions({
          topic: String(p.topic || ''),
          workspacePath: workspaceDir,
          authorizedRoots,
          extraNotes: p.extraNotes
        })
      };
    }
    if (kind === 'legal_fine_print') {
      return { ok: true, result: shields.parseLegalFinePrint(String(p.text || '')) };
    }
    if (kind === 'council') {
      return {
        ok: true,
        result: shields.buildCouncilOfThreePerspectives({
          dilemma: String(p.dilemma || ''),
          budgetOrAmountEuros: p.budgetOrAmountEuros ? Number(p.budgetOrAmountEuros) : undefined,
          monthlyImpactEuros: p.monthlyImpactEuros ? Number(p.monthlyImpactEuros) : undefined
        })
      };
    }
    return { ok: false, error: 'Tipo de escudo no reconocido' };
  } catch (err) {
    return { ok: false, error: err?.message || 'Error ejecutando escudo' };
  }
});

ipcMain.handle('wellbeing-audit-burnout', async (_event, payload) => {
  try {
    const { cfg } = resolveMainOfficeScope();
    const { runLiveAntiBurnoutAudit } = require('../../core/wellbeing/anti-burnout-director');
    const enabled = payload?.forceCheck === true ? true : Boolean(cfg?.userConsents?.antiBurnoutEnabled);
    const result = await runLiveAntiBurnoutAudit({
      enabled,
      dateIso: payload?.dateIso ? String(payload.dateIso) : undefined
    });
    return { ok: true, result };
  } catch (err) {
    return { ok: false, error: err?.message || 'Error auditando bienestar anti-burnout' };
  }
});

ipcMain.handle('continuity-vault-meta', async () => {
  try {
    const { continuityVaultService } = require('../../core/security-os/continuity-vault');
    return { ok: true, meta: continuityVaultService.getMetadata() };
  } catch (err) {
    return { ok: false, error: err?.message || 'Error leyendo metadatos de bóveda' };
  }
});

ipcMain.handle('continuity-vault-generate-phrase', async () => {
  try {
    const { generateRecoveryPhrase12 } = require('../../core/security-os/continuity-vault');
    return { ok: true, phrase12Words: generateRecoveryPhrase12() };
  } catch (err) {
    return { ok: false, error: err?.message || 'Error generando frase de recuperación' };
  }
});

ipcMain.handle('continuity-vault-seal', async (_event, payload) => {
  try {
    const { continuityVaultService } = require('../../core/security-os/continuity-vault');
    const meta = continuityVaultService.sealContinuityVault({
      phrase12Words: String(payload?.phrase12Words || ''),
      payload: {
        ownerName: String(payload?.ownerName || 'Propietario'),
        trustedContactName: String(payload?.trustedContactName || ''),
        trustedContactChannel: String(payload?.trustedContactChannel || ''),
        emergencyInstructions: String(payload?.emergencyInstructions || ''),
        activeAccounts: Array.isArray(payload?.activeAccounts) ? payload.activeAccounts : [],
        recurringObligations: Array.isArray(payload?.recurringObligations) ? payload.recurringObligations : []
      }
    });
    return { ok: true, meta };
  } catch (err) {
    return { ok: false, error: err?.message || 'Error sellando bóveda de continuidad' };
  }
});

ipcMain.handle('continuity-vault-unlock', async (_event, payload) => {
  try {
    const { continuityVaultService } = require('../../core/security-os/continuity-vault');
    const unlocked = continuityVaultService.unlockContinuityVault(String(payload?.phrase12Words || ''));
    return { ok: true, payload: unlocked };
  } catch (err) {
    return { ok: false, error: err?.message || 'No se pudo descifrar la bóveda' };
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
