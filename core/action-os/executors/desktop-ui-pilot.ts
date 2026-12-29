import { execFile } from 'child_process';
import { IAction, IActionExecutor } from '../contracts/types';
import { emergencyModeManager } from '../../security-os/emergency-mode';

export interface IDesktopWindowInfo {
  processName: string;
  pid: number;
  title: string;
}

type PsRunner = (script: string) => Promise<string>;

let customRunnerForTests: PsRunner | null = null;

async function runBoundedPowerShell(script: string): Promise<string> {
  if (customRunnerForTests) {
    return customRunnerForTests(script);
  }
  if (process.platform !== 'win32') {
    throw new Error('El Piloto Visual guiado de escritorio solo está disponible actualmente en Windows.');
  }
  return new Promise((resolve, reject) => {
    const encoded = Buffer.from(script, 'utf16le').toString('base64');
    execFile(
      'powershell.exe',
      ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-EncodedCommand', encoded],
      { timeout: 8000, maxBuffer: 256 * 1024 },
      (err, stdout, stderr) => {
        if (err) {
          reject(new Error(stderr?.trim() || err.message || 'Error en piloto visual de escritorio'));
          return;
        }
        resolve(String(stdout || '').trim());
      }
    );
  });
}

function escapeSingleQuotedPs(value: string): string {
  return String(value || '').replace(/'/g, "''").replace(/[\r\n\0]/g, ' ');
}

export class DesktopUiPilotExecutor implements IActionExecutor {
  public executorId = 'desktop_ui_pilot';

  public static setRunnerForTests(runner: PsRunner | null): void {
    customRunnerForTests = runner;
  }

  public async inspectWindows(): Promise<IDesktopWindowInfo[]> {
    if (emergencyModeManager.isFrozen()) {
      throw new Error('Piloto Visual bloqueado: Modo Emergencia activo.');
    }
    const ps = `
      Get-Process | Where-Object { $_.MainWindowHandle -ne 0 -and $_.MainWindowTitle } |
      Select-Object -First 25 ProcessName, @{Name='pid';Expression={$_.Id}}, @{Name='title';Expression={$_.MainWindowTitle}} |
      ConvertTo-Json -Compress
    `;
    const raw = await runBoundedPowerShell(ps);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    const arr = Array.isArray(parsed) ? parsed : [parsed];
    return arr.map((item: any) => ({
      processName: String(item?.ProcessName || ''),
      pid: Number(item?.pid || 0),
      title: String(item?.title || '')
    }));
  }

  public async performGuiStep(params: {
    action: 'focus_window' | 'click_point' | 'send_text' | 'key_combo';
    windowTitle?: string;
    x?: number;
    y?: number;
    text?: string;
    keys?: string;
  }): Promise<{ executed: boolean; action: string; detail: string }> {
    if (emergencyModeManager.isFrozen()) {
      throw new Error('Piloto Visual bloqueado: Modo Emergencia activo.');
    }

    const op = params.action;
    if (op === 'focus_window') {
      const title = escapeSingleQuotedPs(String(params.windowTitle || '').trim());
      if (!title) throw new Error('Indica el título aproximado de la ventana a enfocar.');
      const ps = `
        $ws = New-Object -ComObject WScript.Shell;
        $ok = $ws.AppActivate('${title}');
        if (-not $ok) { throw 'No se encontró ninguna ventana activa coincidente.' }
        'FOCUSED'
      `;
      await runBoundedPowerShell(ps);
      return { executed: true, action: op, detail: `Ventana enfocada: "${params.windowTitle}"` };
    }

    if (op === 'click_point') {
      const x = Math.round(Number(params.x));
      const y = Math.round(Number(params.y));
      if (!Number.isFinite(x) || !Number.isFinite(y) || x < 0 || y < 0 || x > 8000 || y > 8000) {
        throw new Error('Coordenadas (x, y) fuera de rango válido.');
      }
      const ps = `
        Add-Type -TypeDefinition @"
        using System;
        using System.Runtime.InteropServices;
        public class AlphaMouse {
          [DllImport("user32.dll")] public static extern bool SetCursorPos(int X, int Y);
          [DllImport("user32.dll")] public static extern void mouse_event(uint dwFlags, uint dx, uint dy, uint dwData, int dwExtraInfo);
        }
"@
        [AlphaMouse]::SetCursorPos(${x}, ${y}) | Out-Null;
        Start-Sleep -Milliseconds 60;
        [AlphaMouse]::mouse_event(0x0002, 0, 0, 0, 0);
        [AlphaMouse]::mouse_event(0x0004, 0, 0, 0, 0);
        'CLICKED'
      `;
      await runBoundedPowerShell(ps);
      return { executed: true, action: op, detail: `Clic ejecutado en coordenadas (${x}, ${y}).` };
    }

    if (op === 'send_text' || op === 'key_combo') {
      const raw = String(op === 'send_text' ? params.text || '' : params.keys || '');
      if (!raw || raw.length > 300) {
        throw new Error('El texto o atajo está vacío o supera el máximo seguro (300 caracteres).');
      }
      const safe = escapeSingleQuotedPs(raw);
      const focusPart = params.windowTitle
        ? `$ws.AppActivate('${escapeSingleQuotedPs(params.windowTitle)}') | Out-Null; Start-Sleep -Milliseconds 120;`
        : '';
      const ps = `
        Add-Type -AssemblyName System.Windows.Forms;
        $ws = New-Object -ComObject WScript.Shell;
        ${focusPart}
        [System.Windows.Forms.SendKeys]::SendWait('${safe}');
        'SENT'
      `;
      await runBoundedPowerShell(ps);
      return {
        executed: true,
        action: op,
        detail: op === 'send_text' ? `Texto enviado (${raw.length} caracteres).` : `Atajo enviado: ${raw}`
      };
    }

    throw new Error(`Acción de Piloto Visual no soportada: ${op}`);
  }

  public async execute(action: IAction): Promise<unknown> {
    const p = action.parameters || {};
    if (p.mode === 'inspect') {
      return { windows: await this.inspectWindows() };
    }
    return this.performGuiStep({
      action: p.action,
      windowTitle: p.windowTitle,
      x: p.x,
      y: p.y,
      text: p.text,
      keys: p.keys
    });
  }
}
