import * as fs from 'fs';
import * as path from 'path';
import * as os from 'os';
import { execSync } from 'child_process';
import { IWhisperInstallStatus, WhisperModelId } from './types';

export const WHISPER_MODELS: Record<WhisperModelId, { filename: string; url: string; minBytes: number }> = {
  'base-q5_1': {
    filename: 'ggml-base-q5_1.bin',
    url: 'https://huggingface.co/ggerganov/whisper.cpp/resolve/main/ggml-base-q5_1.bin',
    minBytes: 40_000_000
  },
  'small-q5_1': {
    filename: 'ggml-small-q5_1.bin',
    url: 'https://huggingface.co/ggerganov/whisper.cpp/resolve/main/ggml-small-q5_1.bin',
    minBytes: 120_000_000
  },
  base: {
    filename: 'ggml-base.bin',
    url: 'https://huggingface.co/ggerganov/whisper.cpp/resolve/main/ggml-base.bin',
    minBytes: 100_000_000
  },
  small: {
    filename: 'ggml-small.bin',
    url: 'https://huggingface.co/ggerganov/whisper.cpp/resolve/main/ggml-small.bin',
    minBytes: 350_000_000
  }
};

const WHISPER_BIN_URL = 'https://github.com/ggml-org/whisper.cpp/releases/download/v1.9.2/whisper-bin-x64.zip';

export class WhisperInstaller {
  private static instance: WhisperInstaller;
  private whisperDir: string = '';
  private modelsDir: string = '';

  private constructor() {
    this.initDirs();
  }

  public static getInstance(): WhisperInstaller {
    if (!WhisperInstaller.instance) {
      WhisperInstaller.instance = new WhisperInstaller();
    }
    return WhisperInstaller.instance;
  }

  private initDirs(): void {
    const candidates = [
      path.join(
        process.env.APPDATA ||
          (process.platform === 'darwin'
            ? path.join(os.homedir(), 'Library/Application Support')
            : path.join(os.homedir(), '.config')),
        'alpha-addiction',
        'stt',
        'whisper'
      ),
      path.join(process.cwd(), '.alpha-data', 'stt', 'whisper')
    ];

    for (const dir of candidates) {
      try {
        if (!fs.existsSync(dir)) {
          fs.mkdirSync(dir, { recursive: true });
        }
        const mDir = path.join(dir, 'models');
        if (!fs.existsSync(mDir)) {
          fs.mkdirSync(mDir, { recursive: true });
        }
        this.whisperDir = dir;
        this.modelsDir = mDir;
        return;
      } catch {
        // Fallback al siguiente directorio si hay EPERM
      }
    }
  }

  public findBinaryPath(): string | null {
    if (!this.whisperDir || !fs.existsSync(this.whisperDir)) return null;
    const candidates = [
      path.join(this.whisperDir, 'whisper-cli.exe'),
      path.join(this.whisperDir, 'Release', 'whisper-cli.exe'),
      path.join(this.whisperDir, 'main.exe'),
      path.join(this.whisperDir, 'Release', 'main.exe')
    ];
    for (const p of candidates) {
      if (fs.existsSync(p)) return p;
    }
    return null;
  }

  public findFfmpegPath(): string | null {
    try {
      const cmd = process.platform === 'win32' ? 'where ffmpeg' : 'which ffmpeg';
      const out = execSync(cmd, { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }).trim();
      const firstLine = out.split(/\r?\n/)[0]?.trim();
      if (firstLine && fs.existsSync(firstLine)) return firstLine;
    } catch {}

    // Buscar en paquetes WinGet comunes en Windows si no está en PATH
    if (process.platform === 'win32' && process.env.LOCALAPPDATA) {
      const wingetPkgs = path.join(process.env.LOCALAPPDATA, 'Microsoft', 'WinGet', 'Packages');
      if (fs.existsSync(wingetPkgs)) {
        try {
          const dirs = fs.readdirSync(wingetPkgs).filter((d) => d.toLowerCase().includes('ffmpeg'));
          for (const d of dirs) {
            const found = this.findFileRecursive(path.join(wingetPkgs, d), 'ffmpeg.exe', 4);
            if (found) return found;
          }
        } catch {}
      }
    }
    return null;
  }

  private findFileRecursive(dir: string, targetName: string, maxDepth: number): string | null {
    if (maxDepth <= 0 || !fs.existsSync(dir)) return null;
    try {
      const entries = fs.readdirSync(dir, { withFileTypes: true });
      for (const entry of entries) {
        const full = path.join(dir, entry.name);
        if (entry.isFile() && entry.name.toLowerCase() === targetName.toLowerCase()) {
          return full;
        }
        if (entry.isDirectory()) {
          const nested = this.findFileRecursive(full, targetName, maxDepth - 1);
          if (nested) return nested;
        }
      }
    } catch {}
    return null;
  }

  public getStatus(modelName: WhisperModelId = 'base-q5_1'): IWhisperInstallStatus {
    const binaryPath = this.findBinaryPath();
    const ffmpegPath = this.findFfmpegPath();
    const spec = WHISPER_MODELS[modelName] || WHISPER_MODELS['base-q5_1'];
    const expectedModelPath = this.modelsDir ? path.join(this.modelsDir, spec.filename) : '';
    const modelInstalled = Boolean(
      expectedModelPath && fs.existsSync(expectedModelPath) && fs.statSync(expectedModelPath).size >= spec.minBytes
    );

    const availableModels: string[] = [];
    if (this.modelsDir && fs.existsSync(this.modelsDir)) {
      for (const [id, m] of Object.entries(WHISPER_MODELS)) {
        const p = path.join(this.modelsDir, m.filename);
        if (fs.existsSync(p) && fs.statSync(p).size >= m.minBytes) {
          availableModels.push(id);
        }
      }
    }

    const missingComponents: string[] = [];
    if (!binaryPath) missingComponents.push('Binario whisper-cli.exe (whisper.cpp)');
    if (!ffmpegPath) missingComponents.push('FFmpeg (conversor de audio a WAV 16kHz)');
    if (!modelInstalled) missingComponents.push(`Modelo GGML ${modelName} (${spec.filename})`);

    return {
      installed: Boolean(binaryPath && ffmpegPath && modelInstalled),
      binaryPath,
      ffmpegPath,
      modelsDir: this.modelsDir,
      modelName,
      modelPath: modelInstalled ? expectedModelPath : null,
      modelInstalled,
      availableModels,
      missingComponents
    };
  }

  public async installWhisper(modelName: WhisperModelId = 'base-q5_1'): Promise<IWhisperInstallStatus> {
    if (!this.whisperDir) {
      throw new Error('No se pudo crear el directorio local de Whisper.');
    }

    if (!this.findBinaryPath()) {
      const zipPath = path.join(this.whisperDir, 'whisper-bin-x64.zip');
      await this.downloadFile(WHISPER_BIN_URL, zipPath, 120_000);

      if (process.platform === 'win32') {
        execSync(
          `powershell -NoProfile -Command "Expand-Archive -Path '${zipPath}' -DestinationPath '${this.whisperDir}' -Force"`,
          { stdio: 'pipe' }
        );
      } else {
        execSync(`unzip -o "${zipPath}" -d "${this.whisperDir}"`, { stdio: 'pipe' });
      }
      try {
        fs.unlinkSync(zipPath);
      } catch {}
    }

    const spec = WHISPER_MODELS[modelName] || WHISPER_MODELS['base-q5_1'];
    const targetModelPath = path.join(this.modelsDir, spec.filename);
    if (!fs.existsSync(targetModelPath) || fs.statSync(targetModelPath).size < spec.minBytes) {
      const tmpModelPath = `${targetModelPath}.downloading`;
      await this.downloadFile(spec.url, tmpModelPath, 300_000);
      if (fs.statSync(tmpModelPath).size < spec.minBytes) {
        try {
          fs.unlinkSync(tmpModelPath);
        } catch {}
        throw new Error(`El modelo descargado (${spec.filename}) está incompleto o corrupto.`);
      }
      fs.renameSync(tmpModelPath, targetModelPath);
    }

    return this.getStatus(modelName);
  }

  private async downloadFile(url: string, destPath: string, timeoutMs: number): Promise<void> {
    const res = await fetch(url, {
      redirect: 'follow',
      signal: AbortSignal.timeout(timeoutMs)
    });
    if (!res.ok) {
      throw new Error(`Error HTTP ${res.status} descargando ${url}`);
    }
    const arrBuf = await res.arrayBuffer();
    fs.writeFileSync(destPath, Buffer.from(arrBuf));
  }
}

export const whisperInstaller = WhisperInstaller.getInstance();
