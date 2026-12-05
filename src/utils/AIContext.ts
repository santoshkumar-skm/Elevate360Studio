/**
 * AI Agent Context
 * Provides AI agent instance throughout the application
 */

import React, { createContext, useContext } from 'react';
import type { ReactNode } from 'react';
import { AIAgentService } from '../services/AIAgentService';

interface AIContextType {
  aiAgent: AIAgentService | null;
  isInitialized: boolean;
}

const AIContext = createContext<AIContextType>({
  aiAgent: null,
  isInitialized: false,
});

interface AIProviderProps {
  provider?: 'rule-based' | 'ollama';
  endpoint?: string;
  model?: string;
  children: ReactNode;
}

export const AIProvider: React.FC<AIProviderProps> = ({
  provider = 'rule-based',
  endpoint = 'http://127.0.0.1:11434/api/chat',
  model = 'llama3.1:8b',
  children,
}) => {
  const [aiAgent] = React.useState<AIAgentService>(() => {
    try {
      return new AIAgentService({
        provider,
        endpoint,
        model,
        enableVoice: true,
        voiceMode: 'push_to_talk',
      });
    } catch (error) {
      console.error('Failed to initialize AI Agent:', error);
      return null as any;
    }
  });

  const value: AIContextType = {
    aiAgent,
    isInitialized: !!aiAgent,
  };

  return React.createElement(AIContext.Provider, { value }, children);
};

/**
 * Hook to use AI Agent in components
 */
export const useAIAgent = (): AIContextType => {
  const context = useContext(AIContext);
  if (!context) {
    throw new Error('useAIAgent must be used within AIProvider');
  }
  return context;
};

export default AIContext;
