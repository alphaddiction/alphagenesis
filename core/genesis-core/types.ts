export enum ModuleState {
  Registered = 'Registered',
  Loading = 'Loading',
  Initializing = 'Initializing',
  Ready = 'Ready',
  Paused = 'Paused',
  Restarting = 'Restarting',
  Stopping = 'Stopping',
  Stopped = 'Stopped',
  Failed = 'Failed',
}

export interface IModule {
  id: string;
  dependencies: string[];
  state: ModuleState;
  
  onRegister?(): Promise<void>;
  onLoad?(): Promise<void>;
  onInitialize?(): Promise<void>;
  onStart?(): Promise<void>;
  onPause?(): Promise<void>;
  onResume?(): Promise<void>;
  onStop?(): Promise<void>;
  onDestroy?(): Promise<void>;
}

export interface IServiceRegistry {
  register<T>(serviceId: string, service: T): void;
  get<T>(serviceId: string): T;
  has(serviceId: string): boolean;
  deregister(serviceId: string): void;
  clear(): void;
  listKeys(): string[];
}

export interface IEvent<T = any> {
  topic: string;
  payload: T;
  timestamp: Date;
  priority?: number;
}

export type EventCallback<T = any> = (event: IEvent<T>) => void | Promise<void>;

export interface EventOptions {
  priority?: number;
  async?: boolean;
  persist?: boolean;
}

export interface IEventBus {
  publish<T>(topic: string, payload: T, options?: EventOptions): Promise<void>;
  subscribe<T>(topic: string, callback: EventCallback<T>, options?: { priority?: number }): () => void;
  getHistory?(): IEvent[];
}

export enum LogLevel {
  Debug = 'Debug',
  Info = 'Info',
  Warning = 'Warning',
  Error = 'Error',
  Critical = 'Critical',
}

export interface ILogger {
  debug(context: string, message: string, ...args: any[]): void;
  info(context: string, message: string, ...args: any[]): void;
  warn(context: string, message: string, ...args: any[]): void;
  error(context: string, message: string, ...args: any[]): void;
  critical(context: string, message: string, ...args: any[]): void;
}

export interface IConfigManager {
  get<T>(key: string, defaultValue?: T): T;
  getModuleConfig<T>(moduleId: string, defaultValue?: T): T;
  set(key: string, value: any): Promise<void>;
  setModuleConfig(moduleId: string, config: any): Promise<void>;
  onChange(key: string, callback: (newValue: any) => void): () => void;
}

export interface ScheduledTask {
  id: string;
  name: string;
  execute: () => Promise<void> | void;
  cronExpression?: string; // Por ejemplo, standard cron o un intervalo
  intervalMs?: number; // Para tareas periódicas basadas en milisegundos
  runAt?: Date; // Para tareas futuras de una sola vez
  priority: number; // Mayor es más prioritario
  maxRetries?: number;
  retryCount?: number;
  status: 'idle' | 'running' | 'success' | 'failed' | 'cancelled';
}

export interface ITaskScheduler {
  schedule(task: Omit<ScheduledTask, 'status' | 'retryCount'>): void;
  cancel(taskId: string): void;
  getTasks(): ScheduledTask[];
}

export interface ModuleHealth {
  moduleId: string;
  state: ModuleState;
  dependenciesOk: boolean;
  errorsCount: number;
  lastResponseTimeMs?: number;
}

export interface IHealthMonitor {
  getMemoryUsage(): { rss: number; heapTotal: number; heapUsed: number; external: number };
  getCpuUsage(): Promise<{ system: number; process: number }>;
  getModuleHealth(moduleId: string): ModuleHealth | null;
  getAllModulesHealth(): ModuleHealth[];
  registerError(moduleId: string, error: Error | string): void;
  recordResponseTime(moduleId: string, ms: number): void;
}

export interface ILifecycleManager {
  transitionTo(moduleId: string, newState: ModuleState): Promise<void>;
  getModuleState(moduleId: string): ModuleState;
  registerModule(module: IModule): void;
  getModules(): IModule[];
  getModule(moduleId: string): IModule | null;
}

export interface IModuleLoader {
  loadModules(modules: IModule[]): Promise<void>;
}

export interface IBootManager {
  boot(): Promise<boolean>;
  getBootProgress(): number;
  getBootLogs(): string[];
}

export interface IPluginLoader {
  loadPlugin(pluginPath: string): Promise<boolean>;
}

export interface OrchestratorDecisionLog {
  timestamp: string;
  userPromptLength: number;
  classifiedCategory: string;
  calculatedComplexity: 'Baja' | 'Media' | 'Alta';
  selectedProvider: string;
  selectedModel: string;
  latencyMs: number;
  reason: string;
  success: boolean;
  fallbackUsed: boolean;
  tokensUsed?: number;
  costEstimate?: number;
  error?: string;
}

export interface IIntelligenceOrchestrator {
  classifyPrompt(prompt: string): { category: string; complexity: 'Baja' | 'Media' | 'Alta' };
  selectModel(category: string, complexity: 'Baja' | 'Media' | 'Alta'): { provider: string; model: string };
  executeChatInference(
    prompt: string,
    history: any[],
    aiProviderAdapter: (provider: string, model: string, userMessage: string, history: any[]) => Promise<any>
  ): Promise<{ response: string; latencyMs: number; provider: string; model: string; fallbackUsed: boolean }>;
  getDecisionHistory(): OrchestratorDecisionLog[];
}

export enum ActionState {
  Pending = 'Pending',
  Validating = 'Validating',
  Authorized = 'Authorized',
  Queued = 'Queued',
  Running = 'Running',
  Paused = 'Paused',
  Retrying = 'Retrying',
  Completed = 'Completed',
  Failed = 'Failed',
  Cancelled = 'Cancelled',
  Timeout = 'Timeout',
}

export interface IAction {
  id: string;
  name: string;
  description: string;
  category: string;
  workspace: string;
  requiredPermissions: string[];
  priority: number;
  state: ActionState;
  result?: any;
  startTime?: string;
  endTime?: string;
  timeoutMs: number;
  cancellable: boolean;
  errors?: string[];
  maxRetries?: number;
  retryCount?: number;
}

export interface IActionAdapter {
  id: string;
  execute(action: IAction): Promise<any>;
}

export interface IActionOS {
  registerAdapter(adapter: IActionAdapter): void;
  deregisterAdapter(adapterId: string): void;
  dispatch(action: Omit<IAction, 'state' | 'retryCount' | 'errors'>): Promise<IAction>;
  cancel(actionId: string): Promise<boolean>;
  getQueue(): IAction[];
  getHistory(): IAction[];
}
