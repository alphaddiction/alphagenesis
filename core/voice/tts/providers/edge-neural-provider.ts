import { MsEdgeTTS, OUTPUT_FORMAT } from 'msedge-tts';
import { ITTSAudioPayload, ITTSProvider, ITTSVoiceDescriptor } from '../types';

export type EdgeSynthesizeFn = (params: {
  text: string;
  voiceName: string;
  ratePercent: string;
}) => Promise<Buffer>;

export function clampRate(rate?: number): number {
  if (typeof rate !== 'number' || !Number.isFinite(rate)) {
    return 1.05;
  }
  return Math.min(1.8, Math.max(0.6, rate));
}

export function formatEdgeRatePercent(rate?: number): string {
  const clamped = clampRate(rate);
  const delta = Math.round((clamped - 1) * 100);
  const bounded = Math.min(80, Math.max(-40, delta));
  return bounded >= 0 ? `+${bounded}%` : `${bounded}%`;
}

async function defaultEdgeSynthesize(params: {
  text: string;
  voiceName: string;
  ratePercent: string;
}): Promise<Buffer> {
  const tts = new MsEdgeTTS({
    connectionTimeoutMs: 8000,
    synthesisTimeoutMs: 14000
  });

  try {
    await tts.setMetadata(params.voiceName, OUTPUT_FORMAT.AUDIO_24KHZ_48KBITRATE_MONO_MP3);
    const { audioStream } = tts.toStream(params.text, { rate: params.ratePercent });
    const chunks: Buffer[] = [];
    for await (const chunk of audioStream) {
      chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk));
    }
    const audioBuffer = Buffer.concat(chunks);
    if (audioBuffer.length === 0) {
      throw new Error('La síntesis neural devolvió un stream de audio vacío.');
    }
    return audioBuffer;
  } finally {
    try {
      tts.close();
    } catch {
      // Ignorar errores al cerrar websocket ya cerrado
    }
  }
}

export class EdgeNeuralTTSProvider implements ITTSProvider {
  public readonly id = 'edge-neural' as const;
  public readonly name = 'Alpha Cloud Neural (Edge Neural)';
  private readonly synthesizeFn: EdgeSynthesizeFn;

  constructor(synthesizeFn?: EdgeSynthesizeFn) {
    this.synthesizeFn = synthesizeFn || defaultEdgeSynthesize;
  }

  public async isAvailable(): Promise<boolean> {
    return true;
  }

  public async synthesize(
    text: string,
    voice: ITTSVoiceDescriptor,
    options?: { rate?: number; language?: string }
  ): Promise<ITTSAudioPayload> {
    const cleanText = (text || '').trim();
    if (!cleanText) {
      throw new Error('Texto vacío para síntesis de voz.');
    }

    const voiceName = voice.provider === 'edge-neural' ? voice.providerVoiceName : 'es-ES-AlvaroNeural';
    const ratePercent = formatEdgeRatePercent(options?.rate);
    const audioBuffer = await this.synthesizeFn({
      text: cleanText,
      voiceName,
      ratePercent
    });

    return {
      audioBase64: audioBuffer.toString('base64'),
      mimeType: 'audio/mpeg'
    };
  }
}
