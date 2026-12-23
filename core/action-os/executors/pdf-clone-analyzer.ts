import * as fs from 'fs';
import * as path from 'path';
import sharp from 'sharp';
import { PDFParse } from 'pdf-parse';
import { resolveSafeWorkspacePath } from '../../security-os';
import {
  extractPageVectorGeometry,
  IPdfDetectedShape,
  IPdfPlacedImage,
  IPdfResolvedFontInfo,
  IPdfTextColorHint,
  resolvePageFontMap
} from './pdf-vector-extractor';

export interface IPdfAssetPlacementPt {
  xPt: number;
  yTopPt: number;
  widthPt: number;
  heightPt: number;
}

export interface IPdfExtractedAsset {
  id: string;
  relativePath: string;
  canonicalPath: string;
  width: number;
  height: number;
  hasTransparency?: boolean;
  placementPt?: IPdfAssetPlacementPt;
  pageNumber?: number;
  kind:
    | 'embedded-image'
    | 'vector-logo-crop'
    | 'brand-header-logo'
    | 'barcode-crop'
    | 'clean-master-background'
    | 'header-crop-fallback';
}

export interface IPdfTextRun {
  text: string;
  xLeftPt: number;
  xRightPt: number;
  widthPt: number;
  yTopPt: number;
  cssTopPt: number;
  angleDeg: number;
  fontSizePt: number;
  fontFamily: string;
  cssFontStack: string;
  isBold: boolean;
  isItalic: boolean;
  colorHex: string;
  alignGuess: 'left' | 'center' | 'right';
}

export interface IPdfPositionedRow {
  yTopPt: number;
  lineGapPt: number;
  runs: IPdfTextRun[];
  combinedText: string;
}

export interface IPdfPositionedLine {
  yTopPt: number;
  xLeftPt: number;
  fontSizePt: number;
  text: string;
}

export interface IDetectedTableLayout {
  startYTopPt: number;
  endYTopPt: number;
  rowCount: number;
  columns: Array<{
    index: number;
    xLeftPt: number;
    xRightPt: number;
    widthPt: number;
    alignGuess: 'left' | 'center' | 'right';
  }>;
  headerBgHex?: string;
  headerTextHex?: string;
  zebraBgHex?: string;
  borderColorHex?: string;
  borderWidthPt?: number;
}

export interface IPdfPageAnalysis {
  pageNumber: number;
  pageSizePt: {
    width: number;
    height: number;
    formatGuess: 'A4' | 'Letter' | 'Custom';
    orientation: 'portrait' | 'landscape';
  };
  estimatedMarginsPt: {
    left: number;
    right: number;
    top: number;
    bottom: number;
  };
  colorPaletteHints: {
    headerDominantHex: string;
    pageBackgroundHex: string;
    accentCandidateHexes: string[];
  };
  detectedFonts: Array<{
    familyName: string;
    cssFontStack: string;
    isBold: boolean;
    isItalic: boolean;
  }>;
  detectedShapes: IPdfDetectedShape[];
  detectedLines: IPdfDetectedShape[];
  detectedTableLayouts: IDetectedTableLayout[];
  extractedAssets: IPdfExtractedAsset[];
  cleanBackgroundAsset: IPdfExtractedAsset | null;
  positionedRows: IPdfPositionedRow[];
  positionedLines: IPdfPositionedLine[];
  detectedTables: unknown[];
  rawTextExcerpt: string;
  htmlBlueprint?: string;
}

export interface IPdfDesignInspectionResult {
  inspectId: string;
  sourcePath: string;
  pageAnalyzed: number;
  pagesAnalyzed: number[];
  totalPages: number;
  pageSizePt: IPdfPageAnalysis['pageSizePt'];
  estimatedMarginsPt: IPdfPageAnalysis['estimatedMarginsPt'];
  colorPaletteHints: IPdfPageAnalysis['colorPaletteHints'];
  detectedFonts: IPdfPageAnalysis['detectedFonts'];
  detectedShapes: IPdfDetectedShape[];
  detectedLines: IPdfDetectedShape[];
  detectedTableLayouts: IDetectedTableLayout[];
  extractedAssets: IPdfExtractedAsset[];
  cleanBackgroundAsset: IPdfExtractedAsset | null;
  positionedRows: IPdfPositionedRow[];
  positionedLines: IPdfPositionedLine[];
  detectedTables: unknown[];
  rawTextExcerpt: string;
  htmlBlueprint?: string;
  pages?: IPdfPageAnalysis[];
  screenshotSizeBytes: number;
  recommendedCloneStrategy: 'dynamic-html' | 'master-background';
  instructionsForCloning: string;
}

// Cargador ESM seguro compatible con TypeScript CommonJS (evita reescritura a require())
const dynamicImportEsm = new Function('specifier', 'return import(specifier)') as (
  specifier: string
) => Promise<any>;

function rgbToHex(r: number, g: number, b: number): string {
  const clamp = (n: number) => Math.max(0, Math.min(255, Math.round(n)));
  return (
    '#' +
    [clamp(r), clamp(g), clamp(b)]
      .map((v) => v.toString(16).padStart(2, '0'))
      .join('')
      .toUpperCase()
  );
}

function colorDistanceSq(a: [number, number, number], b: [number, number, number]): number {
  const dr = a[0] - b[0];
  const dg = a[1] - b[1];
  const db = a[2] - b[2];
  return dr * dr + dg * dg + db * db;
}

async function samplePaletteFromPng(
  pngBuffer: Buffer
): Promise<{ headerDominantHex: string; pageBackgroundHex: string; accentCandidateHexes: string[] }> {
  try {
    const { data, info } = await sharp(pngBuffer)
      .resize(96, 136, { fit: 'inside' })
      .removeAlpha()
      .raw()
      .toBuffer({ resolveWithObject: true });

    const headerLimitY = Math.max(1, Math.floor(info.height * 0.22));
    const headerBuckets = new Map<string, { count: number; rgb: [number, number, number] }>();
    const allBuckets = new Map<string, { count: number; rgb: [number, number, number] }>();
    const accentBuckets = new Map<string, { count: number; rgb: [number, number, number] }>();

    for (let y = 0; y < info.height; y++) {
      for (let x = 0; x < info.width; x++) {
        const idx = (y * info.width + x) * info.channels;
        const r = data[idx];
        const g = data[idx + 1];
        const b = data[idx + 2];
        const qr = Math.round(r / 12) * 12;
        const qg = Math.round(g / 12) * 12;
        const qb = Math.round(b / 12) * 12;
        const key = `${qr},${qg},${qb}`;

        const prevAll = allBuckets.get(key);
        allBuckets.set(key, { count: (prevAll?.count || 0) + 1, rgb: [qr, qg, qb] });

        const isNearWhite = r > 240 && g > 240 && b > 240;
        const isNearBlack = r < 24 && g < 24 && b < 24;
        if (y < headerLimitY && !isNearWhite) {
          const prevHdr = headerBuckets.get(key);
          headerBuckets.set(key, { count: (prevHdr?.count || 0) + 1, rgb: [qr, qg, qb] });
        }

        const maxCh = Math.max(r, g, b);
        const minCh = Math.min(r, g, b);
        if (!isNearWhite && !isNearBlack && maxCh - minCh >= 32) {
          const prevAcc = accentBuckets.get(key);
          accentBuckets.set(key, { count: (prevAcc?.count || 0) + 1, rgb: [qr, qg, qb] });
        }
      }
    }

    const sortedBg = Array.from(allBuckets.values()).sort((a, b) => b.count - a.count);
    const pageBackgroundHex = sortedBg[0] ? rgbToHex(...sortedBg[0].rgb) : '#FFFFFF';
    const sortedHeader = Array.from(headerBuckets.values()).sort((a, b) => b.count - a.count);
    const headerDominantHex = sortedHeader[0] ? rgbToHex(...sortedHeader[0].rgb) : '#0F172A';

    const pickedAccents: Array<[number, number, number]> = [];
    for (const entry of Array.from(accentBuckets.values()).sort((a, b) => b.count - a.count)) {
      if (pickedAccents.every((p) => colorDistanceSq(p, entry.rgb) > 1800)) {
        pickedAccents.push(entry.rgb);
      }
      if (pickedAccents.length >= 5) break;
    }

    return {
      headerDominantHex,
      pageBackgroundHex,
      accentCandidateHexes: pickedAccents.map((rgb) => rgbToHex(...rgb))
    };
  } catch {
    return {
      headerDominantHex: '#0F172A',
      pageBackgroundHex: '#FFFFFF',
      accentCandidateHexes: []
    };
  }
}

function findBestTextStyle(
  xPt: number,
  yTopPt: number,
  fontId: string,
  hints: IPdfTextColorHint[],
  shapes: IPdfDetectedShape[]
): { fillHex: string; renderingMode: number; onDarkBg: boolean } {
  let onDarkBg = false;
  for (const s of shapes) {
    if (
      s.fillHex &&
      xPt >= s.xPt &&
      xPt <= s.xPt + s.widthPt &&
      yTopPt >= s.yTopPt - 14 &&
      yTopPt <= s.yTopPt + s.heightPt
    ) {
      const hex = s.fillHex.slice(1);
      if (hex.length === 6) {
        const r = parseInt(hex.slice(0, 2), 16);
        const g = parseInt(hex.slice(2, 4), 16);
        const b = parseInt(hex.slice(4, 6), 16);
        const lum = 0.2126 * r + 0.7152 * g + 0.0722 * b;
        if (lum < 145) {
          onDarkBg = true;
          break;
        }
      }
    }
  }

  let bestHex = '';
  let bestMode = 0;
  let bestDist = Infinity;

  for (const h of hints) {
    if (h.fontId && fontId && h.fontId !== fontId) continue;
    const d = Math.abs(h.xPt - xPt) + Math.abs(h.yTopPt - yTopPt) * 1.5;
    if (d < bestDist) {
      bestDist = d;
      bestHex = h.fillHex;
      bestMode = Number(h.renderingMode || 0);
    }
  }
  if (bestHex && bestDist <= 35) return { fillHex: bestHex, renderingMode: bestMode, onDarkBg };

  for (const h of hints) {
    const d = Math.abs(h.xPt - xPt) + Math.abs(h.yTopPt - yTopPt) * 1.5;
    if (d < bestDist) {
      bestDist = d;
      bestHex = h.fillHex;
      bestMode = Number(h.renderingMode || 0);
    }
  }
  if (bestHex && bestDist <= 45) return { fillHex: bestHex, renderingMode: bestMode, onDarkBg };

  return {
    fillHex: onDarkBg ? '#FFFFFF' : '#111827',
    renderingMode: 0,
    onDarkBg
  };
}

function getCalibratedCssAscentRatio(cssFontStack: string): number {
  const lower = cssFontStack.toLowerCase();
  if (lower.includes('calibri')) return 0.80;
  if (lower.includes('segoe')) return 0.93;
  if (lower.includes('times') || lower.includes('cambria') || lower.includes('georgia')) return 0.88;
  if (lower.includes('consolas') || lower.includes('courier') || lower.includes('mono')) return 0.83;
  return 0.88;
}

function buildStructuredRows(
  rawItems: any[],
  viewport: any,
  effectiveHeight: number,
  pageWidthPt: number,
  fontMap: Map<string, IPdfResolvedFontInfo>,
  _fontStyles: Record<string, any> | undefined,
  colorHints: IPdfTextColorHint[],
  shapes: IPdfDetectedShape[]
): { rows: IPdfPositionedRow[]; legacyLines: IPdfPositionedLine[] } {
  const rawCandidates: Array<{ run: IPdfTextRun; candidateHidden: boolean; onDarkBg: boolean }> = [];

  for (const item of rawItems) {
    const rawStr = typeof item?.str === 'string' ? item.str : '';
    if (!rawStr.trim()) continue;
    const tr = Array.isArray(item?.transform) ? item.transform : [10, 0, 0, 10, 0, 0];
    const tr0 = typeof tr[0] === 'number' ? tr[0] : 1;
    const tr1 = typeof tr[1] === 'number' ? tr[1] : 0;
    const fontSizePt = Math.max(4, Math.round((Math.hypot(tr0, tr1) || item.height || 10) * 10) / 10);
    const angleDeg = Math.round((-Math.atan2(tr1, tr0) * 180) / Math.PI);
    const converted = viewport?.convertToViewportPoint
      ? viewport.convertToViewportPoint(Number(tr[4] || 0), Number(tr[5] || 0))
      : [Number(tr[4] || 0), effectiveHeight - Number(tr[5] || 0)];
    const xLeftPt = Math.round(Number(converted[0] || 0) * 10) / 10;
    const widthPt = Math.max(1, Math.round(Number(item?.width || rawStr.length * fontSizePt * 0.48) * 10) / 10);
    const xRightPt = Math.round((xLeftPt + widthPt) * 10) / 10;
    const yTopPt = Math.round(Number(converted[1] || 0) * 10) / 10;
    const fontId = String(item?.fontName || '');
    const resolvedFont = fontMap.get(fontId);
    const cssFontStack = resolvedFont?.cssFontStack || "Arial, 'Helvetica Neue', sans-serif";
    const styleMatch = findBestTextStyle(xLeftPt, yTopPt, fontId, colorHints, shapes);

    const isNearWhiteText = /^#F[89A-F]F[89A-F]F[89A-F]$|^#FFFFFF$/i.test(styleMatch.fillHex);
    const candidateHidden = styleMatch.renderingMode === 3 || (isNearWhiteText && !styleMatch.onDarkBg);

    const effectiveAscent = getCalibratedCssAscentRatio(cssFontStack);
    const cssTopPt = Math.round((yTopPt - effectiveAscent * fontSizePt) * 10) / 10;
    const colorHex = styleMatch.fillHex;
    const centerPt = xLeftPt + widthPt / 2;
    const alignGuess: 'left' | 'center' | 'right' =
      xLeftPt > pageWidthPt * 0.56
        ? 'right'
        : Math.abs(centerPt - pageWidthPt / 2) < 28 && xLeftPt > pageWidthPt * 0.25
          ? 'center'
          : 'left';

    rawCandidates.push({
      candidateHidden,
      onDarkBg: styleMatch.onDarkBg,
      run: {
        text: rawStr.trim(),
        xLeftPt,
        xRightPt,
        widthPt,
        yTopPt,
        cssTopPt,
        angleDeg: Object.is(angleDeg, -0) ? 0 : angleDeg,
        fontSizePt,
        fontFamily: resolvedFont?.familyName || 'Arial',
        cssFontStack,
        isBold: Boolean(resolvedFont?.isBold),
        isItalic: Boolean(resolvedFont?.isItalic),
        colorHex,
        alignGuess
      }
    });
  }

  // Salvaguarda anti-pérdida: si >45% de la página quedaría descartada como texto oculto/blanco,
  // indica un cambio de espacio de color no estándar en el PDF origen -> conservar todo en negro legible.
  const visibleCount = rawCandidates.filter((c) => !c.candidateHidden).length;
  const disableHiddenFilter = rawCandidates.length >= 6 && visibleCount < rawCandidates.length * 0.55;

  const spans: Array<IPdfTextRun> = [];
  for (const cand of rawCandidates) {
    if (cand.candidateHidden && !disableHiddenFilter) {
      continue;
    }
    if (disableHiddenFilter && /^#F[89A-F]F[89A-F]F[89A-F]$|^#FFFFFF$/i.test(cand.run.colorHex) && !cand.onDarkBg) {
      cand.run.colorHex = '#111827';
    }
    spans.push(cand.run);
  }

  // Agrupar filas horizontales por Y; conservar elementos rotados aparte
  spans.sort((a, b) => {
    const rotA = Math.abs(a.angleDeg) > 5 ? 1 : 0;
    const rotB = Math.abs(b.angleDeg) > 5 ? 1 : 0;
    if (rotA !== rotB) return rotA - rotB;
    return Math.abs(a.yTopPt - b.yTopPt) <= 3.5 ? a.xLeftPt - b.xLeftPt : a.yTopPt - b.yTopPt;
  });

  const rows: IPdfPositionedRow[] = [];
  for (const span of spans) {
    const isRotated = Math.abs(span.angleDeg) > 5;
    const prevRow = rows[rows.length - 1];
    const prevIsRotated = prevRow && prevRow.runs[0] ? Math.abs(prevRow.runs[0].angleDeg) > 5 : false;

    if (!isRotated && !prevIsRotated && prevRow && Math.abs(prevRow.yTopPt - span.yTopPt) <= 3.5) {
      const lastRun = prevRow.runs[prevRow.runs.length - 1];
      const horizontalGapPt = span.xLeftPt - lastRun.xRightPt;
      const sameStyle =
        lastRun.fontFamily === span.fontFamily &&
        lastRun.isBold === span.isBold &&
        lastRun.isItalic === span.isItalic &&
        lastRun.colorHex === span.colorHex &&
        Math.abs(lastRun.fontSizePt - span.fontSizePt) <= 0.6;

      // Fusionar únicamente si pertenecen al mismo bloque continuo; conservar columnas separadas si hay salto > 9pt
      if (horizontalGapPt <= Math.max(8, span.fontSizePt * 0.75) && sameStyle) {
        const spacer = horizontalGapPt > 1.5 ? ' ' : '';
        lastRun.text = `${lastRun.text}${spacer}${span.text}`;
        lastRun.xRightPt = Math.max(lastRun.xRightPt, span.xRightPt);
        lastRun.widthPt = Math.round((lastRun.xRightPt - lastRun.xLeftPt) * 10) / 10;
      } else {
        prevRow.runs.push(span);
      }
      prevRow.combinedText = prevRow.runs.map((r) => r.text).join('   ');
    } else if (
      isRotated &&
      prevIsRotated &&
      prevRow &&
      prevRow.runs[0] &&
      Math.abs(prevRow.runs[0].xLeftPt - span.xLeftPt) <= 4 &&
      prevRow.runs[0].angleDeg === span.angleDeg
    ) {
      const lastRun = prevRow.runs[0];
      lastRun.text = `${lastRun.text} ${span.text}`;
      lastRun.yTopPt = Math.max(lastRun.yTopPt, span.yTopPt);
      prevRow.combinedText = lastRun.text;
    } else {
      const prevY = prevRow ? prevRow.yTopPt : 0;
      rows.push({
        yTopPt: span.yTopPt,
        lineGapPt: prevRow ? Math.round((span.yTopPt - prevY) * 10) / 10 : span.yTopPt,
        runs: [span],
        combinedText: span.text
      });
    }
    if (rows.length >= 360) break;
  }

  const legacyLines: IPdfPositionedLine[] = rows.slice(0, 240).map((r) => ({
    yTopPt: r.yTopPt,
    xLeftPt: r.runs[0]?.xLeftPt || 0,
    fontSizePt: Math.max(...r.runs.map((x) => x.fontSizePt)),
    text: r.combinedText
  }));

  return { rows, legacyLines };
}

function inferTableLayouts(
  rows: IPdfPositionedRow[],
  shapes: IPdfDetectedShape[],
  lines: IPdfDetectedShape[]
): IDetectedTableLayout[] {
  const layouts: IDetectedTableLayout[] = [];
  let idx = 0;

  while (idx < rows.length) {
    // Una tabla suele tener >= 2 filas consecutivas con >= 3 columnas separadas
    const row = rows[idx];
    if (row.runs.length < 3) {
      idx++;
      continue;
    }

    const block: IPdfPositionedRow[] = [row];
    let j = idx + 1;
    while (j < rows.length && rows[j].runs.length >= 2 && rows[j].yTopPt - rows[j - 1].yTopPt <= 42) {
      block.push(rows[j]);
      j++;
    }

    if (block.length >= 2) {
      const startY = block[0].yTopPt - 14;
      const endY = block[block.length - 1].yTopPt + 8;

      // Agrupar posiciones X representativas de columnas
      const allRuns = block.flatMap((b) => b.runs);
      const colAnchors: Array<{ xs: number[]; xRights: number[]; alignVotes: string[] }> = [];
      for (const run of allRuns) {
        const existing = colAnchors.find((c) => {
          const avgX = c.xs.reduce((a, b) => a + b, 0) / c.xs.length;
          return Math.abs(avgX - run.xLeftPt) <= 32 || Math.abs(c.xRights[0] - run.xRightPt) <= 22;
        });
        if (existing) {
          existing.xs.push(run.xLeftPt);
          existing.xRights.push(run.xRightPt);
          existing.alignVotes.push(run.alignGuess);
        } else {
          colAnchors.push({ xs: [run.xLeftPt], xRights: [run.xRightPt], alignVotes: [run.alignGuess] });
        }
      }

      colAnchors.sort((a, b) => Math.min(...a.xs) - Math.min(...b.xs));
      const columns = colAnchors.map((c, colIdx) => {
        const minX = Math.round(Math.min(...c.xs) * 10) / 10;
        const maxR = Math.round(Math.max(...c.xRights) * 10) / 10;
        const rightCount = c.alignVotes.filter((v) => v === 'right').length;
        const centerCount = c.alignVotes.filter((v) => v === 'center').length;
        const alignGuess: 'left' | 'center' | 'right' =
          rightCount >= c.alignVotes.length / 2
            ? 'right'
            : centerCount > c.alignVotes.length / 2
              ? 'center'
              : 'left';
        return {
          index: colIdx,
          xLeftPt: minX,
          xRightPt: maxR,
          widthPt: Math.max(24, Math.round((maxR - minX + 12) * 10) / 10),
          alignGuess
        };
      });

      const headerShape = shapes.find(
        (s) =>
          s.fillHex &&
          s.yTopPt <= block[0].yTopPt &&
          s.yTopPt + s.heightPt >= block[0].yTopPt - 10 &&
          s.heightPt <= 38 &&
          s.widthPt >= 180
      );
      const zebraShape = shapes.find(
        (s) =>
          s.fillHex &&
          s.fillHex !== headerShape?.fillHex &&
          s.yTopPt > block[0].yTopPt &&
          s.yTopPt <= endY &&
          s.heightPt <= 34 &&
          s.widthPt >= 180
      );
      const borderLine = lines.find(
        (l) => l.yTopPt >= startY && l.yTopPt <= endY && l.widthPt >= 120
      );

      if (columns.length >= 2) {
        layouts.push({
          startYTopPt: Math.round(startY),
          endYTopPt: Math.round(endY),
          rowCount: block.length,
          columns,
          headerBgHex: headerShape?.fillHex,
          headerTextHex: block[0].runs[0]?.colorHex,
          zebraBgHex: zebraShape?.fillHex,
          borderColorHex: borderLine?.strokeHex || headerShape?.strokeHex,
          borderWidthPt: borderLine?.strokeWidthPt || headerShape?.strokeWidthPt
        });
      }
      idx = j;
    } else {
      idx++;
    }
    if (layouts.length >= 5) break;
  }

  return layouts;
}

function matchPlacementForAsset(
  embIdx: number,
  embWidth: number,
  embHeight: number,
  placedImages: IPdfPlacedImage[]
): IPdfAssetPlacementPt | undefined {
  if (placedImages.length === 0) return undefined;
  const byDim = placedImages.find(
    (p) =>
      (p.pixelWidth > 0 && Math.abs(p.pixelWidth - embWidth) <= 2 && Math.abs(p.pixelHeight - embHeight) <= 2) ||
      (embWidth > 0 && embHeight > 0 && Math.abs(p.widthPt / Math.max(1, p.heightPt) - embWidth / embHeight) < 0.08)
  );
  const picked = byDim || placedImages[embIdx];
  if (!picked) return undefined;
  return {
    xPt: picked.xPt,
    yTopPt: picked.yTopPt,
    widthPt: picked.widthPt,
    heightPt: picked.heightPt
  };
}

function escapeBlueprintHtml(raw: string): string {
  return String(raw || '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function pointInsideAssetBox(xPt: number, yTopPt: number, box?: IPdfAssetPlacementPt, pad = 5): boolean {
  if (!box) return false;
  return (
    xPt >= box.xPt - pad &&
    xPt <= box.xPt + box.widthPt + pad &&
    yTopPt >= box.yTopPt - pad &&
    yTopPt <= box.yTopPt + box.heightPt + pad
  );
}

function buildPageMasterHtmlBlueprint(page: IPdfPageAnalysis): string {
  const w = page.pageSizePt.width;
  const h = page.pageSizePt.height;
  const lines: string[] = [];

  lines.push(`<div class="pdf-page" style="position:relative;width:${w}pt;height:${h}pt;background:#ffffff;overflow:hidden;">`);

  if (page.cleanBackgroundAsset?.relativePath) {
    lines.push(
      `  <img src="${escapeBlueprintHtml(page.cleanBackgroundAsset.relativePath)}" alt="Fondo" style="position:absolute;left:0;top:0;width:${w}pt;height:${h}pt;object-fit:fill;z-index:0;" />`
    );
  }

  const brandAsset = page.extractedAssets.find((a) => a.kind === 'brand-header-logo' || a.kind === 'vector-logo-crop');
  const barcodeAsset = page.extractedAssets.find((a) => a.kind === 'barcode-crop');

  for (const asset of page.extractedAssets) {
    if (!asset.placementPt) continue;
    if (
      asset.kind === 'brand-header-logo' ||
      asset.kind === 'vector-logo-crop' ||
      asset.kind === 'barcode-crop' ||
      (asset.kind === 'embedded-image' && !page.cleanBackgroundAsset)
    ) {
      const p = asset.placementPt;
      lines.push(
        `  <img src="${escapeBlueprintHtml(asset.relativePath)}" alt="${escapeBlueprintHtml(asset.id)}" style="position:absolute;left:${p.xPt}pt;top:${p.yTopPt}pt;width:${p.widthPt}pt;height:${p.heightPt}pt;object-fit:contain;z-index:1;" />`
      );
    }
  }

  const primaryTable = page.detectedTableLayouts[0];
  let inTableZone = false;

  for (const row of page.positionedRows) {
    const isTableDataRow = Boolean(
      primaryTable &&
        row.yTopPt > primaryTable.startYTopPt + 18 &&
        row.yTopPt <= primaryTable.endYTopPt + 4
    );

    if (isTableDataRow && !inTableZone) {
      inTableZone = true;
      lines.push('  <!-- TABLE_ROWS_START -->');
    } else if (!isTableDataRow && inTableZone) {
      inTableZone = false;
      lines.push('  <!-- TABLE_ROWS_END -->');
    }

    const visibleRuns = row.runs.filter((run) => {
      if (pointInsideAssetBox(run.xLeftPt, run.yTopPt, brandAsset?.placementPt, 6)) return false;
      if (pointInsideAssetBox(run.xLeftPt, run.yTopPt, barcodeAsset?.placementPt, 8)) return false;
      if (/^\*[A-Za-z0-9\-\s]{4,24}\*$/.test(run.text) && barcodeAsset) return false;
      return true;
    });

    for (let runIdx = 0; runIdx < visibleRuns.length; runIdx++) {
      const run = visibleRuns[runIdx];
      const nextRun = visibleRuns[runIdx + 1];

      const weight = run.isBold ? 700 : 400;
      const fontStyle = run.isItalic ? 'italic' : 'normal';
      const commonStyle =
        `position:absolute;font-family:${run.cssFontStack};font-size:${run.fontSizePt}pt;` +
        `line-height:1;font-weight:${weight};font-style:${fontStyle};color:${run.colorHex};white-space:nowrap;z-index:2;`;

      if (Math.abs(run.angleDeg) > 5) {
        lines.push(
          `  <div style="${commonStyle}left:${run.xLeftPt}pt;top:${run.yTopPt}pt;transform-origin:0 0;transform:rotate(${run.angleDeg}deg);">${escapeBlueprintHtml(run.text)}</div>`
        );
      } else {
        let posCss: string;
        if (run.alignGuess === 'right') {
          const rightEdgePt = Math.max(0, Math.round((w - run.xRightPt) * 10) / 10);
          posCss = `right:${rightEdgePt}pt;text-align:right;`;
        } else {
          const gapNext =
            nextRun && Math.abs(nextRun.angleDeg) <= 5 && nextRun.xLeftPt > run.xLeftPt + 12
              ? Math.round((nextRun.xLeftPt - run.xLeftPt - 5) * 10) / 10
              : 0;
          const clampCss = gapNext >= 16 ? `max-width:${gapNext}pt;overflow:hidden;` : '';
          posCss = `left:${run.xLeftPt}pt;${clampCss}`;
        }
        lines.push(
          `  <div style="${commonStyle}${posCss}top:${run.cssTopPt}pt;">${escapeBlueprintHtml(run.text)}</div>`
        );
      }
    }
  }

  if (inTableZone) {
    lines.push('  <!-- TABLE_ROWS_END -->');
  }

  lines.push('</div>');
  return lines.join('\n').slice(0, 36000);
}

export class PdfDesignInspector {
  private static transientAttachments = new Map<string, { mimeType: string; data: string }>();

  public static takeAttachment(inspectId: string): { mimeType: string; data: string } | null {
    if (!inspectId) return null;
    const item = this.transientAttachments.get(inspectId) || null;
    this.transientAttachments.delete(inspectId);
    return item;
  }

  public static putTransientAttachment(id: string, mimeType: string, dataBase64: string): void {
    if (!id || !dataBase64) return;
    if (this.transientAttachments.size > 12) {
      this.transientAttachments.clear();
    }
    this.transientAttachments.set(id, { mimeType, data: dataBase64 });
  }

  public static clearTransientAttachments(): void {
    this.transientAttachments.clear();
  }

  public static async renderPdfPagesToPngs(
    pdfBuffer: Buffer,
    pageNumbers: number[],
    desiredWidthPx = 1100
  ): Promise<{ totalPages: number; pages: Array<{ pageNumber: number; pngBuffer: Buffer; widthPt: number; heightPt: number }> }> {
    const parser = new PDFParse({ data: pdfBuffer });
    try {
      const infoRes = await parser.getInfo({ parsePageInfo: true });
      const totalPages = Math.max(1, Number(infoRes?.total || infoRes?.pages?.length || 1));
      const uniquePages = Array.from(
        new Set(pageNumbers.map((p) => Math.max(1, Math.min(totalPages, Math.floor(p)))))
      ).slice(0, 4);

      const shotRes = await parser.getScreenshot({
        partial: uniquePages,
        desiredWidth: desiredWidthPx,
        imageBuffer: true,
        imageDataUrl: false
      });

      const out: Array<{ pageNumber: number; pngBuffer: Buffer; widthPt: number; heightPt: number }> = [];
      for (let i = 0; i < uniquePages.length; i++) {
        const pNum = uniquePages[i];
        const rawShot = shotRes?.pages?.[i]?.data || shotRes?.pages?.find((p: any) => p.pageNumber === pNum)?.data;
        const pageMeta = infoRes?.pages?.find((p: any) => p.pageNumber === pNum) || infoRes?.pages?.[0];
        if (rawShot) {
          out.push({
            pageNumber: pNum,
            pngBuffer: Buffer.from(rawShot),
            widthPt: Number(pageMeta?.width || 595.28),
            heightPt: Number(pageMeta?.height || 841.89)
          });
        }
      }
      return { totalPages, pages: out };
    } finally {
      await parser.destroy().catch(() => {});
    }
  }

  public static async inspectPdfDesign(options: {
    pdfPath: string;
    workspaceRoot: string;
    authorizedRoots?: string[];
    page?: number;
    pages?: number[] | 'all';
    saveAssets?: boolean;
  }): Promise<IPdfDesignInspectionResult> {
    const pdfBuffer = fs.readFileSync(options.pdfPath);
    const parser = new PDFParse({ data: pdfBuffer });
    const pdfjs = await dynamicImportEsm('pdfjs-dist/legacy/build/pdf.mjs');
    const pdfDoc = await pdfjs.getDocument({ data: new Uint8Array(pdfBuffer), verbosity: 0 }).promise;

    try {
      const infoRes = await parser.getInfo({ parsePageInfo: true });
      const totalPages = Math.max(1, Number(pdfDoc.numPages || infoRes?.total || 1));

      let targetPages: number[] = [];
      if (options.pages === 'all') {
        targetPages = Array.from({ length: Math.min(4, totalPages) }, (_, idx) => idx + 1);
      } else if (Array.isArray(options.pages) && options.pages.length > 0) {
        targetPages = Array.from(
          new Set(
            options.pages
              .map((p) => Math.max(1, Math.min(totalPages, Math.floor(Number(p) || 1))))
          )
        ).slice(0, 4);
      } else {
        const single = Math.max(1, Math.min(totalPages, Math.floor(Number(options.page || 1) || 1)));
        targetPages = [single];
      }

      const saveAssets = options.saveAssets !== false;
      const slug =
        path
          .basename(options.pdfPath, path.extname(options.pdfPath))
          .replace(/[^a-zA-Z0-9_-]/g, '_')
          .slice(0, 48) || 'pdf_doc';
      const assetRelDir = path.posix.join('.alpha-templates', 'assets', slug);

      if (saveAssets) {
        const dirChecked = resolveSafeWorkspacePath({
          targetPath: assetRelDir,
          workspacePath: options.workspaceRoot,
          authorizedRoots: options.authorizedRoots,
          operation: 'write'
        });
        fs.mkdirSync(dirChecked.canonicalPath, { recursive: true });
      }

      const shotRes = await parser.getScreenshot({
        partial: targetPages,
        desiredWidth: 1180,
        imageBuffer: true,
        imageDataUrl: false
      });

      const pageAnalyses: IPdfPageAnalysis[] = [];
      const compositePngs: Buffer[] = [];

      for (let pageIdx = 0; pageIdx < targetPages.length; pageIdx++) {
        const pageNum = targetPages[pageIdx];
        const pdfPage = await pdfDoc.getPage(pageNum);
        const viewport = pdfPage.getViewport({ scale: 1 });
        const pageMeta = infoRes?.pages?.find((p: any) => p.pageNumber === pageNum) || infoRes?.pages?.[0];
        const pageWidthPt = Number(viewport?.width || pageMeta?.width || 595.28);
        const pageHeightPt = Number(viewport?.height || pageMeta?.height || 841.89);

        const isLetter = Math.abs(pageWidthPt - 612) < 8 && Math.abs(pageHeightPt - 792) < 8;
        const isA4 = Math.abs(pageWidthPt - 595.28) < 8 && Math.abs(pageHeightPt - 841.89) < 8;
        const formatGuess: 'A4' | 'Letter' | 'Custom' = isA4 ? 'A4' : isLetter ? 'Letter' : 'Custom';
        const orientation: 'portrait' | 'landscape' = pageWidthPt > pageHeightPt ? 'landscape' : 'portrait';

        const rawShotBytes = shotRes?.pages?.[pageIdx]?.data
          ? Buffer.from(shotRes.pages[pageIdx].data)
          : null;
        let optimizedPng: Buffer | null = null;
        if (rawShotBytes && rawShotBytes.length > 0) {
          optimizedPng = await sharp(rawShotBytes)
            .resize({ width: 1100, withoutEnlargement: true })
            .png({ compressionLevel: 8 })
            .toBuffer();
          compositePngs.push(optimizedPng);
        }

        const palette =
          optimizedPng && optimizedPng.length > 0
            ? await samplePaletteFromPng(optimizedPng)
            : { headerDominantHex: '#0F172A', pageBackgroundHex: '#FFFFFF', accentCandidateHexes: [] };

        const textContent = await pdfPage.getTextContent();
        // Geometría vectorial exacta + capa sin texto
        const vectorGeo = await extractPageVectorGeometry({
          page: pdfPage,
          pdfjs,
          pageWidthPt,
          pageHeightPt,
          renderCleanCanvas: saveAssets,
          textItems: textContent?.items || []
        });

        const fontMap = resolvePageFontMap(pdfPage, textContent?.styles);
        const { rows, legacyLines } = buildStructuredRows(
          textContent?.items || [],
          viewport,
          pageHeightPt,
          pageWidthPt,
          fontMap,
          textContent?.styles,
          vectorGeo.textColorHints,
          vectorGeo.shapes
        );
        const detectedTableLayouts = inferTableLayouts(rows, vectorGeo.shapes, vectorGeo.lines);

        // Activos de imagen + logo vectorial limpio + marca cabecera + código de barras + capa Fondo Maestro
        const extractedAssets: IPdfExtractedAsset[] = [];
        let cleanBackgroundAsset: IPdfExtractedAsset | null = null;
        const suffix = targetPages.length > 1 ? `p${pageNum}_` : '';

        if (saveAssets) {
          const writePngAsset = async (
            fileName: string,
            id: string,
            pngRaw: Buffer,
            kind: IPdfExtractedAsset['kind'],
            placementPt?: IPdfAssetPlacementPt,
            trimAlpha?: boolean
          ): Promise<IPdfExtractedAsset> => {
            const relPath = path.posix.join(assetRelDir, fileName);
            const outAsset = resolveSafeWorkspacePath({
              targetPath: relPath,
              workspacePath: options.workspaceRoot,
              authorizedRoots: options.authorizedRoots,
              operation: 'write'
            });
            let buf = pngRaw;
            if (trimAlpha) {
              try {
                const t = await sharp(buf).trim({ threshold: 8 }).png().toBuffer();
                if (t.length > 0) buf = t;
              } catch {}
            }
            const meta = await sharp(buf).metadata();
            fs.writeFileSync(outAsset.canonicalPath, buf);
            return {
              id,
              relativePath: relPath,
              canonicalPath: outAsset.canonicalPath,
              width: Number(meta.width || 0),
              height: Number(meta.height || 0),
              hasTransparency: Boolean(meta.hasAlpha),
              ...(placementPt ? { placementPt } : {}),
              pageNumber: pageNum,
              kind
            };
          };

          // 1) Si detectamos logo de marca en cabecera (mixto texto+vector+máscara como en facturas reales)
          if (vectorGeo.brandHeaderLogoCrop) {
            extractedAssets.push(
              await writePngAsset(
                `brand_logo_${suffix}1.png`,
                `brand_logo_${suffix}1`,
                vectorGeo.brandHeaderLogoCrop.pngBuffer,
                'brand-header-logo',
                {
                  xPt: vectorGeo.brandHeaderLogoCrop.xPt,
                  yTopPt: vectorGeo.brandHeaderLogoCrop.yTopPt,
                  widthPt: vectorGeo.brandHeaderLogoCrop.widthPt,
                  heightPt: vectorGeo.brandHeaderLogoCrop.heightPt
                },
                true
              )
            );
          } else if (vectorGeo.vectorLogoCrop) {
            extractedAssets.push(
              await writePngAsset(
                `vector_logo_${suffix}1.png`,
                `vector_logo_${suffix}1`,
                vectorGeo.vectorLogoCrop.pngBuffer,
                'vector-logo-crop',
                {
                  xPt: vectorGeo.vectorLogoCrop.xPt,
                  yTopPt: vectorGeo.vectorLogoCrop.yTopPt,
                  widthPt: vectorGeo.vectorLogoCrop.widthPt,
                  heightPt: vectorGeo.vectorLogoCrop.heightPt
                },
                true
              )
            );
          }

          // 2) Código de barras si se detectó en cabecera/lateral
          if (vectorGeo.barcodeCrop) {
            extractedAssets.push(
              await writePngAsset(
                `barcode_${suffix}1.png`,
                `barcode_${suffix}1`,
                vectorGeo.barcodeCrop.pngBuffer,
                'barcode-crop',
                {
                  xPt: vectorGeo.barcodeCrop.xPt,
                  yTopPt: vectorGeo.barcodeCrop.yTopPt,
                  widthPt: vectorGeo.barcodeCrop.widthPt,
                  heightPt: vectorGeo.barcodeCrop.heightPt
                },
                false
              )
            );
          }

          // 3) Imágenes raster incrustadas (marcas de agua, sellos, logos bitmap)
          const imgRes = await parser.getImage({
            partial: [pageNum],
            imageThreshold: 12,
            imageBuffer: true,
            imageDataUrl: false
          });
          const pageImgs = imgRes?.pages?.[0]?.images || [];
          let savedCount = 0;

          for (let imgIdx = 0; imgIdx < pageImgs.length; imgIdx++) {
            const emb = pageImgs[imgIdx];
            if (!emb?.data || emb.data.length === 0) continue;
            const placement = matchPlacementForAsset(
              imgIdx,
              Number(emb.width || 0),
              Number(emb.height || 0),
              vectorGeo.placedImages
            );
            // Evitar duplicar si ya extrajimos brandHeaderLogoCrop cubriendo exactamente esa misma caja superior
            const overlapsBrandLogo = Boolean(
              vectorGeo.brandHeaderLogoCrop &&
                placement &&
                placement.yTopPt < pageHeightPt * 0.2 &&
                Math.abs(placement.xPt - vectorGeo.brandHeaderLogoCrop.xPt) < 40
            );
            if (overlapsBrandLogo) continue;

            savedCount += 1;
            const pngBytes = await sharp(Buffer.from(emb.data)).png().toBuffer();
            extractedAssets.push(
              await writePngAsset(
                `logo_asset_${suffix}${savedCount}.png`,
                `asset_${suffix}${savedCount}`,
                pngBytes,
                'embedded-image',
                placement,
                false
              )
            );
            if (savedCount >= 6) break;
          }

          if (extractedAssets.length === 0 && optimizedPng && optimizedPng.length > 0) {
            const meta = await sharp(optimizedPng).metadata();
            if (meta.width && meta.height) {
              const cropH = Math.max(80, Math.min(meta.height, Math.round(meta.height * 0.2)));
              const cropBuf = await sharp(optimizedPng)
                .extract({ left: 0, top: 0, width: meta.width, height: cropH })
                .png()
                .toBuffer();
              extractedAssets.push(
                await writePngAsset(
                  `header_band_crop_p${pageNum}.png`,
                  `header_fallback_p${pageNum}`,
                  cropBuf,
                  'header-crop-fallback',
                  {
                    xPt: 0,
                    yTopPt: 0,
                    widthPt: Math.round(pageWidthPt * 100) / 100,
                    heightPt: Math.round((cropH / meta.height) * pageHeightPt * 100) / 100
                  },
                  false
                )
              );
            }
          }

          if (vectorGeo.cleanMasterBackgroundPng25x) {
            cleanBackgroundAsset = await writePngAsset(
              `clean_background_p${pageNum}.png`,
              `clean_bg_p${pageNum}`,
              vectorGeo.cleanMasterBackgroundPng25x,
              'clean-master-background',
              {
                xPt: 0,
                yTopPt: 0,
                widthPt: Math.round(pageWidthPt * 100) / 100,
                heightPt: Math.round(pageHeightPt * 100) / 100
              },
              false
            );
          }
        }

        let minX = pageWidthPt;
        let maxRightX = 0;
        let minY = pageHeightPt;
        let maxY = 0;
        for (const r of rows) {
          for (const run of r.runs) {
            if (run.xLeftPt > 2 && run.xLeftPt < minX) minX = run.xLeftPt;
            if (run.xRightPt < pageWidthPt - 2 && run.xRightPt > maxRightX) maxRightX = run.xRightPt;
          }
          if (r.yTopPt > 2 && r.yTopPt < minY) minY = r.yTopPt;
          if (r.yTopPt > maxY) maxY = r.yTopPt;
        }

        let detectedTables: unknown[] = [];
        try {
          const tblRes = await parser.getTable({ partial: [pageNum] });
          detectedTables = (tblRes?.pages?.[0]?.tables || []).slice(0, 8);
        } catch {}

        const textRes = await parser.getText({ partial: [pageNum] });
        const rawTextExcerpt = String(textRes?.text || '').trim().slice(0, 12000);

        const uniqueFonts = Array.from(fontMap.values()).map((f) => ({
          familyName: f.familyName,
          cssFontStack: f.cssFontStack,
          isBold: f.isBold,
          isItalic: f.isItalic
        }));

        const pageAnalysis: IPdfPageAnalysis = {
          pageNumber: pageNum,
          pageSizePt: {
            width: Math.round(pageWidthPt * 100) / 100,
            height: Math.round(pageHeightPt * 100) / 100,
            formatGuess,
            orientation
          },
          estimatedMarginsPt: {
            left: minX < pageWidthPt ? Math.round(minX) : 36,
            right: maxRightX > 0 ? Math.max(16, Math.round(pageWidthPt - maxRightX)) : 36,
            top: minY < pageHeightPt ? Math.round(minY) : 32,
            bottom: maxY > 0 ? Math.max(24, Math.round(pageHeightPt - maxY)) : 32
          },
          colorPaletteHints: palette,
          detectedFonts: uniqueFonts,
          detectedShapes: vectorGeo.shapes,
          detectedLines: vectorGeo.lines,
          detectedTableLayouts,
          extractedAssets,
          cleanBackgroundAsset,
          positionedRows: rows,
          positionedLines: legacyLines,
          detectedTables,
          rawTextExcerpt
        };
        pageAnalysis.htmlBlueprint = buildPageMasterHtmlBlueprint(pageAnalysis);
        pageAnalyses.push(pageAnalysis);
      }

      // Componer hoja de contacto si se analizaron varias páginas para visión en 1 adjunto
      let finalAttachmentPng: Buffer | null = compositePngs[0] || null;
      if (compositePngs.length > 1) {
        const metas = await Promise.all(compositePngs.map((buf) => sharp(buf).metadata()));
        const maxW = Math.max(...metas.map((m) => m.width || 900));
        const resizedBuffers: Buffer[] = [];
        let totalH = 0;
        for (let i = 0; i < compositePngs.length; i++) {
          const resized = await sharp(compositePngs[i])
            .resize({ width: Math.min(960, maxW), withoutEnlargement: true })
            .png()
            .toBuffer();
          const rm = await sharp(resized).metadata();
          resizedBuffers.push(resized);
          totalH += (rm.height || 800) + (i > 0 ? 12 : 0);
        }
        const compositeInputs: Array<{ input: Buffer; top: number; left: number }> = [];
        let curY = 0;
        for (const buf of resizedBuffers) {
          const rm = await sharp(buf).metadata();
          compositeInputs.push({ input: buf, top: curY, left: 0 });
          curY += (rm.height || 800) + 12;
        }
        finalAttachmentPng = await sharp({
          create: {
            width: Math.min(960, maxW),
            height: Math.max(1, totalH),
            channels: 4,
            background: { r: 15, g: 23, b: 42, alpha: 1 }
          }
        })
          .composite(compositeInputs)
          .png({ compressionLevel: 8 })
          .toBuffer();
      }

      const inspectId = `pdf_insp_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;
      if (finalAttachmentPng && finalAttachmentPng.length > 0) {
        this.putTransientAttachment(inspectId, 'image/png', finalAttachmentPng.toString('base64'));
      }

      const primary = pageAnalyses[0];
      const recommendedCloneStrategy: 'dynamic-html' | 'master-background' =
        primary.detectedShapes.some((s) => s.kind === 'circle_or_curve') ||
        primary.detectedShapes.length >= 10
          ? 'master-background'
          : 'dynamic-html';

      return {
        inspectId,
        sourcePath: options.pdfPath,
        pageAnalyzed: primary.pageNumber,
        pagesAnalyzed: targetPages,
        totalPages,
        pageSizePt: primary.pageSizePt,
        estimatedMarginsPt: primary.estimatedMarginsPt,
        colorPaletteHints: primary.colorPaletteHints,
        detectedFonts: primary.detectedFonts,
        detectedShapes: primary.detectedShapes,
        detectedLines: primary.detectedLines,
        detectedTableLayouts: primary.detectedTableLayouts,
        extractedAssets: pageAnalyses.flatMap((p) => p.extractedAssets),
        cleanBackgroundAsset: primary.cleanBackgroundAsset,
        positionedRows: primary.positionedRows,
        positionedLines: primary.positionedLines,
        detectedTables: primary.detectedTables,
        rawTextExcerpt: primary.rawTextExcerpt,
        htmlBlueprint: primary.htmlBlueprint,
        ...(pageAnalyses.length > 1 ? { pages: pageAnalyses } : {}),
        screenshotSizeBytes: finalAttachmentPng ? finalAttachmentPng.length : 0,
        recommendedCloneStrategy,
        instructionsForCloning:
          'Has recibido htmlBlueprint (borrador HTML+CSS ya montado en pt exactos con cleanBackgroundAsset, logo real de marca, código de barras si hay y TODOS los textos fijos y rotados en su coordenada exacta). ' +
          'IMPORTANTE: cleanBackgroundAsset contiene ÚNICAMENTE líneas, cajas y marcas de agua gráficas (SIN textos fijos, cabeceras, importes ni condiciones legales). Por eso NO debes omitir ni borrar los textos fijos de cabecera, tabla, totales, casillas ni LOPD. ' +
          'Parte de htmlBlueprint (conservando <img src="cleanBackgroundAsset">, el logo de marca, el código de barras y todos los textos fijos), sustituye únicamente los datos que te pidió cambiar el usuario (cliente, fechas, filas en TABLE_ZONE y totales), y llama PRIMERO a office_preview_pdf_draft({ sourcePdfPath, html, assetPaths, pageSize, pageWidthPt, pageHeightPt }) comprobando que visualSimilarityPct e inkRecallPct superen el 85% y no falten textos antes de llamar a office_create_pdf.'
      };
    } finally {
      await pdfDoc.destroy().catch(() => {});
      await parser.destroy().catch(() => {});
    }
  }
}
