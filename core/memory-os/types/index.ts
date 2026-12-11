export type MemoryCategory =
  | 'Conversation'
  | 'Preference'
  | 'Decision'
  | 'FileInsight'
  | 'Goal'
  | 'Task'
  | 'Knowledge'
  | 'Workspace'
  | 'System'
  | 'Temporary';

export interface IMemoryEntry {
  id: string;
  workspaceId: string;
  userId: string;
  category: MemoryCategory;
  title: string;
  content: string;
  tags: string[];
  metadata: any;
  createdAt: string;
  updatedAt: string;
  lastAccess: string;
  accessCount: number;
  importance: number; // 1-10
}

export interface IMemoryProvider {
  id: string; // ej: 'local_fs', 'semantic_pg'
  save(entry: IMemoryEntry): Promise<void>;
  get(id: string): Promise<IMemoryEntry | null>;
  delete(id: string): Promise<boolean>;
  getAll(workspaceId: string): Promise<IMemoryEntry[]>;
}

export interface IMemoryRepository {
  save(entry: IMemoryEntry): Promise<void>;
  findById(id: string): Promise<IMemoryEntry | null>;
  delete(id: string): Promise<boolean>;
  findAll(options?: {
    workspaceId?: string;
    category?: MemoryCategory;
    page?: number;
    limit?: number;
    sortBy?: 'createdAt' | 'importance' | 'lastAccess';
    sortOrder?: 'asc' | 'desc';
  }): Promise<IMemoryEntry[]>;
}

export interface IMemorySearch {
  search(
    entries: IMemoryEntry[],
    query: {
      text?: string;
      tags?: string[];
      category?: MemoryCategory;
      workspaceId?: string;
      dateFrom?: string;
      dateTo?: string;
    }
  ): IMemoryEntry[];
  searchRelevant?(
    entries: IMemoryEntry[],
    queryText: string,
    options?: {
      workspaceId?: string;
      categories?: MemoryCategory[];
      limit?: number;
    }
  ): IMemoryEntry[];
}

export interface IMemoryCache {
  get(key: string): IMemoryEntry | null;
  set(key: string, entry: IMemoryEntry, ttlMs?: number): void;
  delete(key: string): void;
  clear(): void;
  getStats(): { hits: number; misses: number; hitRatio: number };
}

export interface IMemoryService {
  createMemory(entryData: Omit<IMemoryEntry, 'createdAt' | 'updatedAt' | 'lastAccess' | 'accessCount'>): Promise<IMemoryEntry>;
  getMemory(id: string): Promise<IMemoryEntry | null>;
  updateMemory(id: string, updates: Partial<Omit<IMemoryEntry, 'id' | 'createdAt'>>): Promise<IMemoryEntry | null>;
  deleteMemory(id: string): Promise<boolean>;
  searchMemories(query: {
    text?: string;
    tags?: string[];
    category?: MemoryCategory;
    workspaceId?: string;
    dateFrom?: string;
    dateTo?: string;
  }): Promise<IMemoryEntry[]>;
  searchRelevantMemories(
    queryText: string,
    options?: {
      workspaceId?: string;
      categories?: MemoryCategory[];
      limit?: number;
    }
  ): Promise<IMemoryEntry[]>;
  getCacheStats(): { hits: number; misses: number; hitRatio: number };
  listMemories(workspaceId: string, category?: MemoryCategory): Promise<IMemoryEntry[]>;
}
