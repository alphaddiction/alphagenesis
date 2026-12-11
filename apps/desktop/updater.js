/**
 * Alpha Updater - Servicio Modular de Actualizaciones Desacoplado.
 *
 * Responsable de comprobar dependencias locales, versiones de Electron/Next.js
 * y coordinar actualizaciones automáticas mediante preflight-updater.
 */
const fs = require('fs');
const path = require('path');
const { execSync } = require('child_process');

let preflightHelper = null;
try {
  preflightHelper = require('../../scripts/preflight-updater');
} catch {
  preflightHelper = null;
}

class AlphaUpdater {
  constructor(options = {}) {
    this.rootDir = options.rootDir || path.resolve(__dirname, '../..');
    this.currentVersion = options.currentVersion || this.readAppVersion();
    this.channel = options.channel || 'development';
    this.localDownloadPath = path.join(this.rootDir, 'backups/updates');
  }

  readAppVersion() {
    try {
      const pkg = JSON.parse(fs.readFileSync(path.join(this.rootDir, 'package.json'), 'utf8'));
      return pkg.version || '0.1.0';
    } catch {
      return '0.1.0';
    }
  }

  getInstalledComponents() {
    const readVer = (pkg) => {
      try {
        const p = path.join(this.rootDir, 'node_modules', pkg, 'package.json');
        if (!fs.existsSync(p)) return null;
        return JSON.parse(fs.readFileSync(p, 'utf8')).version || null;
      } catch {
        return null;
      }
    };

    const appDataDir = process.env.APPDATA || process.env.HOME || this.rootDir;
    const preflightPath = path.join(appDataDir, 'alpha-addiction', 'preflight-status.json');
    let lastPreflight = null;
    try {
      if (fs.existsSync(preflightPath)) {
        lastPreflight = JSON.parse(fs.readFileSync(preflightPath, 'utf8'));
      }
    } catch {}

    return {
      appVersion: this.currentVersion,
      electron: readVer('electron'),
      next: readVer('next'),
      react: readVer('react'),
      tsNode: readVer('ts-node'),
      prismaClientReady: fs.existsSync(path.join(this.rootDir, 'node_modules', '.prisma', 'client')),
      lastPreflight
    };
  }

  /**
   * Comprueba en el registro npm si Electron o componentes clave tienen una actualización disponible.
   */
  async checkForUpdates() {
    const components = this.getInstalledComponents();
    try {
      let latestElectron = null;
      if (preflightHelper && preflightHelper.fetchLatestPackageVersion) {
        latestElectron = await preflightHelper.fetchLatestPackageVersion('electron', 4000);
      }

      const electronOutdated = Boolean(
        latestElectron &&
          components.electron &&
          preflightHelper?.isNewerVersion?.(latestElectron, components.electron)
      );

      return {
        updateAvailable: electronOutdated,
        currentVersion: this.currentVersion,
        electronInstalled: components.electron,
        electronLatest: latestElectron || components.electron,
        nextInstalled: components.next,
        prismaClientReady: components.prismaClientReady,
        channel: this.channel,
        lastPreflight: components.lastPreflight
      };
    } catch (err) {
      console.error('[AlphaUpdater] Error al comprobar actualizaciones:', err.message);
      return {
        updateAvailable: false,
        currentVersion: this.currentVersion,
        electronInstalled: components.electron,
        error: err.message
      };
    }
  }

  /**
   * Instala dependencias faltantes de Alpha (safe para ejecutar en caliente; Electron se actualiza al relanzar).
   */
  async repairMissingComponents() {
    const components = this.getInstalledComponents();
    const missing = !components.electron || !components.next || !components.tsNode;
    if (missing) {
      execSync('npm install --no-audit --no-fund', { cwd: this.rootDir, stdio: 'pipe' });
    }
    if (!components.prismaClientReady) {
      execSync('npx prisma generate', { cwd: this.rootDir, stdio: 'pipe' });
    }
    return this.getInstalledComponents();
  }
}

module.exports = { AlphaUpdater };
