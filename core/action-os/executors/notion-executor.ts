import { IActionExecutor, IAction } from '../contracts/types';
import { serviceRegistry } from '../../genesis-core/service-registry';

export type NotionFetchProvider = typeof fetch;
export type NotionTokenResolver = () => string;

interface ConfigManagerLike {
  get?: (key: string) => unknown;
}

interface NotionRichTextItem {
  plain_text?: string;
  text?: { content?: string };
}

interface NotionOptionItem {
  name?: string;
}

interface NotionPropertyValue {
  type?: string;
  title?: NotionRichTextItem[];
  rich_text?: NotionRichTextItem[];
  status?: { name?: string; options?: NotionOptionItem[] } | null;
  select?: { name?: string; options?: NotionOptionItem[] } | null;
  multi_select?: NotionOptionItem[] | { options?: NotionOptionItem[] };
  date?: { start?: string; end?: string | null } | null;
  checkbox?: boolean;
  number?: number | null;
  url?: string | null;
  email?: string | null;
  phone_number?: string | null;
  [key: string]: unknown;
}

interface NotionObjectRecord {
  id: string;
  object?: string;
  url?: string;
  last_edited_time?: string;
  title?: NotionRichTextItem[];
  properties?: Record<string, NotionPropertyValue>;
  parent?: { type?: string; database_id?: string; page_id?: string };
  name?: string;
  bot?: { workspace_name?: string };
  results?: NotionObjectRecord[];
  has_more?: boolean;
  message?: string;
  [key: string]: unknown;
}

interface NotionBlockData {
  rich_text?: NotionRichTextItem[];
  text?: NotionRichTextItem[];
  checked?: boolean;
  language?: string;
  title?: string;
}

interface NotionBlockRecord {
  type?: string;
  [key: string]: unknown;
}

interface NotionWriteBlock {
  object: 'block';
  type: string;
  [key: string]: unknown;
}

const NOTION_API_BASE = 'https://api.notion.com/v1';
const NOTION_API_VERSION = '2022-06-28';
const MAX_READ_CHARS = 14000;
const MAX_BLOCKS_PER_PAGE = 60;

/**
 * Extrae el UUID limpio (con guiones o 32 hex) desde un ID directo o una URL de Notion.
 */
export function extractNotionId(rawIdOrUrl: string): string {
  const input = String(rawIdOrUrl || '').trim();
  if (!input) {
    throw new Error('Debes indicar un pageId, databaseId o URL de Notion.');
  }

  const dashedMatch = /([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})/i.exec(input);
  if (dashedMatch) {
    return dashedMatch[1].toLowerCase();
  }

  const boundaryHexMatch = /(?:^|[^0-9a-f])([0-9a-f]{32})(?:$|[^0-9a-f])/i.exec(input);
  if (boundaryHexMatch) {
    const h = boundaryHexMatch[1].toLowerCase();
    return `${h.slice(0, 8)}-${h.slice(8, 12)}-${h.slice(12, 16)}-${h.slice(16, 20)}-${h.slice(20)}`;
  }

  throw new Error(`Identificador de Notion no válido: "${input}". Usa un ID o URL válida de Notion.`);
}

function richTextToPlain(richTextArr: unknown): string {
  if (!Array.isArray(richTextArr)) return '';
  return richTextArr
    .map((item) => {
      const entry = item as NotionRichTextItem | null | undefined;
      return entry?.plain_text || entry?.text?.content || '';
    })
    .join('');
}

function extractTitleFromNotionObject(obj: NotionObjectRecord | null | undefined): string {
  if (!obj) return 'Sin título';
  if (Array.isArray(obj.title)) {
    const t = richTextToPlain(obj.title).trim();
    if (t) return t;
  }
  const props = obj.properties || {};
  for (const key of Object.keys(props)) {
    const prop = props[key];
    if (prop?.type === 'title') {
      const t = richTextToPlain(prop.title).trim();
      if (t) return t;
    }
  }
  return 'Sin título';
}

function simplifyPropertyValue(prop: NotionPropertyValue | null | undefined): unknown {
  if (!prop || typeof prop !== 'object') return null;
  switch (prop.type) {
    case 'title':
      return richTextToPlain(prop.title);
    case 'rich_text':
      return richTextToPlain(prop.rich_text);
    case 'status':
      return prop.status?.name || null;
    case 'select':
      return prop.select?.name || null;
    case 'multi_select':
      return Array.isArray(prop.multi_select)
        ? prop.multi_select.map((s) => s?.name).filter((n): n is string => Boolean(n))
        : [];
    case 'date':
      if (!prop.date) return null;
      return prop.date.end ? `${prop.date.start} -> ${prop.date.end}` : prop.date.start;
    case 'checkbox':
      return Boolean(prop.checkbox);
    case 'number':
      return prop.number;
    case 'url':
      return prop.url;
    case 'email':
      return prop.email;
    case 'phone_number':
      return prop.phone_number;
    default:
      return undefined;
  }
}

function simplifyPropertiesMap(props: Record<string, NotionPropertyValue> | undefined): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  if (!props || typeof props !== 'object') return out;
  for (const [key, val] of Object.entries(props)) {
    const simplified = simplifyPropertyValue(val);
    if (simplified !== undefined && simplified !== '' && simplified !== null) {
      out[key] = simplified;
    }
  }
  return out;
}

function simplifyDatabaseSchema(
  props: Record<string, NotionPropertyValue> | undefined
): Array<{ name: string; type: string; options?: string[] }> {
  if (!props || typeof props !== 'object') return [];
  return Object.entries(props).map(([name, val]) => {
    const typeName = val?.type || 'unknown';
    const entry: { name: string; type: string; options?: string[] } = {
      name,
      type: typeName
    };
    const nested = val?.[typeName] as { options?: NotionOptionItem[] } | undefined;
    const rawOpts = nested?.options;
    if (Array.isArray(rawOpts) && rawOpts.length > 0) {
      entry.options = rawOpts
        .slice(0, 15)
        .map((o) => o?.name)
        .filter((n): n is string => Boolean(n));
    }
    return entry;
  });
}

function renderNotionBlockLine(block: NotionBlockRecord | null | undefined): string {
  if (!block || typeof block !== 'object' || !block.type) return '';
  const type = block.type;
  const data = block[type] as NotionBlockData | undefined;
  if (!data) return '';

  const text = richTextToPlain(data.rich_text || data.text || []);
  switch (type) {
    case 'heading_1':
      return `# ${text}`;
    case 'heading_2':
      return `## ${text}`;
    case 'heading_3':
      return `### ${text}`;
    case 'bulleted_list_item':
      return `- ${text}`;
    case 'numbered_list_item':
      return `1. ${text}`;
    case 'to_do':
      return `[${data.checked ? 'x' : ' '}] ${text}`;
    case 'quote':
    case 'callout':
      return `> ${text}`;
    case 'code':
      return `\`\`\`${data.language || ''}\n${text}\n\`\`\``;
    case 'divider':
      return '---';
    case 'child_page':
      return `[Subpágina] ${data.title || ''}`;
    case 'child_database':
      return `[Base de datos] ${data.title || ''}`;
    default:
      return text;
  }
}

/**
 * Convierte texto plano/markdown sencillo en bloques válidos de la API de Notion.
 */
export function buildNotionBlocksFromText(content: string): NotionWriteBlock[] {
  const lines = String(content || '')
    .replace(/\r\n/g, '\n')
    .split('\n')
    .map((l) => l.trimEnd())
    .filter((l) => l.trim().length > 0)
    .slice(0, 50);

  return lines.map((line) => {
    const trimmed = line.trim();
    if (trimmed.startsWith('### ')) {
      return {
        object: 'block',
        type: 'heading_3',
        heading_3: { rich_text: [{ type: 'text', text: { content: trimmed.slice(4).slice(0, 1900) } }] }
      };
    }
    if (trimmed.startsWith('## ')) {
      return {
        object: 'block',
        type: 'heading_2',
        heading_2: { rich_text: [{ type: 'text', text: { content: trimmed.slice(3).slice(0, 1900) } }] }
      };
    }
    if (trimmed.startsWith('# ')) {
      return {
        object: 'block',
        type: 'heading_1',
        heading_1: { rich_text: [{ type: 'text', text: { content: trimmed.slice(2).slice(0, 1900) } }] }
      };
    }
    if (/^-\s+\[( |x|X)\]\s+/.test(trimmed)) {
      const checked = /^-\s+\[(x|X)\]/i.test(trimmed);
      const body = trimmed.replace(/^-\s+\[( |x|X)\]\s+/i, '');
      return {
        object: 'block',
        type: 'to_do',
        to_do: { checked, rich_text: [{ type: 'text', text: { content: body.slice(0, 1900) } }] }
      };
    }
    if (trimmed.startsWith('- ') || trimmed.startsWith('* ')) {
      return {
        object: 'block',
        type: 'bulleted_list_item',
        bulleted_list_item: { rich_text: [{ type: 'text', text: { content: trimmed.slice(2).slice(0, 1900) } }] }
      };
    }
    return {
      object: 'block',
      type: 'paragraph',
      paragraph: { rich_text: [{ type: 'text', text: { content: trimmed.slice(0, 1900) } }] }
    };
  });
}

function buildTypedPropertyPayload(propSchema: NotionPropertyValue, value: unknown): Record<string, unknown> | undefined {
  if (!propSchema || value === undefined || value === null) return undefined;
  switch (propSchema.type) {
    case 'title':
      return { title: [{ type: 'text', text: { content: String(value).slice(0, 1900) } }] };
    case 'rich_text':
      return { rich_text: [{ type: 'text', text: { content: String(value).slice(0, 1900) } }] };
    case 'status':
      return { status: { name: String(value) } };
    case 'select':
      return { select: { name: String(value) } };
    case 'multi_select': {
      const items = Array.isArray(value)
        ? value.map((v) => ({ name: String(v) }))
        : String(value)
            .split(',')
            .map((v) => v.trim())
            .filter(Boolean)
            .map((name) => ({ name }));
      return { multi_select: items };
    }
    case 'date': {
      const dateObj = typeof value === 'object' && value !== null ? (value as { start?: unknown; end?: unknown }) : null;
      const start = dateObj?.start ? String(dateObj.start) : String(value);
      const end = dateObj?.end ? String(dateObj.end) : undefined;
      return { date: end ? { start, end } : { start } };
    }
    case 'checkbox':
      return { checkbox: Boolean(value === true || value === 'true' || value === 1) };
    case 'number': {
      const num = Number(value);
      return Number.isFinite(num) ? { number: num } : undefined;
    }
    case 'url':
      return { url: String(value) };
    case 'email':
      return { email: String(value) };
    default:
      return undefined;
  }
}

/**
 * Construye propiedades compatibles con el esquema real de una base de datos de Notion,
 * evitando asumir nombres fijos como "Name" o "Date".
 */
function buildDatabasePropertiesPayload(
  dbPropertiesSchema: Record<string, NotionPropertyValue>,
  args: {
    title?: string;
    date?: string;
    status?: string;
    tags?: string[] | string;
    completed?: boolean;
    properties?: Record<string, unknown>;
  }
): Record<string, unknown> {
  const payload: Record<string, unknown> = {};
  const schema = dbPropertiesSchema || {};
  const entries = Object.entries(schema);

  if (args.title !== undefined) {
    const titleEntry = entries.find(([, v]) => v?.type === 'title');
    const titleKey = titleEntry ? titleEntry[0] : 'Name';
    payload[titleKey] = {
      title: [{ type: 'text', text: { content: String(args.title || 'Sin título').slice(0, 1900) } }]
    };
  }

  if (args.date) {
    const dateEntry = entries.find(([, v]) => v?.type === 'date');
    if (dateEntry) {
      payload[dateEntry[0]] = { date: { start: String(args.date).trim() } };
    }
  }

  if (args.status) {
    const statusEntry =
      entries.find(([, v]) => v?.type === 'status') ||
      entries.find(([name, v]) => v?.type === 'select' && /estado|status|stage|fase/i.test(name)) ||
      entries.find(([, v]) => v?.type === 'select');
    if (statusEntry) {
      const [colName, colDef] = statusEntry;
      payload[colName] = buildTypedPropertyPayload(colDef, args.status);
    }
  }

  if (args.tags) {
    const multiEntry = entries.find(([, v]) => v?.type === 'multi_select');
    if (multiEntry) {
      payload[multiEntry[0]] = buildTypedPropertyPayload(multiEntry[1], args.tags);
    }
  }

  if (typeof args.completed === 'boolean') {
    const checkboxEntry = entries.find(([, v]) => v?.type === 'checkbox');
    if (checkboxEntry) {
      payload[checkboxEntry[0]] = { checkbox: args.completed };
    }
  }

  if (args.properties && typeof args.properties === 'object') {
    for (const [colName, colVal] of Object.entries(args.properties)) {
      const matched = entries.find(([k]) => k.toLowerCase() === colName.toLowerCase());
      if (matched) {
        const built = buildTypedPropertyPayload(matched[1], colVal);
        if (built) payload[matched[0]] = built;
      }
    }
  }

  return payload;
}

/**
 * Ejecutor de ActionOS para Notion Sync (búsqueda, lectura, consultas de bases y creación/edición).
 */
export class NotionExecutor implements IActionExecutor {
  public executorId = 'notion';
  private static customFetch: NotionFetchProvider | null = null;
  private static tokenResolver: NotionTokenResolver | null = null;

  public static setFetchForTests(fetchFn: NotionFetchProvider | null): void {
    this.customFetch = fetchFn;
  }

  public static setTokenResolverForTests(resolver: NotionTokenResolver | null): void {
    this.tokenResolver = resolver;
  }

  public static resolveConfiguredToken(): string {
    if (NotionExecutor.tokenResolver) {
      return String(NotionExecutor.tokenResolver() || '').trim();
    }
    try {
      const cfgMgr = serviceRegistry.get<ConfigManagerLike>('core:config-manager');
      const enabled = cfgMgr?.get?.('notionEnabled');
      const token = String(cfgMgr?.get?.('notionToken') || '').trim();
      if (enabled === false && token) {
        return '';
      }
      return token;
    } catch {
      return '';
    }
  }

  public static async testConnection(
    token: string,
    fetchOverride?: NotionFetchProvider
  ): Promise<{
    ok: boolean;
    botName?: string;
    workspaceName?: string;
    accessibleCount?: number;
    sampleItems?: Array<{ id: string; object: string; title: string }>;
    error?: string;
  }> {
    const cleanToken = String(token || '').trim();
    if (!cleanToken) {
      return { ok: false, error: 'Introduce un token de integración de Notion.' };
    }
    const fetchFn = fetchOverride || NotionExecutor.customFetch || globalThis.fetch;
    if (typeof fetchFn !== 'function') {
      return { ok: false, error: 'Fetch no disponible para conectar con Notion.' };
    }

    try {
      const meData = await NotionExecutor.request(cleanToken, '/users/me', { method: 'GET' }, fetchFn);
      let sampleItems: Array<{ id: string; object: string; title: string }> = [];
      try {
        const searchData = await NotionExecutor.request(
          cleanToken,
          '/search',
          { method: 'POST', body: { page_size: 8 } },
          fetchFn
        );
        sampleItems = (searchData?.results || []).map((item) => ({
          id: item.id,
          object: item.object || 'page',
          title: extractTitleFromNotionObject(item)
        }));
      } catch {}

      return {
        ok: true,
        botName: meData?.name || 'Alpha Notion Bot',
        workspaceName: meData?.bot?.workspace_name || 'Workspace de Notion',
        accessibleCount: sampleItems.length,
        sampleItems
      };
    } catch (err: unknown) {
      const message = err instanceof Error ? err.message : 'No se pudo verificar el token en Notion.';
      return { ok: false, error: message };
    }
  }

  private static async request(
    token: string,
    apiPath: string,
    opts: { method?: string; body?: unknown } = {},
    fetchOverride?: NotionFetchProvider
  ): Promise<NotionObjectRecord> {
    const fetchFn = fetchOverride || NotionExecutor.customFetch || globalThis.fetch;
    if (typeof fetchFn !== 'function') {
      throw new Error('Fetch no disponible en este runtime.');
    }

    const res = await fetchFn(`${NOTION_API_BASE}${apiPath}`, {
      method: opts.method || 'GET',
      headers: {
        Authorization: `Bearer ${token}`,
        'Notion-Version': NOTION_API_VERSION,
        'Content-Type': 'application/json'
      },
      ...(opts.body !== undefined ? { body: JSON.stringify(opts.body) } : {}),
      signal: AbortSignal.timeout(15000)
    });

    const rawText = await res.text();
    let parsed: NotionObjectRecord = { id: '' };
    try {
      parsed = rawText ? (JSON.parse(rawText) as NotionObjectRecord) : { id: '' };
    } catch {
      parsed = { id: '', message: rawText };
    }

    if (!res.ok) {
      if (res.status === 401) {
        throw new Error('Token de Notion inválido o revocado. Reconecta Notion Sync en el Marketplace.');
      }
      if (res.status === 403) {
        throw new Error('Permisos insuficientes en Notion. Verifica las capacidades de tu integración.');
      }
      if (res.status === 404) {
        throw new Error(
          'Recurso no encontrado en Notion. Recuerda compartir esa página o base de datos con tu integración ("Connections").'
        );
      }
      if (res.status === 429) {
        throw new Error('Notion aplicó límite temporal de peticiones (HTTP 429). Inténtalo en unos segundos.');
      }
      throw new Error(`Error Notion (${res.status}): ${parsed?.message || res.statusText}`);
    }

    return parsed;
  }

  public async execute(action: IAction): Promise<Record<string, unknown>> {
    const token = NotionExecutor.resolveConfiguredToken();
    if (!token) {
      throw new Error('Notion Sync no está conectado. Actívalo e introduce tu token en Marketplace -> Notion Sync.');
    }

    const params = (action.parameters || {}) as Record<string, unknown>;
    const op = String(params.operation || 'search').toLowerCase();

    switch (op) {
      case 'search': {
        const body: Record<string, unknown> = {
          page_size: Math.max(1, Math.min(25, Number(params.limit) || 12))
        };
        if (params.query && String(params.query).trim()) {
          body.query = String(params.query).trim();
        }
        if (params.filter === 'page' || params.filter === 'database') {
          body.filter = { value: params.filter, property: 'object' };
        }
        const data = await NotionExecutor.request(token, '/search', { method: 'POST', body });
        return {
          total: Array.isArray(data.results) ? data.results.length : 0,
          results: (data.results || []).map((item) => ({
            id: item.id,
            object: item.object || 'page',
            title: extractTitleFromNotionObject(item),
            url: item.url || '',
            lastEditedTime: item.last_edited_time || '',
            ...(item.object === 'database' ? { schema: simplifyDatabaseSchema(item.properties) } : {})
          }))
        };
      }

      case 'read_page': {
        const pageId = extractNotionId(String(params.pageId || params.url || ''));
        const [page, children] = await Promise.all([
          NotionExecutor.request(token, `/pages/${pageId}`, { method: 'GET' }),
          NotionExecutor.request(token, `/blocks/${pageId}/children?page_size=${MAX_BLOCKS_PER_PAGE}`, { method: 'GET' })
        ]);
        const childBlocks = (children.results || []) as NotionBlockRecord[];
        const lines = childBlocks.map(renderNotionBlockLine).filter(Boolean);
        let content = lines.join('\n');
        let truncated = false;
        if (content.length > MAX_READ_CHARS) {
          content = content.slice(0, MAX_READ_CHARS) + '\n... [Contenido truncado]';
          truncated = true;
        }
        return {
          id: page.id,
          title: extractTitleFromNotionObject(page),
          url: page.url || '',
          properties: simplifyPropertiesMap(page.properties),
          content,
          truncated,
          hasMoreBlocks: Boolean(children.has_more)
        };
      }

      case 'query_database': {
        const databaseId = extractNotionId(String(params.databaseId || params.url || ''));
        const pageSize = Math.max(1, Math.min(50, Number(params.limit) || 20));
        const [dbInfo, queryRes] = await Promise.all([
          NotionExecutor.request(token, `/databases/${databaseId}`, { method: 'GET' }),
          NotionExecutor.request(token, `/databases/${databaseId}/query`, {
            method: 'POST',
            body: { page_size: pageSize }
          })
        ]);
        return {
          databaseId: dbInfo.id,
          databaseTitle: extractTitleFromNotionObject(dbInfo),
          schema: simplifyDatabaseSchema(dbInfo.properties),
          items: (queryRes.results || []).map((row) => ({
            id: row.id,
            title: extractTitleFromNotionObject(row),
            url: row.url || '',
            properties: simplifyPropertiesMap(row.properties)
          })),
          hasMore: Boolean(queryRes.has_more)
        };
      }

      case 'create_item': {
        const parentId = extractNotionId(String(params.parentId || params.databaseId || params.pageId || ''));
        let parentType = params.parentType === 'page' ? 'page' : params.parentType === 'database' ? 'database' : '';

        let dbSchema: Record<string, NotionPropertyValue> | null = null;
        if (!parentType || parentType === 'database') {
          try {
            const dbInfo = await NotionExecutor.request(token, `/databases/${parentId}`, { method: 'GET' });
            if (dbInfo?.object === 'database') {
              parentType = 'database';
              dbSchema = dbInfo.properties || {};
            }
          } catch (err: unknown) {
            if (parentType === 'database') throw err;
            parentType = 'page';
          }
        }

        const children = params.content ? buildNotionBlocksFromText(String(params.content)) : [];
        let body: Record<string, unknown>;

        if (parentType === 'database') {
          const properties = buildDatabasePropertiesPayload(dbSchema || {}, {
            title: String(params.title || 'Nuevo elemento'),
            date: params.date ? String(params.date) : undefined,
            status: params.status ? String(params.status) : undefined,
            tags: params.tags as string[] | string | undefined,
            completed: typeof params.completed === 'boolean' ? params.completed : undefined,
            properties: params.properties as Record<string, unknown> | undefined
          });
          body = {
            parent: { database_id: parentId },
            properties,
            ...(children.length > 0 ? { children } : {})
          };
        } else {
          body = {
            parent: { page_id: parentId },
            properties: {
              title: {
                title: [{ type: 'text', text: { content: String(params.title || 'Nueva nota').slice(0, 1900) } }]
              }
            },
            ...(children.length > 0 ? { children } : {})
          };
        }

        const created = await NotionExecutor.request(token, '/pages', { method: 'POST', body });
        return {
          created: true,
          id: created.id,
          parentType,
          title: extractTitleFromNotionObject(created),
          url: created.url || ''
        };
      }

      case 'update_page': {
        const pageId = extractNotionId(String(params.pageId || params.url || ''));
        const existingPage = await NotionExecutor.request(token, `/pages/${pageId}`, { method: 'GET' });

        let schemaToUse: Record<string, NotionPropertyValue> = existingPage.properties || {};
        if (existingPage?.parent?.type === 'database_id' && existingPage.parent.database_id) {
          try {
            const dbInfo = await NotionExecutor.request(token, `/databases/${existingPage.parent.database_id}`, {
              method: 'GET'
            });
            if (dbInfo?.properties) schemaToUse = dbInfo.properties;
          } catch {}
        }

        const propPatch = buildDatabasePropertiesPayload(schemaToUse, {
          title: params.title !== undefined ? String(params.title) : undefined,
          date: params.date ? String(params.date) : undefined,
          status: params.status ? String(params.status) : undefined,
          tags: params.tags as string[] | string | undefined,
          completed: typeof params.completed === 'boolean' ? params.completed : undefined,
          properties: params.properties as Record<string, unknown> | undefined
        });

        let updatedPage = existingPage;
        if (Object.keys(propPatch).length > 0 || typeof params.archived === 'boolean') {
          updatedPage = await NotionExecutor.request(token, `/pages/${pageId}`, {
            method: 'PATCH',
            body: {
              ...(Object.keys(propPatch).length > 0 ? { properties: propPatch } : {}),
              ...(typeof params.archived === 'boolean' ? { archived: params.archived } : {})
            }
          });
        }

        let appendedBlocksCount = 0;
        if (params.appendContent && String(params.appendContent).trim()) {
          const blocks = buildNotionBlocksFromText(String(params.appendContent));
          if (blocks.length > 0) {
            await NotionExecutor.request(token, `/blocks/${pageId}/children`, {
              method: 'PATCH',
              body: { children: blocks }
            });
            appendedBlocksCount = blocks.length;
          }
        }

        return {
          updated: true,
          id: updatedPage.id,
          title: extractTitleFromNotionObject(updatedPage),
          url: updatedPage.url || '',
          appendedBlocksCount
        };
      }

      default:
        throw new Error(`Operación de Notion no soportada: "${op}".`);
    }
  }
}
