import '../../../../genesis-core/index';
import { googleAIProvider, GoogleAuthentication, GoogleModelRegistry } from '../../../index';
import { GoogleRequestMapper } from '../mapping/google-request-mapper';
import { GoogleResponseMapper } from '../mapping/google-response-mapper';
import { GoogleErrorHandler } from '../errors/google-error-handler';
import { intelligenceOrchestrator } from '../../../../genesis-core/intelligence-orchestrator';
import { serviceRegistry } from '../../../../genesis-core/service-registry';

async function runTests() {
  console.log('🧪 Iniciando verificación modular de Google AI Provider...');

  // 1. Autenticación segura
  console.log('\n--- Test 1: Autenticación Segura ---');
  const apiKey = GoogleAuthentication.getApiKey();
  console.log('API Key enmascarada detectada:', GoogleAuthentication.getMaskedKey());
  if (apiKey && apiKey.startsWith('AQ.Ab')) {
    console.log('✅ Carga exitosa de API Key provista por el usuario.');
  } else {
    throw new Error('❌ API Key de Gemini no configurada o incompleta.');
  }

  // 2. Registro de modelos y capacidades
  console.log('\n--- Test 2: Model Registry y Capacidades ---');
  const models = googleAIProvider.listModels();
  console.log('Modelos Gemini listados:', models);
  const caps = googleAIProvider.getModelCapabilities('gemini-1.5-flash');
  console.log('Capacidades de gemini-1.5-flash:', caps);
  if (caps && caps.supportsStreaming && caps.maxContextTokens > 50000) {
    console.log('✅ Listado y capacidades correctas.');
  } else {
    throw new Error('❌ Fallaron las capacidades en Model Registry.');
  }

  // 3. Request/Response Mapper
  console.log('\n--- Test 3: Request/Response Mapping ---');
  const messages = [
    { role: 'system' as const, content: 'Eres un tutor de matemáticas' },
    { role: 'user' as const, content: '¿Cuánto es 2+2?' },
    { role: 'assistant' as const, content: 'Es 4' },
    { role: 'user' as const, content: '¿Y más 3?' }
  ];
  const mapped = GoogleRequestMapper.mapRequest(messages, { temperature: 0.5 });
  console.log('Estructura de payload mapeada:', JSON.stringify(mapped, null, 2));
  
  if (mapped.contents.length === 3 && mapped.systemInstruction?.parts[0].text === 'Eres un tutor de matemáticas') {
    console.log('✅ Mapeador de peticiones exitoso.');
  } else {
    throw new Error('❌ Falló el request mapping.');
  }

  // 4. Inferencia Real contra Google AI Studio
  console.log('\n--- Test 4: Inferencia Real en Línea (Google AI Studio) ---');
  try {
    const res = await googleAIProvider.generateChatResponse([
      { role: 'user', content: 'Responde únicamente con la palabra "OK" si puedes leer esta petición.' }
    ]);
    console.log('Respuesta recibida de Gemini:', JSON.stringify(res.response));
    if (res.response.trim().toUpperCase().includes('OK')) {
      console.log('✅ Conexión e inferencia real en línea exitosa.');
    } else {
      throw new Error(`❌ Respuesta inesperada del servidor de Google: "${res.response}"`);
    }
  } catch (err: any) {
    console.error('❌ Error durante la inferencia real de Google:', err.message);
    throw err;
  }

  // 5. Gestión de errores controlada
  console.log('\n--- Test 5: Error Handler ---');
  const simulatedErr = GoogleErrorHandler.handleError({ status: 429, message: 'Resource exhausted' });
  console.log('Error traducido de cuotas:', simulatedErr.message);
  if (simulatedErr.message.includes('Límite de peticiones')) {
    console.log('✅ Traducción de errores de cuota exitosa.');
  } else {
    throw new Error('❌ Falló la traducción de errores.');
  }

  // 6. Integración y descubrimiento dinámico en IntelligenceOrchestrator
  console.log('\n--- Test 6: Integración y Descubrimiento en IntelligenceOrchestrator ---');
  const query = 'Dime el resultado de multiplicar 5 por 5. Responde brevemente.';
  
  // Registrar el adaptador mockeado de Electron como fallback (vacío en este caso)
  const dummyAdapter = async () => ({ error: 'Fallo simulado de adaptador tradicional' });

  const finalInference = await intelligenceOrchestrator.executeChatInference(query, [], dummyAdapter);
  console.log('Inferencia central resuelta por orquestador:', finalInference);
  
  if (finalInference.provider === 'gemini' && finalInference.response.includes('25')) {
    console.log('✅ Descubrimiento dinámico de GoogleAIProvider y resolución exitosa.');
  } else {
    throw new Error('❌ Falló la resolución orquestada por IntelligenceOrchestrator.');
  }

  console.log('\n🎉 TODOS LOS TESTS DEL PROVEEDOR GOOGLE PASARON CON ÉXITO.');
}

runTests().catch(console.error);
