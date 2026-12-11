import { IProviderHealthService, IModelHealth, ModelHealthStatus } from '../contracts/types';
import { healthRepository } from '../repositories/health-repository';
import { eventBus } from '../../../genesis-core/event-bus';

export class ProviderHealthService implements IProviderHealthService {
  private cache = new Map<string, IModelHealth>();

  constructor() {
    this.initializeDefaultModels().catch(console.error);
  }

  private async initializeDefaultModels() {
    const persisted = await healthRepository.readHealths();
    
    // Modelos por defecto si no hay nada guardado
    const defaultModels: IModelHealth[] = [
      {
        provider: 'gemini',
        model: 'gemini-2.5-flash',
        status: ModelHealthStatus.AVAILABLE,
        enabled: true,
        priority: 1,
        averageLatency: 400,
        successRate: 100,
        failureCount: 0,
        metadata: {}
      },
      {
        provider: 'gemini',
        model: 'gemini-1.5-flash',
        status: ModelHealthStatus.AVAILABLE,
        enabled: true,
        priority: 2,
        averageLatency: 500,
        successRate: 100,
        failureCount: 0,
        metadata: {}
      },
      {
        provider: 'gemini',
        model: 'gemini-2.0-flash-exp',
        status: ModelHealthStatus.AVAILABLE,
        enabled: true,
        priority: 3,
        averageLatency: 450,
        successRate: 100,
        failureCount: 0,
        metadata: {}
      },
      {
        provider: 'gemini',
        model: 'gemini-1.5-pro',
        status: ModelHealthStatus.AVAILABLE,
        enabled: true,
        priority: 4,
        averageLatency: 800,
        successRate: 100,
        failureCount: 0,
        metadata: {}
      }
    ];

    for (const model of defaultModels) {
      const key = `${model.provider}:${model.model}`;
      const found = persisted.find(p => `${p.provider}:${p.model}` === key);
      if (found) {
        this.cache.set(key, found);
      } else {
        this.cache.set(key, model);
      }
    }

    // Guardar estado inicial
    await healthRepository.writeHealths(Array.from(this.cache.values()));
  }

  public async registerModelHealth(modelHealth: IModelHealth): Promise<void> {
    const key = `${modelHealth.provider}:${modelHealth.model}`;
    this.cache.set(key, modelHealth);
    await healthRepository.writeHealths(Array.from(this.cache.values()));
  }

  public async updateSuccess(provider: string, model: string, latencyMs: number): Promise<void> {
    const key = `${provider}:${model}`;
    const health = this.cache.get(key) || {
      provider,
      model,
      status: ModelHealthStatus.AVAILABLE,
      enabled: true,
      priority: 99,
      averageLatency: 0,
      successRate: 100,
      failureCount: 0,
      metadata: {}
    };

    const oldStatus = health.status;
    health.status = ModelHealthStatus.AVAILABLE;
    health.lastSuccess = new Date().toISOString();
    health.failureCount = 0;
    health.cooldownUntil = undefined;
    health.averageLatency = health.averageLatency === 0 
      ? latencyMs 
      : Math.round((health.averageLatency * 4 + latencyMs) / 5);
    health.successRate = Math.min(100, health.successRate + 5);

    this.cache.set(key, health);
    await healthRepository.writeHealths(Array.from(this.cache.values()));

    if (oldStatus !== ModelHealthStatus.AVAILABLE) {
      eventBus.publish('provider:recovered', { provider, model, status: health.status });
    }
  }

  public async updateFailure(provider: string, model: string, error: string): Promise<void> {
    const key = `${provider}:${model}`;
    const health = this.cache.get(key) || {
      provider,
      model,
      status: ModelHealthStatus.AVAILABLE,
      enabled: true,
      priority: 99,
      averageLatency: 0,
      successRate: 100,
      failureCount: 0,
      metadata: {}
    };

    health.lastFailure = new Date().toISOString();
    health.failureCount += 1;
    health.lastError = error;
    health.successRate = Math.max(0, health.successRate - 10);

    const errLower = error.toLowerCase();
    let cooldownSeconds = 15;

    if (errLower.includes('quota') || errLower.includes('exhausted') || errLower.includes('rate_limit') || errLower.includes('429')) {
      health.status = ModelHealthStatus.RATE_LIMITED;
      cooldownSeconds = 60; // 60s cooldown para rate limit
      eventBus.publish('model:rate-limited', { provider, model, error });
    } else if (errLower.includes('api_key') || errLower.includes('invalid_api') || errLower.includes('auth')) {
      health.status = ModelHealthStatus.DISABLED;
      health.enabled = false;
      cooldownSeconds = 999999; // Deshabilitado permanentemente
      eventBus.publish('provider:unavailable', { provider, model, error });
    } else if (errLower.includes('timeout') || errLower.includes('network') || errLower.includes('fetch')) {
      health.status = ModelHealthStatus.TEMPORARILY_UNAVAILABLE;
      cooldownSeconds = 15;
      eventBus.publish('provider:unavailable', { provider, model, error });
    } else {
      health.status = ModelHealthStatus.DEGRADED;
      cooldownSeconds = 10;
    }

    health.cooldownUntil = new Date(Date.now() + cooldownSeconds * 1000).toISOString();
    this.cache.set(key, health);
    await healthRepository.writeHealths(Array.from(this.cache.values()));
  }

  public async getModelHealth(provider: string, model: string): Promise<IModelHealth | undefined> {
    const key = `${provider}:${model}`;
    const health = this.cache.get(key);
    if (!health) return undefined;

    // Verificar si el cooldown expiró
    if (health.cooldownUntil && new Date().toISOString() > health.cooldownUntil) {
      health.status = ModelHealthStatus.AVAILABLE;
      health.cooldownUntil = undefined;
      this.cache.set(key, health);
      await healthRepository.writeHealths(Array.from(this.cache.values()));
      eventBus.publish('provider:recovered', { provider, model, status: health.status });
    }

    return health;
  }

  public async listModelHealths(): Promise<IModelHealth[]> {
    // Re-evaluar todos los cooldowns expirados
    const healths = Array.from(this.cache.values());
    const now = new Date().toISOString();
    let changed = false;

    for (const h of healths) {
      if (h.cooldownUntil && now > h.cooldownUntil) {
        h.status = ModelHealthStatus.AVAILABLE;
        h.cooldownUntil = undefined;
        this.cache.set(`${h.provider}:${h.model}`, h);
        changed = true;
        eventBus.publish('provider:recovered', { provider: h.provider, model: h.model, status: h.status });
      }
    }

    if (changed) {
      await healthRepository.writeHealths(Array.from(this.cache.values()));
    }

    return Array.from(this.cache.values());
  }

  public listModelHealthsSync(): IModelHealth[] {
    const healths = Array.from(this.cache.values());
    const now = new Date().toISOString();
    let changed = false;

    for (const h of healths) {
      if (h.cooldownUntil && now > h.cooldownUntil) {
        h.status = ModelHealthStatus.AVAILABLE;
        h.cooldownUntil = undefined;
        this.cache.set(`${h.provider}:${h.model}`, h);
        changed = true;
        setTimeout(() => {
          eventBus.publish('provider:recovered', { provider: h.provider, model: h.model, status: h.status });
        }, 0);
      }
    }

    if (changed) {
      healthRepository.writeHealths(Array.from(this.cache.values())).catch(console.error);
    }

    return Array.from(this.cache.values());
  }

  public async resetCooldowns(): Promise<void> {
    for (const [key, h] of this.cache.entries()) {
      if (h.status !== ModelHealthStatus.DISABLED) {
        h.status = ModelHealthStatus.AVAILABLE;
        h.cooldownUntil = undefined;
        this.cache.set(key, h);
      }
    }
    await healthRepository.writeHealths(Array.from(this.cache.values()));
  }
}
export const providerHealthService = new ProviderHealthService();
