import '../../genesis-core/index';
import { personaService } from '../index';
import { brainOS } from '../../brain-os/brain-os-pipeline';
import { workspaceService } from '../../workspace-os';
import { eventBus } from '../../genesis-core/event-bus';

async function runPersonaTests() {
  console.log('🧪 Iniciando verificación modular de Persona Engine...');

  // Escuchar eventos
  const eventsCaptured: string[] = [];
  const unsubscribe = eventBus.subscribe('persona:composed', (event) => {
    eventsCaptured.push(event.topic);
    console.log('[EventBus] Capturado evento de Persona Engine: "persona:composed"');
  });

  // 1. Validar carga del perfil activo
  console.log('\n--- Test 1: Carga de Perfil Activo ---');
  const profile = await personaService.getActiveProfile();
  console.log('Perfil cargado:', profile.name, 'Versión:', profile.version);
  if (profile.name === 'Alpha') {
    console.log('✅ Perfil por defecto resuelto como "Alpha" correctamente.');
  } else {
    throw new Error('❌ Fallo: Perfil activo incorrecto.');
  }

  // 2. Composición del system prompt
  console.log('\n--- Test 2: Composición del Contexto de Identidad ---');
  const ws = await workspaceService.createWorkspace(
    'Workspace Persona Test',
    'Espacio temporal de test para Persona Engine',
    'alberto_genesis_id',
    'Cpu',
    '#ff33aa'
  );
  await workspaceService.setActiveWorkspace(ws.workspaceId);

  const testMemoryContext = 'Alberto solicitó anteriormente revisar los lints.';
  const systemInstructions = await personaService.composeSystemInstructions(testMemoryContext);
  console.log('Directiva de Sistema Compuesta:\n', systemInstructions.slice(0, 320) + '...\n');

  // Aserciones sobre las directivas de identidad herméticas
  if (!systemInstructions.includes('Alpha')) {
    throw new Error('❌ Fallo: La identidad del asistente "Alpha" no fue inyectada en el prompt.');
  }
  if (!systemInstructions.includes('Alberto solicitó anteriormente')) {
    throw new Error('❌ Fallo: El contexto recuperado de memoria no fue inyectado en el prompt.');
  }
  if (!systemInstructions.includes('NUNCA digas ser Gemini') && !systemInstructions.includes('Gemini')) {
    throw new Error('❌ Fallo: Las directivas de identidad herméticas no fueron inyectadas.');
  }
  console.log('✅ Aserciones de inyección de identidad y contexto correctas.');

  // 3. Verificación de eventos emitidos
  console.log('\n--- Test 3: Eventos emitidos ---');
  if (eventsCaptured.includes('persona:composed')) {
    console.log('✅ Evento persona:composed capturado con éxito.');
  } else {
    throw new Error('❌ El evento de composición no fue emitido en el EventBus.');
  }

  // Limpiar
  unsubscribe();
  await workspaceService.deleteWorkspace(ws.workspaceId);

  console.log('\n🎉 TODOS LOS TESTS DE PERSONA ENGINE PASARON CON ÉXITO.');
}

runPersonaTests().catch(console.error);
