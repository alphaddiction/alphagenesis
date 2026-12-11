import { IAiProvider } from './base-provider';
import { OpenAiProvider } from './openai-provider';
import { GeminiProvider } from './gemini-provider';
import { ClaudeProvider } from './claude-provider';
import { LocalModelProvider } from './local-provider';

export class AiProviderFactory {
  static getProvider(providerName: string): IAiProvider {
    switch (providerName?.toLowerCase()) {
      case 'gemini':
        return new GeminiProvider();
      case 'claude':
        return new ClaudeProvider();
      case 'local':
      case 'ollama':
      case 'lm-studio':
        return new LocalModelProvider();
      case 'openai':
      default:
        return new OpenAiProvider();
    }
  }
}
