import { intelligenceOrchestrator } from '../core/genesis-core/intelligence-orchestrator';

async function runTests() {
  console.log('🧪 Iniciando verificación del IntelligenceOrchestrator...');

  // TEST 1: Clasificación de Prompts
  console.log('\n--- Test 1: Clasificación de Prompts ---');
  
  const prompts = [
    { text: 'Escribe una función en Python para ordenar una lista mediante quicksort', expectedCat: 'Programación', expectedComp: 'Alta' },
    { text: '¿Podrías evaluar las diferencias y optimizar el rendimiento entre una BD relacional y NoSQL?', expectedCat: 'Razonamiento Complejo', expectedComp: 'Alta' },
    { text: 'Hola, buenos días', expectedCat: 'Conversación', expectedComp: 'Baja' },
    { text: 'Inventa un eslogan pegajoso para un café que abre por las noches', expectedCat: 'Creatividad', expectedComp: 'Baja' }
  ];

  for (const p of prompts) {
    const analysis = intelligenceOrchestrator.classifyPrompt(p.text);
    console.log(`Prompt: "${p.text.substring(0, 40)}..."`);
    console.log(` -> Categoría clasificada: ${analysis.category} (Esperado: ${p.expectedCat})`);
    console.log(` -> Complejidad calculada: ${analysis.complexity} (Esperado: ${p.expectedComp})`);
    
    if (analysis.category !== p.expectedCat) {
      console.error(`❌ Falló la categoría para: "${p.text}"`);
    } else {
      console.log('✅ Clasificación exitosa.');
    }
  }

  // TEST 2: Selección del Modelo por Defecto
  console.log('\n--- Test 2: Selección del Modelo por Defecto ---');
  const selectionChat = intelligenceOrchestrator.selectModel('Conversación', 'Baja');
  console.log(`Selección para Conversación/Baja -> Proveedor: ${selectionChat.provider}, Modelo: ${selectionChat.model}`);
  
  const selectionCoding = intelligenceOrchestrator.selectModel('Programación', 'Alta');
  console.log(`Selección para Programación/Alta -> Proveedor: ${selectionCoding.provider}, Modelo: ${selectionCoding.model}`);

  // TEST 3: Mecanismo de Fallback Transparente
  console.log('\n--- Test 3: Simulación de Fallback y Redundancia ---');
  
  // Adaptador simulado que falla en el primer intento con 'gemini' pero tiene éxito con 'openai'
  const mockAdapterWithFallback = async (provider: string, model: string, userMessage: string, history: any[]) => {
    if (provider === 'gemini') {
      throw new Error('API Rate Limit exceeded on Google Gemini');
    }
    
    return {
      response: `[Simulado ${provider}] Resolví tu petición exitosamente.`,
      model,
      provider,
      latencyMs: 15
    };
  };

  try {
    const result = await intelligenceOrchestrator.executeChatInference(
      'Hola, ¿cómo estás?',
      [],
      mockAdapterWithFallback
    );

    console.log('Resultado del Orquestador:', result);
    if (result.fallbackUsed) {
      console.log('✅ El mecanismo de Fallback se activó de forma transparente.');
    } else {
      console.error('❌ El orquestador no reportó haber usado el Fallback.');
    }

    if (result.provider !== 'openai') {
      console.error(`❌ Se esperaba que resolviera en openai debido a la caída de gemini, pero resolvió en ${result.provider}`);
    } else {
      console.log('✅ Transición exitosa al proveedor de respaldo (openai).');
    }
  } catch (err: any) {
    console.error('❌ Excepción durante el test de fallback:', err.message);
  }

  // TEST 4: Revisar Bitácora del Orquestador
  console.log('\n--- Test 4: Historial de Auditoría Interna ---');
  const logs = intelligenceOrchestrator.getDecisionHistory();
  console.log(`Total de decisiones registradas en auditoría: ${logs.length}`);
  if (logs.length > 0) {
    console.log('Último registro de auditoría:', logs[logs.length - 1]);
    console.log('✅ Historial de decisiones registrado correctamente.');
  } else {
    console.error('❌ La bitácora del orquestador está vacía.');
  }
}

runTests().catch(console.error);
