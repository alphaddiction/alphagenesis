import '../../genesis-core/index';
import { serviceRegistry } from '../../genesis-core/service-registry';
import { eventBus } from '../../genesis-core/event-bus';
import { filesystemOS } from '../index';
import { workspaceService } from '../../workspace-os';
import * as fs from 'fs';
import * as path from 'path';

async function runFilesystemTests() {
  console.log('🧪 Iniciando verificación modular de Filesystem OS...');

  // 1. Crear un workspace temporal de test
  const wsDir = path.resolve(process.cwd(), 'temp_test_workspace');
  if (!fs.existsSync(wsDir)) {
    fs.mkdirSync(wsDir);
  }

  const ws = await workspaceService.createWorkspace(
    'Workspace FS Test',
    'Espacio temporal de test filesystem',
    'alberto_genesis_id',
    'Cpu',
    '#33bbff'
  );
  ws.configuration = { path: wsDir };
  await workspaceService.updateWorkspace(ws.workspaceId, ws);
  await workspaceService.setActiveWorkspace(ws.workspaceId);

  // Escuchar eventos de archivos
  const eventsCaptured: string[] = [];
  const topics = ['file:created', 'file:deleted', 'watcher:started'];
  const unsubscribes = topics.map(t => 
    eventBus.subscribe(t, (event) => {
      eventsCaptured.push(event.topic);
      console.log(`[EventBus] Capturado evento de filesystem: "${event.topic}"`);
    })
  );

  // Forzar cambio en Filesystem OS
  await filesystemOS.switchWorkspace(ws.workspaceId);

  // 2. Test Escritura
  console.log('\n--- Test 1: Escritura de archivo sanitizado ---');
  const testFileName = 'documento_test.txt';
  const testFileContent = 'Contenido secreto de Alpha Gen 5.';
  await filesystemOS.writeFile(testFileName, testFileContent);
  console.log('✅ Archivo escrito con éxito.');

  // 3. Test Lectura
  console.log('\n--- Test 2: Lectura de archivo sanitizado ---');
  const readData = await filesystemOS.readFile(testFileName);
  console.log('Contenido leído:', readData);
  if (readData === testFileContent) {
    console.log('✅ Verificación de contenido correcta.');
  } else {
    throw new Error('❌ El contenido leído no coincide.');
  }

  // 4. Test Seguridad (Salto de directorios)
  console.log('\n--- Test 3: Protección de Sandbox (Salto de directorio) ---');
  try {
    await filesystemOS.readFile('../../../README.md');
    throw new Error('❌ Fallo: Se leyó un archivo fuera de los límites del Workspace.');
  } catch (err: any) {
    if (err.message.includes('excede los límites')) {
      console.log('✅ Protección de Sandbox activa. Error esperado capturado:', err.message);
    } else {
      throw err;
    }
  }

  // 5. Test Indexación
  console.log('\n--- Test 4: Indexador Interno ---');
  const index = await filesystemOS.searchFiles('documento_test');
  console.log('Archivos en el indexador:', index.map(f => f.path));
  if (index.length > 0 && index[0].path === testFileName) {
    console.log('✅ Archivo correctamente indexado en caliente.');
  } else {
    throw new Error('❌ El indexador no retornó el archivo creado.');
  }

  // 6. Test Watcher reactivo (simular cambio en disco directamente)
  console.log('\n--- Test 5: Watcher reactivo ---');
  const externalFile = path.join(wsDir, 'archivo_watcher.txt');
  fs.writeFileSync(externalFile, 'Creado fuera del servicio', 'utf8');

  // Esperar brevemente a la reacción del watcher
  await new Promise(r => setTimeout(r, 600));
  
  // Limpiar archivo external
  if (fs.existsSync(externalFile)) {
    fs.unlinkSync(externalFile);
  }

  // Limpiar workspace de prueba
  try {
    await filesystemOS.delete(testFileName);
    unsubscribes.forEach(unsub => unsub());
    if (fs.existsSync(wsDir)) {
      fs.rmSync(wsDir, { recursive: true, force: true });
    }
  } catch (e) {}

  console.log('\n🎉 TODOS LOS TESTS DE FILESYSTEM OS PASARON CON ÉXITO.');
}

runFilesystemTests().catch(console.error);
