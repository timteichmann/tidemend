// SPDX-FileCopyrightText: 2026 Tim Teichmann
// SPDX-License-Identifier: AGPL-3.0-only
/**
 * Builds the favicons from the pixel map in assets-src/branding/icon.txt
 * (palette keys from src/engine/palette.ts, "." = transparent) into
 * assets/branding/. Run with `npm run icon` after changing the map.
 *
 * The icon itself is not covered by the AGPL, see assets/branding/README.md.
 */
import { readFileSync, writeFileSync } from "node:fs";
import { crc32, deflateSync } from "node:zlib";
import { PALETTE, isPaletteKey, type PaletteKey } from "../src/engine/palette.ts";

const SRC = new URL("../assets-src/branding/icon.txt", import.meta.url);
const OUT = new URL("../assets/branding/", import.meta.url);

type RGBA = [number, number, number, number];

function rgba(key: string): RGBA {
  if (key === ".") return [0, 0, 0, 0];
  if (!isPaletteKey(key)) throw new Error(`icon.txt: "${key}" is not a palette key`);
  const n = parseInt(PALETTE[key].slice(1), 16);
  return [(n >> 16) & 255, (n >> 8) & 255, n & 255, 255];
}

function readMap(): string[] {
  const rows = readFileSync(SRC, "utf8").split("\n").filter((r) => r.length > 0);
  if (rows.some((r) => r.length !== rows.length)) throw new Error("icon.txt must be square");
  return rows;
}

/**
 * Scales the map up by whole pixels (as large as fits unless `scale` is
 * given), centred on a size x size canvas filled with `bg`.
 */
function render(rows: string[], size: number, bg: PaletteKey | null, scale = Math.floor(size / rows.length)): RGBA[][] {
  const n = rows.length;
  const off = Math.floor((size - n * scale) / 2);
  const fill = bg ? rgba(bg) : rgba(".");
  return Array.from({ length: size }, (_, y) => Array.from({ length: size }, (_, x) => {
    const mx = Math.floor((x - off) / scale);
    const my = Math.floor((y - off) / scale);
    const c = mx >= 0 && my >= 0 && mx < n && my < n ? rgba(rows[my]![mx]!) : fill;
    return c[3] === 0 ? fill : c;
  }));
}

function chunk(type: string, data: Buffer): Buffer {
  const len = Buffer.alloc(4);
  len.writeUInt32BE(data.length);
  const body = Buffer.concat([Buffer.from(type, "ascii"), data]);
  const crc = Buffer.alloc(4);
  crc.writeUInt32BE(crc32(body));
  return Buffer.concat([len, body, crc]);
}

function png(pixels: RGBA[][]): Buffer {
  const h = pixels.length;
  const w = pixels[0]!.length;
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(w, 0);
  ihdr.writeUInt32BE(h, 4);
  ihdr.set([8, 6, 0, 0, 0], 8); // 8-bit RGBA, no interlace
  const raw = Buffer.concat(pixels.map((row) => Buffer.from([0, ...row.flat()])));
  return Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    chunk("IHDR", ihdr),
    chunk("IDAT", deflateSync(raw)),
    chunk("IEND", Buffer.alloc(0)),
  ]);
}

const rows = readMap();
const outputs: [string, number, PaletteKey | null, number?][] = [
  ["favicon-16.png", 16, null],
  ["favicon-32.png", 32, null],
  // iOS rounds the corners itself and shows transparency as black, so this one is filled.
  ["apple-touch-icon.png", 180, "1"],
  // Installed web app (manifest) icons.
  ["icon-192.png", 192, null],
  ["icon-512.png", 512, null],
  // Android crops "maskable" icons to a circle or other shape; only the middle
  // circle (80% of the width) is sure to show. At 20 px per map pixel the
  // icon's rounded corners stay inside it.
  ["icon-maskable-512.png", 512, "1", 20],
];
for (const [name, size, bg, scale] of outputs) {
  writeFileSync(new URL(name, OUT), png(render(rows, size, bg, scale)));
  console.log(`wrote assets/branding/${name}`);
}
