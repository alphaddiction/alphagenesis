import { IActionExecutor, IAction } from '../contracts/types';
import { exec } from 'child_process';
import { promisify } from 'util';

const execAsync = promisify(exec);

export class ShellExecutor implements IActionExecutor {
  public executorId = 'shell';

  public async execute(action: IAction): Promise<any> {
    const { command, cwd } = action.parameters;
    if (!command) {
      throw new Error('[ShellExecutor] Comando de terminal no provisto.');
    }

    // Seguridad: bloquear comandos destructivos obvios
    const blacklist = ['rm -rf /', 'format', 'del /f', 'mkfs', 'shutdown'];
    if (blacklist.some(term => command.toLowerCase().includes(term))) {
      throw new Error(`[ShellExecutor] Ejecución denegada: El comando contiene comandos destructivos prohibidos.`);
    }

    try {
      const { stdout, stderr } = await execAsync(command, {
        cwd: cwd || process.cwd(),
        timeout: action.metadata?.timeoutMs || 10000
      });

      return {
        stdout: stdout.trim(),
        stderr: stderr.trim(),
        code: 0
      };
    } catch (e: any) {
      return {
        stdout: e.stdout?.trim() || '',
        stderr: e.stderr?.trim() || e.message,
        code: e.code || 1
      };
    }
  }
}
