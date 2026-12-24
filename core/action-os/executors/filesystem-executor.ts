import { IActionExecutor, IAction } from '../contracts/types';
import { serviceRegistry } from '../../genesis-core/service-registry';

export class FilesystemExecutor implements IActionExecutor {
  public executorId = 'filesystem';

  public async execute(action: IAction): Promise<any> {
    const fsService = serviceRegistry.get<any>('core:filesystem-service');
    const {
      operation,
      path: filePath,
      content,
      authorizedReadFiles,
      authorizedWriteFiles,
      authorizedRoots
    } = action.parameters;

    if (!fsService) {
      throw new Error('[FilesystemExecutor] El servicio central de Filesystem OS no está registrado.');
    }

    switch (operation) {
      case 'read':
        return await fsService.readFile(filePath, authorizedReadFiles, authorizedRoots);
      case 'write':
        await fsService.writeFile(filePath, content || '', authorizedRoots, authorizedWriteFiles);
        return {
          success: true,
          path: filePath,
          bytesWritten: (content || '').length
        };
      case 'mkdir': {
        const fs = require('fs');
        const existedBefore = typeof filePath === 'string' && filePath.trim() ? fs.existsSync(filePath) : false;
        await fsService.createDirectory(filePath, authorizedRoots);
        return {
          success: true,
          path: filePath,
          created: !existedBefore
        };
      }
      case 'delete':
        const deleted = await fsService.delete(filePath);
        return { success: deleted };
      case 'list':
        return await fsService.listDirectory(filePath, authorizedRoots);
      default:
        throw new Error(`[FilesystemExecutor] Operación de sistema de archivos no soportada: "${operation}"`);
    }
  }
}
