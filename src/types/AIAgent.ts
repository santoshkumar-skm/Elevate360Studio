/**
 * AI Agent Types
 * Defines all TypeScript types for the voice-enabled AI agent system
 */

export type AITaskType =
  | 'scene_navigation'
  | 'asset_selection'
  | 'workspace_config'
  | '3d_creation'
  | 'documentation_search'
  | 'general_assistance'
  | 'gui_tool_placement'
  | 'object_manipulation'
  | 'scene_editing'
  | 'media_control'
  | 'ui_control';

export type VoiceInputMode = 'wake_word' | 'push_to_talk' | 'continuous' | 'text_input';

export type AIContextType = 'vr' | 'ui_panel' | 'both';

export interface AIMessage {
  id: string;
  role: 'user' | 'assistant' | 'system';
  content: string;
  timestamp: number;
  voice?: boolean;
}

export interface AIAgentConfig {
  provider: 'rule-based' | 'ollama' | 'cloud';
  model: string;
  endpoint?: string;
  temperature: number;
  maxTokens: number;
  systemPrompt: string;
  enableVoice: boolean;
  voiceMode: VoiceInputMode;
  context: AIContextType;
}

export interface VoiceState {
  isListening: boolean;
  isProcessing: boolean;
  isSpeaking: boolean;
  lastTranscription: string;
  error: string | null;
  hasSpeechRecognition?: boolean;
  micPermission?: 'granted' | 'denied' | 'prompt' | 'unknown';
  hasMicrophoneDevice?: boolean;
  microphoneLabel?: string;
}

export interface AITask {
  type: AITaskType;
  description: string;
  parameters: Record<string, any>;
  confidence: number;
  executed: boolean;
  result?: any;
}

export interface AIResponse {
  text: string;
  task?: AITask;
  shouldSpeak: boolean;
  requiresUserAction: boolean;
  visualFeedback?: string;
}

export interface SceneContext {
  currentSceneName?: string;
  selectedAssets?: string[];
  workspaceConfig?: Record<string, any>;
  activeTools?: string[];
  /** Live snapshot of editable objects in the active scene (id, type, name, key props). */
  sceneObjects?: Array<{
    id: string;
    type: string;
    name: string;
    /** Truncated summary of distinguishing properties (e.g. text content, color). */
    summary?: string;
  }>;
  /** All scenes in the current workspace (id + name + index). */
  availableScenes?: Array<{ id: string; name: string; index: number }>;
  /** Current workspace name. */
  workspaceName?: string;
  /** Currently selected object id (for "it" / "this" resolution). */
  selectedObjectId?: string;
}

export interface VRContext {
  cameraPosition?: { x: number; y: number; z: number };
  gazeTarget?: { x: number; y: number; z: number };
  handControllers?: { left: boolean; right: boolean };
}

export interface ApplicationContext extends SceneContext, VRContext {
  userRole?: 'admin' | 'user' | 'viewer';
  sessionId?: string;
}
