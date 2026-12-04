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

/** A square of the cellar, and the size of the crate and cask sprites. */
export const CELL = 16;

type K = PaletteKey | null;

function grid(w: number, h: number, paint: (set: (x: number, y: number, k: K) => void) => void): K[] {
  const px: K[] = new Array<K>(w * h).fill(null);
  paint((x, y, k) => {
    if (x >= 0 && y >= 0 && x < w && y < h) px[y * w + x] = k;
  });
  return px;
}

/** A red apple, lit at the top left, with a stem. */
function apple(set: (x: number, y: number, k: K) => void, cx: number, cy: number, r: number, base: PaletteKey = "i") {
  for (let y = -r - 1; y <= r + 1; y++) {
    for (let x = -r - 1; x <= r + 1; x++) {
      const d = Math.hypot(x, y);
      if (d > r + 0.5) continue;
      const lit = -x - y;
      set(cx + x, cy + y, d > r - 0.5 ? "0" : lit > r * 0.6 ? "k" : lit < -r * 0.5 ? "j" : base);
    }
  }
  set(cx, cy - r - 1, "a");
}

// ---- A crate of apples: lit plank sides, apples heaped over the top ----
defineSpriteFromGrid("cp_crate", CELL, CELL, grid(CELL, CELL, (set) => {
  for (let y = 5; y < 16; y++) {
    for (let x = 1; x < 15; x++) {
      const edge = x === 1 || x === 14 || y === 5 || y === 15;
      let k: PaletteKey = edge ? "0" : x === 2 || y === 6 ? "e" : x === 13 ? "b" : "d";
      if (!edge && (y === 10 || y === 11) && x > 2) k = y === 10 ? "b" : "c";
      set(x, y, k);
    }
  }
  // Corner posts.
  for (let y = 6; y < 15; y++) {
    set(3, y, "c");
    set(12, y, "b");
  }
  apple(set, 5, 4, 2);
  apple(set, 10, 4, 2, "h");
  apple(set, 8, 3, 2);
}));

// ---- A cask standing in the way: hooped staves, a lid lit on top ----
defineSpriteFromGrid("cp_cask", CELL, CELL, grid(CELL, CELL, (set) => {
  const hw = [5, 6, 6, 7, 7, 7, 7, 7, 7, 7, 7, 6, 6, 5];
  hw.forEach((h, r) => {
    const y = r + 1;
    for (let x = 8 - h; x < 8 + h; x++) {
      const edge = x === 8 - h || x === 8 + h - 1 || r === 0 || r === hw.length - 1;
      const rel = (x - (8 - h)) / (2 * h);
      let k: PaletteKey = edge ? "0" : rel < 0.25 ? "d" : rel > 0.75 ? "b" : "c";
      if (!edge && (r === 3 || r === 10)) k = rel < 0.3 ? "u" : "t";
      if (!edge && r === 1) k = "d";
      set(x, y, k);
    }
  });
  set(6, 7, "a");
}));

// ---- The cellar hand: red cap, apron, two steps of a walk ----
const HAND_TOP = [
  "....0000....",
  "...0kiii0...",
  "..0iiiiij0..",
  "..00000000..",
  "...0feee0...",
  "...0aeea0...",
  "...0eeed0...",
  "..00000000..",
  ".0e0ssss0e0.",
  ".0e0srrs0e0.",
  "..00ssss00..",
  "...0cbbb0...",
];
defineSprite("cp_hand_0", [...HAND_TOP, "...0b00b0...", "...00..00..."]);
defineSprite("cp_hand_1", [...HAND_TOP, "..0b0..0b0..", "..00....00.."]);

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
