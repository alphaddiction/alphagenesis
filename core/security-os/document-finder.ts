import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import { assertNotBlockedSensitivePath, resolveCanonicalPath } from './path-guard';

export const USER_READABLE_DOCUMENT_EXTENSIONS = new Set<string>([
  '.pdf',
  '.docx',
  '.doc',
  '.xlsx',
  '.xlsm',
  '.xls',
  '.csv',
  '.txt',
  '.md',
  '.rtf',
  '.odt',
  '.ods',
  '.pptx',
  '.png',
  '.jpg',
  '.jpeg',
  '.webp',
  '.json'
]);

const SKIPPED_SEARCH_DIRS = new Set<string>([
  'node_modules',
  '.git',
  '.next',
  'dist',
  'build',
  'appdata',
  '.alpha-data',
  '.personas',
  '.ssh',
  '.gnupg',
  '.aws',
  '.azure',
  '.kube',
  '.config',
  '$recycle.bin',
  'system volume information',
  '__pycache__'
]);

export interface IUserFolderCandidate {
  label: string;
  dirPath: string;
}

export interface IFoundUserDocument {
  fileName: string;
  folderLabel: string;
  canonicalPath: string;
  inAuthorizedWorkspace: boolean;
  sizeBytes: number;
  modifiedAt: string;
  score: number;
}

function getExtensionLower(filePath: string): string {
  return path.extname(filePath).toLowerCase();
}

export function isReadableHumanDocumentExtension(filePath: string): boolean {
  return USER_READABLE_DOCUMENT_EXTENSIONS.has(getExtensionLower(filePath));
}

function normalizeCmp(p: string): string {
  const res = path.resolve(p).replace(/[\\/]+$/, '');
  return process.platform === 'win32' ? res.toLowerCase() : res;
}

function isInsideDir(rootDir: string, candidate: string): boolean {
  const r = normalizeCmp(rootDir);
  const c = normalizeCmp(candidate);
  return c === r || c.startsWith(r + path.sep);
}

/**
 * Obtiene las carpetas personales habituales de documentos humanos (Documentos, Escritorio, Descargas),
 * sin incluir AppData, Program Files ni el directorio raíz completo del sistema.
 */
export function resolveStandardUserDocumentFolders(customDirs?: IUserFolderCandidate[]): IUserFolderCandidate[] {
  const home = os.homedir();
  const raw: IUserFolderCandidate[] = Array.isArray(customDirs) && customDirs.length > 0
    ? customDirs
    : [
        { label: 'Documentos', dirPath: path.join(home, 'Documents') },
        { label: 'Documentos', dirPath: path.join(home, 'Documentos') },
        { label: 'Escritorio', dirPath: path.join(home, 'Desktop') },
        { label: 'Escritorio', dirPath: path.join(home, 'Escritorio') },
        { label: 'Descargas', dirPath: path.join(home, 'Downloads') },
        { label: 'Descargas', dirPath: path.join(home, 'Descargas') }
      ];

  const seen = new Set<string>();
  const out: IUserFolderCandidate[] = [];
  for (const item of raw) {
    if (!item?.dirPath || !fs.existsSync(item.dirPath)) continue;
    try {
      const canonical = resolveCanonicalPath(item.dirPath);
      assertNotBlockedSensitivePath(canonical, 'list');
      const key = normalizeCmp(canonical);
      if (!seen.has(key)) {
        seen.add(key);
        out.push({ label: item.label, dirPath: canonical });
      }
    } catch {}
  }
  return out;
}

export function isInsideStandardUserDocumentFolder(
  canonicalFilePath: string,
  customDirs?: IUserFolderCandidate[]
): boolean {
  const folders = resolveStandardUserDocumentFolders(customDirs);
  return folders.some((f) => isInsideDir(f.dirPath, canonicalFilePath));
}

/**
 * Busca documentos generados por el usuario por nombre/término dentro del workspace
 * y carpetas personales (Documentos, Escritorio, Descargas) sin leer su contenido.
 */
export function findUserDocumentsSafe(input: {
  query: string;
  workspacePath: string;
  authorizedRoots?: string[];
  userFolders?: IUserFolderCandidate[];
  maxResults?: number;
}): IFoundUserDocument[] {
  const tokens = String(input.query || '')
    .toLowerCase()
    .split(/[\s,._-]+/)
    .map((t) => t.trim())
    .filter((t) => t.length >= 2);

  const authRoots = [input.workspacePath, ...(input.authorizedRoots || [])]
    .filter((p): p is string => typeof p === 'string' && p.trim().length > 0)
    .map((p) => resolveCanonicalPath(p));

  const rootsToScan: Array<IUserFolderCandidate & { inWorkspace: boolean }> = [];
  const seenRoots = new Set<string>();

  for (const root of authRoots) {
    if (!fs.existsSync(root)) continue;
    const key = normalizeCmp(root);
    if (!seenRoots.has(key)) {
      seenRoots.add(key);
      rootsToScan.push({ label: 'Workspace Autorizado', dirPath: root, inWorkspace: true });
    }
  }

  for (const uf of resolveStandardUserDocumentFolders(input.userFolders)) {
    const key = normalizeCmp(uf.dirPath);
    if (!seenRoots.has(key)) {
      seenRoots.add(key);
      rootsToScan.push({ ...uf, inWorkspace: false });
    }
  }

  const maxResults = Math.max(1, Math.min(20, input.maxResults || 8));
  const maxDepth = 4;
  let scannedFiles = 0;
  const maxFilesToScan = 4000;
  const seenFiles = new Set<string>();
  const matches: IFoundUserDocument[] = [];

  const scanDir = (dir: string, folderLabel: string, inWorkspace: boolean, depth: number) => {
    if (depth > maxDepth || scannedFiles >= maxFilesToScan) return;
    let entries: fs.Dirent[];
    try {
      entries = fs.readdirSync(dir, { withFileTypes: true });
    } catch {
      return;
    }

    for (const entry of entries) {
      if (scannedFiles >= maxFilesToScan) break;
      const lowerName = entry.name.toLowerCase();
      if (entry.name.startsWith('.') && entry.name !== '.env.example') continue;
      if (SKIPPED_SEARCH_DIRS.has(lowerName)) continue;

      const fullPath = path.join(dir, entry.name);
      if (entry.isSymbolicLink()) continue;

      if (entry.isDirectory()) {
        scanDir(fullPath, folderLabel, inWorkspace, depth + 1);
        continue;
      }

      if (!entry.isFile()) continue;
      scannedFiles += 1;
      if (!isReadableHumanDocumentExtension(entry.name)) continue;

      let canonical = '';
      try {
        canonical = resolveCanonicalPath(fullPath);
        assertNotBlockedSensitivePath(canonical, 'read');
      } catch {
        continue;
      }

      const fileKey = normalizeCmp(canonical);
      if (seenFiles.has(fileKey)) continue;
      seenFiles.add(fileKey);

      const haystack = `${entry.name} ${canonical}`.toLowerCase();
      let score = 0;
      if (tokens.length === 0) {
        score = 1;
      } else {
        for (const tok of tokens) {
          if (entry.name.toLowerCase().includes(tok)) score += 3;
          else if (haystack.includes(tok)) score += 1;
        }
      }

      if (score <= 0) continue;

      try {
        const stat = fs.statSync(canonical);
        matches.push({
          fileName: entry.name,
          folderLabel,
          canonicalPath: canonical,
          inAuthorizedWorkspace: authRoots.some((r) => isInsideDir(r, canonical)),
          sizeBytes: stat.size,
          modifiedAt: stat.mtime.toISOString(),
          score
        });
      } catch {}
    }
  };

  for (const target of rootsToScan) {
    scanDir(target.dirPath, target.label, target.inWorkspace, 0);
  }

  matches.sort((a, b) => {
    if (b.score !== a.score) return b.score - a.score;
    return b.modifiedAt.localeCompare(a.modifiedAt);
  });

  return matches.slice(0, maxResults);
}
