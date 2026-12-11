import assert from 'assert';
import { splitTextIntoSpeechChunks } from '../../../src/lib/voice-manager';

function runTests() {
  const sample =
    'Veo tu pantalla actual: estás en la interfaz de Alpha Desktop OS con nuestra conversación de chat abierta. En el panel lateral izquierdo tienes las opciones de navegación (Chat, Workspaces, Planificador, Agentes, Configuración), y en el panel derecho se ve el explorador de archivos del workspace con .alpha-data, .env.example, etc. ¿Quieres que revisemos algún archivo en concreto de por ahí o sigues con las pruebas del Gateway de Cloudflare?';

  const sentences = splitTextIntoSpeechChunks(sample);
  assert.strictEqual(sentences.length, 3);
  assert.strictEqual(sentences.join(' '), sample);

  // Frase muy larga sin puntos finales se conserva entera sin límite de caracteres
  const longText = Array.from({ length: 60 }, (_, i) => `palabra${i}`).join(' ');
  const single = splitTextIntoSpeechChunks(longText);
  assert.strictEqual(single.length, 1);
  assert.strictEqual(single[0], longText);

  console.log('ALL TTS CHUNKING TESTS PASSED');
}

runTests();
