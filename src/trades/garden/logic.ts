// SPDX-FileCopyrightText: 2026 Tim Teichmann
// SPDX-License-Identifier: AGPL-3.0-only
/**
 * Kitchen Garden (sudoku) rules, free of any rendering so they can be tested.
 *
 * Every order is a plot of square patches, split into beds (the sudoku
 * boxes). Some patches are already growing; the player plants the rest so
 * that every row, every column and every bed holds each herb exactly once.
 * Plots start small (4x4 with four herbs, then 6x6) to teach the idea and
 * grow to the classic 9x9 with nine herbs.
 *
 * Every plot is checked to be solvable step by step with the techniques
 * allowed for its tier (singles first, then locked candidates and naked
 * pairs), so a careful player never has to guess, the solution is unique,
 * and the hint can always point at the next patch that can be worked out.
 * There are no timers or mistakes counted; undo is free.
 *
 * From the second stage on, some 6x6 and 9x9 plots have a bee skep by one
 * bed. Finish that bed before any row, column or other bed and the bees bring
 * honey, for extra herbs; the plot is done without it too. The answer is the
 * same either way, so this is about the order: working out that bed first.
 * Undo takes it back with the step that finished the first unit.
 */
import { msg } from "../../engine/i18n";
import { REWARD_SCALE, type Bundle, type ResourceId, parseBundle } from "../../core/resources";
import { nextRandom, pick, type RngState } from "../../engine/rng";
import { rampAt } from "../stage";
import { countOf } from "../saved";
import { payOf, scalePay } from "../pay";
import { pickOther } from "../orders";

export const SIZES = [4, 6, 9] as const;
export type Size = (typeof SIZES)[number];
/** Steps kept for undo; older ones are forgotten so saves stay small. */
export const HISTORY_LIMIT = 200;

/** Neighbours who come by for herbs. */
export const PATRONS = [msg("Auntie Marrow"), "Bram", "Hester", "Pip", "Odalys", "Tove", "Wynn", "Kofi", "Ruth", "Ivo", "Saoirse", msg("Old Jem")] as const;

/** What the herbs are for. */
const DISHES = [
  msg("the fish stew"), msg("a herb loaf"), msg("the harvest pie"), msg("a pot of tea"), msg("the cockle broth"), msg("a salve"), msg("the pickling jars"),
  msg("a posy"), msg("the Sunday roast"), msg("a cough syrup"), msg("the crab cakes"), msg("a bowl of soup"),
] as const;

/** Off-trade resources the garden yields as a trickle (soft interdependence). */
export const TRICKLE: readonly ResourceId[] = ["timber", "cloth", "fruit", "tincture", "goods", "fish"];

/** How demanding a plot is: 0 plenty of plants to start from, 1 fewer, 2 needs more than singles. */
export type Tier = 0 | 1 | 2;

export interface Puzzle {
  size: Size;
  tier: Tier;
  /** Patches already growing at the start, row-major: 0 for bare soil, otherwise the herb 1..size. */
  givens: number[];
  /** The one way to finish the plot. */
  solution: number[];
  patron: string;
  dish: string;
  reward: Bundle;
  /** The bed (0-based, among the beds) with the bee skep, on some plots from the second stage on. */
  bee?: number;
}

export interface GardenState extends RngState {
  puzzle: Puzzle;
  /** The plot as the player sees it: givens and planted herbs, 0 for bare soil. */
  cells: number[];
  /** Seed markers per patch: bit v-1 set for herb v. Only on bare soil. */
  notes: number[];
  /** Steps for undo, each a flat list of [cell, herb before, notes before] triples. */
  history: number[][];
  /** Plots finished so far. */
  solved: number;
  /** The Kitchen Garden's building stage (1..5), set by the scene; difficulty follows it. */
  stage?: number;
  /** Show numbers on the plants, for players who prefer digits. */
  numbers: boolean;
  /**
   * The unit (row, column or bed, as in Shape.units) finished first on this
   * plot, or FIRST_TIE if one step finished several at once; unset until then.
   */
  first?: number;
  /** How long `history` was when `first` was set: undoing below it takes `first` back. */
  firstAt?: number;
}

// ---- shape ----

export interface Shape {
  size: Size;
  /** Bed size in patches across and down. */
  boxW: number;
  boxH: number;
  /** Every row, column and bed as a list of cells (rows first, then columns, then beds). */
  units: number[][];
  /** For each cell: the indices into `units` of its row, column and bed. */
  unitsOf: [number, number, number][];
  /** For each cell: every other cell that shares a row, column or bed with it. */
  peers: number[][];
}

const shapes = new Map<number, Shape>();

export function shapeOf(size: Size): Shape {
  let s = shapes.get(size);
  if (s) return s;
  // Beds are as square as possible, wider than tall: 2x2, 3x2, 3x3.
  const boxW = size === 4 ? 2 : 3;
  const boxH = size / boxW;
  const units: number[][] = [];
  for (let r = 0; r < size; r++) units.push(Array.from({ length: size }, (_, c) => r * size + c));
  for (let c = 0; c < size; c++) units.push(Array.from({ length: size }, (_, r) => r * size + c));
  for (let br = 0; br < size; br += boxH) {
    for (let bc = 0; bc < size; bc += boxW) {
      const u: number[] = [];
      for (let r = br; r < br + boxH; r++) for (let c = bc; c < bc + boxW; c++) u.push(r * size + c);
      units.push(u);
    }
  }
  const unitsOf: [number, number, number][] = [];
  const peers: number[][] = [];
  for (let i = 0; i < size * size; i++) {
    const r = Math.floor(i / size);
    const c = i % size;
    const b = Math.floor(r / boxH) * (size / boxW) + Math.floor(c / boxW);
    unitsOf.push([r, size + c, 2 * size + b]);
    const set = new Set<number>();
    for (const u of unitsOf[i]!) for (const j of units[u]!) if (j !== i) set.add(j);
    peers.push([...set].sort((a, b) => a - b));
  }
  s = { size, boxW, boxH, units, unitsOf, peers };
  shapes.set(size, s);
  return s;
}

const isSize = (n: unknown): n is Size => n === 4 || n === 6 || n === 9;

/** Which kind of unit `u` is, and its number within that kind. */
function unitKind(shape: Shape, u: number): { kind: "row" | "col" | "box"; index: number } {
  const n = shape.size;
  return u < n ? { kind: "row", index: u } : u < 2 * n ? { kind: "col", index: u - n } : { kind: "box", index: u - 2 * n };
}

// ---- bits ----

const allBits = (size: number): number => (1 << size) - 1;

function popcount(m: number): number {
  let n = 0;
  for (; m; m &= m - 1) n++;
  return n;
}

/** The herb (1-based) of a single-bit mask. */
const herbOf = (bit: number): number => 31 - Math.clz32(bit) + 1;
export const bitOf = (v: number): number => 1 << (v - 1);

/** The herbs that could still go in each patch, judged by what is planted in its row, column and bed (0 for planted patches). */
export function candidates(shape: Shape, grid: readonly number[]): number[] {
  const all = allBits(shape.size);
  return grid.map((v, i) => {
    if (v) return 0;
    let used = 0;
    for (const j of shape.peers[i]!) if (grid[j]) used |= bitOf(grid[j]!);
    return all & ~used;
  });
}

// ---- rules ----

/** Patches whose herb is repeated in their row, column or bed. */
export function conflicts(shape: Shape, grid: readonly number[]): Set<number> {
  const out = new Set<number>();
  for (const u of shape.units) {
    for (let a = 0; a < u.length; a++) {
      const va = grid[u[a]!];
      if (!va) continue;
      for (let b = a + 1; b < u.length; b++) {
        if (grid[u[b]!] === va) {
          out.add(u[a]!);
          out.add(u[b]!);
        }
      }
    }
  }
  return out;
}

/** A unit holds every herb once. */
export function unitDone(shape: Shape, grid: readonly number[], u: number): boolean {
  let m = 0;
  for (const i of shape.units[u]!) if (grid[i]) m |= bitOf(grid[i]!);
  return m === allBits(shape.size) && shape.units[u]!.every((i) => grid[i]);
}

export function isSolved(s: GardenState): boolean {
  return s.cells.every((v, i) => v === s.puzzle.solution[i]);
}

/** A grid is a finished plot: full and without repeats. */
export function isValidSolution(size: Size, grid: readonly number[]): boolean {
  const shape = shapeOf(size);
  return grid.length === size * size && grid.every((v) => Number.isInteger(v) && v >= 1 && v <= size) && shape.units.every((_, u) => unitDone(shape, grid, u));
}

// ---- step-by-step solver ----

/** Why a patch can be worked out: the only herb left for it, or the only place for its herb in a row, column or bed. */
type Reason = "cell" | "row" | "col" | "box";

export interface Placement {
  cell: number;
  herb: number;
  why: Reason;
}

/**
 * A patch that can be planted right away: first a herb with only one place
 * left in a bed (the easiest to spot), then in a row or column, then a patch
 * with only one herb left. Null if there is none, or the plot contradicts itself.
 */
function findSingle(shape: Shape, grid: readonly number[], cand: readonly number[]): Placement | null {
  return allSingles(shape, grid, cand, true)[0] ?? null;
}

/** The order allSingles goes through the units in, by garden size. */
const UNIT_ORDER = new Map<number, number[]>();

/** Every patch that can be planted right away, in findSingle's order (only the first with `one`). */
function allSingles(shape: Shape, grid: readonly number[], cand: readonly number[], one = false): Placement[] {
  const out: Placement[] = [];
  const n = shape.size;
  // Beds first, then rows, then columns (worked out once per size: the solver asks this a lot).
  let order = UNIT_ORDER.get(n);
  if (!order) UNIT_ORDER.set(n, (order = [...Array.from({ length: n }, (_, k) => 2 * n + k), ...Array.from({ length: 2 * n }, (_, k) => k)]));
  for (const u of order) {
    const cells = shape.units[u]!;
    let have = 0;
    for (const i of cells) if (grid[i]) have |= bitOf(grid[i]!);
    for (let v = 1; v <= n; v++) {
      const b = bitOf(v);
      if (have & b) continue;
      let at = -1;
      let count = 0;
      for (const i of cells) {
        if (cand[i]! & b) {
          at = i;
          count++;
        }
      }
      if (count === 1) {
        out.push({ cell: at, herb: v, why: unitKind(shape, u).kind });
        if (one) return out;
      }
    }
  }
  for (let i = 0; i < grid.length; i++) {
    if (!grid[i] && popcount(cand[i]!) === 1) {
      out.push({ cell: i, herb: herbOf(cand[i]!), why: "cell" });
      if (one) return out;
    }
  }
  return out;
}

/** Plant `v` at `i` and strike it from the peers' candidates. */
function place(shape: Shape, grid: number[], cand: number[], i: number, v: number): void {
  grid[i] = v;
  cand[i] = 0;
  const b = bitOf(v);
  for (const j of shape.peers[i]!) cand[j]! &= ~b;
}

/**
 * One round of the harder techniques, narrowing candidates without placing
 * anything. Returns whether anything changed.
 *  - Locked candidates: a herb whose places in a bed all lie in one row or
 *    column cannot go elsewhere in that line, and the other way round.
 *  - Naked pairs: two patches in a unit that can each only hold the same two
 *    herbs take those herbs from the rest of the unit.
 */
export function narrow(shape: Shape, grid: readonly number[], cand: number[]): boolean {
  const n = shape.size;
  let changed = false;
  const strike = (cells: readonly number[], skip: (i: number) => boolean, b: number) => {
    for (const i of cells) {
      if (!skip(i) && cand[i]! & b) {
        cand[i]! &= ~b;
        changed = true;
      }
    }
  };
  // Locked candidates, between every bed and every line it crosses.
  for (let box = 2 * n; box < 3 * n; box++) {
    const bc = shape.units[box]!;
    for (let v = 1; v <= n; v++) {
      const b = bitOf(v);
      const at = bc.filter((i) => cand[i]! & b);
      if (at.length < 2) continue;
      for (const k of [0, 1] as const) {
        const line = shape.unitsOf[at[0]!]![k];
        if (at.every((i) => shape.unitsOf[i]![k] === line)) strike(shape.units[line]!, (i) => shape.unitsOf[i]![2] === box, b);
      }
    }
  }
  for (let line = 0; line < 2 * n; line++) {
    const lc = shape.units[line]!;
    for (let v = 1; v <= n; v++) {
      const b = bitOf(v);
      const at = lc.filter((i) => cand[i]! & b);
      if (at.length < 2) continue;
      const box = shape.unitsOf[at[0]!]![2];
      if (at.every((i) => shape.unitsOf[i]![2] === box)) strike(shape.units[box]!, (i) => shape.unitsOf[i]![line < n ? 0 : 1] === line, b);
    }
  }
  // Naked pairs.
  for (const u of shape.units) {
    for (let a = 0; a < u.length; a++) {
      const ma = cand[u[a]!]!;
      if (grid[u[a]!] || popcount(ma) !== 2) continue;
      for (let c = a + 1; c < u.length; c++) {
        if (cand[u[c]!] !== ma || grid[u[c]!]) continue;
        strike(u, (i) => i === u[a] || i === u[c] || !!grid[i], ma & -ma);
        strike(u, (i) => i === u[a] || i === u[c] || !!grid[i], ma & ~(ma & -ma));
      }
    }
  }
  return changed;
}

export interface Solved {
  grid: number[];
  /** Whether the harder techniques (narrow) were needed. */
  hard: boolean;
}

/**
 * Work the plot out step by step, using singles only, or with `hard` also
 * the techniques in `narrow`. Returns the finished grid, or null if the
 * techniques get stuck (or the plot contradicts itself). Since each step is
 * forced, a plot this solves has exactly one solution.
 */
export function solveLogic(size: Size, start: readonly number[], hard: boolean): Solved | null {
  const shape = shapeOf(size);
  const grid = [...start];
  if (conflicts(shape, grid).size > 0) return null;
  const cand = candidates(shape, grid);
  let used = false;
  for (;;) {
    let empty = 0;
    for (let i = 0; i < grid.length; i++) {
      if (grid[i]) continue;
      if (cand[i] === 0) return null;
      empty++;
    }
    if (empty === 0) return { grid, hard: used };
    const p = findSingle(shape, grid, cand);
    if (p) {
      place(shape, grid, cand, p.cell, p.herb);
      continue;
    }
    if (hard && narrow(shape, grid, cand)) {
      used = true;
      continue;
    }
    return null;
  }
}

/** Count the plot's solutions by trying every possibility, stopping at `limit`. For tests and save checks. */
export function countSolutions(size: Size, start: readonly number[], limit = 2): number {
  const shape = shapeOf(size);
  const grid = [...start];
  if (conflicts(shape, grid).size > 0) return 0;
  let found = 0;
  const rec = (): void => {
    // The patch with the fewest options next.
    let best = -1;
    let bestMask = 0;
    let bestCount = size + 1;
    for (let i = 0; i < grid.length; i++) {
      if (grid[i]) continue;
      let used = 0;
      for (const j of shape.peers[i]!) if (grid[j]) used |= bitOf(grid[j]!);
      const m = allBits(size) & ~used;
      const c = popcount(m);
      if (c < bestCount) {
        best = i;
        bestMask = m;
        bestCount = c;
        if (c <= 1) break;
      }
    }
    if (best === -1) {
      found++;
      return;
    }
    for (let m = bestMask; m && found < limit; m &= m - 1) {
      grid[best] = herbOf(m & -m);
      rec();
    }
    grid[best] = 0;
  };
  rec();
  return found;
}

// ---- generation ----

/** A random finished plot. */
export function fullGrid(rng: RngState, size: Size): number[] {
  const shape = shapeOf(size);
  const grid = new Array<number>(size * size).fill(0);
  const rec = (): boolean => {
    let best = -1;
    let bestMask = 0;
    let bestCount = size + 1;
    for (let i = 0; i < grid.length; i++) {
      if (grid[i]) continue;
      let used = 0;
      for (const j of shape.peers[i]!) if (grid[j]) used |= bitOf(grid[j]!);
      const m = allBits(size) & ~used;
      const c = popcount(m);
      if (c < bestCount) {
        best = i;
        bestMask = m;
        bestCount = c;
      }
    }
    if (best === -1) return true;
    const opts: number[] = [];
    for (let m = bestMask; m; m &= m - 1) opts.push(herbOf(m & -m));
    shuffle(rng, opts);
    for (const v of opts) {
      grid[best] = v;
      if (rec()) return true;
    }
    grid[best] = 0;
    return false;
  };
  rec();
  return grid;
}

function shuffle<T>(rng: RngState, a: T[]): T[] {
  for (let i = a.length - 1; i > 0; i--) {
    const j = Math.floor(nextRandom(rng) * (i + 1));
    [a[i], a[j]] = [a[j]!, a[i]!];
  }
  return a;
}

/** Fewest starting plants to aim for, by size and tier. Digging stops earlier if the plot would need guessing. */
export const TARGET_GIVENS: Record<Size, readonly [number, number, number]> = {
  4: [7, 6, 5],
  6: [15, 12, 10],
  9: [36, 30, 24],
};

/**
 * Clear patches from a full plot, in mirrored pairs so the plot looks
 * balanced, as long as it stays solvable with the tier's techniques.
 */
export function dig(rng: RngState, size: Size, solution: readonly number[], tier: Tier): number[] {
  const n = size * size;
  const givens = [...solution];
  const target = TARGET_GIVENS[size][tier];
  const order = shuffle(rng, Array.from({ length: Math.ceil(n / 2) }, (_, i) => i));
  let count = n;
  for (const i of order) {
    const j = n - 1 - i;
    const k = i === j ? 1 : 2;
    if (count - k < target) continue;
    givens[i] = 0;
    givens[j] = 0;
    if (solveLogic(size, givens, tier === 2)) count -= k;
    else {
      givens[i] = solution[i]!;
      givens[j] = solution[j]!;
    }
  }
  return givens;
}

/** A new plot. Hard plots are dug a few times to find one that really needs more than singles. */
export function generate(rng: RngState, size: Size, tier: Tier): { givens: number[]; solution: number[] } {
  let out = { givens: [] as number[], solution: [] as number[] };
  for (let t = 0; t < (tier === 2 ? 6 : 1); t++) {
    const solution = fullGrid(rng, size);
    const givens = dig(rng, size, solution, tier);
    out = { givens, solution };
    if (tier < 2 || !solveLogic(size, givens, false)) break;
  }
  return out;
}

/**
 * Where on the old progress ramp each building stage plays (plots finished
 * that difficulty used to come with): 4x4 to learn on, 6x6, then 9x9
 * getting sparser and, at the last stage, harder.
 */
export const STAGE_AT: readonly number[] = [0, 2, 5, 9, 16];

/**
 * Size and tier of the next plot at the garden's stage. A hard plot now and
 * then gives way to an easier one for a breather.
 */
export function levelFor(s: GardenState): { size: Size; tier: Tier } {
  const k = rampAt(STAGE_AT, s.stage);
  if (k < 2) return { size: 4, tier: 0 };
  if (k < 4) return { size: 6, tier: 0 };
  if (k < 5) return { size: 6, tier: 1 };
  if (k < 9) return { size: 9, tier: 0 };
  if (k < 16) return { size: 9, tier: 1 };
  if (nextRandom(s) < 0.15) return { size: 9, tier: 0 };
  return { size: 9, tier: 2 };
}

/** Herbs paid for a plot: 10 for 4x4 up to 40 for a hard 9x9. */
function herbsFor(size: Size, tier: Tier): number {
  const base = size === 4 ? 2 : size === 6 ? 3 + tier : 6 + tier;
  return base * REWARD_SCALE;
}

export function makePuzzle(s: GardenState): void {
  const { size, tier } = levelFor(s);
  const { givens, solution } = generate(s, size, tier);
  const reward: Bundle = { herbs: herbsFor(size, tier) };
  if (nextRandom(s) < 0.35) reward[pick(s, TRICKLE)] = (size === 9 ? 2 : 1) * REWARD_SCALE;
  scalePay("garden", reward);
  const patron = pickOther(s, PATRONS, s.puzzle?.patron);
  const dish = pick(s, DISHES);
  s.puzzle = { size, tier, givens, solution, patron, dish, reward };
  s.cells = [...givens];
  s.notes = new Array<number>(size * size).fill(0);
  s.history = [];
  delete s.first;
  delete s.firstAt;
  if (size >= 6 && (s.stage ?? 1) >= BEE_STAGE && nextRandom(s) < BEE_CHANCE) {
    const bee = pickBee(s, s.puzzle);
    if (bee !== null) s.puzzle.bee = bee;
  }
}

export function newGarden(seed: number, stage = 1): GardenState {
  const s = { rngState: seed, solved: 0, stage, cells: [], notes: [], history: [], numbers: false } as unknown as GardenState;
  makePuzzle(s);
  return s;
}

/** Hand in a finished plot: returns its reward and sets out the next one, or null if not finished yet. */
export function finishPuzzle(s: GardenState): Bundle | null {
  if (!isSolved(s)) return null;
  const reward = s.puzzle.reward;
  s.solved++;
  makePuzzle(s);
  return reward;
}

// ---- playing ----

export const isGiven = (s: GardenState, i: number): boolean => s.puzzle.givens[i]! > 0;

/** Record and apply changes as one undoable step. Returns whether anything changed. */
function commit(s: GardenState, changes: [cell: number, herb: number, notes: number][]): boolean {
  const rec: number[] = [];
  for (const [i, v, m] of changes) {
    if (s.cells[i] === v && s.notes[i] === m) continue;
    rec.push(i, s.cells[i]!, s.notes[i]!);
    s.cells[i] = v;
    s.notes[i] = m;
  }
  if (rec.length === 0) return false;
  s.history.push(rec);
  if (s.history.length > HISTORY_LIMIT) {
    s.history.shift();
    // The step that finished the first unit may have gone from the history: then it stays.
    if (s.firstAt !== undefined) s.firstAt = Math.max(0, s.firstAt - 1);
  }
  track(s);
  return true;
}

/**
 * Plant herb `v` in patch `i`, or dig it up again if it is already there.
 * Planting tidies away the seed markers for that herb in the same row,
 * column and bed, since it cannot go there any more. Returns whether
 * anything changed (patches that started planted cannot be changed).
 */
export function plant(s: GardenState, i: number, v: number): boolean {
  if (isGiven(s, i) || v < 1 || v > s.puzzle.size) return false;
  if (s.cells[i] === v) return commit(s, [[i, 0, 0]]);
  const b = bitOf(v);
  const changes: [number, number, number][] = [[i, v, 0]];
  for (const j of shapeOf(s.puzzle.size).peers[i]!) if (s.notes[j]! & b) changes.push([j, s.cells[j]!, s.notes[j]! & ~b]);
  return commit(s, changes);
}

/** Toggle the seed marker for herb `v` on bare patch `i`. */
export function toggleNote(s: GardenState, i: number, v: number): boolean {
  if (s.cells[i] || v < 1 || v > s.puzzle.size) return false;
  return commit(s, [[i, 0, s.notes[i]! ^ bitOf(v)]]);
}

/** Clear a patch: the planted herb, or else its seed markers. */
export function clearPatch(s: GardenState, i: number): boolean {
  if (isGiven(s, i)) return false;
  return commit(s, [[i, 0, 0]]);
}

/** Take back the last step. Returns the patches it touched, or null if there is nothing to undo. */
export function undo(s: GardenState): number[] | null {
  const rec = s.history.pop();
  if (!rec) return null;
  const out: number[] = [];
  for (let k = rec.length - 3; k >= 0; k -= 3) {
    s.cells[rec[k]!] = rec[k + 1]!;
    s.notes[rec[k]!] = rec[k + 2]!;
    out.push(rec[k]!);
  }
  if (s.firstAt !== undefined && s.history.length < s.firstAt) {
    delete s.first;
    delete s.firstAt;
  }
  return out;
}

// ---- the bee skep ----

/** Building stage from which plots may have a bee skep. */
export const BEE_STAGE = 2;
/** Chance that a 6x6 or 9x9 plot has one. */
export const BEE_CHANCE = 0.4;
/** `first` when one step finished several units at once. */
export const FIRST_TIE = -1;

/** What the honey pays: herbs, more on a big plot. */
export function honeyPay(size: Size): Bundle {
  return scalePay("garden", { herbs: (size === 9 ? 3 : 2) * REWARD_SCALE });
}

/** The unit index of the skep's bed, if the plot has one. */
export function beeUnit(p: Pick<Puzzle, "size" | "bee">): number | undefined {
  return p.bee === undefined ? undefined : 2 * p.size + p.bee;
}

/** Units of the plot that hold every herb once. */
function doneUnits(size: Size, grid: readonly number[]): number[] {
  const shape = shapeOf(size);
  return shape.units.flatMap((_, u) => (unitDone(shape, grid, u) ? [u] : []));
}

/** After a step: note the first unit finished, if none has been yet. */
function track(s: GardenState): void {
  if (s.first !== undefined) return;
  const done = doneUnits(s.puzzle.size, s.cells);
  if (!done.length) return;
  s.first = done.length === 1 ? done[0]! : FIRST_TIE;
  s.firstAt = s.history.length;
}

/** Whether the skep's bed was finished first, alone. */
export function honeyed(s: GardenState): boolean {
  return s.first !== undefined && s.first === beeUnit(s.puzzle);
}

/** Take the honey from a finished plot whose skep's bed was finished first, or null. Call once, before `finishPuzzle`. */
export function takeHoney(s: GardenState): Bundle | null {
  return isSolved(s) && honeyed(s) ? honeyPay(s.puzzle.size) : null;
}

/**
 * A bed for the skep: one with at least three bare patches, on a plot with
 * nothing finished yet, where planting the whole bed leaves every row and
 * column through it unfinished (so it can be finished first, alone). Null if
 * there is none.
 */
function pickBee(rng: RngState, p: Puzzle): number | null {
  const shape = shapeOf(p.size);
  if (doneUnits(p.size, p.givens).length) return null;
  const ok: number[] = [];
  for (let b = 0; b < p.size; b++) {
    const bed = shape.units[2 * p.size + b]!;
    if (bed.filter((i) => !p.givens[i]).length < 3) continue;
    const grid = [...p.givens];
    for (const i of bed) grid[i] = p.solution[i]!;
    if (doneUnits(p.size, grid).every((u) => u === 2 * p.size + b)) ok.push(b);
  }
  return ok.length ? pick(rng, ok) : null;
}

/** How many of herb `v` are planted (to grey out herbs that are all placed). */
export function countPlanted(s: GardenState, v: number): number {
  return s.cells.reduce((n, x) => n + (x === v ? 1 : 0), 0);
}

// ---- hint ----

export type Hint =
  /** A planted herb that does not belong there. */
  | { kind: "mistake"; cell: number }
  /** A patch that can be worked out now, and why. `deep` when it needs more than spotting a single. */
  | { kind: "step"; cell: number; herb: number; why: Reason; unit: number; deep: boolean };

/**
 * The next thing to look at: first any herb planted in the wrong place,
 * otherwise a patch that can be worked out from what is planted. Seed
 * markers are ignored, since they may be wrong. Null when the plot is full.
 */
export function hint(s: GardenState): Hint | null {
  const { size, solution } = s.puzzle;
  for (let i = 0; i < s.cells.length; i++) {
    if (s.cells[i] && s.cells[i] !== solution[i]) return { kind: "mistake", cell: i };
  }
  if (s.cells.every((v) => v)) return null;
  const shape = shapeOf(size);
  const cand = candidates(shape, s.cells);
  let deep = false;
  // While nothing is finished, a skep's bed comes first: a step there, else one that finishes nothing.
  const bee = s.first === undefined ? beeUnit(s.puzzle) : undefined;
  const finishes = (p: Placement) => {
    const grid = [...s.cells];
    grid[p.cell] = p.herb;
    return shape.unitsOf[p.cell]!.filter((u) => unitDone(shape, grid, u));
  };
  const pickStep = (all: Placement[]): Placement | undefined =>
    bee === undefined ? all[0] : all.find((p) => shape.unitsOf[p.cell]![2] === bee && finishes(p).every((u) => u === bee))
      ?? all.find((p) => !finishes(p).length) ?? all[0];
  for (let round = 0; round < 50; round++) {
    const p = pickStep(bee === undefined ? [findSingle(shape, s.cells, cand)].filter((x) => x !== null) : allSingles(shape, s.cells, cand));
    if (p) {
      const [r, c, b] = shape.unitsOf[p.cell]!;
      const unit = p.why === "row" ? r : p.why === "col" ? c : b;
      return { kind: "step", cell: p.cell, herb: p.herb, why: p.why, unit, deep };
    }
    if (!narrow(shape, s.cells, cand)) break;
    deep = true;
  }
  // The techniques are stuck (cannot happen for generated plots): point at any bare patch.
  const i = s.cells.findIndex((v) => !v);
  return { kind: "step", cell: i, herb: solution[i]!, why: "cell", unit: shape.unitsOf[i]![2], deep: true };
}

// ---- Validation of saved data ----

const shortString = (v: unknown, max: number): v is string => typeof v === "string" && v.length > 0 && v.length <= max;

const intArray = (v: unknown, len: number, max: number): v is number[] =>
  Array.isArray(v) && v.length === len && v.every((x) => Number.isInteger(x) && x >= 0 && x <= max);

function parseHistory(v: unknown, size: Size, givens: readonly number[]): number[][] {
  if (!Array.isArray(v)) return [];
  const out: number[][] = [];
  for (const rec of v.slice(-HISTORY_LIMIT)) {
    if (!Array.isArray(rec) || rec.length === 0 || rec.length % 3 !== 0) return [];
    for (let k = 0; k < rec.length; k += 3) {
      const [i, h, m] = [rec[k], rec[k + 1], rec[k + 2]];
      if (!Number.isInteger(i) || i < 0 || i >= size * size || givens[i]) return [];
      if (!Number.isInteger(h) || h < 0 || h > size || !Number.isInteger(m) || m < 0 || m > allBits(size)) return [];
    }
    out.push([...(rec as number[])]);
  }
  return out;
}

/**
 * Restore saved garden state, or null if it is unusable. A damaged plot is
 * replaced by a fresh order and damaged plantings are cleared, keeping the
 * player's progress in `solved`.
 */
/** Validates saved data; a plot that has to be set out again is made for `stage`. */
export function parseGarden(raw: unknown, stage = 1): GardenState | null {
  if (typeof raw !== "object" || raw === null) return null;
  const r = raw as Record<string, unknown>;
  if (typeof r.rngState !== "number" || !Number.isFinite(r.rngState)) return null;
  const solved = countOf(r, "solved");
  const s = { rngState: r.rngState | 0, solved, stage, cells: [], notes: [], history: [], numbers: r.numbers === true } as unknown as GardenState;
  const p = (typeof r.puzzle === "object" && r.puzzle !== null ? r.puzzle : {}) as Record<string, unknown>;
  const size = p.size;
  const tier = p.tier === 0 || p.tier === 1 || p.tier === 2 ? p.tier : 0;
  const ok =
    isSize(size) && intArray(p.solution, size * size, size) && isValidSolution(size, p.solution) &&
    intArray(p.givens, size * size, size) && p.givens.every((v, i) => v === 0 || v === (p.solution as number[])[i]) &&
    solveLogic(size, p.givens, true) !== null;
  if (!ok) {
    makePuzzle(s);
    return s;
  }
  const givens = [...(p.givens as number[])];
  s.puzzle = {
    size, tier, givens, solution: [...(p.solution as number[])],
    patron: shortString(p.patron, 16) ? p.patron : pick(s, PATRONS),
    dish: shortString(p.dish, 24) ? p.dish : pick(s, DISHES),
    reward: parseBundle(p.reward),
  };
  if (!s.puzzle.reward.herbs) s.puzzle.reward.herbs = payOf("garden", herbsFor(size, tier));
  if (size >= 6 && Number.isInteger(p.bee) && (p.bee as number) >= 0 && (p.bee as number) < size) s.puzzle.bee = p.bee as number;
  const n = size * size;
  if (intArray(r.cells, n, size) && r.cells.every((v, i) => !givens[i] || v === givens[i]) && intArray(r.notes, n, allBits(size))) {
    s.cells = [...r.cells];
    s.notes = r.notes.map((m, i) => (s.cells[i] ? 0 : m));
    s.history = parseHistory(r.history, size, givens);
    // The first unit finished, if it still holds every herb once; with none saved, whatever is finished now.
    const done = doneUnits(size, s.cells);
    const first = r.first;
    const firstAt = Number.isInteger(r.firstAt) && (r.firstAt as number) >= 0 && (r.firstAt as number) <= s.history.length ? (r.firstAt as number) : 0;
    if (first === FIRST_TIE && done.length) [s.first, s.firstAt] = [FIRST_TIE, firstAt];
    else if (Number.isInteger(first) && done.includes(first as number)) [s.first, s.firstAt] = [first as number, firstAt];
    else track(s);
  } else {
    s.cells = [...givens];
    s.notes = new Array<number>(n).fill(0);
  }
  return s;
}
