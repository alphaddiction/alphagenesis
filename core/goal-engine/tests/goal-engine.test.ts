import '../../genesis-core/index';
import { goalService, GoalState } from '../index';
import { eventBus } from '../../genesis-core/event-bus';
import { workspaceService } from '../../workspace-os';

async function runGoalTests() {
  console.log('🧪 Iniciando verificación modular de Goal Engine...');

  // 1. Crear workspace de test
  const ws = await workspaceService.createWorkspace(
    'Workspace Goals Test',
    'Espacio temporal de test para Goal Engine',
    'alberto_genesis_id',
    'Sparkles',
    '#bb33ff'
  );
  await workspaceService.setActiveWorkspace(ws.workspaceId);

  // Escuchar eventos
  const eventsCaptured: string[] = [];
  const topics = [
    'goal:created',
    'goal:blocked',
    'goal:started',
    'goal:completed',
    'goal:progress-changed'
  ];
  const unsubscribes = topics.map(t => 
    eventBus.subscribe(t, (event) => {
      eventsCaptured.push(event.topic);
      console.log(`[EventBus] Capturado evento de Goal Engine: "${event.topic}"`);
    })
  );

  // 2. Crear objetivos independientes y dependientes
  console.log('\n--- Test 1: Creación de Objetivos y Bloqueo de dependencias ---');
  // Meta independiente
  const goalBase = await goalService.createGoal(
    'Configurar Base de Datos',
    'Crear esquemas de tablas',
    'alberto_genesis_id',
    7
  );
  console.log('Objetivo Base creado:', goalBase.title, 'Estado:', goalBase.status);

  // Meta dependiente de goalBase
  const goalDependent = await goalService.createGoal(
    'Desplegar API',
    'Exponer endpoints REST',
    'alberto_genesis_id',
    8,
    undefined,
    [],
    [goalBase.goalId] // Dependencia
  );
  console.log('Objetivo Dependiente creado:', goalDependent.title, 'Estado:', goalDependent.status);

  if (goalBase.status === GoalState.Pending && goalDependent.status === GoalState.Blocked) {
    console.log('✅ Estados iniciales de dependencias correctos (Base=Pending, Dependiente=Blocked).');
  } else {
    throw new Error('❌ Fallaron los estados de inicialización de dependencias.');
  }

  // 3. Jerarquías: Meta Padre y cálculo de progreso automático
  console.log('\n--- Test 2: Jerarquía de Objetivos (Padre / Hijos) ---');
  const goalParent = await goalService.createGoal(
    'Sprint 1',
    'Meta contenedora del Sprint 1',
    'alberto_genesis_id',
    9
  );

  // Subtareas hijas del Sprint 1
  const child1 = await goalService.createGoal(
    'Maquetar UI',
    'Desarrollar vistas HTML',
    'alberto_genesis_id',
    5,
    undefined,
    [],
    [],
    goalParent.goalId // Padre
  );

  const child2 = await goalService.createGoal(
    'Conectar WebSocket',
    'Establecer comunicación en tiempo real',
    'alberto_genesis_id',
    6,
    undefined,
    [],
    [],
    goalParent.goalId // Padre
  );

  console.log('Hijo 1 creado con progreso:', child1.progress);
  console.log('Hijo 2 creado con progreso:', child2.progress);
  
  let parentLoaded = await goalService.getGoal(goalParent.goalId);
  console.log('Progreso inicial del Padre:', parentLoaded?.progress);

  // Modificar progreso del Hijo 1
  console.log('Incrementando progreso de Hijo 1 a 60%...');
  await goalService.updateGoal(child1.goalId, { progress: 60 });
  
  parentLoaded = await goalService.getGoal(goalParent.goalId);
  console.log('Nuevo progreso del Padre (debe ser 30%):', parentLoaded?.progress);
  if (parentLoaded?.progress === 30) {
    console.log('✅ Progreso de Padre calculado correctamente (promedio 60% y 0% = 30%).');
  } else {
    throw new Error('❌ Falló el cálculo automático del progreso del Padre.');
  }

  // 4. Completar objetivos y desbloqueo en cascada
  console.log('\n--- Test 3: Desbloqueo en Cascada ---');
  // Iniciar la meta base
  await goalService.updateGoal(goalBase.goalId, { status: GoalState.Active });
  
  // Completar la meta base
  console.log('Completando objetivo Base "Configurar Base de Datos"...');
  await goalService.updateGoal(goalBase.goalId, { progress: 100 });

  const depLoaded = await goalService.getGoal(goalDependent.goalId);
  console.log('Estado de meta dependiente después de completar la base (debe ser Active):', depLoaded?.status);
  if (depLoaded?.status === GoalState.Active) {
    console.log('✅ Desbloqueo en cascada exitoso.');
  } else {
    throw new Error('❌ Falló el desbloqueo de la meta dependiente.');
  }

  // Desuscribir
  unsubscribes.forEach(unsub => unsub());

  // 5. Verificar eventos capturados
  console.log('\n--- Test 4: Eventos Emitidos ---');
  console.log('Eventos capturados:', eventsCaptured);
  if (
    eventsCaptured.includes('goal:created') &&
    eventsCaptured.includes('goal:blocked') &&
    eventsCaptured.includes('goal:progress-changed') &&
    eventsCaptured.includes('goal:completed')
  ) {
    console.log('✅ Todos los eventos de ciclo de vida de metas fueron capturados en el EventBus.');
  } else {
    throw new Error('❌ Faltan eventos requeridos en el bus.');
  }

  // Limpiar workspace temporal
  await workspaceService.deleteWorkspace(ws.workspaceId);

  console.log('\n🎉 TODOS LOS TESTS DE GOAL ENGINE PASARON CON ÉXITO.');
}

runGoalTests().catch(console.error);
