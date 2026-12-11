import '../../genesis-core/index';
import { identityService, sessionManager } from '../index';
import { eventBus } from '../../genesis-core/event-bus';
import { healthMonitor } from '../../genesis-core/health-monitor';

async function runTests() {
  console.log('🧪 Iniciando verificación modular de Identity OS y Session Manager...');

  // Suscribirse a eventos
  const events: string[] = [];
  eventBus.subscribe<any>('identity:user-created', (ev) => { events.push(`user_created:${ev.payload.userId}`); });
  eventBus.subscribe<any>('identity:session-created', (ev) => { events.push(`session_created:${ev.payload.sessionId}`); });
  eventBus.subscribe<any>('identity:session-restored', (ev) => { events.push(`session_restored:${ev.payload.sessionId}`); });
  eventBus.subscribe<any>('identity:session-expired', (ev) => { events.push(`session_expired:${ev.payload.sessionId}`); });
  eventBus.subscribe<any>('identity:session-closed', (ev) => { events.push(`session_closed:${ev.payload.sessionId}`); });
  eventBus.subscribe<any>('identity:device-registered', (ev) => { events.push(`device_reg:${ev.payload.deviceId}`); });

  const userId = 'alberto_genesis_id';
  const username = 'Alberto';
  const deviceId = 'pc_desktop_alberto';

  // 1. PERFIL DE USUARIO
  console.log('\n--- Test 1: Perfil de Usuario ---');
  const user = await identityService.createUser(username, userId, { theme: 'dark' });
  console.log('Usuario creado:', user.userId, '-', user.username);
  if (user && user.preferences.theme === 'dark') {
    console.log('✅ Creación de usuario unificado exitosa.');
  } else {
    throw new Error('❌ Falló la creación de usuario.');
  }

  // Actualizar preferencias
  const updatedUser = await identityService.updateUser(userId, {
    preferences: { theme: 'glassmorphic', language: 'es' }
  });
  console.log('Usuario actualizado. Tema:', updatedUser?.preferences.theme);
  if (updatedUser && updatedUser.preferences.theme === 'glassmorphic') {
    console.log('✅ Modificación de perfil exitosa.');
  } else {
    throw new Error('❌ Falló la actualización de perfil.');
  }

  // 2. DISPOSITIVOS
  console.log('\n--- Test 2: Control de Dispositivos Connectados ---');
  const device = await identityService.registerDevice({
    deviceId,
    deviceName: 'Alberto Windows Desktop PC',
    platform: 'windows',
    version: '1.0.0'
  });
  console.log('Dispositivo registrado:', device.deviceId, '(Trusted:', device.trusted, ')');
  if (device && device.trusted) {
    console.log('✅ Registro y confianza de dispositivo exitoso.');
  } else {
    throw new Error('❌ Falló el registro de dispositivo.');
  }

  // Listar dispositivos
  const list = await identityService.getDevices();
  console.log('Lista de dispositivos conectados:', list.map(d => d.deviceName));
  if (list.length === 1 && list[0].deviceId === deviceId) {
    console.log('✅ Listado y consulta de dispositivos correctos.');
  } else {
    throw new Error('❌ Listado de dispositivos inconsistente.');
  }

  // 3. SESIONES Y TTL
  console.log('\n--- Test 3: Creación y Restauración de Sesiones con TTL ---');

  // Sesión normal con TTL largo
  const session = await sessionManager.createSession(userId, deviceId, 'Desktop');
  console.log('Sesión activa creada:', session.sessionId, '(Expira en:', session.expiresAt, ')');

  // Verificar sesión
  const isValid = await sessionManager.verifySession(session.sessionId);
  console.log('¿Sesión válida?:', isValid);
  if (isValid) {
    console.log('✅ Sesión verificada con éxito.');
  } else {
    throw new Error('❌ Falló la validación de sesión.');
  }

  // Restaurar sesión transparente
  const restored = await sessionManager.restoreSession(session.sessionId);
  console.log('Sesión restaurada:', restored?.sessionId);
  if (restored && restored.status === 'Active') {
    console.log('✅ Restauración de sesión transparente sin login repetitivo exitosa.');
  } else {
    throw new Error('❌ Falló la restauración de sesión.');
  }

  // Sesión corta para probar expiración
  const shortSession = await sessionManager.createSession(userId, deviceId, 'Desktop', 100); // 100ms
  console.log('Sesión corta creada:', shortSession.sessionId);

  // Esperar 150ms a que expire
  await new Promise(resolve => setTimeout(resolve, 150));
  const restoredExpired = await sessionManager.restoreSession(shortSession.sessionId);
  console.log('Restaurar sesión corta (Debe ser null por expiración):', restoredExpired);
  if (restoredExpired === null) {
    console.log('✅ Expiración y revocación automática de sesión exitosa.');
  } else {
    throw new Error('❌ Falló el control de expiración de sesión.');
  }

  // 4. CIERRE VOLUNTARIO
  console.log('\n--- Test 4: Cierre de Sesión ---');
  const closed = await sessionManager.closeSession(session.sessionId);
  console.log('Sesión cerrada voluntariamente:', closed);
  const isValidClosed = await sessionManager.verifySession(session.sessionId);
  console.log('¿Sesión cerrada sigue siendo válida?:', isValidClosed);
  if (closed && !isValidClosed) {
    console.log('✅ Cierre voluntario de sesión exitoso.');
  } else {
    throw new Error('❌ Falló el cierre voluntario de sesión.');
  }

  // 5. EVENTOS E INTEGRACIÓN
  console.log('\n--- Test 5: Eventos e Integración con Core ---');
  console.log('Eventos capturados:', events);
  
  const hasUser = events.some(e => e.startsWith('user_created:'));
  const hasSess = events.some(e => e.startsWith('session_created:'));
  const hasRest = events.some(e => e.startsWith('session_restored:'));
  const hasExp = events.some(e => e.startsWith('session_expired:'));
  const hasClose = events.some(e => e.startsWith('session_closed:'));
  const hasDev = events.some(e => e.startsWith('device_reg:'));

  if (hasUser && hasSess && hasRest && hasExp && hasClose && hasDev) {
    console.log('✅ Eventos auditados en EventBus exitosamente.');
  } else {
    throw new Error('❌ Faltaron transacciones de eventos del ciclo de vida.');
  }

  const allHealth = healthMonitor.getAllModulesHealth();
  const identityOSHealth = allHealth.find(m => m.moduleId === 'IdentityOS');
  console.log('Registro en HealthMonitor para IdentityOS:', identityOSHealth);
  if (identityOSHealth && identityOSHealth.lastResponseTimeMs !== undefined) {
    console.log('✅ Latencias correctamente persistidas en Health Monitor.');
  } else {
    throw new Error('❌ Falló la integración en Health Monitor.');
  }

  console.log('\n🎉 TODOS LOS TESTS MODULARES PASARON CON ÉXITO.');
}

runTests().catch(console.error);
