import { IServiceRegistry } from './types';

export class ServiceRegistry implements IServiceRegistry {
  private services = new Map<string, any>();
  private static instance: ServiceRegistry;

  private constructor() {}

  public static getInstance(): ServiceRegistry {
    if (!ServiceRegistry.instance) {
      ServiceRegistry.instance = new ServiceRegistry();
    }
    return ServiceRegistry.instance;
  }

  register<T>(serviceId: string, service: T): void {
    if (this.services.has(serviceId)) {
      console.warn(`[ServiceRegistry] Service "${serviceId}" is already registered. Overwriting.`);
    }
    this.services.set(serviceId, service);
  }

  get<T>(serviceId: string): T {
    const service = this.services.get(serviceId);
    if (!service) {
      throw new Error(`[ServiceRegistry] Service "${serviceId}" not found in registry.`);
    }
    return service as T;
  }

  has(serviceId: string): boolean {
    return this.services.has(serviceId);
  }

  deregister(serviceId: string): void {
    this.services.delete(serviceId);
  }

  clear(): void {
    this.services.clear();
  }

  listKeys(): string[] {
    return Array.from(this.services.keys());
  }
}

export const serviceRegistry = ServiceRegistry.getInstance();
