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

export interface IActionContext {
  requestedBy: string; // ej: 'BrainOS', 'User', 'Scheduler'
  workspacePath: string;
  timestamp: string;
  developerMode: boolean;
}

export interface IActionResult {
  actionId: string;
  status: ActionState;
  success: boolean;
  startTime?: string;
  endTime?: string;
  duration?: number; // ms
  output?: any;
  error?: string;
  metadata?: any;
}

export interface IAction {
  actionId: string;
  workspaceId: string;
  requestId?: string;
  planId?: string;
  goalId?: string;
  executorId: string; // ej: 'filesystem', 'shell', 'browser'
  name: string;
  description: string;
  status: ActionState;
  parameters: any;
  result?: IActionResult;
  createdAt: string;
  updatedAt: string;
  metadata: any;
}

export interface IActionExecutor {
  executorId: string;
  execute(action: IAction): Promise<any>;
}

export interface IActionRegistry {
  register(executor: IActionExecutor): void;
  deregister(executorId: string): void;
  resolve(executorId: string): IActionExecutor | undefined;
  listExecutors(): string[];
}

export interface IActionPipeline {
  execute(action: IAction): Promise<IActionResult>;
}

export interface IActionService {
  registerAction(actionData: Omit<IAction, 'actionId' | 'status' | 'createdAt' | 'updatedAt' | 'result'>): Promise<IAction>;
  executeAction(actionId: string): Promise<IActionResult>;
  cancelAction(actionId: string): Promise<boolean>;
  getAction(actionId: string): Promise<IAction | undefined>;
  listActions(workspaceId?: string): Promise<IAction[]>;
  getActiveActionsCount(): number;
  getAverageExecutionTime(): number;
}
