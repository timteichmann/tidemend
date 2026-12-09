// SPDX-FileCopyrightText: 2026 Tim Teichmann
// SPDX-License-Identifier: AGPL-3.0-only
/**
 * Moorings (boats by their buoys) rules, free of any rendering so they can
 * be tested.
 *
 * The mooring field is a grid of water with buoys on some squares. Every
 * buoy gets one boat, moored on a square right beside it (above, below,
 * left or right). Boats never touch each other, not even corner to corner.
 * The numbers along the edge say how many boats lie in each row and each
 * column. The field is moored when the boats keep every rule; the player
 * may also mark squares as open water, which only helps them think.
 *
 * Every field reads to the end without a guess (see `solve`): the numbers
 * and buoys prove every square, so there is exactly one way to moor it.
 * Hints only tell what the field already proves, starting from the boats
 * the player has right. From the third tier on, some squares can only be
 * proved by trying a boat there and finding that a rule breaks.
 *
 * From the second stage on, a buoy now and then flies the fruit barge's
 * pennant. Moor the barge beside it as the very first boat on the field,
 * and finish the field, for extra fruit. Undo or Restart takes the race back.
 */
import { msg } from "../../engine/i18n";
import { REWARD_SCALE, type Bundle, type ResourceId, parseBundle } from "../../core/resources";
import { nextRandom, pick, randInt, type RngState } from "../../engine/rng";
import { FOLK, orderReward, orderTier, pickOther, tierPay } from "../orders";
import { payOf, scalePay } from "../pay";
import { countOf, isInt, savedState } from "../saved";

/** What a square holds as the player has marked it. */
export const EMPTY = 0;
export const BOAT = 1;
export const WATER = 2;
export type Mark = typeof EMPTY | typeof BOAT | typeof WATER;

export interface Puzzle {
  cols: number;
  rows: number;
  /** Squares with a buoy, ascending. */
  buoys: number[];
  /** Where the boats lie, ascending: the one way to moor the field. */
  boats: number[];
  /** Boats in each row, top to bottom. */
  rowCounts: number[];
  /** Boats in each column, left to right. */
  colCounts: number[];
  /** Difficulty step this field was made for (see TIERS). */
  tier: number;
  who: string;
  ask: string;
  reward: Bundle;
  /** The buoy flying the fruit barge's pennant, on some fields from the second stage on. */
  barge?: number;
}

/** A move for undo: the squares it changed and what they held before. */
export interface Step {
  cells: number[];
  was: Mark[];
  /** The first boat put on the field by then (see MooringsState.first). */
  first?: number;
}

export interface MooringsState extends RngState {
  puzzle: Puzzle;
  /** What the player has put on every square; buoys stay EMPTY. */
  marks: Mark[];
  /** Moves before now, for undo; the newest last. */
  history: Step[];
  /** The first square a boat was put on since the field was set out or restarted; unset until then. */
  first?: number;
  /** Orders finished so far. */
  solved: number;
  /** The building's stage (1..5), set by the scene; difficulty follows it (see STAGE_AT). */
  stage?: number;
}

export const ASKS = [
  msg("wants the fruit boats in for market"), msg("asks for room for the plum barge"), msg("wants a berth for the cherry boat"),
  msg("asks to moor the cider apples"), msg("wants the pear boats tied up"), msg("asks for the orange boat from the south"),
  msg("wants the berry punts in by noon"), msg("asks for a berth for the fig smack"), msg("wants the quince boats moored"),
  msg("asks for the damson fleet"), msg("wants the lemon ketch tied up"),
] as const;

/** Off-trade resources the moorings yield as a trickle (soft interdependence). */
export const TRICKLE: readonly ResourceId[] = ["timber", "iron", "cloth", "herbs", "tincture", "goods", "fish"];

/** Most undo steps kept. */
const HISTORY = 400;

// ---- the grid ----

type Shape = Pick<Puzzle, "cols" | "rows">;

/** Neighbours of every square, cached per grid shape: the four sides and the eight around. */
interface Geometry {
  side: number[][];
  ring: number[][];
  rows: number[][];
  cols: number[][];
}
const GEOMETRY = new Map<string, Geometry>();

function geometry(p: Shape): Geometry {
  const key = `${p.cols}x${p.rows}`;
  let g = GEOMETRY.get(key);
  if (g) return g;
  const side: number[][] = [];
  const ring: number[][] = [];
  for (let i = 0; i < p.cols * p.rows; i++) {
    const r = Math.floor(i / p.cols);
    const c = i % p.cols;
    const s: number[] = [];
    const a: number[] = [];
    for (let dr = -1; dr <= 1; dr++) {
      for (let dc = -1; dc <= 1; dc++) {
        if (!dr && !dc) continue;
        const rr = r + dr;
        const cc = c + dc;
        if (rr < 0 || cc < 0 || rr >= p.rows || cc >= p.cols) continue;
        a.push(rr * p.cols + cc);
        if (!dr || !dc) s.push(rr * p.cols + cc);
      }
    }
    side.push(s);
    ring.push(a);
  }
  const rows = Array.from({ length: p.rows }, (_, r) => Array.from({ length: p.cols }, (_, c) => r * p.cols + c));
  const cols = Array.from({ length: p.cols }, (_, c) => Array.from({ length: p.rows }, (_, r) => r * p.cols + c));
  g = { side, ring, rows, cols };
  GEOMETRY.set(key, g);
  return g;
}

/** The up to four squares beside square `i`. */
export function sides(p: Shape, i: number): readonly number[] {
  return geometry(p).side[i]!;
}

/** The up to eight squares around square `i`. */
export function around(p: Shape, i: number): readonly number[] {
  return geometry(p).ring[i]!;
}

export function isBuoy(p: Pick<Puzzle, "buoys">, i: number): boolean {
  return p.buoys.includes(i);
}

/** Squares the player has put a boat on, ascending. */
export function boatsOf(marks: readonly Mark[]): number[] {
  const out: number[] = [];
  marks.forEach((m, i) => m === BOAT && out.push(i));
  return out;
}

/** Boats in row `r` and in column `c` as marked. */
export function rowBoats(p: Shape, marks: readonly Mark[], r: number): number {
  let n = 0;
  for (let c = 0; c < p.cols; c++) if (marks[r * p.cols + c] === BOAT) n++;
  return n;
}

export function colBoats(p: Shape, marks: readonly Mark[], c: number): number {
  let n = 0;
  for (let r = 0; r < p.rows; r++) if (marks[r * p.cols + c] === BOAT) n++;
  return n;
}

/**
 * Pair every boat with a buoy beside it and every buoy with a boat beside
 * it, where `can(i)` says a square may hold a boat. Returns whether both
 * can be done (Mendelsohn-Dulmage: then one pairing does both at once).
 */
function pairable(p: Pick<Puzzle, "cols" | "rows" | "buoys">, can: (i: number) => boolean, boats: readonly number[]): boolean {
  const g = geometry(p);
  // Every buoy to a square that can hold a boat.
  const owner = new Map<number, number>();
  const tryBuoy = (b: number, seen: Set<number>): boolean => {
    for (const j of g.side[b]!) {
      if (!can(j) || seen.has(j)) continue;
      seen.add(j);
      const o = owner.get(j);
      if (o === undefined || tryBuoy(o, seen)) {
        owner.set(j, b);
        return true;
      }
    }
    return false;
  };
  for (const b of p.buoys) if (!tryBuoy(b, new Set())) return false;
  // Every boat to a buoy.
  const held = new Map<number, number>();
  const buoys = new Set(p.buoys);
  const tryBoat = (k: number, seen: Set<number>): boolean => {
    for (const b of g.side[k]!) {
      if (!buoys.has(b) || seen.has(b)) continue;
      seen.add(b);
      const o = held.get(b);
      if (o === undefined || tryBoat(o, seen)) {
        held.set(b, k);
        return true;
      }
    }
    return false;
  };
  for (const k of boats) if (!tryBoat(k, new Set())) return false;
  return true;
}

/** Whether `boats` moor the field by every rule. */
export function moors(p: Pick<Puzzle, "cols" | "rows" | "buoys" | "rowCounts" | "colCounts">, boats: readonly number[]): boolean {
  if (boats.length !== p.buoys.length) return false;
  const set = new Set(boats);
  for (const k of boats) {
    if (p.buoys.includes(k)) return false;
    if (around(p, k).some((j) => set.has(j))) return false;
  }
  const rows = new Array<number>(p.rows).fill(0);
  const cols = new Array<number>(p.cols).fill(0);
  for (const k of boats) {
    rows[Math.floor(k / p.cols)]!++;
    cols[k % p.cols]!++;
  }
  if (rows.some((n, r) => n !== p.rowCounts[r]) || cols.some((n, c) => n !== p.colCounts[c])) return false;
  return pairable(p, (i) => set.has(i), boats);
}

export function isSolved(s: Pick<MooringsState, "puzzle" | "marks">): boolean {
  return moors(s.puzzle, boatsOf(s.marks));
}

/** What breaks the rules as marked, to show on the field: boats touching, lines with too many, and boats with no buoy beside them. */
export interface Trouble {
  touching: number[];
  rowsOver: number[];
  colsOver: number[];
  adrift: number[];
}

export function trouble(s: Pick<MooringsState, "puzzle" | "marks">): Trouble {
  const p = s.puzzle;
  const boats = boatsOf(s.marks);
  const set = new Set(boats);
  const touching = boats.filter((k) => around(p, k).some((j) => set.has(j)));
  const adrift = boats.filter((k) => !sides(p, k).some((j) => isBuoy(p, j)));
  const rowsOver: number[] = [];
  const colsOver: number[] = [];
  for (let r = 0; r < p.rows; r++) if (rowBoats(p, s.marks, r) > p.rowCounts[r]!) rowsOver.push(r);
  for (let c = 0; c < p.cols; c++) if (colBoats(p, s.marks, c) > p.colCounts[c]!) colsOver.push(c);
  return { touching, rowsOver, colsOver, adrift };
}

// ---- reasoning ----

/** Why a square is proved: the only free side of a buoy, a row or column that needs all its free squares or has its boats, beside a boat, too far from any buoy, or trying the other way breaks a rule. */
export type Reason = "buoy" | "row" | "col" | "near" | "far" | "try";

/** One square proved, in the order the reasoning got to it. */
export interface Proof {
  cell: number;
  mark: typeof BOAT | typeof WATER;
  why: Reason;
}

/** Squares known: EMPTY while open, BOAT or WATER once proved. Buoys count as WATER. */
type Known = Int8Array;

/**
 * What the numbers and buoys prove from `v` with the simple rules alone,
 * filled into `v`; each square proved is added to `log` if given. Returns
 * false if `v` breaks a rule.
 */
function propagate(p: Pick<Puzzle, "cols" | "rows" | "buoys" | "rowCounts" | "colCounts">, v: Known, log?: Proof[]): boolean {
  const g = geometry(p);
  const set = (i: number, m: typeof BOAT | typeof WATER, why: Reason) => {
    v[i] = m;
    log?.push({ cell: i, mark: m, why });
  };
  const line = (cells: number[], need: number, why: Reason): boolean | null => {
    let boats = 0;
    let open = 0;
    for (const i of cells) {
      if (v[i] === BOAT) boats++;
      else if (v[i] === EMPTY) open++;
    }
    if (boats > need || boats + open < need) return false;
    if (!open || (boats !== need && boats + open !== need)) return null;
    const m = boats === need ? WATER : BOAT;
    for (const i of cells) if (v[i] === EMPTY) set(i, m, why);
    return true;
  };
  const { rows, cols } = g;
  for (let changed = true; changed; ) {
    changed = false;
    // No boat beside another.
    for (let i = 0; i < v.length; i++) {
      if (v[i] !== BOAT) continue;
      for (const j of g.ring[i]!) {
        if (v[j] === BOAT) return false;
        if (v[j] === EMPTY) {
          set(j, WATER, "near");
          changed = true;
        }
      }
    }
    // A buoy with one free side left and no boat yet.
    for (const b of p.buoys) {
      let boat = false;
      let free = -1;
      let frees = 0;
      for (const j of g.side[b]!) {
        if (v[j] === BOAT) boat = true;
        else if (v[j] === EMPTY) {
          free = j;
          frees++;
        }
      }
      if (boat) continue;
      if (!frees) return false;
      if (frees === 1) {
        set(free, BOAT, "buoy");
        changed = true;
      }
    }
    // Rows and columns.
    for (let r = 0; r < p.rows; r++) {
      const k = line(rows[r]!, p.rowCounts[r]!, "row");
      if (k === false) return false;
      if (k) changed = true;
    }
    for (let c = 0; c < p.cols; c++) {
      const k = line(cols[c]!, p.colCounts[c]!, "col");
      if (k === false) return false;
      if (k) changed = true;
    }
  }
  const boats: number[] = [];
  for (let i = 0; i < v.length; i++) if (v[i] === BOAT) boats.push(i);
  return pairable(p, (i) => v[i] !== WATER, boats);
}

/** The field before anything is proved: buoys, and squares with no buoy beside them, are water. */
function startKnown(p: Pick<Puzzle, "cols" | "rows" | "buoys">, log?: Proof[]): Known {
  const v = new Int8Array(p.cols * p.rows);
  for (const b of p.buoys) v[b] = WATER;
  for (let i = 0; i < v.length; i++) {
    if (v[i] || sides(p, i).some((j) => p.buoys.includes(j))) continue;
    v[i] = WATER;
    log?.push({ cell: i, mark: WATER, why: "far" });
  }
  return v;
}

/**
 * One round of trying: for each open square, a boat there (or open water)
 * that breaks a rule once the simple rules have run proves the other. Each
 * square proved this way is set in `v` and logged. Returns how many.
 */
function tryRound(p: Pick<Puzzle, "cols" | "rows" | "buoys" | "rowCounts" | "colCounts">, v: Known, log: Proof[] | undefined, one: boolean): number {
  let found = 0;
  for (let i = 0; i < v.length; i++) {
    if (v[i] !== EMPTY) continue;
    for (const m of [BOAT, WATER] as const) {
      const t = Int8Array.from(v);
      t[i] = m;
      if (propagate(p, t)) continue;
      const other = m === BOAT ? WATER : BOAT;
      v[i] = other;
      log?.push({ cell: i, mark: other, why: "try" });
      found++;
      break;
    }
    if (found && one) return found;
  }
  return found;
}

/** How a field reads: whether it reads to the end, and how much trying that took. */
export interface Reading {
  done: boolean;
  /** Rounds of trying squares (0: the simple rules alone do it); with `one`, the squares proved by trying. */
  tries: number;
  /** Squares proved, in order. */
  log: Proof[];
}

/**
 * Read the field from what is known (`from`: the player's boats and water
 * that are right, or nothing) to the end, as far as it goes without a
 * guess. `maxTries` caps the rounds of trying; with `one`, each round
 * stops at the first square it proves, and the simple rules go first again.
 */
export function solve(p: Pick<Puzzle, "cols" | "rows" | "buoys" | "rowCounts" | "colCounts">, from?: readonly Mark[], maxTries = Infinity, one = false): Reading {
  const log: Proof[] = [];
  const v = startKnown(p, log);
  if (from) from.forEach((m, i) => m !== EMPTY && !v[i] && (v[i] = m));
  let tries = 0;
  for (;;) {
    if (!propagate(p, v, log)) return { done: false, tries, log };
    if (!v.includes(EMPTY)) break;
    if (tries >= maxTries) return { done: false, tries, log };
    if (!tryRound(p, v, log, one)) return { done: false, tries, log };
    tries++;
  }
  const boats: number[] = [];
  v.forEach((m, i) => m === BOAT && boats.push(i));
  return { done: moors(p, boats), tries, log };
}

/**
 * What a hint tells, in this order: a mark that is wrong (a boat where none
 * goes, or water where one does), then the next boat the field proves from
 * the player's right marks. While the barge's race is on, its boat comes
 * first once it is proved.
 */
export type Hint =
  | { kind: "wrong"; cell: number }
  | { kind: "boat"; cell: number; why: Reason };

export function hint(s: MooringsState): Hint | null {
  if (isSolved(s)) return null;
  const p = s.puzzle;
  const want = new Set(p.boats);
  const wrong = s.marks.findIndex((m, i) => (m === BOAT && !want.has(i)) || (m === WATER && want.has(i)));
  if (wrong >= 0) return { kind: "wrong", cell: wrong };
  const r = solve(p, s.marks, Infinity, true);
  const open = r.log.filter((x) => x.mark === BOAT && s.marks[x.cell] !== BOAT);
  const barge = bargeBoat(p);
  if (barge !== null && s.first === undefined) {
    const b = open.find((x) => x.cell === barge);
    if (b) return { kind: "boat", cell: b.cell, why: b.why };
  }
  if (open.length) return { kind: "boat", cell: open[0]!.cell, why: open[0]!.why };
  // Not reached for fields that read to the end; any missing boat, to be safe.
  const missing = p.boats.find((k) => s.marks[k] !== BOAT);
  return missing === undefined ? null : { kind: "boat", cell: missing, why: "try" };
}

// ---- play ----

function remember(s: MooringsState, cells: number[]): void {
  const step: Step = { cells: [...cells], was: cells.map((c) => s.marks[c]!) };
  if (s.first !== undefined) step.first = s.first;
  s.history.push(step);
  if (s.history.length > HISTORY) s.history.splice(0, s.history.length - HISTORY);
}

/**
 * Put `mark` on every square of `cells` that isn't a buoy, as one move (a
 * drag paints many). Returns the squares that changed.
 */
export function paint(s: MooringsState, cells: readonly number[], mark: Mark): number[] {
  const p = s.puzzle;
  const n = p.cols * p.rows;
  const changed = [...new Set(cells)].filter((i) => isInt(i, 0, n - 1) && !isBuoy(p, i) && s.marks[i] !== mark);
  if (!changed.length) return [];
  remember(s, changed);
  for (const i of changed) s.marks[i] = mark;
  if (mark === BOAT && s.first === undefined) s.first = changed[0]!;
  return changed;
}

/** Fill the open squares of a row or column whose boats are all moored with water. Returns the squares filled. */
export function fillLine(s: MooringsState, kind: "row" | "col", k: number): number[] {
  const p = s.puzzle;
  const cells = kind === "row"
    ? Array.from({ length: p.cols }, (_, c) => k * p.cols + c)
    : Array.from({ length: p.rows }, (_, r) => r * p.cols + k);
  const have = kind === "row" ? rowBoats(p, s.marks, k) : colBoats(p, s.marks, k);
  const need = kind === "row" ? p.rowCounts[k] : p.colCounts[k];
  if (need === undefined || have !== need) return [];
  return paint(s, cells.filter((i) => s.marks[i] === EMPTY), WATER);
}

/** Take back the last move. Returns false if there is nothing to undo. */
export function undo(s: MooringsState): boolean {
  const last = s.history.pop();
  if (!last) return false;
  last.cells.forEach((c, k) => (s.marks[c] = last.was[k]!));
  if (last.first === undefined) delete s.first;
  else s.first = last.first;
  return true;
}

/** Clear every mark off the field. That can be undone too. */
export function restart(s: MooringsState): boolean {
  const changed = s.marks.flatMap((m, i) => (m === EMPTY ? [] : [i]));
  if (!changed.length && s.first === undefined) return false;
  remember(s, changed);
  for (const i of changed) s.marks[i] = EMPTY;
  delete s.first;
  return true;
}

/** Boats still to moor, as the player sees it: buoys less boats on the field. */
export function boatsLeft(s: Pick<MooringsState, "puzzle" | "marks">): number {
  return s.puzzle.buoys.length - boatsOf(s.marks).length;
}

// ---- difficulty ----

export interface Tier {
  cols: number;
  rows: number;
  boats: number;
  /** Squares the field may need trying to read (0: the simple rules alone do it). */
  maxTries: number;
  /** Squares it must need trying at least, so the harder fields ask for some. */
  minTries: number;
}

const T = (cols: number, rows: number, boats: number, maxTries: number, minTries = 0): Tier => ({ cols, rows, boats, maxTries, minTries });

/** One step per order at first, then one every two, up to the last. */
export const TIERS: readonly Tier[] = [
  T(5, 5, 4, 0),
  T(6, 6, 6, 0),
  T(6, 7, 7, 0),
  T(7, 7, 8, 1),
  T(7, 8, 10, 2),
  T(8, 8, 11, 3),
  T(8, 9, 13, 4, 1),
  T(9, 9, 15, 5, 1),
  T(9, 10, 17, 6, 2),
  T(10, 10, 19, 8, 3),
];
export const MAX_TIER = TIERS.length - 1;

/** Where on the progress ramp (puzzles finished) each building stage plays: tiers 0, 2, 4, 6 and the last. */
export const STAGE_AT: readonly number[] = [0, 2, 5, 9, 14];

export function tierFor(s: MooringsState): number {
  return orderTier(s, STAGE_AT, s.stage, MAX_TIER);
}

/** Fruit paid for an order of a tier: 15 for the easiest, 40 for the hardest. */
export function fruitFor(tier: number): number {
  return tierPay(tier, MAX_TIER);
}

// ---- the fruit barge ----

/** Building stage from which fields may have the barge's buoy. */
export const BARGE_STAGE = 2;
/** Chance that a field has it. */
export const BARGE_CHANCE = 0.4;

/** What landing the barge first pays: half an order's fruit or so, more on harder fields. */
export function bargePay(tier: number): Bundle {
  return scalePay("moorings", { fruit: (2 + Math.ceil(tier / 2)) * REWARD_SCALE });
}

/** The square the barge moors on: the one boat beside its buoy. Null on fields without it. */
export function bargeBoat(p: Pick<Puzzle, "cols" | "rows" | "boats" | "barge">): number | null {
  if (p.barge === undefined) return null;
  const by = sides(p, p.barge).filter((j) => p.boats.includes(j));
  return by.length === 1 ? by[0]! : null;
}

/** Whether the race for the barge is still open: no boat on the field yet since the start (or a restart). */
export const bargeWaiting = (s: MooringsState): boolean => s.puzzle.barge !== undefined && s.first === undefined;

/** Whether the barge was the first boat moored. */
export function bargeFirst(s: MooringsState): boolean {
  const b = bargeBoat(s.puzzle);
  return b !== null && s.first === b;
}

/** Take the barge's pay from a moored field whose first boat was the barge, or null. Call once, before `finishPuzzle`. */
export function takeBarge(s: MooringsState): Bundle | null {
  return isSolved(s) && bargeFirst(s) ? bargePay(s.puzzle.tier) : null;
}

// ---- generation ----

/** Boats laid out at random, none touching, each with its own buoy beside it. Null if they didn't all fit. */
export function layBoats(rng: RngState, t: Pick<Tier, "cols" | "rows" | "boats">): { boats: number[]; buoys: number[] } | null {
  const n = t.cols * t.rows;
  const shape = { cols: t.cols, rows: t.rows };
  const order = Array.from({ length: n }, (_, i) => i);
  for (let k = n - 1; k > 0; k--) {
    const j = randInt(rng, 0, k);
    [order[k], order[j]] = [order[j]!, order[k]!];
  }
  const boat = new Uint8Array(n);
  const buoy = new Uint8Array(n);
  const boats: number[] = [];
  const buoys: number[] = [];
  for (const i of order) {
    if (boats.length === t.boats) break;
    if (boat[i] || buoy[i] || around(shape, i).some((j) => boat[j])) continue;
    const free = sides(shape, i).filter((j) => !boat[j] && !buoy[j]);
    if (!free.length) continue;
    const b = free[randInt(rng, 0, free.length - 1)]!;
    boat[i] = 1;
    buoy[b] = 1;
    boats.push(i);
    buoys.push(b);
  }
  if (boats.length < t.boats) return null;
  return { boats: boats.sort((a, b) => a - b), buoys: buoys.sort((a, b) => a - b) };
}

/** A field of tier `t` that reads to the end within the tier's rounds of trying. */
export function makeField(rng: RngState, t: Tier): Pick<Puzzle, "cols" | "rows" | "buoys" | "boats" | "rowCounts" | "colCounts"> {
  for (let attempt = 0; ; attempt++) {
    // Very rarely the tier's rules are hard to meet: after many tries, take any field that reads to the end.
    const loose = attempt >= 300;
    const laid = layBoats(rng, t);
    if (!laid) continue;
    const rowCounts = new Array<number>(t.rows).fill(0);
    const colCounts = new Array<number>(t.cols).fill(0);
    for (const k of laid.boats) {
      rowCounts[Math.floor(k / t.cols)]!++;
      colCounts[k % t.cols]!++;
    }
    const f = { cols: t.cols, rows: t.rows, ...laid, rowCounts, colCounts };
    const r = solve(f, undefined, loose ? Infinity : t.maxTries, true);
    if (!r.done) continue;
    if (!loose && r.tries < t.minTries) continue;
    return f;
  }
}

/** A buoy for the barge: one with a single boat beside it, so its berth is plain once the field is read. */
function pickBarge(rng: RngState, p: Puzzle): number | null {
  const ok = p.buoys.filter((b) => sides(p, b).filter((j) => p.boats.includes(j)).length === 1);
  return ok.length ? ok[randInt(rng, 0, ok.length - 1)]! : null;
}

export function makePuzzle(s: MooringsState): void {
  const tier = tierFor(s);
  const t = TIERS[tier]!;
  const reward = orderReward(s, "moorings", { fruit: fruitFor(tier) }, TRICKLE, tier >= 5 ? 2 : 1);
  const who = pickOther(s, FOLK, s.puzzle?.who);
  const ask = pick(s, ASKS);
  const f = makeField(s, t);
  s.puzzle = { ...f, tier, who, ask, reward };
  s.marks = new Array<Mark>(t.cols * t.rows).fill(EMPTY);
  s.history = [];
  delete s.first;
  if ((s.stage ?? 1) >= BARGE_STAGE && nextRandom(s) < BARGE_CHANCE) {
    const b = pickBarge(s, s.puzzle);
    if (b !== null) s.puzzle.barge = b;
  }
}

export function newMoorings(seed: number, stage = 1): MooringsState {
  const s = { rngState: seed, stage, solved: 0 } as unknown as MooringsState;
  makePuzzle(s);
  return s;
}

/** Hand in a moored field: returns its reward and sets out the next, or null if not done yet. */
export function finishPuzzle(s: MooringsState): Bundle | null {
  if (!isSolved(s)) return null;
  const reward = s.puzzle.reward;
  s.solved++;
  makePuzzle(s);
  return reward;
}

// ---- Validation of saved data ----

/** Squares of the grid in strictly ascending order, each passing `ok`. */
function cellList(x: unknown, n: number, ok: (i: number) => boolean): number[] | null {
  if (!Array.isArray(x) || x.length > n) return null;
  if (!x.every((i, k) => isInt(i, 0, n - 1) && ok(i) && (k === 0 || i > (x[k - 1] as number)))) return null;
  return [...(x as number[])];
}

const isMark = (m: unknown): m is Mark => m === EMPTY || m === BOAT || m === WATER;

/**
 * Restore saved moorings state, or null if it is unusable. A broken field
 * is replaced by a fresh one, keeping the player's progress; broken marks
 * are cleared and broken undo steps dropped.
 */
export function parseMoorings(raw: unknown, stage = 1): MooringsState | null {
  const r = savedState(raw);
  if (!r) return null;
  const solved = countOf(r, "solved");
  const s = { rngState: r.rngState | 0, stage, solved } as unknown as MooringsState;
  const p = (typeof r.puzzle === "object" && r.puzzle !== null ? r.puzzle : {}) as Record<string, unknown>;
  const { cols, rows } = p;
  const shape = isInt(cols, 3, 12) && isInt(rows, 3, 12);
  const n = shape ? (cols as number) * (rows as number) : 0;
  const buoys = shape ? cellList(p.buoys, n, () => true) : null;
  const boats = shape && buoys ? cellList(p.boats, n, (i) => !buoys.includes(i)) : null;
  const counts = (x: unknown, len: number, hi: number) =>
    Array.isArray(x) && x.length === len && x.every((v) => isInt(v, 0, hi)) ? [...(x as number[])] : null;
  const rowCounts = shape ? counts(p.rowCounts, rows as number, cols as number) : null;
  const colCounts = shape ? counts(p.colCounts, cols as number, rows as number) : null;
  const base = shape && buoys && boats && rowCounts && colCounts
    ? { cols: cols as number, rows: rows as number, buoys, boats, rowCounts, colCounts }
    : null;
  if (!base || !buoys!.length || !moors(base, base.boats)) {
    makePuzzle(s);
    return s;
  }
  const tier = isInt(p.tier, 0, MAX_TIER) ? p.tier : 0;
  s.puzzle = {
    ...base, tier,
    who: typeof p.who === "string" && p.who.length <= 24 ? p.who : pick(s, FOLK),
    ask: typeof p.ask === "string" && p.ask.length <= 48 ? p.ask : pick(s, ASKS),
    reward: parseBundle(p.reward),
  };
  if (!s.puzzle.reward.fruit) s.puzzle.reward.fruit = payOf("moorings", fruitFor(tier));
  if (isInt(p.barge, 0, n - 1) && base.buoys.includes(p.barge)) {
    s.puzzle.barge = p.barge;
    if (bargeBoat(s.puzzle) === null) delete s.puzzle.barge;
  }
  const marks = r.marks;
  s.marks = Array.isArray(marks) && marks.length === n && marks.every((m, i) => isMark(m) && !(m !== EMPTY && base.buoys.includes(i)))
    ? [...(marks as Mark[])]
    : new Array<Mark>(n).fill(EMPTY);
  s.history = Array.isArray(r.history)
    ? (r.history as unknown[]).slice(-HISTORY).flatMap((h): Step[] => {
      const o = (typeof h === "object" && h !== null ? h : {}) as Record<string, unknown>;
      const cells = cellList(o.cells, n, (i) => !base.buoys.includes(i));
      if (!cells || !Array.isArray(o.was) || o.was.length !== cells.length || !o.was.every(isMark)) return [];
      const step: Step = { cells, was: [...(o.was as Mark[])] };
      if (isInt(o.first, 0, n - 1) && !base.buoys.includes(o.first)) step.first = o.first;
      return [step];
    })
    : [];
  if (isInt(r.first, 0, n - 1) && !base.buoys.includes(r.first)) s.first = r.first;
  return s;
}
