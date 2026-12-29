const fs = require('fs');
const path = require('path');

let electronModule = null;
try {
  electronModule = require('electron');
} catch {
  electronModule = null;
}

const SECRET_CONFIG_KEYS = Object.freeze([
  'apiKey',
  'groqApiKey',
  'openRouterApiKey',
  'cloudGatewayToken',
  'cloudAdminSecret',
  'notionToken',
  'googleClientSecret',
  'googleAccessToken',
  'googleRefreshToken',
  'vscodeBridgeToken',
  'discordBotToken',
  'whatsappCloudToken'
]);

/**
 * Envuelve electron.safeStorage tras una interfaz asíncrona para cifrar y migrar secretos locales.
 * Nota: en Electron 41, las primitivas subyacentes de safeStorage son síncronas.
 * Advertencia de modelo de amenazas: DPAPI/safeStorage protege secretos en reposo frente a
 * copias simples del archivo de configuración, pero NO frente a malware ejecutándose bajo
 * el mismo usuario y sesión de escritorio.
 */
function escapeRegExp(value) {
  return String(value).replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

function tryReadJsonSync(filePath) {
  try {
    if (!fs.existsSync(filePath)) return null;
    const raw = fs.readFileSync(filePath, 'utf8');
    if (!raw || !raw.trim()) return null;
    const parsed = JSON.parse(raw);
    return parsed && typeof parsed === 'object' ? parsed : null;
  } catch {
    return null;
  }
}

const WIPE_CHUNK_BYTES = 64 * 1024;
const MAX_SECURE_WIPE_BYTES = 16 * 1024 * 1024;

/**
 * Sobreescribe el contenido completo del archivo en bloques de 64 KiB con ceros antes de desvincularlo
 * (hasta un límite explícito de 16 MiB para archivos de configuración), reportando fallos de escritura
 * o borrado. Nota: en SSD o sistemas copy-on-write, sobrescribir y desvincular ayuda a limpiar la
 * copia temporal, pero no garantiza el borrado físico inmediato de bloques previos en todo tipo de disco.
 */
function secureWipeFileSync(filePath) {
  const result = {
    ok: true,
    existed: false,
    wiped: false,
    unlinked: false,
    bytesWiped: 0,
    error: ''
  };

  if (!filePath || !fs.existsSync(filePath)) {
    result.wiped = true;
    result.unlinked = true;
    return result;
  }

  result.existed = true;
  let overwriteErrMsg = '';
  let unlinkErrMsg = '';
  let isSymlink = false;

  try {
    const lstat = fs.lstatSync(filePath);
    isSymlink = lstat.isSymbolicLink();
    if (!isSymlink && lstat.isFile()) {
      if (lstat.size > MAX_SECURE_WIPE_BYTES) {
        overwriteErrMsg =
          `Archivo temporal (${lstat.size} bytes) supera el límite seguro de sobrescritura (${MAX_SECURE_WIPE_BYTES} bytes).`;
      } else if (lstat.size > 0) {
        const zeroChunk = Buffer.alloc(Math.min(WIPE_CHUNK_BYTES, lstat.size), 0);
        let fd = null;
        try {
          fd = fs.openSync(filePath, 'r+');
          let offset = 0;
          while (offset < lstat.size) {
            const len = Math.min(zeroChunk.length, lstat.size - offset);
            const written = fs.writeSync(fd, zeroChunk, 0, len, offset);
            if (written <= 0) {
              throw new Error('La sobrescritura de bloques no avanzó.');
            }
            offset += written;
          }
          try {
            fs.fsyncSync(fd);
          } catch {}
          result.bytesWiped = offset;
          result.wiped = true;
        } finally {
          if (fd !== null) {
            try {
              fs.closeSync(fd);
            } catch {}
          }
        }
      } else {
        result.wiped = true;
      }
    } else if (isSymlink) {
      overwriteErrMsg = 'Enlace simbólico detectado; desvinculado sin seguir destino.';
    } else {
      result.wiped = true;
    }
  } catch (err) {
    overwriteErrMsg = err?.message || String(err);
  }

  try {
    fs.unlinkSync(filePath);
    result.unlinked = true;
  } catch (err) {
    unlinkErrMsg = err?.message || String(err);
  }

  const errors = [overwriteErrMsg, unlinkErrMsg].filter(Boolean);
  if (errors.length > 0) {
    result.ok = false;
    result.error = errors.join(' | ');
    console.warn(`[SecretVault] Aviso al limpiar "${filePath}": ${result.error}`);
  }
  return result;
}

class SecretVault {
  constructor() {
    this.legacyDiskPlaintextSecrets = {};
    this.sessionOnlyKeys = [];
    this.lastWipeWarnings = [];
    this.status = {
      available: false,
      mode: 'uninitialized',
      encryptedAtRest: false,
      migratedKeys: [],
      decryptionErrors: [],
      recoveryActions: [],
      sessionOnlyKeys: [],
      warning: ''
    };
  }

  getSafeStorage() {
    return electronModule && electronModule.safeStorage ? electronModule.safeStorage : null;
  }

  async checkAvailabilityAsync() {
    const safeStorage = this.getSafeStorage();
    if (!safeStorage || typeof safeStorage.isEncryptionAvailable !== 'function') {
      return {
        available: false,
        reason: 'API safeStorage no disponible fuera de un proceso principal activo de Electron.'
      };
    }

    try {
      const available = Boolean(safeStorage.isEncryptionAvailable());
      return available
        ? { available: true }
        : {
            available: false,
            reason:
              'El sistema operativo no tiene almacenamiento seguro de credenciales disponible (safeStorage.isEncryptionAvailable() = false).'
          };
    } catch (err) {
      return {
        available: false,
        reason: err?.message || 'Error consultando safeStorage del sistema operativo.'
      };
    }
  }

  getStatus() {
    return {
      ...this.status,
      migratedKeys: [...(this.status.migratedKeys || [])],
      decryptionErrors: [...(this.status.decryptionErrors || [])],
      recoveryActions: [...(this.status.recoveryActions || [])],
      sessionOnlyKeys: [...(this.status.sessionOnlyKeys || [])]
    };
  }

  /**
   * Recupera estados intermedios tras un cierre inesperado durante una migración o guardado
   * (`config.json.pre-vault.bak` o archivos `*.tmp`), asegurando que no quede ninguna copia en claro.
   */
  recoverPendingMigrationSync(configPath) {
    if (!configPath) return [];
    const recoveryActions = [];
    const dir = path.dirname(configPath);
    const baseName = path.basename(configPath);
    const backupPath = `${configPath}.pre-vault.bak`;

    if (fs.existsSync(backupPath)) {
      const backupParsed = tryReadJsonSync(backupPath);
      const mainExists = fs.existsSync(configPath);
      const mainParsed = mainExists ? tryReadJsonSync(configPath) : null;

      if (!mainExists) {
        if (backupParsed) {
          fs.renameSync(backupPath, configPath);
          recoveryActions.push('restored_config_from_pre_vault_backup');
        } else {
          const wipeRes = secureWipeFileSync(backupPath);
          recoveryActions.push(
            wipeRes.ok ? 'removed_corrupt_pre_vault_backup' : 'removed_corrupt_pre_vault_backup_with_wipe_warning'
          );
          if (!wipeRes.ok) this.lastWipeWarnings.push(wipeRes.error);
        }
      } else if (!mainParsed) {
        if (backupParsed) {
          fs.renameSync(backupPath, configPath);
          recoveryActions.push('replaced_corrupt_config_with_pre_vault_backup');
        } else {
          const wipeRes = secureWipeFileSync(backupPath);
          recoveryActions.push(
            wipeRes.ok ? 'removed_corrupt_pre_vault_backup' : 'removed_corrupt_pre_vault_backup_with_wipe_warning'
          );
          if (!wipeRes.ok) this.lastWipeWarnings.push(wipeRes.error);
        }
      } else {
        // config.json ya es válido: limpiar cualquier .pre-vault.bak residual en claro
        const wipeRes = secureWipeFileSync(backupPath);
        recoveryActions.push(
          wipeRes.ok ? 'purged_stale_pre_vault_backup' : 'purged_stale_pre_vault_backup_with_wipe_warning'
        );
        if (!wipeRes.ok) this.lastWipeWarnings.push(wipeRes.error);
      }
    }

    // Limpiar archivos temporales huérfanos (<nombre>.<pid>.tmp)
    try {
      if (fs.existsSync(dir)) {
        const tmpRx = new RegExp(`^${escapeRegExp(baseName)}\\.\\d+\\.tmp$`);
        for (const entry of fs.readdirSync(dir)) {
          if (tmpRx.test(entry)) {
            const wipeRes = secureWipeFileSync(path.join(dir, entry));
            recoveryActions.push(wipeRes.ok ? 'removed_stale_temp_file' : 'removed_stale_temp_file_with_wipe_warning');
            if (!wipeRes.ok) this.lastWipeWarnings.push(wipeRes.error);
          }
        }
      }
    } catch {}

    return recoveryActions;
  }

  encryptSecretSync(plainText) {
    const clean = typeof plainText === 'string' ? plainText.trim() : '';
    if (!clean) return '';
    const safeStorage = this.getSafeStorage();
    if (!safeStorage || !safeStorage.isEncryptionAvailable()) {
      throw new Error('safeStorage no está disponible para cifrar secretos.');
    }
    const encryptedBuffer = safeStorage.encryptString(clean);
    return encryptedBuffer.toString('base64');
  }

  decryptSecretSync(base64Payload) {
    const clean = typeof base64Payload === 'string' ? base64Payload.trim() : '';
    if (!clean) return '';
    const safeStorage = this.getSafeStorage();
    if (!safeStorage || !safeStorage.isEncryptionAvailable()) {
      throw new Error('safeStorage no está disponible para descifrar secretos.');
    }
    const encryptedBuffer = Buffer.from(clean, 'base64');
    return safeStorage.decryptString(encryptedBuffer);
  }

  extractSecretsMap(configObj) {
    const secrets = {};
    for (const key of SECRET_CONFIG_KEYS) {
      const val = configObj && typeof configObj[key] === 'string' ? configObj[key].trim() : '';
      secrets[key] = val;
    }
    return secrets;
  }

  stripPlaintextSecrets(configObj) {
    const sanitized = { ...(configObj || {}) };
    for (const key of SECRET_CONFIG_KEYS) {
      delete sanitized[key];
    }
    return sanitized;
  }

  writeFileAtomicSync(targetPath, content) {
    const dir = path.dirname(targetPath);
    if (!fs.existsSync(dir)) {
      fs.mkdirSync(dir, { recursive: true });
    }
    const tmpPath = `${targetPath}.${process.pid}.tmp`;
    const backupPath = `${targetPath}.pre-vault.bak`;

    fs.writeFileSync(tmpPath, content, 'utf8');
    // Verificar que el archivo temporal escrito es JSON válido antes de reemplazar el definitivo
    JSON.parse(fs.readFileSync(tmpPath, 'utf8'));

    let hadExisting = false;
    if (fs.existsSync(targetPath)) {
      hadExisting = true;
      if (fs.existsSync(backupPath)) {
        const preWipe = secureWipeFileSync(backupPath);
        if (!preWipe.unlinked) {
          throw new Error(`No se pudo limpiar el backup previo antes de guardar: ${preWipe.error}`);
        }
      }
      fs.renameSync(targetPath, backupPath);
    }

    try {
      fs.renameSync(tmpPath, targetPath);
      JSON.parse(fs.readFileSync(targetPath, 'utf8'));
      if (hadExisting && fs.existsSync(backupPath)) {
        const postWipe = secureWipeFileSync(backupPath);
        if (!postWipe.ok) {
          this.lastWipeWarnings.push(postWipe.error);
          if (!postWipe.unlinked) {
            throw new Error(`No se pudo eliminar la copia temporal previa: ${postWipe.error}`);
          }
        }
      }
    } catch (err) {
      if (hadExisting && fs.existsSync(backupPath) && !fs.existsSync(targetPath)) {
        try {
          fs.renameSync(backupPath, targetPath);
        } catch {}
      }
      throw err;
    } finally {
      if (fs.existsSync(tmpPath)) {
        const tmpWipe = secureWipeFileSync(tmpPath);
        if (!tmpWipe.ok) {
          this.lastWipeWarnings.push(tmpWipe.error);
        }
      }
    }
  }

  /**
   * Inicializa la bóveda sobre un `config.json` existente o nuevo, recuperando backups
   * interrumpidos y migrando cualquier secreto en texto plano si `safeStorage` está disponible.
   */
  async loadAndMigrateAsync(configPath, parsedDiskConfig = null) {
    this.lastWipeWarnings = [];
    const recoveryActions = this.recoverPendingMigrationSync(configPath);
    const effectiveDiskConfig =
      configPath && fs.existsSync(configPath)
        ? tryReadJsonSync(configPath) || parsedDiskConfig || {}
        : parsedDiskConfig || {};

    const availability = await this.checkAvailabilityAsync();
    const existingEncrypted =
      effectiveDiskConfig &&
      typeof effectiveDiskConfig.encryptedSecrets === 'object' &&
      effectiveDiskConfig.encryptedSecrets !== null
        ? { ...effectiveDiskConfig.encryptedSecrets }
        : {};

    const plaintextSecrets = this.extractSecretsMap(effectiveDiskConfig);
    const plaintextKeysPresent = SECRET_CONFIG_KEYS.filter((k) => Boolean(plaintextSecrets[k]));

    if (!availability.available) {
      // Conservar los secretos ya guardados sin destruirlos al guardar otros ajustes, pero sin
      // escribir secretos nuevos en texto plano a disco.
      this.legacyDiskPlaintextSecrets = { ...plaintextSecrets };
      this.sessionOnlyKeys = [];
      const wipeNotice =
        this.lastWipeWarnings.length > 0
          ? ` Aviso al limpiar archivos temporales: ${this.lastWipeWarnings.join('; ')}.`
          : '';
      this.status = {
        available: false,
        mode: 'ephemeral_memory_only',
        encryptedAtRest: false,
        migratedKeys: [],
        decryptionErrors: [],
        recoveryActions,
        sessionOnlyKeys: [],
        warning:
          `${availability.reason} Los valores existentes se conservarán sin escribir secretos nuevos en texto plano; las claves nuevas que introduzcas solo se mantendrán en memoria durante esta sesión.${wipeNotice}`
      };
      return {
        secrets: plaintextSecrets,
        encryptedSecrets: existingEncrypted,
        diskConfig: effectiveDiskConfig,
        needsSave: false,
        status: this.getStatus()
      };
    }

    this.legacyDiskPlaintextSecrets = {};
    this.sessionOnlyKeys = [];
    const decryptedSecrets = {};
    const finalEncrypted = { ...existingEncrypted };
    const migratedKeys = [];
    const decryptionErrors = [];

    for (const key of SECRET_CONFIG_KEYS) {
      const plain = plaintextSecrets[key];
      const cipher = typeof existingEncrypted[key] === 'string' ? existingEncrypted[key].trim() : '';

      if (plain) {
        try {
          const sealed = this.encryptSecretSync(plain);
          const roundTrip = this.decryptSecretSync(sealed);
          if (roundTrip !== plain) {
            throw new Error(`Fallo de verificación round-trip para ${key}`);
          }
          decryptedSecrets[key] = plain;
          finalEncrypted[key] = sealed;
          migratedKeys.push(key);
        } catch {
          decryptionErrors.push(key);
          decryptedSecrets[key] = plain;
        }
      } else if (cipher) {
        try {
          decryptedSecrets[key] = this.decryptSecretSync(cipher);
        } catch {
          decryptionErrors.push(key);
          decryptedSecrets[key] = '';
        }
      } else {
        decryptedSecrets[key] = '';
        delete finalEncrypted[key];
      }
    }

    let warning = '';
    if (decryptionErrors.length > 0) {
      warning =
        `No se pudieron descifrar con safeStorage las claves (${decryptionErrors.join(', ')}). ` +
        'Si importaste config.json desde otro equipo o perfil de Windows, vuelve a introducirlas en Ajustes.';
    }
    if (this.lastWipeWarnings.length > 0) {
      warning = [warning, `Aviso al limpiar copia temporal: ${this.lastWipeWarnings.join('; ')}.`]
        .filter(Boolean)
        .join(' ');
    }

    this.status = {
      available: true,
      mode: 'safe_storage',
      encryptedAtRest: true,
      migratedKeys,
      decryptionErrors,
      recoveryActions,
      sessionOnlyKeys: [],
      warning
    };

    const needsMigrationWrite =
      Boolean(configPath) && (plaintextKeysPresent.length > 0 || !effectiveDiskConfig.vaultVersion);
    if (needsMigrationWrite && decryptionErrors.length === 0) {
      const diskPayload = {
        ...this.stripPlaintextSecrets(effectiveDiskConfig),
        vaultVersion: 1,
        encryptedSecrets: finalEncrypted
      };
      this.writeFileAtomicSync(configPath, JSON.stringify(diskPayload, null, 2));

      // Verificar que no quedó ninguna copia en claro ni .pre-vault.bak tras la migración
      const verifiedDisk = tryReadJsonSync(configPath) || {};
      for (const secretKey of SECRET_CONFIG_KEYS) {
        if (verifiedDisk[secretKey]) {
          throw new Error(`Verificación post-migración fallida: "${secretKey}" permaneció en claro en disco.`);
        }
      }
      const residualBackup = `${configPath}.pre-vault.bak`;
      if (fs.existsSync(residualBackup)) {
        const cleanResidual = secureWipeFileSync(residualBackup);
        if (!cleanResidual.ok) {
          this.status.warning = [this.status.warning, cleanResidual.error].filter(Boolean).join(' ');
          if (!cleanResidual.unlinked) {
            throw new Error(`No se pudo eliminar la copia en claro residual: ${cleanResidual.error}`);
          }
        }
      } else if (this.lastWipeWarnings.length > 0) {
        this.status.warning = [this.status.warning, ...this.lastWipeWarnings].filter(Boolean).join(' ');
      }
    }

    return {
      secrets: decryptedSecrets,
      encryptedSecrets: finalEncrypted,
      diskConfig: effectiveDiskConfig,
      needsSave: needsMigrationWrite,
      status: this.getStatus()
    };
  }

  /**
   * Construye el objeto listo para guardar en disco, eliminando secretos nuevos en texto plano.
   * Si `safeStorage` no está disponible, conserva las claves ya persistidas (cifradas o legadas)
   * sin escribir secretos nuevos en claro y avisa explícitamente.
   */
  buildDiskConfig(fullConfig, existingEncryptedFallback = {}) {
    const cleanDisk = this.stripPlaintextSecrets(fullConfig);
    delete cleanDisk.vaultStatus;

    if (!this.status.available) {
      cleanDisk.vaultVersion = fullConfig.vaultVersion || 1;
      const preservedEncrypted = { ...(existingEncryptedFallback || {}) };
      const sessionOnlyKeys = [];

      for (const key of SECRET_CONFIG_KEYS) {
        const runtimeVal = typeof fullConfig[key] === 'string' ? fullConfig[key].trim() : '';
        const priorPlain =
          typeof this.legacyDiskPlaintextSecrets[key] === 'string'
            ? this.legacyDiskPlaintextSecrets[key].trim()
            : '';

        if (!runtimeVal) {
          // Borrado explícito (p. ej. desconexión de conector / limpiar clave)
          delete this.legacyDiskPlaintextSecrets[key];
          delete preservedEncrypted[key];
        } else if (priorPlain && runtimeVal === priorPlain) {
          // Valor legado ya presente en disco: se conserva sin perderse al guardar otros ajustes
          cleanDisk[key] = priorPlain;
        } else {
          // Secreto nuevo o modificado sin almacenamiento seguro disponible: conservar el previo si había,
          // nunca escribir un secreto nuevo en texto plano a disco
          if (priorPlain) {
            cleanDisk[key] = priorPlain;
          }
          sessionOnlyKeys.push(key);
        }
      }

      if (Object.keys(preservedEncrypted).length > 0) {
        cleanDisk.encryptedSecrets = preservedEncrypted;
      }

      this.sessionOnlyKeys = sessionOnlyKeys;
      this.status.sessionOnlyKeys = [...sessionOnlyKeys];
      if (sessionOnlyKeys.length > 0) {
        this.status.warning =
          `Almacenamiento seguro (safeStorage) no disponible: las claves nuevas (${sessionOnlyKeys.join(', ')}) se mantienen solo en memoria para esta sesión y NO se escribieron en texto plano en disco; el resto de ajustes y secretos previos se conservan.`;
      }
      return cleanDisk;
    }

    const sealedMap = { ...existingEncryptedFallback };
    const decryptionErrors = new Set(this.status.decryptionErrors || []);
    for (const key of SECRET_CONFIG_KEYS) {
      const val = typeof fullConfig[key] === 'string' ? fullConfig[key].trim() : '';
      if (val) {
        sealedMap[key] = this.encryptSecretSync(val);
        decryptionErrors.delete(key);
      } else if (!decryptionErrors.has(key)) {
        delete sealedMap[key];
      }
    }
    this.status.decryptionErrors = Array.from(decryptionErrors);
    this.sessionOnlyKeys = [];
    this.status.sessionOnlyKeys = [];

    cleanDisk.vaultVersion = 1;
    cleanDisk.encryptedSecrets = sealedMap;
    return cleanDisk;
  }
}

module.exports = {
  SecretVault,
  secretVault: new SecretVault(),
  SECRET_CONFIG_KEYS,
  secureWipeFileSync,
  MAX_SECURE_WIPE_BYTES
};
