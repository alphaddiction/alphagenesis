import { IMemoryService, IMemoryEntry, IMemoryRepository, IMemoryCache, IMemorySearch, MemoryCategory } from '../types';
import { MemoryCache } from '../cache/memory-cache';
import { MemorySearch } from '../search/memory-search';
import {
  emitMemoryCreated,
  emitMemoryUpdated,
  emitMemoryDeleted,
  emitMemoryRead,
  emitMemoryCached,
  emitMemoryCacheMiss,
  emitMemorySearchExecuted
} from '../events/memory-events';
import { serviceRegistry } from '../../genesis-core/service-registry';
import { isEmotionalLabelOrDiagnosis } from '../../persona-engine/affective-cues';

const FORBIDDEN_EMOTIONAL_METADATA_KEYS = new Set([
  'emotion',
  'emotionalstate',
  'affectivestate',
  'affectivecues',
  'emotionlabel',
  'mood',
  'sentiment',
  'diagnosis'
]);

function stripAffectiveMetadata(meta?: Record<string, any>): Record<string, any> | undefined {
  if (!meta || typeof meta !== 'object') return meta;
  const cleaned: Record<string, any> = {};
  for (const [k, v] of Object.entries(meta)) {
    if (FORBIDDEN_EMOTIONAL_METADATA_KEYS.has(k.toLowerCase())) continue;
    cleaned[k] = v;
  }
  return cleaned;
}

export class MemoryService implements IMemoryService {
  private repository: IMemoryRepository;
  private cache: IMemoryCache;
  private searchEngine: IMemorySearch;

  constructor(repository: IMemoryRepository, cache?: IMemoryCache, searchEngine?: IMemorySearch) {
    this.repository = repository;
    this.cache = cache || new MemoryCache();
    this.searchEngine = searchEngine || new MemorySearch();
  }

  public async createMemory(
    entryData: Omit<IMemoryEntry, 'createdAt' | 'updatedAt' | 'lastAccess' | 'accessCount'>
  ): Promise<IMemoryEntry> {
    if (
      entryData.category !== 'Conversation' &&
      (isEmotionalLabelOrDiagnosis(entryData.title) || isEmotionalLabelOrDiagnosis(entryData.content))
    ) {
      throw new Error('Política de privacidad: no se permite guardar etiquetas emocionales ni diagnósticos en Memory OS.');
    }

    const start = Date.now();
    const now = new Date().toISOString();
    let workspaceId = entryData.workspaceId;
    if (!workspaceId) {
      try {
        const wsService = serviceRegistry.get<any>('core:workspace-service');
        const active = await wsService.getActiveWorkspace();
        if (active) {
          workspaceId = active.workspaceId;
        }
      } catch (e) {}
    }

    const sanitizedTags = Array.isArray(entryData.tags)
      ? entryData.tags.filter((t) => !/^(emotion|mood|affective|sentiment|diagnostico|etiqueta_emocional)/i.test(String(t || '').trim()))
      : [];

    const entry: IMemoryEntry = {
      ...entryData,
      tags: sanitizedTags,
      metadata: stripAffectiveMetadata(entryData.metadata),
      workspaceId: workspaceId || 'default_workspace',
      createdAt: now,
      updatedAt: now,
      lastAccess: now,
      accessCount: 1
    };

    try {
      await this.repository.save(entry);
      this.cache.set(entry.id, entry);
      
      emitMemoryCreated(entry);
      emitMemoryCached(entry);
      this.logInfo(`Memoria creada: "${entry.title}" (${entry.category})`);
      this.recordLatency(Date.now() - start);

      return entry;
    } catch (err: any) {
      this.logError(`Error al crear memoria: ${err.message}`);
      this.registerHealthError(err);
      throw err;
    }
  }

  public async getMemory(id: string): Promise<IMemoryEntry | null> {
    const start = Date.now();
    // 1. Intentar leer de caché
    const cached = this.cache.get(id);
    if (cached) {
      cached.lastAccess = new Date().toISOString();
      cached.accessCount++;
      
      emitMemoryRead(cached);
      this.logInfo(`Memoria leída (Cache Hit): "${cached.title}"`);
      this.recordLatency(Date.now() - start);
      return cached;
    }

    emitMemoryCacheMiss(id);

    // 2. Leer de persistencia
    try {
      const entry = await this.repository.findById(id);
      if (entry) {
        entry.lastAccess = new Date().toISOString();
        entry.accessCount++;
        
        // Actualizar persistencia y caché
        await this.repository.save(entry);
        this.cache.set(id, entry);
        
        emitMemoryRead(entry);
        emitMemoryCached(entry);
        this.logInfo(`Memoria leída (Cache Miss): "${entry.title}"`);
        this.recordLatency(Date.now() - start);
        return entry;
      }
      
      this.recordLatency(Date.now() - start);
      return null;
    } catch (err: any) {
      this.logError(`Error al recuperar memoria ${id}: ${err.message}`);
      this.registerHealthError(err);
      throw err;
    }
  }

  public async updateMemory(
    id: string,
    updates: Partial<Omit<IMemoryEntry, 'id' | 'createdAt'>>
  ): Promise<IMemoryEntry | null> {
    const start = Date.now();
    try {
      const entry = await this.getMemory(id);
      if (!entry) return null;

      if (
        entry.category !== 'Conversation' &&
        ((updates.title && isEmotionalLabelOrDiagnosis(updates.title)) ||
          (updates.content && isEmotionalLabelOrDiagnosis(updates.content)))
      ) {
        throw new Error('Política de privacidad: no se permite guardar etiquetas emocionales ni diagnósticos en Memory OS.');
      }

      const updatedEntry: IMemoryEntry = {
        ...entry,
        ...updates,
        metadata: updates.metadata ? stripAffectiveMetadata(updates.metadata) : entry.metadata,
        updatedAt: new Date().toISOString()
      };

      await this.repository.save(updatedEntry);
      this.cache.set(id, updatedEntry);

      emitMemoryUpdated(updatedEntry);
      this.logInfo(`Memoria actualizada: "${updatedEntry.title}"`);
      this.recordLatency(Date.now() - start);

      return updatedEntry;
    } catch (err: any) {
      this.logError(`Error al actualizar memoria ${id}: ${err.message}`);
      this.registerHealthError(err);
      throw err;
    }
  }

  public async deleteMemory(id: string): Promise<boolean> {
    const start = Date.now();
    try {
      const deleted = await this.repository.delete(id);
      this.cache.delete(id);
      
      if (deleted) {
        emitMemoryDeleted(id);
        this.logInfo(`Memoria eliminada: ${id}`);
      }
      
      this.recordLatency(Date.now() - start);
      return deleted;
    } catch (err: any) {
      this.logError(`Error al eliminar memoria ${id}: ${err.message}`);
      this.registerHealthError(err);
      throw err;
    }
  }

  public async searchMemories(query: {
    text?: string;
    tags?: string[];
    category?: MemoryCategory;
    workspaceId?: string;
    dateFrom?: string;
    dateTo?: string;
  }): Promise<IMemoryEntry[]> {
    const start = Date.now();
    let workspaceId = query.workspaceId;
    if (!workspaceId) {
      try {
        const wsService = serviceRegistry.get<any>('core:workspace-service');
        const active = await wsService.getActiveWorkspace();
        if (active) {
          workspaceId = active.workspaceId;
        }
      } catch (e) {}
    }
    if (!workspaceId) return [];

    const effectiveQuery = { ...query, workspaceId };

    try {
      // Para simular búsquedas eficientes en el LocalProvider, leemos todas las del workspace
      const allEntries = await this.repository.findAll({ workspaceId });
      const results = this.searchEngine.search(allEntries, effectiveQuery);

      emitMemorySearchExecuted(query, results.length);
      this.logInfo(`Búsqueda ejecutada. Criterios: ${JSON.stringify(query)}. Encontrados: ${results.length}`);
      this.recordLatency(Date.now() - start);

      return results;
    } catch (err: any) {
      this.logError(`Error al buscar memorias: ${err.message}`);
      this.registerHealthError(err);
      throw err;
    }
  }

  public getCacheStats(): { hits: number; misses: number; hitRatio: number } {
    return this.cache.getStats();
  }

  public async listMemories(workspaceId: string, category?: MemoryCategory): Promise<IMemoryEntry[]> {
    return this.repository.findAll({ workspaceId, category });
  }

  public async searchRelevantMemories(
    queryText: string,
    options?: {
      workspaceId?: string;
      categories?: MemoryCategory[];
      limit?: number;
    }
  ): Promise<IMemoryEntry[]> {
    const start = Date.now();
    let workspaceId = options?.workspaceId;
    if (!workspaceId) {
      try {
        const wsService = serviceRegistry.get<any>('core:workspace-service');
        const active = await wsService.getActiveWorkspace();
        if (active) workspaceId = active.workspaceId;
      } catch {}
    }
    if (!workspaceId) return [];

    try {
      const allEntries = await this.repository.findAll({ workspaceId, limit: 500 });
      const results = this.searchEngine.searchRelevant
        ? this.searchEngine.searchRelevant(allEntries, queryText, { ...options, workspaceId })
        : this.searchEngine.search(allEntries, { text: queryText, workspaceId }).slice(0, options?.limit || 8);

      emitMemorySearchExecuted({ text: queryText, workspaceId }, results.length);
      this.recordLatency(Date.now() - start);
      return results;
    } catch (err: any) {
      this.logError(`Error en búsqueda relevante de memorias: ${err.message}`);
      this.registerHealthError(err);
      return [];
    }
  }

  private logInfo(msg: string): void {
    try {
      const logger = serviceRegistry.get<any>('core:logger');
      if (logger) {
        logger.info('MemoryOS', msg);
      }
    } catch (e) {
      console.log(`[MemoryOS] [INFO] ${msg}`);
    }
  }

  private logError(msg: string): void {
    try {
      const logger = serviceRegistry.get<any>('core:logger');
      if (logger) {
        logger.error('MemoryOS', msg);
      }
    } catch (e) {
      console.error(`[MemoryOS] [ERROR] ${msg}`);
    }
  }

  private recordLatency(ms: number): void {
    try {
      const health = serviceRegistry.get<any>('core:health-monitor');
      if (health) {
        health.recordResponseTime('MemoryOS', ms);
      }
    } catch (e) {
      // Ignorar silenciosamente
    }
  }

  private registerHealthError(err: Error): void {
    try {
      const health = serviceRegistry.get<any>('core:health-monitor');
      if (health) {
        health.registerError('MemoryOS', err);
      }
    } catch (e) {
      // Ignorar silenciosamente
    }
  }
}
