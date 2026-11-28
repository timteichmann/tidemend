// SPDX-FileCopyrightText: 2026 Tim Teichmann
// SPDX-License-Identifier: AGPL-3.0-only
/**
 * Net Mender art. Floats are built from one template per colour below; the
 * net, twine and frame are drawn in code (see scene.ts). The sign icon and
 * boardwalk props are text-map sprites.
 * Style (see docs/art-style.md): ink ("0") outline, light from the top left,
 * three tones per material.
 */
import { defineSprite, defineSpriteFromGrid } from "../../engine/sprites";
import type { PaletteKey } from "../../engine/palette";

export interface FloatLook {
  name: string;
  /** Highlight, base and shadow tones, shared by the float and its twine. */
  hi: PaletteKey;
  base: PaletteKey;
  shadow: PaletteKey;
  /** A tiny 3x3 symbol on the float, so pairs can be told apart without colour. */
  mark: readonly string[];
  markColor: PaletteKey;
}

/** Float looks by pair index; the first ones are used most, so they are the most distinct. */
export const LOOKS: readonly FloatLook[] = [
  { name: "Red", hi: "k", base: "i", shadow: "j", mark: [".x.", "xxx", ".x."], markColor: "6" },
  { name: "Sea", hi: "5", base: "4", shadow: "3", mark: ["x..", ".x.", "..x"], markColor: "6" },
  { name: "Lamp", hi: "f", base: "g", shadow: "h", mark: ["xxx", "x.x", "xxx"], markColor: "a" },
  { name: "Leaf", hi: "p", base: "o", shadow: "n", mark: [".x.", "x.x", ".x."], markColor: "q" },
  { name: "Plum", hi: "k", base: "l", shadow: "m", mark: ["x.x", ".x.", "x.x"], markColor: "6" },
  { name: "Shell", hi: "6", base: "s", shadow: "r", mark: ["...", "xxx", "..."], markColor: "9" },
  { name: "Amber", hi: "g", base: "h", shadow: "i", mark: ["x.x", "...", "x.x"], markColor: "f" },
  { name: "Lime", hi: "6", base: "q", shadow: "p", mark: [".x.", ".x.", ".x."], markColor: "n" },
  { name: "Steel", hi: "v", base: "u", shadow: "t", mark: [".x.", "xxx", "..."], markColor: "1" },
  { name: "Rose", hi: "6", base: "k", shadow: "j", mark: ["xx.", "xx.", "..."], markColor: "j" },
];

export const FLOAT = 11;
export const BIG_FLOAT = 15;
/** Float sprite for a pair; big nets with small cells get the small float. */
export const floatSprite = (pair: number, big = false) => `nt_${big ? "bigfloat" : "float"}_${pair % LOOKS.length}`;

/** "H" highlight, "B" base, "S" shadow, "W" shine; the mark goes on the 3x3 centre. */
const FLOAT_SHAPE = [
  "...00000...",
  ".00HHHBB00.",
  ".0HWHBBBS0.",
  "0HHHBBBBBS0",
  "0HHBBBBBBS0",
  "0HBBBBBBBS0",
  "0BBBBBBBSS0",
  "0BBBBBBSSS0",
  ".0BBBBSSS0.",
  ".00SSSSS00.",
  "...00000...",
];

const BIG_SHAPE = [
  ".....00000.....",
  "...00HHHBB00...",
  "..0HHWHBBBBS0..",
  ".0HWWHBBBBBBS0.",
  ".0HHHBBBBBBBS0.",
  "0HHBBBBBBBBBBS0",
  "0HHBBBBBBBBBSS0",
  "0HBBBBBBBBBBSS0",
  "0BBBBBBBBBBBSS0",
  "0BBBBBBBBBBSSS0",
  ".0BBBBBBBBSSS0.",
  ".0BBBBBBBSSSS0.",
  "..0SBBBSSSSS0..",
  "...00SSSSS00...",
  ".....00000.....",
];

function defineFloat(name: string, shape: readonly string[], l: FloatLook): void {
  const size = shape.length;
  const m0 = (size - 3) >> 1;
  const px: (PaletteKey | null)[] = [];
  shape.forEach((row, y) => {
    for (let x = 0; x < size; x++) {
      const ch = row[x]!;
      const m = l.mark[y - m0]?.[x - m0];
      if (m === "x") px.push(l.markColor);
      else px.push(ch === "." ? null : ch === "0" ? "0" : ch === "H" ? l.hi : ch === "B" ? l.base : ch === "S" ? l.shadow : "6");
    }
  });
  defineSpriteFromGrid(name, size, size, px);
}

LOOKS.forEach((l, i) => {
  defineFloat(floatSprite(i), FLOAT_SHAPE, l);
  defineFloat(floatSprite(i, true), BIG_SHAPE, l);
});

// ---- Sign icon: a red and white net float on its tie ----
defineSprite("nt_sign", [
  "................",
  "......0000......",
  "......0dc0......",
  ".....000000.....",
  "...00kkiiii00...",
  "..0kk6iiiiijj0..",
  "..0k6iiiiiiij0..",
  ".0kkiiiiiiiijj0.",
  ".06666666666ss0.",
  ".0s66666666sss0.",
  ".0iiiiiiiiijjj0.",
  "..0iiiiiiijjj0..",
  "..0jiiiiijjjj0..",
  "...00jjjjjj00...",
  ".....000000.....",
  "................",
]);

// ---- Boardwalk props ----
defineSprite("nt_rope", [
  "....00000000....",
  "..00eeddddcc00..",
  ".0eddc0000cddc0.",
  "0edc00edcc00cdb0",
  "0dc0ed0000dc0cb0",
  "0dc0dc0..0cb0cb0",
  "0cb0cb0000bb0bb0",
  ".0cb0cbbbbb0bb0.",
  "..00bbbbbbbb00..",
  "....00000000....",
]);

defineSprite("nt_basket", [
  "....000....000..",
  "...0450...0450..",
  "..0v440.000440..",
  ".0v4443045v4430.",
  "000000000000000.",
  "0eddeddeddeddc0.",
  "0dccdccdccdccb0.",
  "0eddeddeddeddc0.",
  "0dccdccdccdccb0.",
  ".0cbbcbbcbbcb0..",
  "..00000000000...",
]);

defineSprite("nt_bollard", [
  ".000000.",
  "0vvuuut0",
  "0tttttt0",
  ".0vut0..",
  ".0vut0..",
  ".0vut0..",
  "0uuuuut0",
  "00000000",
]);

// A dinghy seen from the side: pale gunwale, red hull, a pair of oars resting across.
defineSprite("nt_boat", [
  "..........0...0...........",
  "..........0d..0d..........",
  "00000000000d000d0000000000",
  "0eeeeeeeeeeeeeeeeeeeeeeed0",
  "0ddddddddddddddddddddddcc0",
  ".0kiiiiiiiiiiiiiiiiiiiij0.",
  "..0iiiiiiiiiiiiiiiiiijj0..",
  "...0jjjjjjjjjjjjjjjjjj0...",
  "....000000000000000000....",
]);

// A herring gull standing on the planks, facing left.
defineSprite("nt_gull", [
  "..000.......",
  ".06660......",
  "hg06660.....",
  ".0666660000.",
  "..06666777t0",
  "..06666677t0",
  "...066666t0.",
  "....000000..",
  ".....0..0...",
  ".....h..h...",
]);
