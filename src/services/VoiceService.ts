/**
 * Voice Service
 * Handles speech-to-text and text-to-speech operations using browser APIs.
 */

import type { VoiceInputMode, VoiceState } from '../types/AIAgent';

interface SpeechRecognitionLike {
  continuous: boolean;
  interimResults: boolean;
  lang: string;
  onstart: (() => void) | null;
  onend: (() => void) | null;
  onerror: ((event: { error: string }) => void) | null;
  onresult: ((event: { results: ArrayLike<ArrayLike<{ transcript: string; isFinal?: boolean }>> }) => void) | null;
  start: () => void;
  stop: () => void;
}

type WindowWithSpeech = Window & {
  SpeechRecognition?: new () => SpeechRecognitionLike;
  webkitSpeechRecognition?: new () => SpeechRecognitionLike;
};

export class VoiceService {
  private static readonly PUSH_TO_TALK_FINALIZE_DELAY_MS = 1300;
  private static readonly CONTINUOUS_FINALIZE_DELAY_MS = 2000;
  private speechRecognition: SpeechRecognitionLike | null = null;
  private audioContext: AudioContext | null = null;
  private pushToTalkFinalizeTimer: number | null = null;
  private continuousFinalizeTimer: number | null = null;
  private lastDispatchedTranscript = '';
  private state: VoiceState = {
    isListening: false,
    isProcessing: false,
    isSpeaking: false,
    lastTranscription: '',
    error: null,
    hasSpeechRecognition: false,
    micPermission: 'unknown',
    hasMicrophoneDevice: false,
    microphoneLabel: '',
  };
  private voiceMode: VoiceInputMode = 'push_to_talk';
  private wakeWord = 'hey assistant';
  private transcriptionCallback?: (text: string) => void;
  private stateChangeCallback?: (state: VoiceState) => void;
  private manualStopRequested = false;
  private noSpeechRetryCount = 0;
  private voicesReady = false;

  constructor() {}

  /**
   * Initialize voice service and request microphone permission
   */
  async initialize(): Promise<void> {
    try {
      const SpeechCtor = this.getSpeechRecognitionCtor();
      this.state.hasSpeechRecognition = Boolean(SpeechCtor);

      await this.probeMicrophoneDiagnostics();

      if (SpeechCtor) {
        this.speechRecognition = new SpeechCtor();
        this.speechRecognition.continuous = true;
        this.speechRecognition.interimResults = true;
        this.speechRecognition.lang = navigator.language || 'en-US';

        this.speechRecognition.onstart = () => {
          this.manualStopRequested = false;
          this.state.isListening = true;
          this.state.error = null;
          this.emitStateChange();
        };

        this.speechRecognition.onend = () => {
          this.state.isListening = false;
          this.manualStopRequested = false;
          this.emitStateChange();
        };

        this.speechRecognition.onerror = (event) => {
          // Browsers commonly emit `no-speech` when users tap stop quickly
          // or pause too long. Treat it as a recoverable UX hint.
          if (event.error === 'no-speech') {
            if (this.manualStopRequested) {
              this.state.error = null;
            } else {
              if (this.noSpeechRetryCount < 1) {
                this.noSpeechRetryCount += 1;
                this.state.error = 'Did not catch that clearly. Still listening...';
                this.state.isListening = false;
                this.emitStateChange();
                window.setTimeout(() => {
                  if (this.speechRecognition && !this.state.isListening) {
                    try {
                      this.speechRecognition.start();
                    } catch {
                      // Ignore immediate restart race conditions.
                    }
                  }
                }, 180);
                return;
              }

              this.state.error = 'No speech detected. Please speak naturally after the beep, then pause briefly.';
            }
            this.state.isListening = false;
            this.emitStateChange();
            return;
          }

          this.state.error = `Speech recognition error: ${event.error}`;
          this.state.isListening = false;
          this.emitStateChange();
        };

        this.speechRecognition.onresult = (event) => {
          const resultsArray = Array.from(event.results);
          const finalChunk = resultsArray.find((result) => result[0]?.isFinal === true)?.[0]?.transcript || '';
          const latestChunk = resultsArray.at(-1)?.[0]?.transcript || '';
          const transcript = (finalChunk || latestChunk).trim();

          if (!transcript) {
            return;
          }

          if (this.voiceMode === 'wake_word') {
            const lower = transcript.toLowerCase();
            if (!lower.includes(this.wakeWord)) {
              return;
            }
          }

          this.state.lastTranscription = transcript;
          this.state.error = null;
          this.emitStateChange();

          if (this.voiceMode === 'push_to_talk') {
            // Wait for a brief pause before finalizing so users can finish naturally.
            this.schedulePushToTalkFinalize();
            return;
          }

          // In continuous / wake_word mode, debounce so users can finish speaking.
          this.scheduleContinuousFinalize();
        };
      }

      this.primeVoices();

      this.state.error = null;
      this.emitStateChange();
    } catch (error) {
      const errorMsg = error instanceof Error ? error.message : 'Unknown error';
      this.state.error = `Failed to initialize voice: ${errorMsg}`;
      this.emitStateChange();
      throw error;
    }
  }

  /**
   * Start listening for voice input
   */
  async startListening(): Promise<void> {
    if (this.state.isListening) {
      return;
    }

    if (!this.speechRecognition) {
      throw new Error('Speech recognition is not supported on this platform. Use text mode.');
    }

    this.speechRecognition.continuous = this.voiceMode !== 'text_input';
    this.noSpeechRetryCount = 0;
    this.state.lastTranscription = '';
    this.state.isProcessing = false;
    this.state.error = null;
    this.lastDispatchedTranscript = '';
    this.clearPushToTalkFinalizeTimer();
    this.clearContinuousFinalizeTimer();
    this.emitStateChange();
    this.speechRecognition.start();
  }

  /**
   * Stop listening and process audio
   */
  async stopListening(): Promise<string> {
    if (!this.speechRecognition || !this.state.isListening) {
      return '';
    }

    this.manualStopRequested = true;
    this.clearPushToTalkFinalizeTimer();
    this.speechRecognition.stop();
    this.state.isListening = false;
    this.emitStateChange();
    return this.state.lastTranscription;
  }

  /**
   * Play a short UI beep to indicate assistant state transitions.
   */
  async playBeep(kind: 'ready' | 'complete' = 'ready'): Promise<void> {
    const context = this.getOrCreateAudioContext();
    if (!context) {
      return;
    }

    try {
      if (context.state === 'suspended') {
        await context.resume();
      }

      const now = context.currentTime;
      const tones = kind === 'ready'
        ? [
            { frequency: 720, duration: 0.09, offset: 0, type: 'sine' as OscillatorType },
            { frequency: 980, duration: 0.13, offset: 0.12, type: 'sine' as OscillatorType },
          ]
        : [
            { frequency: 980, duration: 0.11, offset: 0, type: 'triangle' as OscillatorType },
            { frequency: 640, duration: 0.16, offset: 0.14, type: 'triangle' as OscillatorType },
          ];

      tones.forEach((tone) => {
        const toneStart = now + tone.offset;
        const toneEnd = toneStart + tone.duration;
        const oscillator = context.createOscillator();
        const gainNode = context.createGain();

        oscillator.type = tone.type;
        oscillator.frequency.setValueAtTime(tone.frequency, toneStart);

        gainNode.gain.setValueAtTime(0.0001, toneStart);
        gainNode.gain.exponentialRampToValueAtTime(0.12, toneStart + 0.015);
        gainNode.gain.exponentialRampToValueAtTime(0.0001, toneEnd);

        oscillator.connect(gainNode);
        gainNode.connect(context.destination);
        oscillator.start(toneStart);
        oscillator.stop(toneEnd);

        oscillator.onended = () => {
          oscillator.disconnect();
          gainNode.disconnect();
        };
      });

      const totalDuration = tones.reduce((max, tone) => Math.max(max, tone.offset + tone.duration), 0);
      await new Promise<void>((resolve) => {
        window.setTimeout(resolve, Math.ceil((totalDuration + 0.02) * 1000));
      });
    } catch {
      // Keep beeps as best-effort UX feedback and never block voice flow.
    }
  }

  /**
   * Set voice input mode
   */
  setVoiceMode(mode: VoiceInputMode): void {
    this.voiceMode = mode;
  }

  /**
   * Set wake word for voice activation
   */
  setWakeWord(word: string): void {
    this.wakeWord = word.toLowerCase();
  }

  /**
   * Play audio response
   */
  async playAudio(audioBuffer: ArrayBuffer): Promise<void> {
    if (!window.AudioContext) {
      throw new Error('Audio playback is not supported on this platform');
    }

    this.state.isSpeaking = true;

    try {
      const audioContext = new AudioContext();
      const audioData = await audioContext.decodeAudioData(audioBuffer.slice(0));
      const source = audioContext.createBufferSource();
      source.buffer = audioData;
      source.connect(audioContext.destination);
      source.start();

      // Wait for audio to finish
      await new Promise<void>((resolve) => {
        source.onended = () => {
          this.state.isSpeaking = false;
          void audioContext.close();
          resolve();
        };
      });
    } catch (error) {
      this.state.isSpeaking = false;
      const errorMsg = error instanceof Error ? error.message : 'Unknown error';
      throw new Error(`Failed to play audio: ${errorMsg}`);
    }
  }

  /**
   * Set callback for transcription events
   */
  onTranscription(callback: (text: string) => void): void {
    this.transcriptionCallback = callback;
  }

  /**
   * Subscribe to voice state updates.
   */
  onStateChange(callback: (state: VoiceState) => void): void {
    this.stateChangeCallback = callback;
    this.emitStateChange();
  }

  /**
   * Speak text using text-to-speech
   */
  async speak(text: string): Promise<void> {
    try {
      if (!('speechSynthesis' in window)) {
        throw new Error('Speech synthesis is not supported on this platform');
      }

      this.state.isSpeaking = true;
      await this.speakWithBrowserTTS(text);
    } catch (error) {
      const errorMsg = error instanceof Error ? error.message : 'Unknown error';
      this.state.error = `Failed to speak: ${errorMsg}`;
      this.state.isSpeaking = false;
      this.emitStateChange();
      throw error;
    }
  }

  /**
   * Get current voice state
   */
  getState(): VoiceState {
    return { ...this.state };
  }

  /**
   * Stop all audio operations
   */
  stop(): void {
    if (this.speechRecognition && this.state.isListening) {
      this.manualStopRequested = true;
      this.speechRecognition.stop();
      this.state.isListening = false;
    }
    if ('speechSynthesis' in window) {
      window.speechSynthesis.cancel();
    }
    this.clearPushToTalkFinalizeTimer();
    this.clearContinuousFinalizeTimer();
    this.state.isSpeaking = false;
    this.emitStateChange();
  }

  /**
   * Clean up resources
   */
  dispose(): void {
    this.stop();
    this.speechRecognition = null;
    this.state.isListening = false;
    if (this.audioContext) {
      void this.audioContext.close();
      this.audioContext = null;
    }
  }

  private getSpeechRecognitionCtor(): (new () => SpeechRecognitionLike) | undefined {
    const w = window as WindowWithSpeech;
    return w.SpeechRecognition || w.webkitSpeechRecognition;
  }

  private async speakWithBrowserTTS(text: string): Promise<void> {
    if (!this.voicesReady) {
      this.primeVoices();
    }

    return new Promise((resolve, reject) => {
      const utterance = new SpeechSynthesisUtterance(text);
      utterance.lang = navigator.language || 'en-US';
      utterance.rate = 1;
      utterance.pitch = 1;
      utterance.onend = () => {
        this.state.isSpeaking = false;
        resolve();
      };
      utterance.onerror = (event) => {
        this.state.isSpeaking = false;
        reject(new Error(`Speech synthesis error: ${event.error}`));
      };
      window.speechSynthesis.speak(utterance);
    });
  }

  private primeVoices(): void {
    if (!('speechSynthesis' in window)) {
      return;
    }

    const maybeVoices = window.speechSynthesis.getVoices();
    this.voicesReady = maybeVoices.length > 0;
    if (!this.voicesReady) {
      window.speechSynthesis.onvoiceschanged = () => {
        this.voicesReady = window.speechSynthesis.getVoices().length > 0;
      };
    }
  }

  private emitStateChange(): void {
    if (this.stateChangeCallback) {
      this.stateChangeCallback(this.getState());
    }
  }

  private schedulePushToTalkFinalize(): void {
    this.clearPushToTalkFinalizeTimer();

    this.pushToTalkFinalizeTimer = window.setTimeout(() => {
      this.pushToTalkFinalizeTimer = null;

      const transcript = this.state.lastTranscription.trim();
      if (!transcript) {
        return;
      }

      this.transcriptionCallback?.(transcript);

      if (this.speechRecognition && this.state.isListening) {
        this.manualStopRequested = true;
        this.speechRecognition.stop();
      }
    }, VoiceService.PUSH_TO_TALK_FINALIZE_DELAY_MS);
  }

  private clearPushToTalkFinalizeTimer(): void {
    if (this.pushToTalkFinalizeTimer !== null) {
      window.clearTimeout(this.pushToTalkFinalizeTimer);
      this.pushToTalkFinalizeTimer = null;
    }
  }

  private scheduleContinuousFinalize(): void {
    this.clearContinuousFinalizeTimer();

    this.continuousFinalizeTimer = window.setTimeout(() => {
      this.continuousFinalizeTimer = null;

      const transcript = this.state.lastTranscription.trim();
      if (!transcript || transcript === this.lastDispatchedTranscript) {
        return;
      }

      this.lastDispatchedTranscript = transcript;
      this.transcriptionCallback?.(transcript);
    }, VoiceService.CONTINUOUS_FINALIZE_DELAY_MS);
  }

  private clearContinuousFinalizeTimer(): void {
    if (this.continuousFinalizeTimer !== null) {
      window.clearTimeout(this.continuousFinalizeTimer);
      this.continuousFinalizeTimer = null;
    }
  }

  private async probeMicrophoneDiagnostics(): Promise<void> {
    const hasMediaDevices = typeof navigator !== 'undefined' && !!navigator.mediaDevices;

    if (!hasMediaDevices || !navigator.mediaDevices.getUserMedia) {
      this.state.micPermission = 'unknown';
      this.state.hasMicrophoneDevice = false;
      this.state.microphoneLabel = '';
      return;
    }

    // Best effort: query permission status if the browser exposes it.
    try {
      const permissions = (navigator as any).permissions;
      if (permissions?.query) {
        const status = await permissions.query({ name: 'microphone' as PermissionName });
        const state = status?.state;
        if (state === 'granted' || state === 'denied' || state === 'prompt') {
          this.state.micPermission = state;
        }
      }
    } catch {
      this.state.micPermission = this.state.micPermission || 'unknown';
    }

    // Warm-up getUserMedia once so browsers unlock device labels and runtime access.
    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      stream.getTracks().forEach((track) => track.stop());
      this.state.micPermission = 'granted';
    } catch (error) {
      const errName = (error as any)?.name;
      if (errName === 'NotAllowedError' || errName === 'SecurityError') {
        this.state.micPermission = 'denied';
      } else if (errName === 'NotFoundError' || errName === 'DevicesNotFoundError') {
        this.state.hasMicrophoneDevice = false;
      } else if (!this.state.micPermission) {
        this.state.micPermission = 'unknown';
      }
    }

    // Enumerate microphones to show explicit diagnostics in UI.
    try {
      const devices = await navigator.mediaDevices.enumerateDevices();
      const audioInputs = devices.filter((device) => device.kind === 'audioinput');
      this.state.hasMicrophoneDevice = audioInputs.length > 0;
      this.state.microphoneLabel = audioInputs[0]?.label || '';
    } catch {
      if (typeof this.state.hasMicrophoneDevice !== 'boolean') {
        this.state.hasMicrophoneDevice = false;
      }
      this.state.microphoneLabel = this.state.microphoneLabel || '';
    }
  }

  private getOrCreateAudioContext(): AudioContext | null {
    const Ctor = window.AudioContext || (window as any).webkitAudioContext;
    if (!Ctor) {
      return null;
    }

    if (!this.audioContext) {
      this.audioContext = new Ctor();
    }

    return this.audioContext;
  }
}
