import { IMemoryCache, IMemoryEntry } from '../types';

export class MemoryCache implements IMemoryCache {
  private cache = new Map<string, { entry: IMemoryEntry; expiresAt: number }>();
  private hits = 0;
  private misses = 0;
  private defaultTtlMs = 60000; // 1 minuto por defecto

  public get(key: string): IMemoryEntry | null {
    const cached = this.cache.get(key);
    if (!cached) {
      this.misses++;
      return null;
    }

    if (Date.now() > cached.expiresAt) {
      this.cache.delete(key);
      this.misses++;
      return null;
    }

    this.hits++;
    return cached.entry;
  }

  public set(key: string, entry: IMemoryEntry, ttlMs?: number): void {
    const expiresAt = Date.now() + (ttlMs !== undefined ? ttlMs : this.defaultTtlMs);
    this.cache.set(key, { entry, expiresAt });
  }

  public delete(key: string): void {
    this.cache.delete(key);
  }

  public clear(): void {
    this.cache.clear();
    this.hits = 0;
    this.misses = 0;
  }

  public getStats(): { hits: number; misses: number; hitRatio: number } {
    const total = this.hits + this.misses;
    const hitRatio = total === 0 ? 0 : Number((this.hits / total).toFixed(4));
    return {
      hits: this.hits,
      misses: this.misses,
      hitRatio
    };
  }
}
