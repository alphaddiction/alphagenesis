export interface IGoogleModelCapabilities {
  maxContextTokens: number;
  supportsStreaming: boolean;
  supportsVision: boolean;
  supportsTools: boolean;
}

export class GoogleModelRegistry {
  private static models = new Map<string, IGoogleModelCapabilities>([
    [
      'gemini-2.5-flash',
      {
        maxContextTokens: 1048576,
        supportsStreaming: true,
        supportsVision: true,
        supportsTools: true
      }
    ],
    [
      'gemini-3.5-flash',
      {
        maxContextTokens: 1048576,
        supportsStreaming: true,
        supportsVision: true,
        supportsTools: true
      }
    ],
    [
      'gemini-3.5-flash-lite',
      {
        maxContextTokens: 1048576,
        supportsStreaming: true,
        supportsVision: true,
        supportsTools: true
      }
    ],
    [
      'gemini-flash-latest',
      {
        maxContextTokens: 1048576,
        supportsStreaming: true,
        supportsVision: true,
        supportsTools: true
      }
    ],
    [
      'gemini-flash-lite-latest',
      {
        maxContextTokens: 1048576,
        supportsStreaming: true,
        supportsVision: true,
        supportsTools: true
      }
    ],
    [
      'gemini-pro-latest',
      {
        maxContextTokens: 2097152,
        supportsStreaming: true,
        supportsVision: true,
        supportsTools: true
      }
    ],
    [
      'gemini-2.0-flash',
      {
        maxContextTokens: 1048576,
        supportsStreaming: true,
        supportsVision: true,
        supportsTools: true
      }
    ],
    [
      'gemini-2.5-flash-lite',
      {
        maxContextTokens: 1048576,
        supportsStreaming: true,
        supportsVision: true,
        supportsTools: true
      }
    ],
    [
      'gemini-2.5-pro',
      {
        maxContextTokens: 2097152,
        supportsStreaming: true,
        supportsVision: true,
        supportsTools: true
      }
    ],
    [
      'gemini-2.5-flash-image',
      {
        maxContextTokens: 65536,
        supportsStreaming: false,
        supportsVision: true,
        supportsTools: false
      }
    ]
  ]);

  public static listModels(): string[] {
    return Array.from(this.models.keys());
  }

  public static getCapabilities(modelId: string): IGoogleModelCapabilities | undefined {
    // Intentar resolver coincidencia directa o parcial
    if (this.models.has(modelId)) {
      return this.models.get(modelId);
    }
    // Fallback por prefijo
    for (const [key, caps] of this.models.entries()) {
      if (modelId.startsWith(key)) {
        return caps;
      }
    }
    // Retornar capacidades por defecto para Gemini
    return {
      maxContextTokens: 1048576,
      supportsStreaming: true,
      supportsVision: true,
      supportsTools: true
    };
  }
}
