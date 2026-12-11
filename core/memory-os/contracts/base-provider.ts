import { IMemoryProvider, IMemoryEntry } from '../types';

export abstract class BaseMemoryProvider implements IMemoryProvider {
  public abstract id: string;

  public abstract save(entry: IMemoryEntry): Promise<void>;
  public abstract get(id: string): Promise<IMemoryEntry | null>;
  public abstract delete(id: string): Promise<boolean>;
  public abstract getAll(workspaceId: string): Promise<IMemoryEntry[]>;
}
