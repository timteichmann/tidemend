// SPDX-FileCopyrightText: 2026 Tim Teichmann
// SPDX-License-Identifier: AGPL-3.0-only
/**
 * Cargo Dock (crate loading) rules, free of any rendering so they can be
 * tested. They still speak of the Stone Quay this trade began as: on screen
 * a stone is crates, a course a sling load craned aboard, the barrow the
 * cart, rubble old barrels and the carved stone a sealed crate (scene.ts).
 *
 * The mason's frame is a square of COLS x ROWS bays. Three dressed stones
 * wait on the barrow, each a shape of one to nine bays. A stone goes into
 * the frame wherever it fits, as it is (stones aren't turned). A row or a
 * column filled from end to end is a course laid: the crane lifts it onto
 * the quay wall and its bays are free again. Once all three stones are
 * set, the barrow brings three more. An order asks for so many courses.
 *
 * Nothing is ever lost: when none of the stones left on the barrow fits,
 * the mason swaps them for stones that do (a single block always fits
 * somewhere, since a full frame would have laid its courses). Undo and
 * Restart take moves back exactly, dealing included, since the barrow is
 * dealt from the state's own RNG.
 *
 * From the third tier on, the frame starts with some tumbled stones of the
 * old quay left in it. From the second stage on, the barrow now and then
 * brings a carved stone: lay it into a course before the order is done for
 * extra timber.
 */
import { msg } from "../../engine/i18n";
import { REWARD_SCALE, type Bundle, type ResourceId, parseBundle } from "../../core/resources";
import { nextRandom, pick, randInt, type RngState } from "../../engine/rng";
import { FOLK, orderReward, orderTier, pickOther, tierPay } from "../orders";
import { payOf, scalePay } from "../pay";
import { countOf, isInt, savedState } from "../saved";

export const COLS = 8;
export const ROWS = 8;
export const CELLS = COLS * ROWS;
/** Stones on the barrow at a time. */
export const BARROW = 3;

/** What a bay of the frame holds: empty, a stone of one of the looks, the old quay's rubble, or the carved stone. */
export const EMPTY = 0;
/** Dressed stone looks: granite, sandstone, slate. */
export const LOOKS = 3;
export const RUBBLE = 4;
export const CARVED = 5;

// ---- the stones ----

/** A stone's shape: the bays it covers, as [col, row] from its top left. */
export type Shape = readonly (readonly [number, number])[];

/** Every way a base shape lies, turned and mirrored, without repeats. */
function variants(base: Shape, turns: boolean): Shape[] {
  const out: Shape[] = [];
  const key = (s: Shape) => [...s].map(([x, y]) => `${x},${y}`).sort().join(" ");
  const seen = new Set<string>();
  let cur: [number, number][] = base.map(([x, y]) => [x, y]);
  for (let k = 0; k < (turns ? 4 : 1); k++) {
    const minX = Math.min(...cur.map(([x]) => x));
    const minY = Math.min(...cur.map(([, y]) => y));
    const norm = cur.map(([x, y]) => [x - minX, y - minY] as [number, number]).sort((a, b) => a[1] - b[1] || a[0] - b[0]);
    if (!seen.has(key(norm))) {
      seen.add(key(norm));
      out.push(norm);
    }
    cur = cur.map(([x, y]) => [-y, x]);
  }
  return out;
}

const SH = (s: string): Shape => s.split("/").flatMap((row, y) => [...row].flatMap((ch, x) => (ch === "#" ? [[x, y] as const] : [])));

/** The stones, by family: each family's shapes in every way they lie. */
const FAMILIES: Record<string, Shape[]> = {
  block: variants(SH("#"), false),
  pair: variants(SH("##"), true),
  three: variants(SH("###"), true),
  corner: variants(SH("##/#."), true),
  square: variants(SH("##/##"), false),
  four: variants(SH("####"), true),
  tee: variants(SH("###/.#."), true),
  ell: [...variants(SH("#./#./##"), true), ...variants(SH(".#/.#/##"), true)],
  skew: [...variants(SH(".##/##."), true), ...variants(SH("##./.##"), true)],
  five: variants(SH("#####"), true),
  big: variants(SH("###/###/###"), false),
  angle: variants(SH("#../#../###"), true),
  slab: variants(SH("###/###"), true),
};

/** Every shape, in a fixed order: stones refer to them by index. */
export const SHAPES: readonly Shape[] = Object.values(FAMILIES).flat();
const familyOf = (f: string): number[] => FAMILIES[f]!.map((s) => SHAPES.indexOf(s));

/** How often each family comes, by mix (see Tier): the easiest mix first. */
const MIXES: readonly Readonly<Record<string, number>>[] = [
  { block: 2, pair: 4, three: 3, corner: 3, square: 2 },
  { block: 1, pair: 2, three: 2, corner: 2, square: 2, four: 1.5, tee: 1.5, ell: 2, skew: 1.5 },
  { block: 1, pair: 2, three: 2, corner: 2, square: 2, four: 1.5, tee: 1.5, ell: 2, skew: 1.5, five: 1, big: 0.7, angle: 1, slab: 1 },
  { block: 0.6, pair: 1.5, three: 1.5, corner: 1.5, square: 1.5, four: 1.5, tee: 1.5, ell: 2, skew: 2, five: 1.5, big: 1.2, angle: 1.5, slab: 1.5 },
];

/** A stone on the barrow: its shape, its look, and which of its bays is carved, if one is. */
export interface Stone {
  shape: number;
  look: number;
  carved?: number;
}

export interface Puzzle {
  /** Courses the order asks for. */
  need: number;
  /** Difficulty step this order was made for (see TIERS). */
  tier: number;
  who: string;
  ask: string;
  reward: Bundle;
  /** The frame as it was set out, with the old quay's rubble. */
  start: number[];
  /** The barrow as it was set out. */
  startBarrow: (Stone | null)[];
  /** The RNG state after setting out, so Restart deals the same stones again. */
  startRng: number;
  /** On orders with a carved stone (from the second stage on): which deal of the barrow brings it (0 the first). */
  carveAt?: number;
}

/** A position, for undo and restart. */
export interface Snapshot {
  grid: number[];
  barrow: (Stone | null)[];
  rngState: number;
  courses: number;
  deals: number;
  carvedSet: boolean;
}

export interface QuayState extends RngState {
  puzzle: Puzzle;
  /** Every bay of the frame, row by row: EMPTY, a look (1..LOOKS), RUBBLE or CARVED. */
  grid: number[];
  /** The stones on the barrow; null where one has been set. */
  barrow: (Stone | null)[];
  /** Courses laid on this order. */
  courses: number;
  /** Barrows dealt on this order after the first. */
  deals: number;
  /** The carved stone has gone into a course. */
  carvedSet: boolean;
  /** Positions before each move, for undo; the newest last. */
  history: Snapshot[];
  /** Orders finished so far. */
  solved: number;
  /** The building's stage (1..5), set by the scene; difficulty follows it (see STAGE_AT). */
  stage?: number;
}

export const ASKS = [
  msg("wants timber for a boathouse"), msg("asks for planks for the quay steps"), msg("wants beams for a crane"),
  msg("asks for posts for the harbour gate"), msg("wants boards for a fish shed"), msg("asks for a gangplank"),
  msg("wants timber for the lifeboat slip"), msg("asks for fender logs"), msg("wants staves for the salt barrels"),
  msg("asks for a ridge beam"),
] as const;

/** Off-trade resources the quay yields as a trickle (soft interdependence). */
export const TRICKLE: readonly ResourceId[] = ["iron", "cloth", "fruit", "herbs", "tincture", "goods", "fish"];

/** Most undo steps kept. */
const HISTORY = 200;

// ---- placing ----

/** The bays stone shape `shape` covers with its top left at bay `at`, or null if it runs off the frame. */
export function cover(shape: number, at: number): number[] | null {
  const ax = at % COLS;
  const ay = Math.floor(at / COLS);
  const out: number[] = [];
  for (const [x, y] of SHAPES[shape]!) {
    const cx = ax + x;
    const cy = ay + y;
    if (cx >= COLS || cy >= ROWS) return null;
    out.push(cy * COLS + cx);
  }
  return out;
}

/** Whether shape `shape` fits with its top left at bay `at`. */
export function fits(grid: readonly number[], shape: number, at: number): boolean {
  if (!isInt(at, 0, CELLS - 1)) return false;
  const c = cover(shape, at);
  return c !== null && c.every((i) => grid[i] === EMPTY);
}

/** Whether shape `shape` fits anywhere in the frame. */
export function fitsAnywhere(grid: readonly number[], shape: number): boolean {
  for (let at = 0; at < CELLS; at++) if (fits(grid, shape, at)) return true;
  return false;
}

/** The rows and columns filled from end to end. */
export function fullLines(grid: readonly number[]): { rows: number[]; cols: number[] } {
  const rows: number[] = [];
  const cols: number[] = [];
  for (let r = 0; r < ROWS; r++) {
    let full = true;
    for (let c = 0; c < COLS && full; c++) if (grid[r * COLS + c] === EMPTY) full = false;
    if (full) rows.push(r);
  }
  for (let c = 0; c < COLS; c++) {
    let full = true;
    for (let r = 0; r < ROWS && full; r++) if (grid[r * COLS + c] === EMPTY) full = false;
    if (full) cols.push(c);
  }
  return { rows, cols };
}

/** The bays of some rows and columns. */
export function lineCells(rows: readonly number[], cols: readonly number[]): number[] {
  const out = new Set<number>();
  for (const r of rows) for (let c = 0; c < COLS; c++) out.add(r * COLS + c);
  for (const c of cols) for (let r = 0; r < ROWS; r++) out.add(r * COLS + c);
  return [...out].sort((a, b) => a - b);
}

function snapshot(s: QuayState): Snapshot {
  return {
    grid: [...s.grid], barrow: s.barrow.map((b) => (b ? { ...b } : null)), rngState: s.rngState,
    courses: s.courses, deals: s.deals, carvedSet: s.carvedSet,
  };
}

function restore(s: QuayState, p: Snapshot): void {
  s.grid = [...p.grid];
  s.barrow = p.barrow.map((b) => (b ? { ...b } : null));
  s.rngState = p.rngState;
  s.courses = p.courses;
  s.deals = p.deals;
  s.carvedSet = p.carvedSet;
}

/** What a stone set in the frame did. */
export interface Placed {
  /** The bays the stone went into. */
  cells: number[];
  /** Rows and columns laid as courses, and their bays (cleared now). */
  rows: number[];
  cols: number[];
  cleared: number[];
  /** What the cleared bays held, in the order of `cleared`. */
  was: number[];
  /** The carved stone went into a course with this move. */
  carved: boolean;
  /** The barrow was dealt afresh (all three set). */
  dealt: boolean;
  /** Stones left on the barrow that fit nowhere were swapped for ones that do. */
  swapped: boolean;
}

/**
 * Set the stone in barrow slot `slot` with its top left at bay `at`. Lays
 * any courses that fills, then deals a fresh barrow once all three are set,
 * or swaps stones that fit nowhere. Null if it doesn't fit there.
 */
export function place(s: QuayState, slot: number, at: number): Placed | null {
  const stone = s.barrow[slot];
  if (!stone || isSolved(s) || !fits(s.grid, stone.shape, at)) return null;
  s.history.push(snapshot(s));
  if (s.history.length > HISTORY) s.history.splice(0, s.history.length - HISTORY);
  const cells = cover(stone.shape, at)!;
  cells.forEach((i, k) => (s.grid[i] = stone.carved === k ? CARVED : stone.look));
  s.barrow[slot] = null;
  const { rows, cols } = fullLines(s.grid);
  const cleared = lineCells(rows, cols);
  const was = cleared.map((i) => s.grid[i]!);
  const carved = was.includes(CARVED);
  for (const i of cleared) s.grid[i] = EMPTY;
  s.courses += rows.length + cols.length;
  if (carved) s.carvedSet = true;
  let dealt = false;
  let swapped = false;
  if (!isSolved(s)) {
    if (s.barrow.every((b) => b === null)) {
      deal(s);
      dealt = true;
    }
    swapped = unstick(s);
  }
  return { cells, rows, cols, cleared, was, carved, dealt, swapped };
}

export function isSolved(s: Pick<QuayState, "courses" | "puzzle">): boolean {
  return s.courses >= s.puzzle.need;
}

/** Take back the last move. Returns false if there is nothing to undo. */
export function undo(s: QuayState): boolean {
  const last = s.history.pop();
  if (!last) return false;
  restore(s, last);
  return true;
}

/** Back to the frame and barrow the order started with. That can be undone too. */
export function restart(s: QuayState): boolean {
  const p = s.puzzle;
  if (s.courses === 0 && s.deals === 0 && s.grid.every((v, i) => v === p.start[i]) && s.barrow.every((b, k) => JSON.stringify(b) === JSON.stringify(p.startBarrow[k]))) return false;
  s.history.push(snapshot(s));
  restore(s, { grid: p.start, barrow: p.startBarrow, rngState: p.startRng, courses: 0, deals: 0, carvedSet: false });
  return true;
}

/** Courses still to lay. */
export const coursesLeft = (s: QuayState): number => Math.max(0, s.puzzle.need - s.courses);

// ---- the barrow ----

function mixOf(s: QuayState): Readonly<Record<string, number>> {
  return MIXES[TIERS[s.puzzle.tier]!.mix]!;
}

/** A stone drawn from the tier's mix. */
function drawStone(s: QuayState): Stone {
  const mix = mixOf(s);
  const fams = Object.keys(mix);
  let r = nextRandom(s) * fams.reduce((t, f) => t + mix[f]!, 0);
  let fam = fams[fams.length - 1]!;
  for (const f of fams) {
    r -= mix[f]!;
    if (r < 0) {
      fam = f;
      break;
    }
  }
  const shapes = familyOf(fam);
  return { shape: shapes[randInt(s, 0, shapes.length - 1)]!, look: randInt(s, 1, LOOKS) };
}

/** A stone from the mix that fits the frame somewhere: a few draws, then a single block, which always does. */
function fittingStone(s: QuayState): Stone {
  for (let k = 0; k < 12; k++) {
    const st = drawStone(s);
    if (fitsAnywhere(s.grid, st.shape)) return st;
  }
  return { shape: familyOf("block")[0]!, look: randInt(s, 1, LOOKS) };
}

/** Fill the barrow with three fresh stones, at least one of them fitting; the carved one comes on its deal. */
function deal(s: QuayState, first = false): void {
  if (!first) s.deals++;
  s.barrow = Array.from({ length: BARROW }, () => drawStone(s));
  if (!s.barrow.some((b) => b && fitsAnywhere(s.grid, b.shape))) s.barrow[randInt(s, 0, BARROW - 1)] = fittingStone(s);
  if (s.puzzle.carveAt === (first ? 0 : s.deals) && !s.carvedSet) {
    const k = randInt(s, 0, BARROW - 1);
    const st = s.barrow[k]!;
    st.carved = randInt(s, 0, SHAPES[st.shape]!.length - 1);
  }
}

/** If no stone left on the barrow fits, swap each for one that does (a carved stone keeps its carving). Returns whether it did. */
function unstick(s: QuayState): boolean {
  if (s.barrow.some((b) => b && fitsAnywhere(s.grid, b.shape))) return false;
  s.barrow = s.barrow.map((b) => {
    if (!b) return null;
    const st = fittingStone(s);
    if (b.carved !== undefined) st.carved = Math.min(b.carved, SHAPES[st.shape]!.length - 1);
    return st;
  });
  return true;
}

// ---- hints ----

/** A move a hint shows: the barrow slot and the bay for the stone's top left. */
export interface Hint {
  slot: number;
  at: number;
}

/** Empty bays with no empty bay beside them: holes only a single block can fill. */
function holes(grid: readonly number[]): number {
  let n = 0;
  for (let i = 0; i < CELLS; i++) {
    if (grid[i] !== EMPTY) continue;
    const x = i % COLS;
    const y = Math.floor(i / COLS);
    const open = (x > 0 && grid[i - 1] === EMPTY) || (x < COLS - 1 && grid[i + 1] === EMPTY) || (y > 0 && grid[i - COLS] === EMPTY) || (y < ROWS - 1 && grid[i + COLS] === EMPTY);
    if (!open) n++;
  }
  return n;
}

/** How good a move is, for hints: courses laid (the carved stone's first), stones snug against others, no holes left. */
function score(s: QuayState, slot: number, at: number): number {
  const stone = s.barrow[slot]!;
  const cells = cover(stone.shape, at)!;
  const g = [...s.grid];
  cells.forEach((i, k) => (g[i] = stone.carved === k ? CARVED : stone.look));
  const { rows, cols } = fullLines(g);
  const cleared = lineCells(rows, cols);
  let v = (rows.length + cols.length) * 100;
  if (!s.carvedSet && cleared.some((i) => g[i] === CARVED)) v += 150;
  // Snug: sides of the stone against the frame's edge or other stones.
  const mine = new Set(cells);
  for (const i of cells) {
    const x = i % COLS;
    const y = Math.floor(i / COLS);
    for (const [nx, ny] of [[x - 1, y], [x + 1, y], [x, y - 1], [x, y + 1]] as const) {
      if (nx < 0 || ny < 0 || nx >= COLS || ny >= ROWS) v += 2;
      else if (!mine.has(ny * COLS + nx) && g[ny * COLS + nx] !== EMPTY) v += 3;
    }
  }
  for (const i of cleared) g[i] = EMPTY;
  return v - holes(g) * 8 + SHAPES[stone.shape]!.length;
}

/** The best move for the stones on the barrow now, or null if the order is done. */
export function hint(s: QuayState): Hint | null {
  if (isSolved(s)) return null;
  let best: Hint | null = null;
  let bestV = -Infinity;
  s.barrow.forEach((b, slot) => {
    if (!b) return;
    for (let at = 0; at < CELLS; at++) {
      if (!fits(s.grid, b.shape, at)) continue;
      const v = score(s, slot, at);
      if (v > bestV) {
        bestV = v;
        best = { slot, at };
      }
    }
  });
  return best;
}

// ---- difficulty ----

export interface Tier {
  /** Courses an order asks for. */
  need: number;
  /** Which mix of stones the barrow deals (see MIXES). */
  mix: number;
  /** Tumbled stones of the old quay in the frame at the start. */
  rubble: number;
}

const T = (need: number, mix: number, rubble = 0): Tier => ({ need, mix, rubble });

/** One step per order at first, then one every two, up to the last. */
export const TIERS: readonly Tier[] = [
  T(4, 0),
  T(5, 0),
  T(6, 1),
  T(6, 1, 5),
  T(7, 1, 7),
  T(8, 2, 7),
  T(9, 2, 9),
  T(10, 2, 9),
  T(11, 3, 11),
  T(12, 3, 12),
];
export const MAX_TIER = TIERS.length - 1;

/** Where on the progress ramp (puzzles finished) each building stage plays: tiers 0, 2, 4, 6 and the last. */
export const STAGE_AT: readonly number[] = [0, 2, 5, 9, 14];

export function tierFor(s: QuayState): number {
  return orderTier(s, STAGE_AT, s.stage, MAX_TIER);
}

/** Timber paid for an order of a tier: 15 for the easiest, 40 for the hardest. */
export function timberFor(tier: number): number {
  return tierPay(tier, MAX_TIER);
}

// ---- the carved stone ----

/** Building stage from which orders may bring a carved stone. */
export const CARVED_STAGE = 2;
/** Chance that an order brings one. */
export const CARVED_CHANCE = 0.4;

/** What setting the carved stone pays: half an order's timber or so, more on harder orders. */
export function carvedPay(tier: number): Bundle {
  return scalePay("quay", { timber: (2 + Math.ceil(tier / 2)) * REWARD_SCALE });
}

/** Whether the carved stone is on the barrow or in the frame, not yet laid in a course. */
export function carvedWaiting(s: QuayState): boolean {
  return !s.carvedSet && (s.grid.includes(CARVED) || s.barrow.some((b) => b?.carved !== undefined));
}

/** Take the carved stone's pay from a finished order whose carved stone was laid, or null. Call once, before `finishPuzzle`. */
export function takeCarved(s: QuayState): Bundle | null {
  return isSolved(s) && s.carvedSet ? carvedPay(s.puzzle.tier) : null;
}

// ---- generation ----

/** Tumbled stones scattered over the frame, none of them filling a line. */
function scatterRubble(s: QuayState, n: number): number[] {
  const grid = new Array<number>(CELLS).fill(EMPTY);
  for (let tries = 0, placed = 0; placed < n && tries < n * 20; tries++) {
    const i = randInt(s, 0, CELLS - 1);
    if (grid[i] !== EMPTY) continue;
    grid[i] = RUBBLE;
    const { rows, cols } = fullLines(grid);
    if (rows.length || cols.length) grid[i] = EMPTY;
    else placed++;
  }
  return grid;
}

export function makePuzzle(s: QuayState): void {
  const tier = tierFor(s);
  const t = TIERS[tier]!;
  const reward = orderReward(s, "quay", { timber: timberFor(tier) }, TRICKLE, tier >= 5 ? 2 : 1);
  const who = pickOther(s, FOLK, s.puzzle?.who);
  const ask = pick(s, ASKS);
  s.puzzle = { need: t.need, tier, who, ask, reward, start: [], startBarrow: [], startRng: 0 };
  if ((s.stage ?? 1) >= CARVED_STAGE && nextRandom(s) < CARVED_CHANCE) s.puzzle.carveAt = randInt(s, 0, 2);
  s.grid = scatterRubble(s, t.rubble);
  s.courses = 0;
  s.deals = 0;
  s.carvedSet = false;
  s.history = [];
  deal(s, true);
  s.puzzle.start = [...s.grid];
  s.puzzle.startBarrow = s.barrow.map((b) => (b ? { ...b } : null));
  s.puzzle.startRng = s.rngState;
}

export function newQuay(seed: number, stage = 1): QuayState {
  const s = { rngState: seed, stage, solved: 0 } as unknown as QuayState;
  makePuzzle(s);
  return s;
}

/** Hand in a finished order: returns its reward and sets out the next, or null if not done yet. */
export function finishPuzzle(s: QuayState): Bundle | null {
  if (!isSolved(s)) return null;
  const reward = s.puzzle.reward;
  s.solved++;
  makePuzzle(s);
  return reward;
}

// ---- Validation of saved data ----

const isBay = (v: unknown): v is number => isInt(v, 0, CARVED);

function parseGrid(x: unknown): number[] | null {
  return Array.isArray(x) && x.length === CELLS && x.every(isBay) ? [...(x as number[])] : null;
}

function parseStone(x: unknown): Stone | null {
  if (typeof x !== "object" || x === null) return null;
  const o = x as Record<string, unknown>;
  if (!isInt(o.shape, 0, SHAPES.length - 1) || !isInt(o.look, 1, LOOKS)) return null;
  const st: Stone = { shape: o.shape, look: o.look };
  if (isInt(o.carved, 0, SHAPES[o.shape]!.length - 1)) st.carved = o.carved;
  return st;
}

function parseBarrow(x: unknown): (Stone | null)[] | null {
  if (!Array.isArray(x) || x.length !== BARROW) return null;
  const out = x.map((b) => (b === null ? null : parseStone(b)));
  return out.every((b, k) => b !== null || x[k] === null) ? out : null;
}

function parseSnapshot(x: unknown): Snapshot | null {
  if (typeof x !== "object" || x === null) return null;
  const o = x as Record<string, unknown>;
  const grid = parseGrid(o.grid);
  const barrow = parseBarrow(o.barrow);
  if (!grid || !barrow || typeof o.rngState !== "number" || !Number.isFinite(o.rngState)) return null;
  return {
    grid, barrow, rngState: o.rngState | 0, courses: isInt(o.courses, 0, 999) ? o.courses : 0,
    deals: isInt(o.deals, 0, 99_999) ? o.deals : 0, carvedSet: o.carvedSet === true,
  };
}

/**
 * Restore saved quay state, or null if it is unusable. A broken order is
 * replaced by a fresh one, keeping the player's progress; broken undo steps
 * are dropped.
 */
export function parseQuay(raw: unknown, stage = 1): QuayState | null {
  const r = savedState(raw);
  if (!r) return null;
  const solved = countOf(r, "solved");
  const s = { rngState: r.rngState | 0, stage, solved } as unknown as QuayState;
  const p = (typeof r.puzzle === "object" && r.puzzle !== null ? r.puzzle : {}) as Record<string, unknown>;
  const start = parseGrid(p.start);
  const startBarrow = parseBarrow(p.startBarrow);
  const grid = parseGrid(r.grid);
  const barrow = parseBarrow(r.barrow);
  if (!isInt(p.need, 1, 99) || !start || !startBarrow || typeof p.startRng !== "number" || !grid || !barrow) {
    makePuzzle(s);
    return s;
  }
  const tier = isInt(p.tier, 0, MAX_TIER) ? p.tier : 0;
  s.puzzle = {
    need: p.need, tier, start, startBarrow, startRng: p.startRng | 0,
    who: typeof p.who === "string" && p.who.length <= 24 ? p.who : pick(s, FOLK),
    ask: typeof p.ask === "string" && p.ask.length <= 48 ? p.ask : pick(s, ASKS),
    reward: parseBundle(p.reward),
  };
  if (!s.puzzle.reward.timber) s.puzzle.reward.timber = payOf("quay", timberFor(tier));
  if (isInt(p.carveAt, 0, 99)) s.puzzle.carveAt = p.carveAt;
  s.grid = grid;
  s.barrow = barrow;
  s.courses = isInt(r.courses, 0, 999) ? r.courses : 0;
  s.deals = isInt(r.deals, 0, 99_999) ? r.deals : 0;
  s.carvedSet = r.carvedSet === true;
  s.history = Array.isArray(r.history) ? (r.history as unknown[]).slice(-HISTORY).flatMap((h) => parseSnapshot(h) ?? []) : [];
  // A barrow with nothing left on it, or nothing that fits, gets stones that do.
  if (!isSolved(s)) {
    if (s.barrow.every((b) => b === null)) deal(s);
    unstick(s);
  }
  return s;
}
