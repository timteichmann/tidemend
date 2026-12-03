// SPDX-FileCopyrightText: 2026 Tim Teichmann
// SPDX-License-Identifier: AGPL-3.0-only
/**
 * Apothecary art. Bottles and liquids are drawn in code (see scene.ts) from
 * the liquid looks below; the sign icon and shelf props are text-map sprites.
 * Style (see docs/art-style.md): ink ("0") outline, light from the top left,
 * three tones per material.
 */
import { defineSprite } from "../../engine/sprites";
import type { PaletteKey } from "../../engine/palette";

export interface Liquid {
  name: string;
  /** Highlight, base and shadow tones. */
  hi: PaletteKey;
  base: PaletteKey;
  shadow: PaletteKey;
  /** A small 5x5 symbol on every layer, so colours can be told apart without colour. */
  mark: readonly string[];
  markColor: PaletteKey;
}

/** Liquid looks by colour index; the first ones are used most, so they are the most distinct. */
export const LIQUIDS: readonly Liquid[] = [
  { name: "Ruby", hi: "k", base: "i", shadow: "j", mark: ["..x..", "..x..", "xxxxx", "..x..", "..x.."], markColor: "k" },
  { name: "Sea", hi: "5", base: "4", shadow: "3", mark: ["x....", ".x...", "..x..", "...x.", "....x"], markColor: "5" },
  { name: "Leaf", hi: "p", base: "o", shadow: "n", mark: ["..x..", ".x.x.", "x...x", ".x.x.", "..x.."], markColor: "p" },
  { name: "Honey", hi: "f", base: "g", shadow: "h", mark: ["xxxxx", "x...x", "x...x", "x...x", "xxxxx"], markColor: "h" },
  { name: "Plum", hi: "k", base: "l", shadow: "m", mark: ["x...x", ".x.x.", "..x..", ".x.x.", "x...x"], markColor: "k" },
  { name: "Milk", hi: "6", base: "s", shadow: "r", mark: [".....", ".....", "xxxxx", ".....", "....."], markColor: "r" },
  { name: "Rose", hi: "6", base: "k", shadow: "j", mark: ["x...x", ".....", "..x..", ".....", "x...x"], markColor: "6" },
];

// ---- Sign icon: a stoppered round flask ----
defineSprite("ap_flask", [
  "................",
  "......0000......",
  ".....0eddc0.....",
  ".....0dccb0.....",
  "......0650......",
  "......0650......",
  ".....006500.....",
  "....06555550....",
  "...06kkkkkkk0...",
  "...06llllllm0...",
  "...0lllllllm0...",
  "...0llllllmm0...",
  "...0mlllllmm0...",
  "....0mmmmmm0....",
  ".....000000.....",
  "................",
]);

// ---- Shelf props ----
defineSprite("ap_candle", [
  ".00000.",
  ".06fe0.",
  ".0ffe0.",
  ".0ffe0.",
  ".0ffe0.",
  "0000000",
  "0fgggh0",
  ".00000.",
]);

defineSprite("ap_mortar", [
  "........00..",
  ".......0dc0.",
  "......0dc0..",
  ".0000dc0000.",
  "0v7700b77880",
  "07uuuuuuuu90",
  ".0u7uuuuu90.",
  "..0uuuuu90..",
  "...000000...",
]);

defineSprite("ap_jar", [
  ".000000.",
  "0dccccb0",
  "00000000",
  "06555530",
  "05po5530",
  "05ooon30",
  "05555330",
  ".000000.",
]);

defineSprite("ap_book", [
  "..........",
  ".00000000.",
  "0jkiiiiij0",
  "0j0000000.",
  "0f66666e0.",
  "0000000000",
]);
