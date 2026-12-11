import { serviceRegistry } from '../genesis-core/service-registry';
import { LocalFileProvider } from './providers/local-file-provider';
import { FileIndexer } from './indexing/file-indexer';
import { FileWatcher } from './watchers/file-watcher';
import { FilesystemService } from './services/filesystem-service';

const provider = new LocalFileProvider();
const indexer = new FileIndexer(provider);

// Watcher reactivo con callback asíncrono para actualizar el indexador automáticamente
const watcher = new FileWatcher(async () => {
  try {
    const active = await serviceRegistry.get<any>('core:workspace-service')?.getActiveWorkspace();
    if (active) {
      await indexer.indexWorkspace(active.configuration?.path || process.cwd(), active.workspaceId);
    }
  } catch (e) {}
});

export const filesystemOS = new FilesystemService(provider, indexer, watcher);

// Auto-registro dinámico
serviceRegistry.register('core:filesystem-service', filesystemOS);

// Inicializar el servicio de forma diferida
filesystemOS.initialize().catch(err => {
  console.error('[FilesystemOS] Error en inicialización tardía:', err);
});
