export interface IFileMetadata {
  fileId: string;
  workspaceId: string;
  path: string;
  name: string;
  extension: string;
  mimeType: string;
  size: number;
  checksum: string;
  createdAt: string;
  updatedAt: string;
  lastAccess: string;
  metadata: Record<string, any>;
}

export interface IFileProvider {
  readFile(filePath: string): Promise<string>;
  writeFile(filePath: string, content: string): Promise<void>;
  copy(src: string, dest: string): Promise<void>;
  move(src: string, dest: string): Promise<void>;
  delete(filePath: string): Promise<boolean>;
  exists(filePath: string): Promise<boolean>;
  createDirectory(dirPath: string): Promise<void>;
  readDirectory(dirPath: string): Promise<string[]>;
  stat(filePath: string): Promise<{
    size: number;
    isDirectory: boolean;
    createdAt: string;
    updatedAt: string;
  }>;
}

export interface IFileWatcher {
  start(dirPath: string, workspaceId: string): Promise<void>;
  stop(): Promise<void>;
}

export interface IFileIndexer {
  indexWorkspace(dirPath: string, workspaceId: string): Promise<IFileMetadata[]>;
  getFiles(workspaceId: string): Promise<IFileMetadata[]>;
  searchFiles(workspaceId: string, query: string): Promise<IFileMetadata[]>;
}

export interface IFileService {
  readFile(filePath: string): Promise<string>;
  writeFile(filePath: string, content: string): Promise<void>;
  copy(src: string, dest: string): Promise<void>;
  move(src: string, dest: string): Promise<void>;
  delete(filePath: string): Promise<boolean>;
  createDirectory(dirPath: string): Promise<void>;
  listDirectory(dirPath: string): Promise<IFileMetadata[]>;
  searchFiles(query: string): Promise<IFileMetadata[]>;
}
