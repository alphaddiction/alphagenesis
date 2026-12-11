import { IFileWatcher } from '../contracts/types';
import { serviceRegistry } from '../../genesis-core/service-registry';
import * as fs from 'fs';
import * as path from 'path';

export class FileWatcher implements IFileWatcher {
  private watcher: fs.FSWatcher | null = null;
  private changeCallback: (() => Promise<void>) | null = null;

  constructor(onChangeTrigger?: () => Promise<void>) {
    if (onChangeTrigger) {
      this.changeCallback = onChangeTrigger;
    }
  }

  public async start(dirPath: string, workspaceId: string): Promise<void> {
    await this.stop();

    if (!fs.existsSync(dirPath)) return;

    try {
      // Usar fs.watch nativo con opción recursive
      this.watcher = fs.watch(dirPath, { recursive: true }, async (eventType, filename) => {
        if (!filename) return;
        
        // Ignorar cambios en dependencias
        if (
          filename.includes('node_modules') || 
          filename.includes('.git') || 
          filename.includes('.next') ||
          filename.includes('active_workspace') ||
          filename.includes('workspaces.json') ||
          filename.includes('memory.json')
        ) {
          return;
        }

        const fullPath = path.join(dirPath, filename);
        const relPath = filename.replace(/\\/g, '/');

        // Determinar si fue creado, modificado o eliminado de forma asíncrona y no bloqueante
        const exists = fs.existsSync(fullPath);

        if (!exists) {
          this.publishEvent('file:deleted', { workspaceId, path: relPath });
        } else {
          try {
            const stat = fs.statSync(fullPath);
            if (stat.isDirectory()) {
              this.publishEvent('directory:created', { workspaceId, path: relPath });
            } else {
              this.publishEvent('file:created', { workspaceId, path: relPath });
            }
          } catch (e) {
            // Error de carrera si el archivo se borró rápido
          }
        }

        // Ejecutar reindexación reactiva
        if (this.changeCallback) {
          await this.changeCallback();
        }
      });

      this.watcher.on('error', (err) => {
        // Silenciar excepciones cuando el directorio es borrado o se pierden privilegios
      });

      this.publishEvent('watcher:started', { workspaceId, path: dirPath });
    } catch (e: any) {
      console.error('[FileWatcher] Fallo al iniciar el observador reactivo:', e.message);
    }
  }

  public async stop(): Promise<void> {
    if (this.watcher) {
      this.watcher.close();
      this.watcher = null;
    }
  }

  private publishEvent(topic: string, payload: any): void {
    try {
      const eventBus = serviceRegistry.get<any>('core:event-bus');
      if (eventBus) {
        eventBus.publish(topic, payload);
      }
    } catch (e) {}
  }
}
