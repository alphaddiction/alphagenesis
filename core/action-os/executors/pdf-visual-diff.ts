import * as fs from 'fs';
import * as path from 'path';
import sharp from 'sharp';
import { resolveSafeWorkspacePath } from '../../security-os';
import { PdfDesignInspector } from './pdf-clone-analyzer';
import { OfficeHtmlPdfRenderer, renderHtmlTemplateWithData } from './pdf-html-renderer';

export interface IPdfVisualDiffResult {
  previewId: string;
  previewImagePath: string;
  generatedPageCount: number;
  originalPageCount?: number;
  pageCountMatch: boolean;
  pageCompared: number;
  visualSimilarityPct?: number;
  inkRecallPct?: number;
  inkPrecisionPct?: number;
  missingTextLabelsCount?: number;
  missingTextLabelsSample?: string[];
  bandSimilaritiesPct?: {
    cabecera: number;
    bloqueSuperior: number;
    cuerpoTabla: number;
    pieTotales: number;
  };
  lowestSimilarityBand?: string;
  readyToFinalize: boolean;
  warnings: string[];
  guidanceForRefinement: string;
}

const dynamicImportEsm = new Function('specifier', 'return import(specifier)') as (
  specifier: string
) => Promise<any>;

function isForegroundInk(rgb: Buffer, offset: number): boolean {
  const r = rgb[offset];
  const g = rgb[offset + 1];
  const b = rgb[offset + 2];
  const lum = (r + g + b) / 3;
  const sat = Math.max(r, g, b) - Math.min(r, g, b);
  return lum < 242 || sat > 18;
}

function hasNeighborInk(rgb: Buffer, width: number, height: number, x: number, y: number, radius = 2): boolean {
  const x0 = Math.max(0, x - radius);
  const x1 = Math.min(width - 1, x + radius);
  const y0 = Math.max(0, y - radius);
  const y1 = Math.min(height - 1, y + radius);
  for (let yy = y0; yy <= y1; yy++) {
    for (let xx = x0; xx <= x1; xx++) {
      if (isForegroundInk(rgb, (yy * width + xx) * 3)) return true;
    }
  }
  return false;
}

function computeBandForegroundSimilarity(
  origRgb: Buffer,
  cloneRgb: Buffer,
  width: number,
  height: number,
  startPct: number,
  endPct: number
): { f1Pct: number; recallPct: number; precisionPct: number; diffPixels: Uint8Array } {
  const yStart = Math.max(0, Math.floor(height * startPct));
  const yEnd = Math.min(height, Math.ceil(height * endPct));
  const diffMask = new Uint8Array(Math.max(1, (yEnd - yStart) * width));

  let origInk = 0;
  let cloneInk = 0;
  let recalledInk = 0;
  let matchedCloneInk = 0;

  for (let y = yStart; y < yEnd; y++) {
    for (let x = 0; x < width; x++) {
      const idx = (y * width + x) * 3;
      const oInk = isForegroundInk(origRgb, idx);
      const cInk = isForegroundInk(cloneRgb, idx);

      if (oInk) {
        origInk++;
        if (hasNeighborInk(cloneRgb, width, height, x, y, 2)) {
          recalledInk++;
        } else {
          diffMask[(y - yStart) * width + x] = 1;
        }
      }
      if (cInk) {
        cloneInk++;
        if (hasNeighborInk(origRgb, width, height, x, y, 2)) {
          matchedCloneInk++;
        } else if (!oInk) {
          diffMask[(y - yStart) * width + x] = 1;
        }
      }
    }
  }

  const recallPct = origInk > 0 ? Math.round((recalledInk / origInk) * 1000) / 10 : 100;
  const precisionPct = cloneInk > 0 ? Math.round((matchedCloneInk / cloneInk) * 1000) / 10 : origInk === 0 ? 100 : 0;
  const f1Pct =
    recallPct + precisionPct > 0
      ? Math.round(((2 * recallPct * precisionPct) / (recallPct + precisionPct)) * 10) / 10
      : 0;

  return { f1Pct, recallPct, precisionPct, diffPixels: diffMask };
}

function normalizeLabelToken(raw: string): string {
  return raw
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[^a-z0-9]+/g, ' ')
    .trim();
}

async function computeMissingStaticTextLabels(
  origPdfBuffer: Buffer,
  clonePdfBuffer: Buffer,
  pageNumber: number
): Promise<string[]> {
  try {
    const pdfjs = await dynamicImportEsm('pdfjs-dist/legacy/build/pdf.mjs');
    const [origDoc, cloneDoc] = await Promise.all([
      pdfjs.getDocument({ data: new Uint8Array(origPdfBuffer), verbosity: 0 }).promise,
      pdfjs.getDocument({ data: new Uint8Array(clonePdfBuffer), verbosity: 0 }).promise
    ]);
    try {
      const safeOrigPage = Math.max(1, Math.min(pageNumber, origDoc.numPages || 1));
      const safeClonePage = Math.max(1, Math.min(pageNumber, cloneDoc.numPages || 1));
      const [origTc, cloneTc] = await Promise.all([
        (await origDoc.getPage(safeOrigPage)).getTextContent(),
        (await cloneDoc.getPage(safeClonePage)).getTextContent()
      ]);

      const cloneFullNormalized = normalizeLabelToken(
        (cloneTc?.items || []).map((i: any) => i?.str || '').join(' ')
      );
      const cloneWordSet = new Set(cloneFullNormalized.split(/\s+/).filter((w) => w.length >= 4));

      const missing: string[] = [];
      const seen = new Set<string>();
      for (const it of origTc?.items || []) {
        const raw = typeof it?.str === 'string' ? it.str.trim() : '';
        if (raw.length < 4 || /^\d[\d.,€%\s/-]*$/.test(raw)) continue;
        const norm = normalizeLabelToken(raw);
        const words = norm.split(/\s+/).filter((w) => w.length >= 4 && !/^\d+$/.test(w));
        if (words.length === 0) continue;
        const missingCount = words.filter((w) => !cloneWordSet.has(w)).length;
        if (missingCount === words.length && !seen.has(raw)) {
          seen.add(raw);
          missing.push(raw.slice(0, 48));
        }
        if (missing.length >= 16) break;
      }
      return missing;
    } finally {
      await Promise.all([origDoc.destroy().catch(() => {}), cloneDoc.destroy().catch(() => {})]);
    }
  } catch {
    return [];
  }
}

export class PdfVisualDiffEngine {
  /**
   * Renderiza un borrador HTML->PDF en memoria, mide similitud REAL de tinta de primer plano
   * (sin inflarse por el blanco del papel), detecta etiquetas de texto faltantes y construye
   * una imagen comparativa Lado-a-Lado (Original | Borrador | Diferencias en Rojo).
   */
  public static async previewDraftAndCompare(options: {
    workspaceRoot: string;
    authorizedRoots?: string[];
    authorizedReadFiles?: string[];
    html?: string;
    templateName?: string;
    templatePath?: string;
    templateVariables?: Record<string, string | number | boolean | null>;
    lineItems?: Array<Record<string, string | number | boolean | null>>;
    assetPaths?: string[];
    sourcePdfPath?: string;
    page?: number;
    pageSize?: 'A4' | 'Letter' | 'Custom';
    pageWidthPt?: number;
    pageHeightPt?: number;
    landscape?: boolean;
  }): Promise<IPdfVisualDiffResult> {
    let sourceHtml = typeof options.html === 'string' ? options.html.trim() : '';
    let mergedAssets = Array.isArray(options.assetPaths) ? [...options.assetPaths] : [];
    let pageSize: 'A4' | 'Letter' | 'Custom' =
      options.pageSize === 'Letter' ? 'Letter' : options.pageSize === 'Custom' ? 'Custom' : 'A4';
    let pageWidthPt = options.pageWidthPt;
    let pageHeightPt = options.pageHeightPt;
    let landscape = Boolean(options.landscape);

    if (!sourceHtml && (options.templateName || options.templatePath)) {
      const loaded = OfficeHtmlPdfRenderer.loadTemplate(
        options.workspaceRoot,
        options.templateName || options.templatePath || '',
        options.authorizedRoots,
        options.authorizedReadFiles
      );
      sourceHtml = loaded.html;
      mergedAssets = Array.from(new Set([...(loaded.assetPaths || []), ...mergedAssets]));
      if (!options.pageSize && loaded.pageSize) pageSize = loaded.pageSize;
      if (!pageWidthPt && loaded.pageWidthPt) pageWidthPt = loaded.pageWidthPt;
      if (!pageHeightPt && loaded.pageHeightPt) pageHeightPt = loaded.pageHeightPt;
      if (options.landscape === undefined && loaded.landscape !== undefined) {
        landscape = Boolean(loaded.landscape);
      }
    }

    const hasInterpolationData =
      (options.templateVariables && Object.keys(options.templateVariables).length > 0) ||
      (Array.isArray(options.lineItems) && options.lineItems.length > 0);
    const finalHtml = hasInterpolationData
      ? renderHtmlTemplateWithData(sourceHtml, {
          variables: options.templateVariables,
          lineItems: options.lineItems
        })
      : sourceHtml;

    const { pdfBuffer } = await OfficeHtmlPdfRenderer.renderHtmlToPdf(finalHtml, {
      workspaceRoot: options.workspaceRoot,
      authorizedRoots: options.authorizedRoots,
      authorizedReadFiles: options.authorizedReadFiles,
      assetPaths: mergedAssets,
      pageSize,
      pageWidthPt,
      pageHeightPt,
      landscape
    });

    const targetPage = Math.max(1, Math.floor(Number(options.page || 1) || 1));
    const genRendered = await PdfDesignInspector.renderPdfPagesToPngs(pdfBuffer, [targetPage], 640);
    const genPageObj = genRendered.pages[0];
    if (!genPageObj?.pngBuffer) {
      throw new Error('No se pudo rasterizar el borrador PDF generado para vista previa.');
    }

    const warnings: string[] = [];
    let originalPageCount: number | undefined;
    let pageCountMatch = true;
    let visualSimilarityPct: number | undefined;
    let inkRecallPct: number | undefined;
    let inkPrecisionPct: number | undefined;
    let missingTextLabelsSample: string[] | undefined;
    let bandSimilaritiesPct: IPdfVisualDiffResult['bandSimilaritiesPct'];
    let lowestSimilarityBand: string | undefined;
    let finalAttachmentPng: Buffer = genPageObj.pngBuffer;

    if (options.sourcePdfPath && fs.existsSync(options.sourcePdfPath)) {
      const origBuf = fs.readFileSync(options.sourcePdfPath);
      const [origRendered, missingLabels] = await Promise.all([
        PdfDesignInspector.renderPdfPagesToPngs(origBuf, [targetPage], 640),
        computeMissingStaticTextLabels(origBuf, pdfBuffer, targetPage)
      ]);
      originalPageCount = origRendered.totalPages;
      pageCountMatch = genRendered.totalPages === origRendered.totalPages;

      if (!pageCountMatch) {
        warnings.push(
          `ALERTA DE PAGINACIÓN: el PDF original tiene ${origRendered.totalPages} página(s), pero tu borrador generó ${genRendered.totalPages}. Ajusta márgenes, padding o alturas para que coincida.`
        );
      }

      if (missingLabels.length > 0) {
        missingTextLabelsSample = missingLabels;
        if (missingLabels.length >= 4) {
          warnings.push(
            `ALERTA DE TEXTOS FALTANTES (${missingLabels.length} bloques del original no aparecen en tu clon): ${missingLabels.slice(0, 8).join(', ')}. Si usas cleanBackgroundAsset, recuerda que NO incluye texto: conserva TODOS los textos de htmlBlueprint.`
          );
        }
      }

      const origPageObj = origRendered.pages[0];
      if (origPageObj?.pngBuffer) {
        const origMeta = await sharp(origPageObj.pngBuffer).metadata();
        const cmpW = Math.min(620, Math.max(200, origMeta.width || 600));
        const cmpH = Math.max(240, Math.round(((origMeta.height || 840) / Math.max(1, origMeta.width || 600)) * cmpW));

        const [origRaw, cloneRaw] = await Promise.all([
          sharp(origPageObj.pngBuffer).resize(cmpW, cmpH, { fit: 'fill' }).removeAlpha().raw().toBuffer(),
          sharp(genPageObj.pngBuffer).resize(cmpW, cmpH, { fit: 'fill' }).removeAlpha().raw().toBuffer()
        ]);

        const b1 = computeBandForegroundSimilarity(origRaw, cloneRaw, cmpW, cmpH, 0, 0.22);
        const b2 = computeBandForegroundSimilarity(origRaw, cloneRaw, cmpW, cmpH, 0.22, 0.45);
        const b3 = computeBandForegroundSimilarity(origRaw, cloneRaw, cmpW, cmpH, 0.45, 0.78);
        const b4 = computeBandForegroundSimilarity(origRaw, cloneRaw, cmpW, cmpH, 0.78, 1.0);
        const full = computeBandForegroundSimilarity(origRaw, cloneRaw, cmpW, cmpH, 0, 1.0);

        visualSimilarityPct = full.f1Pct;
        inkRecallPct = full.recallPct;
        inkPrecisionPct = full.precisionPct;
        bandSimilaritiesPct = {
          cabecera: b1.f1Pct,
          bloqueSuperior: b2.f1Pct,
          cuerpoTabla: b3.f1Pct,
          pieTotales: b4.f1Pct
        };

        const bandEntries = Object.entries(bandSimilaritiesPct).sort((a, b) => a[1] - b[1]);
        lowestSimilarityBand = `${bandEntries[0][0]} (${bandEntries[0][1]}%)`;

        if (full.recallPct < 65) {
          warnings.push(
            `ALERTA CRÍTICA DE ELEMENTOS FALTANTES: tu clon solo reproduce el ${full.recallPct}% de la tinta/elementos visibles del original (zona más baja: ${lowestSimilarityBand}). Revisa cabecera, logotipo, etiquetas fijas y pie.`
          );
        } else if (full.f1Pct < 80) {
          warnings.push(
            `Desajuste geométrico en tinta real (${full.f1Pct}% F1). Zona más afectada: ${lowestSimilarityBand}. Revisa la imagen comparativa (rojo = elementos faltantes o movidos).`
          );
        }

        const diffOverlay = Buffer.alloc(cmpW * cmpH * 3);
        for (let i = 0; i < cmpW * cmpH; i++) {
          const p = i * 3;
          if (full.diffPixels[i] === 1) {
            diffOverlay[p] = 239;
            diffOverlay[p + 1] = 35;
            diffOverlay[p + 2] = 60;
          } else {
            diffOverlay[p] = Math.round(246 - (255 - origRaw[p]) * 0.25);
            diffOverlay[p + 1] = Math.round(248 - (255 - origRaw[p + 1]) * 0.25);
            diffOverlay[p + 2] = Math.round(251 - (255 - origRaw[p + 2]) * 0.25);
          }
        }

        const panelOrig = await sharp(origRaw, { raw: { width: cmpW, height: cmpH, channels: 3 } }).png().toBuffer();
        const panelClone = await sharp(cloneRaw, { raw: { width: cmpW, height: cmpH, channels: 3 } }).png().toBuffer();
        const panelDiff = await sharp(diffOverlay, { raw: { width: cmpW, height: cmpH, channels: 3 } }).png().toBuffer();

        const gap = 8;
        finalAttachmentPng = await sharp({
          create: {
            width: cmpW * 3 + gap * 2,
            height: cmpH,
            channels: 4,
            background: { r: 15, g: 23, b: 42, alpha: 1 }
          }
        })
          .composite([
            { input: panelOrig, left: 0, top: 0 },
            { input: panelClone, left: cmpW + gap, top: 0 },
            { input: panelDiff, left: (cmpW + gap) * 2, top: 0 }
          ])
          .png({ compressionLevel: 8 })
          .toBuffer();
      }
    }

    const previewDirOut = resolveSafeWorkspacePath({
      targetPath: path.posix.join('.alpha-templates', 'previews'),
      workspacePath: options.workspaceRoot,
      authorizedRoots: options.authorizedRoots,
      operation: 'write'
    });
    fs.mkdirSync(previewDirOut.canonicalPath, { recursive: true });
    try {
      const existing = fs
        .readdirSync(previewDirOut.canonicalPath)
        .filter((f) => f.startsWith('draft_compare_') && f.endsWith('.png'))
        .sort();
      if (existing.length > 8) {
        for (const stale of existing.slice(0, existing.length - 8)) {
          fs.unlinkSync(path.join(previewDirOut.canonicalPath, stale));
        }
      }
    } catch {}

    const previewRel = path.posix.join('.alpha-templates', 'previews', `draft_compare_${Date.now()}.png`);
    const previewOut = resolveSafeWorkspacePath({
      targetPath: previewRel,
      workspacePath: options.workspaceRoot,
      authorizedRoots: options.authorizedRoots,
      operation: 'write'
    });
    fs.writeFileSync(previewOut.canonicalPath, finalAttachmentPng);

    const previewId = `pdf_prev_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;
    PdfDesignInspector.putTransientAttachment(previewId, 'image/png', finalAttachmentPng.toString('base64'));

    const isAcceptable =
      pageCountMatch &&
      (inkRecallPct === undefined || inkRecallPct >= 70) &&
      (!missingTextLabelsSample || missingTextLabelsSample.length < 4);

    return {
      previewId,
      previewImagePath: previewOut.canonicalPath,
      generatedPageCount: genRendered.totalPages,
      ...(originalPageCount !== undefined ? { originalPageCount } : {}),
      pageCountMatch,
      pageCompared: targetPage,
      ...(visualSimilarityPct !== undefined ? { visualSimilarityPct } : {}),
      ...(inkRecallPct !== undefined ? { inkRecallPct } : {}),
      ...(inkPrecisionPct !== undefined ? { inkPrecisionPct } : {}),
      ...(missingTextLabelsSample ? { missingTextLabelsCount: missingTextLabelsSample.length, missingTextLabelsSample } : {}),
      ...(bandSimilaritiesPct ? { bandSimilaritiesPct } : {}),
      ...(lowestSimilarityBand ? { lowestSimilarityBand } : {}),
      readyToFinalize: isAcceptable,
      warnings,
      guidanceForRefinement: isAcceptable
        ? 'Buena paridad real en tinta y textos fijos (las diferencias en rojo sobre los importes/filas cambiadas por petición del usuario son normales). Revisa visualmente la imagen comparativa y, si todo está alineado, llama a office_create_pdf.'
        : 'NO guardes todavía este borrador: revisa las alertas y la comparativa Lado-a-Lado. Conserva htmlBlueprint completo (logo, código de barras, cabeceras, etiquetas de totales, condiciones y LOPD) cambiando únicamente los campos solicitados.'
    };
  }
}
