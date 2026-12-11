import '../../genesis-core/index';
import { workspaceService } from '../index';
import { eventBus } from '../../genesis-core/event-bus';
import { memoryOS } from '../../memory-os';

async function runWorkspaceTests() {
  console.log('🧪 Iniciando verificación modular de Workspace OS...');

  const eventsCaptured: string[] = [];
  const topics = ['workspace:created', 'workspace:selected', 'workspace:deleted', 'workspace:loaded'];
  const unsubscribes = topics.map(topic => 
    eventBus.subscribe(topic, (event) => {
      eventsCaptured.push(event.topic);
      console.log(`[EventBus] Capturado evento de workspace: "${event.topic}"`);
    })
  );

  // 1. Crear Workspaces
  console.log('\n--- Test 1: Creación de Workspaces ---');
  const ws1 = await workspaceService.createWorkspace(
    'Workspace A',
    'Descripción del Espacio A',
    'alberto_genesis_id',
    'Sparkles',
    '#ff5555'
  );
  console.log('Workspace A creado:', ws1.workspaceId);

  const ws2 = await workspaceService.createWorkspace(
    'Workspace B',
    'Descripción del Espacio B',
    'alberto_genesis_id',
    'FolderOpen',
    '#55ff55'
  );
  console.log('Workspace B creado:', ws2.workspaceId);

  if (ws1.workspaceId && ws2.workspaceId) {
    console.log('✅ Creación exitosa.');
  } else {
    throw new Error('❌ Falló la generación de IDs de Workspaces.');
  }

  // 2. Selección de Workspace Activo
  console.log('\n--- Test 2: Cambio de Workspace Activo ---');
  await workspaceService.setActiveWorkspace(ws1.workspaceId);
  let active = await workspaceService.getActiveWorkspace();
  console.log('Workspace activo actual:', active?.name);
  if (active?.workspaceId === ws1.workspaceId) {
    console.log('✅ Workspace A activado con éxito.');
  } else {
    throw new Error('❌ Falló la activación de Workspace A.');
  }

  // 3. Aislamiento de Memoria en Memory OS
  console.log('\n--- Test 3: Aislamiento en Memory OS ---');
  // Guardar memoria en Workspace A
  const memA = await memoryOS.createMemory({
    id: 'mem_a_1',
    workspaceId: ws1.workspaceId,
    userId: 'alberto_genesis_id',
    category: 'Conversation',
    title: 'Pregunta sobre Física en A',
    content: '¿Qué es la gravedad?',
    tags: ['fisica'],
    importance: 3,
    metadata: {}
  });
  console.log('Memoria en A guardada:', memA.title);

  // Guardar memoria en Workspace B
  const memB = await memoryOS.createMemory({
    id: 'mem_b_1',
    workspaceId: ws2.workspaceId,
    userId: 'alberto_genesis_id',
    category: 'Conversation',
    title: 'Pregunta sobre Química en B',
    content: '¿Qué es un electrón?',
    tags: ['quimica'],
    importance: 4,
    metadata: {}
  });
  console.log('Memoria en B guardada:', memB.title);

  // Buscar memorias mientras Workspace A está activo (debe filtrar implícitamente por A)
  const resultsActiveA = await memoryOS.searchMemories({});
  console.log('Resultados de búsqueda con Workspace A activo:', resultsActiveA.map(r => r.title));
  if (resultsActiveA.length === 1 && resultsActiveA[0].id === 'mem_a_1') {
    console.log('✅ Filtro implícito correcto para Workspace A.');
  } else {
    throw new Error('❌ Falló el filtro implícito para Workspace A.');
  }

  // Activar Workspace B y buscar memorias (debe filtrar por B)
  await workspaceService.setActiveWorkspace(ws2.workspaceId);
  const resultsActiveB = await memoryOS.searchMemories({});
  console.log('Resultados de búsqueda con Workspace B activo:', resultsActiveB.map(r => r.title));
  if (resultsActiveB.length === 1 && resultsActiveB[0].id === 'mem_b_1') {
    console.log('✅ Filtro implícito correcto para Workspace B.');
  } else {
    throw new Error('❌ Falló el filtro implícito para Workspace B.');
  }

  // 4. Duplicación y eliminación lógica
  console.log('\n--- Test 4: Duplicación y Eliminación ---');
  const dup = await workspaceService.duplicateWorkspace(ws2.workspaceId, 'Workspace B Copia');
  console.log('Workspace duplicado creado:', dup.name);
  
  const listBefore = await workspaceService.listWorkspaces();
  console.log('Cantidad de workspaces antes de eliminar:', listBefore.length);

  await workspaceService.deleteWorkspace(ws2.workspaceId);
  const listAfter = await workspaceService.listWorkspaces();
  console.log('Cantidad de workspaces después de eliminar:', listAfter.length);

  if (listBefore.length - listAfter.length === 1) {
    console.log('✅ Eliminación lógica y conteos correctos.');
  } else {
    throw new Error('❌ Falló el borrado lógico.');
  }

  // Desuscribir
  unsubscribes.forEach(unsub => unsub());

  // 5. Verificación de eventos emitidos
  console.log('\n--- Test 5: Eventos Emitidos ---');
  console.log('Eventos capturados:', eventsCaptured);
  if (
    eventsCaptured.includes('workspace:created') &&
    eventsCaptured.includes('workspace:selected') &&
    eventsCaptured.includes('workspace:deleted')
  ) {
    console.log('✅ Todos los eventos de ciclo de vida fueron correctamente emitidos al EventBus.');
  } else {
    throw new Error('❌ Faltan eventos requeridos en el bus.');
  }

  console.log('\n🎉 TODOS LOS TESTS DE WORKSPACE OS PASARON CON ÉXITO.');
}

runWorkspaceTests().catch(console.error);
