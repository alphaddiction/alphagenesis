import { execFileSync } from 'child_process';
import { IActionExecutor, IAction } from '../contracts/types';

export interface IClipboardBackend {
  readText(): Promise<string> | string;
  writeText(text: string): Promise<void> | void;
}

const MAX_READ_CHARS = 32000;

function readViaElectronOrSystem(): string {
  if (process.versions?.electron) {
    try {
      // eslint-disable-next-line @typescript-eslint/no-require-imports
      const { clipboard } = require('electron');
      if (clipboard && typeof clipboard.readText === 'function') {
        return clipboard.readText() || '';
      }
    } catch {}
  }

  if (process.platform === 'win32') {
    try {
      return execFileSync(
        'powershell.exe',
        ['-NoProfile', '-Command', '[Console]::OutputEncoding = [System.Text.Encoding]::UTF8; Get-Clipboard -Raw'],
        { encoding: 'utf8', timeout: 4000, windowsHide: true }
      ).replace(/\r\n$/, '');
    } catch {}
  }

  return '';
}

function writeViaElectronOrSystem(text: string): void {
  if (process.versions?.electron) {
    try {
      // eslint-disable-next-line @typescript-eslint/no-require-imports
      const { clipboard } = require('electron');
      if (clipboard && typeof clipboard.writeText === 'function') {
        clipboard.writeText(text);
        return;
      }
    } catch {}
  }

  if (process.platform === 'win32') {
    execFileSync(
      'powershell.exe',
      ['-NoProfile', '-Command', '$inputText = [Console]::In.ReadToEnd(); Set-Clipboard -Value $inputText'],
      { input: text, encoding: 'utf8', timeout: 4000, windowsHide: true }
    );
    return;
  }

  throw new Error('[ClipboardExecutor] No hay backend nativo de portapapeles disponible en este entorno.');
}

export class ClipboardExecutor implements IActionExecutor {
  public executorId = 'clipboard';
  private static customBackend: IClipboardBackend | null = null;

  public static setBackendForTests(backend: IClipboardBackend | null): void {
    this.customBackend = backend;
  }

  public async execute(action: IAction): Promise<any> {
    const { operation, text } = action.parameters || {};

    if (operation === 'copy' || operation === 'write') {
      const value = String(text ?? '');
      if (ClipboardExecutor.customBackend) {
        await ClipboardExecutor.customBackend.writeText(value);
      } else {
        writeViaElectronOrSystem(value);
      }
      return {
        success: true,
        length: value.length,
        textCopied: value.slice(0, 200)
      };
    }

    if (operation === 'paste' || operation === 'read') {
      const raw = ClipboardExecutor.customBackend
        ? String((await ClipboardExecutor.customBackend.readText()) || '')
        : readViaElectronOrSystem();
      const truncated = raw.length > MAX_READ_CHARS;
      const content = truncated ? raw.slice(0, MAX_READ_CHARS) : raw;

      return {
        success: true,
        text: content,
        totalLength: raw.length,
        truncated,
        empty: raw.length === 0
      };
    }

    throw new Error(`[ClipboardExecutor] Operación de portapapeles no soportada: "${operation}"`);
  }
}

export const clipboardExecutor = new ClipboardExecutor();
