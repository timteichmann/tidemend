// SPDX-FileCopyrightText: 2026 Tim Teichmann
// SPDX-License-Identifier: AGPL-3.0-only
/**
 * Cargo Dock (crate loading) rules, free of any rendering so they can be
 * tested.
 *
 * Bryn's loading frame on the quay is a square of COLS x ROWS bays. Three
 * crates wait on the cart, each a shape of one to nine bays. A crate goes
 * into the frame wherever it fits, as it is (crates aren't turned). A row
 * or a column filled from end to end is a load: the crane swings it aboard
 * and its bays are free again. Once all three crates are set, the cart
 * brings three more. An order asks for so many loads.
 *
 * Nothing is ever lost: when none of the crates left on the cart fits,
 * Bryn swaps them for crates that do (a single block always fits
 * somewhere, since a full frame would have sent off its loads). Undo and
 * Restart take moves back exactly, dealing included, since the cart is
 * dealt from the state's own RNG.
 *
 * From the third tier on, the frame starts with some old barrels left
 * standing in it. From the second stage on, the cart now and then brings a
 * sealed crate: load it before the order is done for extra timber.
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
/** Crates on the cart at a time. */
export const CART = 3;

/** What a bay of the frame holds: empty, a crate of one of the looks, an old barrel, or the sealed crate. */
export const EMPTY = 0;
/** Crate looks: plain deal, painted blue, painted green. */
export const LOOKS = 3;
export const BARREL = 4;
export const SEALED = 5;

// ---- the crates ----

/** A crate's shape: the bays it covers, as [col, row] from its top left. */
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

/** The crates, by family: each family's shapes in every way they lie. */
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

/** Every shape, in a fixed order: crates refer to them by index. */
export const SHAPES: readonly Shape[] = Object.values(FAMILIES).flat();
const familyOf = (f: string): number[] => FAMILIES[f]!.map((s) => SHAPES.indexOf(s));

/** How often each family comes, by mix (see Tier): the easiest mix first. */
const MIXES: readonly Readonly<Record<string, number>>[] = [
  { block: 2, pair: 4, three: 3, corner: 3, square: 2 },
  { block: 1, pair: 2, three: 2, corner: 2, square: 2, four: 1.5, tee: 1.5, ell: 2, skew: 1.5 },
  { block: 1, pair: 2, three: 2, corner: 2, square: 2, four: 1.5, tee: 1.5, ell: 2, skew: 1.5, five: 1, big: 0.7, angle: 1, slab: 1 },
  { block: 0.6, pair: 1.5, three: 1.5, corner: 1.5, square: 1.5, four: 1.5, tee: 1.5, ell: 2, skew: 2, five: 1.5, big: 1.2, angle: 1.5, slab: 1.5 },
];

/** A crate on the cart: its shape, its look, and which of its bays is sealed, if one is. */
export interface Crate {
  shape: number;
  look: number;
  sealed?: number;
}

export interface Puzzle {
  /** Loads the order asks for. */
  need: number;
  /** Difficulty step this order was made for (see TIERS). */
  tier: number;
  who: string;
  ask: string;
  reward: Bundle;
  /** The frame as it was set out, with its old barrels. */
  start: number[];
  /** The cart as it was set out. */
  startCart: (Crate | null)[];
  /** The RNG state after setting out, so Restart deals the same crates again. */
  startRng: number;
  /** On orders with a sealed crate (from the second stage on): which deal of the cart brings it (0 the first). */
  sealAt?: number;
}

/** A position, for undo and restart. */
export interface Snapshot {
  grid: number[];
  cart: (Crate | null)[];
  rngState: number;
  loads: number;
  deals: number;
  sealedSet: boolean;
}

export interface CargoState extends RngState {
  puzzle: Puzzle;
  /** Every bay of the frame, row by row: EMPTY, a look (1..LOOKS), BARREL or SEALED. */
  grid: number[];
  /** The crates on the cart; null where one has been set. */
  cart: (Crate | null)[];
  /** Loads sent off on this order. */
  loads: number;
  /** Carts dealt on this order after the first. */
  deals: number;
  /** The sealed crate has gone into a load. */
  sealedSet: boolean;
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

/** Off-trade resources the cargo dock yields as a trickle (soft interdependence). */
export const TRICKLE: readonly ResourceId[] = ["iron", "cloth", "fruit", "herbs", "tincture", "goods", "fish"];

/** Most undo steps kept. */
const HISTORY = 200;

// ---- placing ----

/** The bays crate shape `shape` covers with its top left at bay `at`, or null if it runs off the frame. */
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

function snapshot(s: CargoState): Snapshot {
  return {
    grid: [...s.grid], cart: s.cart.map((b) => (b ? { ...b } : null)), rngState: s.rngState,
    loads: s.loads, deals: s.deals, sealedSet: s.sealedSet,
  };
}

function restore(s: CargoState, p: Snapshot): void {
  s.grid = [...p.grid];
  s.cart = p.cart.map((b) => (b ? { ...b } : null));
  s.rngState = p.rngState;
  s.loads = p.loads;
  s.deals = p.deals;
  s.sealedSet = p.sealedSet;
}

/** What a crate set in the frame did. */
export interface Placed {
  /** The bays the crate went into. */
  cells: number[];
  /** Rows and columns sent off as loads, and their bays (cleared now). */
  rows: number[];
  cols: number[];
  cleared: number[];
  /** What the cleared bays held, in the order of `cleared`. */
  was: number[];
  /** The sealed crate went into a load with this move. */
  sealed: boolean;
  /** The cart was dealt afresh (all three set). */
  dealt: boolean;
  /** Crates left on the cart that fit nowhere were swapped for ones that do. */
  swapped: boolean;
}

/**
 * Set the crate in cart slot `slot` with its top left at bay `at`. Sends
 * off any loads that fills, then deals a fresh cart once all three are set,
 * or swaps crates that fit nowhere. Null if it doesn't fit there.
 */
export function place(s: CargoState, slot: number, at: number): Placed | null {
  const crate = s.cart[slot];
  if (!crate || isSolved(s) || !fits(s.grid, crate.shape, at)) return null;
  s.history.push(snapshot(s));
  if (s.history.length > HISTORY) s.history.splice(0, s.history.length - HISTORY);
  const cells = cover(crate.shape, at)!;
  cells.forEach((i, k) => (s.grid[i] = crate.sealed === k ? SEALED : crate.look));
  s.cart[slot] = null;
  const { rows, cols } = fullLines(s.grid);
  const cleared = lineCells(rows, cols);
  const was = cleared.map((i) => s.grid[i]!);
  const sealed = was.includes(SEALED);
  for (const i of cleared) s.grid[i] = EMPTY;
  s.loads += rows.length + cols.length;
  if (sealed) s.sealedSet = true;
  let dealt = false;
  let swapped = false;
  if (!isSolved(s)) {
    if (s.cart.every((b) => b === null)) {
      deal(s);
      dealt = true;
    }
    swapped = unstick(s);
  }
  return { cells, rows, cols, cleared, was, sealed, dealt, swapped };
}

export function isSolved(s: Pick<CargoState, "loads" | "puzzle">): boolean {
  return s.loads >= s.puzzle.need;
}

/** Take back the last move. Returns false if there is nothing to undo. */
export function undo(s: CargoState): boolean {
  const last = s.history.pop();
  if (!last) return false;
  restore(s, last);
  return true;
}

/** Back to the frame and cart the order started with. That can be undone too. */
export function restart(s: CargoState): boolean {
  const p = s.puzzle;
  if (s.loads === 0 && s.deals === 0 && s.grid.every((v, i) => v === p.start[i]) && s.cart.every((b, k) => JSON.stringify(b) === JSON.stringify(p.startCart[k]))) return false;
  s.history.push(snapshot(s));
  restore(s, { grid: p.start, cart: p.startCart, rngState: p.startRng, loads: 0, deals: 0, sealedSet: false });
  return true;
}

/** Loads still to send off. */
export const loadsLeft = (s: CargoState): number => Math.max(0, s.puzzle.need - s.loads);

// ---- the cart ----

function mixOf(s: CargoState): Readonly<Record<string, number>> {
  return MIXES[TIERS[s.puzzle.tier]!.mix]!;
}

/** A crate drawn from the tier's mix. */
function drawCrate(s: CargoState): Crate {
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

/** A crate from the mix that fits the frame somewhere: a few draws, then a single block, which always does. */
function fittingCrate(s: CargoState): Crate {
  for (let k = 0; k < 12; k++) {
    const st = drawCrate(s);
    if (fitsAnywhere(s.grid, st.shape)) return st;
  }
  return { shape: familyOf("block")[0]!, look: randInt(s, 1, LOOKS) };
}

/** Fill the cart with three fresh crates, at least one of them fitting; the sealed one comes on its deal. */
function deal(s: CargoState, first = false): void {
  if (!first) s.deals++;
  s.cart = Array.from({ length: CART }, () => drawCrate(s));
  if (!s.cart.some((b) => b && fitsAnywhere(s.grid, b.shape))) s.cart[randInt(s, 0, CART - 1)] = fittingCrate(s);
  if (s.puzzle.sealAt === (first ? 0 : s.deals) && !s.sealedSet) {
    const k = randInt(s, 0, CART - 1);
    const st = s.cart[k]!;
    st.sealed = randInt(s, 0, SHAPES[st.shape]!.length - 1);
  }
}

/** If no crate left on the cart fits, swap each for one that does (a sealed crate keeps its seal). Returns whether it did. */
function unstick(s: CargoState): boolean {
  if (s.cart.some((b) => b && fitsAnywhere(s.grid, b.shape))) return false;
  s.cart = s.cart.map((b) => {
    if (!b) return null;
    const st = fittingCrate(s);
    if (b.sealed !== undefined) st.sealed = Math.min(b.sealed, SHAPES[st.shape]!.length - 1);
    return st;
  });
  return true;
}

// ---- hints ----

/** A move a hint shows: the cart slot and the bay for the crate's top left. */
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

/** How good a move is, for hints: loads sent off (the sealed crate's first), crates snug against others, no holes left. */
function score(s: CargoState, slot: number, at: number): number {
  const crate = s.cart[slot]!;
  const cells = cover(crate.shape, at)!;
  const g = [...s.grid];
  cells.forEach((i, k) => (g[i] = crate.sealed === k ? SEALED : crate.look));
  const { rows, cols } = fullLines(g);
  const cleared = lineCells(rows, cols);
  let v = (rows.length + cols.length) * 100;
  if (!s.sealedSet && cleared.some((i) => g[i] === SEALED)) v += 150;
  // Snug: sides of the crate against the frame's edge or other crates.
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
  return v - holes(g) * 8 + SHAPES[crate.shape]!.length;
}

/** The best move for the crates on the cart now, or null if the order is done. */
export function hint(s: CargoState): Hint | null {
  if (isSolved(s)) return null;
  let best: Hint | null = null;
  let bestV = -Infinity;
  s.cart.forEach((b, slot) => {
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
  /** Loads an order asks for. */
  need: number;
  /** Which mix of crates the cart deals (see MIXES). */
  mix: number;
  /** Old barrels in the frame at the start. */
  barrels: number;
}

const T = (need: number, mix: number, barrels = 0): Tier => ({ need, mix, barrels });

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

export function tierFor(s: CargoState): number {
  return orderTier(s, STAGE_AT, s.stage, MAX_TIER);
}

/** Timber paid for an order of a tier: 15 for the easiest, 40 for the hardest. */
export function timberFor(tier: number): number {
  return tierPay(tier, MAX_TIER);
}

// ---- the sealed crate ----

/** Building stage from which orders may bring a sealed crate. */
export const SEALED_STAGE = 2;
/** Chance that an order brings one. */
export const SEALED_CHANCE = 0.4;

/** What loading the sealed crate pays: half an order's timber or so, more on harder orders. */
export function sealedPay(tier: number): Bundle {
  return scalePay("cargo", { timber: (2 + Math.ceil(tier / 2)) * REWARD_SCALE });
}

/** Whether the sealed crate is on the cart or in the frame, not yet sent off in a load. */
export function sealedWaiting(s: CargoState): boolean {
  return !s.sealedSet && (s.grid.includes(SEALED) || s.cart.some((b) => b?.sealed !== undefined));
}

/** Take the sealed crate's pay from a finished order whose sealed crate was loaded, or null. Call once, before `finishPuzzle`. */
export function takeSealed(s: CargoState): Bundle | null {
  return isSolved(s) && s.sealedSet ? sealedPay(s.puzzle.tier) : null;
}

// ---- generation ----

/** Tumbled crates scattered over the frame, none of them filling a line. */
function scatterBarrels(s: CargoState, n: number): number[] {
  const grid = new Array<number>(CELLS).fill(EMPTY);
  for (let tries = 0, placed = 0; placed < n && tries < n * 20; tries++) {
    const i = randInt(s, 0, CELLS - 1);
    if (grid[i] !== EMPTY) continue;
    grid[i] = BARREL;
    const { rows, cols } = fullLines(grid);
    if (rows.length || cols.length) grid[i] = EMPTY;
    else placed++;
  }
  return grid;
}

export function makePuzzle(s: CargoState): void {
  const tier = tierFor(s);
  const t = TIERS[tier]!;
  const reward = orderReward(s, "cargo", { timber: timberFor(tier) }, TRICKLE, tier >= 5 ? 2 : 1);
  const who = pickOther(s, FOLK, s.puzzle?.who);
  const ask = pick(s, ASKS);
  s.puzzle = { need: t.need, tier, who, ask, reward, start: [], startCart: [], startRng: 0 };
  if ((s.stage ?? 1) >= SEALED_STAGE && nextRandom(s) < SEALED_CHANCE) s.puzzle.sealAt = randInt(s, 0, 2);
  s.grid = scatterBarrels(s, t.barrels);
  s.loads = 0;
  s.deals = 0;
  s.sealedSet = false;
  s.history = [];
  deal(s, true);
  s.puzzle.start = [...s.grid];
  s.puzzle.startCart = s.cart.map((b) => (b ? { ...b } : null));
  s.puzzle.startRng = s.rngState;
}

export function newCargo(seed: number, stage = 1): CargoState {
  const s = { rngState: seed, stage, solved: 0 } as unknown as CargoState;
  makePuzzle(s);
  return s;
}

/** Hand in a finished order: returns its reward and sets out the next, or null if not done yet. */
export function finishPuzzle(s: CargoState): Bundle | null {
  if (!isSolved(s)) return null;
  const reward = s.puzzle.reward;
  s.solved++;
  makePuzzle(s);
  return reward;
}

// ---- Validation of saved data ----

const isBay = (v: unknown): v is number => isInt(v, 0, SEALED);

function parseGrid(x: unknown): number[] | null {
  return Array.isArray(x) && x.length === CELLS && x.every(isBay) ? [...(x as number[])] : null;
}

function parseCrate(x: unknown): Crate | null {
  if (typeof x !== "object" || x === null) return null;
  const o = x as Record<string, unknown>;
  if (!isInt(o.shape, 0, SHAPES.length - 1) || !isInt(o.look, 1, LOOKS)) return null;
  const st: Crate = { shape: o.shape, look: o.look };
  if (isInt(o.sealed, 0, SHAPES[o.shape]!.length - 1)) st.sealed = o.sealed;
  return st;
}

function parseCart(x: unknown): (Crate | null)[] | null {
  if (!Array.isArray(x) || x.length !== CART) return null;
  const out = x.map((b) => (b === null ? null : parseCrate(b)));
  return out.every((b, k) => b !== null || x[k] === null) ? out : null;
}

function parseSnapshot(x: unknown): Snapshot | null {
  if (typeof x !== "object" || x === null) return null;
  const o = x as Record<string, unknown>;
  const grid = parseGrid(o.grid);
  const cart = parseCart(o.cart);
  if (!grid || !cart || typeof o.rngState !== "number" || !Number.isFinite(o.rngState)) return null;
  return {
    grid, cart, rngState: o.rngState | 0, loads: isInt(o.loads, 0, 999) ? o.loads : 0,
    deals: isInt(o.deals, 0, 99_999) ? o.deals : 0, sealedSet: o.sealedSet === true,
  };
}

/**
 * Restore saved cargo dock state, or null if it is unusable. A broken order is
 * replaced by a fresh one, keeping the player's progress; broken undo steps
 * are dropped.
 */
export function parseCargo(raw: unknown, stage = 1): CargoState | null {
  const r = savedState(raw);
  if (!r) return null;
  const solved = countOf(r, "solved");
  const s = { rngState: r.rngState | 0, stage, solved } as unknown as CargoState;
  const p = (typeof r.puzzle === "object" && r.puzzle !== null ? r.puzzle : {}) as Record<string, unknown>;
  const start = parseGrid(p.start);
  const startCart = parseCart(p.startCart);
  const grid = parseGrid(r.grid);
  const cart = parseCart(r.cart);
  if (!isInt(p.need, 1, 99) || !start || !startCart || typeof p.startRng !== "number" || !grid || !cart) {
    makePuzzle(s);
    return s;
  }
  const tier = isInt(p.tier, 0, MAX_TIER) ? p.tier : 0;
  s.puzzle = {
    need: p.need, tier, start, startCart, startRng: p.startRng | 0,
    who: typeof p.who === "string" && p.who.length <= 24 ? p.who : pick(s, FOLK),
    ask: typeof p.ask === "string" && p.ask.length <= 48 ? p.ask : pick(s, ASKS),
    reward: parseBundle(p.reward),
  };
  if (!s.puzzle.reward.timber) s.puzzle.reward.timber = payOf("cargo", timberFor(tier));
  if (isInt(p.sealAt, 0, 99)) s.puzzle.sealAt = p.sealAt;
  s.grid = grid;
  s.cart = cart;
  s.loads = isInt(r.loads, 0, 999) ? r.loads : 0;
  s.deals = isInt(r.deals, 0, 99_999) ? r.deals : 0;
  s.sealedSet = r.sealedSet === true;
  s.history = Array.isArray(r.history) ? (r.history as unknown[]).slice(-HISTORY).flatMap((h) => parseSnapshot(h) ?? []) : [];
  // A cart with nothing left on it, or nothing that fits, gets crates that do.
  if (!isSolved(s)) {
    if (s.cart.every((b) => b === null)) deal(s);
    unstick(s);
  }
  return s;
}
