// SPDX-FileCopyrightText: 2026 Tim Teichmann
// SPDX-License-Identifier: AGPL-3.0-only
/**
 * Wide stretches of colour (sky, sea, grass, sand) and light round a lamp, in
 * tones between the palette's (palette.ts `tone`), always in clean steps.
 *
 * `toneMap` is for painting into a `Layer`: it works out every pixel. `glow`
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

/**
 * Fill a rectangle with `tones`, picked by `level(x, y)` (0 the first). Where
 * two meet the edge breaks into short dashes, `dash` levels ragged, never a
 * checkerboard. Runs of one tone are filled together.
 */
export function toneMap(g: Gfx, x0: number, y0: number, w: number, h: number, tones: readonly string[], level: (x: number, y: number) => number, dash = 0.7): void {
  const top = tones.length - 1;
  const at = (x: number, y: number) =>
    Math.max(0, Math.min(top, Math.floor(level(x, y) + ((hash2(x >> 2, y * 7 + 3) % 100) / 100 - 0.5) * dash)));
  for (let y = y0; y < y0 + h; y++) {
    let run = x0;
    let k = at(x0, y);
    for (let x = x0 + 1; x <= x0 + w; x++) {
      const n = x < x0 + w ? at(x, y) : -1;
      if (n === k) continue;
      g.fill(run, y, x - run, 1, tones[k]!);
      run = x;
      k = n;
    }
  }
}

/** Slow rolling patches, about -1 to 1: sun and shade over a field, currents in water. */
export function drifts(x: number, y: number, seed = 0): number {
  return Math.sin(x / 19 + y / 11 + seed) * 0.5 + Math.sin(x / 31 - y / 7 + seed * 2.3) * 0.3 + Math.sin(x / 8.3 + y / 17 + seed * 4.1) * 0.2;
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
