// SPDX-FileCopyrightText: 2026 Tim Teichmann
// SPDX-License-Identifier: AGPL-3.0-only
/**
 * Walls, floors and table tops of boards, and the light that falls on them.
 *
 * `boards` paints the wood itself: every board its own tone, rounded over at
 * its edges, grain flowing along it and round its knots. The room's light is
 * laid over that and the things on it together, with `lightMap` (backdrop.ts)
 * and one of the ranges here. All of it is for a `Layer`.
 */
import type { Gfx } from "../engine/gfx";
import { tone } from "../engine/palette";
import { hash2 } from "../engine/rng";
import type { Wash } from "./backdrop";

/** Seven tones of a wood, darkest first: gap, shade, grain, face, a lighter face, light grain, lit edge. */
export type Wood = readonly string[];

/** Old, smoke-darkened panelling. */
export const OAK: Wood = [tone("a", "0", 0.45), tone("a", "0", 0.1), tone("a", "b", 0.45), tone("a", "b", 0.8), tone("b", "c", 0.12), tone("b", "c", 0.35), tone("b", "c", 0.75)];
/** Tarred and weathered: boardwalks and mills by the water. */
export const TARRED: Wood = [tone("a", "0", 0.6), tone("a", "0", 0.25), tone("a", "0", 0.08), tone("a", "b", 0.35), tone("a", "b", 0.6), tone("a", "b", 0.95), tone("b", "c", 0.5)];
/** Honey-coloured bench and wall boards. */
export const PINE: Wood = [tone("b", "a", 0.75), tone("b", "a", 0.15), tone("b", "c", 0.35), tone("b", "c", 0.72), tone("c", "d", 0.05), tone("c", "d", 0.3), tone("c", "d", 0.8)];
/** Floorboards in a room's own shade, quiet enough to read words on. */
const DUSK: Wood = [tone("a", "0", 0.75), tone("a", "0", 0.45), tone("a", "0", 0.32), tone("a", "0", 0.2), tone("a", "0", 0.14), tone("a", "0", 0.06), tone("a", "b", 0.4)];
/** Scrubbed pale table tops. */
export const DEAL: Wood = [tone("c", "b", 0.4), tone("c", "d", 0.25), tone("d", "c", 0.42), tone("d", "c", 0.1), tone("d", "e", 0.22), tone("d", "e", 0.42), tone("e", "f", 0.25)];

export interface BoardsLook {
  wood: Wood;
  /** Across one board, px. */
  size: number;
  /** Boards standing upright, or lying across (the default). */
  upright?: boolean;
  /** The length boards are cut to, their ends staggered from board to board; 0 for boards that run right through. */
  cut?: number;
  seed?: number;
}

/** Fill a rectangle with boards, starting with a whole one at (x0, y0). */
export function boards(g: Gfx, x0: number, y0: number, w: number, h: number, look: BoardsLook): void {
  const { wood, size, upright = false, cut = 0, seed = 0 } = look;
  if (w <= 0 || h <= 0) return;
  // One surface under them all, which the text fit check can see.
  g.rect(x0, y0, w, h, "0");
  const across = upright ? w : h;
  const along = upright ? h : w;
  /** `thick` rows of tone `k` from row `c` on, along from `from` to `to`. */
  const put = (c: number, thick: number, from: number, to: number, k: number) => {
    const t = Math.min(thick, across - c);
    if (t <= 0 || to <= from) return;
    if (upright) g.fill(x0 + c, y0 + from, t, to - from, wood[k]!);
    else g.fill(x0 + from, y0 + c, to - from, t, wood[k]!);
  };
  // The gaps, then every board as whole strips, and only its grain dash by dash.
  put(0, across, 0, along, 0);
  for (let n = 0; n * size < across; n++) {
    const c = n * size;
    const off = cut ? (hash2(n, 301 + seed) >>> 5) % cut : 0;
    for (let piece = 0; !piece || (cut && piece * cut - off < along); piece++) {
      // Each length of board its own piece of wood, a pixel's gap at its cut end.
      const start = cut ? piece * cut - off : 0;
      const from = start > 0 ? start + 1 : 0;
      const to = cut ? Math.min(along, start + cut) : along;
      const own = hash2(n * 31 + piece, 407 + seed);
      const face = 3 + (own % 5 < 2 ? 1 : 0) - (own % 7 === 0 ? 1 : 0);
      put(c, 1, from, to, 6);
      put(c + 1, size - 3, from, to, face);
      put(c + size - 2, 1, from, to, 1);
      for (let at = 1; at < size - 2 && c + at < across; at++) {
        let run = from;
        let was = face;
        for (let l = from; l < to; l += 3) {
          const grain = grainAt(at, l - start, size, own);
          const k = grain < 0 ? face - 1 : grain > 0 ? (face === 4 ? 5 : 4) : face;
          if (k === was) continue;
          if (was !== face) put(c + at, 1, run, l, was);
          run = l;
          was = k;
        }
        if (was !== face) put(c + at, 1, run, to, was);
      }
    }
  }
  // Nails in pairs at the ends of each board.
  for (let n = 0; n * size < across; n++) {
    const hsh = hash2(n, 301 + seed);
    const off = cut ? (hsh >>> 5) % cut : 0;
    for (let e = cut ? cut - off : 0; e < along; e += cut || along) {
      for (const d of cut ? [-4, 4] : [6]) {
        for (const c of size >= 12 ? [3, size - 5] : [size >> 1]) {
          const l = e + d;
          const ac = n * size + c;
          if (l < 0 || l >= along || ac < 1 || ac >= across) continue;
          const x = x0 + (upright ? ac : l);
          const y = y0 + (upright ? l : ac);
          g.fill(x, y, 1, 1, wood[0]!);
          g.fill(x, y - 1, 1, 1, tone("t", "c", 0.35));
        }
      }
    }
  }
}

/** The grain `at` px across a board and `l` along it: -1 on a dark line, 1 on a pale one, else 0. Lines run long, drift slowly, and part round a knot. */
function grainAt(at: number, l: number, size: number, own: number): number {
  const ph = own % 61;
  let c = at + Math.sin(l / 23 + ph) * 1.1 + Math.sin(l / 9.1 + ph * 2) * 0.35;
  if (own % 3 === 0) {
    // A knot: an eye drawn out along the board, the lines bending round it.
    const kc = size * (0.35 + ((own >>> 7) % 30) / 100);
    const dl = (l - 16 - ((own >>> 11) % 70)) / 3.6;
    const dc = at - kc;
    const d = Math.hypot(dl, dc * 1.25);
    if (d < 1) return -1;
    if (d < 2) return 1;
    if (d < 3) return -1;
    c += Math.sign(dc) * 2.4 * Math.exp(-(dl * dl) / 6);
  }
  const line = Math.floor(c / 2.6);
  // Each line comes and goes along its length.
  const there = Math.sin(l / (11 + (hash2(line, own) % 9)) + line * 2.1 + ph);
  const frac = c / 2.6 - line;
  if (frac < 0.4 && there > 0.1) return -1;
  return frac >= 0.4 && frac < 0.8 && there > 0.55 ? 1 : 0;
}

/** Lamplight over a dark room, for `lightMap`: violet dusk in the corners, nothing at 4, then amber under the lamp (7). */
export const LAMPLIGHT: readonly Wash[] = [["0", 0.56], ["0", 0.42], ["0", 0.28], ["0", 0.13], ["0", 0], ["h", 0.12], ["h", 0.2], ["h", 0.3]];
/** Daylight in a room, for `lightMap`: cool shade, nothing at 3, then pale sun (6). */
export const DAYLIGHT: readonly Wash[] = [["0", 0.46], ["0", 0.32], ["0", 0.17], ["0", 0], ["g", 0.1], ["f", 0.18], ["f", 0.3]];

/**
 * Sun through a window onto a wall or table: 1 where a pane's light falls, 0
 * outside and under the glazing bars. The patch is `w` by `h` px from (x, y),
 * `cols` by `rows` panes, leaning `lean` px to the right for each px down.
 */
export function panes(px: number, py: number, x: number, y: number, w: number, h: number, cols = 2, rows = 3, lean = 0.4): number {
  const v = (py - y) / h;
  if (v < 0 || v >= 1) return 0;
  const u = (px - x - (py - y) * lean) / w;
  if (u < 0 || u >= 1) return 0;
  const bar = (t: number, n: number, len: number) => {
    const cell = len / n;
    const at = (t * len) % cell;
    return at < 1.5 || at > cell - 1.5;
  };
  return bar(u, cols, w) || bar(v, rows, h) ? 0 : 1;
}

/** Sun through leaves: 1 in a fleck of light, 0 in the shade between, for ground under trees. */
export function dapple(x: number, y: number, seed = 0): number {
  const n = Math.sin(x / 5.3 + seed) + Math.sin(y / 3.7 + x / 11 + seed * 1.7) + Math.sin((x + y * 1.6) / 8.9 + seed * 2.9);
  return n > 0.9 ? 1 : 0;
}

/** The dark floor along the foot of a screen from `y` down, where the status line and the buttons go: a lit front edge, then boards in the wall's shade. */
export function floorboards(g: Gfx, y: number, seed = 0): void {
  g.rectA(0, y - 3, g.w, 3, "0", 0.3);
  g.rect(0, y, g.w, g.h - y, "0");
  boards(g, 0, y + 2, g.w, g.h - y - 2, { wood: DUSK, size: 9, cut: 97, seed });
  g.rect(0, y + 1, g.w, 1, "c");
  g.rectA(0, y + 2, g.w, 3, "0", 0.3);
}
