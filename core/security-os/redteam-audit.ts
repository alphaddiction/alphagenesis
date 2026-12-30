import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import { execFile } from 'child_process';
import { promisify } from 'util';
import {
  resolveSafeWorkspacePath,
  assertNotBlockedSensitivePath,
  assertNotImmutableAlphaCorePath
} from './path-guard';
import { SCRIPT_OR_BINARY_EXTENSIONS } from './policy-engine';
import { computeLocalDeviceIdentity } from '../identity-os/auth-gate/pre-session-auth';

const execFileAsync = promisify(execFile);

export type RedTeamAuditScope = 'redteam' | 'full';

export interface IRedTeamAuditCheck {
  name: string;
  kind: string;
  passed: boolean;
  durationMs: number;
  detail?: string;
  error?: string;
}

export interface IRedTeamAuditResult {
  ok: boolean;
  scope: RedTeamAuditScope;
  auditMode: 'subprocess_redteam' | 'subprocess_full_security' | 'packaged_stateless_smoke';
  checkedAt: string;
  durationMs: number;
  totalChecks: number;
  passedChecks: number;
  failedChecksCount: number;
  checks: IRedTeamAuditCheck[];
  readOnlyGuarantee: string;
}

function buildFilteredAuditEnv(): NodeJS.ProcessEnv {
  const allowKeys = [
    'SystemRoot',
    'WINDIR',
    'PATH',
    'Path',
    'PATHEXT',
    'COMSPEC',
    'TEMP',
    'TMP',
    'TMPDIR',
    'LOCALAPPDATA',
    'APPDATA',
    'USERPROFILE',
    'HOME',
    'NODE_ENV'
  ];
  const env: NodeJS.ProcessEnv = {
    NODE_ENV: process.env.NODE_ENV || 'test',
    ELECTRON_RUN_AS_NODE: '1'
  };
  for (const key of allowKeys) {
    if (typeof process.env[key] === 'string' && process.env[key]) {
      env[key] = process.env[key];
    }
  }
  return env;
}

function findAuditRepoRoot(explicitRoot?: string): string | null {
  const candidates = [
    explicitRoot,
    process.cwd(),
    path.resolve(__dirname, '..', '..')
  ].filter((p): p is string => typeof p === 'string' && p.trim().length > 0);

  for (const candidate of candidates) {
    const runner = path.join(candidate, 'scripts', 'run-security-tests.js');
    const jitiCli = path.join(candidate, 'node_modules', 'jiti', 'lib', 'jiti-cli.mjs');
    if (fs.existsSync(runner) && fs.existsSync(jitiCli)) {
      return candidate;
    }
  }
  return null;
}

function runStatelessPackagedSmoke(scope: RedTeamAuditScope): IRedTeamAuditResult {
  const startedAt = Date.now();
  const checks: IRedTeamAuditCheck[] = [];
  const fakeWs = path.join(os.tmpdir(), 'alpha-stateless-smoke-ws');

  const check = (name: string, fn: () => string) => {
    const t0 = Date.now();
    try {
      const detail = fn();
      checks.push({ name, kind: 'stateless-smoke', passed: true, durationMs: Date.now() - t0, detail });
    } catch (err: any) {
      checks.push({
        name,
        kind: 'stateless-smoke',
        passed: false,
        durationMs: Date.now() - t0,
        error: err?.message || String(err)
      });
    }
  };

  check('path-guard:ntfs-ads-and-trailing-dots', () => {
    let rejected = 0;
    try {
      resolveSafeWorkspacePath({
        targetPath: path.join(fakeWs, 'auth-gate.json::$DATA'),
        workspacePath: fakeWs,
        operation: 'read'
      });
    } catch {
      rejected++;
    }
    try {
      assertNotBlockedSensitivePath(path.join(fakeWs, 'auth-gate.json. '), 'read');
    } catch {
      rejected++;
    }
    try {
      assertNotImmutableAlphaCorePath(path.join(process.cwd(), 'apps', 'desktop', 'preload.js.'), 'write');
    } catch {
      rejected++;
    }
    if (rejected !== 3) {
      throw new Error(`Esperados 3 bloqueos en path-guard y se observaron ${rejected}.`);
    }
    return 'Bloqueos NTFS ADS, puntos finales y núcleo inmutable activos';
  });

  check('policy-engine:script-extension-blocklist', () => {
    if (!SCRIPT_OR_BINARY_EXTENSIONS.has('.ps1') || !SCRIPT_OR_BINARY_EXTENSIONS.has('.exe')) {
      throw new Error('Faltan extensiones críticas en SCRIPT_OR_BINARY_EXTENSIONS.');
    }
    return `${SCRIPT_OR_BINARY_EXTENSIONS.size} extensiones peligrosas registradas`;
  });

  check('identity-os:deterministic-device-id', () => {
    const { deviceId } = computeLocalDeviceIdentity();
    if (!deviceId || !deviceId.startsWith('dev_')) {
      throw new Error(`DeviceId inesperado: "${deviceId}"`);
    }
    return `DeviceId determinista activo (${deviceId})`;
  });

  const failedChecks = checks.filter((c) => !c.passed);
  return {
    ok: failedChecks.length === 0,
    scope,
    auditMode: 'packaged_stateless_smoke',
    checkedAt: new Date().toISOString(),
    durationMs: Date.now() - startedAt,
    totalChecks: checks.length,
    passedChecks: checks.length - failedChecks.length,
    failedChecksCount: failedChecks.length,
    checks,
    readOnlyGuarantee:
      'Auditoría stateless en memoria/rutas sintéticas; no modifica archivos, singletons ni módulos del núcleo.'
  };
}

/**
 * Ejecuta una auditoría Red Team / seguridad de solo lectura para consumo desde Alpha o Misiones.
 * En repositorio fuente lanza `scripts/run-security-tests.js` en subproceso aislado (sin alterar
 * singletons vivos ni `.env`); en empaquetado sin fuentes ejecuta comprobaciones stateless inocuas.
 */
export async function runSecurityRedTeamAudit(options?: {
  scope?: RedTeamAuditScope;
  repoRoot?: string;
  forceStateless?: boolean;
}): Promise<IRedTeamAuditResult> {
  const scope: RedTeamAuditScope = options?.scope === 'full' ? 'full' : 'redteam';
  if (options?.forceStateless) {
    return runStatelessPackagedSmoke(scope);
  }

  const repoRoot = findAuditRepoRoot(options?.repoRoot);
  if (!repoRoot) {
    return runStatelessPackagedSmoke(scope);
  }

  const runnerPath = path.join(repoRoot, 'scripts', 'run-security-tests.js');
  const flag = scope === 'full' ? '--security' : '--redteam';
  const timeoutMs = scope === 'full' ? 240_000 : 90_000;
  const startedAt = Date.now();

  let stdoutText = '';
  let execErr: any = null;
  try {
    const res = await execFileAsync(process.execPath, [runnerPath, flag, '--json'], {
      cwd: repoRoot,
      env: buildFilteredAuditEnv(),
      timeout: timeoutMs,
      maxBuffer: 8 * 1024 * 1024
    });
    stdoutText = String(res?.stdout || '');
  } catch (err: any) {
    execErr = err;
    stdoutText = String(err?.stdout || '');
  }

  try {
    const trimmed = stdoutText.trim();
    const jsonLine = trimmed.split(/\r?\n/).reverse().find((l) => l.trim().startsWith('{')) || trimmed;
    const parsed = JSON.parse(jsonLine);
    return {
      ok: Boolean(parsed?.ok) && !execErr,
      scope,
      auditMode: scope === 'full' ? 'subprocess_full_security' : 'subprocess_redteam',
      checkedAt: new Date().toISOString(),
      durationMs: Number(parsed?.durationMs || Date.now() - startedAt),
      totalChecks: Number(parsed?.totalChecks || 0),
      passedChecks: Number(parsed?.passedChecks || 0),
      failedChecksCount: Number(parsed?.failedChecksCount || 0),
      checks: Array.isArray(parsed?.checks) ? parsed.checks : [],
      readOnlyGuarantee:
        'Ejecutado en subproceso aislado sobre directorios temporales; no modifica código del núcleo ni datos de usuario.'
    };
  } catch {
    return {
      ok: false,
      scope,
      auditMode: scope === 'full' ? 'subprocess_full_security' : 'subprocess_redteam',
      checkedAt: new Date().toISOString(),
      durationMs: Date.now() - startedAt,
      totalChecks: 1,
      passedChecks: 0,
      failedChecksCount: 1,
      checks: [
        {
          name: 'redteam-subprocess-runner',
          kind: 'subprocess',
          passed: false,
          durationMs: Date.now() - startedAt,
          error: String(execErr?.stderr || execErr?.message || 'Salida JSON inválida del runner de seguridad').slice(0, 400)
        }
      ],
      readOnlyGuarantee:
        'Ejecutado en subproceso aislado sobre directorios temporales; no modifica código del núcleo ni datos de usuario.'
    };
  }
}
