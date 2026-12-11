const fs = require('fs');
const os = require('os');
const path = require('path');
const { app } = require('electron');
const eventBus = require('./event-bus');

class ConfigManager {
  constructor() {
    this.configPath = null;
    this.config = {
      onboardingCompleted: false,
      username: '',
      language: 'es',
      aiProvider: 'alpha-cloud',
      apiKey: '',
      cloudGatewayUrl: 'https://alpha-cloud-gateway.alphagenesis.workers.dev',
      cloudGatewayToken: '',
      cloudAdminSecret: '',
      updateFeedUrl: 'https://github.com/alphaddiction/alphagenesis/releases/latest/download',
      localAiEndpoint: 'http://localhost:11434/v1/chat/completions',
      localModelName: 'llama3',
      workspaceDir: '',
      autoStart: false,
      minimizeToTray: false,
      backgroundListening: true,
      shortcut: 'CommandOrControl+Alt+A',
      voiceShortcut: 'CommandOrControl+Shift+M',
      wakeWord: 'oye alpha',
      stopWord: 'para alpha',
      wakeWordEnabled: true,
      theme: 'dark',
      developerMode: true,
      soundEnabled: true,
      ttsEngine: 'auto',
      ttsVoiceId: 'es-ES-AlvaroNeural',
      ttsEnglishVoiceId: 'en-US-AndrewMultilingualNeural',
      ttsRate: 1.05,
      notionEnabled: false,
      notionToken: '',
      notionWorkspaceName: '',
      notionBotName: '',
      googleEnabled: false,
      googleAuthMode: '',
      googleClientId: '',
      googleClientSecret: '',
      googleAccessToken: '',
      googleRefreshToken: '',
      googleAccessExpiresAt: 0,
      googleUserEmail: ''
    };
  }

  initialize() {
    try {
      // Usar AppData/Local de Electron para persistir config.json fuera del asar de sólo lectura
      const userDataPath = app.getPath('userData');
      this.configPath = path.join(userDataPath, 'config.json');

      if (fs.existsSync(this.configPath)) {
        const fileContent = fs.readFileSync(this.configPath, 'utf8');
        const parsed = JSON.parse(fileContent);
        this.config = { ...this.config, ...parsed };
        if (!this.config.workspaceDir) {
          this.config.workspaceDir = os.homedir();
        }
      } else {
        this.config.workspaceDir = os.homedir();
        this.save();
      }

      console.log('✅ Configuration Manager inicializado. Ruta:', this.configPath);
      eventBus.publish('config:loaded', this.config);
    } catch (err) {
      console.error('❌ Error al inicializar ConfigManager:', err);
    }
  }

  getConfig() {
    return this.config;
  }

  saveConfig(newConfig) {
    this.config = { ...this.config, ...newConfig };
    this.save();
    eventBus.publish('config:updated', this.config);
    return this.config;
  }

  save() {
    if (!this.configPath) return;
    try {
      fs.writeFileSync(this.configPath, JSON.stringify(this.config, null, 2), 'utf8');
    } catch (err) {
      console.error('❌ Error al guardar config.json:', err);
    }
  }
}

module.exports = new ConfigManager();
