// SPDX-FileCopyrightText: 2026 Tim Teichmann
// SPDX-License-Identifier: AGPL-3.0-only
/**
 * Sprites for the town's dog and cats (pets.ts). All face right and are
 * drawn flipped to go left; their feet stand on the bottom row.
 *
 * The dog is a scruffy sandy terrier with dark ears and a red collar. The
 * cats share one set of shapes in placeholder tones (A light, B base,
 * C shade, W chest), coloured per coat: a ginger and a grey tabby.
 */
import { defineSprite } from "../engine/sprites";

// ---- the dog ----

defineSprite("dog_stand", [
  "..........000...",
  ".0.......0bee0..",
  "0e0.....0bbe0d0.",
  "0d0.....0bdddff0",
  ".0d00000iidddf00",
  ".0eeeeeeeiifff0.",
  ".0dddddddddff0..",
  ".0cdddddddcff0..",
  "..0cc0000cc00...",
  "..0c0....0c0....",
  "..00.....00.....",
]);
defineSprite("dog_walk", [
  "..........000...",
  ".0.......0bee0..",
  "0e0.....0bbe0d0.",
  "0d0.....0bdddff0",
  ".0d00000iidddf00",
  ".0eeeeeeeiifff0.",
  ".0dddddddddff0..",
  ".0cdddddddcff0..",
  ".0cc00000cc0c0..",
  "0c00.....0c00c0.",
  "00.......00..00.",
]);
// Running: stretched out, ears flying back, then gathered up.
defineSprite("dog_run_a", [
  "...........000..",
  "0.........0bee0.",
  "e0......00bbe0d0",
  "0d0000000bbdddff0",
  ".0deeeeeeiiddf00",
  ".0dddddddiifff0.",
  ".0cddddddddff0..",
  "0cc000000cc00c0.",
  "c00.......000.c0",
  "00.............0",
]);
defineSprite("dog_run_b", [
  "................",
  ".........000....",
  "0.......0bee0...",
  "e0.....0bbe0d0..",
  "0d00000bbdddff0.",
  ".0eeeeeiiiddf00.",
  ".0ddddddiifff0..",
  "..0cddddddff0...",
  "...0cc0cc0c0....",
  "...0c00c0c0.....",
  "...00.000.......",
]);
// Nose to the ground, tail up.
defineSprite("dog_sniff", [
  "0...............",
  "e0..............",
  "0d0.............",
  ".0d000000.000...",
  ".0eeeeeeii0bee0.",
  ".0dddddddiibe0d0",
  ".0cdddddddbdddff0",
  "..0cc0000cc0dff00",
  "..0c0....0c00000",
  "..00.....00.....",
]);
// Sitting, tail sweeping the ground (a and b).
defineSprite("dog_sit_a", [
  "......000...",
  ".....0bee0..",
  "....0bbe0d0.",
  "....0bdddff0",
  "...0iidddf00",
  "..0eeiifff0.",
  ".0eddddff0..",
  ".0dddddff0..",
  "0ccdddcff0..",
  "0cc0c0cf0...",
  "000000000...",
]);
defineSprite("dog_sit_b", [
  "......000...",
  ".....0bee0..",
  "....0bbe0d0.",
  "....0bdddff0",
  "...0iidddf00",
  "..0eeiifff0.",
  ".0eddddff0..",
  "00dddddff0..",
  "d0cdddcff0..",
  "0ccc0c0cf0..",
  ".00000000...",
]);
// Scratching an ear with a hind leg (a and b).
defineSprite("dog_scratch_a", [
  "......000...",
  ".....0bee0..",
  "....0bbe0d0.",
  "...00bdddff0",
  "..0c0iidddf00",
  ".0ecciifff0.",
  ".0eddddff0..",
  "0ddddddff0..",
  "0ccdddcff0..",
  "0cc0c0cf0...",
  "000000000...",
]);
defineSprite("dog_scratch_b", [
  "......000...",
  ".....0bee0..",
  "....0bbe0d0.",
  "....0bdddff0",
  "...00iidddf00",
  ".0cc0iifff0.",
  ".0eccddff0..",
  "0ddddddff0..",
  "0ccdddcff0..",
  "0cc0c0cf0...",
  "000000000...",
]);
// Lying down, head up; and curled up asleep.
defineSprite("dog_lie", [
  "...........000..",
  "..........0bee0.",
  ".........0bbe0d0",
  "0........0bdddff0",
  "e0000000.iidddf00",
  "0eeeeeeeeiifff0.",
  "0cdddddddddddc0.",
  "0cccccccccccff0.",
  ".0000000000000..",
]);
defineSprite("dog_sleep", [
  "....00000....",
  "..00eeeee00..",
  ".0eedddddd00.",
  "0edddddd0bbe0",
  "0ddddddiibdd0",
  "0cdddddiiddf0",
  "0ccccccccff00",
  ".00000000000.",
]);
// Digging: front paws in the sand (a and b).
defineSprite("dog_dig_a", [
  "0...............",
  "e0..............",
  "0d0.............",
  ".0d000000.000...",
  ".0eeeeeeii0bee0.",
  ".0dddddddiibe0d0",
  ".0cdddddddbdddff0",
  "..0cc0000c0cdff00",
  "..0c0....0c00000.",
  "..00.....00.0c0..",
]);
defineSprite("dog_dig_b", [
  "0...............",
  "e0..............",
  "0d0.............",
  ".0d000000.000...",
  ".0eeeeeeii0bee0.",
  ".0dddddddiibe0d0",
  ".0cdddddddbdddff0",
  "..0cc00000ccdff00",
  "..0c0....0c00000.",
  "..00......0c0....",
]);
// Barking, mouth open.
defineSprite("dog_bark", [
  "..........000...",
  ".0.......0bee0..",
  "0e0.....0bbe0d0.",
  "0d0.....0bdddff0",
  ".0d00000iiddd000",
  ".0eeeeeeeiidd0j0",
  ".0dddddddddff00.",
  ".0cdddddddcff0..",
  "..0cc0000cc00...",
  "..0c0....0c0....",
  "..00.....00.....",
]);

/** A little z rising over a sleeper. */
defineSprite("pet_z", [
  "6666",
  "..6.",
  ".6..",
  "6666",
]);

// ---- the cats ----

/** The cats' shapes, in placeholder tones. */
const CAT: Record<string, string[]> = {
  sit_a: [
    "....0...0.",
    "...0A0.0A0",
    "...0AAAAA0",
    "...0B0B0B0",
    ".0.0BBkBB0",
    "0A0.0BWB0.",
    "0B0.0BWWB0",
    ".0B0BBWWB0",
    ".0CBBBCWC0",
    "..0000000.",
  ],
  sit_b: [
    "....0...0.",
    "...0A0.0A0",
    "...0AAAAA0",
    "...0B0B0B0",
    "...0BBkBB0",
    "....0BWB0.",
    "....0BWWB0",
    "00.0BBWWB0",
    "0BCCBBCWC0",
    ".00000000.",
  ],
  walk_a: [
    "0.........0.0.",
    "A0.......0A0A0",
    "0B0......0AAAA0",
    ".0B0000000B0BB0",
    "..0AAAAAAABBk0.",
    "..0BBBBBBBWW0..",
    "..0CBBBBBCWC0..",
    "...0C0000C00...",
    "...0C0...0C0...",
    "...00....00....",
  ],
  walk_b: [
    "0.........0.0.",
    "A0.......0A0A0",
    "0B0......0AAAA0",
    ".0B0000000B0BB0",
    "..0AAAAAAABBk0.",
    "..0BBBBBBBWW0..",
    "..0CBBBBBCWC0..",
    "..0C00000C00C0.",
    ".0C0.....0C00C0",
    ".00.......0..00",
  ],
  // Bounding: stretched out, then bunched up.
  run_a: [
    "...........0.0.",
    "00........0A0A0",
    "AB0.......0AAAA0",
    ".0B00000000B0BB0",
    "..0AAAAAAAABBk0.",
    "..0CBBBBBBBWC0..",
    ".0C0000000C00C0.",
    "0C0........0..C0",
    "00.............0",
  ],
  run_b: [
    "...............",
    "........0.0....",
    "0......0A0A0...",
    "A0....0AAAAA0..",
    "0B000.0B0BBB0..",
    ".0AAAA0ABBk0...",
    ".0BBBBBBWW0....",
    "..0CBBCCWC0....",
    "...0C0C0C0.....",
    "...00.0.00.....",
  ],
  // Crouched to pounce, rump up, tail twitching.
  crouch: [
    "..0...........",
    ".0A0..........",
    "..0B0.....0.0.",
    "...0B0000.0A0A0",
    "...0AAAAA0AAAA0",
    "..0BBBBBBBB0B0B0",
    "..0CBBBBBBBBBk0.",
    "..0C0CCCCCCWW0..",
    "..0000000000000.",
  ],
  // Rolled on its back, paws up (a and b).
  roll_a: [
    "...0...0.0...",
    "..0C0.0C0C0..",
    ".0B0.0WWWW00.",
    "0B0.0WWWWWW0.",
    "0B00BBBBBBBA0",
    ".0BBBBBBBB0A0",
    "..0CCCCCCC00.",
    "...0000000...",
  ],
  roll_b: [
    "....0.0..0...",
    "...0C0C00C0..",
    "....0WWWWW0..",
    "00.0WWWWWW0..",
    "0B00BBBBBBBA0",
    ".0BBBBBBBB0A0",
    "..0CCCCCCC00.",
    "...0000000...",
  ],
  // Curled up asleep.
  sleep: [
    "...00000...",
    ".00AAAAA00.",
    "0AABBBB0A00",
    "0BBBBB0AA0A0",
    "0CBBBBBBBBC0",
    "0CCBBBBBCCC0",
    ".0000000000.",
  ],
  // Licking a paw.
  groom: [
    "....0...0.",
    "...0A0.0A0",
    "...0AAAAA0",
    "...0B0B0B0",
    ".0.0BBkBB0",
    "0A0.0BB0B.",
    "0B0.0B0WB0",
    ".0B0BB0WB0",
    ".0CBBBCWC0",
    "..0000000.",
  ],
};

/** Coats: light, base, shade and chest. */
export const COATS = {
  ginger: { A: "g", B: "h", C: "c", W: "f" },
  grey: { A: "7", B: "8", C: "9", W: "6" },
} as const;
export type Coat = keyof typeof COATS;
export const CAT_POSES = Object.keys(CAT);

for (const [coat, k] of Object.entries(COATS)) {
  for (const [pose, rows] of Object.entries(CAT)) {
    defineSprite(`cat_${coat}_${pose}`, rows.map((r) => r.replace(/[ABCW]/g, (ch) => k[ch as keyof typeof k])));
  }
}

// ---- a sparrow on the pier, for the harbour cat to stalk ----

defineSprite("bird_stand", [
  "....000.",
  "...0dd0g",
  "00.0ddd0",
  "0c00ccc0",
  ".0cccff0",
  "..0fff0.",
  "...0.0..",
]);
defineSprite("bird_peck", [
  "........",
  "........",
  "00......",
  "0c0000..",
  ".0ccccd0",
  "..0fff0dg",
  "...0.0.0",
]);
