import * as fs from 'fs';
import * as path from 'path';
import * as os from 'os';
import * as crypto from 'crypto';
import { IDeviceRuntimeContext, IVoiceIdentityProfile } from './types';
import { extractAcousticFeatures, IVoiceprintProfile, parseWavPcmMono } from './acoustic-analyzer';
import { eventBus } from '../genesis-core/event-bus';
import { serviceRegistry } from '../genesis-core/service-registry';

export class VoiceProfileManager {
  private static instance: VoiceProfileManager;
  private storageFilePath: string = '';
  private samplesDir: string = '';
  private memoryProfiles: Record<string, IVoiceIdentityProfile> = {};
  private voiceprintCache = new Map<string, { samplePath: string; updatedAt: string; voiceprint: IVoiceprintProfile }>();

  private constructor() {
    this.initPaths();
  }

  public static getInstance(): VoiceProfileManager {
    if (!VoiceProfileManager.instance) {
      VoiceProfileManager.instance = new VoiceProfileManager();
    }
    return VoiceProfileManager.instance;
  }

  private initPaths(): void {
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

    for (const baseDir of candidates) {
      try {
        if (!fs.existsSync(baseDir)) {
          fs.mkdirSync(baseDir, { recursive: true });
        }
        const samples = path.join(baseDir, 'voice-samples');
        if (!fs.existsSync(samples)) {
          fs.mkdirSync(samples, { recursive: true });
        }
        const testFile = path.join(baseDir, 'voice-profiles.json');
        this.storageFilePath = testFile;
        this.samplesDir = samples;
        return;
      } catch {
        // Probar siguiente ruta si hay EPERM en sandbox
      }
    }
  }

  public getRuntimeContext(): IDeviceRuntimeContext {
    const hostname = os.hostname() || 'unknown-host';
    let osUsername = 'user';
    try {
      osUsername = os.userInfo().username || 'user';
    } catch {}
    const platform = os.platform();
    const arch = os.arch();
    const rawFingerprint = `${hostname}|${osUsername}|${platform}|${arch}`;
    const hash = crypto.createHash('sha256').update(rawFingerprint).digest('hex').slice(0, 12);

    return {
      deviceId: `dev_${hash}`,
      hostname,
      osUsername,
      platform,
      arch
    };
  }

  private normalizeUser(username: string): string {
    return (username || 'default').trim().toLowerCase().replace(/[^a-z0-9_-]/g, '_') || 'default';
  }

  private makeProfileKey(username: string, deviceId: string): string {
    return `${this.normalizeUser(username)}@${deviceId}`;
  }

  private loadProfilesMap(): Record<string, IVoiceIdentityProfile> {
    if (this.storageFilePath && fs.existsSync(this.storageFilePath)) {
      try {
        const raw = fs.readFileSync(this.storageFilePath, 'utf8');
        const parsed = JSON.parse(raw || '{}');
        let migrated = false;
        for (const key of Object.keys(parsed)) {
          const p = parsed[key];
          if (p && p.voiceStudioEndpoint === 'http://127.0.0.1:8000') {
            p.voiceStudioEndpoint = 'http://127.0.0.1:3900';
            migrated = true;
          }
          if (p && p.voiceStudioClonePath === '/api/voices/clone') {
            p.voiceStudioClonePath = '/profiles';
            migrated = true;
          }
          if (p && p.voiceStudioTtsPath === '/api/tts') {
            p.voiceStudioTtsPath = '/v1/audio/speech';
            migrated = true;
          }
        }
        this.memoryProfiles = { ...parsed };
        if (migrated) {
          this.saveProfilesMap(this.memoryProfiles);
        }
      } catch {
        // Mantener copia en memoria si el archivo está corrupto
      }
    }
    return this.memoryProfiles;
  }

  private saveProfilesMap(map: Record<string, IVoiceIdentityProfile>): void {
    this.memoryProfiles = { ...map };
    if (!this.storageFilePath) return;
    try {
      fs.writeFileSync(this.storageFilePath, JSON.stringify(map, null, 2), 'utf8');
    } catch {
      // Respaldado en memoria si el disco no permite escribir
    }
  }

  public listProfiles(): IVoiceIdentityProfile[] {
    return Object.values(this.loadProfilesMap());
  }

  public getProfileForController(username: string): IVoiceIdentityProfile | null {
    const ctx = this.getRuntimeContext();
    const map = this.loadProfilesMap();
    const key = this.makeProfileKey(username, ctx.deviceId);
    const existing = map[key] || null;
    if (existing) {
      existing.lastSeenAt = new Date().toISOString();
      map[key] = existing;
      this.saveProfilesMap(map);
    }
    return existing;
  }

  public shouldPromptVoiceSample(username: string): boolean {
    if (!username || !username.trim()) return false;
    const profile = this.getProfileForController(username);
    if (!profile) return true;
    return profile.sampleStatus === 'none';
  }

  private ensureProfile(username: string): { key: string; profile: IVoiceIdentityProfile; map: Record<string, IVoiceIdentityProfile> } {
    const ctx = this.getRuntimeContext();
    const map = this.loadProfilesMap();
    const key = this.makeProfileKey(username, ctx.deviceId);
    const now = new Date().toISOString();

    const profile: IVoiceIdentityProfile = map[key] || {
      profileId: `vp_${crypto.createHash('md5').update(key).digest('hex').slice(0, 10)}`,
      username: username.trim() || ctx.osUsername,
      normalizedUser: this.normalizeUser(username),
      deviceId: ctx.deviceId,
      hostname: ctx.hostname,
      osUsername: ctx.osUsername,
      platform: ctx.platform,
      sampleStatus: 'none',
      sampleDurationSec: 0,
      sampleAudioPath: null,
      sampleMimeType: null,
      voiceStudioEndpoint: 'http://127.0.0.1:3900',
      voiceStudioClonePath: '/profiles',
      voiceStudioTtsPath: '/v1/audio/speech',
      voiceStudioVoiceId: null,
      clonedVoiceEnabled: false,
      createdAt: now,
      updatedAt: now,
      lastSeenAt: now
    };

    profile.username = username.trim() || profile.username;
    profile.lastSeenAt = now;
    return { key, profile, map };
  }

  public isSampleStorageAllowed(): boolean {
    try {
      const configManager = serviceRegistry.has('core:config-manager')
        ? serviceRegistry.get<any>('core:config-manager')
        : null;
      const consents = configManager?.get?.('userConsents') || {};
      return consents.voiceCapture !== false && consents.audioSampleStorage !== false;
    } catch {
      return true;
    }
  }

  public saveVoiceSample(params: {
    username: string;
    audioBase64: string;
    mimeType: string;
    durationSec: number;
    voiceStudioEndpoint?: string;
    voiceStudioClonePath?: string;
    voiceStudioTtsPath?: string;
  }): IVoiceIdentityProfile {
    if (!this.isSampleStorageAllowed()) {
      throw new Error(
        'El almacenamiento de muestras de audio en disco está desactivado en Privacidad y Consentimientos.'
      );
    }
    const { key, profile, map } = this.ensureProfile(params.username);
    const cleanMime = (params.mimeType || 'audio/webm').split(';')[0].trim();
    const ext = cleanMime.includes('wav') ? 'wav' : cleanMime.includes('mp4') ? 'm4a' : 'webm';
    const fileName = `${profile.normalizedUser}_${profile.deviceId}.${ext}`;

    let savedPath: string | null = null;
    if (this.samplesDir && params.audioBase64) {
      try {
        const targetPath = path.join(this.samplesDir, fileName);
        fs.writeFileSync(targetPath, Buffer.from(params.audioBase64, 'base64'));
        savedPath = targetPath;
      } catch {
        savedPath = null;
      }
    }

    const now = new Date().toISOString();
    profile.sampleStatus = 'recorded_local';
    profile.sampleDurationSec = params.durationSec;
    profile.sampleAudioPath = savedPath;
    profile.sampleMimeType = cleanMime;
    if (params.voiceStudioEndpoint) profile.voiceStudioEndpoint = params.voiceStudioEndpoint.trim();
    if (params.voiceStudioClonePath) profile.voiceStudioClonePath = params.voiceStudioClonePath.trim();
    if (params.voiceStudioTtsPath) profile.voiceStudioTtsPath = params.voiceStudioTtsPath.trim();
    profile.updatedAt = now;
    profile.lastError = undefined;

    map[key] = profile;
    this.saveProfilesMap(map);
    eventBus.publish('voice:profile-sample-saved', { profileId: profile.profileId, username: profile.username, deviceId: profile.deviceId });
    return profile;
  }

  public markSkipped(username: string): IVoiceIdentityProfile {
    const { key, profile, map } = this.ensureProfile(username);
    profile.sampleStatus = 'skipped';
    profile.updatedAt = new Date().toISOString();
    map[key] = profile;
    this.saveProfilesMap(map);
    eventBus.publish('voice:profile-skipped', { profileId: profile.profileId, username: profile.username, deviceId: profile.deviceId });
    return profile;
  }

  public updateProfileSettings(
    username: string,
    updates: Partial<
      Pick<
        IVoiceIdentityProfile,
        | 'sampleStatus'
        | 'voiceStudioEndpoint'
        | 'voiceStudioClonePath'
        | 'voiceStudioTtsPath'
        | 'voiceStudioVoiceId'
        | 'clonedVoiceEnabled'
        | 'lastError'
      >
    >
  ): IVoiceIdentityProfile {
    const { key, profile, map } = this.ensureProfile(username);
    Object.assign(profile, updates);
    profile.updatedAt = new Date().toISOString();
    map[key] = profile;
    this.saveProfilesMap(map);
    eventBus.publish('voice:profile-updated', { profileId: profile.profileId, username: profile.username });
    return profile;
  }

  public readSampleBase64(profile: IVoiceIdentityProfile): string | null {
    if (!profile.sampleAudioPath || !fs.existsSync(profile.sampleAudioPath)) return null;
    try {
      return fs.readFileSync(profile.sampleAudioPath).toString('base64');
    } catch {
      return null;
    }
  }

  /**
   * Extrae únicamente la huella espectral numérica (sin guardar copias extra de audio)
   * desde la muestra autorizada de 10s para verificar que habla el propietario.
   */
  public getOwnerVoiceprint(username: string): IVoiceprintProfile | null {
    const profile = this.getProfileForController(username);
    if (!profile || !profile.sampleAudioPath || !fs.existsSync(profile.sampleAudioPath)) {
      return null;
    }
    const cacheKey = profile.profileId;
    const cached = this.voiceprintCache.get(cacheKey);
    if (cached && cached.samplePath === profile.sampleAudioPath && cached.updatedAt === profile.updatedAt) {
      return cached.voiceprint;
    }

    try {
      const rawBytes = fs.readFileSync(profile.sampleAudioPath);
      const parsed = parseWavPcmMono(rawBytes);
      if (!parsed) return null;
      const analysis = extractAcousticFeatures(parsed.samples, parsed.sampleRateHz);
      if (analysis.voiceprint.frameCount < 25) return null;
      this.voiceprintCache.set(cacheKey, {
        samplePath: profile.sampleAudioPath,
        updatedAt: profile.updatedAt,
        voiceprint: analysis.voiceprint
      });
      return analysis.voiceprint;
    } catch {
      return null;
    }
  }
}

export const voiceProfileManager = VoiceProfileManager.getInstance();
