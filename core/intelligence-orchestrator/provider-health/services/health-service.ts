import { IProviderHealthService, IModelHealth, ModelHealthStatus } from '../contracts/types';
import { healthRepository } from '../repositories/health-repository';
import { eventBus } from '../../../genesis-core/event-bus';

const RETIRED_GEMINI_MODELS = new Set(['gemini-1.5-flash', 'gemini-1.5-pro', 'gemini-2.0-flash-exp']);

export class ProviderHealthService implements IProviderHealthService {
  private cache = new Map<string, IModelHealth>();

  constructor() {
    this.seedDefaultModelsSync();
  }

  private getDefaultModels(): IModelHealth[] {
    return [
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
        model: 'gemini-2.0-flash',
        status: ModelHealthStatus.AVAILABLE,
        enabled: true,
        priority: 2,
        averageLatency: 450,
        successRate: 100,
        failureCount: 0,
        metadata: {}
      },
      {
        provider: 'gemini',
        model: 'gemini-2.5-flash-lite',
        status: ModelHealthStatus.AVAILABLE,
        enabled: true,
        priority: 3,
        averageLatency: 350,
        successRate: 100,
        failureCount: 0,
        metadata: {}
      },
      {
        provider: 'gemini',
        model: 'gemini-2.5-pro',
        status: ModelHealthStatus.AVAILABLE,
        enabled: true,
        priority: 4,
        averageLatency: 900,
        successRate: 100,
        failureCount: 0,
        metadata: {}
      },
      {
        provider: 'gemini',
        model: 'gemini-3.5-flash',
        status: ModelHealthStatus.AVAILABLE,
        enabled: true,
        priority: 5,
        averageLatency: 380,
        successRate: 100,
        failureCount: 0,
        metadata: {}
      },
      {
        provider: 'gemini',
        model: 'gemini-3.5-flash-lite',
        status: ModelHealthStatus.AVAILABLE,
        enabled: true,
        priority: 6,
        averageLatency: 280,
        successRate: 100,
        failureCount: 0,
        metadata: {}
      },
      {
        provider: 'gemini',
        model: 'gemini-flash-latest',
        status: ModelHealthStatus.AVAILABLE,
        enabled: true,
        priority: 7,
        averageLatency: 400,
        successRate: 100,
        failureCount: 0,
        metadata: {}
      },
      {
        provider: 'gemini',
        model: 'gemini-flash-lite-latest',
        status: ModelHealthStatus.AVAILABLE,
        enabled: true,
        priority: 8,
        averageLatency: 300,
        successRate: 100,
        failureCount: 0,
        metadata: {}
      }
    ];
  }

  private seedDefaultModelsSync(): void {
    const persisted = healthRepository.readHealthsSync();
    const defaultModels = this.getDefaultModels();

    for (const model of defaultModels) {
      const key = `${model.provider}:${model.model}`;
      const found = persisted.find((p) => `${p.provider}:${p.model}` === key);
      if (found && !RETIRED_GEMINI_MODELS.has(found.model)) {
        const shouldHealDisabled = found.status === ModelHealthStatus.DISABLED || !found.enabled;
        this.cache.set(key, {
          ...found,
          priority: model.priority,
          enabled: true,
          ...(shouldHealDisabled ? { status: ModelHealthStatus.AVAILABLE, cooldownUntil: undefined } : {})
        });
      } else {
        this.cache.set(key, { ...model });
      }
    }

    for (const retired of RETIRED_GEMINI_MODELS) {
      this.cache.delete(`gemini:${retired}`);
    }

    // Persistir limpieza si no existía, tenía modelos obsoletos o bloqueos heredados
    const hadRetiredOrDisabled = persisted.some(
      (p) => RETIRED_GEMINI_MODELS.has(p.model) || p.status === ModelHealthStatus.DISABLED || !p.enabled
    );
    if (persisted.length === 0 || hadRetiredOrDisabled) {
      healthRepository.writeHealths(Array.from(this.cache.values())).catch(() => {});
    }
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
    } else if (errLower.includes('api_key') || errLower.includes('invalid_api') || errLower.includes('autenticación') || errLower.includes('auth')) {
      health.status = ModelHealthStatus.TEMPORARILY_UNAVAILABLE;
      cooldownSeconds = 10;
      eventBus.publish('provider:unavailable', { provider, model, error });
    } else if (
      errLower.includes('503') ||
      errLower.includes('502') ||
      errLower.includes('504') ||
      errLower.includes('500') ||
      errLower.includes('no está disponible') ||
      errLower.includes('unavailable') ||
      errLower.includes('overloaded') ||
      errLower.includes('high demand') ||
      errLower.includes('timeout') ||
      errLower.includes('network') ||
      errLower.includes('fetch') ||
      errLower.includes('no permitido') ||
      errLower.includes('404')
    ) {
      health.status = ModelHealthStatus.TEMPORARILY_UNAVAILABLE;
      cooldownSeconds = errLower.includes('no permitido') || errLower.includes('404') ? 180 : 25;
      eventBus.publish('provider:unavailable', { provider, model, error });
    } else {
      health.status = ModelHealthStatus.DEGRADED;
      cooldownSeconds = 15;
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
      h.enabled = true;
      h.status = ModelHealthStatus.AVAILABLE;
      h.cooldownUntil = undefined;
      this.cache.set(key, h);
    }
    await healthRepository.writeHealths(Array.from(this.cache.values()));
  }
}
export const providerHealthService = new ProviderHealthService();
