import { IActionExecutor, IAction } from '../contracts/types';
import { ChildProcess, exec, execFile, execSync } from 'child_process';
import * as fs from 'fs';
import * as path from 'path';
import { consumeShellApprovalGrant, evaluateShellCommand } from '../../security-os/shell-policy';
import { turnTaintRegistry } from '../../security-os/policy-engine';
import { emergencyModeManager } from '../../security-os/emergency-mode';

const activeShellProcesses = new Set<ChildProcess>();

/**
 * Detiene por la fuerza todos los subprocesos de terminal iniciados por Alpha.
 */
export function killTrackedShellProcesses(): number {
  let killed = 0;
  for (const child of Array.from(activeShellProcesses)) {
    activeShellProcesses.delete(child);
    if (!child || !child.pid || child.killed) continue;
    try {
      if (process.platform === 'win32') {
        execSync(`taskkill /F /T /PID ${child.pid}`, { stdio: 'ignore' });
      } else {
        child.kill('SIGKILL');
      }
      killed += 1;
    } catch {}
  }
  return killed;
}

emergencyModeManager.registerStopHandler(killTrackedShellProcesses);

function runTrackedProcess(
  runner: (cb: (error: any, stdout: string, stderr: string) => void) => ChildProcess
): Promise<{ stdout: string; stderr: string; code: number }> {
  return new Promise((resolve) => {
    let child: ChildProcess | null = null;
    child = runner((error, stdout, stderr) => {
      if (child) activeShellProcesses.delete(child);
      if (error) {
        resolve({
          stdout: String(stdout || '').trim(),
          stderr: String(stderr || error?.message || '').trim(),
          code: typeof error?.code === 'number' ? error.code : 1
        });
        return;
      }
      resolve({
        stdout: String(stdout || '').trim(),
        stderr: String(stderr || '').trim(),
        code: 0
      });
    });
    if (child) {
      activeShellProcesses.add(child);
      child.once('exit', () => activeShellProcesses.delete(child!));
      child.once('close', () => activeShellProcesses.delete(child!));
    }
  });
}

const SAFE_COMMAND_ENV_KEYS = new Set<string>([
  'os',
  'systemdrive',
  'temp',
  'tmp',
  'tmpdir',
  'home',
  'homedrive',
  'homepath',
  'userprofile',
  'lang',
  'lc_all',
  'term',
  'colorterm',
  'no_color',
  'force_color',
  'node_env',
  'number_of_processors',
  'processor_architecture'
]);

function isTrustedSystemDirValue(rawValue: string | undefined, expectedPrefixes: RegExp[]): string | null {
  if (!rawValue || typeof rawValue !== 'string') return null;
  const trimmed = rawValue.trim();
  if (!trimmed || trimmed.includes(';') || trimmed.includes('..') || trimmed.includes('\0')) {
    return null;
  }
  const normalized = path.resolve(trimmed);
  if (!expectedPrefixes.some((rx) => rx.test(normalized))) {
    return null;
  }
  return fs.existsSync(normalized) ? normalized : null;
}

function getValidatedWindowsSystemRoots(): {
  systemRoot: string;
  programFiles: string;
  programFilesX86: string;
} {
  const systemRoot =
    isTrustedSystemDirValue(process.env.SystemRoot || process.env.windir, [/^[a-z]:\\windows$/i]) ||
    'C:\\Windows';
  const programFiles =
    isTrustedSystemDirValue(process.env.ProgramFiles, [/^[a-z]:\\program files$/i]) ||
    'C:\\Program Files';
  const programFilesX86 =
    isTrustedSystemDirValue(process.env['ProgramFiles(x86)'], [/^[a-z]:\\program files \(x86\)$/i]) ||
    'C:\\Program Files (x86)';

  return { systemRoot, programFiles, programFilesX86 };
}

function isTrustedExecutableFile(candidatePath: string): string | null {
  try {
    if (!candidatePath || !fs.existsSync(candidatePath)) return null;
    const real = fs.realpathSync(candidatePath);
    const stat = fs.statSync(real);
    if (!stat.isFile()) return null;

    if (process.platform === 'win32') {
      if (
        !/^[a-z]:\\(?:program files|program files \(x86\)|windows\\system32)\\/i.test(real)
      ) {
        return null;
      }
    } else if (!/^\/(?:usr\/bin|usr\/local\/bin|opt\/homebrew\/bin|usr\/lib)\//.test(real)) {
      return null;
    }

    return real;
  } catch {
    return null;
  }
}

export interface ITrustedExecutableInvocation {
  executablePath: string;
  args: string[];
}

/**
 * Resuelve comandos permitidos (`git`, `node`, `npm`) exclusivamente a rutas absolutas
 * verificadas en directorios de instalación del sistema, sin depender nunca de `PATH` ni `PATHEXT`.
 */
export function resolveTrustedAllowlistInvocation(
  commandName: string,
  args: string[] = []
): ITrustedExecutableInvocation {
  const exe = String(commandName || '').trim().toLowerCase();

  if (process.platform === 'win32') {
    const { programFiles, programFilesX86 } = getValidatedWindowsSystemRoots();

    if (exe === 'git') {
      const candidates = [
        path.join(programFiles, 'Git', 'cmd', 'git.exe'),
        path.join(programFiles, 'Git', 'bin', 'git.exe'),
        path.join(programFilesX86, 'Git', 'cmd', 'git.exe'),
        path.join(programFilesX86, 'Git', 'bin', 'git.exe')
      ];
      for (const candidate of candidates) {
        const verified = isTrustedExecutableFile(candidate);
        if (verified) return { executablePath: verified, args };
      }
      throw new Error('[ShellExecutor] No se encontró binario confiable verificado para git.');
    }

    if (exe === 'node' || exe === 'npm') {
      const nodeCandidates = [
        path.basename(process.execPath).toLowerCase() === 'node.exe' ? process.execPath : '',
        path.join(programFiles, 'nodejs', 'node.exe'),
        path.join(programFilesX86, 'nodejs', 'node.exe')
      ].filter(Boolean);

      let verifiedNode = '';
      for (const candidate of nodeCandidates) {
        const verified = isTrustedExecutableFile(candidate);
        if (verified) {
          verifiedNode = verified;
          break;
        }
      }
      if (!verifiedNode) {
        throw new Error('[ShellExecutor] No se encontró binario confiable verificado para node.');
      }
      if (exe === 'node') {
        return { executablePath: verifiedNode, args };
      }

      const npmCliCandidate = path.join(
        path.dirname(verifiedNode),
        'node_modules',
        'npm',
        'bin',
        'npm-cli.js'
      );
      const verifiedNpmCli = isTrustedExecutableFile(npmCliCandidate);
      if (!verifiedNpmCli) {
        throw new Error('[ShellExecutor] No se encontró entrypoint confiable verificado para npm.');
      }
      return { executablePath: verifiedNode, args: [verifiedNpmCli, ...args] };
    }
  } else {
    if (exe === 'git') {
      for (const candidate of ['/usr/bin/git', '/usr/local/bin/git', '/opt/homebrew/bin/git']) {
        const verified = isTrustedExecutableFile(candidate);
        if (verified) return { executablePath: verified, args };
      }
      throw new Error('[ShellExecutor] No se encontró binario confiable verificado para git.');
    }

    if (exe === 'node' || exe === 'npm') {
      const nodeCandidates = [
        path.basename(process.execPath) === 'node' ? process.execPath : '',
        '/usr/bin/node',
        '/usr/local/bin/node',
        '/opt/homebrew/bin/node'
      ].filter(Boolean);

      let verifiedNode = '';
      for (const candidate of nodeCandidates) {
        const verified = isTrustedExecutableFile(candidate);
        if (verified) {
          verifiedNode = verified;
          break;
        }
      }
      if (!verifiedNode) {
        throw new Error('[ShellExecutor] No se encontró binario confiable verificado para node.');
      }
      if (exe === 'node') {
        return { executablePath: verifiedNode, args };
      }

      const npmCandidates = [
        path.resolve(path.dirname(verifiedNode), '..', 'lib', 'node_modules', 'npm', 'bin', 'npm-cli.js'),
        '/usr/lib/node_modules/npm/bin/npm-cli.js',
        '/usr/local/lib/node_modules/npm/bin/npm-cli.js'
      ];
      for (const candidate of npmCandidates) {
        const verifiedCli = isTrustedExecutableFile(candidate);
        if (verifiedCli) {
          return { executablePath: verifiedNode, args: [verifiedCli, ...args] };
        }
      }
      throw new Error('[ShellExecutor] No se encontró entrypoint confiable verificado para npm.');
    }
  }

  throw new Error(`[ShellExecutor] Ejecutable "${commandName}" fuera de la lista confiable verificada.`);
}

/**
 * Construye un entorno mínimo explícito sin heredar `PATH`, `PATHEXT` ni secretos del proceso.
 */
export function buildSanitizedCommandEnv(
  sourceEnv: Record<string, string | undefined> = process.env
): NodeJS.ProcessEnv {
  const minimalEnv: Record<string, string | undefined> = {};
  for (const [key, value] of Object.entries(sourceEnv)) {
    if (value === undefined) continue;
    if (SAFE_COMMAND_ENV_KEYS.has(key.toLowerCase())) {
      minimalEnv[key] = value;
    }
  }

  if (process.platform === 'win32') {
    const { systemRoot, programFiles, programFilesX86 } = getValidatedWindowsSystemRoots();
    const comspecPath = path.join(systemRoot, 'System32', 'cmd.exe');
    minimalEnv.SystemRoot = systemRoot;
    if (fs.existsSync(comspecPath)) {
      minimalEnv.ComSpec = comspecPath;
    }
    minimalEnv.ProgramFiles = programFiles;
    minimalEnv['ProgramFiles(x86)'] = programFilesX86;
  }

  return minimalEnv as NodeJS.ProcessEnv;
}

export class ShellExecutor implements IActionExecutor {
  public executorId = 'shell';

  public async execute(action: IAction): Promise<any> {
    if (emergencyModeManager.isFrozen()) {
      throw new Error('[ShellExecutor] Ejecución bloqueada: Alpha está en Modo de Emergencia.');
    }

    const {
      command,
      cwd,
      workspacePath,
      authorizedRoots,
      shellApprovalGrantId,
      taintedTurn,
      requiresApprovalGrant
    } = action.parameters || {};
    if (!command) {
      throw new Error('[ShellExecutor] Comando de terminal no provisto.');
    }

    const requestId =
      typeof action.metadata?.requestId === 'string' ? action.metadata.requestId : undefined;
    const isTainted = Boolean(taintedTurn) || turnTaintRegistry.isTainted(requestId);
    const baseWorkspace = String(workspacePath || action.workspaceId || process.cwd());
    const policy = evaluateShellCommand(
      String(command),
      typeof cwd === 'string' ? cwd : undefined,
      baseWorkspace,
      isTainted,
      Array.isArray(authorizedRoots) ? authorizedRoots : undefined
    );

    if (policy.decision === 'deny') {
      throw new Error(`[ShellExecutor] Ejecución denegada: ${policy.reason}`);
    }

    const mustConsumeGrant =
      policy.decision === 'confirm' ||
      Boolean(requiresApprovalGrant) ||
      Boolean(shellApprovalGrantId);

    if (mustConsumeGrant) {
      const grantValid = consumeShellApprovalGrant(
        typeof shellApprovalGrantId === 'string' ? shellApprovalGrantId : undefined,
        String(command),
        policy.normalizedCwd
      );
      if (!grantValid) {
        throw new Error(
          '[ShellExecutor] Ejecución denegada: los comandos que requieren confirmación o provienen de turno contaminado exigen una autorización humana válida y vigente.'
        );
      }
    }

    const timeout = action.metadata?.timeoutMs || 10000;
    const sanitizedEnv = buildSanitizedCommandEnv();

    if (policy.executionMode === 'execFile' && policy.executable) {
      const trusted = resolveTrustedAllowlistInvocation(
        policy.executable,
        policy.args || []
      );
      return await runTrackedProcess((cb) =>
        execFile(
          trusted.executablePath,
          trusted.args,
          {
            cwd: policy.normalizedCwd,
            timeout,
            shell: false,
            env: sanitizedEnv
          },
          cb
        )
      );
    }

    const lockedShellEnv: NodeJS.ProcessEnv =
      process.platform === 'win32'
        ? {
            ...sanitizedEnv,
            PATH: `${sanitizedEnv.SystemRoot || 'C:\\Windows'}\\System32;${sanitizedEnv.SystemRoot || 'C:\\Windows'}`,
            PATHEXT: '.COM;.EXE;.BAT;.CMD'
          }
        : {
            ...sanitizedEnv,
            PATH: '/usr/local/bin:/usr/bin:/bin'
          };

    return await runTrackedProcess((cb) =>
      exec(
        String(command),
        {
          cwd: policy.normalizedCwd,
          timeout,
          env: lockedShellEnv
        },
        cb
      )
    );
  }
}
