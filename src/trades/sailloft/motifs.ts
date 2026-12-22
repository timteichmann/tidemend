// SPDX-FileCopyrightText: 2026 Tim Teichmann
// SPDX-License-Identifier: AGPL-3.0-only
import { clampStage } from "../../core/stages";
import { msg } from "../../engine/i18n";
import { pick, type RngState } from "../../engine/rng";
import { S5 } from "./pictures/s5";
import { S6 } from "./pictures/s6";
import { S7 } from "./pictures/s7";
import { S8 } from "./pictures/s8";
import { S9 } from "./pictures/s9";
import { S10 } from "./pictures/s10";
import { S10_ANIMALS } from "./pictures/s10/animals";
import { S10_GARDEN } from "./pictures/s10/garden";
import { S10_HOME } from "./pictures/s10/home";
import { S10_PLACES } from "./pictures/s10/places";
import { S10_SHORE } from "./pictures/s10/shore";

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
  { id: "heart", name: msg("a heart"), rows: [
    ".i.i.",
    "ikiii",
    "iiiij",
    ".iij.",
    "..j..",
  ] },
  { id: "dinghy", name: msg("a dinghy"), rows: [
    "..6..",
    "..66.",
    ".r666",
    "ccccc",
    ".cbb.",
  ] },
  { id: "star", name: msg("a star"), rows: [
    "..f..",
    ".fgg.",
    "fgggh",
    ".ggh.",
    ".h.h.",
  ] },
  { id: "mug", name: msg("a mug of cocoa"), rows: [
    "bccc.",
    "66sss",
    "6ss.s",
    "6ssrr",
    "rrrr.",
  ] },
  { id: "cottage", name: msg("a cottage"), rows: [
    "..i..",
    ".iij.",
    "iiijj",
    ".dcd.",
    ".dcd.",
  ] },

  // ---- 6x6 ----
  { id: "fish", name: msg("a mackerel"), rows: [
    "..33..",
    ".334.3",
    "3.4443",
    "445553",
    ".555.3",
    "..5...",
  ] },
  { id: "key", name: msg("a brass key"), rows: [
    ".gg...",
    "g.g...",
    ".gh...",
    "..g...",
    "..ghh.",
    "..gh..",
  ] },
  { id: "bell", name: msg("a ship's bell"), rows: [
    "..aa..",
    ".fggg.",
    ".fggh.",
    ".gggh.",
    "gggghh",
    "..hh..",
  ] },
  { id: "mushroom", name: msg("a toadstool"), rows: [
    ".iiii.",
    "i6ii6i",
    "iiiiij",
    "..66..",
    "..6s..",
    ".6sss.",
  ] },
  { id: "bottle", name: msg("a message in a bottle"), rows: [
    "...dd.",
    "...55.",
    "..5f54",
    ".5ff4.",
    "5ff43.",
    ".443..",
  ] },

  // ---- 7x7 ----
  { id: "anchor", name: msg("an anchor"), rows: [
    "...u...",
    "..u.u..",
    "...u...",
    ".uuuuu.",
    "u..u..u",
    "uu.u.uu",
    ".uuuuu.",
  ], mirror: false },
  { id: "gull", name: msg("a gull"), rows: [
    ".......",
    "66...66",
    "r66.66r",
    "..r6r..",
    "...6...",
    "...h...",
    ".......",
  ], mirror: false },
  { id: "shell", name: msg("a scallop shell"), rows: [
    "..kkk..",
    ".kkkkk.",
    "kk.k.kk",
    "kk.k.kk",
    ".kkkkk.",
    "..kkk..",
    "..j.j..",
  ], mirror: false },
  { id: "apple", name: msg("an apple"), rows: [
    "....n..",
    "...bo..",
    ".ii.ii.",
    "ikiiiij",
    "iiiiiij",
    ".iiiij.",
    "..j.j..",
  ] },
  { id: "lantern", name: msg("a ship's lantern"), rows: [
    "...a...",
    "..a.a..",
    ".00000.",
    ".0fgg0.",
    ".0ggh0.",
    ".00000.",
    "..000..",
  ] },

  // ---- 8x8 ----
  { id: "crab", name: msg("a crab"), rows: [
    ".ii..ii.",
    "i.i..i.i",
    ".ii..ii.",
    "..i..i..",
    ".iiiiii.",
    "iikiikii",
    ".iiiiii.",
    "i.j..j.i",
  ], mirror: false },
  { id: "lighthouse", name: msg("a lighthouse"), rows: [
    "...00...",
    "..0gg0..",
    "...ii...",
    "...66...",
    "..iiii..",
    "..6666..",
    ".iiiiii.",
    "88888888",
  ] },
  { id: "lifering", name: msg("a life ring"), rows: [
    "...ii...",
    ".66ii66.",
    ".6j..j6.",
    "iij..jii",
    "iij..jii",
    ".6j..j6.",
    ".66jj66.",
    "...jj...",
  ], mirror: false },
  { id: "whale", name: msg("a little whale"), rows: [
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
  { id: "sailboat", name: msg("a sailboat"), rows: [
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
  { id: "octopus", name: msg("an octopus"), rows: [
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
  { id: "teapot", name: msg("a teapot"), rows: [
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
  { id: "ship", name: msg("a tall ship"), rows: [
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
  { id: "cat", name: msg("the harbour cat"), rows: [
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
  { id: "tower", name: msg("the old lighthouse"), rows: [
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
  { id: "turtle", name: msg("a sea turtle"), rows: [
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

export const MOTIFS: readonly Motif[] = [...CLASSIC, ...S5, ...S6, ...S7, ...S8, ...S9, ...S10, ...S10_SHORE, ...S10_ANIMALS, ...S10_GARDEN, ...S10_HOME, ...S10_PLACES];

/** Sizes of picture each building stage draws from, in the Sail Loft and the Wool Croft alike. */
const STAGE_SIZES: readonly (readonly number[])[] = [[5, 6], [6, 7], [7, 8], [8, 9], [10]];

/** The size of the next picture at `stage`. The very first (`fresh`) is the smallest, to learn on. */
export function sizeAt(rng: RngState, stage: number | undefined, fresh = false): number {
  const sizes = STAGE_SIZES[clampStage(stage) - 1]!;
  return sizes.length === 1 || (fresh && sizes === STAGE_SIZES[0]) ? sizes[0]! : pick(rng, sizes);
}

/** How many past pictures a trade remembers, for `pickMotif`. */
export const RECENT = 200;
/** How many of those keep an heirloom away (heirlooms.ts): there are few, and they should be found. */
export const RECENT_HEIRLOOMS = 10;

/**
 * A picture `size` squares across that `fits` allows and that has not been
 * set out lately: `recent` lists the last ones, newest last. The bigger the
 * choice, the longer a picture stays away: up to half of them. `fits` may be
 * slow, so it is asked only about pictures drawn, not all of them.
 */
export function pickMotif(rng: RngState, size: number, recent: readonly string[], fits: (m: Motif) => boolean = () => true): Motif {
  const all = MOTIFS.filter((m) => m.rows.length === size);
  const late = new Set(recent.slice(-(all.length >> 1)));
  let left = all.filter((m) => !late.has(m.id));
  while (left.length) {
    const m = pick(rng, left);
    if (fits(m)) return m;
    left = left.filter((x) => x !== m);
  }
  return pick(rng, all.filter(fits));
}
