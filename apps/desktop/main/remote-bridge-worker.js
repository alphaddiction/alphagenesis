const os = require('os');
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');

const POLL_INTERVAL_MS = 1800;
const POLL_WS_SAFETY_INTERVAL_MS = 25000;
const HEARTBEAT_INTERVAL_MS = 6 * 60 * 1000;
const WS_PING_INTERVAL_MS = 45 * 1000;
const WS_RECONNECT_BASE_MS = 1000;
const WS_RECONNECT_MAX_MS = 30000;
const STREAM_PUSH_MIN_INTERVAL_MS = 240;
const APPROVAL_POLL_INTERVAL_MS = 1200;
const APPROVAL_TIMEOUT_MS = 95000;

function resolveSafeWorkspaceSubpath(baseDir, relPath) {
  if (!baseDir) return '';
  const cleanRel = String(relPath || '').trim();
  if (!cleanRel) return baseDir;
  const resolvedBase = path.resolve(baseDir);
  const candidate = path.resolve(resolvedBase, cleanRel);
  const normBase = process.platform === 'win32' ? resolvedBase.toLowerCase() : resolvedBase;
  const normCand = process.platform === 'win32' ? candidate.toLowerCase() : candidate;
  const sep = path.sep;
  if (normCand !== normBase && !normCand.startsWith(normBase + sep)) {
    throw new Error('Ruta fuera del workspace autorizado.');
  }
  if (/(?:^|[\\/])\.env(?:\.|$)/i.test(candidate)) {
    throw new Error('Acceso denegado a archivos sensibles.');
  }
  return candidate;
}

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
    this.wsReconnectTimer = null;
    this.wsPingTimer = null;
    this.ws = null;
    this.wsOpen = false;
    this.wsConnecting = false;
    this.wsBackoffMs = WS_RECONNECT_BASE_MS;
    this.running = false;
    this.busyProcessing = false;
    this.lastHeartbeatMs = 0;
    this.activeCommands = new Map();
    this.pendingApprovals = new Map();
    this.deps = {
      configManager: null,
      memoryManager: null,
      resolveWorkspaceDir: null,
      getActiveWindowTitles: null,
      prepareRemoteExecution: null,
      executeRemotePrompt: null,
      fetchImpl: null,
      webSocketFactory: null,
      isFrozen: null
    };
    this.status = {
      enabled: true,
      connected: false,
      realtimeWs: false,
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
    for (const [cmdId, ctx] of this.activeCommands.entries()) {
      if (ctx.expectingScreenCapture) {
        ctx.attachments = [
          {
            name: `${String(captureObj.sourceName || 'pantalla-pc').replace(/[^a-zA-Z0-9._-]+/g, '_')}.jpg`.slice(0, 64),
            mimeType: captureObj.mimeType || 'image/jpeg',
            base64: String(captureObj.base64)
          }
        ];
        if (this.wsOpen) {
          void this.sendCommandUpdate(
            cmdId,
            {
              status: 'running',
              streaming: true,
              progressText: '📸 Pantalla capturada, analizando en tu PC...',
              attachments: ctx.attachments
            },
            { allowHttpFallback: false }
          ).catch(() => {});
        }
      }
    }
  }

  buildWsUrl(gatewayUrl, ticket) {
    const clean = String(gatewayUrl || '').trim().replace(/\/+$/, '');
    const wsBase = clean.replace(/^https:\/\//i, 'wss://').replace(/^http:\/\//i, 'ws://');
    return `${wsBase}/v1/bridge/ws?role=pc&ticket=${encodeURIComponent(ticket)}`;
  }

  sendWsJson(payload) {
    if (!this.wsOpen || !this.ws) return false;
    try {
      const OPEN = typeof this.ws.OPEN === 'number' ? this.ws.OPEN : 1;
      if (typeof this.ws.readyState === 'number' && this.ws.readyState !== OPEN) {
        return false;
      }
      this.ws.send(JSON.stringify(payload));
      return true;
    } catch {
      return false;
    }
  }

  async sendCommandUpdate(cmdId, body, { allowHttpFallback = true } = {}) {
    if (this.sendWsJson({ type: 'command_update', commandId: cmdId, ...body })) {
      return { ok: true, viaWs: true };
    }
    if (!allowHttpFallback) return { ok: false };
    return this.bridgeFetch(`/v1/bridge/command/${encodeURIComponent(cmdId)}`, {
      method: 'POST',
      body
    });
  }

  schedulePollTimer() {
    if (!this.running) return;
    if (this.pollTimer) {
      clearInterval(this.pollTimer);
      this.pollTimer = null;
    }
    const intervalMs = this.wsOpen ? POLL_WS_SAFETY_INTERVAL_MS : POLL_INTERVAL_MS;
    this.pollTimer = setInterval(() => {
      this.pollOnce().catch(() => {});
    }, intervalMs);
    if (this.pollTimer.unref) this.pollTimer.unref();
  }

  scheduleWsReconnect() {
    if (!this.running || this.wsReconnectTimer) return;
    const waitMs = Math.min(WS_RECONNECT_MAX_MS, this.wsBackoffMs);
    this.wsBackoffMs = Math.min(WS_RECONNECT_MAX_MS, Math.round(this.wsBackoffMs * 1.8));
    this.wsReconnectTimer = setTimeout(() => {
      this.wsReconnectTimer = null;
      this.connectWebSocket().catch(() => {});
    }, waitMs);
    if (this.wsReconnectTimer.unref) this.wsReconnectTimer.unref();
  }

  async connectWebSocket() {
    if (!this.running || this.wsOpen || this.wsConnecting) return false;
    const auth = this.getAuthContext();
    if (!auth.configured || !auth.enabled || this.isSystemFrozen()) return false;
    const wsFactory =
      typeof this.deps.webSocketFactory === 'function'
        ? this.deps.webSocketFactory
        : typeof globalThis.WebSocket === 'function'
          ? (url) => new globalThis.WebSocket(url)
          : null;
    if (!wsFactory) return false;

    this.wsConnecting = true;
    try {
      const ticketRes = await this.bridgeFetch('/v1/bridge/ws-ticket', {
        method: 'POST',
        body: { role: 'pc' },
        timeoutMs: 7000
      });
      if (!ticketRes?.wsSupported || !ticketRes?.ticket || !this.running) {
        this.wsConnecting = false;
        return false;
      }

      const wsUrl = this.buildWsUrl(auth.gatewayUrl, String(ticketRes.ticket));
      const sock = wsFactory(wsUrl);
      this.ws = sock;

      const onOpen = async () => {
        if (this.ws !== sock) return;
        this.wsConnecting = false;
        this.wsOpen = true;
        this.wsBackoffMs = WS_RECONNECT_BASE_MS;
        this.status.connected = true;
        this.status.realtimeWs = true;
        this.status.lastError = '';
        this.schedulePollTimer();
        if (this.wsPingTimer) clearInterval(this.wsPingTimer);
        this.wsPingTimer = setInterval(() => {
          this.sendWsJson({ type: 'ping' });
        }, WS_PING_INTERVAL_MS);
        if (this.wsPingTimer.unref) this.wsPingTimer.unref();
        try {
          const snap = await this.collectSnapshot(true);
          this.sendWsJson({ type: 'heartbeat', payload: snap });
          this.lastHeartbeatMs = Date.now();
          this.status.lastHeartbeatAt = new Date().toISOString();
        } catch {}
      };

      const onMessage = (ev) => {
        const raw = typeof ev?.data === 'string' ? ev.data : String(ev?.data || '');
        if (!raw) return;
        let msg = null;
        try {
          msg = JSON.parse(raw);
        } catch {
          return;
        }
        if (!msg || typeof msg !== 'object') return;

        if (msg.type === 'bridge_commands' || msg.type === 'bridge_command') {
          const list = Array.isArray(msg.commands)
            ? msg.commands
            : msg.command
              ? [msg.command]
              : [];
          for (const cmd of list) {
            const id = String(cmd?.id || '').trim();
            if (!id || this.activeCommands.has(id)) continue;
            void this.executeCommand(cmd).catch(() => {});
          }
          return;
        }

        if (msg.type === 'bridge_approval' && msg.approvalId) {
          const resolver = this.pendingApprovals.get(String(msg.approvalId));
          if (typeof resolver === 'function') {
            resolver(msg.decision || 'deny');
          }
        }
      };

      const onClose = () => {
        if (this.ws === sock) {
          this.ws = null;
        }
        this.wsConnecting = false;
        const wasOpen = this.wsOpen;
        this.wsOpen = false;
        this.status.realtimeWs = false;
        if (this.wsPingTimer) {
          clearInterval(this.wsPingTimer);
          this.wsPingTimer = null;
        }
        if (this.running) {
          if (wasOpen) this.schedulePollTimer();
          this.scheduleWsReconnect();
        }
      };

      if (typeof sock.addEventListener === 'function') {
        sock.addEventListener('open', () => void onOpen());
        sock.addEventListener('message', onMessage);
        sock.addEventListener('close', onClose);
        sock.addEventListener('error', onClose);
      } else {
        sock.onopen = () => void onOpen();
        sock.onmessage = onMessage;
        sock.onclose = onClose;
        sock.onerror = onClose;
      }
      return true;
    } catch {
      this.wsConnecting = false;
      this.wsOpen = false;
      this.status.realtimeWs = false;
      this.scheduleWsReconnect();
      return false;
    }
  }

  disconnectWebSocket(reason = 'client_stop') {
    if (this.wsReconnectTimer) {
      clearTimeout(this.wsReconnectTimer);
      this.wsReconnectTimer = null;
    }
    if (this.wsPingTimer) {
      clearInterval(this.wsPingTimer);
      this.wsPingTimer = null;
    }
    const cur = this.ws;
    this.ws = null;
    this.wsOpen = false;
    this.wsConnecting = false;
    this.status.realtimeWs = false;
    if (cur && typeof cur.close === 'function') {
      try {
        cur.close(1000, reason);
      } catch {}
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

  async uploadBridgeFile({ filePath, fileName, mimeType }) {
    const { fetchFn } = this.getRuntimeDeps();
    const auth = this.getAuthContext();
    if (!auth.configured || typeof fetchFn !== 'function') {
      throw new Error('Puente remoto sin token o URL de Gateway configurada.');
    }
    const bytes = fs.readFileSync(filePath);
    if (!bytes || bytes.byteLength <= 0) {
      throw new Error('El archivo está vacío y no puede enviarse.');
    }
    const maxBytes = 20 * 1024 * 1024;
    if (bytes.byteLength > maxBytes) {
      throw new Error('El archivo supera el límite temporal de 20 MB para transferencia móvil.');
    }
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 45000);
    try {
      const safeName = String(fileName || path.basename(filePath) || 'documento').slice(0, 180);
      const safeMime = String(mimeType || 'application/octet-stream').slice(0, 120);
      const res = await fetchFn(`${auth.gatewayUrl}/v1/bridge/file`, {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${auth.token}`,
          'X-Alpha-Device-Id': auth.deviceId,
          'X-Alpha-Platform': 'windows',
          'Content-Type': safeMime,
          'X-File-Name': encodeURIComponent(safeName),
          'X-File-Mime': safeMime
        },
        body: bytes,
        signal: controller.signal
      });
      const text = await res.text();
      let json = {};
      try {
        json = text ? JSON.parse(text) : {};
      } catch {}
      if (!res.ok || !json?.fileId) {
        const err = new Error(json?.error || `HTTP ${res.status} subiendo archivo al puente remoto`);
        err.statusCode = res.status;
        throw err;
      }
      return {
        fileId: String(json.fileId),
        fileName: String(json.fileName || safeName),
        mimeType: String(json.mimeType || safeMime),
        sizeBytes: Number(json.sizeBytes || bytes.byteLength)
      };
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
      if (!online || !this.sendWsJson({ type: 'heartbeat', payload })) {
        await this.bridgeFetch('/v1/bridge/heartbeat', {
          method: 'POST',
          body: payload
        });
      }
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

    const approvalId = String(req.approvalId || '');
    try {
      await this.sendCommandUpdate(cmdId, {
        status: 'needs_approval',
        progressText: 'Esperando tu confirmación en el móvil...',
        pendingApproval: {
          approvalId,
          toolName: String(req.toolName || 'action'),
          summary: summarizeApprovalRequest(req),
          riskReason: req.riskReason ? String(req.riskReason) : undefined,
          allowSession: req.allowSession !== false
        }
      });
    } catch {
      return 'deny';
    }

    return new Promise((resolve) => {
      let settled = false;
      let fallbackTimer = null;
      let timeoutTimer = null;

      const finish = (decision) => {
        if (settled) return;
        settled = true;
        this.pendingApprovals.delete(approvalId);
        if (fallbackTimer) clearInterval(fallbackTimer);
        if (timeoutTimer) clearTimeout(timeoutTimer);
        resolve(decision || 'deny');
      };

      if (approvalId) {
        this.pendingApprovals.set(approvalId, finish);
      }

      timeoutTimer = setTimeout(() => finish('deny'), APPROVAL_TIMEOUT_MS);

      const checkHttp = async () => {
        if (settled) return;
        if (!this.running || this.isSystemFrozen() || !this.getAuthContext().enabled) {
          finish('deny');
          return;
        }
        try {
          const res = await this.bridgeFetch(
            `/v1/bridge/approval/${encodeURIComponent(approvalId)}`
          );
          if (res?.resolved && res.decision) {
            finish(res.decision);
          }
        } catch {}
      };

      // Si WS no está activo, revisa rápido por HTTP; si WS está activo, deja HTTP como red de seguridad lenta
      if (!this.wsOpen) {
        void checkHttp();
      }
      fallbackTimer = setInterval(
        () => void checkHttp(),
        this.wsOpen ? 3500 : APPROVAL_POLL_INTERVAL_MS
      );
      if (fallbackTimer.unref) fallbackTimer.unref();
    });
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

  async tryExecuteFastPath(cmd, workspaceDir) {
    if (cmd.kind === 'list_files') {
      const targetDir = resolveSafeWorkspaceSubpath(workspaceDir, cmd.path);
      const snap = collectSafeWorkspaceSnapshot(targetDir, 50);
      if (snap.recentFiles.length === 0) {
        return `No hay archivos visibles dentro de \`${targetDir}\`.`;
      }
      const lines = snap.recentFiles.slice(0, 30).map((f) => {
        if (f.isDir) return `📁 **${f.name}/**`;
        const sizeKb = typeof f.sizeBytes === 'number' ? ` (${Math.max(1, Math.round(f.sizeBytes / 1024))} KB)` : '';
        return `📄 ${f.name}${sizeKb}`;
      });
      return `**Workspace en tu PC** (\`${targetDir}\`, ${snap.workspaceFilesCount} elementos):\n\n${lines.join('\n')}`;
    }

    if (cmd.kind === 'list_windows') {
      const wins =
        typeof this.deps.getActiveWindowTitles === 'function'
          ? (await this.deps.getActiveWindowTitles()) || []
          : [];
      if (wins.length === 0) {
        return 'No detecté ventanas activas visibles en primer plano ahora mismo en tu PC.';
      }
      return `**Ventanas abiertas en tu PC (${wins.length}):**\n\n${wins.map((w) => `• ${w}`).join('\n')}`;
    }

    return null;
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
        await this.sendCommandUpdate(cmdId, {
          status: 'denied',
          error: 'Puente remoto pausado o Modo Emergencia activo en el PC.'
        });
        return;
      }

      const fastCandidate =
        typeof this.deps.executeRemotePrompt !== 'function' &&
        (cmd.kind === 'list_files' || cmd.kind === 'list_windows');

      if (!fastCandidate) {
        await this.sendCommandUpdate(cmdId, {
          status: 'running',
          progressText: 'Alpha en tu PC está procesando la orden...'
        });
      }

      let coreEventBus = null;
      try {
        coreEventBus = require('../../../core/genesis-core').eventBus;
      } catch {}

      if (!fastCandidate && coreEventBus?.subscribe) {
        unsubStatus = coreEventBus.subscribe('action:tool-status', (ev) => {
          const payload = ev?.payload || {};
          if (payload.requestId !== cmdId) return;
          if (payload.toolName === 'screen_capture_analyze') {
            ctx.expectingScreenCapture = payload.phase === 'running' || true;
          }
          if (payload.phase === 'running' && Date.now() - lastStatusPushMs >= 1500) {
            lastStatusPushMs = Date.now();
            void this.sendCommandUpdate(
              cmdId,
              {
                status: 'running',
                streaming: true,
                progressText: `Ejecutando ${payload.toolName} en tu PC...`
              },
              { allowHttpFallback: !this.wsOpen }
            ).catch(() => {});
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
          const resolvedFileId = payload.fileId || payload.mobileFileId;
          const nextEntry = {
            kind: payload.kind || 'file',
            fileName: payload.fileName || path.basename(payload.filePath),
            filePath: payload.filePath,
            ...(resolvedFileId ? { fileId: String(resolvedFileId) } : {}),
            ...(payload.mimeType ? { mimeType: String(payload.mimeType) } : {}),
            ...(typeof payload.sizeBytes === 'number' && Number.isFinite(payload.sizeBytes)
              ? { sizeBytes: payload.sizeBytes }
              : {})
          };
          const normTarget = String(payload.filePath).toLowerCase();
          const existingIdx = ctx.createdFiles.findIndex(
            (item) => String(item?.filePath || '').toLowerCase() === normTarget
          );
          if (existingIdx >= 0) {
            ctx.createdFiles[existingIdx] = {
              ...ctx.createdFiles[existingIdx],
              ...nextEntry
            };
          } else {
            ctx.createdFiles.push(nextEntry);
          }
        });
      }

      const remotePromptPrefix =
        '[ORDEN REMOTA EN VIVO DESDE TU MÓVIL ANDROID HACIA TU PC WINDOWS]\n' +
        'El propio usuario autorizado te pide consultar o ejecutar algo en su ordenador. ' +
        'Usa directamente tus herramientas del PC (`filesystem_*`, `document_find_user_file`, `office_*`, ' +
        '`send_file_to_mobile`, `screen_capture_analyze`, `clipboard_*`, `shell_execute`, `vscode_*`, `open_external_url`). ' +
        'Si pide recibir, enviarse, abrir o compartir en su móvil un PDF o documento del PC (recién creado o existente), ' +
        'localízalo o créalo y llama después a `send_file_to_mobile` con su `path` para transferirlo al móvil (máx. 20 MB). ' +
        'Si pide abrir una app local o carpeta en Windows, usa la herramienta segura adecuada tras la confirmación correspondiente. ' +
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
      } else if (fastCandidate) {
        responseText = (await this.tryExecuteFastPath(cmd, workspaceDir)) || '';
      } else if (cmd.kind === 'fetch_file') {
        if (typeof this.deps.prepareRemoteExecution === 'function') {
          try {
            await this.deps.prepareRemoteExecution();
          } catch {}
        }
        try {
          const { configManager: coreConfigManager } = require('../../../core/genesis-core');
          coreConfigManager?.loadInitialConfigs?.({ user: cfg });
        } catch {}

        const { ActionToolBridge } = require('../../../core/action-os/bridge/action-tool-bridge');
        try {
          const securityMod = require('./ipc-security');
          if (securityMod?.getMainAuthorizedReadFiles) {
            ActionToolBridge.setAuthorizedReadFiles(securityMod.getMainAuthorizedReadFiles());
          }
        } catch {}
        ActionToolBridge.setMobileFileUploader(async (fileParams) => this.uploadBridgeFile(fileParams));

        const targetPath = String(cmd.path || cmd.prompt || '').trim();
        if (!targetPath) {
          throw new Error('Falta la ruta del archivo a enviar al móvil.');
        }
        const toolRes = await ActionToolBridge.executeTool(
          'send_file_to_mobile',
          { path: targetPath },
          workspaceDir,
          cmdId
        );
        if (!toolRes?.success) {
          if (toolRes?.deniedByUser) {
            await this.sendCommandUpdate(cmdId, {
              status: 'denied',
              pendingApproval: null,
              error: toolRes.error || 'Transferencia de archivo denegada o bloqueada por seguridad.'
            });
            return;
          }
          throw new Error(toolRes?.error || 'No se pudo transferir el archivo al móvil.');
        }
        const sentName = String(toolRes?.data?.fileName || path.basename(targetPath) || 'documento');
        responseText = `Archivo **${sentName}** enviado de forma segura y listo en tu móvil.`;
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
        ActionToolBridge.setMobileFileUploader(async (fileParams) => this.uploadBridgeFile(fileParams));

        let accumulated = '';
        let execFailedError = '';
        let lastStreamPushMs = 0;
        let lastStreamLen = 0;
        await new Promise((resolve) => {
          try {
            Promise.resolve(
              brainOS.executeChatStream(
                cmdId,
                `${remotePromptPrefix}${String(cmd.prompt || '')}`,
                [],
                workspaceDir,
                (chunk) => {
                  if (typeof chunk === 'string') {
                    accumulated += chunk;
                    if (
                      this.wsOpen &&
                      accumulated.length > 0 &&
                      (Date.now() - lastStreamPushMs >= STREAM_PUSH_MIN_INTERVAL_MS ||
                        accumulated.length - lastStreamLen >= 64)
                    ) {
                      lastStreamPushMs = Date.now();
                      lastStreamLen = accumulated.length;
                      void this.sendCommandUpdate(
                        cmdId,
                        {
                          status: 'running',
                          streaming: true,
                          progressText: 'Respondiendo desde tu PC...',
                          partialText: accumulated
                        },
                        { allowHttpFallback: false }
                      ).catch(() => {});
                    }
                  }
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

      await this.sendCommandUpdate(cmdId, {
        status: 'completed',
        pendingApproval: null,
        progressText: 'Completado en tu PC.',
        responseText: responseText || 'Orden completada en tu PC.',
        ...(ctx.attachments.length > 0 ? { attachments: ctx.attachments } : {}),
        ...(ctx.createdFiles.length > 0 ? { createdFiles: ctx.createdFiles } : {})
      });

      this.status.commandsHandled += 1;
      this.status.lastCommandAt = new Date().toISOString();
      // Refrescar snapshot en segundo plano sin bloquear el envío de la respuesta al móvil
      void this.sendHeartbeat(true).catch(() => {});
    } catch (err) {
      await this.sendCommandUpdate(cmdId, {
        status: 'failed',
        pendingApproval: null,
        error: err?.message || 'Error ejecutando orden en PC'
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
    this.schedulePollTimer();
    this.connectWebSocket().catch(() => {});
    return true;
  }

  async stop({ offlineHeartbeat = true } = {}) {
    this.running = false;
    this.disconnectWebSocket('client_stop');
    if (this.pollTimer) {
      clearInterval(this.pollTimer);
      this.pollTimer = null;
    }
    if (this.heartbeatTimer) {
      clearInterval(this.heartbeatTimer);
      this.heartbeatTimer = null;
    }
    for (const resolver of this.pendingApprovals.values()) {
      try {
        resolver('deny');
      } catch {}
    }
    this.pendingApprovals.clear();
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
