import { IAIMessage, IAIProviderOptions, IAIResponse } from './types';
import { serviceRegistry } from '../genesis-core/service-registry';

function isPlanQuotaLimitErrorMessage(msg: string): boolean {
  const low = msg.toLowerCase();
  return (
    low.includes('para este token') ||
    low.includes('límite semanal de imágenes') ||
    low.includes('aborted') ||
    low.includes('cancelad')
  );
}

function isProviderConfigured(provider: any): boolean {
  if (!provider) return false;
  if (typeof provider.isConfigured === 'function') {
    return Boolean(provider.isConfigured());
  }
  return true;
}

export function resolveCrossProviderOrder(preferredPrimary?: string): Array<'google' | 'groq' | 'openrouter'> {
  let configured = String(preferredPrimary || '').trim().toLowerCase();
  if (!configured) {
    try {
      if (serviceRegistry.has('core:config-manager')) {
        configured = String(serviceRegistry.get<any>('core:config-manager')?.get?.('aiProvider') || '').trim().toLowerCase();
      }
    } catch {}
  }

  if (configured === 'groq') return ['groq', 'openrouter', 'google'];
  if (configured === 'openrouter') return ['openrouter', 'groq', 'google'];
  return ['google', 'groq', 'openrouter'];
}

export function resolveFallbackServiceIdsAfterPrimary(primaryId: string): Array<'groq' | 'openrouter' | 'google'> {
  const clean = primaryId === 'gemini' ? 'google' : primaryId;
  const order = resolveCrossProviderOrder(clean);
  return order.filter((id) => {
    if (id === clean) return false;
    const svcId = `ai:provider:${id}`;
    if (!serviceRegistry.has(svcId)) return false;
    const prov = serviceRegistry.get<any>(svcId);
    return isProviderConfigured(prov);
  });
}

export async function executeResilientChatResponse(
  messages: IAIMessage[],
  options?: IAIProviderOptions & { preferredProvider?: string }
): Promise<IAIResponse> {
  const order = resolveCrossProviderOrder(options?.preferredProvider);
  let lastErr: any = null;

  for (let i = 0; i < order.length; i++) {
    const provKey = order[i];
    const svcId = `ai:provider:${provKey}`;
    if (!serviceRegistry.has(svcId)) continue;
    const provService = serviceRegistry.get<any>(svcId);
    if (!isProviderConfigured(provService)) continue;

    try {
      const modelForProv =
        i === 0 ? options?.model : provKey === 'google' ? options?.model : undefined;
      return await provService.generateChatResponse(messages, {
        ...options,
        ...(modelForProv ? { model: modelForProv } : { model: undefined })
      });
    } catch (err: any) {
      lastErr = err;
      const msg = String(err?.message || '');
      if (options?.signal?.aborted || isPlanQuotaLimitErrorMessage(msg)) {
        throw err;
      }
      console.warn(`[FailoverRouter] Proveedor "${provKey}" falló (${msg}). Probando siguiente respaldo...`);
    }
  }

  throw lastErr || new Error('Ningún proveedor de IA configurado pudo responder.');
}
