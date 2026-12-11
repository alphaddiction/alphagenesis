export interface IPcmMimeMetadata {
  isRawPcm: boolean;
  sampleRate: number;
  channels: number;
  bitsPerSample: number;
}

/**
 * Analiza un mimeType de audio devuelto por modelos generativos (p. ej. "audio/L16;codec=pcm;rate=24000")
 * para saber si requiere cabecera RIFF WAV antes de reproducirse en Chromium/HTMLAudioElement.
 */
export function parsePcmMimeMetadata(mimeType?: string): IPcmMimeMetadata {
  const normalized = (mimeType || '').toLowerCase();
  const isRawPcm =
    normalized.includes('audio/l16') ||
    normalized.includes('audio/pcm') ||
    normalized.includes('codec=pcm');

  let sampleRate = 24000;
  const rateMatch = normalized.match(/rate=(\d+)/);
  if (rateMatch) {
    const parsedRate = Number.parseInt(rateMatch[1], 10);
    if (Number.isFinite(parsedRate) && parsedRate >= 8000 && parsedRate <= 96000) {
      sampleRate = parsedRate;
    }
  }

  let channels = 1;
  const channelsMatch = normalized.match(/channels=(\d+)/);
  if (channelsMatch) {
    const parsedChannels = Number.parseInt(channelsMatch[1], 10);
    if (parsedChannels === 1 || parsedChannels === 2) {
      channels = parsedChannels;
    }
  }

  return {
    isRawPcm,
    sampleRate,
    channels,
    bitsPerSample: 16
  };
}

/**
 * Envuelve muestras PCM lineal (signed 16-bit little-endian) en un contenedor RIFF/WAVE válido.
 */
export function pcm16ToWavBase64(
  pcmBase64: string,
  sampleRate = 24000,
  channels = 1,
  bitsPerSample = 16
): string {
  const pcmBuffer = Buffer.from(pcmBase64, 'base64');
  const byteRate = (sampleRate * channels * bitsPerSample) / 8;
  const blockAlign = (channels * bitsPerSample) / 8;
  const dataSize = pcmBuffer.length;

  const header = Buffer.alloc(44);
  header.write('RIFF', 0);
  header.writeUInt32LE(36 + dataSize, 4);
  header.write('WAVE', 8);
  header.write('fmt ', 12);
  header.writeUInt32LE(16, 16); // Subchunk1Size para PCM
  header.writeUInt16LE(1, 20);  // AudioFormat = 1 (PCM)
  header.writeUInt16LE(channels, 22);
  header.writeUInt32LE(sampleRate, 24);
  header.writeUInt32LE(byteRate, 28);
  header.writeUInt16LE(blockAlign, 32);
  header.writeUInt16LE(bitsPerSample, 34);
  header.write('data', 36);
  header.writeUInt32LE(dataSize, 40);

  return Buffer.concat([header, pcmBuffer]).toString('base64');
}
