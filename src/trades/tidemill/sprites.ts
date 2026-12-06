// SPDX-FileCopyrightText: 2026 Tim Teichmann
// SPDX-License-Identifier: AGPL-3.0-only
/**
 * Tide Mill art. The floor, the pond and the frame round them are drawn in
 * code (see scene.ts); the flumes, dry and wet, the water wheels, the rocks
 * and the sign are sprites. Style (see docs/art-style.md): ink ("0")
 * outline, light from the top left, three tones per material.
 */
import type { PaletteKey } from "../../engine/palette";
import { defineSpriteFromGrid, defineSpritesLater } from "../../engine/sprites";

/** Square sizes the mill can be drawn at; every piece comes in each. Biggest that fits wins. */
export const CELLS = [24, 20, 16] as const;
export type CellSize = (typeof CELLS)[number];

/** Frames of a turning wheel. */
export const WHEEL_FRAMES = 4;

type K = PaletteKey | null;
type Set = (x: number, y: number, k: K) => void;

function grid(w: number, h: number, paint: (set: Set) => void): K[] {
  const px: K[] = new Array<K>(w * h).fill(null);
  paint((x, y, k) => {
    if (x >= 0 && y >= 0 && x < w && y < h) px[y * w + x] = k;
  });
  return px;
}

/** Width of a flume trough, outside to outside, and where it starts across the square. */
export function trough(S: number): { tw: number; c0: number } {
  const tw = S / 2;
  return { tw, c0: (S - tw) / 2 };
}

/** Wheel radius at square size S. */
export function wheelRadius(S: number): number {
  return trough(S).tw / 2 + 2;
}

/**
 * A flume, S px square, open on the sides in `mask` (up 1, right 2, down 4,
 * left 8): a wooden trough from the middle out to each open side, its walls
 * lit along the top and left, the channel dark when dry and blue when wet.
 * Open ends run to the square's edge without a rim, so neighbours join up.
 */
function flume(S: number, mask: number, wet: boolean): K[] {
  const { tw, c0 } = trough(S);
  const c1 = c0 + tw;
  const across = (v: number) => v >= c0 && v < c1;
  const inside = (x: number, y: number): boolean => {
    if (across(x) && across(y)) return true;
    if (across(x) && y < c0) return (mask & 1) !== 0;
    if (across(y) && x >= c1) return (mask & 2) !== 0;
    if (across(x) && y >= c1) return (mask & 4) !== 0;
    if (across(y) && x < c0) return (mask & 8) !== 0;
    return false;
  };
  const rim = (x: number, y: number) => inside(x, y) && (!inside(x - 1, y) || !inside(x + 1, y) || !inside(x, y - 1) || !inside(x, y + 1));
  return grid(S, S, (set) => {
    for (let y = 0; y < S; y++) {
      for (let x = 0; x < S; x++) {
        if (!inside(x, y)) continue;
        if (rim(x, y)) {
          set(x, y, "0");
          continue;
        }
        const up = rim(x, y - 1);
        const left = rim(x - 1, y);
        const down = rim(x, y + 1);
        const right = rim(x + 1, y);
        if (up || left || down || right) {
          // The trough's walls: the top edge of a plank, lit from the top left.
          set(x, y, up || left ? "e" : "d");
          continue;
        }
        // The channel, in the shade of the walls along its top and left.
        const shade = rim(x, y - 2) || rim(x - 2, y);
        if (wet) set(x, y, shade ? "3" : "4");
        else set(x, y, shade ? "b" : "c");
      }
    }
    // Plank joints where an arm meets the middle, a step darker than the wall.
    const joint = (x: number, y: number) => {
      if (!rim(x, y) && inside(x, y)) set(x, y, "c");
    };
    for (const k of [c0 + 1, c1 - 2]) {
      if (mask & 1) joint(k, c0);
      if (mask & 4) joint(k, c1 - 1);
      if (mask & 8) joint(c0, k);
      if (mask & 2) joint(c1 - 1, k);
    }
  });
}

/**
 * A water wheel seen side on, radius r: an inked rim of driftwood, eight
 * spokes and paddles, an iron hub. `turn` (0..1) of the way between two
 * spokes, so frames spin it smoothly.
 */
function wheel(r: number, turn: number): K[] {
  const D = 2 * r + 1;
  return grid(D, D, (set) => {
    for (let y = 0; y < D; y++) {
      for (let x = 0; x < D; x++) {
        const dx = x - r;
        const dy = y - r;
        const d = Math.hypot(dx, dy);
        if (d > r + 0.5) continue;
        const a = Math.atan2(dy, dx) / (Math.PI / 4) - turn;
        const off = Math.abs(a - Math.round(a));
        if (d > r - 0.5) {
          // Paddles stick out of the rim's ink at each spoke.
          set(x, y, off < 0.18 ? "d" : "0");
          continue;
        }
        if (d > r - 2) {
          // The rim, lit along its upper left.
          set(x, y, dx + dy < -r * 0.5 ? "f" : dx + dy > r * 0.6 ? "d" : "e");
          continue;
        }
        if (d < 1.6) {
          set(x, y, d < 0.8 ? "v" : "t");
          continue;
        }
        if (off * d < 0.7) set(x, y, dx + dy < 0 ? "d" : "c");
      }
    }
  });
}

/** A granite boulder, S px square: a lumpy ink outline, three greys, a cap of moss. */
function rock(S: number): K[] {
  return grid(S, S, (set) => {
    const cx = S / 2 - 0.5;
    const cy = S / 2;
    const rx = S * 0.42;
    const ry = S * 0.36;
    const lump = (a: number) => 1 + 0.08 * Math.sin(a * 3 + 1) + 0.05 * Math.sin(a * 5);
    const inside = (x: number, y: number) => {
      const dx = (x - cx) / rx;
      const dy = (y - cy) / ry;
      return Math.hypot(dx, dy) <= lump(Math.atan2(dy, dx));
    };
    for (let y = 0; y < S - 1; y++) {
      for (let x = 0; x < S; x++) {
        if (!inside(x, y)) continue;
        if (!inside(x - 1, y) || !inside(x + 1, y) || !inside(x, y - 1) || !inside(x, y + 1)) {
          set(x, y, "0");
          continue;
        }
        const lit = (cx - x) / rx + (cy - y) / ry;
        set(x, y, lit > 0.7 ? "v" : lit > -0.2 ? "u" : lit > -0.9 ? "t" : "9");
      }
    }
    // A crack, and moss on the crown.
    for (let k = 0; k < Math.round(S * 0.2); k++) set(Math.round(cx + 2 + k * 0.5), Math.round(cy - 1 + k), "t");
    for (let x = Math.round(cx - S * 0.18); x < cx + S * 0.05; x++) {
      for (let y = 0; y < S; y++) {
        if (inside(x, y) && inside(x, y - 1) && !inside(x, y - 2)) {
          set(x, y, (x * 3) % 4 ? "o" : "p");
          break;
        }
      }
    }
  });
}

for (const S of CELLS) {
  for (let m = 1; m < 16; m++) {
    // Made when the mill is first played, and only at the sizes it is drawn at.
    defineSpritesLater([`tm_flume_${S}_${m}`], () => defineSpriteFromGrid(`tm_flume_${S}_${m}`, S, S, flume(S, m, false)));
    defineSpritesLater([`tm_wet_${S}_${m}`], () => defineSpriteFromGrid(`tm_wet_${S}_${m}`, S, S, flume(S, m, true)));
  }
  const r = wheelRadius(S);
  for (let f = 0; f < WHEEL_FRAMES; f++) defineSpritesLater([`tm_wheel_${S}_${f}`], () => defineSpriteFromGrid(`tm_wheel_${S}_${f}`, 2 * r + 1, 2 * r + 1, wheel(r, f / WHEEL_FRAMES)));
  defineSpritesLater([`tm_rock_${S}`], () => defineSpriteFromGrid(`tm_rock_${S}`, S, S, rock(S)));
}

// ---- Sign icon: a water wheel over a run of water ----
defineSpriteFromGrid("tm_sign", 16, 16, grid(16, 16, (set) => {
  const w = wheel(6, 0.5);
  for (let y = 0; y < 13; y++) for (let x = 0; x < 13; x++) if (w[y * 13 + x]) set(x + 1, y, w[y * 13 + x]!);
  // The race it dips into.
  for (let x = 0; x < 16; x++) {
    set(x, 12, x > 3 && x < 11 ? "5" : "0");
    set(x, 13, x % 4 === 1 ? "5" : "4");
    set(x, 14, "3");
    set(x, 15, "0");
  }
  // Spray off the paddles.
  set(14, 9, "5");
  set(15, 7, "6");
}));
