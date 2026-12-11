import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';

/**
 * Resuelve el directorio de datos local de Alpha de forma portable entre equipos y SO,
 * evitando rutas absolutas fijadas a un usuario concreto.
 */
export function resolveAlphaDataDir(...subpaths: string[]): string {
  const baseAppData =
    process.env.APPDATA ||
    (process.platform === 'darwin'
      ? path.join(os.homedir(), 'Library', 'Application Support')
      : path.join(os.homedir(), '.config'));

  const candidates = [
    path.join(baseAppData, 'alpha-addiction', ...subpaths),
    path.join(process.cwd(), '.alpha-data', ...subpaths)
  ];

  for (const dir of candidates) {
    try {
      if (!fs.existsSync(dir)) {
        fs.mkdirSync(dir, { recursive: true });
      }
      fs.accessSync(dir, fs.constants.W_OK);
      return dir;
    } catch {
      // Probar siguiente ruta con permisos de escritura
    }
  }

  return path.join(os.tmpdir(), 'alpha-addiction', ...subpaths);
}
