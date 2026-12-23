import * as fs from 'fs';
import * as path from 'path';
import { resolveSafeWorkspacePath } from '../../security-os';

export type HtmlToPdfRenderFn = (
  sanitizedHtml: string,
  options: {
    pageSize?: 'A4' | 'Letter' | 'Custom';
    pageWidthPt?: number;
    pageHeightPt?: number;
    landscape?: boolean;
  }
) => Promise<Buffer>;

export interface IPdfHtmlTemplateRecord {
  name: string;
  description?: string;
  pageSize: 'A4' | 'Letter' | 'Custom';
  pageWidthPt?: number;
  pageHeightPt?: number;
  landscape?: boolean;
  html: string;
  assetPaths: string[];
  sourcePdfPath?: string;
  createdAt: string;
  updatedAt: string;
}

const MAX_ASSET_BYTES = 6 * 1024 * 1024;
const ALLOWED_RASTER_MIMES: Record<string, string> = {
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.webp': 'image/webp'
};

function escapeHtml(raw: unknown): string {
  return String(raw ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

export function sanitizePdfTemplateName(rawName: string): string {
  const clean = String(rawName || '')
    .trim()
    .replace(/[^a-zA-Z0-9_-]+/g, '_')
    .replace(/^_+|_+$/g, '')
    .slice(0, 64);
  if (!clean) {
    throw new Error('Nombre de plantilla PDF inválido. Usa letras, números, guiones o guion bajo.');
  }
  return clean;
}

function buildSafeAssetDataUriMap(
  workspaceRoot: string,
  assetPaths: string[] | undefined,
  authorizedRoots?: string[],
  authorizedReadFiles?: string[]
): Map<string, string> {
  const map = new Map<string, string>();
  const list = Array.isArray(assetPaths) ? assetPaths : [];

  for (const rawCandidate of list) {
    if (typeof rawCandidate !== 'string' || !rawCandidate.trim()) continue;
    const candidate = rawCandidate.trim();
    try {
      const checked = resolveSafeWorkspacePath({
        targetPath: candidate,
        workspacePath: workspaceRoot,
        authorizedRoots,
        authorizedReadFiles,
        operation: 'read'
      });
      if (!fs.existsSync(checked.canonicalPath)) continue;
      const stat = fs.statSync(checked.canonicalPath);
      if (!stat.isFile() || stat.size > MAX_ASSET_BYTES) continue;

      const ext = path.extname(checked.canonicalPath).toLowerCase();
      const mime = ALLOWED_RASTER_MIMES[ext];
      if (!mime) continue;

      const dataUri = `data:${mime};base64,${fs.readFileSync(checked.canonicalPath).toString('base64')}`;
      const baseName = path.basename(checked.canonicalPath);
      map.set(candidate.toLowerCase(), dataUri);
      map.set(candidate.replace(/\\/g, '/').toLowerCase(), dataUri);
      map.set(checked.canonicalPath.replace(/\\/g, '/').toLowerCase(), dataUri);
      map.set(baseName.toLowerCase(), dataUri);
      map.set(`alpha-asset://${baseName.toLowerCase()}`, dataUri);
    } catch {
      // Omitir rutas bloqueadas o no autorizadas sin fallar toda la plantilla
    }
  }

  return map;
}

function resolveAuthorizedImageSrc(
  rawSrc: string,
  assetDataMap: Map<string, string>,
  workspaceRoot: string,
  authorizedRoots?: string[],
  authorizedReadFiles?: string[]
): string {
  const clean = String(rawSrc || '').trim();
  if (!clean) return '';

  // Permitir únicamente imágenes raster inline seguras
  if (/^data:image\/(?:png|jpeg|jpg|webp);base64,[A-Za-z0-9+/=\s]+$/i.test(clean)) {
    return clean.replace(/\s+/g, '');
  }

  // Bloquear esquemas peligrosos o externos
  if (/^(?:https?:|ftp:|javascript:|vbscript:|file:|blob:|ws:|wss:|data:)/i.test(clean) && !/^alpha-asset:\/\//i.test(clean)) {
    return '';
  }

  const normalized = clean.replace(/\\/g, '/').toLowerCase();
  const baseKey = path.posix.basename(normalized);
  if (assetDataMap.has(normalized)) return assetDataMap.get(normalized)!;
  if (assetDataMap.has(baseKey)) return assetDataMap.get(baseKey)!;
  if (clean.startsWith('alpha-asset://') && assetDataMap.has(normalized)) {
    return assetDataMap.get(normalized)!;
  }

  // Intentar resolver ruta relativa dentro del workspace si es imagen raster segura
  if (!path.isAbsolute(clean) && !clean.includes('..')) {
    try {
      const checked = resolveSafeWorkspacePath({
        targetPath: clean,
        workspacePath: workspaceRoot,
        authorizedRoots,
        authorizedReadFiles,
        operation: 'read'
      });
      if (fs.existsSync(checked.canonicalPath)) {
        const stat = fs.statSync(checked.canonicalPath);
        const ext = path.extname(checked.canonicalPath).toLowerCase();
        const mime = ALLOWED_RASTER_MIMES[ext];
        if (stat.isFile() && stat.size <= MAX_ASSET_BYTES && mime) {
          return `data:${mime};base64,${fs.readFileSync(checked.canonicalPath).toString('base64')}`;
        }
      }
    } catch {
      return '';
    }
  }

  return '';
}

/**
 * Sanea un documento HTML/CSS antes de renderizarlo a PDF en Chromium (Electron):
 * elimina scripts, handlers inline, etiquetas activas y peticiones externas/locales arbitrarias,
 * e incrusta los logos/activos autorizados como Data URIs seguros.
 */
export async function sanitizeHtmlForPdfRender(
  rawHtml: string,
  options: {
    workspaceRoot: string;
    authorizedRoots?: string[];
    authorizedReadFiles?: string[];
    assetPaths?: string[];
    pageSize?: 'A4' | 'Letter' | 'Custom';
    pageWidthPt?: number;
    pageHeightPt?: number;
    landscape?: boolean;
  }
): Promise<string> {
  const input = String(rawHtml || '').trim();
  if (!input) {
    throw new Error('El contenido HTML para generar el PDF está vacío.');
  }

  const assetDataMap = buildSafeAssetDataUriMap(
    options.workspaceRoot,
    options.assetPaths,
    options.authorizedRoots,
    options.authorizedReadFiles
  );

  let safe = input
    // 1. Eliminar etiquetas activas o peligrosas
    .replace(/<script\b[^>]*>[\s\S]*?<\/script>/gi, '')
    .replace(/<script\b[^>]*\/?>/gi, '')
    .replace(/<(?:iframe|frame|frameset|object|embed|applet|base|noscript|foreignObject)\b[^>]*>[\s\S]*?<\/(?:iframe|frame|frameset|object|embed|applet|base|noscript|foreignObject)>/gi, '')
    .replace(/<(?:iframe|frame|frameset|object|embed|applet|base|meta\s+http-equiv|link|foreignObject)\b[^>]*\/?>/gi, '')
    // 2. Eliminar atributos de evento JavaScript (onclick, onload, onerror...)
    .replace(/\son[a-z]+\s*=\s*(?:"[^"]*"|'[^']*'|[^\s>]+)/gi, '')
    // 3. Bloquear href/action/xlink peligrosos y CSS expression()
    .replace(/\b(?:javascript|vbscript):/gi, 'blocked:')
    .replace(/(<(?:use|image)\b[^>]*?\b(?:xlink:href|href)\s*=\s*)(?:"([^"]*)"|'([^']*)')([^>]*>)/gi, (_m, p1: string, d: string | undefined, s: string | undefined, p4: string) => {
      const val = (d ?? s ?? '').trim();
      if (/^#[A-Za-z0-9_-]+$/.test(val)) return `${p1}"${val}"${p4}`;
      const resolved = resolveAuthorizedImageSrc(val, assetDataMap, options.workspaceRoot, options.authorizedRoots, options.authorizedReadFiles);
      return `${p1}"${resolved}"${p4}`;
    })
    .replace(/expression\s*\([^)]*\)/gi, 'none');

  // 4. Sanitizar src en <img> e incrustar assets autorizados en Base64
  safe = safe.replace(
    /(<img\b[^>]*?\bsrc\s*=\s*)(?:"([^"]*)"|'([^']*)')([^>]*>)/gi,
    (_m, prefix: string, dbl: string | undefined, sgl: string | undefined, suffix: string) => {
      const rawSrc = dbl !== undefined ? dbl : sgl || '';
      const resolved = resolveAuthorizedImageSrc(
        rawSrc,
        assetDataMap,
        options.workspaceRoot,
        options.authorizedRoots,
        options.authorizedReadFiles
      );
      return `${prefix}"${resolved}"${suffix}`;
    }
  );

  // 5. Sanitizar url(...) en estilos CSS para impedir llamadas externas o file://
  safe = safe.replace(
    /url\(\s*(?:"([^"]*)"|'([^']*)'|([^)]*))\s*\)/gi,
    (_m, q1: string | undefined, q2: string | undefined, bare: string | undefined) => {
      const rawUrl = (q1 ?? q2 ?? bare ?? '').trim();
      const resolved = resolveAuthorizedImageSrc(
        rawUrl,
        assetDataMap,
        options.workspaceRoot,
        options.authorizedRoots,
        options.authorizedReadFiles
      );
      return resolved ? `url("${resolved}")` : 'none';
    }
  );

  const hasCustomPt =
    Number.isFinite(Number(options.pageWidthPt)) &&
    Number.isFinite(Number(options.pageHeightPt)) &&
    Number(options.pageWidthPt) > 72 &&
    Number(options.pageHeightPt) > 72;
  const pageSizeCss = hasCustomPt
    ? `${Math.round(Number(options.pageWidthPt) * 100) / 100}pt ${Math.round(Number(options.pageHeightPt) * 100) / 100}pt`
    : `${options.pageSize === 'Letter' ? 'Letter' : 'A4'}${options.landscape ? ' landscape' : ''}`;
  const basePrintCss = `<style id="alpha-pdf-print-base">
@page { size: ${pageSizeCss}; margin: 0; }
html, body { margin: 0; padding: 0; -webkit-font-smoothing: antialiased; text-rendering: geometricPrecision; font-synthesis: weight style; }
* { -webkit-print-color-adjust: exact !important; print-color-adjust: exact !important; box-sizing: border-box; }
</style>`;

  if (/<html\b/i.test(safe)) {
    if (/<head\b[^>]*>/i.test(safe)) {
      return safe.replace(/<head\b[^>]*>/i, (m) => `${m}\n${basePrintCss}`);
    }
    return safe.replace(/<html\b[^>]*>/i, (m) => `${m}\n<head><meta charset="utf-8" />${basePrintCss}</head>`);
  }

  return `<!DOCTYPE html>
<html lang="es">
<head>
  <meta charset="utf-8" />
  ${basePrintCss}
  <style>
    body { margin: 0; font-family: Arial, Helvetica, sans-serif; color: #111827; background: #ffffff; }
  </style>
</head>
<body>
${safe}
</body>
</html>`;
}

/**
 * Interpola de forma segura variables escalares `{{clave}}` y bucles repetibles
 * `{{#items}}...{{/items}}` (alias `lines` / `rows`) escapando HTML para evitar XSS.
 */
export function renderHtmlTemplateWithData(
  templateHtml: string,
  data?: {
    variables?: Record<string, string | number | boolean | null>;
    lineItems?: Array<Record<string, string | number | boolean | null>>;
  }
): string {
  let out = String(templateHtml || '');
  const items = Array.isArray(data?.lineItems) ? data!.lineItems! : [];

  out = out.replace(
    /\{\{#(items|lines|rows)\}\}([\s\S]*?)\{\{\/\1\}\}/gi,
    (_m, _tag: string, blockTemplate: string) => {
      if (items.length === 0) return '';
      return items
        .map((row, idx) => {
          let renderedRow = blockTemplate;
          renderedRow = renderedRow.replace(/\{\{\s*@index1\s*\}\}/g, String(idx + 1));
          renderedRow = renderedRow.replace(/\{\{\s*@index\s*\}\}/g, String(idx));
          if (row && typeof row === 'object') {
            renderedRow = renderedRow.replace(/\{\{\s*([a-zA-Z0-9_.-]+)\s*\}\}/g, (_vm, key: string) => {
              return key in row ? escapeHtml(row[key]) : '';
            });
          }
          return renderedRow;
        })
        .join('\n');
    }
  );

  const vars = data?.variables && typeof data.variables === 'object' ? data.variables : {};
  out = out.replace(/\{\{\s*([a-zA-Z0-9_.-]+)\s*\}\}/g, (full, key: string) => {
    if (Object.prototype.hasOwnProperty.call(vars, key)) {
      return escapeHtml(vars[key]);
    }
    return full;
  });

  return out;
}

export class OfficeHtmlPdfRenderer {
  private static renderer: HtmlToPdfRenderFn | null = null;

  public static setPdfRenderer(fn: HtmlToPdfRenderFn | null): void {
    this.renderer = fn;
  }

  public static hasRenderer(): boolean {
    return typeof this.renderer === 'function';
  }

  public static async renderHtmlToPdf(
    rawHtml: string,
    options: {
      workspaceRoot: string;
      authorizedRoots?: string[];
      authorizedReadFiles?: string[];
      assetPaths?: string[];
      pageSize?: 'A4' | 'Letter' | 'Custom';
      pageWidthPt?: number;
      pageHeightPt?: number;
      landscape?: boolean;
    }
  ): Promise<{ pdfBuffer: Buffer; sanitizedHtml: string }> {
    const sanitizedHtml = await sanitizeHtmlForPdfRender(rawHtml, options);
    if (!this.renderer) {
      throw new Error(
        'El motor de renderizado HTML a PDF (Electron printToPDF) no está inicializado en este proceso.'
      );
    }
    const pdfBuffer = await this.renderer(sanitizedHtml, {
      pageSize: options.pageSize || 'A4',
      pageWidthPt: options.pageWidthPt,
      pageHeightPt: options.pageHeightPt,
      landscape: Boolean(options.landscape)
    });
    if (!Buffer.isBuffer(pdfBuffer) || pdfBuffer.length === 0) {
      throw new Error('El renderizador HTML a PDF devolvió un buffer vacío.');
    }
    return { pdfBuffer, sanitizedHtml };
  }

  public static saveTemplate(
    workspaceRoot: string,
    templateName: string,
    payload: {
      html: string;
      assetPaths?: string[];
      pageSize?: 'A4' | 'Letter' | 'Custom';
      pageWidthPt?: number;
      pageHeightPt?: number;
      landscape?: boolean;
      sourcePdfPath?: string;
      description?: string;
    },
    authorizedRoots?: string[]
  ): { name: string; path: string } {
    const safeName = sanitizePdfTemplateName(templateName);
    const relPath = path.posix.join('.alpha-templates', 'pdf', `${safeName}.json`);
    const outPath = resolveSafeWorkspacePath({
      targetPath: relPath,
      workspacePath: workspaceRoot,
      authorizedRoots,
      operation: 'write'
    });
    fs.mkdirSync(path.dirname(outPath.canonicalPath), { recursive: true });

    const existingCreatedAt = (() => {
      try {
        if (fs.existsSync(outPath.canonicalPath)) {
          const prev = JSON.parse(fs.readFileSync(outPath.canonicalPath, 'utf8'));
          return typeof prev?.createdAt === 'string' ? prev.createdAt : undefined;
        }
      } catch {}
      return undefined;
    })();

    const now = new Date().toISOString();
    const record: IPdfHtmlTemplateRecord = {
      name: safeName,
      description: typeof payload.description === 'string' ? payload.description.slice(0, 300) : undefined,
      pageSize:
        payload.pageSize === 'Letter'
          ? 'Letter'
          : payload.pageSize === 'Custom'
            ? 'Custom'
            : 'A4',
      ...(Number.isFinite(Number(payload.pageWidthPt)) && Number(payload.pageWidthPt) > 72
        ? { pageWidthPt: Number(payload.pageWidthPt) }
        : {}),
      ...(Number.isFinite(Number(payload.pageHeightPt)) && Number(payload.pageHeightPt) > 72
        ? { pageHeightPt: Number(payload.pageHeightPt) }
        : {}),
      landscape: Boolean(payload.landscape),
      html: String(payload.html || ''),
      assetPaths: Array.isArray(payload.assetPaths)
        ? payload.assetPaths.filter((p) => typeof p === 'string' && p.trim().length > 0)
        : [],
      sourcePdfPath: typeof payload.sourcePdfPath === 'string' ? payload.sourcePdfPath : undefined,
      createdAt: existingCreatedAt || now,
      updatedAt: now
    };

    fs.writeFileSync(outPath.canonicalPath, JSON.stringify(record, null, 2), 'utf8');
    return { name: safeName, path: outPath.canonicalPath };
  }

  public static loadTemplate(
    workspaceRoot: string,
    templateNameOrPath: string,
    authorizedRoots?: string[],
    authorizedReadFiles?: string[]
  ): IPdfHtmlTemplateRecord {
    const raw = String(templateNameOrPath || '').trim();
    if (!raw) {
      throw new Error('Debes indicar templateName o templatePath para cargar la plantilla PDF.');
    }

    const looksLikeNamed =
      !raw.includes('/') && !raw.includes('\\') && !raw.toLowerCase().endsWith('.html') && !raw.toLowerCase().endsWith('.json');
    const target = looksLikeNamed
      ? path.posix.join('.alpha-templates', 'pdf', `${sanitizePdfTemplateName(raw)}.json`)
      : raw;

    const checked = resolveSafeWorkspacePath({
      targetPath: target,
      workspacePath: workspaceRoot,
      authorizedRoots,
      authorizedReadFiles,
      operation: 'read'
    });

    if (!fs.existsSync(checked.canonicalPath)) {
      throw new Error(`La plantilla PDF no existe: ${raw}`);
    }

    const content = fs.readFileSync(checked.canonicalPath, 'utf8');
    if (checked.canonicalPath.toLowerCase().endsWith('.json')) {
      const parsed = JSON.parse(content) as IPdfHtmlTemplateRecord;
      if (!parsed || typeof parsed.html !== 'string') {
        throw new Error(`La plantilla PDF "${raw}" es inválida o no contiene HTML.`);
      }
      return parsed;
    }

    return {
      name: path.basename(checked.canonicalPath, path.extname(checked.canonicalPath)),
      pageSize: 'A4',
      landscape: false,
      html: content,
      assetPaths: [],
      createdAt: new Date().toISOString(),
      updatedAt: new Date().toISOString()
    };
  }

  public static listTemplates(
    workspaceRoot: string,
    authorizedRoots?: string[]
  ): Array<{ name: string; description?: string; pageSize: string; updatedAt: string; assetPaths: string[] }> {
    try {
      const dirChecked = resolveSafeWorkspacePath({
        targetPath: path.posix.join('.alpha-templates', 'pdf'),
        workspacePath: workspaceRoot,
        authorizedRoots,
        operation: 'list'
      });
      if (!fs.existsSync(dirChecked.canonicalPath)) return [];
      const files = fs.readdirSync(dirChecked.canonicalPath).filter((f) => f.endsWith('.json'));
      const results: Array<{ name: string; description?: string; pageSize: string; updatedAt: string; assetPaths: string[] }> = [];
      for (const file of files) {
        try {
          const parsed = JSON.parse(
            fs.readFileSync(path.join(dirChecked.canonicalPath, file), 'utf8')
          ) as IPdfHtmlTemplateRecord;
          if (parsed?.name && parsed?.html) {
            results.push({
              name: parsed.name,
              description: parsed.description,
              pageSize: parsed.pageSize || 'A4',
              updatedAt: parsed.updatedAt || parsed.createdAt || '',
              assetPaths: Array.isArray(parsed.assetPaths) ? parsed.assetPaths : []
            });
          }
        } catch {}
      }
      return results;
    } catch {
      return [];
    }
  }
}
