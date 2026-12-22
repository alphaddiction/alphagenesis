import assert from 'node:assert/strict';
import { sanitizeTextForSpeech, stripEmojisForSpeech } from '../../../shared/utils/speech-sanitizer';

function runSpeechSanitizerTests(): void {
  // 1. Emojis Unicode simples, compuestos (ZWJ), tonos de piel, banderas, símbolos y keycaps
  assert.equal(
    sanitizeTextForSpeech('🚀 Hola **Alberto** ✅, todo listo 😊👨‍💻🇪🇸!'),
    'Hola Alberto, todo listo!'
  );
  assert.equal(
    sanitizeTextForSpeech('1️⃣ Primera tarea\n2️⃣ Segunda tarea ⏰ a las 17:00 con 25°C y €100.'),
    'Primera tarea Segunda tarea a las 17:00 con 25°C y €100.'
  );

  // 2. Emoticonos clásicos sin romper horas ni paréntesis
  assert.equal(
    sanitizeTextForSpeech('Nos vemos a las 17:00 :) Te aviso luego ;) (confirmado) <3'),
    'Nos vemos a las 17:00 Te aviso luego (confirmado)'
  );

  // 3. Traza de ActionOS completa omitida antes de quitar emoji
  assert.equal(
    sanitizeTextForSpeech('⚙️ *[ActionOS]: Ejecutando herramienta `calendar_create_event`...*\nCita guardada ✅.'),
    'Cita guardada.'
  );

  // 4. Markdown, enlaces y código
  assert.equal(
    sanitizeTextForSpeech('Revisa [este enlace](https://ejemplo.com) y ```const x = 1;```'),
    'Revisa este enlace y [Bloque de código omitido]'
  );

  // 5. Texto sin emojis permanece íntegro
  assert.equal(
    stripEmojisForSpeech('¿Cuándo tenemos la reunión del viernes?'),
    '¿Cuándo tenemos la reunión del viernes?'
  );

  // 6. Preferencias configurables en caliente: paréntesis, '/' como 'barra' (preservando fechas y URLs) y reglas propias
  assert.equal(
    sanitizeTextForSpeech(
      'Archivo guardado (C:/Users/demo/ventas.xlsx) el 22/12/2026 en https://ejemplo.com con Alfa y km/h',
      {
        omitParentheses: true,
        slashMode: 'barra',
        customReplacements: [{ from: 'Alfa', to: 'Alpha' }]
      }
    ),
    'Archivo guardado el 22/12/2026 en con Alpha y km barra h'
  );

  assert.equal(
    sanitizeTextForSpeech('Velocidad 120 km/h (opcional) el 05/01/2027', {
      omitParentheses: false,
      slashMode: 'omit'
    }),
    'Velocidad 120 km h (opcional) el 05/01/2027'
  );

  console.log('ALL SPEECH SANITIZER TESTS PASSED');
}

runSpeechSanitizerTests();
