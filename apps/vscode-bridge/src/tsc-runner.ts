import { execFile } from 'child_process';
import * as fs from 'fs';
import * as path from 'path';

export interface ITscDiagnosticEntry {
  filePath: string;
  line: number;
  column: number;
  severity: 'error';
  source: 'tsc';
  message: string;
}

export interface ITscTypecheckResult {
  ran: boolean;
  ok: boolean;
  skippedReason?: string;
  tsconfigPath?: string;
  errorCount: number;
  errors: ITscDiagnosticEntry[];
  durationMs: number;
  command?: string;
}

export function isTypeScriptFilePath(filePath: string): boolean {
  return /\.(?:ts|tsx|mts|cts)$/i.test(String(filePath || '').trim());
}

function isWithinAnyBoundary(candidateDir: string, boundaries: string[]): boolean {
  if (!boundaries || boundaries.length === 0) return true;
  const normCand = process.platform === 'win32' ? candidateDir.toLowerCase() : candidateDir;
  return boundaries.some((b) => {
    const cleanB = (process.platform === 'win32' ? path.resolve(b).toLowerCase() : path.resolve(b)).replace(
      /[\\/]+$/,
      ''
    );
    return normCand === cleanB || normCand.startsWith(cleanB + path.sep);
  });
}

export function findNearestTsconfig(targetFilePath: string, boundaryRoots: string[] = []): string | null {
  const cleanFile = path.resolve(String(targetFilePath || '').trim());
  const normalizedBoundaries = (boundaryRoots || []).map((b) => {
    try {
      return fs.existsSync(b) ? fs.realpathSync(b) : path.resolve(b);
    } catch {
      return path.resolve(b);
    }
  });

  let cursor = fs.existsSync(cleanFile) && fs.statSync(cleanFile).isDirectory()
    ? cleanFile
    : path.dirname(cleanFile);

  for (let depth = 0; depth < 20; depth++) {
    if (normalizedBoundaries.length > 0 && !isWithinAnyBoundary(cursor, normalizedBoundaries)) {
      break;
    }
    if (path.basename(cursor).toLowerCase() === 'node_modules') {
      const up = path.dirname(cursor);
      if (up === cursor) break;
      cursor = up;
      continue;
    }
    const candidate = path.join(cursor, 'tsconfig.json');
    if (fs.existsSync(candidate) && fs.statSync(candidate).isFile()) {
      return candidate;
    }
    const parent = path.dirname(cursor);
    if (parent === cursor) break;
    cursor = parent;
  }

  for (const root of normalizedBoundaries) {
    const rootCandidate = path.join(root, 'tsconfig.json');
    if (fs.existsSync(rootCandidate) && fs.statSync(rootCandidate).isFile()) {
      return rootCandidate;
    }
  }

  return null;
}

export function findLocalTscBinPath(tsconfigDir: string, boundaryRoots: string[] = []): string | null {
  const candidates: string[] = [];
  let cursor = path.resolve(tsconfigDir);
  for (let depth = 0; depth < 12; depth++) {
    candidates.push(path.join(cursor, 'node_modules', 'typescript', 'bin', 'tsc'));
    const parent = path.dirname(cursor);
    if (parent === cursor) break;
    cursor = parent;
  }
  for (const root of boundaryRoots || []) {
    candidates.push(path.join(path.resolve(root), 'node_modules', 'typescript', 'bin', 'tsc'));
  }

  for (const candidate of candidates) {
    if (fs.existsSync(candidate) && fs.statSync(candidate).isFile()) {
      return candidate;
    }
  }
  return null;
}

export function parseTscCompilerOutput(
  rawOutput: string,
  tsconfigDir: string,
  maxItems = 25
): { items: ITscDiagnosticEntry[]; totalCount: number } {
  const lines = String(rawOutput || '')
    .replace(/\r\n/g, '\n')
    .split('\n');
  const parsed: ITscDiagnosticEntry[] = [];
  const diagRe = /^(.+?)\((\d+),(\d+)\):\s+(?:error|warning)\s+(TS\d+):\s*(.+)$/i;

  for (const line of lines) {
    const match = diagRe.exec(line.trim());
    if (!match) continue;
    const rawFile = match[1].trim();
    const resolvedFile = path.isAbsolute(rawFile)
      ? path.resolve(rawFile)
      : path.resolve(tsconfigDir, rawFile);
    parsed.push({
      filePath: resolvedFile,
      line: Math.max(1, Number(match[2]) || 1),
      column: Math.max(1, Number(match[3]) || 1),
      severity: 'error',
      source: 'tsc',
      message: `${match[4]}: ${match[5].trim()}`
    });
  }

  return {
    totalCount: parsed.length,
    items: parsed.slice(0, Math.max(1, maxItems))
  };
}

export async function executeSafeTscTypecheck(opts: {
  canonicalPath: string;
  workspaceFolders: string[];
  saveAfterEdit: boolean;
  explicitlyRequested?: boolean;
  settingEnabled?: boolean;
  timeoutMs?: number;
  maxItems?: number;
}): Promise<ITscTypecheckResult> {
  const startedAt = Date.now();
  const skip = (skippedReason: string): ITscTypecheckResult => ({
    ran: false,
    ok: true,
    skippedReason,
    errorCount: 0,
    errors: [],
    durationMs: Date.now() - startedAt
  });

  if (opts.explicitlyRequested === false) {
    return skip('disabled_by_caller');
  }

  const shouldRun = opts.explicitlyRequested === true || opts.settingEnabled === true;
  if (!shouldRun) {
    return skip('auto_typecheck_disabled');
  }

  const isTsFile = isTypeScriptFilePath(opts.canonicalPath);
  if (!isTsFile && opts.explicitlyRequested !== true) {
    return skip('not_typescript_file');
  }

  if (!opts.saveAfterEdit) {
    return skip('unsaved_buffer_uses_live_diagnostics');
  }

  const tsconfigPath = findNearestTsconfig(opts.canonicalPath, opts.workspaceFolders);
  if (!tsconfigPath) {
    return skip('tsconfig_not_found');
  }

  const tsconfigDir = path.dirname(tsconfigPath);
  const tscBin = findLocalTscBinPath(tsconfigDir, opts.workspaceFolders);
  if (!tscBin) {
    return skip('tsc_binary_not_found');
  }

  const args = [tscBin, '--noEmit', '-p', tsconfigPath, '--pretty', 'false'];
  const commandText = `node ${tscBin} --noEmit -p ${tsconfigPath}`;
  const env = process.versions && process.versions.electron
    ? { ...process.env, ELECTRON_RUN_AS_NODE: '1' }
    : process.env;

  return await new Promise<ITscTypecheckResult>((resolve) => {
    execFile(
      process.execPath,
      args,
      {
        cwd: tsconfigDir,
        env,
        timeout: opts.timeoutMs ?? 45000,
        maxBuffer: 4 * 1024 * 1024,
        windowsHide: true,
        shell: false
      },
      (error, stdout, stderr) => {
        const combined = `${String(stdout || '')}\n${String(stderr || '')}`.trim();
        const parsed = parseTscCompilerOutput(combined, tsconfigDir, opts.maxItems ?? 25);
        const exitOk = !error;
        const durationMs = Date.now() - startedAt;

        if (!exitOk && parsed.totalCount === 0 && combined) {
          resolve({
            ran: true,
            ok: false,
            tsconfigPath,
            errorCount: 1,
            errors: [
              {
                filePath: opts.canonicalPath,
                line: 1,
                column: 1,
                severity: 'error',
                source: 'tsc',
                message: combined.split('\n')[0].slice(0, 400)
              }
            ],
            durationMs,
            command: commandText
          });
          return;
        }

        resolve({
          ran: true,
          ok: exitOk && parsed.totalCount === 0,
          tsconfigPath,
          errorCount: parsed.totalCount,
          errors: parsed.items,
          durationMs,
          command: commandText
        });
      }
    );
  });
}
