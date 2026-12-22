const path = require('path');
const eventBus = require('./event-bus');
const configManager = require('./config-manager');
const sessionManager = require('./session-manager');
const memoryManager = require('./memory-manager');
const aiProviderManager = require('./ai-provider-manager');

class RuntimeSequencer {
  constructor() {
    this.bootProgress = 0;
    this.statusLogs = [];
  }

  async boot(onStatusUpdate) {
    const log = (msg) => {
      console.log(`[Boot Sequence] ${msg}`);
      this.statusLogs.push(msg);
      if (onStatusUpdate) {
        onStatusUpdate(msg);
      }
    };

    const updateStatus = (progress, message, moduleId = null, state = null) => {
      const data = JSON.stringify({ progress, message, moduleId, state });
      if (onStatusUpdate) {
        onStatusUpdate(data);
      }
    };

    try {
      log('Conectando con el motor central (Genesis Core)...');
      
      let genesisCore;
      try {
        genesisCore = require(path.resolve(__dirname, '../../../core/genesis-core'));
      } catch (err) {
        console.error('⚠️ No se pudo importar Genesis Core real. Usando stubs de arranque local...', err);
        return await this.bootWithStubs(onStatusUpdate);
      }

      const unsubscribeBootLog = genesisCore.eventBus.subscribe('boot:log', (ev) => {
        const msg = ev.payload.message;
        const prog = ev.payload.progress || this.bootProgress;
        this.bootProgress = prog;
        updateStatus(prog, msg);
      });

      const unsubscribeTransition = genesisCore.eventBus.subscribe('lifecycle:transitioned', (ev) => {
        const { moduleId, to } = ev.payload;
        updateStatus(this.bootProgress, `Módulo "${moduleId}" transicionó a ${to}`, moduleId, to);
      });

      const desktopAdapterModule = {
        id: 'DesktopRuntimeModule',
        dependencies: [],
        state: 'Registered',
        onRegister: async () => {
          updateStatus(25, 'Desktop Adapter registrado en Genesis Core.', 'DesktopRuntimeModule', 'Registered');
        },
        onLoad: async () => {
          updateStatus(35, 'Inicializando gestor de configuración...', 'DesktopRuntimeModule', 'Loading');
          await configManager.initializeAsync();
          try {
            genesisCore.configManager.loadInitialConfigs({ user: configManager.getConfig() });
          } catch {}
          
          updateStatus(45, 'Inicializando control de sesión...', 'DesktopRuntimeModule', 'Loading');
          sessionManager.initialize();
          
          updateStatus(55, 'Inicializando bases de datos locales...', 'DesktopRuntimeModule', 'Loading');
          memoryManager.initialize();
          
          updateStatus(65, 'Inicializando proveedor de IA...', 'DesktopRuntimeModule', 'Loading');
          aiProviderManager.initialize();
        },
        onInitialize: async () => {
          updateStatus(80, 'Sincronizando subsistemas del escritorio...', 'DesktopRuntimeModule', 'Initializing');
        },
        onStart: async () => {
          updateStatus(90, 'Servicios de escritorio listos y en línea.', 'DesktopRuntimeModule', 'Ready');
        }
      };

      genesisCore.lifecycleManager.registerModule(desktopAdapterModule);

      updateStatus(20, 'Lanzando Boot Manager...');
      const success = await genesisCore.bootManager.boot();
      
      unsubscribeBootLog();
      unsubscribeTransition();

      if (success) {
        updateStatus(75, 'Servicios del núcleo en línea.', 'DesktopRuntimeModule', 'Ready');
        eventBus.publish('runtime:ready', { status: 'Healthy' });
        return true;
      } else {
        updateStatus(100, 'Alpha iniciado en modo de recuperación (Degradado).', 'DesktopRuntimeModule', 'Ready');
        eventBus.publish('runtime:ready', { status: 'Degraded' });
        return true;
      }

    } catch (err) {
      console.error('[Boot Sequence] Fallo crítico durante el arranque:', err);
      updateStatus(100, `ERROR CRÍTICO: ${err.message || err}`, 'DesktopRuntimeModule', 'Failed');
      eventBus.publish('runtime:failed', err);
      return false;
    }
  }

  async bootWithStubs(onStatusUpdate) {
    const log = (msg) => {
      console.log(`[Boot Sequence Stubs] ${msg}`);
      if (onStatusUpdate) onStatusUpdate(msg);
    };

    const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

    try {
      log('Inicializando Event Bus...');
      await sleep(250);

      log('Cargando Configuration Manager...');
      await configManager.initializeAsync();
      await sleep(250);

      log('Cargando Identity & Session OS...');
      sessionManager.initialize();
      await sleep(250);

      log('Inicializando Memory OS...');
      memoryManager.initialize();
      await sleep(250);

      log('Cargando AI Provider OS...');
      aiProviderManager.initialize();
      await sleep(250);

      log('Alpha listo para colaborar.');
      eventBus.publish('runtime:ready', { status: 'Healthy' });
      return true;
    } catch (err) {
      console.error('[Boot Sequence Stubs] Fallo crítico:', err);
      log('ERROR CRÍTICO: Fallo al iniciar.');
      eventBus.publish('runtime:failed', err);
      return false;
    }
  }
}

module.exports = new RuntimeSequencer();
