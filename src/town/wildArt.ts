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
