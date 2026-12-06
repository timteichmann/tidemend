// SPDX-FileCopyrightText: 2026 Tim Teichmann
// SPDX-License-Identifier: AGPL-3.0-only
/**
 * Clam Flats art. The sand, the holes and their numbers are drawn in code
 * (see scene.ts); the clams, the marker stakes, the tool icons and the sign
 * are sprites. Style (see docs/art-style.md): ink ("0") outline, light from
 * the top left, three tones per material.
 */
import type { PaletteKey } from "../../engine/palette";
import { defineSprite } from "../../engine/sprites";

/** The colour each number is written in on a dug hole, from 1 to 8: never by colour alone, the digit is always there. */
export const NUMBER_INK: readonly PaletteKey[] = ["5", "q", "g", "k", "6", "v", "f", "h"];

// ---- Sign icon: a ribbed clam shell half out of the sand, with a little spade ----
defineSprite("cf_sign", [
  "...........00...",
  "..........0vu0..",
  "..........0ut0..",
  "...........00...",
  "...........0b0..",
  "....00000..0b0..",
  "..006666600cb0..",
  ".066s6s6s660b0..",
  "06s6s6s6s6s60...",
  "0s6s6s6s6s6sr0..",
  "0rsrsrsrsrsrr0..",
  ".0rrrrrrrrrr0...",
  "00000000000000..",
  "0eeeeddeeeedde0.",
  ".0dddddddddddd0.",
  "..000000000000..",
]);

// ---- A clam, closed, as it comes out of the sand ----
defineSprite("cf_clam", [
  "...00000...",
  "..0666660..",
  ".06s6s6s60.",
  "0s6s6s6s6s0",
  "0rsrsrsrsr0",
  ".0rrrrrrr0.",
  "..0000000..",
  "...........",
]);

// ---- A pearl, lustrous, with a rosy sheen ----
defineSprite("cf_pearl", [
  "..000..",
  ".0v660.",
  "0vv66k0",
  "0v66650",
  "0666k50",
  ".0k570.",
  "..000..",
]);

// ---- An empty shell left where a clam got away ----
defineSprite("cf_shell", [
  "...........",
  "...........",
  "..0000000..",
  ".0r7r7r7r0.",
  "0r7r7r7r7r0",
  ".0777777r0.",
  "..0000000..",
  "...........",
]);

// ---- A marker stake with a red pennant, for squares of 18 px and up ----
defineSprite("cf_stake", [
  "000......",
  "0e00000..",
  "0d0kkkk00",
  "0d0kkiii0",
  "0d0iiii0.",
  "0d0ii00..",
  "0d000....",
  "0d0......",
  "0c0......",
  "0c0......",
  "0c0......",
  "0b0......",
  ".0.......",
]);
/** Height of the big stake, and how far right of its middle the pole stands. */
export const STAKE_H = 13;
export const STAKE_POLE = 3;

// ---- The same stake, small, for tight flats ----
defineSprite("cf_stake_s", [
  "0...",
  "00..",
  "0k0.",
  "0ki0",
  "0i0.",
  "0d0.",
  "0d0.",
  "0c0.",
  "0c0.",
  ".0..",
]);
export const STAKE_S_H = 10;

// ---- Beach litter for the sand around the flat ----
defineSprite("cf_cockle", [
  ".000.",
  "06s60",
  "0srs0",
  ".000.",
]);
defineSprite("cf_whelk", [
  "..00..",
  ".0670.",
  "0s6s70",
  "0rsr0.",
  ".00...",
]);
defineSprite("cf_post", [
  ".00.",
  "0ed0",
  "0dc0",
  "0dc0",
  "0dc0",
  "0cb0",
  "0cb0",
  ".00.",
]);

// ---- Tool icons for the dig / mark switch ----
defineSprite("cf_spade", [
  "..0....",
  ".0b0...",
  ".0c0...",
  "00000..",
  "0vuut0.",
  "0uutt0.",
  ".0tt0..",
  "..00...",
]);
defineSprite("cf_flag", [
  "0......",
  "000....",
  "0kk00..",
  "0kiii0.",
  "0i000..",
  "0d0....",
  "0c0....",
  ".0.....",
]);
