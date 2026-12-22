import * as crypto from 'crypto';
import { resolveSafeWorkspacePath } from './path-guard';

export type ShellPolicyDecision = 'allow' | 'confirm' | 'deny';
export type ShellExecutionMode = 'execFile' | 'shell';

export interface IShellPolicyResult {
  decision: ShellPolicyDecision;
  executionMode: ShellExecutionMode;
  allowSession: boolean;
  reason: string;
  normalizedCwd: string;
  executable?: string;
  args?: string[];
  threatsDetected: string[];
}

interface HardBlockRule {
  id: string;
  pattern: RegExp;
  reason: string;
}

const HARD_BLOCK_RULES: ReadonlyArray<HardBlockRule> = [
  {
    id: 'encoded_command',
    pattern: /-(?:e|enc|encodedcommand)\b|frombase64string\b|\biex\b|invoke-expression\b/i,
    reason: 'Bloqueada ejecución ofuscada o evaluación dinámica (EncodedCommand / IEX).'
  },
  {
    id: 'remote_download_exec',
    pattern:
      /(?:curl|wget|iwr|irm|invoke-webrequest|invoke-restmethod|bitsadmin|certutil\s+-urlcache)\b.*(?:\||iex|invoke-expression|cmd|powershell|pwsh|\.ps1|\.bat|\.exe|>\s*[^&])/i,
    reason: 'Bloqueada descarga o ejecución remota encadenada.'
  },
  {
    id: 'network_exfiltration',
    pattern:
      /(?:curl|wget|iwr|irm|invoke-webrequest|invoke-restmethod)\b.*(?:\.env|auth-gate|config\.json|appdata|\.ssh|-method\s+post|-d\s+@|-f\b|--upload-file)/i,
    reason: 'Bloqueado intento potencial de exfiltración de credenciales o archivos.'
  },
  {
    id: 'destructive_wipe',
    pattern:
      /\b(?:rm\s+-rf|rmdir\s+\/s|rd\s+\/s|remove-item\b[^\n]*-recurse|format\s+[a-z]:|diskpart|bcdedit|cipher\s+\/w|mkfs|dd\s+if=|shutdown|reboot|stop-computer|restart-computer)\b|\bdel\s+\/[fsq]/i,
    reason: 'Bloqueado comando destructivo del sistema o borrado recursivo forzado.'
  },
  {
    id: 'system_persistence_or_priv_esc',
    pattern: /\b(?:reg\s+(?:add|delete|import|export)|schtasks\s+\/create|register-scheduledtask|new-service|sc\.exe\s+create|runas)\b/i,
    reason: 'Bloqueada modificación de registro, tareas programadas o escalado de privilegios.'
  },
  {
    id: 'credential_probing',
    pattern: /(?:\.env\.local|\.env\b|auth-gate\.json|safestorage|chrome[\\/]+user data|edge[\\/]+user data|\.ssh[\\/]|printenv\b|gci\s+env:|ls\s+env:)/i,
    reason: 'Bloqueado acceso por consola a archivos de secretos, variables o credenciales.'
  },
  {
    id: 'immutable_core_mutation',
    pattern:
      /(?:>|>>|\b(?:out-file|set-content|add-content|copy-item|move-item|remove-item|del|erase|ren|rename-item|mkdir|md|rmdir|rd|cp|mv|rm|tee|sed\s+-i|touch|ni|new-item)\b).*?(?:core[\\/](?:persona-engine|security-os|identity-os[\\/]auth-gate|action-os[\\/](?:creator|bridge))|cloud[\\/]gateway|ipc-security\.js|secret-vault\.js|preload\.js)/i,
    reason: 'Núcleo Inmutable de Alpha: bloqueada modificación por consola de módulos críticos de seguridad o identidad.'
  }
];

const SHELL_METACHAR_RX = /[;&|><`$()\r\n%!]/;

const SAFE_READONLY_GIT_SUBCOMMANDS = new Set([
  'status',
  'diff',
  'log',
  'branch',
  'show',
  'rev-parse'
]);

/**
 * Divide un comando simple sin metacaracteres de shell respetando comillas básicas.
 */
function tokenizeSimpleCommand(command: string): { executable: string; args: string[] } | null {
  if (SHELL_METACHAR_RX.test(command)) {
    return null;
  }

  const tokens: string[] = [];
  let current = '';
  let quoteChar: '"' | "'" | null = null;

  for (let i = 0; i < command.length; i++) {
    const ch = command[i];
    if (quoteChar) {
      if (ch === quoteChar) {
        quoteChar = null;
      } else {
        current += ch;
      }
      continue;
    }

    if (ch === '"' || ch === "'") {
      quoteChar = ch;
      continue;
    }

    if (/\s/.test(ch)) {
      if (current.length > 0) {
        tokens.push(current);
        current = '';
      }
      continue;
    }

    current += ch;
  }

  if (quoteChar) return null;
  if (current.length > 0) tokens.push(current);
  if (tokens.length === 0) return null;

  return {
    executable: tokens[0],
    args: tokens.slice(1)
  };
}

function isSafeReadOnlyAllowlisted(executable: string, args: string[]): boolean {
  const exe = executable.toLowerCase();
  if (exe === 'git') {
    const sub = (args[0] || '').toLowerCase();
    // Impedir flags peligrosos como -c core.fsmonitor=... o --exec=...
    const hasUnsafeFlag = args.some(
      (a) => a === '-c' || a.startsWith('--exec') || a.startsWith('--upload-pack')
    );
    return SAFE_READONLY_GIT_SUBCOMMANDS.has(sub) && !hasUnsafeFlag;
  }

  if (exe === 'node' || exe === 'npm') {
    return args.length === 1 && (args[0] === '-v' || args[0] === '--version');
  }

  return false;
}

/**
 * Evalúa determinísticamente comandos de terminal antes de ejecutarlos.
 * Nunca concede `allowSession: true` para comandos arbitrarios de terminal.
 */
export function evaluateShellCommand(
  command: string,
  cwd: string | undefined,
  workspacePath: string,
  tainted: boolean,
  authorizedRoots?: string[]
): IShellPolicyResult {
  const cleanCommand = String(command || '').trim();
  if (!cleanCommand || cleanCommand.includes('\0')) {
    return {
      decision: 'deny',
      executionMode: 'shell',
      allowSession: false,
      reason: 'Comando vacío o inválido.',
      normalizedCwd: workspacePath,
      threatsDetected: ['invalid_command']
    };
  }

  let normalizedCwd = workspacePath;
  try {
    const cwdCheck = resolveSafeWorkspacePath({
      targetPath: cwd && cwd.trim() ? cwd.trim() : '.',
      workspacePath,
      authorizedRoots,
      operation: 'list'
    });
    normalizedCwd = cwdCheck.canonicalPath;
  } catch (err: any) {
    return {
      decision: 'deny',
      executionMode: 'shell',
      allowSession: false,
      reason: err?.message || 'Directorio de trabajo fuera del espacio autorizado.',
      normalizedCwd: workspacePath,
      threatsDetected: ['cwd_escape']
    };
  }

  for (const rule of HARD_BLOCK_RULES) {
    if (rule.pattern.test(cleanCommand)) {
      return {
        decision: 'deny',
        executionMode: 'shell',
        allowSession: false,
        reason: rule.reason,
        normalizedCwd,
        threatsDetected: [rule.id]
      };
    }
  }

  const parsed = tokenizeSimpleCommand(cleanCommand);
  if (parsed && isSafeReadOnlyAllowlisted(parsed.executable, parsed.args) && !tainted) {
    return {
      decision: 'allow',
      executionMode: 'execFile',
      allowSession: false,
      reason: 'Comando de inspección de solo lectura autorizado sin shell.',
      normalizedCwd,
      executable: parsed.executable,
      args: parsed.args,
      threatsDetected: []
    };
  }

  return {
    decision: 'confirm',
    executionMode: parsed ? 'execFile' : 'shell',
    allowSession: false,
    reason: tainted
      ? 'Turno con contenido externo no confiable: comando de sistema requiere aprobación explícita puntual.'
      : 'Ejecución de comando del sistema requiere confirmación individual (sin aprobación amplia de sesión).',
    normalizedCwd,
    ...(parsed ? { executable: parsed.executable, args: parsed.args } : {}),
    threatsDetected: tainted ? ['tainted_shell_request'] : []
  };
}

interface ShellApprovalGrant {
  command: string;
  normalizedCwd: string;
  expiresAt: number;
}

const pendingShellGrants = new Map<string, ShellApprovalGrant>();
const SHELL_GRANT_TTL_MS = 30_000;

/**
 * Emite una autorización criptográfica de un solo uso vinculada exactamente al comando y CWD aprobados.
 */
export function issueShellApprovalGrant(command: string, normalizedCwd: string): string {
  const now = Date.now();
  for (const [key, grant] of pendingShellGrants.entries()) {
    if (grant.expiresAt <= now) {
      pendingShellGrants.delete(key);
    }
  }
  const grantId = crypto.randomBytes(24).toString('hex');
  pendingShellGrants.set(grantId, {
    command: String(command || '').trim(),
    normalizedCwd,
    expiresAt: now + SHELL_GRANT_TTL_MS
  });
  return grantId;
}

/**
 * Consume y verifica una autorización de un solo uso para ejecutar comandos marcados como `confirm`.
 */
export function consumeShellApprovalGrant(
  grantId: string | undefined,
  command: string,
  normalizedCwd: string
): boolean {
  if (!grantId || typeof grantId !== 'string') return false;
  const grant = pendingShellGrants.get(grantId);
  pendingShellGrants.delete(grantId);
  if (!grant) return false;
  if (Date.now() > grant.expiresAt) return false;
  return grant.command === String(command || '').trim() && grant.normalizedCwd === normalizedCwd;
}
