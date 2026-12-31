const fs = require('fs');
const os = require('os');
const path = require('path');
const { app } = require('electron');
const eventBus = require('./event-bus');
const { secretVault, SECRET_CONFIG_KEYS } = require('./secret-vault');

function normalizeDirForCompare(dirPath) {
  const resolved = path.resolve(String(dirPath || '').trim()).replace(/[\\/]+$/, '');
  return process.platform === 'win32' ? resolved.toLowerCase() : resolved;
}

function isHomeDirectoryPath(candidatePath) {
  if (!candidatePath || !String(candidatePath).trim()) return false;
  return normalizeDirForCompare(candidatePath) === normalizeDirForCompare(os.homedir());
}

function getDefaultWorkspaceDir() {
  let baseParent = '';
  try {
    baseParent = app.getPath('documents');
  } catch {
    baseParent = '';
  }
  const fallbackParent = baseParent && baseParent.trim() ? baseParent.trim() : os.homedir();
  const defaultDir = path.join(fallbackParent, 'AlphaWorkspace');
  try {
    if (!fs.existsSync(defaultDir)) {
      fs.mkdirSync(defaultDir, { recursive: true });
    }
  } catch {}
  return defaultDir;
}

class ConfigManager {
  constructor() {
    this.configPath = null;
    this.encryptedSecretsCache = {};
    this.homeWorkspaceWasRestricted = false;
    this.vaultStatus = secretVault.getStatus();
    this.config = {
      onboardingCompleted: false,
      username: '',
      language: 'es',
      aiProvider: 'alpha-cloud',
      apiKey: '',
      groqApiKey: '',
      openRouterApiKey: '',
      groqModel: 'openai/gpt-oss-120b',
      openRouterModel: 'meta-llama/llama-3.3-70b-instruct:free',
      cloudGatewayUrl: 'https://alpha-cloud-gateway.alphagenesis.workers.dev',
      cloudGatewayToken: '',
      cloudAdminSecret: '',
      remoteBridgeEnabled: true,
      updateFeedUrl: 'https://github.com/alphaddiction/alphagenesis/releases/latest/download',
      localAiEndpoint: 'http://localhost:11434/v1/chat/completions',
      localModelName: 'llama3',
      workspaceDir: '',
      homeWorkspaceAuthorized: false,
      autoStart: false,
      minimizeToTray: false,
      backgroundListening: true,
      shortcut: 'CommandOrControl+Alt+A',
      voiceShortcut: 'CommandOrControl+Shift+M',
      wakeWord: 'oye alpha',
      stopWord: 'para alpha',
      wakeWordEnabled: true,
      voicePauseDelayMs: 3300,
      voiceProximityFilterEnabled: true,
      theme: 'dark',
      developerMode: true,
      soundEnabled: true,
      ttsEngine: 'auto',
      ttsVoiceId: 'es-ES-AlvaroNeural',
      ttsEnglishVoiceId: 'en-US-AndrewMultilingualNeural',
      ttsRate: 1.05,
      notionEnabled: false,
      notionToken: '',
      notionWorkspaceName: '',
      notionBotName: '',
      googleEnabled: false,
      googleAuthMode: '',
      googleClientId: '',
      googleClientSecret: '',
      googleAccessToken: '',
      googleRefreshToken: '',
      googleAccessExpiresAt: 0,
      googleUserEmail: '',
      vscodeBridgeEnabled: false,
      vscodeBridgeAutoTypecheck: false,
      vscodeBridgeUrl: '',
      vscodeBridgeToken: '',
      discordEnabled: false,
      discordGatewayAutoStart: true,
      discordBotToken: '',
      discordBotUsername: '',
      discordBotId: '',
      whatsappCloudEnabled: false,
      whatsappPhoneNumberId: '',
      whatsappCloudToken: '',
      easyModeEnabled: false,
      profileAvatarDataUrl: '',
      userConsents: {
        voiceCapture: true,
        continuousListening: false,
        ambientListening: false,
        antiBurnoutEnabled: false,
        audioCloudTransmission: true,
        audioSampleStorage: true,
        cloudFallback: true,
        persistentMemory: true,
        adaptiveUserModel: true,
        emotionalAdaptation: false,
        voiceProsodyAnalysis: false,
        voiceSpeakerVerification: false,
        screenCapture: true,
        errorTelemetry: true
      }
    };
  }

  normalizeSpeechPreferences(currentPrefs, patchPrefs) {
    const base = {
      omitParentheses: true,
      slashMode: 'barra',
      stripMarkdownSymbols: true,
      customReplacements: []
    };
    const merged = {
      ...base,
      ...(currentPrefs && typeof currentPrefs === 'object' ? currentPrefs : {}),
      ...(patchPrefs && typeof patchPrefs === 'object' ? patchPrefs : {})
    };
    const slashMode =
      merged.slashMode === 'barra' || merged.slashMode === 'omit' || merged.slashMode === 'raw'
        ? merged.slashMode
        : 'barra';
    const rawRules = Array.isArray(merged.customReplacements) ? merged.customReplacements : [];
    const customReplacements = [];
    for (const item of rawRules) {
      if (item && typeof item === 'object' && typeof item.from === 'string' && typeof item.to === 'string') {
        const from = item.from.trim().slice(0, 80);
        const to = item.to.slice(0, 120);
        if (from) customReplacements.push({ from, to });
      }
      if (customReplacements.length >= 30) break;
    }
    return {
      omitParentheses: typeof merged.omitParentheses === 'boolean' ? merged.omitParentheses : true,
      slashMode,
      stripMarkdownSymbols: typeof merged.stripMarkdownSymbols === 'boolean' ? merged.stripMarkdownSymbols : true,
      customReplacements
    };
  }

  normalizeUserConsents(currentConsents, patchConsents) {
    const base = {
      voiceCapture: true,
      continuousListening: false,
      ambientListening: false,
      audioCloudTransmission: true,
      audioSampleStorage: true,
      cloudFallback: true,
      persistentMemory: true,
      adaptiveUserModel: true,
      emotionalAdaptation: false,
      antiBurnoutEnabled: false,
      voiceProsodyAnalysis: false,
      voiceSpeakerVerification: false,
      screenCapture: true,
      errorTelemetry: true,
      ...(currentConsents && typeof currentConsents === 'object' ? currentConsents : {})
    };
    const next = {
      ...base,
      ...(patchConsents && typeof patchConsents === 'object' ? patchConsents : {})
    };
    next.emotionalAdaptation = next.emotionalAdaptation === true;
    next.antiBurnoutEnabled = next.antiBurnoutEnabled === true;
    next.voiceProsodyAnalysis = next.voiceProsodyAnalysis === true;
    next.voiceSpeakerVerification = next.voiceSpeakerVerification === true;

    const patch = patchConsents && typeof patchConsents === 'object' ? patchConsents : {};
    if (patch.audioCloudTransmission !== undefined && patch.cloudFallback === undefined) {
      next.cloudFallback = Boolean(patch.audioCloudTransmission);
    } else if (patch.cloudFallback !== undefined && patch.audioCloudTransmission === undefined) {
      next.audioCloudTransmission = Boolean(patch.cloudFallback);
    } else {
      next.audioCloudTransmission = next.audioCloudTransmission !== false && next.cloudFallback !== false;
      next.cloudFallback = next.audioCloudTransmission;
    }

    if (patch.continuousListening !== undefined && patch.ambientListening === undefined) {
      next.ambientListening = Boolean(patch.continuousListening);
    } else if (patch.ambientListening !== undefined && patch.continuousListening === undefined) {
      next.continuousListening = Boolean(patch.ambientListening);
    } else {
      const active = Boolean(next.continuousListening || next.ambientListening);
      next.continuousListening = active;
      next.ambientListening = active;
    }

    return next;
  }

  getDefaultWorkspaceDir() {
    return getDefaultWorkspaceDir();
  }

  applyWorkspaceSafetyDefaults(rawWorkspaceDir, homeAuthorizedFlag) {
    const clean = typeof rawWorkspaceDir === 'string' ? rawWorkspaceDir.trim() : '';
    if (!clean) {
      this.homeWorkspaceWasRestricted = false;
      this.config.workspaceDir = getDefaultWorkspaceDir();
      this.config.homeWorkspaceAuthorized = false;
      return;
    }

    if (isHomeDirectoryPath(clean) && homeAuthorizedFlag !== true) {
      this.homeWorkspaceWasRestricted = true;
      this.config.workspaceDir = getDefaultWorkspaceDir();
      this.config.homeWorkspaceAuthorized = false;
      return;
    }

    this.homeWorkspaceWasRestricted = false;
    this.config.workspaceDir = path.resolve(clean);
    this.config.homeWorkspaceAuthorized = Boolean(homeAuthorizedFlag === true && isHomeDirectoryPath(clean));
  }

  /**
   * Inicializa la configuración descifrando y migrando secretos de forma atómica con safeStorage,
   * recuperando posibles backups interrumpidos y acotando el workspace automático.
   */
  async initializeAsync() {
    try {
      // Cargar variables de .env.local si faltan en process.env (desarrollo local / Discord / failover)
      try {
        const localEnvPath = path.resolve(__dirname, '../../../.env.local');
        if (fs.existsSync(localEnvPath)) {
          const lines = fs.readFileSync(localEnvPath, 'utf8').split(/\r?\n/);
          for (const rawLine of lines) {
            const line = rawLine.trim();
            if (!line || line.startsWith('#')) continue;
            const eqIdx = line.indexOf('=');
            if (eqIdx <= 0) continue;
            const k = line.slice(0, eqIdx).trim();
            const v = line.slice(eqIdx + 1).trim().replace(/^['"]|['"]$/g, '');
            if (k && v && !process.env[k]) {
              process.env[k] = v;
            }
          }
        }
      } catch {}

      const userDataPath = app.getPath('userData');
      this.configPath = path.join(userDataPath, 'config.json');

      const migration = await secretVault.loadAndMigrateAsync(this.configPath);
      this.vaultStatus = migration.status;
      this.encryptedSecretsCache = migration.encryptedSecrets || {};

      const diskData = migration.diskConfig || {};
      const cleanDiskFields = secretVault.stripPlaintextSecrets(diskData);
      delete cleanDiskFields.encryptedSecrets;
      delete cleanDiskFields.vaultVersion;

      this.config = {
        ...this.config,
        ...cleanDiskFields,
        ...migration.secrets,
        userConsents: this.normalizeUserConsents(this.config.userConsents, cleanDiskFields.userConsents),
        speechPreferences: this.normalizeSpeechPreferences(
          this.config.speechPreferences,
          cleanDiskFields.speechPreferences
        )
      };
      this.applyWorkspaceSafetyDefaults(cleanDiskFields.workspaceDir, cleanDiskFields.homeWorkspaceAuthorized);

      if (!fs.existsSync(this.configPath)) {
        this.save();
      }

      if (this.homeWorkspaceWasRestricted) {
        console.warn(
          `🛡️ [Security] El workspace previo apuntaba al directorio personal completo sin autorización explícita; acotado a "${this.config.workspaceDir}".`
        );
      }
      if (this.vaultStatus.recoveryActions && this.vaultStatus.recoveryActions.length > 0) {
        console.warn(
          `🔧 [SecretVault] Recuperación aplicada tras cierre previo (${this.vaultStatus.recoveryActions.join(', ')}).`
        );
      }
      if (this.vaultStatus.warning) {
        console.warn('⚠️ [SecretVault]:', this.vaultStatus.warning);
      } else if (this.vaultStatus.migratedKeys.length > 0) {
        console.log(
          `🔐 [SecretVault] Secretos migrados a almacenamiento cifrado (${this.vaultStatus.migratedKeys.join(', ')}).`
        );
      }

      console.log('✅ Configuration Manager inicializado. Ruta:', this.configPath);
      eventBus.publish('config:loaded', this.config);
      return this.config;
    } catch (err) {
      console.error('❌ Error al inicializar ConfigManager (async):', err);
      return this.config;
    }
  }

  initialize() {
    if (this.configPath && this.vaultStatus.mode !== 'uninitialized') {
      return this.config;
    }
    try {
      const userDataPath = app.getPath('userData');
      this.configPath = path.join(userDataPath, 'config.json');
      secretVault.recoverPendingMigrationSync(this.configPath);

      if (fs.existsSync(this.configPath)) {
        const fileContent = fs.readFileSync(this.configPath, 'utf8');
        const parsed = JSON.parse(fileContent || '{}');
        this.config = {
          ...this.config,
          ...secretVault.stripPlaintextSecrets(parsed),
          userConsents: this.normalizeUserConsents(this.config.userConsents, parsed.userConsents),
          speechPreferences: this.normalizeSpeechPreferences(
            this.config.speechPreferences,
            parsed.speechPreferences
          )
        };
        this.applyWorkspaceSafetyDefaults(parsed.workspaceDir, parsed.homeWorkspaceAuthorized);
      } else {
        this.applyWorkspaceSafetyDefaults('', false);
        this.save();
      }
      console.log('✅ Configuration Manager inicializado. Ruta:', this.configPath);
      eventBus.publish('config:loaded', this.config);
    } catch (err) {
      console.error('❌ Error al inicializar ConfigManager:', err);
    }
    return this.config;
  }

  getConfig() {
    return this.config;
  }

  getVaultStatus() {
    return this.vaultStatus || secretVault.getStatus();
  }

  hasEncryptedStorage() {
    return Boolean(this.vaultStatus && this.vaultStatus.available);
  }

  saveConfig(newConfig) {
    const incoming = { ...(newConfig || {}) };
    delete incoming.vaultStatus;
    delete incoming.encryptedSecrets;
    delete incoming.vaultVersion;
    delete incoming.homeWorkspaceRestrictedWarning;
    delete incoming.defaultWorkspaceDir;

    const merged = {
      ...this.config,
      ...incoming,
      userConsents: this.normalizeUserConsents(this.config.userConsents, incoming.userConsents),
      speechPreferences: this.normalizeSpeechPreferences(
        this.config.speechPreferences,
        incoming.speechPreferences
      )
    };
    if (incoming.workspaceDir !== undefined || incoming.homeWorkspaceAuthorized !== undefined) {
      if (isHomeDirectoryPath(merged.workspaceDir) && merged.homeWorkspaceAuthorized !== true) {
        throw new Error(
          'Usar el directorio personal completo como workspace requiere confirmación explícita del usuario.'
        );
      }
      if (!isHomeDirectoryPath(merged.workspaceDir)) {
        merged.homeWorkspaceAuthorized = false;
      }
      this.homeWorkspaceWasRestricted = false;
    }

    if (incoming.voicePauseDelayMs !== undefined) {
      const parsedDelay = Number(incoming.voicePauseDelayMs);
      merged.voicePauseDelayMs = Number.isFinite(parsedDelay)
        ? Math.min(6000, Math.max(1500, Math.round(parsedDelay)))
        : 3300;
    }
    if (incoming.voiceProximityFilterEnabled !== undefined) {
      merged.voiceProximityFilterEnabled = incoming.voiceProximityFilterEnabled !== false;
    }

    this.config = merged;
    this.save();
    eventBus.publish('config:updated', this.config);
    return this.config;
  }

  save() {
    if (!this.configPath) return;
    try {
      const diskObject = secretVault.buildDiskConfig(this.config, this.encryptedSecretsCache);
      this.vaultStatus = secretVault.getStatus();
      this.encryptedSecretsCache = diskObject.encryptedSecrets || {};
      secretVault.writeFileAtomicSync(this.configPath, JSON.stringify(diskObject, null, 2));
    } catch (err) {
      console.error('❌ Error al guardar config.json:', err);
    }
  }
}

module.exports = new ConfigManager();
module.exports.SECRET_CONFIG_KEYS = SECRET_CONFIG_KEYS;
module.exports.getDefaultWorkspaceDir = getDefaultWorkspaceDir;
module.exports.isHomeDirectoryPath = isHomeDirectoryPath;
