import { IActionExecutor, IAction } from '../contracts/types';
import { serviceRegistry } from '../../genesis-core/service-registry';

export class FilesystemExecutor implements IActionExecutor {
  public executorId = 'filesystem';

  public async execute(action: IAction): Promise<any> {
    const fsService = serviceRegistry.get<any>('core:filesystem-service');
    const { operation, path: filePath, content } = action.parameters;

    if (!fsService) {
      throw new Error('[FilesystemExecutor] El servicio central de Filesystem OS no está registrado.');
    }

    switch (operation) {
      case 'read':
        return await fsService.readFile(filePath);
      case 'write':
        await fsService.writeFile(filePath, content || '');
        return { success: true, bytesWritten: (content || '').length };
      case 'delete':
        const deleted = await fsService.deleteFile(filePath);
        return { success: deleted };
      case 'list':
        return await fsService.listDirectory(filePath);
      default:
        throw new Error(`[FilesystemExecutor] Operación de sistema de archivos no soportada: "${operation}"`);
    }
  }
}
