// SPDX-FileCopyrightText: 2026 Tim Teichmann
// SPDX-License-Identifier: AGPL-3.0-only
/**
 * Sail Loft art. The canvas grid and the emblems are drawn in code (see
 * scene.ts); the sign icon and loft props are text-map sprites.
 * Style (see docs/art-style.md): ink ("0") outline, light from the top left,
 * three tones per material.
 */
import { defineSprite } from "../../engine/sprites";

// ---- Sign icon: a little boat with a stitched heart on its sail ----
defineSprite("sl_sign", [
  "................",
  ".....0..........",
  ".....00.........",
  ".....060........",
  ".....0d60.......",
  ".....0d660......",
  ".....0d6k60.....",
  ".....0dkii60....",
  ".....0d6ij660...",
  ".....0d66j66s0..",
  ".....0d6666ssr0.",
  ".....0d00000000.",
  ".00000d00000000.",
  ".0edddddddddcc0.",
  "..0ccccccccccb0.",
  "...0000000000...",
]);

// ---- Loft props ----
/** A wooden spool of thread; the thread colour is swapped per spool (see SPOOLS). */
const spool = (hi: string, base: string, dark: string) => [
  "0000000",
  "0edddc0",
  ".0" + hi + base + base + "0.",
  ".0" + hi + base + dark + "0.",
  ".0" + base + base + dark + "0.",
  ".0" + hi + base + dark + "0.",
  "0000000",
  "0dddcc0",
  "0000000",
];

export const SPOOLS = ["sl_spool_red", "sl_spool_sea", "sl_spool_gold", "sl_spool_leaf"] as const;
defineSprite("sl_spool_red", spool("k", "i", "j"));
defineSprite("sl_spool_sea", spool("5", "4", "3"));
defineSprite("sl_spool_gold", spool("f", "g", "h"));
defineSprite("sl_spool_leaf", spool("p", "o", "n"));

/** A bolt of rolled sailcloth lying on its side. */
defineSprite("sl_bolt", [
  "..00000000000000.",
  ".0666666666666s00",
  "0s6sssssssssssr0e0",
  "0ssssssssssssrr0d0",
  "0rsssssssssssrr0c0",
  ".0rrrrrrrrrrrrr00.",
  "..00000000000000..",
]);

/** A pincushion with a few pins. */
defineSprite("sl_pins", [
  "..0..0...",
  "..u0.v0..",
  ".00000000",
  "0kkiiiii0",
  "0kiiiiij0",
  ".0jjjjj0.",
  ".0dddddc0",
  ".00000000",
]);

/** Shears for cutting canvas. */
defineSprite("sl_shears", [
  "00.....00.",
  "0v0...0u0.",
  ".0v0.0u0..",
  "..0vvu0...",
  "...0t0....",
  "..0i0i0...",
  ".0i0.0i0..",
  ".0j0.0j0..",
  "..00..00..",
]);
