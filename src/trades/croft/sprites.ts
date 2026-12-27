// SPDX-FileCopyrightText: 2026 Tim Teichmann
// SPDX-License-Identifier: AGPL-3.0-only
/**
 * Wool Croft art. Stitches and spools take any yarn colour, so they are
 * drawn in code (see scene.ts); the sign icon and the props are sprites.
 * Style (see docs/art-style.md): ink ("0") outline, light from the top left,
 * three tones per material.
 */
import { DARK, LIGHT, tone, type PaletteKey } from "../../engine/palette";
import { defineSprite, defineSpriteFromGrid, hasSprite } from "../../engine/sprites";

/** Highlight and shade of a yarn: tones of its own, not other palette colours, which may be wools of the same picture. */
export function yarnTones(c: PaletteKey): { hi: string; dark: string } {
  // Next to black there is no darker shade to see: there the gaps are a little lighter.
  const deep = c === "0" || c === "1";
  return { hi: tone(c, "6", deep ? 0.18 : 0.3), dark: deep ? tone(c, "6", 0.1) : tone(c, "0", 0.28) };
}

/** A ball of yarn, `r` pixels in radius, wound in diagonal strands; light from the top left. */
function yarnBall(r: number, hi: PaletteKey, base: PaletteKey, dark: PaletteKey): { w: number; px: (PaletteKey | null)[] } {
  const w = r * 2 + 1;
  const px: (PaletteKey | null)[] = new Array(w * w).fill(null);
  for (let y = 0; y < w; y++) {
    for (let x = 0; x < w; x++) {
      const dx = x - r;
      const dy = y - r;
      const d = Math.sqrt(dx * dx + dy * dy);
      if (d > r + 0.4) continue;
      let k: PaletteKey = d > r - 0.6 ? "0" : base;
      if (k !== "0") {
        if (dx + dy > r * 0.7) k = dark;
        else if (dx + dy < -r * 0.6) k = hi;
        // Strands across the ball.
        if ((x + y * 2) % 4 === 0 && k === base) k = dark;
        if ((x - y + 40) % 5 === 0 && d < r - 1.5) k = k === dark ? base : hi;
      }
      px[y * w + x] = k;
    }
  }
  return { w, px };
}

/** Sprite of a ball of yarn in colour `c`, defined on first use. */
export function ballSprite(c: PaletteKey): string {
  const name = `cr_ball_${c}`;
  if (!hasSprite(name)) {
    const b = yarnBall(8, LIGHT[c], c, DARK[c]);
    defineSpriteFromGrid(name, b.w, b.w, b.px);
  }
  return name;
}

// ---- Sign icon: a rose ball of yarn with a knitting needle through it ----
{
  const ball = yarnBall(5, "k", "i", "j");
  const px: (PaletteKey | null)[] = new Array(16 * 16).fill(null);
  for (let y = 0; y < ball.w; y++) for (let x = 0; x < ball.w; x++) px[(y + 4) * 16 + x + 2] = ball.px[y * ball.w + x]!;
  // The needle, from behind the ball up to the right, with a brass knob.
  for (let k = 0; k < 7; k++) {
    const x = 9 + k;
    const y = 8 - k;
    if (k >= 2) px[y * 16 + x] = "u";
    if (k >= 2) px[(y - 1) * 16 + x] = "0";
    if (k >= 2 && y + 1 < 16 && px[(y + 1) * 16 + x] === null) px[(y + 1) * 16 + x] = "0";
  }
  px[1 * 16 + 14] = "g";
  px[0 * 16 + 14] = "0";
  px[1 * 16 + 15] = "0";
  // A loose end trailing down to the right.
  for (const [x, y] of [[11, 13], [12, 14], [13, 14], [14, 13]] as const) px[y * 16 + x] = "i";
  defineSpriteFromGrid("cr_sign", 16, 16, px);
}

// ---- Props ----
/** A wicker basket for the finished balls, seen from the front. */
defineSprite("cr_basket", [
  "..00000000000000..",
  ".0dedededededede0.",
  "0edcdcdcdcdcdcdcd0",
  "0dcbcbcbcbcbcbcbc0",
  "0cdcdcdcdcdcdcdcb0",
  ".0cbcbcbcbcbcbcb0.",
  ".0bcbcbcbcbcbcbb0.",
  "..00000000000000..",
]);

/** A three-legged stool. */
defineSprite("cr_stool", [
  ".00000000000.",
  "0eeeeeeeeedd0",
  "0dddddddddcc0",
  ".00000000000.",
  "..0c0...0b0..",
  "..0c0...0b0..",
  ".0c0.....0b0.",
  ".0c0.....0b0.",
  ".000.....000.",
]);
