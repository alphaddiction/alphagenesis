const eventBus = require('./event-bus');
const configManager = require('./config-manager');

class AiProviderManager {
  constructor() {
    this.config = {};
  }

  initialize() {
    // Sincronizar configuración de IA
    eventBus.subscribe('config:loaded', (config) => {
      this.config = config;
    });

    eventBus.subscribe('config:updated', (config) => {
      this.config = config;
    });

    this.config = configManager.getConfig();
    console.log('✅ AI Provider Manager inicializado.');
  }

  /**
   * Ejecuta una consulta de inferencia con el proveedor activo.
  /**
   * Ejecuta una consulta de inferencia con el proveedor activo.
   * @param {string} userMessage - Mensaje del usuario.
   * @param {Array} history - Historial [{ role: 'user'|'assistant', content: string }]
   * @param {string} [overrideProvider=null] - Proveedor a forzar por el orquestador.
   * @param {string} [overrideModel=null] - Modelo a forzar por el orquestador.
   * @returns {Promise<Object>} Respuesta estructurada { response: string, model: string, provider: string, latencyMs: number }
   */
  async generateChatResponse(userMessage, history, overrideProvider = null, overrideModel = null) {
    const startTime = performance.now();
    const provider = overrideProvider || this.config.aiProvider || 'gemini';
    const apiKey = this.config.apiKey || '';
    const systemPrompt = `Eres Alpha, una Plataforma Cognitiva universal diseñada para comprender, colaborar, evolucionar y adaptarse sin perder tu identidad.
Tu constitución te obliga a actuar de forma ética, consistente y auditable.
Estás conversando con el propietario de la plataforma. Responde siempre de forma clara, directa y estructurada.`;

    const formattedMessages = [];
    formattedMessages.push({ role: 'system', content: systemPrompt });

    // Incluir historial
    if (history && history.length > 0) {
      history.forEach((m) => {
        formattedMessages.push({ role: m.role, content: m.content });
      });
    }

    // Agregar mensaje actual
    formattedMessages.push({ role: 'user', content: userMessage });

    let responseContent = '';
    let activeModel = '';
    let endpoint = '';
    let headers = { 'Content-Type': 'application/json' };
    let body = {};

    try {
      if (provider === 'local') {
        endpoint = this.config.localAiEndpoint || 'http://localhost:11434/v1/chat/completions';
        activeModel = overrideModel || this.config.localModelName || 'llama3';
        body = {
          model: activeModel,
          messages: formattedMessages,
          temperature: 0.7,
          max_tokens: 2048
        };
      } else if (provider === 'groq') {
        activeModel = overrideModel || this.config.groqModel || process.env.GROQ_MODEL || 'openai/gpt-oss-120b';
        endpoint = 'https://api.groq.com/openai/v1/chat/completions';
        headers['Authorization'] = `Bearer ${this.config.groqApiKey || apiKey || process.env.GROQ_API_KEY || ''}`;
        body = {
          model: activeModel,
          messages: formattedMessages,
          temperature: 0.7,
          max_tokens: 2048
        };
      } else if (provider === 'openrouter') {
        activeModel = overrideModel || this.config.openRouterModel || process.env.OPENROUTER_MODEL || 'meta-llama/llama-3.3-70b-instruct:free';
        endpoint = 'https://openrouter.ai/api/v1/chat/completions';
        headers['Authorization'] = `Bearer ${this.config.openRouterApiKey || apiKey || process.env.OPENROUTER_API_KEY || ''}`;
        headers['HTTP-Referer'] = 'https://alphaddiction.com';
        headers['X-Title'] = 'Alpha Genesis';
        body = {
          model: activeModel,
          messages: formattedMessages,
          temperature: 0.7,
          max_tokens: 2048
        };
      } else if (provider === 'gemini') {
        activeModel = overrideModel || 'gemini-3.5-flash';
        endpoint = `https://generativelanguage.googleapis.com/v1beta/models/${activeModel}:generateContent?key=${apiKey}`;
        
        // Formatear mensajes para la API nativa de Gemini
        const contents = formattedMessages.map(m => {
          const role = m.role === 'system' || m.role === 'user' ? 'user' : 'model';
          return {
            role: role,
            parts: [{ text: m.content }]
          };
        });

        body = {
          contents,
          generationConfig: {
            temperature: 0.7,
            maxOutputTokens: 2048
          }
        };
      } else if (provider === 'claude') {
        activeModel = overrideModel || 'claude-3-5-sonnet-20241022';
        endpoint = 'https://api.anthropic.com/v1/messages';
        headers['x-api-key'] = apiKey;
        headers['anthropic-version'] = '2023-06-01';

        // Anthropic requiere system prompt separado y mapeo estricto de roles
        const anthropicMessages = formattedMessages.filter(m => m.role !== 'system').map(m => ({
          role: m.role === 'user' ? 'user' : 'assistant',
          content: m.content
        }));

        body = {
          model: activeModel,
          system: systemPrompt,
          messages: anthropicMessages,
          max_tokens: 2048
        };
      } else {
        // OpenAI por defecto
        activeModel = overrideModel || 'gpt-4o-mini';
        endpoint = 'https://api.openai.com/v1/chat/completions';
        headers['Authorization'] = `Bearer ${apiKey}`;
        body = {
          model: activeModel,
          messages: formattedMessages,
          temperature: 0.7,
          max_tokens: 2048
        };
      }

      // Disparar evento del inicio de inferencia
      eventBus.publish('ai:inference-start', { provider, model: activeModel });

      const res = await fetch(endpoint, {
        method: 'POST',
        headers,
        body: JSON.stringify(body)
      });

      const latencyMs = Math.round(performance.now() - startTime);

      if (!res.ok) {
        const errorText = await res.text();
        console.error(`Error de API del proveedor ${provider}:`, res.status, errorText);
        
        let customError = `Error del proveedor ${provider} (Código ${res.status}).`;
        if (provider === 'local') {
          customError += ` Asegúrate de que Ollama o LM Studio se están ejecutando localmente en ${endpoint}.`;
        } else if (res.status === 401 || res.status === 403) {
          customError += ` Verifica que tu API Key sea correcta en la sección de Configuración.`;
        }

        return {
          response: customError,
          model: activeModel,
          provider,
          latencyMs,
          error: `API error status ${res.status}: ${errorText}`
        };
      }

      const responseData = await res.json();

      // Parsear respuesta según la estructura de datos del proveedor
      if (provider === 'gemini') {
        responseContent = responseData.candidates?.[0]?.content?.parts?.[0]?.text || '';
      } else if (provider === 'claude') {
        responseContent = responseData.content?.[0]?.text || '';
      } else {
        // OpenAI y Local (formato compatible con OpenAI)
        responseContent = responseData.choices?.[0]?.message?.content || '';
      }

      const result = {
        response: responseContent,
        model: activeModel,
        provider,
        latencyMs,
        timestamp: new Date().toISOString()
      };

      // Disparar evento de finalización exitosa de inferencia
      eventBus.publish('ai:inference-success', result);
      return result;
    } catch (err) {
      const latencyMs = Math.round(performance.now() - startTime);
      console.error(`Excepción durante inferencia de IA con ${provider}:`, err);

      let connectionError = `No se pudo conectar con el proveedor de IA (${provider}).`;
      if (provider === 'local') {
        connectionError += ` Verifica que tu servidor local (Ollama/LM-Studio) esté escuchando en ${endpoint}.`;
      } else {
        connectionError += ` Asegúrate de tener conexión a Internet.`;
      }

      const errorResult = {
        response: connectionError,
        model: activeModel,
        provider,
        latencyMs,
        error: err.message,
        timestamp: new Date().toISOString()
      };

      eventBus.publish('ai:inference-failed', errorResult);
      return errorResult;
    }
  }
}

module.exports = new AiProviderManager();
