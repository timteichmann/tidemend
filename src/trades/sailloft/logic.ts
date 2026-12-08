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
import { nextRandom, pick, randInt, type RngState } from "../../engine/rng";
import { rampAt } from "../stage";
import { MOTIFS, type Motif } from "./motifs";
import { maybeHeirloom } from "../heirlooms";
import { countOf } from "../saved";
import { payOf, scalePay } from "../pay";

/** Cell states in the player's grid. */
export const BLANK = 0;
export const FILL = 1;
export const CROSS = 2;
export type Mark = typeof BLANK | typeof FILL | typeof CROSS;

export const MIN_SIZE = 5;
export const MAX_SIZE = 10;
/** Strokes kept for undo; older ones are forgotten so saves stay small. */
export const HISTORY_LIMIT = 120;
/** Motifs remembered to avoid repeating them too soon. */
const RECENT = 10;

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

/** Where on the old progress ramp (sails finished) each building stage plays: 5x5, 7x7, 8x8, 9x9 and 10x10. */
export const STAGE_AT: readonly number[] = [0, 5, 9, 13, 17];

/**
 * Size of the next sail at the sail loft's stage. Bigger sails now and then
 * give way to a smaller one for a breather.
 */
function sizeFor(s: SailloftState): number {
  const LADDER = [5, 5, 6, 6, 6, 7, 7, 7, 7, 8, 8, 8, 8, 9, 9, 9, 9];
  const base = LADDER[rampAt(STAGE_AT, s.stage)] ?? MAX_SIZE;
  if (base >= 8 && nextRandom(s) < 0.15) return base - 2;
  return base;
}

/** Canvas paid for a sail of `size` squares across: 15 for 5x5 up to 40 for 10x10. */
export function clothFor(size: number): number {
  return Math.round(3 + ((size - MIN_SIZE) * 5) / (MAX_SIZE - MIN_SIZE)) * REWARD_SCALE;
}

export const flipRows = (rows: readonly string[]): string[] => rows.map((r) => [...r].reverse().join(""));

/** Two-tone looks for generated emblems: [outer, inner]. */
const EMBLEM_TONES: readonly [string, string][] = [["3", "4"], ["i", "k"], ["n", "o"], ["m", "l"], ["h", "g"], ["2", "5"]];

/**
 * A generated emblem: a random pattern mirrored both ways, like the knot
 * and star patches sailmakers stitch, kept only if it is line-solvable and
 * not mostly empty or mostly full. Returns null if no try works out.
 */
export function generateEmblem(rng: RngState, size: number, tries = 60): string[] | null {
  const half = Math.ceil(size / 2);
  const [outer, inner] = pick(rng, EMBLEM_TONES);
  for (let t = 0; t < tries; t++) {
    const density = 0.45 + nextRandom(rng) * 0.2;
    const q: boolean[][] = [];
    for (let r = 0; r < half; r++) q.push(Array.from({ length: half }, () => nextRandom(rng) < density));
    const rows: string[] = [];
    let count = 0;
    for (let r = 0; r < size; r++) {
      let row = "";
      for (let c = 0; c < size; c++) {
        const qr = r < half ? r : size - 1 - r;
        const qc = c < half ? c : size - 1 - c;
        const on = q[qr]![qc]!;
        // Rings of colour around the middle.
        const ring = Math.max(Math.abs(r * 2 - (size - 1)), Math.abs(c * 2 - (size - 1)));
        row += on ? (ring > size / 2 ? outer : inner) : ".";
        if (on) count++;
      }
      rows.push(row);
    }
    const fill = count / (size * size);
    if (fill < 0.35 || fill > 0.75) continue;
    // Every row and column has something: empty lines make dull, giveaway clues.
    const cl = cluesOf(rows);
    if (cl.rows.some((c) => c.length === 0) || cl.cols.some((c) => c.length === 0)) continue;
    if (isLineSolvable(rows)) return rows;
  }
  return null;
}

/** Pick a motif of the given size that was not used lately (or any, if all were). */
function pickMotif(s: SailloftState, size: number): Motif {
  const all = MOTIFS.filter((m) => m.rows.length === size);
  const fresh = all.filter((m) => !s.recent.includes(m.id));
  return pick(s, fresh.length > 0 ? fresh : all);
}

export function makePuzzle(s: SailloftState): void {
  const size = sizeFor(s);
  let motif = "";
  let name = "";
  let rows: string[] | null = null;
  // From the second stage on, now and then an heirloom of the cove's guilds.
  const heirloom = maybeHeirloom(s, s.stage, size);
  if (heirloom) {
    rows = [...heirloom.rows];
    motif = heirloom.id;
    name = heirloom.name;
  }
  // Once the player knows the craft, now and then a generated emblem instead of a picture.
  if (!rows && s.solved >= 6 && nextRandom(s) < 0.2) {
    rows = generateEmblem(s, size);
    motif = "emblem";
    name = msg("a sailmaker's knot");
  }
  if (!rows) {
    const m = pickMotif(s, size);
    motif = m.id;
    name = m.name;
    // Mirrored pictures read just as well and are just as solvable, and double the variety.
    rows = m.mirror !== false && nextRandom(s) < 0.5 ? flipRows(m.rows) : [...m.rows];
  }
  const reward: Bundle = { cloth: clothFor(size) };
  if (nextRandom(s) < 0.35) reward[pick(s, TRICKLE)] = randInt(s, 1, size >= 8 ? 2 : 1) * REWARD_SCALE;
  scalePay("sailloft", reward);
  const last = s.puzzle?.patron;
  const patron = pick(s, PATRONS.filter((p) => p !== last));
  const boat = pick(s, BOATS);
  s.puzzle = { motif, name, patron, boat, rows, reward };
  s.cells = new Array<number>(size * size).fill(BLANK);
  s.history = [];
  s.recent = [...s.recent.filter((id) => id !== motif), motif].slice(-RECENT);
}

export function newSailloft(seed: number, stage = 1): SailloftState {
  const s = { rngState: seed, stage, solved: 0, cells: [], history: [], recent: [] } as unknown as SailloftState;
  makePuzzle(s);
  return s;
}

/** Hand in a finished sail: returns its reward and sets out the next one, or null if not finished yet. */
export function finishPuzzle(s: SailloftState): Bundle | null {
  if (!isSolved(s)) return null;
  const reward = s.puzzle.reward;
  s.solved++;
  makePuzzle(s);
  return reward;
}

// ---- Validation of saved data ----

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
export function parseSailloft(raw: unknown, stage = 1): SailloftState | null {
  if (typeof raw !== "object" || raw === null) return null;
  const r = raw as Record<string, unknown>;
  if (typeof r.rngState !== "number" || !Number.isFinite(r.rngState)) return null;
  const solved = countOf(r, "solved");
  const recent = Array.isArray(r.recent) ? r.recent.filter((id): id is string => shortString(id, 24)).slice(-RECENT) : [];
  const s = { rngState: r.rngState | 0, stage, solved, cells: [], history: [], recent } as unknown as SailloftState;
  const p = (typeof r.puzzle === "object" && r.puzzle !== null ? r.puzzle : {}) as Record<string, unknown>;
  const rows = parseRows(p.rows);
  if (!rows) {
    makePuzzle(s);
    return s;
  }
  const size = rows.length;
  s.puzzle = {
    motif: shortString(p.motif, 24) ? p.motif : "emblem",
    name: shortString(p.name, 30) ? p.name : msg("an emblem"),
    patron: shortString(p.patron, 12) ? p.patron : pick(s, PATRONS),
    boat: shortString(p.boat, 24) ? p.boat : pick(s, BOATS),
    rows,
    reward: parseBundle(p.reward),
  };
  if (!s.puzzle.reward.cloth) s.puzzle.reward.cloth = payOf("sailloft", clothFor(size));
  const cells = r.cells;
  if (Array.isArray(cells) && cells.length === size * size && cells.every((m) => m === BLANK || m === FILL || m === CROSS)) {
    s.cells = [...(cells as number[])];
    s.history = parseHistory(r.history, s.cells.length);
  } else {
    s.cells = new Array<number>(size * size).fill(BLANK);
  }
  return s;
}
