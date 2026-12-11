import { IConfigManager } from './types';

export class ConfigManager implements IConfigManager {
  private globalConfig: Record<string, any> = {};
  private workspaceConfig: Record<string, any> = {};
  private userConfig: Record<string, any> = {};
  private moduleConfigs = new Map<string, Record<string, any>>();
  private listeners = new Map<string, Array<(newValue: any) => void>>();
  private static instance: ConfigManager;

  private constructor() {}

  public static getInstance(): ConfigManager {
    if (!ConfigManager.instance) {
      ConfigManager.instance = new ConfigManager();
    }
    return ConfigManager.instance;
  }

  get<T>(key: string, defaultValue?: T): T {
    if (key in this.userConfig) return this.userConfig[key] as T;
    if (key in this.workspaceConfig) return this.workspaceConfig[key] as T;
    if (key in this.globalConfig) return this.globalConfig[key] as T;
    return defaultValue as T;
  }

  getModuleConfig<T>(moduleId: string, defaultValue?: T): T {
    const config = this.moduleConfigs.get(moduleId);
    if (!config) return defaultValue as T;
    return config as unknown as T;
  }

  async set(key: string, value: any): Promise<void> {
    this.userConfig[key] = value;
    this.triggerChange(key, value);
  }

  async setModuleConfig(moduleId: string, config: any): Promise<void> {
    const current = this.moduleConfigs.get(moduleId) || {};
    this.moduleConfigs.set(moduleId, { ...current, ...config });
    this.triggerChange(`module:${moduleId}`, this.moduleConfigs.get(moduleId));
  }

  onChange(key: string, callback: (newValue: any) => void): () => void {
    const list = this.listeners.get(key) || [];
    list.push(callback);
    this.listeners.set(key, list);

    return () => {
      const currentList = this.listeners.get(key) || [];
      const updatedList = currentList.filter((cb) => cb !== callback);
      if (updatedList.length === 0) {
        this.listeners.delete(key);
      } else {
        this.listeners.set(key, updatedList);
      }
    };
  }

  private triggerChange(key: string, value: any): void {
    const list = this.listeners.get(key) || [];
    list.forEach((cb) => {
      try {
        cb(value);
      } catch (err) {
        console.error(`[ConfigManager] Error running change callback for key "${key}":`, err);
      }
    });
  }

  loadInitialConfigs(configs: {
    global?: Record<string, any>;
    workspace?: Record<string, any>;
    user?: Record<string, any>;
    modules?: Record<string, Record<string, any>>;
  }): void {
    if (configs.global) this.globalConfig = { ...configs.global };
    if (configs.workspace) this.workspaceConfig = { ...configs.workspace };
    if (configs.user) this.userConfig = { ...configs.user };
    if (configs.modules) {
      Object.entries(configs.modules).forEach(([modId, modConfig]) => {
        this.moduleConfigs.set(modId, { ...modConfig });
      });
    }
  }
}

export const configManager = ConfigManager.getInstance();
