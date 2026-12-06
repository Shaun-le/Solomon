#!/usr/bin/env node
/**
 * Build script for Solomon:
 * 1. Copies server modules & stage.html into ./server/
 * 2. Generates a crisp 128x128 pixel-art Solomon icon.png (pure Node.js, zero deps)
 */

import fs from "node:fs";
import path from "node:path";
import zlib from "node:zlib";
import { fileURLToPath } from "node:url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const srcDir = path.join(root, "src");
const serverDir = path.join(root, "server");

fs.rmSync(serverDir, { recursive: true, force: true });
fs.mkdirSync(serverDir, { recursive: true });

const modules = [
  "index.mjs",
  "protocol.mjs",
  "engine.mjs",
  "quality.mjs",
  "verifier.mjs",
  "store.mjs",
  "memory.mjs",
  "slash.mjs",
  "types.mjs",
  "web.mjs",
];

for (const file of modules) {
  fs.copyFileSync(path.join(srcDir, file), path.join(serverDir, file));
}
fs.copyFileSync(path.join(srcDir, "ui", "stage.html"), path.join(serverDir, "stage.html"));
if (process.platform !== "win32") {
  fs.chmodSync(path.join(serverDir, "index.mjs"), 0o755);
}

// Generate 128x128 pixel-art icon.png (new 20x23 SoloBots Solomon actor, no crown)
const iconPath = path.join(root, "icon.png");
fs.writeFileSync(iconPath, generateSolomonIconPng());

console.log(`Built Solomon server -> ${serverDir}`);
console.log(`Generated icon       -> ${iconPath}`);

function generateSolomonIconPng() {
  const size = 128;
  const rgba = Buffer.alloc(size * size * 4);

  const setPx = (x, y, r, g, b, a = 255) => {
    if (x < 0 || y < 0 || x >= size || y >= size) return;
    const i = (y * size + x) * 4;
    rgba[i] = r;
    rgba[i + 1] = g;
    rgba[i + 2] = b;
    rgba[i + 3] = a;
  };

  // Rounded deep charcoal-indigo studio backdrop with soft top wash
  const radius = 26;
  for (let y = 0; y < size; y += 1) {
    for (let x = 0; x < size; x += 1) {
      const cx = Math.max(radius, Math.min(size - 1 - radius, x));
      const cy = Math.max(radius, Math.min(size - 1 - radius, y));
      const dist = Math.hypot(x - cx, y - cy);
      if (dist > radius) continue;
      const glow = Math.max(0, 1 - Math.hypot(x - 64, y - 18) / 96);
      const r = Math.min(255, Math.round(22 + glow * 34));
      const g = Math.min(255, Math.round(22 + glow * 32));
      const b = Math.min(255, Math.round(30 + glow * 72));
      setPx(x, y, r, g, b, 255);
    }
  }

  // Draw new 20x23 SoloBots pixel actor scaled x4 centered at (24, 18)
  const scale = 4;
  const ox = 24;
  const oy = 18;
  const fillCell = (gx, gy, gw, gh, hex) => {
    const r = Number.parseInt(hex.slice(1, 3), 16);
    const g = Number.parseInt(hex.slice(3, 5), 16);
    const b = Number.parseInt(hex.slice(5, 7), 16);
    for (let y = oy + gy * scale; y < oy + (gy + gh) * scale; y += 1) {
      for (let x = ox + gx * scale; x < ox + (gx + gw) * scale; x += 1) {
        setPx(x, y, r, g, b, 255);
      }
    }
  };

  const m = "#5B5BE6";
  const d = "#3E3E9C";
  const l = "#9999F0";
  const dd = "#292967";

  // Legs & boots
  fillCell(7, 20, 2, 2, dd);
  fillCell(11, 20, 2, 2, dd);
  fillCell(6, 22, 3, 1, "#9aa0ae");
  fillCell(11, 22, 3, 1, "#9aa0ae");
  // Arms
  fillCell(4, 14, 2, 4, d);
  fillCell(4, 18, 2, 1, l);
  fillCell(14, 14, 2, 4, d);
  fillCell(14, 18, 2, 1, l);
  // Body
  fillCell(6, 14, 8, 6, m);
  fillCell(13, 14, 1, 6, d);
  fillCell(6, 19, 8, 1, d);
  fillCell(8, 15, 4, 3, l);
  fillCell(9, 16, 2, 1, "#FFD54A");
  fillCell(8, 13, 4, 1, dd);
  // Dual antenna (no crown)
  fillCell(6, 1, 1, 2, d);
  fillCell(13, 1, 1, 2, d);
  fillCell(5, 0, 2, 1, "#FFD54A");
  fillCell(13, 0, 2, 1, "#FFD54A");
  // Head
  fillCell(4, 3, 12, 10, m);
  fillCell(3, 4, 14, 8, m);
  fillCell(4, 3, 12, 1, l);
  fillCell(3, 11, 14, 1, d);
  fillCell(4, 12, 12, 1, d);
  fillCell(1, 6, 2, 4, d);
  fillCell(17, 6, 2, 4, d);
  // Visor screen & cyan glowing eyes
  fillCell(5, 5, 10, 6, "#1C2033");
  fillCell(7, 7, 2, 2, "#67E8F9");
  fillCell(11, 7, 2, 2, "#67E8F9");

  return encodePng(size, size, rgba);
}

function encodePng(width, height, rgba) {
  const stride = width * 4;
  const raw = Buffer.alloc((stride + 1) * height);
  for (let y = 0; y < height; y += 1) {
    raw[y * (stride + 1)] = 0; // filter type None
    rgba.copy(raw, y * (stride + 1) + 1, y * stride, (y + 1) * stride);
  }
  const idat = zlib.deflateSync(raw, { level: 9 });
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(width, 0);
  ihdr.writeUInt32BE(height, 4);
  ihdr[8] = 8; // bit depth
  ihdr[9] = 6; // RGBA
  ihdr[10] = 0;
  ihdr[11] = 0;
  ihdr[12] = 0;

  return Buffer.concat([
    Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]),
    pngChunk("IHDR", ihdr),
    pngChunk("IDAT", idat),
    pngChunk("IEND", Buffer.alloc(0)),
  ]);
}

function pngChunk(type, data) {
  const len = Buffer.alloc(4);
  len.writeUInt32BE(data.length, 0);
  const typeBuf = Buffer.from(type, "ascii");
  const crcBuf = Buffer.alloc(4);
  crcBuf.writeUInt32BE(crc32(Buffer.concat([typeBuf, data])), 0);
  return Buffer.concat([len, typeBuf, data, crcBuf]);
}

function crc32(buf) {
  let c = 0xffffffff;
  for (let i = 0; i < buf.length; i += 1) {
    c ^= buf[i];
    for (let k = 0; k < 8; k += 1) {
      c = (c >>> 1) ^ (c & 1 ? 0xedb88320 : 0);
    }
  }
  return (c ^ 0xffffffff) >>> 0;
}
