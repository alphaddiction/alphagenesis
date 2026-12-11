import * as net from 'net';
import { IActionExecutor, IAction } from '../contracts/types';

export type ExternalUrlOpener = (url: string) => Promise<void> | void;
export type WebFetchProvider = typeof fetch;

const MAX_HTML_BYTES = 1.5 * 1024 * 1024;
const MAX_EXTRACTED_CHARS = 16000;

function isPrivateOrLocalHostname(hostname: string): boolean {
  const lower = (hostname || '').trim().toLowerCase().replace(/^\[|\]$/g, '');
  if (!lower) return true;
  if (
    lower === 'localhost' ||
    lower === '::1' ||
    lower.endsWith('.local') ||
    lower.endsWith('.internal')
  ) {
    return true;
  }

  const ipType = net.isIP(lower);
  if (ipType === 4) {
    const parts = lower.split('.').map(Number);
    if (parts[0] === 127 || parts[0] === 10 || parts[0] === 0) return true;
    if (parts[0] === 169 && parts[1] === 254) return true;
    if (parts[0] === 192 && parts[1] === 168) return true;
    if (parts[0] === 172 && parts[1] >= 16 && parts[1] <= 31) return true;
  } else if (ipType === 6) {
    if (lower === '::' || lower === '::1' || lower.startsWith('fe80:') || lower.startsWith('fc') || lower.startsWith('fd')) {
      return true;
    }
  }
  return false;
}

export function validatePublicWebUrl(rawUrl: string): URL {
  let parsed: URL;
  try {
    parsed = new URL((rawUrl || '').trim());
  } catch {
    throw new Error(`URL no válida: "${rawUrl}"`);
  }

  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
    throw new Error(`Protocolo no permitido (${parsed.protocol}). Solo se permite http o https.`);
  }
  if (isPrivateOrLocalHostname(parsed.hostname)) {
    throw new Error(`Por seguridad, no se permite acceder a direcciones locales o privadas ("${parsed.hostname}").`);
  }
  return parsed;
}

function decodeBasicEntities(text: string): string {
  return text
    .replace(/&nbsp;/gi, ' ')
    .replace(/&amp;/gi, '&')
    .replace(/&lt;/gi, '<')
    .replace(/&gt;/gi, '>')
    .replace(/&quot;/gi, '"')
    .replace(/&#39;/gi, "'");
}

export function extractReadableWebContent(htmlOrText: string, contentType: string): { title: string; text: string } {
  const raw = String(htmlOrText || '');
  if (!/html|xml/i.test(contentType)) {
    return {
      title: '',
      text: raw.replace(/\r\n/g, '\n').replace(/\n{3,}/g, '\n\n').trim()
    };
  }

  const titleMatch = /<title[^>]*>([\s\S]*?)<\/title>/i.exec(raw);
  const title = titleMatch ? decodeBasicEntities(titleMatch[1].replace(/\s+/g, ' ').trim()) : '';

  const stripped = raw
    .replace(/<script\b[^>]*>[\s\S]*?<\/script>/gi, ' ')
    .replace(/<style\b[^>]*>[\s\S]*?<\/style>/gi, ' ')
    .replace(/<noscript\b[^>]*>[\s\S]*?<\/noscript>/gi, ' ')
    .replace(/<svg\b[^>]*>[\s\S]*?<\/svg>/gi, ' ')
    .replace(/<\/(p|div|li|h[1-6]|tr|section|article|blockquote|br)>/gi, '\n')
    .replace(/<br\s*\/?>/gi, '\n')
    .replace(/<[^>]+>/g, ' ');

  const text = decodeBasicEntities(stripped)
    .replace(/[ \t\f\v]+/g, ' ')
    .replace(/\n[ \t]+/g, '\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim();

  return { title, text };
}

export class BrowserExecutor implements IActionExecutor {
  public executorId = 'browser';
  private static externalOpener: ExternalUrlOpener | null = null;
  private static customFetch: WebFetchProvider | null = null;

  public static setExternalOpener(opener: ExternalUrlOpener | null): void {
    this.externalOpener = opener;
  }

  public static setFetchForTests(fetchFn: WebFetchProvider | null): void {
    this.customFetch = fetchFn;
  }

  public async execute(action: IAction): Promise<any> {
    const params = action.parameters || {};
    const op = String(params.operation || params.action || 'read').toLowerCase();
    const parsedUrl = validatePublicWebUrl(String(params.url || ''));

    if (op === 'open' || op === 'open_external') {
      if (BrowserExecutor.externalOpener) {
        await BrowserExecutor.externalOpener(parsedUrl.toString());
      } else if (process.versions?.electron) {
        // eslint-disable-next-line @typescript-eslint/no-require-imports
        const { shell } = require('electron');
        await shell.openExternal(parsedUrl.toString());
      } else {
        throw new Error('La apertura de enlaces en navegador externo requiere Alpha Desktop.');
      }

      return {
        success: true,
        opened: true,
        url: parsedUrl.toString()
      };
    }

    if (op === 'read' || op === 'visit' || op === 'fetch') {
      const fetchFn = BrowserExecutor.customFetch || fetch;
      const response = await fetchFn(parsedUrl.toString(), {
        method: 'GET',
        headers: {
          'User-Agent': 'AlphaDesktop/0.1 (+https://github.com/alphaddiction/alphagenesis)',
          Accept: 'text/html,application/xhtml+xml,text/plain,application/json;q=0.9,*/*;q=0.8'
        },
        redirect: 'follow',
        signal: AbortSignal.timeout(10000)
      });

      if (!response.ok) {
        throw new Error(`No se pudo leer la página (${response.status} ${response.statusText || ''}).`.trim());
      }

      // Validar también la URL final tras redirecciones
      if (response.url) {
        validatePublicWebUrl(response.url);
      }

      const rawText = (await response.text()).slice(0, MAX_HTML_BYTES);
      const contentType = response.headers.get('content-type') || 'text/html';
      const extracted = extractReadableWebContent(rawText, contentType);
      const truncated = extracted.text.length > MAX_EXTRACTED_CHARS;
      const content = truncated ? extracted.text.slice(0, MAX_EXTRACTED_CHARS) : extracted.text;

      return {
        success: true,
        url: parsedUrl.toString(),
        finalUrl: response.url || parsedUrl.toString(),
        status: response.status,
        title: extracted.title,
        content,
        length: extracted.text.length,
        truncated
      };
    }

    throw new Error(`[BrowserExecutor] Operación no soportada: "${op}". Usa "read" o "open".`);
  }
}
