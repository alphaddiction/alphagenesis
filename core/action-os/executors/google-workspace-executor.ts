import { IActionExecutor, IAction } from '../contracts/types';
import { GoogleOAuthService, GoogleFetchProvider } from './google-oauth-service';

const GOOGLE_CALENDAR_API = 'https://www.googleapis.com/calendar/v3';
const GOOGLE_GMAIL_API = 'https://gmail.googleapis.com/gmail/v1/users/me';
const MAX_EMAIL_BODY_CHARS = 12_000;

interface GoogleCalendarDateTime {
  dateTime?: string;
  date?: string;
  timeZone?: string;
}

interface GoogleCalendarEventRecord {
  id?: string;
  summary?: string;
  description?: string;
  location?: string;
  status?: string;
  htmlLink?: string;
  start?: GoogleCalendarDateTime;
  end?: GoogleCalendarDateTime;
  reminders?: { useDefault?: boolean; overrides?: Array<{ method: string; minutes: number }> };
}

interface GmailMessagePart {
  mimeType?: string;
  filename?: string;
  body?: { data?: string; size?: number };
  headers?: Array<{ name?: string; value?: string }>;
  parts?: GmailMessagePart[];
}

interface GmailMessageRecord {
  id?: string;
  threadId?: string;
  snippet?: string;
  labelIds?: string[];
  payload?: GmailMessagePart;
}

function getLocalTimeZone(): string {
  try {
    return Intl.DateTimeFormat().resolvedOptions().timeZone || 'Europe/Madrid';
  } catch {
    return 'Europe/Madrid';
  }
}

/**
 * Normaliza una fecha ISO o "YYYY-MM-DD HH:mm" para Google Calendar (date o dateTime con offset si falta).
 */
export function buildGoogleCalendarDateField(
  rawInput: string,
  addMinutesIfTimed = 0
): GoogleCalendarDateTime {
  const clean = String(rawInput || '').trim();
  if (!clean) {
    throw new Error('Debes indicar una fecha u hora válida para el evento.');
  }

  // Formato solo fecha (evento de día completo): YYYY-MM-DD
  if (/^\d{4}-\d{2}-\d{2}$/.test(clean) && addMinutesIfTimed === 0) {
    return { date: clean };
  }

  if (/^\d{4}-\d{2}-\d{2}$/.test(clean) && addMinutesIfTimed > 0) {
    const startDt = new Date(`${clean}T00:00:00`);
    const endDt = new Date(startDt.getTime() + 24 * 60 * 60 * 1000);
    const yyyy = endDt.getFullYear();
    const mm = String(endDt.getMonth() + 1).padStart(2, '0');
    const dd = String(endDt.getDate()).padStart(2, '0');
    return { date: `${yyyy}-${mm}-${dd}` };
  }

  // Reemplazar espacio entre fecha y hora por T si viene "2026-12-15 17:30"
  const normalized = /^\d{4}-\d{2}-\d{2}\s+\d{2}:\d{2}/.test(clean) ? clean.replace(/\s+/, 'T') : clean;
  const parsedMs = Date.parse(normalized);
  if (Number.isNaN(parsedMs)) {
    throw new Error(`Fecha/hora no reconocida para Google Calendar: "${clean}". Usa formato ISO (ej: 2026-12-15T17:30:00).`);
  }

  const dt = new Date(parsedMs + addMinutesIfTimed * 60_000);
  return {
    dateTime: dt.toISOString(),
    timeZone: getLocalTimeZone()
  };
}

function decodeBase64UrlToUtf8(encoded: string): string {
  const normalized = (encoded || '').replace(/-/g, '+').replace(/_/g, '/');
  const padded = normalized + '='.repeat((4 - (normalized.length % 4)) % 4);
  return Buffer.from(padded, 'base64').toString('utf8');
}

function stripHtmlTags(html: string): string {
  return html
    .replace(/<style\b[^>]*>[\s\S]*?<\/style>/gi, ' ')
    .replace(/<script\b[^>]*>[\s\S]*?<\/script>/gi, ' ')
    .replace(/<\/(p|div|li|br|tr|h[1-6])>/gi, '\n')
    .replace(/<br\s*\/?>/gi, '\n')
    .replace(/<[^>]+>/g, ' ')
    .replace(/&nbsp;/gi, ' ')
    .replace(/&amp;/gi, '&')
    .replace(/&lt;/gi, '<')
    .replace(/&gt;/gi, '>')
    .replace(/[ \t]+/g, ' ')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}

function extractGmailBodyAndAttachments(
  part: GmailMessagePart | undefined,
  state: { plain: string; html: string; attachments: string[] }
): void {
  if (!part) return;
  if (part.filename && part.filename.trim()) {
    state.attachments.push(part.filename.trim());
  }
  const mime = (part.mimeType || '').toLowerCase();
  if (part.body?.data) {
    if (mime === 'text/plain' && !state.plain) {
      state.plain = decodeBase64UrlToUtf8(part.body.data);
    } else if (mime === 'text/html' && !state.html) {
      state.html = decodeBase64UrlToUtf8(part.body.data);
    }
  }
  if (Array.isArray(part.parts)) {
    for (const child of part.parts) {
      extractGmailBodyAndAttachments(child, state);
    }
  }
}

function getHeaderValue(headers: Array<{ name?: string; value?: string }> | undefined, name: string): string {
  if (!Array.isArray(headers)) return '';
  const target = name.toLowerCase();
  const found = headers.find((h) => (h.name || '').toLowerCase() === target);
  return found?.value || '';
}

function encodeRfc2047Utf8Header(text: string): string {
  const clean = String(text || '').replace(/[\r\n]+/g, ' ').trim();
  if (/^[\x20-\x7e]*$/.test(clean)) return clean;
  return `=?UTF-8?B?${Buffer.from(clean, 'utf8').toString('base64')}?=`;
}

/**
 * Construye un mensaje MIME RFC 2822 codificado en Base64URL listo para la API de Gmail.
 */
export function buildRawGmailMessage(input: {
  to: string;
  subject: string;
  body: string;
  cc?: string;
  inReplyTo?: string;
}): string {
  const to = String(input.to || '').replace(/[\r\n]+/g, '').trim();
  if (!to || !to.includes('@')) {
    throw new Error('Debes indicar un correo destinatario válido.');
  }
  const subject = encodeRfc2047Utf8Header(input.subject || '(Sin asunto)');
  const lines = [
    `To: ${to}`,
    ...(input.cc ? [`Cc: ${String(input.cc).replace(/[\r\n]+/g, '').trim()}`] : []),
    ...(input.inReplyTo ? [`In-Reply-To: ${String(input.inReplyTo).replace(/[\r\n]+/g, '').trim()}`] : []),
    `Subject: ${subject}`,
    'MIME-Version: 1.0',
    'Content-Type: text/plain; charset="UTF-8"',
    'Content-Transfer-Encoding: 8bit',
    '',
    String(input.body || '')
  ];
  const raw = lines.join('\r\n');
  return Buffer.from(raw, 'utf8').toString('base64').replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/g, '');
}

/**
 * Ejecutor de ActionOS para Google Workspace (Google Calendar + Gmail).
 */
export class GoogleWorkspaceExecutor implements IActionExecutor {
  public executorId = 'google_workspace';
  private static customFetch: GoogleFetchProvider | null = null;

  public static setFetchForTests(fetchFn: GoogleFetchProvider | null): void {
    this.customFetch = fetchFn;
  }

  private static async googleRequest<T>(
    url: string,
    opts: { method?: string; body?: unknown } = {}
  ): Promise<T> {
    const fetchFn = this.customFetch || globalThis.fetch;
    if (typeof fetchFn !== 'function') {
      throw new Error('Fetch no disponible en este runtime.');
    }

    const accessToken = await GoogleOAuthService.getValidAccessToken(fetchFn);
    const res = await fetchFn(url, {
      method: opts.method || 'GET',
      headers: {
        Authorization: `Bearer ${accessToken}`,
        'Content-Type': 'application/json'
      },
      ...(opts.body !== undefined ? { body: JSON.stringify(opts.body) } : {}),
      signal: AbortSignal.timeout(15_000)
    });

    if (res.status === 204) {
      return {} as T;
    }

    const rawText = await res.text();
    let parsed: Record<string, unknown> = {};
    try {
      parsed = rawText ? (JSON.parse(rawText) as Record<string, unknown>) : {};
    } catch {
      parsed = { message: rawText };
    }

    if (!res.ok) {
      const apiErr = (parsed.error as { message?: string } | undefined)?.message || String(parsed.message || res.statusText);
      if (res.status === 401) {
        throw new Error('Token de Google expirado o inválido. Reconecta Google Calendar & Gmail en el Marketplace.');
      }
      if (res.status === 403) {
        throw new Error(`Permiso denegado por Google API: ${apiErr}`);
      }
      if (res.status === 404) {
        throw new Error('Evento o mensaje no encontrado en tu cuenta de Google.');
      }
      throw new Error(`Error Google API (${res.status}): ${apiErr}`);
    }

    return parsed as T;
  }

  /**
   * Consulta próximos eventos de Google Calendar (usado tanto por la herramienta como por el vigilante de agenda).
   */
  public static async listUpcomingEvents(params: {
    timeMin?: string;
    timeMax?: string;
    query?: string;
    limit?: number;
  } = {}): Promise<{
    total: number;
    events: Array<{
      id: string;
      summary: string;
      start: string;
      end: string;
      location: string;
      description: string;
      htmlLink: string;
      status: string;
    }>;
  }> {
    const now = new Date();
    const minIso = params.timeMin ? new Date(params.timeMin).toISOString() : now.toISOString();
    const maxIso = params.timeMax
      ? new Date(params.timeMax).toISOString()
      : new Date(now.getTime() + 7 * 24 * 60 * 60 * 1000).toISOString();
    const maxResults = Math.max(1, Math.min(40, Number(params.limit) || 15));

    const url = new URL(`${GOOGLE_CALENDAR_API}/calendars/primary/events`);
    url.searchParams.set('singleEvents', 'true');
    url.searchParams.set('orderBy', 'startTime');
    url.searchParams.set('timeMin', minIso);
    url.searchParams.set('timeMax', maxIso);
    url.searchParams.set('maxResults', String(maxResults));
    if (params.query && String(params.query).trim()) {
      url.searchParams.set('q', String(params.query).trim());
    }

    const data = await this.googleRequest<{ items?: GoogleCalendarEventRecord[] }>(url.toString(), { method: 'GET' });
    const events = (data.items || []).map((ev) => ({
      id: ev.id || '',
      summary: ev.summary || '(Sin título)',
      start: ev.start?.dateTime || ev.start?.date || '',
      end: ev.end?.dateTime || ev.end?.date || '',
      location: ev.location || '',
      description: (ev.description || '').slice(0, 400),
      htmlLink: ev.htmlLink || '',
      status: ev.status || 'confirmed'
    }));

    return { total: events.length, events };
  }

  public async execute(action: IAction): Promise<Record<string, unknown>> {
    const params = (action.parameters || {}) as Record<string, unknown>;
    const op = String(params.operation || '').toLowerCase();

    switch (op) {
      case 'calendar_list': {
        return GoogleWorkspaceExecutor.listUpcomingEvents({
          timeMin: params.timeMin ? String(params.timeMin) : undefined,
          timeMax: params.timeMax ? String(params.timeMax) : undefined,
          query: params.query ? String(params.query) : undefined,
          limit: params.limit ? Number(params.limit) : undefined
        });
      }

      case 'calendar_create': {
        const summary = String(params.summary || params.title || '').trim();
        if (!summary) {
          throw new Error('Indica el título del evento o cita para Google Calendar.');
        }
        const startRaw = String(params.start || params.date || '').trim();
        const startObj = buildGoogleCalendarDateField(startRaw, 0);
        const durationMin = Math.max(15, Math.min(480, Number(params.durationMinutes) || 60));
        const endObj = params.end
          ? buildGoogleCalendarDateField(String(params.end), 0)
          : buildGoogleCalendarDateField(startRaw, durationMin);

        const reminderMin = Math.max(0, Math.min(1440, params.reminderMinutes !== undefined ? Number(params.reminderMinutes) : 30));
        const overrides =
          reminderMin > 10
            ? [
                { method: 'popup', minutes: reminderMin },
                { method: 'popup', minutes: 10 }
              ]
            : [{ method: 'popup', minutes: reminderMin }];

        const body: Record<string, unknown> = {
          summary,
          start: startObj,
          end: endObj,
          ...(params.description ? { description: String(params.description) } : {}),
          ...(params.location ? { location: String(params.location) } : {}),
          reminders: {
            useDefault: false,
            overrides
          }
        };

        const created = await GoogleWorkspaceExecutor.googleRequest<GoogleCalendarEventRecord>(
          `${GOOGLE_CALENDAR_API}/calendars/primary/events`,
          { method: 'POST', body }
        );

        return {
          created: true,
          id: created.id || '',
          summary: created.summary || summary,
          start: created.start?.dateTime || created.start?.date || startObj.dateTime || startObj.date,
          end: created.end?.dateTime || created.end?.date || endObj.dateTime || endObj.date,
          location: created.location || '',
          htmlLink: created.htmlLink || '',
          remindersMinutes: overrides.map((o) => o.minutes)
        };
      }

      case 'calendar_update': {
        const eventId = String(params.eventId || '').trim();
        if (!eventId) {
          throw new Error('Debes indicar el eventId del evento a actualizar.');
        }

        const patch: Record<string, unknown> = {};
        if (params.summary || params.title) {
          patch.summary = String(params.summary || params.title).trim();
        }
        if (params.description !== undefined) {
          patch.description = String(params.description);
        }
        if (params.location !== undefined) {
          patch.location = String(params.location);
        }
        if (params.start) {
          const startStr = String(params.start);
          patch.start = buildGoogleCalendarDateField(startStr, 0);
          patch.end = params.end
            ? buildGoogleCalendarDateField(String(params.end), 0)
            : buildGoogleCalendarDateField(startStr, Math.max(15, Number(params.durationMinutes) || 60));
        } else if (params.end) {
          patch.end = buildGoogleCalendarDateField(String(params.end), 0);
        }

        const updated = await GoogleWorkspaceExecutor.googleRequest<GoogleCalendarEventRecord>(
          `${GOOGLE_CALENDAR_API}/calendars/primary/events/${encodeURIComponent(eventId)}`,
          { method: 'PATCH', body: patch }
        );

        return {
          updated: true,
          id: updated.id || eventId,
          summary: updated.summary || '',
          start: updated.start?.dateTime || updated.start?.date || '',
          end: updated.end?.dateTime || updated.end?.date || '',
          htmlLink: updated.htmlLink || ''
        };
      }

      case 'calendar_delete': {
        const eventId = String(params.eventId || '').trim();
        if (!eventId) {
          throw new Error('Debes indicar el eventId del evento a cancelar.');
        }
        await GoogleWorkspaceExecutor.googleRequest(
          `${GOOGLE_CALENDAR_API}/calendars/primary/events/${encodeURIComponent(eventId)}`,
          { method: 'DELETE' }
        );
        return { deleted: true, eventId };
      }

      case 'gmail_search': {
        const maxResults = Math.max(1, Math.min(12, Number(params.limit) || 8));
        const url = new URL(`${GOOGLE_GMAIL_API}/messages`);
        url.searchParams.set('maxResults', String(maxResults));
        if (params.query && String(params.query).trim()) {
          url.searchParams.set('q', String(params.query).trim());
        }

        const listRes = await GoogleWorkspaceExecutor.googleRequest<{ messages?: Array<{ id: string }> }>(
          url.toString(),
          { method: 'GET' }
        );
        const ids = (listRes.messages || []).slice(0, maxResults);

        const summaries = await Promise.all(
          ids.map(async (m) => {
            const msg = await GoogleWorkspaceExecutor.googleRequest<GmailMessageRecord>(
              `${GOOGLE_GMAIL_API}/messages/${encodeURIComponent(m.id)}?format=metadata&metadataHeaders=Subject&metadataHeaders=From&metadataHeaders=Date`,
              { method: 'GET' }
            );
            const headers = msg.payload?.headers;
            return {
              id: msg.id || m.id,
              threadId: msg.threadId || '',
              subject: getHeaderValue(headers, 'Subject') || '(Sin asunto)',
              from: getHeaderValue(headers, 'From'),
              date: getHeaderValue(headers, 'Date'),
              snippet: msg.snippet || '',
              unread: Array.isArray(msg.labelIds) ? msg.labelIds.includes('UNREAD') : false
            };
          })
        );

        return { total: summaries.length, messages: summaries };
      }

      case 'gmail_read': {
        const messageId = String(params.messageId || '').trim();
        if (!messageId) {
          throw new Error('Debes indicar el messageId del correo a leer.');
        }

        const msg = await GoogleWorkspaceExecutor.googleRequest<GmailMessageRecord>(
          `${GOOGLE_GMAIL_API}/messages/${encodeURIComponent(messageId)}?format=full`,
          { method: 'GET' }
        );

        const extracted = { plain: '', html: '', attachments: [] as string[] };
        extractGmailBodyAndAttachments(msg.payload, extracted);
        const rawBody = extracted.plain || (extracted.html ? stripHtmlTags(extracted.html) : msg.snippet || '');
        const truncated = rawBody.length > MAX_EMAIL_BODY_CHARS;
        const body = truncated ? rawBody.slice(0, MAX_EMAIL_BODY_CHARS) + '\n... [Mensaje truncado]' : rawBody;
        const headers = msg.payload?.headers;

        return {
          id: msg.id || messageId,
          threadId: msg.threadId || '',
          subject: getHeaderValue(headers, 'Subject') || '(Sin asunto)',
          from: getHeaderValue(headers, 'From'),
          to: getHeaderValue(headers, 'To'),
          date: getHeaderValue(headers, 'Date'),
          body,
          truncated,
          attachments: extracted.attachments
        };
      }

      case 'gmail_create_draft': {
        const raw = buildRawGmailMessage({
          to: String(params.to || ''),
          subject: String(params.subject || ''),
          body: String(params.body || ''),
          cc: params.cc ? String(params.cc) : undefined,
          inReplyTo: params.inReplyTo ? String(params.inReplyTo) : undefined
        });

        const draftRes = await GoogleWorkspaceExecutor.googleRequest<{ id?: string; message?: { id?: string; threadId?: string } }>(
          `${GOOGLE_GMAIL_API}/drafts`,
          {
            method: 'POST',
            body: {
              message: {
                raw,
                ...(params.threadId ? { threadId: String(params.threadId) } : {})
              }
            }
          }
        );

        return {
          draftCreated: true,
          draftId: draftRes.id || '',
          messageId: draftRes.message?.id || '',
          to: String(params.to || ''),
          subject: String(params.subject || '')
        };
      }

      case 'gmail_send': {
        const raw = buildRawGmailMessage({
          to: String(params.to || ''),
          subject: String(params.subject || ''),
          body: String(params.body || ''),
          cc: params.cc ? String(params.cc) : undefined,
          inReplyTo: params.inReplyTo ? String(params.inReplyTo) : undefined
        });

        const sendRes = await GoogleWorkspaceExecutor.googleRequest<{ id?: string; threadId?: string }>(
          `${GOOGLE_GMAIL_API}/messages/send`,
          {
            method: 'POST',
            body: {
              raw,
              ...(params.threadId ? { threadId: String(params.threadId) } : {})
            }
          }
        );

        return {
          sent: true,
          messageId: sendRes.id || '',
          threadId: sendRes.threadId || '',
          to: String(params.to || ''),
          subject: String(params.subject || '')
        };
      }

      default:
        throw new Error(`Operación de Google Workspace no soportada: "${op}".`);
    }
  }
}
