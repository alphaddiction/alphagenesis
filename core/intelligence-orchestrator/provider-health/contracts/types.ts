export enum ModelHealthStatus {
  AVAILABLE = 'AVAILABLE',
  DEGRADED = 'DEGRADED',
  RATE_LIMITED = 'RATE_LIMITED',
  TEMPORARILY_UNAVAILABLE = 'TEMPORARILY_UNAVAILABLE',
  DISABLED = 'DISABLED'
}

export interface IModelHealth {
  provider: string;
  model: string;
  status: ModelHealthStatus;
  enabled: boolean;
  priority: number;
  lastSuccess?: string;
  lastFailure?: string;
  averageLatency: number;
  successRate: number;
  failureCount: number;
  lastError?: string;
  cooldownUntil?: string;
  metadata: any;
}

export interface IProviderHealth {
  provider: string;
  status: ModelHealthStatus;
  models: IModelHealth[];
  lastChecked: string;
}

export interface IProviderCapability {
  provider: string;
  supportedModels: string[];
  features: string[]; // ej: ['streaming', 'tools', 'vision']
}

export interface IProviderSelector {
  selectBestModel(category: string, complexity: string): { provider: string; model: string };
  getFallbackModel(currentProvider: string, currentModel: string): { provider: string; model: string } | undefined;
}

export interface IProviderHealthService {
  registerModelHealth(modelHealth: IModelHealth): Promise<void>;
  updateSuccess(provider: string, model: string, latencyMs: number): Promise<void>;
  updateFailure(provider: string, model: string, error: string): Promise<void>;
  getModelHealth(provider: string, model: string): Promise<IModelHealth | undefined>;
  listModelHealths(): Promise<IModelHealth[]>;
  listModelHealthsSync(): IModelHealth[];
  resetCooldowns(): Promise<void>;
}
