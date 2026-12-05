// SPDX-FileCopyrightText: 2026 Tim Teichmann
// SPDX-License-Identifier: AGPL-3.0-only
/**
 * Sprites for the town's wild animals (wildlife.ts). All face right and are
 * drawn flipped to go left; their feet (or the waterline, for a swimmer)
 * stand on the bottom row.
 */
import { defineSprite } from "../engine/sprites";

// ---- a white duck and her yellow ducklings ----

const DUCK_TOP = [
  ".........00..",
  "........0660.",
  "........0606h",
  "........066hh",
  "0.......060..",
  "60.....0660..",
  "0660000666s0.",
  "0s666666sss0.",
  ".0sssssssr0..",
];
defineSprite("duck_walk_a", [...DUCK_TOP, "..0rrrrrr0...", "...0h..0h...."]);
defineSprite("duck_walk_b", [...DUCK_TOP, "..0rrrrrr0...", ".....0hh....."]);
defineSprite("duck_stand", [...DUCK_TOP, "..0rrrrrr0...", "....0h.0h...."]);
// Sitting on the water: the waterline cuts below the body.
defineSprite("duck_swim", [...DUCK_TOP, "..0rrrrrr0..."]);

const DUCKLING_TOP = [
  "..000..",
  ".0qqq0.",
  ".0q0qhh",
  "00qqq0.",
  "0gqqqq0",
  ".0gggg0",
];
defineSprite("duckling_walk_a", [...DUCKLING_TOP, "..0h.h."]);
defineSprite("duckling_walk_b", [...DUCKLING_TOP, "...0h.."]);
defineSprite("duckling_stand", [...DUCKLING_TOP, "..0h0h."]);
defineSprite("duckling_swim", DUCKLING_TOP);

// ---- a grey seal on the clam flats ----

defineSprite("seal_lie", [
  "............000..",
  "...........07770.",
  "...00000000770700",
  ".00777777777777790",
  "0988888888888870.",
  "09988888888888880",
  ".0999999999888880",
  "..000000000000000",
]);
// Galumphing along: the middle humps up.
defineSprite("seal_hump", [
  "......00000......",
  "....007777700000.",
  "...07777777707770",
  "..0788888877077070",
  ".098888888887777790",
  "098888888888888880",
  "0999999.99998880..",
  ".00000...0000000..",
]);
// Head up, looking about (and with its mouth open, barking).
defineSprite("seal_up", [
  "..............000",
  ".............07770",
  ".............077070",
  "............07777790",
  "...000000000777770.",
  ".007777777777770...",
  "0988888888888870...",
  "09988888888888880..",
  ".0999999999888880..",
  "..000000000000000..",
]);
defineSprite("seal_bark", [
  "..............000",
  ".............07770",
  ".............077070",
  "............07777j0",
  "...000000000777700.",
  ".00777777777777090.",
  "0988888888888870...",
  "09988888888888880..",
  ".0999999999888880..",
  "..000000000000000..",
]);
// Rolled on its back, flippers waving (a and b).
defineSprite("seal_roll_a", [
  "...0.........0...",
  "..080.......080..",
  "...0800000008000.",
  "..0777777777777770",
  ".07777777777777070",
  "098888888888887790",
  ".099999999998880.",
  "..00000000000000.",
]);
defineSprite("seal_roll_b", [
  ".................",
  "..00.........00..",
  ".0880000000008800",
  "..0777777777777770",
  ".07777777777777070",
  "098888888888887790",
  ".099999999998880.",
  "..00000000000000.",
]);
// Just its head above the water.
defineSprite("seal_swim", [
  "..000..",
  ".07770.",
  "0770700",
  "0777790",
  "0888880",
]);

// ---- night: bats, an owl and a hedgehog ----

defineSprite("bat_a", [
  "0.....0",
  "20.0.02",
  ".20002.",
  "...0...",
]);
defineSprite("bat_b", [
  "...0...",
  ".20002.",
  "20...02",
  "0.....0",
]);

// A tawny owl, facing out: ear tufts, a pale face, lamplight eyes.
const OWL_TOP = [".0....0.", "0c0000c0", "0cffffc0"];
const OWL_BODY = [
  "0ffbbff0",
  "0cedeec0",
  "0cdedec0",
  "0cedecc0",
  ".0cccc0.",
  "..h00h..",
];
defineSprite("owl_sit", [...OWL_TOP, "0g0ff0g0", ...OWL_BODY]);
defineSprite("owl_blink", [...OWL_TOP, "0bbffbb0", ...OWL_BODY]);
// Looking off to one side.
defineSprite("owl_look", [...OWL_TOP, "0fg0fg00", ...OWL_BODY]);
// Hooting: puffed out, beak open.
defineSprite("owl_hoot", [
  ".0....0.",
  "0c0000c0",
  "0cffffc0",
  "0g0ff0g0",
  "0ffb0ff0",
  "0cefbeec0",
  "0cdedeec0",
  "0cedeecc0",
  ".0ccccc0.",
  "..h00h...",
]);

defineSprite("hog_walk_a", [
  "..00000...",
  ".0cbcbc0..",
  "0cbcbcbd0.",
  "0bababd0d0",
  ".0aaaadd90",
  "..0d..0d..",
]);
defineSprite("hog_walk_b", [
  "..00000...",
  ".0cbcbc0..",
  "0cbcbcbd0.",
  "0bababd0d0",
  ".0aaaadd90",
  "...0dd0...",
]);
// Nose down, snuffling.
defineSprite("hog_sniff", [
  "..00000...",
  ".0cbcbc0..",
  "0cbcbcbd0.",
  "0bababd0d0",
  ".0aaaaddd0",
  "..0d..0d90",
]);
// Curled up in a prickly ball.
defineSprite("hog_ball", [
  "..0000..",
  ".0cbcb0.",
  "0cbcbcb0",
  "0bcbcbc0",
  ".0abab0.",
  "..0000..",
]);

// ---- a herring gull, landed on the market stall ----

const GULL_LEGS = "....h.h....";
defineSprite("gull_stand", [
  "......000..",
  ".....06660.",
  ".....0606gg",
  "00..066660.",
  "0700666660.",
  ".077777760.",
  "..0777760..",
  "...00000...",
  GULL_LEGS,
]);
// Turned to look back over its shoulder.
defineSprite("gull_look", [
  "..000......",
  ".06660.....",
  "gg6060.....",
  ".0666600..0",
  ".06666660070",
  ".077777770.",
  "..0777760..",
  "...00000...",
  GULL_LEGS,
]);
// Head down in a crate (a), and tugging (b).
defineSprite("gull_peck_a", [
  "...........",
  "...........",
  "00.........",
  "07000000...",
  ".07766660..",
  ".0777776600",
  "..07777060.",
  "...00000gg.",
  GULL_LEGS,
]);
defineSprite("gull_peck_b", [
  "...........",
  "...........",
  "00......00.",
  "07000000660",
  ".07766660gg",
  ".07777760..",
  "..0777760..",
  "...00000...",
  GULL_LEGS,
]);
// The fish it makes off with.
defineSprite("gull_catch", [
  "0..000.",
  "00vuuv0",
  "0.0000.",
]);
