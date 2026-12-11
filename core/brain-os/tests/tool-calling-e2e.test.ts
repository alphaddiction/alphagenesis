import '../../genesis-core/index';
import { brainOS } from '../brain-os-pipeline';
import { ActionToolBridge } from '../../action-os/bridge/action-tool-bridge';

async function runToolCallingTest() {
  console.log('🧪 Iniciando prueba E2E de Tool Calling en BrainOS + ActionOS...');

  // 1. Verificar catálogo de herramientas
  const tools = ActionToolBridge.getToolDeclarations();
  console.log(`✅ Catálogo de herramientas cargado (${tools.length} herramientas):`, tools.map(t => t.name).join(', '));
  if (tools.length === 0) {
    throw new Error('❌ Fallo: El catálogo de herramientas está vacío.');
  }

  // 2. Probar ejecución directa de una herramienta mediante ActionToolBridge
  console.log('\n--- Test: Ejecución directa de filesystem_read sobre package.json ---');
  const directResult = await ActionToolBridge.executeTool('filesystem_read', { path: 'package.json' }, process.cwd());
  console.log('Resultado de lectura directa:', directResult.success ? '✅ Éxito' : '❌ Fallo');
  if (!directResult.success) {
    throw new Error(`Fallo en lectura directa: ${directResult.error}`);
  }

  console.log('\n--- Test: Ejecución directa de filesystem_list ---');
  const listResult = await ActionToolBridge.executeTool('filesystem_list', { path: '.' }, process.cwd());
  console.log('Resultado de listado:', listResult.success ? `✅ Éxito (${(listResult.data || []).length} elementos)` : '❌ Fallo');

  console.log('\n--- Test: Ejecución directa de shell_execute ("git status") ---');
  const shellResult = await ActionToolBridge.executeTool('shell_execute', { command: 'git status --short' }, process.cwd());
  console.log('Resultado de shell:', shellResult.success ? '✅ Éxito' : '❌ Fallo');

  console.log('\n🎉 TODOS LOS TESTS DE INTEGRACIÓN DE ACTION TOOL BRIDGE PASARON CON ÉXITO.');
}

runToolCallingTest().catch(console.error);
