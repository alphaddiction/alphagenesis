import assert from 'node:assert/strict';
import {
  buildVoiceProsodySignalsFromAnalysis,
  compareVoiceprints,
  extractAcousticFeatures,
  parseWavPcmMono
} from '../acoustic-analyzer';

function encodeMonoWav16(samples: Float32Array, sampleRateHz: number): Buffer {
  const numSamples = samples.length;
  const buf = Buffer.alloc(44 + numSamples * 2);
  buf.write('RIFF', 0, 'ascii');
  buf.writeUInt32LE(36 + numSamples * 2, 4);
  buf.write('WAVE', 8, 'ascii');
  buf.write('fmt ', 12, 'ascii');
  buf.writeUInt32LE(16, 16);
  buf.writeUInt16LE(1, 20);
  buf.writeUInt16LE(1, 22);
  buf.writeUInt32LE(sampleRateHz, 24);
  buf.writeUInt32LE(sampleRateHz * 2, 28);
  buf.writeUInt16LE(2, 32);
  buf.writeUInt16LE(16, 34);
  buf.write('data', 36, 'ascii');
  buf.writeUInt32LE(numSamples * 2, 40);

  for (let i = 0; i < numSamples; i++) {
    const clamped = Math.max(-1, Math.min(1, samples[i]));
    buf.writeInt16LE(clamped < 0 ? Math.round(clamped * 0x8000) : Math.round(clamped * 0x7fff), 44 + i * 2);
  }
  return buf;
}

function synthVoiceClip(opts: {
  sampleRateHz?: number;
  f0Hz: number;
  brightHarmonics?: boolean;
  amplitude: number;
  segments: Array<{ ms: number; active: boolean }>;
}): { samples: Float32Array; sampleRateHz: number } {
  const sr = opts.sampleRateHz ?? 24000;
  const totalSamples = opts.segments.reduce((acc, s) => acc + Math.round((sr * s.ms) / 1000), 0);
  const out = new Float32Array(totalSamples);
  let cursor = 0;

  for (const seg of opts.segments) {
    const count = Math.round((sr * seg.ms) / 1000);
    for (let i = 0; i < count; i++) {
      const t = (cursor + i) / sr;
      if (seg.active) {
        const f0 = opts.f0Hz;
        const h1 = Math.sin(2 * Math.PI * f0 * t);
        const h2 = Math.sin(2 * Math.PI * f0 * 2 * t) * (opts.brightHarmonics ? 0.35 : 0.78);
        const h3 = Math.sin(2 * Math.PI * f0 * 3 * t) * (opts.brightHarmonics ? 0.45 : 0.62);
        const h5 = opts.brightHarmonics ? Math.sin(2 * Math.PI * f0 * 8 * t) * 0.9 : 0;
        const h10 = opts.brightHarmonics ? Math.sin(2 * Math.PI * Math.min(2800, f0 * 11) * t) * 0.85 : 0;
        const lowWarmth = !opts.brightHarmonics ? Math.sin(2 * Math.PI * f0 * 4 * t) * 0.32 : 0;
        out[cursor + i] = Math.max(-0.95, Math.min(0.95, opts.amplitude * (h1 + h2 + h3 + h5 + h10 + lowWarmth) * 0.42));
      } else {
        // Suelo de ruido mínimo de sala (~0.002)
        out[cursor + i] = ((i % 7) - 3) * 0.0005;
      }
    }
    cursor += count;
  }

  return { samples: out, sampleRateHz: sr };
}

function runAcousticTests(): void {
  // 1. WAV roundtrip + extracción de F0, pausas, RMS y SNR para voz principal con pausa interna
  const ownerClip = synthVoiceClip({
    f0Hz: 125,
    brightHarmonics: false,
    amplitude: 0.35,
    segments: [
      { ms: 200, active: false },
      { ms: 900, active: true },
      { ms: 400, active: false },
      { ms: 900, active: true },
      { ms: 200, active: false }
    ]
  });

  const wav = encodeMonoWav16(ownerClip.samples, ownerClip.sampleRateHz);
  const parsed = parseWavPcmMono(wav);
  assert.ok(parsed, 'Debe decodificar WAV PCM mono cleanly');
  assert.strictEqual(parsed!.sampleRateHz, 24000);

  const ownerAnalysis = extractAcousticFeatures(parsed!.samples, parsed!.sampleRateHz);
  assert.ok(ownerAnalysis.pitchMedianHz && ownerAnalysis.pitchMedianHz >= 110 && ownerAnalysis.pitchMedianHz <= 145);
  assert.ok(ownerAnalysis.pauseRatio >= 0.14 && ownerAnalysis.pauseRatio <= 0.35, `pauseRatio=${ownerAnalysis.pauseRatio}`);
  assert.ok(ownerAnalysis.estimatedSnrDb > 12, `SNR=${ownerAnalysis.estimatedSnrDb}`);

  // 2. Segunda muestra del mismo hablante -> coincide huella vocal
  const ownerClip2 = synthVoiceClip({
    f0Hz: 130,
    brightHarmonics: false,
    amplitude: 0.25,
    segments: [
      { ms: 150, active: false },
      { ms: 1100, active: true },
      { ms: 150, active: false }
    ]
  });
  const owner2Analysis = extractAcousticFeatures(ownerClip2.samples, ownerClip2.sampleRateHz);
  const matchOutcome = compareVoiceprints(
    ownerAnalysis.voiceprint,
    owner2Analysis.voiceprint,
    owner2Analysis.estimatedSnrDb
  );
  assert.strictEqual(matchOutcome.confidentDecision, true);
  assert.strictEqual(matchOutcome.isMatch, true, `Misma voz debería coincidir: ${JSON.stringify(matchOutcome)}`);

  // 3. Tercera persona (timbre agudo brillante + F0 distinto) -> rechazada como voz ajena
  const intruderClip = synthVoiceClip({
    f0Hz: 245,
    brightHarmonics: true,
    amplitude: 0.32,
    segments: [
      { ms: 150, active: false },
      { ms: 1100, active: true },
      { ms: 150, active: false }
    ]
  });
  const intruderAnalysis = extractAcousticFeatures(intruderClip.samples, intruderClip.sampleRateHz);
  const mismatchOutcome = compareVoiceprints(
    ownerAnalysis.voiceprint,
    intruderAnalysis.voiceprint,
    intruderAnalysis.estimatedSnrDb
  );
  assert.strictEqual(mismatchOutcome.confidentDecision, true);
  assert.strictEqual(mismatchOutcome.isMatch, false, `Voz ajena no debe coincidir: ${JSON.stringify(mismatchOutcome)}`);

  // 4. Audio muy corto o murmullo débil -> decisión prudente para no bloquear al propietario
  const tinyClip = synthVoiceClip({
    f0Hz: 245,
    brightHarmonics: true,
    amplitude: 0.25,
    segments: [{ ms: 180, active: true }]
  });
  const tinyAnalysis = extractAcousticFeatures(tinyClip.samples, tinyClip.sampleRateHz);
  const tinyOutcome = compareVoiceprints(
    ownerAnalysis.voiceprint,
    tinyAnalysis.voiceprint,
    tinyAnalysis.estimatedSnrDb
  );
  assert.strictEqual(tinyOutcome.confidentDecision, false);
  assert.strictEqual(tinyOutcome.reason, 'insufficient_speech_or_noise');

  // 5. Conversión a señal prosódica de Fase 2
  const prosody = buildVoiceProsodySignalsFromAnalysis(
    ownerAnalysis,
    'Alpha prepárame el presupuesto de mañana por favor'
  );
  assert.ok(prosody.speakingRateWordsPerSec && prosody.speakingRateWordsPerSec > 2);
  assert.ok(prosody.utteranceDurationMs && prosody.utteranceDurationMs >= 2400);
  assert.strictEqual(prosody.speakerQualityOk, true);

  console.log('✅ TODOS LOS TESTS ACÚSTICOS Y DE HUELLA VOCAL LOCAL PASARON.');
}

runAcousticTests();
