#!/usr/bin/env node
/**
 * Generates LUNA PWA icons (192, 512, maskable-512, apple-180) as real PNGs
 * using only Node's zlib — no image dependencies. Run: node scripts/generate-icons.mjs
 */
import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const outDir = path.resolve(__dirname, '..', 'public', 'icons');
fs.mkdirSync(outDir, { recursive: true });

function crc32(buf) {
  let c, table = [];
  for (let n = 0; n < 256; n++) {
    c = n;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    table[n] = c >>> 0;
  }
  let crc = 0xffffffff;
  for (const b of buf) crc = table[(crc ^ b) & 0xff] ^ (crc >>> 8);
  return (crc ^ 0xffffffff) >>> 0;
}

function chunk(type, data) {
  const len = Buffer.alloc(4);
  len.writeUInt32BE(data.length);
  const body = Buffer.concat([Buffer.from(type), data]);
  const crc = Buffer.alloc(4);
  crc.writeUInt32BE(crc32(body));
  return Buffer.concat([len, body, crc]);
}

function encodePNG(width, height, rgba) {
  const sig = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]);
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(width, 0);
  ihdr.writeUInt32BE(height, 4);
  ihdr[8] = 8; ihdr[9] = 6; // 8-bit RGBA
  const raw = Buffer.alloc((width * 4 + 1) * height);
  for (let y = 0; y < height; y++) {
    raw[y * (width * 4 + 1)] = 0; // no filter
    rgba.copy(raw, y * (width * 4 + 1) + 1, y * width * 4, (y + 1) * width * 4);
  }
  return Buffer.concat([sig, chunk('IHDR', ihdr), chunk('IDAT', zlib.deflateSync(raw)), chunk('IEND', Buffer.alloc(0))]);
}

/** Draws the LUNA icon: dark rounded square, cyan ring, inner orb, heart spark. */
function drawIcon(size, { maskable = false } = {}) {
  const px = Buffer.alloc(size * size * 4);
  const cx = size / 2, cy = size / 2;
  const bg = maskable ? 1.0 : 0.82;           // maskable fills the whole canvas
  const ringR = size * (maskable ? 0.30 : 0.36);
  const orbR = size * (maskable ? 0.17 : 0.20);
  const coreR = size * 0.075;
  const set = (x, y, r, g, b, a = 255) => {
    const i = (y * size + x) * 4;
    // alpha blend over existing
    const ea = px[i + 3] / 255;
    const na = a / 255;
    const oa = na + ea * (1 - na);
    px[i] = Math.round((r * na + px[i] * ea * (1 - na)) / oa);
    px[i + 1] = Math.round((g * na + px[i + 1] * ea * (1 - na)) / oa);
    px[i + 2] = Math.round((b * na + px[i + 2] * ea * (1 - na)) / oa);
    px[i + 3] = Math.round(oa * 255);
  };
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const dx = x - cx, dy = y - cy;
      const d = Math.sqrt(dx * dx + dy * dy);
      // rounded-square background #030712
      const m = size * 0.08;
      const inRounded = x >= m && x < size - m && y >= m && y < size - m;
      if (maskable || inRounded) set(x, y, 3, 7, 18, Math.round(255 * bg));
      // soft glow ring (cyan #00f0ff)
      const ringDist = Math.abs(d - ringR);
      if (ringDist < size * 0.030) {
        const t = 1 - ringDist / (size * 0.030);
        const alpha = 90 + t * 165;
        set(x, y, 0, 240, 255, alpha);
      }
      // orb fill (cyan gradient)
      if (d < orbR) {
        const t = 1 - d / orbR;
        const g = Math.round(120 + t * 120);
        set(x, y, 0, g, 255, 220);
      }
      // white core
      if (d < coreR) set(x, y, 255, 255, 255, 255);
      // spark dot top-right of ring (pink #ec4899)
      const sx = cx + ringR * 0.72, sy = cy - ringR * 0.72;
      const sd = Math.sqrt((x - sx) ** 2 + (y - sy) ** 2);
      if (sd < size * 0.045) set(x, y, 236, 72, 153, 235);
    }
  }
  return encodePNG(size, size, px);
}

for (const [name, size, opts] of [
  ['icon-192.png', 192, {}],
  ['icon-512.png', 512, {}],
  ['icon-maskable-512.png', 512, { maskable: true }],
  ['apple-touch-icon.png', 180, { maskable: true }],
]) {
  const png = drawIcon(size, opts);
  fs.writeFileSync(path.join(outDir, name), png);
  console.log(`✓ ${name} (${(png.length / 1024).toFixed(1)} KB)`);
}
console.log('Icons written to public/icons/');
