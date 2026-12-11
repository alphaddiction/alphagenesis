import { IFileIndexer, IFileMetadata, IFileProvider } from '../contracts/types';
import * as path from 'path';

export class FileIndexer implements IFileIndexer {
  private provider: IFileProvider;
  private indexes = new Map<string, IFileMetadata[]>(); // workspaceId -> metadata[]

  constructor(provider: IFileProvider) {
    this.provider = provider;
  }

  public async indexWorkspace(dirPath: string, workspaceId: string): Promise<IFileMetadata[]> {
    const list: IFileMetadata[] = [];
    await this.scanDir(dirPath, dirPath, workspaceId, list);
    this.indexes.set(workspaceId, list);
    return list;
  }

  public async getFiles(workspaceId: string): Promise<IFileMetadata[]> {
    return this.indexes.get(workspaceId) || [];
  }

  public async searchFiles(workspaceId: string, query: string): Promise<IFileMetadata[]> {
    const all = await this.getFiles(workspaceId);
    if (!query) return all;
    
    const term = query.toLowerCase();
    return all.filter(f => 
      f.name.toLowerCase().includes(term) || 
      f.path.toLowerCase().includes(term) || 
      f.extension.toLowerCase().includes(term)
    );
  }

  private async scanDir(
    rootDir: string,
    currentDir: string,
    workspaceId: string,
    accumulator: IFileMetadata[]
  ): Promise<void> {
    try {
      const exists = await this.provider.exists(currentDir);
      if (!exists) return;

      const files = await this.provider.readDirectory(currentDir);
      
      for (const file of files) {
        // Ignorar dependencias gigantes y carpetas del sistema
        if (
          file === 'node_modules' || 
          file === '.git' || 
          file === '.next' || 
          file === 'dist' ||
          file === 'out'
        ) {
          continue;
        }

        const fullPath = path.join(currentDir, file);
        const stats = await this.provider.stat(fullPath);
        
        if (stats.isDirectory) {
          await this.scanDir(rootDir, fullPath, workspaceId, accumulator);
        } else {
          const extension = path.extname(file).toLowerCase();
          const name = path.basename(file);
          const relPath = path.relative(rootDir, fullPath).replace(/\\/g, '/');
          
          const meta: IFileMetadata = {
            fileId: `file_${Buffer.from(relPath + workspaceId).toString('base64').slice(0, 16)}`,
            workspaceId,
            path: relPath,
            name,
            extension,
            mimeType: this.resolveMimeType(extension),
            size: stats.size,
            checksum: `sha1_${stats.size}`,
            createdAt: stats.createdAt,
            updatedAt: stats.updatedAt,
            lastAccess: stats.updatedAt,
            metadata: {}
          };
          accumulator.push(meta);
        }
      }
    } catch (e) {
      // Ignorar fallas de carpetas inaccesibles
    }
  }

  private resolveMimeType(ext: string): string {
    const mimeMap: Record<string, string> = {
      '.txt': 'text/plain',
      '.html': 'text/html',
      '.css': 'text/css',
      '.js': 'application/javascript',
      '.ts': 'application/x-typescript',
      '.tsx': 'application/x-tsx',
      '.json': 'application/json',
      '.md': 'text/markdown',
      '.png': 'image/png',
      '.jpg': 'image/jpeg',
      '.jpeg': 'image/jpeg',
      '.gif': 'image/gif',
      '.pdf': 'application/pdf'
    };
    return mimeMap[ext] || 'application/octet-stream';
  }
}
