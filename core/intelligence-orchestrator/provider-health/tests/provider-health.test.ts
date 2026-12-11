import assert from 'assert';
import '../../../genesis-core/index';
import { serviceRegistry } from '../../../genesis-core/service-registry';
import { providerHealthService } from '../services/health-service';
import { intelligenceOrchestrator } from '../../../genesis-core/intelligence-orchestrator';
import { brainOS } from '../../../brain-os/brain-os-pipeline';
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
  assert.strictEqual(selection1.model, 'gemini-2.5-flash');

  // 2. Simulación de fallo de cuota (429 / RATE_LIMIT)
  console.log('\n--- Test 2: Fallo de Cuota 429 y Bloqueo por Cooldown ---');
  await providerHealthService.updateFailure(
    'gemini',
    'gemini-2.5-flash',
    'Error de Cuota: Límite de peticiones por minuto excedido (429)'
  );

  const status1 = await providerHealthService.getModelHealth('gemini', 'gemini-2.5-flash');
  assert.strictEqual(status1?.status, ModelHealthStatus.RATE_LIMITED);
  assert.ok(status1?.cooldownUntil);

  // 3. Failover: Selección sucesiva después del bloqueo (debe saltar al segundo modelo: gemini-2.0-flash)
  console.log('\n--- Test 3: Failover Automático al Segundo Modelo Prioritario ---');
  const selection2 = intelligenceOrchestrator.selectModel('Conversación', 'Baja');
  console.log('Siguiente modelo seleccionado tras failover:', selection2.model);
  assert.strictEqual(selection2.model, 'gemini-2.0-flash');

  // 4. Simulación de fallo 503 / Timeout en el segundo modelo -> salto a gemini-2.5-flash-lite
  console.log('\n--- Test 4: Fallo 503 en el Segundo Modelo y Doble Failover ---');
  await providerHealthService.updateFailure(
    'gemini',
    'gemini-2.0-flash',
    'Error del Proveedor: Google AI Studio no está disponible temporalmente (503).'
  );

  const status2 = await providerHealthService.getModelHealth('gemini', 'gemini-2.0-flash');
  assert.strictEqual(status2?.status, ModelHealthStatus.TEMPORARILY_UNAVAILABLE);

  const selection3 = intelligenceOrchestrator.selectModel('Conversación', 'Baja');
  console.log('Tercer modelo seleccionado tras 503:', selection3.model);
  assert.strictEqual(selection3.model, 'gemini-2.5-flash-lite');

  // 5. Persistencia y Carga de Estado
  console.log('\n--- Test 5: Persistencia del Estado de Salud ---');
  const fileHealths = await healthRepository.readHealths();
  const fileFlash = fileHealths.find((h) => h.model === 'gemini-2.5-flash');
  assert.strictEqual(fileFlash?.status, ModelHealthStatus.RATE_LIMITED);

  // 6. Resetear y Recuperación
  console.log('\n--- Test 6: Recuperación y Limpieza de Cooldowns ---');
  await providerHealthService.resetCooldowns();
  const selection4 = intelligenceOrchestrator.selectModel('Conversación', 'Baja');
  assert.strictEqual(selection4.model, 'gemini-2.5-flash');

  // 7. Regresión BrainOS Failover 503: debe pasar options.model y cambiar realmente a gemini-2.0-flash
  console.log('\n--- Test 7: Failover real en BrainOS ante HTTP 503 ---');
  const originalGoogleProvider = serviceRegistry.has('ai:provider:google')
    ? serviceRegistry.get<any>('ai:provider:google')
    : null;
  const modelsTried: string[] = [];

  try {
    serviceRegistry.register('ai:provider:google', {
      generateStream: async (
        _msgs: unknown[],
        opts: { model?: string },
        onChunk: (chunk: string) => void
      ) => {
        const m = String(opts?.model || '');
        modelsTried.push(m);
        if (m === 'gemini-2.5-flash') {
          throw new Error('Error del Proveedor: Google AI Studio no está disponible temporalmente (503).');
        }
        const okText = `Reunión apuntada usando fallback ${m}`;
        onChunk(okText);
        return {
          response: okText,
          model: m,
          provider: 'google',
          latencyMs: 50
        };
      }
    });

    let completedRes: any = null;
    await brainOS.executeChatStream(
      'req_failover_503',
      'Apúntame reunión mañana a las 17',
      [],
      process.cwd(),
      () => {},
      (res) => {
        completedRes = res;
      }
    );

    assert.deepStrictEqual(modelsTried, ['gemini-2.5-flash', 'gemini-2.0-flash']);
    assert.strictEqual(completedRes?.success, true);
    assert.strictEqual(completedRes?.model, 'gemini-2.0-flash');
  } finally {
    if (originalGoogleProvider) {
      serviceRegistry.register('ai:provider:google', originalGoogleProvider);
    }
    await providerHealthService.resetCooldowns();
  }

  console.log('\n🎉 TODOS LOS TESTS DE PROVIDER HEALTH & FAILOVER PASARON CON ÉXITO.');
}

runTests().catch((err) => {
  console.error('❌ FALLO EN PROVIDER HEALTH TEST:', err);
  process.exit(1);
});
