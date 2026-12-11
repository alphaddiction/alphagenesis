import { IEventBus, IEvent, EventCallback, EventOptions } from './types';

interface Subscriber {
  callback: EventCallback;
  priority: number;
}

export class EventBus implements IEventBus {
  private subscribers = new Map<string, Subscriber[]>();
  private history: IEvent[] = [];
  private maxHistorySize = 100;
  private static instance: EventBus;

  private constructor() {}

  public static getInstance(): EventBus {
    if (!EventBus.instance) {
      EventBus.instance = new EventBus();
    }
    return EventBus.instance;
  }

  async publish<T>(
    topic: string,
    payload: T,
    options?: EventOptions
  ): Promise<void> {
    const event: IEvent<T> = {
      topic,
      payload,
      timestamp: new Date(),
      priority: options?.priority || 3,
    };

    // Registrar historial si es persistente o por defecto en memoria
    if (options?.persist !== false) {
      this.history.push(event);
      if (this.history.length > this.maxHistorySize) {
        this.history.shift();
      }
    }

    const subs = this.subscribers.get(topic) || [];
    if (subs.length === 0) return;

    // Ordenar suscriptores por prioridad descendente (mayor prioridad primero)
    const sortedSubs = [...subs].sort((a, b) => b.priority - a.priority);

    if (options?.async) {
      // Ejecución asíncrona: dispara todos los callbacks en paralelo
      Promise.all(
        sortedSubs.map(async (sub) => {
          try {
            await sub.callback(event);
          } catch (err) {
            console.error(`[EventBus] Error in async subscriber for topic "${topic}":`, err);
          }
        })
      ).catch((err) => {
        console.error(`[EventBus] Critical failure in async publish for "${topic}":`, err);
      });
    } else {
      // Ejecución síncrona: ejecuta en secuencia esperando que cada uno termine
      for (const sub of sortedSubs) {
        try {
          await sub.callback(event);
        } catch (err) {
          console.error(`[EventBus] Error in sync subscriber for topic "${topic}":`, err);
        }
      }
    }
  }

  subscribe<T>(
    topic: string,
    callback: EventCallback<T>,
    options?: { priority?: number }
  ): () => void {
    const priority = options?.priority !== undefined ? options.priority : 3;
    const subs = this.subscribers.get(topic) || [];
    
    subs.push({ callback: callback as EventCallback, priority });
    this.subscribers.set(topic, subs);

    // Retorna función para desuscribirse
    return () => {
      const currentSubs = this.subscribers.get(topic) || [];
      const updatedSubs = currentSubs.filter(
        (sub) => sub.callback !== callback
      );
      if (updatedSubs.length === 0) {
        this.subscribers.delete(topic);
      } else {
        this.subscribers.set(topic, updatedSubs);
      }
    };
  }

  getHistory(): IEvent[] {
    return this.history;
  }
}

export const eventBus = EventBus.getInstance();
