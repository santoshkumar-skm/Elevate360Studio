/**
 * VR/XR AI Agent Integration
 * Provides AI agent voice commands and interaction in 3D scenes
 */

import { VoiceService } from '../services/VoiceService';
import { AIAgentService } from '../services/AIAgentService';
import { AITaskExecutor } from '../tools/AITaskExecutor';
import type { ApplicationContext, VoiceInputMode } from '../types/AIAgent';

export interface VRXRIntegrationConfig {
  sceneManager: any;
  assetBrowser?: any;
  enableVoiceCommands: boolean;
  voiceMode: VoiceInputMode;
  wakeWord?: string;
  autoRespond: boolean;
}

export class VRXRIntegration {
  private voiceService: VoiceService | null = null;
  private taskExecutor: AITaskExecutor;
  private config: VRXRIntegrationConfig;
  private aiAgent: AIAgentService;
  private isEnabled = false;

  constructor(
    aiAgent: AIAgentService,
    config: VRXRIntegrationConfig
  ) {
    this.aiAgent = aiAgent;
    this.config = config;
    this.taskExecutor = new AITaskExecutor(
      config.sceneManager,
      config.assetBrowser
    );
  }

  /**
   * Initialize VR/XR integration
   */
  async initialize(): Promise<void> {
    if (!this.config.enableVoiceCommands) {
      return;
    }

    try {
      this.voiceService = new VoiceService();
      await this.voiceService.initialize();
      this.voiceService.setVoiceMode(this.config.voiceMode);

      if (this.config.wakeWord) {
        this.voiceService.setWakeWord(this.config.wakeWord);
      }

      this.setupVoiceCallbacks();
      this.isEnabled = true;
    } catch (error) {
      console.error('Failed to initialize VR/XR AI integration:', error);
      this.isEnabled = false;
    }
  }

  /**
   * Set up voice input callbacks
   */
  private setupVoiceCallbacks(): void {
    if (!this.voiceService) return;

    this.voiceService.onTranscription(async (transcription) => {
      try {
        await this.handleVoiceCommand(transcription);
      } catch (error) {
        console.error('Failed to handle voice command:', error);
      }
    });
  }

  /**
   * Handle voice command from user
   */
  private async handleVoiceCommand(command: string): Promise<void> {
    try {
      // Get AI response
      const response = await this.aiAgent.sendMessage(command);

      // Execute task if detected
      if (response.task && this.taskExecutor) {
        const taskResult = await this.taskExecutor.executeTask(response.task);

        if (taskResult.success && this.voiceService) {
          // Provide voice feedback
          if (this.config.autoRespond) {
            const feedbackText = taskResult.message || 'Task completed successfully';
            await this.voiceService.speak(feedbackText);
          }
        }
      } else if (this.config.autoRespond && this.voiceService) {
        // Provide voice response for non-task queries
        await this.voiceService.speak(response.text);
      }
    } catch (error) {
      console.error('Error handling voice command:', error);
    }
  }

  /**
   * Enable voice input
   */
  async enableVoice(): Promise<void> {
    if (!this.voiceService) {
      await this.initialize();
    }

    try {
      await this.voiceService?.startListening();
    } catch (error) {
      console.error('Failed to enable voice:', error);
    }
  }

  /**
   * Disable voice input
   */
  async disableVoice(): Promise<void> {
    try {
      await this.voiceService?.stopListening();
    } catch (error) {
      console.error('Failed to disable voice:', error);
    }
  }

  /**
   * Toggle voice input
   */
  async toggleVoice(): Promise<boolean> {
    if (!this.voiceService) {
      await this.initialize();
    }

    const state = this.voiceService?.getState();
    if (state?.isListening) {
      await this.disableVoice();
      return false;
    } else {
      await this.enableVoice();
      return true;
    }
  }

  /**
   * Update application context
   */
  updateContext(context: Partial<ApplicationContext>): void {
    this.aiAgent.setApplicationContext(context);
    this.taskExecutor.setContext(context);
  }

  /**
   * Set voice mode
   */
  setVoiceMode(mode: VoiceInputMode): void {
    this.config.voiceMode = mode;
    this.voiceService?.setVoiceMode(mode);
  }

  /**
   * Set wake word
   */
  setWakeWord(word: string): void {
    this.config.wakeWord = word;
    this.voiceService?.setWakeWord(word);
  }

  /**
   * Get voice state
   */
  getVoiceState() {
    return this.voiceService?.getState();
  }

  /**
   * Clean up resources
   */
  dispose(): void {
    this.voiceService?.dispose();
    this.voiceService = null;
    this.isEnabled = false;
  }

  /**
   * Check if enabled
   */
  isVoiceEnabled(): boolean {
    return this.isEnabled;
  }
}

/**
 * Setup VR voice controls in scene
 * This function integrates voice commands with your scene manager
 */
export function setupVRVoiceControls(
  scene: any,
  vrXRIntegration: VRXRIntegration
): void {
  if (!scene) return;

  // Listen for VR input events (like grip button)
  const onVRInteraction = async () => {
    try {
      await vrXRIntegration.toggleVoice();
    } catch (error) {
      console.error('VR voice toggle failed:', error);
    }
  };

  // Attach to VR controller events if available
  if (scene.activeCamera?.isInVRMode) {
    // Handle VR controller input
    const vrHelper = (scene as any).activeCamera?.attachControl?.();
    if (vrHelper) {
      // Bind voice toggle to grip button or similar
      console.log('VR voice controls attached');
    }
  }

  // Regular input fallback
  if (typeof window !== 'undefined') {
    window.addEventListener('keydown', (event: KeyboardEvent) => {
      // F key for voice (example)
      if (event.key === 'f' || event.key === 'F') {
        onVRInteraction();
      }
    });
  }
}
