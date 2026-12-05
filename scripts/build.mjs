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
  "store.mjs",
  "presets.mjs",
  "types.mjs",
];

for (const file of modules) {
  fs.copyFileSync(path.join(srcDir, file), path.join(serverDir, file));
}
fs.copyFileSync(path.join(srcDir, "ui", "stage.html"), path.join(serverDir, "stage.html"));
fs.chmodSync(path.join(serverDir, "index.mjs"), 0o755);

// Generate 128x128 pixel-art icon.png (crowned violet Solomon bot on indigo backdrop)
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

  // Rounded dark indigo backdrop with soft top spotlight
  const radius = 24;
  for (let y = 0; y < size; y += 1) {
    for (let x = 0; x < size; x += 1) {
      const cx = Math.max(radius, Math.min(size - 1 - radius, x));
      const cy = Math.max(radius, Math.min(size - 1 - radius, y));
      const dist = Math.hypot(x - cx, y - cy);
      if (dist > radius) continue;
      const glow = Math.max(0, 1 - Math.hypot(x - 64, y - 22) / 92);
      const r = Math.min(255, Math.round(24 + glow * 46));
      const g = Math.min(255, Math.round(22 + glow * 26));
      const b = Math.min(255, Math.round(48 + glow * 88));
      setPx(x, y, r, g, b, 255);
    }
  }

  // Draw 16x16 pixel bot scaled x6 centered at (16, 16)
  const scale = 6;
  const ox = 16;
  const oy = 16;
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

  // Crown
  fillCell(5, 1, 1, 1, "#fbbf24");
  fillCell(7, 1, 2, 1, "#fde047");
  fillCell(10, 1, 1, 1, "#fbbf24");
  fillCell(5, 2, 6, 1, "#f59e0b");
  // Head
  fillCell(3, 3, 10, 7, "#8b5cf6");
  fillCell(4, 3, 3, 1, "#c4b5fd");
  fillCell(4, 4, 8, 5, "#0f172a");
  fillCell(2, 5, 1, 3, "#5b21b6");
  fillCell(13, 5, 1, 3, "#5b21b6");
  // Eyes
  fillCell(5, 6, 2, 2, "#38bdf8");
  fillCell(5, 6, 1, 1, "#ffffff");
  fillCell(9, 6, 2, 2, "#38bdf8");
  fillCell(9, 6, 1, 1, "#ffffff");
  // Body & arms & legs
  fillCell(4, 10, 8, 4, "#5b21b6");
  fillCell(5, 10, 6, 3, "#8b5cf6");
  fillCell(7, 11, 2, 1, "#fde047");
  fillCell(2, 10, 2, 2, "#5b21b6");
  fillCell(12, 10, 2, 2, "#5b21b6");
  fillCell(5, 14, 2, 1, "#334155");
  fillCell(9, 14, 2, 1, "#334155");
  // Spark accessory
  fillCell(14, 8, 1, 3, "#fde047");
  fillCell(13, 9, 3, 1, "#fde047");
  fillCell(14, 9, 1, 1, "#ffffff");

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
