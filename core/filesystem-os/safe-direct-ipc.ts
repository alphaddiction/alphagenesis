import * as path from 'path';
import { resolveSafeWorkspacePath } from '../security-os/path-guard';
import { emergencyModeManager } from '../security-os/emergency-mode';
import { timeMachineService } from '../security-os/time-machine';
import { SCRIPT_OR_BINARY_EXTENSIONS } from '../security-os/policy-engine';

export interface ISafeDirectFsWriteOptions {
  targetPath: string;
  content: string;
  workspacePath: string;
  authorizedRoots?: string[];
  writeFn?: (resolvedPath: string, content: string) => Promise<any>;
}

export interface ISafeDirectFsDeleteOptions {
  targetPath: string;
  workspacePath: string;
  authorizedRoots?: string[];
  deleteFn?: (resolvedPath: string) => Promise<any>;
}

export async function safeDirectFsWrite(options: ISafeDirectFsWriteOptions): Promise<any> {
  if (emergencyModeManager.isFrozen()) {
    throw new Error('Acción bloqueada: el Modo de Emergencia (Kill-Switch) está activo.');
  }

  const resolved = resolveSafeWorkspacePath({
    targetPath: options.targetPath,
    workspacePath: options.workspacePath,
    authorizedRoots: options.authorizedRoots,
    operation: 'write'
  });

  const ext = path.extname(resolved.canonicalPath).toLowerCase();
  if (SCRIPT_OR_BINARY_EXTENSIONS.has(ext)) {
    throw new Error(
      `Acceso denegado por política de seguridad: no se permite escribir archivos script o ejecutables (${ext}) mediante IPC directo.`
    );
  }

  timeMachineService.captureSnapshot({
    targetPath: resolved.canonicalPath,
    toolName: 'fs-write-file',
    summary: `Escritura directa IPC en ${path.basename(resolved.canonicalPath)}`,
    kind: 'pre_write'
  });

  if (options.writeFn) {
    return options.writeFn(resolved.resolvedPath, options.content);
  }
  // eslint-disable-next-line @typescript-eslint/no-var-requires
  const { filesystemOS } = require('../genesis-core');
  return filesystemOS.writeFile(resolved.resolvedPath, options.content);
}

export async function safeDirectFsDelete(options: ISafeDirectFsDeleteOptions): Promise<any> {
  if (emergencyModeManager.isFrozen()) {
    throw new Error('Acción bloqueada: el Modo de Emergencia (Kill-Switch) está activo.');
  }

  const resolved = resolveSafeWorkspacePath({
    targetPath: options.targetPath,
    workspacePath: options.workspacePath,
    authorizedRoots: options.authorizedRoots,
    operation: 'delete'
  });

  timeMachineService.captureSnapshot({
    targetPath: resolved.canonicalPath,
    toolName: 'fs-delete',
    summary: `Eliminación directa IPC de ${path.basename(resolved.canonicalPath)}`,
    kind: 'pre_write'
  });

  if (options.deleteFn) {
    return options.deleteFn(resolved.resolvedPath);
  }
  // eslint-disable-next-line @typescript-eslint/no-var-requires
  const { filesystemOS } = require('../genesis-core');
  return filesystemOS.delete(resolved.resolvedPath);
}
