import '../../genesis-core/index';
import { actionOS, actionRegistry, ActionState } from '../index';
import { eventBus } from '../../genesis-core/event-bus';

async function runTests() {
  console.log('🧪 Iniciando verificación del módulo Action OS...');

  const events: string[] = [];
  eventBus.subscribe<any>('action:registered', (ev) => { events.push(`registered:${ev.payload.actionId}`); });
  eventBus.subscribe<any>('action:started', (ev) => { events.push(`started:${ev.payload.actionId}`); });
  eventBus.subscribe<any>('action:completed', (ev) => { events.push(`completed:${ev.payload.actionId}`); });
  eventBus.subscribe<any>('action:failed', (ev) => { events.push(`failed:${ev.payload.actionId}`); });
  eventBus.subscribe<any>('action:cancelled', (ev) => { events.push(`cancelled:${ev.payload.actionId}`); });

  // 1. Registro de ejecutores y resolución
  console.log('\n--- Test 1: Registry y Resolución de Ejecutores ---');
  const executors = actionRegistry.listExecutors();
  console.log('Ejecutores registrados:', executors);
  if (executors.includes('filesystem') && executors.includes('shell') && executors.includes('browser')) {
    console.log('✅ Ejecutores modulares registrados correctamente.');
  } else {
    throw new Error('❌ Ejecutores incompletos en el registro.');
  }

  // 2. Registro y ejecución de una acción nativa
  console.log('\n--- Test 2: Registro y Ejecución de Acción ---');
  const action = await actionOS.registerAction({
    workspaceId: 'test_ws',
    executorId: 'clipboard',
    name: 'Copiar portapapeles test',
    description: 'Acción para probar el pipeline de Action OS.',
    parameters: { operation: 'copy', text: 'Prueba unitaria Action OS' },
    metadata: {}
  });

  console.log(`Acción registrada con ID: ${action.actionId}, Estado: ${action.status}`);
  if (action.status === ActionState.Pending) {
    console.log('✅ Estado inicial en Pending confirmado.');
  } else {
    throw new Error('❌ El estado inicial debería ser Pending.');
  }

  const result = await actionOS.executeAction(action.actionId);
  console.log(`Resultado de ejecución: success=${result.success}, status=${result.status}, output=`, result.output);
  if (result.success && result.status === ActionState.Completed && result.output?.textCopied === 'Prueba unitaria Action OS') {
    console.log('✅ Pipeline completado con éxito, outputs válidos.');
  } else {
    throw new Error('❌ La ejecución del pipeline de la acción falló.');
  }

  // 3. Cancelación de acción asíncrona
  console.log('\n--- Test 3: Cancelación de Acción ---');
  const actionToCancel = await actionOS.registerAction({
    workspaceId: 'test_ws',
    executorId: 'shell',
    name: 'Comando lento test',
    description: 'Comando lento que será cancelado.',
    parameters: { command: 'ping -t 127.0.0.1' },
    metadata: {}
  });

  const cancelSuccess = await actionOS.cancelAction(actionToCancel.actionId);
  console.log(`Cancelación ejecutada: ${cancelSuccess}`);
  if (cancelSuccess) {
    const cancelledAction = await actionOS.getAction(actionToCancel.actionId);
    if (cancelledAction?.status === ActionState.Cancelled) {
      console.log('✅ Acción abortada y estado en Cancelled correctamente.');
    } else {
      throw new Error('❌ El estado de la acción debería ser Cancelled.');
    }
  } else {
    throw new Error('❌ Falló la invocación a la cancelación.');
  }

  // 4. Verificación de Eventos publicados
  console.log('\n--- Test 4: Verificación de Bus de Eventos ---');
  console.log('Eventos capturados durante los tests:', events);
  if (events.some(e => e.startsWith('registered:')) && events.some(e => e.startsWith('started:')) && events.some(e => e.startsWith('completed:'))) {
    console.log('✅ Emisión y suscripción al bus de eventos integrada.');
  } else {
    throw new Error('❌ No se publicaron los eventos del ciclo de vida de la acción.');
  }

  console.log('\n🎉 TODOS LOS TESTS DE ACTION OS PASARON CON ÉXITO.');
}

runTests().catch(console.error);
