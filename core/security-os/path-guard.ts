import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';

export type PathOperation = 'read' | 'write' | 'delete' | 'list';

export interface ISafePathOptions {
  targetPath: string;
  workspacePath: string;
  authorizedRoots?: string[];
  authorizedReadFiles?: string[];
  authorizedWriteFiles?: string[];
  operation?: PathOperation;
  allowOutsideAuthorizedRoots?: boolean;
}

export interface ISafePathResult {
  resolvedPath: string;
  canonicalPath: string;
  matchedRoot: string;
  withinAuthorizedScope: boolean;
  exists: boolean;
}

const SYSTEM_BLOCKED_PATTERNS: ReadonlyArray<RegExp> = [
  /^[a-z]:\\windows([\\/]|$)/i,
  /^[a-z]:\\program files( \(x86\))?([\\/]|$)/i,
  /^[a-z]:\\programdata\\microsoft([\\/]|$)/i,
  /^[a-z]:\\recovery([\\/]|$)/i,
  /^[a-z]:\\system volume information([\\/]|$)/i,
  /^\/(etc|usr|bin|sbin|system|library|proc|sys|dev|boot|root)\b/i
];

const APP_SECRET_DIR_PATTERNS: ReadonlyArray<RegExp> = [
  /[\\/]appdata[\\/]roaming[\\/](alpha-addiction|alpha-genesis|electron)([\\/]|$)/i,
  /[\\/]appdata[\\/]local[\\/]programs[\\/]alpha([\\/]|$)/i,
  /[\\/]\.config[\\/]alpha-addiction([\\/]|$)/i,
  /[\\/]\.(alpha-data|personas)([\\/]|$)/i
];

const BROWSER_OR_KEY_DIR_PATTERNS: ReadonlyArray<RegExp> = [
  /[\\/]google[\\/]chrome[\\/]user data([\\/]|$)/i,
  /[\\/]microsoft[\\/]edge[\\/]user data([\\/]|$)/i,
  /[\\/]bravesoftware[\\/]brave-browser[\\/]user data([\\/]|$)/i,
  /[\\/]mozilla[\\/]firefox[\\/]profiles([\\/]|$)/i,
  /[\\/]\.(ssh|gnupg|aws|azure|kube)([\\/]|$)/i,
  /[\\/]\.config[\\/]gcloud([\\/]|$)/i,
  /[\\/]\.docker[\\/]config\.json$/i,
  /[\\/]\.git[\\/](config|credentials)$/i
];

const SENSITIVE_FILENAMES = new Set<string>([
  'auth-gate.json',
  'legal-consent.json',
  'telemetry-queue.json',
  'identities.json',
  'sessions.json',
  '.npmrc',
  '.pypirc',
  '.netrc',
  'id_rsa',
  'id_rsa.pub',
  'id_dsa',
  'id_ecdsa',
  'id_ed25519',
  'known_hosts'
]);

function normalizeForComparison(target: string): string {
  const normalized = path.resolve(target);
  return process.platform === 'win32' ? normalized.toLowerCase() : normalized;
}

function isWithinDirectory(rootDir: string, candidatePath: string): boolean {
  const normRoot = normalizeForComparison(rootDir).replace(/[\\/]+$/, '');
  const normTarget = normalizeForComparison(candidatePath);
  return normTarget === normRoot || normTarget.startsWith(normRoot + path.sep);
}

/**
 * Resuelve la ruta canónica real subiendo hasta el ancestro existente más cercano
 * para bloquear escapes mediante symlinks o junctions incluso antes de crear archivos nuevos.
 */
export function resolveCanonicalPath(targetPath: string): string {
  const abs = path.resolve(targetPath);
  const trailingSegments: string[] = [];
  let cursor = abs;

  while (!fs.existsSync(cursor)) {
    const parent = path.dirname(cursor);
    if (parent === cursor) {
      return abs;
    }
    trailingSegments.unshift(path.basename(cursor));
    cursor = parent;
  }

  let realBase = cursor;
  try {
    realBase = fs.realpathSync(cursor);
  } catch {
    realBase = path.resolve(cursor);
  }

  return trailingSegments.length > 0 ? path.join(realBase, ...trailingSegments) : realBase;
}

/**
 * Normaliza las carpetas autorizadas activas deduplicando rutas canónicas.
 */
export function buildAuthorizedRoots(workspacePath?: string, extraRoots?: string[]): string[] {
  const rawCandidates: string[] = [];
  if (workspacePath && workspacePath.trim()) {
    rawCandidates.push(workspacePath.trim());
  } else {
    rawCandidates.push(process.cwd());
  }

  if (Array.isArray(extraRoots)) {
    for (const item of extraRoots) {
      if (typeof item === 'string' && item.trim()) {
        rawCandidates.push(item.trim());
      }
    }
  }

  const seen = new Set<string>();
  const resolvedRoots: string[] = [];
  for (const candidate of rawCandidates) {
    const canonical = resolveCanonicalPath(candidate);
    const key = normalizeForComparison(canonical);
    if (!seen.has(key)) {
      seen.add(key);
      resolvedRoots.push(canonical);
    }
  }
  return resolvedRoots;
}

/**
 * Impide de forma determinista el acceso a archivos de entorno, claves, secretos o directorios críticos.
 */
export function assertNotBlockedSensitivePath(canonicalTarget: string, operation: PathOperation = 'read'): void {
  assertWindowsSafePathSyntax(canonicalTarget);

  // Bloquear rutas UNC / red Windows (\\servidor\recurso) o espacios de nombres \\?\
  if (/^\\\\/.test(canonicalTarget)) {
    throw new Error('Acceso denegado: no se permiten rutas de red UNC ni prefijos de dispositivo.');
  }

  for (const rx of SYSTEM_BLOCKED_PATTERNS) {
    if (rx.test(canonicalTarget)) {
      throw new Error(`Acceso denegado a directorio crítico del sistema: ${canonicalTarget}`);
    }
  }

  for (const rx of APP_SECRET_DIR_PATTERNS) {
    if (rx.test(canonicalTarget)) {
      throw new Error('Acceso denegado: carpeta interna protegida de configuración/sesión de Alpha.');
    }
  }

  for (const rx of BROWSER_OR_KEY_DIR_PATTERNS) {
    if (rx.test(canonicalTarget)) {
      throw new Error('Acceso denegado: almacenamiento de credenciales, claves o perfiles de navegador protegido.');
    }
  }

  const baseName = path.basename(canonicalTarget).toLowerCase();

  // .env.example solo puede leerse; cualquier otro .env* se bloquea por completo
  if (/^\.env(\..+)?$/i.test(baseName)) {
    if (!(operation === 'read' && baseName === '.env.example')) {
      throw new Error(`Acceso denegado: archivo de entorno protegido (${path.basename(canonicalTarget)}).`);
    }
  }

  if (/\.(pem|key|p12|pfx|kdbx|jks)$/i.test(baseName)) {
    throw new Error(`Acceso denegado: archivo criptográfico protegido (${path.basename(canonicalTarget)}).`);
  }

  if (SENSITIVE_FILENAMES.has(baseName)) {
    throw new Error(`Acceso denegado: archivo sensible protegido (${path.basename(canonicalTarget)}).`);
  }

  if (baseName === 'config.json' && /[\\/]appdata[\\/]/i.test(canonicalTarget)) {
    throw new Error('Acceso denegado: config.json protegido en AppData.');
  }
}

const IMMUTABLE_ALPHA_CORE_PATTERNS: ReadonlyArray<{ pattern: RegExp; label: string }> = [
  { pattern: /(?:^|[\\/])core[\\/]persona-engine(?:[\\/]|$)/i, label: 'core/persona-engine' },
  { pattern: /(?:^|[\\/])core[\\/]security-os(?:[\\/]|$)/i, label: 'core/security-os' },
  { pattern: /(?:^|[\\/])core[\\/]identity-os[\\/]auth-gate(?:[\\/]|$)/i, label: 'core/identity-os/auth-gate' },
  { pattern: /(?:^|[\\/])core[\\/]action-os[\\/]creator(?:[\\/]|$)/i, label: 'core/action-os/creator' },
  { pattern: /(?:^|[\\/])core[\\/]action-os[\\/]bridge(?:[\\/]|$)/i, label: 'core/action-os/bridge' },
  { pattern: /(?:^|[\\/])cloud[\\/]gateway(?:[\\/]|$)/i, label: 'cloud/gateway' },
  { pattern: /(?:^|[\\/])apps[\\/]desktop[\\/]main[\\/]ipc-security\.js$/i, label: 'apps/desktop/main/ipc-security.js' },
  { pattern: /(?:^|[\\/])apps[\\/]desktop[\\/]main[\\/]secret-vault\.js$/i, label: 'apps/desktop/main/secret-vault.js' },
  { pattern: /(?:^|[\\/])apps[\\/]desktop[\\/]preload\.js$/i, label: 'apps/desktop/preload.js' }
];

/**
 * Núcleo Inmutable de Alpha (B4): bloquea escritura o borrado desde herramientas runtime
 * sobre el código crítico de identidad, seguridad, IPC, bóveda o gateway, incluso cuando
 * el repositorio está seleccionado como workspace.
 */
export function assertNotImmutableAlphaCorePath(
  canonicalTarget: string,
  operation: PathOperation = 'read'
): void {
  if (operation !== 'write' && operation !== 'delete') return;
  assertWindowsSafePathSyntax(canonicalTarget);
  for (const rule of IMMUTABLE_ALPHA_CORE_PATTERNS) {
    if (rule.pattern.test(canonicalTarget)) {
      throw new Error(
        `Núcleo Inmutable de Alpha: por seguridad, Alpha no puede modificar ni eliminar "${path.basename(canonicalTarget)}" (${rule.label}).`
      );
    }
  }
}

function pickExistingUserFolder(segmentsList: string[][]): string {
  const home = os.homedir();
  for (const segs of segmentsList) {
    const candidate = path.join(home, ...segs);
    if (fs.existsSync(candidate)) return candidate;
  }
  return path.join(home, ...segmentsList[0]);
}

function expandKnownUserFolderShortcut(cleanTarget: string): string | null {
  const desktopMatch = /^(?:desktop|escritorio)[\\/](.+)$/i.exec(cleanTarget);
  if (desktopMatch) {
    return path.resolve(
      pickExistingUserFolder([['Desktop'], ['Escritorio'], ['OneDrive', 'Desktop'], ['OneDrive', 'Escritorio']]),
      desktopMatch[1]
    );
  }
  const docsMatch = /^(?:documents|documentos)[\\/](.+)$/i.exec(cleanTarget);
  if (docsMatch) {
    return path.resolve(
      pickExistingUserFolder([['Documents'], ['Documentos'], ['OneDrive', 'Documents'], ['OneDrive', 'Documentos']]),
      docsMatch[1]
    );
  }
  const downloadsMatch = /^(?:downloads|descargas)[\\/](.+)$/i.exec(cleanTarget);
  if (downloadsMatch) {
    return path.resolve(
      pickExistingUserFolder([['Downloads'], ['Descargas']]),
      downloadsMatch[1]
    );
  }
  return null;
}

export function isStandardUserRootOrHome(canonicalPath: string): boolean {
  const normalizedTarget = normalizeForComparison(canonicalPath);
  const home = os.homedir();
  const rootCandidates = [
    home,
    path.join(home, 'Desktop'),
    path.join(home, 'Escritorio'),
    path.join(home, 'OneDrive', 'Desktop'),
    path.join(home, 'OneDrive', 'Escritorio'),
    path.join(home, 'Documents'),
    path.join(home, 'Documentos'),
    path.join(home, 'OneDrive', 'Documents'),
    path.join(home, 'OneDrive', 'Documentos'),
    path.join(home, 'Downloads'),
    path.join(home, 'Descargas')
  ];
  return rootCandidates.some(
    (root) => normalizeForComparison(resolveCanonicalPath(root)) === normalizedTarget
  );
}

export function isWithinStandardPersonalFolder(canonicalPath: string): boolean {
  if (isStandardUserRootOrHome(canonicalPath)) return false;
  const home = os.homedir();
  const rootCandidates = [
    path.join(home, 'Desktop'),
    path.join(home, 'Escritorio'),
    path.join(home, 'OneDrive', 'Desktop'),
    path.join(home, 'OneDrive', 'Escritorio'),
    path.join(home, 'Documents'),
    path.join(home, 'Documentos'),
    path.join(home, 'OneDrive', 'Documents'),
    path.join(home, 'OneDrive', 'Documentos'),
    path.join(home, 'Downloads'),
    path.join(home, 'Descargas')
  ];
  return rootCandidates.some((root) => isWithinDirectory(resolveCanonicalPath(root), canonicalPath));
}

export function resolveCreateFolderTargetInput(rawPath: string, location?: string): string {
  const cleanTarget = String(rawPath || '').trim();
  const cleanLoc = String(location || '').trim().toLowerCase();
  if (!cleanTarget || cleanTarget === '.' || cleanTarget === './' || cleanTarget === '.\\') {
    throw new Error('Debes indicar el nombre o ruta de la carpeta que quieres crear.');
  }
  if (path.isAbsolute(cleanTarget)) {
    return path.resolve(cleanTarget);
  }
  const shortcut = expandKnownUserFolderShortcut(cleanTarget);
  if (shortcut) {
    return shortcut;
  }
  const stripped = cleanTarget.replace(/^[/\\]+/, '');
  if (cleanLoc === 'desktop' || cleanLoc === 'escritorio') {
    return path.resolve(
      pickExistingUserFolder([['Desktop'], ['Escritorio'], ['OneDrive', 'Desktop'], ['OneDrive', 'Escritorio']]),
      stripped
    );
  }
  if (cleanLoc === 'documents' || cleanLoc === 'documentos') {
    return path.resolve(
      pickExistingUserFolder([['Documents'], ['Documentos'], ['OneDrive', 'Documents'], ['OneDrive', 'Documentos']]),
      stripped
    );
  }
  if (cleanLoc === 'downloads' || cleanLoc === 'descargas') {
    return path.resolve(
      pickExistingUserFolder([['Downloads'], ['Descargas']]),
      stripped
    );
  }
  return cleanTarget;
}

export function combineProjectFolderAndTargetPath(
  targetPath: string,
  projectFolder?: string,
  expectedExt?: string
): string {
  let cleanTarget = String(targetPath || '').trim();
  if (!cleanTarget) return '';
  if (expectedExt && !cleanTarget.toLowerCase().endsWith(expectedExt.toLowerCase())) {
    cleanTarget += expectedExt;
  }
  const cleanProject = typeof projectFolder === 'string' ? projectFolder.trim() : '';
  if (
    cleanProject &&
    !path.isAbsolute(cleanTarget) &&
    !expandKnownUserFolderShortcut(cleanTarget)
  ) {
    return path.join(cleanProject, cleanTarget.replace(/^[/\\]+/, ''));
  }
  return cleanTarget;
}

/**
 * Resuelve y valida una ruta dentro de las carpetas autorizadas bloqueando `..`, rutas absolutas externas y symlinks.
 */
/**
 * Bloquea sintaxis Win32/NTFS ambigua usada para evadir filtros por extensión o nombre:
 * - Flujos alternativos de datos (ADS): `::$DATA`, `:$DATA` o cualquier `:` tras la letra de unidad.
 * - Puntos o espacios finales en segmentos de ruta (`archivo.js.`, `auth-gate.json. `).
 */
export function assertWindowsSafePathSyntax(targetPath: string): void {
  if (!targetPath || targetPath.includes('\0')) {
    throw new Error('Ruta inválida detectada por política de seguridad.');
  }
  if (/^\\\\/.test(targetPath)) {
    throw new Error('Acceso denegado: no se permiten rutas de red UNC.');
  }
  const withoutDrive = targetPath.replace(/^[A-Za-z]:/, '');
  if (withoutDrive.includes(':')) {
    throw new Error(
      'Acceso denegado: ruta inválida por flujo alternativo NTFS (ADS) o carácter ":" no permitido.'
    );
  }
  const segments = withoutDrive.split(/[/\\]+/).filter(Boolean);
  for (const seg of segments) {
    if (seg === '.' || seg === '..') continue;
    if (/[. ]$/.test(seg)) {
      throw new Error(
        'Acceso denegado: ruta inválida por puntos o espacios finales en un segmento de archivo o carpeta.'
      );
    }
  }
}

export function resolveSafeWorkspacePath(options: ISafePathOptions): ISafePathResult {
  const rawSansLeading = String(options.targetPath || '').replace(/^[\s\r\n]+|[\r\n]+$/g, '');
  const cleanTarget = rawSansLeading.trim();
  const operation: PathOperation = options.operation || 'read';

  if (!cleanTarget) {
    throw new Error('Debes especificar una ruta de archivo válida.');
  }
  assertWindowsSafePathSyntax(rawSansLeading);

  const authorizedRoots = buildAuthorizedRoots(options.workspacePath, options.authorizedRoots);
  const primaryRoot = authorizedRoots[0];

  // Expandir atajos "Desktop/...", "Documents/...", "Downloads/..." sujetos igualmente a contención en authorizedRoots
  const userShortcut = expandKnownUserFolderShortcut(cleanTarget);
  let candidateResolved: string;
  if (path.isAbsolute(cleanTarget)) {
    candidateResolved = path.resolve(cleanTarget);
  } else if (userShortcut) {
    candidateResolved = userShortcut;
  } else {
    candidateResolved = path.resolve(primaryRoot, cleanTarget.replace(/^[/\\]+/, ''));
  }

  const canonicalTarget = resolveCanonicalPath(candidateResolved);
  const normalizedAuthorizedFiles = new Set<string>(
    (Array.isArray(options.authorizedReadFiles) ? options.authorizedReadFiles : [])
      .filter((f): f is string => typeof f === 'string' && f.trim().length > 0)
      .map((f) => normalizeForComparison(resolveCanonicalPath(f)))
  );
  const normalizedAuthorizedWriteFiles = new Set<string>(
    (Array.isArray(options.authorizedWriteFiles) ? options.authorizedWriteFiles : [])
      .filter((f): f is string => typeof f === 'string' && f.trim().length > 0)
      .map((f) => normalizeForComparison(resolveCanonicalPath(f)))
  );
  const matchesAuthorizedReadFile =
    operation === 'read' && normalizedAuthorizedFiles.has(normalizeForComparison(canonicalTarget));
  const matchesAuthorizedWriteFile =
    operation === 'write' && normalizedAuthorizedWriteFiles.has(normalizeForComparison(canonicalTarget));

  // Proteger también contra symlinks que apunten fuera aunque el enlace esté dentro del workspace
  if (fs.existsSync(candidateResolved)) {
    try {
      const lstat = fs.lstatSync(candidateResolved);
      if (lstat.isSymbolicLink()) {
        const realLink = fs.realpathSync(candidateResolved);
        const linkInside = authorizedRoots.some((root) => isWithinDirectory(root, realLink));
        const linkIsAuthorizedReadFile =
          operation === 'read' && normalizedAuthorizedFiles.has(normalizeForComparison(realLink));
        const linkIsAuthorizedWriteFile =
          operation === 'write' && normalizedAuthorizedWriteFiles.has(normalizeForComparison(realLink));
        if (
          !linkInside &&
          !linkIsAuthorizedReadFile &&
          !linkIsAuthorizedWriteFile &&
          !options.allowOutsideAuthorizedRoots
        ) {
          throw new Error('Acceso denegado: enlace simbólico apunta fuera de las carpetas autorizadas.');
        }
      }
    } catch (err: any) {
      if (err?.message?.includes('Acceso denegado')) throw err;
    }
  }

  assertNotBlockedSensitivePath(canonicalTarget, operation);
  assertNotImmutableAlphaCorePath(canonicalTarget, operation);

  let matchedRoot = '';
  for (const root of authorizedRoots) {
    if (isWithinDirectory(root, candidateResolved) && isWithinDirectory(root, canonicalTarget)) {
      matchedRoot = root;
      break;
    }
  }

  const withinAuthorizedScope =
    Boolean(matchedRoot) || matchesAuthorizedReadFile || matchesAuthorizedWriteFile;
  if (!withinAuthorizedScope && !options.allowOutsideAuthorizedRoots) {
    throw new Error(
      `Acceso denegado: la ruta "${cleanTarget}" queda fuera del espacio autorizado (${primaryRoot}).`
    );
  }

  return {
    resolvedPath: candidateResolved,
    canonicalPath: canonicalTarget,
    matchedRoot:
      matchedRoot ||
      (matchesAuthorizedReadFile || matchesAuthorizedWriteFile
        ? path.dirname(canonicalTarget)
        : primaryRoot),
    withinAuthorizedScope,
    exists: fs.existsSync(canonicalTarget)
  };
}
