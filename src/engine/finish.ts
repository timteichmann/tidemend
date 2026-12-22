// SPDX-FileCopyrightText: 2026 Tim Teichmann
// SPDX-License-Identifier: AGPL-3.0-only
/**
 * The finish every sprite gets as it is painted into its image: light and
 * depth worked out from its shape, in tones between the palette's.
 *
 * - The ink line round it takes on the colour it borders, softest on the lit
 *   side, so things sit in the scene instead of being cut out of it.
 * - A rim of warm light just inside its top and left edges, cool shade inside
 *   the bottom and right ones, and contact shade under every ledge and line.
 * - The steps where two tones of one ramp meet are softened by half a tone.
 * - The whole of it turns gently from the light into the shade.
 *
 * Sprites stay written in palette keys (sprites.ts). The finish is worked out
 * once per sprite, so it costs nothing while playing, and never reads a
 * canvas back: some browsers blur what they return to guard privacy.
 */
import { DARK, LIGHT, PALETTE, SHADOW, hexOf, mixRgb, rgbOf, type PaletteKey, type Rgb } from "./palette";

const INK = rgbOf(PALETTE["0"]);
/** What light and shade are mixed from: late sun and the blue of the evening. */
const SUN = rgbOf("#fff1cc");
const COOL = rgbOf("#1d1746");

/** The parts of a sprite's name that mean it is laid over another, or is only a shape: these keep their flat colours. */
const FLAT = /_(shadow|lit|snow)$/;

interface Shape {
  readonly name: string;
  readonly w: number;
  readonly h: number;
  readonly px: readonly (PaletteKey | null)[];
}

/** The colour of each pixel of `def` once finished, as "#rrggbb" (null where it is see-through); `look` gives a key's own colour. */
export function finish(def: Shape, look: (k: PaletteKey) => string = (k) => PALETTE[k]): (string | null)[] {
  const { w, h, px } = def;
  if (def.name.endsWith("_shadow")) return px.map((k) => (k ? SHADOW : null));
  if (FLAT.test(def.name)) return px.map((k) => (k ? look(k) : null));
  // With a see-through border all round, so no neighbour needs a bounds check.
  const W = w + 2;
  const grid: (PaletteKey | null)[] = new Array<PaletteKey | null>(W * (h + 2)).fill(null);
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) grid[(y + 1) * W + x + 1] = px[y * w + x]!;
  /** Ink with nothing on one of its sides: the line round the sprite. */
  const isLine = (i: number): boolean => grid[i] === "0" && (!grid[i - 1] || !grid[i + 1] || !grid[i - W] || !grid[i + W]);
  const own = new Map<PaletteKey, Rgb>();
  const rgb = (k: PaletteKey): Rgb => {
    let c = own.get(k);
    if (!c) own.set(k, (c = rgbOf(look(k))));
    return c;
  };
  // Little icons have no room to turn from light to shade.
  const small = Math.max(w, h) < 10;
  const ink = hexOf(rgb("0"));
  const out: (string | null)[] = new Array<string | null>(w * h).fill(null);
  /** Mixed already: a sprite has few keys, and most pixels of one are lit alike. */
  const mixed = new Map<number, string>();
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const i = (y + 1) * W + x + 1;
      const k = grid[i];
      if (!k) continue;
      if (k === "0") {
        out[y * w + x] = isLine(i) ? hexOf(outline(i)) : ink;
        continue;
      }
      const up = grid[i - W]!;
      const down = grid[i + W]!;
      const left = grid[i - 1]!;
      const right = grid[i + 1]!;
      // Half a tone where two tones of a ramp meet at a corner.
      const half = corner(k, left, up, right, down) ?? corner(k, up, right, down, left) ?? corner(k, right, down, left, up) ?? corner(k, down, left, up, right);
      const lit = (!up || isLine(i - W) ? 1 : 0) + (!left || isLine(i - 1) ? 1 : 0);
      const shaded = (!down || isLine(i + W) ? 1 : 0) + (!right || isLine(i + 1) ? 1 : 0);
      // Contact shade under a line drawn across the inside: eaves, lids, hoops.
      const under = up === "0" && !isLine(i - W);
      // From the light into the shade in five clean steps, so nothing shimmers as it moves.
      const step = small ? 2 : Math.min(4, Math.floor((((x + 0.5) / w) * 0.4 + ((y + 0.5) / h) * 0.6) * 5));
      const rim = lit > shaded ? lit : shaded > lit ? 2 + shaded : 0;
      const key = (((k.charCodeAt(0) * 128 + (half ? half.charCodeAt(0) : 0)) * 8 + rim) * 8 + step) * 2 + (under ? 1 : 0);
      let hex = mixed.get(key);
      if (!hex) {
        let c = rgb(k);
        if (half) c = mixRgb(c, rgb(half), 0.4);
        if (lit > shaded) c = mixRgb(c, SUN, small ? 0.1 : 0.08 + 0.09 * lit);
        else if (shaded > lit) c = mixRgb(c, COOL, small ? 0.08 : 0.06 + 0.08 * shaded);
        if (under) c = mixRgb(c, COOL, 0.16);
        if (step < 2) c = mixRgb(c, SUN, step === 0 ? 0.09 : 0.04);
        else if (step > 2) c = mixRgb(c, COOL, step === 3 ? 0.05 : 0.11);
        mixed.set(key, (hex = hexOf(c)));
      }
      out[y * w + x] = hex;
    }
  }
  return out;

  /** The line's own colour: a deep tone of what it borders, nearest to ink on the shaded side. */
  function outline(i: number): Rgb {
    let r = 0;
    let g = 0;
    let b = 0;
    let n = 0;
    for (let j = i - W; j <= i + W; j += W) {
      for (let at = j - 1; at <= j + 1; at++) {
        const k = grid[at];
        if (!k || k === "0") continue;
        const c = rgb(k);
        r += c[0];
        g += c[1];
        b += c[2];
        n++;
      }
    }
    if (!n) return INK;
    const near = mixRgb([(r / n) * 0.55, (g / n) * 0.55, (b / n) * 0.55], COOL, 0.25);
    const lit = !grid[i - W] || !grid[i - 1];
    const shaded = !grid[i + W] || !grid[i + 1];
    return mixRgb(INK, near, lit && !shaded ? 0.8 : lit ? 0.6 : 0.4);
  }
}

/** The key a pixel of `k` is softened towards when `a` and `b`, side by side, are both the next tone of its ramp and `p` and `q` opposite are not. */
function corner(k: PaletteKey, a: PaletteKey | null, b: PaletteKey | null, p: PaletteKey | null, q: PaletteKey | null): PaletteKey | null {
  return a && a === b && a !== k && p !== a && q !== a && (LIGHT[k] === a || DARK[k] === a) ? a : null;
}
