// SPDX-FileCopyrightText: 2026 Tim Teichmann
// SPDX-License-Identifier: AGPL-3.0-only
/**
 * Light and shade for the trade screens, so each room is lit the way the
 * town is: light from the top left, shade gathered under the ceiling and
 * along the floor, a warm pool round a lamp, and soft shadows falling down
 * and to the right.
 *
 * Everything here is drawn in clean stepped bands of ink or lamplight at low
 * alpha (no dithering), and is deterministic, so it can be painted into a
 * `Layer` with the rest of the backdrop.
 */
import type { Gfx } from "../engine/gfx";
import type { PaletteKey } from "../engine/palette";
import { hash2 } from "../engine/rng";

/** Alphas of the bands of shade under a ceiling or awning, darkest first. */
const CEILING = [0.3, 0.2, 0.12, 0.06];
/** Alphas of the bands of shade gathering towards a floor, darkest first. */
const FLOOR = [0.26, 0.16, 0.08];
/** The town's edge vignette (see Scenery.drawVignette), darkest at the edge. */
const EDGE = [0.07, 0.05, 0.03];

/**
 * Shade gathered under a ceiling: bands of `band` px from `y` downwards,
 * each lighter than the last.
 */
export function ceilingShade(g: Gfx, y: number, band = 6, x = 0, w = g.w, alphas: readonly number[] = CEILING): void {
  bands(alphas, band, (at, h, a) => g.rectA(x, y + at, w, h, "0", a));
}

/** Shade gathering towards a floor at `y`: bands of `band` px upwards from it. */
export function floorShade(g: Gfx, y: number, band = 6, x = 0, w = g.w, alphas: readonly number[] = FLOOR): void {
  bands(alphas, band, (at, h, a) => g.rectA(x, y - at - h, w, h, "0", a));
}

/** Two steps for each alpha in `alphas`, `band` px together, easing into the next (and the last into nothing). */
function bands(alphas: readonly number[], band: number, fill: (at: number, h: number, a: number) => void): void {
  const half = Math.max(1, band >> 1);
  alphas.forEach((a, i) => {
    fill(i * band, half, a);
    if (band > half) fill(i * band + half, band - half, (a + (alphas[i + 1] ?? 0)) / 2);
  });
}

/** The town's soft vignette down both sides, from `y` to `y + h`. */
export function edgeShade(g: Gfx, y = 0, h = g.h): void {
  EDGE.forEach((a, i) => {
    g.rectA(i * 2, y, 2, h, "1", a);
    g.rectA(g.w - 2 - i * 2, y, 2, h, "1", a);
  });
}

/**
 * A pool of light round a lamp or hearth: rings stepping inwards, each
 * adding a little more `c`, so the centre is warmest. `r` is the outer
 * radius; the pool is squashed to `squash` of its width.
 */
export function lightPool(g: Gfx, cx: number, cy: number, r: number, c: PaletteKey = "g", alpha = 0.06, squash = 0.8): void {
  for (let k = 0; k < 6; k++) {
    const rr = r * (1.15 - k * 0.17);
    g.ellipse(cx, cy, rr, rr * squash, c, alpha * (0.45 + k * 0.05));
  }
}

/**
 * Daylight through a window, falling down and to the right: a slanted band
 * `w` px wide from (x, y), `len` px long, `run` px right per px down, fading
 * in steps towards its far end.
 */
export function sunbeam(g: Gfx, x: number, y: number, w: number, len: number, run = 0.5, c: PaletteKey = "f", alpha = 0.1): void {
  const steps = 6;
  for (let t = 0; t < len; t++) {
    const a = alpha * (1 - Math.floor((t / len) * steps) / steps);
    const left = Math.round(x + t * run);
    g.rectA(left, y + t, w, 1, c, a);
    // Soft at its sides, brightest along its heart.
    g.rectA(left - 2, y + t, w + 4, 1, c, a * 0.4);
    if (w >= 8) g.rectA(left + (w >> 2), y + t, w - 2 * (w >> 2), 1, c, a * 0.4);
  }
}

/**
 * The shadow a board, tray or frame casts on the wall behind it: a strip
 * `d` px down and right of the rectangle, darkest close in, with a softer
 * pixel round its outer edge.
 */
export function boardShadow(g: Gfx, x: number, y: number, w: number, h: number, d = 3, alpha = 0.3): void {
  // The core: everything the board hides, moved down and right.
  g.rectA(x + w, y + d, d, h, "0", alpha);
  g.rectA(x + d, y + h, w - d, d, "0", alpha);
  // A softer rim one pixel further out.
  g.rectA(x + w + d, y + d + 1, 1, h - 1, "0", alpha / 2);
  g.rectA(x + d + 1, y + h + d, w, 1, "0", alpha / 2);
  g.rectA(x + w + d + 1, y + d + 3, 1, h - 2, "0", alpha / 4);
  g.rectA(x + d + 3, y + h + d + 1, w - 1, 1, "0", alpha / 4);
  // Darkest right against the board, where no light gets in.
  g.rectA(x + w, y + 1, 1, h - 1, "0", alpha * 0.6);
  g.rectA(x + 1, y + h, w, 1, "0", alpha * 0.6);
}

/** A contact shadow where something stands on a floor: a squat ellipse shifted right. */
export function footShadow(g: Gfx, cx: number, y: number, rx: number, alpha = 0.25): void {
  g.ellipse(cx + 2, y, rx + 1, Math.max(1, rx / 4), "0", alpha * 0.6);
  g.ellipse(cx, y, rx - 1, Math.max(1, rx / 7), "0", alpha * 0.7);
}

/** One step of the light over a room: a wash of colour at an alpha (0 leaves it as painted). */
export type Wash = readonly [PaletteKey, number];

/**
 * Light and shade laid over a painted room, the way the town's ground is
 * shaded: `level(x, y)` gives a light level (0 darkest, rising), which picks
 * one of `washes`, typically ink over the dark steps, nothing in the middle
 * and a pale or warm wash where the light is strongest. Lay it over the
 * walls, beams and props together, so they all fall into shade as one.
 * The edges between steps break into short horizontal dashes (`dash` sets
 * how ragged), never dithered. On blocks, stones or bricks, pass `dash` 0
 * and have `level` answer per block, so the steps follow the joints.
 * Each step meets the next through one halfway between them.
 * Runs are merged, so a whole wall costs a few hundred rects. Paint it into
 * a Layer, over an opaque base: translucent pixels left bare in a Layer
 * round differently from drawing them straight (tools/layers.test.ts).
 */
export function lightMap(
  g: Gfx, x0: number, y0: number, w: number, h: number,
  washes: readonly Wash[], level: (x: number, y: number) => number, dash = 0.3,
): void {
  // Every wash, and between each two the one halfway.
  const steps: Wash[] = [];
  washes.forEach(([c, a], i) => {
    steps.push([c, a]);
    const next = washes[i + 1];
    if (next) steps.push([next[1] > a ? next[0] : c, c === next[0] || !a || !next[1] ? (a + next[1]) / 2 : Math.min(a, next[1]) / 2]);
  });
  const top = steps.length - 1;
  const right = x0 + w;
  for (let y = y0; y < y0 + h; y++) {
    let run = x0;
    let k = -1;
    const step = (x: number, n: number) => {
      if (n === k) return;
      if (k >= 0) {
        const [c, a] = steps[k]!;
        if (a) g.rectA(run, y, x - run, 1, c, a);
      }
      run = x;
      k = n;
    };
    for (let x = x0; x < right; ) {
      const end = Math.min(right, ((x >> 2) + 1) << 2);
      // A jitter that holds for 4 px along a row, so edges break into dashes.
      const jitter = dash ? ((hash2(x >> 2, y * 7 + 3) % 100) / 100 - 0.5) * dash : 0;
      const at = (px: number) => Math.max(0, Math.min(top, Math.floor((level(px, y) + jitter) * 2)));
      // Mostly both ends of a dash are lit alike, and so is all between them.
      const first = at(x);
      const last = at(end - 1);
      step(x, first);
      if (first !== last) for (let px = x + 1; px < end - 1; px++) step(px, at(px));
      step(end - 1, last);
      x = end;
    }
    step(right, -1);
  }
}

/** Light falling off from a point: 1 at it, 0 at `r` and beyond, as a smooth curve. */
export function falloff(x: number, y: number, lx: number, ly: number, r: number, squash = 1): number {
  const dx = x - lx;
  const dy = (y - ly) / squash;
  // Out of reach along either axis is out of reach (the distance is never shorter than either):
  // the same 0, without the square root. Lighting a screen asks this for every pixel and light.
  if (r > 0 && (dx >= r || -dx >= r || dy >= r || -dy >= r)) return 0;
  const d = Math.hypot(dx, dy) / r;
  return d >= 1 ? 0 : 1 - d * d;
}

/**
 * The block of a running-bond wall that (x, y) falls in, as its centre and a
 * hash: courses `bh` high from `y0`, blocks `bw` wide, every other course
 * shifted by `shift`. For lighting a wall block by block.
 */
export function blockAt(x: number, y: number, y0: number, bw: number, bh: number, shift: number): { x: number; y: number; hash: number } {
  const row = Math.floor((y - y0) / bh);
  const off = row % 2 ? 0 : shift;
  const col = Math.floor((x + off) / bw);
  return { x: col * bw - off + bw / 2, y: y0 + row * bh + bh / 2, hash: hash2(col + 1000, row + 1000) };
}
