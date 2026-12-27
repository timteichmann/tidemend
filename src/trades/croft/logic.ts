// SPDX-FileCopyrightText: 2026 Tim Teichmann
// SPDX-License-Identifier: AGPL-3.0-only
/**
 * Wool Croft (unravelling) rules, free of any rendering so they can be tested.
 *
 * Every order is an old knitted picture to unpick: a square of stitches, one
 * palette colour each, with no gaps. Each stage of the croft brings bigger
 * pictures; from the middle stage on the motif is knitted at double size, two
 * by two stitches per square of its drawing. Around the motif the ground is
 * plain or woven from two or more wools (stripes, checks, dots...), sometimes
 * inside a border. Later motifs are outlined in a wool of their own, and their
 * biggest colours knitted two-tone in a second wool. All wools of a picture
 * are easy to tell apart (see APART). Below it is a basket of
 * spools in a few columns; only the front spool of a column can be taken. Each spool has one
 * colour and holds a fixed number of stitches.
 *
 * Taking a spool puts it on the winder, which has a few slots. A spool on the
 * winder pulls *free* stitches of its colour, one at a time: a stitch is free
 * when it lies on the picture's edge or next to a stitch that is already
 * wound (every wound stitch was free, so that hole is open to the outside).
 * Pulling one can free the stitches behind it, so the picture comes apart
 * from the outside in. A full spool leaves the winder; a spool that finds
 * nothing of its colour waits and carries on as soon as its colour comes
 * free. When every slot holds a spool that cannot wind, the player is stuck:
 * undo (a few per picture) or start the picture again.
 *
 * Winding is deterministic, so the play state is just the list of columns
 * tapped (`moves`), replayed from the puzzle. That keeps saves small and
 * makes undo and restart exact.
 *
 * Every puzzle is solvable: the generator deals spools into the columns at
 * random and keeps only deals that `solve` (an exact search) can unravel,
 * storing the winning taps as `solution` (saved puzzles are checked by
 * replaying it). Among such deals it picks the one whose share of failed
 * sensible-but-short-sighted playouts is closest to the target difficulty
 * for the player's progress (see `stageFor`). As the player gets on, more
 * baskets are "tight": they need every slot at once, which is what traps a
 * player who thinks ahead (random deals hardly ever do).
 */
import { msg } from "../../engine/i18n";
import { REWARD_SCALE, type Bundle, type ResourceId, parseBundle } from "../../core/resources";
import { PALETTE, colorDistance, isPaletteKey, type PaletteKey } from "../../engine/palette";
import { nextRandom, pick, randInt, type RngState } from "../../engine/rng";
import { rampAt, rampBelow } from "../stage";
import { RECENT, RECENT_HEIRLOOMS, pickMotif, sizeAt, type Motif } from "../sailloft/motifs";
import { isHeirloom, maybeHeirloom } from "../heirlooms";
import { countOf, savedState } from "../saved";
import { payOf } from "../pay";
import { orderReward, pickOther } from "../orders";

export const MIN_SIZE = 7;
export const MAX_SIZE = 24;
const MIN_SLOTS = 3;
const MAX_SLOTS = 5;
const MAX_COLUMNS = 4;
/** Spools shown per basket column; the ones behind stay hidden until they move up. */
export const VISIBLE = 3;
/** Undos per picture; starting the picture again refills them. */
export const UNDOS = 3;

/** Villagers whose old knits get unravelled. */
export const PATRONS = ["Tove", "Nell", "Bram", "Pip", "Marisol", "Odalys", "Wynn", "Ada", "Kofi", "Ruth", "Ivo", "Saoirse"] as const;
export const GARMENTS = [msg("jumper"), msg("scarf"), msg("tea cosy"), msg("cushion"), msg("blanket"), msg("mittens"), msg("wall hanging"), msg("bobble hat"), msg("cardigan"), msg("shawl")] as const;

/** Off-trade resources the croft yields as a trickle (soft interdependence): dye plants and odds and ends. */
export const TRICKLE: readonly ResourceId[] = ["herbs", "goods"];

/** Wool shades a picture's background and border can be knitted in. */
export const WOOLS: readonly PaletteKey[] = ["f", "s", "6", "5", "4", "3", "2", "p", "o", "n", "k", "i", "j", "l", "m", "g", "h", "e", "7", "u"];

/** How far apart any two wools of a picture are at least (see colorDistance), so they are easy to tell apart. */
export const APART = 12;
/** The same for the two wools of a two-tone colour, which lie stitch by stitch, wherever the palette allows. */
const TONES_APART = 16;
/** Wools in a picture at most: the palette has only 13 colours that are all APART. */
export const MAX_WOOLS = 10;

export interface Spool {
  /** Palette key of the yarn. */
  c: PaletteKey;
  /** Stitches it holds. */
  n: number;
}

export interface Puzzle {
  /** Motif id (for avoiding repeats). */
  motif: string;
  /** What the picture shows: "a gull". */
  name: string;
  patron: string;
  garment: string;
  /** The picture, one string per row, a palette key per stitch. */
  rows: string[];
  /** The basket, front spool first in each column. */
  columns: Spool[][];
  slots: number;
  /** Columns to tap, in order, that unravel the whole picture. */
  solution: number[];
  reward: Bundle;
}

export interface CroftState extends RngState {
  puzzle: Puzzle;
  /** Columns tapped so far on this picture. */
  moves: number[];
  undosLeft: number;
  /** Pictures finished so far. */
  solved: number;
  /** The building's stage (1..5), set by the scene; difficulty follows it (see STAGE_AT). */
  stage?: number;
  /** Recently used motif ids, newest last. */
  recent: string[];
}

// ---- play ----

/** A spool on the winder. `id` is its place in the basket (column * 100 + depth), stable for animation. */
export interface Wound extends Spool {
  id: number;
  got: number;
}

/** The state of a picture in progress, rebuilt from the moves. */
export interface Play {
  size: number;
  /** Remaining stitches, row-major; null once wound. */
  grid: (PaletteKey | null)[];
  /** Spools taken from each column so far. */
  taken: number[];
  slots: (Wound | null)[];
  /** Per slot: when it was last emptied, as spools taken * 4096 + round (-1: never held one). */
  freed: number[];
  /** Stitches still in the picture. */
  left: number;
  /**
   * Free stitches of each colour (see isFree), in the order spools pull them
   * (see nextStitch), kept up to date by `wind` so a spool need not search
   * the picture.
   */
  free: Map<PaletteKey, number[]>;
}

/** One step of winding: in `round`, the spool in `slot` pulled `cell` (or, with `full`, left the winder). */
export interface WindStep {
  round: number;
  slot: number;
  cell: number;
  full?: boolean;
}

export function startPlay(p: Puzzle): Play {
  const size = p.rows.length;
  const grid: (PaletteKey | null)[] = [];
  for (const row of p.rows) for (const ch of row) grid.push(ch as PaletteKey);
  const play: Play = { size, grid, taken: p.columns.map(() => 0), slots: new Array<Wound | null>(p.slots).fill(null), freed: new Array<number>(p.slots).fill(-1), left: grid.length, free: new Map() };
  for (let i = 0; i < grid.length; i++) if (isFree(play, i)) addFree(play, i);
  return play;
}

function addFree(play: Play, i: number): void {
  const c = play.grid[i]!;
  const cells = play.free.get(c);
  if (!cells) {
    play.free.set(c, [i]);
    return;
  }
  const rank = ringRank(play.size);
  let lo = 0;
  let hi = cells.length;
  while (lo < hi) {
    const mid = (lo + hi) >> 1;
    if (rank[cells[mid]!]! < rank[i]!) lo = mid + 1;
    else hi = mid;
  }
  cells.splice(lo, 0, i);
}

/** Wind stitch `i`, which must be free: the stitches next to it come free too. */
function pull(play: Play, i: number): void {
  const { size, grid } = play;
  const r = Math.floor(i / size);
  const c = i % size;
  // The neighbours (above, below, left, right) still in the picture and not free yet come free once
  // `i` is gone. Worked out before it goes, as before; without temporary arrays, as the picture
  // makers search through many thousands of pulls.
  const up = r > 0 && grid[i - size] !== null && !isFree(play, i - size);
  const down = r < size - 1 && grid[i + size] !== null && !isFree(play, i + size);
  const left = c > 0 && grid[i - 1] !== null && !isFree(play, i - 1);
  const right = c < size - 1 && grid[i + 1] !== null && !isFree(play, i + 1);
  const cells = play.free.get(grid[i]!)!;
  cells.splice(cells.indexOf(i), 1);
  grid[i] = null;
  play.left--;
  if (up) addFree(play, i - size);
  if (down) addFree(play, i + size);
  if (left) addFree(play, i - 1);
  if (right) addFree(play, i + 1);
}

/** Rings from the outside: 0 on the edge. Stitches are pulled outermost first. */
export function depthOf(size: number, i: number): number {
  const r = Math.floor(i / size);
  const c = i % size;
  return Math.min(r, c, size - 1 - r, size - 1 - c);
}

export function isFree(play: Play, i: number): boolean {
  const { size, grid } = play;
  if (grid[i] === null) return false;
  const r = Math.floor(i / size);
  const c = i % size;
  if (r === 0 || c === 0 || r === size - 1 || c === size - 1) return true;
  return grid[i - 1] === null || grid[i + 1] === null || grid[i - size] === null || grid[i + size] === null;
}

/** Each cell's place when a picture `size` across is taken outermost ring first, in reading order within a ring. */
const ringRanks = new Map<number, Int32Array>();
function ringRank(size: number): Int32Array {
  let rank = ringRanks.get(size);
  if (!rank) {
    const order = Array.from({ length: size * size }, (_, i) => i);
    order.sort((a, b) => depthOf(size, a) - depthOf(size, b) || a - b);
    rank = new Int32Array(order.length);
    order.forEach((i, k) => (rank![i] = k));
    ringRanks.set(size, rank);
  }
  return rank;
}

/** The free stitch of colour `c` a spool would pull next (outermost, then reading order), or -1. */
function nextStitch(play: Play, c: PaletteKey): number {
  return play.free.get(c)?.[0] ?? -1;
}

/** Colours with at least one free stitch. */
export function freeColors(play: Play): Set<PaletteKey> {
  const out = new Set<PaletteKey>();
  for (const [c, cells] of play.free) if (cells.length > 0) out.add(c);
  return out;
}

/**
 * Let every spool on the winder pull what it can, in rounds: each round, each
 * spool (by slot) pulls one stitch, and spools that are full leave at the end
 * of the round. Stops when nothing can move. Returns the steps, for animation.
 */
export function wind(play: Play): WindStep[] {
  const steps: WindStep[] = [];
  const moves = play.taken.reduce((a, b) => a + b, 0);
  for (let round = 0; ; round++) {
    let moved = false;
    play.slots.forEach((sp, slot) => {
      if (!sp || sp.got >= sp.n) return;
      const i = nextStitch(play, sp.c);
      if (i < 0) return;
      pull(play, i);
      sp.got++;
      moved = true;
      steps.push({ round, slot, cell: i });
    });
    play.slots.forEach((sp, slot) => {
      if (sp && sp.got >= sp.n) {
        play.slots[slot] = null;
        play.freed[slot] = moves * 4096 + round;
        steps.push({ round, slot, cell: -1, full: true });
      }
    });
    if (!moved) return steps;
  }
}

/** The front spool of a column, or null if it is empty. */
export function frontOf(p: Puzzle, play: Play, col: number): Spool | null {
  return p.columns[col]?.[play.taken[col]!] ?? null;
}

/**
 * The slot the next spool goes to: the one that has been empty longest, so a
 * spool that just filled has time to leave before its slot is used again.
 * -1 if the winder is full.
 */
export function freeSlot(play: Play): number {
  let best = -1;
  play.slots.forEach((sp, k) => {
    if (!sp && (best < 0 || play.freed[k]! < play.freed[best]!)) best = k;
  });
  return best;
}

/** Why a column cannot be tapped right now, or null if it can. */
export function cannotTake(p: Puzzle, play: Play, col: number): "empty" | "full" | "done" | null {
  if (play.left === 0) return "done";
  if (!frontOf(p, play, col)) return "empty";
  if (freeSlot(play) < 0) return "full";
  return null;
}

/** Put a column's front spool on the winder and wind. Returns the steps, or null if it cannot be taken. */
export function take(p: Puzzle, play: Play, col: number): { slot: number; steps: WindStep[] } | null {
  if (cannotTake(p, play, col)) return null;
  const sp = frontOf(p, play, col)!;
  const slot = freeSlot(play);
  play.slots[slot] = { c: sp.c, n: sp.n, got: 0, id: col * 100 + play.taken[col]! };
  play.taken[col]!++;
  return { slot, steps: wind(play) };
}

export const isDone = (play: Play): boolean => play.left === 0;

/** Every slot holds a spool and none of them can pull anything: only undo or a restart helps. */
export function isStuck(play: Play): boolean {
  return play.left > 0 && freeSlot(play) < 0;
}

/** Replay `moves` from the start. Stops at the first move that cannot be made, returning how many were valid. */
export function replay(p: Puzzle, moves: readonly number[]): { play: Play; valid: number } {
  const play = startPlay(p);
  let valid = 0;
  for (const col of moves) {
    if (!take(p, play, col)) break;
    valid++;
  }
  return { play, valid };
}

// ---- the player's actions on saved state ----

export function currentPlay(s: CroftState): Play {
  return replay(s.puzzle, s.moves).play;
}

/** Tap a column: records the move and returns the steps, or null if it cannot be taken. */
export function tapColumn(s: CroftState, play: Play, col: number): { slot: number; steps: WindStep[] } | null {
  const r = take(s.puzzle, play, col);
  if (r) s.moves.push(col);
  return r;
}

/** Take back the last spool. Returns the rebuilt play, or null if there is nothing to undo or no undos are left. */
export function undo(s: CroftState): Play | null {
  if (s.moves.length === 0 || s.undosLeft <= 0) return null;
  s.moves.pop();
  s.undosLeft--;
  return currentPlay(s);
}

/** Start the picture again from the full basket, with fresh undos. */
export function restart(s: CroftState): Play {
  s.moves = [];
  s.undosLeft = UNDOS;
  return currentPlay(s);
}

// ---- difficulty ----

/** How one picture is made, from the player's progress. */
export interface Stage {
  /** Stitches each way per square of the drawing (1 or 2): later motifs are knitted at double size. */
  scale: number;
  /** Stitches of ground and border around the motif. */
  pad: number;
  /** Ground patterns and border styles to pick from. */
  grounds: readonly Ground[];
  /** Wools a patterned ground weaves together (2..4). */
  weave: number;
  /** Motif colours (the biggest first) knitted two-tone, in stripes or checks of a second wool. */
  split: number;
  /** Chance the motif is outlined in a wool of its own. */
  outline: number;
  borders: readonly Border[];
  columns: number;
  slots: number;
  /** Rough number of stitches a spool holds: bigger pictures are cut into more spools. */
  stitches: number;
  /** Share of sensible random playouts that should get stuck. */
  target: number;
  /** Cloth paid for the picture, before REWARD_SCALE. */
  cloth: number;
  /**
   * Share of pictures whose basket needs every slot: at some point all but
   * one hold a spool that has to wait. Those trap a player who only thinks a
   * spool or two ahead.
   */
  tight: number;
  /** For those: share of playouts thinking two spools ahead that should get stuck. */
  trap: number;
}

/**
 * How a picture is made at point `t` of the old progress ramp (pictures
 * finished). A few gentle pictures to learn on, then it grows on all fronts:
 * bigger pictures, patterned grounds and borders in more wools, more and
 * smaller spools, fewer slots, deals that trap a careless player more often,
 * and more tight baskets that trap a thoughtful one. Three columns at most:
 * more choice only makes it easier.
 */
export function stageFor(t: number): Stage {
  const at = <T>(ladder: readonly T[]) => ladder[Math.min(t, ladder.length - 1)]!;
  return {
    // With the sizes `sizeAt` gives: pictures 9 to 10, 10 to 11, 18 to 20, 20 to 22 and 24 stitches across at the building stages (see STAGE_AT).
    scale: at([1, 1, 1, 1, 1, 1, 2]),
    pad: 2,
    grounds: at([["plain"], ["plain"], ["plain", "rows", "cols"], ["plain", "rows", "cols", "halves"], GROUNDS, GROUNDS, GROUNDS, GROUNDS.slice(1)]),
    weave: at([2, 2, 2, 2, 2, 2, 2, 3, 3, 3, 3, 3, 4]),
    split: at([0, 0, 0, 0, 0, 1, 1, 1, 1, 1, 2, 2, 2, 2, 3]),
    outline: at([0, 0, 0, 0, 0, 0, 0.3, 0.3, 0.4, 0.4, 0.5, 0.5, 0.6]),
    borders: at([["none"], ["none"], ["none"], ["none", "ring"], ["none", "ring", "stripes"], BORDERS]),
    columns: at([2, 2, 3]),
    slots: at([5, 5, 5, 4, 4, 4, 3]),
    // What spools held when pictures were smaller, so bigger pictures take more of them.
    stitches: at([7, 6, 7, 7, 11, 10, 11, 10, 10, 12, 10, 9, 9, 10, 9, 9, 9, 8]),
    // What the smaller pictures of earlier versions paid, so bigger ones do not change the economy.
    cloth: at([3, 3, 4, 7, 8, 8, 9, 10, 10, 12, 11, 11, 11, 12]),
    target: at([0, 0.03, 0.08, 0.12, 0.15, 0.2, 0.25, 0.3, 0.35, 0.4, 0.45, 0.5, 0.55, 0.6, 0.6, 0.65, 0.7, 0.8]),
    tight: at([0, 0, 0, 0.3, 0.4, 0.5, 0.5, 0.6, 0.6, 0.7, 0.7, 0.8]),
    trap: at([0, 0, 0, 0.2, 0.2, 0.25, 0.3, 0.3, 0.35, 0.4, 0.4, 0.45, 0.5]),
  };
}

/** Where on the old progress ramp each building stage plays. */
export const STAGE_AT: readonly number[] = [0, 3, 6, 10, 17];

/** The ramp point of the next picture: the croft's stage, and every fourth picture a breather from the stage below. */
export function rampFor(s: CroftState): number {
  return s.solved % 4 === 3 ? rampBelow(STAGE_AT, s.stage) : rampAt(STAGE_AT, s.stage);
}

// ---- pictures ----

/** Square knitted picture: the motif in the middle, `pad` stitches of `around` all round it. */
export function knit(m: readonly string[], pad: number, around: (r: number, c: number, size: number) => PaletteKey): string[] {
  const size = m.length + pad * 2;
  const rows: string[] = [];
  for (let r = 0; r < size; r++) {
    let row = "";
    for (let c = 0; c < size; c++) {
      const ch = m[r - pad]?.[c - pad];
      row += ch === undefined || ch === "." ? around(r, c, size) : ch;
    }
    rows.push(row);
  }
  return rows;
}

/**
 * Patterns the ground (the stitches around the motif) is knitted in. All but
 * plain weave two or more wools together, so their spools have to work side
 * by side.
 */
const GROUNDS = ["plain", "rows", "cols", "halves", "check", "diag", "dots"] as const;
export type Ground = (typeof GROUNDS)[number];
/** Borders round the edge: a ring, two rings, or a ring striped in two wools. */
const BORDERS = ["none", "ring", "double", "stripes"] as const;
type Border = (typeof BORDERS)[number];

/**
 * The ground's wool at a stitch, from its wools and a variant (stripe width,
 * split or dot spacing). Stripes cycle through all the wools, halves become
 * bands; checks and dots keep the first wool as the ground and take turns
 * with the others, row by row, for the accent squares or dots.
 */
export function groundAt(g: Ground, wools: readonly PaletteKey[], v: number, r: number, c: number, size: number): PaletteKey {
  const n = wools.length;
  const w = v + 1;
  const accent = (k: number) => wools[n === 1 ? 0 : 1 + (k % (n - 1))]!;
  switch (g) {
    case "plain":
      return wools[0]!;
    case "rows":
      return wools[Math.floor(r / w) % n]!;
    case "cols":
      return wools[Math.floor(c / w) % n]!;
    case "check":
      return (Math.floor(r / w) + Math.floor(c / w)) % 2 === 0 ? wools[0]! : accent(Math.floor(r / w));
    case "diag":
      return wools[Math.floor((r + c) / w) % n]!;
    case "halves":
      // Left to right, or from one corner across to the other.
      return wools[v === 0 ? Math.floor((c * n) / size) : Math.floor(((r + c + 1) * n) / (2 * size))]!;
    case "dots":
      // A dot every other stitch, or a sparser staggered one.
      if (v === 0) return r % 2 === 1 && c % 2 === 1 ? accent((r + c) / 2 - 1) : wools[0]!;
      return (r % 4 === 1 && c % 4 === 1) || (r % 4 === 3 && c % 4 === 3) ? accent(Math.floor(r / 2)) : wools[0]!;
  }
}

/** Border rings a border style takes. */
const borderRings = (b: Border): number => (b === "none" ? 0 : b === "double" ? 2 : 1);

/** Whether wool `k` is easy to tell from all of `taken`. */
const isApart = (k: PaletteKey, taken: Iterable<PaletteKey>): boolean => [...taken].every((t) => colorDistance(k, t) >= APART);

/** The colours of `from` that can join `taken`, or none if the picture has all the wools it may. */
const freeWools = (from: readonly PaletteKey[], taken: ReadonlySet<PaletteKey>): PaletteKey[] =>
  taken.size >= MAX_WOOLS ? [] : from.filter((k) => isApart(k, taken));

/** How unlike two colours are to someone naming them: a lighter or darker green is still a green, so mostly hue. */
const unlike = (a: PaletteKey, b: PaletteKey): number => colorDistance(a, b, 0.4);

/** The one of `keys` that looks most like `c`, or null if there are none. */
const nearestTo = (c: PaletteKey, keys: readonly PaletteKey[]): PaletteKey | null =>
  keys.reduce<PaletteKey | null>((best, k) => (best === null || unlike(k, c) < unlike(best, c) ? k : best), null);

/** A random wool that is easy to tell from all of `taken`, which it joins; null if there is none left. */
function pickWool(rng: RngState, taken: Set<PaletteKey>): PaletteKey | null {
  const free = freeWools(WOOLS, taken);
  if (free.length === 0) return null;
  const w = pick(rng, free);
  taken.add(w);
  return w;
}

const ALL_COLORS = Object.keys(PALETTE) as PaletteKey[];

/**
 * Motif `m` with its colours easy to tell apart: from the biggest colour down,
 * one too close to those before it becomes the most similar colour that is not.
 */
export function spreadColors(m: readonly string[]): string[] {
  const counts = colorCounts(m.map((row) => row.replaceAll(".", "")));
  const to = new Map<string, PaletteKey>();
  const taken = new Set<PaletteKey>();
  for (const [c] of [...counts].sort((a, b) => b[1] - a[1])) {
    const w = nearestTo(c, freeWools(ALL_COLORS, taken)) ?? c;
    to.set(c, w);
    taken.add(w);
  }
  return m.map((row) => [...row].map((ch) => to.get(ch) ?? ch).join(""));
}

export const flipRows = (rows: readonly string[]): string[] => rows.map((r) => [...r].reverse().join(""));

/** Patterns a two-tone motif colour is knitted in, from motif-local row and column. */
const TWO_TONES: readonly ((r: number, c: number) => boolean)[] = [
  (r) => r % 2 === 1,
  (_, c) => c % 2 === 1,
  (r, c) => (r + c) % 2 === 1,
  (r) => r % 4 >= 2,
];

/**
 * Knit the `n` biggest colours of motif `m` two-tone: every other stitch of
 * a pattern in a second wool, the most similar one that is still easy to tell
 * from all others (so the picture still reads). Colours are only split if
 * there is such a wool and both keep stitches. Adds the new wools to `used`.
 */
export function twoTone(rng: RngState, m: readonly string[], n: number, used: Set<PaletteKey>): string[] {
  const counts = colorCounts(m.map((row) => row.replaceAll(".", "")));
  const big = [...counts.entries()].filter(([, k]) => k >= 4).sort((a, b) => b[1] - a[1]).slice(0, Math.max(0, n));
  let rows = [...m];
  for (const [c] of big) {
    const tone = pick(rng, TWO_TONES);
    const out = rows.map((row, r) => [...row].map((ch, x) => (ch === c && tone(r, x) ? "*" : ch)).join(""));
    const stars = out.join("").split("*").length - 1;
    if (stars === 0 || stars === counts.get(c)) continue;
    const free = freeWools(ALL_COLORS, used);
    const w = nearestTo(c, free.filter((k) => colorDistance(k, c) >= TONES_APART)) ?? nearestTo(c, free);
    if (w === null) break;
    used.add(w);
    rows = out.map((row) => row.replaceAll("*", w));
  }
  return rows;
}

/** Whether ground stitch (r, c) of motif `m` (local coordinates, may lie outside) touches a motif stitch side on. */
const nextToMotif = (m: readonly string[], r: number, c: number): boolean =>
  [[r - 1, c], [r + 1, c], [r, c - 1], [r, c + 1]].some(([y, x]) => {
    const ch = m[y!]?.[x!];
    return ch !== undefined && ch !== ".";
  });

/** Rows knitted `k` stitches each way per square. */
export const enlarge = (rows: readonly string[], k: number): string[] =>
  rows.flatMap((row) => Array<string>(k).fill([...row].map((ch) => ch.repeat(k)).join("")));

/** A picture for this stage: rows plus which motif it shows. `found` lists the heirlooms in the logbook. */
function makePicture(s: CroftState, st: Stage, found: readonly string[] = []): { rows: string[]; motif: Motif } {
  const size = sizeAt(s, s.stage, s.solved === 0);
  // From the second stage on, now and then an heirloom of the cove's guilds.
  const motif = maybeHeirloom(s, s.stage, size, found, s.recent.slice(-RECENT_HEIRLOOMS)) ?? pickMotif(s, size, s.recent);
  const flipped = motif.mirror !== false && nextRandom(s) < 0.5 ? flipRows(motif.rows) : [...motif.rows];
  const drawn = enlarge(spreadColors(flipped), st.scale);
  const used = new Set<PaletteKey>();
  for (const row of drawn) for (const ch of row) if (ch !== ".") used.add(ch as PaletteKey);
  // The motif's second wools come first, to be as like its own as can be, but leave room for the ground's:
  // it always has at least one, and what finds no wool any more is left out.
  const toned = new Set(used);
  let m = twoTone(s, drawn, Math.min(st.split, MAX_WOOLS - 2 - used.size), toned);
  if (freeWools(WOOLS, toned).length > 0) for (const w of toned) used.add(w);
  else m = drawn;
  const ground = pick(s, st.grounds);
  const wools: PaletteKey[] = [];
  const weave = (n: number): void => {
    while (wools.length < n) {
      const w = pickWool(s, used);
      if (!w) return;
      wools.push(w);
    }
  };
  weave(ground === "plain" ? 1 : 2);
  const line = nextRandom(s) < st.outline ? pickWool(s, used) : null;
  const pad = Math.min(st.pad, Math.floor((MAX_SIZE - drawn.length) / 2));
  // At least one ring of ground stays around the motif.
  const border = pick(s, st.borders.filter((b) => borderRings(b) < pad));
  const v = randInt(s, 0, 1);
  const x = (border === "none" ? null : pickWool(s, used)) ?? wools[0]!;
  const y = (border === "double" || border === "stripes" ? pickWool(s, used) : null) ?? x;
  if (ground !== "plain") weave(st.weave);
  const around = (r: number, c: number, size: number): PaletteKey => {
    const d = Math.min(r, c, size - 1 - r, size - 1 - c);
    if (d < borderRings(border)) return border === "stripes" ? ((r + c) % 2 === 0 ? x : y) : d === 0 ? x : y;
    if (line && nextToMotif(m, r - pad, c - pad)) return line;
    return groundAt(ground, wools, v, r, c, size);
  };
  return { rows: knit(m, pad, around), motif };
}

// ---- spools ----

/** Stitches of each colour, in order of first appearance. */
export function colorCounts(rows: readonly string[]): Map<PaletteKey, number> {
  const out = new Map<PaletteKey, number>();
  for (const row of rows) for (const ch of row) out.set(ch as PaletteKey, (out.get(ch as PaletteKey) ?? 0) + 1);
  return out;
}

/** Cut each colour into spools of about `cap` stitches, as even as can be. */
export function cutSpools(rows: readonly string[], cap: number): Spool[] {
  const out: Spool[] = [];
  for (const [c, total] of colorCounts(rows)) {
    const k = Math.max(1, Math.round(total / cap));
    for (let j = 0; j < k; j++) out.push({ c, n: Math.floor((total * (j + 1)) / k) - Math.floor((total * j) / k) });
  }
  return out;
}

/**
 * A sensible but short-sighted player: takes a front spool whose colour is
 * free if there is one, otherwise any. Returns true if it unravels it all.
 */
export function playout(rng: RngState, p: Puzzle): boolean {
  const play = startPlay(p);
  for (;;) {
    if (isDone(play)) return true;
    if (isStuck(play)) return false;
    const free = freeColors(play);
    const open = openColumns(p, play);
    const good = open.filter((k) => free.has(frontOf(p, play, k)!.c));
    take(p, play, pick(rng, good.length > 0 ? good : open));
  }
}

const openColumns = (p: Puzzle, play: Play): number[] => p.columns.map((_, k) => k).filter((k) => frontOf(p, play, k));

/** How good a position looks to a player thinking ahead: done, stuck, or stitches left and slots free. */
function outlook(play: Play): number {
  if (isDone(play)) return 1e6;
  if (isStuck(play)) return -1e6;
  return -play.left * 10 + play.slots.filter((w) => !w).length * 3;
}

/**
 * A player who thinks two spools ahead: takes the spool after which the best
 * follow-up leaves the fewest stitches and the most free slots, never walking
 * into a jam they can see coming. Ties are broken at random. Returns true if
 * it unravels it all.
 */
function lookahead(rng: RngState, p: Puzzle): boolean {
  const play = startPlay(p);
  for (;;) {
    if (isDone(play)) return true;
    if (isStuck(play)) return false;
    let best = -Infinity;
    let picks: number[] = [];
    for (const k of openColumns(p, play)) {
      const a = clonePlay(play);
      take(p, a, k);
      let v = outlook(a);
      if (!isDone(a) && !isStuck(a)) {
        v = -Infinity;
        for (const k2 of openColumns(p, a)) {
          const b = clonePlay(a);
          take(p, b, k2);
          v = Math.max(v, outlook(b));
        }
        // A spool that leaves the basket empty and the winder free to wait is never a dead end by itself.
        if (v === -Infinity) v = outlook(a);
      }
      if (v > best) [best, picks] = [v, [k]];
      else if (v === best) picks.push(k);
    }
    take(p, play, pick(rng, picks));
  }
}

/** Share of `tries` sensible random playouts that get stuck. */
function stuckRate(rng: RngState, p: Puzzle, tries = 24): number {
  let stuck = 0;
  for (let k = 0; k < tries; k++) if (!playout(rng, p)) stuck++;
  return stuck / tries;
}

/** Share of `tries` thinking-ahead playouts that get stuck. */
function trapRate(rng: RngState, p: Puzzle, tries = 8): number {
  let stuck = 0;
  for (let k = 0; k < tries; k++) if (!lookahead(rng, p)) stuck++;
  return stuck / tries;
}

function clonePlay(play: Play): Play {
  const free = new Map<PaletteKey, number[]>();
  for (const [c, cells] of play.free) free.set(c, cells.slice());
  return { size: play.size, grid: play.grid.slice(), taken: play.taken.slice(), slots: play.slots.map((w) => (w ? { ...w } : null)), freed: play.freed.slice(), left: play.left, free };
}

/** Everything that decides what can still happen: which stitches are left, the basket and the winder. */
function playKey(play: Play): string {
  let k = play.taken.join(",") + "|";
  // An empty slot's place in the queue for the next spool matters too.
  const { slots, freed } = play;
  for (let s = 0; s < slots.length; s++) {
    const w = slots[s];
    if (w) k += `${w.c}${w.got}/${w.n},`;
    else {
      let ahead = 0;
      for (let t = 0; t < slots.length; t++) if (!slots[t] && freed[t]! < freed[s]!) ahead++;
      k += `-${ahead},`;
    }
  }
  for (let i = 0; i < play.grid.length; i += 30) {
    let bits = 0;
    for (let j = i; j < Math.min(i + 30, play.grid.length); j++) if (play.grid[j] === null) bits |= 1 << (j - i);
    k += bits.toString(36) + ".";
  }
  return k;
}

/**
 * Columns to tap that unravel the picture from `from` (default: the start),
 * found by depth-first search over distinct positions, trying spools whose
 * colour is free first. Null if there is none, or if it would take more than
 * `budget` positions to find out.
 */
export function solve(p: Puzzle, from?: Play, budget = 20000): number[] | null {
  const seen = new Set<string>();
  const path: number[] = [];
  let nodes = 0;
  const dfs = (play: Play): boolean | null => {
    if (isDone(play)) return true;
    if (isStuck(play)) return false;
    const key = playKey(play);
    if (seen.has(key)) return false;
    seen.add(key);
    if (++nodes > budget) return null;
    const free = freeColors(play);
    const cols = p.columns.map((_, k) => k).filter((k) => frontOf(p, play, k));
    cols.sort((a, b) => Number(free.has(frontOf(p, play, b)!.c)) - Number(free.has(frontOf(p, play, a)!.c)));
    for (const k of cols) {
      const next = clonePlay(play);
      take(p, next, k);
      path.push(k);
      const r = dfs(next);
      if (r !== false) return r;
      path.pop();
    }
    return false;
  };
  return dfs(from ? clonePlay(from) : startPlay(p)) === true ? [...path] : null;
}

/** Spools shuffled into columns at random, as even as can be. Not always solvable: check with `solve`. */
export function randomDeal(rng: RngState, spools: readonly Spool[], columns: number): Spool[][] {
  const bag = spools.map((sp) => ({ ...sp }));
  for (let i = bag.length - 1; i > 0; i--) {
    const j = Math.floor(nextRandom(rng) * (i + 1));
    [bag[i], bag[j]] = [bag[j]!, bag[i]!];
  }
  const cols: Spool[][] = Array.from({ length: columns }, () => []);
  bag.forEach((sp, k) => cols[k % columns]!.push(sp));
  return cols;
}

/** Cloth for a picture saved without a reward: by its size, more for harder stages, 15 up to 60. */
export function clothFor(size: number, slots: number): number {
  return Math.min(12, size - 4 + (slots <= 3 ? 2 : slots === 4 ? 1 : 0)) * REWARD_SCALE;
}

/** Random deals tried per picture, then swaps tried to bring the best one closer to the target. */
const DEALS = 16;
const SWAPS = 16;
/** Deals tried at most when looking for ones that need every slot (only a few in ten do), and how many to compare. */
const TIGHT_DEALS = 160;
const TIGHT_FOUND = 6;
/**
 * Positions the generator searches before giving up on a deal. Nearly every
 * solvable deal is solved within a few hundred; proving that one is not (or
 * that a basket needs every slot) can take far longer on big pictures, and
 * there are always more deals to try.
 */
const SEARCH = 2000;
/** Playouts per difficulty estimate, random and thinking ahead. */
const PLAYOUTS = 32;
const LOOKAHEADS = 6;

/** Whether a puzzle can be unravelled with one slot fewer (unknown counts as no). */
const fitsFewerSlots = (p: Puzzle, budget = SEARCH): boolean => solve({ ...p, slots: p.slots - 1 }, undefined, budget) !== null;

/**
 * The basket for a picture: random deals that the solver can unravel (and,
 * if `tight`, cannot with a slot fewer), the one whose stuck rate is closest
 * to the stage's target (for a tight one, its trap rate too), then nudged
 * closer by swapping pairs of spools while it stays that way. A tight basket that cannot be found falls back to
 * any. Null if no deal could be shown solvable.
 */
export function makeBasket(rng: RngState, rows: readonly string[], st: Stage, tight = false): { columns: Spool[][]; solution: number[] } | null {
  const spools = cutSpools(rows, st.stitches);
  const judge = (columns: Spool[][]) => {
    const p = { rows, columns, slots: st.slots } as Puzzle;
    const solution = solve(p, undefined, SEARCH);
    if (!solution || (tight && fitsFewerSlots(p))) return null;
    let score = Math.abs(stuckRate(rng, p, PLAYOUTS) - st.target);
    if (tight) score += Math.abs(trapRate(rng, p, LOOKAHEADS) - st.trap);
    return { columns, solution, score };
  };
  let best: ReturnType<typeof judge> = null;
  let found = 0;
  for (let k = 0; k < (tight ? TIGHT_DEALS : DEALS) && found < (tight ? TIGHT_FOUND : DEALS) && !(best && best.score === 0); k++) {
    const c = judge(randomDeal(rng, spools, st.columns));
    if (!c) continue;
    found++;
    if (!best || c.score < best.score) best = c;
  }
  if (!best && tight) return makeBasket(rng, rows, st);
  for (let k = 0; best && best.score > 0.05 && k < SWAPS; k++) {
    const cols = best.columns.map((c) => c.map((sp) => ({ ...sp })));
    const a = randInt(rng, 0, cols.length - 1);
    const b = randInt(rng, 0, cols.length - 1);
    if (cols[a]!.length === 0 || cols[b]!.length === 0) continue;
    const i = randInt(rng, 0, cols[a]!.length - 1);
    const j = randInt(rng, 0, cols[b]!.length - 1);
    [cols[a]![i], cols[b]![j]] = [cols[b]![j]!, cols[a]![i]!];
    const c = judge(cols);
    if (c && c.score < best.score) best = c;
  }
  return best && { columns: best.columns, solution: best.solution };
}

/** Set out the next picture. `found` lists the heirlooms already in the logbook (see maybeHeirloom). */
export function makePuzzle(s: CroftState, found: readonly string[] = []): void {
  const t = rampFor(s);
  const st = stageFor(t);
  for (let attempt = 0; ; attempt++) {
    const { rows, motif } = makePicture(s, st, found);
    const basket = makeBasket(s, rows, st, nextRandom(s) < st.tight);
    // A picture no deal could be shown solvable for (very rare) is swapped for another.
    if (!basket) {
      if (attempt < 20) continue;
      throw new Error("croft: no solvable basket");
    }
    const reward = orderReward(s, "croft", { cloth: st.cloth * REWARD_SCALE }, TRICKLE, t >= 4 ? 2 : 1);
    const last = s.puzzle?.patron;
    s.puzzle = {
      motif: motif.id,
      name: motif.name,
      patron: pickOther(s, PATRONS, last),
      garment: pick(s, GARMENTS),
      rows,
      columns: basket.columns,
      slots: st.slots,
      solution: basket.solution,
      reward,
    };
    s.moves = [];
    s.undosLeft = UNDOS;
    s.recent = [...s.recent.filter((id) => id !== motif.id), motif.id].slice(-RECENT);
    return;
  }
}

export function newCroft(seed: number, stage = 1, found: readonly string[] = []): CroftState {
  const s = { rngState: seed, stage, solved: 0, moves: [], undosLeft: UNDOS, recent: [] } as unknown as CroftState;
  makePuzzle(s, found);
  return s;
}

/** Everything `makePuzzle` reads, as it will stand when the current picture is handed in. */
export interface NextInput {
  rngState: number;
  stage: number | undefined;
  solved: number;
  recent: string[];
  patron: string | undefined;
  /** The heirlooms in the logbook once the current picture is in, sorted. */
  found: string[];
}

/** The next picture, made ahead of time (in a worker) from `input`. */
export interface Prepared {
  input: NextInput;
  rngState: number;
  puzzle: Puzzle;
  recent: string[];
}

/**
 * What the next picture will be made from once the current one is handed in.
 * `found` is the logbook's heirlooms, before or after the current picture is
 * noted in it: if it is an heirloom, it is counted found either way.
 */
export function nextInput(s: CroftState, found: readonly string[] = []): NextInput {
  const motif = s.puzzle?.motif;
  const after = motif && isHeirloom(motif) && !found.includes(motif) ? [...found, motif] : [...found];
  return { rngState: s.rngState, stage: s.stage, solved: s.solved + 1, recent: [...s.recent], patron: s.puzzle?.patron, found: after.sort() };
}

const sameList = (a: readonly string[], b: readonly string[]): boolean => a.length === b.length && a.every((id, k) => id === b[k]);

export const sameInput = (a: NextInput, b: NextInput): boolean =>
  a.rngState === b.rngState && a.stage === b.stage && a.solved === b.solved && a.patron === b.patron &&
  sameList(a.recent, b.recent) && sameList(a.found, b.found);

/** Make the picture `finishPuzzle` would set out next, without touching the real state. */
export function prepareNext(input: NextInput): Prepared {
  const s = { rngState: input.rngState, stage: input.stage, solved: input.solved, recent: [...input.recent], moves: [], undosLeft: UNDOS } as unknown as CroftState;
  if (input.patron !== undefined) s.puzzle = { patron: input.patron } as Puzzle;
  makePuzzle(s, input.found);
  return { input, rngState: s.rngState, puzzle: s.puzzle, recent: s.recent };
}

/**
 * Hand in a finished picture: returns its reward and sets out the next one,
 * or null if not finished yet. The next one is taken from `ready` if that was
 * made from this very state, which comes out the same as making it now.
 */
export function finishPuzzle(s: CroftState, ready?: Prepared | null, found: readonly string[] = []): Bundle | null {
  if (!isDone(currentPlay(s))) return null;
  const reward = s.puzzle.reward;
  const input = nextInput(s, found);
  if (ready && sameInput(ready.input, input)) {
    s.solved++;
    s.rngState = ready.rngState;
    s.puzzle = ready.puzzle;
    s.recent = [...ready.recent];
    s.moves = [];
    s.undosLeft = UNDOS;
    return reward;
  }
  s.solved++;
  makePuzzle(s, input.found);
  return reward;
}

// ---- Validation of saved data ----

function parseRows(v: unknown): string[] | null {
  if (!Array.isArray(v) || v.length < MIN_SIZE || v.length > MAX_SIZE) return null;
  for (const row of v) {
    if (typeof row !== "string" || row.length !== v.length) return null;
    for (const ch of row) if (!isPaletteKey(ch)) return null;
  }
  return [...(v as string[])];
}

function parseColumns(v: unknown, rows: readonly string[]): Spool[][] | null {
  if (!Array.isArray(v) || v.length < 1 || v.length > MAX_COLUMNS) return null;
  const out: Spool[][] = [];
  const held = new Map<string, number>();
  for (const col of v) {
    if (!Array.isArray(col) || col.length > 99) return null;
    const c: Spool[] = [];
    for (const sp of col) {
      if (typeof sp !== "object" || sp === null) return null;
      const { c: k, n } = sp as Record<string, unknown>;
      if (typeof k !== "string" || !isPaletteKey(k) || !Number.isInteger(n) || (n as number) < 1) return null;
      c.push({ c: k, n: n as number });
      held.set(k, (held.get(k) ?? 0) + (n as number));
    }
    out.push(c);
  }
  // The spools hold exactly the picture's stitches, colour by colour.
  const need = colorCounts(rows);
  if (need.size !== held.size) return null;
  for (const [k, n] of need) if (held.get(k) !== n) return null;
  return out;
}

const shortString = (v: unknown, max: number): v is string => typeof v === "string" && v.length > 0 && v.length <= max;
const intList = (v: unknown, max: number): number[] =>
  Array.isArray(v) ? v.filter((x): x is number => Number.isInteger(x) && x >= 0 && x < max) : [];

/**
 * Restore saved croft state, or null if it is unusable. A damaged puzzle
 * (one whose solution no longer unravels it) is replaced by a fresh order;
 * moves are kept up to the first one that cannot be made. Progress in
 * `solved` is kept either way.
 */
export function parseCroft(raw: unknown, stage = 1, found: readonly string[] = []): CroftState | null {
  const r = savedState(raw);
  if (!r) return null;
  const solved = countOf(r, "solved");
  const recent = Array.isArray(r.recent) ? r.recent.filter((id): id is string => shortString(id, 24)).slice(-RECENT) : [];
  const s = { rngState: r.rngState | 0, stage, solved, moves: [], undosLeft: UNDOS, recent } as unknown as CroftState;
  const p = (typeof r.puzzle === "object" && r.puzzle !== null ? r.puzzle : {}) as Record<string, unknown>;
  const rows = parseRows(p.rows);
  const columns = rows && parseColumns(p.columns, rows);
  const slots = p.slots;
  if (!rows || !columns || !Number.isInteger(slots) || (slots as number) < MIN_SLOTS || (slots as number) > MAX_SLOTS) {
    makePuzzle(s, found);
    return s;
  }
  const puzzle: Puzzle = {
    motif: shortString(p.motif, 24) ? p.motif : "knit",
    name: shortString(p.name, 30) ? p.name : msg("a pattern"),
    patron: shortString(p.patron, 12) ? p.patron : pick(s, PATRONS),
    garment: shortString(p.garment, 16) ? p.garment.toLowerCase() : pick(s, GARMENTS),
    rows,
    columns,
    slots: slots as number,
    solution: intList(p.solution, columns.length),
    reward: parseBundle(p.reward),
  };
  const check = replay(puzzle, puzzle.solution);
  if (check.valid !== puzzle.solution.length || !isDone(check.play)) {
    makePuzzle(s, found);
    return s;
  }
  if (!puzzle.reward.cloth) puzzle.reward.cloth = payOf("croft", clothFor(rows.length, puzzle.slots));
  s.puzzle = puzzle;
  const moves = intList(r.moves, columns.length);
  s.moves = moves.slice(0, replay(puzzle, moves).valid);
  const u = r.undosLeft;
  s.undosLeft = Number.isInteger(u) && (u as number) >= 0 && (u as number) <= UNDOS ? (u as number) : UNDOS;
  return s;
}
