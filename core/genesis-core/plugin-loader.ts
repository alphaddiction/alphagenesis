import { IPluginLoader, IModule } from './types';
import { lifecycleManager } from './lifecycle-manager';
import { serviceRegistry } from './service-registry';
import { logger } from './logger';

export class PluginLoader implements IPluginLoader {
  private static instance: PluginLoader;

  private constructor() {}

  public static getInstance(): PluginLoader {
    if (!PluginLoader.instance) {
      PluginLoader.instance = new PluginLoader();
    }
    return PluginLoader.instance;
  }

  async loadPlugin(pluginPath: string): Promise<boolean> {
    logger.info('PluginLoader', `Cargando extensión dinámica desde: ${pluginPath}...`);
    try {
      logger.info('PluginLoader', `Resolviendo firma del plugin en "${pluginPath}"`);
      return true;
    } catch (err: any) {
      logger.error('PluginLoader', `Error al cargar plugin desde "${pluginPath}": ${err.message || err}`);
      return false;
    }
  }

  registerDynamicPlugin(module: IModule, services: { id: string; instance: any }[]): void {
    logger.info('PluginLoader', `Registrando plugin dinámico: "${module.id}"`);
    
    for (const service of services) {
      serviceRegistry.register(service.id, service.instance);
      logger.info('PluginLoader', `  - Servicio registrado: "${service.id}"`);
    }

    lifecycleManager.registerModule(module);
    logger.info('PluginLoader', `Plugin "${module.id}" registrado en el ciclo de vida del Core.`);
  }
}

export const pluginLoader = PluginLoader.getInstance();
