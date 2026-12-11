import { IAiProvider } from './base-provider';
import { AiProviderConfig, AiResponse } from '@/shared/types/ai';

export class ClaudeProvider implements IAiProvider {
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
    const apiKey = config.apiKey || process.env.ANTHROPIC_API_KEY || '';
    const model = config.model || 'claude-3-5-sonnet-20240620';

    if (!apiKey) {
      return {
        content: 'Error: API Key de Claude no configurada.',
        latencyMs: 0,
        model,
        error: 'Missing API Key'
      };
    }

    try {
      const formattedMessages: any[] = [];
      
      for (const m of messages) {
        if (m.role === 'system') {
          // Anthropic no soporta mensajes "system" en la lista de mensajes (se le pasa por el campo "system" principal)
          continue;
        } else if (m.role === 'tool') {
          // Mapeo básico de herramientas para Anthropic
          formattedMessages.push({
            role: 'user',
            content: [
              {
                type: 'tool_result',
                tool_use_id: m.toolCallId || '',
                content: m.content
              }
            ]
          });
        } else if (m.role === 'assistant' && m.toolCalls) {
          const contentParts: any[] = [];
          if (m.content) {
            contentParts.push({ type: 'text', text: m.content });
          }
          for (const tc of m.toolCalls) {
            let parsedArgs = tc.function.arguments;
            if (typeof parsedArgs === 'string') {
              try {
                parsedArgs = JSON.parse(parsedArgs);
              } catch (_) {}
            }
            contentParts.push({
              type: 'tool_use',
              id: tc.id,
              name: tc.function.name,
              input: parsedArgs
            });
          }
          formattedMessages.push({
            role: 'assistant',
            content: contentParts
          });
        } else {
          // El rol en Claude debe ser "user" o "assistant"
          const role = m.role === 'function' ? 'user' : (m.role === 'assistant' ? 'assistant' : 'user');
          formattedMessages.push({
            role,
            content: m.content
          });
        }
      }

      const bodyPayload: any = {
        model,
        messages: formattedMessages,
        max_tokens: config.maxTokens ?? 2048,
        temperature: config.temperature ?? 0.7
      };

      if (systemPrompt) {
        bodyPayload.system = systemPrompt;
      }

      if (config.tools && config.tools.length > 0) {
        bodyPayload.tools = config.tools.map((t) => ({
          name: t.name,
          description: t.description,
          input_schema: t.parameters
        }));
      }

      const response = await fetch('https://api.anthropic.com/v1/messages', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'x-api-key': apiKey,
          'anthropic-version': '2023-06-01'
        },
        body: JSON.stringify(bodyPayload)
      });

      const latencyMs = Math.round(performance.now() - startTime);

      if (!response.ok) {
        const errorText = await response.text();
        console.error('❌ Claude API error:', response.status, errorText);
        return {
          content: `Error al conectar con Claude (Código: ${response.status}).`,
          latencyMs,
          model,
          error: `Claude returned status ${response.status}: ${errorText}`
        };
      }

      const data = await response.json();
      const contentParts = data.content || [];
      let textContent = '';
      const toolCalls: any[] = [];

      for (const part of contentParts) {
        if (part.type === 'text') {
          textContent += part.text;
        } else if (part.type === 'tool_use') {
          toolCalls.push({
            id: part.id,
            type: 'function',
            function: {
              name: part.name,
              arguments: JSON.stringify(part.input || {})
            }
          });
        }
      }

      const resObj: AiResponse = {
        content: textContent,
        latencyMs,
        model: data.model || model
      };

      if (toolCalls.length > 0) {
        resObj.toolCalls = toolCalls;
      }

      return resObj;
    } catch (err: any) {
      const latencyMs = Math.round(performance.now() - startTime);
      console.error('❌ Claude request exception:', err);
      return {
        content: 'No se pudo contactar con el servicio de Claude.',
        latencyMs,
        model,
        error: err.message || 'Unknown Exception'
      };
    }
  }
}
