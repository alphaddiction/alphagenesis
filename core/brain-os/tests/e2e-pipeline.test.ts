import '../../genesis-core/index';
import { brainOS } from '../index';
import { eventBus } from '../../genesis-core/event-bus';
import { memoryOS } from '../../memory-os';

async function runE2ETests() {
  console.log('🧪 Iniciando verificación del Pipeline de Inferencia E2E (Brain OS)...');

  const eventsCaptured: string[] = [];
  
  // Suscribirse a todos los eventos clave en el EventBus para auditar el recorrido completo
  const topicsToTrack = [
    'request:received',
    'request:context-loaded',
    'request:provider-selected',
    'request:provider-started',
    'request:streaming',
    'request:provider-completed',
    'request:conversation-stored',
    'request:completed'
  ];

  const unsubscribes = topicsToTrack.map(topic => 
    eventBus.subscribe(topic, (event) => {
      eventsCaptured.push(event.topic);
      console.log(`[EventBus] [Audit] Capturado evento: "${event.topic}"`);
    })
  );

  const testRequestId = `req_e2e_${Date.now()}`;
  const testWorkspace = 'C:/Users/alber/alpha-addiction';
  const testMessage = 'Responde únicamente con la palabra "OK_PIPELINE" para validar la tubería de inferencia.';
  
  let chunksReceivedCount = 0;
  let finalResultResponse = '';

  console.log('\n--- Ejecutando pipeline executeChatStream ---');
  await new Promise<void>((resolve, reject) => {
    brainOS.executeChatStream(
      testRequestId,
      testMessage,
      [],
      testWorkspace,
      (chunk) => {
        chunksReceivedCount++;
        console.log(`[Streaming Callback] Chunk recibido: "${chunk}"`);
      },
      (result) => {
        finalResultResponse = result.response;
        console.log('\n--- Inferencia E2E Completada ---');
        console.log('BrainResult recibido:', result);
        resolve();
      }
    ).catch(reject);
  });

  // Desuscribir oyentes de eventos
  unsubscribes.forEach(unsub => unsub());

  // 1. Verificación del flujo de inferencia y respuesta
  console.log('\n--- Validaciones ---');
  if (finalResultResponse.toUpperCase().includes('OK_PIPELINE')) {
    console.log('✅ Inferencia y respuesta de Gemini correctas.');
  } else {
    throw new Error(`❌ Respuesta inesperada del pipeline: "${finalResultResponse}"`);
  }

  if (chunksReceivedCount > 0) {
    console.log(`✅ Streaming funcional detectado (${chunksReceivedCount} chunks recibidos).`);
  } else {
    throw new Error('❌ No se recibieron chunks durante el streaming.');
  }

  // 2. Verificación de almacenamiento automático de conversación en Memory OS
  console.log('\n--- Test 2: Persistencia en Memory OS ---');
  const storedConversation = await memoryOS.searchMemories({
    workspaceId: testWorkspace,
    category: 'Conversation'
  });

  if (storedConversation.length > 0 && storedConversation[0].metadata?.requestId === testRequestId) {
    console.log('✅ Conversación guardada automáticamente en Memory OS con requestId correcto.');
    console.log('Detalle de memoria persistida:', JSON.stringify(storedConversation[0], null, 2));
  } else {
    throw new Error('❌ La conversación no fue persistida en Memory OS.');
  }

  // 3. Verificación de publicación de eventos del ciclo de vida en el EventBus
  console.log('\n--- Test 3: Publicación en el EventBus ---');
  console.log('Eventos capturados durante el ciclo de vida:', eventsCaptured);
  
  const missingEvents = topicsToTrack.filter(t => !eventsCaptured.includes(t));
  if (missingEvents.length === 0) {
    console.log('✅ Todos los eventos obligatorios del ciclo de vida fueron emitidos.');
  } else {
    throw new Error(`❌ Faltan los siguientes eventos requeridos: ${missingEvents.join(', ')}`);
  }

  console.log('\n🎉 TODOS LOS TESTS DE INTEGRACIÓN E2E PIPELINE PASARON CON ÉXITO.');
}

runE2ETests().catch(console.error);
