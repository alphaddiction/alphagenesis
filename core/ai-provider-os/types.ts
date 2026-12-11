export interface IToolCall {
  id: string;
  remoteCallId?: string;
  name: string;
  arguments: Record<string, any>;
  thoughtSignature?: string;
}

export interface IToolDeclaration {
  name: string;
  description: string;
  parameters: {
    type: string;
    properties: Record<string, any>;
    required?: string[];
  };
}

export interface IAIMessageAttachment {
  mimeType: string;
  data: string;
}

export interface IAIMessage {
  role: 'user' | 'assistant' | 'system' | 'function' | 'tool';
  content: string;
  name?: string;
  toolCallId?: string;
  toolCalls?: IToolCall[];
  attachments?: IAIMessageAttachment[];
}

export interface IAIProviderOptions {
  temperature?: number;
  maxTokens?: number;
  stream?: boolean;
  signal?: AbortSignal;
  tools?: IToolDeclaration[];
  model?: string;
  maxRetries?: number;
}

export interface IAIResponse {
  response: string;
  model: string;
  provider: string;
  latencyMs: number;
  tokensEstimated?: number;
  toolCalls?: IToolCall[];
}

export interface IAIProvider {
  id: string; // ej: 'google', 'openai'
  generateChatResponse(messages: IAIMessage[], options?: IAIProviderOptions): Promise<IAIResponse>;
  generateStream?(messages: IAIMessage[], options: IAIProviderOptions, onChunk: (text: string) => void): Promise<IAIResponse>;
  listModels(): string[];
  getModelCapabilities(modelId: string): {
    maxContextTokens: number;
    supportsStreaming: boolean;
    supportsVision: boolean;
    supportsTools: boolean;
  } | undefined;
}
