export interface IEmergencyGatewayRevocationStatus {
  attempted: boolean;
  revoked: boolean;
  tokenType: 'individual-kv' | 'individual-hmac' | 'shared-static' | 'no-gateway' | 'offline-or-error' | string;
  reason?: string;
  tokenId?: string;
}

export interface IEmergencyModeState {
  frozen: boolean;
  activatedAt: string | null;
  reason: string;
  terminatedProcessesCount: number;
  gatewayRevocation: IEmergencyGatewayRevocationStatus | null;
  externalHostsNote: string;
}

type FreezeStopCallback = () => Promise<number | void> | number | void;

const DEFAULT_EXTERNAL_SCOPE_NOTE =
  'Este bloqueo congela las herramientas de Alpha, detiene los subprocesos iniciados por Alpha e intenta revocar el token de esta instalación en el Gateway. NO aísla máquinas ni servidores externos por sí solo (para eso hace falta una integración autorizada por su propietario).';

/**
 * Gestor determinista del Modo de Emergencia (Fase 2).
 */
class EmergencyModeManager {
  private stopHandlers = new Set<FreezeStopCallback>();
  private state: IEmergencyModeState = {
    frozen: false,
    activatedAt: null,
    reason: '',
    terminatedProcessesCount: 0,
    gatewayRevocation: null,
    externalHostsNote: DEFAULT_EXTERNAL_SCOPE_NOTE
  };

  public isFrozen(): boolean {
    return this.state.frozen;
  }

  public getState(): IEmergencyModeState {
    return {
      ...this.state,
      gatewayRevocation: this.state.gatewayRevocation
        ? { ...this.state.gatewayRevocation }
        : null
    };
  }

  public registerStopHandler(handler: FreezeStopCallback): () => void {
    this.stopHandlers.add(handler);
    return () => {
      this.stopHandlers.delete(handler);
    };
  }

  /**
   * Congela herramientas al instante y ejecuta los ganchos registrados para detener subprocesos.
   */
  public async activate(input?: {
    reason?: string;
    gatewayRevocation?: IEmergencyGatewayRevocationStatus;
  }): Promise<IEmergencyModeState> {
    this.state = {
      frozen: true,
      activatedAt: new Date().toISOString(),
      reason: String(input?.reason || 'Activado por el usuario desde Modo de Emergencia.').trim(),
      terminatedProcessesCount: 0,
      gatewayRevocation: input?.gatewayRevocation || null,
      externalHostsNote: DEFAULT_EXTERNAL_SCOPE_NOTE
    };

    let stoppedTotal = 0;
    for (const handler of this.stopHandlers) {
      try {
        const count = await handler();
        if (typeof count === 'number' && Number.isFinite(count) && count > 0) {
          stoppedTotal += count;
        }
      } catch {}
    }
    this.state.terminatedProcessesCount = stoppedTotal;
    return this.getState();
  }

  public updateGatewayRevocation(revocation: IEmergencyGatewayRevocationStatus): IEmergencyModeState {
    this.state.gatewayRevocation = revocation;
    return this.getState();
  }

  public unfreeze(): IEmergencyModeState {
    this.state = {
      frozen: false,
      activatedAt: null,
      reason: '',
      terminatedProcessesCount: 0,
      gatewayRevocation: this.state.gatewayRevocation,
      externalHostsNote: DEFAULT_EXTERNAL_SCOPE_NOTE
    };
    return this.getState();
  }
}

export const emergencyModeManager = new EmergencyModeManager();
