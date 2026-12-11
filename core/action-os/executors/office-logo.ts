import * as fs from 'fs';
import * as path from 'path';
import * as zlib from 'zlib';

const CRC32_TABLE = (() => {
  const table = new Uint32Array(256);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) {
      c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    }
    table[n] = c >>> 0;
  }
  return table;
})();

function crc32(buf: Buffer): number {
  let c = 0xffffffff;
  for (let i = 0; i < buf.length; i++) {
    c = CRC32_TABLE[(c ^ buf[i]) & 0xff] ^ (c >>> 8);
  }
  return (c ^ 0xffffffff) >>> 0;
}

function makePngChunk(type: string, data: Buffer): Buffer {
  const lenBuf = Buffer.alloc(4);
  lenBuf.writeUInt32BE(data.length, 0);
  const typeBuf = Buffer.from(type, 'ascii');
  const crcVal = crc32(Buffer.concat([typeBuf, data]));
  const crcBuf = Buffer.alloc(4);
  crcBuf.writeUInt32BE(crcVal, 0);
  return Buffer.concat([lenBuf, typeBuf, data, crcBuf]);
}

/**
 * Genera un logotipo PNG corporativo nítido (128x128 RGBA) sin dependencias nativas.
 * Combina fondo oscuro elegante, anillo geométrico índigo/cian y emblema central estilizado.
 */
export function generateCompanyBadgePng(size = 128): Buffer {
  const stride = size * 4 + 1;
  const raw = Buffer.alloc(stride * size);
  const cx = size / 2;
  const cy = size / 2;

  for (let y = 0; y < size; y++) {
    const rowStart = y * stride;
    raw[rowStart] = 0; // filter type 0

    for (let x = 0; x < size; x++) {
      const idx = rowStart + 1 + x * 4;
      const dx = x - cx;
      const dy = y - cy;
      const dist = Math.sqrt(dx * dx + dy * dy);
      const maxR = size * 0.46;

      // Fondo redondeado transparente fuera del emblema circular
      if (dist > maxR) {
        raw[idx] = 0;
        raw[idx + 1] = 0;
        raw[idx + 2] = 0;
        raw[idx + 3] = 0;
        continue;
      }

      // Color base pizarra oscuro elegante
      let r = 15;
      let g = 23;
      let b = 42;
      const a = 255;

      // Anillo exterior degradado índigo -> cian
      if (dist >= maxR - 7 && dist <= maxR) {
        const t = x / size;
        r = Math.round(56 * (1 - t) + 99 * t);
        g = Math.round(189 * (1 - t) + 102 * t);
        b = Math.round(248 * (1 - t) + 241 * t);
      } else {
        // Símbolo geométrico "A" / diamante interior luminoso
        const normX = Math.abs(dx) / (size * 0.24);
        const normY = (y - (cy - size * 0.24)) / (size * 0.48);
        const isLeg =
          normY >= 0 &&
          normY <= 1 &&
          Math.abs(normX - normY * 0.85) < 0.16;
        const isCrossbar =
          normY >= 0.52 &&
          normY <= 0.65 &&
          normX <= normY * 0.72;
        const isCore = dist < size * 0.085;

        if (isCore) {
          r = 56;
          g = 189;
          b = 248;
        } else if (isLeg || isCrossbar) {
          r = 226;
          g = 232;
          b = 240;
        }
      }

      raw[idx] = r;
      raw[idx + 1] = g;
      raw[idx + 2] = b;
      raw[idx + 3] = a;
    }
  }

  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(size, 0);
  ihdr.writeUInt32BE(size, 4);
  ihdr[8] = 8; // bit depth
  ihdr[9] = 6; // RGBA
  ihdr[10] = 0;
  ihdr[11] = 0;
  ihdr[12] = 0;

  const idat = zlib.deflateSync(raw);
  const signature = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]);

  return Buffer.concat([
    signature,
    makePngChunk('IHDR', ihdr),
    makePngChunk('IDAT', idat),
    makePngChunk('IEND', Buffer.alloc(0))
  ]);
}

export function resolveOfficeLogoAsset(
  resolvedCustomPath?: string
): { buffer: Buffer; extension: 'png' | 'jpeg' } {
  if (resolvedCustomPath && fs.existsSync(resolvedCustomPath)) {
    const ext = path.extname(resolvedCustomPath).toLowerCase();
    if (ext === '.jpg' || ext === '.jpeg') {
      return { buffer: fs.readFileSync(resolvedCustomPath), extension: 'jpeg' };
    }
    if (ext === '.png') {
      return { buffer: fs.readFileSync(resolvedCustomPath), extension: 'png' };
    }
  }
  return { buffer: generateCompanyBadgePng(128), extension: 'png' };
}
