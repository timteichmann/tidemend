// SPDX-FileCopyrightText: 2026 Tim Teichmann
// SPDX-License-Identifier: AGPL-3.0-only
/**
 * Bell Tower art. The belfry, the beam and the peal board are drawn in code
 * (see scene.ts); the bells and the sign are sprites. Style (see
 * docs/art-style.md): ink ("0") outline, light from the top left, three tones
 * per material. Each bell has its own colour and carries its number, so the
 * peal never rests on colour alone.
 */
import { DARK, LIGHT, type PaletteKey } from "../../engine/palette";
import { defineSprite, defineSpriteFromGrid } from "../../engine/sprites";

/** Bell colours by number, lowest first, and the ink their number is written in. */
export const BELL_COLORS: readonly PaletteKey[] = ["i", "h", "g", "p", "4", "l", "k"];
export const BELL_INK: readonly PaletteKey[] = ["6", "0", "0", "0", "0", "6", "0"];

export const BELL_W = 17;
export const BELL_H = 20;
export const DOT = 9;

// ---- Sign icon: a brass bell with its clapper swinging ----
defineSprite("bt_sign", [
  ".......00.......",
  "......0hh0......",
  ".....000000.....",
  "....0fggggh0....",
  "...0fggggghh0...",
  "...0fggggghh0...",
  "...0fggggghhh0..",
  "..0fgggggghhh0..",
  "..0fgggggghhh0..",
  ".0fggggggghhhh0.",
  "0000000000000000",
  "0hhhhhhhhhhhhhh0",
  ".00000000000000.",
  "......0aa0......",
  ".......00.......",
  "................",
]);

/** A hanging bell: a crown loop, a flared body lit from the left, a lip and the clapper. */
function bell(name: string, c: PaletteKey): void {
  const w = BELL_W;
  const cx = (w - 1) / 2;
  const px: (PaletteKey | null)[] = new Array(w * BELL_H).fill(null);
  const set = (x: number, y: number, k: PaletteKey) => (px[y * w + x] = k);
  // Crown loop.
  for (const x of [cx - 1, cx, cx + 1]) set(x, 0, "0");
  set(cx - 1, 1, "0");
  set(cx + 1, 1, "0");
  // Body: half-widths flaring towards the lip.
  const hw = [3, 4, 4, 5, 5, 5, 5, 6, 6, 6, 7, 7, 7, 8];
  hw.forEach((h, r) => {
    const y = r + 2;
    for (let x = cx - h; x <= cx + h; x++) {
      const edge = x === cx - h || x === cx + h || r === 0;
      const rel = (x - (cx - h)) / (2 * h);
      set(x, y, edge ? "0" : rel < 0.3 ? LIGHT[c] : rel > 0.72 ? DARK[c] : c);
    }
  });
  // Lip: a darker band, then ink.
  for (let x = 0; x < w; x++) set(x, 16, x === 0 || x === w - 1 ? "0" : DARK[c]);
  for (let x = 1; x < w - 1; x++) set(x, 17, "0");
  // The clapper, just showing under the lip.
  for (const y of [18, 19]) for (const x of [cx - 1, cx, cx + 1]) set(x, y, "0");
  defineSpriteFromGrid(name, w, BELL_H, px);
}

/** A small round disc for the peal board. */
function dot(name: string, c: PaletteKey): void {
  const r = (DOT - 1) / 2;
  const px: (PaletteKey | null)[] = [];
  for (let y = 0; y < DOT; y++) {
    for (let x = 0; x < DOT; x++) {
      const d = Math.hypot(x - r, y - r);
      if (d > r + 0.45) px.push(null);
      else if (d > r - 0.6) px.push("0");
      else px.push(x + y < r * 1.2 ? LIGHT[c] : c);
    }
  }
  defineSpriteFromGrid(name, DOT, DOT, px);
}

BELL_COLORS.forEach((c, i) => {
  bell(`bt_bell_${i}`, c);
  dot(`bt_dot_${i}`, c);
});
