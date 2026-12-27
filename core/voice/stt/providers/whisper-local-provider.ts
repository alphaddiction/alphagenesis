import * as fs from 'fs';
import * as path from 'path';
import * as os from 'os';
import { execFile } from 'child_process';
import { promisify } from 'util';
import { ISTTProvider, ISTTRequest, ISTTResult, WhisperModelId } from '../types';
import { sanitizeSTTTranscript } from '../vocabulary-priming';
import { whisperInstaller } from '../whisper-installer';

const execFileAsync = promisify(execFile);

export class WhisperLocalSTTProvider implements ISTTProvider {
  public id = 'whisper_local' as const;
  public name = 'Whisper.cpp Local';
  public isLocal = true;

  private resolveEffectiveModel(preferred: WhisperModelId): {
    modelName: WhisperModelId;
    status: ReturnType<typeof whisperInstaller.getStatus>;
  } {
    const first = whisperInstaller.getStatus(preferred);
    if (first.installed) {
      return { modelName: preferred, status: first };
    }
    const fallbacks: WhisperModelId[] = ['small-q5_1', 'base-q5_1', 'small', 'base'];
    for (const candidate of fallbacks) {
      if (candidate === preferred) continue;
      const candidateStatus = whisperInstaller.getStatus(candidate);
      if (candidateStatus.installed) {
        return { modelName: candidate, status: candidateStatus };
      }
    }
    return { modelName: preferred, status: first };
  }

  public async isAvailable(modelName: WhisperModelId = 'base-q5_1'): Promise<boolean> {
    return this.resolveEffectiveModel(modelName).status.installed;
  }

  public async transcribe(request: ISTTRequest): Promise<ISTTResult> {
    const start = Date.now();
    const requestedModel = (request.model as WhisperModelId) || 'base-q5_1';
    const resolved = this.resolveEffectiveModel(requestedModel);
    const modelName = resolved.modelName;
    const status = resolved.status;

    if (!status.binaryPath) {
      throw new Error('Whisper.cpp no está instalado localmente (falta whisper-cli.exe).');
    }
    if (!status.ffmpegPath) {
      throw new Error('FFmpeg no está disponible para convertir el audio a WAV 16kHz.');
    }
    if (!status.modelPath) {
      throw new Error(`El modelo local de Whisper (${modelName}) no está descargado.`);
    }

    const audioBuffer = this.extractBuffer(request);
    if (!audioBuffer || audioBuffer.length === 0) {
      throw new Error('Audio vacío para transcripción local.');
    }

    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'alpha-whisper-'));
    const cleanMime = (request.mimeType || 'audio/webm').split(';')[0].trim().toLowerCase();
    const inputExt = cleanMime.includes('wav')
      ? 'wav'
      : cleanMime.includes('mp4') || cleanMime.includes('m4a')
        ? 'm4a'
        : cleanMime.includes('ogg')
          ? 'ogg'
          : 'webm';
    const inputPath = path.join(tmpDir, `input.${inputExt}`);
    const wavPath = path.join(tmpDir, 'audio_16k.wav');

    try {
      fs.writeFileSync(inputPath, audioBuffer);

      // 1. Convertir a WAV PCM 16kHz mono (formato requerido por whisper.cpp)
      await execFileAsync(
        status.ffmpegPath,
        ['-y', '-i', inputPath, '-ar', '16000', '-ac', '1', '-c:a', 'pcm_s16le', wavPath],
        { timeout: 15_000 }
      );

      // 2. Ejecutar whisper-cli.exe optimizado para Ryzen 5 7520U (4 hilos)
      const langCode = (request.language || 'es-ES').slice(0, 2).toLowerCase() || 'es';
      const args = [
        '-m',
        status.modelPath,
        '-f',
        wavPath,
        '-l',
        langCode,
        '-t',
        '4',
        '--no-timestamps',
        '-nt'
      ];
      if (request.prompt && request.prompt.trim()) {
        args.push('--prompt', request.prompt.trim().slice(0, 500));
      }

      const { stdout } = await execFileAsync(status.binaryPath, args, {
        cwd: path.dirname(status.binaryPath),
        timeout: 45_000,
        maxBuffer: 4 * 1024 * 1024
      });

      const transcript = sanitizeSTTTranscript(stdout || '');

      return {
        transcript,
        confidence: transcript ? 0.94 : 0.0,
        language: request.language || 'es-ES',
        provider: 'whisper_local',
        model: `whisper-${modelName}`,
        latencyMs: Date.now() - start
      };
    } catch (err: any) {
      console.error('[WhisperLocalSTTProvider] Technical error:', err?.stderr || err?.message || err);
      throw new Error(`Whisper local falló al procesar el audio: ${err?.message || err}`);
    } finally {
      try {
        fs.rmSync(tmpDir, { recursive: true, force: true });
      } catch {}
    }
  }

  private extractBuffer(request: ISTTRequest): Buffer | null {
    if (request.audioBase64) {
      return Buffer.from(request.audioBase64, 'base64');
    }
    if (request.audioBuffer) {
      if (Buffer.isBuffer(request.audioBuffer)) return request.audioBuffer;
      if (request.audioBuffer instanceof Uint8Array) return Buffer.from(request.audioBuffer);
      return Buffer.from(new Uint8Array(request.audioBuffer));
    }
    return null;
  }
}
