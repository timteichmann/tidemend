// SPDX-FileCopyrightText: 2026 Tim Teichmann
// SPDX-License-Identifier: AGPL-3.0-only
/**
 * Cider Press art. The cellar floor, its walls and the press beds are drawn
 * in code (see scene.ts); the crates, the casks standing about, the cellar
 * hand and the sign are sprites. Style (see docs/art-style.md): ink ("0")
 * outline, light from the top left, three tones per material.
 */
import type { PaletteKey } from "../../engine/palette";
import { defineSprite, defineSpriteFromGrid } from "../../engine/sprites";

/** Square sizes the cellar can be drawn at; crates and casks come in each. Biggest that fits wins. */
export const CELLS = [24, 20, 16] as const;
export type CellSize = (typeof CELLS)[number];

type K = PaletteKey | null;

function grid(w: number, h: number, paint: (set: (x: number, y: number, k: K) => void) => void): K[] {
  const px: K[] = new Array<K>(w * h).fill(null);
  paint((x, y, k) => {
    if (x >= 0 && y >= 0 && x < w && y < h) px[y * w + x] = k;
  });
  return px;
}

/** A red apple, lit at the top left, with a stem (and a leaf if asked). */
function apple(set: (x: number, y: number, k: K) => void, cx: number, cy: number, r: number, base: PaletteKey = "i", leaf = false) {
  for (let y = -r - 1; y <= r + 1; y++) {
    for (let x = -r - 1; x <= r + 1; x++) {
      const d = Math.hypot(x, y);
      if (d > r + 0.5) continue;
      const lit = -x - y;
      set(cx + x, cy + y, d > r - 0.5 ? "0" : lit > r * 0.7 ? "k" : lit < -r * 0.5 ? "j" : base);
    }
  }
  if (r >= 3) set(cx - 1, cy - 1, "6");
  set(cx, cy - r - 1, "a");
  if (leaf) {
    set(cx + 1, cy - r - 1, "o");
    set(cx + 2, cy - r - 2, "p");
  }
}

/**
 * A crate of apples, S px square: apples heaped in a box of three lit planks
 * between dark corner posts, a nail in each post per plank. The bottom row
 * stays empty for the contact shadow.
 */
function crate(S: number): K[] {
  return grid(S, S, (set) => {
    const r = S >= 20 ? 3 : 2;
    const top = Math.round(S * 0.4);
    const bot = S - 2;
    // Apples heaped above the rim: the back row first.
    const back = S >= 20 ? [0.36, 0.64] : [0.5];
    const front = S >= 20 ? [0.22, 0.5, 0.78] : [0.3, 0.7];
    back.forEach((f, k) => apple(set, Math.round(S * f), top - r, r, k % 2 ? "i" : "h"));
    front.forEach((f, k) => apple(set, Math.round(S * f), top - 1, r, k === 1 ? "h" : "i", k === 1));
    // The box.
    const l = 1;
    const rr = S - 2;
    const pw = S >= 20 ? 2 : 1;
    const plank = Math.max(3, Math.floor((bot - top - 1) / 3));
    for (let y = top; y <= bot; y++) {
      for (let x = l; x <= rr; x++) {
        if (x === l || x === rr || y === top || y === bot) {
          set(x, y, "0");
          continue;
        }
        const post = x <= l + pw || x >= rr - pw;
        if (post) {
          set(x, y, x <= l + pw ? (x === l + 1 ? "c" : "b") : x === rr - 1 ? "a" : "b");
          continue;
        }
        const py = (y - top - 1) % plank;
        set(x, y, y === top + 1 ? "e" : py === plank - 1 ? "b" : py === 0 ? "e" : "d");
      }
    }
    // Nails, and a knot in the middle plank.
    for (let y = top + 2; y < bot - 1; y += plank) {
      set(l + 1, y, "u");
      set(rr - pw, y, "t");
    }
    set(Math.round(S * 0.6), top + 1 + plank + 1, "c");
  });
}

/** A cask standing in the way, S px square: bulging staves, iron hoops, its lid seen from just above. */
function cask(S: number): K[] {
  return grid(S, S, (set) => {
    const t = 1;
    const b = S - 2;
    const lid = Math.max(3, Math.round(S * 0.2));
    const half = (y: number) => {
      const u = (y - t) / (b - t);
      return Math.round(S * 0.34 + S * 0.08 * Math.sin(Math.PI * u));
    };
    const mid = S / 2;
    const hoops = [t + lid + 1, t + lid + 2, b - 3, b - 2].filter((v, i, a) => a.indexOf(v) === i);
    for (let y = t; y <= b; y++) {
      const hw = half(y);
      const x0 = Math.round(mid - hw);
      const x1 = Math.round(mid + hw) - 1;
      for (let x = x0; x <= x1; x++) {
        const edge = x === x0 || x === x1 || y === b;
        const rel = (x - x0) / Math.max(1, x1 - x0);
        if (edge) {
          set(x, y, "0");
          continue;
        }
        if (y < t + lid) continue;
        let k: PaletteKey = rel < 0.25 ? "d" : rel > 0.72 ? "b" : "c";
        // Stave joints, darker by a step.
        if ((x - x0) % 4 === 0 && rel > 0.1 && rel < 0.9) k = k === "d" ? "c" : k === "c" ? "b" : "a";
        if (hoops.includes(y)) k = rel < 0.3 ? "v" : rel < 0.55 ? "u" : "t";
        set(x, y, k);
      }
    }
    // The lid: an oval of end-grain under the top rim.
    const hw = half(t);
    for (let y = t; y < t + lid + 1; y++) {
      for (let x = Math.round(mid - hw); x <= Math.round(mid + hw) - 1; x++) {
        const dx = (x + 0.5 - mid) / hw;
        const dy = (y + 0.5 - (t + lid / 2)) / (lid / 2 + 0.5);
        const d = dx * dx + dy * dy;
        if (d > 1.05) continue;
        set(x, y, d > 0.65 ? "0" : dy < -0.1 && dx < 0.2 ? "e" : "d");
      }
    }
    // The bung hole on the bulge.
    set(Math.round(mid) - 1, Math.round((t + b) / 2) + 1, "a");
  });
}

for (const S of CELLS) {
  defineSpriteFromGrid(`cp_crate_${S}`, S, S, crate(S));
  defineSpriteFromGrid(`cp_cask_${S}`, S, S, cask(S));
}

// ---- The cellar hand: red cap, blue shirt, linen apron, two steps of a walk ----
const HAND_TOP = [
  "....000000....",
  "...0kkiiii0...",
  "...0kiiiij0...",
  "...00000000000",
  "...0feeeed0...",
  "...0eeaead0...",
  "...0eeeeed0...",
  "....0edde0....",
  "..0000000000..",
  ".05406sss0430.",
  ".04306ssr0330.",
  ".0430ssrr0330.",
  ".0ee0ssrr0ee0.",
  "..000ssrr000..",
  "...0cbbbbb0...",
  "...0cb00bb0...",
];
defineSprite("cp_hand_0", [...HAND_TOP, "...0a0..0a0...", "..000...000..."]);
defineSprite("cp_hand_1", [...HAND_TOP, "..0a0....0a0..", "..00......00.."]);
export const HAND_W = 14;
export const HAND_H = 18;

// ---- Sign icon: an apple over a little press ----
defineSpriteFromGrid("cp_sign", 16, 16, grid(16, 16, (set) => {
  // The press: a wooden frame with a screw down the middle.
  for (let x = 2; x < 14; x++) {
    set(x, 10, "0");
    set(x, 11, x < 4 ? "e" : "d");
    set(x, 12, "c");
    set(x, 13, "0");
  }
  for (const x of [2, 13]) for (let y = 1; y < 14; y++) set(x, y, "0");
  for (let y = 2; y < 10; y++) {
    set(3, y, "c");
    set(12, y, "b");
  }
  for (let x = 2; x < 14; x++) set(x, 1, "0");
  for (let x = 3; x < 13; x++) set(x, 2, "d");
  apple(set, 8, 6, 3);
  set(9, 2, "p");
  set(10, 2, "o");
  // Juice in a trough below.
  for (let x = 4; x < 12; x++) set(x, 14, x % 3 ? "g" : "h");
  for (let x = 3; x < 13; x++) set(x, 15, "0");
}));
