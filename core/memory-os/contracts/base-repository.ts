import { IMemoryRepository, IMemoryEntry, MemoryCategory } from '../types';

export abstract class BaseMemoryRepository implements IMemoryRepository {
  public abstract save(entry: IMemoryEntry): Promise<void>;
  public abstract findById(id: string): Promise<IMemoryEntry | null>;
  public abstract delete(id: string): Promise<boolean>;
  public abstract findAll(options?: {
    workspaceId?: string;
    category?: MemoryCategory;
    page?: number;
    limit?: number;
    sortBy?: 'createdAt' | 'importance' | 'lastAccess';
    sortOrder?: 'asc' | 'desc';
  }): Promise<IMemoryEntry[]>;
}
