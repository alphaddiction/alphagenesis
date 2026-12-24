/**
 * Analizador acústico local sin dependencias nativas externas.
 *
 * Extrae métricas prosódicas (duración útil, proporción de pausas, energía RMS,
 * tono fundamental F0 aproximado) y una huella espectral normalizada desde PCM mono
 * para filtrado de proximidad, verificación básica de hablante y Fase 2 conversacional.
 */

import type { IVoiceProsodySignals } from '../persona-engine/affective-cues';

export interface IVoiceprintProfile {
  bandProfile: number[];
  pitchMedianHz: number | null;
  pitchMinHz: number | null;
  pitchMaxHz: number | null;
  speechRmsMedian: number;
  frameCount: number;
  extractedAt: string;
}

export interface IAcousticAnalysisResult {
  sampleRateHz: number;
  utteranceDurationMs: number;
  activeSpeechDurationMs: number;
  pauseRatio: number;
  voicedFrameCount: number;
  noiseFloorRms: number;
  rmsEnergyMean: number;
  rmsEnergyVariance: number;
  foregroundPeakRms: number;
  estimatedSnrDb: number;
  pitchMeanHz: number | null;
  pitchMedianHz: number | null;
  pitchVarianceHz: number | null;
  voiceprint: IVoiceprintProfile;
}

export interface IVoiceVerificationOutcome {
  confidentDecision: boolean;
  isMatch: boolean;
  similarity: number;
  pitchCompatible: boolean;
  reason: 'match' | 'timbre_mismatch' | 'pitch_mismatch' | 'insufficient_speech_or_noise';
}

// Centros de filtros triangulares tipo Bark (Hz) y sus bordes [prev, center, next] para cubrir todo 80..4400 Hz sin zonas ciegas
const FILTER_EDGES_HZ: ReadonlyArray<number> = [
  80, 140, 210, 300, 420, 580, 790, 1050, 1380, 1800, 2320, 2950, 3650, 4400
];
const NUM_SPECTRAL_BANDS = FILTER_EDGES_HZ.length - 2;

function computeFrameRms(samples: Float32Array, start: number, length: number): number {
  let sum = 0;
  const end = Math.min(samples.length, start + length);
  const count = end - start;
  if (count <= 0) return 0;
  for (let i = start; i < end; i++) {
    const v = samples[i];
    sum += v * v;
  }
  return Math.sqrt(sum / count);
}

function estimatePitchHzForFrame(
  samples: Float32Array,
  start: number,
  windowSize: number,
  sampleRateHz: number
): number | null {
  if (start + windowSize > samples.length) return null;
  const minLag = Math.max(16, Math.floor(sampleRateHz / 350));
  const maxLag = Math.min(windowSize - 32, Math.ceil(sampleRateHz / 75));
  if (maxLag <= minLag) return null;

  let totalEnergy = 0;
  for (let i = 0; i < windowSize; i++) {
    const v = samples[start + i];
    totalEnergy += v * v;
  }
  if (totalEnergy < 1e-6) return null;

  const corrs = new Float64Array(maxLag + 1);
  let bestCorr = 0;

  for (let lag = minLag; lag <= maxLag; lag++) {
    let cross = 0;
    let baseEnergy = 0;
    let shiftedEnergy = 0;
    const limit = windowSize - lag;
    for (let i = 0; i < limit; i++) {
      const a = samples[start + i];
      const b = samples[start + i + lag];
      cross += a * b;
      baseEnergy += a * a;
      shiftedEnergy += b * b;
    }
    const denom = Math.sqrt(Math.max(baseEnergy, 1e-9) * Math.max(shiftedEnergy, 1e-9));
    const corr = denom > 0 ? cross / denom : 0;
    corrs[lag] = corr;
    if (corr > bestCorr) {
      bestCorr = corr;
    }
  }

  if (bestCorr < 0.58) {
    return null;
  }

  // Preferir el primer máximo local sólido (>= 94% del máximo global) para evitar errores de subarmónico (2*T0 -> f0/2)
  const peakThreshold = Math.max(0.58, bestCorr * 0.94);
  let bestLag = -1;
  for (let lag = minLag; lag <= maxLag; lag++) {
    const c = corrs[lag];
    if (c < peakThreshold) continue;
    const prev = lag > minLag ? corrs[lag - 1] : c;
    const next = lag < maxLag ? corrs[lag + 1] : c;
    if (c >= prev && c >= next) {
      bestLag = lag;
      break;
    }
  }

  if (bestLag <= 0) {
    return null;
  }
  const hz = sampleRateHz / bestLag;
  return hz >= 75 && hz <= 350 ? hz : null;
}

function nextPow2(n: number): number {
  let p = 1;
  while (p < n) p <<= 1;
  return p;
}

function fftInPlace(re: Float64Array, im: Float64Array): void {
  const n = re.length;
  for (let i = 1, j = 0; i < n; i++) {
    let bit = n >> 1;
    while (j & bit) {
      j ^= bit;
      bit >>= 1;
    }
    j ^= bit;
    if (i < j) {
      const tr = re[i];
      re[i] = re[j];
      re[j] = tr;
      const ti = im[i];
      im[i] = im[j];
      im[j] = ti;
    }
  }

  for (let len = 2; len <= n; len <<= 1) {
    const half = len >> 1;
    const angleStep = (-2 * Math.PI) / len;
    const wCosStep = Math.cos(angleStep);
    const wSinStep = Math.sin(angleStep);
    for (let i = 0; i < n; i += len) {
      let wCos = 1;
      let wSin = 0;
      for (let j = 0; j < half; j++) {
        const evenIdx = i + j;
        const oddIdx = evenIdx + half;
        const tRe = wCos * re[oddIdx] - wSin * im[oddIdx];
        const tIm = wCos * im[oddIdx] + wSin * re[oddIdx];
        re[oddIdx] = re[evenIdx] - tRe;
        im[oddIdx] = im[evenIdx] - tIm;
        re[evenIdx] += tRe;
        im[evenIdx] += tIm;
        const nextCos = wCos * wCosStep - wSin * wSinStep;
        wSin = wCos * wSinStep + wSin * wCosStep;
        wCos = nextCos;
      }
    }
  }
}

function computeFilterbankLogEnergies(
  samples: Float32Array,
  start: number,
  windowSize: number,
  sampleRateHz: number
): number[] {
  const endCheck = Math.min(samples.length, start + windowSize);
  const actualN = endCheck - start;
  if (actualN < 32) return new Array(NUM_SPECTRAL_BANDS).fill(0);

  const fftSize = Math.max(256, nextPow2(actualN));
  const re = new Float64Array(fftSize);
  const im = new Float64Array(fftSize);

  for (let n = 0; n < actualN; n++) {
    const hann = 0.5 * (1 - Math.cos((2 * Math.PI * n) / (actualN - 1)));
    re[n] = samples[start + n] * hann;
  }

  fftInPlace(re, im);

  const maxBin = fftSize >> 1;
  const bandPower = new Float64Array(NUM_SPECTRAL_BANDS);
  for (let bin = 1; bin < maxBin; bin++) {
    const freqHz = (bin * sampleRateHz) / fftSize;
    if (freqHz < FILTER_EDGES_HZ[0] || freqHz >= FILTER_EDGES_HZ[FILTER_EDGES_HZ.length - 1]) {
      continue;
    }
    const power = re[bin] * re[bin] + im[bin] * im[bin];
    for (let b = 0; b < NUM_SPECTRAL_BANDS; b++) {
      const left = FILTER_EDGES_HZ[b];
      const center = FILTER_EDGES_HZ[b + 1];
      const right = FILTER_EDGES_HZ[b + 2];
      if (freqHz <= left || freqHz >= right) continue;
      const weight =
        freqHz <= center ? (freqHz - left) / (center - left) : (right - freqHz) / (right - center);
      bandPower[b] += power * weight;
    }
  }

  const bands: number[] = [];
  for (let b = 0; b < NUM_SPECTRAL_BANDS; b++) {
    bands.push(Math.log10(Math.max(1e-10, bandPower[b])));
  }

  // Normalizar nivel medio para hacer el perfil invariante al volumen del micro
  const mean = bands.reduce((acc, v) => acc + v, 0) / bands.length;
  const centered = bands.map((v) => v - mean);
  const norm = Math.sqrt(centered.reduce((acc, v) => acc + v * v, 0));
  return norm > 1e-6 ? centered.map((v) => Number((v / norm).toFixed(4))) : centered.map(() => 0);
}

function median(values: number[]): number | null {
  if (values.length === 0) return null;
  const sorted = [...values].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  return sorted.length % 2 === 0 ? (sorted[mid - 1] + sorted[mid]) / 2 : sorted[mid];
}

/**
 * Decodifica WAV PCM (16-bit signed mono/estéreo) sin librerías nativas.
 */
export function parseWavPcmMono(wavBytes: Uint8Array | Buffer): { samples: Float32Array; sampleRateHz: number } | null {
  if (!wavBytes || wavBytes.byteLength < 44) return null;
  const view = new DataView(wavBytes.buffer, wavBytes.byteOffset, wavBytes.byteLength);

  const riff =
    String.fromCharCode(view.getUint8(0), view.getUint8(1), view.getUint8(2), view.getUint8(3)) === 'RIFF';
  const wave =
    String.fromCharCode(view.getUint8(8), view.getUint8(9), view.getUint8(10), view.getUint8(11)) === 'WAVE';
  if (!riff || !wave) return null;

  let offset = 12;
  let audioFormat = 1;
  let channels = 1;
  let sampleRateHz = 24000;
  let bitsPerSample = 16;
  let dataOffset = -1;
  let dataSize = 0;

  while (offset + 8 <= view.byteLength) {
    const chunkId = String.fromCharCode(
      view.getUint8(offset),
      view.getUint8(offset + 1),
      view.getUint8(offset + 2),
      view.getUint8(offset + 3)
    );
    const chunkSize = view.getUint32(offset + 4, true);
    const bodyStart = offset + 8;

    if (chunkId === 'fmt ' && chunkSize >= 16 && bodyStart + 16 <= view.byteLength) {
      audioFormat = view.getUint16(bodyStart, true);
      channels = Math.max(1, view.getUint16(bodyStart + 2, true));
      sampleRateHz = view.getUint32(bodyStart + 4, true);
      bitsPerSample = view.getUint16(bodyStart + 14, true);
    } else if (chunkId === 'data') {
      dataOffset = bodyStart;
      dataSize = Math.min(chunkSize, view.byteLength - bodyStart);
      break;
    }

    offset = bodyStart + chunkSize + (chunkSize % 2);
  }

  if (audioFormat !== 1 || bitsPerSample !== 16 || dataOffset < 0 || dataSize < 2) {
    return null;
  }

  const bytesPerFrame = channels * 2;
  const totalFrames = Math.floor(dataSize / bytesPerFrame);
  if (totalFrames <= 0) return null;

  const mono = new Float32Array(totalFrames);
  for (let frame = 0; frame < totalFrames; frame++) {
    let sum = 0;
    const base = dataOffset + frame * bytesPerFrame;
    for (let ch = 0; ch < channels; ch++) {
      const sampleInt = view.getInt16(base + ch * 2, true);
      sum += sampleInt / 32768;
    }
    mono[frame] = sum / channels;
  }

  return { samples: mono, sampleRateHz };
}

/**
 * Extrae métricas prosódicas locales y perfil espectral compacto desde PCM mono.
 */
export function extractAcousticFeatures(
  samples: Float32Array,
  sampleRateHz: number,
  nowMs: number = Date.now()
): IAcousticAnalysisResult {
  const safeRate = Math.max(8000, Math.round(sampleRateHz || 16000));
  const utteranceDurationMs = Math.round((samples.length / safeRate) * 1000);
  const frameLen = Math.max(160, Math.round(safeRate * 0.02));
  const totalFrames = Math.floor(samples.length / frameLen);

  const frameRmsList: number[] = [];
  for (let f = 0; f < totalFrames; f++) {
    frameRmsList.push(computeFrameRms(samples, f * frameLen, frameLen));
  }

  const sortedRms = [...frameRmsList].sort((a, b) => a - b);
  const quietIdx = Math.max(0, Math.floor(sortedRms.length * 0.2) - 1);
  const noiseFloorRms = Math.min(0.08, Math.max(0.002, sortedRms[quietIdx] ?? 0.004));
  const voicedThreshold = Math.max(0.013, noiseFloorRms * 2.2);

  const voicedIndices: number[] = [];
  const activeRms: number[] = [];
  let firstVoicedIdx = -1;
  let lastVoicedIdx = -1;

  for (let f = 0; f < frameRmsList.length; f++) {
    if (frameRmsList[f] >= voicedThreshold) {
      if (firstVoicedIdx < 0) firstVoicedIdx = f;
      lastVoicedIdx = f;
      voicedIndices.push(f);
      activeRms.push(frameRmsList[f]);
    }
  }

  const activeSpeechDurationMs = voicedIndices.length * 20;

  // Calcular pausas internas (>= 200 ms = 10 frames silenciosos seguidos) entre inicio y fin del habla
  let pauseFramesInsideUtterance = 0;
  if (firstVoicedIdx >= 0 && lastVoicedIdx > firstVoicedIdx) {
    let silentRun = 0;
    for (let f = firstVoicedIdx; f <= lastVoicedIdx; f++) {
      if (frameRmsList[f] < voicedThreshold) {
        silentRun += 1;
      } else {
        if (silentRun >= 10) {
          pauseFramesInsideUtterance += silentRun;
        }
        silentRun = 0;
      }
    }
  }
  const speechSpanFrames = firstVoicedIdx >= 0 ? Math.max(1, lastVoicedIdx - firstVoicedIdx + 1) : 1;
  const pauseRatio = Number(Math.min(0.95, pauseFramesInsideUtterance / speechSpanFrames).toFixed(3));

  const rmsEnergyMean =
    activeRms.length > 0 ? activeRms.reduce((a, b) => a + b, 0) / activeRms.length : 0;
  const rmsEnergyVariance =
    activeRms.length > 1
      ? activeRms.reduce((acc, val) => acc + (val - rmsEnergyMean) ** 2, 0) / activeRms.length
      : 0;

  const sortedActiveRms = [...activeRms].sort((a, b) => a - b);
  const peakIdx = Math.max(0, Math.floor(sortedActiveRms.length * 0.95) - 1);
  const foregroundPeakRms = sortedActiveRms[peakIdx] ?? rmsEnergyMean;
  const estimatedSnrDb = Number(
    (20 * Math.log10((foregroundPeakRms + 1e-6) / (noiseFloorRms + 1e-6))).toFixed(2)
  );

  // Muestrear hasta 32 tramas activas para F0 y envolvente espectral
  const pitchWindow = Math.max(384, Math.round(safeRate * 0.036));
  const spectralWindow = Math.max(256, Math.round(safeRate * 0.02));
  const pitchValues: number[] = [];
  const bandSums = new Array<number>(NUM_SPECTRAL_BANDS).fill(0);
  let bandFrames = 0;

  if (voicedIndices.length > 0) {
    const step = Math.max(1, Math.floor(voicedIndices.length / 32));
    for (let i = 0; i < voicedIndices.length && bandFrames < 32; i += step) {
      const frameIdx = voicedIndices[i];
      const sampleStart = frameIdx * frameLen;
      const f0 = estimatePitchHzForFrame(samples, sampleStart, pitchWindow, safeRate);
      if (f0 !== null) {
        pitchValues.push(f0);
      }
      const frameBands = computeFilterbankLogEnergies(samples, sampleStart, spectralWindow, safeRate);
      for (let b = 0; b < NUM_SPECTRAL_BANDS; b++) {
        bandSums[b] += frameBands[b];
      }
      bandFrames += 1;
    }
  }

  const rawAvgBands =
    bandFrames > 0 ? bandSums.map((s) => s / bandFrames) : new Array<number>(NUM_SPECTRAL_BANDS).fill(0);
  const bandNorm = Math.sqrt(rawAvgBands.reduce((acc, v) => acc + v * v, 0));
  const normalizedBandProfile =
    bandNorm > 1e-6 ? rawAvgBands.map((v) => Number((v / bandNorm).toFixed(4))) : rawAvgBands.map(() => 0);

  const pitchMeanHz =
    pitchValues.length > 0
      ? Number((pitchValues.reduce((a, b) => a + b, 0) / pitchValues.length).toFixed(1))
      : null;
  const pitchMedianHz = median(pitchValues) !== null ? Number(median(pitchValues)!.toFixed(1)) : null;
  const pitchVarianceHz =
    pitchValues.length > 2 && pitchMeanHz !== null
      ? Number(
          (
            pitchValues.reduce((acc, val) => acc + (val - pitchMeanHz) ** 2, 0) / pitchValues.length
          ).toFixed(1)
        )
      : null;

  const sortedPitches = [...pitchValues].sort((a, b) => a - b);
  const pitchMinHz = sortedPitches.length > 0 ? Number(sortedPitches[0].toFixed(1)) : null;
  const pitchMaxHz =
    sortedPitches.length > 0 ? Number(sortedPitches[sortedPitches.length - 1].toFixed(1)) : null;

  return {
    sampleRateHz: safeRate,
    utteranceDurationMs,
    activeSpeechDurationMs,
    pauseRatio,
    voicedFrameCount: voicedIndices.length,
    noiseFloorRms: Number(noiseFloorRms.toFixed(5)),
    rmsEnergyMean: Number(rmsEnergyMean.toFixed(5)),
    rmsEnergyVariance: Number(rmsEnergyVariance.toFixed(6)),
    foregroundPeakRms: Number(foregroundPeakRms.toFixed(5)),
    estimatedSnrDb,
    pitchMeanHz,
    pitchMedianHz,
    pitchVarianceHz,
    voiceprint: {
      bandProfile: normalizedBandProfile,
      pitchMedianHz,
      pitchMinHz,
      pitchMaxHz,
      speechRmsMedian: Number((median(activeRms) ?? 0).toFixed(5)),
      frameCount: voicedIndices.length,
      extractedAt: new Date(nowMs).toISOString()
    }
  };
}

/**
 * Compara la huella vocal espectral + rango de F0 contra el perfil registrado del propietario.
 * Si la locución es muy corta (< 0.4 s útiles) o ruidosa, evita falsos rechazos.
 */
export function compareVoiceprints(
  reference: IVoiceprintProfile,
  candidate: IVoiceprintProfile,
  estimatedSnrDb: number = 12
): IVoiceVerificationOutcome {
  if (
    !reference ||
    !candidate ||
    reference.frameCount < 25 ||
    candidate.frameCount < 18 ||
    estimatedSnrDb < 4.5
  ) {
    return {
      confidentDecision: false,
      isMatch: true,
      similarity: 1,
      pitchCompatible: true,
      reason: 'insufficient_speech_or_noise'
    };
  }

  let dot = 0;
  let normA = 0;
  let normB = 0;
  const len = Math.min(reference.bandProfile.length, candidate.bandProfile.length);
  for (let i = 0; i < len; i++) {
    const a = reference.bandProfile[i] || 0;
    const b = candidate.bandProfile[i] || 0;
    dot += a * b;
    normA += a * a;
    normB += b * b;
  }

  const denom = Math.sqrt(normA) * Math.sqrt(normB);
  const cosine = denom > 1e-6 ? dot / denom : 0;
  // Mapear [-1, 1] -> [0, 1] para lectura intuitiva
  const similarity = Number(Math.max(0, Math.min(1, (cosine + 1) / 2)).toFixed(3));

  let pitchCompatible = true;
  if (reference.pitchMedianHz && candidate.pitchMedianHz) {
    const ratio = candidate.pitchMedianHz / reference.pitchMedianHz;
    pitchCompatible = ratio >= 0.68 && ratio <= 1.48;
  }

  if (!pitchCompatible && similarity < 0.95) {
    return {
      confidentDecision: true,
      isMatch: false,
      similarity,
      pitchCompatible: false,
      reason: 'pitch_mismatch'
    };
  }

  if (similarity < 0.74) {
    return {
      confidentDecision: true,
      isMatch: false,
      similarity,
      pitchCompatible,
      reason: 'timbre_mismatch'
    };
  }

  return {
    confidentDecision: true,
    isMatch: true,
    similarity,
    pitchCompatible,
    reason: 'match'
  };
}

export function buildVoiceProsodySignalsFromAnalysis(
  analysis: IAcousticAnalysisResult,
  transcriptText: string,
  nowMs: number = Date.now(),
  extra?: { speakerQualityOk?: boolean }
): IVoiceProsodySignals {
  const words = (transcriptText || '')
    .trim()
    .split(/\s+/)
    .filter((w) => w.length > 0).length;
  const activeSec = analysis.activeSpeechDurationMs / 1000;
  const speakingRateWordsPerSec =
    activeSec >= 0.35 && words > 0 ? Number((words / activeSec).toFixed(2)) : undefined;

  return {
    speakingRateWordsPerSec,
    pauseRatio: analysis.pauseRatio,
    rmsEnergyMean: analysis.rmsEnergyMean,
    rmsEnergyVariance: analysis.rmsEnergyVariance,
    pitchMeanHz: analysis.pitchMeanHz ?? undefined,
    pitchVarianceHz: analysis.pitchVarianceHz ?? undefined,
    utteranceDurationMs: analysis.utteranceDurationMs,
    estimatedSnrDb: analysis.estimatedSnrDb,
    speakerQualityOk: extra?.speakerQualityOk !== false,
    capturedAtMs: nowMs
  };
}
