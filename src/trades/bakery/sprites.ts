// SPDX-FileCopyrightText: 2026 Tim Teichmann
// SPDX-License-Identifier: AGPL-3.0-only
/**
 * Bakery art. Pastries are built in code from per-cell tiles (see pastry.ts)
 * in the looks below, so a piece of any shape reads as one joined pastry at
 * any cell size; the sign icon and kitchen props are text-map sprites.
 * Style (see docs/art-style.md): ink ("0") outline, light from the top left,
 * three tones per material.
 */
import type { PaletteKey } from "../../engine/palette";
import { defineSprite } from "../../engine/sprites";

type PastryStyle = "bun" | "croissant" | "loaf" | "tart" | "lattice" | "iced" | "swirl" | "shortbread";

interface Pastry {
  name: string;
  style: PastryStyle;
  /** Highlight, base and shadow tones of the main surface (the filling, for tarts). */
  hi: PaletteKey;
  base: PaletteKey;
  shadow: PaletteKey;
  /** Small marks on top: seeds, berries, sprinkles... */
  dots: readonly PaletteKey[];
}

/**
 * Pastry looks by kind. Every look has its own surface pattern as well as its
 * own colour, so pieces can be told apart without colour too.
 */
export const PASTRIES: readonly Pastry[] = [
  { name: "Sesame bun", style: "bun", hi: "f", base: "g", shadow: "h", dots: ["6"] },
  { name: "Croissant", style: "croissant", hi: "g", base: "h", shadow: "i", dots: [] },
  { name: "Rye loaf", style: "loaf", hi: "d", base: "c", shadow: "b", dots: ["e"] },
  { name: "Berry tart", style: "tart", hi: "k", base: "i", shadow: "j", dots: ["k", "6"] },
  { name: "Plum tart", style: "tart", hi: "k", base: "l", shadow: "m", dots: ["k", "l"] },
  { name: "Iced bun", style: "iced", hi: "6", base: "6", shadow: "s", dots: ["k", "4", "p", "g"] },
  { name: "Cinnamon swirl", style: "swirl", hi: "e", base: "d", shadow: "c", dots: ["b"] },
  { name: "Shortbread", style: "shortbread", hi: "f", base: "e", shadow: "d", dots: ["d"] },
  // The cherry tart (TART_KIND), only ever the special one: a lattice of crust over the cherries.
  { name: "Cherry tart", style: "lattice", hi: "k", base: "i", shadow: "j", dots: ["6", "n"] },
];

/** Tart crust tones. */
export const CRUST: readonly [PaletteKey, PaletteKey, PaletteKey] = ["f", "e", "d"];

// ---- Sign icon: a crusty loaf with a wisp of steam ----
defineSprite("bk_sign", [
  "................",
  ".......7........",
  "......7...7.....",
  "......7..7......",
  ".......77.......",
  "....00000000....",
  "..00eeeeedddd00.",
  ".0eeed6ddd6ddd0.",
  "0eedd6dddd6dddc0",
  "0edd6ddcd6ddccc0",
  "0dd6ddccc6dcccc0",
  "0dcccccccccccbb0",
  ".0cccccccccbbb0.",
  "..00bbbbbbbb00..",
  "....00000000....",
  "................",
]);

// ---- Kitchen props ----
defineSprite("bk_sack", [
  "...0...0...",
  "....0.0....",
  "...00000...",
  "..0s66ss0..",
  ".0s6ssssr0.",
  "0s6sssssrr0",
  "0s6sggsssr0",
  "0ssgsgssrr0",
  "0sssggssrr0",
  "0rsssssrrr0",
  ".0rrrrrrr0.",
  "..0000000..",
]);

defineSprite("bk_jar", [
  ".000000.",
  "0dccccb0",
  "00000000",
  "06555530",
  "05ffe530",
  "05feed30",
  "05555330",
  ".000000.",
]);

defineSprite("bk_pin", [
  "00.........00",
  "0b000000000b0",
  "0c0eeeeeed0c0",
  "000ddddddc000",
  "...0000000...",
]);

defineSprite("bk_whisk", [
  "..000..",
  ".0vuv0.",
  "0v0u0t0",
  "0u0u0t0",
  "0u0u0t0",
  ".0vut0.",
  "..0u0..",
  "..0t0..",
  "..0b0..",
  "..0c0..",
  "..0b0..",
  "..000..",
]);

defineSprite("bk_mitt", [
  "..0000...",
  ".0kkki0..",
  "0kkkkii0.",
  "0k6kkii00",
  "0kkkkii0i0",
  "0kkkkiiii0",
  "0kkkkiii0.",
  ".0ffffe0..",
  ".0000000..",
]);
