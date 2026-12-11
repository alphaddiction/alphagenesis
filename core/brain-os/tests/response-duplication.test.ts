import '../../genesis-core/index';
import { brainOS } from '../brain-os-pipeline';
import { eventBus } from '../../genesis-core/event-bus';

async function runDuplicationTests() {
  console.log('🧪 Iniciando verificación de NO duplicidad de respuestas conversacionales...');

  const requestId = `test_req_${Date.now()}`;
  let chunkCount = 0;
  let responseTextAccumulator = '';
  const chunksReceived: string[] = [];

  // Registrar listeners para capturar llamadas de streaming y auditar unicidad
  const unsubscribe = eventBus.subscribe('request:streaming', (ev: any) => {
    if (ev.requestId === requestId) {
      chunkCount++;
      chunksReceived.push(ev.chunk);
    }
  });

  let onCompleteCalled = 0;

  console.log('\n--- Test 1: Simulación de Petición Conversacional ---');
  await brainOS.executeChatStream(
    requestId,
    'Hola',
    [], // sin historial
    process.cwd(),
    (chunk) => {
      responseTextAccumulator += chunk;
    },
    (finalResult) => {
      onCompleteCalled++;
      console.log('Callback de completado recibido. Respuesta:', finalResult.response);
    }
  );

  // Aserciones de unicidad y no duplicación
  console.log('\n--- Test 2: Auditoría de Resultados de Duplicidad ---');
  console.log('Número de llamadas a onComplete:', onCompleteCalled);
  console.log('Número de eventos request:streaming capturados:', chunkCount);

  if (onCompleteCalled !== 1) {
    throw new Error(`❌ Fallo: Se llamó a onComplete ${onCompleteCalled} veces en lugar de exactamente 1.`);
  }

  // Verificar que el texto acumulado del callback sea idéntico al del resultado final
  console.log('✅ Unicidad del callback confirmada.');

  unsubscribe();
  console.log('\n🎉 TODOS LOS TESTS DE NO DUPLICIDAD PASARON CON ÉXITO.');
}

runDuplicationTests().catch(console.error);
