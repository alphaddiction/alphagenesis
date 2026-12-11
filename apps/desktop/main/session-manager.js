const eventBus = require('./event-bus');
const configManager = require('./config-manager');

class SessionManager {
  constructor() {
    this.session = {
      isAuthenticated: false,
      onboardingCompleted: false,
      username: '',
      lastActive: null,
      sessionStart: null,
      theme: 'dark'
    };
  }

  initialize() {
    // Escuchar cambios de configuración para actualizar la sesión
    eventBus.subscribe('config:loaded', (config) => {
      this.syncWithConfig(config);
    });

    eventBus.subscribe('config:updated', (config) => {
      this.syncWithConfig(config);
    });

    const currentConfig = configManager.getConfig();
    this.syncWithConfig(currentConfig);

    console.log('✅ Session Manager inicializado.');
    eventBus.publish('session:ready', this.session);
  }

  syncWithConfig(config) {
    this.session.onboardingCompleted = !!config.onboardingCompleted;
    this.session.username = config.username || '';
    this.session.theme = config.theme || 'dark';
    
    // Si ha completado el onboarding, se considera autenticado localmente en el Escritorio
    this.session.isAuthenticated = !!config.onboardingCompleted;
    
    if (this.session.isAuthenticated && !this.session.sessionStart) {
      this.session.sessionStart = new Date().toISOString();
    }
    this.session.lastActive = new Date().toISOString();
  }

  getSession() {
    this.session.lastActive = new Date().toISOString();
    return this.session;
  }

  startSession(username) {
    this.session.isAuthenticated = true;
    this.session.username = username;
    this.session.sessionStart = new Date().toISOString();
    this.session.lastActive = new Date().toISOString();
    
    configManager.saveConfig({
      onboardingCompleted: true,
      username
    });
    
    eventBus.publish('session:started', this.session);
    return this.session;
  }

  closeSession() {
    this.session.isAuthenticated = false;
    this.session.sessionStart = null;
    this.session.lastActive = null;
    
    configManager.saveConfig({
      onboardingCompleted: false
    });
    
    eventBus.publish('session:closed', this.session);
    return this.session;
  }
}

module.exports = new SessionManager();
