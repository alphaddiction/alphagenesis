import { IMemoryEntry } from '../types';
import { serviceRegistry } from '../../genesis-core/service-registry';

function publish(topic: string, payload: any): void {
  try {
    const eventBus = serviceRegistry.get<any>('core:event-bus');
    if (eventBus) {
      eventBus.publish(topic, payload);
    }
  } catch (err) {
    // Ignorar si no está registrado
  }
}

export function emitMemoryCreated(entry: IMemoryEntry): void {
  publish('memory:created', { id: entry.id, category: entry.category, title: entry.title });
}

export function emitMemoryUpdated(entry: IMemoryEntry): void {
  publish('memory:updated', { id: entry.id, category: entry.category, title: entry.title });
}

export function emitMemoryDeleted(id: string): void {
  publish('memory:deleted', { id });
}

export function emitMemoryRead(entry: IMemoryEntry): void {
  publish('memory:read', { id: entry.id, category: entry.category });
}

export function emitMemoryCached(entry: IMemoryEntry): void {
  publish('memory:cached', { id: entry.id });
}

export function emitMemoryCacheMiss(id: string): void {
  publish('memory:cache-miss', { id });
}

export function emitMemorySearchExecuted(query: any, count: number): void {
  publish('memory:search-executed', { query, resultsCount: count });
}
