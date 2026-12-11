import { IAuthenticationProvider } from '../types';

export abstract class BaseAuthProvider implements IAuthenticationProvider {
  public abstract id: string;

  public abstract authenticate(credentials: any): Promise<{ success: boolean; userId?: string; error?: string }>;
}
