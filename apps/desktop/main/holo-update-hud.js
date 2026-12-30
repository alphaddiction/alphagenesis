const path = require('path');
const fs = require('fs');

let electronMod = null;
try {
  electronMod = require('electron');
} catch {
  electronMod = null;
}

class HoloUpdateHudWindow {
  constructor() {
    this.win = null;
  }

  resolveLogoDataUrl() {
    try {
      const logoPath = path.join(__dirname, '..', 'alpha-logo.png');
      if (fs.existsSync(logoPath)) {
        const b64 = fs.readFileSync(logoPath).toString('base64');
        return `data:image/png;base64,${b64}`;
      }
    } catch {}
    return '';
  }

  buildHtml() {
    const logoDataUrl = this.resolveLogoDataUrl();
    return `<!DOCTYPE html>
<html lang="es">
<head>
<meta charset="UTF-8" />
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; script-src 'unsafe-inline'; style-src 'unsafe-inline'; img-src data:;" />
<title>Actualizando Alpha</title>
<style>
  * { box-sizing: border-box; margin: 0; padding: 0; user-select: none; }
  html, body { width: 100%; height: 100%; background: transparent !important; overflow: hidden; font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif; }
  .hud-card {
    width: 100%; height: 100%; border-radius: 26px; padding: 26px 28px;
    background: radial-gradient(circle at 50% 24%, rgba(22, 28, 58, 0.96), rgba(8, 10, 22, 0.98));
    border: 1px solid rgba(56, 189, 248, 0.45);
    box-shadow: 0 24px 64px rgba(0, 0, 0, 0.72), inset 0 0 36px rgba(99, 102, 241, 0.14);
    display: flex; flex-direction: column; align-items: center; justify-content: center; gap: 16px; color: #f8fafc;
  }
  .orb-stage {
    position: relative; width: 170px; height: 170px; display: flex; align-items: center; justify-content: center;
    animation: floatOrb 3.8s ease-in-out infinite;
  }
  @keyframes floatOrb { 0%, 100% { transform: translateY(0); } 50% { transform: translateY(-7px); } }
  .aura {
    position: absolute; width: 164px; height: 164px; border-radius: 50%;
    background: radial-gradient(circle, rgba(34, 211, 238, 0.28), rgba(168, 85, 247, 0.18) 55%, transparent 74%);
    filter: blur(12px);
  }
  .ring {
    position: absolute; width: 136px; height: 136px; border-radius: 50%;
    border: 1.5px dashed rgba(56, 189, 248, 0.55); animation: spin 7s linear infinite;
  }
  .ring-inner {
    position: absolute; width: 112px; height: 112px; border-radius: 50%;
    border: 1.5px solid rgba(168, 85, 247, 0.55); border-top-color: transparent; animation: spinRev 4.2s linear infinite;
  }
  @keyframes spin { from { transform: rotate(0deg); } to { transform: rotate(360deg); } }
  @keyframes spinRev { from { transform: rotate(360deg); } to { transform: rotate(0deg); } }
  .core-logo { width: 72px; height: 72px; border-radius: 50%; object-fit: cover; z-index: 2; box-shadow: 0 0 24px rgba(56, 189, 248, 0.5); }
  .title { font-size: 15px; font-weight: 700; letter-spacing: 0.08em; text-transform: uppercase; color: #e2e8f0; }
  .badge { font-size: 11px; font-family: monospace; color: #67e8f9; background: rgba(34, 211, 238, 0.12); border: 1px solid rgba(34, 211, 238, 0.35); border-radius: 999px; padding: 3px 12px; }
  .track { width: 100%; height: 9px; border-radius: 999px; background: rgba(255, 255, 255, 0.08); overflow: hidden; border: 1px solid rgba(255, 255, 255, 0.1); }
  .fill { height: 100%; width: 6%; border-radius: 999px; background: linear-gradient(90deg, #22d3ee, #6366f1, #a855f7); transition: width 0.25s ease; }
  .status { font-size: 12px; color: #cbd5e1; text-align: center; min-height: 18px; }
</style>
</head>
<body>
  <div class="hud-card">
    <div class="orb-stage">
      <div class="aura"></div>
      <div class="ring"></div>
      <div class="ring-inner"></div>
      ${logoDataUrl ? `<img class="core-logo" src="${logoDataUrl}" alt="Alpha" />` : ''}
    </div>
    <div class="title" id="hudTitle">Actualizando Alpha Genesis</div>
    <div class="badge" id="hudBadge">Preparando actualización...</div>
    <div class="track"><div class="fill" id="hudFill"></div></div>
    <div class="status" id="hudStatus">Verificando integridad...</div>
  </div>
  <script>
    window.__alphaSetHud = function(data) {
      try {
        if (data.title) document.getElementById('hudTitle').textContent = data.title;
        if (data.badge) document.getElementById('hudBadge').textContent = data.badge;
        if (data.message) document.getElementById('hudStatus').textContent = data.message;
        if (typeof data.percent === 'number') {
          var p = Math.max(4, Math.min(100, Math.round(data.percent)));
          document.getElementById('hudFill').style.width = p + '%';
        }
      } catch (e) {}
    };
  </script>
</body>
</html>`;
  }

  showOrUpdate(payload = {}) {
    if (!electronMod || typeof electronMod.BrowserWindow !== 'function') return;
    const BrowserWindow = electronMod.BrowserWindow;
    if (!this.win || this.win.isDestroyed()) {
      this.win = new BrowserWindow({
        width: 440,
        height: 410,
        frame: false,
        transparent: true,
        resizable: false,
        alwaysOnTop: true,
        skipTaskbar: false,
        center: true,
        show: true,
        webPreferences: {
          contextIsolation: true,
          nodeIntegration: false,
          sandbox: true
        }
      });
      this.win.loadURL(`data:text/html;charset=utf-8,${encodeURIComponent(this.buildHtml())}`);
      this.win.once('ready-to-show', () => {
        if (this.win && !this.win.isDestroyed()) {
          this.win.show();
          this.applyStateScript(payload);
        }
      });
    } else {
      this.applyStateScript(payload);
    }
  }

  applyStateScript(payload) {
    if (!this.win || this.win.isDestroyed()) return;
    const json = JSON.stringify({
      title: payload.title || 'Actualización Alpha Holo-HUD',
      badge: payload.badge || 'Sincronizando',
      message: payload.message || '',
      percent: typeof payload.percent === 'number' ? payload.percent : 10
    });
    this.win.webContents.executeJavaScript(`window.__alphaSetHud && window.__alphaSetHud(${json});`).catch(() => {});
  }

  close() {
    if (this.win && !this.win.isDestroyed()) {
      try {
        this.win.close();
      } catch {}
    }
    this.win = null;
  }
}

module.exports = new HoloUpdateHudWindow();
