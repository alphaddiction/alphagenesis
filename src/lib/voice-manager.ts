/**
 * Alpha Voice Manager
 * Controlador sensorial bidireccional de voz (Speech-to-Text & Text-to-Speech)
 * Usa MediaRecorder + transcripción multimodal en Electron, Web Speech API en navegador,
 * grabación de muestras de 10s para Voice Studio y reproducción TTS clonada con fallback local.
 */

import {
    sanitizeTextForSpeech as sanitizeSpeechShared,
    DEFAULT_SPEECH_PREFERENCES,
    ISpeechPreferences,
    normalizeSpeechPreferences
} from '../../shared/utils/speech-sanitizer';
import {
    buildVoiceProsodySignalsFromAnalysis,
    compareVoiceprints,
    extractAcousticFeatures,
    IAcousticAnalysisResult,
    IVoiceprintProfile
} from '../../core/voice/acoustic-analyzer';
import type { IVoiceProsodySignals } from '../../core/persona-engine/affective-cues';

export interface VoiceManagerCallbacks {
    onListeningStart?: () => void;
    onListeningEnd?: () => void;
    onSpeechDetected?: () => void;
    onTranscript?: (
        transcript: string,
        isFinal: boolean,
        meta?: { autoSend?: boolean; voiceSignals?: IVoiceProsodySignals }
    ) => void;
    onSpeakingStart?: () => void;
    onSpeakingEnd?: () => void;
    onTtsEngineUsed?: (meta: {
        provider: string;
        voiceId: string;
        engineLabel: string;
        fallbackUsed?: boolean;
    }) => void;
    onError?: (error: string) => void;
    onTranscribing?: () => void;
    onTranscribingEnd?: () => void;
}

export class VoiceManager {
    private static instance: VoiceManager;
    private mediaStream: MediaStream | null = null;
    private mediaRecorder: MediaRecorder | null = null;
    private audioChunks: Blob[] = [];
    private recognition: any = null;
    private isListening: boolean = false;
    private isStarting: boolean = false;
    private isSpeaking: boolean = false;
    private isTranscribing: boolean = false;
    private lastFailedRecording: { audioBase64: string; mimeType: string; language: string } | null = null;
    private currentUtterance: SpeechSynthesisUtterance | null = null;
    private currentAudio: HTMLAudioElement | null = null;
    private callbacks: VoiceManagerCallbacks = {};
    private language: string = 'es-ES';
    private activeUsername: string = '';
    private handsFreeMode: boolean = true;
    private silenceDelayMs: number = 3300;
    private minSpeechMs: number = 300;
    private rmsThreshold: number = 0.013;
    private proximityFilterEnabled: boolean = true;
    private speakerVerificationEnabled: boolean = false;
    private prosodyEnabled: boolean = false;
    private ownerVoiceprint: IVoiceprintProfile | null = null;
    private lastTurnAcousticAnalysis: IAcousticAnalysisResult | null = null;
    private vadTimer: ReturnType<typeof setInterval> | null = null;
    private vadAudioContext: AudioContext | null = null;
    private speechSilenceTimer: ReturnType<typeof setTimeout> | null = null;
    private bargeInStream: MediaStream | null = null;
    private bargeInTimer: ReturnType<typeof setInterval> | null = null;
    private bargeInContext: AudioContext | null = null;
    private speechQueue: string[] = [];
    private speechCancelled: boolean = false;
    private speechSessionId: number = 0;
    private activeUtterances = new Set<SpeechSynthesisUtterance>();
    private speechNextTimer: ReturnType<typeof setTimeout> | null = null;
    private speechKeepAliveTimer: ReturnType<typeof setInterval> | null = null;
    private ttsAudioAborter: (() => void) | null = null;
    private ttsMode: 'auto' | 'alpha-cloud' | 'voicestudio-local' | 'system' = 'auto';
    private ttsVoiceId: string = 'es-ES-AlvaroNeural';
    private wakeWordActive: boolean = false;
    private wakeWordPhrase: string = 'oye alpha';
    private wakeWordStream: MediaStream | null = null;
    private wakeWordContext: AudioContext | null = null;
    private wakeWordTimer: ReturnType<typeof setInterval> | null = null;
    private wakeWordBusy: boolean = false;
    private onWakeCallback: ((commandText: string) => void) | null = null;
    private rate: number = 1.05;
    private pitch: number = 1.0;
    private volume: number = 1.0;
    private selectedVoice: SpeechSynthesisVoice | null = null;
    private speechPreferences: ISpeechPreferences = { ...DEFAULT_SPEECH_PREFERENCES };

    private constructor() {
        this.initVoices();
    }

    public static getInstance(): VoiceManager {
        if (!VoiceManager.instance) {
            VoiceManager.instance = new VoiceManager();
        }
        return VoiceManager.instance;
    }

    public getRate(): number {
        return this.rate;
    }

    public setCallbacks(callbacks: VoiceManagerCallbacks): void {
        this.callbacks = { ...this.callbacks, ...callbacks };
    }

    public setOptions(opts: {
        language?: string;
        rate?: number;
        pitch?: number;
        volume?: number;
        username?: string;
        handsFreeMode?: boolean;
        silenceDelayMs?: number;
        proximityFilterEnabled?: boolean;
        speakerVerificationEnabled?: boolean;
        prosodyEnabled?: boolean;
        ownerVoiceprint?: IVoiceprintProfile | null;
        ttsMode?: 'auto' | 'alpha-cloud' | 'voicestudio-local' | 'system';
        ttsVoiceId?: string;
        speechPreferences?: Partial<ISpeechPreferences> | null;
    }): void {
        if (opts.language) this.language = opts.language;
        if (opts.rate !== undefined) this.rate = opts.rate;
        if (opts.pitch !== undefined) this.pitch = opts.pitch;
        if (opts.volume !== undefined) this.volume = opts.volume;
        if (opts.username !== undefined) this.activeUsername = opts.username;
        if (opts.handsFreeMode !== undefined) this.handsFreeMode = opts.handsFreeMode;
        if (opts.silenceDelayMs !== undefined) this.silenceDelayMs = Math.min(6000, Math.max(1200, opts.silenceDelayMs));
        if (opts.proximityFilterEnabled !== undefined) this.proximityFilterEnabled = opts.proximityFilterEnabled;
        if (opts.speakerVerificationEnabled !== undefined) this.speakerVerificationEnabled = opts.speakerVerificationEnabled;
        if (opts.prosodyEnabled !== undefined) {
            this.prosodyEnabled = opts.prosodyEnabled;
            if (!opts.prosodyEnabled) this.lastTurnAcousticAnalysis = null;
        }
        if (opts.ownerVoiceprint !== undefined) this.ownerVoiceprint = opts.ownerVoiceprint;
        if (opts.ttsMode) this.ttsMode = opts.ttsMode;
        if (opts.ttsVoiceId) this.ttsVoiceId = opts.ttsVoiceId;
        if (opts.speechPreferences !== undefined) {
            this.speechPreferences = normalizeSpeechPreferences(opts.speechPreferences);
        }
        this.initVoices();
    }

    private initVoices(): void {
        if (typeof window === 'undefined' || !('speechSynthesis' in window)) return;

        const loadVoices = () => {
            const voices = window.speechSynthesis.getVoices();
            if (!voices || voices.length === 0) return;

            const langPrefix = this.language.slice(0, 2).toLowerCase();
            const preferred =
                voices.find(
                    (v) =>
                        v.lang.toLowerCase().startsWith(langPrefix) &&
                        (v.name.includes('Natural') ||
                            v.name.includes('Google') ||
                            v.name.includes('Helena') ||
                            v.name.includes('Laura') ||
                            v.name.includes('Pablo'))
                ) || voices.find((v) => v.lang.toLowerCase().startsWith(langPrefix));

            if (preferred) {
                this.selectedVoice = preferred;
            }
        };

        loadVoices();
        if (window.speechSynthesis.onvoiceschanged !== undefined) {
            window.speechSynthesis.onvoiceschanged = loadVoices;
        }
    }

    private stopVadMonitor(): void {
        if (this.vadTimer) {
            clearInterval(this.vadTimer);
            this.vadTimer = null;
        }
        if (this.speechSilenceTimer) {
            clearTimeout(this.speechSilenceTimer);
            this.speechSilenceTimer = null;
        }
        if (this.vadAudioContext) {
            try {
                this.vadAudioContext.close();
            } catch { }
            this.vadAudioContext = null;
        }
    }

    private async startVadMonitor(stream: MediaStream): Promise<void> {
        this.stopVadMonitor();
        if (!this.handsFreeMode || typeof window === 'undefined') return;

        const AudioCtx = (window as any).AudioContext || (window as any).webkitAudioContext;
        if (!AudioCtx) return;

        try {
            const ctx: AudioContext = new AudioCtx();
            if (ctx.state === 'suspended') {
                await ctx.resume();
            }
            this.vadAudioContext = ctx;
            const source = ctx.createMediaStreamSource(stream);
            const analyser = ctx.createAnalyser();
            analyser.fftSize = 1024;
            source.connect(analyser);

            const buffer = new Uint8Array(new ArrayBuffer(analyser.fftSize));
            let speechActiveMs = 0;
            let hasDetectedSpeech = false;
            let lastSpeechAt = Date.now();
            const pollMs = 60;
            const ambientCalibrationSamples: number[] = [];
            let ambientFloorRms = 0.005;
            let foregroundAnchorRms = 0;

            this.vadTimer = setInterval(() => {
                if (!this.isListening || !this.handsFreeMode) {
                    this.stopVadMonitor();
                    return;
                }
                if (ctx.state === 'suspended') {
                    void ctx.resume().catch(() => {});
                }

                analyser.getByteTimeDomainData(buffer);
                let sumSquares = 0;
                for (let i = 0; i < buffer.length; i++) {
                    const normalized = (buffer[i] - 128) / 128;
                    sumSquares += normalized * normalized;
                }
                const rms = Math.sqrt(sumSquares / buffer.length);

                // Calibrar ruido de fondo inicial (~240ms) y mantener puerta adaptativa de proximidad
                if (!hasDetectedSpeech && ambientCalibrationSamples.length < 4) {
                    ambientCalibrationSamples.push(rms);
                    ambientFloorRms =
                        ambientCalibrationSamples.reduce((a, b) => a + b, 0) / ambientCalibrationSamples.length;
                }
                const proximityFloor = this.proximityFilterEnabled
                    ? Math.max(
                          this.rmsThreshold,
                          ambientFloorRms * 2.1,
                          foregroundAnchorRms > 0.045 ? foregroundAnchorRms * 0.4 : 0
                      )
                    : this.rmsThreshold;

                if (rms >= proximityFloor) {
                    speechActiveMs += pollMs;
                    lastSpeechAt = Date.now();
                    if (rms > foregroundAnchorRms) {
                        foregroundAnchorRms = rms;
                    } else if (foregroundAnchorRms > 0) {
                        foregroundAnchorRms = foregroundAnchorRms * 0.96 + rms * 0.04;
                    }
                    if (!hasDetectedSpeech && speechActiveMs >= this.minSpeechMs) {
                        hasDetectedSpeech = true;
                        this.callbacks.onSpeechDetected?.();
                    }
                } else if (hasDetectedSpeech && Date.now() - lastSpeechAt >= this.silenceDelayMs) {
                    this.stopVadMonitor();
                    this.stopListening();
                }
            }, pollMs);
        } catch (err) {
            console.warn('[VoiceManager] No se pudo iniciar detección de silencio (VAD):', err);
        }
    }

    private releaseMediaStream(): void {
        this.stopVadMonitor();
        if (this.mediaStream) {
            this.mediaStream.getTracks().forEach((track) => track.stop());
            this.mediaStream = null;
        }
    }

    private pickAudioMimeType(): string {
        if (typeof MediaRecorder === 'undefined') return '';
        if (MediaRecorder.isTypeSupported('audio/webm;codecs=opus')) return 'audio/webm;codecs=opus';
        if (MediaRecorder.isTypeSupported('audio/webm')) return 'audio/webm';
        if (MediaRecorder.isTypeSupported('audio/mp4')) return 'audio/mp4';
        return '';
    }

    private blobToBase64(blob: Blob): Promise<string> {
        return new Promise((resolve, reject) => {
            const reader = new FileReader();
            reader.onloadend = () => {
                const result = typeof reader.result === 'string' ? reader.result : '';
                const commaIdx = result.indexOf(',');
                resolve(commaIdx >= 0 ? result.slice(commaIdx + 1) : result);
            };
            reader.onerror = () => reject(new Error('No se pudo leer el audio grabado.'));
            reader.readAsDataURL(blob);
        });
    }

    /**
     * Convierte una grabación (WebM/Opus/etc.) a WAV PCM 16-bit mono para compatibilidad directa con VoiceStudio.
     */
    private async convertBlobToWav(blob: Blob, targetSampleRate: number = 24000): Promise<Blob | null> {
        if (typeof window === 'undefined') return null;
        const AudioCtx = (window as any).AudioContext || (window as any).webkitAudioContext;
        if (!AudioCtx) return null;

        let decodeCtx: AudioContext | null = null;
        try {
            decodeCtx = new AudioCtx();
            const arrayBuffer = await blob.arrayBuffer();
            const decoded = await decodeCtx!.decodeAudioData(arrayBuffer.slice(0));

            let channelData: Float32Array;
            let sampleRate = decoded.sampleRate;

            if (typeof OfflineAudioContext !== 'undefined' && decoded.sampleRate !== targetSampleRate) {
                const length = Math.max(1, Math.ceil(decoded.duration * targetSampleRate));
                const offline = new OfflineAudioContext(1, length, targetSampleRate);
                const src = offline.createBufferSource();
                src.buffer = decoded;
                src.connect(offline.destination);
                src.start(0);
                const rendered = await offline.startRendering();
                channelData = rendered.getChannelData(0);
                sampleRate = targetSampleRate;
            } else {
                channelData = decoded.getChannelData(0);
            }

            const numSamples = channelData.length;
            const wavBuffer = new ArrayBuffer(44 + numSamples * 2);
            const view = new DataView(wavBuffer);
            const writeStr = (offset: number, str: string) => {
                for (let i = 0; i < str.length; i++) view.setUint8(offset + i, str.charCodeAt(i));
            };

            writeStr(0, 'RIFF');
            view.setUint32(4, 36 + numSamples * 2, true);
            writeStr(8, 'WAVE');
            writeStr(12, 'fmt ');
            view.setUint32(16, 16, true); // PCM
            view.setUint16(20, 1, true); // Linear PCM
            view.setUint16(22, 1, true); // Mono
            view.setUint32(24, sampleRate, true);
            view.setUint32(28, sampleRate * 2, true);
            view.setUint16(32, 2, true);
            view.setUint16(34, 16, true);
            writeStr(36, 'data');
            view.setUint32(40, numSamples * 2, true);

            let offset = 44;
            for (let i = 0; i < numSamples; i++, offset += 2) {
                const clamped = Math.max(-1, Math.min(1, channelData[i]));
                view.setInt16(offset, clamped < 0 ? clamped * 0x8000 : clamped * 0x7fff, true);
            }

            return new Blob([wavBuffer], { type: 'audio/wav' });
        } catch {
            return null;
        } finally {
            try {
                await decodeCtx?.close();
            } catch {}
        }
    }

    private async analyzeRecordedBlobLocally(blob: Blob): Promise<IAcousticAnalysisResult | null> {
        if (typeof window === 'undefined') return null;
        const AudioCtx = (window as any).AudioContext || (window as any).webkitAudioContext;
        if (!AudioCtx) return null;

        let decodeCtx: AudioContext | null = null;
        try {
            decodeCtx = new AudioCtx();
            const arrayBuffer = await blob.arrayBuffer();
            const decoded = await decodeCtx!.decodeAudioData(arrayBuffer.slice(0));
            const channels = decoded.numberOfChannels;
            const len = decoded.length;
            if (len <= 0) return null;
            const mono = new Float32Array(len);
            if (channels <= 1) {
                mono.set(decoded.getChannelData(0));
            } else {
                for (let c = 0; c < channels; c++) {
                    const chData = decoded.getChannelData(c);
                    for (let i = 0; i < len; i++) {
                        mono[i] += chData[i] / channels;
                    }
                }
            }
            return extractAcousticFeatures(mono, decoded.sampleRate);
        } catch {
            return null;
        } finally {
            try {
                await decodeCtx?.close();
            } catch {}
        }
    }

    private formatMicError(err: any): string {
        const name = err?.name || '';
        const msg = err?.message || String(err || '');
        if (name === 'NotAllowedError' || name === 'PermissionDeniedError') {
            return 'Permiso de micrófono denegado. Habilita el micrófono en la privacidad de Windows para Alpha/Electron.';
        }
        if (name === 'NotFoundError' || name === 'DevicesNotFoundError') {
            return 'No se detectó ningún micrófono conectado en el equipo.';
        }
        if (name === 'NotReadableError' || name === 'TrackStartError') {
            return 'El micrófono está siendo usado por otra aplicación o no se puede leer.';
        }
        return `No se pudo acceder al micrófono: ${msg}`;
    }

    /**
     * Graba una muestra controlada de N segundos (por defecto 10s) para clonación en Voice Studio
     */
    public async recordVoiceSample(
        durationSec: number = 10,
        onProgress?: (remainingSec: number, progressPct: number) => void
    ): Promise<{ audioBase64: string; mimeType: string; durationSec: number }> {
        if (typeof window === 'undefined' || !navigator.mediaDevices?.getUserMedia || typeof MediaRecorder === 'undefined') {
            throw new Error('La grabación de audio no está disponible en este entorno.');
        }

        this.stopSpeaking();
        this.stopListening();

        let sampleStream: MediaStream | null = null;
        try {
            sampleStream = await navigator.mediaDevices.getUserMedia({ audio: true });
            const mimeType = this.pickAudioMimeType();
            const recorder = mimeType ? new MediaRecorder(sampleStream, { mimeType }) : new MediaRecorder(sampleStream);
            const effectiveMimeType = (recorder.mimeType || mimeType || 'audio/webm').split(';')[0].trim();
            const chunks: Blob[] = [];

            return await new Promise((resolve, reject) => {
                const startedAt = Date.now();
                const totalMs = durationSec * 1000;

                recorder.ondataavailable = (ev) => {
                    if (ev.data && ev.data.size > 0) chunks.push(ev.data);
                };

                const timer = setInterval(() => {
                    const elapsed = Date.now() - startedAt;
                    const remaining = Math.max(0, (totalMs - elapsed) / 1000);
                    const pct = Math.min(100, (elapsed / totalMs) * 100);
                    onProgress?.(remaining, pct);
                    if (elapsed >= totalMs && recorder.state !== 'inactive') {
                        clearInterval(timer);
                        recorder.stop();
                    }
                }, 100);

                recorder.onerror = (ev: any) => {
                    clearInterval(timer);
                    sampleStream?.getTracks().forEach((t) => t.stop());
                    reject(new Error(ev?.error?.message || 'Error al grabar la muestra de voz.'));
                };

                recorder.onstop = async () => {
                    clearInterval(timer);
                    sampleStream?.getTracks().forEach((t) => t.stop());
                    onProgress?.(0, 100);
                    if (chunks.length === 0) {
                        return reject(new Error('No se capturó audio del micrófono durante la muestra.'));
                    }
                    try {
                        const rawBlob = new Blob(chunks, { type: effectiveMimeType });
                        const wavResult = await this.convertBlobToWav(rawBlob, 24000);
                        if (wavResult) {
                            const audioBase64 = await this.blobToBase64(wavResult);
                            resolve({ audioBase64, mimeType: 'audio/wav', durationSec });
                        } else {
                            const audioBase64 = await this.blobToBase64(rawBlob);
                            resolve({ audioBase64, mimeType: effectiveMimeType, durationSec });
                        }
                    } catch (e: any) {
                        reject(e);
                    }
                };

                recorder.start(250);
            });
        } catch (err: any) {
            sampleStream?.getTracks().forEach((t) => t.stop());
            throw new Error(this.formatMicError(err));
        }
    }

    /**
     * Inicia la captura de voz con el micrófono
     */
    public async startListening(): Promise<boolean> {
        if (typeof window === 'undefined') return false;
        if (this.isListening || this.isStarting || this.isTranscribing) return false;

        this.isStarting = true;
        this.stopSpeaking();

        const hasElectronVoiceAPI = Boolean(window.alphaAPI && window.alphaAPI.voiceTranscribeAudio);
        const hasMediaRecorder =
            typeof navigator !== 'undefined' &&
            Boolean(navigator.mediaDevices && navigator.mediaDevices.getUserMedia) &&
            typeof MediaRecorder !== 'undefined';

        // 1. En Electron, capturar audio nativamente con MediaRecorder y transcribir vía STT
        if (hasElectronVoiceAPI && hasMediaRecorder) {
            try {
                this.audioChunks = [];
                this.mediaStream = await navigator.mediaDevices.getUserMedia({
                    audio: {
                        echoCancellation: true,
                        noiseSuppression: true,
                        autoGainControl: true,
                        channelCount: 1
                    }
                });

                const mimeType = this.pickAudioMimeType();
                const recorder = mimeType
                    ? new MediaRecorder(this.mediaStream, { mimeType })
                    : new MediaRecorder(this.mediaStream);
                const effectiveMimeType = (recorder.mimeType || mimeType || 'audio/webm').split(';')[0].trim();
                this.mediaRecorder = recorder;

                recorder.ondataavailable = (event) => {
                    if (event.data && event.data.size > 0) {
                        this.audioChunks.push(event.data);
                    }
                };

                recorder.onerror = (event: any) => {
                    console.error('[VoiceManager] MediaRecorder error:', event?.error || event);
                    this.isListening = false;
                    this.isStarting = false;
                    this.releaseMediaStream();
                    this.callbacks.onListeningEnd?.();
                    this.callbacks.onError?.('Error en la grabación de audio del micrófono.');
                };

                recorder.onstart = () => {
                    this.isListening = true;
                    this.isStarting = false;
                    this.callbacks.onListeningStart?.();
                    if (this.mediaStream && this.handsFreeMode) {
                        this.startVadMonitor(this.mediaStream);
                    }
                };

                recorder.onstop = async () => {
                    this.isListening = false;
                    this.isStarting = false;
                    this.releaseMediaStream();

                    if (this.audioChunks.length === 0) {
                        this.callbacks.onListeningEnd?.();
                        this.callbacks.onError?.('No se capturó audio. Mantén el micrófono activo unos segundos mientras hablas.');
                        return;
                    }

                    const recordedBlob = new Blob(this.audioChunks, { type: effectiveMimeType });
                    this.audioChunks = [];

                    if (recordedBlob.size < 256) {
                        this.callbacks.onListeningEnd?.();
                        this.callbacks.onError?.('La grabación fue demasiado corta. Habla un poco más antes de detenerla.');
                        return;
                    }

                    this.isTranscribing = true;
                    this.callbacks.onListeningEnd?.();
                    this.callbacks.onTranscribing?.();
                    this.lastTurnAcousticAnalysis = null;

                    try {
                        if (this.proximityFilterEnabled || this.speakerVerificationEnabled || this.prosodyEnabled) {
                            const localAnalysis = await this.analyzeRecordedBlobLocally(recordedBlob);
                            if (localAnalysis) {
                                if (
                                    this.proximityFilterEnabled &&
                                    localAnalysis.voicedFrameCount < 8 &&
                                    localAnalysis.estimatedSnrDb < 3.5
                                ) {
                                    this.callbacks.onError?.('Solo se captó murmullo lejano o ruido de fondo.');
                                    return;
                                }
                                if (this.speakerVerificationEnabled && this.ownerVoiceprint) {
                                    const verify = compareVoiceprints(
                                        this.ownerVoiceprint,
                                        localAnalysis.voiceprint,
                                        localAnalysis.estimatedSnrDb
                                    );
                                    if (verify.confidentDecision && !verify.isMatch) {
                                        this.callbacks.onError?.(
                                            'Voz ajena detectada y filtrada: no coincide con tu perfil vocal registrado.'
                                        );
                                        return;
                                    }
                                }
                                if (this.prosodyEnabled) {
                                    this.lastTurnAcousticAnalysis = localAnalysis;
                                }
                            }
                        }

                        const audioBase64 = await this.blobToBase64(recordedBlob);
                        const payload = {
                            audioBase64,
                            mimeType: effectiveMimeType,
                            language: this.language,
                            isolatePrimarySpeaker: this.proximityFilterEnabled
                        };
                        this.lastFailedRecording = payload;
                        await this.executeTranscription(payload);
                    } catch (err: any) {
                        this.lastTurnAcousticAnalysis = null;
                        console.error('[VoiceManager] Error en transcripción de audio:', err);
                        this.callbacks.onError?.(err?.message || String(err));
                    } finally {
                        this.isTranscribing = false;
                        this.callbacks.onTranscribingEnd?.();
                    }
                };

                recorder.start(250);
                return true;
            } catch (err: any) {
                console.error('[VoiceManager] Error al acceder al micrófono:', err);
                this.isListening = false;
                this.isStarting = false;
                this.releaseMediaStream();
                this.callbacks.onListeningEnd?.();
                this.callbacks.onError?.(this.formatMicError(err));
                return false;
            }
        }

        // 2. En navegador estándar (Chrome/Edge), usar Web Speech API nativa
        const SpeechRecognition = (window as any).SpeechRecognition || (window as any).webkitSpeechRecognition;
        if (!SpeechRecognition) {
            this.isStarting = false;
            this.callbacks.onError?.(
                hasMediaRecorder
                    ? 'El reconocimiento de voz requiere abrir Alpha Desktop (Electron) o un navegador compatible con Web Speech API.'
                    : 'El reconocimiento de voz no está soportado en este entorno.'
            );
            return false;
        }

        try {
            this.recognition = new SpeechRecognition();
            this.recognition.lang = this.language;
            this.recognition.continuous = true;
            this.recognition.interimResults = true;

            this.recognition.onstart = () => {
                this.isListening = true;
                this.isStarting = false;
                this.callbacks.onListeningStart?.();
            };

            this.recognition.onresult = (event: any) => {
                let finalTranscript = '';
                let interimTranscript = '';
                for (let i = 0; i < event.results.length; ++i) {
                    const chunk = event.results[i][0].transcript;
                    if (event.results[i].isFinal) {
                        finalTranscript += chunk;
                    } else {
                        interimTranscript += chunk;
                    }
                }
                const combined = (finalTranscript + interimTranscript).trim();
                if (combined) {
                    this.callbacks.onTranscript?.(combined, Boolean(finalTranscript && !interimTranscript));
                }
            };

            this.recognition.onerror = (event: any) => {
                this.isListening = false;
                this.isStarting = false;
                this.callbacks.onListeningEnd?.();
                if (event.error !== 'no-speech' && event.error !== 'aborted') {
                    this.callbacks.onError?.(`Error de micrófono: ${event.error}`);
                }
            };

            this.recognition.onend = () => {
                this.isListening = false;
                this.isStarting = false;
                this.callbacks.onListeningEnd?.();
            };

            this.recognition.start();
            return true;
        } catch (err: any) {
            this.isListening = false;
            this.isStarting = false;
            this.callbacks.onError?.(`Error al iniciar reconocimiento: ${err.message}`);
            return false;
        }
    }

    /**
     * Detiene la captura de voz y procesa la grabación
     */
    public stopListening(): void {
        if (this.mediaRecorder && this.isListening) {
            try {
                if (this.mediaRecorder.state !== 'inactive') {
                    this.mediaRecorder.stop();
                }
            } catch { }
            this.isListening = false;
            return;
        }

        if (this.recognition && this.isListening) {
            try {
                this.recognition.stop();
            } catch { }
            this.isListening = false;
            this.callbacks.onListeningEnd?.();
        }
    }

    /**
     * Alterna entre grabar voz y procesar
     */
    public async toggleListening(): Promise < boolean > {
    if(this.isStarting || this.isTranscribing) {
    return this.isListening;
}
if (this.isListening) {
    this.stopListening();
    return false;
}
return await this.startListening();
    }

    /**
     * Limpia el texto de marcas markdown, URLs y emoticonos antes de sintetizar voz
     */
    public cleanTextForSpeech(text: string): string {
    return sanitizeSpeechShared(text, {
        codeBlockPlaceholder: ' [código omitido] ',
        ...this.speechPreferences
    });
}

    /**
     * Sintetiza y reproduce el texto mediante Voice Studio clonado (si está activo) o SpeechSynthesis local
     */
    private playAudioPayload(
        audioBase64: string,
        mimeType: string,
        rateMultiplier: number,
        sessionId: number
    ): Promise<'ended' | 'stopped' | 'error'> {
        return new Promise((resolve) => {
            if (this.speechCancelled || sessionId !== this.speechSessionId) {
                resolve('stopped');
                return;
            }

            const audio = new Audio(`data:${mimeType || 'audio/mpeg'};base64,${audioBase64}`);
            audio.volume = this.volume;
            if (rateMultiplier && rateMultiplier !== 1) {
                audio.playbackRate = Math.min(1.8, Math.max(0.6, rateMultiplier));
                if ('preservesPitch' in audio) {
                    (audio as HTMLAudioElement & { preservesPitch?: boolean }).preservesPitch = true;
                }
            }

            let settled = false;
            const settle = (outcome: 'ended' | 'stopped' | 'error') => {
                if (settled) return;
                settled = true;
                this.ttsAudioAborter = null;
                if (this.currentAudio === audio) {
                    this.currentAudio = null;
                }
                audio.onended = null;
                audio.onerror = null;
                audio.onabort = null;
                resolve(outcome);
            };

            this.ttsAudioAborter = () => {
                try {
                    audio.pause();
                    audio.currentTime = 0;
                } catch {}
                settle('stopped');
            };

            audio.onended = () => settle('ended');
            audio.onerror = () => settle('error');
            audio.onabort = () => settle('stopped');

            this.currentAudio = audio;
            audio.play().catch(() => {
                settle('error');
            });
        });
    }

    public async speak(
        rawText: string,
        overrideOptions?: {
            voiceId?: string;
            mode?: 'auto' | 'alpha-cloud' | 'voicestudio-local' | 'system';
            rate?: number;
        }
    ): Promise<void> {
        if (typeof window === 'undefined') return;

        this.stopSpeaking();
        const cleanText = this.cleanTextForSpeech(rawText);
        if (!cleanText) return;

        const sessionId = ++this.speechSessionId;
        this.speechCancelled = false;

        const effectiveMode = overrideOptions?.mode || this.ttsMode;
        const effectiveVoiceId = overrideOptions?.voiceId || this.ttsVoiceId;
        const effectiveRate = overrideOptions?.rate ?? this.rate;

        if (effectiveMode !== 'system' && (window.alphaAPI?.voiceTtsSynthesize || (this.activeUsername && window.alphaAPI?.voiceStudioTts))) {
            const chunks = groupSpeechChunksForNeural(this.splitIntoSpeechChunks(cleanText));
            const synthesizeChunk = async (chunkText: string) => {
                if (window.alphaAPI?.voiceTtsSynthesize) {
                    return window.alphaAPI.voiceTtsSynthesize({
                        text: chunkText,
                        username: this.activeUsername,
                        language: this.language,
                        voiceId: effectiveVoiceId,
                        mode: effectiveMode,
                        rate: effectiveRate
                    });
                }
                if (this.activeUsername && window.alphaAPI?.voiceStudioTts) {
                    const cloned = await window.alphaAPI.voiceStudioTts({
                        username: this.activeUsername,
                        text: chunkText,
                        language: this.language.slice(0, 2)
                    });
                    return cloned?.audioBase64
                        ? {
                              audioBase64: cloned.audioBase64,
                              mimeType: cloned.mimeType || 'audio/wav',
                              provider: 'voicestudio-local' as const,
                              voiceId: 'voicestudio',
                              latencyMs: 0,
                              fallbackUsed: false,
                              engineLabel: 'Voice Studio (Voz Clonada)',
                              preserveRateMultiplier: 1
                          }
                        : null;
                }
                return null;
            };

            let nextPromise = chunks.length > 0 ? synthesizeChunk(chunks[0]).catch(() => null) : Promise.resolve(null);
            let startedNeural = false;

            for (let i = 0; i < chunks.length; i++) {
                if (this.speechCancelled || sessionId !== this.speechSessionId) {
                    return;
                }

                const synthesized = await nextPromise;
                if (this.speechCancelled || sessionId !== this.speechSessionId) {
                    return;
                }

                if (!synthesized?.audioBase64) {
                    const remainingText = chunks.slice(i).join(' ');
                    if (!startedNeural) {
                        this.callbacks.onTtsEngineUsed?.({
                            provider: 'system',
                            voiceId: 'system',
                            engineLabel: 'Sistema Windows (Fallback)',
                            fallbackUsed: true
                        });
                    }
                    this.isSpeaking = false;
                    this.speakWithBrowserTts(remainingText, effectiveRate);
                    return;
                }

                nextPromise =
                    i + 1 < chunks.length
                        ? synthesizeChunk(chunks[i + 1]).catch(() => null)
                        : Promise.resolve(null);

                this.callbacks.onTtsEngineUsed?.({
                    provider: synthesized.provider,
                    voiceId: synthesized.voiceId,
                    engineLabel: synthesized.engineLabel,
                    fallbackUsed: synthesized.fallbackUsed
                });

                if (!startedNeural) {
                    startedNeural = true;
                    this.isSpeaking = true;
                    this.callbacks.onSpeakingStart?.();
                }

                const outcome = await this.playAudioPayload(
                    synthesized.audioBase64,
                    synthesized.mimeType || 'audio/mpeg',
                    synthesized.preserveRateMultiplier ?? 1,
                    sessionId
                );

                if (outcome === 'stopped' || this.speechCancelled || sessionId !== this.speechSessionId) {
                    return;
                }

                if (outcome === 'error') {
                    const remainingText = chunks.slice(i).join(' ');
                    this.isSpeaking = false;
                    this.speakWithBrowserTts(remainingText, effectiveRate);
                    return;
                }
            }

            if (startedNeural && !this.speechCancelled && sessionId === this.speechSessionId) {
                this.isSpeaking = false;
                this.currentAudio = null;
                this.stopBargeInMonitor();
                this.callbacks.onSpeakingEnd?.();
            }
            return;
        }

        // Fallback o modo explícito del sistema local
        this.callbacks.onTtsEngineUsed?.({
            provider: 'system',
            voiceId: 'system',
            engineLabel: 'Sistema Windows',
            fallbackUsed: false
        });
        this.speakWithBrowserTts(cleanText, effectiveRate);
    }

  private splitIntoSpeechChunks(text: string): string[] {
    return splitTextIntoSpeechChunks(text);
  }

  private clearSpeechTimers(): void {
    if (this.speechNextTimer) {
      clearTimeout(this.speechNextTimer);
      this.speechNextTimer = null;
    }
    if (this.speechKeepAliveTimer) {
      clearInterval(this.speechKeepAliveTimer);
      this.speechKeepAliveTimer = null;
    }
  }

  /**
   * Monitor de interrupción natural (Barge-In): mientras Alpha habla, solo corta si detecta voz humana real.
   */
  public async startBargeInMonitor(onBargeIn: () => void): Promise<void> {
    this.stopBargeInMonitor();
    if (typeof window === 'undefined' || !navigator.mediaDevices?.getUserMedia) return;

    const AudioCtx = (window as any).AudioContext || (window as any).webkitAudioContext;
    if (!AudioCtx) return;

    try {
      const stream = await navigator.mediaDevices.getUserMedia({
        audio: {
          echoCancellation: true,
          noiseSuppression: true,
          autoGainControl: true
        }
      });

      if (!this.isSpeaking) {
        stream.getTracks().forEach((t) => t.stop());
        return;
      }

      this.bargeInStream = stream;
      const ctx: AudioContext = new AudioCtx();
      this.bargeInContext = ctx;
      const source = ctx.createMediaStreamSource(stream);
      const analyser = ctx.createAnalyser();
      analyser.fftSize = 1024;
      source.connect(analyser);

      const buffer = new Uint8Array(analyser.fftSize);
      const pollMs = 60;
      const bargeInThreshold = 0.088;
      const requiredSpeechMs = 580;
      const startedSpeakingAt = Date.now();
      let activeMs = 0;

      this.bargeInTimer = setInterval(() => {
        if (!this.isSpeaking) {
          this.stopBargeInMonitor();
          return;
        }
        if (Date.now() - startedSpeakingAt < 900) {
          return;
        }
        analyser.getByteTimeDomainData(buffer);
        let sum = 0;
        for (let i = 0; i < buffer.length; i++) {
          const n = (buffer[i] - 128) / 128;
          sum += n * n;
        }
        const rms = Math.sqrt(sum / buffer.length);

        if (rms >= bargeInThreshold) {
          activeMs += pollMs;
          if (activeMs >= requiredSpeechMs) {
            this.stopBargeInMonitor();
            onBargeIn();
          }
        } else {
          activeMs = Math.max(0, activeMs - pollMs);
        }
      }, pollMs);
    } catch {
      this.stopBargeInMonitor();
    }
  }

  public stopBargeInMonitor(): void {
    if (this.bargeInTimer) {
      clearInterval(this.bargeInTimer);
      this.bargeInTimer = null;
    }
    if (this.bargeInContext) {
      try {
        this.bargeInContext.close();
      } catch {}
      this.bargeInContext = null;
    }
    if (this.bargeInStream) {
      this.bargeInStream.getTracks().forEach((t) => t.stop());
      this.bargeInStream = null;
    }
  }

  private speakWithBrowserTts(cleanText: string, rateOverride?: number): void {
    if (typeof window === 'undefined' || !('speechSynthesis' in window)) return;

    this.clearSpeechTimers();
    this.activeUtterances.clear();
    this.speechQueue = this.splitIntoSpeechChunks(cleanText);
    this.speechCancelled = false;
    const sessionId = ++this.speechSessionId;
    let started = false;

    let currentStarted = false;
    let currentSettled = true;
    let lastBoundaryAt = Date.now();
    let lastPauseResumeAt = Date.now();
    let silentStoppedSince: number | null = null;
    let advanceCurrent: (() => void) | null = null;

    const finishSession = () => {
      if (sessionId !== this.speechSessionId) return;
      this.clearSpeechTimers();
      this.activeUtterances.clear();
      this.isSpeaking = false;
      this.currentUtterance = null;
      this.stopBargeInMonitor();
      if (started) {
        this.callbacks.onSpeakingEnd?.();
      }
    };

    const scheduleNext = (delayMs: number) => {
      if (this.speechNextTimer) {
        clearTimeout(this.speechNextTimer);
      }
      this.speechNextTimer = setTimeout(() => {
        this.speechNextTimer = null;
        speakNext();
      }, delayMs);
    };

    // Supervisa el motor real sin imponer límites de tiempo ni caracteres:
    // solo recupera si Chromium dejó speaking=false y pending=false sin disparar onend,
    // o envía keepalive si lleva >10s sin eventos onboundary mientras sigue hablando.
    this.speechKeepAliveTimer = setInterval(() => {
      if (this.speechCancelled || sessionId !== this.speechSessionId) {
        this.clearSpeechTimers();
        return;
      }
      if (currentSettled) return;

      const synthSpeaking = window.speechSynthesis.speaking;
      const synthPending = window.speechSynthesis.pending;
      const synthPaused = window.speechSynthesis.paused;

      if (synthSpeaking || synthPending) {
        silentStoppedSince = null;
        if (synthSpeaking && !synthPaused && Date.now() - lastBoundaryAt > 10000 && Date.now() - lastPauseResumeAt > 10000) {
          lastPauseResumeAt = Date.now();
          try {
            window.speechSynthesis.pause();
            window.speechSynthesis.resume();
          } catch {}
        }
        return;
      }

      if (currentStarted && !synthSpeaking && !synthPending) {
        if (!silentStoppedSince) {
          silentStoppedSince = Date.now();
        } else if (Date.now() - silentStoppedSince >= 1500) {
          silentStoppedSince = null;
          advanceCurrent?.();
        }
      }
    }, 600);

    const speakNext = () => {
      if (this.speechCancelled || sessionId !== this.speechSessionId || this.speechQueue.length === 0) {
        finishSession();
        return;
      }

      const chunk = this.speechQueue.shift()!;
      try {
        const utterance = new SpeechSynthesisUtterance(chunk);
        utterance.lang = this.language;
        utterance.rate = Math.min(1.75, Math.max(0.65, rateOverride ?? this.rate));
        utterance.pitch = this.pitch;
        utterance.volume = this.volume;

        if (this.selectedVoice) {
          utterance.voice = this.selectedVoice;
        }

        // Retener referencia fuerte frente al GC de V8
        this.activeUtterances.add(utterance);
        currentStarted = false;
        currentSettled = false;
        silentStoppedSince = null;
        lastBoundaryAt = Date.now();

        const settleAndContinue = (delayMs: number) => {
          if (currentSettled) return;
          currentSettled = true;
          advanceCurrent = null;
          this.activeUtterances.delete(utterance);
          if (!this.speechCancelled && sessionId === this.speechSessionId) {
            scheduleNext(delayMs);
          }
        };
        advanceCurrent = () => settleAndContinue(40);

        utterance.onstart = () => {
          if (this.speechCancelled || sessionId !== this.speechSessionId) return;
          currentStarted = true;
          lastBoundaryAt = Date.now();
          if (!started) {
            started = true;
            this.isSpeaking = true;
            this.callbacks.onSpeakingStart?.();
          }
        };

        utterance.onboundary = () => {
          lastBoundaryAt = Date.now();
        };

        utterance.onend = () => {
          settleAndContinue(45);
        };

        utterance.onerror = (err: any) => {
          const errCode = String(err?.error || '');
          if (this.speechCancelled || sessionId !== this.speechSessionId) {
            currentSettled = true;
            this.activeUtterances.delete(utterance);
            return;
          }
          if (errCode === 'canceled' || errCode === 'interrupted') {
            currentSettled = true;
            this.activeUtterances.delete(utterance);
            finishSession();
            return;
          }
          console.warn('[VoiceManager] SpeechSynthesis error en oración:', errCode || err);
          if (this.speechQueue.length > 0) {
            settleAndContinue(60);
          } else {
            currentSettled = true;
            this.activeUtterances.delete(utterance);
            finishSession();
          }
        };

        this.currentUtterance = utterance;
        window.speechSynthesis.speak(utterance);
      } catch (err: any) {
        console.error('[VoiceManager] Fallo en síntesis de voz:', err);
        this.speechQueue = [];
        finishSession();
      }
    };

    // Pequeño margen tras speechSynthesis.cancel() antes de iniciar la lectura completa
    scheduleNext(50);
  }

  /**
   * Detiene inmediatamente cualquier locución en curso
   */
  public stopSpeaking(): void {
    if (typeof window === 'undefined') return;

    const wasSpeaking = this.isSpeaking;
    this.speechSessionId += 1;
    this.speechCancelled = true;
    this.speechQueue = [];
    this.clearSpeechTimers();
    this.activeUtterances.clear();
    this.stopBargeInMonitor();

    if (this.ttsAudioAborter) {
      try {
        this.ttsAudioAborter();
      } catch {}
      this.ttsAudioAborter = null;
    }

    if (this.currentAudio) {
      try {
        this.currentAudio.pause();
        this.currentAudio.currentTime = 0;
      } catch {}
      this.currentAudio = null;
    }

    if ('speechSynthesis' in window) {
      try {
        window.speechSynthesis.cancel();
      } catch {}
    }

    this.isSpeaking = false;
    this.currentUtterance = null;
    if (wasSpeaking) {
      this.callbacks.onSpeakingEnd?.();
    }
  }

    public getIsListening(): boolean {
    return this.isListening;
}

    public getIsSpeaking(): boolean {
    return this.isSpeaking;
}

    public getIsTranscribing(): boolean {
    return this.isTranscribing;
}

    public hasFailedRecording(): boolean {
    return Boolean(this.lastFailedRecording);
}

    public discardFailedRecording(): void {
    this.lastFailedRecording = null;
}

  private async executeTranscription(payload: {
    audioBase64: string;
    mimeType: string;
    language: string;
  }): Promise<boolean> {
    if (!window.alphaAPI?.voiceTranscribeAudio) {
      this.callbacks.onError?.('API de escritorio no disponible para procesar audio.');
      return false;
    }

    const result = await window.alphaAPI.voiceTranscribeAudio(payload);
    const turnAnalysis = this.lastTurnAcousticAnalysis;
    this.lastTurnAcousticAnalysis = null;
    if (result && result.transcript && result.transcript.trim()) {
      const cleanTranscript = result.transcript.trim();
      this.lastFailedRecording = null;
      if (result.provider) {
        console.log(
          `[VoiceManager] STT ${result.provider} (${result.model || 'auto'}) en ${result.latencyMs ?? 0}ms${result.fallbackUsed ? ' [respaldo]' : ''}`
        );
      }
      const voiceSignals =
        this.prosodyEnabled && turnAnalysis
          ? buildVoiceProsodySignalsFromAnalysis(turnAnalysis, cleanTranscript)
          : undefined;
      this.callbacks.onTranscript?.(cleanTranscript, true, {
        autoSend: this.handsFreeMode,
        ...(voiceSignals ? { voiceSignals } : {})
      });
      return true;
    }

    this.callbacks.onError?.('No se detectó voz clara en la grabación. Puedes reintentar sin volver a grabar.');
    return false;
  }

    /**
     * Inicia monitor pasivo de palabra clave (Wake Word) usando VAD + Whisper local.
     */
    public async startWakeWordMonitor(wakeWord: string, onWake: (commandText: string) => void): Promise<void> {
      this.stopWakeWordMonitor();
      const cleaned = (wakeWord || '').trim();
      if (!cleaned || typeof window === 'undefined' || !navigator.mediaDevices?.getUserMedia || typeof MediaRecorder === 'undefined') {
        return;
      }
      if (!window.alphaAPI?.voiceTranscribeAudio) return;

      const AudioCtx = (window as any).AudioContext || (window as any).webkitAudioContext;
      if (!AudioCtx) return;

      this.wakeWordActive = true;
      this.wakeWordPhrase = cleaned;
      this.onWakeCallback = onWake;

      try {
        const stream = await navigator.mediaDevices.getUserMedia({
          audio: {
            echoCancellation: true,
            noiseSuppression: true,
            autoGainControl: true
          }
        });

        if (!this.wakeWordActive) {
          stream.getTracks().forEach((t) => t.stop());
          return;
        }

        this.wakeWordStream = stream;
        const ctx: AudioContext = new AudioCtx();
        if (ctx.state === 'suspended') {
          await ctx.resume();
        }
        this.wakeWordContext = ctx;
        const source = ctx.createMediaStreamSource(stream);
        const analyser = ctx.createAnalyser();
        analyser.fftSize = 1024;
        source.connect(analyser);

        const buffer = new Uint8Array(new ArrayBuffer(analyser.fftSize));
        const pollMs = 60;
        const wakeRmsThreshold = 0.012;
        let consecutiveVoicedFrames = 0;

        this.wakeWordTimer = setInterval(() => {
          if (!this.wakeWordActive) return;
          if (this.wakeWordBusy || this.isListening || this.isStarting || this.isTranscribing || this.isSpeaking) {
            consecutiveVoicedFrames = 0;
            return;
          }
          if (ctx.state === 'suspended') {
            void ctx.resume().catch(() => {});
          }

          analyser.getByteTimeDomainData(buffer);
          let sum = 0;
          for (let i = 0; i < buffer.length; i++) {
            const n = (buffer[i] - 128) / 128;
            sum += n * n;
          }
          const rms = Math.sqrt(sum / buffer.length);

          if (rms >= wakeRmsThreshold) {
            consecutiveVoicedFrames += 1;
            if (consecutiveVoicedFrames >= 1) {
              consecutiveVoicedFrames = 0;
              this.captureWakePhraseBurst(stream, analyser, buffer);
            }
          } else {
            consecutiveVoicedFrames = 0;
          }
        }, pollMs);
      } catch (err) {
        console.warn('[VoiceManager] No se pudo iniciar el detector de palabra clave:', err);
        this.stopWakeWordMonitor();
      }
    }

    private captureWakePhraseBurst(stream: MediaStream, analyser: AnalyserNode, buffer: Uint8Array<ArrayBuffer>): void {
      if (this.wakeWordBusy || !this.wakeWordActive) return;
      this.wakeWordBusy = true;

      try {
        const mimeType = this.pickAudioMimeType();
        const recorder = mimeType ? new MediaRecorder(stream, { mimeType }) : new MediaRecorder(stream);
        const effectiveMime = (recorder.mimeType || mimeType || 'audio/webm').split(';')[0].trim();
        const chunks: Blob[] = [];
        const startedAt = Date.now();
        let lastVoiceAt = Date.now();

        recorder.ondataavailable = (ev) => {
          if (ev.data && ev.data.size > 0) chunks.push(ev.data);
        };

        const silenceWatcher = setInterval(() => {
          if (!this.wakeWordActive || this.isListening || this.isSpeaking) {
            clearInterval(silenceWatcher);
            if (recorder.state !== 'inactive') recorder.stop();
            return;
          }

          analyser.getByteTimeDomainData(buffer);
          let sum = 0;
          for (let i = 0; i < buffer.length; i++) {
            const n = (buffer[i] - 128) / 128;
            sum += n * n;
          }
          const rms = Math.sqrt(sum / buffer.length);
          if (rms >= 0.008) lastVoiceAt = Date.now();

          const elapsed = Date.now() - startedAt;
          if ((elapsed >= 1000 && Date.now() - lastVoiceAt >= 1050) || elapsed >= 6500) {
            clearInterval(silenceWatcher);
            if (recorder.state !== 'inactive') recorder.stop();
          }
        }, 70);

        recorder.onstop = async () => {
          clearInterval(silenceWatcher);
          try {
            if (!this.wakeWordActive || chunks.length === 0 || this.isListening || this.isSpeaking) return;
            const blob = new Blob(chunks, { type: effectiveMime });
            if (blob.size < 250) return;

            if (this.speakerVerificationEnabled && this.ownerVoiceprint) {
              const burstAnalysis = await this.analyzeRecordedBlobLocally(blob);
              if (burstAnalysis) {
                const verify = compareVoiceprints(
                  this.ownerVoiceprint,
                  burstAnalysis.voiceprint,
                  burstAnalysis.estimatedSnrDb
                );
                if (verify.confidentDecision && !verify.isMatch) {
                  console.log('[WakeWord] Ráfaga descartada por timbre distinto al propietario.');
                  return;
                }
              }
            }

            const audioBase64 = await this.blobToBase64(blob);
            const res = await window.alphaAPI?.voiceTranscribeAudio?.({
              audioBase64,
              mimeType: effectiveMime,
              language: this.language,
              isolatePrimarySpeaker: this.proximityFilterEnabled,
              preferLocalOnly: true
            });

            if (res?.transcript) {
              const match = matchWakeWord(res.transcript, this.wakeWordPhrase);
              console.log(`[WakeWord] Transcrito: "${res.transcript}" | Match (${this.wakeWordPhrase}): ${match.matched}`);
              if (match.matched) {
                this.onWakeCallback?.(match.commandText);
              }
            }
          } catch (err) {
            console.warn('[WakeWord] Error procesando ráfaga:', err);
          } finally {
            this.wakeWordBusy = false;
          }
        };

        recorder.start(200);
      } catch {
        this.wakeWordBusy = false;
      }
    }

    public stopWakeWordMonitor(): void {
      this.wakeWordActive = false;
      this.wakeWordBusy = false;
      if (this.wakeWordTimer) {
        clearInterval(this.wakeWordTimer);
        this.wakeWordTimer = null;
      }
      if (this.wakeWordContext) {
        try {
          this.wakeWordContext.close();
        } catch {}
        this.wakeWordContext = null;
      }
      if (this.wakeWordStream) {
        this.wakeWordStream.getTracks().forEach((t) => t.stop());
        this.wakeWordStream = null;
      }
    }

    /**
     * Reintenta transcribir la última grabación conservada sin pedir al usuario que hable de nuevo
     */
    public async retryLastTranscription(): Promise<boolean> {
      if (!this.lastFailedRecording || this.isTranscribing || this.isListening) {
        return false;
      }

      this.isTranscribing = true;
      this.callbacks.onTranscribing?.();
      try {
        return await this.executeTranscription(this.lastFailedRecording);
      } catch (err: any) {
        console.error('[VoiceManager] Error al reintentar transcripción:', err);
        this.callbacks.onError?.(err?.message || String(err));
        return false;
      } finally {
        this.isTranscribing = false;
        this.callbacks.onTranscribingEnd?.();
      }
    }
  }

export function splitTextIntoSpeechChunks(text: string): string[] {
  const clean = (text || '').replace(/\s+/g, ' ').trim();
  if (!clean) return [];

  // Dividir únicamente por oraciones reales (. ! ? seguidos de espacio) sin límites artificiales de caracteres
  const sentences = clean
    .split(/(?<=[.!?])\s+/)
    .map((s) => s.trim())
    .filter((s) => s.length > 0);

  return sentences.length > 0 ? sentences : [clean];
}

/**
 * Agrupa oraciones para síntesis neural por lotes manteniendo el primer bloque corto (<1s de latencia inicial)
 * y evitando microcortes entre frases breves consecutivas sin recortar jamás el texto.
 */
export function groupSpeechChunksForNeural(sentences: string[], maxGroupChars = 220): string[] {
  const cleanSentences = sentences.map((s) => s.trim()).filter((s) => s.length > 0);
  if (cleanSentences.length <= 1) return cleanSentences;

  const groups: string[] = [];
  let index = 0;

  // Primer bloque ágil para arrancar audio inmediato
  let first = cleanSentences[0];
  index = 1;
  if (first.length < 28 && index < cleanSentences.length && first.length + 1 + cleanSentences[index].length <= 150) {
    first = `${first} ${cleanSentences[index]}`;
    index += 1;
  }
  groups.push(first);

  let current = '';
  for (; index < cleanSentences.length; index++) {
    const nextSentence = cleanSentences[index];
    if (!current) {
      current = nextSentence;
    } else if (current.length + 1 + nextSentence.length <= maxGroupChars) {
      current = `${current} ${nextSentence}`;
    } else {
      groups.push(current);
      current = nextSentence;
    }
  }
  if (current) {
    groups.push(current);
  }

  return groups;
}

export function normalizeSpeechForMatch(text: string): string {
  return (text || '')
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[.,!?¡¿"':;()\[\]]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

export function matchWakeWord(transcript: string, wakeWord: string): { matched: boolean; commandText: string } {
  const normTranscript = normalizeSpeechForMatch(transcript);
  const normWake = normalizeSpeechForMatch(wakeWord);
  if (!normWake || !normTranscript) return { matched: false, commandText: '' };

  // Permitir coincidencia exacta o con variantes fonéticas comunes ("alfa"/"alpha", "oye"/"hoy"/"ye")
  const variants = new Set<string>([
    normWake,
    normWake.replace(/\balpha\b/g, 'alfa'),
    normWake.replace(/\balfa\b/g, 'alpha')
  ]);

  if (normWake === 'oye alpha' || normWake === 'oye alfa') {
    ['hoy alpha', 'hoy alfa', 'oy alpha', 'oy alfa', 'ye alpha', 'ye alfa', 'hey alpha', 'hey alfa', 'oiga alpha', 'oiga alfa'].forEach((v) =>
      variants.add(v)
    );
  }

  for (const variant of variants) {
    const idx = normTranscript.indexOf(variant);
    if (idx !== -1) {
      const afterNorm = normTranscript.slice(idx + variant.length).trim();
      return { matched: true, commandText: afterNorm };
    }
  }

  return { matched: false, commandText: '' };
}

export function matchStopWord(transcript: string, stopWord: string): boolean {
  const normTranscript = normalizeSpeechForMatch(transcript);
  const normStop = normalizeSpeechForMatch(stopWord);
  if (!normStop || !normTranscript) return false;

  const variants = new Set<string>([
    normStop,
    normStop.replace(/\balpha\b/g, 'alfa'),
    normStop.replace(/\balfa\b/g, 'alpha')
  ]);

  for (const variant of variants) {
    if (normTranscript === variant || normTranscript.startsWith(variant) || normTranscript.endsWith(variant)) {
      return true;
    }
  }

  return false;
}

export function formatKeyboardEventToAccelerator(e: {
  key: string;
  ctrlKey: boolean;
  metaKey: boolean;
  altKey: boolean;
  shiftKey: boolean;
}): string | null {
  const ignored = new Set(['Control', 'Shift', 'Alt', 'Meta', 'OS', 'CapsLock', 'Tab', 'Escape']);
  if (ignored.has(e.key)) return null;

  const parts: string[] = [];
  if (e.ctrlKey || e.metaKey) parts.push('CommandOrControl');
  if (e.altKey) parts.push('Alt');
  if (e.shiftKey) parts.push('Shift');

  let mainKey = e.key;
  if (mainKey === ' ') mainKey = 'Space';
  else if (mainKey.length === 1) mainKey = mainKey.toUpperCase();
  else if (mainKey.startsWith('Arrow')) mainKey = mainKey.replace('Arrow', '');

  // Exigir tecla de función (F1-F12) o modificador para evitar bloquear escritura normal
  const isFunctionKey = /^F([1-9]|1[0-2])$/i.test(mainKey);
  if (parts.length === 0 && !isFunctionKey) {
    return null;
  }

  parts.push(mainKey);
  return parts.join('+');
}

export const voiceManager = VoiceManager.getInstance();
