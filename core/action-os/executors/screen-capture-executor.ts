import { IActionExecutor, IAction } from '../contracts/types';
import { serviceRegistry } from '../../genesis-core/service-registry';

export interface IScreenCaptureResult {
  sourceName: string;
  target: 'screen' | 'window';
  mimeType: 'image/jpeg' | 'image/png';
  width: number;
  height: number;
  base64: string;
  byteLength: number;
}

export type ScreenCaptureProvider = (options: {
  target: 'screen' | 'window';
  windowTitle?: string;
}) => Promise<IScreenCaptureResult>;

export class ScreenCaptureExecutor implements IActionExecutor {
  public executorId = 'screen_capture';
  private static provider: ScreenCaptureProvider | null = null;
  private static transientAttachments = new Map<string, { mimeType: string; data: string }>();

  public static setCaptureProvider(provider: ScreenCaptureProvider | null): void {
    this.provider = provider;
  }

  public static takeAttachment(captureId: string): { mimeType: string; data: string } | null {
    if (!captureId) return null;
    const item = this.transientAttachments.get(captureId) || null;
    this.transientAttachments.delete(captureId);
    return item;
  }

  public static clearTransientAttachments(): void {
    this.transientAttachments.clear();
  }

  public async execute(action: IAction): Promise<any> {
    try {
      if (serviceRegistry.has('core:config-manager')) {
        const cfgMgr = serviceRegistry.get<any>('core:config-manager');
        const consents = cfgMgr?.get?.('userConsents');
        if (consents && consents.screenCapture === false) {
          throw new Error(
            'La captura de pantalla bajo demanda está desactivada en Privacidad y Consentimientos.'
          );
        }
      }
    } catch (err: any) {
      if (err?.message?.includes('desactivada')) {
        throw err;
      }
    }

    if (!ScreenCaptureExecutor.provider) {
      throw new Error(
        'La captura de pantalla no está disponible fuera de Alpha Desktop (Electron).'
      );
    }

    const rawTarget = action.parameters?.target;
    const target: 'screen' | 'window' = rawTarget === 'window' ? 'window' : 'screen';
    const windowTitle =
      typeof action.parameters?.windowTitle === 'string'
        ? action.parameters.windowTitle.trim()
        : undefined;

    const captured = await ScreenCaptureExecutor.provider({ target, windowTitle });
    if (!captured || !captured.base64) {
      throw new Error('No se pudo obtener la imagen de pantalla.');
    }

    const captureId = `cap_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;
    // Limitar retención en memoria RAM si alguna captura nunca llega a consumirse
    if (ScreenCaptureExecutor.transientAttachments.size > 10) {
      ScreenCaptureExecutor.transientAttachments.clear();
    }
    ScreenCaptureExecutor.transientAttachments.set(captureId, {
      mimeType: captured.mimeType || 'image/jpeg',
      data: captured.base64
    });

    return {
      captured: true,
      captureId,
      sourceName: captured.sourceName,
      target: captured.target,
      mimeType: captured.mimeType,
      width: captured.width,
      height: captured.height,
      byteLength: captured.byteLength,
      note: 'Captura puntual obtenida con autorización del usuario y adjuntada visualmente en este turno.'
    };
  }
}

export const screenCaptureExecutor = new ScreenCaptureExecutor();
