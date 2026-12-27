const os = require('os');
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');

const POLL_INTERVAL_MS = 2500;
const HEARTBEAT_INTERVAL_MS = 6 * 60 * 1000;
const APPROVAL_POLL_INTERVAL_MS = 1500;
const APPROVAL_TIMEOUT_MS = 95000;

function resolveDesktopDeviceId() {
  try {
    const { voiceProfileManager } = require('../../../core/voice/voice-profile-manager');
    const ctx = voiceProfileManager?.getRuntimeContext?.();
    if (ctx?.deviceId) return String(ctx.deviceId);
  } catch {}
  try {
    let osUser = 'user';
    try {
      osUser = os.userInfo().username || 'user';
    } catch {}
    const raw = `${os.hostname() || 'unknown-host'}|${osUser}|${os.platform()}|${os.arch()}`;
    return `dev_${crypto.createHash('sha256').update(raw).digest('hex').slice(0, 12)}`;
  } catch {
    return 'dev_desktop';
  }
}

function summarizeApprovalRequest(req) {
  const tool = String(req?.toolName || 'action');
  const args = req?.arguments && typeof req.arguments === 'object' ? req.arguments : {};
  switch (tool) {
    case 'shell_execute':
      return `Ejecutar comando en PC: ${String(args.command || '').slice(0, 160)}`;
    case 'filesystem_write':
      return `Modificar archivo en PC: ${String(args.path || '')}`;
    case 'open_external_url':
      return `Abrir enlace en PC: ${String(args.url || '').slice(0, 160)}`;
    case 'screen_capture_analyze':
      return args.windowTitle
        ? `Capturar ventana "${String(args.windowTitle)}" de tu PC`
        : 'Capturar pantalla actual de tu PC';
    case 'google_gmail_send':
      return `Enviar correo desde tu PC a ${String(args.to || '?')}`;
    case 'vscode_edit_code':
      return `Editar código en VS Code (${String(args.filePath || 'archivo activo')})`;
    default:
      return req?.riskReason
        ? `${tool}: ${String(req.riskReason).slice(0, 180)}`
        : `Confirmar acción "${tool}" en tu PC`;
  }
}

function collectSafeWorkspaceSnapshot(workspaceDir, maxItems = 25) {
  if (!workspaceDir || !fs.existsSync(workspaceDir)) {
    return { workspaceFilesCount: 0, recentFiles: [] };
  }
  const items = [];
  let totalCount = 0;

  try {
    const entries = fs.readdirSync(workspaceDir, { withFileTypes: true });
    for (const entry of entries) {
      const name = entry.name || '';
      if (
        !name ||
        name === 'node_modules' ||
        name === '.git' ||
        name === '.next' ||
        name === 'dist' ||
        name.startsWith('.env')
      ) {
        continue;
      }
      const fullPath = path.join(workspaceDir, name);
      try {
        const st = fs.statSync(fullPath);
        totalCount += 1;
        items.push({
          name,
          relPath: name,
          isDir: entry.isDirectory(),
          sizeBytes: entry.isFile() ? st.size : undefined,
          mtimeMs: st.mtimeMs || 0
        });
      } catch {}
    }
  } catch {}

  items.sort((a, b) => b.mtimeMs - a.mtimeMs);
  return {
    workspaceFilesCount: totalCount,
    recentFiles: items.slice(0, maxItems).map(({ mtimeMs: _ignored, ...rest }) => rest)
  };
}

function collectRecentChatsSnapshot(memoryManager, maxChats = 6) {
  const result = [];
  try {
    const convs = memoryManager?.conversations;
    if (!convs || typeof convs !== 'object') return result;

    const entries = Object.entries(convs)
      .filter(([, list]) => Array.isArray(list) && list.length > 0)
      .map(([id, list]) => {
        const last = list[list.length - 1];
        const firstUser = list.find((m) => m && m.role === 'user') || list[0];
        const updatedAt = String(last?.timestamp || '');
        const titleRaw = String(firstUser?.content || id || 'Conversación PC')
          .replace(/\s+/g, ' ')
          .trim()
          .slice(0, 72);
        const summaryRaw = String(last?.content || '')
          .replace(/\s+/g, ' ')
          .trim()
          .slice(0, 160);
        return {
          title: titleRaw || 'Conversación PC',
          updatedAt,
          summary: summaryRaw,
          sortMs: updatedAt ? Date.parse(updatedAt) || 0 : 0
        };
      })
      .sort((a, b) => b.sortMs - a.sortMs)
      .slice(0, maxChats);

    for (const entry of entries) {
      result.push({
        title: entry.title,
        updatedAt: entry.updatedAt,
        summary: entry.summary
      });
    }
  } catch {}
  return result;
}

class RemoteBridgeWorker {
  constructor() {
    this.pollTimer = null;
    this.heartbeatTimer = null;
    this.running = false;
    this.busyProcessing = false;
    this.lastHeartbeatMs = 0;
    this.activeCommands = new Map();
    this.deps = {
      configManager: null,
      memoryManager: null,
      resolveWorkspaceDir: null,
      getActiveWindowTitles: null,
      prepareRemoteExecution: null,
      executeRemotePrompt: null,
      fetchImpl: null,
      isFrozen: null
    };
    this.status = {
      enabled: true,
      connected: false,
      pcHostname: os.hostname(),
      lastHeartbeatAt: null,
      lastPollAt: null,
      lastCommandAt: null,
      commandsHandled: 0,
      lastError: ''
    };
  }

  configure(deps = {}) {
    this.deps = { ...this.deps, ...deps };
  }

  getRuntimeDeps() {
    const cfgMgr = this.deps.configManager || require('./config-manager');
    const memMgr = this.deps.memoryManager || require('./memory-manager');
    const fetchFn = this.deps.fetchImpl || globalThis.fetch;
    return { cfgMgr, memMgr, fetchFn };
  }

  getAuthContext() {
    const { cfgMgr } = this.getRuntimeDeps();
    const cfg = cfgMgr?.getConfig?.() || {};
    const gatewayUrl = String(cfg.cloudGatewayUrl || '').trim().replace(/\/+$/, '');
    const token = String(cfg.cloudGatewayToken || '').trim();
    const enabled = cfg.remoteBridgeEnabled !== false;
    return {
      cfg,
      enabled,
      gatewayUrl,
      token,
      deviceId: resolveDesktopDeviceId(),
      configured: Boolean(gatewayUrl && token)
    };
  }

  getStatus() {
    const auth = this.getAuthContext();
    return {
      ...this.status,
      enabled: auth.enabled,
      configured: auth.configured,
      deviceId: auth.deviceId
    };
  }

  isActiveRemoteRequest(requestId) {
    return Boolean(requestId && this.activeCommands.has(String(requestId)));
  }

  recordScreenshotForActiveCommand(captureObj) {
    if (!captureObj || !captureObj.base64) return;
    for (const ctx of this.activeCommands.values()) {
      if (ctx.expectingScreenCapture) {
        ctx.attachments = [
          {
            name: `${String(captureObj.sourceName || 'pantalla-pc').replace(/[^a-zA-Z0-9._-]+/g, '_')}.jpg`.slice(0, 64),
            mimeType: captureObj.mimeType || 'image/jpeg',
            base64: String(captureObj.base64)
          }
        ];
      }
    }
  }

  async bridgeFetch(urlPath, options = {}) {
    const { fetchFn } = this.getRuntimeDeps();
    const auth = this.getAuthContext();
    if (!auth.configured || typeof fetchFn !== 'function') {
      throw new Error('Puente remoto sin token o URL de Gateway configurada.');
    }
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), options.timeoutMs || 12000);
    try {
      const res = await fetchFn(`${auth.gatewayUrl}${urlPath}`, {
        method: options.method || 'GET',
        headers: {
          Authorization: `Bearer ${auth.token}`,
          'X-Alpha-Device-Id': auth.deviceId,
          'X-Alpha-Platform': 'windows',
          ...(options.body ? { 'Content-Type': 'application/json' } : {})
        },
        ...(options.body ? { body: JSON.stringify(options.body) } : {}),
        signal: controller.signal
      });
      const text = await res.text();
      let json = {};
      try {
        json = text ? JSON.parse(text) : {};
      } catch {}
      if (!res.ok) {
        const err = new Error(json?.error || `HTTP ${res.status} en puente remoto`);
        err.statusCode = res.status;
        throw err;
      }
      return json;
    } finally {
      clearTimeout(timer);
    }
  }

  async collectSnapshot(online = true) {
    const { cfgMgr, memMgr } = this.getRuntimeDeps();
    const cfg = cfgMgr?.getConfig?.() || {};
    const workspaceDir = this.deps.resolveWorkspaceDir
      ? this.deps.resolveWorkspaceDir(cfg)
      : cfg.workspaceDir || cfgMgr?.getDefaultWorkspaceDir?.() || '';
    const wsSnap = collectSafeWorkspaceSnapshot(workspaceDir);
    const recentChats = collectRecentChatsSnapshot(memMgr);

    let activeWindows = [];
    if (online && typeof this.deps.getActiveWindowTitles === 'function') {
      try {
        activeWindows = (await this.deps.getActiveWindowTitles()) || [];
      } catch {}
    }

    return {
      pcOnline: Boolean(online),
      remoteEnabled: cfg.remoteBridgeEnabled !== false,
      pcDeviceId: resolveDesktopDeviceId(),
      pcHostname: os.hostname() || 'Windows PC',
      workspacePath: workspaceDir,
      workspaceFilesCount: wsSnap.workspaceFilesCount,
      recentFiles: wsSnap.recentFiles,
      recentChats,
      activeWindows: Array.isArray(activeWindows) ? activeWindows.slice(0, 12) : []
    };
  }

  async sendHeartbeat(online = true) {
    const auth = this.getAuthContext();
    if (!auth.configured) return false;
    try {
      const payload = await this.collectSnapshot(online);
      await this.bridgeFetch('/v1/bridge/heartbeat', {
        method: 'POST',
        body: payload
      });
      this.lastHeartbeatMs = Date.now();
      this.status.connected = Boolean(online && auth.enabled);
      this.status.lastHeartbeatAt = new Date().toISOString();
      this.status.lastError = '';
      return true;
    } catch (err) {
      this.status.connected = false;
      this.status.lastError = err?.message || 'Error enviando heartbeat';
      return false;
    }
  }

  async handleApprovalIfRemote(req) {
    const cmdId = String(req?.requestId || '');
    if (!cmdId || !this.activeCommands.has(cmdId)) {
      return null;
    }

    const auth = this.getAuthContext();
    if (!auth.enabled || this.isSystemFrozen()) {
      return 'deny';
    }

    try {
      await this.bridgeFetch(`/v1/bridge/command/${encodeURIComponent(cmdId)}`, {
        method: 'POST',
        body: {
          status: 'needs_approval',
          progressText: 'Esperando tu confirmación en el móvil...',
          pendingApproval: {
            approvalId: String(req.approvalId || ''),
            toolName: String(req.toolName || 'action'),
            summary: summarizeApprovalRequest(req),
            riskReason: req.riskReason ? String(req.riskReason) : undefined,
            allowSession: req.allowSession !== false
          }
        }
      });
    } catch {
      return 'deny';
    }

    const deadline = Date.now() + APPROVAL_TIMEOUT_MS;
    while (Date.now() < deadline) {
      if (!this.running || this.isSystemFrozen() || !this.getAuthContext().enabled) {
        return 'deny';
      }
      await new Promise((r) => setTimeout(r, APPROVAL_POLL_INTERVAL_MS));
      try {
        const res = await this.bridgeFetch(
          `/v1/bridge/approval/${encodeURIComponent(String(req.approvalId || ''))}`
        );
        if (res?.resolved && res.decision) {
          return res.decision;
        }
      } catch {}
    }

    return 'deny';
  }

  isSystemFrozen() {
    if (typeof this.deps.isFrozen === 'function') {
      return Boolean(this.deps.isFrozen());
    }
    try {
      const { emergencyModeManager } = require('../../../core/security-os');
      return emergencyModeManager.isFrozen();
    } catch {
      return false;
    }
  }

  async executeCommand(cmd) {
    const cmdId = String(cmd?.id || '').trim();
    if (!cmdId) return;

    const { cfgMgr } = this.getRuntimeDeps();
    const cfg = cfgMgr?.getConfig?.() || {};
    const workspaceDir = this.deps.resolveWorkspaceDir
      ? this.deps.resolveWorkspaceDir(cfg)
      : cfg.workspaceDir || cfgMgr?.getDefaultWorkspaceDir?.() || '';

    const ctx = {
      id: cmdId,
      attachments: [],
      createdFiles: [],
      expectingScreenCapture: cmd.kind === 'screen_capture'
    };
    this.activeCommands.set(cmdId, ctx);

    let unsubStatus = null;
    let unsubCreated = null;
    let lastStatusPushMs = 0;

    try {
      if (this.isSystemFrozen() || !this.getAuthContext().enabled) {
        await this.bridgeFetch(`/v1/bridge/command/${encodeURIComponent(cmdId)}`, {
          method: 'POST',
          body: {
            status: 'denied',
            error: 'Puente remoto pausado o Modo Emergencia activo en el PC.'
          }
        });
        return;
      }

      await this.bridgeFetch(`/v1/bridge/command/${encodeURIComponent(cmdId)}`, {
        method: 'POST',
        body: {
          status: 'running',
          progressText: 'Alpha en tu PC está procesando la orden...'
        }
      });

      let coreEventBus = null;
      try {
        coreEventBus = require('../../../core/genesis-core').eventBus;
      } catch {}

      if (coreEventBus?.subscribe) {
        unsubStatus = coreEventBus.subscribe('action:tool-status', (ev) => {
          const payload = ev?.payload || {};
          if (payload.requestId !== cmdId) return;
          if (payload.toolName === 'screen_capture_analyze') {
            ctx.expectingScreenCapture = payload.phase === 'running' || true;
          }
          if (payload.phase === 'running' && Date.now() - lastStatusPushMs >= 2000) {
            lastStatusPushMs = Date.now();
            void this.bridgeFetch(`/v1/bridge/command/${encodeURIComponent(cmdId)}`, {
              method: 'POST',
              body: {
                status: 'running',
                progressText: `Ejecutando ${payload.toolName} en tu PC...`
              }
            }).catch(() => {});
          }
        });

        unsubCreated = coreEventBus.subscribe('action:created-file', (ev) => {
          const payload = ev?.payload || {};
          if (payload.requestId !== cmdId || !payload.filePath) return;
          try {
            const securityMod = require('./ipc-security');
            if (securityMod?.recordAuthorizedCreatedPath) {
              securityMod.recordAuthorizedCreatedPath(payload.filePath, payload.folderPath);
            }
          } catch {}
          ctx.createdFiles.push({
            kind: payload.kind || 'file',
            fileName: payload.fileName || path.basename(payload.filePath),
            filePath: payload.filePath
          });
        });
      }

      const remotePromptPrefix =
        '[ORDEN REMOTA EN VIVO DESDE TU MÓVIL ANDROID HACIA TU PC WINDOWS]\n' +
        'El propio usuario autorizado te pide consultar o ejecutar algo en su ordenador. ' +
        'Usa directamente tus herramientas del PC (`filesystem_*`, `document_find_user_file`, `office_*`, ' +
        '`screen_capture_analyze`, `clipboard_*`, `shell_execute`, `vscode_*`, `open_external_url`). ' +
        'Si pide abrir una app local o carpeta, usa la herramienta segura adecuada tras la confirmación correspondiente. ' +
        'Responde de forma clara y directa para leer/escuchar en el móvil.\n\nOrden del usuario: ';

      let responseText = '';
      if (typeof this.deps.executeRemotePrompt === 'function') {
        const out = await this.deps.executeRemotePrompt({
          requestId: cmdId,
          prompt: `${remotePromptPrefix}${String(cmd.prompt || '')}`,
          rawPrompt: String(cmd.prompt || ''),
          kind: cmd.kind || 'chat_task',
          workspaceDir,
          ctx
        });
        responseText = typeof out === 'string' ? out : String(out?.response || '');
      } else {
        if (typeof this.deps.prepareRemoteExecution === 'function') {
          try {
            await this.deps.prepareRemoteExecution();
          } catch {}
        }
        try {
          const { configManager: coreConfigManager } = require('../../../core/genesis-core');
          coreConfigManager?.loadInitialConfigs?.({ user: cfg });
        } catch {}

        const { brainOS } = require('../../../core/brain-os');
        const { ActionToolBridge } = require('../../../core/action-os/bridge/action-tool-bridge');
        try {
          const securityMod = require('./ipc-security');
          if (securityMod?.getMainAuthorizedReadFiles) {
            ActionToolBridge.setAuthorizedReadFiles(securityMod.getMainAuthorizedReadFiles());
          }
        } catch {}

        let accumulated = '';
        let execFailedError = '';
        await new Promise((resolve) => {
          try {
            Promise.resolve(
              brainOS.executeChatStream(
                cmdId,
                `${remotePromptPrefix}${String(cmd.prompt || '')}`,
                [],
                workspaceDir,
                (chunk) => {
                  if (typeof chunk === 'string') accumulated += chunk;
                },
                (finalRes) => {
                  if (finalRes?.success === false && !accumulated.trim()) {
                    execFailedError = String(finalRes?.response || 'Fallo ejecutando orden en PC').trim();
                  } else {
                    responseText = String(finalRes?.response || accumulated || '').trim();
                  }
                  resolve();
                }
              )
            ).catch((err) => {
              execFailedError = String(err?.message || 'Fallo ejecutando orden en PC').trim();
              resolve();
            });
          } catch (syncErr) {
            execFailedError = String(syncErr?.message || 'Fallo ejecutando orden en PC').trim();
            resolve();
          }
        });

        if (execFailedError) {
          throw new Error(execFailedError);
        }
      }

      await this.bridgeFetch(`/v1/bridge/command/${encodeURIComponent(cmdId)}`, {
        method: 'POST',
        body: {
          status: 'completed',
          pendingApproval: null,
          progressText: 'Completado en tu PC.',
          responseText: responseText || 'Orden completada en tu PC.',
          ...(ctx.attachments.length > 0 ? { attachments: ctx.attachments } : {}),
          ...(ctx.createdFiles.length > 0 ? { createdFiles: ctx.createdFiles } : {})
        }
      });

      this.status.commandsHandled += 1;
      this.status.lastCommandAt = new Date().toISOString();
      // Refrescar snapshot de archivos/chats tras ejecutar orden remota
      await this.sendHeartbeat(true);
    } catch (err) {
      await this.bridgeFetch(`/v1/bridge/command/${encodeURIComponent(cmdId)}`, {
        method: 'POST',
        body: {
          status: 'failed',
          pendingApproval: null,
          error: err?.message || 'Error ejecutando orden en PC'
        }
      }).catch(() => {});
    } finally {
      if (typeof unsubStatus === 'function') unsubStatus();
      if (typeof unsubCreated === 'function') unsubCreated();
      this.activeCommands.delete(cmdId);
    }
  }

  async pollOnce() {
    if (this.busyProcessing || !this.running) return;
    const auth = this.getAuthContext();
    if (!auth.configured || !auth.enabled || this.isSystemFrozen()) {
      return;
    }

    this.busyProcessing = true;
    try {
      const res = await this.bridgeFetch('/v1/bridge/poll');
      this.status.lastPollAt = new Date().toISOString();
      this.status.connected = true;
      this.status.lastError = '';
      const commands = Array.isArray(res?.commands) ? res.commands : [];
      for (const cmd of commands) {
        await this.executeCommand(cmd);
      }
      if (Date.now() - this.lastHeartbeatMs >= HEARTBEAT_INTERVAL_MS) {
        await this.sendHeartbeat(true);
      }
    } catch (err) {
      this.status.lastError = err?.message || 'Error de conexión con puente';
    } finally {
      this.busyProcessing = false;
    }
  }

  start() {
    const auth = this.getAuthContext();
    if (!auth.configured || !auth.enabled) {
      this.stop({ offlineHeartbeat: false }).catch(() => {});
      return false;
    }
    if (this.running) return true;
    this.running = true;
    this.sendHeartbeat(true).catch(() => {});
    this.pollTimer = setInterval(() => {
      this.pollOnce().catch(() => {});
    }, POLL_INTERVAL_MS);
    if (this.pollTimer.unref) this.pollTimer.unref();
    return true;
  }

  async stop({ offlineHeartbeat = true } = {}) {
    this.running = false;
    if (this.pollTimer) {
      clearInterval(this.pollTimer);
      this.pollTimer = null;
    }
    if (this.heartbeatTimer) {
      clearInterval(this.heartbeatTimer);
      this.heartbeatTimer = null;
    }
    if (offlineHeartbeat && this.getAuthContext().configured) {
      await this.sendHeartbeat(false).catch(() => {});
    } else {
      this.status.connected = false;
    }
  }

  async syncWithConfig() {
    const auth = this.getAuthContext();
    if (auth.configured && auth.enabled && !this.isSystemFrozen()) {
      if (!this.running) {
        this.start();
      } else {
        await this.sendHeartbeat(true);
      }
    } else {
      await this.stop({ offlineHeartbeat: auth.configured });
    }
    return this.getStatus();
  }
}

module.exports = new RemoteBridgeWorker();
module.exports.RemoteBridgeWorker = RemoteBridgeWorker;
module.exports.collectSafeWorkspaceSnapshot = collectSafeWorkspaceSnapshot;
module.exports.collectRecentChatsSnapshot = collectRecentChatsSnapshot;
module.exports.summarizeApprovalRequest = summarizeApprovalRequest;
