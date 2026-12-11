import { IActionExecutor, IAction } from '../contracts/types';

export type NativeNotificationProvider = (payload: {
  title: string;
  body: string;
  sound?: boolean;
}) => Promise<void> | void;

export class NotificationExecutor implements IActionExecutor {
  public executorId = 'notification';
  private static provider: NativeNotificationProvider | null = null;

  public static setNotificationProvider(provider: NativeNotificationProvider | null): void {
    this.provider = provider;
  }

  public async execute(action: IAction): Promise<any> {
    const { title, body, sound } = action.parameters || {};
    const cleanTitle = String(title || 'Alpha').trim() || 'Alpha';
    const cleanBody = String(body || '').trim();

    if (NotificationExecutor.provider) {
      await NotificationExecutor.provider({
        title: cleanTitle,
        body: cleanBody,
        sound: Boolean(sound)
      });
    } else if (process.versions?.electron) {
      try {
        // eslint-disable-next-line @typescript-eslint/no-require-imports
        const { Notification } = require('electron');
        if (Notification && typeof Notification.isSupported === 'function' && Notification.isSupported()) {
          new Notification({ title: cleanTitle, body: cleanBody, silent: !sound }).show();
        }
      } catch {}
    }

    console.log(
      `[NotificationExecutor] Título: "${cleanTitle}", Mensaje: "${cleanBody}" (Sonido: ${sound ? 'Activo' : 'Inactivo'})`
    );

    return {
      success: true,
      title: cleanTitle,
      body: cleanBody,
      nativeDelivered: Boolean(NotificationExecutor.provider || process.versions?.electron),
      deliveredAt: new Date().toISOString()
    };
  }
}
