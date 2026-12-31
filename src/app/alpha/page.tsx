'use client';

import { Fragment, useState, useEffect, useRef, type ReactNode } from 'react';
import { voiceManager, formatKeyboardEventToAccelerator, matchStopWord } from '@/lib/voice-manager';
import { matchInstantVoiceCommand, InstantVoiceCommand } from '@/lib/voice-commands';
import { copyTextSafely } from '@/lib/clipboard';
import { AlphaSelect } from '@/components/alpha/AlphaSelect';
import { AuthGateScreen } from '@/components/alpha/AuthGateScreen';
import { FileSpreadsheet, Sun } from 'lucide-react';
import { OfficePreviewPane, IOfficeLivePreviewData } from '@/components/alpha/OfficePreviewPane';
import { MeetingsRoutinesModal } from '@/components/alpha/MeetingsRoutinesModal';
import LiveCanvasWidget, { stripAndParseAlphaWidgets } from '@/components/alpha/LiveCanvasWidget';
import AlphaEnterpriseHubModal from '@/components/alpha/AlphaEnterpriseHubModal';
import {
  HelpConsentsModal,
  resolveUiPlanSummary,
  UserConsents
} from '@/components/alpha/HelpConsentsModal';
import { AlphaLogo } from '@/components/alpha/AlphaLogo';
import {
  IEmergencyModeStatus,
  IAuthorizedAttachmentInfo,
  IMemoryEntryItem,
  ICloudPlanStatus,
  IGeneratedMediaAttachment,
  ICreatedFileAttachment
} from '@/types/electron';
import {
  DEFAULT_SPEECH_PREFERENCES,
  ISpeechPreferences,
  normalizeSpeechPreferences
} from '../../../shared/utils/speech-sanitizer';
import {
  Brain,
  MessageSquare,
  Calendar,
  Settings,
  Network,
  Send,
  Paperclip,
  Mic,
  Volume2,
  VolumeX,
  FileText,
  GitBranch,
  Terminal,
  Layers,
  ArrowRight,
  Globe,
  Lock,
  Cpu,
  Download,
  AlertTriangle,
  RefreshCw,
  FolderOpen,
  Sparkles,
  Copy,
  Check,
  Edit2,
  Database,
  Plus,
  Search,
  CheckCircle,
  HelpCircle,
  Trash,
  Activity,
  Power,
  PanelRightClose,
  PanelRightOpen,
  Radio,
  Shield,
  ShieldAlert,
  Pause,
  Square,
  Crown,
  Image as ImageIcon,
  X
} from 'lucide-react';

interface Message {
  role: 'user' | 'assistant';
  content: string;
  timestamp: string;
  mediaAttachments?: IGeneratedMediaAttachment[];
  attachedDocs?: IAuthorizedAttachmentInfo[];
  createdFiles?: ICreatedFileAttachment[];
}

function renderSafeInlineMarkdown(text: string): ReactNode {
  if (!text) return null;
  const segments = text.split(/(\*\*[^*\n]+?\*\*|`[^`\n]+?`)/g);
  return segments.map((part, idx) => {
    if (part.startsWith('**') && part.endsWith('**') && part.length > 4) {
      return <strong key={idx} className="font-semibold text-white">{part.slice(2, -2)}</strong>;
    }
    if (part.startsWith('`') && part.endsWith('`') && part.length > 2) {
      return (
        <code
          key={idx}
          className="px-1.5 py-0.5 mx-0.5 rounded bg-white/10 text-purple-200 font-mono text-[11px]"
        >
          {part.slice(1, -1)}
        </code>
      );
    }
    return <Fragment key={idx}>{part}</Fragment>;
  });
}

interface SystemStats {
  cpu: number;
  memory: number;
  network: number;
  model: string;
  status: string;
  latencyMs: number;
  tokensUsed: number;
  toolsInUse: string[];
  activeProvider?: string;
}

export default function AlphaStandalonePage() {
  // Config & Onboarding states
  const [isOnboarding, setIsOnboarding] = useState<boolean>(true);
  const [username, setUsername] = useState<string>('');
  const [showOnboardingAdvanced, setShowOnboardingAdvanced] = useState<boolean>(false);
  const [onboardingError, setOnboardingError] = useState<string>('');
  const [language, setLanguage] = useState<string>('es');
  const [aiProvider, setAiProvider] = useState<string>('alpha-cloud');
  const [apiKey, setApiKey] = useState<string>('');
  const [apiKeyConfigured, setApiKeyConfigured] = useState<boolean>(false);
  const [apiKeyPreview, setApiKeyPreview] = useState<string>('');
  const [groqApiKey, setGroqApiKey] = useState<string>('');
  const [groqApiKeyConfigured, setGroqApiKeyConfigured] = useState<boolean>(false);
  const [groqApiKeyPreview, setGroqApiKeyPreview] = useState<string>('');
  const [openRouterApiKey, setOpenRouterApiKey] = useState<string>('');
  const [openRouterApiKeyConfigured, setOpenRouterApiKeyConfigured] = useState<boolean>(false);
  const [openRouterApiKeyPreview, setOpenRouterApiKeyPreview] = useState<string>('');
  const [cloudGatewayUrl, setCloudGatewayUrl] = useState<string>('https://alpha-cloud-gateway.alphagenesis.workers.dev');
  const [cloudGatewayToken, setCloudGatewayToken] = useState<string>('');
  const [cloudGatewayTokenConfigured, setCloudGatewayTokenConfigured] = useState<boolean>(false);
  const [cloudGatewayTokenPreview, setCloudGatewayTokenPreview] = useState<string>('');
  const [vaultStatus, setVaultStatus] = useState<{
    available: boolean;
    mode: string;
    encryptedAtRest: boolean;
    migratedKeys?: string[];
    decryptionErrors?: string[];
    warning?: string;
  } | null>(null);
  const [cloudGatewayStatus, setCloudGatewayStatus] = useState<string>('');
  const [isTestingCloudGateway, setIsTestingCloudGateway] = useState<boolean>(false);
  const [workspaceDir, setWorkspaceDir] = useState<string>('');
  const [localModelName, setLocalModelName] = useState<string>('llama3');
  const [localAiEndpoint, setLocalAiEndpoint] = useState<string>('http://localhost:11434/v1/chat/completions');
  const [operatingMode, setOperatingMode] = useState<'local' | 'cloud'>('cloud');

  // Interface States
  const [activeTab, setActiveTab] = useState<'chat' | 'workspaces' | 'objectives' | 'planner' | 'agents' | 'marketplace' | 'privacy' | 'settings'>('chat');
  const [alphaState, setAlphaState] = useState<'normal' | 'thinking' | 'learning' | 'updating' | 'listening' | 'speaking' | 'error' | 'security' | 'inactive'>('normal');
  const [isDeveloperMode, setIsDeveloperMode] = useState<boolean>(true);
  const [soundEnabled, setSoundEnabled] = useState<boolean>(true);
  const [isJarvisMode, setIsJarvisMode] = useState<boolean>(false);
  const [showWorkspacePanel, setShowWorkspacePanel] = useState<boolean>(true);
  const [rightPaneMode, setRightPaneMode] = useState<'files' | 'preview'>('files');
  const [officePreview, setOfficePreview] = useState<IOfficeLivePreviewData | null>(null);
  const officePreviewRef = useRef<IOfficeLivePreviewData | null>(null);
  const [officePreviewLoading, setOfficePreviewLoading] = useState<boolean>(false);
  const [officePreviewError, setOfficePreviewError] = useState<string>('');
  const [showMeetingsModal, setShowMeetingsModal] = useState<boolean>(false);
  const [meetingsModalTab, setMeetingsModalTab] = useState<'meetings' | 'routines'>('meetings');
  const [showEnterpriseHubModal, setShowEnterpriseHubModal] = useState<boolean>(false);
  const [enterpriseHubTab, setEnterpriseHubTab] = useState<'academy' | 'timemachine' | 'missions' | 'skills' | 'shields' | 'continuity'>('academy');
  const [pendingAcademyBadgeCount, setPendingAcademyBadgeCount] = useState<number>(0);
  const meetingCaptureResolverRef = useRef<((transcript: string) => void) | null>(null);

  useEffect(() => {
    officePreviewRef.current = officePreview;
  }, [officePreview]);

  const isOfficePreviewSupportedPath = (filePath: string) =>
    /\.(xlsx?|xlsm|csv|docx?|pdf)$/i.test(String(filePath || '').trim());

  const loadOfficePreview = async (targetPath: string, sheetName?: string, switchPane = true) => {
    if (!targetPath || typeof window === 'undefined' || !window.alphaAPI?.officePreviewFile) return;
    setOfficePreviewLoading(true);
    setOfficePreviewError('');
    if (switchPane) {
      setShowWorkspacePanel(true);
      setRightPaneMode('preview');
    }
    try {
      const res = await window.alphaAPI.officePreviewFile({ targetPath, sheetName });
      if (res?.ok && res.preview) {
        setOfficePreview(res.preview as IOfficeLivePreviewData);
      } else {
        setOfficePreviewError(res?.error || 'No se pudo cargar la vista previa del documento.');
      }
    } catch (e: any) {
      setOfficePreviewError(e?.message || 'Error cargando vista previa Office.');
    } finally {
      setOfficePreviewLoading(false);
    }
  };

  const captureMeetingVoiceSegment = (): Promise<string> => {
    return new Promise((resolve) => {
      if (meetingCaptureResolverRef.current) {
        try {
          meetingCaptureResolverRef.current('');
        } catch {}
      }
      let settled = false;
      const timeoutId = setTimeout(() => {
        if (settled) return;
        settled = true;
        meetingCaptureResolverRef.current = null;
        voiceManager.stopListening();
        resolve('');
      }, 12000);
      meetingCaptureResolverRef.current = (transcript: string) => {
        if (settled) return;
        settled = true;
        clearTimeout(timeoutId);
        meetingCaptureResolverRef.current = null;
        voiceManager.stopListening();
        resolve(transcript.trim());
      };
      void voiceManager.startListening();
    });
  };
  
  // Workspace States
  const [workspaces, setWorkspaces] = useState<any[]>([]);
  const [activeWorkspace, setActiveWorkspace] = useState<any>(null);
  const [newWsName, setNewWsName] = useState<string>('');
  const [newWsDesc, setNewWsDesc] = useState<string>('');
  const [newWsColor, setNewWsColor] = useState<string>('#6366f1');
  const [newWsIcon, setNewWsIcon] = useState<string>('FolderOpen');

  // Chat States
  const [messages, setMessages] = useState<Message[]>([
    {
      role: 'assistant',
      content: '¡Buenos días! ☀️ He completado la inicialización de todas mis capas cognitivas y del Runtime local de forma exitosa. ¿En qué puedo colaborar hoy?',
      timestamp: new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })
    }
  ]);
  const [inputMessage, setInputMessage] = useState<string>('');
  const [isTyping, setIsTyping] = useState<boolean>(false);
  const [activeToolStatus, setActiveToolStatus] = useState<string>('');
  const chatContainerRef = useRef<HTMLDivElement>(null);
  const isSendingRef = useRef<boolean>(false);
  const activeRequestIdRef = useRef<string | null>(null);
  const streamingTextRef = useRef<string>('');
  const [isListening, setIsListening] = useState<boolean>(false);
  const [isSpeaking, setIsSpeaking] = useState<boolean>(false);
  const [isTranscribing, setIsTranscribing] = useState<boolean>(false);
  const [voiceError, setVoiceError] = useState<string>('');
  const [hasFailedRecording, setHasFailedRecording] = useState<boolean>(false);
  const [sttStatus, setSttStatus] = useState<any>(null);
  const [sttPrefs, setSttPrefs] = useState<{
    primaryProvider: 'groq_whisper' | 'google_ai_studio' | 'whisper_local';
    allowCloudFallback: boolean;
    whisperModel: 'base-q5_1' | 'small-q5_1' | 'base' | 'small';
    maxRetries: number;
    vocabularyHints?: string;
  }>({
    primaryProvider: 'groq_whisper',
    allowCloudFallback: true,
    whisperModel: 'base-q5_1',
    maxRetries: 3,
    vocabularyHints: ''
  });
  const [isInstallingWhisper, setIsInstallingWhisper] = useState<boolean>(false);
  const [ttsCatalog, setTtsCatalog] = useState<Array<{
    id: string;
    name: string;
    provider: 'edge-neural' | 'gemini-tts';
    providerVoiceName: string;
    language: string;
    gender: 'male' | 'female' | 'neutral';
    tier: 'free' | 'pro';
    description: string;
  }>>([]);
  const [ttsPrefs, setTtsPrefs] = useState<{
    mode: 'auto' | 'alpha-cloud' | 'voicestudio-local' | 'system';
    voiceId: string;
    englishVoiceId: string;
    rate: number;
    allowGeminiFallback: boolean;
  }>({
    mode: 'auto',
    voiceId: 'es-ES-AlvaroNeural',
    englishVoiceId: 'en-US-AndrewMultilingualNeural',
    rate: 1.05,
    allowGeminiFallback: true
  });
  const [ttsLastEngineLabel, setTtsLastEngineLabel] = useState<string>('Alpha Cloud Neural');
  const [speechPrefs, setSpeechPrefs] = useState<ISpeechPreferences>({ ...DEFAULT_SPEECH_PREFERENCES });
  const [newSpeechFrom, setNewSpeechFrom] = useState<string>('');
  const [newSpeechTo, setNewSpeechTo] = useState<string>('');
  const [openFileFeedback, setOpenFileFeedback] = useState<string>('');
  const [handsFreeVoice, setHandsFreeVoice] = useState<boolean>(true);
  const [continuousVoiceLoop, setContinuousVoiceLoop] = useState<boolean>(false);
  const [voicePauseDelayMs, setVoicePauseDelayMs] = useState<number>(3300);
  const [voiceProximityFilterEnabled, setVoiceProximityFilterEnabled] = useState<boolean>(true);
  const [ownerVoiceprint, setOwnerVoiceprint] = useState<any>(null);
  const [speechDetectedNow, setSpeechDetectedNow] = useState<boolean>(false);
  const soundEnabledRef = useRef<boolean>(true);
  const messagesRef = useRef<Message[]>(messages);
  const handleSendMessageRef = useRef<(overrideText?: string, metaOpts?: { voiceSignals?: any }) => Promise<void>>(async () => {});
  const executeInstantVoiceCommandRef = useRef<(cmd: InstantVoiceCommand) => void>(() => {});
  const continuousVoiceLoopRef = useRef<boolean>(false);
  const shouldRearmMicRef = useRef<boolean>(false);
  const [voiceIdentity, setVoiceIdentity] = useState<any>(null);
  const [showVoiceSampleModal, setShowVoiceSampleModal] = useState<boolean>(false);
  const [isRecordingSample, setIsRecordingSample] = useState<boolean>(false);
  const [sampleRemainingSec, setSampleRemainingSec] = useState<number>(10);
  const [sampleProgressPct, setSampleProgressPct] = useState<number>(0);
  const [sampleStatusMsg, setSampleStatusMsg] = useState<string>('');
  const [voiceStudioEndpoint, setVoiceStudioEndpoint] = useState<string>('http://127.0.0.1:3900');
  const [voiceStudioClonePath, setVoiceStudioClonePath] = useState<string>('/profiles');
  const [voiceStudioTtsPath, setVoiceStudioTtsPath] = useState<string>('/v1/audio/speech');
  const [voiceStudioVoiceId, setVoiceStudioVoiceId] = useState<string>('');
  const [clonedVoiceEnabled, setClonedVoiceEnabled] = useState<boolean>(false);
  const [voiceStudioHealth, setVoiceStudioHealth] = useState<{
    online: boolean;
    endpoint: string;
    version?: string;
    engine?: string;
    device?: string;
    profiles: Array<{ id: string; name: string; kind?: string; language?: string; isDemo?: boolean }>;
    error?: string;
  } | null>(null);
  const [isCheckingVoiceStudio, setIsCheckingVoiceStudio] = useState<boolean>(false);
  const [systemUpdateInfo, setSystemUpdateInfo] = useState<any>(null);
  const [isCheckingUpdates, setIsCheckingUpdates] = useState<boolean>(false);
  const [updateFeedUrl, setUpdateFeedUrl] = useState<string>('https://github.com/alphaddiction/alphagenesis/releases/latest/download');
  const [appUpdateState, setAppUpdateState] = useState<any>(null);
  const [voiceShortcutInput, setVoiceShortcutInput] = useState<string>('CommandOrControl+Shift+M');
  const [isCapturingVoiceShortcut, setIsCapturingVoiceShortcut] = useState<boolean>(false);
  const [wakeWord, setWakeWord] = useState<string>('oye alpha');
  const [wakeWordInput, setWakeWordInput] = useState<string>('oye alpha');
  const [stopWord, setStopWord] = useState<string>('para alpha');
  const [stopWordInput, setStopWordInput] = useState<string>('para alpha');
  const [wakeWordEnabled, setWakeWordEnabled] = useState<boolean>(true);
  const stopWordRef = useRef<string>('para alpha');
  const [modelHealths, setModelHealths] = useState<any[]>([]);
  const [showHealthModal, setShowHealthModal] = useState<boolean>(false);
  const [authGateStatus, setAuthGateStatus] = useState<any>(null);
  const [authGateChecked, setAuthGateChecked] = useState<boolean>(false);
  const [issuedTokens, setIssuedTokens] = useState<any[]>([]);
  const [telemetryReports, setTelemetryReports] = useState<any[]>([]);
  const [telemetrySummary, setTelemetrySummary] = useState<{
    totalReports: number;
    uniqueDevicesCount: number;
    uniqueTokensCount: number;
    widespreadCount: number;
    isolatedCount: number;
  } | null>(null);
  const [telemetryLoading, setTelemetryLoading] = useState<boolean>(false);
  const [newTokenPlan, setNewTokenPlan] = useState<'free' | 'pro' | 'enterprise' | 'owner'>('pro');
  const [lastIssuedToken, setLastIssuedToken] = useState<string>('');
  const [cloudAdminInput, setCloudAdminInput] = useState<string>('');
  const [cloudAdminVerified, setCloudAdminVerified] = useState<boolean>(false);
  const [cloudAdminKvConfigured, setCloudAdminKvConfigured] = useState<boolean>(false);
  const [cloudAdminMsg, setCloudAdminMsg] = useState<string>('');
  const [cloudAdminLoading, setCloudAdminLoading] = useState<boolean>(false);
  const [showLocalAdminUnlock, setShowLocalAdminUnlock] = useState<boolean>(false);
  const [customTokenInput, setCustomTokenInput] = useState<string>('');
  const [newTokenNote, setNewTokenNote] = useState<string>('');
  const [newTokenSingleUse, setNewTokenSingleUse] = useState<boolean>(true);
  const [remoteBridgeEnabled, setRemoteBridgeEnabled] = useState<boolean>(true);
  const [easyModeEnabled, setEasyModeEnabled] = useState<boolean>(false);
  const [remoteBridgeStatus, setRemoteBridgeStatus] = useState<any>(null);
  const [creatorAuthority, setCreatorAuthority] = useState<any>(null);
  const [notionTokenInput, setNotionTokenInput] = useState<string>('');
  const [showNotionConfig, setShowNotionConfig] = useState<boolean>(false);
  const [notionState, setNotionState] = useState<{
    configured: boolean;
    enabled: boolean;
    workspaceName: string;
    botName: string;
    tokenPreview: string;
    accessibleCount?: number;
    sampleItems?: Array<{ id: string; object: string; title: string }>;
    loading: boolean;
    feedback: string;
    error: string;
  }>({
    configured: false,
    enabled: false,
    workspaceName: '',
    botName: '',
    tokenPreview: '',
    loading: false,
    feedback: '',
    error: ''
  });
  const [googleClientIdInput, setGoogleClientIdInput] = useState<string>('');
  const [googleClientSecretInput, setGoogleClientSecretInput] = useState<string>('');
  const [showGoogleConfig, setShowGoogleConfig] = useState<boolean>(false);
  const [showGoogleAdvanced, setShowGoogleAdvanced] = useState<boolean>(false);
  const [googleState, setGoogleState] = useState<{
    gatewayOAuthReady: boolean;
    gatewaySupportsOAuth?: boolean;
    hasGatewayToken?: boolean;
    authMode: string;
    oauthConfigured: boolean;
    clientId: string;
    clientSecretConfigured: boolean;
    clientSecretPreview: string;
    configured: boolean;
    enabled: boolean;
    userEmail: string;
    upcomingCount?: number;
    upcomingEvents?: Array<{ id: string; summary: string; start: string; end: string; location?: string }>;
    loading: boolean;
    feedback: string;
    error: string;
  }>({
    gatewayOAuthReady: false,
    authMode: '',
    oauthConfigured: false,
    clientId: '',
    clientSecretConfigured: false,
    clientSecretPreview: '',
    configured: false,
    enabled: false,
    userEmail: '',
    loading: false,
    feedback: '',
    error: ''
  });
  const [showVscodeConfig, setShowVscodeConfig] = useState<boolean>(false);
  const [vscodeUrlInput, setVscodeUrlInput] = useState<string>('');
  const [vscodeTokenInput, setVscodeTokenInput] = useState<string>('');
  const [vscodeState, setVscodeState] = useState<{
    configured: boolean;
    enabled: boolean;
    autoTypecheck: boolean;
    connected: boolean;
    extensionInstalled: boolean;
    extensionPath: string;
    url: string;
    tokenPreview: string;
    workspaceFolders: string[];
    activeFile?: string;
    activeLanguage?: string;
    cursorLine?: number;
    cursorColumn?: number;
    isDirty?: boolean;
    diagnosticsCount?: number;
    tools: string[];
    loading: boolean;
    feedback: string;
    error: string;
  }>({
    configured: false,
    enabled: false,
    autoTypecheck: false,
    connected: false,
    extensionInstalled: false,
    extensionPath: '',
    url: '',
    tokenPreview: '',
    workspaceFolders: [],
    tools: [],
    loading: false,
    feedback: '',
    error: ''
  });
  const [showWhatsappCloudConfig, setShowWhatsappCloudConfig] = useState<boolean>(false);
  const [whatsappPhoneIdInput, setWhatsappPhoneIdInput] = useState<string>('');
  const [whatsappTokenInput, setWhatsappTokenInput] = useState<string>('');
  const [whatsappCloudState, setWhatsappCloudState] = useState<{
    configured: boolean;
    enabled: boolean;
    phoneNumberId: string;
    tokenPreview: string;
    loading: boolean;
    feedback: string;
    error: string;
  }>({
    configured: false,
    enabled: false,
    phoneNumberId: '',
    tokenPreview: '',
    loading: false,
    feedback: '',
    error: ''
  });
  const [showDiscordConfig, setShowDiscordConfig] = useState<boolean>(false);
  const [discordTokenInput, setDiscordTokenInput] = useState<string>('');
  const [discordState, setDiscordState] = useState<{
    authorized: boolean;
    configured: boolean;
    enabled: boolean;
    botId: string;
    botUsername: string;
    inviteUrl: string;
    tokenPreview: string;
    guildsCount: number;
    guilds: Array<{ id: string; name: string; owner: boolean }>;
    gatewayState: 'offline' | 'connecting' | 'online' | 'error';
    gatewayIntentsError: boolean;
    gatewayError: string;
    gatewayPingMs: number | null;
    loading: boolean;
    feedback: string;
    error: string;
  }>({
    authorized: false,
    configured: false,
    enabled: false,
    botId: '',
    botUsername: '',
    inviteUrl: '',
    tokenPreview: '',
    guildsCount: 0,
    guilds: [],
    gatewayState: 'offline',
    gatewayIntentsError: false,
    gatewayError: '',
    gatewayPingMs: null,
    loading: false,
    feedback: '',
    error: ''
  });
  const [minimizeToTray, setMinimizeToTray] = useState<boolean>(false);
  const [backgroundListening, setBackgroundListening] = useState<boolean>(true);
  const [showHelpModal, setShowHelpModal] = useState<boolean>(false);
  const [helpInitialTopic, setHelpInitialTopic] = useState<string>('what-alpha-does');
  const [userConsents, setUserConsents] = useState<UserConsents>({
    voiceCapture: true,
    continuousListening: false,
    ambientListening: false,
    audioCloudTransmission: true,
    audioSampleStorage: true,
    persistentMemory: true,
    adaptiveUserModel: true,
    emotionalAdaptation: false,
    antiBurnoutEnabled: false,
    voiceProsodyAnalysis: false,
    voiceSpeakerVerification: false,
    cloudFallback: true,
    screenCapture: true,
    errorTelemetry: true
  });
  const [emergencyState, setEmergencyState] = useState<IEmergencyModeStatus | null>(null);
  const [showEmergencyModal, setShowEmergencyModal] = useState<boolean>(false);
  const [isFreezingEmergency, setIsFreezingEmergency] = useState<boolean>(false);
  const [cloudPlanStatus, setCloudPlanStatus] = useState<ICloudPlanStatus | null>(null);
  const [attachedDocuments, setAttachedDocuments] = useState<IAuthorizedAttachmentInfo[]>([]);
  const [chatDragOver, setChatDragOver] = useState<boolean>(false);
  const [attachmentFeedback, setAttachmentFeedback] = useState<string>('');
  const [memoryItems, setMemoryItems] = useState<IMemoryEntryItem[]>([]);
  const [memorySearchQuery, setMemorySearchQuery] = useState<string>('');
  const [memoryLoading, setMemoryLoading] = useState<boolean>(false);
  const [editingMemoryId, setEditingMemoryId] = useState<string | null>(null);
  const [editingMemoryTitle, setEditingMemoryTitle] = useState<string>('');
  const [editingMemoryContent, setEditingMemoryContent] = useState<string>('');
  const [userModelProfile, setUserModelProfile] = useState<any>(null);
  const [profileAvatarDataUrl, setProfileAvatarDataUrl] = useState<string>('');
  const [profileSavedNotice, setProfileSavedNotice] = useState<string>('');
  const [pendingApproval, setPendingApproval] = useState<{
    approvalId: string;
    toolName: string;
    arguments: any;
    workspacePath: string;
    requestId?: string;
    allowSession?: boolean;
    riskReason?: string;
    taintedTurn?: boolean;
  } | null>(null);
  const [failoversCount, setFailoversCount] = useState<number>(0);
  const [lastModelError, setLastModelError] = useState<string>('');

  interface AppConfig {
    shortcut: string;
    autoStart: boolean;
    theme: string;
    onboardingCompleted?: boolean;
    username?: string;
    language?: string;
    aiProvider?: string;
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
    cloudAdminConfigured?: boolean;
    remoteBridgeEnabled?: boolean;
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
    updateFeedUrl?: string;
    workspaceDir?: string;
    homeDirectoryPath?: string;
    defaultWorkspaceDir?: string;
    homeWorkspaceAuthorized?: boolean;
    homeWorkspaceRestrictedWarning?: boolean;
    localModelName?: string;
    localAiEndpoint?: string;
    developerMode?: boolean;
    soundEnabled?: boolean;
    easyModeEnabled?: boolean;
    voiceShortcut?: string;
    wakeWord?: string;
    stopWord?: string;
    wakeWordEnabled?: boolean;
    minimizeToTray?: boolean;
    backgroundListening?: boolean;
  }

  // System Config
  const [config, setConfig] = useState<AppConfig>({
    shortcut: 'CommandOrControl+Alt+A',
    autoStart: false,
    theme: 'dark'
  });

  // Telemetry & Stats History
  const [stats, setStats] = useState<SystemStats>({
    cpu: 8,
    memory: 45,
    network: 2,
    model: 'gemini-1.5-flash',
    status: 'Óptimo',
    latencyMs: 120,
    tokensUsed: 2350,
    toolsInUse: ['EventBus', 'LocalMemory', 'LocalConfig'],
    activeProvider: 'Google Gemini'
  });
  const [cpuHistory, setCpuHistory] = useState<number[]>([5, 8, 12, 10, 9, 8, 9]);
  const [memHistory, setMemHistory] = useState<number[]>([43, 44, 45, 45, 44, 45, 45]);
  const [netHistory, setNetHistory] = useState<number[]>([1, 2, 4, 3, 2, 1, 2]);
  const [orchestratorHistory, setOrchestratorHistory] = useState<any[]>([]);
  const [actionQueue, setActionQueue] = useState<any[]>([]);
  const [actionHistory, setActionHistory] = useState<any[]>([]);
  const [simCategory, setSimCategory] = useState<string>('filesystem');
  const [simName, setSimName] = useState<string>('Guardar documentación en Workspace');
  const [simPriority, setSimPriority] = useState<number>(5);
  const [simTimeout, setSimTimeout] = useState<number>(5000);

  // Project Genesis Documents
  const [genesisDocs, setGenesisDocs] = useState<Array<{ name: string; status: string }>>([]);
  const [selectedDoc, setSelectedDoc] = useState<string | null>(null);
  const [selectedDocContent, setSelectedDocContent] = useState<string>('');
  const [docLoading, setDocLoading] = useState<boolean>(false);

  // Filesystem OS States
  const [fsFiles, setFsFiles] = useState<any[]>([]);
  const [currentFsDir, setCurrentFsDir] = useState<string>('.');
  const [fsSearchQuery, setFsSearchQuery] = useState<string>('');
  const [selectedFsFile, setSelectedFsFile] = useState<string | null>(null);

  // Goal Engine States
  const [goals, setGoals] = useState<any[]>([]);
  const [newGoalTitle, setNewGoalTitle] = useState<string>('');
  const [newGoalDesc, setNewGoalDesc] = useState<string>('');
  const [newGoalPriority, setNewGoalPriority] = useState<number>(5);
  const [newGoalParentId, setNewGoalParentId] = useState<string>('');
  const [newGoalDependencies, setNewGoalDependencies] = useState<string[]>([]);

  // Planner OS States
  const [plans, setPlans] = useState<any[]>([]);
  const [newPlanGoalId, setNewPlanGoalId] = useState<string>('');

  // Git & Project Stats
  const [gitMetadata, setGitMetadata] = useState({
    latestCommitHash: 'ffcb751',
    latestCommitAuthor: 'Antigravity',
    untrackedFilesCount: 8,
    modifiedFilesCount: 4,
    totalProjectFiles: 242
  });

  // Activity Logs
  const [systemLogs, setSystemLogs] = useState<string[]>([
    'System: Booting Alpha OS...',
    'Runtime: Event Bus initialized.',
    'Identity: session validated for user.',
    'Workspace: local workspace active.',
    'Cognitive: Memory Manager active.'
  ]);

  const [copiedId, setCopiedId] = useState<string | null>(null);
  const [shortcutInput, setShortcutInput] = useState<string>('CommandOrControl+Alt+A');

  // Scroll to bottom of chat safely targeting only the container
  useEffect(() => {
    if (chatContainerRef.current) {
      chatContainerRef.current.scrollTop = chatContainerRef.current.scrollHeight;
    }
  }, [messages, isTyping]);

  // Load configs on startup
  useEffect(() => {
    if (typeof window === 'undefined') return;

    if (window.alphaAPI) {
      window.alphaAPI.getConfig().then((cfg) => {
        if (cfg) {
          setConfig({
            shortcut: cfg.shortcut || 'CommandOrControl+Alt+A',
            autoStart: !!cfg.autoStart,
            theme: cfg.theme || 'dark'
          });
          setShortcutInput(cfg.shortcut || 'CommandOrControl+Alt+A');
          setVoiceShortcutInput(cfg.voiceShortcut || 'CommandOrControl+Shift+M');
          setWakeWord(cfg.wakeWord || 'oye alpha');
          setWakeWordInput(cfg.wakeWord || 'oye alpha');
          setStopWord(cfg.stopWord || 'para alpha');
          setStopWordInput(cfg.stopWord || 'para alpha');
          stopWordRef.current = cfg.stopWord || 'para alpha';
          setWakeWordEnabled(cfg.wakeWordEnabled !== undefined ? !!cfg.wakeWordEnabled : true);
          if (typeof cfg.voicePauseDelayMs === 'number' && Number.isFinite(cfg.voicePauseDelayMs)) {
            setVoicePauseDelayMs(Math.min(6000, Math.max(1500, cfg.voicePauseDelayMs)));
          }
          setVoiceProximityFilterEnabled(cfg.voiceProximityFilterEnabled !== false);
          setMinimizeToTray(!!cfg.minimizeToTray);
          setBackgroundListening(cfg.backgroundListening !== undefined ? !!cfg.backgroundListening : true);
          setIsDeveloperMode(!!cfg.developerMode);
          setSoundEnabled(!!cfg.soundEnabled);
          setUsername(cfg.username || '');
          setProfileAvatarDataUrl(cfg.profileAvatarDataUrl || '');
          setLanguage(cfg.language || 'es');
          setAiProvider(cfg.aiProvider || 'alpha-cloud');
          setApiKey('');
          setApiKeyConfigured(Boolean(cfg.apiKeyConfigured));
          setApiKeyPreview(cfg.apiKeyPreview || '');
          setGroqApiKey('');
          setGroqApiKeyConfigured(Boolean(cfg.groqApiKeyConfigured));
          setGroqApiKeyPreview(cfg.groqApiKeyPreview || '');
          setOpenRouterApiKey('');
          setOpenRouterApiKeyConfigured(Boolean(cfg.openRouterApiKeyConfigured));
          setOpenRouterApiKeyPreview(cfg.openRouterApiKeyPreview || '');
          setCloudGatewayUrl(cfg.cloudGatewayUrl || 'https://alpha-cloud-gateway.alphagenesis.workers.dev');
          setCloudGatewayToken('');
          setCloudGatewayTokenConfigured(Boolean(cfg.cloudGatewayTokenConfigured));
          setCloudGatewayTokenPreview(cfg.cloudGatewayTokenPreview || '');
          setRemoteBridgeEnabled(cfg.remoteBridgeEnabled !== false);
          setEasyModeEnabled(Boolean(cfg.easyModeEnabled));
          window.alphaAPI?.remoteBridgeGetStatus?.().then(setRemoteBridgeStatus).catch(() => {});
          setVaultStatus(cfg.vaultStatus || null);
          setUpdateFeedUrl(cfg.updateFeedUrl || 'https://github.com/alphaddiction/alphagenesis/releases/latest/download');
          setWorkspaceDir(cfg.workspaceDir || '');
          setLocalModelName(cfg.localModelName || 'llama3');
          setLocalAiEndpoint(cfg.localAiEndpoint || 'http://localhost:11434/v1/chat/completions');
          setOperatingMode(cfg.aiProvider === 'local' ? 'local' : 'cloud');
          if (cfg.userConsents) {
            setUserConsents((prev) => ({ ...prev, ...cfg.userConsents }));
          }
          if (cfg.googleClientId) {
            setGoogleClientIdInput(cfg.googleClientId);
          }
          if (cfg.googleOAuthConfigured || cfg.googleConfigured) {
            setGoogleState((prev) => ({
              ...prev,
              oauthConfigured: Boolean(cfg.googleOAuthConfigured),
              clientId: cfg.googleClientId || '',
              clientSecretConfigured: Boolean(cfg.googleClientSecretConfigured),
              clientSecretPreview: cfg.googleClientSecretPreview || '',
              configured: Boolean(cfg.googleConfigured),
              enabled: Boolean(cfg.googleEnabled),
              userEmail: cfg.googleUserEmail || ''
            }));
          }

          if (cfg.cloudAdminConfigured) {
            window.alphaAPI?.cloudAdminVerify?.().then((adminRes) => {
              if (adminRes?.ok) {
                setCloudAdminVerified(true);
                setCloudAdminKvConfigured(Boolean(adminRes.kvConfigured));
                window.alphaAPI?.cloudAdminListTokens?.().then((listRes) => {
                  if (listRes?.ok && Array.isArray(listRes.tokens)) {
                    setIssuedTokens(listRes.tokens);
                  }
                }).catch(() => {});
                window.alphaAPI?.cloudAdminTelemetryList?.().then((telRes) => {
                  if (telRes?.ok && Array.isArray(telRes.reports)) {
                    setTelemetryReports(telRes.reports);
                    setTelemetrySummary(telRes.summary || null);
                  }
                }).catch(() => {});
              }
            }).catch(() => {});
          }
          window.alphaAPI?.creatorAuthorityStatus?.(cfg.workspaceDir).then(setCreatorAuthority).catch(() => {});
          window.alphaAPI?.securityEmergencyStatus?.().then(setEmergencyState).catch(() => {});
          window.alphaAPI?.cloudPlanStatus?.().then((planRes) => {
            if (planRes?.ok) setCloudPlanStatus(planRes);
          }).catch(() => {});
          if (cfg.notionConfigured) {
            setNotionState((prev) => ({
              ...prev,
              configured: true,
              enabled: Boolean(cfg.notionEnabled),
              workspaceName: cfg.notionWorkspaceName || 'Workspace de Notion',
              botName: cfg.notionBotName || 'Alpha Notion Bot',
              tokenPreview: cfg.notionTokenPreview || ''
            }));
          }
          if (cfg.vscodeBridgeUrl) {
            setVscodeUrlInput(cfg.vscodeBridgeUrl);
          }
          setVscodeState((prev) => ({
            ...prev,
            enabled: Boolean(cfg.vscodeBridgeEnabled === true),
            autoTypecheck: Boolean(cfg.vscodeBridgeAutoTypecheck === true),
            url: cfg.vscodeBridgeUrl || prev.url,
            tokenPreview: cfg.vscodeBridgeTokenPreview || prev.tokenPreview
          }));
          window.alphaAPI?.vscodeBridgeStatus?.({ refresh: false }).then((vsRes) => {
            if (vsRes) {
              setVscodeState((prev) => ({
                ...prev,
                configured: Boolean(vsRes.configured),
                enabled: Boolean(vsRes.enabled),
                autoTypecheck:
                  typeof vsRes.autoTypecheck === 'boolean' ? vsRes.autoTypecheck : prev.autoTypecheck,
                connected: Boolean(vsRes.connected),
                extensionInstalled: Boolean(vsRes.extensionInstalled),
                extensionPath: vsRes.extensionPath || prev.extensionPath,
                url: vsRes.url || prev.url,
                tokenPreview: vsRes.tokenPreview || prev.tokenPreview,
                workspaceFolders: Array.isArray(vsRes.workspaceFolders) ? vsRes.workspaceFolders : prev.workspaceFolders,
                activeFile: vsRes.activeFile,
                activeLanguage: vsRes.activeLanguage,
                cursorLine: vsRes.cursorLine,
                cursorColumn: vsRes.cursorColumn,
                isDirty: vsRes.isDirty,
                diagnosticsCount: vsRes.diagnosticsCount,
                tools: Array.isArray(vsRes.tools) ? vsRes.tools : prev.tools
              }));
            }
          }).catch(() => {});
          if (cfg.whatsappCloudConfigured) {
            setWhatsappPhoneIdInput(cfg.whatsappPhoneNumberId || '');
            setWhatsappCloudState((prev) => ({
              ...prev,
              configured: true,
              enabled: Boolean(cfg.whatsappCloudEnabled !== false),
              phoneNumberId: cfg.whatsappPhoneNumberId || '',
              tokenPreview: cfg.whatsappCloudTokenPreview || ''
            }));
          }
          window.alphaAPI?.academyList?.().then((ac) => {
            if (ac?.ok && Array.isArray(ac.rules)) {
              setPendingAcademyBadgeCount(ac.rules.filter((r: any) => r.status === 'pending').length);
            }
          }).catch(() => {});
          if (cfg.discordConfigured) {
            setDiscordState((prev) => ({
              ...prev,
              configured: true,
              enabled: Boolean(cfg.discordEnabled),
              botId: cfg.discordBotId || '',
              botUsername: cfg.discordBotUsername || 'Alpha Discord Bot',
              tokenPreview: cfg.discordTokenPreview || ''
            }));
          }
          window.alphaAPI?.discordStatus?.({ refresh: false, workspaceDir: cfg.workspaceDir }).then((dcRes) => {
            if (dcRes && dcRes.authorized) {
              setDiscordState((prev) => ({
                ...prev,
                authorized: true,
                configured: Boolean(dcRes.configured),
                enabled: Boolean(dcRes.enabled),
                botId: dcRes.botId || prev.botId,
                botUsername: dcRes.botUsername || prev.botUsername,
                inviteUrl: dcRes.inviteUrl || prev.inviteUrl,
                tokenPreview: dcRes.tokenPreview || prev.tokenPreview,
                guildsCount: dcRes.guildsCount ?? prev.guildsCount,
                guilds: Array.isArray(dcRes.guilds) ? dcRes.guilds : prev.guilds,
                gatewayState: dcRes.gateway?.state || prev.gatewayState,
                gatewayIntentsError: Boolean(dcRes.gateway?.intentsError),
                gatewayError: dcRes.gateway?.lastError || '',
                gatewayPingMs: dcRes.gateway?.pingMs ?? prev.gatewayPingMs
              }));
            }
          }).catch(() => {});

          // Si ya completó el asistente
          if (cfg.onboardingCompleted) {
            setIsOnboarding(false);
            if (!cfg.helpSeen) {
              setShowHelpModal(true);
            }
            const resolvedName = cfg.username || '';
            window.alphaAPI?.voiceGetSpeakerReference?.(resolvedName).then(setOwnerVoiceprint).catch(() => {});
            window.alphaAPI?.voiceIdentityStatus?.(resolvedName).then((status) => {
              setVoiceIdentity(status);
              if (status?.profile) {
                setVoiceStudioEndpoint(status.profile.voiceStudioEndpoint || 'http://127.0.0.1:3900');
                setVoiceStudioClonePath(status.profile.voiceStudioClonePath || '/profiles');
                setVoiceStudioTtsPath(status.profile.voiceStudioTtsPath || '/v1/audio/speech');
                setVoiceStudioVoiceId(status.profile.voiceStudioVoiceId || '');
                setClonedVoiceEnabled(!!status.profile.clonedVoiceEnabled);
              }
              window.alphaAPI?.voiceStudioStatus?.(status?.profile?.voiceStudioEndpoint || 'http://127.0.0.1:3900')
                .then(setVoiceStudioHealth)
                .catch(() => {});
              if (status?.shouldPromptSample) {
                setShowVoiceSampleModal(true);
              }
            }).catch(console.error);
          }
        }
      }).catch(console.error);

      window.alphaAPI.systemCheckUpdates?.().then(setSystemUpdateInfo).catch(console.error);
      window.alphaAPI.appUpdateGetState?.().then(setAppUpdateState).catch(() => {});
      window.alphaAPI.onEvent?.('app-update-status', (nextState: any) => {
        if (nextState) setAppUpdateState(nextState);
      });
      window.alphaAPI.authGateStatus?.().then((authSt) => {
        setAuthGateStatus(authSt);
        const authUsername = authSt?.account?.username;
        if (authUsername) {
          setUsername((prev) => prev || authUsername);
        }
        setAuthGateChecked(true);
      }).catch(() => setAuthGateChecked(true));
      window.alphaAPI.voiceSttStatus?.().then(setSttStatus).catch(console.error);
      window.alphaAPI.onEvent?.('action-approval-required', (req: any) => {
        if (req?.approvalId) {
          setPendingApproval(req);
        }
      });
      window.alphaAPI.onEvent?.('emergency-mode-changed', (nextEmergency: IEmergencyModeStatus) => {
        setEmergencyState(nextEmergency);
        if (nextEmergency?.frozen) {
          setContinuousVoiceLoop(false);
          shouldRearmMicRef.current = false;
          voiceManager.stopSpeaking();
          voiceManager.stopListening();
          voiceManager.stopWakeWordMonitor();
          setIsTyping(false);
          isSendingRef.current = false;
          setAlphaState('security');
          setShowEmergencyModal(true);
        } else {
          setAlphaState('normal');
        }
      });
      window.alphaAPI.onEvent?.('navigate-to-tab', (tabName: string) => {
        if (tabName === 'chat' || tabName === 'workspaces' || tabName === 'objectives' || tabName === 'planner' || tabName === 'agents' || tabName === 'marketplace' || tabName === 'privacy' || tabName === 'settings') {
          setActiveTab(tabName);
        }
      });
      window.alphaAPI.onEvent?.('desktop-timer-triggered', (timer: { title?: string; message?: string }) => {
        const title = timer?.title || 'Recordatorio';
        const body = timer?.message || title;
        addLog(`Timer: "${title}" activado.`);
        setMessages((prev) => [
          ...prev,
          {
            role: 'assistant',
            content: `⏰ **Recordatorio:** ${title}${body !== title ? ` — ${body}` : ''}`,
            timestamp: new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })
          }
        ]);
        if (soundEnabledRef.current) {
          void voiceManager.speak(`Recordatorio: ${title}. ${body !== title ? body : ''}`);
        }
      });

      window.alphaAPI.onEvent?.('routine-briefing-triggered', (payload: { routine?: any; report?: any }) => {
        const report = payload?.report;
        if (!report?.markdownSummary) return;
        addLog(`Rutina diaria: "${report.routineTitle || 'Briefing'}" ejecutada.`);
        setMessages((prev) => [
          ...prev,
          {
            role: 'assistant',
            content: report.markdownSummary,
            timestamp: new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })
          }
        ]);
        if (payload?.routine?.speakAloud !== false && report.spokenScript && soundEnabledRef.current) {
          void voiceManager.speak(report.spokenScript);
        }
      });
      window.alphaAPI.onEvent?.('academy-rule-suggested', () => {
        setPendingAcademyBadgeCount((c) => c + 1);
      });
      window.alphaAPI.onEvent?.('scheduled-mission-triggered', (mission: any) => {
        if (!mission?.title) return;
        addLog(`Misión autónoma: "${mission.title}" completada.`);
        setMessages((prev) => [
          ...prev,
          {
            role: 'assistant',
            content: `🛰️ **Misión Autónoma (${mission.title}):**\n${mission.lastSummary || 'Completada.'}`,
            timestamp: new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })
          }
        ]);
      });
      window.alphaAPI.voiceSttGetPreferences?.().then((prefs) => {
        if (prefs) setSttPrefs(prefs);
      }).catch(console.error);
      window.alphaAPI.voiceTtsCatalog?.().then((catalog) => {
        if (Array.isArray(catalog) && catalog.length > 0) setTtsCatalog(catalog);
      }).catch(console.error);
      window.alphaAPI.voiceTtsGetPreferences?.().then((prefs) => {
        if (prefs) setTtsPrefs(prefs);
      }).catch(console.error);
      window.alphaAPI.voiceSpeechGetPreferences?.().then((sp) => {
        if (sp) setSpeechPrefs(normalizeSpeechPreferences(sp));
      }).catch(console.error);

      // Cargar documentos
      window.alphaAPI.getGenesisDocs().then((docs) => {
        setGenesisDocs(docs);
      }).catch(console.error);

      // Cargar Git Metadata
      window.alphaAPI.ingestProjectMetadata().then((meta) => {
        setGitMetadata(meta);
      }).catch(console.error);

      // Cargar historial del orquestador inicialmente
      window.alphaAPI.getOrchestratorHistory().then(setOrchestratorHistory).catch(console.error);

      // Cargar cola de acciones inicialmente
      loadActions().catch(console.error);
      // Cargar workspaces
      window.alphaAPI.workspaceList().then(setWorkspaces).catch(console.error);
      window.alphaAPI.workspaceGetActive().then(setActiveWorkspace).catch(console.error);
      loadFsDirectory('.');
      window.alphaAPI.goalList().then(setGoals).catch(console.error);
      window.alphaAPI.planList().then(setPlans).catch(console.error);
    }
  }, [isDeveloperMode]);

  // Suscripción al stream de conversación de Alpha
  useEffect(() => {
    if (typeof window === 'undefined' || !window.alphaAPI) return;

    const unsubscribe = window.alphaAPI.onEvent('chat-stream-chunk', (data: { requestId: string; text: string; done: boolean; toolStatus?: string; mediaItem?: IGeneratedMediaAttachment; createdFileItem?: ICreatedFileAttachment; provider?: string; model?: string; latencyMs?: number; ttsRateMultiplier?: number }) => {
      if (data.requestId !== activeRequestIdRef.current) return;

      if (data.toolStatus !== undefined) {
        setActiveToolStatus(data.toolStatus);
        if (data.toolStatus) {
          addLog(`ActionOS: ${data.toolStatus}`);
        }
      }

      if (data.createdFileItem && data.createdFileItem.filePath) {
        setMessages((prev) => {
          if (prev.length === 0) return prev;
          const lastIndex = prev.length - 1;
          const last = prev[lastIndex];
          if (last.role !== 'assistant') return prev;
          const existing = Array.isArray(last.createdFiles) ? last.createdFiles : [];
          if (existing.some((item) => item.filePath === data.createdFileItem!.filePath && item.kind === data.createdFileItem!.kind)) {
            return prev;
          }
          const updated = [...prev];
          updated[lastIndex] = {
            ...last,
            createdFiles: [...existing, data.createdFileItem!]
          };
          return updated;
        });
        if (isOfficePreviewSupportedPath(data.createdFileItem.filePath)) {
          const sameDoc = officePreviewRef.current?.path === data.createdFileItem.filePath;
          void loadOfficePreview(
            data.createdFileItem.filePath,
            sameDoc ? officePreviewRef.current?.activeSheet : undefined,
            true
          );
        }
      }

      if (data.mediaItem && data.mediaItem.base64) {
        setMessages((prev) => {
          if (prev.length === 0) return prev;
          const lastIndex = prev.length - 1;
          const last = prev[lastIndex];
          if (last.role !== 'assistant') return prev;
          const updated = [...prev];
          const existing = Array.isArray(last.mediaAttachments) ? last.mediaAttachments : [];
          updated[lastIndex] = {
            ...last,
            mediaAttachments: [...existing, data.mediaItem!]
          };
          return updated;
        });
        window.alphaAPI?.cloudPlanStatus?.().then((planRes) => {
          if (planRes?.ok) setCloudPlanStatus(planRes);
        }).catch(() => {});
      }

      if (data.text) {
        streamingTextRef.current += data.text;
        const currentAccumulated = streamingTextRef.current;
        setMessages(prev => {
          if (prev.length === 0) return prev;
          const lastIndex = prev.length - 1;
          const last = prev[lastIndex];
          if (last.role !== 'assistant') return prev;

          const updated = [...prev];
          updated[lastIndex] = {
            ...last,
            content: currentAccumulated
          };
          return updated;
        });
      }

      if (data.done) {
        isSendingRef.current = false;
        setIsTyping(false);
        setActiveToolStatus('');
        setAlphaState('normal');
        if (data.provider) {
          addLog(`AI: Inferencia stream completada (${data.provider} / ${data.model}) - Latencia: ${data.latencyMs}ms`);
        }
        // Auto-sintetizar respuesta con Text-to-Speech si el sonido está habilitado
        if (soundEnabledRef.current && streamingTextRef.current) {
          const rateMul =
            typeof data.ttsRateMultiplier === 'number' && Number.isFinite(data.ttsRateMultiplier) && data.ttsRateMultiplier !== 1
              ? data.ttsRateMultiplier
              : 1;
          if (rateMul !== 1) {
            const modulatedRate = Math.min(1.6, Math.max(0.7, Number((voiceManager.getRate() * rateMul).toFixed(2))));
            void voiceManager.speak(streamingTextRef.current, { rate: modulatedRate });
          } else {
            void voiceManager.speak(streamingTextRef.current);
          }
        } else if (continuousVoiceLoopRef.current && shouldRearmMicRef.current) {
          shouldRearmMicRef.current = false;
          setTimeout(() => {
            if (!isSendingRef.current) {
              voiceManager.startListening();
            }
          }, 350);
        }
      }
    });

    return () => {
      unsubscribe();
    };
  }, []);

  // Captura global de errores no controlados del renderizador para la Caja Negra
  useEffect(() => {
    if (typeof window === 'undefined' || !window.alphaAPI?.diagnosticsReportError) return;
    const handleWindowError = (event: ErrorEvent) => {
      window.alphaAPI?.diagnosticsReportError?.({
        severity: 'error',
        source: 'renderer',
        code: 'WINDOW_ERROR',
        message: event.message || 'Error inesperado en interfaz',
        stack: event.error?.stack
      }).catch(() => {});
    };
    const handleUnhandledRejection = (event: PromiseRejectionEvent) => {
      const reason = event.reason;
      window.alphaAPI?.diagnosticsReportError?.({
        severity: 'error',
        source: 'renderer',
        code: 'WINDOW_UNHANDLED_REJECTION',
        message: reason instanceof Error ? reason.message : String(reason || 'Promise rechazada sin controlar'),
        stack: reason instanceof Error ? reason.stack : undefined
      }).catch(() => {});
    };
    window.addEventListener('error', handleWindowError);
    window.addEventListener('unhandledrejection', handleUnhandledRejection);
    return () => {
      window.removeEventListener('error', handleWindowError);
      window.removeEventListener('unhandledrejection', handleUnhandledRejection);
    };
  }, []);

  // Mantener refs sincronizados
  useEffect(() => {
    soundEnabledRef.current = soundEnabled;
  }, [soundEnabled]);

  useEffect(() => {
    messagesRef.current = messages;
  }, [messages]);

  useEffect(() => {
    continuousVoiceLoopRef.current = continuousVoiceLoop;
  }, [continuousVoiceLoop]);

  // Inicializar controlador de voz sensorial (STT & TTS)
  useEffect(() => {
    voiceManager.setOptions({
      language: language === 'en' ? 'en-US' : 'es-ES',
      rate: ttsPrefs.rate || 1.05,
      username,
      handsFreeMode: handsFreeVoice,
      silenceDelayMs: voicePauseDelayMs,
      proximityFilterEnabled: voiceProximityFilterEnabled,
      speakerVerificationEnabled: userConsents.voiceSpeakerVerification === true,
      prosodyEnabled: userConsents.emotionalAdaptation === true && userConsents.voiceProsodyAnalysis === true,
      ownerVoiceprint,
      ttsMode: ttsPrefs.mode,
      ttsVoiceId: ttsPrefs.voiceId,
      speechPreferences: speechPrefs
    });

    voiceManager.setCallbacks({
      onListeningStart: () => {
        setVoiceError('');
        setSpeechDetectedNow(false);
        setIsListening(true);
        setIsTranscribing(false);
        setAlphaState('listening');
        addLog('Sensory: Micrófono activado. Escuchando...');
      },
      onSpeechDetected: () => {
        setSpeechDetectedNow(true);
      },
      onListeningEnd: () => {
        setIsListening(false);
        setSpeechDetectedNow(false);
        setAlphaState((prev) => (prev === 'listening' ? 'normal' : prev));
        addLog('Sensory: Micrófono en reposo.');
      },
      onTranscribing: () => {
        setIsTranscribing(true);
        setAlphaState('thinking');
        addLog('Sensory: Transcribiendo mensaje de voz...');
      },
      onTranscribingEnd: () => {
        setIsTranscribing(false);
        setAlphaState((prev) => (prev === 'thinking' ? 'normal' : prev));
      },
      onTranscript: (transcript, isFinal, meta) => {
        setIsTranscribing(false);
        setVoiceError('');
        setHasFailedRecording(false);
        if (isFinal) {
          if (meetingCaptureResolverRef.current) {
            const captureResolve = meetingCaptureResolverRef.current;
            meetingCaptureResolverRef.current = null;
            captureResolve(transcript);
            return;
          }
          addLog(`Sensory: Voz reconocida -> "${transcript}"`);
          if (matchStopWord(transcript, stopWordRef.current)) {
            shouldRearmMicRef.current = false;
            setContinuousVoiceLoop(false);
            voiceManager.stopSpeaking();
            voiceManager.stopListening();
            addLog(`VoiceControls: Voz desactivada por palabra clave ("${stopWordRef.current}").`);
            return;
          }
          const instantCmd = matchInstantVoiceCommand(transcript);
          if (instantCmd) {
            executeInstantVoiceCommandRef.current(instantCmd);
            return;
          }
          if (meta?.autoSend) {
            shouldRearmMicRef.current = continuousVoiceLoopRef.current;
            handleSendMessageRef.current(transcript, meta.voiceSignals ? { voiceSignals: meta.voiceSignals } : undefined);
            return;
          }
        }
        setInputMessage((prev) => (prev.trim() ? `${prev.trim()} ${transcript}` : transcript));
      },
      onSpeakingStart: () => {
        setIsSpeaking(true);
        setAlphaState('speaking');
        addLog('Voice: Alpha está hablando...');
        if (continuousVoiceLoopRef.current) {
          voiceManager.startBargeInMonitor(() => {
            addLog('Sensory: Voz detectada mientras Alpha hablaba (interrupción natural).');
            shouldRearmMicRef.current = false;
            voiceManager.stopSpeaking();
            voiceManager.startListening();
          });
        }
      },
      onSpeakingEnd: () => {
        setIsSpeaking(false);
        voiceManager.stopBargeInMonitor();
        setAlphaState((prev) => (prev === 'speaking' ? 'normal' : prev));
        if (continuousVoiceLoopRef.current && shouldRearmMicRef.current) {
          shouldRearmMicRef.current = false;
          setTimeout(() => {
            if (!isSendingRef.current && !voiceManager.getIsListening()) {
              voiceManager.startListening();
            }
          }, 500);
        }
      },
      onTtsEngineUsed: (meta) => {
        const suffix = meta.fallbackUsed ? ' (Respaldo)' : '';
        setTtsLastEngineLabel(`${meta.engineLabel}${suffix}`);
      },
      onError: (err) => {
        setIsTranscribing(false);
        setIsListening(false);
        setSpeechDetectedNow(false);
        shouldRearmMicRef.current = false;
        setAlphaState('normal');
        setVoiceError(err);
        setHasFailedRecording(voiceManager.hasFailedRecording());
        addLog(`Voz Error: ${err}`);
      }
    });

    return () => {
      voiceManager.stopSpeaking();
      voiceManager.stopListening();
    };
  }, [language, username, handsFreeVoice]);

  useEffect(() => {
    voiceManager.setOptions({
      ttsMode: ttsPrefs.mode,
      ttsVoiceId: ttsPrefs.voiceId,
      rate: ttsPrefs.rate,
      silenceDelayMs: voicePauseDelayMs,
      proximityFilterEnabled: voiceProximityFilterEnabled,
      speakerVerificationEnabled: userConsents.voiceSpeakerVerification === true,
      prosodyEnabled: userConsents.emotionalAdaptation === true && userConsents.voiceProsodyAnalysis === true,
      ownerVoiceprint,
      speechPreferences: speechPrefs
    });
  }, [
    ttsPrefs.mode,
    ttsPrefs.voiceId,
    ttsPrefs.rate,
    voicePauseDelayMs,
    voiceProximityFilterEnabled,
    userConsents.voiceSpeakerVerification,
    userConsents.emotionalAdaptation,
    userConsents.voiceProsodyAnalysis,
    ownerVoiceprint,
    speechPrefs
  ]);

  // Escuchar atajo global de micrófono desde Electron y respaldo de teclado en ventana
  useEffect(() => {
    if (typeof window === 'undefined') return;
    let unsubHotkey: (() => void) | undefined;

    if (window.alphaAPI?.onEvent) {
      unsubHotkey = window.alphaAPI.onEvent('voice-hotkey-triggered', () => {
        if (voiceManager.getIsTranscribing()) return;
        if (voiceManager.getIsListening()) {
          shouldRearmMicRef.current = false;
        }
        voiceManager.toggleListening();
      });
    }

    return () => {
      unsubHotkey?.();
    };
  }, []);

  useEffect(() => {
    if (typeof window === 'undefined') return;

    const handleKeyDown = (e: KeyboardEvent) => {
      if (isCapturingVoiceShortcut) {
        e.preventDefault();
        e.stopPropagation();
        if (e.key === 'Escape') {
          setIsCapturingVoiceShortcut(false);
          return;
        }
        const accel = formatKeyboardEventToAccelerator(e);
        if (accel) {
          setVoiceShortcutInput(accel);
          setIsCapturingVoiceShortcut(false);
          handleSaveSettings({ voiceShortcut: accel });
          addLog(`VoiceControls: Atajo de micrófono actualizado a "${accel}".`);
        }
        return;
      }

      // En navegador (sin Electron globalShortcut), activar si coincide el atajo
      if (!window.alphaAPI && voiceShortcutInput) {
        const pressed = formatKeyboardEventToAccelerator(e);
        if (pressed && pressed.toLowerCase() === voiceShortcutInput.toLowerCase()) {
          e.preventDefault();
          voiceManager.toggleListening();
        }
      }
    };

    window.addEventListener('keydown', handleKeyDown, true);
    return () => window.removeEventListener('keydown', handleKeyDown, true);
  }, [isCapturingVoiceShortcut, voiceShortcutInput]);

  // Monitor de palabra clave (Wake Word) cuando está activado y autorizado de forma persistente
  useEffect(() => {
    const persistentAllowed = userConsents.voiceCapture !== false && Boolean(userConsents.continuousListening);
    if (isOnboarding || !wakeWordEnabled || !persistentAllowed || emergencyState?.frozen || !wakeWord.trim()) {
      voiceManager.stopWakeWordMonitor();
      return;
    }

    voiceManager.startWakeWordMonitor(wakeWord, (commandText) => {
      addLog(`VoiceControls: Palabra clave "${wakeWord}" detectada.`);
      if (commandText) {
        const instantCmd = matchInstantVoiceCommand(commandText);
        if (instantCmd) {
          executeInstantVoiceCommandRef.current(instantCmd);
          return;
        }
        shouldRearmMicRef.current = continuousVoiceLoopRef.current;
        handleSendMessageRef.current(commandText);
      } else {
        voiceManager.startListening();
      }
    });

    return () => {
      voiceManager.stopWakeWordMonitor();
    };
  }, [isOnboarding, wakeWordEnabled, wakeWord, userConsents.continuousListening, userConsents.voiceCapture, emergencyState?.frozen]);

  // Polling de estadísticas y cola de Action OS
  useEffect(() => {
    if (isOnboarding) return;

    const interval = setInterval(() => {
      if (window.alphaAPI) {
        window.alphaAPI.getSystemStatus().then((newStats) => {
          setStats({
            cpu: newStats.cpuUsagePercent,
            memory: newStats.memoryUsageMB > 100 ? Math.floor(newStats.memoryUsageMB / 16) : newStats.memoryUsageMB,
            network: Math.floor(Math.random() * 5) + 1,
            model: newStats.activeModel,
            status: newStats.systemStatus === 'Healthy' ? 'Óptimo' : newStats.systemStatus,
            latencyMs: newStats.latencyMs,
            tokensUsed: newStats.tokensUsed,
            toolsInUse: newStats.toolsInUse,
            activeProvider: newStats.activeProvider === 'Google Gemini' ? 'Gemini' : newStats.activeProvider
          });

          // Agregar al historial para gráficos
          setCpuHistory(prev => [...prev.slice(-6), newStats.cpuUsagePercent]);
          setMemHistory(prev => [...prev.slice(-6), newStats.memoryUsageMB > 100 ? Math.floor(newStats.memoryUsageMB / 16) : newStats.memoryUsageMB]);
          setNetHistory(prev => [...prev.slice(-6), Math.floor(Math.random() * 6) + 2]);
        }).catch(console.error);

        loadActions().catch(console.error);

        if (isDeveloperMode) {
          window.alphaAPI.getOrchestratorHistory().then(setOrchestratorHistory).catch(console.error);
          window.alphaAPI.modelHealthList().then(setModelHealths).catch(console.error);
        }
      }
    }, 4000);

    return () => clearInterval(interval);
  }, [isOnboarding, isDeveloperMode, activeWorkspace]);

  // Cargar contenido de documentos de Project Genesis
  useEffect(() => {
    if (selectedDoc && window.alphaAPI) {
      setDocLoading(true);
      setAlphaState('learning');
      window.alphaAPI.getGenesisDocContent(selectedDoc)
        .then((content) => {
          setSelectedDocContent(content);
          setDocLoading(false);
          setAlphaState('normal');
          addLog(`Cognitive: Ingested document ${selectedDoc}`);
        })
        .catch((err) => {
          console.error(err);
          setSelectedDocContent('Error al cargar el documento.');
          setDocLoading(false);
          setAlphaState('error');
        });
    }
  }, [selectedDoc]);

  const addLog = (msg: string) => {
    setSystemLogs(prev => [...prev.slice(-20), `[${new Date().toLocaleTimeString()}] ${msg}`]);
  };

  const loadActions = async () => {
    if (typeof window === 'undefined' || !window.alphaAPI) return;
    try {
      const allActions = await window.alphaAPI.actionList(activeWorkspace?.workspaceId);
      
      // Clasificar en cola activa e historial
      const activeStates = ['Pending', 'Validating', 'Authorized', 'Queued', 'Running', 'Paused', 'Retrying'];
      const queue = allActions.filter(a => activeStates.includes(a.status));
      const history = allActions.filter(a => !activeStates.includes(a.status));

      setActionQueue(queue);
      setActionHistory(history);
    } catch (e) {
      console.error('[loadActions] Error al recargar acciones:', e);
    }
  };

  const handleDispatchSimulatedAction = async () => {
    if (typeof window === 'undefined' || !window.alphaAPI) return;

    // Configurar parámetros dinámicos según el tipo de ejecutor
    let params: any = {};
    if (simCategory === 'filesystem') {
      params = { operation: 'write', path: 'README.md', content: '# Alpha Genesis\nEntorno modular de desarrollo autónomo.' };
    } else if (simCategory === 'shell') {
      params = { command: 'git status' };
    } else if (simCategory === 'browser') {
      params = { url: 'https://google.com', action: 'visit' };
    } else if (simCategory === 'notification') {
      params = { title: 'Alerta Alpha', body: 'Acción despachada con éxito por Action OS.', sound: true };
    } else if (simCategory === 'clipboard') {
      params = { operation: 'copy', text: 'Copiado desde Action OS en Next.js' };
    }

    addLog(`ActionOS: Registrando acción nativa "${simName}" en executor: "${simCategory}"`);
    
    try {
      // 1. Registrar
      const action = await window.alphaAPI.actionRegister(
        simCategory,
        simName,
        `Ejecución despachada por el usuario desde la UI.`,
        params,
        activeWorkspace?.workspaceId || 'default_ws',
        undefined,
        undefined,
        `req_${Date.now()}`,
        { timeoutMs: simTimeout }
      );

      await loadActions();

      // 2. Ejecutar de forma asíncrona
      addLog(`ActionOS: Despachando ejecución para la acción "${action.actionId}"`);
      window.alphaAPI.actionExecute(action.actionId).then(async (result) => {
        addLog(`ActionOS: Acción "${action.actionId}" completada con éxito: ${result.success}`);
        await loadActions();
      }).catch(async (err) => {
        addLog(`ActionOS: Falló la acción "${action.actionId}": ${err.message}`);
        await loadActions();
      });

    } catch (err: any) {
      console.error(err);
      addLog(`Error: Falló el registro de acción en Action OS: ${err.message}`);
    }
  };

  const handleCancelAction = async (actionId: string) => {
    if (typeof window === 'undefined' || !window.alphaAPI) return;

    addLog(`ActionOS: Solicitando cancelación de acción "${actionId}"`);
    try {
      const success = await window.alphaAPI.actionCancel(actionId);
      if (success) {
        addLog(`ActionOS: Acción "${actionId}" cancelada.`);
      } else {
        addLog(`ActionOS: No se pudo cancelar la acción "${actionId}".`);
      }
      await loadActions();
    } catch (e: any) {
      console.error(e);
      addLog(`Error al cancelar acción: ${e.message}`);
    }
  };

  // Finalizar Onboarding
  const handleFinishOnboarding = async () => {
    if (!username.trim()) {
      setOnboardingError('Escribe cómo quieres que te llame Alpha para continuar.');
      return;
    }
    const cleanWs = workspaceDir.trim() || config.defaultWorkspaceDir || '';
    setOnboardingError('');

    const cleanApiKey = apiKey.trim();
    const cleanGatewayToken = cloudGatewayToken.trim();
    const newConfig = {
      onboardingCompleted: true,
      username: username.trim(),
      language,
      aiProvider,
      ...(cleanApiKey && !cleanApiKey.includes('••••') ? { apiKey: cleanApiKey } : {}),
      cloudGatewayUrl: cloudGatewayUrl.trim().replace(/\/+$/, ''),
      ...(cleanGatewayToken && !cleanGatewayToken.includes('••••')
        ? { cloudGatewayToken: cleanGatewayToken }
        : {}),
      workspaceDir: cleanWs,
      localModelName,
      localAiEndpoint,
      developerMode: isDeveloperMode,
      soundEnabled
    };

    if (window.alphaAPI) {
      try {
        const savedCfg = await window.alphaAPI.saveConfig(newConfig);
        if (savedCfg) {
          setConfig(savedCfg);
          if (savedCfg.workspaceDir) setWorkspaceDir(savedCfg.workspaceDir);
          setApiKeyConfigured(Boolean(savedCfg.apiKeyConfigured));
          setApiKeyPreview(savedCfg.apiKeyPreview || '');
          setCloudGatewayTokenConfigured(Boolean(savedCfg.cloudGatewayTokenConfigured));
          setCloudGatewayTokenPreview(savedCfg.cloudGatewayTokenPreview || '');
          if (savedCfg.vaultStatus) setVaultStatus(savedCfg.vaultStatus);
          setApiKey('');
          setCloudGatewayToken('');
        }
      } catch (err: any) {
        setOnboardingError(err?.message || 'La carpeta de workspace elegida no está permitida.');
        return;
      }
      addLog(`Identity: Onboarding completed for owner ${username}.`);
      try {
        const status = await window.alphaAPI.voiceIdentityStatus?.(username);
        if (status) {
          setVoiceIdentity(status);
          if (status.shouldPromptSample) {
            setShowVoiceSampleModal(true);
          }
        }
      } catch (e) {
        console.error(e);
      }
    }

    setIsOnboarding(false);
  };

  const handleRecordTenSecVoiceSample = async () => {
    if (isRecordingSample) return;
    setIsRecordingSample(true);
    setSampleRemainingSec(10);
    setSampleProgressPct(0);
    setSampleStatusMsg('Grabando muestra de 10 segundos... Lee la frase en voz clara y natural.');

    try {
      const sample = await voiceManager.recordVoiceSample(10, (remaining, pct) => {
        setSampleRemainingSec(remaining);
        setSampleProgressPct(pct);
      });

      setSampleStatusMsg('Guardando identidad vocal en este equipo y conectando con Voice Studio...');
      if (window.alphaAPI?.voiceSampleRegister) {
        const res = await window.alphaAPI.voiceSampleRegister({
          username,
          audioBase64: sample.audioBase64,
          mimeType: sample.mimeType,
          durationSec: sample.durationSec,
          voiceStudioEndpoint,
          voiceStudioClonePath,
          voiceStudioTtsPath
        });
        const fresh = await window.alphaAPI.voiceIdentityStatus(username);
        setVoiceIdentity(fresh);
        window.alphaAPI?.voiceGetSpeakerReference?.(username).then(setOwnerVoiceprint).catch(() => {});
        if (fresh?.profile) {
          setVoiceStudioVoiceId(fresh.profile.voiceStudioVoiceId || '');
          setClonedVoiceEnabled(!!fresh.profile.clonedVoiceEnabled);
        }
        setSampleStatusMsg(res.message);
        addLog(`VoiceIdentity: ${res.message}`);
        window.alphaAPI?.voiceStudioStatus?.(voiceStudioEndpoint).then(setVoiceStudioHealth).catch(() => {});
      } else {
        setSampleStatusMsg('Muestra capturada en navegador. Para vincularla a este PC usa Alpha Desktop.');
      }
    } catch (err: any) {
      setSampleStatusMsg(`Error: ${err?.message || err}`);
      addLog(`VoiceIdentity Error: ${err?.message || err}`);
    } finally {
      setIsRecordingSample(false);
    }
  };

  const handleSkipVoiceSample = async () => {
    if (window.alphaAPI?.voiceSampleSkip) {
      await window.alphaAPI.voiceSampleSkip(username);
      const fresh = await window.alphaAPI.voiceIdentityStatus(username);
      setVoiceIdentity(fresh);
    }
    setShowVoiceSampleModal(false);
    addLog(`VoiceIdentity: Muestra inicial omitida para ${username} en este dispositivo.`);
  };

  const handleCheckVoiceStudio = async () => {
    if (!window.alphaAPI?.voiceStudioStatus) return;
    setIsCheckingVoiceStudio(true);
    try {
      const status = await window.alphaAPI.voiceStudioStatus(voiceStudioEndpoint);
      setVoiceStudioHealth(status);
      if (status.online) {
        setSampleStatusMsg(
          `Voice Studio conectado (v${status.version || '?'} · motor ${status.engine || '?'} · ${status.device || 'cpu'}). ${status.profiles.length} perfiles disponibles.`
        );
      } else {
        setSampleStatusMsg(`Voice Studio no responde en ${status.endpoint}: ${status.error || 'desconectado'}`);
      }
    } catch (err: any) {
      setSampleStatusMsg(`Error comprobando Voice Studio: ${err?.message || err}`);
    } finally {
      setIsCheckingVoiceStudio(false);
    }
  };

  const handleSyncVoiceStudio = async () => {
    if (!window.alphaAPI?.voiceStudioSync) return;
    setSampleStatusMsg('Sincronizando muestra guardada con Voice Studio...');
    try {
      const res = await window.alphaAPI.voiceStudioSync(username, {
        voiceStudioEndpoint,
        voiceStudioClonePath,
        voiceStudioTtsPath
      });
      const fresh = await window.alphaAPI.voiceIdentityStatus(username);
      setVoiceIdentity(fresh);
      if (fresh?.profile) {
        setVoiceStudioVoiceId(fresh.profile.voiceStudioVoiceId || '');
        setClonedVoiceEnabled(!!fresh.profile.clonedVoiceEnabled);
      }
      setSampleStatusMsg(res.message);
      addLog(`VoiceStudio: ${res.message}`);
      window.alphaAPI?.voiceStudioStatus?.(voiceStudioEndpoint).then(setVoiceStudioHealth).catch(() => {});
    } catch (err: any) {
      setSampleStatusMsg(`Error al sincronizar: ${err?.message || err}`);
    }
  };

  // Enviar mensaje (soporta texto manual o envío automático por voz)
  const updateConsentsNormalized = (nextInput: UserConsents) => {
    setUserConsents(nextInput);
    window.alphaAPI?.saveConfig?.({ userConsents: nextInput }).catch(() => {});
  };

  const toggleUserConsentKey = async (key: keyof UserConsents, explicitVal?: boolean) => {
    const current =
      key === 'screenCapture' ||
      key === 'errorTelemetry' ||
      key === 'audioCloudTransmission' ||
      key === 'audioSampleStorage'
        ? userConsents[key] !== false
        : Boolean(userConsents[key]);
    const targetVal = explicitVal !== undefined ? explicitVal : !current;
    const next: UserConsents = {
      ...userConsents,
      [key]: targetVal
    };
    if (key === 'audioCloudTransmission') {
      next.cloudFallback = targetVal;
      setSttPrefs((prev) => ({ ...prev, allowCloudFallback: targetVal }));
      await window.alphaAPI?.voiceSttUpdatePreferences?.({ allowCloudFallback: targetVal }).catch(() => {});
    } else if (key === 'cloudFallback') {
      next.audioCloudTransmission = targetVal;
      setSttPrefs((prev) => ({ ...prev, allowCloudFallback: targetVal }));
      await window.alphaAPI?.voiceSttUpdatePreferences?.({ allowCloudFallback: targetVal }).catch(() => {});
    }
    if (key === 'continuousListening') {
      next.ambientListening = targetVal;
      if (!targetVal) {
        setContinuousVoiceLoop(false);
        shouldRearmMicRef.current = false;
        voiceManager.stopListening();
        voiceManager.stopWakeWordMonitor();
      }
    } else if (key === 'ambientListening') {
      next.continuousListening = targetVal;
    }
    if (key === 'voiceCapture' && !targetVal) {
      setContinuousVoiceLoop(false);
      shouldRearmMicRef.current = false;
      voiceManager.stopListening();
      voiceManager.stopWakeWordMonitor();
    }
    updateConsentsNormalized(next);
  };

  const toggleContinuousVoiceSafe = (forceState?: boolean) => {
    if (emergencyState?.frozen) {
      setShowEmergencyModal(true);
      return;
    }
    if (userConsents.voiceCapture === false) {
      setVoiceError('Activa primero "Captura de Micrófono" en Privacidad para usar la escucha continua.');
      return;
    }
    const next = forceState !== undefined ? forceState : !continuousVoiceLoop;
    setContinuousVoiceLoop(next);
    if (next) {
      if (!userConsents.continuousListening) {
        updateConsentsNormalized({
          ...userConsents,
          continuousListening: true,
          ambientListening: true
        });
      }
    } else {
      shouldRearmMicRef.current = false;
    }
  };

  const stopAllContinuousListening = (revokePersistent: boolean) => {
    setContinuousVoiceLoop(false);
    shouldRearmMicRef.current = false;
    voiceManager.stopListening();
    voiceManager.stopSpeaking();
    voiceManager.stopWakeWordMonitor();
    if (revokePersistent) {
      updateConsentsNormalized({
        ...userConsents,
        continuousListening: false,
        ambientListening: false
      });
    }
    addLog(revokePersistent ? 'Privacidad: Escucha continua detenida y consentimiento desactivado.' : 'Voz: Escucha continua pausada.');
  };

  const mergeAuthorizedAttachments = (
    res: { files?: IAuthorizedAttachmentInfo[]; rejected?: Array<{ path: string; reason: string }> } | undefined
  ) => {
    if (!res) return;
    if (Array.isArray(res.files) && res.files.length > 0) {
      setAttachedDocuments((prev) => {
        const next = [...prev];
        for (const f of res.files || []) {
          if (!next.some((x) => x.canonicalPath === f.canonicalPath)) {
            next.push(f);
          }
        }
        return next;
      });
      setAttachmentFeedback('');
      addLog(`Documentos: ${res.files.length} archivo(s) adjuntado(s) y autorizado(s) para lectura puntual.`);
    }
    if (Array.isArray(res.rejected) && res.rejected.length > 0) {
      setAttachmentFeedback(res.rejected.map((r) => r.reason).join(' · '));
      addLog(`Seguridad Documentos: Archivo rechazado (${res.rejected[0]?.reason})`);
    }
  };

  const handleAttachFilesViaDialog = async () => {
    if (!window.alphaAPI?.selectFile) return;
    const res = await window.alphaAPI.selectFile({ multiple: true });
    mergeAuthorizedAttachments(res);
  };

  const handleDropFilesOnChat = async (fileList: FileList | null | undefined) => {
    if (!fileList || fileList.length === 0 || !window.alphaAPI?.authorizeDroppedFiles) return;
    const rawPaths: string[] = [];
    for (let i = 0; i < fileList.length; i++) {
      const f = fileList.item(i);
      if (!f) continue;
      const p = window.alphaAPI?.getDroppedFilePath?.(f) || (f as any).path || '';
      if (typeof p === 'string' && p.trim()) {
        rawPaths.push(p.trim());
      }
    }
    if (rawPaths.length === 0) {
      setAttachmentFeedback('No se pudo obtener la ruta local del archivo soltado. Usa el botón de clip para seleccionarlo.');
      return;
    }
    const res = await window.alphaAPI.authorizeDroppedFiles(rawPaths);
    mergeAuthorizedAttachments(res);
  };

  const loadPrivacyAndMemories = async (searchText?: string) => {
    setMemoryLoading(true);
    try {
      const [mems, um, st] = await Promise.all([
        window.alphaAPI?.memoryList?.({ workspaceId: workspaceDir, query: searchText !== undefined ? searchText : memorySearchQuery }) || Promise.resolve([]),
        window.alphaAPI?.userModelGet?.() || Promise.resolve(null),
        window.alphaAPI?.securityEmergencyStatus?.() || Promise.resolve(null)
      ]);
      if (Array.isArray(mems)) setMemoryItems(mems);
      if (um) setUserModelProfile(um);
      if (st) setEmergencyState(st);
    } finally {
      setMemoryLoading(false);
    }
  };

  useEffect(() => {
    if (activeTab === 'privacy' && typeof window !== 'undefined' && window.alphaAPI) {
      void loadPrivacyAndMemories();
    }
  }, [activeTab]);

  const handleActivateEmergencyFreeze = async () => {
    if (!window.alphaAPI?.securityEmergencyFreeze || isFreezingEmergency) return;
    setIsFreezingEmergency(true);
    try {
      const st = await window.alphaAPI.securityEmergencyFreeze({
        reason: 'Modo de Emergencia activado manualmente por el usuario.'
      });
      setEmergencyState(st);
      setContinuousVoiceLoop(false);
      shouldRearmMicRef.current = false;
      voiceManager.stopSpeaking();
      voiceManager.stopListening();
      voiceManager.stopWakeWordMonitor();
      setIsTyping(false);
      isSendingRef.current = false;
      setAlphaState('security');
      setShowEmergencyModal(true);
      addLog('Seguridad: MODO DE EMERGENCIA ACTIVADO (herramientas y procesos detenidos).');
    } finally {
      setIsFreezingEmergency(false);
    }
  };

  const handleUnfreezeEmergency = async () => {
    if (!window.alphaAPI?.securityEmergencyUnfreeze) return;
    const st = await window.alphaAPI.securityEmergencyUnfreeze();
    setEmergencyState(st);
    setAlphaState('normal');
    addLog('Seguridad: Bloqueo de emergencia desactivado por el usuario.');
  };

  const handlePickProfileAvatar = async () => {
    if (!window.alphaAPI?.selectProfileAvatar) return;
    const res = await window.alphaAPI.selectProfileAvatar();
    if (!res?.canceled && res?.dataUrl) {
      setProfileAvatarDataUrl(res.dataUrl);
      setProfileSavedNotice('Foto de perfil guardada.');
      setTimeout(() => setProfileSavedNotice(''), 2500);
    } else if (res?.error) {
      setProfileSavedNotice(res.error);
    }
  };

  const handleRemoveProfileAvatar = async () => {
    setProfileAvatarDataUrl('');
    await window.alphaAPI?.saveConfig?.({ profileAvatarDataUrl: '' }).catch(() => {});
    setProfileSavedNotice('Foto de perfil eliminada.');
    setTimeout(() => setProfileSavedNotice(''), 2500);
  };

  const handleSendMessage = async (overrideText?: string, metaOpts?: { voiceSignals?: any }) => {
    if (emergencyState?.frozen) {
      setShowEmergencyModal(true);
      return;
    }
    const textToSend = (overrideText !== undefined ? overrideText : inputMessage).trim();
    if ((!textToSend && attachedDocuments.length === 0) || isSendingRef.current) return;

    const docsSnapshot = [...attachedDocuments];
    const effectivePrompt =
      docsSnapshot.length > 0
        ? `[Documentos adjuntados por el usuario para esta consulta:\n${docsSnapshot
            .map((d) => `- ${d.name} -> ${d.canonicalPath}`)
            .join('\n')}\n]\n\n${textToSend || 'Analiza los documentos adjuntados.'}`
        : textToSend;

    isSendingRef.current = true;
    streamingTextRef.current = '';
    const userMsg: Message = {
      role: 'user',
      content: textToSend || `Documentos adjuntados (${docsSnapshot.length})`,
      timestamp: new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }),
      ...(docsSnapshot.length > 0 ? { attachedDocs: docsSnapshot } : {})
    };

    const currentHistory = messagesRef.current.map(m => ({
      role: m.role,
      content: m.content
    }));

    setMessages(prev => [...prev, userMsg, {
      role: 'assistant',
      content: '',
      timestamp: new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })
    }]);
    if (overrideText === undefined) {
      setInputMessage('');
    }
    if (docsSnapshot.length > 0) {
      setAttachedDocuments([]);
    }
    setIsTyping(true);
    setAlphaState('thinking');
    addLog(`Cognitive: Processing user prompt (E2E stream)...`);

    try {
      if (window.alphaAPI) {
        const requestId = `req_${Date.now()}`;
        activeRequestIdRef.current = requestId;
        window.alphaAPI.alphaCoreChatStream(
          requestId,
          effectivePrompt,
          currentHistory,
          workspaceDir,
          metaOpts?.voiceSignals
        );
      } else {
        // Fallback simulación navegador
        setTimeout(() => {
          isSendingRef.current = false;
          setIsTyping(false);
          setAlphaState('normal');
          setMessages(prev => {
            const list = [...prev];
            const last = list[list.length - 1];
            if (last && last.role === 'assistant') {
              last.content = `Mock Response: Estoy funcionando en el navegador. Recibí tu mensaje: "${userMsg.content}". Registra una API Key para llamadas directas.`;
            }
            return list;
          });
        }, 1000);
      }
    } catch (err) {
      isSendingRef.current = false;
      console.error(err);
      setIsTyping(false);
      setAlphaState('error');
      addLog('Error: Falló la comunicación con el motor de IA.');
    }
  };

  handleSendMessageRef.current = handleSendMessage;

  const executeInstantVoiceCommand = (cmd: InstantVoiceCommand) => {
    addLog(`VoiceCommand: Ejecutando orden local -> ${cmd.label}`);
    switch (cmd.type) {
      case 'stop_listening':
        shouldRearmMicRef.current = false;
        setContinuousVoiceLoop(false);
        voiceManager.stopSpeaking();
        voiceManager.stopListening();
        return;
      case 'navigate_tab':
        setActiveTab(cmd.tab);
        void window.alphaAPI?.windowControl?.('show');
        if (soundEnabledRef.current) void voiceManager.speak(`Abriendo ${cmd.label.replace('Abrir ', '')}.`);
        return;
      case 'window_control':
        void window.alphaAPI?.windowControl?.(cmd.mode);
        return;
      case 'set_jarvis_mode':
        setIsJarvisMode(cmd.enabled);
        setActiveTab('chat');
        if (soundEnabledRef.current) {
          void voiceManager.speak(cmd.enabled ? 'Modo voz activado.' : 'Volviendo al chat normal.');
        }
        return;
    }
  };
  executeInstantVoiceCommandRef.current = executeInstantVoiceCommand;

  // Guardar cambios en configuración
  const handleSaveSettings = async (updatedFields: Partial<AppConfig>) => {
    const cleanPatch: Partial<AppConfig> = { ...updatedFields };
    if (cleanPatch.apiKey !== undefined) {
      const trimmed = String(cleanPatch.apiKey || '').trim();
      if (!trimmed || trimmed.includes('••••')) {
        delete cleanPatch.apiKey;
      } else {
        cleanPatch.apiKey = trimmed;
      }
    }
    if (cleanPatch.groqApiKey !== undefined) {
      const trimmed = String(cleanPatch.groqApiKey || '').trim();
      if (!trimmed || trimmed.includes('••••')) {
        delete cleanPatch.groqApiKey;
      } else {
        cleanPatch.groqApiKey = trimmed;
      }
    }
    if (cleanPatch.openRouterApiKey !== undefined) {
      const trimmed = String(cleanPatch.openRouterApiKey || '').trim();
      if (!trimmed || trimmed.includes('••••')) {
        delete cleanPatch.openRouterApiKey;
      } else {
        cleanPatch.openRouterApiKey = trimmed;
      }
    }
    if (cleanPatch.cloudGatewayToken !== undefined) {
      const trimmed = String(cleanPatch.cloudGatewayToken || '').trim();
      if (!trimmed || trimmed.includes('••••')) {
        delete cleanPatch.cloudGatewayToken;
      } else {
        cleanPatch.cloudGatewayToken = trimmed;
      }
    }

    const nextConfig = { ...config, ...cleanPatch };
    setConfig(nextConfig);

    if (window.alphaAPI) {
      try {
        const savedCfg = await window.alphaAPI.saveConfig({
          ...cleanPatch,
          developerMode: isDeveloperMode,
          soundEnabled
        });
        if (savedCfg) {
          setConfig(savedCfg);
          if (savedCfg.workspaceDir) setWorkspaceDir(savedCfg.workspaceDir);
          setApiKeyConfigured(Boolean(savedCfg.apiKeyConfigured));
          setApiKeyPreview(savedCfg.apiKeyPreview || '');
          setGroqApiKeyConfigured(Boolean(savedCfg.groqApiKeyConfigured));
          setGroqApiKeyPreview(savedCfg.groqApiKeyPreview || '');
          setOpenRouterApiKeyConfigured(Boolean(savedCfg.openRouterApiKeyConfigured));
          setOpenRouterApiKeyPreview(savedCfg.openRouterApiKeyPreview || '');
          setCloudGatewayTokenConfigured(Boolean(savedCfg.cloudGatewayTokenConfigured));
          setCloudGatewayTokenPreview(savedCfg.cloudGatewayTokenPreview || '');
          if (savedCfg.vaultStatus) setVaultStatus(savedCfg.vaultStatus);
          if (cleanPatch.apiKey) setApiKey('');
          if (cleanPatch.groqApiKey) setGroqApiKey('');
          if (cleanPatch.openRouterApiKey) setOpenRouterApiKey('');
          if (cleanPatch.cloudGatewayToken) setCloudGatewayToken('');
        }
      } catch (err: any) {
        addLog(`Seguridad: No se pudo guardar la configuración — ${err?.message || 'error'}`);
        window.alert(err?.message || 'No se pudo guardar el ajuste solicitado.');
        setWorkspaceDir(config.workspaceDir || '');
      }
    }
  };

  const handleTestCloudGateway = async (persistFirst = false) => {
    const cleanUrl = cloudGatewayUrl.trim().replace(/\/+$/, '');
    const cleanToken = cloudGatewayToken.trim();
    const hasNewToken = Boolean(cleanToken && !cleanToken.includes('••••'));
    if (persistFirst) {
      await handleSaveSettings({
        aiProvider: 'alpha-cloud',
        cloudGatewayUrl: cleanUrl,
        ...(hasNewToken ? { cloudGatewayToken: cleanToken } : {})
      });
    }
    if (!window.alphaAPI?.cloudGatewayTest) return;
    setIsTestingCloudGateway(true);
    setCloudGatewayStatus('');
    try {
      const res = await window.alphaAPI.cloudGatewayTest(cleanUrl, hasNewToken ? cleanToken : '');
      if (res.ok && res.valid) {
        setCloudPlanStatus(res);
        setCloudGatewayStatus(
          `✅ ${res.planName || 'Conectado'} · Consultas hoy: ${res.unlimited ? 'Ilimitadas' : `${res.remainingToday ?? '?'}/${res.dailyLimit ?? '?'}`}`
        );
      } else {
        setCloudGatewayStatus(`⚠️ ${res.error || 'No se pudo validar el token.'}`);
      }
    } catch (err: any) {
      setCloudGatewayStatus(`⚠️ ${err?.message || 'Error de conexión.'}`);
    } finally {
      setIsTestingCloudGateway(false);
    }
  };

  const handleRefreshNotion = async () => {
    if (!window.alphaAPI?.notionStatus) return;
    setNotionState((prev) => ({ ...prev, loading: true, error: '' }));
    try {
      const res = await window.alphaAPI.notionStatus({ refresh: true });
      setNotionState((prev) => ({
        ...prev,
        configured: Boolean(res.configured),
        enabled: Boolean(res.enabled),
        workspaceName: res.workspaceName || prev.workspaceName,
        botName: res.botName || prev.botName,
        tokenPreview: res.tokenPreview || prev.tokenPreview,
        accessibleCount: res.accessibleCount,
        sampleItems: res.sampleItems || [],
        loading: false,
        feedback: res.ok
          ? `Sincronizado · ${res.accessibleCount ?? 0} recurso(s) compartido(s) accesible(s).`
          : '',
        error: res.ok ? '' : res.error || 'No se pudo comprobar la conexión.'
      }));
    } catch (err: unknown) {
      setNotionState((prev) => ({
        ...prev,
        loading: false,
        error: err instanceof Error ? err.message : 'Error al comprobar Notion.'
      }));
    }
  };

  const handleConnectNotion = async () => {
    const clean = notionTokenInput.trim();
    if (!clean || !window.alphaAPI?.notionConnect) {
      setNotionState((prev) => ({ ...prev, error: 'Pega tu Internal Integration Token de Notion.' }));
      return;
    }
    setNotionState((prev) => ({ ...prev, loading: true, feedback: '', error: '' }));
    try {
      const res = await window.alphaAPI.notionConnect(clean);
      if (res.ok) {
        setNotionTokenInput('');
        setNotionState({
          configured: true,
          enabled: true,
          workspaceName: res.workspaceName || 'Workspace de Notion',
          botName: res.botName || 'Alpha Notion Bot',
          tokenPreview: res.tokenPreview || '',
          accessibleCount: res.accessibleCount ?? 0,
          sampleItems: res.sampleItems || [],
          loading: false,
          feedback:
            (res.accessibleCount ?? 0) > 0
              ? `Conectado a "${res.workspaceName}" · ${res.accessibleCount} recurso(s) listo(s) para Alpha.`
              : `Token verificado en "${res.workspaceName}". Ahora comparte al menos una página/base en Notion con tu integración.`,
          error: ''
        });
      } else {
        setNotionState((prev) => ({
          ...prev,
          loading: false,
          error: res.error || 'Token inválido.'
        }));
      }
    } catch (err: unknown) {
      setNotionState((prev) => ({
        ...prev,
        loading: false,
        error: err instanceof Error ? err.message : 'No se pudo conectar con Notion.'
      }));
    }
  };

  const handleDisconnectNotion = async () => {
    if (!window.alphaAPI?.notionDisconnect) return;
    setNotionState((prev) => ({ ...prev, loading: true, error: '', feedback: '' }));
    try {
      await window.alphaAPI.notionDisconnect();
      setNotionTokenInput('');
      setNotionState({
        configured: false,
        enabled: false,
        workspaceName: '',
        botName: '',
        tokenPreview: '',
        accessibleCount: undefined,
        sampleItems: [],
        loading: false,
        feedback: 'Notion Sync desconectado correctamente.',
        error: ''
      });
    } catch (err: unknown) {
      setNotionState((prev) => ({
        ...prev,
        loading: false,
        error: err instanceof Error ? err.message : 'Error al desconectar Notion.'
      }));
    }
  };

  useEffect(() => {
    if (activeTab !== 'marketplace' || !notionState.configured || notionState.sampleItems !== undefined) {
      return;
    }
    let cancelled = false;
    window.alphaAPI?.notionStatus?.({ refresh: true })
      .then((res) => {
        if (cancelled || !res) return;
        setNotionState((prev) => ({
          ...prev,
          configured: Boolean(res.configured),
          enabled: Boolean(res.enabled),
          workspaceName: res.workspaceName || prev.workspaceName,
          botName: res.botName || prev.botName,
          tokenPreview: res.tokenPreview || prev.tokenPreview,
          accessibleCount: res.accessibleCount,
          sampleItems: res.sampleItems || [],
          loading: false,
          error: res.ok ? '' : res.error || 'No se pudo comprobar la conexión.'
        }));
      })
      .catch(() => {});
    return () => {
      cancelled = true;
    };
  }, [activeTab, notionState.configured, notionState.sampleItems]);

  const handleRefreshVscode = async () => {
    if (!window.alphaAPI?.vscodeBridgeStatus) return;
    setVscodeState((prev) => ({ ...prev, loading: true, error: '', feedback: '' }));
    try {
      const res = await window.alphaAPI.vscodeBridgeStatus({
        url: vscodeUrlInput.trim() || undefined,
        token: vscodeTokenInput.trim() || undefined,
        refresh: true
      });
      setVscodeState((prev) => ({
        ...prev,
        configured: Boolean(res.configured),
        enabled: Boolean(res.enabled),
        autoTypecheck:
          typeof res.autoTypecheck === 'boolean' ? res.autoTypecheck : prev.autoTypecheck,
        connected: Boolean(res.connected),
        extensionInstalled: Boolean(res.extensionInstalled),
        extensionPath: res.extensionPath || prev.extensionPath,
        url: res.url || prev.url,
        tokenPreview: res.tokenPreview || prev.tokenPreview,
        workspaceFolders: Array.isArray(res.workspaceFolders) ? res.workspaceFolders : [],
        activeFile: res.activeFile,
        activeLanguage: res.activeLanguage,
        cursorLine: res.cursorLine,
        cursorColumn: res.cursorColumn,
        isDirty: res.isDirty,
        diagnosticsCount: res.diagnosticsCount,
        tools: Array.isArray(res.tools) ? res.tools : [],
        loading: false,
        feedback: res.connected
          ? `Conectado por MCP a VS Code (${res.tools?.length || 0} herramientas activas).`
          : '',
        error: res.connected ? '' : res.error || 'VS Code MCP no detectado.'
      }));
    } catch (err: unknown) {
      setVscodeState((prev) => ({
        ...prev,
        loading: false,
        error: err instanceof Error ? err.message : 'Error al comprobar VS Code MCP.'
      }));
    }
  };

  const handleInstallVscodeExtension = async () => {
    if (!window.alphaAPI?.vscodeBridgeInstallExtension) return;
    setVscodeState((prev) => ({ ...prev, loading: true, error: '', feedback: '' }));
    try {
      const res = await window.alphaAPI.vscodeBridgeInstallExtension();
      setVscodeState((prev) => ({
        ...prev,
        configured: Boolean(res.configured),
        enabled: Boolean(res.enabled),
        connected: Boolean(res.connected),
        extensionInstalled: Boolean(res.extensionInstalled),
        extensionPath: res.extensionPath || prev.extensionPath,
        url: res.url || prev.url,
        workspaceFolders: Array.isArray(res.workspaceFolders) ? res.workspaceFolders : prev.workspaceFolders,
        tools: Array.isArray(res.tools) ? res.tools : prev.tools,
        loading: false,
        feedback: res.installOk
          ? res.installMessage || 'Extensión instalada en VS Code correctamente.'
          : '',
        error: res.installOk ? '' : res.error || 'No se pudo instalar la extensión.'
      }));
    } catch (err: unknown) {
      setVscodeState((prev) => ({
        ...prev,
        loading: false,
        error: err instanceof Error ? err.message : 'Error instalando extensión de VS Code.'
      }));
    }
  };

  const handleConnectVscode = async () => {
    if (!window.alphaAPI?.vscodeBridgeConnect) return;
    setVscodeState((prev) => ({ ...prev, loading: true, error: '', feedback: '' }));
    try {
      const res = await window.alphaAPI.vscodeBridgeConnect({
        url: vscodeUrlInput.trim() || undefined,
        token: vscodeTokenInput.trim() || undefined,
        autoTypecheck: vscodeState.autoTypecheck
      });
      if (vscodeTokenInput.trim()) setVscodeTokenInput('');
      setVscodeState((prev) => ({
        ...prev,
        configured: Boolean(res.configured),
        enabled: Boolean(res.enabled),
        autoTypecheck:
          typeof res.autoTypecheck === 'boolean' ? res.autoTypecheck : prev.autoTypecheck,
        connected: Boolean(res.connected),
        extensionInstalled: Boolean(res.extensionInstalled),
        extensionPath: res.extensionPath || prev.extensionPath,
        url: res.url || prev.url,
        tokenPreview: res.tokenPreview || prev.tokenPreview,
        workspaceFolders: Array.isArray(res.workspaceFolders) ? res.workspaceFolders : [],
        activeFile: res.activeFile,
        activeLanguage: res.activeLanguage,
        cursorLine: res.cursorLine,
        cursorColumn: res.cursorColumn,
        isDirty: res.isDirty,
        diagnosticsCount: res.diagnosticsCount,
        tools: Array.isArray(res.tools) ? res.tools : [],
        loading: false,
        feedback: res.connected
          ? 'VS Code MCP activado: Alpha ya puede leer contexto, errores y proponer ediciones con confirmación.'
          : 'Puente MCP activado en Alpha. Abre VS Code (o recarga su ventana) para completar la conexión.',
        error: res.connected ? '' : res.error || ''
      }));
    } catch (err: unknown) {
      setVscodeState((prev) => ({
        ...prev,
        loading: false,
        error: err instanceof Error ? err.message : 'No se pudo activar VS Code MCP.'
      }));
    }
  };

  const handleDisconnectVscode = async () => {
    if (!window.alphaAPI?.vscodeBridgeDisconnect) return;
    setVscodeState((prev) => ({ ...prev, loading: true, error: '', feedback: '' }));
    try {
      const res = await window.alphaAPI.vscodeBridgeDisconnect({ clearCustom: false });
      setVscodeState((prev) => ({
        ...prev,
        enabled: false,
        connected: Boolean(res.connected),
        loading: false,
        feedback: 'Puente VS Code MCP desconectado en Alpha.',
        error: ''
      }));
    } catch (err: unknown) {
      setVscodeState((prev) => ({
        ...prev,
        loading: false,
        error: err instanceof Error ? err.message : 'Error al desconectar VS Code MCP.'
      }));
    }
  };

  useEffect(() => {
    if (activeTab !== 'marketplace') return;
    window.alphaAPI?.vscodeBridgeStatus?.({ refresh: false })
      .then((res) => {
        if (!res) return;
        setVscodeState((prev) => ({
          ...prev,
          configured: Boolean(res.configured),
          enabled: Boolean(res.enabled),
          autoTypecheck:
            typeof res.autoTypecheck === 'boolean' ? res.autoTypecheck : prev.autoTypecheck,
          connected: Boolean(res.connected),
          extensionInstalled: Boolean(res.extensionInstalled),
          extensionPath: res.extensionPath || prev.extensionPath,
          url: res.url || prev.url,
          tokenPreview: res.tokenPreview || prev.tokenPreview,
          workspaceFolders: Array.isArray(res.workspaceFolders) ? res.workspaceFolders : prev.workspaceFolders,
          activeFile: res.activeFile,
          activeLanguage: res.activeLanguage,
          cursorLine: res.cursorLine,
          cursorColumn: res.cursorColumn,
          isDirty: res.isDirty,
          diagnosticsCount: res.diagnosticsCount,
          tools: Array.isArray(res.tools) ? res.tools : prev.tools
        }));
      })
      .catch(() => {});
  }, [activeTab]);

  const handleRefreshDiscord = async () => {
    if (!window.alphaAPI?.discordStatus) return;
    setDiscordState((prev) => ({ ...prev, loading: true, error: '', feedback: '' }));
    try {
      const res = await window.alphaAPI.discordStatus({ refresh: true, workspaceDir });
      setDiscordState((prev) => ({
        ...prev,
        authorized: Boolean(res.authorized),
        configured: Boolean(res.configured),
        enabled: Boolean(res.enabled),
        botId: res.botId || prev.botId,
        botUsername: res.botUsername || prev.botUsername,
        inviteUrl: res.inviteUrl || prev.inviteUrl,
        tokenPreview: res.tokenPreview || prev.tokenPreview,
        guildsCount: res.guildsCount ?? 0,
        guilds: Array.isArray(res.guilds) ? res.guilds : [],
        gatewayState: res.gateway?.state || prev.gatewayState,
        gatewayIntentsError: Boolean(res.gateway?.intentsError),
        gatewayError: res.gateway?.lastError || '',
        gatewayPingMs: res.gateway?.pingMs ?? prev.gatewayPingMs,
        loading: false,
        feedback: res.ok
          ? `Bot "${res.botUsername || 'Discord Bot'}" activo · ${res.guildsCount ?? (res.guilds?.length || 0)} servidor(es) detectado(s).`
          : '',
        error: res.ok ? '' : res.error || 'No se pudo verificar el bot de Discord.'
      }));
    } catch (err: unknown) {
      setDiscordState((prev) => ({
        ...prev,
        loading: false,
        error: err instanceof Error ? err.message : 'Error comprobando Discord.'
      }));
    }
  };

  const handleToggleDiscordGateway = async () => {
    setDiscordState((prev) => ({ ...prev, loading: true, error: '', feedback: '' }));
    try {
      const isOnlineOrConnecting =
        discordState.gatewayState === 'online' || discordState.gatewayState === 'connecting';
      const res = isOnlineOrConnecting
        ? await window.alphaAPI?.discordGatewayStop?.()
        : await window.alphaAPI?.discordGatewayStart?.();
      if (!res) return;
      const gw = res.gateway;
      setDiscordState((prev) => ({
        ...prev,
        gatewayState: gw?.state || (isOnlineOrConnecting ? 'offline' : 'connecting'),
        gatewayIntentsError: Boolean(gw?.intentsError),
        gatewayError: gw?.lastError || '',
        gatewayPingMs: gw?.pingMs ?? null,
        loading: false,
        feedback: isOnlineOrConnecting
          ? 'Bot de Discord en vivo desconectado.'
          : gw?.state === 'error'
          ? ''
          : 'Bot de Discord conectado en vivo escuchando /alpha-config, chat, moderación y entradas/salidas.',
        error: res.error || (gw?.state === 'error' ? gw.lastError : '')
      }));
    } catch (err: unknown) {
      setDiscordState((prev) => ({
        ...prev,
        loading: false,
        error: err instanceof Error ? err.message : 'Error cambiando estado en vivo del Bot.'
      }));
    }
  };

  const handleConnectDiscord = async () => {
    if (!window.alphaAPI?.discordConnect) return;
    const cleanToken = discordTokenInput.trim();
    if (!cleanToken && !discordState.configured) {
      setDiscordState((prev) => ({ ...prev, error: 'Pega primero tu Bot Token de Discord.' }));
      return;
    }
    setDiscordState((prev) => ({ ...prev, loading: true, error: '', feedback: '' }));
    try {
      const res = await window.alphaAPI.discordConnect(cleanToken);
      if (res.ok) {
        setDiscordTokenInput('');
        setDiscordState({
          authorized: true,
          configured: true,
          enabled: true,
          botId: res.botId || '',
          botUsername: res.botUsername || 'Alpha Discord Bot',
          inviteUrl: res.inviteUrl || '',
          tokenPreview: res.tokenPreview || '',
          guildsCount: res.guildsCount ?? (res.guilds?.length || 0),
          guilds: Array.isArray(res.guilds) ? res.guilds : [],
          gatewayState: res.gateway?.state || 'connecting',
          gatewayIntentsError: Boolean(res.gateway?.intentsError),
          gatewayError: res.gateway?.lastError || '',
          gatewayPingMs: res.gateway?.pingMs ?? null,
          loading: false,
          feedback: `Bot conectado correctamente (${res.botUsername || 'Discord Bot'}). Detectados ${res.guildsCount ?? (res.guilds?.length || 0)} servidor(es).`,
          error: ''
        });
      } else {
        setDiscordState((prev) => ({
          ...prev,
          loading: false,
          error: res.error || 'No se pudo conectar el bot con Discord.'
        }));
      }
    } catch (err: unknown) {
      setDiscordState((prev) => ({
        ...prev,
        loading: false,
        error: err instanceof Error ? err.message : 'Error al conectar Discord.'
      }));
    }
  };

  const handleDisconnectDiscord = async () => {
    if (!window.alphaAPI?.discordDisconnect) return;
    setDiscordState((prev) => ({ ...prev, loading: true, error: '', feedback: '' }));
    try {
      await window.alphaAPI.discordDisconnect();
      setDiscordTokenInput('');
      setDiscordState((prev) => ({
        ...prev,
        configured: false,
        enabled: false,
        botId: '',
        botUsername: '',
        inviteUrl: '',
        tokenPreview: '',
        guildsCount: 0,
        guilds: [],
        gatewayState: 'offline',
        gatewayIntentsError: false,
        gatewayError: '',
        gatewayPingMs: null,
        loading: false,
        feedback: 'Bot de Discord desconectado y token eliminado de la bóveda.',
        error: ''
      }));
    } catch (err: unknown) {
      setDiscordState((prev) => ({
        ...prev,
        loading: false,
        error: err instanceof Error ? err.message : 'Error al desconectar Discord.'
      }));
    }
  };

  useEffect(() => {
    if (
      activeTab !== 'marketplace' ||
      !discordState.configured ||
      !discordState.authorized ||
      discordState.guilds.length > 0
    ) {
      return;
    }
    let cancelled = false;
    window.alphaAPI?.discordStatus?.({ refresh: true, workspaceDir })
      .then((res) => {
        if (cancelled || !res || !res.authorized) return;
        setDiscordState((prev) => ({
          ...prev,
          authorized: true,
          configured: Boolean(res.configured),
          enabled: Boolean(res.enabled),
          botId: res.botId || prev.botId,
          botUsername: res.botUsername || prev.botUsername,
          inviteUrl: res.inviteUrl || prev.inviteUrl,
          tokenPreview: res.tokenPreview || prev.tokenPreview,
          guildsCount: res.guildsCount ?? prev.guildsCount,
          guilds: Array.isArray(res.guilds) ? res.guilds : prev.guilds,
          gatewayState: res.gateway?.state || prev.gatewayState,
          gatewayIntentsError: Boolean(res.gateway?.intentsError),
          gatewayError: res.gateway?.lastError || '',
          gatewayPingMs: res.gateway?.pingMs ?? prev.gatewayPingMs,
          error: res.ok ? '' : res.error || prev.error
        }));
      })
      .catch(() => {});
    return () => {
      cancelled = true;
    };
  }, [activeTab, discordState.configured, discordState.authorized, discordState.guilds.length, workspaceDir]);

  const handleRefreshGoogle = async () => {
    if (!window.alphaAPI?.googleStatus) return;
    setGoogleState((prev) => ({ ...prev, loading: true, error: '' }));
    try {
      const res = await window.alphaAPI.googleStatus({ refresh: true, checkGateway: true });
      setGoogleState((prev) => ({
        ...prev,
        gatewayOAuthReady: Boolean(res.gatewayOAuthReady),
        gatewaySupportsOAuth: Boolean(res.gatewaySupportsOAuth),
        hasGatewayToken: Boolean(res.hasGatewayToken),
        authMode: res.authMode || prev.authMode,
        oauthConfigured: Boolean(res.oauthConfigured),
        clientId: res.clientId || prev.clientId,
        clientSecretConfigured: Boolean(res.clientSecretConfigured),
        clientSecretPreview: res.clientSecretPreview || prev.clientSecretPreview,
        configured: Boolean(res.configured),
        enabled: Boolean(res.enabled),
        userEmail: res.userEmail || prev.userEmail,
        upcomingCount: res.upcomingCount,
        upcomingEvents: res.upcomingEvents || [],
        loading: false,
        feedback: res.ok
          ? `Agenda sincronizada · ${res.upcomingCount ?? 0} evento(s) próximos en los siguientes 7 días.`
          : '',
        error: res.ok ? '' : res.error || 'No se pudo comprobar Google Calendar/Gmail.'
      }));
    } catch (err: unknown) {
      setGoogleState((prev) => ({
        ...prev,
        loading: false,
        error: err instanceof Error ? err.message : 'Error consultando Google.'
      }));
    }
  };

  const handleSaveGoogleOAuthApp = async () => {
    const cleanId = googleClientIdInput.trim();
    if (!cleanId || !window.alphaAPI?.googleSaveOAuthApp) {
      setGoogleState((prev) => ({ ...prev, error: 'Introduce tu Google OAuth Client ID.' }));
      return;
    }
    setGoogleState((prev) => ({ ...prev, loading: true, error: '', feedback: '' }));
    try {
      const res = await window.alphaAPI.googleSaveOAuthApp(cleanId, googleClientSecretInput.trim() || undefined);
      if (res.ok) {
        setGoogleClientSecretInput('');
        setGoogleState((prev) => ({
          ...prev,
          oauthConfigured: true,
          clientId: res.clientId || cleanId,
          clientSecretConfigured: Boolean(res.clientSecretConfigured),
          clientSecretPreview: res.clientSecretPreview || prev.clientSecretPreview,
          loading: false,
          feedback: 'Credenciales OAuth guardadas localmente. Pulsa "Conectar con Google" para iniciar sesión.'
        }));
      } else {
        setGoogleState((prev) => ({ ...prev, loading: false, error: res.error || 'Error guardando OAuth.' }));
      }
    } catch (err: unknown) {
      setGoogleState((prev) => ({ ...prev, loading: false, error: err instanceof Error ? err.message : 'Error guardando credenciales.' }));
    }
  };

  const handleConnectGoogle = async (forceLocalApp = false) => {
    const cleanId = (googleClientIdInput || googleState.clientId || '').trim();
    if (!window.alphaAPI?.googleConnect) return;
    if (forceLocalApp && !cleanId) {
      setGoogleState((prev) => ({ ...prev, error: 'Introduce tu Client ID OAuth en Modo Avanzado.' }));
      return;
    }
    setGoogleState((prev) => ({
      ...prev,
      loading: true,
      error: '',
      feedback: 'Se abrió tu navegador para iniciar sesión en Google y autorizar Calendar + Gmail...'
    }));
    try {
      const res = await window.alphaAPI.googleConnect(
        forceLocalApp
          ? {
              useLocalApp: true,
              clientId: cleanId,
              ...(googleClientSecretInput.trim() ? { clientSecret: googleClientSecretInput.trim() } : {})
            }
          : {
              ...(cleanId ? { clientId: cleanId } : {}),
              ...(googleClientSecretInput.trim() ? { clientSecret: googleClientSecretInput.trim() } : {})
            }
      );
      if (res.ok) {
        setGoogleClientSecretInput('');
        setGoogleState((prev) => ({
          ...prev,
          gatewayOAuthReady: res.gatewayOAuthReady ?? prev.gatewayOAuthReady,
          authMode: res.authMode || prev.authMode,
          oauthConfigured: Boolean(cleanId) || prev.oauthConfigured,
          clientId: cleanId || prev.clientId,
          configured: true,
          enabled: true,
          userEmail: res.userEmail || prev.userEmail,
          upcomingCount: res.upcomingCount ?? 0,
          upcomingEvents: res.upcomingEvents || [],
          loading: false,
          feedback: `Google conectado${res.userEmail ? ` (${res.userEmail})` : ''} · ${res.upcomingCount ?? 0} próximos eventos detectados.`,
          error: ''
        }));
      } else {
        setGoogleState((prev) => ({
          ...prev,
          loading: false,
          feedback: '',
          error: res.error || 'No se pudo completar OAuth con Google.'
        }));
      }
    } catch (err: unknown) {
      setGoogleState((prev) => ({
        ...prev,
        loading: false,
        feedback: '',
        error: err instanceof Error ? err.message : 'Error conectando Google.'
      }));
    }
  };

  const handleDisconnectGoogle = async () => {
    if (!window.alphaAPI?.googleDisconnect) return;
    setGoogleState((prev) => ({ ...prev, loading: true, error: '', feedback: '' }));
    try {
      await window.alphaAPI.googleDisconnect();
      setGoogleState((prev) => ({
        ...prev,
        configured: false,
        enabled: false,
        userEmail: '',
        upcomingCount: undefined,
        upcomingEvents: [],
        loading: false,
        feedback: 'Cuenta de Google desconectada correctamente.',
        error: ''
      }));
    } catch (err: unknown) {
      setGoogleState((prev) => ({
        ...prev,
        loading: false,
        error: err instanceof Error ? err.message : 'Error desconectando Google.'
      }));
    }
  };

  useEffect(() => {
    if (activeTab !== 'marketplace') {
      return;
    }
    if (googleState.configured && googleState.upcomingEvents !== undefined) {
      return;
    }
    let cancelled = false;
    window.alphaAPI?.googleStatus?.({ refresh: googleState.configured, checkGateway: true })
      .then((res) => {
        if (cancelled || !res) return;
        setGoogleState((prev) => ({
          ...prev,
          gatewayOAuthReady: Boolean(res.gatewayOAuthReady),
          gatewaySupportsOAuth: Boolean(res.gatewaySupportsOAuth),
          hasGatewayToken: Boolean(res.hasGatewayToken),
          authMode: res.authMode || prev.authMode,
          oauthConfigured: Boolean(res.oauthConfigured),
          clientId: res.clientId || prev.clientId,
          clientSecretConfigured: Boolean(res.clientSecretConfigured),
          clientSecretPreview: res.clientSecretPreview || prev.clientSecretPreview,
          configured: Boolean(res.configured),
          enabled: Boolean(res.enabled),
          userEmail: res.userEmail || prev.userEmail,
          upcomingCount: res.upcomingCount,
          upcomingEvents: res.configured ? res.upcomingEvents || [] : prev.upcomingEvents,
          loading: false,
          error: res.ok ? '' : res.error || 'No se pudo comprobar Google.'
        }));
      })
      .catch(() => {});
    return () => {
      cancelled = true;
    };
  }, [activeTab, googleState.configured, googleState.upcomingEvents]);

  // Workspace CRUD Handlers
  const handleCreateWorkspace = async () => {
    if (!newWsName.trim() || !window.alphaAPI) return;
    try {
      const created = await window.alphaAPI.workspaceCreate(
        newWsName,
        newWsDesc || 'Sin descripción',
        newWsIcon,
        newWsColor
      );
      setNewWsName('');
      setNewWsDesc('');
      
      // Recargar lista y seleccionar
      const list = await window.alphaAPI.workspaceList();
      setWorkspaces(list);
      await handleSetActiveWorkspace(created.workspaceId);
      addLog(`Workspace: Creado espacio de trabajo "${created.name}"`);
    } catch (e) {
      console.error(e);
      addLog('Error: Falló al crear el espacio de trabajo.');
    }
  };

  const handleSetActiveWorkspace = async (workspaceId: string) => {
    if (!window.alphaAPI) return;
    try {
      await window.alphaAPI.workspaceSetActive(workspaceId);
      const active = await window.alphaAPI.workspaceGetActive();
      setActiveWorkspace(active);
      
      // Recargar lista
      const list = await window.alphaAPI.workspaceList();
      setWorkspaces(list);

      // Cargar archivos del nuevo workspace
      await loadFsDirectory('.');
      await loadGoals();
      await loadPlans();

      // Limpiar y recargar los mensajes del chat con un mensaje de bienvenida contextualizado
      setMessages([
        {
          role: 'assistant',
          content: `¡Entorno de trabajo cambiado con éxito! 📂 Ahora estás en "${active.name}". ¿En qué puedo colaborar en este contexto?`,
          timestamp: new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })
        }
      ]);
      
      addLog(`Workspace: Cambiado al espacio activo "${active.name}"`);
    } catch (e) {
      console.error(e);
      addLog('Error: Falló al cambiar el espacio de trabajo.');
    }
  };

  const handleDeleteWorkspace = async (workspaceId: string) => {
    if (!window.alphaAPI) return;
    try {
      await window.alphaAPI.workspaceDelete(workspaceId);
      const list = await window.alphaAPI.workspaceList();
      setWorkspaces(list);
      const active = await window.alphaAPI.workspaceGetActive();
      setActiveWorkspace(active);
      addLog('Workspace: Espacio de trabajo eliminado.');
    } catch (e) {
      console.error(e);
      addLog('Error: Falló al eliminar el espacio de trabajo.');
    }
  };

  const handleDuplicateWorkspace = async (workspaceId: string) => {
    if (!window.alphaAPI) return;
    try {
      const src = workspaces.find(w => w.workspaceId === workspaceId);
      if (!src) return;
      await window.alphaAPI.workspaceDuplicate(workspaceId, `${src.name} (Copia)`);
      const list = await window.alphaAPI.workspaceList();
      setWorkspaces(list);
      addLog('Workspace: Espacio de trabajo duplicado.');
    } catch (e) {
      console.error(e);
      addLog('Error: Falló al duplicar el espacio de trabajo.');
    }
  };

  // Filesystem OS Handlers
  const loadFsDirectory = async (dirPath: string) => {
    if (window.alphaAPI) {
      try {
        const files = await window.alphaAPI.fsListDirectory(dirPath);
        setFsFiles(files);
        setCurrentFsDir(dirPath);
      } catch (e) {
        console.error(e);
      }
    }
  };

  const handleFsFileSelect = async (filePath: string) => {
    if (window.alphaAPI) {
      if (isOfficePreviewSupportedPath(filePath)) {
        void loadOfficePreview(filePath, undefined, true);
      }
      setDocLoading(true);
      setSelectedFsFile(filePath);
      try {
        const content = await window.alphaAPI.fsReadFile(filePath);
        setSelectedDocContent(content);
        setSelectedDoc(filePath);
      } catch (e: any) {
        setSelectedDocContent(`[Error al leer archivo]: ${e.message}`);
      } finally {
        setDocLoading(false);
      }
    }
  };

  const handleFsDelete = async (filePath: string) => {
    if (window.alphaAPI && confirm('¿Estás seguro de eliminar este archivo?')) {
      try {
        await window.alphaAPI.fsDelete(filePath);
        addLog(`Filesystem: Archivo "${filePath}" eliminado.`);
        await loadFsDirectory(currentFsDir);
      } catch (e: any) {
        addLog(`Error: Falló al eliminar archivo. ${e.message}`);
      }
    }
  };

  const handleFsSearch = async (query: string) => {
    setFsSearchQuery(query);
    if (window.alphaAPI) {
      try {
        if (!query) {
          await loadFsDirectory(currentFsDir);
          return;
        }
        const matches = await window.alphaAPI.fsSearchFiles(query);
        setFsFiles(matches);
      } catch (e) {
        console.error(e);
      }
    }
  };

  // Goal Engine Handlers
  const loadGoals = async () => {
    if (window.alphaAPI) {
      try {
        const list = await window.alphaAPI.goalList();
        setGoals(list);
      } catch (e) {
        console.error(e);
      }
    }
  };

  const handleCreateGoal = async () => {
    if (!newGoalTitle.trim() || !window.alphaAPI) return;
    try {
      await window.alphaAPI.goalCreate(
        newGoalTitle,
        newGoalDesc || 'Sin descripción',
        'alberto_genesis_id',
        newGoalPriority,
        undefined, // deadline
        [], // tags
        newGoalDependencies,
        newGoalParentId || undefined
      );
      setNewGoalTitle('');
      setNewGoalDesc('');
      setNewGoalParentId('');
      setNewGoalDependencies([]);
      await loadGoals();
      addLog(`GoalEngine: Objetivo "${newGoalTitle}" creado.`);
    } catch (e) {
      console.error(e);
      addLog('Error: Falló al crear el objetivo.');
    }
  };

  const handleUpdateGoalStatus = async (goalId: string, status: string) => {
    if (window.alphaAPI) {
      try {
        await window.alphaAPI.goalUpdate(goalId, { status });
        await loadGoals();
        addLog(`GoalEngine: Objetivo cambiado a estado "${status}".`);
      } catch (e) {
        console.error(e);
      }
    }
  };

  const handleUpdateGoalProgress = async (goalId: string, progress: number) => {
    if (window.alphaAPI) {
      try {
        await window.alphaAPI.goalUpdate(goalId, { progress });
        await loadGoals();
      } catch (e) {
        console.error(e);
      }
    }
  };

  const handleDeleteGoal = async (goalId: string) => {
    if (window.alphaAPI && confirm('¿Estás seguro de eliminar este objetivo?')) {
      try {
        await window.alphaAPI.goalDelete(goalId);
        await loadGoals();
        addLog('GoalEngine: Objetivo eliminado.');
      } catch (e) {
        console.error(e);
      }
    }
  };

  // Planner OS Handlers
  const loadPlans = async () => {
    if (window.alphaAPI) {
      try {
        const list = await window.alphaAPI.planList();
        setPlans(list);
      } catch (e) {
        console.error(e);
      }
    }
  };

  const handleCreatePlan = async () => {
    if (!newPlanGoalId || !window.alphaAPI) return;
    const goal = goals.find(g => g.goalId === newPlanGoalId);
    if (!goal) return;

    try {
      await window.alphaAPI.planCreate(
        newPlanGoalId,
        `Plan: ${goal.title}`,
        `Resolución estructurada paso a paso para el objetivo: "${goal.description}"`,
        goal.priority
      );
      setNewPlanGoalId('');
      await loadPlans();
      addLog(`PlannerOS: Plan generado para el objetivo "${goal.title}".`);
    } catch (e) {
      console.error(e);
      addLog('Error: Falló al crear el plan.');
    }
  };

  const handleUpdateStepStatus = async (planId: string, stepId: string, status: string) => {
    if (window.alphaAPI) {
      try {
        await window.alphaAPI.planStepUpdate(planId, stepId, status);
        await loadPlans();
        await loadGoals();
        addLog(`PlannerOS: Paso modificado a "${status}".`);
      } catch (e) {
        console.error(e);
      }
    }
  };

  const handleUpdatePlanStatus = async (planId: string, status: string) => {
    if (window.alphaAPI) {
      try {
        await window.alphaAPI.planUpdate(planId, { status });
        await loadPlans();
        addLog(`PlannerOS: Plan modificado a estado "${status}".`);
      } catch (e) {
        console.error(e);
      }
    }
  };

  const handleDeletePlan = async (planId: string) => {
    if (window.alphaAPI && confirm('¿Estás seguro de eliminar este plan de ejecución?')) {
      try {
        await window.alphaAPI.planDelete(planId);
        await loadPlans();
        addLog('PlannerOS: Plan de ejecución eliminado.');
      } catch (e) {
        console.error(e);
      }
    }
  };

  // Copiar contenido de texto
  const copyToClipboard = (text: string, id: string) => {
    void copyTextSafely(text).then((ok) => {
      if (ok) {
        setCopiedId(id);
        setTimeout(() => setCopiedId(null), 2000);
      }
    });
  };

  // Generar trazados de gráficos sparklines
  const getSparklinePath = (data: number[], width: number, height: number) => {
    if (data.length === 0) return '';
    const min = Math.min(...data);
    const max = Math.max(...data);
    const range = max - min || 1;
    const xStep = width / (data.length - 1);
    
    return data.map((val, idx) => {
      const x = idx * xStep;
      const y = height - ((val - min) / range) * (height - 4) - 2;
      return `${idx === 0 ? 'M' : 'L'} ${x.toFixed(1)} ${y.toFixed(1)}`;
    }).join(' ');
  };

  // Determinar los estilos del orbe cognitivo
  const getOrbStyle = () => {
    switch (alphaState) {
      case 'thinking':
        return {
          bg: 'from-emerald-500/25 via-purple-500/20 to-cyan-500/10 border-emerald-500/40 shadow-[0_0_45px_rgba(16,185,129,0.4)]',
          pulse: 'animate-pulse scale-105 duration-500',
          textColor: 'from-emerald-400 to-purple-500',
          label: 'PENSANDO'
        };
      case 'learning':
        return {
          bg: 'from-amber-400/25 via-purple-600/20 to-pink-500/10 border-amber-400/50 shadow-[0_0_45px_rgba(245,158,11,0.4)]',
          pulse: 'animate-pulse scale-105 duration-500',
          textColor: 'from-amber-400 to-purple-400',
          label: 'APRENDIENDO'
        };
      case 'updating':
        return {
          bg: 'from-cyan-400/25 via-blue-600/20 to-purple-500/10 border-cyan-400/50 shadow-[0_0_45px_rgba(34,211,238,0.4)]',
          pulse: 'animate-pulse duration-500',
          textColor: 'from-cyan-400 to-blue-500',
          label: 'ACTUALIZANDO'
        };
      case 'listening':
        return {
          bg: 'from-blue-500/25 via-indigo-600/20 to-cyan-500/10 border-blue-400/50 shadow-[0_0_50px_rgba(59,130,246,0.5)]',
          pulse: 'animate-bounce duration-700',
          textColor: 'from-blue-400 to-indigo-500',
          label: 'ESCUCHANDO'
        };
      case 'speaking':
        return {
          bg: 'from-pink-500/25 via-purple-600/20 to-rose-500/10 border-pink-400/50 shadow-[0_0_50px_rgba(236,72,153,0.5)]',
          pulse: 'animate-pulse duration-300',
          textColor: 'from-pink-400 to-purple-500',
          label: 'HABLANDO'
        };
      case 'error':
      case 'security':
        return {
          bg: 'from-red-600/30 via-rose-700/20 to-red-950/30 border-red-500/50 shadow-[0_0_50px_rgba(239,68,68,0.5)]',
          pulse: 'animate-ping duration-1000',
          textColor: 'from-red-400 to-rose-600',
          label: alphaState === 'security' ? 'SEGURIDAD' : 'ERROR'
        };
      case 'inactive':
        return {
          bg: 'from-zinc-800/10 via-zinc-900/10 to-zinc-950/10 border-zinc-700/20 shadow-none opacity-40',
          pulse: 'scale-95',
          textColor: 'from-zinc-500 to-zinc-600',
          label: 'INACTIVO'
        };
      case 'normal':
      default:
        return {
          bg: 'from-blue-600/10 via-purple-600/20 to-pink-500/10 border-purple-500/30 shadow-[0_0_40px_rgba(139,92,246,0.3)]',
          pulse: 'animate-orb',
          textColor: 'from-blue-400 to-purple-500',
          label: 'A'
        };
    }
  };

  if (authGateChecked && authGateStatus && !authGateStatus.isAuthenticated) {
    return (
      <AuthGateScreen
        authStatus={authGateStatus}
        onAuthenticated={(account) => {
          setAuthGateStatus((prev: any) => ({ ...(prev || {}), initialized: true, isAuthenticated: true, account }));
          if (account?.username) setUsername(account.username);
          window.alphaAPI?.getConfig?.().then((freshCfg) => {
            if (freshCfg) {
              setCloudGatewayToken('');
              setCloudGatewayTokenConfigured(Boolean(freshCfg.cloudGatewayTokenConfigured));
              setCloudGatewayTokenPreview(freshCfg.cloudGatewayTokenPreview || '');
              setApiKey('');
              setApiKeyConfigured(Boolean(freshCfg.apiKeyConfigured));
              setApiKeyPreview(freshCfg.apiKeyPreview || '');
              if (freshCfg.vaultStatus) setVaultStatus(freshCfg.vaultStatus);
            }
            if (freshCfg?.aiProvider) setAiProvider(freshCfg.aiProvider);
          }).catch(() => {});
        }}
      />
    );
  }

  if (isOnboarding) {
    return (
      <div className="flex w-full h-screen bg-[#05050a] text-[#f5f5f0] font-sans antialiased justify-center items-center relative overflow-hidden">
        {/* Luces y grid */}
        <div className="absolute inset-0 bg-[linear-gradient(to_right,rgba(255,255,255,0.01)_1px,transparent_1px),linear-gradient(to_bottom,rgba(255,255,255,0.01)_1px,transparent_1px)] bg-[size:40px_40px] pointer-events-none" />
        <div className="absolute top-[20%] left-[25%] w-[400px] h-[400px] bg-blue-700/10 rounded-full blur-[100px] pointer-events-none" />
        <div className="absolute bottom-[20%] right-[25%] w-[400px] h-[400px] bg-purple-700/10 rounded-full blur-[100px] pointer-events-none" />

        <div className="w-[540px] max-w-[94vw] max-h-[92vh] overflow-y-auto bg-[#090911]/88 backdrop-blur-xl border border-white/10 rounded-2xl p-7 shadow-2xl relative z-10">
          <div className="flex flex-col items-center mb-6 text-center">
            <AlphaLogo
              sizeClass="w-20 h-20"
              className="mb-3.5 shadow-[0_0_26px_rgba(96,165,250,0.3)] ring-1 ring-purple-500/35"
            />
            <h1 className="text-lg font-bold uppercase tracking-[0.22em] text-white">Bienvenido a Alpha</h1>
            <p className="text-xs text-gray-400 tracking-wide mt-1">
              Ajusta lo básico en unos segundos para empezar a trabajar juntos
            </p>
          </div>

          <div className="space-y-4">
            {/* Nombre del usuario */}
            <div>
              <label className="block text-[11px] font-medium text-gray-300 mb-1.5">
                ¿Cómo quieres que te llame Alpha?
              </label>
              <input
                type="text"
                value={username}
                onChange={(e) => {
                  setUsername(e.target.value);
                  if (onboardingError) setOnboardingError('');
                }}
                className="w-full bg-white/5 border border-white/10 rounded-lg px-3.5 py-2.5 text-sm text-white focus:outline-none focus:border-purple-500/60 transition-colors"
                placeholder="Tu nombre o apodo (ej. Alberto)"
              />
              {authGateStatus?.account?.username && (
                <p className="text-[10px] text-gray-400 mt-1">
                  Detectado de tu cuenta activa (<span className="text-purple-300">{authGateStatus.account.username}</span>) · Puedes cambiarlo si prefieres otro nombre.
                </p>
              )}
            </div>

            {/* Idioma */}
            <div>
              <label className="block text-[11px] font-medium text-gray-300 mb-1.5">Idioma principal</label>
              <AlphaSelect
                value={language}
                onChange={(val) => setLanguage(val)}
                options={[
                  { value: 'es', label: 'Español (Castellano)' },
                  { value: 'en', label: 'English (US)' }
                ]}
              />
            </div>

            {/* Carpeta principal de trabajo */}
            <div>
              <label className="block text-[11px] font-medium text-gray-300 mb-1.5">
                Tu carpeta de trabajo principal
              </label>
              <div className="flex gap-2">
                <input
                  type="text"
                  value={workspaceDir}
                  onChange={(e) => setWorkspaceDir(e.target.value)}
                  className="flex-1 bg-white/5 border border-white/10 rounded-lg px-3.5 py-2 text-xs text-white focus:outline-none focus:border-purple-500/60 transition-colors font-mono"
                  placeholder="Carpeta donde Alpha leerá y guardará tus archivos"
                />
                <button
                  type="button"
                  onClick={async () => {
                    const picked = await window.alphaAPI?.selectDirectory?.({
                      defaultPath: workspaceDir,
                      title: 'Elige tu carpeta de trabajo para Alpha'
                    });
                    if (picked) setWorkspaceDir(picked);
                  }}
                  className="px-3.5 py-2 rounded-lg bg-white/10 hover:bg-white/15 border border-white/15 text-xs font-medium text-white flex items-center gap-1.5 transition-colors whitespace-nowrap"
                >
                  <FolderOpen className="w-3.5 h-3.5 text-blue-400" />
                  Elegir carpeta...
                </button>
              </div>
              <p className="text-[10px] text-gray-500 mt-1">
                Es el espacio donde Alpha podrá abrir o guardar documentos (Word, Excel, PDF y archivos).
              </p>
            </div>

            {/* Estado simple de conexión IA */}
            {aiProvider === 'alpha-cloud' && (cloudGatewayTokenConfigured || (cloudGatewayToken.trim() && !cloudGatewayToken.includes('••••'))) ? (
              <div className="flex items-center justify-between gap-3 px-3.5 py-2.5 rounded-xl bg-emerald-500/10 border border-emerald-500/25">
                <div className="flex items-center gap-2.5">
                  <CheckCircle className="w-4 h-4 text-emerald-400 flex-shrink-0" />
                  <div>
                    <p className="text-xs font-semibold text-emerald-200">Conexión Alpha Cloud lista</p>
                    <p className="text-[10px] text-emerald-300/75">
                      Token vinculado{cloudGatewayTokenPreview ? ` (${cloudGatewayTokenPreview})` : ''}. No necesitas configurar claves extra.
                    </p>
                  </div>
                </div>
              </div>
            ) : aiProvider === 'alpha-cloud' ? (
              <div className="p-3 rounded-xl bg-white/[0.03] border border-white/10 space-y-2">
                <label className="block text-[11px] font-medium text-gray-300">
                  Clave o token de acceso Alpha
                </label>
                <div className="flex gap-2">
                  <input
                    type="password"
                    value={cloudGatewayToken}
                    onChange={(e) => setCloudGatewayToken(e.target.value)}
                    className="flex-1 bg-white/5 border border-white/10 rounded-lg px-3 py-2 text-xs text-white focus:outline-none focus:border-purple-500/50 transition-colors font-mono"
                    placeholder="Pega aquí tu token ALPHA-..."
                  />
                  <button
                    type="button"
                    disabled={isTestingCloudGateway}
                    onClick={() => handleTestCloudGateway(false)}
                    className="px-3 py-2 rounded-lg bg-purple-600/25 hover:bg-purple-600/40 border border-purple-500/40 text-xs font-medium text-purple-200 disabled:opacity-50"
                  >
                    {isTestingCloudGateway ? 'Probando...' : 'Probar'}
                  </button>
                </div>
                {cloudGatewayStatus && (
                  <p className="text-[10px] font-mono text-gray-300">{cloudGatewayStatus}</p>
                )}
              </div>
            ) : null}

            {/* Desplegable discreto para usuarios técnicos / desarrolladores */}
            <div className="pt-1">
              <button
                type="button"
                onClick={() => setShowOnboardingAdvanced((prev) => !prev)}
                className="text-[11px] text-gray-400 hover:text-gray-200 flex items-center gap-1.5 transition-colors"
              >
                <Settings className="w-3.5 h-3.5 text-purple-400" />
                {showOnboardingAdvanced
                  ? 'Ocultar configuración avanzada (IA local / API Key propia)'
                  : 'Configuración avanzada (IA local con Ollama, otra API Key o servidor)'}
              </button>

              {showOnboardingAdvanced && (
                <div className="mt-3 p-3.5 rounded-xl bg-black/35 border border-white/10 space-y-3">
                  <div>
                    <label className="block text-[10px] font-mono tracking-wider uppercase text-gray-400 mb-1">Modo de IA</label>
                    <div className="grid grid-cols-2 gap-2 mt-1">
                      <button
                        type="button"
                        onClick={() => { setOperatingMode('cloud'); if (aiProvider === 'local') setAiProvider('alpha-cloud'); }}
                        className={`flex items-center justify-center gap-2 p-2 rounded-lg border text-xs font-medium transition-colors ${operatingMode === 'cloud' ? 'bg-purple-600/20 border-purple-500 text-purple-200' : 'bg-white/5 border-white/10 text-gray-400 hover:bg-white/10'}`}
                      >
                        <Globe className="w-3.5 h-3.5" />
                        Cloud (Alpha / Remoto)
                      </button>
                      <button
                        type="button"
                        onClick={() => { setOperatingMode('local'); setAiProvider('local'); }}
                        className={`flex items-center justify-center gap-2 p-2 rounded-lg border text-xs font-medium transition-colors ${operatingMode === 'local' ? 'bg-purple-600/20 border-purple-500 text-purple-200' : 'bg-white/5 border-white/10 text-gray-400 hover:bg-white/10'}`}
                      >
                        <Lock className="w-3.5 h-3.5" />
                        Local (Ollama / offline)
                      </button>
                    </div>
                  </div>

                  {operatingMode === 'cloud' ? (
                    <>
                      <div>
                        <label className="block text-[10px] font-mono tracking-wider uppercase text-gray-400 mb-1">Proveedor</label>
                        <AlphaSelect
                          value={aiProvider}
                          onChange={(val) => setAiProvider(val)}
                          options={[
                            { value: 'alpha-cloud', label: 'Alpha Cloud Gateway (Recomendado)' },
                            { value: 'gemini', label: 'Google Gemini (API Key propia)' },
                            { value: 'groq', label: 'Groq (Ultrarrápido · API Key propia)' },
                            { value: 'openrouter', label: 'OpenRouter (Multi-modelo · API Key propia)' },
                            { value: 'openai', label: 'OpenAI (GPT Models)' },
                            { value: 'claude', label: 'Anthropic Claude' }
                          ]}
                        />
                      </div>

                      {aiProvider === 'alpha-cloud' ? (
                        <div className="space-y-2.5">
                          <div>
                            <label className="block text-[10px] font-mono tracking-wider uppercase text-gray-400 mb-1">URL del Servidor Alpha Cloud</label>
                            <input
                              type="text"
                              value={cloudGatewayUrl}
                              onChange={(e) => setCloudGatewayUrl(e.target.value)}
                              className="w-full bg-white/5 border border-white/10 rounded-lg px-3 py-2 text-xs text-white focus:outline-none focus:border-purple-500/50 transition-colors font-mono"
                              placeholder="https://alpha-cloud-gateway.tu-subdominio.workers.dev"
                            />
                          </div>
                          <div>
                            <label className="block text-[10px] font-mono tracking-wider uppercase text-gray-400 mb-1">Token de Acceso</label>
                            <div className="flex gap-2">
                              <input
                                type="password"
                                value={cloudGatewayToken}
                                onChange={(e) => setCloudGatewayToken(e.target.value)}
                                className="flex-1 bg-white/5 border border-white/10 rounded-lg px-3 py-2 text-xs text-white focus:outline-none focus:border-purple-500/50 transition-colors font-mono"
                                placeholder={
                                  cloudGatewayTokenConfigured
                                    ? `Configurado (${cloudGatewayTokenPreview || '••••'}) — vacío para mantener`
                                    : 'ALPHA-...'
                                }
                              />
                              <button
                                type="button"
                                disabled={isTestingCloudGateway}
                                onClick={() => handleTestCloudGateway(false)}
                                className="px-3 py-2 rounded-lg bg-purple-600/25 hover:bg-purple-600/40 border border-purple-500/40 text-[10px] font-mono font-bold uppercase text-purple-200 disabled:opacity-50"
                              >
                                {isTestingCloudGateway ? 'Probando...' : 'Probar'}
                              </button>
                            </div>
                            {cloudGatewayStatus && (
                              <p className="text-[10px] font-mono text-gray-300 mt-1">{cloudGatewayStatus}</p>
                            )}
                          </div>
                        </div>
                      ) : (
                        <div>
                          <label className="block text-[10px] font-mono tracking-wider uppercase text-gray-400 mb-1">API Key propia</label>
                          <input
                            type="password"
                            value={apiKey}
                            onChange={(e) => setApiKey(e.target.value)}
                            className="w-full bg-white/5 border border-white/10 rounded-lg px-3 py-2 text-xs text-white focus:outline-none focus:border-purple-500/50 transition-colors font-mono"
                            placeholder={
                              apiKeyConfigured
                                ? `Configurada (${apiKeyPreview || '••••'}) — deja vacío para mantenerla`
                                : 'Introduzca su API Key secreta'
                            }
                          />
                        </div>
                      )}
                    </>
                  ) : (
                    <>
                      <div>
                        <label className="block text-[10px] font-mono tracking-wider uppercase text-gray-400 mb-1">Endpoint Local</label>
                        <input
                          type="text"
                          value={localAiEndpoint}
                          onChange={(e) => setLocalAiEndpoint(e.target.value)}
                          className="w-full bg-white/5 border border-white/10 rounded-lg px-3 py-2 text-xs text-white focus:outline-none focus:border-purple-500/50 transition-colors font-mono"
                        />
                      </div>
                      <div>
                        <label className="block text-[10px] font-mono tracking-wider uppercase text-gray-400 mb-1">Nombre del Modelo</label>
                        <input
                          type="text"
                          value={localModelName}
                          onChange={(e) => setLocalModelName(e.target.value)}
                          className="w-full bg-white/5 border border-white/10 rounded-lg px-3 py-2 text-xs text-white focus:outline-none focus:border-purple-500/50 transition-colors"
                          placeholder="ej. llama3 o mistral"
                        />
                      </div>
                    </>
                  )}
                </div>
              )}
            </div>

            {onboardingError && (
              <p className="text-xs text-amber-300 bg-amber-500/10 border border-amber-500/30 rounded-lg px-3 py-2">
                {onboardingError}
              </p>
            )}
          </div>

          <button
            onClick={handleFinishOnboarding}
            className="w-full mt-6 bg-gradient-to-r from-blue-600 to-purple-600 hover:from-blue-500 hover:to-purple-500 active:scale-[0.98] text-white py-2.5 rounded-lg text-xs font-semibold tracking-widest uppercase transition-all flex items-center justify-center gap-2 shadow-lg shadow-purple-500/10"
          >
            Empezar a usar Alpha
            <ArrowRight className="w-4 h-4" />
          </button>
        </div>
      </div>
    );
  }

  const uiPlan = resolveUiPlanSummary({
    cloudPlanStatus,
    authGateStatus,
    creatorAuthority,
    cloudAdminVerified,
    aiProvider
  });

  const isDiscordOwnerView = Boolean(
    uiPlan.isOwnerCore || (!creatorAuthority?.isPackaged && creatorAuthority?.isCreator)
  );

  return (
    <div id="alpha-desktop-root" className="flex w-full h-screen bg-[#05050a] text-[#f5f5f0] font-sans antialiased overflow-hidden relative">
      {/* Dynamic Background Grid and Glows */}
      <div className="absolute inset-0 bg-[linear-gradient(to_right,rgba(255,255,255,0.01)_1px,transparent_1px),linear-gradient(to_bottom,rgba(255,255,255,0.01)_1px,transparent_1px)] bg-[size:32px_32px] pointer-events-none" />
      <div className="absolute -top-[300px] -left-[200px] w-[600px] h-[600px] bg-purple-700/10 rounded-full blur-[120px] pointer-events-none" />
      <div className="absolute -bottom-[300px] -right-[200px] w-[600px] h-[600px] bg-blue-700/10 rounded-full blur-[120px] pointer-events-none" />

      {/* 1. LEFT SIDEBAR */}
      <aside className="w-[240px] flex-shrink-0 bg-[#06060c]/85 backdrop-blur-md border-r border-white/5 flex flex-col z-10">
        {/* Logo Section */}
        <div className="p-6 flex flex-col items-center border-b border-white/5">
          <div className="relative flex items-center justify-center">
            <AlphaLogo
              sizeClass="w-[72px] h-[72px]"
              className="shadow-[0_0_24px_rgba(168,85,247,0.3)] ring-1 ring-purple-500/35"
            />
            <div className="absolute inset-0 rounded-full bg-gradient-to-r from-blue-500/15 to-purple-500/15 blur-md -z-10" />
          </div>
          <h2 className="text-sm font-bold tracking-[0.25em] uppercase text-white mt-4 font-mono">Alpha</h2>
          <span className="text-[8px] font-medium tracking-[0.3em] uppercase text-gray-500 mt-1">Desktop OS</span>
        </div>

        {/* Sidebar Navigation */}
        <nav className="flex-1 px-4 py-6 space-y-1.5 overflow-y-auto">
          {(
            [
              { id: 'chat', label: 'Chat Principal', icon: MessageSquare },
              { id: 'workspaces', label: 'Workspaces', icon: FolderOpen },
              { id: 'objectives', label: 'Objetivos', icon: Calendar },
              { id: 'planner', label: 'Planificador', icon: Layers },
              { id: 'agents', label: 'Agentes', icon: Brain },
              { id: 'marketplace', label: 'Marketplace', icon: Globe },
              { id: 'privacy', label: 'Privacidad', icon: Lock },
              { id: 'settings', label: 'Configuración', icon: Settings },
            ] as const
          ).map((item) => {
            const Icon = item.icon;
            const isActive = activeTab === item.id;
            return (
              <button
                key={item.id}
                onClick={() => {
                  setActiveTab(item.id);
                }}
                className={`w-full flex items-center gap-3.5 px-4 py-3 rounded-xl text-xs font-medium tracking-wide transition-all duration-300 ${
                  isActive
                    ? 'bg-gradient-to-r from-blue-600/15 to-purple-600/15 border border-purple-500/20 text-white shadow-[inset_0_1px_1px_rgba(255,255,255,0.05),0_0_8px_rgba(139,92,246,0.1)]'
                    : 'text-gray-400 hover:text-gray-100 hover:bg-white/5 border border-transparent'
                }`}
              >
                <Icon className={`w-4.5 h-4.5 ${isActive ? 'text-purple-400' : 'text-gray-50'}`} />
                <span className="flex-1 text-left">{item.label}</span>
                {item.id === 'marketplace' && (() => {
                  const activeConnectorsCount =
                    (notionState.configured && notionState.enabled ? 1 : 0) +
                    (googleState.configured && googleState.enabled ? 1 : 0) +
                    (isDiscordOwnerView && discordState.configured && discordState.enabled ? 1 : 0);
                  return (
                    <span
                      className={`text-[8px] font-mono uppercase tracking-wider px-1.5 py-0.5 rounded border ${
                        activeConnectorsCount > 0
                          ? 'bg-emerald-500/10 border-emerald-500/25 text-emerald-300'
                          : 'bg-purple-500/10 border-purple-500/25 text-purple-300'
                      }`}
                    >
                      {activeConnectorsCount > 0 ? `${activeConnectorsCount} ON` : 'Conectores'}
                    </span>
                  );
                })()}
              </button>
            );
          })}
        </nav>

        {/* User profile & Background status */}
        <div className="p-4 border-t border-white/5 space-y-3">
          <div className="p-2.5 rounded-xl bg-white/[0.02] border border-white/5 space-y-2">
            <div className="flex items-center gap-3">
              <button
                type="button"
                onClick={() => void handlePickProfileAvatar()}
                title="Pulsa para elegir o cambiar tu foto de perfil"
                className="relative w-10 h-10 rounded-full bg-gradient-to-tr from-purple-600 to-blue-500 flex items-center justify-center border border-purple-400/40 text-xs font-bold text-white shadow-[0_0_8px_rgba(168,85,247,0.3)] shrink-0 overflow-hidden group cursor-pointer"
              >
                {profileAvatarDataUrl ? (
                  <img src={profileAvatarDataUrl} alt={username || 'Avatar'} className="w-full h-full object-cover" />
                ) : (
                  <span>{(username || 'AL').substring(0, 2).toUpperCase()}</span>
                )}
                <span className="absolute inset-0 bg-black/55 opacity-0 group-hover:opacity-100 transition-opacity flex items-center justify-center">
                  <Edit2 className="w-3.5 h-3.5 text-white" />
                </span>
              </button>
              <div className="flex-1 min-w-0">
                <p className="text-xs font-bold text-white truncate font-mono">{username || 'Usuario'}</p>
                <p className={`text-[9px] font-semibold uppercase tracking-widest mt-0.5 ${uiPlan.isOwnerCore ? 'text-amber-300' : 'text-purple-400'}`}>
                  {uiPlan.roleLabel}
                </p>
              </div>
            </div>

            {/* Tu plan directamente debajo de tu nombre de usuario */}
            <button
              type="button"
              onClick={() => {
                setHelpInitialTopic(uiPlan.topicId);
                setShowHelpModal(true);
              }}
              title="Pulsa para ver qué incluye tu plan y sus límites"
              className={`w-full px-2.5 py-1.5 rounded-lg border text-left transition-all flex items-center justify-between gap-2 ${
                uiPlan.isOwnerCore
                  ? 'bg-amber-500/10 border-amber-400/35 text-amber-200 hover:bg-amber-500/20'
                  : 'bg-purple-500/10 border-purple-500/25 text-purple-200 hover:bg-purple-500/20'
              }`}
            >
              <div className="min-w-0">
                <div className="text-[10px] font-bold flex items-center gap-1.5 truncate">
                  {uiPlan.isOwnerCore ? <Crown className="w-3 h-3 text-amber-300 shrink-0" /> : <Layers className="w-3 h-3 text-purple-300 shrink-0" />}
                  <span className="truncate">Plan: {uiPlan.planName}</span>
                </div>
                <div className="text-[9px] opacity-80 truncate mt-0.5">{uiPlan.quotaLine}</div>
              </div>
              <HelpCircle className="w-3 h-3 opacity-70 shrink-0" />
            </button>
          </div>

          <div className="p-3 rounded-xl bg-gradient-to-b from-[#080812] to-[#040408] border border-white/5">
            <div className="flex items-center gap-2 mb-2">
              <span className="w-1.5 h-1.5 rounded-full bg-emerald-500 animate-ping" />
              <span className="text-[9px] font-semibold tracking-wider text-emerald-400 uppercase">Alpha Activo</span>
            </div>
            <div className="flex justify-between items-center gap-2">
              <span className="text-[8px] text-gray-500 font-medium">En segundo plano</span>
              <div className="flex items-end gap-[2px] h-4">
                {[5, 12, 8, 14, 6, 11, 4, 13, 7, 10].map((h, i) => (
                  <span
                    key={i}
                    className="w-[2px] bg-gradient-to-t from-blue-500 to-purple-500 rounded-full"
                    style={{
                      height: `${h}px`,
                      animation: `soundWave 1.2s infinite ease-in-out`,
                      animationDelay: `${i * 0.1}s`
                    }}
                  />
                ))}
              </div>
            </div>
          </div>

          {isDeveloperMode && (
            <div className="p-3 rounded-xl bg-purple-950/20 border border-purple-500/15 space-y-2">
              <div className="flex justify-between items-center">
                <span className="text-[9px] font-bold text-purple-400 font-mono uppercase tracking-wider flex items-center gap-1">
                  <Brain className="w-3 h-3 animate-pulse" />
                  Diagnóstico IA
                </span>
                <span className="text-[8px] px-1.5 py-0.5 rounded bg-purple-500/10 text-purple-300 font-mono uppercase">DEV</span>
              </div>
              <div className="space-y-1 text-[9px] font-mono text-gray-400">
                <div className="flex justify-between">
                  <span>Modelo:</span>
                  <span className="text-white truncate max-w-[100px]">{stats.model || 'Gemini'}</span>
                </div>
                <div className="flex justify-between">
                  <span>Proveedor:</span>
                  <span className="text-white capitalize">{stats.activeProvider || 'google'}</span>
                </div>
                <div className="flex justify-between">
                  <span>Failovers:</span>
                  <span className={failoversCount > 0 ? 'text-amber-400 font-bold' : 'text-gray-500'}>
                    {failoversCount}
                  </span>
                </div>
              </div>
              <button
                onClick={async () => {
                  if (window.alphaAPI) {
                    try {
                      const data = await window.alphaAPI.modelHealthList();
                      setModelHealths(data);
                      setShowHealthModal(true);
                    } catch (e) {
                      console.error(e);
                    }
                  }
                }}
                className="w-full py-1 bg-purple-500/10 hover:bg-purple-500/20 border border-purple-500/20 text-purple-300 rounded text-[8px] font-mono uppercase transition-all"
              >
                Ver Salud del Pool
              </button>
            </div>
          )}
        </div>
      </aside>

      {/* Modal de Salud de Modelos (Provider Health Manager) */}
      {showHealthModal && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 backdrop-blur-sm p-4 animate-fadeIn">
          <div className="w-full max-w-2xl bg-[#0b0c16] border border-white/10 rounded-2xl p-6 shadow-2xl flex flex-col max-h-[90vh]">
            <div className="flex justify-between items-center border-b border-white/5 pb-4 mb-4">
              <div>
                <h3 className="text-sm font-bold text-white font-mono uppercase tracking-wider flex items-center gap-2">
                  <Activity className="w-4 h-4 text-purple-400 animate-pulse" />
                  Provider Health Manager - Diagnóstico
                </h3>
                <p className="text-[10px] text-gray-500 mt-1">Monitoreo de latencia, estados de bloqueo y cuotas del orquestador.</p>
              </div>
              <div className="flex items-center gap-2">
                <button
                  onClick={async () => {
                    if (window.alphaAPI) {
                      await window.alphaAPI.modelHealthReset();
                      const data = await window.alphaAPI.modelHealthList();
                      setModelHealths(data);
                      addLog('Orchestrator: Cooldowns de modelos reseteados.');
                    }
                  }}
                  className="px-2.5 py-1 bg-amber-500/10 hover:bg-amber-500/20 border border-amber-500/25 text-amber-400 rounded text-[9px] font-mono uppercase transition-all"
                >
                  Resetear Cooldowns
                </button>
                <button
                  onClick={() => setShowHealthModal(false)}
                  className="p-1.5 bg-white/5 hover:bg-white/10 border border-white/10 text-gray-400 hover:text-white rounded-lg transition-all"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>
            </div>

            <div className="overflow-x-auto flex-grow">
              <table className="w-full text-left border-collapse text-[10px] font-mono">
                <thead>
                  <tr className="border-b border-white/5 text-gray-500 uppercase tracking-widest text-[8.5px]">
                    <th className="py-2.5 px-3">Modelo</th>
                    <th className="py-2.5 px-3">Estado</th>
                    <th className="py-2.5 px-3">Prioridad</th>
                    <th className="py-2.5 px-3 text-right">Latencia</th>
                    <th className="py-2.5 px-3 text-right">Éxito</th>
                    <th className="py-2.5 px-3 text-right">Cooldown</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-white/5 text-gray-300">
                  {modelHealths.map((h, idx) => {
                    let statusColor = 'text-gray-400 bg-gray-500/10 border-gray-500/20';
                    if (h.status === 'AVAILABLE') statusColor = 'text-emerald-400 bg-emerald-500/10 border-emerald-500/20';
                    else if (h.status === 'RATE_LIMITED') statusColor = 'text-amber-400 bg-amber-500/10 border-amber-500/20';
                    else if (h.status === 'TEMPORARILY_UNAVAILABLE') statusColor = 'text-red-400 bg-red-500/10 border-red-500/20';
                    else if (h.status === 'DISABLED') statusColor = 'text-gray-500 bg-white/5 border-white/10';

                    const cooldownSec = h.cooldownUntil 
                      ? Math.max(0, Math.round((new Date(h.cooldownUntil).getTime() - Date.now()) / 1000))
                      : 0;

                    return (
                      <tr key={idx} className="hover:bg-white/[0.02] transition-colors">
                        <td className="py-3 px-3 font-bold text-white">{h.model}</td>
                        <td className="py-3 px-3">
                          <span className={`px-2 py-0.5 rounded text-[8px] uppercase tracking-wider font-extrabold border ${statusColor}`}>
                            {h.status}
                          </span>
                        </td>
                        <td className="py-3 px-3 font-bold">P{h.priority}</td>
                        <td className="py-3 px-3 text-right text-purple-400 font-bold">{h.averageLatency}ms</td>
                        <td className="py-3 px-3 text-right text-emerald-400">{h.successRate}%</td>
                        <td className="py-3 px-3 text-right font-bold text-amber-500">
                          {cooldownSec > 0 ? `${cooldownSec}s` : '-'}
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>

            <div className="border-t border-white/5 pt-4 mt-4 flex justify-between items-center text-[9px] font-mono text-gray-500">
              <span>Total Modelos: {modelHealths.length}</span>
              <button
                onClick={() => setShowHealthModal(false)}
                className="px-4 py-2 bg-gradient-to-r from-blue-600 to-purple-600 rounded-xl text-[9px] uppercase font-bold text-white hover:opacity-90 transition-all"
              >
                Cerrar Diagnóstico
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Modal de Calibración de Voz (10s para Voice Studio) */}
      {showVoiceSampleModal && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/75 backdrop-blur-md p-4 animate-fadeIn">
          <div className="w-full max-w-lg bg-[#0b0c16] border border-purple-500/25 rounded-2xl p-6 shadow-2xl space-y-5">
            <div className="flex items-start justify-between gap-3 border-b border-white/5 pb-4">
              <div>
                <h3 className="text-sm font-bold text-white font-mono uppercase tracking-wider flex items-center gap-2">
                  <Mic className="w-4 h-4 text-purple-400" />
                  Identidad Vocal · Muestra de 10s
                </h3>
                <p className="text-[11px] text-gray-400 mt-1">
                  Alpha asociará esta muestra al usuario <strong className="text-white">{username}</strong> en este equipo ({voiceIdentity?.deviceContext?.hostname || 'PC local'}) para no volver a pedirla en bucle.
                </p>
              </div>
              <button
                type="button"
                onClick={handleSkipVoiceSample}
                className="p-1.5 bg-white/5 hover:bg-white/10 border border-white/10 text-gray-400 hover:text-white rounded-lg transition-all"
                title="Omitir por ahora"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="p-4 rounded-xl bg-black/50 border border-white/10 space-y-2">
              <span className="text-[9px] font-mono uppercase tracking-widest text-purple-400 font-bold">
                Lee esta frase durante 10 segundos:
              </span>
              <p className="text-xs text-gray-200 leading-relaxed italic">
                &ldquo;Hola Alpha, soy {username}. Esta es mi muestra de voz personal de diez segundos para calibrar mi identidad en este ordenador y colaborar contigo.&rdquo;
              </p>
            </div>

            <div className="space-y-2">
              <div className="flex justify-between text-[10px] font-mono text-gray-400">
                <span>{isRecordingSample ? 'Grabando muestra de voz...' : 'Listo para grabar (10s exactos)'}</span>
                <span className="text-purple-400 font-bold">{sampleRemainingSec.toFixed(1)}s</span>
              </div>
              <div className="w-full h-2 bg-white/5 rounded-full overflow-hidden border border-white/10">
                <div
                  className="h-full bg-gradient-to-r from-blue-500 via-purple-500 to-pink-500 transition-all duration-100"
                  style={{ width: `${sampleProgressPct}%` }}
                />
              </div>
            </div>

            {sampleStatusMsg && (
              <div className="p-3 rounded-xl bg-purple-500/10 border border-purple-500/20 text-[11px] text-purple-200 font-mono">
                {sampleStatusMsg}
              </div>
            )}

            <div className="flex items-center justify-between gap-3 pt-2">
              <button
                type="button"
                onClick={handleSkipVoiceSample}
                disabled={isRecordingSample}
                className="px-3.5 py-2 rounded-xl border border-white/10 bg-white/5 hover:bg-white/10 text-[10px] font-mono uppercase text-gray-300 transition-all disabled:opacity-40"
              >
                Omitir por ahora
              </button>
              <div className="flex items-center gap-2">
                {voiceIdentity?.profile?.sampleStatus && voiceIdentity.profile.sampleStatus !== 'none' && voiceIdentity.profile.sampleStatus !== 'skipped' ? (
                  <button
                    type="button"
                    onClick={() => setShowVoiceSampleModal(false)}
                    className="px-4 py-2 bg-emerald-600 hover:bg-emerald-500 rounded-xl text-[10px] font-mono uppercase font-bold text-white transition-all"
                  >
                    Continuar a Alpha
                  </button>
                ) : null}
                <button
                  type="button"
                  onClick={handleRecordTenSecVoiceSample}
                  disabled={isRecordingSample}
                  className="px-4 py-2 bg-gradient-to-r from-blue-600 to-purple-600 hover:opacity-90 rounded-xl text-[10px] font-mono uppercase font-bold text-white transition-all flex items-center gap-2 disabled:opacity-50"
                >
                  <Mic className={`w-3.5 h-3.5 ${isRecordingSample ? 'animate-ping' : ''}`} />
                  {isRecordingSample ? 'Grabando...' : 'Grabar Muestra (10s)'}
                </button>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* 2. CENTRAL CONTENT AREA */}
      <main className="flex-grow flex flex-col bg-[#05050a]/40 relative z-10 overflow-hidden">
        {/* Tab Header */}
        <header className="px-8 py-5 border-b border-white/5 flex justify-between items-center bg-[#06060c]/20">
          <div>
            <span className="text-[9px] tracking-[0.25em] text-purple-400 uppercase font-mono font-bold">
              {activeTab === 'chat' ? 'Cognitive Bus Station' : `Módulo · ${activeTab.toUpperCase()}`}
            </span>
            <h1 className="text-lg font-bold text-white tracking-wide mt-0.5 uppercase font-mono">
              {activeTab === 'chat' && 'Asistente Personal Alpha'}
              {activeTab === 'workspaces' && 'Workspace Center'}
              {activeTab === 'objectives' && 'Objetivos de Alpha'}
              {activeTab === 'planner' && 'Planificador de Tareas'}
              {activeTab === 'agents' && 'Gestor de Agentes'}
              {activeTab === 'marketplace' && 'Marketplace de Plugins'}
              {activeTab === 'privacy' && 'Privacidad, Memoria y Emergencia'}
              {activeTab === 'settings' && 'Configuración del Sistema'}
            </h1>
          </div>

          <div className="flex items-center gap-2.5 flex-wrap justify-end">
            {(isListening || continuousVoiceLoop || (wakeWordEnabled && userConsents.continuousListening && !isOnboarding && !emergencyState?.frozen)) && (
              <div className="px-2.5 py-1.5 rounded-xl bg-rose-500/15 border border-rose-500/40 text-rose-200 flex items-center gap-2 text-[10px] font-mono">
                <span className="w-2 h-2 rounded-full bg-rose-400 animate-ping" />
                <span className="font-bold uppercase tracking-wider">
                  {continuousVoiceLoop ? 'Escucha Continua' : isListening ? 'Micrófono Activo' : `Oye Alpha`}
                </span>
                <button
                  type="button"
                  onClick={() => stopAllContinuousListening(false)}
                  title="Pausar escucha"
                  className="px-1.5 py-0.5 rounded bg-white/10 hover:bg-white/20 text-white text-[9px] flex items-center gap-1"
                >
                  <Pause className="w-2.5 h-2.5" /> Pausar
                </button>
                <button
                  type="button"
                  onClick={() => stopAllContinuousListening(true)}
                  title="Parar escucha continua y desactivar permiso persistente"
                  className="px-1.5 py-0.5 rounded bg-rose-500/30 hover:bg-rose-500/50 text-white text-[9px] flex items-center gap-1"
                >
                  <Square className="w-2.5 h-2.5" /> Parar
                </button>
              </div>
            )}

            <button
              type="button"
              onClick={() => {
                if (emergencyState?.frozen) {
                  setShowEmergencyModal(true);
                } else {
                  void handleActivateEmergencyFreeze();
                }
              }}
              disabled={isFreezingEmergency}
              title={
                emergencyState?.frozen
                  ? 'Modo de Emergencia activo (pulsa para revisar estado o desbloquear)'
                  : 'Modo de Emergencia: congela herramientas, detiene subprocesos e intenta revocar el token de esta instalación'
              }
              className={`px-3 py-1.5 rounded-xl border text-[10px] font-mono font-bold uppercase tracking-wider transition-all flex items-center gap-1.5 ${
                emergencyState?.frozen
                  ? 'bg-rose-600/35 border-rose-400 text-white animate-pulse shadow-[0_0_16px_rgba(244,63,94,0.45)]'
                  : 'bg-rose-500/10 border-rose-500/30 text-rose-300 hover:bg-rose-500/25 hover:text-white'
              }`}
            >
              <ShieldAlert className="w-3.5 h-3.5" />
              <span>{emergencyState?.frozen ? 'Bloqueo Activo' : isFreezingEmergency ? 'Bloqueando...' : 'Emergencia'}</span>
            </button>
            {activeTab === 'chat' && (
              <>
                <button
                  type="button"
                  onClick={() => {
                    setMeetingsModalTab('meetings');
                    setShowMeetingsModal(true);
                  }}
                  title="Modo Reuniones: grabar, transcribir, extraer acuerdos y exportar acta"
                  className="px-2.5 py-2 rounded-xl border bg-white/[0.02] border-white/10 text-gray-300 hover:border-purple-500/35 hover:text-white text-[10px] font-mono font-bold uppercase tracking-wider transition-all flex items-center gap-1.5"
                >
                  <Mic className="w-3.5 h-3.5 text-rose-400" />
                  <span>Reuniones</span>
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setMeetingsModalTab('routines');
                    setShowMeetingsModal(true);
                  }}
                  title="Rutinas automáticas y Briefing diario (Calendar, Gmail, Notion)"
                  className="px-2.5 py-2 rounded-xl border bg-white/[0.02] border-white/10 text-gray-300 hover:border-amber-400/35 hover:text-white text-[10px] font-mono font-bold uppercase tracking-wider transition-all flex items-center gap-1.5"
                >
                  <Sun className="w-3.5 h-3.5 text-amber-300" />
                  <span>Briefing</span>
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setEnterpriseHubTab('academy');
                    setShowEnterpriseHubModal(true);
                  }}
                  title="Alpha Academy, Máquina del Tiempo, Misiones Vivas y Escudos"
                  className="relative px-2.5 py-2 rounded-xl border bg-white/[0.02] border-white/10 text-gray-300 hover:border-cyan-400/40 hover:text-white text-[10px] font-mono font-bold uppercase tracking-wider transition-all flex items-center gap-1.5"
                >
                  <Sparkles className="w-3.5 h-3.5 text-cyan-300" />
                  <span>Academy</span>
                  {pendingAcademyBadgeCount > 0 && (
                    <span className="px-1.5 py-0.2 rounded-full bg-amber-500 text-black text-[9px] font-bold">
                      {pendingAcademyBadgeCount}
                    </span>
                  )}
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setEnterpriseHubTab('continuity');
                    setShowEnterpriseHubModal(true);
                  }}
                  title="Director Anti-Burnout (Opt-in) y Bóveda de Continuidad Cifrada"
                  className="px-2.5 py-2 rounded-xl border bg-white/[0.02] border-white/10 text-gray-300 hover:border-emerald-400/40 hover:text-white text-[10px] font-mono font-bold uppercase tracking-wider transition-all flex items-center gap-1.5"
                >
                  <Activity className="w-3.5 h-3.5 text-emerald-300" />
                  <span>Salud</span>
                </button>
                <button
                  type="button"
                  onClick={() => {
                    const nextEasy = !easyModeEnabled;
                    setEasyModeEnabled(nextEasy);
                    window.alphaAPI?.saveConfig?.({ easyModeEnabled: nextEasy }).catch(() => {});
                  }}
                  title="Modo Sencillo Ultra-Limpio: letras grandes, alto contraste y botones claros"
                  className={`px-2.5 py-2 rounded-xl border text-[10px] font-mono font-bold uppercase tracking-wider transition-all flex items-center gap-1.5 ${
                    easyModeEnabled
                      ? 'bg-emerald-500/20 border-emerald-400/60 text-emerald-200 shadow-[0_0_12px_rgba(16,185,129,0.25)]'
                      : 'bg-white/[0.02] border-white/10 text-gray-300 hover:border-emerald-400/35 hover:text-white'
                  }`}
                >
                  <CheckCircle className="w-3.5 h-3.5 text-emerald-300" />
                  <span>{easyModeEnabled ? 'Salir Sencillo' : 'Modo Sencillo'}</span>
                </button>
                <button
                  type="button"
                  onClick={() => setIsJarvisMode((v) => !v)}
                  title={isJarvisMode ? "Volver al modo Chat con texto" : "Activar Modo Voz (100% voz sin texto)"}
                  className={`px-3 py-2 rounded-xl border text-[10px] font-mono font-bold uppercase tracking-wider transition-all duration-300 flex items-center gap-1.5 ${
                    isJarvisMode
                      ? 'bg-gradient-to-r from-cyan-500/20 to-purple-600/25 border-cyan-400/50 text-cyan-200 shadow-[0_0_12px_rgba(34,211,238,0.25)]'
                      : 'bg-white/[0.02] border-white/10 text-gray-300 hover:border-purple-500/35 hover:text-white'
                  }`}
                >
                  <Radio className={`w-3.5 h-3.5 ${isJarvisMode ? 'text-cyan-300 animate-pulse' : 'text-purple-400'}`} />
                  <span>{isJarvisMode ? 'Modo Chat' : 'Modo Voz'}</span>
                </button>
                {!isJarvisMode && (
                  <button
                    type="button"
                    onClick={() => setShowWorkspacePanel((v) => !v)}
                    title={showWorkspacePanel ? "Ocultar panel de archivos" : "Mostrar panel de archivos"}
                    className={`p-2.5 rounded-xl border transition-all duration-300 ${
                      showWorkspacePanel
                        ? 'bg-white/[0.03] border-white/10 text-gray-300 hover:text-white hover:border-purple-500/30'
                        : 'bg-purple-600/15 border-purple-500/30 text-purple-300'
                    }`}
                  >
                    {showWorkspacePanel ? <PanelRightClose className="w-4 h-4" /> : <PanelRightOpen className="w-4 h-4" />}
                  </button>
                )}
                <button
                  onClick={() => {
                    const nextVal = !soundEnabled;
                    setSoundEnabled(nextVal);
                    soundEnabledRef.current = nextVal;
                    if (!nextVal) {
                      voiceManager.stopSpeaking();
                    }
                  }}
                  title={soundEnabled ? "Silenciar síntesis de voz" : "Activar síntesis de voz de Alpha"}
                  className={`p-2.5 rounded-xl border transition-all duration-300 ${
                    soundEnabled
                      ? 'bg-purple-600/10 border-purple-500/20 text-purple-400 hover:bg-purple-600/20 shadow-[0_0_8px_rgba(168,85,247,0.2)]'
                      : 'bg-white/[0.02] border-white/5 text-gray-500 hover:bg-white/5'
                  }`}
                >
                  {soundEnabled ? <Volume2 className="w-4 h-4" /> : <VolumeX className="w-4 h-4" />}
                </button>
              </>
            )}
            <button
              type="button"
              onClick={() => setActiveTab('settings')}
              title={
                appUpdateState?.status === 'available' || appUpdateState?.status === 'downloaded'
                  ? `Actualización disponible: v${appUpdateState.availableVersion}`
                  : 'Ver versión y actualizaciones'
              }
              className={`text-[10px] px-3 py-1.5 rounded-xl font-mono border flex items-center gap-1.5 transition-all ${
                appUpdateState?.status === 'available' || appUpdateState?.status === 'downloaded'
                  ? 'text-emerald-300 bg-emerald-500/10 border-emerald-500/35 hover:bg-emerald-500/20'
                  : 'text-gray-400 bg-white/[0.02] border-white/5 hover:border-white/15'
              }`}
            >
              <span>v{appUpdateState?.currentVersion || systemUpdateInfo?.currentVersion || '0.4.0'}</span>
              {(appUpdateState?.status === 'available' || appUpdateState?.status === 'downloaded') && (
                <span className="w-1.5 h-1.5 rounded-full bg-emerald-400 animate-pulse" />
              )}
            </button>

            <button
              onClick={() => {
                if (typeof window !== 'undefined' && window.alphaAPI && window.alphaAPI.quitApp) {
                  window.alphaAPI.quitApp();
                } else if (typeof window !== 'undefined') {
                  window.close();
                }
              }}
              title="Cerrar y Salir de Alpha por completo"
              className="p-2.5 rounded-xl border border-red-500/20 bg-red-500/10 text-red-400 hover:bg-red-500/25 hover:border-red-500/40 hover:text-red-300 transition-all duration-300 shadow-[0_0_8px_rgba(239,68,68,0.15)] flex items-center gap-1.5"
            >
              <Power className="w-3.5 h-3.5" />
              <span className="text-[10px] font-mono font-bold uppercase hidden sm:inline">Salir</span>
            </button>
          </div>
        </header>

        {/* Tab Contents */}
        <div className="flex-1 overflow-y-auto p-8 relative flex flex-col">
          {/* MODO SENCILLO ULTRA-LIMPIO (Mayores y accesibilidad visual en Windows) */}
          {activeTab === 'chat' && easyModeEnabled && (
            <div className="max-w-4xl w-full mx-auto flex-1 flex flex-col justify-between gap-6">
              <div className="p-5 rounded-2xl bg-[#0b0d1b] border-2 border-emerald-400/50 flex flex-wrap items-center justify-between gap-4">
                <div>
                  <h2 className="text-2xl font-black text-white tracking-tight">
                    Hola {username || 'amigo'}, ¿en qué te ayudo ahora?
                  </h2>
                  <p className="text-sm text-emerald-200 mt-1">
                    Modo Sencillo activo · Letra grande, alto contraste y pasos claros.
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => {
                    setEasyModeEnabled(false);
                    window.alphaAPI?.saveConfig?.({ easyModeEnabled: false }).catch(() => {});
                  }}
                  className="px-5 py-3 rounded-xl bg-white/10 hover:bg-white/20 border-2 border-white/30 text-sm font-bold text-white"
                >
                  Volver a Modo Normal
                </button>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
                <button
                  type="button"
                  disabled={isTranscribing}
                  onClick={async () => {
                    if (isTranscribing) return;
                    if (isListening) shouldRearmMicRef.current = false;
                    await voiceManager.toggleListening();
                  }}
                  className={`p-5 rounded-2xl border-2 text-left transition-all flex flex-col gap-2 ${
                    isListening
                      ? 'bg-rose-600/35 border-rose-400 text-white animate-pulse'
                      : 'bg-indigo-600/30 hover:bg-indigo-600/45 border-indigo-400/60 text-white'
                  }`}
                >
                  <Mic className="w-7 h-7 text-cyan-300" />
                  <span className="text-lg font-extrabold">{isListening ? 'Dejar de Escuchar' : 'Hablar con Alpha'}</span>
                  <span className="text-xs text-gray-200">Pulsa y di lo que necesitas en voz alta</span>
                </button>

                <button
                  type="button"
                  onClick={() => {
                    const lastAlpha = [...messages].reverse().find((m) => m.role === 'assistant' && m.content);
                    if (lastAlpha) void voiceManager.speak(lastAlpha.content);
                  }}
                  className="p-5 rounded-2xl border-2 bg-cyan-600/20 hover:bg-cyan-600/35 border-cyan-400/50 text-left text-white transition-all flex flex-col gap-2"
                >
                  <Volume2 className="w-7 h-7 text-cyan-300" />
                  <span className="text-lg font-extrabold">Repetir Respuesta</span>
                  <span className="text-xs text-gray-200">Lee en voz alta el último mensaje</span>
                </button>

                <button
                  type="button"
                  disabled={isTyping || Boolean(emergencyState?.frozen)}
                  onClick={() => void handleSendMessage('Hazme un resumen muy claro y sencillo de lo que tengo pendiente hoy.')}
                  className="p-5 rounded-2xl border-2 bg-amber-500/20 hover:bg-amber-500/30 border-amber-400/55 text-left text-white transition-all flex flex-col gap-2 disabled:opacity-40"
                >
                  <Sun className="w-7 h-7 text-amber-300" />
                  <span className="text-lg font-extrabold">Resumen de Hoy</span>
                  <span className="text-xs text-gray-200">Citas, avisos y tareas importantes</span>
                </button>

                <button
                  type="button"
                  onClick={() => {
                    setEnterpriseHubTab('continuity');
                    setShowEnterpriseHubModal(true);
                  }}
                  className="p-5 rounded-2xl border-2 bg-emerald-600/20 hover:bg-emerald-600/35 border-emerald-400/50 text-left text-white transition-all flex flex-col gap-2"
                >
                  <Activity className="w-7 h-7 text-emerald-300" />
                  <span className="text-lg font-extrabold">Salud y Legado</span>
                  <span className="text-xs text-gray-200">Descansos y Bóveda cifrada</span>
                </button>
              </div>

              <div className="flex-1 min-h-[220px] max-h-[380px] overflow-y-auto space-y-4 p-4 rounded-2xl bg-[#070914] border border-white/15">
                {messages.length === 0 ? (
                  <p className="text-lg text-gray-300 text-center py-10">
                    Aquí aparecerán nuestras respuestas con letra grande para leerlas sin esfuerzo.
                  </p>
                ) : (
                  messages.slice(-4).map((msg, idx) => (
                    <div
                      key={idx}
                      className={`p-4 rounded-2xl border-2 space-y-2 ${
                        msg.role === 'assistant'
                          ? 'bg-[#0e1326] border-cyan-400/40 text-white'
                          : 'bg-purple-900/30 border-purple-400/40 text-purple-50'
                      }`}
                    >
                      <div className="flex items-center justify-between gap-2">
                        <span className="text-xs font-black uppercase tracking-wider text-cyan-300">
                          {msg.role === 'assistant' ? 'Alpha dice:' : 'Tú dijiste:'}
                        </span>
                        {msg.role === 'assistant' && msg.content && (
                          <button
                            type="button"
                            onClick={() => void voiceManager.speak(msg.content)}
                            className="px-3 py-1 rounded-lg bg-cyan-500/25 border border-cyan-300/50 text-xs font-bold text-white"
                          >
                            Escuchar
                          </button>
                        )}
                      </div>
                      <p className="text-lg leading-relaxed whitespace-pre-wrap">{msg.content}</p>
                    </div>
                  ))
                )}
              </div>

              <div className="flex items-center gap-3 p-3 rounded-2xl bg-[#0b0d1b] border-2 border-white/25">
                <input
                  type="text"
                  value={inputMessage}
                  onChange={(e) => setInputMessage(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter') {
                      e.preventDefault();
                      handleSendMessage();
                    }
                  }}
                  placeholder="Escribe aquí con letras grandes lo que necesites..."
                  className="flex-1 bg-transparent px-4 py-3 text-lg text-white placeholder-gray-400 outline-none"
                />
                <button
                  type="button"
                  onClick={() => handleSendMessage()}
                  className="px-7 py-4 rounded-xl bg-gradient-to-r from-emerald-500 to-cyan-600 text-black font-black text-lg hover:opacity-95"
                >
                  Enviar
                </button>
              </div>
            </div>
          )}

          {/* A. CHAT TAB */}
          {activeTab === 'chat' && !easyModeEnabled && isJarvisMode && (
            <div className="flex-1 flex flex-col items-center justify-center relative h-full select-none">
              {/* Fondo radial reactivo estilo Jarvis */}
              <div className="relative flex items-center justify-center my-6">
                {/* Anillo orbital exterior */}
                <div
                  className={`absolute w-72 h-72 rounded-full border transition-all duration-700 ${
                    alphaState === 'listening'
                      ? 'border-blue-400/40 scale-110 animate-spin'
                      : alphaState === 'speaking'
                        ? 'border-pink-400/40 scale-110 animate-ping'
                        : alphaState === 'thinking'
                          ? 'border-emerald-400/40 scale-105 animate-spin'
                          : 'border-purple-500/15 scale-100'
                  }`}
                  style={{ animationDuration: alphaState === 'listening' ? '8s' : '12s' }}
                />
                {/* Anillo medio */}
                <div
                  className={`absolute w-56 h-56 rounded-full border border-dashed transition-all duration-500 ${
                    alphaState === 'listening'
                      ? 'border-cyan-400/50 scale-105'
                      : alphaState === 'speaking'
                        ? 'border-purple-400/55 scale-105 animate-pulse'
                        : alphaState === 'thinking'
                          ? 'border-emerald-400/50'
                          : 'border-purple-500/25'
                  }`}
                />

                {/* Orbe Central Jarvis */}
                {(() => {
                  const orb = getOrbStyle();
                  return (
                    <button
                      type="button"
                      onClick={async () => {
                        if (isTranscribing) return;
                        if (isListening) shouldRearmMicRef.current = false;
                        await voiceManager.toggleListening();
                      }}
                      title={isListening ? 'Detener escucha' : 'Hablar con Alpha'}
                      className={`w-44 h-44 rounded-full bg-gradient-to-br border flex items-center justify-center transition-all duration-500 z-10 cursor-pointer hover:scale-105 active:scale-95 ${orb.bg} ${orb.pulse}`}
                    >
                      <div className="w-32 h-32 rounded-full bg-[#04040a]/80 backdrop-blur-xl border border-white/10 flex flex-col items-center justify-center shadow-inner gap-1">
                        <AlphaLogo
                          sizeClass="w-[74px] h-[74px]"
                          className="shadow-[0_0_18px_rgba(59,130,246,0.35)]"
                        />
                        <span className={`text-[10px] font-black text-transparent bg-clip-text bg-gradient-to-r ${orb.textColor} tracking-[0.2em] font-mono uppercase`}>
                          {orb.label === 'A' ? 'EN ESPERA' : orb.label}
                        </span>
                      </div>
                    </button>
                  );
                })()}
              </div>

              {/* Estado vocal sin texto de chat */}
              <div className="text-center space-y-2 mt-4">
                <p className="text-xs font-mono uppercase tracking-[0.25em] text-purple-300 font-bold">
                  {isListening
                    ? (speechDetectedNow ? 'Voz detectada · Procesará al pausar' : 'Escuchando tu voz...')
                    : isTranscribing
                      ? 'Procesando audio con Whisper...'
                      : isTyping
                        ? 'Alpha está pensando...'
                        : isSpeaking
                          ? 'Alpha está respondiendo...'
                          : `Di "${wakeWord}" o pulsa el orbe para hablar`}
                </p>
                {voiceError && (
                  <div className="inline-flex items-center gap-2 px-3 py-1.5 rounded-xl bg-red-500/10 border border-red-500/30 text-[11px] text-red-300 font-mono">
                    <AlertTriangle className="w-3.5 h-3.5 text-red-400" />
                    <span>{voiceError}</span>
                    {hasFailedRecording && (
                      <button
                        type="button"
                        onClick={() => voiceManager.retryLastTranscription()}
                        className="px-2 py-0.5 bg-amber-500/20 border border-amber-400/40 rounded text-[10px] text-amber-200 uppercase font-bold"
                      >
                        Reintentar
                      </button>
                    )}
                  </div>
                )}
              </div>

              {/* Controles mínimos Solo Voz */}
              <div className="mt-8 flex flex-wrap items-center justify-center gap-2.5 px-5 py-3 rounded-2xl bg-[#0b0c16]/85 border border-purple-500/20 shadow-[0_10px_30px_rgba(0,0,0,0.6)]">
                <button
                  type="button"
                  onClick={async () => {
                    if (isTranscribing) return;
                    if (isListening) shouldRearmMicRef.current = false;
                    await voiceManager.toggleListening();
                  }}
                  disabled={isTranscribing}
                  className={`px-4 py-2 rounded-xl text-[10px] font-mono font-bold uppercase flex items-center gap-2 border transition-all ${
                    isListening
                      ? 'bg-rose-500/25 border-rose-500/50 text-rose-200 animate-pulse'
                      : 'bg-gradient-to-r from-blue-600/25 to-purple-600/25 border-purple-500/35 text-white hover:border-purple-400'
                  }`}
                >
                  <Mic className="w-3.5 h-3.5" />
                  {isListening ? 'Detener' : 'Hablar'}
                </button>
                {isSpeaking && (
                  <button
                    type="button"
                    onClick={() => {
                      shouldRearmMicRef.current = false;
                      voiceManager.stopSpeaking();
                    }}
                    className="px-3.5 py-2 rounded-xl bg-pink-500/20 border border-pink-500/40 text-pink-200 text-[10px] font-mono font-bold uppercase"
                  >
                    Silenciar
                  </button>
                )}
                <button
                  type="button"
                  onClick={() => setHandsFreeVoice((v) => !v)}
                  className={`px-3 py-2 rounded-xl text-[10px] font-mono uppercase font-bold border transition-all ${
                    handsFreeVoice
                      ? 'bg-emerald-500/15 border-emerald-500/35 text-emerald-300'
                      : 'bg-white/[0.03] border-white/10 text-gray-500'
                  }`}
                >
                  Auto 1s
                </button>
                <button
                  type="button"
                  onClick={() => toggleContinuousVoiceSafe()}
                  className={`px-3 py-2 rounded-xl text-[10px] font-mono uppercase font-bold border transition-all ${
                    continuousVoiceLoop
                      ? 'bg-purple-500/20 border-purple-500/40 text-purple-300'
                      : 'bg-white/[0.03] border-white/10 text-gray-500'
                  }`}
                >
                  Continuo
                </button>
                <button
                  type="button"
                  onClick={() => {
                    const next = !wakeWordEnabled;
                    setWakeWordEnabled(next);
                    if (next && !userConsents.continuousListening) {
                      updateConsentsNormalized({ ...userConsents, continuousListening: true, ambientListening: true });
                    }
                    handleSaveSettings({ wakeWordEnabled: next, wakeWord: wakeWordInput.trim() || 'oye alpha' });
                  }}
                  className={`px-3 py-2 rounded-xl text-[10px] font-mono uppercase font-bold border transition-all ${
                    wakeWordEnabled && userConsents.continuousListening
                      ? 'bg-cyan-500/15 border-cyan-500/35 text-cyan-300'
                      : 'bg-white/[0.03] border-white/10 text-gray-500'
                  }`}
                >
                  {wakeWord}
                </button>
              </div>
            </div>
          )}

          {activeTab === 'chat' && !easyModeEnabled && !isJarvisMode && (
            <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 flex-grow h-full overflow-hidden">
              {/* Chat Column (con zona Drag & Drop segura para documentos humanos) */}
              <div
                onDragOver={(e) => {
                  e.preventDefault();
                  if (!chatDragOver) setChatDragOver(true);
                }}
                onDragLeave={(e) => {
                  if (e.currentTarget === e.target) setChatDragOver(false);
                }}
                onDrop={(e) => {
                  e.preventDefault();
                  setChatDragOver(false);
                  void handleDropFilesOnChat(e.dataTransfer?.files);
                }}
                className={`${showWorkspacePanel ? 'lg:col-span-8' : 'lg:col-span-12'} flex flex-col justify-between h-full min-h-0 space-y-4 rounded-2xl transition-all ${
                  chatDragOver ? 'ring-2 ring-purple-500/60 bg-purple-500/[0.04] p-2' : ''
                }`}
              >
              {/* Greetings & Voice Orb Center (if chat is empty or short) */}
              {messages.length <= 2 && (
                <div className="py-4 flex flex-col items-center text-center">
                  <h3 className="text-xl font-bold tracking-tight text-white">
                    Hola, <span className="text-transparent bg-clip-text bg-gradient-to-r from-blue-400 via-purple-400 to-pink-500 font-mono">{username || 'amigo'}</span>
                  </h3>
                  <p className="text-xs text-gray-400 mt-1 font-medium">Estoy aquí para ayudarte a construir algo extraordinario.</p>
                  
                  {/* Central Glow Orb */}
                  <div className="relative mt-8 mb-4 flex items-center justify-center">
                    {/* Horizontal wave line left */}
                    <div className="absolute right-full mr-2 w-32 h-[1px] bg-gradient-to-l from-purple-500/30 to-transparent flex items-center">
                      <div className="w-full h-4 bg-[url('data:image/svg+xml;utf8,<svg xmlns=%22http://www.w3.org/2000/svg%22 width=%22100%22 height=%2220%22><path d=%22M0 10 Q25 0 50 10 T100 10%22 fill=%22none%22 stroke=%22%23a855f7%22 stroke-width=%221%22/></svg>')] opacity-40 animate-pulse" />
                    </div>

                    {/* Glowing Orb */}
                    {(() => {
                      const orb = getOrbStyle();
                      return (
                        <div
                          onClick={() => voiceManager.toggleListening()}
                          title="Haz clic para hablar con Alpha"
                          className={`w-28 h-28 rounded-full bg-gradient-to-br border flex items-center justify-center transition-all duration-500 z-10 cursor-pointer hover:scale-105 active:scale-95 ${orb.bg} ${orb.pulse}`}
                        >
                          <div className="w-20 h-20 rounded-full bg-black/40 backdrop-blur-md border border-white/5 flex flex-col items-center justify-center shadow-inner overflow-hidden">
                            {orb.label === 'A' ? (
                              <AlphaLogo sizeClass="w-[70px] h-[70px]" />
                            ) : (
                              <span className={`text-[9px] font-black text-transparent bg-clip-text bg-gradient-to-r ${orb.textColor} tracking-wider font-mono text-center px-1`}>
                                {orb.label}
                              </span>
                            )}
                          </div>
                        </div>
                      );
                    })()}

                    {/* Horizontal wave line right */}
                    <div className="absolute left-full ml-2 w-32 h-[1px] bg-gradient-to-r from-purple-500/30 to-transparent flex items-center">
                      <div className="w-full h-4 bg-[url('data:image/svg+xml;utf8,<svg xmlns=%22http://www.w3.org/2000/svg%22 width=%22100%22 height=%2220%22><path d=%22M0 10 Q25 20 50 10 T100 10%22 fill=%22none%22 stroke=%22%23a855f7%22 stroke-width=%221%22/></svg>')] opacity-40 animate-pulse" />
                    </div>
                  </div>

                  {/* Quick Starter Prompts (B1) */}
                  <div className="mt-4 flex flex-wrap items-center justify-center gap-2 max-w-2xl">
                    {[
                      { label: 'Excel de gastos mensual', prompt: 'Créame un Excel mensual de gastos e ingresos organizado con totales reales.' },
                      { label: 'Nueva carpeta de proyecto', prompt: 'Crea una carpeta nueva de proyecto en mi workspace y confirma su ruta.' },
                      { label: 'Buscar documento en mi PC', prompt: 'Busca un documento en mis carpetas personales y muéstrame los resultados.' },
                      { label: 'Apuntar reunión mañana', prompt: 'Apúntame una reunión mañana a las 17:00 en mi agenda.' }
                    ].map((starter) => (
                      <button
                        key={starter.label}
                        type="button"
                        disabled={isTyping || Boolean(emergencyState?.frozen)}
                        onClick={() => void handleSendMessage(starter.prompt)}
                        className="px-3 py-1.5 rounded-full bg-white/[0.04] hover:bg-purple-500/15 border border-white/10 hover:border-purple-400/40 text-[11px] font-medium text-gray-300 hover:text-white transition-all flex items-center gap-1.5 disabled:opacity-40 disabled:cursor-not-allowed"
                      >
                        <Sparkles className="w-3 h-3 text-purple-400" />
                        <span>{starter.label}</span>
                      </button>
                    ))}
                  </div>
                </div>
              )}

              {/* Chat Message Logs */}
              <div ref={chatContainerRef} className="flex-1 min-h-0 space-y-4 overflow-y-auto pr-2">
                {messages.map((msg, index) => {
                  const isAlpha = msg.role === 'assistant';
                  return (
                    <div
                      key={index}
                      className={`flex gap-3.5 max-w-[85%] ${isAlpha ? 'mr-auto' : 'ml-auto flex-row-reverse'}`}
                    >
                      {/* Avatar */}
                      <div className={`w-8.5 h-8.5 rounded-full flex-shrink-0 flex items-center justify-center text-xs font-bold border overflow-hidden ${
                        isAlpha
                          ? 'bg-gradient-to-tr from-purple-600/10 to-blue-500/10 border-purple-500/30 text-purple-400 shadow-[0_0_6px_rgba(168,85,247,0.2)]'
                          : 'bg-[#0f0f1c] border-white/10 text-white'
                      }`}>
                        {isAlpha ? (
                          'A'
                        ) : profileAvatarDataUrl ? (
                          <img src={profileAvatarDataUrl} alt={username || 'Usuario'} className="w-full h-full object-cover" />
                        ) : (
                          (username || 'US').substring(0, 2).toUpperCase()
                        )}
                      </div>

                      {/* Bubble content */}
                      <div className="space-y-1">
                        <div className={`text-[9px] font-bold tracking-wider uppercase font-mono px-1 flex items-center justify-between gap-2 ${isAlpha ? 'text-purple-400' : 'text-gray-400'}`}>
                          <span>{isAlpha ? 'Alpha' : (username || 'Usuario')} · {msg.timestamp}</span>
                          {isAlpha && msg.content && (
                            <button
                              onClick={() => {
                                if (isSpeaking) {
                                  voiceManager.stopSpeaking();
                                } else {
                                  voiceManager.speak(msg.content);
                                }
                              }}
                              className="hover:text-purple-300 transition-colors flex items-center gap-1 text-[9px] lowercase font-normal ml-auto px-1.5 py-0.5 rounded bg-white/[0.03] border border-white/5"
                              title={isSpeaking ? "Detener voz" : "Escuchar respuesta de Alpha"}
                            >
                              <Volume2 className="w-2.5 h-2.5" />
                              <span>{isSpeaking ? 'detener' : 'escuchar'}</span>
                            </button>
                          )}
                        </div>
                        <div className={`px-4 py-3.5 rounded-2xl text-xs leading-relaxed border transition-all duration-300 ${
                          isAlpha
                            ? 'bg-[#0b0c16]/80 backdrop-blur-md border-purple-500/10 text-gray-200'
                            : 'bg-gradient-to-br from-purple-700/20 to-blue-700/20 border-purple-500/20 text-white font-medium'
                        }`}>
                          
                          {!isAlpha && msg.attachedDocs && msg.attachedDocs.length > 0 && (
                            <div className="flex flex-wrap gap-1.5 mb-2">
                              {msg.attachedDocs.map((doc) => (
                                <span
                                  key={doc.canonicalPath}
                                  className="px-2 py-0.5 rounded-lg bg-purple-500/20 border border-purple-400/30 text-[10px] font-mono text-purple-100 flex items-center gap-1"
                                  title={doc.canonicalPath}
                                >
                                  <FileText className="w-3 h-3 text-purple-300" />
                                  {doc.name}
                                </span>
                              ))}
                            </div>
                          )}

                          {/* Code Chunk Markdown + Lienzo Vivo Interactivo */}
                          {(() => {
                            const { cleanText, widgets } = isAlpha
                              ? stripAndParseAlphaWidgets(msg.content)
                              : { cleanText: msg.content, widgets: [] };
                            return (
                              <>
                                <div className="select-text selection:bg-purple-500/30">
                                  {cleanText.split('```').map((chunk, chunkIdx) => {
                                    if (chunkIdx % 2 === 1) {
                                      const codeLines = chunk.split('\n');
                                      const lang = codeLines[0] || 'code';
                                      const codeContent = codeLines.slice(1).join('\n').trim();
                                      const codeId = `code_${index}_${chunkIdx}`;

                                      return (
                                        <div key={chunkIdx} className="my-3 border border-white/5 rounded-lg bg-[#030307]/90 overflow-hidden font-mono text-xs">
                                          <div className="flex items-center justify-between px-4 py-1.5 bg-white/[0.02] border-b border-white/5 text-gray-500">
                                            <span className="text-[9px] uppercase font-bold">{lang}</span>
                                            <button
                                              onClick={() => copyToClipboard(codeContent, codeId)}
                                              className="hover:text-white transition-colors flex items-center gap-1.5"
                                            >
                                              {copiedId === codeId ? <Check className="w-3.5 h-3.5 text-emerald-400" /> : <Copy className="w-3.5 h-3.5" />}
                                              {copiedId === codeId ? 'Copiado' : 'Copiar'}
                                            </button>
                                          </div>
                                          <pre className="p-4 overflow-x-auto text-purple-300"><code>{codeContent}</code></pre>
                                        </div>
                                      );
                                    }

                                    return <span key={chunkIdx}>{renderSafeInlineMarkdown(chunk)}</span>;
                                  })}
                                </div>
                                {isAlpha && widgets.length > 0 && (
                                  <div className="space-y-3">
                                    {widgets.map((w, wIdx) => (
                                      <LiveCanvasWidget
                                        key={`${index}_w_${wIdx}`}
                                        widget={w}
                                        onExportPrompt={(promptText) => {
                                          setInputMessage(promptText);
                                          addLog(`Lienzo listo para exportar a documento (${w.title}).`);
                                        }}
                                      />
                                    ))}
                                  </div>
                                )}
                              </>
                            );
                          })()}

                          {isAlpha && msg.createdFiles && msg.createdFiles.length > 0 && (
                            <div className="mt-3 space-y-2">
                              {msg.createdFiles.map((fileItem, fIdx) => {
                                const isFolder = fileItem.kind === 'folder';
                                return (
                                  <div
                                    key={`${fileItem.filePath}_${fIdx}`}
                                    className="flex flex-wrap items-center justify-between gap-2 px-3 py-2 rounded-xl bg-black/35 border border-white/10 text-[11px]"
                                  >
                                    <div className="flex items-center gap-2 min-w-0">
                                      {isFolder ? (
                                        <FolderOpen className="w-3.5 h-3.5 text-amber-300 shrink-0" />
                                      ) : (
                                        <FileText className="w-3.5 h-3.5 text-cyan-300 shrink-0" />
                                      )}
                                      <span className="font-mono text-gray-200 truncate" title={fileItem.filePath}>
                                        {fileItem.fileName}
                                      </span>
                                      <span className="px-1.5 py-0.5 rounded bg-white/5 border border-white/10 text-[9px] font-mono uppercase text-gray-400">
                                        {fileItem.kind}
                                      </span>
                                    </div>
                                    <div className="flex items-center gap-1.5">
                                      {!isFolder && isOfficePreviewSupportedPath(fileItem.filePath) && (
                                        <button
                                          type="button"
                                          onClick={() => void loadOfficePreview(fileItem.filePath, undefined, true)}
                                          className="px-2.5 py-1 rounded-lg bg-purple-500/15 hover:bg-purple-500/25 border border-purple-500/35 text-[10px] font-mono text-purple-200 transition-all"
                                        >
                                          Vista previa
                                        </button>
                                      )}
                                      {!isFolder && (
                                        <button
                                          type="button"
                                          onClick={async () => {
                                            const res = await window.alphaAPI?.openAuthorizedPath?.({
                                              targetPath: fileItem.filePath,
                                              revealFolder: false
                                            });
                                            if (res && !res.ok && res.error) {
                                              setOpenFileFeedback(res.error);
                                              addLog(`Archivo: ${res.error}`);
                                            } else {
                                              setOpenFileFeedback('');
                                            }
                                          }}
                                          className="px-2.5 py-1 rounded-lg bg-cyan-500/15 hover:bg-cyan-500/25 border border-cyan-500/30 text-[10px] font-mono text-cyan-200 transition-all"
                                        >
                                          Abrir archivo
                                        </button>
                                      )}
                                      <button
                                        type="button"
                                        onClick={async () => {
                                          const res = await window.alphaAPI?.openAuthorizedPath?.({
                                            targetPath: fileItem.filePath,
                                            revealFolder: true
                                          });
                                          if (res && !res.ok && res.error) {
                                            setOpenFileFeedback(res.error);
                                            addLog(`Carpeta: ${res.error}`);
                                          } else {
                                            setOpenFileFeedback('');
                                          }
                                        }}
                                        className="px-2.5 py-1 rounded-lg bg-white/5 hover:bg-white/10 border border-white/15 text-[10px] font-mono text-gray-200 transition-all"
                                      >
                                        Abrir carpeta
                                      </button>
                                    </div>
                                  </div>
                                );
                              })}
                              {openFileFeedback && (
                                <p className="text-[10px] font-mono text-rose-300">{openFileFeedback}</p>
                              )}
                            </div>
                          )}

                          {isAlpha && msg.mediaAttachments && msg.mediaAttachments.length > 0 && (
                            <div className="mt-3 space-y-2.5">
                              {msg.mediaAttachments.map((media, mIdx) => (
                                <div
                                  key={`${media.outputPath || 'img'}_${mIdx}`}
                                  className="rounded-xl overflow-hidden border border-purple-500/30 bg-[#05050a]"
                                >
                                  <img
                                    src={`data:${media.mimeType || 'image/png'};base64,${media.base64}`}
                                    alt={media.caption || 'Imagen generada por Alpha'}
                                    className="w-full max-h-[360px] object-contain bg-black/50"
                                  />
                                  <div className="px-3 py-2 flex items-center justify-between gap-2 text-[10px] font-mono text-gray-400 border-t border-white/10">
                                    <span className="truncate">{media.outputPath || 'Imagen generada'}</span>
                                    <div className="flex items-center gap-2 flex-shrink-0">
                                      {media.remainingWeeklyImages !== null && media.remainingWeeklyImages !== undefined && (
                                        <span className="text-purple-300">
                                          Cupo restante esta semana: {media.remainingWeeklyImages}
                                        </span>
                                      )}
                                      <a
                                        href={`data:${media.mimeType || 'image/png'};base64,${media.base64}`}
                                        download={(media.outputPath || 'alpha-imagen.png').split(/[\\/]/).pop() || 'alpha-imagen.png'}
                                        className="px-2 py-0.5 rounded bg-purple-600/25 hover:bg-purple-600/40 text-purple-100 border border-purple-500/40"
                                      >
                                        Descargar
                                      </a>
                                    </div>
                                  </div>
                                </div>
                              ))}
                            </div>
                          )}

                        </div>
                      </div>
                    </div>
                  );
                })}

                {/* Animated Typing Indicator */}
                {isTyping && (
                  <div className="flex gap-3.5 max-w-[80%] mr-auto items-end">
                    <div className="w-8.5 h-8.5 rounded-full flex-shrink-0 flex items-center justify-center text-xs font-bold border bg-gradient-to-tr from-purple-600/10 to-blue-500/10 border-purple-500/30 text-purple-400 shadow-[0_0_6px_rgba(168,85,247,0.2)]">
                      A
                    </div>
                    <div className="px-4 py-3 rounded-2xl bg-[#0b0c16]/80 border border-purple-500/10 flex items-center gap-2">
                      <div className="flex items-center gap-1">
                        <span className="w-1.5 h-1.5 rounded-full bg-purple-400 animate-bounce" style={{ animationDelay: '0s' }} />
                        <span className="w-1.5 h-1.5 rounded-full bg-purple-400 animate-bounce" style={{ animationDelay: '0.15s' }} />
                        <span className="w-1.5 h-1.5 rounded-full bg-purple-400 animate-bounce" style={{ animationDelay: '0.3s' }} />
                      </div>
                      {activeToolStatus && (
                        <span className="text-[10px] font-mono text-purple-300/80 ml-1">
                          {activeToolStatus}
                        </span>
                      )}
                    </div>
                  </div>
                )}
                

              </div>

              {/* Status Banner when Voice is Active */}
              {isSpeaking && (
                <div className="flex items-center justify-between px-4 py-2 bg-gradient-to-r from-pink-500/15 to-purple-600/15 border border-pink-500/30 rounded-xl text-xs text-pink-300 shadow-[0_0_15px_rgba(236,72,153,0.15)] animate-pulse">
                  <div className="flex items-center gap-2.5">
                    <Volume2 className="w-4 h-4 text-pink-400 animate-bounce" />
                    <span className="font-mono text-[11px] font-bold tracking-wide uppercase text-transparent bg-clip-text bg-gradient-to-r from-pink-400 to-purple-400">
                      Alpha está hablando...
                    </span>
                  </div>
                  <button
                    onClick={() => voiceManager.stopSpeaking()}
                    className="px-2.5 py-1 bg-pink-500/20 hover:bg-pink-500/40 rounded-lg text-[10px] font-bold text-white transition-all border border-pink-500/30"
                  >
                    Detener voz
                  </button>
                </div>
              )}

              {isListening && (
                <div className="flex items-center justify-between px-4 py-2 bg-gradient-to-r from-rose-500/15 to-red-600/15 border border-rose-500/30 rounded-xl text-xs text-rose-300 shadow-[0_0_15px_rgba(244,63,94,0.15)] animate-pulse">
                  <div className="flex items-center gap-2.5">
                    <span className={`w-2.5 h-2.5 rounded-full ${speechDetectedNow ? 'bg-emerald-400 animate-ping' : 'bg-rose-500 animate-ping'}`} />
                    <span className="font-mono text-[11px] font-bold tracking-wide uppercase text-transparent bg-clip-text bg-gradient-to-r from-rose-400 to-pink-400">
                      {handsFreeVoice
                        ? (speechDetectedNow
                            ? 'Voz detectada... Alpha enviará al detectar 1s de silencio'
                            : 'Escuchando en modo Manos Libres... Habla cuando quieras')
                        : 'Grabando tu voz... Pulsa el micro para transcribir'}
                    </span>
                  </div>
                  <button
                    type="button"
                    onClick={() => {
                      shouldRearmMicRef.current = false;
                      voiceManager.stopListening();
                    }}
                    className="px-2.5 py-1 bg-rose-500/20 hover:bg-rose-500/40 rounded-lg text-[10px] font-bold text-white transition-all border border-rose-500/30"
                  >
                    {handsFreeVoice ? 'Enviar ya' : 'Listo (Transcribir)'}
                  </button>
                </div>
              )}

              {isTranscribing && (
                <div className="flex items-center justify-between px-4 py-2 bg-gradient-to-r from-cyan-500/15 to-blue-600/15 border border-cyan-500/30 rounded-xl text-xs text-cyan-300 shadow-[0_0_15px_rgba(34,211,238,0.15)] animate-pulse">
                  <div className="flex items-center gap-2.5">
                    <RefreshCw className="w-4 h-4 text-cyan-400 animate-spin" />
                    <span className="font-mono text-[11px] font-bold tracking-wide uppercase text-transparent bg-clip-text bg-gradient-to-r from-cyan-400 to-blue-400">
                      Transcribiendo mensaje de voz con IA...
                    </span>
                  </div>
                </div>
              )}

              {voiceError && (
                <div className="flex items-center justify-between gap-3 px-4 py-2.5 bg-red-500/10 border border-red-500/30 rounded-xl text-xs text-red-300">
                  <div className="flex items-center gap-2 min-w-0">
                    <AlertTriangle className="w-4 h-4 text-red-400 flex-shrink-0" />
                    <span className="truncate">{voiceError}</span>
                  </div>
                  <div className="flex items-center gap-2 flex-shrink-0">
                    {hasFailedRecording && (
                      <button
                        type="button"
                        onClick={() => voiceManager.retryLastTranscription()}
                        disabled={isTranscribing}
                        className="px-2.5 py-1 bg-amber-500/20 hover:bg-amber-500/35 border border-amber-400/40 rounded-lg text-[10px] font-mono font-bold uppercase text-amber-200 transition-all flex items-center gap-1"
                      >
                        <RefreshCw className={`w-3 h-3 ${isTranscribing ? 'animate-spin' : ''}`} />
                        Reintentar
                      </button>
                    )}
                    <button
                      type="button"
                      onClick={() => {
                        setVoiceError('');
                        setHasFailedRecording(false);
                        voiceManager.discardFailedRecording();
                      }}
                      className="p-1 text-red-300 hover:text-white transition-colors"
                      title="Descartar aviso"
                    >
                      <X className="w-3.5 h-3.5" />
                    </button>
                  </div>
                </div>
              )}

              {(attachedDocuments.length > 0 || attachmentFeedback) && (
                <div className="px-3 py-2 rounded-xl bg-[#0b0c16]/90 border border-purple-500/25 space-y-1.5">
                  {attachedDocuments.length > 0 && (
                    <div className="flex flex-wrap gap-1.5 items-center">
                      <span className="text-[9px] font-mono uppercase text-purple-300 mr-1">Adjuntos autorizados:</span>
                      {attachedDocuments.map((doc) => (
                        <span
                          key={doc.canonicalPath}
                          title={doc.canonicalPath}
                          className="px-2 py-0.5 rounded-lg bg-purple-600/20 border border-purple-500/35 text-[10px] font-mono text-white flex items-center gap-1.5"
                        >
                          <FileText className="w-3 h-3 text-purple-300" />
                          <span className="max-w-[180px] truncate">{doc.name}</span>
                          <button
                            type="button"
                            onClick={() =>
                              setAttachedDocuments((prev) =>
                                prev.filter((item) => item.canonicalPath !== doc.canonicalPath)
                              )
                            }
                            className="text-gray-400 hover:text-white"
                            title="Quitar adjunto"
                          >
                            <X className="w-3 h-3" />
                          </button>
                        </span>
                      ))}
                    </div>
                  )}
                  {attachmentFeedback && (
                    <div className="flex items-center justify-between gap-2 text-[10px] font-mono text-amber-300">
                      <span>⚠️ {attachmentFeedback}</span>
                      <button
                        type="button"
                        onClick={() => setAttachmentFeedback('')}
                        className="text-amber-200 hover:text-white"
                      >
                        <X className="w-3 h-3" />
                      </button>
                    </div>
                  )}
                </div>
              )}

              {/* Chat Interactive Input Bar */}
              <div className="relative flex items-center bg-[#0b0c16]/90 backdrop-blur border border-white/5 p-2 rounded-2xl shadow-xl gap-1">
                <button
                  type="button"
                  onClick={() => void handleAttachFilesViaDialog()}
                  title="Adjuntar documento o imagen humana (PDF, Word, Excel, CSV, TXT, PNG) para lectura puntual sin escribir rutas"
                  className="p-2.5 rounded-xl text-gray-400 hover:text-white hover:bg-white/5 transition-all"
                >
                  <Paperclip className="w-4.5 h-4.5" />
                </button>
                <button
                  type="button"
                  onClick={async () => {
                    if (isTranscribing) return;
                    if (isListening) {
                      shouldRearmMicRef.current = false;
                    }
                    await voiceManager.toggleListening();
                  }}
                  disabled={isTranscribing}
                  className={`p-2.5 rounded-xl transition-all ${
                    isListening
                      ? 'bg-rose-500/20 text-rose-400 border border-rose-500/50 shadow-[0_0_15px_rgba(244,63,94,0.4)] animate-pulse'
                      : isTranscribing
                        ? 'bg-cyan-500/10 text-cyan-400 border border-cyan-500/30'
                        : 'text-gray-400 hover:text-white hover:bg-white/5'
                  }`}
                  title={isListening ? "Detener grabación" : isTranscribing ? "Transcribiendo..." : "Hablar con Alpha"}
                >
                  <Mic className="w-4.5 h-4.5" />
                </button>
                <button
                  type="button"
                  onClick={() => setHandsFreeVoice((v) => !v)}
                  className={`px-2 py-1.5 rounded-lg text-[9px] font-mono uppercase font-bold border transition-all flex-shrink-0 ${
                    handsFreeVoice
                      ? 'bg-emerald-500/15 border-emerald-500/35 text-emerald-300'
                      : 'bg-white/[0.03] border-white/10 text-gray-500 hover:text-gray-300'
                  }`}
                  title="Si está activo, Alpha envía automáticamente tu mensaje tras 1s de silencio al terminar de hablar"
                >
                  Auto 1s
                </button>
                <button
                  type="button"
                  onClick={() => toggleContinuousVoiceSafe()}
                  className={`px-2 py-1.5 rounded-lg text-[9px] font-mono uppercase font-bold border transition-all flex-shrink-0 ${
                    continuousVoiceLoop
                      ? 'bg-purple-500/20 border-purple-500/40 text-purple-300'
                      : 'bg-white/[0.03] border-white/10 text-gray-500 hover:text-gray-300'
                  }`}
                  title="Conversación continua: tras responder Alpha, vuelve a activar el micrófono automáticamente"
                >
                  Continuo
                </button>
                <button
                  type="button"
                  onClick={() => {
                    const next = !wakeWordEnabled;
                    setWakeWordEnabled(next);
                    if (next && !userConsents.continuousListening) {
                      updateConsentsNormalized({ ...userConsents, continuousListening: true, ambientListening: true });
                    }
                    handleSaveSettings({ wakeWordEnabled: next, wakeWord: wakeWordInput.trim() || 'oye alpha' });
                  }}
                  className={`px-2 py-1.5 rounded-lg text-[9px] font-mono uppercase font-bold border transition-all flex-shrink-0 ${
                    wakeWordEnabled && userConsents.continuousListening
                      ? 'bg-cyan-500/15 border-cyan-500/35 text-cyan-300'
                      : 'bg-white/[0.03] border-white/10 text-gray-500 hover:text-gray-300'
                  }`}
                  title={`Activación por voz con palabra clave "${wakeWord}" (requiere Escucha Continua autorizada)`}
                >
                  {wakeWord}
                </button>
                <textarea
                  placeholder="Colabora con Alpha..."
                  value={inputMessage}
                  rows={Math.min(4, inputMessage.split('\n').length || 1)}
                  onChange={(e) => setInputMessage(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter' && !e.shiftKey) {
                      e.preventDefault();
                      handleSendMessage();
                    }
                  }}
                  onPaste={() => {
                    addLog("Sistema: Pegado de contenido detectado en el prompt.");
                  }}
                  onDrop={(e) => {
                    e.preventDefault();
                    e.stopPropagation();
                    setChatDragOver(false);
                    void handleDropFilesOnChat(e.dataTransfer?.files);
                  }}
                  className="flex-grow bg-transparent border-0 outline-none text-xs text-white placeholder-gray-500 px-2 py-2 resize-none max-h-24 font-sans"
                />
                <button
                  type="button"
                  onClick={() => handleSendMessage()}
                  className="p-3 bg-gradient-to-r from-blue-600 to-purple-600 text-white rounded-xl shadow-lg hover:shadow-purple-500/20 hover:scale-[1.03] transition-all duration-300"
                >
                  <Send className="w-4.5 h-4.5" />
                </button>
              </div>

              <div className="text-center">
                <span className="text-[8px] font-bold tracking-[0.2em] text-gray-600 uppercase font-mono">
                  • ALPHA DESKTOP v1.0.0 •
                </span>
              </div>
              </div>

              {/* Filesystem Explorer & Office Live Preview Column */}
              {showWorkspacePanel && (
                <div className="lg:col-span-4 flex flex-col gap-3 overflow-y-auto min-h-0 pr-1">
                  {/* Conmutador Archivos vs Vista Previa Office */}
                  <div className="flex items-center gap-1.5 p-1 bg-[#070811] border border-white/10 rounded-xl shrink-0">
                    <button
                      type="button"
                      onClick={() => setRightPaneMode('files')}
                      className={`flex-1 py-1.5 px-2.5 rounded-lg text-[10px] font-mono font-bold uppercase tracking-wider flex items-center justify-center gap-1.5 transition-all ${
                        rightPaneMode === 'files'
                          ? 'bg-purple-600/25 border border-purple-500/40 text-white'
                          : 'text-gray-400 hover:text-gray-200'
                      }`}
                    >
                      <FolderOpen className="w-3.5 h-3.5 text-purple-300" />
                      <span>Archivos</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => setRightPaneMode('preview')}
                      className={`flex-1 py-1.5 px-2.5 rounded-lg text-[10px] font-mono font-bold uppercase tracking-wider flex items-center justify-center gap-1.5 transition-all ${
                        rightPaneMode === 'preview'
                          ? 'bg-cyan-500/20 border border-cyan-500/40 text-cyan-100'
                          : 'text-gray-400 hover:text-gray-200'
                      }`}
                    >
                      <FileSpreadsheet className="w-3.5 h-3.5 text-emerald-300" />
                      <span>Vista Office</span>
                      {officePreview && (
                        <span className="w-1.5 h-1.5 rounded-full bg-emerald-400" />
                      )}
                    </button>
                  </div>

                  {rightPaneMode === 'preview' ? (
                    <div className="flex-grow min-h-[440px]">
                      <OfficePreviewPane
                        preview={officePreview}
                        loading={officePreviewLoading}
                        error={officePreviewError}
                        onRefresh={() => {
                          if (officePreview?.path) {
                            void loadOfficePreview(officePreview.path, officePreview.activeSheet, false);
                          }
                        }}
                        onSelectSheet={(sheetName) => {
                          if (officePreview?.path) {
                            void loadOfficePreview(officePreview.path, sheetName, false);
                          }
                        }}
                        onUpdateExcelCell={async (cellRef, value) => {
                          if (!officePreview?.path || !window.alphaAPI?.officeUpdateExcelCell) return;
                          const res = await window.alphaAPI.officeUpdateExcelCell({
                            targetPath: officePreview.path,
                            sheetName: officePreview.activeSheet,
                            cell: cellRef,
                            value
                          });
                          if (res?.updated) {
                            addLog(`Office Live: Celda ${cellRef} actualizada en "${officePreview.fileName}".`);
                            await loadOfficePreview(officePreview.path, officePreview.activeSheet, false);
                          } else if (res?.error) {
                            setOfficePreviewError(res.error);
                          }
                        }}
                        onAskAiChange={(promptText) => {
                          setActiveTab('chat');
                          void handleSendMessage(promptText);
                        }}
                        onOpenExternal={async (revealFolder) => {
                          if (!officePreview?.path) return;
                          const res = await window.alphaAPI?.openAuthorizedPath?.({
                            targetPath: officePreview.path,
                            revealFolder
                          });
                          if (res && !res.ok && res.error) {
                            setOfficePreviewError(res.error);
                          }
                        }}
                      />
                    </div>
                  ) : (
                    <>
                {/* Panel de exploración de archivos */}
                <div className="p-5 bg-gradient-to-b from-[#0b0c16] to-[#06060c] border border-white/5 rounded-2xl">
                  <div className="flex justify-between items-center mb-3">
                    <h3 className="text-xs font-bold text-white uppercase tracking-wider font-mono flex items-center gap-2">
                      <FolderOpen className="w-4 h-4 text-purple-400" />
                      Archivos del Workspace
                    </h3>
                    <button
                      onClick={() => loadFsDirectory(currentFsDir)}
                      className="px-2 py-0.5 bg-white/5 hover:bg-white/10 rounded text-[8px] font-bold text-gray-400 uppercase transition-all"
                    >
                      Actualizar
                    </button>
                  </div>
                  
                  <div className="flex gap-2 mb-3">
                    <input
                      type="text"
                      placeholder="Buscar en el workspace..."
                      value={fsSearchQuery}
                      onChange={(e) => handleFsSearch(e.target.value)}
                      className="w-full bg-[#05050a] border border-white/10 rounded-xl px-3 py-1.5 text-xs text-white outline-none focus:border-purple-500/50"
                    />
                  </div>

                  <div className="space-y-1.5 max-h-[200px] overflow-y-auto pr-1">
                    {fsFiles.length > 0 ? (
                      fsFiles.map((file) => {
                        const isSelected = selectedFsFile === file.path;
                        return (
                          <div
                            key={file.fileId}
                            className={`p-2.5 rounded-xl border text-[10px] font-medium flex items-center justify-between transition-all ${
                              isSelected
                                ? 'bg-purple-500/10 border-purple-500/30 text-purple-300'
                                : 'bg-white/[0.02] border-white/5 text-gray-400 hover:text-white hover:bg-white/[0.04]'
                            }`}
                          >
                            <button
                              onClick={() => handleFsFileSelect(file.path)}
                              className="flex-grow text-left truncate flex items-center gap-1.5 pr-2"
                            >
                              <FileText className="w-3.5 h-3.5 shrink-0" style={{ color: activeWorkspace?.color || '#a855f7' }} />
                              <span className="truncate">{file.path}</span>
                            </button>
                            <div className="flex items-center gap-2 shrink-0">
                              <span className="text-[7.5px] font-mono text-gray-600">{(file.size / 1024).toFixed(1)} KB</span>
                              <button
                                onClick={() => handleFsDelete(file.path)}
                                className="text-red-400/60 hover:text-red-400 transition-colors"
                              >
                                <Trash className="w-3.5 h-3.5" />
                              </button>
                            </div>
                          </div>
                        );
                      })
                    ) : (
                      <div className="p-4 text-center text-[10px] text-gray-500 font-mono">Sin archivos indexados.</div>
                    )}
                  </div>
                </div>

                {/* Visor de Contenido del Archivo */}
                <div className="p-5 bg-gradient-to-b from-[#0b0c16] to-[#06060c] border border-white/5 rounded-2xl flex flex-col flex-grow min-h-[220px]">
                  <div className="flex justify-between items-center pb-2.5 border-b border-white/5 mb-3">
                    <h3 className="text-xs font-bold text-white font-mono flex items-center gap-2 truncate pr-2">
                      <Terminal className="w-4 h-4 text-purple-400" />
                      Visor: {selectedFsFile ? selectedFsFile.split('/').pop() : 'Ninguno'}
                    </h3>
                    {selectedFsFile && (
                      <span className="text-[7px] uppercase tracking-widest font-bold px-1.5 py-0.5 bg-purple-500/10 border border-purple-500/20 text-purple-400 rounded shrink-0">
                        Nativo
                      </span>
                    )}
                  </div>

                  {docLoading ? (
                    <div className="h-32 flex items-center justify-center flex-col gap-2">
                      <span className="w-6 h-6 rounded-full border-2 border-purple-500/20 border-t-purple-500 animate-spin" />
                      <span className="text-[9px] text-gray-500 font-mono">Cargando desde Filesystem OS...</span>
                    </div>
                  ) : selectedFsFile ? (
                    <pre className="text-[9px] text-gray-300 leading-relaxed font-mono whitespace-pre-wrap select-text bg-[#030307]/70 p-3.5 rounded-xl border border-white/5 max-h-[260px] overflow-y-auto">
                      {selectedDocContent}
                    </pre>
                  ) : (
                    <div className="h-32 flex flex-col items-center justify-center text-center p-4">
                      <FileText className="w-7 h-7 text-gray-600 mb-2 animate-pulse" />
                      <p className="text-[10px] text-gray-500">Selecciona un archivo para visualizar su contenido semántico.</p>
                    </div>
                  )}
                </div>
                    </>
                  )}
              </div>
              )}
            </div>
          )}



          {/* B. WORKSPACES TAB */}
          {activeTab === 'workspaces' && (
            <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 flex-grow">
              {/* Formulario crear Workspace */}
              <div className="lg:col-span-4 p-6 bg-[#0b0c16]/50 border border-white/5 rounded-2xl flex flex-col justify-between">
                <div>
                  <h3 className="text-xs font-bold text-white uppercase tracking-wider mb-2 font-mono flex items-center gap-2">
                    <FolderOpen className="w-4.5 h-4.5 text-purple-400" />
                    Crear Workspace
                  </h3>
                  <p className="text-[10px] text-gray-500 mb-4 font-medium leading-normal">
                    Los Workspaces aíslan completamente tus memorias, archivos, objetivos y configuraciones semánticas.
                  </p>

                  <div className="space-y-3.5">
                    <div>
                      <label className="block text-[9px] font-mono tracking-wider uppercase text-gray-400 mb-1">Nombre</label>
                      <input
                        type="text"
                        value={newWsName}
                        onChange={(e) => setNewWsName(e.target.value)}
                        className="w-full bg-[#05050a] border border-white/10 rounded-xl px-3 py-2 text-xs text-white outline-none focus:border-purple-500/50"
                        placeholder="ej: Proyecto Alpha Addiction"
                      />
                    </div>

                    <div>
                      <label className="block text-[9px] font-mono tracking-wider uppercase text-gray-400 mb-1">Descripción</label>
                      <textarea
                        value={newWsDesc}
                        onChange={(e) => setNewWsDesc(e.target.value)}
                        className="w-full bg-[#05050a] border border-white/10 rounded-xl px-3 py-2 text-xs text-white outline-none focus:border-purple-500/50 h-20 resize-none"
                        placeholder="Propósito y alcance de este espacio de trabajo..."
                      />
                    </div>

                    {/* Selector de color e icono */}
                    <div className="grid grid-cols-2 gap-3">
                      <div>
                        <label className="block text-[9px] font-mono tracking-wider uppercase text-gray-400 mb-1">Color</label>
                        <input
                          type="color"
                          value={newWsColor}
                          onChange={(e) => setNewWsColor(e.target.value)}
                          className="w-full bg-[#05050a] border border-white/10 rounded-xl px-2 py-1 h-8 cursor-pointer outline-none"
                        />
                      </div>
                      <div>
                        <label className="block text-[9px] font-mono tracking-wider uppercase text-gray-400 mb-1">Icono</label>
                        <AlphaSelect
                          value={newWsIcon}
                          onChange={(val) => setNewWsIcon(val)}
                          options={[
                            { value: 'FolderOpen', label: 'Carpeta' },
                            { value: 'Sparkles', label: 'Estrellas' },
                            { value: 'Lock', label: 'Bloqueado' },
                            { value: 'Globe', label: 'Mundo' },
                            { value: 'Cpu', label: 'CPU' }
                          ]}
                        />
                      </div>
                    </div>
                  </div>
                </div>

                <button
                  onClick={handleCreateWorkspace}
                  className="w-full py-2.5 mt-5 bg-gradient-to-r from-blue-600 to-purple-600 rounded-xl text-[10px] uppercase font-bold tracking-wider hover:opacity-90 transition-all text-white flex items-center justify-center gap-1.5"
                >
                  <Plus className="w-3.5 h-3.5" />
                  Crear Workspace
                </button>
              </div>

              {/* Listado de Workspaces */}
              <div className="lg:col-span-8 p-6 bg-[#0b0c16]/50 border border-white/5 rounded-2xl flex flex-col min-h-[380px]">
                <h3 className="text-xs font-bold text-white uppercase tracking-wider mb-4 font-mono flex items-center gap-2">
                  <Database className="w-4.5 h-4.5 text-purple-400" />
                  Espacios de Trabajo Registrados
                </h3>

                <div className="grid grid-cols-1 md:grid-cols-2 gap-4 overflow-y-auto max-h-[320px] pr-1">
                  {workspaces.map((ws) => {
                    const isActive = activeWorkspace?.workspaceId === ws.workspaceId;
                    return (
                      <div
                        key={ws.workspaceId}
                        className={`p-4 rounded-2xl border transition-all duration-300 flex flex-col justify-between gap-3 bg-black/40 hover:bg-black/60 ${
                          isActive ? 'border-purple-500/40 shadow-[0_0_15px_rgba(139,92,246,0.15)]' : 'border-white/5'
                        }`}
                      >
                        <div>
                          <div className="flex items-start justify-between">
                            <div className="flex items-center gap-2.5">
                              <div
                                className="w-8 h-8 rounded-xl flex items-center justify-center text-white"
                                style={{ backgroundColor: `${ws.color}20`, border: `1px solid ${ws.color}50` }}
                              >
                                <span className="font-mono text-xs font-black" style={{ color: ws.color }}>
                                  {ws.name.substring(0, 1).toUpperCase()}
                                </span>
                              </div>
                              <div>
                                <h4 className="text-xs font-bold text-white">{ws.name}</h4>
                                <span className="text-[7.5px] font-mono text-gray-500 uppercase tracking-widest">
                                  ID: {ws.workspaceId.substring(0, 10)}
                                </span>
                              </div>
                            </div>
                            {isActive && (
                              <span className="px-1.5 py-0.5 rounded text-[7.5px] uppercase tracking-widest font-extrabold bg-purple-500/10 border border-purple-500/20 text-purple-400 font-mono">
                                Activo
                              </span>
                            )}
                          </div>
                          <p className="text-[10px] text-gray-400 mt-2 line-clamp-2 leading-relaxed">
                            {ws.description}
                          </p>
                        </div>

                        <div className="flex items-center justify-between border-t border-white/5 pt-3">
                          <div className="flex gap-2">
                            <button
                              onClick={() => handleDuplicateWorkspace(ws.workspaceId)}
                              className="px-2 py-1 bg-white/[0.02] border border-white/5 hover:bg-white/[0.05] rounded text-[8px] font-bold text-gray-400 uppercase tracking-wider transition-all"
                            >
                              Duplicar
                            </button>
                            {!isActive && (
                              <button
                                onClick={() => handleDeleteWorkspace(ws.workspaceId)}
                                className="px-2 py-1 bg-red-600/5 border border-red-500/10 hover:bg-red-600/15 rounded text-[8px] font-bold text-red-400 uppercase tracking-wider transition-all"
                              >
                                Eliminar
                              </button>
                            )}
                          </div>
                          {!isActive && (
                            <button
                              onClick={() => handleSetActiveWorkspace(ws.workspaceId)}
                              className="px-2.5 py-1 bg-gradient-to-r from-blue-600 to-purple-600 rounded text-[8px] font-bold text-white uppercase tracking-wider hover:opacity-90 transition-all"
                            >
                              Activar
                            </button>
                          )}
                        </div>
                      </div>
                    );
                  })}
                </div>
              </div>
            </div>
          )}

          {/* C. OBJECTIVES TAB */}
          {activeTab === 'objectives' && (
            <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 flex-grow">
              {/* Formulario Crear Objetivo */}
              <div className="lg:col-span-4 p-6 bg-[#0b0c16]/50 border border-white/5 rounded-2xl flex flex-col justify-between">
                <div>
                  <h3 className="text-xs font-bold text-white uppercase tracking-wider mb-2 font-mono flex items-center gap-2">
                    <CheckCircle className="w-4.5 h-4.5 text-purple-400" />
                    Crear Objetivo
                  </h3>
                  <p className="text-[10px] text-gray-500 mb-4 font-medium leading-normal">
                    Registra metas estratégicas. Goal Engine calculará automáticamente el progreso de las metas padre.
                  </p>

                  <div className="space-y-3.5">
                    <div>
                      <label className="block text-[9px] font-mono tracking-wider uppercase text-gray-400 mb-1">Título</label>
                      <input
                        type="text"
                        value={newGoalTitle}
                        onChange={(e) => setNewGoalTitle(e.target.value)}
                        className="w-full bg-[#05050a] border border-white/10 rounded-xl px-3 py-2 text-xs text-white outline-none focus:border-purple-500/50"
                        placeholder="ej: Desplegar módulo de IA"
                      />
                    </div>

                    <div>
                      <label className="block text-[9px] font-mono tracking-wider uppercase text-gray-400 mb-1">Descripción</label>
                      <textarea
                        value={newGoalDesc}
                        onChange={(e) => setNewGoalDesc(e.target.value)}
                        className="w-full bg-[#05050a] border border-white/10 rounded-xl px-3 py-2 text-xs text-white outline-none focus:border-purple-500/50 h-16 resize-none"
                        placeholder="ej: Conectar la API Key a Intelligence Orchestrator..."
                      />
                    </div>

                    {/* Grid para Prioridad y Padre */}
                    <div className="grid grid-cols-2 gap-3">
                      <div>
                        <label className="block text-[9px] font-mono tracking-wider uppercase text-gray-400 mb-1">Prioridad (1-10)</label>
                        <AlphaSelect
                          value={String(newGoalPriority)}
                          onChange={(val) => setNewGoalPriority(Number(val))}
                          options={[
                            { value: '1', label: '1 (Baja)' },
                            { value: '5', label: '5 (Media)' },
                            { value: '8', label: '8 (Alta)' },
                            { value: '10', label: '10 (Crítica)' }
                          ]}
                        />
                      </div>
                      
                      <div>
                        <label className="block text-[9px] font-mono tracking-wider uppercase text-gray-400 mb-1">Meta Padre</label>
                        <AlphaSelect
                          value={newGoalParentId}
                          onChange={(val) => setNewGoalParentId(val)}
                          options={[
                            { value: '', label: 'Ninguno' },
                            ...goals.filter(g => !g.parentId).map(g => ({ value: g.goalId, label: g.title }))
                          ]}
                        />
                      </div>
                    </div>

                    {/* Dependencias */}
                    {goals.length > 0 && (
                      <div>
                        <label className="block text-[9px] font-mono tracking-wider uppercase text-gray-400 mb-1">Depende de:</label>
                        <div className="max-h-20 overflow-y-auto border border-white/5 rounded-xl p-2 bg-[#05050a] space-y-1">
                          {goals.map(g => (
                            <label key={g.goalId} className="flex items-center gap-2 text-[9px] text-gray-400 hover:text-white cursor-pointer select-none">
                              <input
                                type="checkbox"
                                checked={newGoalDependencies.includes(g.goalId)}
                                onChange={(e) => {
                                  if (e.target.checked) {
                                    setNewGoalDependencies([...newGoalDependencies, g.goalId]);
                                  } else {
                                    setNewGoalDependencies(newGoalDependencies.filter(id => id !== g.goalId));
                                  }
                                }}
                                className="rounded bg-white/5 border-white/10 text-purple-600 focus:ring-0 focus:ring-offset-0"
                              />
                              <span className="truncate">{g.title}</span>
                            </label>
                          ))}
                        </div>
                      </div>
                    )}
                  </div>
                </div>

                <button
                  onClick={handleCreateGoal}
                  className="w-full py-2.5 mt-5 bg-gradient-to-r from-blue-600 to-purple-600 rounded-xl text-[10px] uppercase font-bold tracking-wider hover:opacity-90 transition-all text-white flex items-center justify-center gap-1.5"
                >
                  <Plus className="w-3.5 h-3.5" />
                  Crear Objetivo
                </button>
              </div>

              {/* Listado de Objetivos */}
              <div className="lg:col-span-8 p-6 bg-[#0b0c16]/50 border border-white/5 rounded-2xl flex flex-col min-h-[380px]">
                <h3 className="text-xs font-bold text-white uppercase tracking-wider mb-4 font-mono flex items-center gap-2">
                  <Database className="w-4.5 h-4.5 text-purple-400" />
                  Objetivos del Workspace
                </h3>

                <div className="space-y-3.5 overflow-y-auto max-h-[420px] pr-1">
                  {goals.length > 0 ? (
                    goals.map((goal) => {
                      const parent = goals.find(g => g.goalId === goal.parentId);
                      return (
                        <div
                          key={goal.goalId}
                          className={`p-4 rounded-2xl border transition-all duration-300 flex flex-col gap-3 bg-black/40 hover:bg-black/60 ${
                            goal.status === 'Completed' ? 'border-emerald-500/20 shadow-[0_0_15px_rgba(16,185,129,0.05)]' :
                            goal.status === 'Blocked' ? 'border-red-500/20 shadow-[0_0_15px_rgba(239,68,68,0.05)]' :
                            'border-white/5'
                          }`}
                        >
                          <div className="flex justify-between items-start gap-4">
                            <div>
                              <div className="flex items-center gap-2 mb-1">
                                <h4 className="text-xs font-bold text-white">{goal.title}</h4>
                                <span className={`px-1.5 py-0.2 rounded text-[7px] uppercase tracking-widest font-black ${
                                  goal.priority >= 8 ? 'bg-red-500/10 text-red-400 border border-red-500/20' :
                                  goal.priority >= 5 ? 'bg-amber-500/10 text-amber-400 border border-amber-500/20' :
                                  'bg-zinc-500/10 text-zinc-400 border border-zinc-500/20'
                                }`}>
                                  P{goal.priority}
                                </span>
                              </div>
                              <p className="text-[10px] text-gray-400 leading-relaxed">{goal.description}</p>
                              {parent && (
                                <span className="text-[8px] font-mono text-purple-400 bg-purple-500/10 px-1 py-0.2 rounded mt-1.5 inline-block">
                                  Hijo de: {parent.title}
                                </span>
                              )}
                            </div>

                            <div className="flex items-center gap-2">
                              <span className={`px-2 py-0.5 rounded text-[8px] uppercase tracking-wider font-extrabold ${
                                goal.status === 'Completed' ? 'bg-emerald-500/10 border border-emerald-500/20 text-emerald-400' :
                                goal.status === 'Active' ? 'bg-blue-500/10 border border-blue-500/20 text-blue-400 animate-pulse' :
                                goal.status === 'Blocked' ? 'bg-red-500/10 border border-red-500/20 text-red-400' :
                                'bg-zinc-500/10 border border-zinc-500/20 text-zinc-400'
                              }`}>
                                {goal.status === 'Completed' ? 'Completado' :
                                 goal.status === 'Active' ? 'Activo' :
                                 goal.status === 'Blocked' ? 'Bloqueado' :
                                 goal.status}
                              </span>
                            </div>
                          </div>

                          {/* Barra de progreso */}
                          <div>
                            <div className="flex justify-between items-center text-[9px] font-mono text-gray-500 mb-1">
                              <span>Progreso Real</span>
                              <span>{goal.progress}%</span>
                            </div>
                            <div className="w-full bg-white/5 h-1.5 rounded-full overflow-hidden">
                              <div
                                className="bg-gradient-to-r from-blue-500 to-purple-500 h-full rounded-full transition-all duration-500"
                                style={{ width: `${goal.progress}%` }}
                              />
                            </div>
                          </div>

                          {/* Acciones */}
                          <div className="flex items-center justify-between border-t border-white/5 pt-3 mt-1 text-[9px] font-mono">
                            <div className="flex gap-2">
                              {goal.status !== 'Completed' && (
                                <>
                                  <button
                                    onClick={() => handleUpdateGoalProgress(goal.goalId, Math.min(100, goal.progress + 10))}
                                    className="px-2 py-1 bg-white/5 hover:bg-white/10 rounded border border-white/5 text-gray-300 font-bold"
                                  >
                                    +10%
                                  </button>
                                  {goal.status === 'Active' ? (
                                    <button
                                      onClick={() => handleUpdateGoalStatus(goal.goalId, 'Paused')}
                                      className="px-2 py-1 bg-amber-500/10 hover:bg-amber-500/15 border border-amber-500/20 text-amber-400 rounded"
                                    >
                                      Pausar
                                    </button>
                                  ) : (
                                    goal.status !== 'Blocked' && (
                                      <button
                                        onClick={() => handleUpdateGoalStatus(goal.goalId, 'Active')}
                                        className="px-2 py-1 bg-blue-500/10 hover:bg-blue-500/15 border border-blue-500/20 text-blue-400 rounded"
                                      >
                                        Activar
                                      </button>
                                    )
                                  )}
                                  <button
                                    onClick={() => handleUpdateGoalStatus(goal.goalId, 'Completed')}
                                    className="px-2.5 py-1 bg-emerald-500/15 hover:bg-emerald-500/20 border border-emerald-500/30 text-emerald-400 rounded font-bold"
                                  >
                                    Completar
                                  </button>
                                </>
                              )}
                            </div>
                            <button
                              onClick={() => handleDeleteGoal(goal.goalId)}
                              className="text-red-400/60 hover:text-red-400 font-bold transition-colors"
                            >
                              Eliminar
                            </button>
                          </div>
                        </div>
                      );
                    })
                  ) : (
                    <div className="h-32 flex flex-col items-center justify-center text-center p-4">
                      <CheckCircle className="w-8 h-8 text-gray-600 mb-2 animate-pulse" />
                      <p className="text-[10px] text-gray-500">Sin objetivos en este workspace. Registra uno a la izquierda.</p>
                    </div>
                  )}
                </div>
              </div>
            </div>
          )}

          {/* PLANNER TAB */}
          {activeTab === 'planner' && (
            <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 flex-grow">
              {/* Formulario Generar Plan */}
              <div className="lg:col-span-4 p-6 bg-[#0b0c16]/50 border border-white/5 rounded-2xl flex flex-col justify-between">
                <div>
                  <h3 className="text-xs font-bold text-white uppercase tracking-wider mb-2 font-mono flex items-center gap-2">
                    <Calendar className="w-4.5 h-4.5 text-purple-400" />
                    Generar Plan
                  </h3>
                  <p className="text-[10px] text-gray-500 mb-4 font-medium leading-normal">
                    Descompón un objetivo estratégico en pasos ejecutables lineales. Planner OS estructurará las tareas automáticamente.
                  </p>

                  <div className="space-y-3.5">
                    <div>
                      <label className="block text-[9px] font-mono tracking-wider uppercase text-gray-400 mb-1">Selecciona el Objetivo</label>
                      <AlphaSelect
                        value={newPlanGoalId}
                        onChange={(val) => setNewPlanGoalId(val)}
                        options={[
                          { value: '', label: 'Selecciona...' },
                          ...goals.filter(g => !plans.some(p => p.goalId === g.goalId)).map(g => ({ value: g.goalId, label: g.title }))
                        ]}
                      />
                    </div>
                  </div>
                </div>

                <button
                  onClick={handleCreatePlan}
                  className="w-full py-2.5 mt-5 bg-gradient-to-r from-blue-600 to-purple-600 rounded-xl text-[10px] uppercase font-bold tracking-wider hover:opacity-90 transition-all text-white flex items-center justify-center gap-1.5"
                >
                  <Plus className="w-3.5 h-3.5" />
                  Generar Secuencia
                </button>
              </div>

              {/* Listado de Planes */}
              <div className="lg:col-span-8 p-6 bg-[#0b0c16]/50 border border-white/5 rounded-2xl flex flex-col min-h-[380px]">
                <h3 className="text-xs font-bold text-white uppercase tracking-wider mb-4 font-mono flex items-center gap-2">
                  <Layers className="w-4.5 h-4.5 text-purple-400" />
                  Planes de Ejecución Activos
                </h3>

                <div className="space-y-4 overflow-y-auto max-h-[420px] pr-1">
                  {plans.length > 0 ? (
                    plans.map((plan) => (
                      <div
                        key={plan.planId}
                        className="p-4 rounded-2xl border border-white/5 bg-black/40 hover:bg-black/60 transition-all flex flex-col gap-3"
                      >
                        <div className="flex justify-between items-start">
                          <div>
                            <h4 className="text-xs font-bold text-white font-mono">{plan.title}</h4>
                            <p className="text-[10px] text-gray-500 leading-relaxed mt-0.5">{plan.description}</p>
                          </div>
                          <div className="flex items-center gap-2">
                            <span className={`px-2 py-0.5 rounded text-[8px] uppercase tracking-wider font-extrabold ${
                              plan.status === 'Completed' ? 'bg-emerald-500/10 border border-emerald-500/20 text-emerald-400' :
                              'bg-blue-500/10 border border-blue-500/20 text-blue-400 animate-pulse'
                            }`}>
                              {plan.status}
                            </span>
                            <button
                              onClick={() => handleDeletePlan(plan.planId)}
                              className="text-red-400/60 hover:text-red-400 text-[9px] font-bold font-mono transition-colors ml-2"
                            >
                              Eliminar
                            </button>
                          </div>
                        </div>

                        {/* Pasos secuenciales */}
                        <div className="border-t border-white/5 pt-3 space-y-2">
                          <span className="text-[8px] font-mono tracking-widest text-purple-400 uppercase font-bold block mb-1">Secuencia de Pasos:</span>
                          {plan.steps.map((step: any) => (
                            <div
                              key={step.stepId}
                              className="p-3 rounded-xl bg-white/[0.01] border border-white/5 flex justify-between items-center text-[10px] hover:bg-white/[0.02]"
                            >
                              <div className="truncate pr-4">
                                <div className="flex items-center gap-2 mb-0.5">
                                  <span className="w-4 h-4 rounded-full bg-white/5 border border-white/10 flex items-center justify-center text-[8px] font-bold text-gray-400 shrink-0 font-mono">
                                    {step.order}
                                  </span>
                                  <span className="font-bold text-white truncate">{step.title}</span>
                                </div>
                                <p className="text-[9px] text-gray-500 truncate pl-6">{step.description}</p>
                              </div>

                              <div className="flex items-center gap-3 shrink-0">
                                <span className={`px-1.5 py-0.2 rounded text-[7px] uppercase font-bold tracking-widest ${
                                  step.status === 'Completed' ? 'bg-emerald-500/10 text-emerald-400 border border-emerald-500/20' :
                                  step.status === 'Ready' ? 'bg-blue-500/10 text-blue-400 border border-blue-500/20 animate-pulse' :
                                  'bg-zinc-500/10 text-zinc-400 border border-zinc-500/20'
                                }`}>
                                  {step.status}
                                </span>
                                
                                {step.status !== 'Completed' && (
                                  <div className="flex gap-1.5">
                                    <button
                                      onClick={() => handleUpdateStepStatus(plan.planId, step.stepId, 'Completed')}
                                      className="px-2 py-0.5 bg-emerald-500/10 hover:bg-emerald-500/15 border border-emerald-500/20 text-emerald-400 rounded text-[8px] font-bold"
                                    >
                                      Listo
                                    </button>
                                    <button
                                      onClick={() => handleUpdateStepStatus(plan.planId, step.stepId, 'Failed')}
                                      className="px-2 py-0.5 bg-red-500/10 hover:bg-red-500/15 border border-red-500/20 text-red-400 rounded text-[8px] font-bold"
                                    >
                                      Fallo
                                    </button>
                                  </div>
                                )}
                              </div>
                            </div>
                          ))}
                        </div>
                      </div>
                    ))
                  ) : (
                    <div className="h-32 flex flex-col items-center justify-center text-center p-4">
                      <Calendar className="w-8 h-8 text-gray-600 mb-2 animate-pulse" />
                      <p className="text-[10px] text-gray-500">Sin planes de ejecución en este workspace. Genera uno a la izquierda.</p>
                    </div>
                  )}
                </div>
              </div>
            </div>
          )}

          {/* D. AGENTS TAB */}
          {activeTab === 'agents' && (
            <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
              {/* Simulador de Acciones */}
              <div className="lg:col-span-5 p-6 bg-[#0b0c16]/50 border border-white/5 rounded-2xl flex flex-col justify-between">
                <div>
                  <h3 className="text-xs font-bold text-white uppercase tracking-wider mb-2 font-mono flex items-center gap-2">
                    <Terminal className="w-4.5 h-4.5 text-purple-400" />
                    Action OS: Simulador de Acciones
                  </h3>
                  <p className="text-[10px] text-gray-500 mb-4 font-medium leading-normal">
                    Despacha transacciones simuladas al motor unificado de ejecución. Las acciones se encolarán según su prioridad.
                  </p>

                  <div className="space-y-3.5">
                    {/* Nombre */}
                    <div>
                      <label className="block text-[9px] font-mono tracking-wider uppercase text-gray-400 mb-1">Nombre de la Acción</label>
                      <input
                        type="text"
                        value={simName}
                        onChange={(e) => setSimName(e.target.value)}
                        className="w-full bg-[#05050a] border border-white/10 rounded-xl px-3 py-2 text-xs text-white outline-none focus:border-purple-500/50"
                        placeholder="ej: Guardar documentación"
                      />
                    </div>

                    {/* Grid para Categoría y Prioridad */}
                    <div className="grid grid-cols-2 gap-3">
                      <div>
                        <label className="block text-[9px] font-mono tracking-wider uppercase text-gray-400 mb-1">Categoría</label>
                        <AlphaSelect
                          value={simCategory}
                          onChange={(val) => {
                            setSimCategory(val);
                            if (val === 'filesystem') setSimName('Escribir README.md en Workspace');
                            if (val === 'browser') setSimName('Navegar y raspar docs/PROJECT_GENESIS');
                            if (val === 'notification') setSimName('Disparar alerta push al escritorio');
                            if (val === 'clipboard') setSimName('Copiar portapapeles');
                            if (val === 'shell') setSimName('Ejecutar comando git status');
                          }}
                          options={[
                            { value: 'filesystem', label: 'Filesystem' },
                            { value: 'browser', label: 'Browser' },
                            { value: 'notification', label: 'Notification' },
                            { value: 'clipboard', label: 'Clipboard' },
                            { value: 'shell', label: 'Shell Command' }
                          ]}
                        />
                      </div>

                      <div>
                        <label className="block text-[9px] font-mono tracking-wider uppercase text-gray-400 mb-1">Prioridad (1-10)</label>
                        <AlphaSelect
                          value={String(simPriority)}
                          onChange={(val) => setSimPriority(Number(val))}
                          options={[
                            { value: '1', label: '1 (Baja)' },
                            { value: '5', label: '5 (Media)' },
                            { value: '8', label: '8 (Alta)' },
                            { value: '10', label: '10 (Crítica)' }
                          ]}
                        />
                      </div>
                    </div>

                    {/* Timeout */}
                    <div>
                      <label className="block text-[9px] font-mono tracking-wider uppercase text-gray-400 mb-1">Límite de Tiempo (TimeoutMs)</label>
                      <AlphaSelect
                        value={String(simTimeout)}
                        onChange={(val) => setSimTimeout(Number(val))}
                        options={[
                          { value: '1000', label: '1 segundo (Provoca Timeout)' },
                          { value: '5000', label: '5 segundos (Normal)' },
                          { value: '15000', label: '15 segundos (Largo)' }
                        ]}
                      />
                    </div>
                  </div>
                </div>

                <button
                  onClick={handleDispatchSimulatedAction}
                  className="w-full py-2.5 mt-5 bg-gradient-to-r from-blue-600 to-purple-600 rounded-xl text-[10px] uppercase font-bold tracking-wider hover:opacity-90 transition-all text-white flex items-center justify-center gap-1.5"
                >
                  <Send className="w-3.5 h-3.5" />
                  Despachar a Action OS
                </button>
              </div>

              {/* Monitor de Cola y Ejecución */}
              <div className="lg:col-span-7 p-6 bg-[#0b0c16]/50 border border-white/5 rounded-2xl flex flex-col justify-between min-h-[360px]">
                <div className="flex-grow flex flex-col">
                  <div className="flex justify-between items-center mb-3">
                    <h3 className="text-xs font-bold text-white uppercase tracking-wider font-mono flex items-center gap-2">
                      <Layers className="w-4.5 h-4.5 text-purple-400" />
                      Cola de Acciones Activa
                    </h3>
                    <span className="text-[8px] font-mono text-gray-500 bg-white/5 border border-white/5 rounded px-1.5 py-0.5 uppercase">
                      Límite Concurrencia: 2
                    </span>
                  </div>

                  {/* Listado de acciones activas */}
                  <div className="space-y-2.5 flex-grow overflow-y-auto max-h-[220px] pr-1">
                    {actionQueue.length > 0 ? (
                      actionQueue.map((act) => (
                        <div key={act.actionId} className="p-3 rounded-xl bg-black/45 border border-white/5 flex items-center justify-between gap-3 text-[10px] font-mono hover:bg-black/60 transition-all">
                          <div className="flex-grow min-w-0">
                            <div className="flex items-center gap-2 mb-1">
                              <span className="text-white font-bold truncate block">{act.name}</span>
                              <span className="text-[7.5px] uppercase tracking-widest text-purple-400 bg-purple-500/10 border border-purple-500/20 px-1 py-0.2 rounded shrink-0">
                                P5
                              </span>
                            </div>
                            <div className="flex items-center gap-3 text-[8.5px] text-gray-500">
                              <span>ID: {act.actionId.substring(0, 10)}</span>
                              <span>Ejecutor: {act.executorId}</span>
                            </div>
                          </div>
                          <div className="flex items-center gap-3 shrink-0">
                            {/* Estados */}
                            <span className={`px-2 py-0.5 rounded text-[8px] uppercase tracking-wider font-extrabold ${
                              act.status === 'Running' ? 'bg-blue-500/10 border border-blue-500/20 text-blue-400 animate-pulse' :
                              act.status === 'Validating' ? 'bg-amber-500/10 border border-amber-500/20 text-amber-400' :
                              'bg-zinc-500/10 border border-zinc-500/20 text-zinc-400'
                            }`}>
                              {act.status === 'Running' ? 'Ejecutando' : 
                               act.status === 'Validating' ? 'Validando' :
                               act.status}
                            </span>
                            {(act.status === 'Pending' || act.status === 'Running' || act.status === 'Queued') && (
                              <button
                                onClick={() => handleCancelAction(act.actionId)}
                                className="px-2 py-1 bg-red-600/10 hover:bg-red-600/20 border border-red-500/20 text-red-400 rounded text-[8px] font-bold uppercase transition-all"
                              >
                                Abortar
                              </button>
                            )}
                          </div>
                        </div>
                      ))
                    ) : (
                      <div className="h-28 flex flex-col items-center justify-center text-center">
                        <span className="text-[10px] text-gray-600 font-mono">Sin acciones en la cola activa. Despacha una a la izquierda.</span>
                      </div>
                    )}
                  </div>

                  {/* Historial de Acciones */}
                  <div className="border-t border-white/5 mt-4 pt-3 shrink-0">
                    <h4 className="text-[9px] font-bold text-gray-500 uppercase tracking-widest font-mono mb-2">Historial de Ejecuciones Recientes</h4>
                    <div className="space-y-1.5 max-h-24 overflow-y-auto pr-1">
                      {actionHistory.length > 0 ? (
                        actionHistory.slice().reverse().map((act) => (
                          <div key={act.actionId} className="flex justify-between items-center text-[9px] font-mono text-gray-400">
                            <span className="truncate max-w-[280px]">{act.name}</span>
                            <div className="flex gap-2.5 items-center shrink-0">
                              <span className={
                                act.status === 'Completed' ? 'text-emerald-400 font-bold' :
                                act.status === 'Cancelled' ? 'text-zinc-500' : 'text-red-400 font-bold'
                              }>
                                {act.status === 'Completed' ? 'OK' : 
                                 act.status === 'Cancelled' ? 'Cancelada' : 'Error'}
                              </span>
                              <span className="text-gray-600">
                                {act.result?.endTime ? act.result.endTime.split('T')[1].substring(0, 8) : ''}
                              </span>
                            </div>
                          </div>
                        ))
                      ) : (
                        <span className="text-[9px] text-gray-600 font-mono">Historial vacío.</span>
                      )}
                    </div>
                  </div>
                </div>
              </div>
            </div>
          )}

          {/* E. MARKETPLACE TAB */}
          {activeTab === 'marketplace' && (
            <div className="space-y-6">
              <div className="p-6 bg-[#0b0c16]/50 border border-white/5 rounded-2xl">
                <div className="flex flex-wrap items-center justify-between gap-2 mb-2">
                  <h3 className="text-xs font-bold text-white uppercase tracking-wider font-mono flex items-center gap-2">
                    <Globe className="w-4.5 h-4.5 text-blue-400" />
                    Marketplace de Plugins y Conectores
                  </h3>
                  <span
                    className={`text-[9px] font-mono font-bold uppercase tracking-wider px-2.5 py-1 rounded-full border ${
                      (notionState.configured && notionState.enabled) ||
                      (googleState.configured && googleState.enabled) ||
                      (vscodeState.enabled && vscodeState.connected) ||
                      (isDiscordOwnerView && discordState.configured && discordState.enabled)
                        ? 'bg-emerald-500/10 border-emerald-500/25 text-emerald-300'
                        : 'bg-purple-500/10 border-purple-500/25 text-purple-300'
                    }`}
                  >
                    {[
                      notionState.configured && notionState.enabled ? 'Notion' : null,
                      googleState.configured && googleState.enabled ? 'Google' : null,
                      vscodeState.enabled && vscodeState.connected ? 'VS Code MCP' : null,
                      isDiscordOwnerView && discordState.configured && discordState.enabled ? 'Discord Personal' : null
                    ]
                      .filter(Boolean)
                      .join(' + ') || '3 Conectores Reales Disponibles'}
                  </span>
                </div>
                <p className="text-[11px] text-gray-500 mb-5 font-medium">
                  Activa conectores certificados para ampliar el Capability Registry y dar nuevas habilidades reales a Alpha en chat, voz y código.
                </p>

                <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
                  {/* Card 1: Web Scraper */}
                  <div className="p-4 rounded-xl bg-white/[0.01] border border-white/5 hover:bg-white/[0.02] transition-all flex flex-col justify-between min-h-[164px]">
                    <div>
                      <div className="flex justify-between items-start gap-2">
                        <h4 className="text-xs font-bold text-white font-mono leading-tight">Web Scraper API</h4>
                        <span className="text-[8px] font-mono uppercase tracking-wider px-1.5 py-0.5 rounded bg-emerald-500/10 border border-emerald-500/20 text-emerald-300 shrink-0">
                          Nativo
                        </span>
                      </div>
                      <span className="text-[8px] font-mono text-gray-500">por OpenGenesis</span>
                      <p className="text-[9px] text-gray-400 mt-2 font-medium leading-normal">
                        Lectura y extracción de contenido semántico de páginas web públicas.
                      </p>
                    </div>
                    <button
                      type="button"
                      disabled
                      className="w-full py-1.5 mt-3 rounded-lg text-[9px] font-bold uppercase tracking-wider bg-emerald-500/10 border border-emerald-500/20 text-emerald-400 cursor-default"
                    >
                      Activo de serie
                    </button>
                  </div>

                  {/* Card 2: File Controller */}
                  <div className="p-4 rounded-xl bg-white/[0.01] border border-white/5 hover:bg-white/[0.02] transition-all flex flex-col justify-between min-h-[164px]">
                    <div>
                      <div className="flex justify-between items-start gap-2">
                        <h4 className="text-xs font-bold text-white font-mono leading-tight">File Controller</h4>
                        <span className="text-[8px] font-mono uppercase tracking-wider px-1.5 py-0.5 rounded bg-emerald-500/10 border border-emerald-500/20 text-emerald-300 shrink-0">
                          Nativo
                        </span>
                      </div>
                      <span className="text-[8px] font-mono text-gray-500">por OpenGenesis</span>
                      <p className="text-[9px] text-gray-400 mt-2 font-medium leading-normal">
                        Escritura y lectura segura de archivos locales en tu workspace.
                      </p>
                    </div>
                    <button
                      type="button"
                      disabled
                      className="w-full py-1.5 mt-3 rounded-lg text-[9px] font-bold uppercase tracking-wider bg-emerald-500/10 border border-emerald-500/20 text-emerald-400 cursor-default"
                    >
                      Activo de serie
                    </button>
                  </div>

                  {/* Card 3: Notion Sync REAL */}
                  <div
                    className={`p-4 rounded-xl border transition-all flex flex-col justify-between min-h-[164px] ${
                      notionState.configured && notionState.enabled
                        ? 'bg-emerald-500/[0.04] border-emerald-500/30'
                        : 'bg-purple-500/[0.04] border-purple-500/25 hover:border-purple-400/40'
                    }`}
                  >
                    <div>
                      <div className="flex justify-between items-start gap-2">
                        <h4 className="text-xs font-bold text-white font-mono leading-tight">Notion Sync</h4>
                        <span
                          className={`text-[8px] font-mono uppercase tracking-wider px-1.5 py-0.5 rounded border shrink-0 ${
                            notionState.configured && notionState.enabled
                              ? 'bg-emerald-500/15 border-emerald-500/30 text-emerald-300'
                              : 'bg-purple-500/15 border-purple-500/30 text-purple-200'
                          }`}
                        >
                          {notionState.configured && notionState.enabled ? 'Conectado' : 'Disponible'}
                        </span>
                      </div>
                      <span className="text-[8px] font-mono text-gray-500">por OpenGenesis · API v1</span>
                      <p className="text-[9px] text-gray-300 mt-2 font-medium leading-normal">
                        Busca, lee y crea tareas, notas o reuniones en tus páginas y tableros de Notion.
                      </p>
                    </div>
                    <button
                      type="button"
                      onClick={() => setShowNotionConfig((v) => !v)}
                      className={`w-full py-1.5 mt-3 rounded-lg text-[9px] font-bold uppercase tracking-wider transition-all ${
                        notionState.configured && notionState.enabled
                          ? 'bg-emerald-600/25 hover:bg-emerald-600/40 border border-emerald-400/30 text-emerald-200'
                          : 'bg-purple-600 hover:bg-purple-500 text-white shadow-[0_0_12px_rgba(147,51,234,0.3)]'
                      }`}
                    >
                      {showNotionConfig
                        ? 'Ocultar configuración'
                        : notionState.configured && notionState.enabled
                        ? 'Gestionar Notion'
                        : 'Conectar Notion'}
                    </button>
                  </div>

                  {/* Card 4: Google Workspace Sync REAL (Calendar + Gmail + Avisos) */}
                  <div
                    className={`p-4 rounded-xl border transition-all flex flex-col justify-between min-h-[164px] ${
                      googleState.configured && googleState.enabled
                        ? 'bg-emerald-500/[0.04] border-emerald-500/30'
                        : 'bg-blue-500/[0.04] border-blue-500/25 hover:border-blue-400/40'
                    }`}
                  >
                    <div>
                      <div className="flex justify-between items-start gap-2">
                        <h4 className="text-xs font-bold text-white font-mono leading-tight">Google Calendar &amp; Gmail</h4>
                        <span
                          className={`text-[8px] font-mono uppercase tracking-wider px-1.5 py-0.5 rounded border shrink-0 ${
                            googleState.configured && googleState.enabled
                              ? 'bg-emerald-500/15 border-emerald-500/30 text-emerald-300'
                              : 'bg-blue-500/15 border-blue-500/30 text-blue-200'
                          }`}
                        >
                          {googleState.configured && googleState.enabled ? 'Conectado' : 'Disponible'}
                        </span>
                      </div>
                      <span className="text-[8px] font-mono text-gray-500">por OpenGenesis · OAuth 2.0</span>
                      <p className="text-[9px] text-gray-300 mt-2 font-medium leading-normal">
                        Agenda citas/reuniones con avisos en móvil y voz en Alpha, lee correos y envía con confirmación.
                      </p>
                    </div>
                    <button
                      type="button"
                      onClick={() => setShowGoogleConfig((v) => !v)}
                      className={`w-full py-1.5 mt-3 rounded-lg text-[9px] font-bold uppercase tracking-wider transition-all ${
                        googleState.configured && googleState.enabled
                          ? 'bg-emerald-600/25 hover:bg-emerald-600/40 border border-emerald-400/30 text-emerald-200'
                          : 'bg-blue-600 hover:bg-blue-500 text-white shadow-[0_0_12px_rgba(37,99,235,0.3)]'
                      }`}
                    >
                      {showGoogleConfig
                        ? 'Ocultar configuración'
                        : googleState.configured && googleState.enabled
                        ? 'Gestionar Google'
                        : 'Conectar Google'}
                    </button>
                  </div>

                  {/* Card 5: VS Code Bridge (MCP) */}
                  <div
                    className={`p-4 rounded-xl border transition-all flex flex-col justify-between min-h-[164px] ${
                      vscodeState.enabled && vscodeState.connected
                        ? 'bg-emerald-500/[0.04] border-emerald-500/30'
                        : 'bg-cyan-500/[0.04] border-cyan-500/25 hover:border-cyan-400/40'
                    }`}
                  >
                    <div>
                      <div className="flex justify-between items-start gap-2">
                        <h4 className="text-xs font-bold text-white font-mono leading-tight">VS Code (MCP)</h4>
                        <span
                          className={`text-[8px] font-mono uppercase tracking-wider px-1.5 py-0.5 rounded border shrink-0 ${
                            vscodeState.enabled && vscodeState.connected
                              ? 'bg-emerald-500/15 border-emerald-500/30 text-emerald-300'
                              : vscodeState.enabled
                              ? 'bg-amber-500/15 border-amber-500/30 text-amber-200'
                              : 'bg-cyan-500/15 border-cyan-500/30 text-cyan-200'
                          }`}
                        >
                          {vscodeState.enabled && vscodeState.connected
                            ? 'Conectado'
                            : vscodeState.enabled
                            ? 'Esperando IDE'
                            : 'Disponible'}
                        </span>
                      </div>
                      <span className="text-[8px] font-mono text-gray-500">por OpenGenesis · MCP 127.0.0.1</span>
                      <p className="text-[9px] text-gray-300 mt-2 font-medium leading-normal">
                        Ve tu archivo abierto, cursor y errores en VS Code, y edita código con parches seguros bajo confirmación.
                      </p>
                    </div>
                    <button
                      type="button"
                      onClick={() => setShowVscodeConfig((v) => !v)}
                      className={`w-full py-1.5 mt-3 rounded-lg text-[9px] font-bold uppercase tracking-wider transition-all ${
                        vscodeState.enabled && vscodeState.connected
                          ? 'bg-emerald-600/25 hover:bg-emerald-600/40 border border-emerald-400/30 text-emerald-200'
                          : 'bg-cyan-600 hover:bg-cyan-500 text-white shadow-[0_0_12px_rgba(8,145,178,0.3)]'
                      }`}
                    >
                      {showVscodeConfig
                        ? 'Ocultar configuración'
                        : vscodeState.enabled
                        ? 'Gestionar VS Code'
                        : 'Conectar VS Code'}
                    </button>
                  </div>

                  {/* Card 5B: WhatsApp Business Cloud API (Meta) */}
                  <div
                    className={`p-4 rounded-xl border transition-all flex flex-col justify-between min-h-[164px] ${
                      whatsappCloudState.configured && whatsappCloudState.enabled
                        ? 'bg-emerald-500/[0.04] border-emerald-500/30'
                        : 'bg-emerald-500/[0.03] border-emerald-500/20 hover:border-emerald-400/40'
                    }`}
                  >
                    <div>
                      <div className="flex justify-between items-start gap-2">
                        <h4 className="text-xs font-bold text-white font-mono leading-tight">
                          WhatsApp Cloud API
                        </h4>
                        <span
                          className={`text-[8px] font-mono uppercase tracking-wider px-1.5 py-0.5 rounded border shrink-0 ${
                            whatsappCloudState.configured && whatsappCloudState.enabled
                              ? 'bg-emerald-500/15 border-emerald-500/30 text-emerald-300'
                              : 'bg-emerald-500/15 border-emerald-500/30 text-emerald-200'
                          }`}
                        >
                          {whatsappCloudState.configured && whatsappCloudState.enabled ? 'Conectado' : 'Meta Oficial'}
                        </span>
                      </div>
                      <span className="text-[8px] font-mono text-gray-500">Envíos empresa + adjuntos PDF</span>
                      <p className="text-[9px] text-gray-300 mt-2 font-medium leading-normal">
                        Envía presupuestos PDF y avisos por WhatsApp desde PC o Android bajo confirmación explícita.
                      </p>
                    </div>
                    <button
                      type="button"
                      onClick={() => setShowWhatsappCloudConfig((v) => !v)}
                      className="w-full py-1.5 mt-3 rounded-lg text-[9px] font-bold uppercase tracking-wider transition-all bg-emerald-600/80 hover:bg-emerald-500 text-white"
                    >
                      {showWhatsappCloudConfig
                        ? 'Ocultar configuración'
                        : whatsappCloudState.configured
                        ? 'Gestionar WhatsApp API'
                        : 'Conectar WhatsApp API'}
                    </button>
                  </div>

                  {/* Card 6 (SOLO PROPIETARIO): Discord Bot Personal */}
                  {isDiscordOwnerView && (
                    <div
                      className={`p-4 rounded-xl border transition-all flex flex-col justify-between min-h-[164px] ${
                        discordState.configured && discordState.enabled
                          ? 'bg-emerald-500/[0.04] border-emerald-500/30'
                          : 'bg-indigo-500/[0.06] border-indigo-500/30 hover:border-indigo-400/50'
                      }`}
                    >
                      <div>
                        <div className="flex justify-between items-start gap-2">
                          <h4 className="text-xs font-bold text-white font-mono leading-tight">
                            Discord Bot
                          </h4>
                          <span
                            className={`text-[8px] font-mono uppercase tracking-wider px-1.5 py-0.5 rounded border shrink-0 ${
                              discordState.configured && discordState.enabled
                                ? 'bg-emerald-500/15 border-emerald-500/30 text-emerald-300'
                                : 'bg-indigo-500/20 border-indigo-500/35 text-indigo-200'
                            }`}
                          >
                            {discordState.configured && discordState.enabled ? 'Conectado' : 'Personal'}
                          </span>
                        </div>
                        <span className="text-[8px] font-mono text-indigo-300/80">
                          Uso privado propietario · API v10
                        </span>
                        <p className="text-[9px] text-gray-300 mt-2 font-medium leading-normal">
                          Estructura y crea servidores profesionales en Discord (roles, permisos, categorías, canales y embeds fijados).
                        </p>
                      </div>
                      <button
                        type="button"
                        onClick={() => setShowDiscordConfig((v) => !v)}
                        className={`w-full py-1.5 mt-3 rounded-lg text-[9px] font-bold uppercase tracking-wider transition-all ${
                          discordState.configured && discordState.enabled
                            ? 'bg-emerald-600/25 hover:bg-emerald-600/40 border border-emerald-400/30 text-emerald-200'
                            : 'bg-indigo-600 hover:bg-indigo-500 text-white shadow-[0_0_12px_rgba(99,102,241,0.3)]'
                        }`}
                      >
                        {showDiscordConfig
                          ? 'Ocultar configuración'
                          : discordState.configured && discordState.enabled
                          ? `Gestionar Bot (${discordState.guildsCount})`
                          : 'Conectar Bot Discord'}
                      </button>
                    </div>
                  )}
                </div>

                {/* Panel interactivo de configuración de Notion Sync */}
                {(showNotionConfig || notionState.configured) && (
                  <div className="mt-6 p-5 rounded-2xl bg-[#070811]/80 border border-purple-500/20 space-y-4">
                    <div className="flex flex-wrap items-center justify-between gap-3 border-b border-white/5 pb-3">
                      <div className="flex items-center gap-2.5">
                        <Database className="w-4 h-4 text-purple-400" />
                        <div>
                          <h4 className="text-xs font-bold text-white font-mono uppercase tracking-wider">
                            Configuración de Notion Sync
                          </h4>
                          <p className="text-[10px] text-gray-400">
                            {notionState.configured
                              ? `Conectado a ${notionState.workspaceName || 'Notion'} (${notionState.botName || 'Integración'}) · Token ${notionState.tokenPreview}`
                              : 'Conecta tu propia cuenta de Notion sin salir de Alpha Desktop.'}
                          </p>
                        </div>
                      </div>
                      {notionState.configured && (
                        <div className="flex items-center gap-2">
                          <button
                            type="button"
                            disabled={notionState.loading}
                            onClick={handleRefreshNotion}
                            className="px-3 py-1.5 rounded-lg bg-white/5 hover:bg-white/10 border border-white/10 text-[10px] font-mono text-gray-200 flex items-center gap-1.5 disabled:opacity-50"
                          >
                            <RefreshCw className={`w-3 h-3 ${notionState.loading ? 'animate-spin' : ''}`} />
                            Probar / Refrescar
                          </button>
                          <button
                            type="button"
                            disabled={notionState.loading}
                            onClick={handleDisconnectNotion}
                            className="px-3 py-1.5 rounded-lg bg-rose-500/10 hover:bg-rose-500/20 border border-rose-500/25 text-[10px] font-mono text-rose-300 flex items-center gap-1.5 disabled:opacity-50"
                          >
                            <Power className="w-3 h-3" />
                            Desconectar
                          </button>
                        </div>
                      )}
                    </div>

                    <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
                      {/* Guía rápida de 3 pasos */}
                      <div className="p-3.5 rounded-xl bg-white/[0.02] border border-white/5 space-y-2 text-[10px] text-gray-300">
                        <div className="font-mono font-bold text-[10px] uppercase tracking-wider text-purple-300 flex items-center gap-1.5">
                          <Sparkles className="w-3.5 h-3.5" />
                          Cómo conseguir tu token en 1 minuto
                        </div>
                        <ol className="list-decimal list-inside space-y-1.5 text-gray-400 leading-relaxed">
                          <li>
                            Entra en <span className="font-mono text-cyan-300">app.notion.com/developers</span> (pestaña{' '}
                            <span className="text-white">Tokens de acceso personal</span> o{' '}
                            <span className="text-white">Conexiones de desarrollador → + Nueva conexión</span>) y copia el token (<span className="font-mono text-white">ntn_...</span>).
                          </li>
                          <li>
                            Si usaste una Conexión interna, abre en Notion la página o tablero que quieras usar con Alpha y pulsa{' '}
                            <span className="text-white">··· → Connections → añade tu integración</span>.
                          </li>
                          <li>Pega el token aquí abajo y pulsa <span className="text-white">Probar y Conectar</span>.</li>
                        </ol>
                      </div>

                      {/* Formulario de conexión */}
                      <div className="p-3.5 rounded-xl bg-white/[0.02] border border-white/5 flex flex-col justify-between space-y-3">
                        <div>
                          <label className="block text-[9px] font-mono uppercase tracking-wider text-gray-400 mb-1.5">
                            {notionState.configured ? 'Reemplazar Integration Token de Notion' : 'Internal Integration Token de Notion'}
                          </label>
                          <div className="flex gap-2">
                            <input
                              type="password"
                              value={notionTokenInput}
                              onChange={(e) => setNotionTokenInput(e.target.value)}
                              placeholder="ntn_... o secret_..."
                              className="flex-1 bg-black/50 border border-white/10 rounded-lg px-3 py-2 text-xs text-white font-mono focus:outline-none focus:border-purple-500/50"
                            />
                            <button
                              type="button"
                              disabled={notionState.loading || !notionTokenInput.trim()}
                              onClick={handleConnectNotion}
                              className="px-4 py-2 rounded-lg bg-purple-600 hover:bg-purple-500 disabled:opacity-45 text-white text-[10px] font-bold uppercase tracking-wider font-mono transition-all whitespace-nowrap"
                            >
                              {notionState.loading ? 'Probando...' : 'Probar y Conectar'}
                            </button>
                          </div>
                        </div>

                        {notionState.error && (
                          <div className="text-[10px] text-rose-300 bg-rose-500/10 border border-rose-500/25 rounded-lg px-3 py-2 font-mono">
                            ⚠️ {notionState.error}
                          </div>
                        )}
                        {notionState.feedback && !notionState.error && (
                          <div className="text-[10px] text-emerald-300 bg-emerald-500/10 border border-emerald-500/25 rounded-lg px-3 py-2 font-mono flex items-center gap-1.5">
                            <CheckCircle className="w-3.5 h-3.5 shrink-0" />
                            <span>{notionState.feedback}</span>
                          </div>
                        )}

                        {!notionState.feedback && !notionState.error && (
                          <p className="text-[9px] text-gray-500 font-mono flex items-center gap-1.5">
                            <Lock className="w-3 h-3 text-gray-400" />
                            Se guarda cifrado en tu equipo local; las escrituras piden tu confirmación previa.
                          </p>
                        )}
                      </div>
                    </div>

                    {/* Lista de recursos accesibles en Notion */}
                    {notionState.configured && notionState.sampleItems && (
                      <div className="p-3.5 rounded-xl bg-white/[0.015] border border-white/5 space-y-2">
                        <div className="flex items-center justify-between">
                          <span className="text-[10px] font-mono uppercase tracking-wider text-gray-400">
                            Páginas y Bases compartidas detectadas ({notionState.sampleItems.length})
                          </span>
                          <span className="text-[9px] text-purple-300 font-mono">
                            Prueba en el chat/voz: &ldquo;Alpha, mira mis tareas en Notion&rdquo;
                          </span>
                        </div>
                        {notionState.sampleItems.length === 0 ? (
                          <p className="text-[10px] text-amber-300/90 leading-relaxed">
                            El token funciona, pero Alpha aún no ve páginas. Abre en Notion el tablero o página que quieras y compártelo desde <span className="font-mono text-white">··· → Connections</span>.
                          </p>
                        ) : (
                          <div className="flex flex-wrap gap-2">
                            {notionState.sampleItems.map((it) => (
                              <span
                                key={it.id}
                                className="px-2.5 py-1 rounded-lg bg-white/[0.03] border border-white/10 text-[10px] font-mono text-gray-200 flex items-center gap-1.5"
                              >
                                <span className="text-[8px] uppercase px-1 py-0.5 rounded bg-purple-500/15 text-purple-300">
                                  {it.object === 'database' ? 'DB' : 'Pág'}
                                </span>
                                <span className="truncate max-w-[200px]">{it.title}</span>
                              </span>
                            ))}
                          </div>
                        )}
                      </div>
                    )}
                  </div>
                )}

                {/* Panel interactivo de configuración de WhatsApp Business Cloud API */}
                {(showWhatsappCloudConfig || whatsappCloudState.configured) && (
                  <div className="mt-6 p-5 rounded-2xl bg-[#070811]/80 border border-emerald-500/25 space-y-4">
                    <div className="flex flex-wrap items-center justify-between gap-3 border-b border-white/5 pb-3">
                      <div>
                        <h4 className="text-xs font-bold text-white font-mono uppercase tracking-wider">
                          Configuración de WhatsApp Business Cloud API (Meta)
                        </h4>
                        <p className="text-[10px] text-gray-400">
                          {whatsappCloudState.configured
                            ? `Phone ID ${whatsappCloudState.phoneNumberId} · Token ${whatsappCloudState.tokenPreview}`
                            : 'Introduce tu Phone Number ID y Permanent Access Token de Meta for Developers.'}
                        </p>
                      </div>
                      {whatsappCloudState.configured && (
                        <button
                          type="button"
                          onClick={async () => {
                            await window.alphaAPI?.whatsappCloudDisconnect?.();
                            setWhatsappPhoneIdInput('');
                            setWhatsappTokenInput('');
                            setWhatsappCloudState({
                              configured: false,
                              enabled: false,
                              phoneNumberId: '',
                              tokenPreview: '',
                              loading: false,
                              feedback: 'Desconectado.',
                              error: ''
                            });
                          }}
                          className="px-3 py-1 rounded-lg bg-rose-500/15 border border-rose-400/30 text-[10px] text-rose-200"
                        >
                          Desconectar
                        </button>
                      )}
                    </div>
                    <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
                      <input
                        value={whatsappPhoneIdInput}
                        onChange={(e) => setWhatsappPhoneIdInput(e.target.value)}
                        placeholder="Phone Number ID (ej: 109876543210)"
                        className="px-3 py-2 rounded-xl bg-black/50 border border-white/10 text-xs text-white font-mono"
                      />
                      <input
                        type="password"
                        value={whatsappTokenInput}
                        onChange={(e) => setWhatsappTokenInput(e.target.value)}
                        placeholder={whatsappCloudState.configured ? 'Nuevo Access Token (opcional)' : 'Meta Access Token permanente'}
                        className="px-3 py-2 rounded-xl bg-black/50 border border-white/10 text-xs text-white font-mono"
                      />
                    </div>
                    <div className="flex flex-wrap items-center gap-3">
                      <button
                        type="button"
                        onClick={async () => {
                          setWhatsappCloudState((p) => ({ ...p, loading: true, error: '', feedback: '' }));
                          const res = await window.alphaAPI?.whatsappCloudSave?.({
                            phoneNumberId: whatsappPhoneIdInput,
                            accessToken: whatsappTokenInput,
                            enabled: true
                          });
                          if (res?.ok) {
                            setWhatsappTokenInput('');
                            setWhatsappCloudState({
                              configured: true,
                              enabled: true,
                              phoneNumberId: res.phoneNumberId || whatsappPhoneIdInput,
                              tokenPreview: res.tokenPreview || '',
                              loading: false,
                              feedback: 'WhatsApp Business Cloud API conectado y cifrado localmente.',
                              error: ''
                            });
                          } else {
                            setWhatsappCloudState((p) => ({
                              ...p,
                              loading: false,
                              error: res?.error || 'No se pudo guardar la configuración.'
                            }));
                          }
                        }}
                        className="px-4 py-2 rounded-xl bg-emerald-600 hover:bg-emerald-500 text-white text-[10px] font-bold uppercase tracking-wider"
                      >
                        Guardar y Activar
                      </button>
                      {whatsappCloudState.feedback && (
                        <span className="text-[11px] text-emerald-300">{whatsappCloudState.feedback}</span>
                      )}
                      {whatsappCloudState.error && (
                        <span className="text-[11px] text-rose-300">{whatsappCloudState.error}</span>
                      )}
                    </div>
                  </div>
                )}

                {/* Panel interactivo de configuración de Google Calendar & Gmail */}
                {(showGoogleConfig || googleState.configured) && (
                  <div className="mt-6 p-5 rounded-2xl bg-[#070811]/80 border border-blue-500/20 space-y-4">
                    <div className="flex flex-wrap items-center justify-between gap-3 border-b border-white/5 pb-3">
                      <div className="flex items-center gap-2.5">
                        <Calendar className="w-4 h-4 text-blue-400" />
                        <div>
                          <h4 className="text-xs font-bold text-white font-mono uppercase tracking-wider">
                            Configuración de Google Calendar &amp; Gmail
                          </h4>
                          <p className="text-[10px] text-gray-400">
                            {googleState.configured
                              ? `Conectado con ${googleState.userEmail || 'tu cuenta de Google'} · Vigilante de citas y avisos por voz activo`
                              : 'Autoriza Google con OAuth 2.0 para que Alpha apunte citas (Calendar), avise por voz y gestione correos (Gmail).'}
                          </p>
                        </div>
                      </div>
                      {googleState.configured && (
                        <div className="flex items-center gap-2">
                          <button
                            type="button"
                            disabled={googleState.loading}
                            onClick={handleRefreshGoogle}
                            className="px-3 py-1.5 rounded-lg bg-white/5 hover:bg-white/10 border border-white/10 text-[10px] font-mono text-gray-200 flex items-center gap-1.5 disabled:opacity-50"
                          >
                            <RefreshCw className={`w-3 h-3 ${googleState.loading ? 'animate-spin' : ''}`} />
                            Ver agenda / Probar
                          </button>
                          <button
                            type="button"
                            disabled={googleState.loading}
                            onClick={handleDisconnectGoogle}
                            className="px-3 py-1.5 rounded-lg bg-rose-500/10 hover:bg-rose-500/20 border border-rose-500/25 text-[10px] font-mono text-rose-300 flex items-center gap-1.5 disabled:opacity-50"
                          >
                            <Power className="w-3 h-3" />
                            Desconectar
                          </button>
                        </div>
                      )}
                    </div>

                    {/* Vista principal 1-clic para cualquier usuario */}
                    <div className="p-4 rounded-xl bg-white/[0.02] border border-white/5 space-y-3">
                      <div className="flex flex-wrap items-center justify-between gap-3">
                        <div className="space-y-1 max-w-xl">
                          <div className="text-[11px] font-bold text-white font-mono">
                            {googleState.gatewayOAuthReady
                              ? 'Conexión directa en 1 clic activa vía Alpha Cloud'
                              : googleState.gatewaySupportsOAuth && !googleState.hasGatewayToken
                              ? 'Alpha Cloud OAuth está activo, pero falta tu Token de Acceso Alpha'
                              : googleState.oauthConfigured
                              ? 'Credenciales locales preparadas para conectar'
                              : 'Pendiente de activar OAuth global en Cloudflare Gateway (o modo avanzado local)'}
                          </div>
                          <p className="text-[10px] text-gray-400 leading-relaxed">
                            {googleState.gatewaySupportsOAuth && !googleState.hasGatewayToken && !googleState.gatewayOAuthReady
                              ? 'El servidor Cloudflare Gateway ya tiene Google OAuth activo. Solo pega tu Token de Acceso Alpha en Configuración → Conexión IA y vuelve aquí para conectar en 1 clic.'
                              : 'Inicia sesión en tu navegador con tu cuenta de Google. Tus permisos y eventos permanecen solo en tu equipo, y los envíos de correo o nuevas citas piden tu confirmación previa.'}
                          </p>
                        </div>

                        <button
                          type="button"
                          disabled={
                            googleState.loading ||
                            (!googleState.gatewayOAuthReady && !(googleClientIdInput.trim() || googleState.clientId))
                          }
                          onClick={() => handleConnectGoogle(false)}
                          className="px-5 py-2.5 rounded-xl bg-blue-600 hover:bg-blue-500 disabled:opacity-45 text-white text-[10px] font-bold uppercase tracking-wider font-mono transition-all shadow-[0_0_16px_rgba(37,99,235,0.3)] whitespace-nowrap"
                        >
                          {googleState.loading
                            ? 'Esperando navegador...'
                            : googleState.configured
                            ? 'Reconectar cuenta de Google'
                            : 'Conectar con Google'}
                        </button>
                      </div>

                      {googleState.error && (
                        <div className="text-[10px] text-rose-300 bg-rose-500/10 border border-rose-500/25 rounded-lg px-3 py-2 font-mono">
                          ⚠️ {googleState.error}
                        </div>
                      )}
                      {googleState.feedback && !googleState.error && (
                        <div className="text-[10px] text-emerald-300 bg-emerald-500/10 border border-emerald-500/25 rounded-lg px-3 py-2 font-mono flex items-center gap-1.5">
                          <CheckCircle className="w-3.5 h-3.5 shrink-0" />
                          <span>{googleState.feedback}</span>
                        </div>
                      )}

                      <div className="flex flex-wrap items-center justify-between gap-2 pt-1 border-t border-white/5">
                        <span className="text-[9px] text-gray-500 font-mono flex items-center gap-1.5">
                          <Lock className="w-3 h-3 text-gray-400" />
                          Modo activo: {googleState.gatewayOAuthReady
                            ? 'Alpha Cloud OAuth Broker (cero configuración)'
                            : googleState.gatewaySupportsOAuth && !googleState.hasGatewayToken
                            ? 'Esperando Token de Acceso Alpha en Configuración'
                            : googleState.oauthConfigured
                            ? 'Credenciales locales'
                            : 'Requiere secretos en Gateway o Modo Avanzado'}
                        </span>
                        <button
                          type="button"
                          onClick={() => setShowGoogleAdvanced((v) => !v)}
                          className="text-[9px] font-mono text-gray-400 hover:text-blue-300 underline underline-offset-2 transition-colors"
                        >
                          {showGoogleAdvanced ? 'Ocultar configuración avanzada' : 'Configuración avanzada (Solo Creador / Dev)'}
                        </button>
                      </div>
                    </div>

                    {/* Desplegable oculto por defecto para desarrollo / app OAuth propia */}
                    {showGoogleAdvanced && (
                      <div className="grid grid-cols-1 lg:grid-cols-2 gap-4 pt-1">
                        <div className="p-3.5 rounded-xl bg-white/[0.02] border border-white/5 space-y-2 text-[10px] text-gray-300">
                          <div className="font-mono font-bold text-[10px] uppercase tracking-wider text-blue-300 flex items-center gap-1.5">
                            <Sparkles className="w-3.5 h-3.5" />
                            Configuración de OAuth propio / Cloudflare
                          </div>
                          <ol className="list-decimal list-inside space-y-1.5 text-gray-400 leading-relaxed">
                            <li>
                              Para que <strong>todos tus usuarios conecten en 1 clic</strong> sin ver esto, sube una vez{' '}
                              <span className="font-mono text-cyan-300">GOOGLE_OAUTH_CLIENT_ID</span> y{' '}
                              <span className="font-mono text-cyan-300">GOOGLE_OAUTH_CLIENT_SECRET</span> en Cloudflare Workers y haz{' '}
                              <span className="font-mono text-white">npx wrangler deploy</span>.
                            </li>
                            <li>
                              O para pruebas locales puntuales, pega abajo el <span className="text-white">Client ID</span> y{' '}
                              <span className="text-white">Client Secret</span> (Desktop app) de{' '}
                              <span className="font-mono text-cyan-300">console.cloud.google.com</span>.
                            </li>
                          </ol>
                        </div>

                        <div className="p-3.5 rounded-xl bg-white/[0.02] border border-white/5 space-y-2.5">
                          <div>
                            <label className="block text-[9px] font-mono uppercase tracking-wider text-gray-400 mb-1">
                              Google OAuth Client ID (Desktop App · Local)
                            </label>
                            <input
                              type="text"
                              value={googleClientIdInput}
                              onChange={(e) => setGoogleClientIdInput(e.target.value)}
                              placeholder="1234567890-xxxx.apps.googleusercontent.com"
                              className="w-full bg-black/50 border border-white/10 rounded-lg px-3 py-2 text-xs text-white font-mono focus:outline-none focus:border-blue-500/50"
                            />
                          </div>

                          <div>
                            <label className="block text-[9px] font-mono uppercase tracking-wider text-gray-400 mb-1">
                              Google OAuth Client Secret{' '}
                              {googleState.clientSecretConfigured && (
                                <span className="text-emerald-300 normal-case">
                                  (Guardado: {googleState.clientSecretPreview})
                                </span>
                              )}
                            </label>
                            <input
                              type="password"
                              value={googleClientSecretInput}
                              onChange={(e) => setGoogleClientSecretInput(e.target.value)}
                              placeholder={googleState.clientSecretConfigured ? 'Deja vacío para mantener el actual' : 'GOCSPX-...'}
                              className="w-full bg-black/50 border border-white/10 rounded-lg px-3 py-2 text-xs text-white font-mono focus:outline-none focus:border-blue-500/50"
                            />
                          </div>

                          <div className="flex flex-wrap gap-2 pt-1">
                            <button
                              type="button"
                              disabled={googleState.loading || !googleClientIdInput.trim()}
                              onClick={handleSaveGoogleOAuthApp}
                              className="px-3.5 py-2 rounded-lg bg-white/5 hover:bg-white/10 border border-white/10 disabled:opacity-45 text-gray-200 text-[10px] font-bold uppercase tracking-wider font-mono transition-all"
                            >
                              Guardar credenciales locales
                            </button>
                            <button
                              type="button"
                              disabled={googleState.loading || !(googleClientIdInput.trim() || googleState.clientId)}
                              onClick={() => handleConnectGoogle(true)}
                              className="px-3.5 py-2 rounded-lg bg-blue-600/25 hover:bg-blue-600/40 border border-blue-400/30 disabled:opacity-45 text-blue-200 text-[10px] font-bold uppercase tracking-wider font-mono transition-all"
                            >
                              Probar con app local
                            </button>
                          </div>
                        </div>
                      </div>
                    )}

                    {/* Próximos eventos de Google Calendar */}
                    {googleState.configured && googleState.upcomingEvents && (
                      <div className="p-3.5 rounded-xl bg-white/[0.015] border border-white/5 space-y-2">
                        <div className="flex flex-wrap items-center justify-between gap-2">
                          <span className="text-[10px] font-mono uppercase tracking-wider text-gray-400">
                            Próximas citas detectadas (7 días): {googleState.upcomingEvents.length}
                          </span>
                          <span className="text-[9px] text-blue-300 font-mono">
                            Prueba por voz: &ldquo;Oye Alpha, apúntame mañana a las 17:00 dentista&rdquo;
                          </span>
                        </div>
                        {googleState.upcomingEvents.length === 0 ? (
                          <p className="text-[10px] text-gray-400">
                            No tienes eventos próximos en los siguientes 7 días. ¡Pídele a Alpha que te apunte uno para probar!
                          </p>
                        ) : (
                          <div className="grid grid-cols-1 md:grid-cols-2 gap-2">
                            {googleState.upcomingEvents.map((ev) => (
                              <div
                                key={`${ev.id}_${ev.start}`}
                                className="px-3 py-2 rounded-lg bg-white/[0.03] border border-white/10 text-[10px] font-mono flex items-center justify-between gap-2"
                              >
                                <span className="text-white font-semibold truncate">{ev.summary}</span>
                                <span className="text-blue-300 shrink-0 text-[9px]">
                                  {ev.start.includes('T')
                                    ? new Date(ev.start).toLocaleString('es-ES', {
                                        day: '2-digit',
                                        month: 'short',
                                        hour: '2-digit',
                                        minute: '2-digit'
                                      })
                                    : ev.start}
                                </span>
                              </div>
                            ))}
                          </div>
                        )}
                      </div>
                    )}
                  </div>
                )}

                {/* Panel interactivo de configuración de VS Code Bridge (MCP) */}
                {(showVscodeConfig || vscodeState.enabled) && (
                  <div className="mt-6 p-5 rounded-2xl bg-[#070811]/80 border border-cyan-500/25 space-y-4">
                    <div className="flex flex-wrap items-center justify-between gap-3 border-b border-white/5 pb-3">
                      <div className="flex items-center gap-2.5">
                        <Terminal className="w-4 h-4 text-cyan-400" />
                        <div>
                          <h4 className="text-xs font-bold text-white font-mono uppercase tracking-wider">
                            Puente VS Code (MCP Local)
                          </h4>
                          <p className="text-[10px] text-gray-400">
                            {vscodeState.connected
                              ? `Conectado por MCP (${vscodeState.url}) · ${vscodeState.workspaceFolders[0] || 'VS Code abierto'}`
                              : 'Permite que Alpha consulte tu código abierto, cursor y errores en VS Code y proponga o aplique parches confirmados.'}
                          </p>
                        </div>
                      </div>
                      <div className="flex items-center gap-2">
                        <button
                          type="button"
                          disabled={vscodeState.loading}
                          onClick={handleRefreshVscode}
                          className="px-3 py-1.5 rounded-lg bg-white/5 hover:bg-white/10 border border-white/10 text-[10px] font-mono text-gray-200 flex items-center gap-1.5 disabled:opacity-50"
                        >
                          <RefreshCw className={`w-3 h-3 ${vscodeState.loading ? 'animate-spin' : ''}`} />
                          Comprobar MCP
                        </button>
                        {vscodeState.enabled && (
                          <button
                            type="button"
                            disabled={vscodeState.loading}
                            onClick={handleDisconnectVscode}
                            className="px-3 py-1.5 rounded-lg bg-rose-500/10 hover:bg-rose-500/20 border border-rose-500/25 text-[10px] font-mono text-rose-300 flex items-center gap-1.5 disabled:opacity-50"
                          >
                            <Power className="w-3 h-3" />
                            Desactivar
                          </button>
                        )}
                      </div>
                    </div>

                    <div className="grid grid-cols-1 md:grid-cols-2 gap-3 text-[11px]">
                      <div className="p-3.5 rounded-xl bg-white/[0.02] border border-white/5 space-y-2">
                        <div className="flex items-center justify-between">
                          <span className="font-mono font-bold text-white">1. Extensión puente en VS Code</span>
                          <span
                            className={`text-[9px] font-mono px-2 py-0.5 rounded border ${
                              vscodeState.extensionInstalled
                                ? 'bg-emerald-500/15 border-emerald-500/30 text-emerald-300'
                                : 'bg-amber-500/15 border-amber-500/30 text-amber-200'
                            }`}
                          >
                            {vscodeState.extensionInstalled ? 'Instalada' : 'Pendiente'}
                          </span>
                        </div>
                        <p className="text-[10px] text-gray-400">
                          Instala la extensión local de Alpha en tu perfil de VS Code (~/.vscode/extensions) sin subir nada a la nube.
                        </p>
                        <button
                          type="button"
                          disabled={vscodeState.loading}
                          onClick={handleInstallVscodeExtension}
                          className="w-full py-2 rounded-lg bg-white/5 hover:bg-white/10 border border-white/10 text-cyan-200 text-[10px] font-bold uppercase tracking-wider font-mono flex items-center justify-center gap-2 disabled:opacity-50"
                        >
                          <Download className="w-3.5 h-3.5" />
                          {vscodeState.extensionInstalled
                            ? 'Actualizar / Reinstalar extensión'
                            : 'Instalar extensión en VS Code'}
                        </button>
                      </div>

                      <div className="p-3.5 rounded-xl bg-white/[0.02] border border-white/5 space-y-2">
                        <div className="flex items-center justify-between">
                          <span className="font-mono font-bold text-white">2. Enlace MCP en Alpha</span>
                          <span
                            className={`text-[9px] font-mono px-2 py-0.5 rounded border ${
                              vscodeState.enabled && vscodeState.connected
                                ? 'bg-emerald-500/15 border-emerald-500/30 text-emerald-300'
                                : vscodeState.enabled
                                ? 'bg-amber-500/15 border-amber-500/30 text-amber-200'
                                : 'bg-white/5 border-white/10 text-gray-400'
                            }`}
                          >
                            {vscodeState.enabled && vscodeState.connected
                              ? 'Activo'
                              : vscodeState.enabled
                              ? 'Habilitado (abre VS Code)'
                              : 'Desactivado'}
                          </span>
                        </div>
                        <p className="text-[10px] text-gray-400">
                          Activa las herramientas MCP de VS Code en el chat/voz. Toda edición de código pedirá confirmación previa y bloquea `.env*` / núcleo protegido.
                        </p>
                        <button
                          type="button"
                          disabled={vscodeState.loading}
                          onClick={handleConnectVscode}
                          className="w-full py-2 rounded-lg bg-cyan-600 hover:bg-cyan-500 disabled:opacity-50 text-white text-[10px] font-bold uppercase tracking-wider font-mono shadow-[0_0_12px_rgba(8,145,178,0.25)]"
                        >
                          {vscodeState.loading
                            ? 'Conectando...'
                            : vscodeState.enabled
                            ? 'Reconectar puente MCP'
                            : 'Activar y conectar con VS Code'}
                        </button>
                      </div>
                    </div>

                    {vscodeState.connected && (
                      <div className="p-3.5 rounded-xl bg-emerald-500/[0.04] border border-emerald-500/20 text-[10px] font-mono space-y-1.5">
                        <div className="flex flex-wrap items-center gap-3 text-emerald-200">
                          <span>Archivo activo: {vscodeState.activeFile || 'Ninguno abierto'}</span>
                          {typeof vscodeState.cursorLine === 'number' && (
                            <span className="text-cyan-300">
                              Línea {vscodeState.cursorLine}:{vscodeState.cursorColumn || 1}
                            </span>
                          )}
                          {typeof vscodeState.diagnosticsCount === 'number' && (
                            <span className="text-amber-300">
                              Diagnósticos en VS Code: {vscodeState.diagnosticsCount}
                            </span>
                          )}
                        </div>
                        <div className="text-gray-400">
                          Herramientas MCP detectadas ({vscodeState.tools.length}): {vscodeState.tools.join(', ')}
                        </div>
                      </div>
                    )}

                    <label className="flex items-center justify-between gap-3 p-3 rounded-xl bg-white/[0.02] border border-white/5 cursor-pointer hover:border-cyan-500/30 transition-colors">
                      <div>
                        <div className="text-[11px] font-mono font-bold text-gray-200">
                          Verificar tipos automáticamente (`tsc --noEmit`) tras editar TS
                        </div>
                        <div className="text-[10px] text-gray-400">
                          Comprueba el proyecto TypeScript más cercano tras cada parche guardado por Alpha en VS Code.
                        </div>
                      </div>
                      <input
                        type="checkbox"
                        checked={Boolean(vscodeState.autoTypecheck)}
                        onChange={async (e) => {
                          const nextVal = e.target.checked;
                          setVscodeState((prev) => ({ ...prev, autoTypecheck: nextVal }));
                          try {
                            await window.alphaAPI?.saveConfig?.({ vscodeBridgeAutoTypecheck: nextVal });
                          } catch {}
                        }}
                        className="accent-cyan-500 w-4 h-4 shrink-0"
                      />
                    </label>

                    <div className="grid grid-cols-1 md:grid-cols-2 gap-3 pt-1">
                      <div>
                        <label className="block text-[9px] font-mono uppercase tracking-wider text-gray-500 mb-1">
                          URL MCP local opcional (por defecto autodescubrimiento)
                        </label>
                        <input
                          type="text"
                          value={vscodeUrlInput}
                          onChange={(e) => setVscodeUrlInput(e.target.value)}
                          placeholder="http://127.0.0.1:47910/mcp"
                          className="w-full bg-black/50 border border-white/10 rounded-lg px-3 py-1.5 text-xs text-white font-mono focus:outline-none focus:border-cyan-500/50"
                        />
                      </div>
                      <div>
                        <label className="block text-[9px] font-mono uppercase tracking-wider text-gray-500 mb-1">
                          Token Bearer manual opcional {vscodeState.tokenPreview ? `(${vscodeState.tokenPreview})` : ''}
                        </label>
                        <input
                          type="password"
                          value={vscodeTokenInput}
                          onChange={(e) => setVscodeTokenInput(e.target.value)}
                          placeholder="Automático desde VS Code..."
                          className="w-full bg-black/50 border border-white/10 rounded-lg px-3 py-1.5 text-xs text-white font-mono focus:outline-none focus:border-cyan-500/50"
                        />
                      </div>
                    </div>

                    {vscodeState.feedback && (
                      <div className="text-[11px] font-mono text-emerald-300 bg-emerald-500/10 border border-emerald-500/25 rounded-lg px-3 py-2 flex items-center gap-2">
                        <CheckCircle className="w-3.5 h-3.5 shrink-0" />
                        <span>{vscodeState.feedback}</span>
                      </div>
                    )}
                    {vscodeState.error && (
                      <div className="text-[11px] font-mono text-rose-300 bg-rose-500/10 border border-rose-500/25 rounded-lg px-3 py-2">
                        {vscodeState.error}
                      </div>
                    )}
                  </div>
                )}

                {/* Panel privado del propietario: Discord Bot Builder (API v10) */}
                {isDiscordOwnerView && (showDiscordConfig || discordState.configured) && (
                  <div className="mt-6 p-5 rounded-2xl bg-[#070811]/80 border border-indigo-500/25 space-y-4">
                    <div className="flex flex-wrap items-center justify-between gap-3 border-b border-white/5 pb-3">
                      <div className="flex items-center gap-2.5">
                        <Globe className="w-4 h-4 text-indigo-400" />
                        <div>
                          <h4 className="text-xs font-bold text-white font-mono uppercase tracking-wider">
                            Discord Personal · Constructor Automático de Servidores
                          </h4>
                          <p className="text-[10px] text-gray-400">
                            {discordState.configured
                              ? `Conectado como ${discordState.botUsername || 'Discord Bot'} · Token cifrado (${discordState.tokenPreview})`
                              : 'Función privada exclusiva del propietario (oculta en copias públicas y Ayuda).'}
                          </p>
                        </div>
                      </div>
                      {discordState.configured && (
                        <div className="flex flex-wrap items-center gap-2">
                          <button
                            type="button"
                            disabled={discordState.loading}
                            onClick={handleToggleDiscordGateway}
                            className={`px-3 py-1.5 rounded-lg border text-[10px] font-mono flex items-center gap-1.5 disabled:opacity-50 ${
                              discordState.gatewayState === 'online'
                                ? 'bg-emerald-500/15 hover:bg-emerald-500/25 border-emerald-500/35 text-emerald-300'
                                : discordState.gatewayState === 'connecting'
                                ? 'bg-amber-500/15 hover:bg-amber-500/25 border-amber-500/35 text-amber-200'
                                : 'bg-indigo-600/20 hover:bg-indigo-600/35 border-indigo-500/35 text-indigo-200'
                            }`}
                          >
                            <Power className="w-3 h-3" />
                            {discordState.gatewayState === 'online'
                              ? 'Bot en Línea (Pausar)'
                              : discordState.gatewayState === 'connecting'
                              ? 'Conectando Gateway...'
                              : 'Activar Bot en Vivo'}
                          </button>
                          {discordState.inviteUrl && (
                            <button
                              type="button"
                              onClick={() => copyToClipboard(discordState.inviteUrl, 'discord-invite')}
                              className="px-3 py-1.5 rounded-lg bg-indigo-600/20 hover:bg-indigo-600/35 border border-indigo-500/35 text-[10px] font-mono text-indigo-200 flex items-center gap-1.5"
                            >
                              {copiedId === 'discord-invite' ? (
                                <Check className="w-3 h-3 text-emerald-400" />
                              ) : (
                                <Copy className="w-3 h-3" />
                              )}
                              Copiar link invitación Bot
                            </button>
                          )}
                          <button
                            type="button"
                            disabled={discordState.loading}
                            onClick={handleRefreshDiscord}
                            className="px-3 py-1.5 rounded-lg bg-white/5 hover:bg-white/10 border border-white/10 text-[10px] font-mono text-gray-200 flex items-center gap-1.5 disabled:opacity-50"
                          >
                            <RefreshCw className={`w-3 h-3 ${discordState.loading ? 'animate-spin' : ''}`} />
                            Probar / Refrescar
                          </button>
                          <button
                            type="button"
                            disabled={discordState.loading}
                            onClick={handleDisconnectDiscord}
                            className="px-3 py-1.5 rounded-lg bg-rose-500/10 hover:bg-rose-500/20 border border-rose-500/25 text-[10px] font-mono text-rose-300 flex items-center gap-1.5 disabled:opacity-50"
                          >
                            <Power className="w-3 h-3" />
                            Desconectar
                          </button>
                        </div>
                      )}
                    </div>

                    {discordState.configured && discordState.gatewayError && (
                      <div className="p-3 rounded-xl bg-amber-500/10 border border-amber-500/30 text-[10px] font-mono text-amber-200">
                        {discordState.gatewayIntentsError
                          ? 'Acción necesaria en Discord Developer Portal -> Bot -> Privileged Gateway Intents: activa "Server Members Intent" y "Message Content Intent", y luego pulsa "Activar Bot en Vivo".'
                          : discordState.gatewayError}
                      </div>
                    )}

                    <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
                      <div className="p-3.5 rounded-xl bg-white/[0.02] border border-white/5 space-y-2 text-[10px] text-gray-300">
                        <div className="font-mono font-bold text-[10px] uppercase tracking-wider text-indigo-300 flex items-center gap-1.5">
                          <Sparkles className="w-3.5 h-3.5" />
                          Cómo vincular y usar Alpha dentro de Discord
                        </div>
                        <ol className="list-decimal list-inside space-y-1.5 text-gray-400 leading-relaxed">
                          <li>
                            En <span className="font-mono text-cyan-300">discord.com/developers/applications</span> →{' '}
                            <span className="text-white">Bot</span>: copia el <span className="text-white">Token</span> y activa{' '}
                            <span className="text-indigo-200">Server Members Intent</span> y{' '}
                            <span className="text-indigo-200">Message Content Intent</span>.
                          </li>
                          <li>
                            Invítalo con el botón <span className="text-white">Copiar link invitación Bot</span> (<span className="font-mono text-white">bot + applications.commands + Administrator</span>).
                          </li>
                          <li>
                            Dentro de tu servidor escribe <span className="font-mono text-emerald-300">/alpha-config</span> (menú con roles, autorol, entradas/salidas y logs),{' '}
                            <span className="font-mono text-emerald-200">/autorol</span>, <span className="font-mono text-cyan-300">/mod</span>, <span className="font-mono text-purple-300">/banner</span> o habla con <span className="text-white">@Alpha</span>.
                          </li>
                        </ol>
                      </div>

                      <div className="p-3.5 rounded-xl bg-white/[0.02] border border-white/5 space-y-3">
                        <div>
                          <label className="block text-[9px] font-mono uppercase tracking-wider text-gray-400 mb-1">
                            Discord Bot Token {discordState.tokenPreview ? `(Actual: ${discordState.tokenPreview})` : ''}
                          </label>
                          <input
                            type="password"
                            value={discordTokenInput}
                            onChange={(e) => setDiscordTokenInput(e.target.value)}
                            placeholder={
                              discordState.configured
                                ? 'Deja vacío para mantener el token actual o pega uno nuevo...'
                                : 'Pega aquí tu Bot Token oficial...'
                            }
                            className="w-full bg-black/50 border border-white/10 rounded-lg px-3 py-2 text-xs text-white font-mono focus:outline-none focus:border-indigo-500/50"
                          />
                        </div>

                        <div className="flex flex-wrap items-center gap-2">
                          <button
                            type="button"
                            disabled={discordState.loading || (!discordTokenInput.trim() && !discordState.configured)}
                            onClick={handleConnectDiscord}
                            className="px-4 py-2 rounded-lg bg-indigo-600 hover:bg-indigo-500 disabled:opacity-45 text-white text-[10px] font-bold uppercase tracking-wider font-mono transition-all shadow-[0_0_12px_rgba(99,102,241,0.3)]"
                          >
                            {discordState.loading
                              ? 'Verificando...'
                              : discordState.configured
                              ? 'Actualizar / Reconectar Bot'
                              : 'Probar y Conectar Bot'}
                          </button>
                          <span className="text-[9px] text-gray-400 font-mono">
                            Almacenamiento cifrado en bóveda local (safeStorage)
                          </span>
                        </div>
                      </div>
                    </div>

                    {discordState.configured && (
                      <div className="p-3.5 rounded-xl bg-white/[0.015] border border-white/5 space-y-2">
                        <div className="flex flex-wrap items-center justify-between gap-2">
                          <span className="text-[10px] font-mono uppercase tracking-wider text-gray-400">
                            Servidores donde está tu Bot ({discordState.guilds.length})
                          </span>
                          <span className="text-[9px] text-indigo-300 font-mono">
                            Tip: &ldquo;Oye Alpha, diseña y monta un Discord profesional en mi servidor para...&rdquo;
                          </span>
                        </div>
                        {discordState.guilds.length === 0 ? (
                          <p className="text-[10px] text-amber-300/90">
                            El Bot aún no detecta servidores. Usa el botón &ldquo;Copiar link invitación Bot&rdquo; arriba y añádelo a tu servidor vacío; luego pulsa Probar / Refrescar.
                          </p>
                        ) : (
                          <div className="grid grid-cols-1 md:grid-cols-2 gap-2">
                            {discordState.guilds.map((g) => (
                              <div
                                key={g.id}
                                className="px-3 py-2 rounded-lg bg-white/[0.03] border border-white/10 text-[10px] font-mono flex items-center justify-between gap-2"
                              >
                                <div className="min-w-0">
                                  <span className="text-white font-semibold truncate block">{g.name}</span>
                                  <span className="text-gray-400 text-[9px]">ID: {g.id}</span>
                                </div>
                                <button
                                  type="button"
                                  onClick={() => copyToClipboard(g.id, `guild-${g.id}`)}
                                  className="px-2 py-1 rounded bg-white/5 hover:bg-white/10 text-[9px] text-indigo-300 shrink-0"
                                >
                                  {copiedId === `guild-${g.id}` ? 'Copiado' : 'Copiar ID'}
                                </button>
                              </div>
                            ))}
                          </div>
                        )}
                      </div>
                    )}

                    {discordState.feedback && (
                      <div className="text-[11px] font-mono text-emerald-300 bg-emerald-500/10 border border-emerald-500/25 rounded-lg px-3 py-2 flex items-center gap-2">
                        <CheckCircle className="w-3.5 h-3.5 shrink-0" />
                        <span>{discordState.feedback}</span>
                      </div>
                    )}
                    {discordState.error && (
                      <div className="text-[11px] font-mono text-rose-300 bg-rose-500/10 border border-rose-500/25 rounded-lg px-3 py-2">
                        {discordState.error}
                      </div>
                    )}
                  </div>
                )}
              </div>
            </div>
          )}

          {/* P. PRIVACIDAD, MEMORIA Y MODO DE EMERGENCIA (Fase 2) */}
          {activeTab === 'privacy' && (
            <div className="space-y-6 max-w-4xl">
              {/* Tarjeta Modo de Emergencia */}
              <div className={`p-6 rounded-2xl border space-y-4 ${emergencyState?.frozen ? 'bg-rose-950/25 border-rose-500/45' : 'bg-[#0b0c16]/60 border-rose-500/20'}`}>
                <div className="flex flex-wrap items-center justify-between gap-3 border-b border-white/5 pb-3">
                  <div>
                    <h3 className="text-xs font-bold text-white uppercase tracking-wider font-mono flex items-center gap-2">
                      <ShieldAlert className="w-4 h-4 text-rose-400" />
                      Modo de Emergencia y Congelado Rápido
                    </h3>
                    <p className="text-[11px] text-gray-400 mt-1">
                      Congela al instante las herramientas de Alpha, detiene los subprocesos iniciados por Alpha e intenta revocar el token de esta instalación en el Gateway.
                    </p>
                  </div>
                  <div className="flex items-center gap-2">
                    {emergencyState?.frozen ? (
                      <button
                        type="button"
                        onClick={() => void handleUnfreezeEmergency()}
                        className="px-4 py-2 rounded-xl bg-emerald-600/25 hover:bg-emerald-600/40 border border-emerald-500/40 text-emerald-200 text-[10px] font-mono font-bold uppercase"
                      >
                        Desbloquear Alpha
                      </button>
                    ) : (
                      <button
                        type="button"
                        onClick={() => void handleActivateEmergencyFreeze()}
                        disabled={isFreezingEmergency}
                        className="px-4 py-2 rounded-xl bg-rose-600/30 hover:bg-rose-600/50 border border-rose-500/50 text-white text-[10px] font-mono font-bold uppercase"
                      >
                        {isFreezingEmergency ? 'Congelando...' : 'Activar Bloqueo de Emergencia'}
                      </button>
                    )}
                  </div>
                </div>

                {emergencyState && (
                  <div className="p-3.5 rounded-xl bg-[#05050a] border border-white/10 text-[11px] space-y-1.5 font-mono">
                    <div className="flex items-center justify-between">
                      <span className="text-gray-400">Estado actual:</span>
                      <span className={emergencyState.frozen ? 'text-rose-300 font-bold' : 'text-emerald-300 font-bold'}>
                        {emergencyState.frozen ? 'CONGELADO (Herramientas bloqueadas)' : 'Operativo'}
                      </span>
                    </div>
                    {emergencyState.gatewayRevocation && (
                      <div className="flex items-center justify-between gap-4">
                        <span className="text-gray-400">Revocación remota en Gateway:</span>
                        <span className={emergencyState.gatewayRevocation.revoked ? 'text-emerald-300' : 'text-amber-300'}>
                          {emergencyState.gatewayRevocation.revoked
                            ? `Revocado (${emergencyState.gatewayRevocation.tokenType})`
                            : emergencyState.gatewayRevocation.reason || emergencyState.gatewayRevocation.tokenType}
                        </span>
                      </div>
                    )}
                    <p className="text-[10px] text-gray-400 font-sans pt-1 border-t border-white/5">
                      {emergencyState.externalHostsNote}
                    </p>
                  </div>
                )}
              </div>

              {/* Consentimientos Persistentes Separados (Audio vs Procesamiento vs Almacenamiento) */}
              <div className="p-6 bg-[#0b0c16]/60 border border-white/5 rounded-2xl space-y-4">
                <div className="flex flex-wrap items-center justify-between gap-2 border-b border-white/5 pb-3">
                  <div>
                    <h3 className="text-xs font-bold text-white uppercase tracking-wider font-mono flex items-center gap-2">
                      <Mic className="w-4 h-4 text-purple-400" />
                      Privacidad de Voz y Procesamiento
                    </h3>
                    <p className="text-[10px] text-gray-400 mt-0.5">
                      Procesamiento local real solo cuando Whisper.cpp se ejecuta sin transmisión en la nube.
                    </p>
                  </div>
                  <span className={`px-2.5 py-1 rounded-lg text-[9px] font-mono uppercase border ${
                    userConsents.audioCloudTransmission === false || !sttPrefs.allowCloudFallback
                      ? 'bg-emerald-500/10 border-emerald-500/35 text-emerald-300'
                      : 'bg-cyan-500/10 border-cyan-500/35 text-cyan-300'
                  }`}>
                    {userConsents.audioCloudTransmission === false || !sttPrefs.allowCloudFallback
                      ? 'Transcripción en Dispositivo (Whisper Local)'
                      : 'Local + Transmisión Cloud (Google AI Studio)'}
                  </span>
                </div>

                <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
                  {[
                    {
                      key: 'voiceCapture' as const,
                      title: 'Permitir micrófono puntual',
                      desc: 'Habilita la entrada por micrófono cuando pulsas Hablar o el atajo.'
                    },
                    {
                      key: 'continuousListening' as const,
                      title: 'Escucha continua y palabra clave',
                      desc: 'Autoriza escucha persistente con indicador visible y parada rápida.'
                    },
                    {
                      key: 'audioCloudTransmission' as const,
                      title: 'Transmitir audio a la nube (Google)',
                      desc: 'Desactívalo para impedir que el habla salga a Google AI Studio STT.'
                    },
                    {
                      key: 'audioSampleStorage' as const,
                      title: 'Guardar muestra vocal en disco (10s)',
                      desc: 'Guarda el archivo local para Voice Studio. Si se desactiva no escribe muestras.'
                    }
                  ].map((item) => {
                    const active =
                      item.key === 'audioCloudTransmission' || item.key === 'audioSampleStorage'
                        ? userConsents[item.key] !== false
                        : Boolean(userConsents[item.key]);
                    return (
                      <div key={item.key} className="p-3.5 rounded-xl bg-[#05050a] border border-white/10 flex items-center justify-between gap-3">
                        <div>
                          <div className="text-xs font-bold text-white font-mono">{item.title}</div>
                          <div className="text-[10px] text-gray-400 mt-0.5">{item.desc}</div>
                        </div>
                        <button
                          type="button"
                          onClick={() => void toggleUserConsentKey(item.key)}
                          className={`w-11 h-6 rounded-full transition-all relative border shrink-0 ${
                            active ? 'bg-purple-600 border-purple-500' : 'bg-white/5 border-white/10'
                          }`}
                        >
                          <span className={`absolute top-0.5 w-4.5 h-4.5 rounded-full bg-white transition-all ${active ? 'left-5.5' : 'left-0.5'}`} />
                        </button>
                      </div>
                    );
                  })}
                </div>
              </div>

              {/* Control de Memoria y Hábitos del Usuario */}
              <div className="p-6 bg-[#0b0c16]/60 border border-white/5 rounded-2xl space-y-4">
                <div className="flex flex-wrap items-center justify-between gap-3 border-b border-white/5 pb-3">
                  <div>
                    <h3 className="text-xs font-bold text-white uppercase tracking-wider font-mono flex items-center gap-2">
                      <Database className="w-4 h-4 text-emerald-400" />
                      Memoria Persistente y Hábitos Aprendidos
                    </h3>
                    <p className="text-[10px] text-gray-400 mt-0.5">
                      Consulta, corrige, pausa o borra en cualquier momento lo que Alpha recuerda sobre tu trabajo.
                    </p>
                  </div>
                  <div className="flex items-center gap-2">
                    <button
                      type="button"
                      onClick={() => void loadPrivacyAndMemories()}
                      className="px-3 py-1.5 rounded-xl bg-white/5 hover:bg-white/10 border border-white/10 text-[10px] font-mono text-gray-200 flex items-center gap-1.5"
                    >
                      <RefreshCw className={`w-3 h-3 ${memoryLoading ? 'animate-spin' : ''}`} />
                      Actualizar
                    </button>
                    <button
                      type="button"
                      onClick={async () => {
                        if (!window.alphaAPI?.memoryClearAll) return;
                        await window.alphaAPI.memoryClearAll({ workspaceId: workspaceDir });
                        setMemoryItems([]);
                        addLog('Privacidad: Memoria persistente del workspace vaciada.');
                      }}
                      className="px-3 py-1.5 rounded-xl bg-rose-500/15 hover:bg-rose-500/30 border border-rose-500/35 text-[10px] font-mono font-bold text-rose-200 flex items-center gap-1.5"
                    >
                      <Trash className="w-3 h-3" />
                      Borrar toda la memoria
                    </button>
                  </div>
                </div>

                <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
                  <div className="p-3.5 rounded-xl bg-[#05050a] border border-white/10 flex items-center justify-between gap-3">
                    <div>
                      <div className="text-xs font-bold text-white font-mono">Recordar memoria entre sesiones</div>
                      <div className="text-[10px] text-gray-400">
                        {userConsents.persistentMemory !== false ? 'Activo: guarda y consulta contexto útil.' : 'Pausado: no guarda nuevos recuerdos.'}
                      </div>
                    </div>
                    <button
                      type="button"
                      onClick={() => void toggleUserConsentKey('persistentMemory')}
                      className={`px-3 py-1.5 rounded-lg text-[10px] font-mono font-bold uppercase border ${
                        userConsents.persistentMemory !== false
                          ? 'bg-emerald-500/20 border-emerald-500/40 text-emerald-300'
                          : 'bg-amber-500/15 border-amber-500/35 text-amber-300'
                      }`}
                    >
                      {userConsents.persistentMemory !== false ? 'Pausar' : 'Reanudar'}
                    </button>
                  </div>

                  <div className="p-3.5 rounded-xl bg-[#05050a] border border-white/10 flex items-center justify-between gap-3">
                    <div>
                      <div className="text-xs font-bold text-white font-mono">Aprendizaje de hábitos y estilo</div>
                      <div className="text-[10px] text-gray-400">
                        {userModelProfile ? `Interacciones observadas: ${userModelProfile.totalInteractions || 0}` : 'Ajusta tono y brevedad.'}
                      </div>
                    </div>
                    <div className="flex items-center gap-1.5">
                      <button
                        type="button"
                        onClick={() => void toggleUserConsentKey('adaptiveUserModel')}
                        className={`px-2.5 py-1.5 rounded-lg text-[10px] font-mono font-bold uppercase border ${
                          userConsents.adaptiveUserModel !== false
                            ? 'bg-emerald-500/20 border-emerald-500/40 text-emerald-300'
                            : 'bg-amber-500/15 border-amber-500/35 text-amber-300'
                        }`}
                      >
                        {userConsents.adaptiveUserModel !== false ? 'Pausar' : 'Reanudar'}
                      </button>
                      <button
                        type="button"
                        onClick={async () => {
                          const reset = await window.alphaAPI?.userModelReset?.();
                          setUserModelProfile(reset || null);
                          addLog('Privacidad: Perfil de hábitos restablecido.');
                        }}
                        className="px-2.5 py-1.5 rounded-lg bg-white/5 hover:bg-white/10 border border-white/10 text-[10px] font-mono text-gray-300"
                      >
                        Reiniciar
                      </button>
                    </div>
                  </div>

                  <div className="p-3.5 rounded-xl bg-[#05050a] border border-white/10 flex items-center justify-between gap-3 md:col-span-2">
                    <div>
                      <div className="text-xs font-bold text-white font-mono">Adaptación emocional discreta (en sesión)</div>
                      <div className="text-[10px] text-gray-400">
                        {userConsents.emotionalAdaptation === true
                          ? 'Activo: calibra tono, brevedad y ritmo según tu texto actual. Sin diagnósticos ni etiquetas guardadas.'
                          : 'Desactivado por defecto: comportamiento estándar sin inferencia afectiva.'}
                      </div>
                    </div>
                    <button
                      type="button"
                      onClick={() => void toggleUserConsentKey('emotionalAdaptation')}
                      className={`px-3 py-1.5 rounded-lg text-[10px] font-mono font-bold uppercase border shrink-0 ${
                        userConsents.emotionalAdaptation === true
                          ? 'bg-emerald-500/20 border-emerald-500/40 text-emerald-300'
                          : 'bg-white/5 border-white/15 text-gray-300 hover:bg-white/10'
                      }`}
                    >
                      {userConsents.emotionalAdaptation === true ? 'Desactivar' : 'Activar'}
                    </button>
                  </div>

                  <div className="p-3.5 rounded-xl bg-[#05050a] border border-white/10 flex items-center justify-between gap-3 md:col-span-2">
                    <div>
                      <div className="text-xs font-bold text-white font-mono">Análisis vocal de ritmo, pausas y entonación (Fase 2)</div>
                      <div className="text-[10px] text-gray-400">
                        {userConsents.emotionalAdaptation !== true
                          ? 'Activa primero la adaptación emocional para habilitar la prosodia vocal (opcional).'
                          : userConsents.voiceProsodyAnalysis === true
                            ? 'Activo en RAM: mide cambios relativos respecto a tu propia cadencia y pausas sin guardar etiquetas.'
                            : 'Desactivado por defecto: solo analiza texto aunque hables por micrófono.'}
                      </div>
                    </div>
                    <button
                      type="button"
                      disabled={userConsents.emotionalAdaptation !== true}
                      onClick={() => void toggleUserConsentKey('voiceProsodyAnalysis')}
                      className={`px-3 py-1.5 rounded-lg text-[10px] font-mono font-bold uppercase border shrink-0 disabled:opacity-40 ${
                        userConsents.emotionalAdaptation === true && userConsents.voiceProsodyAnalysis === true
                          ? 'bg-emerald-500/20 border-emerald-500/40 text-emerald-300'
                          : 'bg-white/5 border-white/15 text-gray-300 hover:bg-white/10'
                      }`}
                    >
                      {userConsents.emotionalAdaptation === true && userConsents.voiceProsodyAnalysis === true ? 'Desactivar' : 'Activar'}
                    </button>
                  </div>

                  <div className="p-3.5 rounded-xl bg-[#05050a] border border-white/10 flex items-center justify-between gap-3 md:col-span-2">
                    <div>
                      <div className="text-xs font-bold text-white font-mono">Director Anti-Burnout y Ritmo de Energía (Opt-in Local)</div>
                      <div className="text-[10px] text-gray-400">
                        {userConsents.antiBurnoutEnabled === true
                          ? 'Activo (Opt-in): detecta bloques sin pausa en Calendar/recordatorios y propone descansos confirmados. Di «Alpha no me controles» para apagarlo al instante.'
                          : 'Desactivado por defecto: Alpha nunca vigila ni interviene en tu horario salvo que lo actives aquí.'}
                      </div>
                    </div>
                    <button
                      type="button"
                      onClick={() => void toggleUserConsentKey('antiBurnoutEnabled')}
                      className={`px-3 py-1.5 rounded-lg text-[10px] font-mono font-bold uppercase border shrink-0 ${
                        userConsents.antiBurnoutEnabled === true
                          ? 'bg-emerald-500/20 border-emerald-500/40 text-emerald-300'
                          : 'bg-white/5 border-white/15 text-gray-300 hover:bg-white/10'
                      }`}
                    >
                      {userConsents.antiBurnoutEnabled === true ? 'Desactivar' : 'Activar'}
                    </button>
                  </div>

                  <div className="p-3.5 rounded-xl bg-[#05050a] border border-white/10 flex items-center justify-between gap-3 md:col-span-2">
                    <div>
                      <div className="text-xs font-bold text-white font-mono">Modo Sencillo Ultra-Limpio (Letra grande y botones claros)</div>
                      <div className="text-[10px] text-gray-400">
                        {easyModeEnabled
                          ? 'Activo: muestra botones grandes, alto contraste y mensajes amplios para leer con máxima claridad.'
                          : 'Desactivado: usa el panel estándar de trabajo con múltiples vistas.'}
                      </div>
                    </div>
                    <button
                      type="button"
                      onClick={() => {
                        const nextVal = !easyModeEnabled;
                        setEasyModeEnabled(nextVal);
                        window.alphaAPI?.saveConfig?.({ easyModeEnabled: nextVal }).catch(() => {});
                        addLog(`Modo Sencillo ${nextVal ? 'activado' : 'desactivado'}.`);
                      }}
                      className={`px-3 py-1.5 rounded-lg text-[10px] font-mono font-bold uppercase border shrink-0 ${
                        easyModeEnabled
                          ? 'bg-emerald-500/20 border-emerald-500/40 text-emerald-300'
                          : 'bg-white/5 border-white/15 text-gray-300 hover:bg-white/10'
                      }`}
                    >
                      {easyModeEnabled ? 'Desactivar' : 'Activar'}
                    </button>
                  </div>

                  <div className="p-3.5 rounded-xl bg-[#05050a] border border-white/10 flex items-center justify-between gap-3 md:col-span-2">
                    <div>
                      <div className="text-xs font-bold text-white font-mono">Puente Remoto PC ↔ Móvil (mismo token)</div>
                      <div className="text-[10px] text-gray-400">
                        {remoteBridgeEnabled
                          ? `Activo (${remoteBridgeStatus?.connected ? `conectado como ${remoteBridgeStatus?.pcHostname || 'PC'}` : 'listo al vincular token'}): permite consultar archivos, pantalla, chats y aprobar acciones desde tu app Android.`
                          : 'Desactivado: el móvil no puede consultar archivos, pantalla ni enviar órdenes a este ordenador.'}
                      </div>
                    </div>
                    <button
                      type="button"
                      onClick={async () => {
                        const nextVal = !remoteBridgeEnabled;
                        setRemoteBridgeEnabled(nextVal);
                        await window.alphaAPI?.saveConfig?.({ remoteBridgeEnabled: nextVal }).catch(() => {});
                        const st = await window.alphaAPI?.remoteBridgeGetStatus?.().catch(() => null);
                        if (st) setRemoteBridgeStatus(st);
                        addLog(`Puente Remoto PC ↔ Móvil ${nextVal ? 'activado' : 'desactivado'}.`);
                      }}
                      className={`px-3 py-1.5 rounded-lg text-[10px] font-mono font-bold uppercase border shrink-0 ${
                        remoteBridgeEnabled
                          ? 'bg-emerald-500/20 border-emerald-500/40 text-emerald-300'
                          : 'bg-white/5 border-white/15 text-gray-300 hover:bg-white/10'
                      }`}
                    >
                      {remoteBridgeEnabled ? 'Desactivar' : 'Activar'}
                    </button>
                  </div>
                </div>

                <div className="flex gap-2">
                  <input
                    type="text"
                    value={memorySearchQuery}
                    onChange={(e) => setMemorySearchQuery(e.target.value)}
                    placeholder="Buscar en recuerdos guardados por título, texto o categoría..."
                    className="flex-1 bg-[#05050a] border border-white/10 rounded-xl px-3.5 py-2 text-xs text-white font-mono outline-none focus:border-purple-500/50"
                  />
                  <button
                    type="button"
                    onClick={() => void loadPrivacyAndMemories(memorySearchQuery)}
                    className="px-4 py-2 rounded-xl bg-purple-600/25 hover:bg-purple-600/40 border border-purple-500/40 text-xs font-mono text-white flex items-center gap-1.5"
                  >
                    <Search className="w-3.5 h-3.5" />
                    Buscar
                  </button>
                </div>

                <div className="space-y-2 max-h-96 overflow-y-auto pr-1">
                  {memoryItems.length === 0 ? (
                    <div className="p-6 text-center rounded-xl bg-[#05050a] border border-white/5 text-xs text-gray-500 font-mono">
                      {memoryLoading ? 'Cargando recuerdos...' : 'No hay recuerdos almacenados que coincidan con la búsqueda (pulsa Actualizar para cargar).'}
                    </div>
                  ) : (
                    memoryItems.map((mem) => (
                      <div key={mem.id} className="p-3.5 rounded-xl bg-[#05050a] border border-white/10 space-y-2">
                        {editingMemoryId === mem.id ? (
                          <div className="space-y-2">
                            <input
                              type="text"
                              value={editingMemoryTitle}
                              onChange={(e) => setEditingMemoryTitle(e.target.value)}
                              className="w-full bg-[#090911] border border-purple-500/40 rounded-lg px-2.5 py-1.5 text-xs text-white font-mono"
                            />
                            <textarea
                              rows={3}
                              value={editingMemoryContent}
                              onChange={(e) => setEditingMemoryContent(e.target.value)}
                              className="w-full bg-[#090911] border border-purple-500/40 rounded-lg px-2.5 py-1.5 text-xs text-gray-200 font-sans"
                            />
                            <div className="flex justify-end gap-2">
                              <button
                                type="button"
                                onClick={() => setEditingMemoryId(null)}
                                className="px-3 py-1 rounded-lg bg-white/5 text-[10px] font-mono text-gray-300"
                              >
                                Cancelar
                              </button>
                              <button
                                type="button"
                                onClick={async () => {
                                  const updated = await window.alphaAPI?.memoryUpdate?.({
                                    id: mem.id,
                                    title: editingMemoryTitle,
                                    content: editingMemoryContent
                                  });
                                  if (updated) {
                                    setMemoryItems((prev) => prev.map((x) => (x.id === mem.id ? updated : x)));
                                  }
                                  setEditingMemoryId(null);
                                }}
                                className="px-3 py-1 rounded-lg bg-emerald-600/30 border border-emerald-500/40 text-[10px] font-mono text-emerald-200"
                              >
                                Guardar corrección
                              </button>
                            </div>
                          </div>
                        ) : (
                          <>
                            <div className="flex items-start justify-between gap-2">
                              <div>
                                <span className="text-[9px] font-mono uppercase px-1.5 py-0.5 rounded bg-purple-500/15 text-purple-300 border border-purple-500/25 mr-2">
                                  {mem.category}
                                </span>
                                <span className="text-xs font-bold text-white">{mem.title || 'Recuerdo'}</span>
                              </div>
                              <div className="flex items-center gap-1.5 flex-shrink-0">
                                <button
                                  type="button"
                                  onClick={() => {
                                    setEditingMemoryId(mem.id);
                                    setEditingMemoryTitle(mem.title || '');
                                    setEditingMemoryContent(mem.content || '');
                                  }}
                                  className="px-2 py-1 rounded bg-white/5 hover:bg-white/10 text-[10px] font-mono text-gray-300 flex items-center gap-1"
                                >
                                  <Edit2 className="w-3 h-3" /> Editar
                                </button>
                                <button
                                  type="button"
                                  onClick={async () => {
                                    const ok = await window.alphaAPI?.memoryDelete?.(mem.id);
                                    if (ok) {
                                      setMemoryItems((prev) => prev.filter((x) => x.id !== mem.id));
                                    }
                                  }}
                                  className="px-2 py-1 rounded bg-rose-500/15 hover:bg-rose-500/30 text-[10px] font-mono text-rose-200 flex items-center gap-1"
                                >
                                  <Trash className="w-3 h-3" /> Borrar
                                </button>
                              </div>
                            </div>
                            <p className="text-[11px] text-gray-300 leading-relaxed whitespace-pre-wrap">{mem.content}</p>
                          </>
                        )}
                      </div>
                    ))
                  )}
                </div>
              </div>
            </div>
          )}

          {/* F. SYSTEM CONFIG SETTINGS */}
          {activeTab === 'settings' && (
            <div className="space-y-6 max-w-xl">
              {/* Perfil, Foto y Tu Plan Actual */}
              <div className={`p-5 rounded-2xl border space-y-4 ${uiPlan.isOwnerCore ? 'bg-amber-950/15 border-amber-500/35' : 'bg-[#0b0c16]/60 border-purple-500/25'}`}>
                <div className="flex flex-wrap items-center justify-between gap-3 border-b border-white/5 pb-3">
                  <div className="flex items-center gap-3">
                    <button
                      type="button"
                      onClick={() => void handlePickProfileAvatar()}
                      title="Elegir foto de perfil"
                      className="relative w-12 h-12 rounded-full bg-gradient-to-tr from-purple-600 to-blue-500 border border-purple-400/50 flex items-center justify-center text-sm font-bold text-white overflow-hidden group cursor-pointer shrink-0"
                    >
                      {profileAvatarDataUrl ? (
                        <img src={profileAvatarDataUrl} alt={username || 'Avatar'} className="w-full h-full object-cover" />
                      ) : (
                        <span>{(username || 'AL').substring(0, 2).toUpperCase()}</span>
                      )}
                    </button>
                    <div>
                      <div className="text-[10px] font-mono uppercase tracking-wider text-gray-400">Tu Perfil y Plan</div>
                      <div className="text-sm font-bold text-white flex items-center gap-1.5">
                        {uiPlan.isOwnerCore ? <Crown className="w-4 h-4 text-amber-300" /> : <Layers className="w-4 h-4 text-purple-300" />}
                        <span>{uiPlan.planName}</span>
                      </div>
                    </div>
                  </div>
                  <div className="flex flex-wrap items-center gap-2">
                    <button
                      type="button"
                      onClick={() => void handlePickProfileAvatar()}
                      className="px-3 py-1.5 rounded-xl bg-white/5 hover:bg-white/10 border border-white/10 text-[10px] font-mono text-white"
                    >
                      Cambiar foto
                    </button>
                    {profileAvatarDataUrl && (
                      <button
                        type="button"
                        onClick={() => void handleRemoveProfileAvatar()}
                        className="px-2.5 py-1.5 rounded-xl bg-rose-500/10 hover:bg-rose-500/20 border border-rose-500/25 text-[10px] font-mono text-rose-200"
                      >
                        Quitar
                      </button>
                    )}
                    <button
                      type="button"
                      onClick={() => {
                        setHelpInitialTopic(uiPlan.topicId);
                        setShowHelpModal(true);
                      }}
                      className="px-3 py-1.5 rounded-xl bg-purple-600/25 hover:bg-purple-600/40 border border-purple-500/40 text-[10px] font-mono font-bold text-white"
                    >
                      Ver funciones de mi plan
                    </button>
                  </div>
                </div>

                <div className="flex gap-2 items-end">
                  <div className="flex-1">
                    <label className="block text-[9px] font-mono tracking-wider uppercase text-gray-400 mb-1">
                      Cómo quieres que Alpha te llame
                    </label>
                    <input
                      type="text"
                      value={username}
                      onChange={(e) => setUsername(e.target.value)}
                      placeholder="Tu nombre"
                      className="w-full bg-[#05050a] border border-white/10 rounded-xl px-3 py-1.5 text-xs text-white font-mono outline-none focus:border-purple-500/50"
                    />
                  </div>
                  <button
                    type="button"
                    onClick={async () => {
                      await handleSaveSettings({ username: username.trim() });
                      setProfileSavedNotice('Nombre guardado.');
                      setTimeout(() => setProfileSavedNotice(''), 2500);
                    }}
                    className="px-3.5 py-1.5 rounded-xl bg-white/10 hover:bg-white/15 border border-white/15 text-[10px] font-mono font-bold uppercase text-white"
                  >
                    Guardar nombre
                  </button>
                  <button
                    type="button"
                    onClick={async () => {
                      const st = await window.alphaAPI?.cloudPlanStatus?.();
                      if (st?.ok) setCloudPlanStatus(st);
                    }}
                    className="px-3 py-1.5 rounded-xl bg-white/5 hover:bg-white/10 border border-white/10 text-[10px] font-mono text-gray-200 flex items-center gap-1"
                    title="Actualizar estado de tu plan"
                  >
                    <RefreshCw className="w-3 h-3" />
                  </button>
                </div>

                {profileSavedNotice && (
                  <p className="text-[10px] font-mono text-emerald-300">{profileSavedNotice}</p>
                )}

                <p className="text-[11px] text-gray-300">{uiPlan.planDesc}</p>
                <div className={`text-[11px] font-mono rounded-xl px-3 py-2 border ${
                  uiPlan.isOwnerCore
                    ? 'text-amber-200 bg-[#05050a] border-amber-500/20'
                    : 'text-purple-200 bg-[#05050a] border-white/10'
                }`}>
                  {uiPlan.quotaLine}
                </div>
              </div>

              <div className="p-6 bg-[#0b0c16]/50 border border-white/5 rounded-2xl space-y-6">
                <div className="flex flex-wrap items-center justify-between gap-2 border-b border-white/5 pb-3">
                  <h3 className="text-xs font-bold text-white uppercase tracking-wider font-mono flex items-center gap-2">
                    <Settings className="w-4 h-4 text-purple-400" />
                    {uiPlan.isEnterpriseOrCore ? 'Preferencias Completas del Desktop' : 'Preferencias Esenciales del Desktop'}
                  </h3>
                  <span
                    className={`px-2.5 py-0.5 rounded-full text-[9px] font-mono uppercase border ${
                      uiPlan.isEnterpriseOrCore
                        ? 'bg-cyan-500/15 border-cyan-500/35 text-cyan-200'
                        : 'bg-purple-500/15 border-purple-500/35 text-purple-200'
                    }`}
                  >
                    {uiPlan.isEnterpriseOrCore ? 'Suite Empresa Completa' : 'Ajustes Esenciales'}
                  </span>
                </div>

                {!uiPlan.isEnterpriseOrCore && (
                  <p className="text-[11px] text-gray-400 leading-relaxed">
                    En <strong className="text-gray-200">{uiPlan.planName}</strong> ves únicamente los ajustes esenciales del día a día. Las calibraciones técnicas de audio, pronunciación, atajos avanzados y respaldos multi-API están incluidas en <strong className="text-cyan-300">Alpha Enterprise</strong>.
                  </p>
                )}

                <div className={`grid ${uiPlan.isEnterpriseOrCore ? 'grid-cols-2' : 'grid-cols-1'} gap-4`}>
                  {/* Selector de Idioma */}
                  <div>
                    <label className="block text-[9px] font-mono tracking-wider uppercase text-gray-400 mb-1.5">Idioma del Sistema</label>
                    <AlphaSelect
                      value={language}
                      onChange={(val) => {
                        setLanguage(val);
                        handleSaveSettings({ language: val });
                      }}
                      options={[
                        { value: 'es', label: 'Español (Castellano)' },
                        { value: 'en', label: 'English (US)' }
                      ]}
                    />
                  </div>

                  {/* Selector de Proveedor de IA (Solo Empresa / Core) */}
                  {uiPlan.isEnterpriseOrCore && (
                    <div>
                      <label className="block text-[9px] font-mono tracking-wider uppercase text-gray-400 mb-1.5">Proveedor de IA</label>
                      <AlphaSelect
                        value={aiProvider}
                        onChange={(val) => {
                          setAiProvider(val);
                          handleSaveSettings({ aiProvider: val });
                        }}
                        options={[
                          { value: 'alpha-cloud', label: 'Alpha Cloud Gateway (Sin Key)' },
                          { value: 'gemini', label: 'Google Gemini (API Key)' },
                          { value: 'groq', label: 'Groq (Ultrarrápido · API Key)' },
                          { value: 'openrouter', label: 'OpenRouter (Multi-modelo · API Key)' },
                          { value: 'openai', label: 'OpenAI (GPT)' },
                          { value: 'claude', label: 'Anthropic Claude' },
                          { value: 'local', label: 'Ollama (Local API)' }
                        ]}
                      />
                    </div>
                  )}
                </div>

                {vaultStatus && (!vaultStatus.available || vaultStatus.warning) && (
                  <div className="p-3 rounded-xl bg-amber-500/10 border border-amber-500/35 text-[11px] text-amber-200 flex items-start gap-2.5">
                    <Shield className="w-4 h-4 text-amber-400 flex-shrink-0 mt-0.5" />
                    <div className="space-y-0.5">
                      <div className="font-bold uppercase tracking-wider text-[10px] text-amber-300">
                        {vaultStatus.available ? 'Aviso de bóveda de secretos (safeStorage)' : 'Almacenamiento seguro no disponible (solo sesión en memoria)'}
                      </div>
                      <p className="text-amber-200/85 leading-relaxed">
                        {vaultStatus.warning || 'safeStorage no está disponible en este entorno. Los secretos no se escriben en texto plano en disco.'}
                      </p>
                    </div>
                  </div>
                )}

                {aiProvider === 'alpha-cloud' ? (
                  <div className="p-4 rounded-xl bg-[#05050a]/80 border border-purple-500/20 space-y-3">
                    {uiPlan.isOwnerCore && (
                      <div>
                        <label className="block text-[9px] font-mono tracking-wider uppercase text-gray-400 mb-1">URL del Gateway Alpha Cloud</label>
                        <input
                          type="text"
                          value={cloudGatewayUrl}
                          onChange={(e) => setCloudGatewayUrl(e.target.value)}
                          placeholder="https://alpha-cloud-gateway.tu-subdominio.workers.dev"
                          className="w-full bg-[#090911] border border-white/10 rounded-xl px-3 py-2 text-xs text-white font-mono outline-none focus:border-purple-500/50"
                        />
                      </div>
                    )}
                    <div>
                      <div className="flex items-center justify-between mb-1">
                        <label className="block text-[9px] font-mono tracking-wider uppercase text-gray-400">Token de Acceso Alpha</label>
                        {cloudGatewayTokenConfigured && (
                          <span className="text-[9px] font-mono text-emerald-400">
                            Configurado ({cloudGatewayTokenPreview || '••••'})
                          </span>
                        )}
                      </div>
                      <div className="flex gap-2">
                        <input
                          type="password"
                          value={cloudGatewayToken}
                          onChange={(e) => setCloudGatewayToken(e.target.value)}
                          placeholder={
                            cloudGatewayTokenConfigured
                              ? `Token cifrado (${cloudGatewayTokenPreview || '••••'}) · escribe solo para reemplazar`
                              : 'ALPHA-AMIGO-01'
                          }
                          className="flex-grow bg-[#090911] border border-white/10 rounded-xl px-3 py-2 text-xs text-white font-mono outline-none focus:border-purple-500/50"
                        />
                        <button
                          type="button"
                          disabled={isTestingCloudGateway}
                          onClick={() => handleTestCloudGateway(true)}
                          className="px-4 py-2 bg-gradient-to-r from-blue-600 to-purple-600 rounded-xl text-[10px] uppercase font-bold tracking-wider hover:opacity-90 disabled:opacity-50"
                        >
                          {isTestingCloudGateway ? 'Probando...' : 'Guardar y Probar'}
                        </button>
                      </div>
                      {cloudGatewayStatus && (
                        <p className="text-[10px] font-mono text-gray-300 mt-2">{cloudGatewayStatus}</p>
                      )}
                    </div>
                  </div>
                ) : aiProvider !== 'local' ? (
                  <div>
                    <div className="flex items-center justify-between mb-1.5">
                      <label className="block text-[9px] font-mono tracking-wider uppercase text-gray-400">API Key Propia</label>
                      {apiKeyConfigured && (
                        <span className="text-[9px] font-mono text-emerald-400">
                          Configurada ({apiKeyPreview || '••••'})
                        </span>
                      )}
                    </div>
                    <div className="flex gap-2">
                      <input
                        type="password"
                        value={apiKey}
                        onChange={(e) => setApiKey(e.target.value)}
                        placeholder={
                          apiKeyConfigured
                            ? `Clave cifrada (${apiKeyPreview || '••••'}) · escribe solo para reemplazar`
                            : 'Introduce tu API Key'
                        }
                        className="flex-grow bg-[#05050a] border border-white/10 rounded-xl px-3 py-2 text-xs text-white font-mono outline-none"
                      />
                      <button
                        type="button"
                        onClick={() => handleSaveSettings({ apiKey })}
                        className="px-4 py-2 bg-gradient-to-r from-blue-600 to-purple-600 rounded-xl text-[10px] uppercase font-bold tracking-wider hover:opacity-90"
                      >
                        Guardar
                      </button>
                    </div>
                  </div>
                ) : null}

                {/* Claves de Respaldo Automático ante Cuota (Groq / OpenRouter - Solo Empresa / Core) */}
                {uiPlan.isEnterpriseOrCore && aiProvider !== 'local' && (
                  <div className="p-4 rounded-xl bg-[#05050a]/70 border border-white/10 space-y-3">
                    <div className="flex items-center justify-between">
                      <span className="text-[10px] font-mono tracking-wider uppercase text-emerald-300 font-bold">
                        Respaldo Automático ante Cuota (429)
                      </span>
                      <span className="text-[9px] text-gray-500">Opcional · Gemini Lite → Groq → OpenRouter</span>
                    </div>
                    <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
                      <div>
                        <div className="flex items-center justify-between mb-1">
                          <label className="text-[9px] font-mono uppercase text-gray-400">Groq API Key</label>
                          {groqApiKeyConfigured && (
                            <span className="text-[9px] font-mono text-emerald-400">({groqApiKeyPreview || '••••'})</span>
                          )}
                        </div>
                        <div className="flex gap-1.5">
                          <input
                            type="password"
                            value={groqApiKey}
                            onChange={(e) => setGroqApiKey(e.target.value)}
                            placeholder={groqApiKeyConfigured ? `Cifrada (${groqApiKeyPreview || '••••'})` : 'gsk_...'}
                            className="flex-grow bg-[#090911] border border-white/10 rounded-xl px-3 py-1.5 text-xs text-white font-mono outline-none focus:border-emerald-500/50"
                          />
                          <button
                            type="button"
                            onClick={() => handleSaveSettings({ groqApiKey })}
                            className="px-3 py-1.5 bg-white/10 hover:bg-emerald-500/20 border border-white/10 rounded-xl text-[9px] font-bold uppercase tracking-wider"
                          >
                            Guardar
                          </button>
                        </div>
                      </div>
                      <div>
                        <div className="flex items-center justify-between mb-1">
                          <label className="text-[9px] font-mono uppercase text-gray-400">OpenRouter API Key</label>
                          {openRouterApiKeyConfigured && (
                            <span className="text-[9px] font-mono text-emerald-400">({openRouterApiKeyPreview || '••••'})</span>
                          )}
                        </div>
                        <div className="flex gap-1.5">
                          <input
                            type="password"
                            value={openRouterApiKey}
                            onChange={(e) => setOpenRouterApiKey(e.target.value)}
                            placeholder={openRouterApiKeyConfigured ? `Cifrada (${openRouterApiKeyPreview || '••••'})` : 'sk-or-v1-...'}
                            className="flex-grow bg-[#090911] border border-white/10 rounded-xl px-3 py-1.5 text-xs text-white font-mono outline-none focus:border-emerald-500/50"
                          />
                          <button
                            type="button"
                            onClick={() => handleSaveSettings({ openRouterApiKey })}
                            className="px-3 py-1.5 bg-white/10 hover:bg-emerald-500/20 border border-white/10 rounded-xl text-[9px] font-bold uppercase tracking-wider"
                          >
                            Guardar
                          </button>
                        </div>
                      </div>
                    </div>
                  </div>
                )}

                {/* Directorio de Workspace */}
                <div className="space-y-2">
                  <label className="block text-[9px] font-mono tracking-wider uppercase text-gray-400">Directorio de Workspace</label>
                  {config.homeWorkspaceRestrictedWarning && (
                    <div className="p-2.5 rounded-xl bg-amber-500/10 border border-amber-500/30 text-[10px] text-amber-200 leading-relaxed">
                      Por seguridad, Alpha acotó el workspace automático anterior (carpeta personal completa) a{' '}
                      <code className="text-amber-300">{config.workspaceDir}</code>. Elige una carpeta específica o confirma explícitamente si quieres autorizar tu carpeta personal completa.
                    </div>
                  )}
                  <div className="flex gap-2">
                    <input
                      type="text"
                      value={workspaceDir}
                      onChange={(e) => setWorkspaceDir(e.target.value)}
                      className="flex-grow bg-[#05050a] border border-white/10 rounded-xl px-3 py-2 text-xs text-white font-mono outline-none"
                    />
                    <button
                      type="button"
                      onClick={async () => {
                        const picked = await window.alphaAPI?.selectDirectory?.({
                          defaultPath: workspaceDir || config.defaultWorkspaceDir,
                          title: 'Elegir carpeta autorizada de trabajo para Alpha'
                        });
                        if (picked) setWorkspaceDir(picked);
                      }}
                      className="px-3 py-2 rounded-xl bg-white/10 hover:bg-white/15 border border-white/10 text-[10px] uppercase font-bold tracking-wider text-white whitespace-nowrap"
                    >
                      Elegir
                    </button>
                    <button
                      type="button"
                      onClick={() => handleSaveSettings({ workspaceDir })}
                      className="px-4 py-2 bg-gradient-to-r from-blue-600 to-purple-600 rounded-xl text-[10px] uppercase font-bold tracking-wider hover:opacity-90"
                    >
                      Actualizar
                    </button>
                  </div>
                </div>

                {/* Autostart toggle */}
                <div className="flex justify-between items-center pt-2">
                  <div>
                    <h4 className="text-xs font-bold text-white font-mono">Inicio Automático con Windows</h4>
                    <p className="text-[10px] text-gray-500 font-medium">Iniciar Alpha de forma discreta al arrancar el ordenador.</p>
                  </div>
                  <button
                    onClick={() => handleSaveSettings({ autoStart: !config.autoStart })}
                    className={`w-11 h-6 rounded-full transition-all duration-300 relative border ${
                      config.autoStart 
                        ? 'bg-purple-600 border-purple-500 shadow-[0_0_8px_rgba(168,85,247,0.3)]' 
                        : 'bg-white/5 border-white/10'
                    }`}
                  >
                    <span className={`absolute top-0.5 w-4.5 h-4.5 rounded-full bg-white transition-all duration-300 ${
                      config.autoStart ? 'left-5.5' : 'left-0.5'
                    }`} />
                  </button>
                </div>

                {/* Atajos avanzados de Teclado Global y Micrófono (Solo Empresa / Core) */}
                {uiPlan.isEnterpriseOrCore && (
                  <>
                <div className="flex justify-between items-center gap-4">
                  <div className="flex-grow">
                    <h4 className="text-xs font-bold text-white font-mono">Atajo de Teclado Global</h4>
                    <p className="text-[10px] text-gray-500 font-medium">Combinación de teclas para abrir/ocultar Alpha en segundo plano.</p>
                  </div>
                  <div className="flex gap-2">
                    <input
                      type="text"
                      value={shortcutInput}
                      onChange={(e) => setShortcutInput(e.target.value)}
                      className="bg-[#030307] border border-white/10 rounded-xl px-3 py-1.5 text-xs text-white outline-none font-mono text-center w-48"
                    />
                    <button
                      onClick={() => handleSaveSettings({ shortcut: shortcutInput })}
                      className="px-3.5 py-1.5 bg-gradient-to-r from-blue-600 to-purple-600 rounded-xl text-[10px] uppercase font-bold tracking-wider hover:opacity-90"
                    >
                      Guardar
                    </button>
                  </div>
                </div>

                {/* Atajo de Teclado para Micrófono (Editable + Captura Interactiva) */}
                <div className="pt-3 border-t border-white/5 space-y-3">
                  <div className="flex justify-between items-center gap-4">
                    <div className="flex-grow">
                      <h4 className="text-xs font-bold text-white font-mono">Atajo para Activar / Detener Micrófono</h4>
                      <p className="text-[10px] text-gray-500 font-medium">
                        Funciona globalmente en Windows. Usa <code className="text-gray-300">Grabar Tecla</code> y pulsa una tecla (ej. F8) o combinación (ej. Ctrl+Shift+M).
                      </p>
                    </div>
                    <div className="flex gap-2 items-center">
                      <input
                        type="text"
                        value={isCapturingVoiceShortcut ? 'Pulsa tecla o combo...' : voiceShortcutInput}
                        onChange={(e) => setVoiceShortcutInput(e.target.value)}
                        readOnly={isCapturingVoiceShortcut}
                        className={`bg-[#030307] border rounded-xl px-3 py-1.5 text-xs outline-none font-mono text-center w-48 ${
                          isCapturingVoiceShortcut
                            ? 'border-purple-500 text-purple-300 animate-pulse'
                            : 'border-white/10 text-white'
                        }`}
                      />
                      <button
                        type="button"
                        onClick={() => setIsCapturingVoiceShortcut((v) => !v)}
                        className={`px-3 py-1.5 rounded-xl text-[10px] uppercase font-bold tracking-wider border transition-all ${
                          isCapturingVoiceShortcut
                            ? 'bg-rose-500/20 border-rose-500/40 text-rose-300'
                            : 'bg-white/5 hover:bg-white/10 border-white/10 text-white'
                        }`}
                      >
                        {isCapturingVoiceShortcut ? 'Cancelar' : 'Grabar Tecla'}
                      </button>
                      <button
                        type="button"
                        onClick={() => {
                          handleSaveSettings({ voiceShortcut: voiceShortcutInput.trim() });
                          addLog(`VoiceControls: Atajo de micrófono guardado: "${voiceShortcutInput.trim()}"`);
                        }}
                        className="px-3.5 py-1.5 bg-gradient-to-r from-blue-600 to-purple-600 rounded-xl text-[10px] uppercase font-bold tracking-wider hover:opacity-90"
                      >
                        Guardar
                      </button>
                    </div>
                  </div>
                </div>
                  </>
                )}

                <div className="pt-3 border-t border-white/5 space-y-3">
                  {/* Palabra Clave (Wake Word) */}
                  <div className="flex justify-between items-center gap-4 pt-2">
                    <div className="flex-grow">
                      <h4 className="text-xs font-bold text-white font-mono">Activar por Palabra Clave (Wake Word)</h4>
                      <p className="text-[10px] text-gray-500 font-medium">
                        Alpha escucha en espera y se activa al oír tu palabra clave (ej. &ldquo;Oye Alpha&rdquo;), usando Whisper local.
                      </p>
                    </div>
                    <div className="flex gap-2 items-center">
                      <input
                        type="text"
                        value={wakeWordInput}
                        onChange={(e) => setWakeWordInput(e.target.value)}
                        placeholder="ej. oye alpha"
                        className="bg-[#030307] border border-white/10 rounded-xl px-3 py-1.5 text-xs text-white outline-none font-mono w-36"
                      />
                      <button
                        type="button"
                        onClick={() => {
                          const cleanWake = wakeWordInput.trim() || 'oye alpha';
                          setWakeWord(cleanWake);
                          setWakeWordInput(cleanWake);
                          handleSaveSettings({ wakeWord: cleanWake });
                          addLog(`VoiceControls: Palabra clave guardada: "${cleanWake}"`);
                        }}
                        className="px-3 py-1.5 bg-white/5 hover:bg-white/10 border border-white/10 rounded-xl text-[10px] uppercase font-bold text-white transition-all"
                      >
                        Guardar
                      </button>
                      <button
                        type="button"
                        onClick={() => {
                          const next = !wakeWordEnabled;
                          setWakeWordEnabled(next);
                          handleSaveSettings({ wakeWordEnabled: next, wakeWord: wakeWordInput.trim() || 'oye alpha' });
                        }}
                        className={`w-11 h-6 rounded-full transition-all duration-300 relative border flex-shrink-0 ${
                          wakeWordEnabled
                            ? 'bg-emerald-600 border-emerald-500 shadow-[0_0_8px_rgba(16,185,129,0.3)]'
                            : 'bg-white/5 border-white/10'
                        }`}
                      >
                        <span className={`absolute top-0.5 w-4.5 h-4.5 rounded-full bg-white transition-all duration-300 ${
                          wakeWordEnabled ? 'left-5.5' : 'left-0.5'
                        }`} />
                      </button>
                    </div>
                  </div>

                  {/* Palabra para Desactivar Voz (Stop Word - Solo Empresa / Core) */}
                  {uiPlan.isEnterpriseOrCore && (
                  <div className="flex justify-between items-center gap-4 pt-2">
                    <div className="flex-grow">
                      <h4 className="text-xs font-bold text-white font-mono">Palabra para Desactivar Voz (Stop Word)</h4>
                      <p className="text-[10px] text-gray-500 font-medium">
                        Di esta frase mientras hablas para detener el micrófono y salir del modo continuo (ej. &ldquo;Para Alpha&rdquo;).
                      </p>
                    </div>
                    <div className="flex gap-2 items-center">
                      <input
                        type="text"
                        value={stopWordInput}
                        onChange={(e) => setStopWordInput(e.target.value)}
                        placeholder="ej. para alpha"
                        className="bg-[#030307] border border-white/10 rounded-xl px-3 py-1.5 text-xs text-white outline-none font-mono w-36"
                      />
                      <button
                        type="button"
                        onClick={() => {
                          const cleanStop = stopWordInput.trim() || 'para alpha';
                          setStopWord(cleanStop);
                          setStopWordInput(cleanStop);
                          stopWordRef.current = cleanStop;
                          handleSaveSettings({ stopWord: cleanStop });
                          addLog(`VoiceControls: Palabra de desactivación guardada: "${cleanStop}"`);
                        }}
                        className="px-3 py-1.5 bg-white/5 hover:bg-white/10 border border-white/10 rounded-xl text-[10px] uppercase font-bold text-white transition-all"
                      >
                        Guardar
                      </button>
                    </div>
                  </div>
                  )}
                  {/* Escucha en segundo plano y bandeja */}
                  <div className="flex justify-between items-center gap-4 pt-2 border-t border-white/5">
                    <div>
                      <h4 className="text-xs font-bold text-white font-mono">Escucha y Respuesta en Segundo Plano</h4>
                      <p className="text-[10px] text-gray-500 font-medium">
                        Mantiene activo &ldquo;{wakeWord}&rdquo; y los avisos hablados aunque minimices Alpha o uses otras ventanas sin robar foco.
                      </p>
                    </div>
                    <button
                      type="button"
                      onClick={() => {
                        const next = !backgroundListening;
                        setBackgroundListening(next);
                        handleSaveSettings({ backgroundListening: next });
                      }}
                      className={`w-11 h-6 rounded-full transition-all duration-300 relative border flex-shrink-0 ${
                        backgroundListening
                          ? 'bg-emerald-600 border-emerald-500 shadow-[0_0_8px_rgba(16,185,129,0.3)]'
                          : 'bg-white/5 border-white/10'
                      }`}
                    >
                      <span className={`absolute top-0.5 w-4.5 h-4.5 rounded-full bg-white transition-all duration-300 ${
                        backgroundListening ? 'left-5.5' : 'left-0.5'
                      }`} />
                    </button>
                  </div>

                  {uiPlan.isEnterpriseOrCore && (
                  <div className="flex justify-between items-center gap-4 pt-1">
                    <div>
                      <h4 className="text-xs font-bold text-white font-mono">Minimizar a la Bandeja del Sistema</h4>
                      <p className="text-[10px] text-gray-500 font-medium">
                        Si se activa, oculta el icono de la barra inferior y lo deja solo junto al reloj/WiFi. Desactívalo para mantenerlo visible abajo aunque escuche en segundo plano.
                      </p>
                    </div>
                    <button
                      type="button"
                      onClick={() => {
                        const next = !minimizeToTray;
                        setMinimizeToTray(next);
                        handleSaveSettings({ minimizeToTray: next });
                      }}
                      className={`w-11 h-6 rounded-full transition-all duration-300 relative border flex-shrink-0 ${
                        minimizeToTray
                          ? 'bg-purple-600 border-purple-500 shadow-[0_0_8px_rgba(168,85,247,0.3)]'
                          : 'bg-white/5 border-white/10'
                      }`}
                    >
                      <span className={`absolute top-0.5 w-4.5 h-4.5 rounded-full bg-white transition-all duration-300 ${
                        minimizeToTray ? 'left-5.5' : 'left-0.5'
                      }`} />
                    </button>
                  </div>
                  )}
                </div>

                {uiPlan.isOwnerCore && (
                  <>
                {/* Developer view toggle (Solo Propietario / Core) */}
                <div className="flex justify-between items-center">
                  <div>
                    <h4 className="text-xs font-bold text-white font-mono">Modo Desarrollador Integrado</h4>
                    <p className="text-[10px] text-gray-500 font-medium">Habilita paneles laterales con telemetría de rendimiento y variables de IA.</p>
                  </div>
                  <button
                    onClick={() => {
                      const nextDev = !isDeveloperMode;
                      setIsDeveloperMode(nextDev);
                      if (window.alphaAPI) {
                        window.alphaAPI.saveConfig({ developerMode: nextDev });
                      }
                    }}
                    className={`w-11 h-6 rounded-full transition-all duration-300 relative border ${
                      isDeveloperMode 
                        ? 'bg-purple-600 border-purple-500 shadow-[0_0_8px_rgba(168,85,247,0.3)]' 
                        : 'bg-white/5 border-white/10'
                    }`}
                  >
                    <span className={`absolute top-0.5 w-4.5 h-4.5 rounded-full bg-white transition-all duration-300 ${
                      isDeveloperMode ? 'left-5.5' : 'left-0.5'
                    }`} />
                  </button>
                </div>

                {/* Bitácora de Auditoría del Orquestador (Solo Devs) */}
                {isDeveloperMode && (
                  <div className="space-y-3 pt-4 border-t border-white/5">
                    <h4 className="text-[10px] font-bold text-gray-400 uppercase tracking-widest font-mono flex items-center gap-1.5">
                      <Terminal className="w-3.5 h-3.5 text-purple-400" />
                      Auditoría: Intelligence Orchestrator
                    </h4>
                    <div className="space-y-2 max-h-40 overflow-y-auto pr-1">
                      {orchestratorHistory.length > 0 ? (
                        orchestratorHistory.map((log: any, idx: number) => (
                          <div key={idx} className="p-2.5 rounded-lg bg-black/40 border border-white/5 text-[9px] font-mono leading-normal">
                            <div className="flex justify-between text-gray-400 font-bold mb-1">
                              <span>[{log.classifiedCategory}] Complejidad: {log.calculatedComplexity}</span>
                              <span className={log.success ? 'text-emerald-400' : 'text-red-400'}>
                                {log.success ? (log.fallbackUsed ? 'Fallback' : 'OK') : 'Error'}
                              </span>
                            </div>
                            <div className="text-gray-300">
                              Selección: <span className="text-blue-400 font-bold">{log.selectedProvider} ({log.selectedModel})</span>
                            </div>
                            <div className="flex justify-between text-gray-500 mt-1">
                              <span>Latencia: {log.latencyMs}ms</span>
                              <span>{log.timestamp.split('T')[1].substring(0, 8)}</span>
                            </div>
                          </div>
                        ))
                      ) : (
                        <div className="p-4 text-center text-[10px] text-gray-600 bg-white/[0.01] border border-white/5 rounded-xl font-mono">
                          Sin transacciones registradas. Alpha decidirá en tu primera interacción.
                        </div>
                      )}
                    </div>
                  </div>
                )}

                {/* Consola de logs e historial */}
                <div className="space-y-3 pt-2">
                  <h4 className="text-[10px] font-bold text-gray-400 uppercase tracking-widest font-mono">Consola de Eventos y Logs</h4>
                    <div className="p-4 bg-black/60 border border-white/5 rounded-xl h-32 overflow-y-auto font-mono text-[9px] text-gray-400 space-y-1">
                      {systemLogs.map((log, idx) => (
                        <div key={idx} className="truncate select-text">{log}</div>
                      ))}
                      </div>
                    </div>
                  </>
                )}
              </div>

              {/* Alpha Cloud Voice Gateway / Síntesis de Voz Natural (TTS) */}
              <div className="p-6 bg-[#0b0c16]/50 border border-white/5 rounded-2xl space-y-5">
                <div className="flex items-center justify-between border-b border-white/5 pb-3">
                  <h3 className="text-xs font-bold text-white uppercase tracking-wider font-mono flex items-center gap-2">
                    <Volume2 className="w-4 h-4 text-cyan-400" />
                    Voz de Alpha (Motor Neural TTS)
                  </h3>
                  <span className={`px-2 py-0.5 rounded text-[9px] font-mono uppercase border ${
                    ttsPrefs.mode === 'system'
                      ? 'bg-amber-500/10 border-amber-500/30 text-amber-300'
                      : 'bg-emerald-500/10 border-emerald-500/30 text-emerald-300'
                  }`}>
                    {ttsLastEngineLabel}
                  </span>
                </div>

                <p className="text-[11px] text-gray-400 leading-relaxed">
                  Alpha utiliza voces neurales naturales en streaming sin exigir descargas ni programas externos. Si tienes Voice Studio activo, lo usará automáticamente en modo Automático.
                </p>

                <div className={`grid grid-cols-1 ${uiPlan.isEnterpriseOrCore ? 'md:grid-cols-3' : 'md:grid-cols-2'} gap-3`}>
                  {uiPlan.isEnterpriseOrCore && (
                  <div>
                    <label className="block text-[9px] font-mono tracking-wider uppercase text-gray-400 mb-1">
                      Motor TTS
                    </label>
                    <AlphaSelect
                      value={ttsPrefs.mode}
                      onChange={async (val) => {
                        const mode = val as 'auto' | 'alpha-cloud' | 'voicestudio-local' | 'system';
                        setTtsPrefs((prev) => ({ ...prev, mode }));
                        if (window.alphaAPI?.voiceTtsUpdatePreferences) {
                          const saved = await window.alphaAPI.voiceTtsUpdatePreferences({ mode });
                          if (saved) setTtsPrefs(saved);
                        }
                        addLog(`TTS: Motor cambiado a "${mode}".`);
                      }}
                      options={[
                        { value: 'auto', label: 'Automático (Clonada → Neural → Sistema)' },
                        { value: 'alpha-cloud', label: 'Alpha Cloud Neural (Natural Directo)' },
                        { value: 'voicestudio-local', label: 'Solo Voice Studio Local' },
                        { value: 'system', label: 'Voz Windows Local (Offline Básico)' }
                      ]}
                    />
                  </div>
                  )}

                  <div>
                    <label className="block text-[9px] font-mono tracking-wider uppercase text-gray-400 mb-1">
                      Voz Principal de Alpha
                    </label>
                    <AlphaSelect
                      value={ttsPrefs.voiceId}
                      onChange={async (voiceId) => {
                        setTtsPrefs((prev) => ({ ...prev, voiceId }));
                        if (window.alphaAPI?.voiceTtsUpdatePreferences) {
                          const saved = await window.alphaAPI.voiceTtsUpdatePreferences({ voiceId });
                          if (saved) setTtsPrefs(saved);
                        }
                        addLog(`TTS: Voz seleccionada "${voiceId}".`);
                      }}
                      options={(ttsCatalog.length > 0
                        ? ttsCatalog
                        : [
                            {
                              id: 'es-ES-AlvaroNeural',
                              name: 'Álvaro (España · Neural)',
                              provider: 'edge-neural' as const,
                              tier: 'free' as const,
                              description: 'Voz masculina española natural por defecto.'
                            }
                          ]
                      ).map((v) => ({
                        value: v.id,
                        label: `${v.name} · ${v.tier === 'pro' ? 'Studio HD' : 'Gratis'}`
                      }))}
                    />
                  </div>

                  <div>
                    <label className="block text-[9px] font-mono tracking-wider uppercase text-gray-400 mb-1">
                      Velocidad ({ttsPrefs.rate.toFixed(2)}x)
                    </label>
                    <AlphaSelect
                      value={String(ttsPrefs.rate)}
                      onChange={async (val) => {
                        const rate = Number.parseFloat(val) || 1.05;
                        setTtsPrefs((prev) => ({ ...prev, rate }));
                        if (window.alphaAPI?.voiceTtsUpdatePreferences) {
                          const saved = await window.alphaAPI.voiceTtsUpdatePreferences({ rate });
                          if (saved) setTtsPrefs(saved);
                        }
                      }}
                      options={[
                        { value: '0.9', label: '0.90x Pausada' },
                        { value: '1', label: '1.00x Estándar' },
                        { value: '1.05', label: '1.05x Natural (Recomendada)' },
                        { value: '1.15', label: '1.15x Dinámica' },
                        { value: '1.3', label: '1.30x Rápida' }
                      ]}
                    />
                  </div>
                </div>

                {(() => {
                  const selectedVoiceInfo = ttsCatalog.find((v) => v.id === ttsPrefs.voiceId);
                  if (!selectedVoiceInfo) return null;
                  return (
                    <div className="p-3 rounded-xl bg-black/40 border border-white/5 flex flex-wrap items-center justify-between gap-2 text-[10px] font-mono">
                      <span className="text-gray-300">{selectedVoiceInfo.description}</span>
                      <span className={`px-2 py-0.5 rounded uppercase border ${
                        selectedVoiceInfo.tier === 'pro'
                          ? 'bg-purple-500/15 border-purple-500/30 text-purple-300'
                          : 'bg-cyan-500/10 border-cyan-500/30 text-cyan-300'
                      }`}>
                        {selectedVoiceInfo.provider === 'gemini-tts' ? 'Gemini Audio · Usa Cuota' : 'Neural Gratis · 0 Tokens'}
                      </span>
                    </div>
                  );
                })()}

                <div className="flex flex-wrap gap-2">
                  <button
                    type="button"
                    onClick={() => {
                      voiceManager.setOptions({
                        ttsMode: ttsPrefs.mode,
                        ttsVoiceId: ttsPrefs.voiceId,
                        rate: ttsPrefs.rate,
                        speechPreferences: speechPrefs
                      });
                      const samplePhrase =
                        language === 'en'
                          ? `Hello ${username}, I am Alpha speaking with my new natural neural voice.`
                          : `Hola ${username}, soy Alpha hablando con mi nuevo motor de voz neural natural. Todo está listo para ayudarte.`;
                      void voiceManager.speak(samplePhrase, {
                        voiceId: ttsPrefs.voiceId,
                        mode: ttsPrefs.mode,
                        rate: ttsPrefs.rate
                      });
                    }}
                    className="px-4 py-2 bg-gradient-to-r from-cyan-600 to-blue-600 hover:opacity-90 rounded-xl text-[10px] font-mono uppercase font-bold text-white transition-all flex items-center gap-1.5"
                  >
                    <Volume2 className="w-3.5 h-3.5" />
                    Probar Voz de Alpha
                  </button>
                  {isSpeaking && (
                    <button
                      type="button"
                      onClick={() => voiceManager.stopSpeaking()}
                      className="px-3.5 py-2 bg-rose-600/20 hover:bg-rose-600/30 border border-rose-500/30 rounded-xl text-[10px] font-mono uppercase font-bold text-rose-300 transition-all"
                    >
                      Detener Audio
                    </button>
                  )}
                </div>

                {/* Filtros de Voz y Pronunciación en Tiempo Real (Solo Empresa / Core) */}
                {uiPlan.isEnterpriseOrCore && (
                <div className="pt-4 border-t border-white/5 space-y-3">
                  <div className="flex items-center justify-between">
                    <span className="text-[10px] font-mono uppercase tracking-wider text-gray-300 font-bold">
                      Pronunciación y Filtrado al Hablar (Sin Recompilar)
                    </span>
                  </div>

                  <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
                    <label className="flex items-center justify-between gap-2 p-2.5 rounded-xl bg-black/35 border border-white/5 cursor-pointer text-[11px] text-gray-300">
                      <span>Omitir paréntesis <code className="text-[10px] text-gray-400">(...)</code></span>
                      <input
                        type="checkbox"
                        checked={speechPrefs.omitParentheses}
                        onChange={async (e) => {
                          const next = normalizeSpeechPreferences({
                            ...speechPrefs,
                            omitParentheses: e.target.checked
                          });
                          setSpeechPrefs(next);
                          const saved = await window.alphaAPI?.voiceSpeechUpdatePreferences?.(next);
                          if (saved) setSpeechPrefs(normalizeSpeechPreferences(saved));
                        }}
                        className="accent-cyan-500"
                      />
                    </label>

                    <label className="flex items-center justify-between gap-2 p-2.5 rounded-xl bg-black/35 border border-white/5 cursor-pointer text-[11px] text-gray-300">
                      <span>Limpiar símbolos Markdown</span>
                      <input
                        type="checkbox"
                        checked={speechPrefs.stripMarkdownSymbols}
                        onChange={async (e) => {
                          const next = normalizeSpeechPreferences({
                            ...speechPrefs,
                            stripMarkdownSymbols: e.target.checked
                          });
                          setSpeechPrefs(next);
                          const saved = await window.alphaAPI?.voiceSpeechUpdatePreferences?.(next);
                          if (saved) setSpeechPrefs(normalizeSpeechPreferences(saved));
                        }}
                        className="accent-cyan-500"
                      />
                    </label>

                    <div>
                      <AlphaSelect
                        value={speechPrefs.slashMode}
                        onChange={async (val) => {
                          const slashMode = val === 'omit' || val === 'raw' ? val : 'barra';
                          const next = normalizeSpeechPreferences({ ...speechPrefs, slashMode });
                          setSpeechPrefs(next);
                          const saved = await window.alphaAPI?.voiceSpeechUpdatePreferences?.(next);
                          if (saved) setSpeechPrefs(normalizeSpeechPreferences(saved));
                        }}
                        options={[
                          { value: 'barra', label: 'Leer "/" como "barra"' },
                          { value: 'omit', label: 'Omitir "/"' },
                          { value: 'raw', label: 'Dejar "/" tal cual' }
                        ]}
                      />
                    </div>
                  </div>

                  <div className="space-y-2">
                    <div className="flex flex-wrap gap-2 items-center">
                      <input
                        type="text"
                        value={newSpeechFrom}
                        onChange={(e) => setNewSpeechFrom(e.target.value)}
                        placeholder="Texto escrito (ej. Alfa o km/h)"
                        className="flex-1 min-w-[140px] px-3 py-1.5 rounded-lg bg-black/40 border border-white/10 text-[11px] text-white placeholder-gray-500 focus:outline-none focus:border-cyan-500/40"
                      />
                      <input
                        type="text"
                        value={newSpeechTo}
                        onChange={(e) => setNewSpeechTo(e.target.value)}
                        placeholder="Cómo leerlo (ej. Alpha o kilómetros por hora)"
                        className="flex-1 min-w-[160px] px-3 py-1.5 rounded-lg bg-black/40 border border-white/10 text-[11px] text-white placeholder-gray-500 focus:outline-none focus:border-cyan-500/40"
                      />
                      <button
                        type="button"
                        onClick={async () => {
                          const from = newSpeechFrom.trim();
                          if (!from) return;
                          const nextRules = [
                            ...speechPrefs.customReplacements.filter(
                              (r) => r.from.toLowerCase() !== from.toLowerCase()
                            ),
                            { from, to: newSpeechTo.trim() }
                          ];
                          const next = normalizeSpeechPreferences({
                            ...speechPrefs,
                            customReplacements: nextRules
                          });
                          setSpeechPrefs(next);
                          setNewSpeechFrom('');
                          setNewSpeechTo('');
                          const saved = await window.alphaAPI?.voiceSpeechUpdatePreferences?.(next);
                          if (saved) setSpeechPrefs(normalizeSpeechPreferences(saved));
                        }}
                        className="px-3 py-1.5 rounded-lg bg-cyan-500/15 hover:bg-cyan-500/25 border border-cyan-500/30 text-[10px] font-mono uppercase text-cyan-200 flex items-center gap-1"
                      >
                        <Plus className="w-3 h-3" />
                        Añadir regla
                      </button>
                    </div>

                    {speechPrefs.customReplacements.length > 0 && (
                      <div className="flex flex-wrap gap-1.5">
                        {speechPrefs.customReplacements.map((rule) => (
                          <span
                            key={rule.from}
                            className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full bg-white/[0.04] border border-white/10 text-[10px] font-mono text-gray-300"
                          >
                            <span>
                              &quot;{rule.from}&quot; → &quot;{rule.to || '(omitir)'}&quot;
                            </span>
                            <button
                              type="button"
                              aria-label={`Eliminar regla ${rule.from}`}
                              onClick={async () => {
                                const next = normalizeSpeechPreferences({
                                  ...speechPrefs,
                                  customReplacements: speechPrefs.customReplacements.filter(
                                    (r) => r.from !== rule.from
                                  )
                                });
                                setSpeechPrefs(next);
                                const saved = await window.alphaAPI?.voiceSpeechUpdatePreferences?.(next);
                                if (saved) setSpeechPrefs(normalizeSpeechPreferences(saved));
                              }}
                              className="text-gray-400 hover:text-rose-300"
                            >
                              <X className="w-3 h-3" />
                            </button>
                          </span>
                        ))}
                      </div>
                    )}
                  </div>
                </div>
                )}
              </div>

              {/* Identidad Vocal, Memoria de Dispositivo y Voice Studio (Solo Propietario / Core) */}
              {uiPlan.isOwnerCore && (
              <div className="p-6 bg-[#0b0c16]/50 border border-white/5 rounded-2xl space-y-5">
                <div className="flex items-center justify-between border-b border-white/5 pb-3">
                  <h3 className="text-xs font-bold text-white uppercase tracking-wider font-mono flex items-center gap-2">
                    <Mic className="w-4 h-4 text-purple-400" />
                    Identidad Vocal & Voice Studio
                  </h3>
                  <span className={`px-2 py-0.5 rounded text-[9px] font-mono uppercase border ${
                    voiceIdentity?.profile?.sampleStatus === 'synced_voice_studio'
                      ? 'bg-emerald-500/10 border-emerald-500/30 text-emerald-400'
                      : voiceIdentity?.profile?.sampleStatus === 'recorded_local'
                        ? 'bg-amber-500/10 border-amber-500/30 text-amber-300'
                        : 'bg-white/5 border-white/10 text-gray-400'
                  }`}>
                    {voiceIdentity?.profile?.sampleStatus === 'synced_voice_studio'
                      ? 'Clonada en Voice Studio'
                      : voiceIdentity?.profile?.sampleStatus === 'recorded_local'
                        ? 'Muestra Local Lista'
                        : voiceIdentity?.profile?.sampleStatus === 'skipped'
                          ? 'Omitida'
                          : 'Sin Muestra'}
                  </span>
                </div>

                <div className="grid grid-cols-2 gap-3 text-[10px] font-mono bg-black/40 border border-white/5 rounded-xl p-3">
                  <div>
                    <span className="text-gray-500 block">Controlador Activo</span>
                    <span className="text-white font-bold">{username}</span>
                  </div>
                  <div>
                    <span className="text-gray-500 block">Equipo / Dispositivo</span>
                    <span className="text-purple-300 truncate block">
                      {voiceIdentity?.deviceContext?.hostname || 'Local'} ({voiceIdentity?.deviceContext?.deviceId || 'pendiente'})
                    </span>
                  </div>
                </div>

                <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
                  <div>
                    <label className="block text-[9px] font-mono tracking-wider uppercase text-gray-400 mb-1">URL Voice Studio Local</label>
                    <input
                      type="text"
                      value={voiceStudioEndpoint}
                      onChange={(e) => setVoiceStudioEndpoint(e.target.value)}
                      className="w-full bg-[#05050a] border border-white/10 rounded-xl px-3 py-2 text-xs text-white font-mono outline-none"
                      placeholder="http://127.0.0.1:3900"
                    />
                  </div>
                  <div>
                    <label className="block text-[9px] font-mono tracking-wider uppercase text-gray-400 mb-1">ID de Voz en Voice Studio</label>
                    <input
                      type="text"
                      value={voiceStudioVoiceId}
                      onChange={(e) => setVoiceStudioVoiceId(e.target.value)}
                      className="w-full bg-[#05050a] border border-white/10 rounded-xl px-3 py-2 text-xs text-white font-mono outline-none"
                      placeholder="Se asigna al clonar"
                    />
                  </div>
                  <div>
                    <label className="block text-[9px] font-mono tracking-wider uppercase text-gray-400 mb-1">Ruta Clone API</label>
                    <input
                      type="text"
                      value={voiceStudioClonePath}
                      onChange={(e) => setVoiceStudioClonePath(e.target.value)}
                      className="w-full bg-[#05050a] border border-white/10 rounded-xl px-3 py-2 text-xs text-white font-mono outline-none"
                    />
                  </div>
                  <div>
                    <label className="block text-[9px] font-mono tracking-wider uppercase text-gray-400 mb-1">Ruta TTS API</label>
                    <input
                      type="text"
                      value={voiceStudioTtsPath}
                      onChange={(e) => setVoiceStudioTtsPath(e.target.value)}
                      className="w-full bg-[#05050a] border border-white/10 rounded-xl px-3 py-2 text-xs text-white font-mono outline-none"
                    />
                  </div>
                </div>

                {voiceStudioHealth && (
                  <div className={`flex flex-wrap items-center justify-between gap-2 px-3 py-2 rounded-xl border text-[10px] font-mono ${
                    voiceStudioHealth.online
                      ? 'bg-emerald-500/10 border-emerald-500/25 text-emerald-300'
                      : 'bg-red-500/10 border-red-500/25 text-red-300'
                  }`}>
                    <span>
                      {voiceStudioHealth.online
                        ? `Motor activo: ${voiceStudioHealth.engine || 'omnivoice'} (${voiceStudioHealth.device || 'cpu'}) · v${voiceStudioHealth.version || '?'}`
                        : `Sin conexión con ${voiceStudioHealth.endpoint}`}
                    </span>
                    {voiceStudioHealth.online && voiceStudioHealth.profiles.length > 0 && (
                      <span className="text-emerald-400/80">{voiceStudioHealth.profiles.length} perfiles detectados</span>
                    )}
                  </div>
                )}

                {voiceStudioHealth?.online && voiceStudioHealth.profiles.length > 0 && (
                  <div>
                    <label className="block text-[9px] font-mono tracking-wider uppercase text-gray-400 mb-1">
                      Seleccionar Perfil Existente en Voice Studio
                    </label>
                    <AlphaSelect
                      value={voiceStudioVoiceId}
                      onChange={async (selectedId) => {
                        setVoiceStudioVoiceId(selectedId);
                        if (window.alphaAPI?.voiceProfileUpdate) {
                          await window.alphaAPI.voiceProfileUpdate(username, {
                            voiceStudioEndpoint,
                            voiceStudioClonePath,
                            voiceStudioTtsPath,
                            voiceStudioVoiceId: selectedId || null,
                            clonedVoiceEnabled: true
                          });
                          setClonedVoiceEnabled(true);
                          setSampleStatusMsg(`Perfil de Voice Studio vinculado: ${selectedId}`);
                        }
                      }}
                      options={voiceStudioHealth.profiles.map((p) => ({
                        value: p.id,
                        label: `${p.name} (${p.id} · ${p.kind || 'clone'}${p.isDemo ? ' · demo' : ''})`
                      }))}
                    />
                  </div>
                )}

                <div className="flex justify-between items-center">
                  <div>
                    <h4 className="text-xs font-bold text-white font-mono">Usar Voz Clonada de Voice Studio</h4>
                    <p className="text-[10px] text-gray-500">Si Voice Studio no responde, Alpha usará la voz local automáticamente.</p>
                  </div>
                  <button
                    type="button"
                    onClick={async () => {
                      const nextVal = !clonedVoiceEnabled;
                      setClonedVoiceEnabled(nextVal);
                      if (window.alphaAPI?.voiceProfileUpdate) {
                        await window.alphaAPI.voiceProfileUpdate(username, {
                          voiceStudioEndpoint,
                          voiceStudioClonePath,
                          voiceStudioTtsPath,
                          voiceStudioVoiceId: voiceStudioVoiceId || null,
                          clonedVoiceEnabled: nextVal
                        });
                      }
                    }}
                    className={`w-11 h-6 rounded-full transition-all duration-300 relative border ${
                      clonedVoiceEnabled
                        ? 'bg-purple-600 border-purple-500 shadow-[0_0_8px_rgba(168,85,247,0.3)]'
                        : 'bg-white/5 border-white/10'
                    }`}
                  >
                    <span className={`absolute top-0.5 w-4.5 h-4.5 rounded-full bg-white transition-all duration-300 ${
                      clonedVoiceEnabled ? 'left-5.5' : 'left-0.5'
                    }`} />
                  </button>
                </div>

                {sampleStatusMsg && (
                  <div className="p-2.5 rounded-xl bg-purple-500/10 border border-purple-500/20 text-[10px] text-purple-200 font-mono">
                    {sampleStatusMsg}
                  </div>
                )}

                <div className="flex flex-wrap gap-2">
                  <button
                    type="button"
                    onClick={handleCheckVoiceStudio}
                    disabled={isCheckingVoiceStudio}
                    className="px-3.5 py-2 bg-white/5 hover:bg-white/10 border border-white/10 rounded-xl text-[10px] font-mono uppercase font-bold text-cyan-300 transition-all disabled:opacity-50"
                  >
                    {isCheckingVoiceStudio ? 'Comprobando...' : 'Probar Conexión'}
                  </button>
                  <button
                    type="button"
                    onClick={() => setShowVoiceSampleModal(true)}
                    className="px-3.5 py-2 bg-white/5 hover:bg-white/10 border border-white/10 rounded-xl text-[10px] font-mono uppercase font-bold text-white transition-all flex items-center gap-1.5"
                  >
                    <Mic className="w-3.5 h-3.5 text-purple-400" />
                    Grabar Muestra (10s)
                  </button>
                  <button
                    type="button"
                    onClick={handleSyncVoiceStudio}
                    className="px-3.5 py-2 bg-gradient-to-r from-blue-600 to-purple-600 rounded-xl text-[10px] font-mono uppercase font-bold text-white hover:opacity-90 transition-all"
                  >
                    Sincronizar con Voice Studio
                  </button>
                  {voiceStudioVoiceId && (
                    <button
                      type="button"
                      onClick={() => voiceManager.speak('Hola, esta es mi voz conectada con Voice Studio.')}
                      className="px-3.5 py-2 bg-emerald-600/20 hover:bg-emerald-600/30 border border-emerald-500/30 rounded-xl text-[10px] font-mono uppercase font-bold text-emerald-300 transition-all"
                    >
                      Probar Voz
                    </button>
                  )}
                </div>
              </div>
              )}

              {/* Reconocimiento de Voz (STT Local y Respaldo) */}
              <div className="p-6 bg-[#0b0c16]/50 border border-white/5 rounded-2xl space-y-4">
                <div className="flex items-center justify-between border-b border-white/5 pb-3">
                  <h3 className="text-xs font-bold text-white uppercase tracking-wider font-mono flex items-center gap-2">
                    <Mic className="w-4 h-4 text-emerald-400" />
                    {uiPlan.isOwnerCore ? 'Reconocimiento de Voz (STT Local Whisper)' : 'Reconocimiento de Voz'}
                  </h3>
                  <span className={`px-2 py-0.5 rounded text-[9px] font-mono uppercase border ${
                    sttStatus?.installed
                      ? 'bg-emerald-500/10 border-emerald-500/30 text-emerald-400'
                      : 'bg-amber-500/10 border-amber-500/30 text-amber-300'
                  }`}>
                    {sttStatus?.installed ? 'Listo sin conexión' : uiPlan.isOwnerCore ? 'Faltan Componentes' : 'Opcional sin conexión'}
                  </span>
                </div>

                {uiPlan.isEnterpriseOrCore && (
                <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
                  <div>
                    <label className="block text-[9px] font-mono tracking-wider uppercase text-gray-400 mb-1">Proveedor Principal STT (Dictado)</label>
                    <AlphaSelect
                      value={sttPrefs.primaryProvider}
                      onChange={async (val) => {
                        const next = { ...sttPrefs, primaryProvider: val as any };
                        setSttPrefs(next);
                        if (window.alphaAPI?.voiceSttUpdatePreferences) {
                          await window.alphaAPI.voiceSttUpdatePreferences({ primaryProvider: next.primaryProvider });
                        }
                      }}
                      options={[
                        { value: 'groq_whisper', label: 'Groq Whisper Large v3 Turbo (Alta precisión)' },
                        { value: 'google_ai_studio', label: 'Google AI Studio (Gemini Audio · Nube)' },
                        { value: 'whisper_local', label: 'Whisper.cpp Local (Gratis / Offline)' }
                      ]}
                    />
                  </div>
                  <div>
                    <label className="block text-[9px] font-mono tracking-wider uppercase text-gray-400 mb-1">Modelo Whisper Local (Offline / Respaldo)</label>
                    <AlphaSelect
                      value={sttPrefs.whisperModel}
                      onChange={async (val) => {
                        const model = val as any;
                        setSttPrefs({ ...sttPrefs, whisperModel: model });
                        if (window.alphaAPI?.voiceSttUpdatePreferences) {
                          await window.alphaAPI.voiceSttUpdatePreferences({ whisperModel: model });
                        }
                        const s = await window.alphaAPI?.voiceSttStatus?.(model);
                        if (s) setSttStatus(s);
                      }}
                      options={[
                        { value: 'base-q5_1', label: 'Base Q5_1 (~60 MB · Rápido CPU)' },
                        { value: 'small-q5_1', label: 'Small Q5_1 (~190 MB · Mayor precisión offline)' }
                      ]}
                    />
                  </div>
                </div>
                )}

                <div>
                  <label className="block text-[9px] font-mono tracking-wider uppercase text-gray-400 mb-1">
                    Glosario de Dictado (nombres propios o palabras técnicas)
                  </label>
                  <div className="flex gap-2">
                    <input
                      type="text"
                      value={sttPrefs.vocabularyHints || ''}
                      onChange={(e) => setSttPrefs({ ...sttPrefs, vocabularyHints: e.target.value })}
                      placeholder="Ej: Alberto, Notion, Primal, Docker, Next.js..."
                      className="flex-1 bg-[#05050a] border border-white/10 rounded-xl px-3 py-2 text-xs text-white outline-none focus:border-purple-500/50"
                    />
                    <button
                      type="button"
                      onClick={async () => {
                        const hints = String(sttPrefs.vocabularyHints || '').trim();
                        if (window.alphaAPI?.voiceSttUpdatePreferences) {
                          await window.alphaAPI.voiceSttUpdatePreferences({ vocabularyHints: hints });
                          addLog('STT: Glosario personal de dictado guardado.');
                        }
                      }}
                      className="px-3 py-2 rounded-xl bg-purple-600/20 hover:bg-purple-600/35 border border-purple-500/40 text-[10px] font-mono font-bold uppercase text-purple-200 transition-all shrink-0"
                    >
                      Guardar glosario
                    </button>
                  </div>
                  <p className="text-[10px] text-gray-500 mt-1">
                    Cascada inteligente activa: Groq Whisper Large v3 Turbo → Gemini Flash Audio → Whisper Local (y detección «oye alpha» en local para ahorrar cuota).
                  </p>
                </div>

                <div className="flex justify-between items-center">
                  <div>
                    <h4 className="text-xs font-bold text-white font-mono">Transmisión y Respaldo en la Nube</h4>
                    <p className="text-[10px] text-gray-500">Usa Groq / Gemini online para entender cada palabra y cae a Whisper local si no hay red. Desactívalo para modo 100% offline.</p>
                  </div>
                  <button
                    type="button"
                    onClick={() => void toggleUserConsentKey('audioCloudTransmission', !sttPrefs.allowCloudFallback)}
                    className={`w-11 h-6 rounded-full transition-all duration-300 relative border ${
                      sttPrefs.allowCloudFallback && userConsents.audioCloudTransmission !== false
                        ? 'bg-purple-600 border-purple-500 shadow-[0_0_8px_rgba(168,85,247,0.3)]'
                        : 'bg-white/5 border-white/10'
                    }`}
                  >
                    <span className={`absolute top-0.5 w-4.5 h-4.5 rounded-full bg-white transition-all duration-300 ${
                      sttPrefs.allowCloudFallback && userConsents.audioCloudTransmission !== false ? 'left-5.5' : 'left-0.5'
                    }`} />
                  </button>
                </div>

                {/* Pausa al pensar & Blindaje anti-voces ajenas (Solo Empresa / Core) */}
                {uiPlan.isEnterpriseOrCore && (
                <div className="pt-3 border-t border-white/5 space-y-3">
                  <div className="grid grid-cols-1 md:grid-cols-2 gap-3 items-center">
                    <div>
                      <h4 className="text-xs font-bold text-white font-mono">Pausa natural al pensar</h4>
                      <p className="text-[10px] text-gray-500">Tiempo de silencio que espera Alpha antes de enviar tu turno (evita cortar si dudas 2-3 s).</p>
                    </div>
                    <AlphaSelect
                      value={String(voicePauseDelayMs)}
                      onChange={async (val) => {
                        const ms = Math.min(6000, Math.max(1500, Number(val) || 3300));
                        setVoicePauseDelayMs(ms);
                        await window.alphaAPI?.saveConfig?.({ voicePauseDelayMs: ms }).catch(() => {});
                        addLog(`Voz: Pausa natural ajustada a ${(ms / 1000).toFixed(1)} s.`);
                      }}
                      options={[
                        { value: '1800', label: '1,8 s · Respuesta rápida' },
                        { value: '3300', label: '3,3 s · Natural (Recomendada)' },
                        { value: '4500', label: '4,5 s · Larga para pensar' }
                      ]}
                    />
                  </div>

                  <div className="flex justify-between items-center gap-3">
                    <div>
                      <h4 className="text-xs font-bold text-white font-mono">Filtro contra voces lejanas de fondo</h4>
                      <p className="text-[10px] text-gray-500">Ignora murmullos o terceras personas detrás de ti ajustando la puerta acústica y aislando tu voz principal.</p>
                    </div>
                    <button
                      type="button"
                      onClick={async () => {
                        const next = !voiceProximityFilterEnabled;
                        setVoiceProximityFilterEnabled(next);
                        await window.alphaAPI?.saveConfig?.({ voiceProximityFilterEnabled: next }).catch(() => {});
                      }}
                      className={`w-11 h-6 rounded-full transition-all duration-300 relative border shrink-0 ${
                        voiceProximityFilterEnabled
                          ? 'bg-emerald-600 border-emerald-500 shadow-[0_0_8px_rgba(16,185,129,0.3)]'
                          : 'bg-white/5 border-white/10'
                      }`}
                    >
                      <span className={`absolute top-0.5 w-4.5 h-4.5 rounded-full bg-white transition-all duration-300 ${
                        voiceProximityFilterEnabled ? 'left-5.5' : 'left-0.5'
                      }`} />
                    </button>
                  </div>

                  <div className="flex justify-between items-center gap-3">
                    <div>
                      <h4 className="text-xs font-bold text-white font-mono">Blindaje por huella vocal (muestra 10 s)</h4>
                      <p className="text-[10px] text-gray-500">
                        {ownerVoiceprint
                          ? 'Huella local lista: verifica tu timbre para descartar voces ajenas cerca del micrófono.'
                          : 'Graba primero tu muestra de 10 s arriba para poder verificar tu timbre de voz en local.'}
                      </p>
                    </div>
                  <button
                    type="button"
                    onClick={async () => {
                      const freshRef = await window.alphaAPI?.voiceGetSpeakerReference?.(username).catch(() => null);
                      if (freshRef) setOwnerVoiceprint(freshRef);
                      await toggleUserConsentKey('voiceSpeakerVerification');
                    }}
                    className={`w-11 h-6 rounded-full transition-all duration-300 relative border shrink-0 ${
                      userConsents.voiceSpeakerVerification === true
                        ? 'bg-cyan-600 border-cyan-500 shadow-[0_0_8px_rgba(6,182,212,0.3)]'
                        : 'bg-white/5 border-white/10'
                    }`}
                  >
                    <span className={`absolute top-0.5 w-4.5 h-4.5 rounded-full bg-white transition-all duration-300 ${
                      userConsents.voiceSpeakerVerification === true ? 'left-5.5' : 'left-0.5'
                    }`} />
                  </button>
                </div>
                </div>
                )}

                {uiPlan.isOwnerCore && sttStatus && !sttStatus.installed && (
                  <div className="p-3 rounded-xl bg-amber-500/10 border border-amber-500/20 text-[10px] font-mono text-amber-200 space-y-1">
                    <span className="font-bold block">Componentes faltantes:</span>
                    <span>{sttStatus.missingComponents?.join(' · ')}</span>
                  </div>
                )}

                {uiPlan.isEnterpriseOrCore && (
                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    disabled={isInstallingWhisper}
                    onClick={async () => {
                      if (!window.alphaAPI?.voiceSttInstallWhisper) return;
                      setIsInstallingWhisper(true);
                      try {
                        const updated = await window.alphaAPI.voiceSttInstallWhisper(sttPrefs.whisperModel);
                        setSttStatus(updated);
                        addLog(`STT: Whisper instalado/verificado (${sttPrefs.whisperModel}).`);
                      } catch (e: any) {
                        addLog(`STT Error instalando Whisper: ${e?.message || e}`);
                      } finally {
                        setIsInstallingWhisper(false);
                      }
                    }}
                    className="px-3.5 py-2 bg-white/5 hover:bg-white/10 border border-white/10 rounded-xl text-[10px] font-mono uppercase font-bold text-white transition-all flex items-center gap-1.5"
                  >
                    <Download className={`w-3.5 h-3.5 text-emerald-400 ${isInstallingWhisper ? 'animate-bounce' : ''}`} />
                    {isInstallingWhisper ? 'Instalando Whisper...' : 'Verificar / Instalar Modelo Whisper'}
                  </button>
                </div>
                )}
              </div>

              {/* Auto-Actualizaciones de Alpha Desktop (Electron Updater) */}
              <div className="p-6 bg-[#0b0c16]/50 border border-purple-500/20 rounded-2xl space-y-4">
                <div className="flex items-center justify-between border-b border-white/5 pb-3">
                  <div>
                    <h3 className="text-xs font-bold text-white uppercase tracking-wider font-mono flex items-center gap-2">
                      <Download className="w-4 h-4 text-purple-400" />
                      Actualizaciones de Alpha Desktop (Auto-Update)
                    </h3>
                    <p className="text-[10px] text-gray-500 font-mono mt-0.5">
                      Versión instalada: v{appUpdateState?.currentVersion || systemUpdateInfo?.currentVersion || '0.1.0'}
                    </p>
                  </div>
                  <div className="flex items-center gap-2">
                    <button
                      type="button"
                      disabled={appUpdateState?.status === 'checking' || appUpdateState?.status === 'downloading'}
                      onClick={async () => {
                        const cleanFeed = updateFeedUrl.trim().replace(/\/+$/, '');
                        await handleSaveSettings({ updateFeedUrl: cleanFeed });
                        const st = await window.alphaAPI?.appUpdateCheck?.(cleanFeed);
                        if (st) setAppUpdateState(st);
                      }}
                      className="px-3 py-1.5 bg-white/5 hover:bg-white/10 border border-white/10 rounded-xl text-[9px] font-mono uppercase font-bold text-white transition-all flex items-center gap-1.5 disabled:opacity-50"
                    >
                      <RefreshCw className={`w-3 h-3 ${appUpdateState?.status === 'checking' ? 'animate-spin' : ''}`} />
                      Buscar Actualización
                    </button>
                    {appUpdateState?.status === 'available' && (
                      <button
                        type="button"
                        onClick={async () => {
                          const st = await window.alphaAPI?.appUpdateDownload?.();
                          if (st) setAppUpdateState(st);
                        }}
                        className="px-3 py-1.5 bg-gradient-to-r from-blue-600 to-purple-600 rounded-xl text-[9px] font-mono uppercase font-bold text-white hover:opacity-90"
                      >
                        Descargar v{appUpdateState.availableVersion}
                      </button>
                    )}
                    {appUpdateState?.status === 'downloaded' && (
                      <button
                        type="button"
                        onClick={() => window.alphaAPI?.appUpdateInstall?.()}
                        className="px-3 py-1.5 bg-emerald-600 hover:bg-emerald-500 rounded-xl text-[9px] font-mono uppercase font-bold text-white"
                      >
                        Reiniciar e Instalar
                      </button>
                    )}
                  </div>
                </div>

                {uiPlan.isOwnerCore && (
                <div>
                  <label className="block text-[9px] font-mono tracking-wider uppercase text-gray-400 mb-1.5">
                    URL del Canal de Actualizaciones (GitHub Releases o R2)
                  </label>
                  <div className="flex gap-2">
                    <input
                      type="text"
                      value={updateFeedUrl}
                      onChange={(e) => setUpdateFeedUrl(e.target.value)}
                      placeholder="https://github.com/tu-usuario/alpha-releases/releases/latest/download"
                      className="flex-grow bg-[#05050a] border border-white/10 rounded-xl px-3 py-2 text-xs text-white font-mono outline-none focus:border-purple-500/50"
                    />
                    <button
                      type="button"
                      onClick={() => handleSaveSettings({ updateFeedUrl: updateFeedUrl.trim().replace(/\/+$/, '') })}
                      className="px-3.5 py-2 bg-white/5 hover:bg-white/10 border border-white/10 rounded-xl text-[10px] font-mono uppercase font-bold text-white"
                    >
                      Guardar URL
                    </button>
                  </div>
                </div>
                )}

                {appUpdateState?.status === 'downloading' && (
                  <div className="space-y-1.5">
                    <div className="w-full h-1.5 bg-white/5 rounded-full overflow-hidden">
                      <div
                        className="h-full bg-gradient-to-r from-blue-500 to-purple-500 transition-all duration-300"
                        style={{ width: `${Math.min(100, Math.max(0, appUpdateState.downloadPercent || 0))}%` }}
                      />
                    </div>
                    <p className="text-[10px] font-mono text-purple-300">{appUpdateState.message}</p>
                  </div>
                )}

                {appUpdateState?.message && appUpdateState?.status !== 'downloading' && (
                  <p className={`text-[10px] font-mono ${
                    appUpdateState.status === 'error'
                      ? 'text-amber-300'
                      : appUpdateState.status === 'available' || appUpdateState.status === 'downloaded'
                        ? 'text-emerald-300'
                        : 'text-gray-400'
                  }`}>
                    {appUpdateState.message}
                  </p>
                )}
              </div>

              {/* Actualizaciones de Electron y Componentes Críticos (Solo Propietario / Core) */}
              {uiPlan.isOwnerCore && (
              <div className="p-6 bg-[#0b0c16]/50 border border-white/5 rounded-2xl space-y-4">
                <div className="flex items-center justify-between border-b border-white/5 pb-3">
                  <h3 className="text-xs font-bold text-white uppercase tracking-wider font-mono flex items-center gap-2">
                    <Download className="w-4 h-4 text-blue-400" />
                    Motor Electron y Componentes del Sistema
                  </h3>
                  <button
                    type="button"
                    disabled={isCheckingUpdates}
                    onClick={async () => {
                      if (!window.alphaAPI?.systemCheckUpdates) return;
                      setIsCheckingUpdates(true);
                      try {
                        const info = await window.alphaAPI.systemCheckUpdates();
                        setSystemUpdateInfo(info);
                      } finally {
                        setIsCheckingUpdates(false);
                      }
                    }}
                    className="px-3 py-1.5 bg-white/5 hover:bg-white/10 border border-white/10 rounded-xl text-[9px] font-mono uppercase font-bold text-white transition-all flex items-center gap-1.5"
                  >
                    <RefreshCw className={`w-3 h-3 ${isCheckingUpdates ? 'animate-spin' : ''}`} />
                    Comprobar
                  </button>
                </div>
                <div className="grid grid-cols-2 md:grid-cols-4 gap-3 text-[10px] font-mono">
                  <div className="p-2.5 rounded-xl bg-black/40 border border-white/5">
                    <span className="text-gray-500 block">Electron Actual</span>
                    <span className="text-white font-bold">v{systemUpdateInfo?.electronInstalled || 'N/A'}</span>
                  </div>
                  <div className="p-2.5 rounded-xl bg-black/40 border border-white/5">
                    <span className="text-gray-500 block">Última Electron</span>
                    <span className={systemUpdateInfo?.updateAvailable ? 'text-amber-400 font-bold' : 'text-emerald-400 font-bold'}>
                      v{systemUpdateInfo?.electronLatest || systemUpdateInfo?.electronInstalled || 'N/A'}
                    </span>
                  </div>
                  <div className="p-2.5 rounded-xl bg-black/40 border border-white/5">
                    <span className="text-gray-500 block">Next.js</span>
                    <span className="text-white font-bold">v{systemUpdateInfo?.nextInstalled || 'N/A'}</span>
                  </div>
                  <div className="p-2.5 rounded-xl bg-black/40 border border-white/5">
                    <span className="text-gray-500 block">Prisma Client</span>
                    <span className={systemUpdateInfo?.prismaClientReady ? 'text-emerald-400 font-bold' : 'text-amber-400 font-bold'}>
                      {systemUpdateInfo?.prismaClientReady ? 'Listo' : 'Pendiente'}
                    </span>
                  </div>
                </div>
                <p className="text-[10px] text-gray-500 font-medium">
                  Al iniciar con <code className="text-gray-300">iniciar-alpha.bat</code>, Alpha verifica automáticamente dependencias faltantes, Prisma Client y actualizaciones de Electron antes de abrir la ventana.
                </p>
              </div>
              )}

              {/* Cuenta y Seguridad (Panel Admin exclusivo Propietario / Core) */}
              <div className="p-6 bg-[#0b0c16]/50 border border-white/5 rounded-2xl space-y-4">
                <div className="flex items-center justify-between border-b border-white/5 pb-3">
                  <h3 className="text-xs font-bold text-white uppercase tracking-wider font-mono flex items-center gap-2">
                    <Lock className="w-4 h-4 text-purple-400" />
                    {uiPlan.isOwnerCore || cloudAdminVerified ? 'Seguridad, Licencia & Alpha Administrator' : 'Tu Cuenta y Seguridad'}
                  </h3>
                  {authGateStatus?.isAuthenticated && (
                    <button
                      type="button"
                      onClick={async () => {
                        await window.alphaAPI?.authGateLogout?.();
                        const fresh = await window.alphaAPI?.authGateStatus?.();
                        setAuthGateStatus(fresh || { initialized: true, isAuthenticated: false, account: null });
                      }}
                      className="px-3 py-1.5 bg-red-500/15 hover:bg-red-500/25 border border-red-500/30 rounded-xl text-[9px] font-mono uppercase font-bold text-red-300 transition-all"
                    >
                      Cerrar Sesión / Bloquear
                    </button>
                  )}
                </div>

                {authGateStatus?.account && (
                  <div className={`grid grid-cols-2 ${uiPlan.isOwnerCore ? 'md:grid-cols-4' : 'md:grid-cols-3'} gap-3 text-[10px] font-mono`}>
                    <div className="p-2.5 rounded-xl bg-black/40 border border-white/5">
                      <span className="text-gray-500 block">Titular</span>
                      <span className="text-white font-bold">{authGateStatus.account.username}</span>
                    </div>
                    <div className="p-2.5 rounded-xl bg-black/40 border border-white/5">
                      <span className="text-gray-500 block">Correo</span>
                      <span className="text-gray-200 truncate block">{authGateStatus.account.email}</span>
                    </div>
                    <div className="p-2.5 rounded-xl bg-black/40 border border-white/5">
                      <span className="text-gray-500 block">Plan Activo</span>
                      <span className="text-purple-300 font-bold">{uiPlan.planName}</span>
                    </div>
                    {uiPlan.isOwnerCore && (
                      <div className="p-2.5 rounded-xl bg-black/40 border border-white/5">
                        <span className="text-gray-500 block">Dispositivo</span>
                        <span className="text-cyan-300 truncate block">{authGateStatus.account.deviceId}</span>
                      </div>
                    )}
                  </div>
                )}

                {!uiPlan.isOwnerCore && !cloudAdminVerified && !creatorAuthority?.isPackaged && !showLocalAdminUnlock && (
                  <button
                    type="button"
                    onClick={() => setShowLocalAdminUnlock(true)}
                    className="text-[10px] font-mono text-gray-500 hover:text-purple-300 transition-colors"
                  >
                    Acceso Propietario (solo entorno local)
                  </button>
                )}

                {(uiPlan.isOwnerCore || cloudAdminVerified || (!creatorAuthority?.isPackaged && showLocalAdminUnlock)) && (
                <div className="p-4 rounded-xl bg-[#05050a]/80 border border-purple-500/20 space-y-3">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div>
                      <p className="text-[11px] font-mono font-bold text-purple-200 uppercase">
                        Panel Alpha Administrator (Cloudflare)
                      </p>
                      <p className="text-[10px] text-gray-400">
                        Solo el creador autenticado con <code className="text-gray-300">ALPHA_ADMIN_SECRET</code> puede generar o revocar tokens reales y publicar en GitHub.
                      </p>
                    </div>
                    <span
                      className={`px-2.5 py-1 rounded-lg text-[9px] font-mono font-bold uppercase border ${
                        cloudAdminVerified
                          ? 'bg-emerald-500/15 text-emerald-300 border-emerald-500/35'
                          : 'bg-white/5 text-gray-400 border-white/10'
                      }`}
                    >
                      {cloudAdminVerified
                        ? `Admin Activo${cloudAdminKvConfigured ? ' · KV' : ' · HMAC'}`
                        : 'Usuario Estándar'}
                    </span>
                  </div>

                  {!cloudAdminVerified ? (
                    <div className="flex flex-wrap gap-2">
                      <input
                        type="password"
                        value={cloudAdminInput}
                        onChange={(e) => setCloudAdminInput(e.target.value)}
                        placeholder="Introduce tu clave maestra ALPHA_ADMIN_SECRET"
                        className="flex-1 min-w-[220px] bg-[#090911] border border-white/10 rounded-xl px-3 py-2 text-xs text-white font-mono outline-none focus:border-purple-500/50"
                      />
                      <button
                        type="button"
                        disabled={cloudAdminLoading}
                        onClick={async () => {
                          if (!window.alphaAPI?.cloudAdminVerify) return;
                          setCloudAdminLoading(true);
                          setCloudAdminMsg('');
                          try {
                            const res = await window.alphaAPI.cloudAdminVerify(cloudGatewayUrl, cloudAdminInput);
                            if (res?.ok) {
                              setCloudAdminVerified(true);
                              setCloudAdminKvConfigured(Boolean(res.kvConfigured));
                              setCloudAdminInput('');
                              setCloudAdminMsg('Clave de Alpha Administrator verificada correctamente.');
                              const listRes = await window.alphaAPI.cloudAdminListTokens?.();
                              if (listRes?.ok && Array.isArray(listRes.tokens)) {
                                setIssuedTokens(listRes.tokens);
                              }
                              const telRes = await window.alphaAPI.cloudAdminTelemetryList?.();
                              if (telRes?.ok && Array.isArray(telRes.reports)) {
                                setTelemetryReports(telRes.reports);
                                setTelemetrySummary(telRes.summary || null);
                              }
                              const cr = await window.alphaAPI.creatorAuthorityStatus?.(workspaceDir);
                              setCreatorAuthority(cr || null);
                            } else {
                              setCloudAdminMsg(`Error: ${res?.error || 'Clave inválida.'}`);
                            }
                          } finally {
                            setCloudAdminLoading(false);
                          }
                        }}
                        className="px-4 py-2 bg-gradient-to-r from-blue-600 to-purple-600 rounded-xl text-[10px] font-mono uppercase font-bold text-white hover:opacity-90 disabled:opacity-50"
                      >
                        {cloudAdminLoading ? 'Verificando...' : 'Activar Modo Admin'}
                      </button>
                    </div>
                  ) : (
                    <div className="space-y-3">
                      <div className="flex flex-wrap items-center justify-between gap-2 p-2.5 rounded-lg bg-black/40 border border-white/5 text-[10px] font-mono">
                        <span className={creatorAuthority?.canPublishGithub ? 'text-emerald-300' : 'text-amber-300'}>
                          {creatorAuthority?.canPublishGithub
                            ? 'Publicación automática a GitHub (Creador): Habilitada en tu repositorio local.'
                            : creatorAuthority?.isPackaged
                              ? 'Publicación a GitHub bloqueada en versión empaquetada.'
                              : 'Generación de tokens activa. Inicializa .git en tu proyecto para publicar a GitHub desde Alpha.'}
                        </span>
                        <button
                          type="button"
                          onClick={async () => {
                            await window.alphaAPI?.cloudAdminClear?.();
                            setCloudAdminVerified(false);
                            setIssuedTokens([]);
                            setTelemetryReports([]);
                            setTelemetrySummary(null);
                            setLastIssuedToken('');
                            setCloudAdminMsg('Modo Alpha Administrator bloqueado en este equipo.');
                            const cr = await window.alphaAPI?.creatorAuthorityStatus?.(workspaceDir);
                            setCreatorAuthority(cr || null);
                          }}
                          className="px-2.5 py-1 rounded-lg bg-white/5 hover:bg-white/10 text-gray-300"
                        >
                          Salir de Admin
                        </button>
                      </div>

                      <div className="grid grid-cols-1 md:grid-cols-3 gap-2.5">
                        <div>
                          <label className="block text-[9px] font-mono tracking-wider uppercase text-gray-400 mb-1">
                            Token Personalizado (opcional)
                          </label>
                          <input
                            type="text"
                            value={customTokenInput}
                            onChange={(e) => setCustomTokenInput(e.target.value)}
                            placeholder="Vacío = Aleatorio (ej: ALPHA-AMIGO-01)"
                            className="w-full bg-[#090911] border border-white/10 rounded-xl px-3 py-2 text-xs text-white font-mono outline-none focus:border-purple-500/50"
                          />
                        </div>
                        <div>
                          <label className="block text-[9px] font-mono tracking-wider uppercase text-gray-400 mb-1">
                            Plan del Token
                          </label>
                          <AlphaSelect
                            value={newTokenPlan}
                            onChange={(val) => setNewTokenPlan(val as 'free' | 'pro' | 'enterprise' | 'owner')}
                            options={[
                              { value: 'free', label: 'Alpha Seed (0 €)' },
                              { value: 'pro', label: 'Alpha Pulse (Personal)' },
                              { value: 'enterprise', label: 'Alpha Enterprise (Empresas)' },
                              { value: 'owner', label: 'Alpha Core (Propietario · Admin sin límite)' }
                            ]}
                          />
                        </div>
                        <div>
                          <label className="block text-[9px] font-mono tracking-wider uppercase text-gray-400 mb-1">
                            Nota (ej: Nombre amigo)
                          </label>
                          <input
                            type="text"
                            value={newTokenNote}
                            onChange={(e) => setNewTokenNote(e.target.value)}
                            placeholder="Ej: Token Carlos"
                            className="w-full bg-[#090911] border border-white/10 rounded-xl px-3 py-2 text-xs text-white font-mono outline-none focus:border-purple-500/50"
                          />
                        </div>
                      </div>

                      <div className="flex flex-wrap items-center justify-between gap-3">
                        <label className="flex items-center gap-2 text-[11px] font-mono text-gray-300 cursor-pointer">
                          <input
                            type="checkbox"
                            checked={newTokenSingleUse}
                            onChange={(e) => setNewTokenSingleUse(e.target.checked)}
                            className="accent-purple-500"
                          />
                          Activación única (evita que otra persona reuse el mismo token)
                        </label>
                        <div className="flex gap-2">
                          {cloudAdminKvConfigured && (
                            <button
                              type="button"
                              onClick={async () => {
                                const listRes = await window.alphaAPI?.cloudAdminListTokens?.();
                                if (listRes?.ok && Array.isArray(listRes.tokens)) {
                                  setIssuedTokens(listRes.tokens);
                                }
                              }}
                              className="px-3 py-2 rounded-xl bg-white/5 hover:bg-white/10 border border-white/10 text-[10px] font-mono uppercase text-gray-200"
                            >
                              Actualizar Lista
                            </button>
                          )}
                          <button
                            type="button"
                            disabled={cloudAdminLoading}
                            onClick={async () => {
                              if (!window.alphaAPI?.cloudAdminIssueToken) return;
                              setCloudAdminLoading(true);
                              setCloudAdminMsg('');
                              try {
                                const res = await window.alphaAPI.cloudAdminIssueToken({
                                  customToken: customTokenInput.trim() || undefined,
                                  plan: newTokenPlan === 'owner' ? 'pro' : newTokenPlan,
                                  role: newTokenPlan === 'owner' ? 'admin' : 'user',
                                  singleUseActivation: newTokenSingleUse,
                                  note: newTokenNote.trim() || undefined
                                });
                                if (res?.ok && res.token) {
                                  setLastIssuedToken(res.token);
                                  setCustomTokenInput('');
                                  setNewTokenNote('');
                                  setCloudAdminMsg(
                                    res.mode === 'kv'
                                      ? 'Token creado en Cloudflare KV listo para entregar.'
                                      : 'Token aleatorio firmado (HMAC) creado y válido sin KV.'
                                  );
                                  const listRes = await window.alphaAPI?.cloudAdminListTokens?.();
                                  if (listRes?.ok && Array.isArray(listRes.tokens)) {
                                    setIssuedTokens(listRes.tokens);
                                  }
                                } else {
                                  setCloudAdminMsg(`Error: ${res?.error || 'No se pudo generar el token.'}`);
                                }
                              } finally {
                                setCloudAdminLoading(false);
                              }
                            }}
                            className="px-4 py-2 bg-gradient-to-r from-blue-600 to-purple-600 rounded-xl text-[10px] font-mono uppercase font-bold text-white hover:opacity-90 disabled:opacity-50"
                          >
                            {customTokenInput.trim() ? 'Crear Token Personalizado' : 'Generar Token Aleatorio'}
                          </button>
                        </div>
                      </div>
                    </div>
                  )}

                  {cloudAdminMsg && (
                    <p className="text-[10px] font-mono text-cyan-300">{cloudAdminMsg}</p>
                  )}
                </div>
                )}

                {lastIssuedToken && (
                  <div className="p-3 rounded-xl bg-emerald-500/10 border border-emerald-500/30 flex items-center justify-between gap-2 text-[11px] font-mono">
                    <span className="text-emerald-200 break-all">
                      Nuevo token válido (compártelo con tu invitado): <strong className="text-white">{lastIssuedToken}</strong>
                    </span>
                    <button
                      type="button"
                      onClick={() => copyToClipboard(lastIssuedToken, 'issued-token')}
                      className="px-2.5 py-1 rounded-lg bg-white/10 hover:bg-white/20 text-[10px] text-white shrink-0"
                    >
                      {copiedId === 'issued-token' ? 'Copiado' : 'Copiar'}
                    </button>
                  </div>
                )}

                {cloudAdminVerified && issuedTokens.length > 0 && (
                  <div className="space-y-1.5 max-h-44 overflow-y-auto pr-1">
                    {issuedTokens.slice(0, 20).map((tok) => (
                      <div
                        key={tok.tokenId}
                        className="flex flex-wrap items-center justify-between gap-2 px-3 py-2 rounded-lg bg-black/35 border border-white/5 text-[10px] font-mono"
                      >
                        <div className="space-y-0.5">
                          <span className="text-gray-200">
                            {tok.tokenPrefix} · <span className="uppercase text-purple-300">{tok.plan}</span>
                            {tok.note ? <span className="text-gray-400"> · {tok.note}</span> : null}
                          </span>
                          {tok.activatedBy && (
                            <span className="block text-[9px] text-gray-500">
                              Activado por {tok.activatedBy.username} ({tok.activatedBy.email})
                            </span>
                          )}
                        </div>
                        <div className="flex items-center gap-2">
                          <span
                            className={
                              tok.revoked
                                ? 'text-red-400 font-bold'
                                : tok.activatedBy
                                  ? 'text-cyan-300'
                                  : 'text-emerald-400 font-bold'
                            }
                          >
                            {tok.revoked ? 'Revocado' : tok.activatedBy ? 'Activo' : 'Disponible'}
                          </span>
                          <button
                            type="button"
                            onClick={async () => {
                              await window.alphaAPI?.cloudAdminRevokeToken?.({
                                tokenId: tok.tokenId,
                                revoked: !tok.revoked
                              });
                              const listRes = await window.alphaAPI?.cloudAdminListTokens?.();
                              if (listRes?.ok && Array.isArray(listRes.tokens)) {
                                setIssuedTokens(listRes.tokens);
                              }
                            }}
                            className="px-2 py-1 rounded bg-white/5 hover:bg-white/15 text-[9px] uppercase text-gray-200"
                          >
                            {tok.revoked ? 'Reactivar' : 'Revocar'}
                          </button>
                        </div>
                      </div>
                    ))}
                  </div>
                )}

                {cloudAdminVerified && (
                  <div className="pt-4 border-t border-white/5 space-y-2.5">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div>
                        <h4 className="text-[11px] font-bold text-white font-mono flex items-center gap-1.5">
                          <AlertTriangle className="w-3.5 h-3.5 text-amber-400" />
                          Telemetría de Fallos Remotos (Caja Negra)
                        </h4>
                        <p className="text-[9px] text-gray-500 font-mono">
                          Dispositivo exacto, usuario, alcance (aislado vs general) y token completo de soporte desde Cloudflare KV.
                        </p>
                      </div>
                      <div className="flex items-center gap-2">
                        <button
                          type="button"
                          disabled={telemetryLoading}
                          onClick={async () => {
                            if (!window.alphaAPI?.cloudAdminTelemetryList) return;
                            setTelemetryLoading(true);
                            try {
                              const res = await window.alphaAPI.cloudAdminTelemetryList();
                              if (res?.ok && Array.isArray(res.reports)) {
                                setTelemetryReports(res.reports);
                                setTelemetrySummary(res.summary || null);
                              } else if (res?.error) {
                                setCloudAdminMsg(`Error telemetría: ${res.error}`);
                              }
                            } finally {
                              setTelemetryLoading(false);
                            }
                          }}
                          className="px-2.5 py-1 rounded-lg bg-white/5 hover:bg-white/10 text-[9px] font-mono uppercase text-cyan-300 flex items-center gap-1 disabled:opacity-50"
                        >
                          <RefreshCw className={`w-3 h-3 ${telemetryLoading ? 'animate-spin' : ''}`} />
                          {telemetryLoading ? 'Cargando...' : `Actualizar (${telemetryReports.length})`}
                        </button>
                        {telemetryReports.length > 0 && (
                          <button
                            type="button"
                            onClick={async () => {
                              await window.alphaAPI?.cloudAdminTelemetryClear?.();
                              setTelemetryReports([]);
                              setTelemetrySummary(null);
                            }}
                            className="px-2.5 py-1 rounded-lg bg-rose-500/10 hover:bg-rose-500/20 border border-rose-500/20 text-[9px] font-mono uppercase text-rose-300"
                          >
                            Limpiar Todos
                          </button>
                        )}
                      </div>
                    </div>

                    {telemetrySummary && telemetryReports.length > 0 && (
                      <div className="flex flex-wrap items-center gap-2 text-[9px] font-mono">
                        <span className="px-2 py-0.5 rounded bg-white/5 border border-white/10 text-gray-300">
                          Dispositivos únicos: <strong className="text-white">{telemetrySummary.uniqueDevicesCount}</strong>
                        </span>
                        <span className="px-2 py-0.5 rounded bg-white/5 border border-white/10 text-gray-300">
                          Tokens afectados: <strong className="text-white">{telemetrySummary.uniqueTokensCount}</strong>
                        </span>
                        <span className="px-2 py-0.5 rounded bg-cyan-500/10 border border-cyan-500/20 text-cyan-200">
                          Aislados: <strong>{telemetrySummary.isolatedCount}</strong>
                        </span>
                        {telemetrySummary.widespreadCount > 0 && (
                          <span className="px-2 py-0.5 rounded bg-rose-500/15 border border-rose-500/30 text-rose-200">
                            Fallos generales: <strong>{telemetrySummary.widespreadCount}</strong>
                          </span>
                        )}
                      </div>
                    )}

                    {telemetryReports.length === 0 ? (
                      <div className="p-3 rounded-lg bg-black/30 border border-white/5 text-[10px] font-mono text-gray-500">
                        Sin reportes de fallos pendientes en Cloudflare KV.
                      </div>
                    ) : (
                      <div className="space-y-2 max-h-64 overflow-y-auto pr-1">
                        {telemetryReports.slice(0, 30).map((rep) => (
                          <div
                            key={rep.id}
                            className="p-2.5 rounded-lg bg-black/45 border border-white/10 text-[10px] font-mono space-y-1.5"
                          >
                            <div className="flex flex-wrap items-center justify-between gap-2">
                              <div className="flex flex-wrap items-center gap-1.5">
                                <span
                                  className={`px-1.5 py-0.5 rounded text-[8px] uppercase font-bold ${
                                    rep.severity === 'fatal'
                                      ? 'bg-red-500/20 text-red-300'
                                      : rep.severity === 'error'
                                        ? 'bg-amber-500/20 text-amber-300'
                                        : 'bg-blue-500/20 text-blue-300'
                                  }`}
                                >
                                  {rep.severity}
                                </span>
                                <span
                                  className={`px-1.5 py-0.5 rounded text-[8px] uppercase font-bold border ${
                                    rep.scopeClassification === 'widespread'
                                      ? 'bg-rose-500/15 border-rose-500/30 text-rose-200'
                                      : rep.scopeClassification === 'single_token_multi_device'
                                        ? 'bg-amber-500/15 border-amber-500/30 text-amber-200'
                                        : 'bg-cyan-500/15 border-cyan-500/30 text-cyan-200'
                                  }`}
                                >
                                  {rep.scopeClassification === 'widespread'
                                    ? `General (${rep.affectedTokensCount || 1} tokens · ${rep.affectedDevicesCount || 1} disp.)`
                                    : rep.scopeClassification === 'single_token_multi_device'
                                      ? `Multi-disp. (${rep.affectedDevicesCount || 1} disp.)`
                                      : 'Aislado (1 disp.)'}
                                </span>
                                <span className="text-purple-300">[{rep.source}]</span>
                                <span className="text-gray-400">
                                  v{rep.appVersion} · {rep.platform}/{rep.arch}
                                </span>
                              </div>
                              <div className="flex items-center gap-2">
                                <span className="text-[9px] text-gray-500">
                                  {new Date(rep.receivedAt || rep.timestamp).toLocaleString()}
                                </span>
                                <button
                                  type="button"
                                  onClick={async () => {
                                    await window.alphaAPI?.cloudAdminTelemetryClear?.(rep.id);
                                    setTelemetryReports((prev) => prev.filter((item) => item.id !== rep.id));
                                  }}
                                  className="px-2 py-0.5 rounded bg-white/5 hover:bg-white/15 text-[8px] uppercase text-emerald-300"
                                >
                                  Resolver
                                </button>
                              </div>
                            </div>

                            <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-[9px] text-gray-300 bg-white/[0.03] px-2 py-1 rounded border border-white/5">
                              <span>
                                Dispositivo:{' '}
                                <strong className="text-white">{rep.deviceName || 'Sin nombre'}</strong>
                                {rep.deviceId ? <span className="text-gray-400"> ({rep.deviceId})</span> : null}
                              </span>
                              <span>
                                Usuario/Nota:{' '}
                                <strong className="text-cyan-200">
                                  {rep.activatedUsername || rep.tokenNote || `Plan ${rep.plan}`}
                                </strong>
                                {rep.activatedEmail ? <span className="text-gray-400"> ({rep.activatedEmail})</span> : null}
                              </span>
                              {rep.tokenRevoked && (
                                <span className="px-1.5 py-0.2 rounded bg-rose-500/20 text-rose-300 font-bold uppercase text-[8px]">
                                  Revocado
                                </span>
                              )}
                            </div>

                            <div className="flex flex-wrap items-center justify-between gap-2 text-[9px] bg-black/40 px-2 py-1 rounded border border-white/5">
                              <span className="text-amber-200 break-all select-all">
                                Token: <strong className="text-white">{rep.fullToken || `${rep.tokenPrefix} (antiguo/sin sellar)`}</strong>
                              </span>
                              <div className="flex items-center gap-1.5 shrink-0">
                                {rep.fullToken && (
                                  <button
                                    type="button"
                                    onClick={() => copyToClipboard(rep.fullToken, `tel-${rep.id}`)}
                                    className="px-2 py-0.5 rounded bg-white/10 hover:bg-white/20 text-[8px] uppercase text-cyan-200"
                                  >
                                    {copiedId === `tel-${rep.id}` ? 'Copiado' : 'Copiar token'}
                                  </button>
                                )}
                                {rep.tokenId && String(rep.tokenId).startsWith('tok_') && (
                                  <button
                                    type="button"
                                    onClick={async () => {
                                      await window.alphaAPI?.cloudAdminRevokeToken?.({
                                        tokenId: rep.tokenId,
                                        revoked: !rep.tokenRevoked
                                      });
                                      const telRes = await window.alphaAPI?.cloudAdminTelemetryList?.();
                                      if (telRes?.ok && Array.isArray(telRes.reports)) {
                                        setTelemetryReports(telRes.reports);
                                        setTelemetrySummary(telRes.summary || null);
                                      }
                                      const listRes = await window.alphaAPI?.cloudAdminListTokens?.();
                                      if (listRes?.ok && Array.isArray(listRes.tokens)) {
                                        setIssuedTokens(listRes.tokens);
                                      }
                                    }}
                                    className={`px-2 py-0.5 rounded text-[8px] uppercase ${
                                      rep.tokenRevoked
                                        ? 'bg-emerald-500/15 hover:bg-emerald-500/25 text-emerald-200'
                                        : 'bg-rose-500/15 hover:bg-rose-500/25 text-rose-200'
                                    }`}
                                  >
                                    {rep.tokenRevoked ? 'Reactivar' : 'Revocar'}
                                  </button>
                                )}
                              </div>
                            </div>

                            <div className="text-gray-200 break-words">{rep.message}</div>
                            {rep.stack && (
                              <details className="text-[9px] text-gray-400">
                                <summary className="cursor-pointer hover:text-gray-200">Ver traza técnica</summary>
                                <pre className="mt-1 p-2 rounded bg-black/60 overflow-x-auto whitespace-pre-wrap break-all text-[8px]">
                                  {rep.stack}
                                </pre>
                              </details>
                            )}
                          </div>
                        ))}
                      </div>
                    )}
                  </div>
                )}
              </div>
            </div>
          )}
        </div>

        {/* Barra inferior de estado permanente */}
        <footer className="px-6 py-2.5 border-t border-white/5 bg-[#06060c]/45 flex justify-between items-center text-[9px] text-gray-500 font-mono select-none shrink-0 z-15">
          <div className="flex items-center gap-4">
            <div className="flex items-center gap-1.5">
              <span className="w-1.5 h-1.5 rounded-full bg-emerald-500 animate-pulse" />
              <span>Alpha: <span className="text-emerald-400 font-bold">En línea</span></span>
            </div>
            <span>Workspace: <span className="text-gray-300">Default Workspace</span></span>
          </div>
          <div className="flex items-center gap-4">
            {isDeveloperMode && uiPlan.isOwnerCore ? (
              <>
                <span>Proveedor: <span className="text-purple-400 font-bold uppercase">{stats.activeProvider || aiProvider}</span></span>
                <span>Modelo: <span className="text-blue-400 font-bold">{stats.model}</span></span>
                <span>Memoria: <span className="text-gray-300 font-bold">~{stats.memory} MB</span></span>
              </>
            ) : (
              <>
                <span>Conexión: <span className="text-blue-400 font-bold">Estable</span></span>
                <span>Latencia: <span className="text-purple-400 font-bold">Optimizada</span></span>
              </>
            )}
          </div>
        </footer>
      </main>

      {/* 4. RIGHT SIDEBAR (Telemetry & Stats - Solo Propietario / Developer Mode) */}
      {isDeveloperMode && uiPlan.isOwnerCore && (
        <aside className="w-[280px] flex-shrink-0 bg-[#06060c]/85 backdrop-blur-md border-l border-white/5 flex flex-col z-10 p-5 overflow-y-auto space-y-6">
          {/* System Status */}
          <div className="space-y-3">
            <h3 className="text-[10px] font-bold text-gray-500 uppercase tracking-widest font-mono">
              Estado del Sistema
            </h3>
            <div className="flex justify-between items-center p-3.5 rounded-xl bg-white/[0.01] border border-white/5">
              <span className="text-xs text-gray-300 font-mono">Servicios de Alpha</span>
              <div className="flex items-center gap-2">
                <span className="w-2 h-2 rounded-full bg-emerald-500 animate-pulse" />
                <span className="text-xs font-bold text-emerald-400 font-mono uppercase">{stats.status}</span>
              </div>
            </div>
          </div>

          {/* Telemetry Grid */}
          <div className="space-y-3">
            <h3 className="text-[10px] font-bold text-gray-500 uppercase tracking-widest font-mono">
              Telemetría y Procesador
            </h3>
            <div className="grid grid-cols-2 gap-3">
              {/* CPU Widget */}
              <div className="p-3 rounded-xl bg-white/[0.01] border border-white/5 relative flex flex-col justify-between h-20">
                <span className="text-[8px] font-bold text-gray-500 uppercase tracking-wider font-mono">CPU</span>
                <span className="text-lg font-bold text-white font-mono mt-1">{stats.cpu}%</span>
                <div className="w-full h-5 mt-1 opacity-70">
                  <svg className="w-full h-full" viewBox="0 0 100 20">
                    <path
                      d={getSparklinePath(cpuHistory, 100, 20)}
                      fill="none"
                      stroke="#a855f7"
                      strokeWidth="1.5"
                      strokeLinecap="round"
                    />
                  </svg>
                </div>
              </div>

              {/* Memory Widget */}
              <div className="p-3 rounded-xl bg-white/[0.01] border border-white/5 relative flex flex-col justify-between h-20">
                <span className="text-[8px] font-bold text-gray-500 uppercase tracking-wider font-mono">Memoria</span>
                <span className="text-lg font-bold text-white font-mono mt-1">{stats.memory}%</span>
                <div className="w-full h-5 mt-1 opacity-70">
                  <svg className="w-full h-full" viewBox="0 0 100 20">
                    <path
                      d={getSparklinePath(memHistory, 100, 20)}
                      fill="none"
                      stroke="#3b82f6"
                      strokeWidth="1.5"
                      strokeLinecap="round"
                    />
                  </svg>
                </div>
              </div>

              {/* Network Widget */}
              <div className="p-3 rounded-xl bg-white/[0.01] border border-white/5 relative flex flex-col justify-between h-20">
                <span className="text-[8px] font-bold text-gray-500 uppercase tracking-wider font-mono">Red</span>
                <span className="text-lg font-bold text-white font-mono mt-1">{stats.network}%</span>
                <div className="w-full h-5 mt-1 opacity-70">
                  <svg className="w-full h-full" viewBox="0 0 100 20">
                    <path
                      d={getSparklinePath(netHistory, 100, 20)}
                      fill="none"
                      stroke="#f97316"
                      strokeWidth="1.5"
                      strokeLinecap="round"
                    />
                  </svg>
                </div>
              </div>

              {/* Model Widget */}
              <div className="p-3 rounded-xl bg-white/[0.01] border border-white/5 relative flex flex-col justify-between h-20">
                <span className="text-[8px] font-bold text-gray-500 uppercase tracking-wider font-mono">Modelo</span>
                <span className="text-xs font-bold text-transparent bg-clip-text bg-gradient-to-r from-blue-400 to-purple-400 font-mono mt-1.5 truncate">{stats.model}</span>
                <span className="text-[7px] text-emerald-400 font-semibold tracking-wider uppercase font-mono mt-1 flex items-center gap-1">
                  <span className="w-1.5 h-1.5 rounded-full bg-emerald-500 animate-pulse" />
                  Conectado
                </span>
              </div>
            </div>
          </div>

          {/* Current Context Details */}
          <div className="space-y-3">
            <div className="flex justify-between items-center">
              <h3 className="text-[10px] font-bold text-gray-400 uppercase tracking-widest font-mono">
                Contexto Actual
              </h3>
              <button
                onClick={() => setIsDeveloperMode(false)}
                className="text-[10px] text-purple-400 hover:text-purple-300 font-bold uppercase tracking-wider font-mono"
              >
                Ocultar
              </button>
            </div>
            <div className="p-4 rounded-xl bg-white/[0.02] border border-white/10 text-[11px] font-mono space-y-2.5">
              <div className="flex justify-between">
                <span className="text-gray-400">Proyecto:</span>
                <span className="text-gray-100 font-semibold">Alpha Addiction</span>
              </div>
              <div className="flex justify-between">
                <span className="text-gray-400">Sprint activo:</span>
                <span className="text-gray-100">Genesis v1.0</span>
              </div>
              <div className="flex justify-between">
                <span className="text-gray-400">Modo de Operación:</span>
                <span className="text-purple-400 font-bold">Developer</span>
              </div>
              <div className="flex justify-between">
                <span className="text-gray-400">Memoria activa:</span>
                <span className="text-gray-100">3 meses</span>
              </div>
              <div className="flex justify-between">
                <span className="text-gray-400">Usuario Activo:</span>
                <span className="text-gray-100 font-semibold">{username}</span>
              </div>
            </div>
          </div>

          {/* Next Initiatives */}
          <div className="space-y-3">
            <div className="flex justify-between items-center">
              <h3 className="text-[10px] font-bold text-gray-400 uppercase tracking-widest font-mono">
                Iniciativas Próximas
              </h3>
              <span className="px-1.5 py-0.5 rounded bg-purple-500/15 border border-purple-500/25 text-purple-300 font-mono text-[9px] font-bold">
                2
              </span>
            </div>
            <div className="space-y-2.5">
              {[
                { title: 'Configurar integraciones locales', time: 'Mañana, 11:00' },
                { title: 'Revisar objetivos del proyecto', time: 'Domingo, 19:30' }
              ].map((init, i) => (
                <div key={i} className="p-3 rounded-xl bg-white/[0.02] border border-white/10 hover:bg-white/[0.04] transition-all">
                  <h4 className="text-[11px] font-bold text-white font-mono truncate">{init.title}</h4>
                  <p className="text-[10px] text-gray-400 mt-1 font-mono">{init.time}</p>
                </div>
              ))}
            </div>
          </div>

          {/* Quick Actions Shortcuts */}
          <div className="space-y-3 pt-2">
            <h3 className="text-[10px] font-bold text-gray-500 uppercase tracking-widest font-mono">
              Accesos Rápidos
            </h3>
            <div className="space-y-2 text-[9px] font-bold tracking-wider font-mono">
              <button
                onClick={() => setActiveTab('agents')}
                className="w-full py-2.5 px-3 rounded-xl bg-[#0b0c16]/50 border border-white/5 text-gray-400 hover:text-white hover:bg-white/5 transition-all text-left flex items-center justify-between"
              >
                <span>VER AGENTES</span>
                <Plus className="w-3 h-3 text-purple-400" />
              </button>
              <button
                onClick={() => setActiveTab('workspaces')}
                className="w-full py-2.5 px-3 rounded-xl bg-[#0b0c16]/50 border border-white/5 text-gray-400 hover:text-white hover:bg-white/5 transition-all text-left flex items-center justify-between"
              >
                <span>EXPLORAR WORKSPACE</span>
                <CheckCircle className="w-3 h-3 text-blue-400" />
              </button>
              <button
                onClick={() => setActiveTab('marketplace')}
                className="w-full py-2.5 px-3 rounded-xl bg-[#0b0c16]/50 border border-white/5 text-gray-400 hover:text-white hover:bg-white/5 transition-all text-left flex items-center justify-between"
              >
                <span>IR AL MARKETPLACE</span>
                <Search className="w-3 h-3 text-gray-400" />
              </button>
              <button
                onClick={() => {
                  setEnterpriseHubTab('academy');
                  setShowEnterpriseHubModal(true);
                }}
                className="w-full py-2.5 px-3 rounded-xl bg-cyan-500/[0.06] border border-cyan-500/20 text-cyan-200 hover:text-white hover:bg-cyan-500/15 transition-all text-left flex items-center justify-between"
              >
                <span>ACADEMY Y CENTRO</span>
                <Sparkles className="w-3 h-3 text-cyan-300" />
              </button>
            </div>
          </div>
        </aside>
      )}

      {/* Botón flotante de Ayuda, Consejos y Consentimientos (esquina inferior derecha) */}
      <button
        type="button"
        onClick={() => {
          setHelpInitialTopic('what-alpha-does');
          setShowHelpModal(true);
        }}
        title="Ayuda, qué hace Alpha y permisos"
        className="fixed bottom-12 right-5 z-40 px-3.5 py-2 rounded-full bg-[#0b0c16]/90 hover:bg-purple-600/25 border border-purple-500/35 text-purple-200 hover:text-white shadow-[0_0_20px_rgba(168,85,247,0.22)] backdrop-blur-md flex items-center gap-1.5 text-[10px] font-mono font-bold uppercase tracking-wider transition-all"
      >
        <HelpCircle className="w-3.5 h-3.5 text-purple-400" />
        <span>Ayuda</span>
      </button>

      {/* Modal de Ayuda y Consentimientos (Desplegable izquierdo + contenido derecho) */}
      <HelpConsentsModal
        isOpen={showHelpModal}
        onClose={() => {
          setShowHelpModal(false);
          window.alphaAPI?.saveConfig?.({ helpSeen: true }).catch(() => {});
        }}
        consents={userConsents}
        onUpdateConsents={(next) => {
          setUserConsents(next);
          window.alphaAPI?.saveConfig?.({ userConsents: next }).catch(() => {});
        }}
        activePlanSummary={uiPlan}
        initialTopic={helpInitialTopic}
      />

      {/* Modal de Modo Reuniones y Rutinas / Briefing Diario */}
      <MeetingsRoutinesModal
        isOpen={showMeetingsModal}
        initialTab={meetingsModalTab}
        onClose={() => setShowMeetingsModal(false)}
        onOpenOfficePreview={(filePath) => {
          setActiveTab('chat');
          void loadOfficePreview(filePath, undefined, true);
        }}
        onPostAssistantCard={(markdownText, createdFile) => {
          const normalizedAttachment: ICreatedFileAttachment | undefined = createdFile
            ? {
                kind: createdFile.kind === 'pdf' ? 'pdf' : 'word',
                filePath: createdFile.filePath,
                fileName: createdFile.fileName,
                folderPath: createdFile.filePath.replace(/[\\/][^\\/]+$/, '')
              }
            : undefined;
          setMessages((prev) => [
            ...prev,
            {
              role: 'assistant',
              content: markdownText,
              timestamp: new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }),
              ...(normalizedAttachment ? { createdFiles: [normalizedAttachment] } : {})
            }
          ]);
        }}
        onSpeakText={(text) => {
          if (soundEnabledRef.current) {
            void voiceManager.speak(text);
          }
        }}
        onCaptureVoiceSegment={captureMeetingVoiceSegment}
      />

      {/* Modal unificado de Alpha Academy, Máquina del Tiempo, Misiones Vivas, Auto-Skills y Escudos */}
      <AlphaEnterpriseHubModal
        isOpen={showEnterpriseHubModal}
        initialTab={enterpriseHubTab}
        onClose={() => {
          setShowEnterpriseHubModal(false);
          window.alphaAPI?.academyList?.().then((ac) => {
            if (ac?.ok && Array.isArray(ac.rules)) {
              setPendingAcademyBadgeCount(ac.rules.filter((r: any) => r.status === 'pending').length);
            }
          }).catch(() => {});
        }}
        onNotify={(msg) => addLog(msg)}
      />

      {/* Modal de Estado de Modo de Emergencia (Fase 2) */}
      {showEmergencyModal && emergencyState && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/80 backdrop-blur-sm p-4">
          <div className="w-[540px] max-w-[94vw] bg-[#090911] border border-rose-500/45 rounded-2xl p-6 shadow-[0_0_50px_rgba(244,63,94,0.3)] space-y-4">
            <div className="flex items-center justify-between border-b border-white/10 pb-3">
              <div className="flex items-center gap-3">
                <div className="w-10 h-10 rounded-xl bg-rose-500/20 border border-rose-500/45 flex items-center justify-center">
                  <ShieldAlert className="w-5 h-5 text-rose-300" />
                </div>
                <div>
                  <h3 className="text-xs font-bold uppercase tracking-widest text-white font-mono">
                    {emergencyState.frozen ? 'Modo de Emergencia Activo' : 'Registro de Emergencia'}
                  </h3>
                  <p className="text-[11px] text-gray-400">
                    {emergencyState.frozen
                      ? 'Todas las herramientas y procesos locales de Alpha han sido detenidos.'
                      : 'El bloqueo ya fue desactivado.'}
                  </p>
                </div>
              </div>
              <button
                type="button"
                onClick={() => setShowEmergencyModal(false)}
                className="p-1.5 rounded-lg text-gray-400 hover:text-white hover:bg-white/10"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="p-3.5 rounded-xl bg-[#05050a] border border-white/10 space-y-2 text-[11px] font-mono">
              <div className="flex justify-between gap-2">
                <span className="text-gray-400">Herramientas / ActionOS:</span>
                <span className={emergencyState.frozen ? 'text-rose-300 font-bold' : 'text-emerald-300'}>
                  {emergencyState.frozen ? 'Congeladas' : 'Activas'}
                </span>
              </div>
              <div className="flex justify-between gap-2">
                <span className="text-gray-400">Token de instalación en Gateway:</span>
                <span className={emergencyState.gatewayRevocation?.revoked ? 'text-emerald-300 font-bold' : 'text-amber-300'}>
                  {emergencyState.gatewayRevocation?.revoked
                    ? `Revocado (${emergencyState.gatewayRevocation.tokenType})`
                    : emergencyState.gatewayRevocation?.tokenType || 'No comprobado'}
                </span>
              </div>
              {emergencyState.gatewayRevocation?.reason && (
                <div className="text-[10px] text-amber-200/90 font-sans">
                  {emergencyState.gatewayRevocation.reason}
                </div>
              )}
              <div className="pt-2 border-t border-white/10 text-[10px] text-gray-300 font-sans leading-relaxed">
                {emergencyState.externalHostsNote}
              </div>
            </div>

            <div className="flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setShowEmergencyModal(false)}
                className="px-4 py-2 rounded-xl bg-white/5 hover:bg-white/10 border border-white/10 text-[10px] font-mono uppercase text-gray-200"
              >
                Cerrar
              </button>
              {emergencyState.frozen && (
                <button
                  type="button"
                  onClick={async () => {
                    await handleUnfreezeEmergency();
                    setShowEmergencyModal(false);
                  }}
                  className="px-4 py-2 rounded-xl bg-emerald-600/30 hover:bg-emerald-600/50 border border-emerald-500/45 text-[10px] font-mono font-bold uppercase text-white"
                >
                  Desbloquear Alpha
                </button>
              )}
            </div>
          </div>
        </div>
      )}

      {/* Modal de Confirmación de Seguridad ActionOS (shell_execute / filesystem_write) */}
      {pendingApproval && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/75 backdrop-blur-sm p-4">
          <div className="w-[560px] max-w-[94vw] bg-[#090911] border border-amber-500/40 rounded-2xl p-6 shadow-[0_0_45px_rgba(245,158,11,0.2)] space-y-4">
            <div className="flex items-center gap-3 border-b border-white/10 pb-3">
              <div className="w-10 h-10 rounded-xl bg-amber-500/15 border border-amber-500/35 flex items-center justify-center">
                <Shield className="w-5 h-5 text-amber-300" />
              </div>
              <div>
                <h3 className="text-xs font-bold uppercase tracking-widest text-white font-mono">
                  Confirmación de Seguridad ActionOS
                </h3>
                <p className="text-[11px] text-gray-400">
                  Alpha solicita permiso para ejecutar <code className="text-amber-300">{pendingApproval.toolName}</code>
                </p>
              </div>
            </div>

            {(pendingApproval.riskReason || pendingApproval.taintedTurn) && (
              <div className="px-3 py-2 rounded-xl bg-amber-500/10 border border-amber-500/30 text-[11px] text-amber-200 space-y-1">
                {pendingApproval.riskReason && (
                  <div>
                    <span className="font-bold text-amber-300">Motivo:</span> {pendingApproval.riskReason}
                  </div>
                )}
                {pendingApproval.taintedTurn && (
                  <div className="text-[10px] text-rose-300 font-mono">
                    Turno marcado tras leer datos externos o documentos (web/Gmail/Notion/PDF/archivo): aprobación amplia de sesión desactivada.
                  </div>
                )}
              </div>
            )}

            <div className="p-3.5 rounded-xl bg-[#05050a] border border-white/10 font-mono text-[11px] text-gray-200 space-y-1.5 max-h-48 overflow-y-auto">
              {pendingApproval.toolName === 'shell_execute' ? (
                <>
                  <div className="text-[10px] text-gray-500 uppercase">Comando solicitado:</div>
                  <div className="text-cyan-300 break-all">{pendingApproval.arguments?.command}</div>
                </>
              ) : pendingApproval.toolName === 'creator_github_publish' ? (
                <>
                  <div className="text-[10px] text-amber-300 uppercase">Publicación en GitHub (Solo Creador):</div>
                  <div className="text-cyan-300">
                    Modo: {pendingApproval.arguments?.mode === 'tag_release' ? 'Push + Nueva Release (Tag CI/CD)' : 'Push de código (git commit + push)'}
                  </div>
                  {pendingApproval.arguments?.version && (
                    <div className="text-purple-300">Versión solicitada: {pendingApproval.arguments.version}</div>
                  )}
                  <div className="text-gray-300 break-all">Commit: {pendingApproval.arguments?.commitMessage}</div>
                </>
              ) : pendingApproval.toolName === 'creator_issue_access_token' ? (
                <>
                  <div className="text-[10px] text-amber-300 uppercase">Emisión de Token en Cloudflare (Solo Creador):</div>
                  <div className="text-cyan-300">
                    Token: {pendingApproval.arguments?.customToken || 'Aleatorio automático'} · Plan: {pendingApproval.arguments?.plan || 'pro'}
                  </div>
                  {pendingApproval.arguments?.note && (
                    <div className="text-gray-300">Nota: {pendingApproval.arguments.note}</div>
                  )}
                </>
              ) : pendingApproval.toolName === 'screen_capture_analyze' ? (
                <>
                  <div className="text-[10px] text-amber-300 uppercase">Visión de Pantalla (Captura puntual):</div>
                  <div className="text-cyan-300">
                    Objetivo: {pendingApproval.arguments?.target === 'window' ? 'Ventana externa' : 'Pantalla completa'}
                  </div>
                  {pendingApproval.arguments?.windowTitle && (
                    <div className="text-purple-300">Ventana solicitada: {pendingApproval.arguments.windowTitle}</div>
                  )}
                  <div className="text-gray-400">
                    Solo se toma una imagen JPEG puntual y no se guarda en disco ni en Actions.json.
                  </div>
                </>
              ) : pendingApproval.toolName === 'open_external_url' ? (
                <>
                  <div className="text-[10px] text-amber-300 uppercase">Abrir Enlace Externo en Navegador:</div>
                  <div className="text-cyan-300 break-all">{pendingApproval.arguments?.url}</div>
                </>
              ) : pendingApproval.toolName === 'vscode_edit_code' ? (
                <>
                  <div className="text-[10px] text-cyan-300 uppercase">Edición de Código en VS Code (MCP):</div>
                  <div className="text-white font-bold break-all">
                    Archivo: {pendingApproval.arguments?.filePath || 'archivo activo'}
                  </div>
                  <div className="text-cyan-200">
                    Parches solicitados:{' '}
                    {Array.isArray(pendingApproval.arguments?.edits)
                      ? pendingApproval.arguments.edits.length
                      : pendingApproval.arguments?.createIfMissing
                      ? 'Crear archivo nuevo'
                      : 'Reemplazo'}
                    {pendingApproval.arguments?.saveAfterEdit === false ? ' · Sin guardar en disco' : ' · Guardar tras editar'}
                  </div>
                  {Array.isArray(pendingApproval.arguments?.edits) &&
                    pendingApproval.arguments.edits.slice(0, 2).map((ed: any, idx: number) => (
                      <div key={idx} className="mt-1 pt-1 border-t border-white/10 text-[10px]">
                        {ed?.startLine ? (
                          <span className="text-amber-300">Líneas {ed.startLine}-{ed.endLine || ed.startLine}: </span>
                        ) : null}
                        <span className="text-emerald-300 break-all">
                          {String(ed?.newText || '').slice(0, 180)}
                          {String(ed?.newText || '').length > 180 ? '...' : ''}
                        </span>
                      </div>
                    ))}
                </>
              ) : pendingApproval.toolName === 'notion_create_item' ? (
                <>
                  <div className="text-[10px] text-amber-300 uppercase">Crear Elemento en Notion:</div>
                  <div className="text-cyan-300 font-bold">{pendingApproval.arguments?.title || 'Sin título'}</div>
                  <div className="text-gray-400">
                    Destino: {pendingApproval.arguments?.parentType || 'auto'} · {pendingApproval.arguments?.parentId}
                  </div>
                  {pendingApproval.arguments?.date && (
                    <div className="text-purple-300">Fecha: {pendingApproval.arguments.date}</div>
                  )}
                  {pendingApproval.arguments?.status && (
                    <div className="text-emerald-300">Estado: {pendingApproval.arguments.status}</div>
                  )}
                  {pendingApproval.arguments?.content && (
                    <pre className="mt-2 pt-2 border-t border-white/10 text-[10px] text-gray-300 whitespace-pre-wrap break-all">
                      {String(pendingApproval.arguments.content).slice(0, 350)}
                      {String(pendingApproval.arguments.content).length > 350 ? '...' : ''}
                    </pre>
                  )}
                </>
              ) : pendingApproval.toolName === 'notion_update_page' ? (
                <>
                  <div className="text-[10px] text-amber-300 uppercase">Actualizar Página en Notion:</div>
                  <div className="text-cyan-300 break-all">Página: {pendingApproval.arguments?.pageId}</div>
                  {pendingApproval.arguments?.title && (
                    <div className="text-purple-300">Nuevo título: {pendingApproval.arguments.title}</div>
                  )}
                  {pendingApproval.arguments?.status && (
                    <div className="text-emerald-300">Estado: {pendingApproval.arguments.status}</div>
                  )}
                  {pendingApproval.arguments?.date && (
                    <div className="text-purple-300">Fecha: {pendingApproval.arguments.date}</div>
                  )}
                  {typeof pendingApproval.arguments?.completed === 'boolean' && (
                    <div className="text-emerald-300">
                      Completado: {pendingApproval.arguments.completed ? 'Sí' : 'No'}
                    </div>
                  )}
                  {pendingApproval.arguments?.appendContent && (
                    <pre className="mt-2 pt-2 border-t border-white/10 text-[10px] text-gray-300 whitespace-pre-wrap break-all">
                      {String(pendingApproval.arguments.appendContent).slice(0, 350)}
                    </pre>
                  )}
                </>
              ) : pendingApproval.toolName === 'google_calendar_create_event' ? (
                <>
                  <div className="text-[10px] text-blue-300 uppercase">Crear Evento en Google Calendar:</div>
                  <div className="text-cyan-300 font-bold">{pendingApproval.arguments?.summary || 'Sin título'}</div>
                  <div className="text-purple-300">
                    Inicio: {pendingApproval.arguments?.start}
                    {pendingApproval.arguments?.end ? ` · Fin: ${pendingApproval.arguments.end}` : ''}
                  </div>
                  {pendingApproval.arguments?.location && (
                    <div className="text-gray-300">Lugar: {pendingApproval.arguments.location}</div>
                  )}
                  {pendingApproval.arguments?.description && (
                    <pre className="mt-2 pt-2 border-t border-white/10 text-[10px] text-gray-300 whitespace-pre-wrap break-all">
                      {String(pendingApproval.arguments.description).slice(0, 300)}
                    </pre>
                  )}
                </>
              ) : pendingApproval.toolName === 'google_calendar_update_event' ? (
                <>
                  <div className="text-[10px] text-blue-300 uppercase">Modificar Evento en Google Calendar:</div>
                  <div className="text-gray-400 break-all">ID: {pendingApproval.arguments?.eventId}</div>
                  {pendingApproval.arguments?.summary && (
                    <div className="text-cyan-300 font-bold">{pendingApproval.arguments.summary}</div>
                  )}
                  {pendingApproval.arguments?.start && (
                    <div className="text-purple-300">Nueva fecha/hora: {pendingApproval.arguments.start}</div>
                  )}
                  {pendingApproval.arguments?.location && (
                    <div className="text-gray-300">Lugar: {pendingApproval.arguments.location}</div>
                  )}
                </>
              ) : pendingApproval.toolName === 'google_calendar_delete_event' ? (
                <>
                  <div className="text-[10px] text-rose-300 uppercase">Eliminar Evento de Google Calendar:</div>
                  <div className="text-gray-300 break-all">ID del evento: {pendingApproval.arguments?.eventId}</div>
                </>
              ) : pendingApproval.toolName === 'google_gmail_send' ? (
                <>
                  <div className="text-[10px] text-amber-300 uppercase">Enviar Correo Real por Gmail:</div>
                  <div className="text-cyan-300 font-bold">Para: {pendingApproval.arguments?.to}</div>
                  {pendingApproval.arguments?.cc && (
                    <div className="text-gray-400">CC: {pendingApproval.arguments.cc}</div>
                  )}
                  <div className="text-purple-300">Asunto: {pendingApproval.arguments?.subject}</div>
                  <pre className="mt-2 pt-2 border-t border-white/10 text-[10px] text-gray-200 whitespace-pre-wrap break-all">
                    {String(pendingApproval.arguments?.body || '').slice(0, 500)}
                    {String(pendingApproval.arguments?.body || '').length > 500 ? '...' : ''}
                  </pre>
                </>
              ) : pendingApproval.toolName === 'filesystem_read' || pendingApproval.toolName === 'office_read_document' ? (
                <>
                  <div className="text-[10px] text-amber-300 uppercase">Lectura Puntual de Documento del Usuario:</div>
                  <div className="text-cyan-300 break-all font-bold">{pendingApproval.arguments?.path}</div>
                  <div className="text-gray-400 text-[10px] font-sans">
                    Este archivo está fuera de tu Workspace Autorizado (p. ej. Documentos, Escritorio o Descargas). Permitirlo autoriza solo la lectura puntual de este archivo.
                  </div>
                </>
              ) : pendingApproval.toolName === 'media_create_image' ? (
                <>
                  <div className="text-[10px] text-purple-300 uppercase">Generar o Sobrescribir Imagen con IA:</div>
                  <div className="text-cyan-300 break-all">{pendingApproval.arguments?.outputPath}</div>
                  {pendingApproval.arguments?.prompt && (
                    <div className="text-gray-300 text-[10px] font-sans">Prompt: {String(pendingApproval.arguments.prompt).slice(0, 260)}</div>
                  )}
                </>
              ) : pendingApproval.toolName === 'discord_build_server_blueprint' ? (
                <>
                  <div className="text-[10px] text-indigo-300 uppercase">Construir Servidor Profesional en Discord:</div>
                  <div className="text-white font-bold">
                    {pendingApproval.arguments?.serverName || 'Servidor Discord'} (ID: {pendingApproval.arguments?.guildId})
                  </div>
                  <div className="text-cyan-300 text-[11px]">
                    Roles: {Array.isArray(pendingApproval.arguments?.roles) ? pendingApproval.arguments.roles.length : 0} · Categorías:{' '}
                    {Array.isArray(pendingApproval.arguments?.categories) ? pendingApproval.arguments.categories.length : 0}
                  </div>
                  {pendingApproval.arguments?.cleanExistingChannels && (
                    <div className="text-rose-300 text-[10px] font-bold">
                      Aviso: se eliminarán primero los canales vacíos existentes antes de crear la nueva estructura.
                    </div>
                  )}
                </>
              ) : pendingApproval.toolName === 'discord_moderate_member' ? (
                <>
                  <div className="text-[10px] text-amber-300 uppercase">Moderación Oficial en Discord:</div>
                  <div className="text-white font-bold">
                    Acción: {pendingApproval.arguments?.action} · Usuario ID: {pendingApproval.arguments?.userId}
                  </div>
                  {pendingApproval.arguments?.durationMinutes && (
                    <div className="text-cyan-300">Duración: {pendingApproval.arguments.durationMinutes} min</div>
                  )}
                  {pendingApproval.arguments?.reason && (
                    <div className="text-gray-300">Motivo: {pendingApproval.arguments.reason}</div>
                  )}
                </>
              ) : pendingApproval.toolName === 'discord_purge_messages' ? (
                <>
                  <div className="text-[10px] text-rose-300 uppercase">Limpiar Mensajes en Canal Discord:</div>
                  <div className="text-white font-bold">
                    Canal ID: {pendingApproval.arguments?.channelId} · Cantidad: {pendingApproval.arguments?.count}
                  </div>
                </>
              ) : pendingApproval.toolName === 'discord_create_banner' ? (
                <>
                  <div className="text-[10px] text-indigo-300 uppercase">Generar y Publicar Banner Discord:</div>
                  <div className="text-white font-bold">
                    {pendingApproval.arguments?.title}{' '}
                    ({pendingApproval.arguments?.animated === false ? 'PNG decorado' : 'GIF animado'})
                  </div>
                  <div className="text-cyan-300 text-[11px]">
                    Tema: {pendingApproval.arguments?.theme || 'primal_swamp'} · Destino: {pendingApproval.arguments?.applyAs || 'channel'}
                  </div>
                </>
              ) : pendingApproval.toolName === 'discord_delete_resource' ? (
                <>
                  <div className="text-[10px] text-rose-300 uppercase">Eliminar Recurso en Discord:</div>
                  <div className="text-white font-bold">
                    Tipo: {pendingApproval.arguments?.resourceType} · ID: {pendingApproval.arguments?.targetId}
                  </div>
                </>
              ) : pendingApproval.toolName === 'chain_plan_execute' ? (
                <>
                  <div className="text-[10px] text-cyan-300 uppercase">Cadena Multi-Paso (Confirmación Única):</div>
                  <div className="text-white font-bold">{pendingApproval.arguments?.planTitle || 'Plan encadenado'}</div>
                  <div className="mt-1.5 space-y-1">
                    {(Array.isArray(pendingApproval.arguments?.steps) ? pendingApproval.arguments.steps : []).map((st: any, idx: number) => (
                      <div key={idx} className="text-[10px] text-gray-300">
                        <span className="text-cyan-300 font-bold">{idx + 1}.</span> {st?.label || st?.toolName}
                      </div>
                    ))}
                  </div>
                </>
              ) : pendingApproval.toolName === 'whatsapp_send_message' ? (
                <>
                  <div className="text-[10px] text-emerald-300 uppercase">Envío Oficial por WhatsApp Business Cloud:</div>
                  <div className="text-white font-bold">Destinatario: {pendingApproval.arguments?.to}</div>
                  {pendingApproval.arguments?.documentPath && (
                    <div className="text-cyan-300 break-all">Adjunto: {pendingApproval.arguments.documentPath}</div>
                  )}
                  {(pendingApproval.arguments?.message || pendingApproval.arguments?.caption) && (
                    <pre className="mt-2 pt-2 border-t border-white/10 text-[10px] text-gray-300 whitespace-pre-wrap break-all">
                      {String(pendingApproval.arguments.message || pendingApproval.arguments.caption).slice(0, 350)}
                    </pre>
                  )}
                </>
              ) : pendingApproval.toolName === 'office_time_machine_undo' ? (
                <>
                  <div className="text-[10px] text-amber-300 uppercase">Máquina del Tiempo (Restaurar Archivo):</div>
                  <div className="text-white font-bold">Snapshot ID: {pendingApproval.arguments?.snapshotId}</div>
                </>
              ) : pendingApproval.toolName === 'desktop_ui_act' || pendingApproval.toolName === 'desktop_ui_inspect' ? (
                <>
                  <div className="text-[10px] text-purple-300 uppercase">Piloto Visual de Escritorio (1 uso):</div>
                  <div className="text-white font-bold">{pendingApproval.arguments?.action || 'Inspeccionar ventanas activas'}</div>
                  {pendingApproval.arguments?.windowTitle && (
                    <div className="text-cyan-300">Ventana: {pendingApproval.arguments.windowTitle}</div>
                  )}
                </>
              ) : pendingApproval.toolName?.startsWith('discord_') ? (
                <>
                  <div className="text-[10px] text-indigo-300 uppercase">Acción en Discord ({pendingApproval.toolName}):</div>
                  <pre className="mt-1 text-[10px] text-gray-300 whitespace-pre-wrap break-all">
                    {JSON.stringify(pendingApproval.arguments || {}, null, 2).slice(0, 380)}
                  </pre>
                </>
              ) : (
                <>
                  <div className="text-[10px] text-gray-500 uppercase">Archivo a escribir:</div>
                  <div className="text-purple-300 break-all">{pendingApproval.arguments?.path}</div>
                  {pendingApproval.arguments?.content && (
                    <pre className="mt-2 pt-2 border-t border-white/10 text-[10px] text-gray-400 whitespace-pre-wrap break-all">
                      {String(pendingApproval.arguments.content).slice(0, 350)}
                      {String(pendingApproval.arguments.content).length > 350 ? '...' : ''}
                    </pre>
                  )}
                </>
              )}
            </div>

            <div className="flex flex-wrap justify-end gap-2 pt-1">
              <button
                type="button"
                onClick={async () => {
                  const id = pendingApproval.approvalId;
                  setPendingApproval(null);
                  await window.alphaAPI?.actionApprovalRespond?.(id, 'deny');
                }}
                className="px-4 py-2 rounded-xl bg-red-500/15 hover:bg-red-500/25 border border-red-500/30 text-[10px] font-mono font-bold uppercase text-red-300 transition-all"
              >
                Denegar
              </button>
              <button
                type="button"
                onClick={async () => {
                  const id = pendingApproval.approvalId;
                  setPendingApproval(null);
                  await window.alphaAPI?.actionApprovalRespond?.(id, 'allow_once');
                }}
                className="px-4 py-2 rounded-xl bg-white/10 hover:bg-white/15 border border-white/15 text-[10px] font-mono font-bold uppercase text-white transition-all"
              >
                Permitir una vez
              </button>
              {pendingApproval.allowSession !== false && (
                <button
                  type="button"
                  onClick={async () => {
                    const id = pendingApproval.approvalId;
                    setPendingApproval(null);
                    await window.alphaAPI?.actionApprovalRespond?.(id, 'allow_session');
                  }}
                  className="px-4 py-2 rounded-xl bg-gradient-to-r from-blue-600 to-purple-600 text-[10px] font-mono font-bold uppercase text-white hover:opacity-90 transition-all"
                >
                  Permitir en esta sesión
                </button>
              )}
            </div>
          </div>
        </div>
      )}

      {/* Styles for Animations */}
      <style dangerouslySetInnerHTML={{ __html: `
        @keyframes orbPulse {
          0%, 100% {
            transform: scale(1);
            box-shadow: 0 0 25px rgba(139, 92, 246, 0.25), inset 0 0 15px rgba(59, 130, 246, 0.15);
          }
          50% {
            transform: scale(1.03);
            box-shadow: 0 0 45px rgba(139, 92, 246, 0.5), inset 0 0 25px rgba(59, 130, 246, 0.3);
          }
        }
        @keyframes soundWave {
          0%, 100% { transform: scaleY(0.7); }
          50% { transform: scaleY(1.4); }
        }
        .animate-orb {
          animation: orbPulse 4s infinite ease-in-out;
        }
        /* Barras de scroll personalizadas con la identidad de Alpha */
        #alpha-desktop-root * {
          scrollbar-width: thin;
          scrollbar-color: rgba(168, 85, 247, 0.5) rgba(6, 6, 14, 0.6);
        }
        #alpha-desktop-root ::-webkit-scrollbar {
          width: 6px;
          height: 6px;
        }
        #alpha-desktop-root ::-webkit-scrollbar-track {
          background: rgba(6, 6, 14, 0.65);
          border-radius: 9999px;
        }
        #alpha-desktop-root ::-webkit-scrollbar-thumb {
          background: linear-gradient(180deg, rgba(59, 130, 246, 0.55), rgba(168, 85, 247, 0.7));
          border-radius: 9999px;
          border: 1px solid rgba(168, 85, 247, 0.25);
        }
        #alpha-desktop-root ::-webkit-scrollbar-thumb:hover {
          background: linear-gradient(180deg, rgba(96, 165, 250, 0.85), rgba(192, 132, 252, 0.95));
          box-shadow: 0 0 8px rgba(168, 85, 247, 0.45);
        }
        #alpha-desktop-root ::-webkit-scrollbar-corner {
          background: transparent;
        }
      `}} />
    </div>
  );
}
