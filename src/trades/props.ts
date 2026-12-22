// SPDX-FileCopyrightText: 2026 Tim Teichmann
// SPDX-License-Identifier: AGPL-3.0-only
/**
 * Props and materials shared by the trade backdrops: beams, limewash,
 * bare brick, and the clutter of a working room. All seeded with `hash2`,
 * lit from the top left, and casting their shadows down and to the right.
 */
import type { Gfx } from "../engine/gfx";
import { PALETTE, tone, type PaletteKey } from "../engine/palette";
import { hash2 } from "../engine/rng";
import { drifts, toneMap } from "../engine/shade";
import { footShadow } from "./backdrop";
import { boards, OAK } from "./boards";

/** Limewash from greyed to fresh. */
const PLASTER = [tone("s", "r", 0.55), tone("s", "r", 0.32), tone("s", "r", 0.14), PALETTE.s, tone("s", "f", 0.25), tone("s", "f", 0.45)];

/**
 * Old limewash from `top` to `foot`: fresher patches, damp, smudges,
 * hairline cracks, and the wall showing through where it has flaked off
 * (brick unless `bare` paints something else). Paint it over a base of "s".
 */
export function limewash(g: Gfx, top: number, foot: number, seed = 0, bare = brickPatch): void {
  const w = g.w;
  // Trowelled on by hand: broad soft patches, warmer and greyer.
  toneMap(g, 0, top, w, foot - top, PLASTER, (x, y) => 2.5 + 2 * drifts(x * 0.8, y, seed + 1), 1);
  for (let k = 0; k < 30; k++) {
    const hsh = hash2(k + seed, 77);
    const x = hsh % w;
    const y = top + ((hsh >>> 8) % Math.max(1, foot - top));
    const pw = 8 + ((hsh >>> 4) % 16);
    g.rectA(x, y, pw, 3, "f", 0.3);
    g.rectA(x + 2, y - 1, pw - 4, 1, "f", 0.3);
    g.rectA(x + 2, y + 3, pw - 4, 1, "f", 0.3);
  }
  for (let k = 0; k < 18; k++) {
    // Damp: a darker stain creeping up from the floor or down from a beam.
    const hsh = hash2(k + seed, 88);
    const x = hsh % w;
    const y = top + ((hsh >>> 8) % Math.max(1, foot - top));
    g.rectA(x, y, 3 + ((hsh >>> 4) % 8), 2, "r", 0.6);
  }
  for (let k = 0; k < 70; k++) {
    const hsh = hash2(k + seed, 21);
    const x = hsh % w;
    const y = top + ((hsh >>> 8) % Math.max(1, foot - top));
    g.rect(x, y, 2 + (hsh >>> 4) % 6, 1, (hsh >>> 3) % 3 ? "r" : "f");
  }
  for (let k = 0; k < 10; k++) {
    // A hairline crack wandering down the plaster.
    const hsh = hash2(k + seed, 5);
    let x = hsh % w;
    let y = top + ((hsh >>> 8) % Math.max(1, foot - top));
    for (let s = 0; s < 6 + (hsh >>> 16) % 10; s++) {
      g.pixel(x, y, "r");
      const turn = hash2(k * 31 + s, 6) % 3;
      x += turn === 0 ? -1 : turn === 1 ? 1 : 0;
      y += 1;
    }
  }
  for (let k = 0; k < 5; k++) {
    const hsh = hash2(k + seed, 41);
    const pw = 14 + (hsh % 12);
    const ph = 9 + ((hsh >>> 4) % 7);
    const px = 4 + ((hsh >>> 8) % Math.max(1, w - pw - 8));
    const py = top + 10 + ((hsh >>> 16) % Math.max(1, foot - top - ph - 20));
    bare(g, px, py, pw, ph);
  }
}

/** A beam: lit along the top and left, dark along the bottom and right, with long grain and the odd knot. */
export function timber(g: Gfx, x: number, y: number, bw: number, bh: number, seed: number, upright: boolean): void {
  if (Math.min(bw, bh) >= 5) {
    boards(g, x, y, bw, bh, { wood: OAK, size: upright ? bw : bh, upright, seed: seed * 13 });
    if (upright) g.rect(x, y, bw, 1, "c");
    else g.rect(x, y, 1, bh, "c");
    return;
  }
  g.rect(x, y, bw, bh, "b");
  const len = upright ? bh : bw;
  const across = upright ? bw : bh;
  for (let k = 0; k * 19 < len; k++) {
    const hsh = hash2(seed, k);
    const at = k * 19 + (hsh % 7);
    const off = 1 + ((hsh >>> 4) % Math.max(1, across - 2));
    const run = Math.min(6 + ((hsh >>> 8) % 9), len - at);
    if (run <= 0) continue;
    const c: PaletteKey = hsh % 3 ? "a" : "c";
    if (upright) g.rect(x + off, y + at, 1, run, c);
    else g.rect(x + at, y + off, run, 1, c);
    if (hsh % 6 === 0 && at + run + 5 < len) {
      // A knot, drawn long along the grain.
      if (upright) g.rect(x + Math.min(off, across - 3), y + at + run + 2, 2, 3, "a");
      else g.rect(x + at + run + 2, y + Math.min(off, across - 3), 3, 2, "a");
    }
  }
  g.rect(x, y, bw, 1, "c");
  g.rect(x, y, 1, bh, "c");
  g.rect(x, y + bh - 1, bw, 1, "a");
  g.rect(x + bw - 1, y, 1, bh, "a");
}

/** A patch of bare brick where the limewash has flaked off: ragged edge, a lit lip along the bottom. */
export function brickPatch(g: Gfx, x: number, y: number, pw: number, ph: number): void {
  for (let r = 0; r < ph; r++) {
    // Ragged ends: each row a little shorter or longer.
    const cut = hash2(x + r, y) % 4;
    const edge = r === 0 || r === ph - 1;
    const x0 = x + (edge ? 2 + cut : cut % 2);
    const x1 = x + pw - (edge ? 2 + (cut >> 1) : (cut >> 1) % 2);
    const course = Math.floor(r / 3);
    const mortar = r % 3 === 2;
    for (let px = x0; px < x1; px++) {
      const joint = (px - x + (course % 2) * 3) % 6 === 5;
      const lit = r % 3 === 0 && !joint;
      g.pixel(px, y + r, mortar || joint ? "8" : hash2(px >> 3, course) % 4 === 0 ? "j" : lit ? "h" : "i");
    }
  }
  // The broken plaster edge: shade under its top lip, a lit lip along the bottom.
  g.rectA(x + 2, y, pw - 4, 2, "0", 0.3);
  g.rect(x + 2, y + ph, pw - 4, 1, "f");
}

/** A bunch of herbs hung head down from a nail. */
export function herbs(g: Gfx, x: number, y: number): void {
  g.rect(x, y, 1, 3, "c");
  g.rect(x - 1, y + 3, 3, 2, "e");
  for (const [dx, len, c] of [[-3, 9, "o"], [-1, 11, "n"], [1, 10, "o"], [3, 8, "p"]] as const) {
    g.rectA(x + dx + 1, y + 6, 1, len, "0", 0.25);
    g.rect(x + dx, y + 5, 1, len, c);
    g.pixel(x + dx, y + 5 + len, "l");
  }
}

/** A cobweb tucked into a corner whose right edge is `x`. */
export function cobweb(g: Gfx, x: number, y: number): void {
  for (let k = 0; k < 6; k++) {
    g.rectA(x - k, y + k * 2, 1, 1, "6", 0.5);
    g.rectA(x - k * 2, y + k, 1, 1, "6", 0.5);
  }
  g.rectA(x - 5, y + 3, 3, 1, "6", 0.4);
  g.rectA(x - 3, y + 5, 1, 2, "6", 0.4);
}

/** A wooden bucket with two iron hoops and a rope handle. */
export function bucket(g: Gfx, x: number, base: number): void {
  footShadow(g, x + 5, base, 7, 0.35);
  g.rect(x, base - 9, 10, 9, "0");
  g.rect(x + 1, base - 8, 8, 8, "c");
  g.rect(x + 1, base - 8, 2, 8, "d");
  g.rect(x + 7, base - 8, 2, 8, "b");
  g.rect(x + 1, base - 7, 8, 1, "t");
  g.rect(x + 1, base - 3, 8, 1, "t");
  g.pixel(x + 2, base - 7, "v");
  g.rect(x + 1, base - 9, 8, 1, "a");
  for (let k = 0; k < 7; k++) g.pixel(x + 1 + k, base - 12 + Math.abs(k - 3) / 2, "e");
}

/** A broom leaning on the wall, its head on the floor at `base`. */
export function broom(g: Gfx, x: number, base: number): void {
  g.ellipse(x + 3, base, 6, 1, "0", 0.35);
  for (let t = 0; t < 40; t++) {
    const px = x - 2 + Math.round(t * 0.15);
    g.pixel(px + 2, base - 9 - t, "0");
    g.pixel(px + 1, base - 9 - t, "d");
    g.rectA(px + 3, base - 9 - t, 2, 1, "0", 0.2);
  }
  g.rect(x - 3, base - 10, 7, 2, "0");
  g.rect(x - 4, base - 8, 9, 8, "0");
  g.rect(x - 3, base - 8, 7, 7, "e");
  g.rect(x - 3, base - 8, 7, 1, "h");
  for (let k = 0; k < 7; k += 2) g.rect(x - 3 + k, base - 6, 1, 5, "d");
}

/** A patch of rubble stone where the limewash has flaked off: rounded stones lit on top, dark joints. */
export function stonePatch(g: Gfx, x: number, y: number, pw: number, ph: number): void {
  g.rect(x + 1, y, pw - 2, ph, "9");
  g.rect(x, y + 1, pw, ph - 2, "9");
  for (let sy = y + 1, row = 0; sy < y + ph - 2; sy += 4, row++) {
    for (let sx = x + 1 + (row % 2) * 2, k = 0; sx < x + pw - 3; k++) {
      const sw = 4 + (hash2(sx, sy) % 3);
      const ew = Math.min(sw, x + pw - 1 - sx);
      g.rect(sx, sy, ew - 1, 3, hash2(sx, sy + 1) % 4 ? "8" : "r");
      g.rect(sx, sy, ew - 1, 1, "7");
      sx += sw;
    }
  }
  g.rectA(x + 1, y, pw - 2, 1, "0", 0.3);
  g.rect(x + 2, y + ph, pw - 4, 1, "f");
}

/** A coil of rope lying on the paving. */
export function ropeCoil(g: Gfx, x: number, base: number): void {
  footShadow(g, x + 6, base, 8, 0.3);
  g.ellipse(x + 6, base - 3, 7, 4, "0");
  g.ellipse(x + 6, base - 3, 6, 3, "d");
  g.ellipse(x + 6, base - 3, 4, 2, "c");
  g.ellipse(x + 6, base - 3, 2, 1, "0");
  for (let k = 0; k < 10; k += 2) g.pixel(x + 1 + k, base - 5 + (k % 4 ? 0 : 1), "e");
  // The loose end trailing off.
  for (let k = 0; k < 6; k++) g.pixel(x + 13 + k, base - 1 + (k > 3 ? 1 : 0), "d");
}

/** Two lobster pots stacked: half-barrel frames of withies over a slatted base. */
export function lobsterPots(g: Gfx, x: number, base: number): void {
  footShadow(g, x + 8, base, 10, 0.3);
  const pot = (px: number, py: number) => {
    g.rect(px, py - 2, 16, 2, "0");
    g.rect(px + 1, py - 2, 14, 1, "c");
    for (let t = 0; t < 16; t++) {
      const hh = Math.round(6 * Math.sin((t / 15) * Math.PI) ** 0.5);
      g.pixel(px + t, py - 2 - hh, "0");
      if (t % 4 === 1) g.rect(px + t, py - 2 - hh, 1, hh, "b");
    }
    g.rect(px + 2, py - 6, 12, 1, "6");
    g.pixel(px + 3, py - 7, "c");
  };
  pot(x, base);
  pot(x + 2, base - 8);
}

/** A flat basket of silver fish. */
export function fishBasket(g: Gfx, x: number, base: number): void {
  footShadow(g, x + 8, base, 10, 0.3);
  g.rect(x, base - 6, 17, 6, "0");
  g.rect(x + 1, base - 5, 15, 4, "c");
  for (let k = 0; k < 15; k += 2) g.pixel(x + 1 + k, base - 3, "d");
  for (const [fx, fy, flip] of [[2, -8, false], [7, -9, true], [10, -7, false]] as const) {
    g.rect(x + fx, base + fy, 6, 2, "0");
    g.rect(x + fx + 1, base + fy, 4, 1, "v");
    g.pixel(x + fx + (flip ? 5 : 0), base + fy - 1, "0");
    g.pixel(x + fx + (flip ? 1 : 4), base + fy, "0");
  }
}

/** A net hung to dry over a pole rack. */
export function netRack(g: Gfx, x: number, base: number): void {
  g.ellipse(x + 17, base, 18, 2, "0", 0.3);
  for (const px of [x, x + 32]) {
    g.rect(px, base - 22, 2, 22, "0");
    g.pixel(px, base - 21, "d");
  }
  g.rect(x, base - 22, 34, 2, "0");
  g.rect(x + 1, base - 22, 32, 1, "d");
  // The net sagging between the poles, in a loose diamond mesh with floats.
  for (let t = 0; t < 30; t++) {
    const sag = Math.round(Math.sin((t / 29) * Math.PI) * 4);
    for (let yy = base - 20; yy < base - 6 + sag; yy++) {
      if ((t + yy) % 4 === 0 || (t - yy + 100) % 4 === 0) g.pixel(x + 2 + t, yy, "3");
    }
    if (t % 7 === 3) g.rect(x + 2 + t, base - 7 + sag, 2, 2, "h");
  }
}

/** The leaf greens of `leafBall`: rim, shade, base, lit, highlight. */
const LEAVES: readonly PaletteKey[] = ["n", "n", "o", "p", "q"];

/**
 * A round mass of leaves, `rx` by `ry` round (cx, cy), shaded the way the
 * town's tree crowns are (buildingArt.ts): a dark rim, lit upper left,
 * shade lower right, broken into leafy clumps by `seed` so it never reads
 * as a smooth ball. `tones` swaps the greens for another ramp, darkest first.
 */
export function leafBall(g: Gfx, cx: number, cy: number, rx: number, ry: number, seed: number, tones: readonly PaletteKey[] = LEAVES): void {
  for (let y = -ry; y <= ry; y++) {
    let run = -rx - 1;
    let k: PaletteKey | null = null;
    for (let x = -rx; x <= rx + 1; x++) {
      const d = (x / (rx + 0.5)) ** 2 + (y / (ry + 0.5)) ** 2;
      let n: PaletteKey | null = null;
      if (x <= rx && d <= 1) {
        // Light falls on the upper left; clumps of 2x2 leaves wobble it a little.
        const clump = ((hash2((x + 64) >> 1, ((y + 64) >> 1) + seed * 97) % 100) / 100 - 0.5) * 0.5;
        const lit = (-x / rx - y / ry) / 1.6 + clump;
        const rimmed = d > 1 - 2.2 / Math.max(rx, ry);
        n = rimmed ? tones[0]! : lit > 0.8 ? tones[4]! : lit > 0.28 ? tones[3]! : lit < -0.4 ? tones[1]! : tones[2]!;
      }
      if (n === k) continue;
      if (k) g.rect(cx + run, cy + y, x - run, 1, k);
      run = x;
      k = n;
    }
  }
}
