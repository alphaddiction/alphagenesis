import zlib from 'zlib';

export type DiscordBannerTheme =
  | 'primal_swamp'
  | 'jurassic_volcano'
  | 'ancient_jungle'
  | 'cyber_neon'
  | 'obsidian_purple'
  | 'molten_gold'
  | 'emerald_forest'
  | 'crimson_raid'
  | 'custom';

export type DiscordBannerMotif =
  | 'dino_primal'
  | 'sarco_swamp'
  | 'raptor_volcano'
  | 'ziggurat_ruins'
  | 'swamp_ruins'
  | 'obelisk'
  | 'shield'
  | 'fangs'
  | 'circuit'
  | 'crown'
  | 'none';

export type DiscordBannerAnimationStyle =
  | 'pulse_aura'
  | 'shimmer_scan'
  | 'embers_drift'
  | 'fog_glow';

export interface IDiscordBannerRenderInput {
  title: string;
  subtitle?: string;
  badgeText?: string;
  theme?: DiscordBannerTheme;
  stylePrompt?: string;
  primaryColor?: string;
  secondaryColor?: string;
  accentColor?: string;
  animated?: boolean;
  animationStyle?: DiscordBannerAnimationStyle;
  motif?: DiscordBannerMotif;
  backgroundDataUri?: string;
  customSvgScene?: string;
  width?: number;
  height?: number;
  frameCount?: number;
  frameDelayMs?: number;
}

export interface IDiscordRenderedBanner {
  buffer: Buffer;
  mimeType: 'image/gif' | 'image/png';
  filename: string;
  width: number;
  height: number;
  animated: boolean;
  frameCount: number;
  bytes: number;
  rendererUsed:
    | 'chromium_ai_bg'
    | 'chromium_svg_scene'
    | 'chromium_svg'
    | 'procedural_fallback';
}

export type NativeHtmlFrameRenderer = (
  html: string,
  width: number,
  height: number
) => Promise<{
  rgba: Uint8Array;
  pngBuffer?: Buffer;
}>;

interface ThemePalette {
  bgDark: string;
  bgMid: string;
  glow: string;
  accent: string;
  textMain: string;
  textSub: string;
  border: string;
}

const THEME_PALETTES: Record<DiscordBannerTheme, ThemePalette> = {
  primal_swamp: {
    bgDark: '#07110d',
    bgMid: '#10241b',
    glow: '#14b8a6',
    accent: '#34d399',
    textMain: '#ecfdf5',
    textSub: '#99f6e4',
    border: '#2dd4bf'
  },
  jurassic_volcano: {
    bgDark: '#120705',
    bgMid: '#2a1109',
    glow: '#ea580c',
    accent: '#fb923c',
    textMain: '#fff7ed',
    textSub: '#fed7aa',
    border: '#f97316'
  },
  ancient_jungle: {
    bgDark: '#040e08',
    bgMid: '#0f291a',
    glow: '#22c55e',
    accent: '#4ade80',
    textMain: '#f0fdf4',
    textSub: '#bbf7d0',
    border: '#34d399'
  },
  cyber_neon: {
    bgDark: '#050816',
    bgMid: '#0f172a',
    glow: '#06b6d4',
    accent: '#38bdf8',
    textMain: '#f0f9ff',
    textSub: '#7dd3fc',
    border: '#22d3ee'
  },
  obsidian_purple: {
    bgDark: '#090612',
    bgMid: '#1b1035',
    glow: '#8b5cf6',
    accent: '#c084fc',
    textMain: '#faf5ff',
    textSub: '#ddd6fe',
    border: '#a855f7'
  },
  molten_gold: {
    bgDark: '#120905',
    bgMid: '#271308',
    glow: '#f59e0b',
    accent: '#fbbf24',
    textMain: '#fffbeb',
    textSub: '#fde68a',
    border: '#f59e0b'
  },
  emerald_forest: {
    bgDark: '#05100a',
    bgMid: '#0d2618',
    glow: '#10b981',
    accent: '#6ee7b7',
    textMain: '#f0fdf4',
    textSub: '#a7f3d0',
    border: '#10b981'
  },
  crimson_raid: {
    bgDark: '#140508',
    bgMid: '#2b0a12',
    glow: '#ef4444',
    accent: '#fb7185',
    textMain: '#fff1f2',
    textSub: '#fecdd3',
    border: '#f43f5e'
  },
  custom: {
    bgDark: '#080b14',
    bgMid: '#161b2e',
    glow: '#7c3aed',
    accent: '#22d3ee',
    textMain: '#f8fafc',
    textSub: '#cbd5e1',
    border: '#818cf8'
  }
};

function sanitizeXmlText(val: string): string {
  return String(val || '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function normalizeHex(color: string | undefined, fallback: string): string {
  const clean = String(color || '').trim();
  if (/^#[0-9a-f]{6}$/i.test(clean)) return clean;
  if (/^[0-9a-f]{6}$/i.test(clean)) return `#${clean}`;
  return fallback;
}

function parseHexRgb(hex: string): [number, number, number] {
  const clean = normalizeHex(hex, '#14b8a6').slice(1);
  return [
    parseInt(clean.slice(0, 2), 16),
    parseInt(clean.slice(2, 4), 16),
    parseInt(clean.slice(4, 6), 16)
  ];
}

function sanitizeImageDataUri(raw: string | undefined): string {
  const clean = String(raw || '').trim();
  if (!clean) return '';
  if (/^data:image\/(?:png|jpeg|jpg|webp|gif);base64,[a-zA-Z0-9+/=\s]+$/i.test(clean)) {
    return clean.replace(/\s+/g, '');
  }
  return '';
}

/**
 * Sanea una escena SVG generada dinámicamente eliminando cualquier tag/atributo peligroso.
 */
export function sanitizeCustomSvgScene(rawSvg: string | undefined): string {
  let clean = String(rawSvg || '').trim();
  if (!clean) return '';
  // Si viene envuelto en bloques markdown ```svg ... ```
  clean = clean.replace(/^```(?:svg|xml|html)?\s*/i, '').replace(/```\s*$/i, '').trim();
  // Si viene un <svg ...>...</svg> completo, extraer solo el interior seguro
  const innerMatch = clean.match(/<svg[^>]*>([\s\S]*?)<\/svg>/i);
  if (innerMatch) {
    clean = innerMatch[1];
  }
  clean = clean
    .replace(/<(script|foreignObject|iframe|object|embed|style|link|meta)[\s\S]*?<\/\1>/gi, '')
    .replace(/<(script|foreignObject|iframe|object|embed|image|use)[^>]*\/?>/gi, '')
    .replace(/\son[a-z]+\s*=\s*(?:"[^"]*"|'[^']*'|[^\s>]+)/gi, '')
    .replace(/(?:xlink:)?href\s*=\s*(?:"\s*(?:https?:|javascript:|data:text)[^"]*"|'\s*(?:https?:|javascript:|data:text)[^']*')/gi, '')
    .replace(/javascript:/gi, '');

  const trimmed = clean.trim();
  if (!trimmed || !/<(?:g|path|circle|ellipse|rect|polygon|polyline|line|defs)\b/i.test(trimmed)) {
    return '';
  }
  return trimmed.slice(0, 24000);
}

/**
 * Infiera automáticamente tema, motivo y animación a partir de una descripción en lenguaje natural.
 */
export function inferBannerVisualSpecFromPrompt(input: {
  title?: string;
  subtitle?: string;
  stylePrompt?: string;
  theme?: DiscordBannerTheme;
  motif?: DiscordBannerMotif;
  animationStyle?: DiscordBannerAnimationStyle;
}): {
  theme: DiscordBannerTheme;
  motif: DiscordBannerMotif;
  animationStyle: DiscordBannerAnimationStyle;
} {
  const combined = `${input.stylePrompt || ''} ${input.title || ''} ${input.subtitle || ''}`
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '');

  let inferredTheme: DiscordBannerTheme = input.theme || 'primal_swamp';
  let inferredMotif: DiscordBannerMotif = input.motif || (inferredTheme === 'primal_swamp' ? 'swamp_ruins' : 'obelisk');
  let inferredAnim: DiscordBannerAnimationStyle = input.animationStyle || 'pulse_aura';

  if (!input.motif) {
    if (/(sarco|cocodril|caiman|monstruo\s+del\s+pantano)/.test(combined)) {
      inferredMotif = 'sarco_swamp';
      if (!input.theme) inferredTheme = 'primal_swamp';
      if (!input.animationStyle) inferredAnim = 'fog_glow';
    } else if (/(raptor|velociraptor|volcan|lava|meteor|magma|erupcion)/.test(combined)) {
      inferredMotif = 'raptor_volcano';
      if (!input.theme) inferredTheme = 'jurassic_volcano';
      if (!input.animationStyle) inferredAnim = 'embers_drift';
    } else if (/(dino|trex|t-rex|rex|juras|prehistor|primal|spino|fosil|garra|rugid)/.test(combined)) {
      inferredMotif = 'dino_primal';
      if (!input.theme) inferredTheme = 'primal_swamp';
      if (!input.animationStyle) inferredAnim = 'fog_glow';
    } else if (/(pantano|swamp|agua|cienag|laguna)/.test(combined)) {
      inferredMotif = 'swamp_ruins';
      if (!input.theme) inferredTheme = 'primal_swamp';
      if (!input.animationStyle) inferredAnim = 'fog_glow';
    } else if (/(zigurat|templo|piramide|ruina|azteca|maya|antigu|santuario|selva|bosque)/.test(combined)) {
      inferredMotif = 'ziggurat_ruins';
      if (!input.theme) inferredTheme = 'ancient_jungle';
      if (!input.animationStyle) inferredAnim = 'fog_glow';
    } else if (/(cyber|neon|tech|futur|hack|code)/.test(combined)) {
      inferredMotif = 'circuit';
      if (!input.theme) inferredTheme = 'cyber_neon';
      if (!input.animationStyle) inferredAnim = 'shimmer_scan';
    }
  }

  return {
    theme: inferredTheme,
    motif: inferredMotif,
    animationStyle: inferredAnim
  };
}

function resolvePalette(input: IDiscordBannerRenderInput): ThemePalette {
  const base = THEME_PALETTES[input.theme || 'primal_swamp'] || THEME_PALETTES.primal_swamp;
  return {
    bgDark: normalizeHex(input.primaryColor, base.bgDark),
    bgMid: base.bgMid,
    glow: normalizeHex(input.accentColor, base.glow),
    accent: normalizeHex(input.secondaryColor || input.accentColor, base.accent),
    textMain: base.textMain,
    textSub: base.textSub,
    border: normalizeHex(input.accentColor, base.border)
  };
}

// ======================================================
// CODIFICADOR GIF89A MULTI-FRAME PURO EN TYPESCRIPT
// ======================================================

// Tabla de dither Bayer 2x2 para degradados suaves en paleta 6x6x6
const BAYER_2X2 = [
  [-12, 8],
  [4, -4]
];

function clampByte(n: number): number {
  return n < 0 ? 0 : n > 255 ? 255 : n;
}

function buildUniform666Palette(): Uint8Array {
  const pal = new Uint8Array(256 * 3);
  let idx = 0;
  for (let r = 0; r < 6; r++) {
    for (let g = 0; g < 6; g++) {
      for (let b = 0; b < 6; b++) {
        pal[idx * 3] = Math.round((r * 255) / 5);
        pal[idx * 3 + 1] = Math.round((g * 255) / 5);
        pal[idx * 3 + 2] = Math.round((b * 255) / 5);
        idx++;
      }
    }
  }
  // 40 tonos de gris finos adicionales (índices 216..255)
  for (let k = 0; k < 40; k++) {
    const v = Math.round((k * 255) / 39);
    pal[idx * 3] = v;
    pal[idx * 3 + 1] = v;
    pal[idx * 3 + 2] = v;
    idx++;
  }
  return pal;
}

const UNIFORM_PALETTE = buildUniform666Palette();

function quantizeRgbaFrameToIndices(
  rgba: Uint8Array,
  width: number,
  height: number
): Uint8Array {
  const total = width * height;
  const out = new Uint8Array(total);
  for (let y = 0; y < height; y++) {
    const rowOff = y * width;
    const bRow = y & 1;
    for (let x = 0; x < width; x++) {
      const i = rowOff + x;
      const p = i * 4;
      const d = BAYER_2X2[bRow][x & 1];
      const r = clampByte(rgba[p] + d);
      const g = clampByte(rgba[p + 1] + d);
      const b = clampByte(rgba[p + 2] + d);

      // Si es muy cercano a escala de grises neutral, usar rampa de grises de 40 pasos
      const maxC = r > g ? (r > b ? r : b) : g > b ? g : b;
      const minC = r < g ? (r < b ? r : b) : g < b ? g : b;
      if (maxC - minC <= 10) {
        const lum = Math.round((r * 299 + g * 587 + b * 114) / 1000);
        out[i] = 216 + Math.min(39, Math.floor((lum * 39 + 127) / 255));
      } else {
        const ri = Math.min(5, Math.floor((r * 5 + 127) / 255));
        const gi = Math.min(5, Math.floor((g * 5 + 127) / 255));
        const bi = Math.min(5, Math.floor((b * 5 + 127) / 255));
        out[i] = ri * 36 + gi * 6 + bi;
      }
    }
  }
  return out;
}

function lzwEncodeGifFrame(indices: Uint8Array): Uint8Array {
  const minCodeSize = 8;
  const clearCode = 256;
  const eoiCode = 257;

  // Tabla hash plana de 4096 * 256 con generación para reiniciar en O(1)
  const dictCode = new Int16Array(4096 * 256);
  const dictGen = new Uint32Array(4096 * 256);
  let generation = 1;

  const chunks: number[] = [];
  let bitBuf = 0;
  let bitCnt = 0;
  let codeSize = minCodeSize + 1;
  let nextCode = eoiCode + 1;

  const emitBits = (code: number, size: number) => {
    bitBuf |= code << bitCnt;
    bitCnt += size;
    while (bitCnt >= 8) {
      chunks.push(bitBuf & 0xff);
      bitBuf >>= 8;
      bitCnt -= 8;
    }
  };

  const resetDict = () => {
    generation++;
    if (generation === 0) {
      dictGen.fill(0);
      generation = 1;
    }
    nextCode = eoiCode + 1;
    codeSize = minCodeSize + 1;
  };

  emitBits(clearCode, codeSize);
  if (indices.length === 0) {
    emitBits(eoiCode, codeSize);
    if (bitCnt > 0) chunks.push(bitBuf & 0xff);
    return Uint8Array.from(chunks);
  }

  let prefix = indices[0];
  for (let i = 1; i < indices.length; i++) {
    const ch = indices[i];
    const slot = (prefix << 8) | ch;
    if (dictGen[slot] === generation) {
      prefix = dictCode[slot];
    } else {
      emitBits(prefix, codeSize);
      if (nextCode < 4096) {
        dictGen[slot] = generation;
        dictCode[slot] = nextCode;
        if (nextCode === 1 << codeSize && codeSize < 12) {
          codeSize++;
        }
        nextCode++;
      } else {
        emitBits(clearCode, codeSize);
        resetDict();
      }
      prefix = ch;
    }
  }

  emitBits(prefix, codeSize);
  emitBits(eoiCode, codeSize);
  if (bitCnt > 0) {
    chunks.push(bitBuf & 0xff);
  }

  return Uint8Array.from(chunks);
}

export function encodeAnimatedGif89a(params: {
  width: number;
  height: number;
  framesRgba: Uint8Array[];
  delayMs?: number;
}): Buffer {
  const { width, height, framesRgba } = params;
  const delayCs = Math.max(2, Math.round((params.delayMs ?? 110) / 10));
  const out: number[] = [];

  const pushStr = (s: string) => {
    for (let i = 0; i < s.length; i++) out.push(s.charCodeAt(i));
  };
  const pushU16 = (v: number) => {
    out.push(v & 0xff, (v >> 8) & 0xff);
  };

  // Cabecera GIF89a + Logical Screen Descriptor con GCT de 256 colores
  pushStr('GIF89a');
  pushU16(width);
  pushU16(height);
  out.push(0xf7); // GCT=1, ColorRes=7, Sort=0, GCTSize=7 (2^(7+1) = 256)
  out.push(0x00); // Background Color Index
  out.push(0x00); // Pixel Aspect Ratio

  // Global Color Table (256 * 3 bytes)
  for (let i = 0; i < UNIFORM_PALETTE.length; i++) {
    out.push(UNIFORM_PALETTE[i]);
  }

  // Netscape 2.0 Application Extension (bucle infinito)
  if (framesRgba.length > 1) {
    out.push(0x21, 0xff, 0x0b);
    pushStr('NETSCAPE2.0');
    out.push(0x03, 0x01, 0x00, 0x00, 0x00);
  }

  for (const frameRgba of framesRgba) {
    // Graphic Control Extension
    out.push(0x21, 0xf9, 0x04, 0x04);
    pushU16(delayCs);
    out.push(0x00, 0x00);

    // Image Descriptor
    out.push(0x2c);
    pushU16(0);
    pushU16(0);
    pushU16(width);
    pushU16(height);
    out.push(0x00); // Sin tabla local

    // Image Data LZW (8 bits mínimo + sub-bloques de máx 255 bytes)
    out.push(0x08);
    const indices = quantizeRgbaFrameToIndices(frameRgba, width, height);
    const lzwData = lzwEncodeGifFrame(indices);
    for (let pos = 0; pos < lzwData.length; pos += 255) {
      const end = Math.min(pos + 255, lzwData.length);
      out.push(end - pos);
      for (let k = pos; k < end; k++) {
        out.push(lzwData[k]);
      }
    }
    out.push(0x00); // Block terminator
  }

  out.push(0x3b); // GIF Trailer
  return Buffer.from(out);
}

// ======================================================
// CODIFICADOR PNG PURO FALLBACK (CON ZLIB NATIVO)
// ======================================================

const CRC_TABLE = (() => {
  const tbl = new Uint32Array(256);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) {
      c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    }
    tbl[n] = c >>> 0;
  }
  return tbl;
})();

function crc32(buf: Buffer): number {
  let c = 0xffffffff;
  for (let i = 0; i < buf.length; i++) {
    c = CRC_TABLE[(c ^ buf[i]) & 0xff] ^ (c >>> 8);
  }
  return (c ^ 0xffffffff) >>> 0;
}

function pngChunk(type: string, data: Buffer): Buffer {
  const typeBuf = Buffer.from(type, 'ascii');
  const lenBuf = Buffer.alloc(4);
  lenBuf.writeUInt32BE(data.length, 0);
  const crcBuf = Buffer.alloc(4);
  const combined = Buffer.concat([typeBuf, data]);
  crcBuf.writeUInt32BE(crc32(combined), 0);
  return Buffer.concat([lenBuf, combined, crcBuf]);
}

export function encodePngRgba(width: number, height: number, rgba: Uint8Array): Buffer {
  const signature = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]);
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(width, 0);
  ihdr.writeUInt32BE(height, 4);
  ihdr[8] = 8; // Bit depth
  ihdr[9] = 6; // RGBA
  ihdr[10] = 0;
  ihdr[11] = 0;
  ihdr[12] = 0;

  const stride = width * 4 + 1;
  const raw = Buffer.alloc(stride * height);
  for (let y = 0; y < height; y++) {
    raw[y * stride] = 0; // Filter None
    const srcStart = y * width * 4;
    raw.set(rgba.subarray(srcStart, srcStart + width * 4), y * stride + 1);
  }
  const compressed = zlib.deflateSync(raw, { level: 6 });

  return Buffer.concat([
    signature,
    pngChunk('IHDR', ihdr),
    pngChunk('IDAT', compressed),
    pngChunk('IEND', Buffer.alloc(0))
  ]);
}

// ======================================================
// GENERADOR DE ESCENA SVG DECLARATIVA Y RENDER FALLBACK
// ======================================================

function buildMotifSvgLayer(
  motif: DiscordBannerMotif,
  width: number,
  height: number,
  pal: ThemePalette,
  phaseSin: number
): string {
  const cx = width / 2;
  const cy = height / 2;
  const pulse = (0.35 + 0.25 * phaseSin).toFixed(3);
  const eyeGlow = (0.65 + 0.35 * phaseSin).toFixed(2);
  const sx = width / 960;
  const sy = height / 420;

  if (motif === 'dino_primal') {
    return `
      <g transform="scale(${sx.toFixed(4)} ${sy.toFixed(4)})">
        <!-- Luna / eclipse prehistórico tras el templo -->
        <circle cx="480" cy="145" r="95" fill="${pal.glow}" fill-opacity="${(0.14 + 0.10 * phaseSin).toFixed(2)}"/>
        <circle cx="480" cy="145" r="68" fill="${pal.bgMid}" stroke="${pal.accent}" stroke-opacity="0.35" stroke-width="2"/>
        <!-- Zigurat / templo antiguo destruido al centro-izquierda -->
        <path d="M 60 420 L 115 315 L 145 315 L 165 262 L 210 262 L 235 208 L 295 208 L 325 258 L 370 258 L 395 322 L 455 420 Z" fill="#06120d" stroke="${pal.border}" stroke-opacity="0.42" stroke-width="2"/>
        <path d="M 248 208 L 266 156 L 284 208 Z" fill="${pal.glow}" fill-opacity="${pulse}" stroke="${pal.accent}" stroke-width="1.5"/>
        <!-- Silueta detallada T-Rex rugiendo en el lado derecho -->
        <path d="M 960 420 L 960 225 L 892 246 L 840 218 L 808 175 L 775 138 L 745 104 L 722 72 L 664 62 L 620 74 L 588 94 L 610 112 L 662 110 L 672 118 L 625 128 L 598 140 L 626 154 L 680 148 L 708 168 L 692 208 L 656 226 L 676 238 L 714 220 L 732 252 L 716 320 L 690 420 Z" fill="#050d0a" stroke="${pal.accent}" stroke-opacity="0.58" stroke-width="2.2"/>
        <!-- Ojo brillante del T-Rex + colmillos luminosos -->
        <circle cx="678" cy="86" r="4.8" fill="${pal.accent}" opacity="${eyeGlow}"/>
        <polygon points="622,110 628,120 634,110 641,121 647,110" fill="#ecfdf5" opacity="0.72"/>
        <!-- Silueta Raptor al asecho sobre ruinas izquierdas -->
        <path d="M 110 420 L 146 346 L 178 308 L 208 286 L 236 270 L 266 266 L 282 280 L 248 292 L 268 302 L 242 308 L 218 334 L 228 366 L 205 420 Z" fill="#07150f" stroke="${pal.border}" stroke-opacity="0.5" stroke-width="1.8"/>
        <circle cx="255" cy="275" r="3" fill="${pal.accent}" opacity="${eyeGlow}"/>
        <!-- Pterodáctilos volando en el cielo -->
        <path d="M 380 92 Q 405 72 432 90 Q 408 88 396 104 Q 388 90 380 92 Z" fill="${pal.bgMid}" stroke="${pal.accent}" stroke-opacity="0.55" stroke-width="1.4"/>
        <path d="M 522 68 Q 542 54 562 66 Q 544 65 534 78 Z" fill="${pal.bgMid}" stroke="${pal.accent}" stroke-opacity="0.45" stroke-width="1.2"/>
        <!-- Helechos y lianas prehistóricas en primer plano -->
        <path d="M 0 420 Q 55 340 120 330 Q 75 375 45 420 Z M 0 420 Q 95 360 175 385 Q 105 402 70 420 Z M 960 420 Q 890 345 815 340 Q 865 385 900 420 Z" fill="#040b08" opacity="0.88"/>
        <path d="M 140 0 Q 152 60 135 125 M 820 0 Q 805 70 822 140" fill="none" stroke="${pal.accent}" stroke-opacity="0.24" stroke-width="2.2"/>
      </g>
    `;
  }

  if (motif === 'sarco_swamp') {
    return `
      <g transform="scale(${sx.toFixed(4)} ${sy.toFixed(4)})">
        <!-- Templo hundido y arcos en el pantano -->
        <path d="M 60 320 L 90 155 L 155 155 L 185 320 M 775 320 L 805 150 L 870 150 L 900 320" fill="#06120d" stroke="${pal.border}" stroke-opacity="0.4" stroke-width="2"/>
        <path d="M 145 190 Q 480 95 815 190" fill="none" stroke="${pal.border}" stroke-opacity="0.22" stroke-width="14" stroke-dasharray="28 14"/>
        <!-- Superficie del agua pantanosa + ondas animadas -->
        <rect x="0" y="312" width="960" height="108" fill="${pal.bgDark}" opacity="0.72"/>
        <ellipse cx="480" cy="336" rx="${Math.round(280 + 28 * phaseSin)}" ry="18" fill="none" stroke="${pal.accent}" stroke-opacity="0.34" stroke-width="2"/>
        <ellipse cx="480" cy="336" rx="${Math.round(180 + 22 * (1 - phaseSin))}" ry="11" fill="none" stroke="${pal.glow}" stroke-opacity="0.45" stroke-width="1.8"/>
        <!-- Sarcosuchus gigante emergiendo con placas dorsales y mandíbula dentada -->
        <path d="M 210 338 L 265 316 L 315 310 L 368 292 L 420 296 L 456 286 L 495 292 L 548 274 L 615 278 L 692 292 L 758 310 L 740 324 L 642 328 L 570 338 Z" fill="#04100b" stroke="${pal.accent}" stroke-opacity="0.65" stroke-width="2.2"/>
        <circle cx="578" cy="291" r="4.5" fill="${pal.accent}" opacity="${eyeGlow}"/>
        <circle cx="602" cy="292" r="3.2" fill="${pal.accent}" opacity="${eyeGlow}"/>
      </g>
    `;
  }

  if (motif === 'raptor_volcano') {
    return `
      <g transform="scale(${sx.toFixed(4)} ${sy.toFixed(4)})">
        <!-- Volcán en erupción y vetas de lava -->
        <path d="M 250 420 L 425 140 L 460 148 L 495 140 L 535 148 L 710 420 Z" fill="#160705" stroke="${pal.border}" stroke-opacity="0.55" stroke-width="2.4"/>
        <path d="M 465 148 L 450 235 L 485 310 L 468 420 M 498 145 L 532 245 L 508 345" fill="none" stroke="${pal.accent}" stroke-opacity="${eyeGlow}" stroke-width="4" stroke-linecap="round"/>
        <!-- Meteorito cayendo -->
        <line x1="120" y1="30" x2="290" y2="145" stroke="${pal.accent}" stroke-width="4" stroke-opacity="0.72" stroke-linecap="round"/>
        <circle cx="290" cy="145" r="10" fill="#fff7ed" opacity="${eyeGlow}"/>
        <!-- Velociraptor en acantilado izquierdo -->
        <path d="M 0 420 L 0 285 L 115 300 L 185 340 L 235 420 Z" fill="#0d0403"/>
        <path d="M 78 296 L 106 238 L 135 204 L 166 184 L 204 180 L 222 194 L 184 206 L 198 218 L 172 224 L 154 258 L 162 295 Z" fill="#080202" stroke="${pal.accent}" stroke-opacity="0.7" stroke-width="2"/>
        <circle cx="192" cy="190" r="3.6" fill="${pal.accent}" opacity="${eyeGlow}"/>
      </g>
    `;
  }

  if (motif === 'ziggurat_ruins') {
    return `
      <g transform="scale(${sx.toFixed(4)} ${sy.toFixed(4)})">
        <!-- Haz de energía desde el zigurat central -->
        <rect x="448" y="0" width="64" height="230" fill="${pal.glow}" fill-opacity="${(0.16 + 0.14 * phaseSin).toFixed(2)}"/>
        <path d="M 190 420 L 250 340 L 295 340 L 330 272 L 375 272 L 405 206 L 555 206 L 585 272 L 630 272 L 665 340 L 710 340 L 770 420 Z" fill="#06140d" stroke="${pal.border}" stroke-opacity="0.52" stroke-width="2.4"/>
        <rect x="440" y="156" width="80" height="50" fill="#0a2015" stroke="${pal.accent}" stroke-width="2"/>
        <polygon points="480,108 504,148 480,188 456,148" fill="${pal.accent}" fill-opacity="${eyeGlow}"/>
      </g>
    `;
  }

  if (motif === 'swamp_ruins') {
    return `
      <g opacity="0.55">
        <path d="M ${width * 0.08} ${height} L ${width * 0.12} ${height * 0.28} L ${width * 0.19} ${height * 0.22} L ${width * 0.23} ${height * 0.34} L ${width * 0.28} ${height * 0.34} L ${width * 0.30} ${height * 0.52} L ${width * 0.35} ${height} Z" fill="#0d1b16" stroke="${pal.border}" stroke-opacity="0.35" stroke-width="1.5"/>
        <path d="M ${width * 0.72} ${height} L ${width * 0.74} ${height * 0.36} L ${width * 0.80} ${height * 0.25} L ${width * 0.86} ${height * 0.32} L ${width * 0.89} ${height * 0.18} L ${width * 0.94} ${height} Z" fill="#0d1b16" stroke="${pal.border}" stroke-opacity="0.35" stroke-width="1.5"/>
        <path d="M ${width * 0.22} ${height * 0.48} Q ${cx} ${height * 0.32} ${width * 0.53} ${height * 0.42}" fill="none" stroke="${pal.border}" stroke-opacity="0.25" stroke-width="10" stroke-dasharray="18 10"/>
      </g>
      <polygon points="${cx},${cy - height * 0.34} ${cx + 26},${cy} ${cx},${cy + height * 0.34} ${cx - 26},${cy}" fill="${pal.glow}" fill-opacity="${pulse}" stroke="${pal.accent}" stroke-width="2" stroke-opacity="0.65"/>
    `;
  }

  if (motif === 'obelisk') {
    return `
      <g opacity="${(0.32 + 0.25 * phaseSin).toFixed(3)}">
        <polygon points="${cx},${height * 0.08} ${cx + 42},${cy} ${cx},${height * 0.92} ${cx - 42},${cy}" fill="${pal.glow}" fill-opacity="0.25" stroke="${pal.accent}" stroke-width="2.5"/>
        <polygon points="${cx},${height * 0.16} ${cx + 22},${cy} ${cx},${height * 0.84} ${cx - 22},${cy}" fill="${pal.accent}" fill-opacity="0.32"/>
      </g>
    `;
  }

  if (motif === 'circuit') {
    return `
      <g stroke="${pal.accent}" stroke-opacity="${(0.28 + 0.2 * phaseSin).toFixed(3)}" stroke-width="2" fill="none">
        <polyline points="24,80 90,80 120,48 260,48"/>
        <polyline points="${width - 24},80 ${width - 90},80 ${width - 120},48 ${width - 260},48"/>
        <polyline points="24,${height - 80} 90,${height - 80} 120,${height - 48} 260,${height - 48}"/>
        <polyline points="${width - 24},${height - 80} ${width - 90},${height - 80} ${width - 120},${height - 48} ${width - 260},${height - 48}"/>
      </g>
    `;
  }

  if (motif === 'fangs' || motif === 'shield' || motif === 'crown') {
    return `
      <g opacity="${(0.30 + 0.2 * phaseSin).toFixed(3)}">
        <polygon points="${cx - 120},${cy - 95} ${cx},${cy - 140} ${cx + 120},${cy - 95} ${cx + 95},${cy + 85} ${cx},${cy + 132} ${cx - 95},${cy + 85}" fill="${pal.bgMid}" stroke="${pal.border}" stroke-width="3"/>
      </g>
    `;
  }

  return '';
}

function buildBannerSvgHtml(
  input: IDiscordBannerRenderInput,
  frameIdx: number,
  totalFrames: number,
  width: number,
  height: number
): string {
  const visual = inferBannerVisualSpecFromPrompt(input);
  const pal = resolvePalette({ ...input, theme: visual.theme });
  const progress = totalFrames > 1 ? frameIdx / totalFrames : 0;
  const theta = progress * Math.PI * 2;
  const phaseSin = (Math.sin(theta) + 1) / 2;
  const phaseCos = (Math.cos(theta) + 1) / 2;

  const title = sanitizeXmlText(String(input.title || 'ALPHA GENESIS').toUpperCase().slice(0, 38));
  const subtitle = input.subtitle ? sanitizeXmlText(String(input.subtitle).slice(0, 72)) : '';
  const badgeText = input.badgeText
    ? sanitizeXmlText(String(input.badgeText).toUpperCase().slice(0, 28))
    : '';
  const motif = visual.motif;
  const animStyle = visual.animationStyle;
  const safeBgUri = sanitizeImageDataUri(input.backgroundDataUri);
  const safeCustomSvg = sanitizeCustomSvgScene(input.customSvgScene);

  const titleSize = title.length > 22 ? Math.round(height * 0.14) : title.length > 14 ? Math.round(height * 0.17) : Math.round(height * 0.21);
  const scanX = Math.round(-width * 0.3 + progress * width * 1.6);
  const fogShift = Math.round(Math.sin(theta) * 32);

  // Partículas / esporas flotando en bucle perfecto
  let particlesSvg = '';
  for (let i = 0; i < 24; i++) {
    const px = ((i * 137 + 43) % (width - 60)) + 30;
    const basePy = ((i * 89 + 29) % (height - 40)) + 20;
    const py =
      animStyle === 'embers_drift' || animStyle === 'fog_glow'
        ? Math.round((basePy - progress * height * 0.45 + height) % height)
        : Math.round(basePy + Math.sin(theta + i) * 9);
    const r = 1.8 + (i % 4) * 1.1;
    const op = (0.30 + 0.58 * ((Math.sin(theta + i * 0.9) + 1) / 2)).toFixed(2);
    particlesSvg += `<circle cx="${px}" cy="${py}" r="${r}" fill="${pal.accent}" opacity="${op}"/>`;
  }

  const auraScale = (0.88 + 0.22 * phaseSin).toFixed(3);
  const auraOpacity = (0.30 + 0.28 * phaseSin).toFixed(3);
  const shimmerBar =
    animStyle === 'shimmer_scan' || animStyle === 'pulse_aura'
      ? '<polygon points="' +
        `${scanX},0 ${scanX + 95},0 ${scanX - 45},${height} ${scanX - 140},${height}` +
        '" fill="url(#shimmerGrad)" opacity="0.30"/>'
      : '';

  let gridLinesSvg = '';
  for (let idx = 0; idx < 12; idx++) {
    const lx = Math.round(((idx + 1) * width) / 13);
    gridLinesSvg += `<line x1="${lx}" y1="0" x2="${lx}" y2="${height}"/>`;
  }
  for (let idx = 0; idx < 6; idx++) {
    const ly = Math.round(((idx + 1) * height) / 7);
    gridLinesSvg += `<line x1="0" y1="${ly}" x2="${width}" y2="${ly}"/>`;
  }

  const badgeY = Math.round(height * 0.17);
  const badgeSvg = badgeText
    ? `<g><rect x="${width / 2 - 145}" y="${badgeY}" width="290" height="30" rx="15" fill="${pal.bgDark}" fill-opacity="0.86" stroke="${pal.border}" stroke-opacity="0.8" stroke-width="1.5"/><text x="${width / 2}" y="${badgeY + 20}" text-anchor="middle" font-family="Segoe UI, Arial Black, sans-serif" font-size="13" font-weight="800" letter-spacing="3" fill="${pal.accent}">${badgeText}</text></g>`
    : '';

  const subtitleSvg = subtitle
    ? `<text x="${width / 2 + 2}" y="${Math.round(height * 0.75) + 2}" text-anchor="middle" font-family="Segoe UI, Arial, sans-serif" font-size="${Math.max(15, Math.round(height * 0.058))}" font-weight="700" letter-spacing="2" fill="#000000" opacity="0.85">${subtitle}</text><text x="${width / 2}" y="${Math.round(height * 0.75)}" text-anchor="middle" font-family="Segoe UI, Arial, sans-serif" font-size="${Math.max(15, Math.round(height * 0.058))}" font-weight="700" letter-spacing="2" fill="${pal.textSub}">${subtitle}</text>`
    : '';

  const titleY = Math.round(height * (subtitle ? 0.56 : 0.59));
  const bgLayerSvg = safeBgUri
    ? `<image href="${safeBgUri}" x="0" y="0" width="${width}" height="${height}" preserveAspectRatio="xMidYMid slice"/><rect width="${width}" height="${height}" fill="url(#bgVignette)"/>`
    : `<rect width="${width}" height="${height}" fill="url(#bgGrad)"/><ellipse cx="${width / 2}" cy="${height / 2}" rx="${Math.round(width * 0.44 * Number(auraScale))}" ry="${Math.round(height * 0.56 * Number(auraScale))}" fill="url(#auraGrad)"/><g stroke="${pal.border}" stroke-opacity="0.07" stroke-width="1">${gridLinesSvg}</g>`;

  const sceneLayerSvg = safeCustomSvg
    ? `<g transform="scale(${(width / 960).toFixed(4)} ${(height / 420).toFixed(4)})" opacity="${safeBgUri ? '0.68' : '0.94'}">${safeCustomSvg}</g>`
    : safeBgUri
      ? ''
      : buildMotifSvgLayer(motif, width, height, pal, phaseSin);

  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}" viewBox="0 0 ${width} ${height}">
    <defs>
      <linearGradient id="bgGrad" x1="0%" y1="0%" x2="100%" y2="100%">
        <stop offset="0%" stop-color="${pal.bgDark}"/>
        <stop offset="50%" stop-color="${pal.bgMid}"/>
        <stop offset="100%" stop-color="${pal.bgDark}"/>
      </linearGradient>
      <radialGradient id="bgVignette" cx="50%" cy="50%" r="70%">
        <stop offset="0%" stop-color="${pal.bgDark}" stop-opacity="0.28"/>
        <stop offset="70%" stop-color="${pal.bgDark}" stop-opacity="0.58"/>
        <stop offset="100%" stop-color="#000000" stop-opacity="0.86"/>
      </radialGradient>
      <radialGradient id="auraGrad" cx="50%" cy="50%" r="55%">
        <stop offset="0%" stop-color="${pal.glow}" stop-opacity="${auraOpacity}"/>
        <stop offset="65%" stop-color="${pal.glow}" stop-opacity="0.08"/>
        <stop offset="100%" stop-color="${pal.bgDark}" stop-opacity="0"/>
      </radialGradient>
      <linearGradient id="titleGrad" x1="0%" y1="0%" x2="0%" y2="100%">
        <stop offset="0%" stop-color="#ffffff"/>
        <stop offset="58%" stop-color="${pal.textMain}"/>
        <stop offset="100%" stop-color="${pal.accent}"/>
      </linearGradient>
      <linearGradient id="shimmerGrad" x1="0%" y1="0%" x2="100%" y2="0%">
        <stop offset="0%" stop-color="#ffffff" stop-opacity="0"/>
        <stop offset="50%" stop-color="#ffffff" stop-opacity="0.85"/>
        <stop offset="100%" stop-color="#ffffff" stop-opacity="0"/>
      </linearGradient>
      <filter id="glowBlur">
        <feGaussianBlur stdDeviation="8" result="blur"/>
        <feMerge>
          <feMergeNode in="blur"/>
          <feMergeNode in="SourceGraphic"/>
        </feMerge>
      </filter>
    </defs>
    ${bgLayerSvg}
    ${sceneLayerSvg}
    <ellipse cx="${width / 2 + fogShift}" cy="${height * 0.98}" rx="${width * 0.65}" ry="${height * 0.24}" fill="${pal.glow}" opacity="${(0.14 + 0.12 * phaseCos).toFixed(2)}"/>
    ${particlesSvg}
    ${shimmerBar}
    <rect x="14" y="14" width="${width - 28}" height="${height - 28}" rx="18" fill="none" stroke="${pal.border}" stroke-opacity="${(0.5 + 0.32 * phaseSin).toFixed(2)}" stroke-width="2.5"/>
    <path d="M 14 48 L 14 14 L 48 14 M ${width - 48} 14 L ${width - 14} 14 L ${width - 14} 48 M 14 ${height - 48} L 14 ${height - 14} L 48 ${height - 14} M ${width - 48} ${height - 14} L ${width - 14} ${height - 14} L ${width - 14} ${height - 48}" fill="none" stroke="${pal.accent}" stroke-width="5" stroke-linecap="round"/>
    ${badgeSvg}
    <text x="${width / 2 + 4}" y="${titleY + 5}" text-anchor="middle" font-family="Impact, Segoe UI Black, Arial Black, sans-serif" font-size="${titleSize}" font-weight="900" letter-spacing="4" fill="#000000" opacity="0.88">${title}</text>
    <text x="${width / 2}" y="${titleY}" text-anchor="middle" font-family="Impact, Segoe UI Black, Arial Black, sans-serif" font-size="${titleSize}" font-weight="900" letter-spacing="4" fill="url(#titleGrad)" stroke="#050b08" stroke-opacity="0.7" stroke-width="2.5" paint-order="stroke" filter="url(#glowBlur)">${title}</text>
    ${subtitleSvg}
  </svg>`;

  return `<!DOCTYPE html><html><head><meta charset="utf-8"><style>*{margin:0;padding:0;overflow:hidden}html,body{width:${width}px;height:${height}px;background:#000}</style></head><body>${svg}</body></html>`;
}

// Fuente bitmap compacta 5x7 para respaldo procedural offline sin Chromium
const MINI_FONT_5X7: Record<string, string[]> = {
  A: ['01110', '10001', '10001', '11111', '10001', '10001', '10001'],
  B: ['11110', '10001', '10001', '11110', '10001', '10001', '11110'],
  C: ['01111', '10000', '10000', '10000', '10000', '10000', '01111'],
  D: ['11110', '10001', '10001', '10001', '10001', '10001', '11110'],
  E: ['11111', '10000', '10000', '11110', '10000', '10000', '11111'],
  F: ['11111', '10000', '10000', '11110', '10000', '10000', '10000'],
  G: ['01111', '10000', '10000', '10111', '10001', '10001', '01111'],
  H: ['10001', '10001', '10001', '11111', '10001', '10001', '10001'],
  I: ['11111', '00100', '00100', '00100', '00100', '00100', '11111'],
  J: ['00111', '00010', '00010', '00010', '10010', '10010', '01100'],
  K: ['10001', '10010', '10100', '11000', '10100', '10010', '10001'],
  L: ['10000', '10000', '10000', '10000', '10000', '10000', '11111'],
  M: ['10001', '11011', '10101', '10001', '10001', '10001', '10001'],
  N: ['10001', '11001', '10101', '10011', '10001', '10001', '10001'],
  O: ['01110', '10001', '10001', '10001', '10001', '10001', '01110'],
  P: ['11110', '10001', '10001', '11110', '10000', '10000', '10000'],
  Q: ['01110', '10001', '10001', '10001', '10101', '10010', '01101'],
  R: ['11110', '10001', '10001', '11110', '10100', '10010', '10001'],
  S: ['01111', '10000', '10000', '01110', '00001', '00001', '11110'],
  T: ['11111', '00100', '00100', '00100', '00100', '00100', '00100'],
  U: ['10001', '10001', '10001', '10001', '10001', '10001', '01110'],
  V: ['10001', '10001', '10001', '10001', '10001', '01010', '00100'],
  W: ['10001', '10001', '10001', '10101', '10101', '11011', '10001'],
  X: ['10001', '10001', '01010', '00100', '01010', '10001', '10001'],
  Y: ['10001', '10001', '01010', '00100', '00100', '00100', '00100'],
  Z: ['11111', '00001', '00010', '00100', '01000', '10000', '11111'],
  '0': ['01110', '10011', '10101', '10101', '11001', '10001', '01110'],
  '1': ['00100', '01100', '00100', '00100', '00100', '00100', '01110'],
  '2': ['01110', '10001', '00001', '00110', '01000', '10000', '11111'],
  '3': ['11110', '00001', '00001', '01110', '00001', '00001', '11110'],
  '4': ['00010', '00110', '01010', '10010', '11111', '00010', '00010'],
  '5': ['11111', '10000', '10000', '11110', '00001', '00001', '11110'],
  '6': ['01110', '10000', '10000', '11110', '10001', '10001', '01110'],
  '7': ['11111', '00001', '00010', '00100', '01000', '01000', '01000'],
  '8': ['01110', '10001', '10001', '01110', '10001', '10001', '01110'],
  '9': ['01110', '10001', '10001', '01111', '00001', '00001', '01110'],
  '-': ['00000', '00000', '00000', '11111', '00000', '00000', '00000'],
  ' ': ['00000', '00000', '00000', '00000', '00000', '00000', '00000']
};

function renderProceduralFallbackFrame(
  input: IDiscordBannerRenderInput,
  frameIdx: number,
  totalFrames: number,
  width: number,
  height: number
): Uint8Array {
  const pal = resolvePalette(input);
  const [bgR, bgG, bgB] = parseHexRgb(pal.bgDark);
  const [glR, glG, glB] = parseHexRgb(pal.glow);
  const [acR, acG, acB] = parseHexRgb(pal.accent);
  const progress = totalFrames > 1 ? frameIdx / totalFrames : 0;
  const phase = (Math.sin(progress * Math.PI * 2) + 1) / 2;
  const rgba = new Uint8Array(width * height * 4);

  const cx = width / 2;
  const cy = height / 2;
  const scanX = progress * width;

  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const idx = (y * width + x) * 4;
      const dx = (x - cx) / (width * 0.5);
      const dy = (y - cy) / (height * 0.5);
      const dist = Math.sqrt(dx * dx + dy * dy);
      const glowFactor = Math.max(0, 1 - dist) * (0.45 + 0.35 * phase);
      const scanDist = Math.abs(x - scanX);
      const scanFactor = scanDist < 36 ? (1 - scanDist / 36) * 0.28 : 0;
      const border = x < 8 || x >= width - 8 || y < 8 || y >= height - 8;

      if (border) {
        rgba[idx] = acR;
        rgba[idx + 1] = acG;
        rgba[idx + 2] = acB;
        rgba[idx + 3] = 255;
      } else {
        rgba[idx] = clampByte(Math.round(bgR + glR * glowFactor + acR * scanFactor));
        rgba[idx + 1] = clampByte(Math.round(bgG + glG * glowFactor + acG * scanFactor));
        rgba[idx + 2] = clampByte(Math.round(bgB + glB * glowFactor + acB * scanFactor));
        rgba[idx + 3] = 255;
      }
    }
  }

  // Pintar título centrado con fuente bitmap escalada
  const cleanTitle = String(input.title || 'LOST COMPANY')
    .toUpperCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .slice(0, 22);
  const scale = Math.max(3, Math.floor(Math.min(width / (Math.max(cleanTitle.length, 6) * 6.5), height / 14)));
  const charAdv = 6 * scale;
  const textW = cleanTitle.length * charAdv;
  const startX = Math.max(12, Math.floor((width - textW) / 2));
  const startY = Math.max(12, Math.floor((height - 7 * scale) / 2));

  for (let c = 0; c < cleanTitle.length; c++) {
    const glyph = MINI_FONT_5X7[cleanTitle[c]] || MINI_FONT_5X7[' '];
    for (let gy = 0; gy < 7; gy++) {
      for (let gx = 0; gx < 5; gx++) {
        if (glyph[gy][gx] !== '1') continue;
        for (let sy = 0; sy < scale; sy++) {
          for (let sx = 0; sx < scale; sx++) {
            const px = startX + c * charAdv + gx * scale + sx;
            const py = startY + gy * scale + sy;
            if (px >= 0 && px < width && py >= 0 && py < height) {
              const p = (py * width + px) * 4;
              rgba[p] = 248;
              rgba[p + 1] = 250;
              rgba[p + 2] = 252;
              rgba[p + 3] = 255;
            }
          }
        }
      }
    }
  }

  return rgba;
}

export class DiscordBannerEngine {
  private static customFrameRenderer: NativeHtmlFrameRenderer | null = null;

  public static setFrameRenderer(renderer: NativeHtmlFrameRenderer | null): void {
    DiscordBannerEngine.customFrameRenderer = renderer;
  }

  public static hasNativeFrameRenderer(): boolean {
    return typeof DiscordBannerEngine.customFrameRenderer === 'function';
  }

  public static async renderBanner(input: IDiscordBannerRenderInput): Promise<IDiscordRenderedBanner> {
    const animated = input.animated !== false;
    const width = Math.min(Math.max(Math.round(input.width || (animated ? 720 : 960)), 320), 1280);
    const height = Math.min(Math.max(Math.round(input.height || (animated ? 300 : 420)), 160), 720);
    const frameCount = animated ? Math.min(Math.max(Math.round(input.frameCount || 10), 4), 18) : 1;
    const frameDelayMs = Math.min(Math.max(Math.round(input.frameDelayMs || 100), 40), 500);

    const nativeRenderer = DiscordBannerEngine.customFrameRenderer;
    const hasBgImg = Boolean(sanitizeImageDataUri(input.backgroundDataUri));
    const hasCustomSvg = Boolean(sanitizeCustomSvgScene(input.customSvgScene));
    const framesRgba: Uint8Array[] = [];
    let staticPngFromChromium: Buffer | undefined;
    let rendererUsed: IDiscordRenderedBanner['rendererUsed'] = 'procedural_fallback';

    for (let f = 0; f < frameCount; f++) {
      if (nativeRenderer) {
        try {
          const html = buildBannerSvgHtml(input, f, frameCount, width, height);
          const rendered = await nativeRenderer(html, width, height);
          if (rendered?.rgba && rendered.rgba.length === width * height * 4) {
            framesRgba.push(rendered.rgba);
            if (!animated && rendered.pngBuffer) {
              staticPngFromChromium = rendered.pngBuffer;
            }
            rendererUsed = hasBgImg
              ? 'chromium_ai_bg'
              : hasCustomSvg
                ? 'chromium_svg_scene'
                : 'chromium_svg';
            continue;
          }
        } catch {}
      }
      framesRgba.push(renderProceduralFallbackFrame(input, f, frameCount, width, height));
    }

    if (animated && framesRgba.length > 1) {
      const gifBuf = encodeAnimatedGif89a({
        width,
        height,
        framesRgba,
        delayMs: frameDelayMs
      });
      return {
        buffer: gifBuf,
        mimeType: 'image/gif',
        filename: 'alpha-banner.gif',
        width,
        height,
        animated: true,
        frameCount: framesRgba.length,
        bytes: gifBuf.length,
        rendererUsed
      };
    }

    const pngBuf = staticPngFromChromium || encodePngRgba(width, height, framesRgba[0]);
    return {
      buffer: pngBuf,
      mimeType: 'image/png',
      filename: 'alpha-banner.png',
      width,
      height,
      animated: false,
      frameCount: 1,
      bytes: pngBuf.length,
      rendererUsed
    };
  }
}
