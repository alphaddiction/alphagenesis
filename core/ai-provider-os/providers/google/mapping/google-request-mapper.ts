import { IAIMessage, IAIProviderOptions } from '../../../types';

export class GoogleRequestMapper {
  public static mapRequest(
    messages: IAIMessage[],
    options?: IAIProviderOptions
  ): {
    contents: Array<{ role: string; parts: Array<any> }>;
    systemInstruction?: { parts: Array<{ text: string }> };
    generationConfig?: { temperature?: number; maxOutputTokens?: number };
    tools?: Array<{ functionDeclarations: Array<any> }>;
  } {
    // 1. Extraer system instructions
    const systemMessages = messages.filter(m => m.role === 'system');
    const conversationMessages = messages.filter(m => m.role !== 'system');

    let systemInstruction: any = undefined;
    if (systemMessages.length > 0) {
      systemInstruction = {
        parts: systemMessages.map(m => ({ text: m.content }))
      };
    }

    // 2. Mapear contents respetando roles válidos en Gemini ('user' y 'model')
    // Las respuestas de herramientas (functionResponse) deben ir en turnos 'user',
    // fusionando respuestas consecutivas en el mismo turno para cumplir con el protocolo multi-tool.
    const contents: Array<{ role: string; parts: Array<any> }> = [];

    for (const m of conversationMessages) {
      if (m.role === 'function' || m.role === 'tool') {
        let parsedResponse: any;
        try {
          parsedResponse = typeof m.content === 'string' ? JSON.parse(m.content) : m.content;
        } catch {
          parsedResponse = { output: m.content };
        }
        const safeResponseObj =
          typeof parsedResponse === 'object' && parsedResponse !== null && !Array.isArray(parsedResponse)
            ? parsedResponse
            : { output: parsedResponse };

        const part = {
          functionResponse: {
            name: m.name || 'action_executor',
            ...(m.toolCallId ? { id: m.toolCallId } : {}),
            response: safeResponseObj
          }
        };

        const prev = contents[contents.length - 1];
        const partsToPush: any[] = [part];
        if (Array.isArray(m.attachments)) {
          for (const att of m.attachments) {
            if (att?.data) {
              const cleanMime = String(att.mimeType || 'image/jpeg').split(';')[0].trim() || 'image/jpeg';
              partsToPush.push({
                inlineData: {
                  mimeType: cleanMime,
                  data: att.data
                }
              });
            }
          }
        }

        if (prev && prev.role === 'user' && prev.parts.some(p => p.functionResponse)) {
          prev.parts.push(...partsToPush);
        } else {
          contents.push({ role: 'user', parts: partsToPush });
        }
        continue;
      }

      if (m.role === 'assistant') {
        const parts: any[] = [];
        if (m.content) {
          parts.push({ text: m.content });
        }
        if (m.toolCalls && m.toolCalls.length > 0) {
          for (const tc of m.toolCalls) {
            parts.push({
              functionCall: {
                name: tc.name,
                args: tc.arguments || {},
                ...(tc.remoteCallId ? { id: tc.remoteCallId } : {})
              },
              ...(tc.thoughtSignature ? { thoughtSignature: tc.thoughtSignature } : {})
            });
          }
        }
        contents.push({
          role: 'model',
          parts: parts.length > 0 ? parts : [{ text: '' }]
        });
        continue;
      }

      // Default: 'user'
      if (Array.isArray(m.content)) {
        contents.push({
          role: 'user',
          parts: m.content.map(p => {
            if (p.type === 'inline_data' || p.inline_data || p.inlineData) {
              const dataObj = p.inline_data || p.inlineData || p;
              const rawMime = dataObj.mimeType || dataObj.mime_type || 'audio/webm';
              const cleanMime = String(rawMime).split(';')[0].trim() || 'audio/webm';
              return {
                inlineData: {
                  mimeType: cleanMime,
                  data: dataObj.data
                }
              };
            }
            if (p.type === 'text' || p.text) {
              return { text: p.text || p.content || '' };
            }
            return p;
          })
        });
        continue;
      }

      contents.push({
        role: 'user',
        parts: [{ text: typeof m.content === 'string' ? m.content : JSON.stringify(m.content) }]
      });
    }

    // 3. Configuración de generación
    const generationConfig: any = {};
    if (options?.temperature !== undefined) {
      generationConfig.temperature = options.temperature;
    }
    if (options?.maxTokens !== undefined) {
      generationConfig.maxOutputTokens = options.maxTokens;
    }

    // 4. Mapeo de herramientas (Function Calling)
    let tools: any = undefined;
    if (options?.tools && options.tools.length > 0) {
      tools = [
        {
          functionDeclarations: options.tools.map(t => ({
            name: t.name,
            description: t.description,
            parameters: t.parameters
          }))
        }
      ];
    }

    return {
      contents,
      ...(systemInstruction ? { systemInstruction } : {}),
      ...(Object.keys(generationConfig).length > 0 ? { generationConfig } : {}),
      ...(tools ? { tools } : {})
    };
  }
}
