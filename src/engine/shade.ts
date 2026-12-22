// SPDX-FileCopyrightText: 2026 Tim Teichmann
// SPDX-License-Identifier: AGPL-3.0-only
/**
 * Wide stretches of colour (sky, sea, grass, sand) and light round a lamp, in
 * tones between the palette's (palette.ts `tone`), always in clean steps.
 *
 * `toneMap` is for painting into a `Layer`: it works out every dash. `glow`
 * is for every frame: each size is painted once and copied with one drawImage.
 */
import { bake, type Baked } from "./bake";
import type { Gfx } from "./gfx";
import { PALETTE, tone, type PaletteKey } from "./palette";
import { hash2 } from "./rng";

/** `per` tones for each step along `stops`, from the first to the last. */
export function ramp(stops: readonly PaletteKey[], per = 4): string[] {
  const out: string[] = [];
  for (let i = 0; i + 1 < stops.length; i++) for (let k = 0; k < per; k++) out.push(tone(stops[i]!, stops[i + 1]!, k / per));
  out.push(PALETTE[stops[stops.length - 1]!]);
  return out;
}

/** The dashes a tone's edge breaks into, px long. */
const DASH = 4;

/**
 * Fill a rectangle with `tones`, picked by `level(x, y)` (0 the first). Where
 * two meet the edge breaks into short dashes, `dash` levels ragged, never a
 * checkerboard. Runs of one tone are filled together. The pattern goes by the
 * rectangle's own corner, so it is the same wherever a stamp of it is painted.
 */
export function toneMap(g: Gfx, x0: number, y0: number, w: number, h: number, tones: readonly string[], level: (x: number, y: number) => number, dash = 0.7): void {
  const top = tones.length - 1;
  for (let y = y0; y < y0 + h; y++) {
    let run = x0;
    let k = -1;
    // One look at the light for each dash: far cheaper than for each pixel, and the edges are dashes anyway.
    for (let x = x0; x < x0 + w; x += DASH) {
      const jitter = ((hash2((x - x0) / DASH, (y - y0) * 7 + 3) % 100) / 100 - 0.5) * dash;
      const n = Math.max(0, Math.min(top, Math.floor(level(x + 1, y) + jitter)));
      if (n === k) continue;
      if (k >= 0) g.fill(run, y, x - run, 1, tones[k]!);
      run = x;
      k = n;
    }
    if (k >= 0) g.fill(run, y, x0 + w - run, 1, tones[k]!);
  }
}

/** Slow rolling patches, about -1 to 1: sun and shade over a field, currents in water. */
export function drifts(x: number, y: number, seed = 0): number {
  return Math.sin(x / 19 + y / 11 + seed) * 0.5 + Math.sin(x / 31 - y / 7 + seed * 2.3) * 0.3 + Math.sin(x / 8.3 + y / 17 + seed * 4.1) * 0.2;
}

/** Grass from deep shade to full sun; TURF_MID is its plain colour. */
export const TURF = [tone("o", "n", 0.5), tone("o", "n", 0.3), tone("o", "n", 0.14), PALETTE.o, tone("o", "p", 0.14), tone("o", "p", 0.28), tone("o", "p", 0.45)];
export const TURF_MID = 3;

/** Grass rolling in patches of sun and shade round tone `mid` of TURF. */
export function turf(g: Gfx, x: number, y: number, w: number, h: number, mid = TURF_MID, seed = 0): void {
  toneMap(g, x, y, w, h, TURF, (px, py) => mid + 0.5 + 1.7 * drifts(px - x, (py - y) * 1.6, seed), 1);
}

/** Water from bright shallows down to the deep: five tones a step, for `water`. */
export const SEA = ramp(["5", "4", "3", "2", "1", "0"], 5);

/**
 * Still water: `depth(x, y)` picks the tone of SEA (5 for every step of 5, 4, 3, 2, 1, 0: colour "3" is 10),
 * streaked by its currents, with ripples on it, each a lit back over a dark
 * hollow. `ripples` is the pixels to each (fewer, further apart); 0 for none.
 */
export function water(g: Gfx, x: number, y: number, w: number, h: number, depth: (x: number, y: number) => number, ripples = 150, seed = 2): void {
  if (w <= 0 || h <= 0) return;
  toneMap(g, x, y, w, h, SEA, (px, py) => depth(px, py) + 0.45 * drifts(px - x, (py - y) * 2.5, seed), 0.9);
  if (!ripples) return;
  for (let n = 0; n < Math.round((w * h) / ripples); n++) {
    const len = 2 + (hash2(n, 63 + seed) % 4);
    if (w <= len + 1 || h < 3) return;
    const rx = x + (hash2(n, 62 + seed) % (w - len - 1));
    const ry = y + (hash2(n, 61 + seed) % (h - 2));
    const at = Math.floor(depth(rx, ry));
    g.fill(rx, ry, len, 1, SEA[Math.max(0, Math.min(SEA.length - 1, at - 2))]!);
    g.fill(rx + 1, ry + 1, len, 1, SEA[Math.max(0, Math.min(SEA.length - 1, at + 2))]!);
  }
}

/** How far along from the lit corner to the shaded one each step of a `face` ends, and its share of `lit` (or of `dark`, below 0). */
const FACE: readonly [number, number][] = [[0.35, 1], [0.7, 0.5], [1.3, 0], [1.65, -0.5], [2.01, -1]];

/**
 * A flat surface with the light falling across it from the top left: `base`,
 * turning towards `lit` in that corner and `dark` in the far one, `amount`
 * of the way. Swap the two for the bottom of something sunk.
 */
export function face(g: Gfx, x: number, y: number, w: number, h: number, base: PaletteKey, lit: PaletteKey, dark: PaletteKey, amount = 0.35): void {
  const tones = FACE.map(([, a]) => tone(base, a < 0 ? dark : lit, Math.abs(a) * amount));
  for (let r = 0; r < h; r++) {
    let from = 0;
    FACE.forEach(([end], k) => {
      const to = Math.max(from, Math.min(w, Math.round((end - (r + 0.5) / h) * w)));
      if (to > from) g.fill(x + from, y + r, to - from, 1, tones[k]!);
      from = to;
    });
  }
}

/**
 * A square of a board to put things in, `S` px: a shallow hollow in `fill`,
 * shaded under its top and left lip, the light pooling low on the right.
 */
export function hollow(g: Gfx, x: number, y: number, S: number, fill: PaletteKey, dark: PaletteKey, lit: PaletteKey): void {
  g.rect(x, y, S, S, fill);
  g.fill(x + 1, y + 1, S - 2, 2, tone(fill, dark, 0.4));
  g.fill(x + 1, y + 3, 2, S - 4, tone(fill, dark, 0.4));
  g.fill(x + 3, y + 3, S - 4, 1, tone(fill, dark, 0.18));
  g.fill(x + 3, y + 4, 1, S - 5, tone(fill, dark, 0.18));
  const pool = S >> 1;
  for (let k = 0; k < pool - 1; k++) g.fill(x + S - 2 - k, y + S - pool + k, k + 1, 1, tone(fill, lit, 0.2));
  g.rect(x, y, S, 1, dark);
  g.rect(x, y, 1, S, dark);
  g.rect(x + 1, y + S - 1, S - 1, 1, lit);
  g.rect(x + S - 1, y + 1, 1, S - 1, lit);
}

const glows = new Map<string, Baked>();
/** The steps of a glow from its rim to its heart: how far out each reaches, and what it adds. */
const RINGS: readonly [number, number][] = [[1, 0.1], [0.8, 0.12], [0.6, 0.16], [0.42, 0.22], [0.24, 0.3]];

/** Light round a lamp or a lit window: an ellipse `rx` x `ry` of `c` centred on (x, y), brightest in the middle, at `alpha`. */
export function glow(g: Gfx, x: number, y: number, rx: number, ry: number, c: PaletteKey, alpha: number): void {
  if (alpha <= 0) return;
  rx = Math.max(2, Math.round(rx));
  ry = Math.max(2, Math.round(ry));
  const key = `${rx},${ry},${c}`;
  let img = glows.get(key);
  if (!img) {
    if (glows.size >= 128) glows.clear();
    img = bake(rx * 2, ry * 2, (ctx) => {
      ctx.fillStyle = PALETTE[c];
      for (const [out, a] of RINGS) {
        ctx.globalAlpha = a;
        const r = Math.max(1, Math.round(ry * out));
        for (let j = -r; j < r; j++) {
          const half = Math.round(rx * out * Math.sqrt(1 - ((j + 0.5) / r) ** 2));
          if (half > 0) ctx.fillRect(rx - half, ry + j, half * 2, 1);
        }
      }
    });
    glows.set(key, img);
  }
  const ctx = g.ctx;
  ctx.globalAlpha = Math.min(1, alpha);
  ctx.drawImage(img, Math.round(x) - rx, Math.round(y) - ry);
  ctx.globalAlpha = 1;
}
