import { IAction, IActionResult, ActionState } from '../contracts/types';

export class Action implements IAction {
  public actionId: string;
  public workspaceId: string;
  public requestId?: string;
  public planId?: string;
  public goalId?: string;
  public executorId: string;
  public name: string;
  public description: string;
  public status: ActionState;
  public parameters: any;
  public result?: IActionResult;
  public createdAt: string;
  public updatedAt: string;
  public metadata: any;

  constructor(data: Omit<IAction, 'actionId' | 'status' | 'createdAt' | 'updatedAt' | 'result'>) {
    this.actionId = `act_${Date.now()}_${Math.random().toString(36).substring(2, 7)}`;
    this.workspaceId = data.workspaceId;
    this.requestId = data.requestId;
    this.planId = data.planId;
    this.goalId = data.goalId;
    this.executorId = data.executorId;
    this.name = data.name;
    this.description = data.description;
    this.status = ActionState.Pending;
    this.parameters = data.parameters || {};
    this.createdAt = new Date().toISOString();
    this.updatedAt = new Date().toISOString();
    this.metadata = data.metadata || {};
  }
}
