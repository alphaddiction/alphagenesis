import * as crypto from 'crypto';
import { IExecutionContext } from '../goals/capabilities';
import { IAuthorizationSignature, IIdentitySecurity } from './identity-security';

/**
 * Servicio determinista de validación de sesión y firma HMAC de autorizaciones internas.
 */
export class IdentitySecurityService implements IIdentitySecurity {
  private readonly ephemeralSecret: Buffer;
  private readonly blockedCapabilities = new Set<string>(['financial_purchase_unconfirmed']);

  constructor(secretSeed?: string) {
    this.ephemeralSecret = secretSeed
      ? crypto.createHash('sha256').update(secretSeed, 'utf8').digest()
      : crypto.randomBytes(32);
  }

  public async authenticateSession(token: string): Promise<IExecutionContext> {
    const clean = String(token || '').trim();
    if (!clean || clean.length < 8) {
      throw new Error('Token de sesión ausente o inválido.');
    }

    return {
      adminId: 'active_session_user',
      role: 'user',
      projectId: 'local_desktop',
      correlationId: `sess_${crypto.randomBytes(6).toString('hex')}`
    };
  }

  public async authorizeCapabilityExecution(
    context: IExecutionContext,
    capabilityName: string
  ): Promise<IAuthorizationSignature> {
    if (!context || !context.adminId) {
      return { authorized: false, errorReason: 'Contexto de ejecución sin identidad válida.' };
    }
    if (this.blockedCapabilities.has(capabilityName)) {
      return {
        authorized: false,
        errorReason: `La capacidad "${capabilityName}" está bloqueada sin confirmación humana expresa.`
      };
    }

    const payload = JSON.stringify({
      adminId: context.adminId,
      role: context.role,
      capability: capabilityName,
      exp: Date.now() + 30_000
    });
    const sig = crypto
      .createHmac('sha256', this.ephemeralSecret)
      .update(payload)
      .digest('base64url');

    return {
      authorized: true,
      signedToken: `${Buffer.from(payload, 'utf8').toString('base64url')}.${sig}`
    };
  }
}
