import { createCanvas, ImageData } from '@napi-rs/canvas';

export interface IPdfDetectedShape {
  kind: 'rect' | 'band' | 'circle_or_curve' | 'hline' | 'vline';
  xPt: number;
  yTopPt: number;
  widthPt: number;
  heightPt: number;
  fillHex?: string;
  strokeHex?: string;
  strokeWidthPt?: number;
  opacity?: number;
}

export interface IPdfPlacedImage {
  objId: string;
  xPt: number;
  yTopPt: number;
  widthPt: number;
  heightPt: number;
  pixelWidth: number;
  pixelHeight: number;
}

export interface IPdfTextColorHint {
  xPt: number;
  yTopPt: number;
  fontId: string;
  fillHex: string;
  renderingMode?: number;
}

export interface IPdfResolvedFontInfo {
  fontId: string;
  rawName: string;
  familyName: string;
  cssFontStack: string;
  isBold: boolean;
  isItalic: boolean;
  genericFamily: 'sans-serif' | 'serif' | 'monospace';
}

export interface IPdfVectorExtractionResult {
  shapes: IPdfDetectedShape[];
  lines: IPdfDetectedShape[];
  placedImages: IPdfPlacedImage[];
  textColorHints: IPdfTextColorHint[];
  hasShadingOps: boolean;
  hasComplexForms: boolean;
  nonTextCanvasPng25x: Buffer | null;
  cleanMasterBackgroundPng25x: Buffer | null;
  vectorLogoCrop: {
    pngBuffer: Buffer;
    xPt: number;
    yTopPt: number;
    widthPt: number;
    heightPt: number;
  } | null;
  brandHeaderLogoCrop: {
    pngBuffer: Buffer;
    xPt: number;
    yTopPt: number;
    widthPt: number;
    heightPt: number;
  } | null;
  barcodeCrop: {
    pngBuffer: Buffer;
    xPt: number;
    yTopPt: number;
    widthPt: number;
    heightPt: number;
  } | null;
}

interface GraphicsState {
  ctm: number[];
  fillHex: string;
  strokeHex: string;
  lineWidth: number;
  fillAlpha: number;
  strokeAlpha: number;
  dashArray: number[];
  textRenderingMode: number;
}

function clampByte(n: number): number {
  return Math.max(0, Math.min(255, Math.round(n)));
}

function rgbBytesToHex(r: number, g: number, b: number): string {
  return (
    '#' +
    [clampByte(r), clampByte(g), clampByte(b)]
      .map((v) => v.toString(16).padStart(2, '0'))
      .join('')
      .toUpperCase()
  );
}

function parseColorArgsToHex(rawArgs: unknown, mode: 'rgb' | 'gray' | 'cmyk'): string {
  if (!Array.isArray(rawArgs) || rawArgs.length === 0) return '#000000';
  const first = rawArgs[0];

  if (typeof first === 'string' && /^#[0-9a-f]{3,8}$/i.test(first.trim())) {
    const clean = first.trim().toUpperCase();
    if (clean.length === 4) {
      return `#${clean[1]}${clean[1]}${clean[2]}${clean[2]}${clean[3]}${clean[3]}`;
    }
    return clean.slice(0, 7);
  }

  if (mode === 'gray') {
    const gRaw = Number(first ?? 0);
    const g = gRaw <= 1 && rawArgs.length === 1 ? gRaw * 255 : gRaw;
    return rgbBytesToHex(g, g, g);
  }

  if (mode === 'cmyk' && rawArgs.length >= 4) {
    const norm = (v: number) => (v > 1 ? v / 100 : Math.max(0, Math.min(1, v)));
    const c = norm(Number(rawArgs[0] || 0));
    const m = norm(Number(rawArgs[1] || 0));
    const y = norm(Number(rawArgs[2] || 0));
    const k = norm(Number(rawArgs[3] || 0));
    const r = 255 * (1 - c) * (1 - k);
    const g = 255 * (1 - m) * (1 - k);
    const b = 255 * (1 - y) * (1 - k);
    return rgbBytesToHex(r, g, b);
  }

  const values: number[] =
    first && typeof first === 'object' && 'length' in (first as any)
      ? Array.from(first as ArrayLike<number>).map(Number)
      : rawArgs.map(Number);

  if (values.length >= 3) {
    const usesUnitRange = values[0] <= 1 && values[1] <= 1 && values[2] <= 1 && values.some((v) => v > 0 && v < 1);
    const scale = usesUnitRange ? 255 : 1;
    return rgbBytesToHex(values[0] * scale, values[1] * scale, values[2] * scale);
  }
  return '#000000';
}

function mulMatrix(a: number[], b: number[]): number[] {
  return [
    a[0] * b[0] + a[2] * b[1],
    a[1] * b[0] + a[3] * b[1],
    a[0] * b[2] + a[2] * b[3],
    a[1] * b[2] + a[3] * b[3],
    a[0] * b[4] + a[2] * b[5] + a[4],
    a[1] * b[4] + a[3] * b[5] + a[5]
  ];
}

function applyPoint(m: number[], x: number, y: number): [number, number] {
  return [m[0] * x + m[2] * y + m[4], m[1] * x + m[3] * y + m[5]];
}

function transformBBox(m: number[], minMax: ArrayLike<number>): { xPt: number; yTopPt: number; widthPt: number; heightPt: number } {
  const x0 = Number(minMax[0] || 0);
  const y0 = Number(minMax[1] || 0);
  const x1 = Number(minMax[2] || 0);
  const y1 = Number(minMax[3] || 0);
  const corners: Array<[number, number]> = [
    applyPoint(m, x0, y0),
    applyPoint(m, x1, y0),
    applyPoint(m, x0, y1),
    applyPoint(m, x1, y1)
  ];
  const xs = corners.map((c) => c[0]);
  const ys = corners.map((c) => c[1]);
  const left = Math.min(...xs);
  const right = Math.max(...xs);
  const top = Math.min(...ys);
  const bottom = Math.max(...ys);
  return {
    xPt: Math.round(left * 100) / 100,
    yTopPt: Math.round(top * 100) / 100,
    widthPt: Math.round((right - left) * 100) / 100,
    heightPt: Math.round((bottom - top) * 100) / 100
  };
}

function mapFontFamilyToCssStack(rawName: string, generic: 'sans-serif' | 'serif' | 'monospace'): string {
  const cleaned = rawName.replace(/^[A-Z]{6}\+/, '').replace(/-(Bold|Italic|Oblique|Regular|Medium|Light|SemiBold|Black).*$/i, '').trim();
  const base = cleaned.replace(/PS(MT)?$/i, '').trim();
  const lower = base.toLowerCase();

  const knownStacks: Array<[RegExp, string]> = [
    [/calibri/, "'Calibri', 'Carlito', Arial, sans-serif"],
    [/cambria/, "'Cambria', Georgia, 'Times New Roman', serif"],
    [/segoe/, "'Segoe UI', 'Calibri', Arial, sans-serif"],
    [/helvetica|arial/, "'Arial', 'Helvetica Neue', 'Liberation Sans', sans-serif"],
    [/times/, "'Times New Roman', Georgia, serif"],
    [/courier|consolas|mono/, "'Consolas', 'Courier New', monospace"],
    [/montserrat|poppins|inter|roboto|lato|open\s*sans/, `'${base}', Arial, sans-serif`],
    [/georgia|garamond/, `'${base}', Georgia, serif`],
    [/verdana|tahoma|trebuchet/, `'${base}', Arial, sans-serif`]
  ];

  for (const [pattern, stack] of knownStacks) {
    if (pattern.test(lower)) return stack;
  }
  if (base && /^[A-Za-z0-9 _-]+$/.test(base)) {
    const fallback = generic === 'serif' ? "Georgia, 'Times New Roman', serif" : generic === 'monospace' ? "'Consolas', 'Courier New', monospace" : "Arial, 'Helvetica Neue', sans-serif";
    return `'${base}', ${fallback}`;
  }
  return generic === 'serif'
    ? "'Times New Roman', Georgia, serif"
    : generic === 'monospace'
      ? "'Consolas', 'Courier New', monospace"
      : "Arial, 'Helvetica Neue', sans-serif";
}

export function resolvePageFontMap(page: any, textStyles: Record<string, any> | undefined): Map<string, IPdfResolvedFontInfo> {
  const map = new Map<string, IPdfResolvedFontInfo>();
  const styleEntries = Object.entries(textStyles || {});

  for (const [fontId, meta] of styleEntries) {
    let rawName = '';
    let isBold = false;
    let isItalic = false;

    try {
      if (page?.commonObjs?.has?.(fontId)) {
        const fontObj = page.commonObjs.get(fontId);
        if (typeof fontObj?.name === 'string') rawName = fontObj.name;
        if (typeof fontObj?.bold === 'boolean') isBold = fontObj.bold;
        if (typeof fontObj?.italic === 'boolean') isItalic = fontObj.italic;
      }
    } catch {}

    const styleFamily = String(meta?.fontFamily || 'sans-serif').toLowerCase();
    const genericFamily: 'sans-serif' | 'serif' | 'monospace' = styleFamily.includes('mono')
      ? 'monospace'
      : styleFamily.includes('serif') && !styleFamily.includes('sans')
        ? 'serif'
        : 'sans-serif';

    if (!isBold && /(bold|black|heavy|semibold|demi)/i.test(rawName)) isBold = true;
    if (!isItalic && /(italic|oblique)/i.test(rawName)) isItalic = true;

    const cleanFamily = rawName
      .replace(/^[A-Z]{6}\+/, '')
      .replace(/(PS)?(MT)?$/i, '')
      .replace(/[-_,](Bold|Italic|Oblique|Regular|Medium|Light|SemiBold|Black)+/gi, '')
      .trim() || genericFamily;

    map.set(fontId, {
      fontId,
      rawName: rawName || fontId,
      familyName: cleanFamily,
      cssFontStack: mapFontFamilyToCssStack(rawName || genericFamily, genericFamily),
      isBold,
      isItalic,
      genericFamily
    });
  }

  return map;
}

function drawConstructPathToCanvas(
  ctx: any,
  pathArr: ArrayLike<number>,
  drawOp: number,
  ops: Record<string, number>,
  state: GraphicsState
): void {
  if (!pathArr || pathArr.length === 0) return;
  ctx.beginPath();
  for (let i = 0; i < pathArr.length; ) {
    const code = pathArr[i++];
    if (code === 0) {
      ctx.moveTo(pathArr[i++], pathArr[i++]);
    } else if (code === 1) {
      ctx.lineTo(pathArr[i++], pathArr[i++]);
    } else if (code === 2) {
      ctx.bezierCurveTo(
        pathArr[i++],
        pathArr[i++],
        pathArr[i++],
        pathArr[i++],
        pathArr[i++],
        pathArr[i++]
      );
    } else if (code === 3) {
      ctx.closePath();
    } else {
      break;
    }
  }

  const isClose =
    drawOp === ops.closeStroke ||
    drawOp === ops.closeFillStroke ||
    drawOp === ops.closeEOFillStroke;
  if (isClose) {
    ctx.closePath();
  }

  const shouldFill =
    drawOp === ops.fill ||
    drawOp === ops.eoFill ||
    drawOp === ops.fillStroke ||
    drawOp === ops.eoFillStroke ||
    drawOp === ops.closeFillStroke ||
    drawOp === ops.closeEOFillStroke;
  const shouldStroke =
    drawOp === ops.stroke ||
    drawOp === ops.closeStroke ||
    drawOp === ops.fillStroke ||
    drawOp === ops.eoFillStroke ||
    drawOp === ops.closeFillStroke ||
    drawOp === ops.closeEOFillStroke;
  const isEvenOdd =
    drawOp === ops.eoFill ||
    drawOp === ops.eoFillStroke ||
    drawOp === ops.closeEOFillStroke;

  if (shouldFill) {
    ctx.save();
    ctx.globalAlpha = state.fillAlpha;
    ctx.fillStyle = state.fillHex;
    ctx.fill(isEvenOdd ? 'evenodd' : 'nonzero');
    ctx.restore();
  }
  if (shouldStroke) {
    ctx.save();
    ctx.globalAlpha = state.strokeAlpha;
    ctx.strokeStyle = state.strokeHex;
    ctx.lineWidth = Math.max(0.25, state.lineWidth);
    if (state.dashArray.length > 0 && typeof ctx.setLineDash === 'function') {
      ctx.setLineDash(state.dashArray);
    }
    ctx.stroke();
    ctx.restore();
  }
}

function pdfImageObjToCanvas(
  imgObj: any,
  imageKind: Record<string, number>,
  maskFillHex?: string
): any | null {
  if (!imgObj || !imgObj.width || !imgObj.height || !imgObj.data) return null;
  const w = Number(imgObj.width);
  const h = Number(imgObj.height);
  const src = imgObj.data as Uint8Array | Uint8ClampedArray;
  const rgba = new Uint8ClampedArray(w * h * 4);

  const hexClean = (maskFillHex || '#000000').replace('#', '');
  const fillR = hexClean.length === 6 ? parseInt(hexClean.slice(0, 2), 16) : 0;
  const fillG = hexClean.length === 6 ? parseInt(hexClean.slice(2, 4), 16) : 0;
  const fillB = hexClean.length === 6 ? parseInt(hexClean.slice(4, 6), 16) : 0;

  if (imgObj.kind === imageKind.RGBA_32BPP || src.length === w * h * 4) {
    rgba.set(src.subarray(0, w * h * 4));
  } else if (imgObj.kind === imageKind.RGB_24BPP || src.length === w * h * 3) {
    for (let i = 0, p = 0; i < w * h; i++, p += 3) {
      const q = i * 4;
      rgba[q] = src[p];
      rgba[q + 1] = src[p + 1];
      rgba[q + 2] = src[p + 2];
      rgba[q + 3] = 255;
    }
  } else if (src.length === w * h) {
    // Máscara de 1 byte por píxel
    for (let i = 0; i < w * h; i++) {
      const q = i * 4;
      const a = maskFillHex ? (imgObj.inverseDecode ? src[i] : 255 - src[i]) : src[i];
      rgba[q] = maskFillHex ? fillR : src[i];
      rgba[q + 1] = maskFillHex ? fillG : src[i];
      rgba[q + 2] = maskFillHex ? fillB : src[i];
      rgba[q + 3] = maskFillHex ? a : 255;
    }
  } else if (imgObj.kind === imageKind.GRAYSCALE_1BPP || src.length >= Math.ceil((w * h) / 8)) {
    const strideBytes = Math.ceil(w / 8);
    const isBitPacked = src.length >= strideBytes * h;
    let bitIdx = 0;
    for (let y = 0; y < h; y++) {
      for (let x = 0; x < w; x++) {
        const byte = isBitPacked ? src[y * strideBytes + Math.floor(x / 8)] : src[Math.floor(bitIdx / 8)];
        const bitOffset = isBitPacked ? 7 - (x % 8) : 7 - (bitIdx % 8);
        const bit = (byte >> bitOffset) & 1;
        const q = (y * w + x) * 4;
        if (maskFillHex) {
          const paintBit = imgObj.inverseDecode ? bit === 1 : bit === 0;
          rgba[q] = fillR;
          rgba[q + 1] = fillG;
          rgba[q + 2] = fillB;
          rgba[q + 3] = paintBit ? 255 : 0;
        } else {
          const val = bit ? 255 : 0;
          rgba[q] = val;
          rgba[q + 1] = val;
          rgba[q + 2] = val;
          rgba[q + 3] = 255;
        }
        bitIdx++;
      }
    }
  } else {
    return null;
  }

  const offCanvas = createCanvas(w, h);
  const offCtx = offCanvas.getContext('2d');
  const imageData = new ImageData(rgba, w, h);
  offCtx.putImageData(imageData, 0, 0);
  return offCanvas;
}

/**
 * Convierte únicamente el blanco exterior conectado a los bordes del recorte en transparente
 * (flood-fill BFS) preservando intactos textos blancos dentro de logotipos oscuros/azules.
 */
function makeOuterWhiteTransparent(canvas: any): Buffer {
  const ctx = canvas.getContext('2d');
  const w = canvas.width;
  const h = canvas.height;
  const imgData = ctx.getImageData(0, 0, w, h);
  const d = imgData.data;
  const visited = new Uint8Array(w * h);
  const queue = new Int32Array(w * h);
  let head = 0;
  let tail = 0;

  const isNearWhite = (idx: number) => d[idx] >= 244 && d[idx + 1] >= 244 && d[idx + 2] >= 244;
  const enqueue = (x: number, y: number) => {
    const pos = y * w + x;
    if (visited[pos]) return;
    if (!isNearWhite(pos * 4)) return;
    visited[pos] = 1;
    queue[tail++] = pos;
  };

  for (let x = 0; x < w; x++) {
    enqueue(x, 0);
    enqueue(x, h - 1);
  }
  for (let y = 1; y < h - 1; y++) {
    enqueue(0, y);
    enqueue(w - 1, y);
  }

  while (head < tail) {
    const pos = queue[head++];
    d[pos * 4 + 3] = 0;
    const x = pos % w;
    const y = (pos - x) / w;
    if (x > 0) enqueue(x - 1, y);
    if (x + 1 < w) enqueue(x + 1, y);
    if (y > 0) enqueue(x, y - 1);
    if (y + 1 < h) enqueue(x, y + 1);
  }

  ctx.putImageData(imgData, 0, 0);
  return canvas.toBuffer('image/png');
}

function cropNativeRegionTransparent(
  fullCanvas: any,
  scale: number,
  pageWidthPt: number,
  pageHeightPt: number,
  boxPt: { xPt: number; yTopPt: number; widthPt: number; heightPt: number },
  makeOuterWhiteAlpha: boolean
): { pngBuffer: Buffer; xPt: number; yTopPt: number; widthPt: number; heightPt: number } | null {
  const minXPt = Math.max(0, boxPt.xPt);
  const minYPt = Math.max(0, boxPt.yTopPt);
  const maxXPt = Math.min(pageWidthPt, boxPt.xPt + boxPt.widthPt);
  const maxYPt = Math.min(pageHeightPt, boxPt.yTopPt + boxPt.heightPt);
  const wPt = Math.round((maxXPt - minXPt) * 100) / 100;
  const hPt = Math.round((maxYPt - minYPt) * 100) / 100;
  if (wPt < 10 || hPt < 10) return null;

  const sx = Math.max(0, Math.floor(minXPt * scale));
  const sy = Math.max(0, Math.floor(minYPt * scale));
  const sw = Math.min(fullCanvas.width - sx, Math.max(8, Math.ceil(wPt * scale)));
  const sh = Math.min(fullCanvas.height - sy, Math.max(8, Math.ceil(hPt * scale)));
  if (sw < 8 || sh < 8) return null;

  const crop = createCanvas(sw, sh);
  const cCtx = crop.getContext('2d');
  cCtx.drawImage(fullCanvas, sx, sy, sw, sh, 0, 0, sw, sh);
  const pngBuffer = makeOuterWhiteAlpha ? makeOuterWhiteTransparent(crop) : crop.toBuffer('image/png');
  return { pngBuffer, xPt: minXPt, yTopPt: minYPt, widthPt: wPt, heightPt: hPt };
}

function createInitialState(): GraphicsState {
  return {
    ctm: [1, 0, 0, 1, 0, 0],
    fillHex: '#000000',
    strokeHex: '#000000',
    lineWidth: 1,
    fillAlpha: 1,
    strokeAlpha: 1,
    dashArray: [],
    textRenderingMode: 0
  };
}

/**
 * Extrae geometría vectorial real (cajas, líneas, imágenes posicionadas, colores de texto)
 * y genera una capa RGBA limpia sin texto (incluso cuando hay fuentes TrueType embebidas)
 * para logos vectoriales transparentes y Modo Fondo Maestro.
 */
export async function extractPageVectorGeometry(options: {
  page: any;
  pdfjs: any;
  pageWidthPt: number;
  pageHeightPt: number;
  renderCleanCanvas?: boolean;
  textItems?: any[];
}): Promise<IPdfVectorExtractionResult> {
  const { page, pdfjs, pageWidthPt, pageHeightPt } = options;
  const OPS = pdfjs.OPS as Record<string, number>;
  const ImageKind = (pdfjs.ImageKind || { GRAYSCALE_1BPP: 1, RGB_24BPP: 2, RGBA_32BPP: 3 }) as Record<string, number>;

  const viewport1x = page.getViewport({ scale: 1 });
  const viewport25x = page.getViewport({ scale: 2.5 });
  const opList = await page.getOperatorList();

  const shapes: IPdfDetectedShape[] = [];
  const lines: IPdfDetectedShape[] = [];
  const placedImages: IPdfPlacedImage[] = [];
  const textColorHints: IPdfTextColorHint[] = [];
  let hasShadingOps = false;
  let hasComplexForms = false;

  const shouldRender = options.renderCleanCanvas !== false;
  // Asegurar que page.objs y page.commonObjs queden resueltos antes de inspeccionar fuentes/imágenes
  let fullRendered25xCanvas: any = null;
  if (shouldRender) {
    fullRendered25xCanvas = createCanvas(
      Math.max(1, Math.ceil(viewport25x.width)),
      Math.max(1, Math.ceil(viewport25x.height))
    );
    await page.render({
      canvas: fullRendered25xCanvas,
      viewport: viewport25x,
      background: 'rgba(255,255,255,1)'
    }).promise;
  } else {
    const probeCanvas = createCanvas(
      Math.max(1, Math.ceil(viewport1x.width * 0.25)),
      Math.max(1, Math.ceil(viewport1x.height * 0.25))
    );
    await page.render({
      canvas: probeCanvas,
      viewport: page.getViewport({ scale: 0.25 }),
      background: 'rgba(255,255,255,1)'
    }).promise;
  }

  const canvas = shouldRender
    ? createCanvas(Math.max(1, Math.ceil(viewport25x.width)), Math.max(1, Math.ceil(viewport25x.height)))
    : null;
  const ctx = canvas ? canvas.getContext('2d') : null;
  if (ctx) {
    ctx.setTransform(
      viewport25x.transform[0],
      viewport25x.transform[1],
      viewport25x.transform[2],
      viewport25x.transform[3],
      viewport25x.transform[4],
      viewport25x.transform[5]
    );
  }

  interface RecordedVectorDrawOp {
    shapeMeta: IPdfDetectedShape;
    ctmSnapshot: number[];
    dataArr: ArrayLike<number>;
    drawOp: number;
    stateSnapshot: GraphicsState;
  }
  const recordedLogoOps: RecordedVectorDrawOp[] = [];

  let state = createInitialState();
  const stack: GraphicsState[] = [];
  let inText = false;
  let textMatrix = [1, 0, 0, 1, 0, 0];
  let currentFontId = '';
  let textLeading = 0;

  const fnArray = opList?.fnArray || [];
  const argsArray = opList?.argsArray || [];

  for (let i = 0; i < fnArray.length; i++) {
    const fn = fnArray[i];
    const args = argsArray[i] || [];

    switch (fn) {
      case OPS.save: {
        stack.push({
          ctm: [...state.ctm],
          fillHex: state.fillHex,
          strokeHex: state.strokeHex,
          lineWidth: state.lineWidth,
          fillAlpha: state.fillAlpha,
          strokeAlpha: state.strokeAlpha,
          dashArray: [...state.dashArray],
          textRenderingMode: state.textRenderingMode
        });
        ctx?.save();
        break;
      }
      case OPS.restore: {
        const prev = stack.pop();
        if (prev) state = prev;
        ctx?.restore();
        break;
      }
      case OPS.transform: {
        if (Array.isArray(args) && args.length >= 6) {
          const m = args.map(Number);
          state.ctm = mulMatrix(state.ctm, m);
          ctx?.transform(m[0], m[1], m[2], m[3], m[4], m[5]);
        }
        break;
      }
      case OPS.setFillRGBColor:
        state.fillHex = parseColorArgsToHex(args, 'rgb');
        break;
      case OPS.setFillGray:
        state.fillHex = parseColorArgsToHex(args, 'gray');
        break;
      case OPS.setFillCMYKColor:
        state.fillHex = parseColorArgsToHex(args, 'cmyk');
        break;
      case OPS.setFillColorSpace:
        // Al cambiar de espacio de color (ej. tras texto blanco en un logo), reiniciar a color base oscuro
        state.fillHex = '#000000';
        break;
      case OPS.setFillColor:
      case OPS.setFillColorN: {
        if (Array.isArray(args) && args.length === 1 && typeof args[0] === 'number') {
          state.fillHex = parseColorArgsToHex(args, 'gray');
        } else if (Array.isArray(args) && args.length >= 4 && args.every((v) => typeof v === 'number')) {
          state.fillHex = parseColorArgsToHex(args, 'cmyk');
        } else if (Array.isArray(args) && (args.length === 3 || typeof args[0] === 'string')) {
          state.fillHex = parseColorArgsToHex(args, 'rgb');
        } else {
          state.fillHex = '#000000';
        }
        break;
      }
      case OPS.setStrokeRGBColor:
        state.strokeHex = parseColorArgsToHex(args, 'rgb');
        break;
      case OPS.setStrokeGray:
        state.strokeHex = parseColorArgsToHex(args, 'gray');
        break;
      case OPS.setStrokeCMYKColor:
        state.strokeHex = parseColorArgsToHex(args, 'cmyk');
        break;
      case OPS.setStrokeColorSpace:
        state.strokeHex = '#000000';
        break;
      case OPS.setStrokeColor:
      case OPS.setStrokeColorN: {
        if (Array.isArray(args) && args.length === 1 && typeof args[0] === 'number') {
          state.strokeHex = parseColorArgsToHex(args, 'gray');
        } else if (Array.isArray(args) && args.length >= 4 && args.every((v) => typeof v === 'number')) {
          state.strokeHex = parseColorArgsToHex(args, 'cmyk');
        } else if (Array.isArray(args) && (args.length === 3 || typeof args[0] === 'string')) {
          state.strokeHex = parseColorArgsToHex(args, 'rgb');
        } else {
          state.strokeHex = '#000000';
        }
        break;
      }
      case OPS.setLineWidth:
        state.lineWidth = Math.max(0.25, Number(args[0] || 1));
        break;
      case OPS.setDash:
        state.dashArray = Array.isArray(args[0]) ? args[0].map(Number) : [];
        break;
      case OPS.setGState: {
        const entries = Array.isArray(args[0]) ? args[0] : [];
        for (const pair of entries) {
          if (Array.isArray(pair) && pair[0] === 'ca' && typeof pair[1] === 'number') {
            state.fillAlpha = Math.max(0, Math.min(1, pair[1]));
          } else if (Array.isArray(pair) && pair[0] === 'CA' && typeof pair[1] === 'number') {
            state.strokeAlpha = Math.max(0, Math.min(1, pair[1]));
          }
        }
        break;
      }
      case OPS.shadingFill: {
        hasShadingOps = true;
        break;
      }
      case OPS.paintFormXObjectBegin: {
        hasComplexForms = true;
        stack.push({
          ctm: [...state.ctm],
          fillHex: state.fillHex,
          strokeHex: state.strokeHex,
          lineWidth: state.lineWidth,
          fillAlpha: state.fillAlpha,
          strokeAlpha: state.strokeAlpha,
          dashArray: [...state.dashArray],
          textRenderingMode: state.textRenderingMode
        });
        ctx?.save();
        if (Array.isArray(args[0]) && args[0].length >= 6) {
          const m = args[0].map(Number);
          state.ctm = mulMatrix(state.ctm, m);
          ctx?.transform(m[0], m[1], m[2], m[3], m[4], m[5]);
        }
        break;
      }
      case OPS.paintFormXObjectEnd: {
        const prev = stack.pop();
        if (prev) state = prev;
        ctx?.restore();
        break;
      }
      case OPS.beginText: {
        inText = true;
        textMatrix = [1, 0, 0, 1, 0, 0];
        // Nota: reiniciar modo de renderizado al abrir BT si quedó residuo previo fuera de save/restore
        if (state.textRenderingMode === 3) {
          state.textRenderingMode = 0;
        }
        break;
      }
      case OPS.endText: {
        inText = false;
        break;
      }
      case OPS.setFont: {
        currentFontId = String(args[0] || '');
        break;
      }
      case OPS.setTextRenderingMode: {
        state.textRenderingMode = Number(args[0] ?? 0);
        break;
      }
      case OPS.setLeading: {
        textLeading = Number(args[0] || 0);
        break;
      }
      case OPS.setTextMatrix: {
        const rawM = args[0];
        if (rawM && typeof rawM === 'object' && 'length' in rawM) {
          textMatrix = Array.from(rawM as ArrayLike<number>).slice(0, 6);
        } else if (Array.isArray(args) && args.length >= 6) {
          textMatrix = args.slice(0, 6).map(Number);
        }
        break;
      }
      case OPS.moveText: {
        textMatrix = mulMatrix(textMatrix, [1, 0, 0, 1, Number(args[0] || 0), Number(args[1] || 0)]);
        break;
      }
      case OPS.setLeadingMoveText: {
        textLeading = -Number(args[1] || 0);
        textMatrix = mulMatrix(textMatrix, [1, 0, 0, 1, Number(args[0] || 0), Number(args[1] || 0)]);
        break;
      }
      case OPS.nextLineShowText:
      case OPS.nextLineSetSpacingShowText: {
        textMatrix = mulMatrix(textMatrix, [1, 0, 0, 1, 0, -textLeading]);
      }
      // falls through
      case OPS.showText:
      case OPS.showSpacedText: {
        if (inText && textColorHints.length < 4000) {
          const fullTextMatrix = mulMatrix(mulMatrix(viewport1x.transform, state.ctm), textMatrix);
          textColorHints.push({
            xPt: Math.round(fullTextMatrix[4] * 10) / 10,
            yTopPt: Math.round(fullTextMatrix[5] * 10) / 10,
            fontId: currentFontId,
            fillHex: state.fillHex,
            renderingMode: state.textRenderingMode
          });
        }
        break;
      }
      case OPS.constructPath: {
        if (inText) break;
        const drawOp = Number(args[0] || 0);
        const dataArr = Array.isArray(args[1]) ? args[1][0] : null;
        const minMax = args[2];
        const shouldDraw = drawOp !== OPS.endPath && drawOp !== OPS.clip && drawOp !== OPS.eoClip;

        if (ctx && dataArr) {
          if (drawOp === OPS.clip || drawOp === OPS.eoClip) {
            // Clip paths se aplican sobre el estado activo para respetar recortes de diseño
            ctx.beginPath();
            for (let k = 0; k < dataArr.length; ) {
              const code = dataArr[k++];
              if (code === 0) ctx.moveTo(dataArr[k++], dataArr[k++]);
              else if (code === 1) ctx.lineTo(dataArr[k++], dataArr[k++]);
              else if (code === 2) ctx.bezierCurveTo(dataArr[k++], dataArr[k++], dataArr[k++], dataArr[k++], dataArr[k++], dataArr[k++]);
              else if (code === 3) ctx.closePath();
              else break;
            }
            ctx.clip(drawOp === OPS.eoClip ? 'evenodd' : 'nonzero');
          } else if (shouldDraw) {
            drawConstructPathToCanvas(ctx, dataArr, drawOp, OPS, state);
          }
        }

        if (shouldDraw && minMax && minMax.length >= 4) {
          const box = transformBBox(mulMatrix(viewport1x.transform, state.ctm), minMax);
          const hasFill =
            drawOp === OPS.fill ||
            drawOp === OPS.eoFill ||
            drawOp === OPS.fillStroke ||
            drawOp === OPS.eoFillStroke ||
            drawOp === OPS.closeFillStroke ||
            drawOp === OPS.closeEOFillStroke;
          const hasStroke =
            drawOp === OPS.stroke ||
            drawOp === OPS.closeStroke ||
            drawOp === OPS.fillStroke ||
            drawOp === OPS.eoFillStroke ||
            drawOp === OPS.closeFillStroke ||
            drawOp === OPS.closeEOFillStroke;

          const isFullWhiteBg =
            hasFill &&
            !hasStroke &&
            state.fillHex === '#FFFFFF' &&
            box.widthPt > pageWidthPt * 0.9 &&
            box.heightPt > pageHeightPt * 0.9;
          if (isFullWhiteBg) break;

          if (hasStroke && !hasFill && box.heightPt <= 2.5 && box.widthPt >= 12) {
            lines.push({
              kind: 'hline',
              xPt: box.xPt,
              yTopPt: box.yTopPt,
              widthPt: box.widthPt,
              heightPt: Math.max(0.5, state.lineWidth),
              strokeHex: state.strokeHex,
              strokeWidthPt: state.lineWidth
            });
          } else if (hasStroke && !hasFill && box.widthPt <= 2.5 && box.heightPt >= 12) {
            lines.push({
              kind: 'vline',
              xPt: box.xPt,
              yTopPt: box.yTopPt,
              widthPt: Math.max(0.5, state.lineWidth),
              heightPt: box.heightPt,
              strokeHex: state.strokeHex,
              strokeWidthPt: state.lineWidth
            });
          } else if (box.widthPt >= 4 && box.heightPt >= 4) {
            const hasCurves = Boolean(dataArr && Array.from(dataArr as ArrayLike<number>).some((v) => v === 2));
            const isHeaderBand = box.widthPt >= pageWidthPt * 0.65 && box.heightPt >= 16 && box.heightPt <= pageHeightPt * 0.35;
            const shapeObj: IPdfDetectedShape = {
              kind: hasCurves ? 'circle_or_curve' : isHeaderBand ? 'band' : 'rect',
              xPt: box.xPt,
              yTopPt: box.yTopPt,
              widthPt: box.widthPt,
              heightPt: box.heightPt,
              ...(hasFill ? { fillHex: state.fillHex } : {}),
              ...(hasStroke ? { strokeHex: state.strokeHex, strokeWidthPt: state.lineWidth } : {}),
              ...(state.fillAlpha < 1 ? { opacity: Math.round(state.fillAlpha * 100) / 100 } : {})
            };
            shapes.push(shapeObj);
            if (dataArr && recordedLogoOps.length < 180) {
              recordedLogoOps.push({
                shapeMeta: shapeObj,
                ctmSnapshot: [...state.ctm],
                dataArr: Array.from(dataArr as ArrayLike<number>),
                drawOp,
                stateSnapshot: {
                  ctm: [...state.ctm],
                  fillHex: state.fillHex,
                  strokeHex: state.strokeHex,
                  lineWidth: state.lineWidth,
                  fillAlpha: state.fillAlpha,
                  strokeAlpha: state.strokeAlpha,
                  dashArray: [...state.dashArray],
                  textRenderingMode: state.textRenderingMode
                }
              });
            }
          }
        }
        break;
      }
      case OPS.paintImageXObject:
      case OPS.paintInlineImageXObject:
      case OPS.paintImageMaskXObject: {
        const objId = typeof args[0] === 'string' ? args[0] : '';
        const box = transformBBox(mulMatrix(viewport1x.transform, state.ctm), [0, 0, 1, 1]);
        const pixelWidth = Number(args[1] || 0);
        const pixelHeight = Number(args[2] || 0);

        if (box.widthPt >= 4 && box.heightPt >= 4) {
          placedImages.push({
            objId: objId || `inline_${placedImages.length + 1}`,
            xPt: box.xPt,
            yTopPt: box.yTopPt,
            widthPt: box.widthPt,
            heightPt: box.heightPt,
            pixelWidth,
            pixelHeight
          });
        }

        if (ctx) {
          try {
            const isMask = fn === OPS.paintImageMaskXObject;
            const imgObj =
              fn === OPS.paintInlineImageXObject || isMask
                ? args[0] && typeof args[0] === 'object'
                  ? args[0]
                  : objId && page?.objs?.has?.(objId)
                    ? page.objs.get(objId)
                    : null
                : objId && page?.objs?.has?.(objId)
                  ? page.objs.get(objId)
                  : null;
            const imgCanvas = pdfImageObjToCanvas(
              imgObj,
              ImageKind,
              isMask ? state.fillHex : undefined
            );
            if (imgCanvas) {
              ctx.save();
              ctx.translate(0, 1);
              ctx.scale(1, -1);
              ctx.drawImage(imgCanvas, 0, 0, 1, 1);
              ctx.restore();
            }
          } catch {}
        }
        break;
      }
      default:
        break;
    }
  }

  let nonTextCanvasPng25x: Buffer | null = null;
  let cleanMasterBackgroundPng25x: Buffer | null = null;
  let vectorLogoCrop: IPdfVectorExtractionResult['vectorLogoCrop'] = null;
  let brandHeaderLogoCrop: IPdfVectorExtractionResult['brandHeaderLogoCrop'] = null;
  let barcodeCrop: IPdfVectorExtractionResult['barcodeCrop'] = null;

  if (canvas) {
    nonTextCanvasPng25x = canvas.toBuffer('image/png');

    const rawTextItems =
      Array.isArray(options.textItems) && options.textItems.length > 0
        ? options.textItems
        : ((await page.getTextContent().catch(() => null))?.items || []);

    // Construir Fondo Maestro opaco blanco con los gráficos/imágenes sin texto para Modo Fondo Maestro 99.9%
    if (!hasShadingOps) {
      const masterCanvas = createCanvas(canvas.width, canvas.height);
      const mCtx = masterCanvas.getContext('2d');
      mCtx.fillStyle = '#FFFFFF';
      mCtx.fillRect(0, 0, masterCanvas.width, masterCanvas.height);
      mCtx.drawImage(canvas, 0, 0);
      cleanMasterBackgroundPng25x = masterCanvas.toBuffer('image/png');
    } else if (fullRendered25xCanvas) {
      // Cuando hay degradados shadingFill nativos, borrar TODOS los spans de textContent usando
      // su ancho/alto real exacto (evitando restos parciales como ":ION, LA" o duplicados de cabecera).
      const mCtx = fullRendered25xCanvas.getContext('2d');
      const imgData = mCtx.getImageData(0, 0, fullRendered25xCanvas.width, fullRendered25xCanvas.height);
      const px = imgData.data;
      const w = fullRendered25xCanvas.width;
      const h = fullRendered25xCanvas.height;

      const sampleBrightestBg = (x0: number, y0: number, x1: number, y1: number): [number, number, number] => {
        const pts: Array<[number, number]> = [
          [Math.max(0, x0), Math.max(0, y0 - 2)],
          [Math.min(w - 1, x1), Math.max(0, y0 - 2)],
          [Math.max(0, x0), Math.min(h - 1, y1 + 1)],
          [Math.min(w - 1, x1), Math.min(h - 1, y1 + 1)]
        ];
        let bestLum = -1;
        let bestRgb: [number, number, number] = [255, 255, 255];
        for (const [sx, sy] of pts) {
          const p = (sy * w + sx) * 4;
          const lum = px[p] + px[p + 1] + px[p + 2];
          if (lum > bestLum) {
            bestLum = lum;
            bestRgb = [px[p], px[p + 1], px[p + 2]];
          }
        }
        return bestRgb;
      };

      for (const item of rawTextItems) {
        const str = typeof item?.str === 'string' ? item.str : '';
        if (!str.trim() || !Array.isArray(item?.transform)) continue;
        const tr = item.transform;
        const tr0 = typeof tr[0] === 'number' ? tr[0] : 1;
        const tr1 = typeof tr[1] === 'number' ? tr[1] : 0;
        const fsPt = Math.max(4, Math.hypot(tr0, tr1) || Number(item.height || 10));
        const itemWidthPt = Math.max(6, Number(item.width || str.length * fsPt * 0.5));
        const isRot = Math.abs(Math.atan2(tr1, tr0)) > 0.15;

        let bx0: number;
        let by0: number;
        let bx1: number;
        let by1: number;

        if (!isRot) {
          const [vxStart, vyBase] = viewport25x.convertToViewportPoint(Number(tr[4] || 0), Number(tr[5] || 0));
          bx0 = Math.max(0, Math.floor(vxStart) - 2);
          bx1 = Math.min(w - 1, Math.ceil(vxStart + itemWidthPt * 2.5) + 3);
          by0 = Math.max(0, Math.floor(vyBase - fsPt * 0.90 * 2.5));
          by1 = Math.min(h - 1, Math.ceil(vyBase + fsPt * 0.20 * 2.5));
        } else {
          const angleRad = Math.atan2(tr1, tr0);
          const endX = Number(tr[4] || 0) + itemWidthPt * Math.cos(angleRad);
          const endY = Number(tr[5] || 0) + itemWidthPt * Math.sin(angleRad);
          const [vx0, vy0] = viewport25x.convertToViewportPoint(Number(tr[4] || 0), Number(tr[5] || 0));
          const [vx1, vy1] = viewport25x.convertToViewportPoint(endX, endY);
          const pad = Math.ceil(fsPt * 1.15 * 2.5);
          bx0 = Math.max(0, Math.floor(Math.min(vx0, vx1)) - pad);
          bx1 = Math.min(w - 1, Math.ceil(Math.max(vx0, vx1)) + pad);
          by0 = Math.max(0, Math.floor(Math.min(vy0, vy1)) - 4);
          by1 = Math.min(h - 1, Math.ceil(Math.max(vy0, vy1)) + 4);
        }

        const [sr, sg, sb] = sampleBrightestBg(bx0, by0, bx1, by1);
        for (let yy = by0; yy <= by1; yy++) {
          for (let xx = bx0; xx <= bx1; xx++) {
            const p = (yy * w + xx) * 4;
            px[p] = sr;
            px[p + 1] = sg;
            px[p + 2] = sb;
            px[p + 3] = 255;
          }
        }
      }
      mCtx.putImageData(imgData, 0, 0);
      cleanMasterBackgroundPng25x = fullRendered25xCanvas.toBuffer('image/png');
    }

    // 1) Recortar el logotipo mixto de marca en cabecera (fondo claro sin banda ancha de color)
    // directamente del render nativo 2.5x para preservar logotipos con texto/máscaras (ej. "Jiménez Maña | ad").
    const hasTopWideBand = shapes.some(
      (s) => s.kind === 'band' && s.yTopPt <= pageHeightPt * 0.2 && s.widthPt >= pageWidthPt * 0.65
    );
    if (fullRendered25xCanvas && !hasTopWideBand) {
      const fCtx = fullRendered25xCanvas.getContext('2d');
      const scanH = Math.min(fullRendered25xCanvas.height, Math.floor(pageHeightPt * 0.16 * 2.5));
      const scanW = fullRendered25xCanvas.width;
      if (scanH > 20 && scanW > 40) {
        const hdrPixels = fCtx.getImageData(0, 0, scanW, scanH).data;
        const leftHalfLimit = Math.floor(scanW * 0.52);
        let minCx = scanW;
        let maxCx = -1;
        let minCy = scanH;
        let maxCy = -1;
        let chromaticCount = 0;

        for (let y = 4; y < scanH; y++) {
          for (let x = 4; x < leftHalfLimit; x++) {
            const p = (y * scanW + x) * 4;
            const r = hdrPixels[p];
            const g = hdrPixels[p + 1];
            const b = hdrPixels[p + 2];
            const sat = Math.max(r, g, b) - Math.min(r, g, b);
            const isInk = r < 236 || g < 236 || b < 236;
            if (isInk && sat >= 24) {
              chromaticCount++;
              if (x < minCx) minCx = x;
              if (x > maxCx) maxCx = x;
              if (y < minCy) minCy = y;
              if (y > maxCy) maxCy = y;
            }
          }
        }

        // Expandir ligeramente el bbox horizontal/vertical para recoger letras oscuras pegadas al logo (ej. "JiménezMaña | ad")
        if (chromaticCount >= 80 && maxCx > minCx && maxCy > minCy && maxCx - minCx < leftHalfLimit * 0.92) {
          const expandPadX = Math.round(18 * 2.5);
          const expandPadY = Math.round(8 * 2.5);
          let bx0 = Math.max(0, minCx - expandPadX);
          let by0 = Math.max(0, minCy - expandPadY);
          let bx1 = Math.min(leftHalfLimit, maxCx + expandPadX);
          let by1 = Math.min(scanH, maxCy + expandPadY);

          // Ajustar al contorno real de toda tinta (incluidas letras grises/negras dentro de esa caja de marca)
          let tightX0 = bx1;
          let tightX1 = bx0;
          let tightY0 = by1;
          let tightY1 = by0;
          for (let y = by0; y < by1; y++) {
            for (let x = bx0; x < bx1; x++) {
              const p = (y * scanW + x) * 4;
              if (hdrPixels[p] < 238 || hdrPixels[p + 1] < 238 || hdrPixels[p + 2] < 238) {
                if (x < tightX0) tightX0 = x;
                if (x > tightX1) tightX1 = x;
                if (y < tightY0) tightY0 = y;
                if (y > tightY1) tightY1 = y;
              }
            }
          }
          if (tightX1 > tightX0 + 20 && tightY1 > tightY0 + 16) {
            brandHeaderLogoCrop = cropNativeRegionTransparent(
              fullRendered25xCanvas,
              2.5,
              pageWidthPt,
              pageHeightPt,
              {
                xPt: tightX0 / 2.5 - 2,
                yTopPt: tightY0 / 2.5 - 2,
                widthPt: (tightX1 - tightX0) / 2.5 + 4,
                heightPt: (tightY1 - tightY0) / 2.5 + 4
              },
              true
            );
          }
        }
      }
    }

    // 2) Recorte de código de barras (franjas verticales densas o fuentes barcode 3-of-9 en cabecera/lateral)
    if (fullRendered25xCanvas) {
      const barcodeTextItem = rawTextItems.find(
        (it: any) => typeof it?.str === 'string' && /^\*[A-Za-z0-9\-\s]{4,24}\*$/.test(it.str.trim())
      );
      if (barcodeTextItem && Array.isArray(barcodeTextItem.transform)) {
        const tr = barcodeTextItem.transform;
        const [bx, byTop] = viewport1x.convertToViewportPoint(Number(tr[4] || 0), Number(tr[5] || 0));
        const bw = Math.max(85, Number(barcodeTextItem.width || 100));
        barcodeCrop = cropNativeRegionTransparent(
          fullRendered25xCanvas,
          2.5,
          pageWidthPt,
          pageHeightPt,
          {
            xPt: bx - 8,
            yTopPt: byTop - 25,
            widthPt: bw + 16,
            heightPt: 31
          },
          true
        );
      }
    }

    // 3) Si hay formas compactas en la zona superior y no se extrajo otro logo vectorial/raster,
    // dibujar SOLO esas formas en un lienzo transparente dedicado a 4x DPI.
    if (!brandHeaderLogoCrop) {
      const candidateOps = recordedLogoOps.filter(
        (op) =>
          op.shapeMeta.yTopPt >= 0 &&
          op.shapeMeta.yTopPt <= pageHeightPt * 0.35 &&
          op.shapeMeta.widthPt <= pageWidthPt * 0.55 &&
          op.shapeMeta.heightPt <= pageHeightPt * 0.25 &&
          (op.shapeMeta.kind === 'circle_or_curve' || op.shapeMeta.widthPt >= 14) &&
          op.shapeMeta.heightPt >= 12
      );
      if (candidateOps.length > 0) {
        const seed = candidateOps[0].shapeMeta;
        const cluster = candidateOps.filter(
          (op) =>
            Math.abs(op.shapeMeta.xPt - seed.xPt) <= 140 &&
            Math.abs(op.shapeMeta.yTopPt - seed.yTopPt) <= 95
        );
        const minXPt = Math.max(0, Math.min(...cluster.map((c) => c.shapeMeta.xPt)) - 3);
        const minYPt = Math.max(0, Math.min(...cluster.map((c) => c.shapeMeta.yTopPt)) - 3);
        const maxXPt = Math.min(pageWidthPt, Math.max(...cluster.map((c) => c.shapeMeta.xPt + c.shapeMeta.widthPt)) + 3);
        const maxYPt = Math.min(pageHeightPt, Math.max(...cluster.map((c) => c.shapeMeta.yTopPt + c.shapeMeta.heightPt)) + 3);
        const wPt = Math.round((maxXPt - minXPt) * 100) / 100;
        const hPt = Math.round((maxYPt - minYPt) * 100) / 100;

        if (wPt >= 12 && hPt >= 12) {
          const logoScale = 4;
          const logoCanvas = createCanvas(
            Math.max(16, Math.ceil(wPt * logoScale)),
            Math.max(16, Math.ceil(hPt * logoScale))
          );
          const lCtx = logoCanvas.getContext('2d');
          const vpLogo = page.getViewport({ scale: logoScale });
          lCtx.translate(-minXPt * logoScale, -minYPt * logoScale);
          lCtx.transform(
            vpLogo.transform[0],
            vpLogo.transform[1],
            vpLogo.transform[2],
            vpLogo.transform[3],
            vpLogo.transform[4],
            vpLogo.transform[5]
          );
          for (const item of cluster) {
            lCtx.save();
            const m = item.ctmSnapshot;
            lCtx.transform(m[0], m[1], m[2], m[3], m[4], m[5]);
            drawConstructPathToCanvas(lCtx, item.dataArr, item.drawOp, OPS, item.stateSnapshot);
            lCtx.restore();
          }
          vectorLogoCrop = {
            pngBuffer: logoCanvas.toBuffer('image/png'),
            xPt: minXPt,
            yTopPt: minYPt,
            widthPt: wPt,
            heightPt: hPt
          };
        }
      }
    }
  }

  return {
    shapes: shapes.slice(0, 70),
    lines: lines.slice(0, 90),
    placedImages: placedImages.slice(0, 16),
    textColorHints,
    hasShadingOps,
    hasComplexForms,
    nonTextCanvasPng25x,
    cleanMasterBackgroundPng25x,
    vectorLogoCrop,
    brandHeaderLogoCrop,
    barcodeCrop
  };
}
