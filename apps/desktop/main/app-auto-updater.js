const path = require('path');
const fs = require('fs');
let app = null;
try {
  const electronMod = require('electron');
  if (electronMod && typeof electronMod === 'object') {
    app = electronMod.app || null;
  }
} catch {
  app = null;
}
const configManager = require('./config-manager');
const deltaUpdater = require('./delta-updater');
const holoUpdateHud = require('./holo-update-hud');

const DEFAULT_UPDATE_FEED_URL = 'https://github.com/alphaddiction/alphagenesis/releases/latest/download';

class AppAutoUpdater {
  constructor() {
    this.autoUpdater = null;
    this.getMainWindow = () => null;
    this.beforeQuitInstall = () => {};
    this.initialized = false;
    this.pendingDeltaCheck = null;
    this.stagedDelta = null;
    this.customFetchForTests = null;
    this.customRootDirForTests = null;
    this.customStagingDirForTests = null;
    this.customPackagedForTests = null;
    this.state = {
      status: 'idle', // idle | checking | available | not-available | downloading | downloaded | error | unsupported-dev
      currentVersion: this.readCurrentVersion(),
      availableVersion: null,
      releaseNotes: '',
      downloadPercent: 0,
      feedUrl: '',
      message: '',
      checkedAt: null,
      mode: 'full',
      deltaSummary: ''
    };
  }

  resolveRootDir() {
    return this.customRootDirForTests || path.resolve(__dirname, '../../..');
  }

  resolveStagingDir() {
    if (this.customStagingDirForTests) return this.customStagingDirForTests;
    try {
      return path.join(app.getPath('userData'), 'pending-delta');
    } catch {
      return path.join(this.resolveRootDir(), '.alpha-pending-delta');
    }
  }

  isRunningPackaged() {
    if (typeof this.customPackagedForTests === 'boolean') {
      return this.customPackagedForTests;
    }
    return Boolean(app?.isPackaged);
  }

  setTestHooks(hooks = {}) {
    this.customFetchForTests = hooks.fetch || null;
    this.customRootDirForTests = hooks.rootDir || null;
    this.customStagingDirForTests = hooks.stagingDir || null;
    this.customPackagedForTests =
      typeof hooks.isPackaged === 'boolean' ? hooks.isPackaged : null;
    this.state.currentVersion = hooks.currentVersion || this.readCurrentVersion();
    this.pendingDeltaCheck = null;
    this.stagedDelta = null;
  }

  readCurrentVersion() {
    try {
      const pkgPath = path.join(this.resolveRootDir(), 'package.json');
      if (fs.existsSync(pkgPath)) {
        const pkg = JSON.parse(fs.readFileSync(pkgPath, 'utf8'));
        return pkg.version || '0.1.0';
      }
    } catch {}
    return app?.getVersion?.() || '0.1.0';
  }

  resolveFeedUrl(overrideUrl) {
    const raw = (
      overrideUrl ||
      configManager.getConfig()?.updateFeedUrl ||
      process.env.ALPHA_UPDATE_URL ||
      DEFAULT_UPDATE_FEED_URL
    )
      .trim()
      .replace(/\/+$/, '');
    return raw;
  }

  isValidFeedUrl(url) {
    return Boolean(
      url &&
      /^https?:\/\//i.test(url) &&
      !url.includes('OWNER/alpha-releases')
    );
  }

  initialize(getMainWindowFn, beforeQuitInstallFn) {
    if (this.initialized) return;
    this.getMainWindow = getMainWindowFn || (() => null);
    this.beforeQuitInstall = beforeQuitInstallFn || (() => {});
    this.state.feedUrl = this.resolveFeedUrl();

    try {
      const { autoUpdater } = require('electron-updater');
      this.autoUpdater = autoUpdater;
      this.autoUpdater.autoDownload = false;
      this.autoUpdater.autoInstallOnAppQuit = true;

      this.autoUpdater.on('checking-for-update', () => {
        if (this.pendingDeltaCheck) return;
        this.updateState({ status: 'checking', message: 'Buscando nueva versión...', error: undefined });
      });

      this.autoUpdater.on('update-available', (info) => {
        const notes = Array.isArray(info?.releaseNotes)
          ? info.releaseNotes.map((n) => n?.note || '').filter(Boolean).join('\n')
          : typeof info?.releaseNotes === 'string'
            ? info.releaseNotes
            : '';
        this.updateState({
          status: 'available',
          mode: 'full',
          availableVersion: info?.version || null,
          releaseNotes: notes,
          downloadPercent: 0,
          message: `Nueva versión disponible: v${info?.version || '?'}`
        });
      });

      this.autoUpdater.on('update-not-available', () => {
        this.updateState({
          status: 'not-available',
          availableVersion: null,
          downloadPercent: 0,
          checkedAt: new Date().toISOString(),
          message: `Alpha v${this.state.currentVersion} está al día.`
        });
      });

      this.autoUpdater.on('download-progress', (progress) => {
        if (this.pendingDeltaCheck) return;
        this.updateState({
          status: 'downloading',
          downloadPercent: Math.round(Number(progress?.percent || 0)),
          message: `Descargando actualización (${Math.round(Number(progress?.percent || 0))}%)...`
        });
      });

      this.autoUpdater.on('update-downloaded', (info) => {
        if (this.pendingDeltaCheck) return;
        this.stagedDelta = null;
        this.updateState({
          status: 'downloaded',
          mode: 'full',
          availableVersion: info?.version || this.state.availableVersion,
          downloadPercent: 100,
          message: `Actualización v${info?.version || this.state.availableVersion} lista para instalar.`
        });
      });

      this.autoUpdater.on('error', (err) => {
        this.updateState({
          status: 'error',
          message: `Error al actualizar: ${err?.message || err}`
        });
      });

      this.initialized = true;
    } catch (err) {
      console.warn('[AppAutoUpdater] electron-updater no disponible:', err.message);
    }
  }

  updateState(patch) {
    this.state = { ...this.state, ...patch };
    try {
      const win = this.getMainWindow();
      if (win && !win.isDestroyed()) {
        win.webContents.send('app-update-status', this.state);
      }
      if (!this.customFetchForTests && typeof this.customPackagedForTests !== 'boolean') {
        if (this.state.status === 'downloading') {
          holoUpdateHud.showOrUpdate({
            title: `Actualizando a v${this.state.availableVersion || 'Nueva'}`,
            badge: this.state.mode === 'delta' ? 'Actualización Delta Rápida' : 'Actualización Completa',
            percent: this.state.downloadPercent || 8,
            message: this.state.message || 'Descargando archivos...'
          });
        } else if (this.state.status === 'downloaded') {
          holoUpdateHud.showOrUpdate({
            title: `Lista para instalar v${this.state.availableVersion || ''}`,
            badge: this.state.mode === 'delta' ? 'Parche Verificado SHA-256' : 'Instalador Verificado',
            percent: 100,
            message: this.state.message || 'Listo para reiniciar y aplicar.'
          });
        } else if (this.state.status === 'error' || this.state.status === 'not-available') {
          holoUpdateHud.close();
        }
      }
    } catch {}
    return this.state;
  }

  getState() {
    this.state.feedUrl = this.resolveFeedUrl();
    return { ...this.state };
  }

  async checkForUpdates(feedUrlOverride) {
    const feedUrl = this.resolveFeedUrl(feedUrlOverride);
    this.state.feedUrl = feedUrl;
    this.pendingDeltaCheck = null;
    this.stagedDelta = null;

    if (!this.isRunningPackaged()) {
      return this.updateState({
        status: 'unsupported-dev',
        feedUrl,
        checkedAt: new Date().toISOString(),
        message: 'Ejecutándose en modo desarrollo. El auto-update remoto se activa en la app instalada (.exe).'
      });
    }

    if (!this.isValidFeedUrl(feedUrl)) {
      return this.updateState({
        status: 'error',
        feedUrl,
        message: 'Configura la URL real del servidor de releases (GitHub Releases o Cloudflare R2).'
      });
    }

    this.updateState({ status: 'checking', message: 'Buscando nueva versión...' });

    // 1. Intentar comprobación rápida mediante manifiesto delta (solo archivos modificados)
    const rootDir = this.resolveRootDir();
    const currentVersion = this.state.currentVersion || this.readCurrentVersion();
    const deltaCheck = await deltaUpdater.checkDeltaEligibility({
      feedUrl,
      currentVersion,
      rootDir,
      fetchOverride: this.customFetchForTests || undefined
    });

    if (deltaCheck.upToDate) {
      return this.updateState({
        status: 'not-available',
        mode: 'delta',
        availableVersion: null,
        downloadPercent: 0,
        checkedAt: new Date().toISOString(),
        deltaSummary: '',
        message: `Alpha v${currentVersion} está al día.`
      });
    }

    if (deltaCheck.eligible && deltaCheck.remoteManifest) {
      const m = deltaCheck.remoteManifest;
      const summary = `${deltaCheck.changedCount} archivo(s) modificados · ${deltaCheck.unchangedCount} sin cambios`;
      this.pendingDeltaCheck = {
        feedUrl,
        remoteManifest: m,
        changedCount: deltaCheck.changedCount,
        unchangedCount: deltaCheck.unchangedCount,
        deletedCount: deltaCheck.deletedCount
      };
      return this.updateState({
        status: 'available',
        mode: 'delta',
        availableVersion: m.version,
        downloadPercent: 0,
        checkedAt: new Date().toISOString(),
        deltaSummary: summary,
        message: `Actualización rápida v${m.version} disponible (${summary}).`
      });
    }

    // 2. Respaldo al instalador completo (cambio de motor Electron/deps, carpeta protegida o release legacy)
    if (!this.autoUpdater) {
      return this.updateState({
        status: 'error',
        feedUrl,
        message: `El módulo electron-updater no está cargado (${deltaCheck.reason || 'full_required'}).`
      });
    }

    try {
      this.autoUpdater.setFeedURL({ provider: 'generic', url: feedUrl });
      await this.autoUpdater.checkForUpdates();
      return this.getState();
    } catch (err) {
      return this.updateState({
        status: 'error',
        message: `No se pudo comprobar actualizaciones: ${err?.message || err}`
      });
    }
  }

  async downloadUpdate() {
    if (!this.isRunningPackaged()) {
      return this.getState();
    }

    // Modo incremental rápido
    if (this.pendingDeltaCheck && this.pendingDeltaCheck.remoteManifest) {
      const pending = this.pendingDeltaCheck;
      const rootDir = this.resolveRootDir();
      const stagingRootDir = this.resolveStagingDir();
      try {
        this.updateState({
          status: 'downloading',
          mode: 'delta',
          downloadPercent: 5,
          message: 'Descargando parche rápido de archivos modificados...'
        });

        const staged = await deltaUpdater.downloadAndStageDelta({
          feedUrl: pending.feedUrl,
          remoteManifest: pending.remoteManifest,
          rootDir,
          stagingRootDir,
          fetchOverride: this.customFetchForTests || undefined,
          onProgress: (pct) => {
            this.updateState({
              status: 'downloading',
              mode: 'delta',
              downloadPercent: pct,
              message: `Descargando archivos modificados (${pct}%)...`
            });
          }
        });

        this.stagedDelta = staged;
        const sizeMb = (staged.downloadBytes / (1024 * 1024)).toFixed(1);
        const summary = `${staged.changedCount} archivo(s) a actualizar · ${staged.unchangedCount} intactos (${sizeMb} MB)`;
        return this.updateState({
          status: 'downloaded',
          mode: 'delta',
          availableVersion: staged.version,
          downloadPercent: 100,
          deltaSummary: summary,
          message: `Actualización rápida v${staged.version} lista (${summary}).`
        });
      } catch (err) {
        console.warn('[AppAutoUpdater] Fallo en descarga delta; pasando a instalador completo:', err.message);
        this.pendingDeltaCheck = null;
        this.stagedDelta = null;
        if (!this.autoUpdater) {
          return this.updateState({
            status: 'error',
            message: `Error descargando actualización: ${err?.message || err}`
          });
        }
        try {
          this.autoUpdater.setFeedURL({ provider: 'generic', url: pending.feedUrl });
          await this.autoUpdater.checkForUpdates();
        } catch {}
      }
    }

    if (!this.autoUpdater) {
      return this.getState();
    }

    try {
      this.updateState({
        status: 'downloading',
        mode: 'full',
        downloadPercent: 0,
        message: 'Iniciando descarga completa...'
      });
      await this.autoUpdater.downloadUpdate();
      return this.getState();
    } catch (err) {
      return this.updateState({
        status: 'error',
        message: `Error descargando actualización: ${err?.message || err}`
      });
    }
  }

  installUpdate() {
    if (!this.isRunningPackaged()) {
      return false;
    }

    // Aplicar solo archivos modificados en segundos tras cerrar Electron/Next
    if (this.stagedDelta && this.stagedDelta.planPath && fs.existsSync(this.stagedDelta.planPath)) {
      try {
        if (!this.customFetchForTests && typeof this.customPackagedForTests !== 'boolean') {
          holoUpdateHud.showOrUpdate({
            title: `Aplicando Alpha v${this.stagedDelta.version || ''}`,
            badge: 'Modo Holo-HUD Silencioso',
            percent: 100,
            message: 'Sustituyendo archivos actualizados y relanzando Alpha...'
          });
        }
        if (app) app.isQuitting = true;
        this.beforeQuitInstall();
        let exitScheduled = false;
        const triggerExit = () => {
          if (exitScheduled) return;
          exitScheduled = true;
          setTimeout(() => {
            app.exit(0);
          }, 80);
        };
        const safetyTimer = setTimeout(triggerExit, 1000);
        if (safetyTimer.unref) safetyTimer.unref();

        const showDeltaHud =
          !this.customFetchForTests &&
          typeof this.customPackagedForTests !== 'boolean' &&
          configManager.getConfig()?.deltaHoloHud !== false;

        deltaUpdater.launchDetachedDeltaApplier({
          psScriptPath: this.stagedDelta.psScriptPath,
          planPath: this.stagedDelta.planPath,
          waitPid: process.pid,
          relaunchExe: process.execPath,
          showHud: showDeltaHud,
          targetVersion: this.stagedDelta.version || '',
          onLaunched: () => {
            clearTimeout(safetyTimer);
            triggerExit();
          }
        });
        return true;
      } catch (err) {
        this.updateState({
          status: 'error',
          message: `Error aplicando actualización rápida: ${err?.message || err}`
        });
        return false;
      }
    }

    if (!this.autoUpdater) {
      return false;
    }

    try {
      const useSilentLegacy = Boolean(configManager.getConfig()?.silentHeadlessUpdates === true);
      if (!this.customFetchForTests && typeof this.customPackagedForTests !== 'boolean') {
        holoUpdateHud.showOrUpdate({
          title: `Instalando Alpha v${this.state.availableVersion || ''}`,
          badge: useSilentLegacy ? 'Instalación Silenciosa Holo-HUD' : 'Actualizador Holo-HUD',
          percent: 100,
          message: useSilentLegacy
            ? 'Aplicando actualización en segundo plano...'
            : 'Abriendo actualizador holográfico Holo-HUD...'
        });
      }
      if (app) app.isQuitting = true;
      this.beforeQuitInstall();
      setTimeout(() => {
        // Por defecto isSilent=false lanza el wrapper con `--updated` (sin `/S`) para mostrar Holo-HUD en lugar de pantalla ciega o caja NSIS
        this.autoUpdater.quitAndInstall(useSilentLegacy, true);
      }, 350);
      return true;
    } catch (err) {
      this.updateState({
        status: 'error',
        message: `Error al reiniciar para instalar: ${err?.message || err}`
      });
      return false;
    }
  }
}

module.exports = new AppAutoUpdater();
module.exports.AppAutoUpdater = AppAutoUpdater;
