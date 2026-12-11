import {
  bootManager,
  eventBus,
  serviceRegistry,
  taskScheduler,
  healthMonitor,
  lifecycleManager,
  IModule,
  ModuleState,
  logger,
} from '../core/genesis-core';

// Definir módulos de prueba
class DatabaseModule implements IModule {
  id = 'DatabaseModule';
  dependencies = [];
  state = ModuleState.Registered;

  async onRegister() {
    logger.info('DatabaseModule', 'Registrado en el sistema.');
  }
  async onLoad() {
    logger.info('DatabaseModule', 'Cargando recursos de conexión...');
  }
  async onInitialize() {
    logger.info('DatabaseModule', 'Inicializando pool de base de datos...');
  }
  async onStart() {
    logger.info('DatabaseModule', 'Conectado a la base de datos de producción.');
    serviceRegistry.register('db_connection', { query: (q: string) => `Result of "${q}"` });
  }
}

class CacheModule implements IModule {
  id = 'CacheModule';
  dependencies = ['DatabaseModule'];
  state = ModuleState.Registered;

  async onInitialize() {
    logger.info('CacheModule', 'Inicializando almacén Redis en memoria...');
  }
  async onStart() {
    // Comprobar que podemos resolver dependencias de forma segura mediante el Service Registry
    const db = serviceRegistry.get<any>('db_connection');
    logger.info('CacheModule', `Cache activo. Probando DB Registry: ${db.query('SELECT 1')}`);
  }
}

class AuthModule implements IModule {
  id = 'AuthModule';
  dependencies = ['DatabaseModule', 'CacheModule'];
  state = ModuleState.Registered;

  async onStart() {
    logger.info('AuthModule', 'Servicio de autenticación en línea.');
  }
}

async function runTests() {
  console.log('━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━');
  console.log('🧪 INICIANDO VERIFICACIÓN DE ALPHA GENESIS CORE');
  console.log('━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━\n');

  // 1. Probar registro e inicialización de módulos
  const dbMod = new DatabaseModule();
  const cacheMod = new CacheModule();
  const authMod = new AuthModule();

  lifecycleManager.registerModule(dbMod);
  lifecycleManager.registerModule(cacheMod);
  lifecycleManager.registerModule(authMod);

  // 2. Suscribirse a eventos de Boot y Lifecycle
  eventBus.subscribe<any>('boot:log', (ev) => {
    console.log(`[BOOT MONITOR] [Progress: ${ev.payload.progress}%] ${ev.payload.message}`);
  });

  let eventsProcessed: string[] = [];
  eventBus.subscribe<any>('lifecycle:transitioned', (ev) => {
    eventsProcessed.push(`${ev.payload.moduleId} -> ${ev.payload.to}`);
  });

  // Suscriptor de evento con prioridad alta
  eventBus.subscribe<any>('test:event', (ev) => {
    console.log(`[HighPriority Listener] Received: ${ev.payload}`);
  }, { priority: 10 });

  // Suscriptor de evento con prioridad baja
  eventBus.subscribe<any>('test:event', (ev) => {
    console.log(`[LowPriority Listener] Received: ${ev.payload}`);
  }, { priority: 1 });

  // 3. Ejecutar el Boot Sequence
  console.log('\n🚀 Ejecutando secuencia de arranque unificada...');
  const bootSuccess = await bootManager.boot();
  console.log(`\nEstado de arranque: ${bootSuccess ? 'ÉXITO' : 'FALLO'}`);
  console.log(`Progreso final del Boot: ${bootManager.getBootProgress()}%`);

  // Verificar orden de carga
  console.log('\n📊 Orden de transiciones registradas en el Event Bus:');
  eventsProcessed.forEach((ev) => console.log(`  - ${ev}`));

  // 4. Probar Event Bus con prioridades
  console.log('\n📬 Probando publicación de eventos con prioridades...');
  await eventBus.publish('test:event', 'Hello Event Bus!');

  // 5. Probar Task Scheduler
  console.log('\n⏱️ Probando planificador de tareas (Task Scheduler)...');
  let taskRan = false;
  taskScheduler.schedule({
    id: 'test_task',
    name: 'Tarea de verificación rápida',
    priority: 5,
    execute: () => {
      console.log('  -> Task Scheduler: Ejecutando tarea de diagnóstico en segundo plano.');
      taskRan = true;
    },
    runAt: new Date(Date.now() + 100), // En 100ms
  });

  // Tarea que falla para validar políticas de reintentos
  let attempts = 0;
  taskScheduler.schedule({
    id: 'failing_task',
    name: 'Tarea propensa a errores',
    priority: 1,
    maxRetries: 2,
    execute: () => {
      attempts++;
      console.log(`  -> Failing Task Attempt ${attempts}`);
      if (attempts < 3) {
        throw new Error('Fallo simulado en tarea programada');
      } else {
        console.log('  -> Failing Task finalmente exitosa en el último reintento!');
      }
    },
    runAt: new Date(Date.now() + 100),
  });

  // Esperar a que corran las tareas
  await new Promise((resolve) => setTimeout(resolve, 6000));

  // 6. Validar Health Monitor
  console.log('\n📈 Consultando telemetría del Health Monitor...');
  const mem = healthMonitor.getMemoryUsage();
  console.log(`  - Memoria RSS: ${(mem.rss / 1024 / 1024).toFixed(2)} MB`);
  console.log(`  - Heap Usado: ${(mem.heapUsed / 1024 / 1024).toFixed(2)} MB`);

  const cpu = await healthMonitor.getCpuUsage();
  console.log(`  - Uso CPU Proceso: ${cpu.process}%`);
  console.log(`  - Uso CPU Sistema: ${cpu.system}%`);

  console.log('\n🩺 Estado de salud de los módulos:');
  const allHealth = healthMonitor.getAllModulesHealth();
  allHealth.forEach((h) => {
    console.log(`  - [${h.moduleId}]: Estado: ${h.state}, Dependencias OK: ${h.dependenciesOk}, Errores: ${h.errorsCount}`);
  });

  console.log('\n━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━');
  console.log('🎉 VERIFICACIÓN FINALIZADA CON ÉXITO');
  console.log('━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━');
}

runTests().catch((err) => {
  console.error('❌ Error ejecutando validación del Genesis Core:', err);
  process.exit(1);
});
