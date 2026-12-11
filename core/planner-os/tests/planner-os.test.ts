import '../../genesis-core/index';
import { plannerService, PlanStatus } from '../index';
import { goalService } from '../../goal-engine';
import { workspaceService } from '../../workspace-os';
import { eventBus } from '../../genesis-core/event-bus';

async function runPlannerTests() {
  console.log('🧪 Iniciando verificación modular de Planner OS...');

  // 1. Crear workspace y objetivo de test
  const ws = await workspaceService.createWorkspace(
    'Workspace Planner Test',
    'Espacio temporal de test para Planner OS',
    'alberto_genesis_id',
    'Cpu',
    '#33ffbb'
  );
  await workspaceService.setActiveWorkspace(ws.workspaceId);

  const goal = await goalService.createGoal(
    'Construir UI del Planificador',
    'Generar los componentes interactivos de Next.js',
    'alberto_genesis_id',
    7
  );

  // Escuchar eventos
  const eventsCaptured: string[] = [];
  const topics = [
    'plan:created',
    'plan:updated',
    'plan:completed',
    'step:created',
    'step:completed',
    'plan:recalculated'
  ];
  const unsubscribes = topics.map(t => 
    eventBus.subscribe(t, (event) => {
      eventsCaptured.push(event.topic);
      console.log(`[EventBus] Capturado evento de Planner OS: "${event.topic}"`);
    })
  );

  // 2. Crear plan
  console.log('\n--- Test 1: Creación del Plan y Secuenciación ---');
  const plan = await plannerService.createPlan(
    goal.goalId,
    `Plan de UI para: ${goal.title}`,
    goal.description,
    goal.priority
  );

  console.log('Plan creado:', plan.title, 'Estado:', plan.status);
  console.log('Número de pasos secuenciados:', plan.steps.length);
  if (plan.steps.length === 3 && plan.steps[0].status === PlanStatus.Ready) {
    console.log('✅ Desglose lineal de 3 pasos e inicialización correcta (Paso 1 listo).');
  } else {
    throw new Error('❌ Secuenciación lineal fallida.');
  }

  // 3. Completar pasos y desbloqueo secuencial de dependientes
  console.log('\n--- Test 2: Flujo de Pasos y Desbloqueo Secuencial ---');
  const step1 = plan.steps[0];
  const step2 = plan.steps[1];
  console.log('Estado inicial de Paso 2 (debe ser Draft):', step2.status);
  
  console.log('Marcando Paso 1 como COMPLETADO...');
  const planUpdated = await plannerService.updateStepStatus(plan.planId, step1.stepId, PlanStatus.Completed);
  
  const step2Updated = planUpdated.steps.find(s => s.stepId === step2.stepId);
  console.log('Nuevo estado de Paso 2 (debe ser Ready):', step2Updated?.status);
  if (step2Updated?.status === PlanStatus.Ready) {
    console.log('✅ Paso 2 desbloqueado secuencialmente.');
  } else {
    throw new Error('❌ Falló el desbloqueo secuencial del paso dependiente.');
  }

  // 4. Finalizar todo el plan y propagar a Goal Engine
  console.log('\n--- Test 3: Finalización del Plan y Propagación a Goal ---');
  await plannerService.updateStepStatus(plan.planId, step2.stepId, PlanStatus.Completed);
  
  const step3 = plan.steps[2];
  console.log('Completando último paso:', step3.title);
  const planFinal = await plannerService.updateStepStatus(plan.planId, step3.stepId, PlanStatus.Completed);

  console.log('Estado del Plan al terminar todos los pasos:', planFinal.status);
  if (planFinal.status === PlanStatus.Completed) {
    console.log('✅ Plan marcado como COMPLETADO.');
  } else {
    throw new Error('❌ El plan no se marcó como completado.');
  }

  // Verificar que el goal haya sido completado por la propagación de eventos
  const goalLoaded = await goalService.getGoal(goal.goalId);
  console.log('Progreso de la meta asociada tras completar el plan:', goalLoaded?.progress);
  if (goalLoaded?.progress === 100) {
    console.log('✅ Propagación exitosa a Goal Engine.');
  } else {
    throw new Error('❌ No se propagó la finalización del plan al objetivo.');
  }

  // 5. Verificar eventos capturados
  console.log('\n--- Test 4: Captura de Eventos ---');
  console.log('Eventos capturados:', eventsCaptured);
  if (
    eventsCaptured.includes('plan:created') &&
    eventsCaptured.includes('step:created') &&
    eventsCaptured.includes('step:completed') &&
    eventsCaptured.includes('plan:completed')
  ) {
    console.log('✅ Eventos del ciclo de vida de la planificación propagados.');
  } else {
    throw new Error('❌ Faltan eventos requeridos en el bus.');
  }

  // Limpiar
  unsubscribes.forEach(unsub => unsub());
  await workspaceService.deleteWorkspace(ws.workspaceId);

  console.log('\n🎉 TODOS LOS TESTS DE PLANNER OS PASARON CON ÉXITO.');
}

runPlannerTests().catch(console.error);
