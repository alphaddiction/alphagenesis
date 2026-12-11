import '../../../genesis-core/index';
import { providerHealthService } from '../services/health-service';
import { intelligenceOrchestrator } from '../../../genesis-core/intelligence-orchestrator';
import { ModelHealthStatus } from '../contracts/types';
import { healthRepository } from '../repositories/health-repository';

async function runTests() {
  console.log('🧪 Iniciando verificación de Provider Health Manager & Model Failover...');

  // Resetear cooldowns iniciales para consistencia
  await providerHealthService.resetCooldowns();

  // 1. Selección inicial (debe ser el modelo de mayor prioridad: gemini-2.5-flash)
  console.log('\n--- Test 1: Selección de Modelo Prioritario Inicial ---');
  const selection1 = intelligenceOrchestrator.selectModel('Conversación', 'Baja');
  console.log('Modelo seleccionado prioritario:', selection1.model);
  if (selection1.model === 'gemini-2.5-flash') {
    console.log('✅ Primer modelo prioritario resuelto con éxito.');
  } else {
    throw new Error(`❌ El modelo prioritario debería ser gemini-2.5-flash pero fue ${selection1.model}`);
  }

  // 2. Simulación de fallo de cuota (429 / RATE_LIMIT)
  console.log('\n--- Test 2: Fallo de Cuota 429 y Bloqueo por Cooldown ---');
  await providerHealthService.updateFailure('gemini', 'gemini-2.5-flash', 'Error de Cuota: Límite de peticiones por minuto excedido (429)');
  
  const status1 = await providerHealthService.getModelHealth('gemini', 'gemini-2.5-flash');
  console.log('Estado de salud de gemini-2.5-flash:', status1?.status, 'Cooldown hasta:', status1?.cooldownUntil);
  if (status1?.status === ModelHealthStatus.RATE_LIMITED && status1.cooldownUntil) {
    console.log('✅ Modelo marcado correctamente como RATE_LIMITED con cooldown.');
  } else {
    throw new Error('❌ Falló el marcado de salud de cuotas en el modelo.');
  }

  // 3. Failover: Selección sucesiva después del bloqueo (debe saltar al segundo modelo: gemini-1.5-flash)
  console.log('\n--- Test 3: Failover Automático al Segundo Modelo Prioritario ---');
  const selection2 = intelligenceOrchestrator.selectModel('Conversación', 'Baja');
  console.log('Siguiente modelo seleccionado tras failover:', selection2.model);
  if (selection2.model === 'gemini-1.5-flash') {
    console.log('✅ Desvío automático y transparente al segundo modelo en prioridad.');
  } else {
    throw new Error(`❌ El modelo resuelto tras failover debería ser gemini-1.5-flash pero fue ${selection2.model}`);
  }

  // 4. Simulación de fallo de Timeout en el segundo modelo
  console.log('\n--- Test 4: Fallo de Timeout en el Segundo Modelo ---');
  await providerHealthService.updateFailure('gemini', 'gemini-1.5-flash', 'Error de Timeout: La conexión con Google AI Studio superó el tiempo límite.');
  
  const status2 = await providerHealthService.getModelHealth('gemini', 'gemini-1.5-flash');
  console.log('Estado de salud de gemini-1.5-flash:', status2?.status, 'Cooldown hasta:', status2?.cooldownUntil);
  if (status2?.status === ModelHealthStatus.TEMPORARILY_UNAVAILABLE) {
    console.log('✅ Modelo marcado correctamente como TEMPORARILY_UNAVAILABLE.');
  } else {
    throw new Error('❌ Falló el marcado de salud de timeout en el modelo.');
  }

  // Siguiente selección debe saltar al tercer modelo (gemini-2.0-flash-exp)
  const selection3 = intelligenceOrchestrator.selectModel('Conversación', 'Baja');
  console.log('Tercer modelo seleccionado tras doble failover:', selection3.model);
  if (selection3.model === 'gemini-2.0-flash-exp') {
    console.log('✅ Doble failover exitoso al tercer modelo.');
  } else {
    throw new Error(`❌ Debería ser gemini-2.0-flash-exp pero fue ${selection3.model}`);
  }

  // 5. Persistencia y Carga de Estado
  console.log('\n--- Test 5: Persistencia del Estado de Salud ---');
  const fileHealths = await healthRepository.readHealths();
  const fileFlash = fileHealths.find(h => h.model === 'gemini-2.5-flash');
  console.log('Estado de salud en base de datos:', fileFlash?.status);
  if (fileFlash?.status === ModelHealthStatus.RATE_LIMITED) {
    console.log('✅ Persistencia de estado en disco exitosa.');
  } else {
    throw new Error('❌ El estado persistido no coincide con la salud activa.');
  }

  // 6. Resetear y Recuperación
  console.log('\n--- Test 6: Recuperación y Limpieza de Cooldowns ---');
  await providerHealthService.resetCooldowns();
  const selection4 = intelligenceOrchestrator.selectModel('Conversación', 'Baja');
  console.log('Modelo seleccionado tras resetear cooldowns:', selection4.model);
  if (selection4.model === 'gemini-2.5-flash') {
    console.log('✅ Recuperación exitosa del modelo prioritario tras reset.');
  } else {
    throw new Error(`❌ Debería volver a ser gemini-2.5-flash pero fue ${selection4.model}`);
  }

  console.log('\n🎉 TODOS LOS TESTS DE PROVIDER HEALTH & FAILOVER PASARON CON ÉXITO.');
}

runTests().catch(console.error);
