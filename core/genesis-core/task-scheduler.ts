import { ITaskScheduler, ScheduledTask } from './types';

export class TaskScheduler implements ITaskScheduler {
  private tasks: ScheduledTask[] = [];
  private timers = new Map<string, NodeJS.Timeout>();
  private static instance: TaskScheduler;

  private constructor() {}

  public static getInstance(): TaskScheduler {
    if (!TaskScheduler.instance) {
      TaskScheduler.instance = new TaskScheduler();
    }
    return TaskScheduler.instance;
  }

  schedule(task: Omit<ScheduledTask, 'status' | 'retryCount'>): void {
    this.cancel(task.id);

    const fullTask: ScheduledTask = {
      ...task,
      status: 'idle',
      retryCount: 0,
    };

    this.tasks.push(fullTask);
    this.tasks.sort((a, b) => b.priority - a.priority);

    this.setupExecution(fullTask);
  }

  cancel(taskId: string): void {
    const timer = this.timers.get(taskId);
    if (timer) {
      clearTimeout(timer);
      this.timers.delete(taskId);
    }

    const task = this.tasks.find((t) => t.id === taskId);
    if (task) {
      task.status = 'cancelled';
    }
  }

  getTasks(): ScheduledTask[] {
    return this.tasks;
  }

  private setupExecution(task: ScheduledTask): void {
    if (task.status === 'cancelled') return;

    if (task.runAt) {
      const delay = task.runAt.getTime() - Date.now();
      if (delay <= 0) {
        this.executeTask(task);
      } else {
        const timer = setTimeout(() => {
          this.executeTask(task);
        }, delay);
        this.timers.set(task.id, timer);
      }
    } else if (task.intervalMs) {
      const timer = setTimeout(() => {
        this.executeRecurringTask(task);
      }, task.intervalMs);
      this.timers.set(task.id, timer);
    }
  }

  private async executeTask(task: ScheduledTask): Promise<void> {
    if (task.status === 'cancelled') return;

    task.status = 'running';
    try {
      await task.execute();
      task.status = 'success';
    } catch (err) {
      console.error(`[TaskScheduler] Error executing task "${task.id}":`, err);
      task.status = 'failed';
      
      const maxRetries = task.maxRetries || 0;
      if (task.retryCount! < maxRetries) {
        task.retryCount!++;
        console.log(`[TaskScheduler] Retrying task "${task.id}" (${task.retryCount}/${maxRetries})...`);
        
        const retryDelay = Math.pow(2, task.retryCount!) * 1000;
        const timer = setTimeout(() => {
          this.executeTask(task);
        }, retryDelay);
        this.timers.set(task.id, timer);
      }
    }
  }

  private async executeRecurringTask(task: ScheduledTask): Promise<void> {
    if (task.status === 'cancelled') return;

    task.status = 'running';
    try {
      await task.execute();
      task.status = 'success';
    } catch (err) {
      console.error(`[TaskScheduler] Error executing recurring task "${task.id}":`, err);
      task.status = 'failed';
    } finally {
      if ((task.status as string) !== 'cancelled' && task.intervalMs) {
        task.status = 'idle';
        const timer = setTimeout(() => {
          this.executeRecurringTask(task);
        }, task.intervalMs);
        this.timers.set(task.id, timer);
      }
    }
  }
}

export const taskScheduler = TaskScheduler.getInstance();
