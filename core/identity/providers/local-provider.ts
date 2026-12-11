import { IAiProvider } from './base-provider';
import { AiProviderConfig, AiResponse } from '@/shared/types/ai';

export class LocalModelProvider implements IAiProvider {
  async generateResponse(
    systemPrompt: string,
    messages: {
      role: string;
      content: string;
      name?: string;
      toolCallId?: string;
      toolCalls?: any[];
    }[],
    config: AiProviderConfig
  ): Promise<AiResponse> {
    const startTime = performance.now();
    
    // El modelo por defecto para Ollama suele ser llama3 o similar
    const model = config.model || process.env.LOCAL_AI_MODEL || 'llama3';
    
    // Obtener la URL del servicio local. Ollama usa 11434 por defecto, LM Studio usa 1234.
    const endpoint = process.env.LOCAL_AI_ENDPOINT || 'http://localhost:11434/v1/chat/completions';

    try {
      const formattedMessages: any[] = [];
      if (systemPrompt) {
        formattedMessages.push({ role: 'system', content: systemPrompt });
      }

      for (const m of messages) {
        if (m.role === 'tool') {
          formattedMessages.push({
            role: 'tool',
            tool_call_id: m.toolCallId,
            name: m.name,
            content: m.content
          });
        } else if (m.role === 'assistant' && m.toolCalls) {
          formattedMessages.push({
            role: 'assistant',
            content: m.content || null,
            tool_calls: m.toolCalls
          });
        } else {
          formattedMessages.push({
            role: m.role === 'function' ? 'tool' : m.role,
            content: m.content
          });
        }
      }

      const bodyPayload: any = {
        model,
        messages: formattedMessages,
        temperature: config.temperature ?? 0.7,
        max_tokens: config.maxTokens ?? 2048
      };

      // Algunos motores locales no soportan Function Calling todavía,
      // por lo que solo adjuntamos herramientas si están configuradas y soportadas.
      if (config.tools && config.tools.length > 0) {
        bodyPayload.tools = config.tools.map((t) => ({
          type: 'function',
          function: {
            name: t.name,
            description: t.description,
            parameters: t.parameters
          }
        }));
      }

      const response = await fetch(endpoint, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json'
        },
        body: JSON.stringify(bodyPayload)
      });

      const latencyMs = Math.round(performance.now() - startTime);

      if (!response.ok) {
        const errorText = await response.text();
        console.error('❌ Local AI API error:', response.status, errorText);
        return {
          content: `Error al conectar con el motor local (Código: ${response.status}). Asegúrate de que Ollama o LM Studio se están ejecutando en segundo plano.`,
          latencyMs,
          model,
          error: `Local provider returned status ${response.status}: ${errorText}`
        };
      }

      const data = await response.json();
      const choice = data.choices?.[0]?.message;
      const content = choice?.content || '';
      const toolCalls = choice?.tool_calls;

      return {
        content,
        latencyMs,
        model: data.model || model,
        toolCalls
      };
    } catch (err: any) {
      const latencyMs = Math.round(performance.now() - startTime);
      console.error('❌ Local AI request exception:', err);
      return {
        content: `No se pudo conectar con el motor local en ${endpoint}. Asegúrate de haber iniciado tu servidor local de IA (Ollama/LM Studio).`,
        latencyMs,
        model,
        error: err.message || 'Unknown Exception'
      };
    }
  }
}
