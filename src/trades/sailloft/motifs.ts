// SPDX-FileCopyrightText: 2026 Tim Teichmann
// SPDX-License-Identifier: AGPL-3.0-only
import { S5 } from "./pictures/s5";
import { S6 } from "./pictures/s6";
import { S7 } from "./pictures/s7";
import { S8 } from "./pictures/s8";
import { S9 } from "./pictures/s9";
import { S10 } from "./pictures/s10";

/**
 * Hand-drawn sail emblems: the first set below, the rest in pictures/ by
 * size. Each row is a string of palette keys, one per square, with "." for
 * plain canvas. The stitched squares are the puzzle;
 * the colours are only shown once the sail is finished.
 *
 * Every motif must be uniquely solvable by line logic (logic.test.ts checks
 * them all), so small changes here can break a picture: run the tests.
 */
export interface Motif {
  id: string;
  /** Shown when revealed: "an anchor". */
  name: string;
  rows: readonly string[];
  /** Set to false for pictures that look wrong mirrored. */
  mirror?: boolean;
}

export const CLASSIC: readonly Motif[] = [
  // ---- 5x5 ----
  { id: "heart", name: "a heart", rows: [
    ".i.i.",
    "ikiii",
    "iiiij",
    ".iij.",
    "..j..",
  ] },
  { id: "dinghy", name: "a dinghy", rows: [
    "..6..",
    "..66.",
    ".r666",
    "ccccc",
    ".cbb.",
  ] },
  { id: "star", name: "a star", rows: [
    "..f..",
    ".fgg.",
    "fgggh",
    ".ggh.",
    ".h.h.",
  ] },
  { id: "mug", name: "a mug of cocoa", rows: [
    "bccc.",
    "66sss",
    "6ss.s",
    "6ssrr",
    "rrrr.",
  ] },
  { id: "cottage", name: "a cottage", rows: [
    "..i..",
    ".iij.",
    "iiijj",
    ".dcd.",
    ".dcd.",
  ] },

  // ---- 6x6 ----
  { id: "fish", name: "a mackerel", rows: [
    "..33..",
    ".334.3",
    "3.4443",
    "445553",
    ".555.3",
    "..5...",
  ] },
  { id: "key", name: "a brass key", rows: [
    ".gg...",
    "g.g...",
    ".gh...",
    "..g...",
    "..ghh.",
    "..gh..",
  ] },
  { id: "bell", name: "a ship's bell", rows: [
    "..aa..",
    ".fggg.",
    ".fggh.",
    ".gggh.",
    "gggghh",
    "..hh..",
  ] },
  { id: "mushroom", name: "a toadstool", rows: [
    ".iiii.",
    "i6ii6i",
    "iiiiij",
    "..66..",
    "..6s..",
    ".6sss.",
  ] },
  { id: "bottle", name: "a message in a bottle", rows: [
    "...dd.",
    "...55.",
    "..5f54",
    ".5ff4.",
    "5ff43.",
    ".443..",
  ] },

  // ---- 7x7 ----
  { id: "anchor", name: "an anchor", rows: [
    "...u...",
    "..u.u..",
    "...u...",
    ".uuuuu.",
    "u..u..u",
    "uu.u.uu",
    ".uuuuu.",
  ], mirror: false },
  { id: "gull", name: "a gull", rows: [
    ".......",
    "66...66",
    "r66.66r",
    "..r6r..",
    "...6...",
    "...h...",
    ".......",
  ], mirror: false },
  { id: "shell", name: "a scallop shell", rows: [
    "..kkk..",
    ".kkkkk.",
    "kk.k.kk",
    "kk.k.kk",
    ".kkkkk.",
    "..kkk..",
    "..j.j..",
  ], mirror: false },
  { id: "apple", name: "an apple", rows: [
    "....n..",
    "...bo..",
    ".ii.ii.",
    "ikiiiij",
    "iiiiiij",
    ".iiiij.",
    "..j.j..",
  ] },
  { id: "lantern", name: "a ship's lantern", rows: [
    "...a...",
    "..a.a..",
    ".00000.",
    ".0fgg0.",
    ".0ggh0.",
    ".00000.",
    "..000..",
  ] },

  // ---- 8x8 ----
  { id: "crab", name: "a crab", rows: [
    ".ii..ii.",
    "i.i..i.i",
    ".ii..ii.",
    "..i..i..",
    ".iiiiii.",
    "iikiikii",
    ".iiiiii.",
    "i.j..j.i",
  ], mirror: false },
  { id: "lighthouse", name: "a lighthouse", rows: [
    "...00...",
    "..0gg0..",
    "...ii...",
    "...66...",
    "..iiii..",
    "..6666..",
    ".iiiiii.",
    "88888888",
  ] },
  { id: "lifering", name: "a life ring", rows: [
    "...ii...",
    ".66ii66.",
    ".6j..j6.",
    "iij..jii",
    "iij..jii",
    ".6j..j6.",
    ".66jj66.",
    "...jj...",
  ], mirror: false },
  { id: "whale", name: "a little whale", rows: [
    "......5.",
    ".3333.55",
    "333333.5",
    "36333333",
    "33333333",
    ".555553.",
    "..555...",
    "........",
  ] },

  // ---- 9x9 ----
  { id: "sailboat", name: "a sailboat", rows: [
    "....i....",
    "....0....",
    "...60s...",
    "..660ss..",
    ".6660sss.",
    "....0....",
    "ccccccccc",
    ".cbbbbbc.",
    "..44444..",
  ] },
  { id: "octopus", name: "an octopus", rows: [
    "...lll...",
    "..lllll..",
    ".llklkll.",
    ".l6ll6ll.",
    ".lllllll.",
    "..lllll..",
    ".l.l.l.l.",
    "l..l.l..l",
    ".l.m.m.l.",
  ], mirror: false },
  { id: "teapot", name: "a teapot", rows: [
    "....i....",
    "...iii...",
    "..kkkk...",
    "i.kkkkk.k",
    "iikkkkkkk",
    ".ikkkkkk.",
    "..jjjjj..",
    "...jjj...",
    ".........",
  ] },

  // ---- 10x10 ----
  { id: "ship", name: "a tall ship", rows: [
    "....i.....",
    "...60.6...",
    "..660.66..",
    ".6660.666.",
    "..660.66..",
    ".6660.666.",
    "....0.0...",
    "cccccccccc",
    ".cbbbbbbc.",
    "4.444444.4",
  ] },
  { id: "cat", name: "the harbour cat", rows: [
    ".h......h.",
    ".hh....hh.",
    ".hhhhhhhh.",
    "hh0hhhh0hh",
    "hhhhkkhhhh",
    ".hhhhhhhh.",
    "..hhhhhh..",
    ".hhhhhhhhh",
    ".hhhhhhh.h",
    ".hh.hh.hh.",
  ] },
  { id: "tower", name: "the old lighthouse", rows: [
    "....00....",
    "...0gg0...",
    "..000000..",
    "...i66i...",
    "...iiii...",
    "...6666...",
    "..iiiiii..",
    "..666666..",
    ".iiiiiiii.",
    "8888888888",
  ] },
  { id: "turtle", name: "a sea turtle", rows: [
    "..........",
    "..o....o..",
    "...nnnn...",
    "oonppppnoo",
    ".nppnnppn.",
    ".npnppnpn.",
    "oonppppnoo",
    "...nnnn...",
    "..o.oo.o..",
    "....oo....",
  ], mirror: false },
];

export const MOTIFS: readonly Motif[] = [...CLASSIC, ...S5, ...S6, ...S7, ...S8, ...S9, ...S10];
