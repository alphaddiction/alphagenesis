import { IAIResponse, IToolCall } from '../../../types';

export class GoogleResponseMapper {
  public static extractFromParts(parts: any[]): { text: string; toolCalls: IToolCall[] } {
    let text = '';
    const toolCalls: IToolCall[] = [];

    for (const part of parts || []) {
      if (part?.text && !part?.thought) {
        text += part.text;
      }
      if (part?.functionCall) {
        const remoteId = typeof part.functionCall.id === 'string' ? part.functionCall.id : undefined;
        toolCalls.push({
          id: remoteId || `call_${Date.now()}_${Math.random().toString(36).substring(2, 7)}`,
          ...(remoteId ? { remoteCallId: remoteId } : {}),
          name: part.functionCall.name,
          arguments: part.functionCall.args || {},
          ...(typeof part.thoughtSignature === 'string' ? { thoughtSignature: part.thoughtSignature } : {})
        });
      }
    }

    return { text, toolCalls };
  }

  public static mapResponse(
    responseBody: any,
    model: string,
    latencyMs: number
  ): IAIResponse {
    try {
      const candidate = responseBody?.candidates?.[0];
      const { text, toolCalls } = this.extractFromParts(candidate?.content?.parts || []);

      const usageMetadata = responseBody?.usageMetadata;
      const tokensEstimated = usageMetadata
        ? (usageMetadata.promptTokenCount + usageMetadata.candidatesTokenCount)
        : undefined;

      return {
        response: text,
        model,
        provider: 'google',
        latencyMs,
        tokensEstimated,
        ...(toolCalls.length > 0 ? { toolCalls } : {})
      };
    } catch (err: any) {
      throw new Error(`Error al mapear la respuesta de Google AI Studio: ${err.message}`);
    }
  }
}
