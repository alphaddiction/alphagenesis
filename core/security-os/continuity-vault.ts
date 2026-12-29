import * as crypto from 'crypto';
import * as fs from 'fs';
import * as path from 'path';
import { resolveAlphaDataDir } from '../genesis-core/app-paths';
import { emergencyModeManager } from './emergency-mode';

export interface IContinuityPayload {
  ownerName: string;
  trustedContactName: string;
  trustedContactChannel: string;
  emergencyInstructions: string;
  activeAccounts: Array<{
    service: string;
    identifierOrHint: string;
    recoveryLocation: string;
  }>;
  recurringObligations: Array<{
    concept: string;
    provider: string;
    notes: string;
  }>;
  updatedAt: string;
}

export interface ISealedContinuityFile {
  schemaVersion: 1;
  vaultId: string;
  ownerName: string;
  trustedContactName: string;
  createdAt: string;
  updatedAt: string;
  kdf: 'scrypt-v1';
  cipher: 'aes-256-gcm';
  saltB64: string;
  ivB64: string;
  authTagB64: string;
  ciphertextB64: string;
}

export interface IContinuityVaultMeta {
  configured: boolean;
  vaultId?: string;
  ownerName?: string;
  trustedContactName?: string;
  updatedAt?: string;
  filePath: string;
}

// Vocabulario limpio y legible para frases de recuperación de 12 palabras
const LEGACY_WORDS = [
  'brújula', 'roble', 'faro', 'puerto', 'estrella', 'cauce', 'cumbre', 'sello',
  'puente', 'trébol', 'escudo', 'camino', 'aurora', 'llave', 'piedra', 'viento',
  'alba', 'norte', 'semilla', 'horizonte', 'barco', 'techo', 'lago', 'senda',
  'canto', 'grano', 'marco', 'clave', 'olivo', 'pluma', 'tierra', 'salto',
  'hogar', 'trazo', 'fuego', 'cristal', 'nube', 'pulso', 'orden', 'memoria',
  'sol', 'pino', 'paso', 'vela', 'cielo', 'metal', 'flor', 'gruta'
];

export function generateRecoveryPhrase12(): string {
  const chosen: string[] = [];
  for (let i = 0; i < 12; i++) {
    const idx = crypto.randomInt(0, LEGACY_WORDS.length);
    chosen.push(LEGACY_WORDS[idx]);
  }
  return chosen.join(' ');
}

function normalizePhrase(rawPhrase: string): string {
  const normalized = String(rawPhrase || '')
    .trim()
    .toLowerCase()
    .replace(/\s+/g, ' ');
  const wordCount = normalized.split(' ').filter(Boolean).length;
  if (normalized.length < 16 || wordCount < 6) {
    throw new Error(
      'La frase de desbloqueo es demasiado corta. Usa al menos 6-12 palabras seguras para proteger tu Bóveda de Continuidad.'
    );
  }
  return normalized;
}

function deriveKey(phrase: string, salt: Buffer): Buffer {
  return crypto.scryptSync(phrase, salt, 32, { N: 16384, r: 8, p: 1 });
}

class ContinuityVaultService {
  private filePath = '';

  constructor(customDir?: string) {
    this.initStorageDir(customDir);
  }

  private initStorageDir(customDir?: string): void {
    const dir = customDir ? path.resolve(customDir) : resolveAlphaDataDir('continuity-vault');
    try {
      if (!fs.existsSync(dir)) fs.mkdirSync(dir, { recursive: true });
    } catch {}
    this.filePath = path.join(dir, 'alpha-legacy-vault.enc.json');
  }

  public setStorageDirForTests(dirPath: string): void {
    this.initStorageDir(dirPath);
  }

  public getMetadata(): IContinuityVaultMeta {
    if (!fs.existsSync(this.filePath)) {
      return { configured: false, filePath: this.filePath };
    }
    try {
      const parsed = JSON.parse(fs.readFileSync(this.filePath, 'utf8')) as ISealedContinuityFile;
      return {
        configured: Boolean(parsed?.ciphertextB64 && parsed?.authTagB64),
        vaultId: parsed.vaultId,
        ownerName: parsed.ownerName,
        trustedContactName: parsed.trustedContactName,
        updatedAt: parsed.updatedAt,
        filePath: this.filePath
      };
    } catch {
      return { configured: false, filePath: this.filePath };
    }
  }

  /**
   * Cifra con AES-256-GCM el paquete operativo de continuidad bajo frase secreta (12 palabras).
   * Ningún dato sensible del legado queda guardado en texto plano en disco.
   */
  public sealContinuityVault(params: {
    phrase12Words: string;
    payload: Omit<IContinuityPayload, 'updatedAt'>;
  }): IContinuityVaultMeta {
    if (emergencyModeManager.isFrozen()) {
      throw new Error('Operación bloqueada: Modo Emergencia activo.');
    }

    const secret = normalizePhrase(params.phrase12Words);
    const now = new Date().toISOString();
    const cleanPayload: IContinuityPayload = {
      ownerName: String(params.payload?.ownerName || 'Propietario').trim(),
      trustedContactName: String(params.payload?.trustedContactName || '').trim(),
      trustedContactChannel: String(params.payload?.trustedContactChannel || '').trim(),
      emergencyInstructions: String(params.payload?.emergencyInstructions || '').trim(),
      activeAccounts: Array.isArray(params.payload?.activeAccounts)
        ? params.payload.activeAccounts.slice(0, 60)
        : [],
      recurringObligations: Array.isArray(params.payload?.recurringObligations)
        ? params.payload.recurringObligations.slice(0, 60)
        : [],
      updatedAt: now
    };

    const salt = crypto.randomBytes(32);
    const iv = crypto.randomBytes(12);
    const key = deriveKey(secret, salt);

    const cipher = crypto.createCipheriv('aes-256-gcm', key, iv);
    const plaintext = Buffer.from(JSON.stringify(cleanPayload), 'utf8');
    const ciphertext = Buffer.concat([cipher.update(plaintext), cipher.final()]);
    const authTag = cipher.getAuthTag();

    const sealed: ISealedContinuityFile = {
      schemaVersion: 1,
      vaultId: `legacy_${crypto.randomBytes(4).toString('hex')}`,
      ownerName: cleanPayload.ownerName,
      trustedContactName: cleanPayload.trustedContactName,
      createdAt: now,
      updatedAt: now,
      kdf: 'scrypt-v1',
      cipher: 'aes-256-gcm',
      saltB64: salt.toString('base64'),
      ivB64: iv.toString('base64'),
      authTagB64: authTag.toString('base64'),
      ciphertextB64: ciphertext.toString('base64')
    };

    const dir = path.dirname(this.filePath);
    if (!fs.existsSync(dir)) fs.mkdirSync(dir, { recursive: true });
    fs.writeFileSync(this.filePath, JSON.stringify(sealed, null, 2), 'utf8');

    return this.getMetadata();
  }

  /**
   * Descifra y verifica la autenticidad de la Bóveda de Continuidad usando la frase de 12 palabras.
   */
  public unlockContinuityVault(phrase12Words: string): IContinuityPayload {
    if (!fs.existsSync(this.filePath)) {
      throw new Error('Todavía no existe ninguna Bóveda de Continuidad sellada en este equipo.');
    }

    const secret = normalizePhrase(phrase12Words);
    const sealed = JSON.parse(fs.readFileSync(this.filePath, 'utf8')) as ISealedContinuityFile;
    if (!sealed?.saltB64 || !sealed?.ivB64 || !sealed?.authTagB64 || !sealed?.ciphertextB64) {
      throw new Error('El archivo de Bóveda de Continuidad está incompleto o dañado.');
    }

    const salt = Buffer.from(sealed.saltB64, 'base64');
    const iv = Buffer.from(sealed.ivB64, 'base64');
    const authTag = Buffer.from(sealed.authTagB64, 'base64');
    const ciphertext = Buffer.from(sealed.ciphertextB64, 'base64');
    const key = deriveKey(secret, salt);

    try {
      const decipher = crypto.createDecipheriv('aes-256-gcm', key, iv);
      decipher.setAuthTag(authTag);
      const plainBuf = Buffer.concat([decipher.update(ciphertext), decipher.final()]);
      return JSON.parse(plainBuf.toString('utf8')) as IContinuityPayload;
    } catch {
      throw new Error('Frase de recuperación incorrecta o archivo de bóveda alterado.');
    }
  }
}

export const continuityVaultService = new ContinuityVaultService();
