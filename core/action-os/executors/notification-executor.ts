import { IActionExecutor, IAction } from '../contracts/types';

export class NotificationExecutor implements IActionExecutor {
  public executorId = 'notification';

  public async execute(action: IAction): Promise<any> {
    const { title, body, sound } = action.parameters;

    console.log(`[NotificationExecutor] [Notificación del Sistema] Título: "${title}", Mensaje: "${body}" (Sonido: ${sound ? 'Activo' : 'Inactivo'})`);

    return {
      success: true,
      deliveredAt: new Date().toISOString()
    };
  }
}
