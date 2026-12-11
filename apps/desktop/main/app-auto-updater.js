const path = require('path');
const fs = require('fs');
const { app } = require('electron');
const configManager = require('./config-manager');

const DEFAULT_UPDATE_FEED_URL = 'https://github.com/alphaddiction/alphagenesis/releases/latest/download';

class AppAutoUpdater {
  constructor() {
    this.autoUpdater = null;
    this.getMainWindow = () => null;
    this.beforeQuitInstall = () => {};
    this.initialized = false;
    this.state = {
      status: 'idle', // idle | checking | available | not-available | downloading | downloaded | error | unsupported-dev
      currentVersion: this.readCurrentVersion(),
      availableVersion: null,
      releaseNotes: '',
      downloadPercent: 0,
      feedUrl: '',
      message: '',
      checkedAt: null
    };
  }

  readCurrentVersion() {
    try {
      const pkgPath = path.resolve(__dirname, '../../../package.json');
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
        this.updateState({
          status: 'downloading',
          downloadPercent: Math.round(Number(progress?.percent || 0)),
          message: `Descargando actualización (${Math.round(Number(progress?.percent || 0))}%)...`
        });
      });

      this.autoUpdater.on('update-downloaded', (info) => {
        this.updateState({
          status: 'downloaded',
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

    if (!app.isPackaged) {
      return this.updateState({
        status: 'unsupported-dev',
        feedUrl,
        checkedAt: new Date().toISOString(),
        message: 'Ejecutándose en modo desarrollo. El auto-update remoto se activa en la app instalada (.exe).'
      });
    }

    if (!this.autoUpdater) {
      return this.updateState({
        status: 'error',
        feedUrl,
        message: 'El módulo electron-updater no está cargado.'
      });
    }

    if (!this.isValidFeedUrl(feedUrl)) {
      return this.updateState({
        status: 'error',
        feedUrl,
        message: 'Configura la URL real del servidor de releases (GitHub Releases o Cloudflare R2).'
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
    if (!app.isPackaged || !this.autoUpdater) {
      return this.getState();
    }
    try {
      this.updateState({ status: 'downloading', downloadPercent: 0, message: 'Iniciando descarga...' });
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
    if (!app.isPackaged || !this.autoUpdater) {
      return false;
    }
    try {
      app.isQuitting = true;
      this.beforeQuitInstall();
      setTimeout(() => {
        this.autoUpdater.quitAndInstall(false, true);
      }, 250);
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
