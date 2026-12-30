import * as fs from 'fs';
import * as path from 'path';
import * as os from 'os';
import * as crypto from 'crypto';
import { eventBus } from '../../genesis-core/event-bus';

/**
 * Diccionario de palabras claras para la generación de la frase semilla de 12 palabras (anti-pérdida / anti-robo).
 */
const RECOVERY_WORDLIST: readonly string[] = [
  'acero', 'agua', 'aguila', 'aire', 'alamo', 'alba', 'alerta', 'alfa',
  'alma', 'alto', 'ambar', 'ancla', 'angel', 'anillo', 'apolo', 'arbol',
  'arco', 'arena', 'aroma', 'arte', 'astro', 'atlas', 'atomo', 'aurora',
  'avena', 'avion', 'azul', 'bahia', 'balsa', 'banco', 'barco', 'barra',
  'base', 'baston', 'beso', 'bicho', 'biela', 'blanco', 'bloque', 'boca',
  'bosque', 'boton', 'brasa', 'bravo', 'brazo', 'brecha', 'brisa', 'broche',
  'bruma', 'buho', 'bulto', 'cable', 'cabra', 'cacao', 'cadena', 'cafetal',
  'caja', 'calma', 'calor', 'cama', 'cambio', 'camino', 'campo', 'canal',
  'canela', 'canto', 'capa', 'capaz', 'carga', 'carta', 'casco', 'cauce',
  'celda', 'centro', 'cerca', 'cerro', 'ciclo', 'cielo', 'cifra', 'cima',
  'cinta', 'circo', 'cisne', 'clave', 'clima', 'cloro', 'cobre', 'codigo',
  'cofre', 'colina', 'color', 'cometa', 'compas', 'concha', 'conde', 'coral',
  'cordon', 'corona', 'correo', 'corte', 'costa', 'crater', 'cresta', 'cristal',
  'cruce', 'cuadro', 'cuarzo', 'cuerda', 'cuerpo', 'cueva', 'cumbre', 'cuna',
  'curso', 'dardo', 'dato', 'delta', 'denso', 'deseo', 'diario', 'diente',
  'digno', 'disco', 'doble', 'dorado', 'dragon', 'ducha', 'duelo', 'duende',
  'eco', 'edad', 'eje', 'elipse', 'emblema', 'enigma', 'enlace', 'envio',
  'epoca', 'equipo', 'escala', 'escudo', 'esfera', 'espada', 'espejo', 'espiga',
  'espuma', 'estela', 'estilo', 'etapa', 'eter', 'exito', 'fabula', 'factor',
  'faro', 'fauna', 'fecha', 'felino', 'fibra', 'fiel', 'figura', 'filtro',
  'firma', 'flama', 'flecha', 'flora', 'flota', 'flujo', 'foco', 'fondo',
  'forja', 'forma', 'fosil', 'fragua', 'franco', 'franja', 'freno', 'fresco',
  'frio', 'fruto', 'fuego', 'fuente', 'fuerza', 'fuga', 'gacela', 'gala',
  'galaxia', 'gama', 'garra', 'gema', 'genio', 'gesto', 'giro', 'glaciar',
  'globo', 'gloria', 'golfo', 'goma', 'gota', 'gracia', 'grado', 'grano',
  'grava', 'grieta', 'grito', 'grupo', 'guante', 'guardia', 'guia', 'guion',
  'halcon', 'hazaña', 'hebra', 'hecho', 'helice', 'heroe', 'hielo', 'hierro',
  'hilo', 'himno', 'hito', 'hoja', 'hombro', 'honor', 'horizonte', 'horno',
  'huella', 'humo', 'icono', 'idea', 'impar', 'impulso', 'indice', 'ingenio',
  'inicio', 'isla', 'jade', 'jarra', 'jefe', 'jinete', 'joya', 'juez',
  'julio', 'jungla', 'junio', 'junto', 'kilo', 'lago', 'laja', 'lama'
];

export type LicensePlan = 'free' | 'pro' | 'enterprise';
export type AccountRole = 'user' | 'admin' | 'creator';

export interface IStoredActivationToken {
  tokenId: string;
  tokenPrefix: string; // ej: "ALPHA-7F2A-****"
  tokenHash: string;   // SHA-256 del token normalizado
  plan: LicensePlan;
  note?: string;
  used: boolean;
  createdAt: string;
  usedAt?: string;
  usedByEmail?: string;
  usedOnDeviceId?: string;
}

export interface IStoredAuthAccount {
  accountId: string;
  username: string;
  email: string;
  passwordHash: string;     // scrypt$<salt>$<hex>
  recoverySeedHash: string; // scrypt$<salt>$<hex> de las 12 palabras normalizadas
  plan: LicensePlan;
  role?: AccountRole;
  deviceId: string;
  hostname: string;
  activatedAt: string;
  lastLoginAt: string;
  locked: boolean;
  lockReason?: string;
  sessionVersion: number;
}

export interface IAuthSessionRecord {
  sessionId: string;
  accountId: string;
  deviceId: string;
  sessionVersion: number;
  createdAt: string;
  expiresAt: string;
}

export interface IPublicAuthAccount {
  accountId: string;
  username: string;
  email: string;
  plan: LicensePlan;
  role: AccountRole;
  deviceId: string;
  hostname: string;
  activatedAt: string;
  lastLoginAt: string;
  locked: boolean;
  lockReason?: string;
}

export interface IAuthGateStatus {
  initialized: boolean;
  isAuthenticated: boolean;
  account: IPublicAuthAccount | null;
  deviceId: string;
  hostname: string;
  isDevMode: boolean;
}

export interface IPublicActivationToken {
  tokenId: string;
  tokenPrefix: string;
  plan: LicensePlan;
  note?: string;
  used: boolean;
  createdAt: string;
  usedAt?: string;
  usedByEmail?: string;
}

interface IAuthStoreSchema {
  accounts: Record<string, IStoredAuthAccount>;
  tokens: Record<string, IStoredActivationToken>;
  activeSession: IAuthSessionRecord | null;
}

export function computeLocalDeviceIdentity(): { deviceId: string; hostname: string } {
  const hostname = os.hostname() || 'unknown-host';
  let osUser = 'user';
  try {
    osUser = os.userInfo().username || 'user';
  } catch {}
  const raw = `${hostname}|${osUser}|${os.platform()}|${os.arch()}`;
  const deviceId = `dev_${crypto.createHash('sha256').update(raw).digest('hex').slice(0, 12)}`;
  return { deviceId, hostname };
}

export interface IAuthStorageCodec {
  encrypt: (plainJson: string) => string;
  decrypt: (cipherText: string) => string;
}

export class PreSessionAuthService {
  private static instance: PreSessionAuthService;
  private storageFilePath: string = '';
  private storageCodec: IAuthStorageCodec | null = null;
  private memoryStore: IAuthStoreSchema = {
    accounts: {},
    tokens: {},
    activeSession: null
  };

  private constructor() {
    this.initStoragePath();
  }

  public static getInstance(): PreSessionAuthService {
    if (!PreSessionAuthService.instance) {
      PreSessionAuthService.instance = new PreSessionAuthService();
    }
    return PreSessionAuthService.instance;
  }

  /**
   * Permite inyectar una ruta aislada en tests automatizados sin tocar datos reales del usuario.
   */
  public setStoragePathForTests(filePath: string): void {
    this.storageFilePath = filePath;
    this.memoryStore = { accounts: {}, tokens: {}, activeSession: null };
  }

  private initStoragePath(): void {
    const candidates = [
      path.join(
        process.env.APPDATA ||
          (process.platform === 'darwin'
            ? path.join(os.homedir(), 'Library/Application Support')
            : path.join(os.homedir(), '.config')),
        'alpha-addiction'
      ),
      path.join(process.cwd(), '.alpha-data')
    ];

    for (const dir of candidates) {
      try {
        if (!fs.existsSync(dir)) {
          fs.mkdirSync(dir, { recursive: true });
        }
        this.storageFilePath = path.join(dir, 'auth-gate.json');
        return;
      } catch {
        // Probar siguiente ruta si hay restricciones de escritura
      }
    }
  }

  private getDeviceContext(): { deviceId: string; hostname: string } {
    return computeLocalDeviceIdentity();
  }

  /**
   * Permite inyectar un códec de cifrado en reposo (p. ej. Windows DPAPI / Electron safeStorage).
   * Recarga el almacén desde disco si existe para descifrar o migrar copias heredadas.
   */
  public setStorageCodec(codec: IAuthStorageCodec | null): void {
    this.storageCodec = codec || null;
    if (this.storageCodec && this.storageFilePath && fs.existsSync(this.storageFilePath)) {
      this.loadStore();
    }
  }

  private loadStore(): IAuthStoreSchema {
    if (this.storageFilePath && fs.existsSync(this.storageFilePath)) {
      try {
        const raw = fs.readFileSync(this.storageFilePath, 'utf8');
        let parsed: any = JSON.parse(raw || '{}');
        let migratedFromPlain = false;
        if (parsed && typeof parsed.authGateSealedV1 === 'string') {
          if (!this.storageCodec) {
            return this.memoryStore;
          }
          const decryptedJson = this.storageCodec.decrypt(parsed.authGateSealedV1);
          parsed = JSON.parse(decryptedJson || '{}');
        } else if (
          this.storageCodec &&
          parsed &&
          typeof parsed === 'object' &&
          (parsed.accounts || parsed.tokens || parsed.activeSession)
        ) {
          migratedFromPlain = true;
        }
        this.memoryStore = {
          accounts: parsed.accounts || {},
          tokens: parsed.tokens || {},
          activeSession: parsed.activeSession || null
        };
        if (migratedFromPlain) {
          this.saveStore(this.memoryStore);
        }
      } catch {
        // Mantener copia en memoria
      }
    }
    return this.memoryStore;
  }

  private saveStore(store: IAuthStoreSchema): void {
    this.memoryStore = store;
    if (!this.storageFilePath) return;
    try {
      const dir = path.dirname(this.storageFilePath);
      if (!fs.existsSync(dir)) fs.mkdirSync(dir, { recursive: true });
      const plainJson = JSON.stringify(store, null, 2);
      const serialized = this.storageCodec
        ? JSON.stringify(
            {
              schemaVersion: 1,
              authGateSealedV1: this.storageCodec.encrypt(plainJson)
            },
            null,
            2
          )
        : plainJson;
      fs.writeFileSync(this.storageFilePath, serialized, 'utf8');
    } catch {
      // Respaldado en memoria si el disco bloquea escritura
    }
  }

  private hashSecret(secret: string): string {
    const salt = crypto.randomBytes(16).toString('hex');
    const derived = crypto.scryptSync(secret, salt, 64).toString('hex');
    return `scrypt$${salt}$${derived}`;
  }

  private verifySecret(secret: string, storedHash: string): boolean {
    const parts = (storedHash || '').split('$');
    if (parts.length !== 3 || parts[0] !== 'scrypt') return false;
    const [, salt, expectedHex] = parts;
    const derived = crypto.scryptSync(secret, salt, 64);
    const expected = Buffer.from(expectedHex, 'hex');
    if (derived.length !== expected.length) return false;
    return crypto.timingSafeEqual(derived, expected);
  }

  private hashToken(token: string): string {
    const normalized = this.normalizeToken(token);
    return crypto.createHash('sha256').update(normalized).digest('hex');
  }

  private normalizeToken(token: string): string {
    return (token || '').trim().toUpperCase().replace(/\s+/g, '');
  }

  private normalizeEmail(email: string): string {
    return (email || '').trim().toLowerCase();
  }

  private normalizeSeedPhrase(words: string | string[]): string {
    const list = Array.isArray(words) ? words : String(words || '').trim().split(/\s+/);
    return list
      .map((w) =>
        w
          .trim()
          .toLowerCase()
          .normalize('NFD')
          .replace(/[\u0300-\u036f]/g, '')
      )
      .filter(Boolean)
      .join(' ');
  }

  private generateRecoveryWords(): string[] {
    const words: string[] = [];
    for (let i = 0; i < 12; i++) {
      const idx = crypto.randomInt(0, RECOVERY_WORDLIST.length);
      words.push(RECOVERY_WORDLIST[idx]);
    }
    return words;
  }

  private toPublicAccount(acc: IStoredAuthAccount): IPublicAuthAccount {
    return {
      accountId: acc.accountId,
      username: acc.username,
      email: acc.email,
      plan: acc.plan,
      role: acc.role || 'user',
      deviceId: acc.deviceId,
      hostname: acc.hostname,
      activatedAt: acc.activatedAt,
      lastLoginAt: acc.lastLoginAt,
      locked: acc.locked,
      lockReason: acc.lockReason
    };
  }

  private findAccountByIdentifier(store: IAuthStoreSchema, identifier: string): IStoredAuthAccount | null {
    const norm = (identifier || '').trim().toLowerCase();
    if (!norm) return null;
    return (
      Object.values(store.accounts).find(
        (acc) => acc.email.toLowerCase() === norm || acc.username.toLowerCase() === norm
      ) || null
    );
  }

  public getStatus(): IAuthGateStatus {
    const store = this.loadStore();
    const { deviceId, hostname } = this.getDeviceContext();
    const accountsList = Object.values(store.accounts);
    const initialized = accountsList.length > 0;
    const isDevMode = process.env.NODE_ENV !== 'production' && process.env.ALPHA_PACKAGED !== '1';

    let authenticatedAccount: IPublicAuthAccount | null = null;
    const sess = store.activeSession;
    if (sess) {
      const acc = store.accounts[sess.accountId];
      const notExpired = Date.parse(sess.expiresAt) > Date.now();
      const validVersion = acc && acc.sessionVersion === sess.sessionVersion;
      const sameDevice = sess.deviceId === deviceId;
      if (acc && !acc.locked && notExpired && validVersion && sameDevice) {
        authenticatedAccount = this.toPublicAccount(acc);
      } else {
        store.activeSession = null;
        this.saveStore(store);
      }
    }

    return {
      initialized,
      isAuthenticated: Boolean(authenticatedAccount),
      account: authenticatedAccount,
      deviceId,
      hostname,
      isDevMode
    };
  }

  /**
   * Emite un token de activación de un solo uso (ALPHA-XXXX-XXXX-XXXX).
   * Solo se permite si no hay cuentas inicializadas (bootstrap dev) o si ya hay sesión autenticada.
   */
  public issueActivationToken(options?: {
    plan?: LicensePlan;
    note?: string;
    allowBootstrap?: boolean;
  }): { token: string; record: IPublicActivationToken } {
    const store = this.loadStore();
    const status = this.getStatus();

    const canBootstrap = !status.initialized && (options?.allowBootstrap ?? status.isDevMode);
    if (!status.isAuthenticated && !canBootstrap) {
      throw new Error('Debes iniciar sesión como propietario para emitir nuevos tokens de activación.');
    }

    const seg = () => crypto.randomBytes(2).toString('hex').toUpperCase();
    const rawToken = `ALPHA-${seg()}-${seg()}-${seg()}`;
    const tokenId = `tok_${crypto.randomBytes(6).toString('hex')}`;
    const plan: LicensePlan = options?.plan || 'pro';

    const record: IStoredActivationToken = {
      tokenId,
      tokenPrefix: `${rawToken.slice(0, 10)}-****`,
      tokenHash: this.hashToken(rawToken),
      plan,
      note: options?.note?.trim() || undefined,
      used: false,
      createdAt: new Date().toISOString()
    };

    store.tokens[tokenId] = record;
    this.saveStore(store);
    eventBus.publish('auth:token-issued', { tokenId, plan, tokenPrefix: record.tokenPrefix });

    return {
      token: rawToken,
      record: {
        tokenId: record.tokenId,
        tokenPrefix: record.tokenPrefix,
        plan: record.plan,
        note: record.note,
        used: record.used,
        createdAt: record.createdAt
      }
    };
  }

  public listActivationTokens(): IPublicActivationToken[] {
    const status = this.getStatus();
    if (!status.isAuthenticated && !status.isDevMode) {
      return [];
    }
    const store = this.loadStore();
    return Object.values(store.tokens)
      .sort((a, b) => Date.parse(b.createdAt) - Date.parse(a.createdAt))
      .map((t) => ({
        tokenId: t.tokenId,
        tokenPrefix: t.tokenPrefix,
        plan: t.plan,
        note: t.note,
        used: t.used,
        createdAt: t.createdAt,
        usedAt: t.usedAt,
        usedByEmail: t.usedByEmail
      }));
  }

  /**
   * Activa una cuenta nueva consumiendo un token local o validándolo contra Alpha Cloud Gateway.
   */
  public activateWithToken(params: {
    username: string;
    email: string;
    password: string;
    activationToken: string;
    rememberSession?: boolean;
  }): {
    success: boolean;
    account: IPublicAuthAccount;
    recoveryWords: string[];
  } {
    const { username, email, password, normToken, store } = this.validateActivationInputs(params);

    const incomingHash = this.hashToken(normToken);
    const tokenRecord = Object.values(store.tokens).find((t) => t.tokenHash === incomingHash);
    if (!tokenRecord) {
      throw new Error('El token de activación no es válido.');
    }
    if (tokenRecord.used) {
      throw new Error('Este token de activación ya fue utilizado.');
    }

    const result = this.createActivatedAccount(store, {
      username,
      email,
      password,
      plan: tokenRecord.plan,
      role: 'user',
      rememberSession: params.rememberSession
    });

    const now = new Date().toISOString();
    tokenRecord.used = true;
    tokenRecord.usedAt = now;
    tokenRecord.usedByEmail = email;
    tokenRecord.usedOnDeviceId = result.account.deviceId;
    store.tokens[tokenRecord.tokenId] = tokenRecord;
    this.saveStore(store);

    return result;
  }

  /**
   * Activa una cuenta validando primero tokens locales (si existen) o consultando /v1/activation/redeem
   * en Alpha Cloud Gateway para que tokens emitidos por Alpha Administrator funcionen en cualquier PC.
   */
  public async activateWithGateway(
    params: {
      username: string;
      email: string;
      password: string;
      activationToken: string;
      rememberSession?: boolean;
    },
    options?: { gatewayUrl?: string; fetchFn?: typeof fetch }
  ): Promise<{
    success: boolean;
    account: IPublicAuthAccount;
    recoveryWords: string[];
    cloudValidated: boolean;
  }> {
    const { username, email, password, rawToken, normToken, store } = this.validateActivationInputs(params);

    // 1. Compatibilidad si existe un token local emitido en este equipo
    const incomingHash = this.hashToken(normToken);
    const localTokenRecord = Object.values(store.tokens).find((t) => t.tokenHash === incomingHash);
    if (localTokenRecord) {
      if (localTokenRecord.used) {
        throw new Error('Este token de activación ya fue utilizado.');
      }
      const created = this.createActivatedAccount(store, {
        username,
        email,
        password,
        plan: localTokenRecord.plan,
        role: 'user',
        rememberSession: params.rememberSession
      });
      localTokenRecord.used = true;
      localTokenRecord.usedAt = new Date().toISOString();
      localTokenRecord.usedByEmail = email;
      localTokenRecord.usedOnDeviceId = created.account.deviceId;
      store.tokens[localTokenRecord.tokenId] = localTokenRecord;
      this.saveStore(store);
      return { ...created, cloudValidated: false };
    }

    // 2. Validación remota contra Alpha Cloud Gateway
    const gatewayUrl = (
      options?.gatewayUrl ||
      process.env.ALPHA_CLOUD_URL ||
      'https://alpha-cloud-gateway.alphagenesis.workers.dev'
    )
      .trim()
      .replace(/\/+$/, '');

    if (!gatewayUrl) {
      throw new Error('No hay URL de Alpha Cloud Gateway configurada para validar el token.');
    }

    const { deviceId } = this.getDeviceContext();
    const fetchImpl = options?.fetchFn || fetch;

    let response: Response;
    try {
      response = await fetchImpl(`${gatewayUrl}/v1/activation/redeem`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${rawToken}`
        },
        body: JSON.stringify({ username, email, deviceId }),
        signal: AbortSignal.timeout(10000)
      });
    } catch (err: any) {
      throw new Error(
        `No se pudo conectar con Alpha Cloud Gateway para validar tu token (${err?.message || 'sin conexión'}).`
      );
    }

    const payload = (await response.json().catch(() => ({}))) as Record<string, any>;
    if (!response.ok || !payload.valid) {
      throw new Error(
        payload.error || `Token de acceso inválido o rechazado (HTTP ${response.status}).`
      );
    }

    const plan: LicensePlan =
      payload.plan === 'free' || payload.plan === 'pro' || payload.plan === 'enterprise'
        ? payload.plan
        : 'pro';
    const role: AccountRole =
      payload.role === 'admin' || payload.role === 'creator' ? payload.role : 'user';

    const created = this.createActivatedAccount(store, {
      username,
      email,
      password,
      plan,
      role,
      rememberSession: params.rememberSession
    });

    return { ...created, cloudValidated: true };
  }

  private validateActivationInputs(params: {
    username: string;
    email: string;
    password: string;
    activationToken: string;
  }) {
    const username = (params.username || '').trim();
    const email = this.normalizeEmail(params.email);
    const password = params.password || '';
    const rawToken = (params.activationToken || '').trim();
    const normToken = this.normalizeToken(rawToken);

    if (username.length < 2) {
      throw new Error('El nombre de usuario debe tener al menos 2 caracteres.');
    }
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
      throw new Error('Introduce un correo electrónico válido.');
    }
    if (password.length < 8) {
      throw new Error('La contraseña debe tener al menos 8 caracteres.');
    }
    if (!rawToken || !normToken) {
      throw new Error('Introduce tu token de acceso facilitado por Alpha Administrator.');
    }

    const store = this.loadStore();
    if (this.findAccountByIdentifier(store, email) || this.findAccountByIdentifier(store, username)) {
      throw new Error('Ya existe una cuenta registrada con ese usuario o correo.');
    }

    return { username, email, password, rawToken, normToken, store };
  }

  private createActivatedAccount(
    store: IAuthStoreSchema,
    params: {
      username: string;
      email: string;
      password: string;
      plan: LicensePlan;
      role: AccountRole;
      rememberSession?: boolean;
    }
  ): {
    success: boolean;
    account: IPublicAuthAccount;
    recoveryWords: string[];
  } {
    const { deviceId, hostname } = this.getDeviceContext();
    const now = new Date().toISOString();
    const recoveryWords = this.generateRecoveryWords();
    const normalizedSeed = this.normalizeSeedPhrase(recoveryWords);
    const accountId = `acc_${crypto.randomBytes(8).toString('hex')}`;

    const account: IStoredAuthAccount = {
      accountId,
      username: params.username,
      email: params.email,
      passwordHash: this.hashSecret(params.password),
      recoverySeedHash: this.hashSecret(normalizedSeed),
      plan: params.plan,
      role: params.role,
      deviceId,
      hostname,
      activatedAt: now,
      lastLoginAt: now,
      locked: false,
      sessionVersion: 1
    };

    store.accounts[accountId] = account;
    store.activeSession = this.createSessionRecord(account, params.rememberSession !== false);
    this.saveStore(store);

    eventBus.publish('auth:account-activated', {
      accountId,
      email: params.email,
      deviceId,
      plan: account.plan,
      role: account.role
    });

    return {
      success: true,
      account: this.toPublicAccount(account),
      recoveryWords
    };
  }

  public loginWithCredentials(params: {
    identifier: string;
    password: string;
    rememberSession?: boolean;
  }): { success: boolean; account: IPublicAuthAccount } {
    const store = this.loadStore();
    const account = this.findAccountByIdentifier(store, params.identifier);

    if (!account || !this.verifySecret(params.password || '', account.passwordHash)) {
      throw new Error('Usuario/correo o contraseña incorrectos.');
    }
    if (account.locked) {
      throw new Error(
        account.lockReason || 'Esta copia está bloqueada por seguridad. Usa tus 12 palabras para desbloquearla.'
      );
    }

    const { deviceId, hostname } = this.getDeviceContext();
    account.lastLoginAt = new Date().toISOString();
    account.deviceId = deviceId;
    account.hostname = hostname;
    store.accounts[account.accountId] = account;
    store.activeSession = this.createSessionRecord(account, params.rememberSession !== false);
    this.saveStore(store);

    eventBus.publish('auth:login-success', { accountId: account.accountId, deviceId });

    return {
      success: true,
      account: this.toPublicAccount(account)
    };
  }

  /**
   * Recupera acceso y restablece contraseña usando las 12 palabras semilla (también desbloquea si estaba bloqueada).
   */
  public recoverWithSeedPhrase(params: {
    identifier: string;
    recoveryWords: string | string[];
    newPassword: string;
  }): { success: boolean; message: string; account: IPublicAuthAccount } {
    const store = this.loadStore();
    const account = this.findAccountByIdentifier(store, params.identifier);
    if (!account) {
      throw new Error('No se encontró ninguna cuenta con ese usuario o correo.');
    }

    const normalizedSeed = this.normalizeSeedPhrase(params.recoveryWords);
    const wordCount = normalizedSeed ? normalizedSeed.split(' ').length : 0;
    if (wordCount !== 12) {
      throw new Error('Debes introducir exactamente las 12 palabras de recuperación separadas por espacios.');
    }
    if ((params.newPassword || '').length < 8) {
      throw new Error('La nueva contraseña debe tener al menos 8 caracteres.');
    }

    if (!this.verifySecret(normalizedSeed, account.recoverySeedHash)) {
      throw new Error('La frase de 12 palabras no coincide con la registrada para esta cuenta.');
    }

    account.passwordHash = this.hashSecret(params.newPassword);
    account.locked = false;
    account.lockReason = undefined;
    account.sessionVersion += 1;
    account.lastLoginAt = new Date().toISOString();

    store.accounts[account.accountId] = account;
    store.activeSession = this.createSessionRecord(account, true);
    this.saveStore(store);

    eventBus.publish('auth:account-recovered', { accountId: account.accountId });

    return {
      success: true,
      message: 'Contraseña restablecida y sesiones anteriores revocadas correctamente.',
      account: this.toPublicAccount(account)
    };
  }

  /**
   * Bloqueo de emergencia anti-pérdida / anti-robo usando las 12 palabras semilla: revoca todas las sesiones.
   */
  public revokeAndLockWithSeed(params: {
    identifier: string;
    recoveryWords: string | string[];
  }): { success: boolean; message: string } {
    const store = this.loadStore();
    const account = this.findAccountByIdentifier(store, params.identifier);
    if (!account) {
      throw new Error('No se encontró ninguna cuenta con ese usuario o correo.');
    }

    const normalizedSeed = this.normalizeSeedPhrase(params.recoveryWords);
    if (!this.verifySecret(normalizedSeed, account.recoverySeedHash)) {
      throw new Error('La frase de 12 palabras no es válida para bloquear esta cuenta.');
    }

    account.locked = true;
    account.lockReason = 'Cuenta bloqueada por protocolo anti-robo / pérdida. Restablece acceso con tus 12 palabras.';
    account.sessionVersion += 1;
    store.accounts[account.accountId] = account;
    store.activeSession = null;
    this.saveStore(store);

    eventBus.publish('auth:account-locked', { accountId: account.accountId });

    return {
      success: true,
      message: 'Todas las sesiones han sido revocadas y la copia ha quedado bloqueada.'
    };
  }

  public logout(): boolean {
    const store = this.loadStore();
    store.activeSession = null;
    this.saveStore(store);
    eventBus.publish('auth:logout', {});
    return true;
  }

  private createSessionRecord(account: IStoredAuthAccount, remember: boolean): IAuthSessionRecord {
    const { deviceId } = this.getDeviceContext();
    const ttlMs = remember ? 30 * 24 * 60 * 60 * 1000 : 12 * 60 * 60 * 1000;
    return {
      sessionId: `sess_${crypto.randomBytes(12).toString('hex')}`,
      accountId: account.accountId,
      deviceId,
      sessionVersion: account.sessionVersion,
      createdAt: new Date().toISOString(),
      expiresAt: new Date(Date.now() + ttlMs).toISOString()
    };
  }
}

export const preSessionAuth = PreSessionAuthService.getInstance();
