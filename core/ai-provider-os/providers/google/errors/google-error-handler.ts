import { serviceRegistry } from '../../../../genesis-core/service-registry';

export class GoogleErrorHandler {
  public static isAlphaPlanLimitError(err: any): boolean {
    const msg = String(err?.message || '').toLowerCase();
    return (
      msg.includes('para este token') ||
      msg.includes('límite semanal de imágenes') ||
      msg.includes('limite semanal de imagenes')
    );
  }

  public static isModelSwitchableError(err: any): boolean {
    if (this.isAlphaPlanLimitError(err)) {
      return false;
    }
    const status = Number(err?.status || 0);
    if (status === 404 || status === 429 || status === 503) {
      return true;
    }
    const msg = String(err?.message || '').toLowerCase();
    return (
      msg.includes('resource_exhausted') ||
      msg.includes('exceeded your current quota') ||
      msg.includes('quota') ||
      msg.includes('rate_limit') ||
      msg.includes('not found') ||
      msg.includes('no longer available') ||
      msg.includes('no permitido')
    );
  }

  public static isTransientError(err: any): boolean {
    const status = Number(err?.status || 0);
    const msg = String(err?.message || '').toLowerCase();
    if (status === 429 || status === 500 || status === 502 || status === 503 || status === 504) {
      return true;
    }
    return (
      msg.includes('503') ||
      msg.includes('502') ||
      msg.includes('504') ||
      msg.includes('no está disponible') ||
      msg.includes('overloaded') ||
      msg.includes('high demand') ||
      msg.includes('unavailable') ||
      msg.includes('timeout') ||
      msg.includes('econnreset') ||
      msg.includes('etimedout') ||
      msg.includes('fetch failed')
    );
  }

  public static handleError(err: any): Error {
    const status = err?.status;
    const message = err?.message || '';

    let userFriendlyMessage = `Error de red o conexión al proveedor Google AI Studio.`;

    if (status === 400) {
      userFriendlyMessage = `Error en la petición al proveedor (400): ${message || 'Parámetros inválidos.'}`;
      this.publishAlert('bad_request');
    } else if (status === 401 || status === 403) {
      userFriendlyMessage = `Error de Autenticación: API Key inválida o revocada en Google AI Studio.`;
      this.publishAlert('auth_failed');
    } else if (status === 429) {
      userFriendlyMessage = `Error de Cuota: Límite de peticiones por minuto o cuota diaria excedido en Google AI Studio.`;
      this.publishAlert('quota_exceeded');
    } else if (status >= 500) {
      userFriendlyMessage = `Error del Proveedor: Google AI Studio no está disponible temporalmente (${status}).`;
      this.publishAlert('server_error');
    } else if (message.includes('timeout') || message.includes('Abort')) {
      userFriendlyMessage = `Error de Timeout: La conexión con Google AI Studio superó el tiempo límite.`;
      this.publishAlert('timeout');
    }

    // Registrar detalle técnico completo en logs internos / HealthMonitor
    console.error(`[GoogleErrorHandler] Technical details -> status: ${status ?? 'N/A'}, rawMessage: ${message}`);

    // Registrar en HealthMonitor si está disponible
    try {
      const health = serviceRegistry.get<any>('core:health-monitor');
      if (health) {
        health.registerError('GoogleAIProvider', new Error(`${userFriendlyMessage} | raw: ${message}`));
      }
    } catch (e) {
      // Ignorar
    }

    return new Error(userFriendlyMessage);
  }

  private static publishAlert(type: string): void {
    try {
      const eventBus = serviceRegistry.get<any>('core:event-bus');
      if (eventBus) {
        eventBus.publish('ai:provider:error', { provider: 'google', type });
      }
    } catch (e) {
      // Ignorar
    }
  }
}
