import { BaseMemoryRepository } from '../contracts/base-repository';
import { IMemoryRepository, IMemoryEntry, IMemoryProvider, MemoryCategory } from '../types';

export class MemoryRepository extends BaseMemoryRepository {
  private provider: IMemoryProvider;

  constructor(provider: IMemoryProvider) {
    super();
    this.provider = provider;
  }

  public async save(entry: IMemoryEntry): Promise<void> {
    await this.provider.save(entry);
  }

  public async findById(id: string): Promise<IMemoryEntry | null> {
    return this.provider.get(id);
  }

  public async delete(id: string): Promise<boolean> {
    return this.provider.delete(id);
  }

  public async findAll(options?: {
    workspaceId?: string;
    category?: MemoryCategory;
    page?: number;
    limit?: number;
    sortBy?: 'createdAt' | 'importance' | 'lastAccess';
    sortOrder?: 'asc' | 'desc';
  }): Promise<IMemoryEntry[]> {
    if (!options?.workspaceId) {
      return [];
    }

    let items = await this.provider.getAll(options.workspaceId);

    // Filtrar por categoría si se proporciona
    if (options.category) {
      items = items.filter(entry => entry.category === options.category);
    }

    // Ordenación
    const sortBy = options.sortBy || 'createdAt';
    const sortOrder = options.sortOrder || 'desc';

    items.sort((a, b) => {
      let valA: any = a[sortBy];
      let valB: any = b[sortBy];

      if (sortBy === 'createdAt' || sortBy === 'lastAccess') {
        valA = new Date(valA).getTime();
        valB = new Date(valB).getTime();
      }

      if (sortOrder === 'asc') {
        return valA > valB ? 1 : -1;
      } else {
        return valA < valB ? 1 : -1;
      }
    });

    // Paginación
    const page = options.page || 1;
    const limit = options.limit || 50;
    const startIndex = (page - 1) * limit;

    return items.slice(startIndex, startIndex + limit);
  }
}
