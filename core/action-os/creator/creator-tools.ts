import * as fs from 'fs';
import * as path from 'path';
import { execFile } from 'child_process';
import { promisify } from 'util';
import { CreatorAuthority } from './creator-authority';

const execFileAsync = promisify(execFile);

const FORBIDDEN_FILE_PATTERNS = [
  /(^|[\\/])\.env(\..+)?$/i,
  /\.pem$/i,
  /\.key$/i,
  /\.p12$/i,
  /(^|[\\/])dist[\\/]/i,
  /\.exe$/i,
  /\.blockmap$/i
];

function isSensitiveRelativePath(filePath: string): boolean {
  const clean = (filePath || '').trim().replace(/^"|"$/g, '');
  if (!clean) return false;
  if (/^\.env\.example$/i.test(path.basename(clean))) return false;
  return FORBIDDEN_FILE_PATTERNS.some((rx) => rx.test(clean));
}

async function runGit(args: string[], cwd: string, timeoutMs = 60000): Promise<{ stdout: string; stderr: string }> {
  const { stdout, stderr } = await execFileAsync('git', args, {
    cwd,
    timeout: timeoutMs,
    windowsHide: true,
    maxBuffer: 4 * 1024 * 1024
  });
  return {
    stdout: (stdout || '').trim(),
    stderr: (stderr || '').trim()
  };
}

function parsePorcelainPaths(porcelainOutput: string): string[] {
  return porcelainOutput
    .split(/\r?\n/)
    .filter((line) => line.trim().length > 0)
    .map((line) => {
      const body = line.slice(3).trim();
      const arrowIdx = body.indexOf(' -> ');
      return (arrowIdx >= 0 ? body.slice(arrowIdx + 4) : body).replace(/^"|"$/g, '');
    });
}

function computeNextSemver(current: string, bumpOrExplicit: string): string {
  const trimmed = (bumpOrExplicit || 'patch').trim().replace(/^v/i, '');
  if (/^\d+\.\d+\.\d+$/.test(trimmed)) {
    return trimmed;
  }

  const match = /^(\d+)\.(\d+)\.(\d+)/.exec((current || '0.1.0').trim());
  const major = match ? Number(match[1]) : 0;
  const minor = match ? Number(match[2]) : 1;
  const patch = match ? Number(match[3]) : 0;

  if (trimmed === 'major') return `${major + 1}.0.0`;
  if (trimmed === 'minor') return `${major}.${minor + 1}.0`;
  return `${major}.${minor}.${patch + 1}`;
}

export async function inspectCreatorGitStatus(workspacePath: string): Promise<any> {
  await CreatorAuthority.assertCreatorAuthorized(workspacePath, 'github');

  const statusOut = (await runGit(['status', '--porcelain'], workspacePath)).stdout;
  const branch = (await runGit(['branch', '--show-current'], workspacePath)).stdout || 'main';
  let lastCommit = 'Sin commits previos';
  try {
    lastCommit = (await runGit(['log', '-1', '--oneline'], workspacePath)).stdout || lastCommit;
  } catch {}

  let remotes = '';
  try {
    remotes = (await runGit(['remote', '-v'], workspacePath)).stdout;
  } catch {}

  const changedFiles = parsePorcelainPaths(statusOut);
  const blockedFiles = changedFiles.filter(isSensitiveRelativePath);

  return {
    branch,
    lastCommit,
    remotes: remotes || 'Sin remoto configurado',
    changedCount: changedFiles.length,
    changedFiles: changedFiles.slice(0, 60),
    securityCheck: {
      safeToCommit: blockedFiles.length === 0,
      blockedFiles
    }
  };
}

export async function publishCreatorUpdateToGithub(
  workspacePath: string,
  args: {
    mode?: 'push_code' | 'tag_release';
    commitMessage?: string;
    version?: string;
    remote?: string;
    branch?: string;
  }
): Promise<any> {
  await CreatorAuthority.assertCreatorAuthorized(workspacePath, 'github', { forceRemoteVerify: true });

  const mode = args?.mode === 'tag_release' ? 'tag_release' : 'push_code';
  const remote = (args?.remote || 'origin').trim();
  const branchArg = (args?.branch || '').trim();

  // 1. Verificar remoto configurado
  let remoteUrl = '';
  try {
    remoteUrl = (await runGit(['remote', 'get-url', remote], workspacePath)).stdout;
  } catch {
    throw new Error(
      `No existe el remoto Git "${remote}". Conecta primero tu repo: git remote add origin https://github.com/alphaddiction/alphagenesis.git`
    );
  }

  const detectedBranch =
    branchArg || (await runGit(['branch', '--show-current'], workspacePath)).stdout || 'main';

  // 2. Comprobación anti-secretos previa
  const initialPorcelain = (await runGit(['status', '--porcelain'], workspacePath)).stdout;
  const initialPaths = parsePorcelainPaths(initialPorcelain);
  const sensitiveFound = initialPaths.filter(isSensitiveRelativePath);
  if (sensitiveFound.length > 0) {
    throw new Error(
      `Publicación abortada por seguridad: se detectaron archivos sensibles sin ignorar (${sensitiveFound.join(', ')}). Revisa .gitignore antes de subir.`
    );
  }

  let nextVersion: string | null = null;
  let createdTag: string | null = null;

  // 3. Si es publicación de Release, incrementar package.json antes del commit
  if (mode === 'tag_release') {
    const pkgPath = path.join(workspacePath, 'package.json');
    const rawPkg = fs.readFileSync(pkgPath, 'utf8');
    const pkg = JSON.parse(rawPkg);
    nextVersion = computeNextSemver(pkg.version || '0.1.0', args?.version || 'patch');
    createdTag = `v${nextVersion}`;

    const existingTag = (await runGit(['tag', '-l', createdTag], workspacePath)).stdout;
    if (existingTag === createdTag) {
      throw new Error(`El tag ${createdTag} ya existe en este repositorio. Indica una versión nueva.`);
    }

    pkg.version = nextVersion;
    fs.writeFileSync(pkgPath, JSON.stringify(pkg, null, 2) + '\n', 'utf8');
  }

  // 4. Preparar staging y verificar de nuevo los archivos en stage
  await runGit(['add', '-A'], workspacePath);
  const stagedOut = (await runGit(['diff', '--cached', '--name-only'], workspacePath)).stdout;
  const stagedFiles = stagedOut
    .split(/\r?\n/)
    .map((f) => f.trim())
    .filter(Boolean);

  const stagedSensitive = stagedFiles.filter(isSensitiveRelativePath);
  if (stagedSensitive.length > 0) {
    await runGit(['reset', 'HEAD'], workspacePath).catch(() => {});
    throw new Error(
      `Publicación abortada: Git preparó archivos sensibles (${stagedSensitive.join(', ')}). Se revirtió el staging.`
    );
  }

  // 5. Commit si hay cambios en staging
  let commitCreated = false;
  const defaultMsg =
    mode === 'tag_release'
      ? `Release ${createdTag}`
      : 'Update Alpha Genesis improvements';
  const commitMessage = (args?.commitMessage || defaultMsg).trim().slice(0, 200);

  if (stagedFiles.length > 0) {
    await runGit(['commit', '-m', commitMessage], workspacePath);
    commitCreated = true;
  }

  const commitHash = (await runGit(['rev-parse', '--short', 'HEAD'], workspacePath)).stdout;

  // 6. Push de la rama al remoto
  await runGit(['push', '-u', remote, detectedBranch], workspacePath, 120000);

  // 7. Si es tag_release, crear y subir tag para disparar GitHub Actions Release
  if (mode === 'tag_release' && createdTag) {
    await runGit(['tag', '-a', createdTag, '-m', `Alpha Desktop ${createdTag}`], workspacePath);
    await runGit(['push', remote, createdTag], workspacePath, 120000);
  }

  return {
    published: true,
    mode,
    remote,
    remoteUrl,
    branch: detectedBranch,
    commitCreated,
    commitHash,
    commitMessage,
    stagedCount: stagedFiles.length,
    version: nextVersion,
    tag: createdTag,
    actionsNote:
      mode === 'tag_release'
        ? `Tag ${createdTag} subido a GitHub. El workflow CI/CD compilará Alpha-Setup-${nextVersion}.exe y lo publicará en Releases automáticamente.`
        : 'Código subido correctamente a GitHub sin generar nueva Release instalable.'
  };
}

export async function issueCloudAccessTokenAsCreator(
  workspacePath: string,
  args: {
    customToken?: string;
    plan?: 'free' | 'pro' | 'enterprise';
    role?: 'user' | 'admin';
    dailyLimit?: number;
    singleUseActivation?: boolean;
    note?: string;
  },
  fetchFn: typeof fetch = fetch
): Promise<any> {
  const { gatewayUrl, adminSecret } = await CreatorAuthority.assertCreatorAuthorized(workspacePath, 'tokens', {
    forceRemoteVerify: true
  });

  const response = await fetchFn(`${gatewayUrl}/v1/admin/tokens`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      'X-Alpha-Admin': adminSecret
    },
    body: JSON.stringify({
      customToken: args?.customToken,
      plan: args?.plan || 'pro',
      role: args?.role || 'user',
      dailyLimit: args?.dailyLimit,
      singleUseActivation: args?.singleUseActivation !== false,
      note: args?.note
    }),
    signal: AbortSignal.timeout(10000)
  });

  const data = (await response.json().catch(() => ({}))) as Record<string, any>;
  if (!response.ok || !data?.ok) {
    throw new Error(data?.error || `Error HTTP ${response.status} al emitir token en Cloudflare Gateway.`);
  }

  return {
    created: true,
    mode: data.mode,
    token: data.token,
    record: data.record
  };
}

export async function fetchCreatorTelemetryReports(
  workspacePath: string,
  fetchFn: typeof fetch = fetch
): Promise<any> {
  const { gatewayUrl, adminSecret } = await CreatorAuthority.assertCreatorAuthorized(workspacePath, 'tokens', {
    forceRemoteVerify: true
  });

  const response = await fetchFn(`${gatewayUrl}/v1/admin/telemetry`, {
    method: 'GET',
    headers: {
      'Content-Type': 'application/json',
      'X-Alpha-Admin': adminSecret
    },
    signal: AbortSignal.timeout(10000)
  });

  const data = (await response.json().catch(() => ({}))) as Record<string, any>;
  if (!response.ok || !data?.ok) {
    throw new Error(data?.error || `Error HTTP ${response.status} al leer telemetría de fallos.`);
  }

  return {
    kvConfigured: Boolean(data.kvConfigured),
    count: Array.isArray(data.reports) ? data.reports.length : 0,
    summary: data.summary || null,
    reports: Array.isArray(data.reports) ? data.reports : []
  };
}

export async function clearCreatorTelemetryReports(
  workspacePath: string,
  options?: { id?: string },
  fetchFn: typeof fetch = fetch
): Promise<any> {
  const { gatewayUrl, adminSecret } = await CreatorAuthority.assertCreatorAuthorized(workspacePath, 'tokens', {
    forceRemoteVerify: true
  });

  const suffix = options?.id ? `?id=${encodeURIComponent(options.id)}` : '';
  const response = await fetchFn(`${gatewayUrl}/v1/admin/telemetry${suffix}`, {
    method: 'DELETE',
    headers: {
      'Content-Type': 'application/json',
      'X-Alpha-Admin': adminSecret
    },
    signal: AbortSignal.timeout(10000)
  });

  const data = (await response.json().catch(() => ({}))) as Record<string, any>;
  if (!response.ok || !data?.ok) {
    throw new Error(data?.error || `Error HTTP ${response.status} al limpiar telemetría de fallos.`);
  }

  return {
    cleared: true,
    deletedCount: Number(data.deletedCount || 0)
  };
}
