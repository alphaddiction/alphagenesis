import * as crypto from 'crypto';
import { IDataSecurity, IEncryptedPayload } from './data-security';

const SENSITIVE_TEXT_PATTERNS: ReadonlyArray<{ pattern: RegExp; replacement: string }> = [
  { pattern: /\bAIza[0-9A-Za-z_-]{20,}\b/g, replacement: '[REDACTED_GOOGLE_KEY]' },
  { pattern: /\b(secret|ntn)_[0-9A-Za-z_-]{12,}\b/gi, replacement: '[REDACTED_NOTION_TOKEN]' },
  { pattern: /\bALPHA-[A-Z0-9.-]{6,}\b/g, replacement: '[REDACTED_ALPHA_TOKEN]' },
  { pattern: /\bBearer\s+[A-Za-z0-9._-]{12,}\b/gi, replacement: 'Bearer [REDACTED_TOKEN]' },
  { pattern: /\bGOCSPX-[0-9A-Za-z_-]{12,}\b/g, replacement: '[REDACTED_OAUTH_SECRET]' }
];

/**
 * Implementación de seguridad de datos: cifrado simétrico AES-256-GCM y enmascarado de secretos.
 */
export class DataSecurityService implements IDataSecurity {
  private keyRing = new Map<string, Buffer>();

  public registerKey(keyId: string, secretMaterial: string): void {
    const derived = crypto.createHash('sha256').update(secretMaterial, 'utf8').digest();
    this.keyRing.set(keyId, derived);
  }

  private resolveKey(keyId: string): Buffer {
    const key = this.keyRing.get(keyId);
    if (!key) {
      throw new Error(`Clave de cifrado "${keyId}" no registrada en DataSecurityService.`);
    }
    return key;
  }

  public async encryptSensitiveData(plainText: string, keyId: string): Promise<IEncryptedPayload> {
    const key = this.resolveKey(keyId);
    const iv = crypto.randomBytes(12);
    const cipher = crypto.createCipheriv('aes-256-gcm', key, iv);
    const encrypted = Buffer.concat([cipher.update(plainText, 'utf8'), cipher.final()]);
    const authTag = cipher.getAuthTag();

    return {
      cipherText: encrypted.toString('base64'),
      iv: iv.toString('base64'),
      authTag: authTag.toString('base64'),
      keyId
    };
  }

  public async decryptSensitiveData(payload: IEncryptedPayload, keyId: string): Promise<string> {
    const key = this.resolveKey(payload.keyId || keyId);
    const decipher = crypto.createDecipheriv('aes-256-gcm', key, Buffer.from(payload.iv, 'base64'));
    decipher.setAuthTag(Buffer.from(payload.authTag, 'base64'));
    const decrypted = Buffer.concat([
      decipher.update(Buffer.from(payload.cipherText, 'base64')),
      decipher.final()
    ]);
    return decrypted.toString('utf8');
  }

  public scrubSensitiveInformation(payload: any): any {
    if (typeof payload === 'string') {
      let clean = payload;
      for (const rule of SENSITIVE_TEXT_PATTERNS) {
        clean = clean.replace(rule.pattern, rule.replacement);
      }
      return clean;
    }

    if (Array.isArray(payload)) {
      return payload.map((item) => this.scrubSensitiveInformation(item));
    }

    if (payload && typeof payload === 'object') {
      const result: Record<string, any> = {};
      for (const [k, v] of Object.entries(payload)) {
        if (/^(apiKey|cloudGatewayToken|cloudAdminSecret|notionToken|googleClientSecret|googleAccessToken|googleRefreshToken|password|recoverySeed)$/i.test(k)) {
          result[k] = '[REDACTED]';
        } else {
          result[k] = this.scrubSensitiveInformation(v);
        }
      }
      return result;
    }

    return payload;
  }
}
