/**
 * AI Assistant Panel Component
 * Provides UI for interacting with the voice-enabled AI agent
 */

import React, { useState, useEffect, useRef } from 'react';
import type { AIMessage, VoiceState, ApplicationContext, VoiceInputMode, AITask } from '../types/AIAgent';
import { AIAgentService, type AgentStep } from '../services/AIAgentService';
import { VoiceService } from '../services/VoiceService';
import { AITaskExecutor } from '../tools/AITaskExecutor';
import './AIAssistantPanel.css';

type ChatMode = 'ask' | 'agent';

interface AIAssistantPanelProps {
  aiAgent: AIAgentService;
  sceneManager?: any;
  assetBrowser?: any;
  context?: Partial<ApplicationContext>;
  onTaskExecute?: (task: any) => void;
  position?: 'top-right' | 'top-left' | 'bottom-right' | 'bottom-left';
  autoSpeak?: boolean;
}

export const AIAssistantPanel: React.FC<AIAssistantPanelProps> = ({
  aiAgent,
  sceneManager,
  assetBrowser,
  context,
  onTaskExecute,
  position = 'top-right',
  autoSpeak = false,
}) => {
  const [messages, setMessages] = useState<AIMessage[]>([]);
  const [inputText, setInputText] = useState('');
  const [voiceState, setVoiceState] = useState<VoiceState>({
    isListening: false,
    isProcessing: false,
    isSpeaking: false,
    lastTranscription: '',
    error: null,
  });
  const [voiceMode, setVoiceMode] = useState<VoiceInputMode>('push_to_talk');
  const [aiProvider, setAiProvider] = useState<'rule-based' | 'ollama' | 'cloud'>(aiAgent.getConfig().provider);
  const [llmStatus, setLlmStatus] = useState<'unknown' | 'connected' | 'disconnected'>('unknown');
  const [isOpen, setIsOpen] = useState(false);
  const [chatMode, setChatMode] = useState<ChatMode>('ask');
  const [agentSteps, setAgentSteps] = useState<Record<string, AgentStep[]>>({});
  const [isAgentRunning, setIsAgentRunning] = useState(false);
  const agentControllerRef = useRef<AbortController | null>(null);
  const voiceServiceRef = useRef<VoiceService | null>(null);
  const taskExecutorRef = useRef<AITaskExecutor | null>(null);
  const messagesEndRef = useRef<HTMLDivElement>(null);
  const lastHandledVoiceRef = useRef<{ text: string; timestamp: number }>({ text: '', timestamp: 0 });
  const voiceStatusClassName = voiceState.isListening
    ? 'listening'
    : voiceState.isProcessing
      ? 'processing'
      : 'idle';
  const micPermissionText = voiceState.micPermission || 'unknown';
  const micSupportText = voiceState.hasSpeechRecognition ? 'available' : 'not available';
  const micDeviceText = voiceState.hasMicrophoneDevice
    ? (voiceState.microphoneLabel || 'Detected')
    : 'Not detected';
  const voiceDiagnosticsSummary = `Recognition: ${micSupportText}. Permission: ${micPermissionText}. Mic device: ${micDeviceText}.`;

  const shouldHandleVoiceTranscript = (text: string): boolean => {
    const normalized = text.trim().toLowerCase();
    if (!normalized) {
      return false;
    }

    const now = Date.now();
    const duplicateWindowMs = 2500;
    if (
      lastHandledVoiceRef.current.text === normalized
      && (now - lastHandledVoiceRef.current.timestamp) < duplicateWindowMs
    ) {
      return false;
    }

    lastHandledVoiceRef.current = { text: normalized, timestamp: now };
    return true;
  };

  const handleVoiceTranscript = (text: string): void => {
    if (!shouldHandleVoiceTranscript(text)) {
      return;
    }

    setInputText(text);
    setVoiceState(prev => ({
      ...prev,
      isListening: false,
      isProcessing: true,
      lastTranscription: text,
      error: null,
    }));
    void handleSendMessage(text, 'voice');
  };

  // Initialize services
  useEffect(() => {
    const initializeServices = async () => {
      try {
        const voiceService = new VoiceService();
        await voiceService.initialize();
        voiceServiceRef.current = voiceService;

        voiceService.onTranscription((text) => {
          handleVoiceTranscript(text);
        });

        voiceService.onStateChange((nextState) => {
          setVoiceState(nextState);
        });

        taskExecutorRef.current = new AITaskExecutor(sceneManager, assetBrowser);
        if (sceneManager) {
          aiAgent.setSceneManager(sceneManager);
        }
      } catch (error) {
        console.error('Failed to initialize services:', error);
        setVoiceState(prev => ({
          ...prev,
          error: 'Failed to initialize voice service',
        }));
      }
    };

    initializeServices();

    return () => {
      voiceServiceRef.current?.dispose();
    };
  }, [aiAgent]);

  // Scroll to latest message
  useEffect(() => {
    messagesEndRef.current?.scrollIntoView({ behavior: 'smooth' });
  }, [messages]);

  // Update AI context
  useEffect(() => {
    if (context) {
      aiAgent.setApplicationContext(context);
      taskExecutorRef.current?.setContext(context);
    }
  }, [context, aiAgent]);

  /**
   * Handle sending a message
   */
  const handleSendMessage = async (text?: string, source: 'text' | 'voice' = 'text') => {
    const messageText = text || inputText.trim();
    if (!messageText) return;

    // Add user message
    const userMessage: AIMessage = {
      id: `msg_${Date.now()}`,
      role: 'user',
      content: messageText,
      timestamp: Date.now(),
      voice: false,
    };
    setMessages(prev => [...prev, userMessage]);
    setInputText('');
    setVoiceState(prev => ({ ...prev, isProcessing: true, error: null }));

    // Agent mode: multi-step tool-calling loop
    if (chatMode === 'agent') {
      await handleAgentRun(messageText, source);
      return;
    }

    try {
      // Get AI response
      const response = await aiAgent.sendMessage(messageText, context);

      // Add assistant message
      const assistantMessage: AIMessage = {
        id: `msg_${Date.now() + 1}`,
        role: 'assistant',
        content: response.text,
        timestamp: Date.now(),
        voice: false,
      };
      setMessages(prev => [...prev, assistantMessage]);

      // Execute task if detected
      if (response.task && taskExecutorRef.current) {
        try {
          const tasksToExecute: AITask[] = [response.task];
          const subTasks = Array.isArray(response.task.parameters?.subTasks)
            ? (response.task.parameters.subTasks as AITask[])
            : [];
          tasksToExecute.push(...subTasks);

          const successfulMessages: string[] = [];
          const failedMessages: string[] = [];

          for (const task of tasksToExecute) {
            const taskResult = await taskExecutorRef.current.executeTask(task, context);
            onTaskExecute?.({ task, result: taskResult });

            if (taskResult?.success) {
              successfulMessages.push(taskResult.message || `${task.type} completed`);
            } else if (taskResult?.error) {
              failedMessages.push(`${task.type}: ${taskResult.error}`);
            }
          }

          if (successfulMessages.length > 0) {
            const feedbackMsg: AIMessage = {
              id: `msg_${Date.now() + 2}`,
              role: 'assistant',
              content: `✓ ${successfulMessages.join(' ')}`,
              timestamp: Date.now(),
              voice: false,
            };
            setMessages(prev => [...prev, feedbackMsg]);
          }

          if (failedMessages.length > 0) {
            const failureMsg: AIMessage = {
              id: `msg_${Date.now() + 3}`,
              role: 'assistant',
              content: `Some actions need attention: ${failedMessages.join(' | ')}`,
              timestamp: Date.now(),
              voice: false,
            };
            setMessages(prev => [...prev, failureMsg]);
          }
        } catch (error) {
          console.error('Task execution failed:', error);
        }
      }

      if (source === 'voice' && voiceServiceRef.current) {
        await voiceServiceRef.current.playBeep('complete');
      }

      // Speak response if enabled
      if (autoSpeak && response.shouldSpeak && voiceServiceRef.current) {
        try {
          await voiceServiceRef.current.speak(response.text);
        } catch (error) {
          console.error('Speech generation failed:', error);
        }
      }
    } catch (error) {
      const errorMsg = error instanceof Error ? error.message : 'Unknown error';
      const errorMessage: AIMessage = {
        id: `msg_${Date.now() + 1}`,
        role: 'assistant',
        content: `Error: ${errorMsg}`,
        timestamp: Date.now(),
        voice: false,
      };
      setMessages(prev => [...prev, errorMessage]);
    } finally {
      setVoiceState(prev => ({ ...prev, isProcessing: false }));
    }
  };

  /**
   * Run the agent loop and stream steps into the message log.
   */
  const handleAgentRun = async (messageText: string, source: 'text' | 'voice') => {
    if (aiProvider !== 'ollama' && aiProvider !== 'cloud') {
      const errMsg: AIMessage = {
        id: `msg_${Date.now()}_err`,
        role: 'assistant',
        content: 'Agent mode requires Ollama or Cloud provider. Switch provider above.',
        timestamp: Date.now(),
      };
      setMessages(prev => [...prev, errMsg]);
      setVoiceState(prev => ({ ...prev, isProcessing: false }));
      return;
    }
    if (!taskExecutorRef.current) {
      setVoiceState(prev => ({ ...prev, isProcessing: false, error: 'Executor not ready' }));
      return;
    }

    agentControllerRef.current?.abort();
    const controller = new AbortController();
    agentControllerRef.current = controller;

    const runId = `run_${Date.now()}`;
    setAgentSteps(prev => ({ ...prev, [runId]: [] }));
    setIsAgentRunning(true);

    try {
      const result = await aiAgent.runAgent(messageText, {
        executor: taskExecutorRef.current,
        signal: controller.signal,
        context,
        onStep: (step) => {
          setAgentSteps(prev => ({
            ...prev,
            [runId]: [...(prev[runId] ?? []), step],
          }));
          if (step.kind === 'tool_result') {
            onTaskExecute?.({ task: { type: 'general_assistance', description: step.name, parameters: {}, confidence: 100, executed: true }, result: step.result });
          }
        },
      });

      const assistantMsg: AIMessage = {
        id: `msg_${Date.now()}_final`,
        role: 'assistant',
        content: result.finalText || (result.stoppedReason === 'aborted' ? 'Stopped.' : 'Done.'),
        timestamp: Date.now(),
      };
      setMessages(prev => [...prev, assistantMsg]);

      if (source === 'voice' && voiceServiceRef.current) {
        await voiceServiceRef.current.playBeep('complete');
      }
      if (autoSpeak && result.finalText && voiceServiceRef.current) {
        try { await voiceServiceRef.current.speak(result.finalText); } catch { /* ignore */ }
      }
    } catch (error) {
      const errorMsg = error instanceof Error ? error.message : 'Unknown error';
      setMessages(prev => [...prev, {
        id: `msg_${Date.now()}_err`,
        role: 'assistant',
        content: `Agent error: ${errorMsg}`,
        timestamp: Date.now(),
      }]);
    } finally {
      setIsAgentRunning(false);
      setVoiceState(prev => ({ ...prev, isProcessing: false }));
      if (agentControllerRef.current === controller) {
        agentControllerRef.current = null;
      }
    }
  };

  const handleStopAgent = () => {
    agentControllerRef.current?.abort();
  };

  /**
   * Handle voice input button
   */
  const handleVoiceInput = async () => {
    if (!voiceServiceRef.current) {
      setVoiceState(prev => ({
        ...prev,
        error: 'Voice service not initialized',
      }));
      return;
    }

    try {
      if (voiceMode === 'text_input') {
        setVoiceState(prev => ({
          ...prev,
          error: 'Text-only mode selected. Switch mode to use microphone.',
        }));
        return;
      }

      if (voiceState.isListening) {
        const finalTranscript = await voiceServiceRef.current.stopListening();
        setVoiceState(prev => ({ ...prev, isListening: false }));
        if (finalTranscript) {
          handleVoiceTranscript(finalTranscript);
        }
      } else {
        await voiceServiceRef.current.startListening();
        await voiceServiceRef.current.playBeep('ready');
        setVoiceState(prev => ({ ...prev, isListening: true, isProcessing: false, error: null }));
      }
    } catch (error) {
      const errorMsg = error instanceof Error ? error.message : 'Unknown error';
      setVoiceState(prev => ({
        ...prev,
        error: errorMsg,
        isListening: false,
      }));
    }
  };

  /**
   * Handle voice mode change
   */
  const handleVoiceModeChange = (mode: VoiceInputMode) => {
    setVoiceMode(mode);
    voiceServiceRef.current?.setVoiceMode(mode);
  };

  /**
   * Handle AI provider change
   */
  const handleProviderChange = async (provider: 'rule-based' | 'ollama' | 'cloud') => {
    setAiProvider(provider);
    aiAgent.setProvider(provider);

    if (provider === 'ollama' || provider === 'cloud') {
      setLlmStatus('unknown');
      const available = await aiAgent.isLLMAvailable();
      setLlmStatus(available ? 'connected' : 'disconnected');
    } else {
      setLlmStatus('unknown');
    }
  };

  return (
    <div className={`ai-assistant-panel ${position}`}>
      {/* Floating Button */}
      <button
        className={`ai-assistant-toggle ${isOpen ? 'open' : ''}`}
        onClick={() => setIsOpen(!isOpen)}
        title="Toggle AI Assistant"
      >
        🤖
      </button>

      {/* Panel */}
      {isOpen && (
        <div className="ai-assistant-content">
          <div className="ai-assistant-header">
            <h3>AI Assistant</h3>
            <button className="close-btn" onClick={() => setIsOpen(false)}>
              ✕
            </button>
          </div>

          <>
            {/* Messages */}
            <div className="ai-assistant-messages">
              {messages.length === 0 ? (
                <div className="ai-welcome">
                  <p>Hello! I'm your AI Assistant.</p>
                  <p>I can help you navigate scenes, select assets, create 3D objects, and more.</p>
                  <p>Use voice commands, text input, or both!</p>
                </div>
              ) : (
                messages.map(msg => (
                  <div key={msg.id} className={`ai-message ${msg.role}`}>
                    <div className="ai-message-content">{msg.content}</div>
                    <div className="ai-message-time">
                      {new Date(msg.timestamp).toLocaleTimeString()}
                    </div>
                  </div>
                ))
              )}
              {Object.entries(agentSteps).map(([runId, steps]) => (
                steps.length === 0 ? null : (
                  <details key={runId} className="ai-agent-trace" open>
                    <summary>Agent steps ({steps.length})</summary>
                    {steps.map((s, i) => (
                      <div key={i} className={`ai-agent-step ${s.kind}`}>
                        {s.kind === 'thought' && <span>💭 {s.text}</span>}
                        {s.kind === 'tool_call' && (
                          <span>🔧 <code>{s.name}</code>({JSON.stringify(s.args)})</span>
                        )}
                        {s.kind === 'tool_result' && (
                          <span>→ {s.result?.success === false
                            ? <em style={{ color: '#f66' }}>{s.result?.error || 'failed'}</em>
                            : (s.result?.message || 'ok')}
                          </span>
                        )}
                        {s.kind === 'final' && <span>✅ {s.text}</span>}
                        {s.kind === 'error' && <span style={{ color: '#f66' }}>⚠️ {s.message}</span>}
                      </div>
                    ))}
                  </details>
                )
              ))}
              <div ref={messagesEndRef} />
            </div>

            {/* Error Display */}
            {voiceState.error && (
              <div className="ai-error-message">{voiceState.error}</div>
            )}

            {/* Input Area */}
            <div className="ai-assistant-input">
              <input
                type="text"
                value={inputText}
                onChange={e => setInputText(e.target.value)}
                onKeyPress={e => {
                  if (e.key === 'Enter') handleSendMessage(undefined, 'text');
                }}
                placeholder={chatMode === 'agent' ? 'Describe a task for the agent...' : 'Type or use voice...'}
                disabled={voiceState.isProcessing || isAgentRunning}
              />
              {isAgentRunning ? (
                <button onClick={handleStopAgent} title="Stop agent">Stop</button>
              ) : (
                <button
                  onClick={() => handleSendMessage(undefined, 'text')}
                  disabled={!inputText.trim() || voiceState.isProcessing}
                  title="Send message"
                >
                  {chatMode === 'agent' ? 'Run' : 'Send'}
                </button>
              )}
            </div>

            {/* Voice Controls */}
            <div className="ai-voice-controls">
              <div className="voice-toolbar">
                <button
                  className={`voice-icon-btn ${voiceStatusClassName}`}
                  onClick={handleVoiceInput}
                  disabled={voiceState.isProcessing}
                  title={`${voiceState.isListening ? 'Tap to stop listening' : 'Tap to start voice capture'}. ${voiceDiagnosticsSummary}`}
                  aria-label={voiceState.isListening ? 'Stop voice capture' : 'Start voice capture'}
                >
                  <span className="voice-btn-icon">🎤</span>
                </button>

                <div className="voice-mode-selector compact">
                  <select
                    aria-label="Voice mode"
                    title="Voice mode"
                    value={voiceMode}
                    onChange={e => handleVoiceModeChange(e.target.value as VoiceInputMode)}
                  >
                    <option value="push_to_talk">Push-to-Talk</option>
                    <option value="wake_word">Wake Word</option>
                    <option value="continuous">Continuous</option>
                    <option value="text_input">Text Only</option>
                  </select>
                </div>

                <div className="voice-mode-selector compact">
                  <select
                    aria-label="Chat mode"
                    title="Ask = single reply. Agent = multi-step tool use (requires Ollama)."
                    value={chatMode}
                    onChange={e => setChatMode(e.target.value as ChatMode)}
                  >
                    <option value="ask">Ask</option>
                    <option value="agent">Agent</option>
                  </select>
                </div>

                <div className="voice-mode-selector compact">
                  <select
                    aria-label="AI Provider"
                    title={`AI Provider${llmStatus === 'connected' ? ' (LLM Connected)' : llmStatus === 'disconnected' ? ' (LLM Offline)' : ''}`}
                    value={aiProvider}
                    onChange={e => handleProviderChange(e.target.value as 'rule-based' | 'ollama' | 'cloud')}
                    style={(aiProvider === 'ollama' || aiProvider === 'cloud') ? {
                      borderColor: llmStatus === 'connected' ? '#4caf50' : llmStatus === 'disconnected' ? '#f44336' : undefined,
                    } : undefined}
                  >
                    <option value="rule-based">Local NLU</option>
                    <option value="ollama">LLM (Ollama)</option>
                    <option value="cloud">Cloud (Claude / OpenAI)</option>
                  </select>
                </div>

                <button
                  className="voice-clear-btn"
                  onClick={() => aiAgent.clearHistory()}
                  title="Clear conversation"
                >
                  Clear
                </button>
              </div>
            </div>
          </>
        </div>
      )}
    </div>
  );
};

export default AIAssistantPanel;
