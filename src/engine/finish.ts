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
  const at = (x: number, y: number): PaletteKey | null => (x < 0 || y < 0 || x >= w || y >= h ? null : px[y * w + x]!);
  /** Ink with nothing on one of its sides: the line round the sprite. */
  const isLine = (x: number, y: number): boolean => at(x, y) === "0" && (!at(x - 1, y) || !at(x + 1, y) || !at(x, y - 1) || !at(x, y + 1));
  // Little icons have no room to turn from light to shade.
  const small = Math.max(w, h) < 10;
  const out: (string | null)[] = new Array<string | null>(w * h).fill(null);
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const k = at(x, y);
      if (!k) continue;
      let c: Rgb = rgbOf(look(k));
      if (k === "0") {
        if (isLine(x, y)) c = outline(x, y);
        out[y * w + x] = hexOf(c);
        continue;
      }
      const up = at(x, y - 1);
      const down = at(x, y + 1);
      const left = at(x - 1, y);
      const right = at(x + 1, y);
      // Half a tone where two tones of a ramp meet at a corner.
      for (const [a, b, p, q] of [[left, up, right, down], [up, right, down, left], [right, down, left, up], [down, left, up, right]] as const) {
        if (a && a === b && a !== k && p !== a && q !== a && (LIGHT[k] === a || DARK[k] === a)) {
          c = mixRgb(c, rgbOf(look(a)), 0.4);
          break;
        }
      }
      const edge = (n: PaletteKey | null, nx: number, ny: number) => n === null || isLine(nx, ny);
      const lit = (edge(up, x, y - 1) ? 1 : 0) + (edge(left, x - 1, y) ? 1 : 0);
      const shaded = (edge(down, x, y + 1) ? 1 : 0) + (edge(right, x + 1, y) ? 1 : 0);
      if (lit > shaded) c = mixRgb(c, SUN, small ? 0.1 : 0.08 + 0.09 * lit);
      else if (shaded > lit) c = mixRgb(c, COOL, small ? 0.08 : 0.06 + 0.08 * shaded);
      // Contact shade under a line drawn across the inside: eaves, lids, hoops.
      if (up === "0" && !isLine(x, y - 1)) c = mixRgb(c, COOL, 0.16);
      if (!small) {
        // From the light into the shade in five clean steps, so nothing shimmers as it moves.
        const step = Math.min(4, Math.floor((((x + 0.5) / w) * 0.4 + ((y + 0.5) / h) * 0.6) * 5));
        if (step < 2) c = mixRgb(c, SUN, step === 0 ? 0.09 : 0.04);
        else if (step > 2) c = mixRgb(c, COOL, step === 3 ? 0.05 : 0.11);
      }
      out[y * w + x] = hexOf(c);
    }
  }
  return out;

  /** The line's own colour: a deep tone of what it borders, nearest to ink on the shaded side. */
  function outline(x: number, y: number): Rgb {
    let r = 0;
    let g = 0;
    let b = 0;
    let n = 0;
    for (let j = -1; j <= 1; j++) {
      for (let i = -1; i <= 1; i++) {
        const k = at(x + i, y + j);
        if (!k || k === "0") continue;
        const c = rgbOf(look(k));
        r += c[0];
        g += c[1];
        b += c[2];
        n++;
      }
    }
    if (!n) return INK;
    const near = mixRgb([(r / n) * 0.55, (g / n) * 0.55, (b / n) * 0.55], COOL, 0.25);
    const lit = !at(x, y - 1) || !at(x - 1, y);
    const shaded = !at(x, y + 1) || !at(x + 1, y);
    return mixRgb(INK, near, lit && !shaded ? 0.8 : lit ? 0.6 : 0.4);
  }
}
