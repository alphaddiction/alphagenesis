import * as fs from 'fs';
import * as path from 'path';
import { IAction, IActionExecutor } from '../contracts/types';

export interface IWhatsAppCloudConfig {
  phoneNumberId: string;
  accessToken: string;
}

export interface IWhatsAppSendResult {
  sent: boolean;
  messageId: string;
  recipient: string;
  type: 'text' | 'document';
  fileName?: string;
}

type FetchLike = (url: string, init?: any) => Promise<{
  ok: boolean;
  status: number;
  text: () => Promise<string>;
  json: () => Promise<any>;
}>;

let customConfigResolver: (() => IWhatsAppCloudConfig) | null = null;
let customFetchImpl: FetchLike | null = null;

const GRAPH_BASE_URL = 'https://graph.facebook.com/v21.0';

function normalizeWhatsAppRecipient(rawPhone: string): string {
  const cleaned = String(rawPhone || '').replace(/[^\d]/g, '');
  if (cleaned.length < 7 || cleaned.length > 15) {
    throw new Error(
      'Número de WhatsApp inválido. Indica código de país + número sin espacios raros (ej: "+34600112233").'
    );
  }
  return cleaned;
}

export class WhatsAppExecutor implements IActionExecutor {
  public executorId = 'whatsapp_cloud';

  public static setConfigResolver(resolver: (() => IWhatsAppCloudConfig) | null): void {
    customConfigResolver = resolver;
  }

  public static setFetchImplForTests(fetchFn: FetchLike | null): void {
    customFetchImpl = fetchFn;
  }

  public static resolveCredentials(): IWhatsAppCloudConfig {
    if (customConfigResolver) {
      const cfg = customConfigResolver();
      return {
        phoneNumberId: String(cfg?.phoneNumberId || '').trim(),
        accessToken: String(cfg?.accessToken || '').trim()
      };
    }
    return {
      phoneNumberId: String(process.env.ALPHA_WA_PHONE_NUMBER_ID || '').trim(),
      accessToken: String(process.env.ALPHA_WA_CLOUD_TOKEN || '').trim()
    };
  }

  public static isConfigured(): boolean {
    const creds = this.resolveCredentials();
    return Boolean(creds.phoneNumberId && creds.accessToken);
  }

  private getFetch(): FetchLike {
    const fn = customFetchImpl || (globalThis as any).fetch;
    if (typeof fn !== 'function') {
      throw new Error('fetch no disponible en este entorno para WhatsApp Cloud API.');
    }
    return fn;
  }

  public async sendMessage(params: {
    to: string;
    message?: string;
    documentPath?: string;
    caption?: string;
    filename?: string;
  }): Promise<IWhatsAppSendResult> {
    const creds = WhatsAppExecutor.resolveCredentials();
    if (!creds.phoneNumberId || !creds.accessToken) {
      throw new Error(
        'WhatsApp Cloud API no está configurado. Añade el Phone Number ID y el Access Token en Ajustes -> Marketplace (WhatsApp Business).'
      );
    }

    const toDigits = normalizeWhatsAppRecipient(params.to);
    const fetchFn = this.getFetch();
    const docPath = typeof params.documentPath === 'string' ? params.documentPath.trim() : '';

    if (docPath) {
      if (!fs.existsSync(docPath) || !fs.statSync(docPath).isFile()) {
        throw new Error(`El archivo adjunto no existe: ${docPath}`);
      }
      const fileBytes = fs.readFileSync(docPath);
      const ext = path.extname(docPath).toLowerCase();
      const mimeType =
        ext === '.pdf'
          ? 'application/pdf'
          : ext === '.docx'
            ? 'application/vnd.openxmlformats-officedocument.wordprocessingml.document'
            : ext === '.xlsx'
              ? 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'
              : ext === '.png'
                ? 'image/png'
                : ext === '.jpg' || ext === '.jpeg'
                  ? 'image/jpeg'
                  : 'application/octet-stream';
      const uploadName = params.filename?.trim() || path.basename(docPath) || 'documento.pdf';

      const form = new FormData();
      form.append('messaging_product', 'whatsapp');
      form.append('type', mimeType);
      form.append('file', new Blob([fileBytes], { type: mimeType }), uploadName);

      const uploadRes = await fetchFn(`${GRAPH_BASE_URL}/${creds.phoneNumberId}/media`, {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${creds.accessToken}`
        },
        body: form as any
      });
      if (!uploadRes.ok) {
        const errText = await uploadRes.text().catch(() => '');
        throw new Error(`Meta WhatsApp Media API (${uploadRes.status}): ${errText.slice(0, 260)}`);
      }
      const uploadJson = await uploadRes.json();
      const mediaId = String(uploadJson?.id || '').trim();
      if (!mediaId) {
        throw new Error('Meta WhatsApp Media API no devolvió media_id.');
      }

      const sendDocRes = await fetchFn(`${GRAPH_BASE_URL}/${creds.phoneNumberId}/messages`, {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${creds.accessToken}`,
          'Content-Type': 'application/json'
        },
        body: JSON.stringify({
          messaging_product: 'whatsapp',
          recipient_type: 'individual',
          to: toDigits,
          type: 'document',
          document: {
            id: mediaId,
            filename: uploadName,
            ...(params.caption || params.message
              ? { caption: String(params.caption || params.message).slice(0, 1024) }
              : {})
          }
        })
      });

      if (!sendDocRes.ok) {
        const errText = await sendDocRes.text().catch(() => '');
        throw new Error(`Meta WhatsApp API (${sendDocRes.status}): ${errText.slice(0, 260)}`);
      }
      const docJson = await sendDocRes.json();
      const msgId = String(docJson?.messages?.[0]?.id || '');
      return {
        sent: true,
        messageId: msgId,
        recipient: `+${toDigits}`,
        type: 'document',
        fileName: uploadName
      };
    }

    const bodyText = String(params.message || '').trim();
    if (!bodyText) {
      throw new Error('Debes indicar el texto del mensaje o un archivo PDF/documento a enviar.');
    }

    const res = await fetchFn(`${GRAPH_BASE_URL}/${creds.phoneNumberId}/messages`, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${creds.accessToken}`,
        'Content-Type': 'application/json'
      },
      body: JSON.stringify({
        messaging_product: 'whatsapp',
        recipient_type: 'individual',
        to: toDigits,
        type: 'text',
        text: {
          preview_url: true,
          body: bodyText.slice(0, 4096)
        }
      })
    });

    if (!res.ok) {
      const errText = await res.text().catch(() => '');
      throw new Error(`Meta WhatsApp API (${res.status}): ${errText.slice(0, 260)}`);
    }

    const json = await res.json();
    const messageId = String(json?.messages?.[0]?.id || '');
    return {
      sent: true,
      messageId,
      recipient: `+${toDigits}`,
      type: 'text'
    };
  }

  public async execute(action: IAction): Promise<unknown> {
    const p = action.parameters || {};
    return this.sendMessage({
      to: String(p.to || ''),
      message: p.message ? String(p.message) : undefined,
      documentPath: p.documentPath ? String(p.documentPath) : undefined,
      caption: p.caption ? String(p.caption) : undefined,
      filename: p.filename ? String(p.filename) : undefined
    });
  }
}
