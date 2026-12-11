export interface AlphaConfig {
  shortcut: string;
  voiceShortcut?: string;
  wakeWord?: string;
  stopWord?: string;
  wakeWordEnabled?: boolean;
  minimizeToTray?: boolean;
  backgroundListening?: boolean;
  autoStart: boolean;
  developerMode: boolean;
  theme: string;
  onboardingCompleted?: boolean;
  username?: string;
  language?: string;
  aiProvider?: string;
  apiKey?: string;
  cloudGatewayUrl?: string;
  cloudGatewayToken?: string;
  cloudAdminConfigured?: boolean;
  updateFeedUrl?: string;
  localAiEndpoint?: string;
  localModelName?: string;
  workspaceDir?: string;
  soundEnabled?: boolean;
  helpSeen?: boolean;
  userConsents?: {
    voiceCapture?: boolean;
    ambientListening?: boolean;
    persistentMemory?: boolean;
    adaptiveUserModel?: boolean;
    cloudFallback?: boolean;
    screenCapture?: boolean;
  };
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
    workspaceDir: string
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
    primaryProvider: 'whisper_local' | 'google_ai_studio';
    allowCloudFallback: boolean;
    whisperModel: 'base-q5_1' | 'small-q5_1' | 'base' | 'small';
    maxRetries: number;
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
  cloudGatewayTest(url: string, token: string): Promise<{
    ok: boolean;
    valid?: boolean;
    remainingToday?: number;
    dailyLimit?: number;
    allowedModels?: string[];
    error?: string;
  }>;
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
  userModelGet(): Promise<any>;
  userModelReset(): Promise<any>;
  copyText(text: string): Promise<boolean>;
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
}

declare global {
  interface Window {
    alphaAPI?: AlphaAPI;
  }
}
