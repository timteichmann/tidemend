// SPDX-FileCopyrightText: 2026 Tim Teichmann
// SPDX-License-Identifier: AGPL-3.0-only
/**
 * Lamp Room art. The bay, the beam and the glow are drawn in code (see
 * scene.ts); the lamp, boats, rocks, rafts and mirrors are text-map sprites.
 * Style (see docs/art-style.md): ink ("0") outline, light from the top left,
 * three tones per material. Mirrors are seen from above (they lie flat on
 * their rafts); boats, rocks and the lamp tower stand up from the water.
 */
import { defineSprite } from "../../engine/sprites";
import type { PaletteKey } from "../../engine/palette";

// ---- Sign icon: a brass storm lantern, lit ----
defineSprite("lh_sign", [
  "......0000......",
  ".....0h..h0.....",
  ".....0h..h0.....",
  "....00000000....",
  "...0fggggggh0...",
  "....00000000....",
  "f...0f66ffg0...f",
  ".f..0f6fffg0..f.",
  "....0ffffgg0....",
  "....0fffggh0....",
  "....0ffgggh0....",
  "...0000000000...",
  "...0gggggghh0...",
  "....00000000....",
  "................",
  "................",
]);

// ---- The lamp: a squat beacon tower on its rock ----
defineSprite("lh_lamp", [
  ".....00.....",
  "....0kj0....",
  "...0kiij0...",
  "..0kiiiij0..",
  "..00000000..",
  "..0f66ffg0..",
  "..0fffggh0..",
  ".0000000000.",
  ".0vuuuuuut0.",
  ".0000000000.",
  "...066670...",
  "...066670...",
  "...0kiij0...",
  "..06666670..",
  "..06666670..",
  "..0kiiiij0..",
  ".0666666670.",
  ".0788888890.",
  "077888888990",
  "000000000000",
]);

// ---- Rocks: wet stone standing out of the water ----
defineSprite("lh_rock", [
  ".....00000......",
  "....0778880.....",
  "...07788889000..",
  "..0778888899780.",
  ".077888889998880",
  ".078888899988890",
  "0778888999888990",
  "0788889999889990",
  "0888899999999990",
  ".00000000000000.",
]);

// ---- Rafts: turnable mirrors float on round wooden rafts, fixed ones sit on stone ----
defineSprite("lh_raft", [
  ".....000000.....",
  "...00eeeddd00...",
  "..0eeedddddd0...",
  ".0eeddddddddcc0.",
  ".0edddddddddcc0.",
  "0edcccccccccccb0",
  "0eddddddddddddb0",
  "0ddddddddddddcb0",
  "0ddddddddddddcb0",
  "0dcccccccccccbb0",
  "0ddddddddddddcb0",
  ".0dddddddddccb0.",
  ".0ddddddddccbb0.",
  "..0cddddccbbb0..",
  "...00cbbbbb00...",
  ".....000000.....",
]);

defineSprite("lh_plinth", [
  ".....000000.....",
  "....07777770....",
  "...0777788770...",
  "..0t77788888t0..",
  ".07777888888890.",
  "0777788888888990",
  "0777888888888890",
  "0778888888888890",
  "0788888888888990",
  "0788888888889990",
  "0778888888899990",
  ".07888888899990.",
  "..0t88888999t0..",
  "...0998899990...",
  "....09999990....",
  ".....000000.....",
]);

// ---- Mirrors: silver with brass end caps; "\" is "/" flipped. "v" and "h" are the frames between, while turning ----
defineSprite("lh_mirror_d", [
  "................",
  "............000.",
  "...........0gh0.",
  "..........06vh0.",
  ".........06vu0..",
  "........06vu0...",
  ".......06vu0....",
  "......06vu0.....",
  ".....06vu0......",
  "....06vu0.......",
  "...06vu0........",
  "..06vu0.........",
  ".0gvu0..........",
  ".0ggh0..........",
  ".0000...........",
  "................",
]);

defineSprite("lh_mirror_v", [
  "......0000......",
  ".....0gggh0.....",
  ".....06vvu0.....",
  ".....06vvu0.....",
  ".....06vvu0.....",
  ".....06vvu0.....",
  ".....06vvu0.....",
  ".....06vvu0.....",
  ".....06vvu0.....",
  ".....06vvu0.....",
  ".....06vvu0.....",
  ".....06vvu0.....",
  ".....06vvu0.....",
  ".....06vvu0.....",
  ".....0ghhh0.....",
  "......0000......",
]);

defineSprite("lh_mirror_h", [
  "................",
  "................",
  "................",
  "................",
  "................",
  ".00000000000000.",
  "0g666666666666g0",
  "0gvvvvvvvvvvvvh0",
  "0huuuuuuuuuuuuh0",
  ".00000000000000.",
  "................",
  "................",
  "................",
  "................",
  "................",
  "................",
]);

// ---- Splitters: half-silvered sea glass, blue and banded so they read apart from the silver mirrors ----
defineSprite("lh_glass_d", [
  "................",
  "............000.",
  "...........0gh0.",
  "..........054h0.",
  ".........05430..",
  "........05630...",
  ".......05430....",
  "......05430.....",
  ".....05630......",
  "....05430.......",
  "...05430........",
  "..05630.........",
  ".0g430..........",
  ".0ggh0..........",
  ".0000...........",
  "................",
]);

defineSprite("lh_glass_v", [
  "......0000......",
  ".....0gggh0.....",
  ".....054430.....",
  ".....054430.....",
  ".....056630.....",
  ".....054430.....",
  ".....054430.....",
  ".....056630.....",
  ".....054430.....",
  ".....054430.....",
  ".....056630.....",
  ".....054430.....",
  ".....054430.....",
  ".....054430.....",
  ".....0ghhh0.....",
  "......0000......",
]);

defineSprite("lh_glass_h", [
  "................",
  "................",
  "................",
  "................",
  "................",
  ".00000000000000.",
  "0g555555555555g0",
  "0g446446446446h0",
  "0h333333333333h0",
  ".00000000000000.",
  "................",
  "................",
  "................",
  "................",
  "................",
  "................",
]);

// ---- Boats: a little sailing dinghy with a lantern at the masthead ----

/** Hull paints: highlight, base and shadow. Boats pick one by where they sit, purely for looks. */
export const HULLS: readonly (readonly [PaletteKey, PaletteKey, PaletteKey])[] = [
  ["k", "i", "j"],
  ["5", "4", "3"],
  ["p", "o", "n"],
  ["f", "g", "h"],
];

/** Lantern glass position inside the boat sprite (top-left of the 3x2 pane). */
export const LANTERN = { x: 6, y: 1 } as const;

const BOAT = [
  "......000.......",
  ".....02220......",
  ".....02120......",
  "......000.......",
  "......0c00......",
  "......0c060.....",
  "......0c0660....",
  "......0c06s60...",
  "......0c06ssr0..",
  "......0c0000000.",
  "0000000c00000000",
  "0eeeeeeeeeeeeed0",
  "0XXXXXXXXXXXXXY0",
  ".0YYYYYYYYYYYZ0.",
  "..00ZZZZZZZZ00..",
  "....00000000....",
];

HULLS.forEach(([hi, base, shadow], k) => {
  defineSprite(`lh_boat_${k}`, BOAT.map((r) => r.replace(/X/g, hi).replace(/Y/g, base).replace(/Z/g, shadow)));
});

// ---- Scenery: a gull riding the swell ----
defineSprite("lh_gull", [
  "...00....",
  "..0660...",
  ".0g6600..",
  "..0667700",
  "..0667770",
  "...00000.",
]);
