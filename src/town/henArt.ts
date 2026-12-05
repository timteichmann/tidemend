// SPDX-FileCopyrightText: 2026 Tim Teichmann
// SPDX-License-Identifier: AGPL-3.0-only
/**
 * Sprites for the croft's hens and rooster (hens.ts). All face right and are
 * drawn flipped to go left; their feet stand on the bottom row.
 *
 * The hens share one set of shapes in placeholder tones (A light, B base,
 * C shade), coloured per hen: a brown one, a grey one and a white one.
 * Combs and wattles are brick, beaks and legs lamplight.
 */
import { defineSprite } from "../engine/sprites";

const HEN: Record<string, string[]> = {
  stand: [
    "......0i...",
    ".....0AA0..",
    "0....0A0Ag.",
    "A0..0AAAi..",
    "0A00ABBB0..",
    "0BAAABBBB0.",
    ".0CBBBBBC0.",
    "..0CCCCC0..",
    "...0g.g0...",
  ],
  walk_a: [
    "......0i...",
    ".....0AA0..",
    "0....0A0Ag.",
    "A0..0AAAi..",
    "0A00ABBB0..",
    "0BAAABBBB0.",
    ".0CBBBBBC0.",
    "..0CCCCC0..",
    "..0g...g0..",
  ],
  walk_b: [
    "...........",
    "......0i...",
    "0....0AA0..",
    "A0...0A0Ag.",
    "0A00AAAAi..",
    "0BAAABBBB0.",
    ".0CBBBBBC0.",
    "..0CCCCC0..",
    "....0gg0...",
  ],
  // Head down, pecking at the ground (a), and coming up (b).
  peck_a: [
    "...........",
    "...........",
    "0..........",
    "A0.........",
    "0A0000.....",
    "0BAAABB00..",
    ".0CBBBBAA0.",
    "..0CCCC0A0i",
    "...0g.g0.ig",
  ],
  peck_b: [
    "...........",
    "...........",
    "0..........",
    "A0.....0i..",
    "0A000.0AA0.",
    "0BAAAB0A0Ag",
    ".0CBBBBBAi.",
    "..0CCCCC0..",
    "...0g.g0...",
  ],
  // Scratching at the ground, one foot back (a) and down (b).
  scratch_a: [
    "......0i...",
    ".....0AA0..",
    "0....0A0Ag.",
    "A0..0AAAi..",
    "0A00ABBB0..",
    "0BAAABBBB0.",
    ".0CBBBBBC0.",
    "..0CCCCC0..",
    ".g0.0g0....",
  ],
  scratch_b: [
    "......0i...",
    ".....0AA0..",
    "0....0A0Ag.",
    "A0..0AAAi..",
    "0A00ABBB0..",
    "0BAAABBBB0.",
    ".0CBBBBBC0.",
    "..0CCCCC0..",
    "...0g.g0...",
  ],
  // Flapping off in a fluster: wings up (a) and down (b).
  flap_a: [
    "..0A0.0i...",
    ".0AA00AA0..",
    "0A0A00A0Ag.",
    "A0A0AAAAi..",
    "0A0AABBB0..",
    "0BAAABBBB0.",
    ".0CBBBBBC0.",
    "..0CCCCC0..",
    "..0g...g0..",
  ],
  flap_b: [
    "......0i...",
    ".....0AA0..",
    "0....0A0Ag.",
    "A0..0AAAi..",
    "0A00ABBB0..",
    "0AAAAABBB0.",
    "0AAAABBBC0.",
    "0A0CCCCC0..",
    ".0..0gg0...",
  ],
};

/** Hens' feathers: light, base and shade. */
export const HENS = {
  brown: { A: "d", B: "c", C: "b" },
  grey: { A: "s", B: "r", C: "8" },
  white: { A: "6", B: "s", C: "r" },
} as const;
export type Hen = keyof typeof HENS;
export const HEN_POSES = Object.keys(HEN);

for (const [hen, k] of Object.entries(HENS)) {
  for (const [pose, rows] of Object.entries(HEN)) {
    defineSprite(`hen_${hen}_${pose}`, rows.map((r) => r.replace(/[ABC]/g, (ch) => k[ch as keyof typeof k])));
  }
}

// The rooster: copper and brick, with a tall comb and a dark sickle tail.
const ROOSTER: Record<string, string[]> = {
  stand: [
    ".......0ii..",
    "......0iii0.",
    "..00..0hh0..",
    ".0nn0.0h0hg.",
    "0n0.n0hhhi..",
    "0n..0hhhi0..",
    "0n0hhiiih0..",
    ".0nhiiiiii0.",
    "..0iaiiiia0.",
    "...0aaaaa0..",
    "....0g.g0...",
    "....0g.g0...",
  ],
  walk_a: [
    ".......0ii..",
    "......0iii0.",
    "..00..0hh0..",
    ".0nn0.0h0hg.",
    "0n0.n0hhhi..",
    "0n..0hhhi0..",
    "0n0hhiiih0..",
    ".0nhiiiiii0.",
    "..0iaiiiia0.",
    "...0aaaaa0..",
    "...0g...g0..",
    "...0g...g0..",
  ],
  walk_b: [
    "............",
    ".......0ii..",
    "..00..0iii0.",
    ".0nn0.0hh0..",
    "0n0.n00h0hg.",
    "0n..0hhhhi..",
    "0n0hhiiih0..",
    ".0nhiiiiii0.",
    "..0iaiiiia0.",
    "...0aaaaa0..",
    ".....0gg0...",
    ".....0g0....",
  ],
  peck_a: [
    "............",
    "............",
    "..00........",
    ".0nn0.......",
    "0n0.n0......",
    "0n..0000....",
    "0n0hhiihh0..",
    ".0nhiiiihhh0",
    "..0iaiiii0h0",
    "...0aaaaa0ii",
    "....0g.g0.ig",
    "....0g.g0...",
  ],
  peck_b: [
    "............",
    "............",
    "..00....0ii.",
    ".0nn0..0iii0",
    "0n0.n0.0hh0.",
    "0n..0hh0h0hg",
    "0n0hhiihhhi.",
    ".0nhiiiiii0.",
    "..0iaiiiia0.",
    "...0aaaaa0..",
    "....0g.g0...",
    "....0g.g0...",
  ],
  // Head thrown back, beak open: cock-a-doodle-doo.
  crow: [
    "......0ii...",
    ".....0iii0g.",
    "..00.0hhh0..",
    ".0nn00h0h0g.",
    "0n0.n0hhh0..",
    "0n..0hhhi0..",
    "0n0hhiiih0..",
    ".0nhiiiiii0.",
    "..0iaiiiia0.",
    "...0aaaaa0..",
    "....0g.g0...",
    "....0g.g0...",
  ],
  flap_a: [
    ".......0ii..",
    "...0h00iii0.",
    "..0hh00hh0..",
    ".0h0h00h0hg.",
    "0n0h0hhhhi..",
    "0n0hhhhhi0..",
    "0n0hhiiih0..",
    ".0nhiiiiii0.",
    "..0iaiiiia0.",
    "...0aaaaa0..",
    "...0g...g0..",
    "...0g...g0..",
  ],
  flap_b: [
    ".......0ii..",
    "......0iii0.",
    "..00..0hh0..",
    ".0nn0.0h0hg.",
    "0n0.n0hhhi..",
    "0n..0hhhi0..",
    "0n0hhhhhh0..",
    "0hhhhhiiii0.",
    "0hhhaiiiia0.",
    "0h00aaaaa0..",
    ".0...0gg0...",
    ".....0g0....",
  ],
};
export const ROOSTER_POSES = Object.keys(ROOSTER);
for (const [pose, rows] of Object.entries(ROOSTER)) defineSprite(`rooster_${pose}`, rows);
