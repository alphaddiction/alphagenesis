import assert from 'node:assert/strict';
import { splitTextIntoSpeechChunks, groupSpeechChunksForNeural } from '../../../src/lib/voice-manager';

function runChunkingTests(): void {
  const sample =
    'Ok. He revisado tu calendario de esta semana en Google Calendar. Tienes una reunión mañana a las 17:00 con el equipo técnico y otra el viernes por la mañana para validar la entrega de Alpha Cloud.';

  const sentences = splitTextIntoSpeechChunks(sample);
  assert.equal(sentences.length, 3);

  const grouped = groupSpeechChunksForNeural(sentences, 220);
  // El primer fragmento combina "Ok." (corto) con la segunda oración para iniciar con naturalidad <150 chars
  assert.equal(grouped.length, 2);
  assert.equal(
    grouped[0],
    'Ok. He revisado tu calendario de esta semana en Google Calendar.'
  );
  assert.equal(
    grouped[1],
    'Tienes una reunión mañana a las 17:00 con el equipo técnico y otra el viernes por la mañana para validar la entrega de Alpha Cloud.'
  );

  // Verificar que nunca se pierden palabras
  const joinedWords = grouped.join(' ').replace(/\s+/g, ' ').trim();
  assert.equal(joinedWords, sample);

  // Frase larga única no se trunca
  const singleLong =
    'Esta respuesta tiene una única oración muy extensa pensada para comprobar que no cortamos palabras ni imponemos límites artificiales de caracteres cuando el usuario escucha análisis detallados de arquitectura y código completo.';
  const singleGrouped = groupSpeechChunksForNeural(splitTextIntoSpeechChunks(singleLong), 220);
  assert.deepEqual(singleGrouped, [singleLong]);

  console.log('ALL TTS CHUNKING TESTS PASSED');
}

runChunkingTests();
