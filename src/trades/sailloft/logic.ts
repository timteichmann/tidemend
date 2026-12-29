// SPDX-FileCopyrightText: 2026 Tim Teichmann
// SPDX-License-Identifier: AGPL-3.0-only
/**
 * Sail Loft (nonogram) rules, free of any rendering so they can be tested.
 *
 * Every order is a sail with an emblem to stitch: a grid of canvas squares
 * with a number clue for each row and column, listing the runs of stitched
 * squares in that line, in order. Stitching exactly the squares the clues
 * describe finishes the sail and shows the emblem in colour. Squares can
 * also be marked as plain canvas (an "x"), which only helps the player think.
 *
 * Every emblem, authored or generated, is checked to be uniquely solvable by
 * line logic alone (one row or column at a time, no guessing), so a careful
 * player never has to guess and the hint can always explain the next step.
 * There are no timers or mistakes counted; undo and clearing are free.
 */
import { msg } from "../../engine/i18n";
import { REWARD_SCALE, type Bundle, type ResourceId, parseBundle } from "../../core/resources";
import { isPaletteKey } from "../../engine/palette";
import { nextRandom, pick, type RngState } from "../../engine/rng";
import { RECENT, RECENT_HEIRLOOMS, pickMotif, sizeAt } from "./motifs";
import { KNOTS } from "./knots";
import { maybeHeirloom } from "../heirlooms";
import { countOf, savedState } from "../saved";
import { payOf } from "../pay";
import { orderReward, pickOther } from "../orders";

/** Cell states in the player's grid. */
export const BLANK = 0;
export const FILL = 1;
export const CROSS = 2;
export type Mark = typeof BLANK | typeof FILL | typeof CROSS;

export const MIN_SIZE = 5;
export const MAX_SIZE = 10;
/** Strokes kept for undo; older ones are forgotten so saves stay small. */
export const HISTORY_LIMIT = 120;

/** Sailors and fishers who order sails. */
export const PATRONS = ["Nell", "Bram", "Pip", "Marisol", "Odalys", "Tove", "Wynn", "Ada", "Kofi", "Ruth", "Ivo", "Saoirse"] as const;

/** Boats of Pellbury Cove that need new canvas. */
const BOATS = [
  msg("the Gull's Rest"), msg("the Merry Herring"), msg("the Bramble"), msg("the Saltwhistle"), msg("the Dawn Tide"), msg("the Little Wren"),
  msg("the Brine Rose"), msg("the Pell Lass"), msg("the Cockle"), msg("the Slow Otter"), msg("the Kittiwake"), msg("the Lantern"),
] as const;

/** Off-trade resources the sail loft yields as a trickle (soft interdependence). */
export const TRICKLE: readonly ResourceId[] = ["timber", "iron", "fruit", "herbs", "tincture", "goods"];

export interface Puzzle {
  /** Motif id (for avoiding repeats), or "emblem" for a generated one. */
  motif: string;
  /** What the picture shows, revealed when the sail is done ("an anchor"). */
  name: string;
  patron: string;
  boat: string;
  /** The picture, one string per row: a palette key per stitched square, "." for plain canvas. */
  rows: string[];
  reward: Bundle;
}

export interface SailloftState extends RngState {
  puzzle: Puzzle;
  /** The player's grid, row-major, as Mark values. */
  cells: number[];
  /** Strokes for undo, each a flat list of [cell, state before] pairs. */
  history: number[][];
  /** Sails finished so far. */
  solved: number;
  /** The building's stage (1..5), set by the scene; difficulty follows it (see STAGE_AT). */
  stage?: number;
  /** Recently used motif ids, newest last. */
  recent: string[];
}

// ---- clues ----

export const widthOf = (rows: readonly string[]): number => rows[0]?.length ?? 0;

/** Runs of filled cells in a line (empty array for an empty line). */
export function runsOf(line: ArrayLike<boolean | number>): number[] {
  const out: number[] = [];
  let n = 0;
  for (let i = 0; i < line.length; i++) {
    if (line[i] === true || line[i] === FILL) n++;
    else if (n > 0) {
      out.push(n);
      n = 0;
    }
  }
  if (n > 0) out.push(n);
  return out;
}

export interface Clues {
  rows: number[][];
  cols: number[][];
}

export function cluesOf(rows: readonly string[]): Clues {
  const w = widthOf(rows);
  const filled = (r: number, c: number) => rows[r]![c] !== ".";
  return {
    rows: rows.map((_, r) => runsOf(Array.from({ length: w }, (_, c) => filled(r, c)))),
    cols: Array.from({ length: w }, (_, c) => runsOf(rows.map((_, r) => filled(r, c)))),
  };
}

const sameRuns = (a: readonly number[], b: readonly number[]) => a.length === b.length && a.every((v, i) => v === b[i]);

/** The stitched squares in row `r` match its clue (crosses count as blank). */
export function rowDone(cells: readonly number[], clues: Clues, r: number): boolean {
  const w = clues.cols.length;
  return sameRuns(runsOf(cells.slice(r * w, r * w + w)), clues.rows[r]!);
}

/** The stitched squares in column `c` match its clue. */
export function colDone(cells: readonly number[], clues: Clues, c: number): boolean {
  const w = clues.cols.length;
  return sameRuns(runsOf(clues.rows.map((_, r) => cells[r * w + c]!)), clues.cols[c]!);
}

/** Exactly the picture's squares are stitched (crosses do not matter). */
export function isSolved(s: SailloftState): boolean {
  const w = widthOf(s.puzzle.rows);
  return s.puzzle.rows.every((row, r) => [...row].every((ch, c) => (ch !== ".") === (s.cells[r * w + c] === FILL)));
}

// ---- line solver ----

/** Line cell knowledge: -1 unknown, 0 empty, 1 filled. */
export type Known = -1 | 0 | 1;

/**
 * Everything one line's clue says about it, given what is already known:
 * returns the line with every cell fixed that is the same in all fitting
 * arrangements, or null if no arrangement fits.
 */
export function solveLine(clue: readonly number[], line: readonly Known[]): Known[] | null {
  const n = line.length;
  const canFill = new Array<boolean>(n).fill(false);
  const canEmpty = new Array<boolean>(n).fill(false);
  const cur = new Array<boolean>(n).fill(false);
  // Dead ends already explored (block j starting its search at pos); lines are short, so this is plenty.
  const dead = new Set<number>();
  const rec = (j: number, pos: number): boolean => {
    if (j === clue.length) {
      for (let i = pos; i < n; i++) if (line[i] === 1) return false;
      for (let i = 0; i < n; i++) {
        if (i < pos ? cur[i] : false) canFill[i] = true;
        else canEmpty[i] = true;
      }
      return true;
    }
    const key = j * 64 + pos;
    if (dead.has(key)) return false;
    const len = clue[j]!;
    let any = false;
    for (let start = pos; start + len <= n; start++) {
      // Every cell skipped before the block must be allowed to stay empty.
      if (start > pos && line[start - 1] === 1) break;
      let ok = true;
      for (let i = start; i < start + len; i++) if (line[i] === 0) ok = false;
      if (ok && start + len < n && line[start + len] === 1) ok = false;
      if (!ok) continue;
      for (let i = pos; i < start; i++) cur[i] = false;
      for (let i = start; i < start + len; i++) cur[i] = true;
      const next = Math.min(n, start + len + 1);
      if (start + len < n) cur[start + len] = false;
      if (rec(j + 1, next)) any = true;
    }
    if (!any) dead.add(key);
    return any;
  };
  if (!rec(0, 0)) return null;
  return line.map((v, i) => (v !== -1 ? v : canFill[i] && !canEmpty[i] ? 1 : canEmpty[i] && !canFill[i] ? 0 : -1));
}

/**
 * Line-by-line deduction over the whole grid until nothing changes. Returns
 * the grid of what can be known (row-major, -1 where undecided), or null if
 * the clues contradict what was given.
 */
export function solveGrid(clues: Clues, start?: readonly Known[]): Known[] | null {
  const h = clues.rows.length;
  const w = clues.cols.length;
  const grid: Known[] = start ? [...start] : new Array<Known>(w * h).fill(-1);
  // A queue of dirty lines: rows 0..h-1, then columns h..h+w-1.
  const dirty = new Array<boolean>(h + w).fill(true);
  let changed = true;
  while (changed) {
    changed = false;
    for (let k = 0; k < h + w; k++) {
      if (!dirty[k]) continue;
      dirty[k] = false;
      const isRow = k < h;
      const idx = isRow ? k : k - h;
      const len = isRow ? w : h;
      const at = (i: number) => (isRow ? idx * w + i : i * w + idx);
      const line = Array.from({ length: len }, (_, i) => grid[at(i)]!);
      const out = solveLine(isRow ? clues.rows[idx]! : clues.cols[idx]!, line);
      if (!out) return null;
      for (let i = 0; i < len; i++) {
        if (out[i] !== line[i]) {
          grid[at(i)] = out[i]!;
          dirty[isRow ? h + i : i] = true;
          changed = true;
        }
      }
    }
  }
  return grid;
}

/** The picture's clues lead to exactly this picture by line logic alone. */
export function isLineSolvable(rows: readonly string[]): boolean {
  const grid = solveGrid(cluesOf(rows));
  if (!grid) return false;
  const w = widthOf(rows);
  return grid.every((v, i) => v === (rows[Math.floor(i / w)]![i % w] !== "." ? 1 : 0));
}

/**
 * How many passes of line logic the picture takes: each pass reads every row
 * and column against only what earlier passes found. A picture whose first
 * passes give little away, so that each step builds on the last, takes more;
 * this is how hard a sail is. 0 if line logic alone does not solve it.
 */
export function passesOf(rows: readonly string[]): number {
  const clues = cluesOf(rows);
  const h = clues.rows.length;
  const w = clues.cols.length;
  let grid = new Array<Known>(w * h).fill(-1);
  let passes = 0;
  for (;;) {
    const next = [...grid];
    let found = false;
    for (let k = 0; k < h + w; k++) {
      const isRow = k < h;
      const idx = isRow ? k : k - h;
      const len = isRow ? w : h;
      const at = (i: number) => (isRow ? idx * w + i : i * w + idx);
      const line = Array.from({ length: len }, (_, i) => grid[at(i)]!);
      const out = solveLine(isRow ? clues.rows[idx]! : clues.cols[idx]!, line);
      if (!out) return 0;
      for (let i = 0; i < len; i++) {
        if (line[i] === -1 && out[i] !== -1) {
          next[at(i)] = out[i]!;
          found = true;
        }
      }
    }
    if (!found) break;
    grid = next;
    passes++;
  }
  return grid.every((v, i) => v === (rows[Math.floor(i / w)]![i % w] !== "." ? 1 : 0)) ? passes : 0;
}

/**
 * How much reading a picture takes: how many rows and columns a player looks
 * at, in no particular order, before one tells them something new, added up
 * over every step of the way. Unlike passesOf it also counts how well the
 * next step hides, so twice the number is about twice the work. The lines
 * that tell most are taken first, equal ones together, so a mirrored picture
 * takes just as much. 0 if line logic alone does not solve it.
 */
export function readsOf(rows: readonly string[]): number {
  const clues = cluesOf(rows);
  const h = clues.rows.length;
  const w = clues.cols.length;
  const grid = new Array<Known>(w * h).fill(-1);
  const at = (k: number, i: number) => (k < h ? k * w + i : i * w + k - h);
  /** What each line says now, how many squares of it are new and whether any are unknown; null when it has to be read again. */
  const says = new Array<{ out: Known[]; fresh: number; open: boolean } | null>(h + w).fill(null);
  let reads = 0;
  for (;;) {
    let open = 0;
    let telling = 0;
    let most = 0;
    let best: number[] = [];
    for (let k = 0; k < h + w; k++) {
      if (!says[k]) {
        const line = Array.from({ length: k < h ? w : h }, (_, i) => grid[at(k, i)]!);
        const open = line.includes(-1);
        const out = open ? solveLine(k < h ? clues.rows[k]! : clues.cols[k - h]!, line) : line;
        if (!out) return 0;
        says[k] = { out, fresh: out.filter((v, i) => v !== line[i]).length, open };
      }
      if (!says[k]!.open) continue;
      open++;
      const { fresh } = says[k]!;
      if (fresh === 0) continue;
      telling++;
      if (fresh > most) {
        most = fresh;
        best = [];
      }
      if (fresh === most) best.push(k);
    }
    if (open === 0) return reads;
    if (telling === 0) return 0;
    // Looking through `open` lines in random order, the first of the `telling` ones comes up after this many on average.
    reads += (best.length * (open + 1)) / (telling + 1);
    const news = best.map((k) => says[k]!.out);
    best.forEach((k, n) => {
      news[n]!.forEach((v, i) => {
        if (v === -1 || grid[at(k, i)] === v) return;
        grid[at(k, i)] = v;
        says[k < h ? h + i : i] = null;
      });
      says[k] = null;
    });
  }
}

// ---- input ----

/** What a stroke starting on a cell in this state does in the given mode: toggles it, and paints the same onto like cells. */
export function strokeTarget(from: number, mode: typeof FILL | typeof CROSS): Mark {
  return from === mode ? BLANK : mode;
}

/**
 * Cells a straight stroke from cell `a` to cell `b` would change: those on
 * the row or column between them that are in the same state as `a` was. The
 * stroke follows whichever axis the pointer has moved further along.
 */
export function strokeCells(s: SailloftState, a: number, b: number): number[] {
  const w = widthOf(s.puzzle.rows);
  const ar = Math.floor(a / w);
  const ac = a % w;
  const br = Math.floor(b / w);
  const bc = b % w;
  const from = s.cells[a];
  const out: number[] = [];
  const horizontal = Math.abs(bc - ac) >= Math.abs(br - ar);
  const steps = horizontal ? Math.abs(bc - ac) : Math.abs(br - ar);
  const dir = Math.sign(horizontal ? bc - ac : br - ar);
  for (let k = 0; k <= steps; k++) {
    const i = horizontal ? ar * w + ac + k * dir : (ar + k * dir) * w + ac;
    if (s.cells[i] === from) out.push(i);
  }
  return out;
}

/** Set `cells` to `to` as one undoable stroke. Returns how many changed. */
export function paint(s: SailloftState, cells: readonly number[], to: Mark): number {
  const rec: number[] = [];
  for (const i of cells) {
    if (i < 0 || i >= s.cells.length || s.cells[i] === to) continue;
    rec.push(i, s.cells[i]!);
    s.cells[i] = to;
  }
  if (rec.length === 0) return 0;
  s.history.push(rec);
  if (s.history.length > HISTORY_LIMIT) s.history.shift();
  return rec.length / 2;
}

/** Take back the last stroke. Returns the cells it touched, or null if there is nothing to undo. */
export function undo(s: SailloftState): number[] | null {
  const rec = s.history.pop();
  if (!rec) return null;
  const out: number[] = [];
  for (let k = rec.length - 2; k >= 0; k -= 2) {
    s.cells[rec[k]!] = rec[k + 1]!;
    out.push(rec[k]!);
  }
  return out;
}

/** Unpick the whole sail. Undoable, like any stroke. */
export function clearAll(s: SailloftState): number {
  return paint(s, s.cells.map((_, i) => i), BLANK);
}

// ---- hint ----

export type Hint =
  /** A stitched square that is not part of the picture, or a cross on one that is. */
  | { kind: "mistake"; cell: number }
  /** A square that the given row or column already decides. */
  | { kind: "step"; cell: number; fill: boolean; row: boolean; line: number };

/**
 * The next thing to look at: first any wrong mark (they make the clues lie),
 * otherwise the line where plain line logic decides the most new squares,
 * and one of those squares. Null when the sail is finished.
 */
export function hint(s: SailloftState): Hint | null {
  const rows = s.puzzle.rows;
  const w = widthOf(rows);
  const h = rows.length;
  const sol = (i: number) => rows[Math.floor(i / w)]![i % w] !== ".";
  for (let i = 0; i < s.cells.length; i++) {
    if ((s.cells[i] === FILL && !sol(i)) || (s.cells[i] === CROSS && sol(i))) return { kind: "mistake", cell: i };
  }
  const clues = cluesOf(rows);
  const known = s.cells.map((v) => (v === FILL ? 1 : v === CROSS ? 0 : -1)) as Known[];
  let best: Hint | null = null;
  let bestN = 0;
  for (let k = 0; k < h + w; k++) {
    const isRow = k < h;
    const idx = isRow ? k : k - h;
    const len = isRow ? w : h;
    const at = (i: number) => (isRow ? idx * w + i : i * w + idx);
    const line = Array.from({ length: len }, (_, i) => known[at(i)]!);
    const out = solveLine(isRow ? clues.rows[idx]! : clues.cols[idx]!, line);
    if (!out) continue;
    let n = 0;
    let first = -1;
    for (let i = 0; i < len; i++) {
      if (line[i] === -1 && out[i] !== -1) {
        // Filled squares make better hints than empty ones: prefer them as the one shown.
        if (first === -1 || (out[i] === 1 && out[first] !== 1)) first = i;
        n++;
      }
    }
    if (n > bestN) {
      bestN = n;
      best = { kind: "step", cell: at(first), fill: out[first] === 1, row: isRow, line: idx };
    }
  }
  if (best) return best;
  // Everything decided but a blank square left where the picture is plain: nothing to do but stitch the rest.
  for (let i = 0; i < s.cells.length; i++) {
    if (sol(i) && s.cells[i] !== FILL) return { kind: "step", cell: i, fill: true, row: true, line: Math.floor(i / w) };
  }
  return null;
}

// ---- generation ----

/** Where on the old progress ramp (sails finished) each building stage plays; the sizes are in motifs.ts (`sizeAt`). */
export const STAGE_AT: readonly number[] = [0, 5, 9, 13, 17];

/** Canvas paid for a sail of `size` squares across, before its grade: 15 for 5x5 up to 40 for 10x10. */
export function clothFor(size: number): number {
  return Math.round(3 + ((size - MIN_SIZE) * 5) / (MAX_SIZE - MIN_SIZE)) * REWARD_SCALE;
}

export const flipRows = (rows: readonly string[]): string[] => rows.map((r) => [...r].reverse().join(""));

/**
 * The largest sails (9x9 and 10x10) are the tricky ones: pictures there must
 * take at least this many passes of line logic (see passesOf). Heirlooms are
 * exempt, so every one can still be found.
 */
export const TRICKY_PASSES: Readonly<Record<number, number>> = { 9: 5, 10: 5 };
/** Passes a generated emblem on a 9x9 sail takes at least: they can be made trickier than the pictures. The 10x10 ones go by EMBLEM_GRADE. */
export const TRICKY_EMBLEM_PASSES: Readonly<Record<number, number>> = { 9: 6 };

/**
 * The 10x10 sails come in four grades by how much reading they take (see
 * readsOf): plain ones (about 40 in the middle), and ones two, four and eight
 * times as hard. `share` is how often each is set out, and `pay` how many
 * times the usual canvas it earns, so that every grade pays about the same for
 * the time it takes. The gaps between them keep the grades apart; a 10x10
 * picture that is in none is too easy for a sail and only knitted in the Wool
 * Croft (logic.test.ts checks).
 */
export const GRADES = [
  { share: 0.1, least: 30, most: 75, pay: 1 },
  { share: 0.3, least: 80, most: 110, pay: 2 },
  { share: 0.4, least: 160, most: 240, pay: 4 },
  { share: 0.2, least: 310, most: Infinity, pay: 8 },
] as const;
export type Grade = (typeof GRADES)[number];
/** The grade of the 10x10 emblems made on the spot: harder ones take too many tries to find. */
export const EMBLEM_GRADE = GRADES[1];
/** The grade of the 10x10 emblems found ahead of time (knots.ts). */
export const KNOT_GRADE = GRADES[2];

/** The picture takes the reading its grade asks for. */
export function inGrade(rows: readonly string[], grade: Grade): boolean {
  const reads = readsOf(rows);
  return reads >= grade.least && reads <= grade.most;
}

/** Canvas paid for the sail with this picture: by its size, and for a 10x10 by its grade too (see GRADES). */
export function clothForSail(rows: readonly string[]): number {
  const grade = rows.length >= MAX_SIZE ? GRADES.find((g) => inGrade(rows, g)) : undefined;
  return clothFor(rows.length) * (grade?.pay ?? 1);
}

function pickGrade(rng: RngState): Grade {
  let x = nextRandom(rng);
  return GRADES.find((g) => (x -= g.share) < 0) ?? GRADES[0];
}

/** Chance of a generated emblem instead of a picture. On the 10x10 sails only two grades have them (EMBLEM_GRADE and KNOT_GRADE), so they make up about a seventh. */
const EMBLEM_CHANCE = 0.2;

/** Two-tone looks for generated emblems: [outer, inner]. */
const EMBLEM_TONES: readonly [string, string][] = [["3", "4"], ["i", "k"], ["n", "o"], ["m", "l"], ["h", "g"], ["2", "5"]];

/** The emblem with these squares stitched, in rings of colour around the middle. */
function paintEmblem(size: number, [outer, inner]: readonly [string, string], on: (r: number, c: number) => boolean): string[] {
  return Array.from({ length: size }, (_, r) => {
    let row = "";
    for (let c = 0; c < size; c++) {
      const ring = Math.max(Math.abs(r * 2 - (size - 1)), Math.abs(c * 2 - (size - 1)));
      row += !on(r, c) ? "." : ring > size / 2 ? outer : inner;
    }
    return row;
  });
}

/** A 10x10 emblem of KNOT_GRADE from the list in knots.ts, either way up. */
export function knotEmblem(rng: RngState): string[] {
  const knot = pick(rng, KNOTS);
  const upsideDown = nextRandom(rng) < 0.5;
  return paintEmblem(MAX_SIZE, pick(rng, EMBLEM_TONES), (r, c) => {
    const half = parseInt(knot[upsideDown ? MAX_SIZE - 1 - r : r]!, 32);
    return ((half >> Math.min(c, MAX_SIZE - 1 - c)) & 1) === 1;
  });
}

/**
 * A generated emblem: a random pattern mirrored both ways, like the knot
 * and star patches sailmakers stitch, kept only if it is line-solvable and
 * not mostly empty or mostly full. On the largest sails it is mirrored only
 * left to right, which gives far trickier clues, and kept only if it takes
 * TRICKY_EMBLEM_PASSES (9x9) or is of EMBLEM_GRADE (10x10). Returns null if
 * no try works out.
 */
export function generateEmblem(rng: RngState, size: number, tries?: number): string[] | null {
  const half = Math.ceil(size / 2);
  const graded = size >= MAX_SIZE;
  const passes = TRICKY_EMBLEM_PASSES[size] ?? 0;
  const tricky = graded || passes > 0;
  tries ??= tricky ? 600 : 60;
  const tones = pick(rng, EMBLEM_TONES);
  for (let t = 0; t < tries; t++) {
    // Looser patterns are of EMBLEM_GRADE more often: about 1 try in 40.
    const density = graded ? 0.42 + nextRandom(rng) * 0.08 : tricky ? 0.45 + nextRandom(rng) * 0.15 : 0.45 + nextRandom(rng) * 0.2;
    const q: boolean[][] = [];
    for (let r = 0; r < (tricky ? size : half); r++) q.push(Array.from({ length: half }, () => nextRandom(rng) < density));
    const rows = paintEmblem(size, tones, (r, c) => q[tricky || r < half ? r : size - 1 - r]![c < half ? c : size - 1 - c]!);
    const count = rows.join("").replaceAll(".", "").length;
    const fill = count / (size * size);
    if (fill < 0.35 || fill > 0.75) continue;
    // Every row and column has something: empty lines make dull, giveaway clues.
    const cl = cluesOf(rows);
    if (cl.rows.some((c) => c.length === 0) || cl.cols.some((c) => c.length === 0)) continue;
    if (graded ? inGrade(rows, EMBLEM_GRADE) : passes ? passesOf(rows) >= passes : isLineSolvable(rows)) return rows;
  }
  return null;
}

/** Set out the next sail. `found` lists the heirlooms already in the logbook (see maybeHeirloom). */
export function makePuzzle(s: SailloftState, found: readonly string[] = []): void {
  const size = sizeAt(s, s.stage, s.solved === 0);
  let motif = "";
  let name = "";
  let rows: string[] | null = null;
  // From the second stage on, now and then an heirloom of the cove's guilds.
  const heirloom = maybeHeirloom(s, s.stage, size, found, s.recent.slice(-RECENT_HEIRLOOMS));
  if (heirloom) {
    rows = [...heirloom.rows];
    motif = heirloom.id;
    name = heirloom.name;
  }
  const grade = size >= MAX_SIZE ? pickGrade(s) : null;
  // Once the player knows the craft (a few sails in, or any later stage), now and then a generated emblem instead of a picture.
  if (!rows && (!grade || grade === EMBLEM_GRADE || grade === KNOT_GRADE) && ((s.stage ?? 1) >= 2 || s.solved >= 6) && nextRandom(s) < EMBLEM_CHANCE) {
    rows = grade === KNOT_GRADE ? knotEmblem(s) : generateEmblem(s, size);
    motif = "emblem";
    name = msg("a sailmaker's knot");
  }
  if (!rows) {
    const least = TRICKY_PASSES[size] ?? 0;
    const m = pickMotif(s, size, s.recent, (x) => (!least || passesOf(x.rows) >= least) && (!grade || inGrade(x.rows, grade)));
    motif = m.id;
    name = m.name;
    // Mirrored pictures read just as well and are just as solvable, and double the variety.
    rows = m.mirror !== false && nextRandom(s) < 0.5 ? flipRows(m.rows) : [...m.rows];
  }
  const reward = orderReward(s, "sailloft", { cloth: clothForSail(rows) }, TRICKLE, size >= 8 ? 2 : 1);
  const patron = pickOther(s, PATRONS, s.puzzle?.patron);
  const boat = pick(s, BOATS);
  s.puzzle = { motif, name, patron, boat, rows, reward };
  s.cells = new Array<number>(size * size).fill(BLANK);
  s.history = [];
  s.recent = [...s.recent.filter((id) => id !== motif), motif].slice(-RECENT);
}

export function newSailloft(seed: number, stage = 1, found: readonly string[] = []): SailloftState {
  const s = { rngState: seed, stage, solved: 0, cells: [], history: [], recent: [] } as unknown as SailloftState;
  makePuzzle(s, found);
  return s;
}

/** Hand in a finished sail: returns its reward and sets out the next one, or null if not finished yet. */
export function finishPuzzle(s: SailloftState, found: readonly string[] = []): Bundle | null {
  if (!isSolved(s)) return null;
  const reward = s.puzzle.reward;
  s.solved++;
  makePuzzle(s, found);
  return reward;
}

// ---- Validation of saved data ----

/** The most a sail pays: the hardest grade's. */
const MOST_PAY = payOf("sailloft", clothFor(MAX_SIZE) * Math.max(...GRADES.map((g) => g.pay)));

function parseRows(v: unknown): string[] | null {
  if (!Array.isArray(v) || v.length < MIN_SIZE || v.length > MAX_SIZE) return null;
  const size = v.length;
  for (const row of v) {
    if (typeof row !== "string" || row.length !== size) return null;
    for (const ch of row) if (ch !== "." && !isPaletteKey(ch)) return null;
  }
  const rows = v as string[];
  return isLineSolvable(rows) ? [...rows] : null;
}

const shortString = (v: unknown, max: number): v is string => typeof v === "string" && v.length > 0 && v.length <= max;

function parseHistory(v: unknown, cells: number): number[][] {
  if (!Array.isArray(v)) return [];
  const out: number[][] = [];
  for (const rec of v.slice(-HISTORY_LIMIT)) {
    if (!Array.isArray(rec) || rec.length === 0 || rec.length % 2 !== 0) return [];
    for (let k = 0; k < rec.length; k += 2) {
      const i = rec[k];
      const m = rec[k + 1];
      if (!Number.isInteger(i) || i < 0 || i >= cells || (m !== BLANK && m !== FILL && m !== CROSS)) return [];
    }
    out.push([...(rec as number[])]);
  }
  return out;
}

/**
 * Restore saved sail loft state, or null if it is unusable. A damaged
 * picture is replaced by a fresh order and a damaged grid is cleared,
 * keeping the player's progress in `solved`.
 */
export function parseSailloft(raw: unknown, stage = 1, found: readonly string[] = []): SailloftState | null {
  const r = savedState(raw);
  if (!r) return null;
  const solved = countOf(r, "solved");
  const recent = Array.isArray(r.recent) ? r.recent.filter((id): id is string => shortString(id, 24)).slice(-RECENT) : [];
  const s = { rngState: r.rngState | 0, stage, solved, cells: [], history: [], recent } as unknown as SailloftState;
  const p = (typeof r.puzzle === "object" && r.puzzle !== null ? r.puzzle : {}) as Record<string, unknown>;
  const rows = parseRows(p.rows);
  if (!rows) {
    makePuzzle(s, found);
    return s;
  }
  const size = rows.length;
  s.puzzle = {
    motif: shortString(p.motif, 24) ? p.motif : "emblem",
    name: shortString(p.name, 30) ? p.name : msg("an emblem"),
    patron: shortString(p.patron, 12) ? p.patron : pick(s, PATRONS),
    boat: shortString(p.boat, 24) ? p.boat : pick(s, BOATS),
    rows,
    reward: parseBundle(p.reward, MOST_PAY),
  };
  if (!s.puzzle.reward.cloth) s.puzzle.reward.cloth = payOf("sailloft", clothForSail(rows));
  const cells = r.cells;
  if (Array.isArray(cells) && cells.length === size * size && cells.every((m) => m === BLANK || m === FILL || m === CROSS)) {
    s.cells = [...(cells as number[])];
    s.history = parseHistory(r.history, s.cells.length);
  } else {
    s.cells = new Array<number>(size * size).fill(BLANK);
  }
  return s;
}
