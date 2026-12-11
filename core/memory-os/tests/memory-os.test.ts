import '../../genesis-core/index';
import { memoryOS, memoryCache, memorySearch } from '../index';
import { MemoryCategory, IMemoryEntry } from '../types';
import { eventBus } from '../../genesis-core/event-bus';
import { healthMonitor } from '../../genesis-core/health-monitor';

async function runTests() {
  console.log('🧪 Iniciando verificación modular de Memory OS...');

  // Suscribirse a eventos de la memoria
  const events: string[] = [];
  eventBus.subscribe<any>('memory:created', (ev) => { events.push(`created:${ev.payload.id}`); });
  eventBus.subscribe<any>('memory:read', (ev) => { events.push(`read:${ev.payload.id}`); });
  eventBus.subscribe<any>('memory:updated', (ev) => { events.push(`updated:${ev.payload.id}`); });
  eventBus.subscribe<any>('memory:deleted', (ev) => { events.push(`deleted:${ev.payload.id}`); });

  const workspaceId = 'test_workspace_memory';
  const userId = 'alberto';

  // 1. CRUD BÁSICO Y PERSISTENCIA LOCAL
  console.log('\n--- Test 1: CRUD y Persistencia Local ---');
  
  const entry1 = await memoryOS.createMemory({
    id: 'mem_1',
    workspaceId,
    userId,
    category: 'Knowledge',
    title: 'Proyecto Genesis Core Foundation',
    content: 'La arquitectura desacoplada de Genesis Core corre sobre TypeScript y coordina los microservicios en vivo.',
    tags: ['genesis', 'core', 'arquitectura'],
    metadata: { sprint: 2 },
    importance: 8
  });

  console.log('Entrada 1 creada:', entry1.id, '-', entry1.title);
  if (entry1.createdAt && entry1.accessCount === 1) {
    console.log('✅ Creación exitosa.');
  } else {
    throw new Error('❌ Falló la inicialización de atributos de memoria.');
  }

  // Leer memoria
  const readEntry = await memoryOS.getMemory('mem_1');
  console.log('Entrada 1 leída:', readEntry?.title);
  if (readEntry && readEntry.accessCount === 2) {
    console.log('✅ Lectura e incremento de accessCount exitoso.');
  } else {
    throw new Error('❌ Falló la recuperación de memoria.');
  }

  // Actualizar
  const updatedEntry = await memoryOS.updateMemory('mem_1', {
    title: 'Proyecto Genesis Core Foundation V2',
    importance: 10
  });

  console.log('Entrada 1 actualizada:', updatedEntry?.title, '(Importancia:', updatedEntry?.importance, ')');
  if (updatedEntry && updatedEntry.importance === 10 && updatedEntry.title.includes('V2')) {
    console.log('✅ Actualización persistente exitosa.');
  } else {
    throw new Error('❌ Falló la actualización.');
  }

  // 2. CACHÉ RÁPIDA CON TTL
  console.log('\n--- Test 2: Caché Rápida con TTL ---');
  memoryCache.clear();

  // Guardar en caché con TTL de 200ms
  const entry2: IMemoryEntry = {
    id: 'mem_cache_ttl',
    workspaceId,
    userId,
    category: 'Temporary',
    title: 'Dato Temporal',
    content: 'Este dato expirará en 200 ms.',
    tags: ['temp'],
    metadata: {},
    createdAt: new Date().toISOString(),
    updatedAt: new Date().toISOString(),
    lastAccess: new Date().toISOString(),
    accessCount: 1,
    importance: 2
  };

  memoryCache.set('mem_cache_ttl', entry2, 200);

  // Leer inmediatamente (Hit)
  const immediate = memoryCache.get('mem_cache_ttl');
  console.log('Lectura inmediata de caché (Debe ser Hit):', immediate ? 'HIT' : 'MISS');
  if (immediate) {
    console.log('✅ Caché hit exitoso.');
  } else {
    throw new Error('❌ Falló el caché hit.');
  }

  // Esperar 250ms a que expire
  await new Promise(resolve => setTimeout(resolve, 250));
  const expired = memoryCache.get('mem_cache_ttl');
  console.log('Lectura tras 250ms (Debe ser Miss por expiración):', expired ? 'HIT' : 'MISS');
  if (!expired) {
    console.log('✅ Invalidación automática por TTL exitosa.');
  } else {
    throw new Error('❌ Falló la invalidación por TTL.');
  }

  const stats = memoryOS.getCacheStats();
  console.log('Estadísticas de la caché:', stats);

  // 3. BÚSQUEDA Y FILTRADO COMPLEJO
  console.log('\n--- Test 3: Búsquedas y Filtrado Complejo ---');
  
  // Agregar un segundo registro para probar filtrado
  await memoryOS.createMemory({
    id: 'mem_2',
    workspaceId,
    userId,
    category: 'Conversation',
    title: 'Interacción de bienvenida con el owner Alberto',
    content: 'El usuario prefiere un tema oscuro y respuestas directas en markdown.',
    tags: ['preferencias', 'welcome', 'conversacion'],
    metadata: { session: 1 },
    importance: 5
  });

  // Búsqueda por texto (insensitivo)
  const searchResultsText = await memoryOS.searchMemories({
    workspaceId,
    text: 'proyecto'
  });
  console.log('Encontrados por texto "proyecto":', searchResultsText.length, '-', searchResultsText[0]?.title);
  if (searchResultsText.length === 1 && searchResultsText[0].id === 'mem_1') {
    console.log('✅ Búsqueda por texto exitosa.');
  } else {
    throw new Error('❌ Falló la búsqueda por texto.');
  }

  // Búsqueda por tags
  const searchResultsTags = await memoryOS.searchMemories({
    workspaceId,
    tags: ['welcome']
  });
  console.log('Encontrados por tag "welcome":', searchResultsTags.length, '-', searchResultsTags[0]?.title);
  if (searchResultsTags.length === 1 && searchResultsTags[0].id === 'mem_2') {
    console.log('✅ Búsqueda por tags exitosa.');
  } else {
    throw new Error('❌ Falló la búsqueda por tags.');
  }

  // Búsqueda por categoría
  const searchResultsCat = await memoryOS.searchMemories({
    workspaceId,
    category: 'Conversation'
  });
  console.log('Encontrados por categoría "Conversation":', searchResultsCat.length);
  if (searchResultsCat.length === 1) {
    console.log('✅ Búsqueda por categoría exitosa.');
  } else {
    throw new Error('❌ Falló la búsqueda por categoría.');
  }

  // 4. ELIMINAR Y LIMPIAR
  console.log('\n--- Test 4: Eliminación y Eventos ---');
  const deleted1 = await memoryOS.deleteMemory('mem_1');
  const deleted2 = await memoryOS.deleteMemory('mem_2');
  console.log('Borrado mem_1:', deleted1, 'Borrado mem_2:', deleted2);
  if (deleted1 && deleted2) {
    console.log('✅ Eliminación exitosa.');
  } else {
    throw new Error('❌ Falló el borrado de memorias.');
  }

  // Verificar eventos
  console.log('Eventos capturados en el bus:', events);
  const hasCreated = events.some(e => e.startsWith('created:'));
  const hasRead = events.some(e => e.startsWith('read:'));
  const hasDeleted = events.some(e => e.startsWith('deleted:'));

  if (hasCreated && hasRead && hasDeleted) {
    console.log('✅ Eventos auditados en EventBus correctamente.');
  } else {
    throw new Error('❌ Faltaron eventos en el bus.');
  }

  // 5. INTEGRACIÓN EN HEALTH MONITOR
  console.log('\n--- Test 5: Integración con Health Monitor ---');
  const healthList = healthMonitor.getAllModulesHealth();
  const memoryOSHealth = healthList.find(m => m.moduleId === 'MemoryOS');
  console.log('Registro en HealthMonitor para MemoryOS:', memoryOSHealth);
  if (memoryOSHealth && memoryOSHealth.lastResponseTimeMs !== undefined) {
    console.log('✅ Health Monitor integró correctamente el response time de Memory OS.');
  } else {
    throw new Error('❌ Falló la integración con el Health Monitor.');
  }

  console.log('\n🎉 TODOS LOS TESTS MODULARES PASARON CON ÉXITO.');
}

runTests().catch(console.error);
