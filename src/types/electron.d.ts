import type { ISpeechPreferences } from '../../shared/utils/speech-sanitizer';
import type { IVoiceProsodySignals } from '../../core/persona-engine/affective-cues';
import type { IVoiceprintProfile } from '../../core/voice/acoustic-analyzer';

export interface AlphaConfig {
  shortcut: string;
  voiceShortcut?: string;
  wakeWord?: string;
  stopWord?: string;
  wakeWordEnabled?: boolean;
  voicePauseDelayMs?: number;
  voiceProximityFilterEnabled?: boolean;
  minimizeToTray?: boolean;
  backgroundListening?: boolean;
  autoStart: boolean;
  developerMode: boolean;
  theme: string;
  onboardingCompleted?: boolean;
  username?: string;
  profileAvatarDataUrl?: string;
  language?: string;
  aiProvider?: string;
  ttsEngine?: 'auto' | 'alpha-cloud' | 'voicestudio-local' | 'system';
  ttsVoiceId?: string;
  ttsEnglishVoiceId?: string;
  ttsRate?: number;
  speechPreferences?: ISpeechPreferences;
  apiKey?: string;
  apiKeyConfigured?: boolean;
  apiKeyPreview?: string;
  groqApiKey?: string;
  groqApiKeyConfigured?: boolean;
  groqApiKeyPreview?: string;
  openRouterApiKey?: string;
  openRouterApiKeyConfigured?: boolean;
  openRouterApiKeyPreview?: string;
  cloudGatewayUrl?: string;
  cloudGatewayToken?: string;
  cloudGatewayTokenConfigured?: boolean;
  cloudGatewayTokenPreview?: string;
  remoteBridgeEnabled?: boolean;
  cloudAdminConfigured?: boolean;
  vaultStatus?: {
    available: boolean;
    mode: string;
    encryptedAtRest: boolean;
    migratedKeys?: string[];
    decryptionErrors?: string[];
    recoveryActions?: string[];
    sessionOnlyKeys?: string[];
    warning?: string;
  };
  notionConfigured?: boolean;
  notionEnabled?: boolean;
  notionWorkspaceName?: string;
  notionBotName?: string;
  notionTokenPreview?: string;
  googleOAuthConfigured?: boolean;
  googleAuthMode?: 'local' | 'gateway' | '';
  googleClientId?: string;
  googleClientSecretConfigured?: boolean;
  googleClientSecretPreview?: string;
  googleConfigured?: boolean;
  googleEnabled?: boolean;
  googleUserEmail?: string;
  vscodeBridgeEnabled?: boolean;
  vscodeBridgeAutoTypecheck?: boolean;
  vscodeBridgeUrl?: string;
  vscodeBridgeToken?: string;
  vscodeBridgeTokenConfigured?: boolean;
  vscodeBridgeTokenPreview?: string;
  discordEnabled?: boolean;
  discordConfigured?: boolean;
  discordBotUsername?: string;
  discordBotId?: string;
  discordTokenPreview?: string;
  whatsappCloudConfigured?: boolean;
  whatsappCloudEnabled?: boolean;
  whatsappPhoneNumberId?: string;
  whatsappCloudTokenPreview?: string;
  updateFeedUrl?: string;
  localAiEndpoint?: string;
  localModelName?: string;
  workspaceDir?: string;
  homeDirectoryPath?: string;
  defaultWorkspaceDir?: string;
  homeWorkspaceAuthorized?: boolean;
  homeWorkspaceRestrictedWarning?: boolean;
  soundEnabled?: boolean;
  easyModeEnabled?: boolean;
  helpSeen?: boolean;
  userConsents?: {
    voiceCapture?: boolean;
    continuousListening?: boolean;
    ambientListening?: boolean;
    audioCloudTransmission?: boolean;
    audioSampleStorage?: boolean;
    persistentMemory?: boolean;
    adaptiveUserModel?: boolean;
    emotionalAdaptation?: boolean;
    antiBurnoutEnabled?: boolean;
    voiceProsodyAnalysis?: boolean;
    voiceSpeakerVerification?: boolean;
    cloudFallback?: boolean;
    screenCapture?: boolean;
    errorTelemetry?: boolean;
  };
}

export interface IEmergencyGatewayRevocationStatus {
  attempted: boolean;
  revoked: boolean;
  tokenType: string;
  reason?: string;
  tokenId?: string;
}

export interface IEmergencyModeStatus {
  frozen: boolean;
  activatedAt: string | null;
  reason: string;
  terminatedProcessesCount: number;
  gatewayRevocation: IEmergencyGatewayRevocationStatus | null;
  externalHostsNote: string;
}

export interface IAuthorizedAttachmentInfo {
  canonicalPath: string;
  name: string;
  ext: string;
  sizeBytes: number;
}

export interface IMemoryEntryItem {
  id: string;
  workspaceId: string;
  userId?: string;
  category: string;
  title: string;
  content: string;
  tags: string[];
  importance?: number;
  createdAt?: string;
  updatedAt?: string;
}

export interface ICloudPlanStatus {
  ok: boolean;
  valid?: boolean;
  plan?: string;
  planId?: string;
  planName?: string;
  priceEurMonthly?: number;
  unlimited?: boolean;
  role?: string;
  source?: string;
  remainingToday?: number | null;
  dailyLimit?: number | null;
  imageWeek?: string;
  weeklyImageLimit?: number | null;
  imagesUsedThisWeek?: number;
  imagesRemainingThisWeek?: number | null;
  persistentQuota?: boolean;
  allowedModels?: string[];
  error?: string;
}

export interface IGeneratedMediaAttachment {
  mimeType: string;
  base64: string;
  outputPath: string;
  model?: string;
  caption?: string;
  remainingWeeklyImages?: number | null;
}

export interface ICreatedFileAttachment {
  kind: 'file' | 'folder' | 'excel' | 'word' | 'pdf';
  filePath: string;
  fileName: string;
  folderPath: string;
}

export interface IDiscordGuildSummary {
  id: string;
  name: string;
  owner: boolean;
}

export interface IDiscordGatewayUiStatus {
  state: 'offline' | 'connecting' | 'online' | 'error';
  botId: string;
  botUsername: string;
  intentsError: boolean;
  lastError: string;
  connectedGuildsCount: number;
  connectedGuilds: Array<{ id: string; name: string; memberCount: number }>;
  lastEventAt: string;
  pingMs: number | null;
}

export interface IDiscordUiStatus {
  ok: boolean;
  authorized?: boolean;
  configured: boolean;
  enabled: boolean;
  botId?: string;
  botUsername?: string;
  inviteUrl?: string;
  tokenPreview?: string;
  guildsCount?: number;
  guilds?: IDiscordGuildSummary[];
  gateway?: IDiscordGatewayUiStatus;
  error?: string;
}

export interface IVscodeBridgeUiStatus {
  ok: boolean;
  configured: boolean;
  enabled: boolean;
  autoTypecheck?: boolean;
  connected: boolean;
  extensionInstalled: boolean;
  extensionPath: string;
  url: string;
  tokenPreview: string;
  pid?: number;
  workspaceFolders: string[];
  activeFile?: string;
  activeLanguage?: string;
  cursorLine?: number;
  cursorColumn?: number;
  isDirty?: boolean;
  diagnosticsCount?: number;
  tools: string[];
  error?: string;
}

export interface AlphaAPI {
  getSystemStatus(): Promise<{
    cpuUsagePercent: number;
    memoryUsageMB: number;
    activeProvider: string;
    activeModel: string;
    latencyMs: number;
    tokensUsed: number;
    toolsInUse: string[];
    systemStatus: string;
  }>;
  getConfig(): Promise<AlphaConfig>;
  saveConfig(config: Partial<AlphaConfig>): Promise<AlphaConfig>;
  getGenesisDocs(): Promise<Array<{ name: string; status: string }>>;
  getGenesisDocContent(fileName: string): Promise<string>;
  ingestProjectMetadata(): Promise<{
    latestCommitHash: string;
    latestCommitAuthor: string;
    untrackedFilesCount: number;
    modifiedFilesCount: number;
    totalProjectFiles: number;
  }>;
  alphaCoreChat(
    message: string,
    history: Array<{ role: 'user' | 'assistant'; content: string; timestamp?: string }>
  ): Promise<{
    response: string;
    model?: string;
    provider?: string;
    latencyMs?: number;
    timestamp: string;
  }>;
  alphaCoreChatStream(
    requestId: string,
    message: string,
    history: Array<{ role: 'user' | 'assistant'; content: string; timestamp?: string }>,
    workspaceDir: string,
    voiceSignals?: IVoiceProsodySignals
  ): void;
  getOrchestratorHistory(): Promise<Array<{
    timestamp: string;
    userPromptLength: number;
    classifiedCategory: string;
    calculatedComplexity: 'Baja' | 'Media' | 'Alta';
    selectedProvider: string;
    selectedModel: string;
    latencyMs: number;
    reason: string;
    success: boolean;
    fallbackUsed: boolean;
    tokensUsed?: number;
    costEstimate?: number;
    error?: string;
  }>>;
  executeAction(actionData: {
    id: string;
    name: string;
    description: string;
    category: string;
    priority: number;
    requiredPermissions: string[];
    timeoutMs: number;
    cancellable: boolean;
    maxRetries: number;
    params: any;
    context?: any;
  }): Promise<any>;
  getActionQueue(): Promise<{
    queue: any[];
    history: any[];
  }>;
  cancelAction(actionId: string): Promise<boolean>;
  onToggleWindow(callback: (isOpen: boolean) => void): void;
  onEvent(channel: string, callback: (...args: any[]) => void): () => void;
  workspaceList(): Promise<any[]>;
  workspaceCreate(name: string, description: string, icon?: string, color?: string): Promise<any>;
  workspaceUpdate(workspaceId: string, updates: any): Promise<any>;
  workspaceDelete(workspaceId: string): Promise<boolean>;
  workspaceDuplicate(workspaceId: string, newName: string): Promise<any>;
  workspaceGetActive(): Promise<any>;
  workspaceSetActive(workspaceId: string): Promise<void>;
  fsReadFile(path: string): Promise<string>;
  fsWriteFile(path: string, content: string): Promise<void>;
  fsDelete(path: string): Promise<boolean>;
  fsListDirectory(path: string): Promise<any[]>;
  fsSearchFiles(query: string): Promise<any[]>;
  goalList(): Promise<any[]>;
  goalCreate(title: string, description: string, ownerId: string, priority?: number, deadline?: string, tags?: string[], dependencies?: string[], parentId?: string): Promise<any>;
  goalUpdate(goalId: string, updates: any): Promise<any>;
  goalDelete(goalId: string): Promise<boolean>;
  planList(): Promise<any[]>;
  planCreate(goalId: string, title: string, description: string, priority?: number): Promise<any>;
  planUpdate(planId: string, updates: any): Promise<any>;
  planDelete(planId: string): Promise<boolean>;
  planStepUpdate(planId: string, stepId: string, status: string): Promise<any>;
  planReorder(planId: string, stepIdsOrder: string[]): Promise<any>;
  actionList(workspaceId?: string): Promise<any[]>;
  actionRegister(executorId: string, name: string, description: string, parameters: any, workspaceId: string, planId?: string, goalId?: string, requestId?: string, metadata?: any): Promise<any>;
  actionExecute(actionId: string): Promise<any>;
  actionCancel(actionId: string): Promise<boolean>;
  modelHealthList(): Promise<any[]>;
  modelHealthReset(): Promise<void>;
  voiceGetOptions(): Promise<{
    language: string;
    rate: number;
    pitch: number;
    volume: number;
    voiceName?: string;
    autoSpeak: boolean;
  }>;
  voiceSaveOptions(updates: Partial<{
    language: string;
    rate: number;
    pitch: number;
    volume: number;
    voiceName?: string;
    autoSpeak: boolean;
  }>): Promise<any>;
  voiceSanitizeText(text: string): Promise<string>;
  voiceTranscribeAudio(audioData: {
    audioBuffer?: Uint8Array | ArrayBuffer;
    audioBase64?: string;
    mimeType: string;
    language?: string;
    isolatePrimarySpeaker?: boolean;
    prompt?: string;
    preferLocalOnly?: boolean;
  }): Promise<{
    transcript: string;
    confidence: number;
    language: string;
    provider?: string;
    model?: string;
    latencyMs?: number;
    fallbackUsed?: boolean;
  }>;
  voiceSttStatus(modelName?: 'base-q5_1' | 'small-q5_1' | 'base' | 'small'): Promise<{
    installed: boolean;
    binaryPath: string | null;
    ffmpegPath: string | null;
    modelsDir: string;
    modelName: string;
    modelPath: string | null;
    modelInstalled: boolean;
    availableModels: string[];
    missingComponents: string[];
  }>;
  voiceSttInstallWhisper(modelName?: 'base-q5_1' | 'small-q5_1' | 'base' | 'small'): Promise<any>;
  voiceSttGetPreferences(): Promise<{
    primaryProvider: 'groq_whisper' | 'google_ai_studio' | 'whisper_local';
    allowCloudFallback: boolean;
    whisperModel: 'base-q5_1' | 'small-q5_1' | 'base' | 'small';
    maxRetries: number;
    vocabularyHints?: string;
  }>;
  voiceSttUpdatePreferences(updates: any): Promise<any>;
  voiceIdentityStatus(username: string): Promise<{
    deviceContext: {
      deviceId: string;
      hostname: string;
      osUsername: string;
      platform: string;
      arch: string;
    };
    profile: any | null;
    shouldPromptSample: boolean;
  }>;
  voiceGetSpeakerReference(username: string): Promise<IVoiceprintProfile | null>;
  voiceProfilesList(): Promise<any[]>;
  voiceSampleRegister(payload: {
    username: string;
    audioBase64: string;
    mimeType: string;
    durationSec: number;
    voiceStudioEndpoint?: string;
    voiceStudioClonePath?: string;
    voiceStudioTtsPath?: string;
  }): Promise<{
    savedLocally: boolean;
    syncedToStudio: boolean;
    pendingSync: boolean;
    message: string;
    profile: any;
  }>;
  voiceSampleSkip(username: string): Promise<any>;
  voiceProfileUpdate(username: string, updates: any): Promise<any>;
  voiceStudioStatus(endpoint?: string): Promise<{
    online: boolean;
    endpoint: string;
    version?: string;
    engine?: string;
    device?: string;
    profiles: Array<{ id: string; name: string; kind?: string; language?: string; isDemo?: boolean }>;
    error?: string;
  }>;
  voiceStudioSync(username: string, overrides?: any): Promise<{
    savedLocally: boolean;
    syncedToStudio: boolean;
    pendingSync: boolean;
    message: string;
    profile: any;
  }>;
  voiceStudioTts(payload: {
    username: string;
    text: string;
    language?: string;
  }): Promise<{ audioBase64: string; mimeType: string } | null>;
  voiceTtsCatalog(): Promise<Array<{
    id: string;
    name: string;
    provider: 'edge-neural' | 'gemini-tts';
    providerVoiceName: string;
    language: string;
    gender: 'male' | 'female' | 'neutral';
    tier: 'free' | 'pro';
    description: string;
  }>>;
  voiceTtsGetPreferences(): Promise<{
    mode: 'auto' | 'alpha-cloud' | 'voicestudio-local' | 'system';
    voiceId: string;
    englishVoiceId: string;
    rate: number;
    allowGeminiFallback: boolean;
  }>;
  voiceSpeechGetPreferences(): Promise<ISpeechPreferences>;
  voiceSpeechUpdatePreferences(updates: Partial<ISpeechPreferences>): Promise<ISpeechPreferences>;
  voiceTtsUpdatePreferences(updates: Partial<{
    mode: 'auto' | 'alpha-cloud' | 'voicestudio-local' | 'system';
    voiceId: string;
    englishVoiceId: string;
    rate: number;
    allowGeminiFallback: boolean;
  }>): Promise<{
    mode: 'auto' | 'alpha-cloud' | 'voicestudio-local' | 'system';
    voiceId: string;
    englishVoiceId: string;
    rate: number;
    allowGeminiFallback: boolean;
  }>;
  voiceSpeechGetPreferences(): Promise<ISpeechPreferences>;
  voiceSpeechUpdatePreferences(updates: Partial<ISpeechPreferences>): Promise<ISpeechPreferences>;
  voiceTtsSynthesize(payload: {
    text: string;
    language?: string;
    voiceId?: string;
    mode?: 'auto' | 'alpha-cloud' | 'voicestudio-local' | 'system';
    rate?: number;
    username?: string;
  }): Promise<{
    audioBase64: string;
    mimeType: string;
    provider: 'voicestudio-local' | 'edge-neural' | 'gemini-tts' | 'system';
    voiceId: string;
    latencyMs: number;
    fallbackUsed: boolean;
    engineLabel: string;
    preserveRateMultiplier?: number;
  } | null>;
  authGateStatus(): Promise<{
    initialized: boolean;
    isAuthenticated: boolean;
    account: {
      accountId: string;
      username: string;
      email: string;
      plan: 'free' | 'pro' | 'enterprise';
      deviceId: string;
      hostname: string;
      activatedAt: string;
      lastLoginAt: string;
      locked: boolean;
      lockReason?: string;
    } | null;
    deviceId: string;
    hostname: string;
    isDevMode: boolean;
  }>;
  authGateActivate(payload: {
    username: string;
    email: string;
    password: string;
    activationToken: string;
    rememberSession?: boolean;
  }): Promise<{
    success: boolean;
    account: any;
    recoveryWords: string[];
  }>;
  authGateLogin(payload: {
    identifier: string;
    password: string;
    rememberSession?: boolean;
  }): Promise<{ success: boolean; account: any }>;
  authGateRecover(payload: {
    identifier: string;
    recoveryWords: string | string[];
    newPassword: string;
  }): Promise<{ success: boolean; message: string; account: any }>;
  authGateRevokeLock(payload: {
    identifier: string;
    recoveryWords: string | string[];
  }): Promise<{ success: boolean; message: string }>;
  authGateLogout(): Promise<boolean>;
  authGateIssueToken(options?: {
    plan?: 'free' | 'pro' | 'enterprise';
    note?: string;
    allowBootstrap?: boolean;
  }): Promise<{ token: string; record: any }>;
  authGateListTokens(): Promise<any[]>;
  actionApprovalRespond(approvalId: string, decision: 'allow_once' | 'allow_session' | 'deny'): Promise<boolean>;
  systemCheckUpdates(): Promise<{
    updateAvailable: boolean;
    currentVersion: string;
    electronInstalled: string | null;
    electronLatest: string | null;
    nextInstalled?: string | null;
    prismaClientReady?: boolean;
    lastPreflight?: any;
  }>;
  appUpdateGetState(): Promise<AppUpdateState>;
  appUpdateCheck(feedUrl?: string): Promise<AppUpdateState>;
  appUpdateDownload(): Promise<AppUpdateState>;
  appUpdateInstall(): Promise<boolean>;
  cloudGatewayTest(url: string, token: string): Promise<ICloudPlanStatus>;
  cloudPlanStatus(options?: { url?: string; token?: string }): Promise<ICloudPlanStatus>;
  cloudAdminVerify(gatewayUrl?: string, adminSecret?: string): Promise<{
    ok: boolean;
    admin?: boolean;
    kvConfigured?: boolean;
    defaultDailyLimit?: number;
    error?: string;
  }>;
  cloudAdminClear(): Promise<{ ok: boolean }>;
  cloudAdminIssueToken(options?: {
    customToken?: string;
    plan?: 'free' | 'pro' | 'enterprise';
    role?: 'user' | 'admin';
    dailyLimit?: number;
    singleUseActivation?: boolean;
    note?: string;
  }): Promise<{
    ok: boolean;
    mode?: 'kv' | 'hmac';
    token?: string;
    record?: any;
    error?: string;
  }>;
  cloudAdminListTokens(): Promise<{
    ok: boolean;
    kvConfigured?: boolean;
    tokens?: any[];
    message?: string;
    error?: string;
  }>;
  cloudAdminRevokeToken(payload: {
    tokenId?: string;
    token?: string;
    revoked?: boolean;
  }): Promise<{
    ok: boolean;
    revoked?: boolean;
    record?: any;
    error?: string;
  }>;
  creatorAuthorityStatus(workspaceDir?: string): Promise<{
    isCreator: boolean;
    isPackaged: boolean;
    hasGitRepo: boolean;
    adminConfigured: boolean;
    adminVerified: boolean;
    reason?: string;
  }>;
  notionStatus(options?: { refresh?: boolean }): Promise<{
    ok: boolean;
    configured: boolean;
    enabled: boolean;
    workspaceName?: string;
    botName?: string;
    tokenPreview?: string;
    accessibleCount?: number;
    sampleItems?: Array<{ id: string; object: string; title: string }>;
    error?: string;
  }>;
  notionConnect(token: string): Promise<{
    ok: boolean;
    configured?: boolean;
    enabled?: boolean;
    workspaceName?: string;
    botName?: string;
    tokenPreview?: string;
    accessibleCount?: number;
    sampleItems?: Array<{ id: string; object: string; title: string }>;
    error?: string;
  }>;
  notionDisconnect(): Promise<{ ok: boolean; configured: boolean; enabled: boolean }>;
  vscodeBridgeStatus(options?: { url?: string; token?: string; refresh?: boolean }): Promise<IVscodeBridgeUiStatus>;
  vscodeBridgeInstallExtension(): Promise<IVscodeBridgeUiStatus & { installOk?: boolean; installMessage?: string }>;
  vscodeBridgeConnect(payload?: { url?: string; token?: string; autoTypecheck?: boolean }): Promise<IVscodeBridgeUiStatus>;
  vscodeBridgeDisconnect(options?: { clearCustom?: boolean }): Promise<IVscodeBridgeUiStatus>;
  discordStatus(options?: { refresh?: boolean; workspaceDir?: string }): Promise<IDiscordUiStatus>;
  discordConnect(token: string): Promise<IDiscordUiStatus>;
  discordDisconnect(): Promise<IDiscordUiStatus>;
  discordGatewayStart(): Promise<{ ok: boolean; authorized?: boolean; gateway?: IDiscordGatewayUiStatus; error?: string }>;
  discordGatewayStop(): Promise<{ ok: boolean; authorized?: boolean; gateway?: IDiscordGatewayUiStatus; error?: string }>;
  googleStatus(options?: { refresh?: boolean; checkGateway?: boolean }): Promise<{
    ok: boolean;
    gatewayOAuthReady?: boolean;
    gatewaySupportsOAuth?: boolean;
    hasGatewayToken?: boolean;
    authMode?: string;
    oauthConfigured: boolean;
    clientId?: string;
    clientSecretConfigured?: boolean;
    clientSecretPreview?: string;
    configured: boolean;
    enabled: boolean;
    userEmail?: string;
    upcomingCount?: number;
    upcomingEvents?: Array<{ id: string; summary: string; start: string; end: string; location?: string }>;
    error?: string;
  }>;
  googleSaveOAuthApp(clientId: string, clientSecret?: string): Promise<{
    ok: boolean;
    oauthConfigured?: boolean;
    clientId?: string;
    clientSecretConfigured?: boolean;
    clientSecretPreview?: string;
    error?: string;
  }>;
  googleConnect(payload?: { clientId?: string; clientSecret?: string; useLocalApp?: boolean }): Promise<{
    ok: boolean;
    authMode?: 'local' | 'gateway';
    gatewayOAuthReady?: boolean;
    configured?: boolean;
    enabled?: boolean;
    userEmail?: string;
    upcomingCount?: number;
    upcomingEvents?: Array<{ id: string; summary: string; start: string; end: string; location?: string }>;
    error?: string;
  }>;
  googleDisconnect(): Promise<{ ok: boolean; configured: boolean; enabled: boolean }>;
  agendaRemindersList(): Promise<Array<{ reminderId: string; title: string; startAt: string; notifyMinutesBefore: number; status: string }>>;
  userModelGet(): Promise<any>;
  userModelReset(): Promise<any>;
  securityEmergencyFreeze(payload?: { reason?: string }): Promise<IEmergencyModeStatus>;
  securityEmergencyUnfreeze(): Promise<IEmergencyModeStatus>;
  securityEmergencyStatus(): Promise<IEmergencyModeStatus>;
  memoryList(options?: { workspaceId?: string; category?: string; query?: string }): Promise<IMemoryEntryItem[]>;
  memoryUpdate(payload: { id: string; title?: string; content: string; tags?: string[] }): Promise<IMemoryEntryItem | null>;
  memoryDelete(id: string): Promise<boolean>;
  memoryClearAll(options?: { workspaceId?: string }): Promise<{ deletedCount: number }>;
  selectFile(options?: { title?: string; defaultPath?: string; multiple?: boolean }): Promise<{
    files: IAuthorizedAttachmentInfo[];
    rejected: Array<{ path: string; reason: string }>;
  }>;
  selectProfileAvatar(): Promise<{
    canceled: boolean;
    dataUrl?: string;
    error?: string;
  }>;
  authorizeDroppedFiles(filePaths: string[]): Promise<{
    files: IAuthorizedAttachmentInfo[];
    rejected: Array<{ path: string; reason: string }>;
  }>;
  getDroppedFilePath(file: File): string;
  cloudAdminTelemetryList(): Promise<{
    ok: boolean;
    kvConfigured?: boolean;
    summary?: {
      totalReports: number;
      uniqueDevicesCount: number;
      uniqueTokensCount: number;
      widespreadCount: number;
      isolatedCount: number;
    };
    reports?: Array<{
      id: string;
      receivedAt: string;
      timestamp: string;
      tokenId: string;
      tokenPrefix: string;
      fullToken?: string;
      tokenNote?: string;
      tokenRevoked?: boolean;
      activatedUsername?: string;
      activatedEmail?: string;
      deviceId?: string;
      deviceName?: string;
      plan: string;
      severity: 'warn' | 'error' | 'fatal';
      source: string;
      code?: string;
      message: string;
      stack?: string;
      appVersion: string;
      platform: string;
      arch: string;
      affectedDevicesCount?: number;
      affectedTokensCount?: number;
      occurrencesCount?: number;
      scopeClassification?: 'isolated_device' | 'single_token_multi_device' | 'widespread';
    }>;
    error?: string;
  }>;
  cloudAdminTelemetryClear(id?: string): Promise<{ ok: boolean; deletedCount?: number; error?: string }>;
  userModelGet?: () => Promise<any>;
  userModelReset?: () => Promise<any>;
  remoteBridgeGetStatus?: () => Promise<{
    enabled: boolean;
    connected: boolean;
    configured?: boolean;
    pcHostname?: string;
    deviceId?: string;
    lastHeartbeatAt?: string | null;
    lastCommandAt?: string | null;
    commandsHandled?: number;
    lastError?: string;
  }>;
  diagnosticsGetRecent(limit?: number, severity?: 'warn' | 'error' | 'fatal'): Promise<any[]>;
  diagnosticsReportError(payload: {
    severity?: 'warn' | 'error' | 'fatal';
    source?: string;
    code?: string;
    message: string;
    stack?: string;
    context?: Record<string, string | number | boolean>;
  }): Promise<any>;
  copyText(text: string): Promise<boolean>;
  openAuthorizedPath(payload: {
    targetPath: string;
    revealFolder?: boolean;
  }): Promise<{ ok: boolean; path?: string; error?: string }>;
  officePreviewFile?(payload: {
    targetPath: string;
    sheetName?: string;
  }): Promise<{ ok: boolean; preview?: any; error?: string }>;
  officeUpdateExcelCell?(payload: {
    targetPath: string;
    sheetName?: string;
    cell?: string;
    value?: string | number | boolean | null;
    updates?: Array<{ cell: string; value: string | number | boolean | null; numFmt?: string }>;
  }): Promise<{ updated: boolean; path?: string; sheetName?: string; error?: string }>;
  meetingList?(): Promise<{ ok: boolean; meetings: any[]; error?: string }>;
  meetingStart?(payload?: { title?: string }): Promise<{ ok: boolean; session?: any; error?: string }>;
  meetingAppendSegment?(payload: {
    meetingId: string;
    text: string;
    speaker?: string;
    isDecision?: boolean;
  }): Promise<{ ok: boolean; session?: any; error?: string }>;
  meetingFinalize?(payload: {
    meetingId?: string;
    title?: string;
    rawTranscript?: string;
  }): Promise<{ ok: boolean; session?: any; error?: string }>;
  meetingExportDoc?(payload: {
    meetingId: string;
    format: 'word' | 'pdf';
    outputPath?: string;
  }): Promise<{ ok: boolean; path?: string; fileName?: string; format?: string; error?: string }>;
  meetingExportNotion?(payload: {
    meetingId: string;
    parentId?: string;
  }): Promise<{ ok: boolean; created?: boolean; title?: string; url?: string; error?: string }>;
  meetingScheduleFollowUps?(payload: {
    meetingId: string;
    createCalendarEvents?: boolean;
  }): Promise<{
    ok: boolean;
    remindersCreated?: number;
    calendarEventsCreated?: number;
    details?: string[];
    error?: string;
  }>;
  meetingDelete?(meetingId: string): Promise<{ ok: boolean }>;
  routineList?(): Promise<{ ok: boolean; routines: any[]; latestBriefing?: any; error?: string }>;
  routineUpsert?(patch: Record<string, unknown>): Promise<{ ok: boolean; routine?: any; error?: string }>;
  routineRunNow?(payload?: { routineId?: string }): Promise<{ ok: boolean; report?: any; error?: string }>;
  whatsappCloudStatus?(): Promise<{
    ok: boolean;
    configured: boolean;
    enabled: boolean;
    phoneNumberId?: string;
    tokenPreview?: string;
  }>;
  whatsappCloudSave?(payload: {
    phoneNumberId: string;
    accessToken: string;
    enabled?: boolean;
  }): Promise<{
    ok: boolean;
    configured?: boolean;
    enabled?: boolean;
    phoneNumberId?: string;
    tokenPreview?: string;
    error?: string;
  }>;
  whatsappCloudDisconnect?(): Promise<{ ok: boolean; configured: boolean; enabled: boolean }>;
  academyList?(): Promise<{ ok: boolean; courses: any[]; rules: any[]; error?: string }>;
  academyUpsertCourse?(payload: Record<string, unknown>): Promise<{ ok: boolean; course?: any; error?: string }>;
  academyAddRule?(payload: Record<string, unknown>): Promise<{ ok: boolean; rule?: any; error?: string }>;
  academyReviewRule?(payload: {
    ruleId: string;
    decision: 'approve' | 'reject' | 'edit';
    patch?: Record<string, unknown>;
  }): Promise<{ ok: boolean; rule?: any; error?: string }>;
  academyDeleteRule?(ruleId: string): Promise<{ ok: boolean }>;
  academyImportText?(payload: {
    courseTitle: string;
    rawText: string;
    category?: string;
    autoApprove?: boolean;
  }): Promise<{ ok: boolean; course?: any; importedRules?: any[]; error?: string }>;
  academyRoleplayEval?(payload: {
    courseId?: string;
    scenario: string;
    responseDraft: string;
  }): Promise<{
    ok: boolean;
    checkedApprovedRulesCount?: number;
    matchedRules?: Array<{ ruleId: string; title: string }>;
    missedRules?: Array<{ ruleId: string; title: string; content: string }>;
    scorePct?: number;
    error?: string;
  }>;
  userModelCloneStyle?(payload: { samples: string[] }): Promise<{ ok: boolean; profile?: any; error?: string }>;
  timeMachineList?(payload?: { targetPath?: string; limit?: number }): Promise<{
    ok: boolean;
    snapshots: any[];
    error?: string;
  }>;
  timeMachineDiff?(payload: { snapshotId: string }): Promise<{ ok: boolean; diff?: any; error?: string }>;
  timeMachineUndo?(payload: { snapshotId: string }): Promise<{
    ok: boolean;
    restored?: boolean;
    message?: string;
    action?: string;
    error?: string;
  }>;
  missionsList?(): Promise<{ ok: boolean; missions: any[]; error?: string }>;
  missionsUpsert?(payload: Record<string, unknown>): Promise<{ ok: boolean; mission?: any; error?: string }>;
  missionsDelete?(missionId: string): Promise<{ ok: boolean }>;
  missionsRunNow?(missionId: string): Promise<{ ok: boolean; mission?: any; error?: string }>;
  customSkillsList?(): Promise<{ ok: boolean; skills: any[]; error?: string }>;
  customSkillsUpsert?(payload: Record<string, unknown>): Promise<{ ok: boolean; skill?: any; error?: string }>;
  customSkillsDelete?(skillId: string): Promise<{ ok: boolean }>;
  financialRadarScan?(payload: {
    mode: 'monthly_gaps' | 'subscriptions_anomalies';
    targetMonth?: string;
    rawText?: string;
    entries?: any[];
  }): Promise<{ ok: boolean; result?: any; error?: string }>;
  shieldAnalyze?(payload: {
    kind: 'iban_phishing' | 'contract_diff' | 'contradictions' | 'legal_fine_print' | 'council';
    payload: Record<string, unknown>;
  }): Promise<{ ok: boolean; result?: any; error?: string }>;
  wellbeingAuditBurnout?(payload?: { dateIso?: string; forceCheck?: boolean }): Promise<{
    ok: boolean;
    result?: any;
    error?: string;
  }>;
  continuityVaultMeta?(): Promise<{ ok: boolean; meta?: any; error?: string }>;
  continuityVaultGeneratePhrase?(): Promise<{ ok: boolean; phrase12Words?: string; error?: string }>;
  continuityVaultSeal?(payload: {
    phrase12Words: string;
    ownerName: string;
    trustedContactName: string;
    trustedContactChannel: string;
    emergencyInstructions: string;
    activeAccounts: Array<{ service: string; identifierOrHint: string; recoveryLocation: string }>;
    recurringObligations: Array<{ concept: string; provider: string; notes: string }>;
  }): Promise<{ ok: boolean; meta?: any; error?: string }>;
  continuityVaultUnlock?(payload: { phrase12Words: string }): Promise<{
    ok: boolean;
    payload?: any;
    error?: string;
  }>;
  selectDirectory(options?: { defaultPath?: string; title?: string }): Promise<string | null>;
  windowControl(mode: 'minimize' | 'hide-to-tray' | 'show'): Promise<boolean>;
  quitApp(): Promise<boolean>;
}

export interface AppUpdateState {
  status: 'idle' | 'checking' | 'available' | 'not-available' | 'downloading' | 'downloaded' | 'error' | 'unsupported-dev';
  currentVersion: string;
  availableVersion: string | null;
  releaseNotes?: string;
  downloadPercent: number;
  feedUrl: string;
  message: string;
  checkedAt?: string | null;
  mode?: 'delta' | 'full';
  deltaSummary?: string;
}

declare global {
  interface Window {
    alphaAPI?: AlphaAPI;
  }
}
