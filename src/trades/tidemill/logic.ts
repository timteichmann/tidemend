// SPDX-FileCopyrightText: 2026 Tim Teichmann
// SPDX-License-Identifier: AGPL-3.0-only
/**
 * Tide Mill (flume turning) rules, free of any rendering so they can be
 * tested.
 *
 * The mill's floor is a grid of wooden flumes. The flood tide fills the
 * pond above it, and at ebb the water runs out through a sluice in the top
 * row and along the flumes to the water wheels that drive the saws. Every
 * square holds one piece of flume: an end with a wheel, a straight, a bend
 * or a tee. Some squares are rock. Tap a flume to turn it a quarter round.
 *
 * The mill is running when the water reaches every flume and spills nowhere:
 * each open end meets an open end of its neighbour, the sluice or nothing at
 * all. The flumes then form one tree from the sluice out to every wheel.
 *
 * Mills are made from a random tree of flumes (see `makeMill`), so each can
 * be set right, and checked with a solver (`solve`) to have exactly one way
 * of being set right: where the solver finds two, a flume is nailed in place
 * until only one is left. A hint sets one wrong flume right.
 *
 * From the second stage on, some mills have a grindstone on one wheel. Get
 * that wheel turning before any other, alone, and the saws are sharpened, for
 * extra timber; the mill runs without it too. The answer is the same either
 * way, so this is about the order: running the water down its branch first.
 * Undo takes the race back with the turns, and Restart starts it afresh.
 */
import { msg } from "../../engine/i18n";
import { REWARD_SCALE, type Bundle, type ResourceId, parseBundle } from "../../core/resources";
import { nextRandom, pick, randInt, type RngState } from "../../engine/rng";
import { FOLK, orderTier, tierPay } from "../orders";
import { countOf, isInt } from "../saved";
import { payOf, scalePay } from "../pay";

/** Open sides of a flume, as bits: up, right, down, left. */
export const N = 1;
export const E = 2;
export const S = 4;
export const W = 8;
/** The sides in turning order, and their row and column steps. */
export const SIDES = [N, E, S, W] as const;
const DX = [0, 1, 0, -1] as const;
const DY = [-1, 0, 1, 0] as const;

/** The flume turned a quarter round clockwise. */
export function turnCW(m: number): number {
  return ((m << 1) | (m >> 3)) & 15;
}

/** The side facing `side` (bit). */
export function opposite(side: number): number {
  return turnCW(turnCW(side));
}

/** Number of open sides. */
export function ends(m: number): number {
  return (m & 1) + ((m >> 1) & 1) + ((m >> 2) & 1) + ((m >> 3) & 1);
}

/** Every distinct way `m` can be turned, starting with `m` itself. */
export function turnings(m: number): number[] {
  const out = [m];
  for (let k = 1, t = turnCW(m); k < 4; k++, t = turnCW(t)) if (!out.includes(t)) out.push(t);
  return out;
}

export interface Puzzle {
  cols: number;
  rows: number;
  /** Squares of rock, ascending. */
  rocks: number[];
  /** The column of the top row the sluice feeds, from above. */
  sluice: number;
  /** The way every square's flume has to lie (0 for rock). */
  solution: number[];
  /** Squares whose flumes are nailed in place, already right, ascending. */
  nailed: number[];
  /** How every flume lies at the start. */
  start: number[];
  /** Difficulty step this mill was made for (see TIERS). */
  tier: number;
  who: string;
  ask: string;
  reward: Bundle;
  /** The wheel with the grindstone, on some mills from the second stage on. */
  stone?: number;
}

/** A move for undo: the squares it changed with how their flumes lay before, and the pins before. */
export interface Step {
  cells: number[];
  masks: number[];
  pins: number[];
  /** Quarter turns made by then. */
  turns: number;
  /** The first wheel turning by then (see TideMillState.first). */
  first?: number;
}

export interface TideMillState extends RngState {
  puzzle: Puzzle;
  /** How every flume lies now. */
  tiles: number[];
  /** Squares the player has pinned: they don't turn until unpinned. Ascending. */
  pins: number[];
  /** Moves before now, for undo; the newest last. */
  history: Step[];
  /** Quarter turns made on this mill so far (undone ones taken back). */
  turns: number;
  /**
   * The wheel the water turned first since the mill was set out or
   * restarted, or FIRST_TIE if it reached several at once; unset until then.
   */
  first?: number;
  /** Orders finished so far. */
  solved: number;
  /** The building's stage (1..5), set by the scene; difficulty follows it (see STAGE_AT). */
  stage?: number;
}

export const ASKS = [
  msg("wants planks for a jetty"), msg("asks for boards for a roof"), msg("wants a keel for a dinghy"),
  msg("asks for barrel staves"), msg("wants beams for the barn"), msg("asks for laths for a coop"),
  msg("wants posts for a fence"), msg("asks for oars for the gig"), msg("wants shelves for a shop"),
  msg("asks for a new mast"),
] as const;

/** Off-trade resources the mill yields as a trickle (soft interdependence). */
export const TRICKLE: readonly ResourceId[] = ["iron", "cloth", "fruit", "herbs", "tincture", "goods", "fish"];

/** Most undo steps kept. */
const HISTORY = 400;

// ---- the grid ----

type Grid = Pick<Puzzle, "cols" | "rows" | "rocks">;

/** The square next to `i` on side `k` (0 up .. 3 left), or -1 off the grid. */
export function next(p: Pick<Puzzle, "cols" | "rows">, i: number, k: number): number {
  const x = (i % p.cols) + DX[k]!;
  const y = Math.floor(i / p.cols) + DY[k]!;
  return x < 0 || y < 0 || x >= p.cols || y >= p.rows ? -1 : y * p.cols + x;
}

export function isRock(p: Pick<Puzzle, "rocks">, i: number): boolean {
  return p.rocks.includes(i);
}

/** Squares that hold a flume. */
export function flumes(p: Grid): number[] {
  const out: number[] = [];
  for (let i = 0; i < p.cols * p.rows; i++) if (!p.rocks.includes(i)) out.push(i);
  return out;
}

/** The square under the sluice. */
function sluiceCell(p: Pick<Puzzle, "sluice">): number {
  return p.sluice;
}

/**
 * Where the water gets to: 1 for every flume it fills. It comes in at the
 * sluice, if the flume under it is open upwards, and passes between two
 * neighbours whose open ends meet.
 */
export function wet(p: Pick<Puzzle, "cols" | "rows" | "rocks" | "sluice">, tiles: readonly number[]): Uint8Array {
  const out = new Uint8Array(p.cols * p.rows);
  const s = sluiceCell(p);
  if (!(tiles[s]! & N)) return out;
  out[s] = 1;
  const todo = [s];
  while (todo.length) {
    const i = todo.pop()!;
    for (let k = 0; k < 4; k++) {
      if (!(tiles[i]! & SIDES[k]!)) continue;
      const j = next(p, i, k);
      if (j < 0 || out[j] || isRock(p, j) || !(tiles[j]! & SIDES[(k + 2) % 4]!)) continue;
      out[j] = 1;
      todo.push(j);
    }
  }
  return out;
}

/** A spill: a wet flume's open end (side 0..3) that meets no open end. */
export interface Leak {
  cell: number;
  side: number;
}

/** Every open end of a wet flume that the water spills out of. */
export function leaks(p: Pick<Puzzle, "cols" | "rows" | "rocks" | "sluice">, tiles: readonly number[], w = wet(p, tiles)): Leak[] {
  const out: Leak[] = [];
  const s = sluiceCell(p);
  for (let i = 0; i < tiles.length; i++) {
    if (!w[i]) continue;
    for (let k = 0; k < 4; k++) {
      if (!(tiles[i]! & SIDES[k]!)) continue;
      if (i === s && k === 0) continue;
      const j = next(p, i, k);
      if (j < 0 || isRock(p, j) || !(tiles[j]! & SIDES[(k + 2) % 4]!)) out.push({ cell: i, side: k });
    }
  }
  return out;
}

/** Wheels: flumes with a single open end. */
export function isWheel(m: number): boolean {
  return ends(m) === 1;
}

/** The mill runs: water in every flume and none spilt. */
export function isSolved(s: { puzzle: Pick<Puzzle, "cols" | "rows" | "rocks" | "sluice">; tiles: readonly number[] }): boolean {
  const p = s.puzzle;
  const w = wet(p, s.tiles);
  for (let i = 0; i < s.tiles.length; i++) if (!isRock(p, i) && !w[i]) return false;
  return leaks(p, s.tiles, w).length === 0;
}

/** Wheels the water turns, and wheels in all. */
export function wheelCount(s: { puzzle: Puzzle; tiles: readonly number[] }): { turning: number; all: number } {
  const w = wet(s.puzzle, s.tiles);
  let turning = 0;
  let all = 0;
  for (let i = 0; i < s.tiles.length; i++) {
    if (isRock(s.puzzle, i) || !isWheel(s.tiles[i]!)) continue;
    all++;
    if (w[i]) turning++;
  }
  return { turning, all };
}

// ---- play ----

function remember(s: TideMillState, cells: number[]): void {
  const step: Step = { cells: [...cells], masks: cells.map((c) => s.tiles[c]!), pins: [...s.pins], turns: s.turns };
  if (s.first !== undefined) step.first = s.first;
  s.history.push(step);
  if (s.history.length > HISTORY) s.history.splice(0, s.history.length - HISTORY);
}

type TurnResult = "turned" | "nailed" | "pinned" | "rock";

/** Turn the flume on square `i` a quarter round clockwise, unless it can't be. */
export function turn(s: TideMillState, i: number): TurnResult {
  const p = s.puzzle;
  if (i < 0 || i >= s.tiles.length || isRock(p, i)) return "rock";
  if (p.nailed.includes(i)) return "nailed";
  if (s.pins.includes(i)) return "pinned";
  remember(s, [i]);
  s.tiles[i] = turnCW(s.tiles[i]!);
  s.turns++;
  track(s);
  return "turned";
}

/** Pin or unpin square `i`'s flume. Returns false where there is nothing to pin. Not a move: undo leaves pins be. */
export function togglePin(s: TideMillState, i: number): boolean {
  const p = s.puzzle;
  if (i < 0 || i >= s.tiles.length || isRock(p, i) || p.nailed.includes(i)) return false;
  const k = s.pins.indexOf(i);
  if (k >= 0) s.pins.splice(k, 1);
  else {
    s.pins.push(i);
    s.pins.sort((a, b) => a - b);
  }
  return true;
}

/** Take back the last move. Returns false if there is nothing to undo. */
export function undo(s: TideMillState): boolean {
  const last = s.history.pop();
  if (!last) return false;
  last.cells.forEach((c, k) => (s.tiles[c] = last.masks[k]!));
  s.pins = [...last.pins];
  s.turns = last.turns;
  if (last.first === undefined) delete s.first;
  else s.first = last.first;
  return true;
}

/** Turn every flume back as it was at the start, and take the pins out. That can be undone too. */
export function restart(s: TideMillState): boolean {
  const p = s.puzzle;
  if (s.pins.length === 0 && s.tiles.every((m, i) => m === p.start[i])) return false;
  const changed = s.tiles.map((_, i) => i).filter((i) => s.tiles[i] !== p.start[i]);
  remember(s, changed);
  s.tiles = [...p.start];
  s.pins = [];
  s.turns = 0;
  delete s.first;
  track(s);
  return true;
}

/** What a hint does: the flume it set right and pinned. */
export interface Hint {
  cell: number;
  /** It had been pinned the wrong way. */
  wasPinned: boolean;
}

/**
 * Set one wrong flume right and pin it: a wrongly pinned one first, then one
 * the water already reaches (or next to it), then any. Null if all are right.
 */
export function hint(s: TideMillState): Hint | null {
  const p = s.puzzle;
  const wrong = flumes(p).filter((i) => s.tiles[i] !== p.solution[i]);
  if (!wrong.length) return null;
  const w = wet(p, s.tiles);
  const near = (i: number) => w[i] || [0, 1, 2, 3].some((k) => {
    const j = next(p, i, k);
    return j >= 0 && w[j] && (s.tiles[j]! & SIDES[k ^ 2]!) !== 0;
  }) || i === sluiceCell(p);
  // While no wheel turns, hints keep the water from other wheels and lead it to the grindstone first, where they can.
  const racing = s.first === undefined && p.stone !== undefined;
  const way = racing ? stoneWay(p) : new Set<number>();
  const safe = (i: number) => {
    const t = [...s.tiles];
    t[i] = p.solution[i]!;
    return wetWheels(p, t).every((c) => c === p.stone);
  };
  const cell = wrong.find((i) => s.pins.includes(i))
    ?? (racing ? wrong.find((i) => way.has(i) && near(i) && safe(i)) ?? wrong.find((i) => near(i) && safe(i)) : undefined)
    ?? wrong.find(near) ?? wrong[0]!;
  const wasPinned = s.pins.includes(cell);
  remember(s, [cell]);
  s.tiles[cell] = p.solution[cell]!;
  track(s);
  if (!wasPinned) {
    s.pins.push(cell);
    s.pins.sort((a, b) => a - b);
  }
  return { cell, wasPinned };
}

// ---- the grindstone ----

/** Building stage from which mills may have a grindstone. */
export const STONE_STAGE = 2;
/** Chance that a mill has one. */
export const STONE_CHANCE = 0.4;
/** `first` when the water reached several wheels at once. */
export const FIRST_TIE = -1;

/** What sharpening the saws pays: half an order's timber or so, more on harder mills. */
export function stonePay(tier: number): Bundle {
  return scalePay("tidemill", { timber: (2 + Math.ceil(tier / 2)) * REWARD_SCALE });
}

/** Wheels the water turns as the flumes lie. */
export function wetWheels(p: Pick<Puzzle, "cols" | "rows" | "rocks" | "sluice">, tiles: readonly number[]): number[] {
  const w = wet(p, tiles);
  return tiles.flatMap((m, i) => (w[i] && isWheel(m) ? [i] : []));
}

/** After a change: note the first wheel to turn, if none has yet. */
function track(s: TideMillState): void {
  if (s.first !== undefined) return;
  const turning = wetWheels(s.puzzle, s.tiles);
  if (turning.length) s.first = turning.length === 1 ? turning[0]! : FIRST_TIE;
}

/** The flumes from the sluice to the grindstone wheel, as the mill is meant to lie. */
export function stoneWay(p: Puzzle): Set<number> {
  const from = new Int32Array(p.solution.length).fill(-2);
  const start = sluiceCell(p);
  from[start] = -1;
  const todo = [start];
  while (todo.length) {
    const i = todo.shift()!;
    for (let k = 0; k < 4; k++) {
      if (!(p.solution[i]! & SIDES[k]!)) continue;
      const j = next(p, i, k);
      if (j < 0 || from[j] !== -2 || !(p.solution[j]! & SIDES[(k + 2) % 4]!)) continue;
      from[j] = i;
      todo.push(j);
    }
  }
  const out = new Set<number>();
  for (let i = p.stone ?? -1; i >= 0; i = from[i]!) out.add(i);
  return out;
}

/** Whether the grindstone wheel turned first, alone. */
export function sharpened(s: TideMillState): boolean {
  return s.puzzle.stone !== undefined && s.first === s.puzzle.stone;
}

/** Take the grindstone's pay from a running mill whose grindstone turned first, or null. Call once, before `finishPuzzle`. */
export function takeStone(s: TideMillState): Bundle | null {
  return isSolved(s) && sharpened(s) ? stonePay(s.puzzle.tier) : null;
}

/**
 * Flumes laid so the water runs down the way to the grindstone and nowhere
 * else it can be kept from: flumes on the way open along it, every other
 * side turned off the way where it can be. Nailed flumes stay as they are.
 */
export function stoneFirst(p: Puzzle): number[] {
  const way = stoneWay(p);
  const tiles = [...p.solution];
  for (const i of flumes(p)) {
    if (p.nailed.includes(i)) continue;
    // Sides that must be open: towards the neighbours on the way that this flume joins in the answer.
    let need = 0;
    if (way.has(i)) {
      for (let k = 0; k < 4; k++) {
        const j = next(p, i, k);
        if (p.solution[i]! & SIDES[k]! && (way.has(j) || (i === sluiceCell(p) && k === 0))) need |= SIDES[k]!;
      }
    }
    // Of the turnings with those open, the one opening fewest sides onto other flumes.
    let best = -1;
    let cost = 99;
    for (const m of turnings(p.solution[i]!)) {
      if ((m & need) !== need) continue;
      let c = 0;
      for (let k = 0; k < 4; k++) {
        const j = next(p, i, k);
        if (m & SIDES[k]! & ~need && j >= 0 && !isRock(p, j)) c += way.has(j) ? 2 : 1;
      }
      if (c < cost) [best, cost] = [m, c];
    }
    tiles[i] = best;
  }
  return tiles;
}

/**
 * A wheel for the grindstone: one at least three flumes from the sluice, on a
 * mill with another wheel to race it and no wheel turning at the start, that
 * the water can be brought to alone (see stoneFirst). Null if there is none.
 */
function pickStone(rng: RngState, p: Puzzle): number | null {
  const wheels = flumes(p).filter((i) => isWheel(p.solution[i]!));
  if (wheels.length < 2 || wetWheels(p, p.start).length) return null;
  const ok = wheels.filter((i) => {
    const q = { ...p, stone: i };
    if (stoneWay(q).size < 3) return false;
    const w = wetWheels(q, stoneFirst(q));
    return w.length === 1 && w[0] === i;
  });
  return ok.length ? pick(rng, ok) : null;
}

// ---- solving ----

/**
 * Up to `max` ways to set every flume so the mill runs, given which ways
 * each square's flume may lie (`allowed`, one bit per mask 0..15). A
 * constraint search: neighbours' ends must meet, nothing may open onto the
 * edge or rock, and the flumes must join up without a loop.
 */
function search(p: Pick<Puzzle, "cols" | "rows" | "rocks" | "sluice">, allowed: Uint16Array, max: number): number[][] {
  const n = p.cols * p.rows;
  const cells = flumes(p);
  const found: number[][] = [];
  // can(dom, side): which states that side may take across the domain: bit 1 open, bit 2 closed.
  const can = (dom: number, side: number): number => {
    let r = 0;
    for (let m = 0; m < 16 && r !== 3; m++) if (dom & (1 << m)) r |= m & side ? 1 : 2;
    return r;
  };
  const keep = (dom: number, side: number, open: boolean): number => {
    let out = 0;
    for (let m = 0; m < 16; m++) if (dom & (1 << m) && !!(m & side) === open) out |= 1 << m;
    return out;
  };
  /** Arc consistency between neighbours, in place. False if a square has no way left. */
  const propagate = (d: Uint16Array, todo: number[]): boolean => {
    const queued = new Uint8Array(n);
    for (const c of todo) queued[c] = 1;
    while (todo.length) {
      const c = todo.pop()!;
      queued[c] = 0;
      for (let k = 0; k < 4; k++) {
        const j = next(p, c, k);
        if (j < 0 || isRock(p, j)) continue;
        const here = can(d[c]!, SIDES[k]!);
        const back = SIDES[(k + 2) % 4]!;
        let dom = d[j]!;
        if (!(here & 1)) dom = keep(dom, back, false);
        if (!(here & 2)) dom = keep(dom, back, true);
        if (dom === d[j]) continue;
        if (!dom) return false;
        d[j] = dom;
        if (!queued[j]) {
          queued[j] = 1;
          todo.push(j);
        }
      }
    }
    return true;
  };
  /** False if the certain joins close a loop, or shut a group of flumes off from the rest. */
  const joinable = (d: Uint16Array): boolean => {
    const parent = new Int32Array(n).map((_, i) => i);
    const find = (i: number): number => {
      while (parent[i] !== i) i = parent[i] = parent[parent[i]!]!;
      return i;
    };
    for (const c of cells) {
      for (const k of [1, 2]) {
        const j = next(p, c, k);
        if (j < 0 || isRock(p, j) || can(d[c]!, SIDES[k]!) !== 1) continue;
        const a = find(c);
        const b = find(j);
        if (a === b) return false;
        parent[a] = b;
      }
    }
    // A group that can't grow any more must be all of them.
    const grows = new Uint8Array(n);
    let groups = 0;
    const seen = new Uint8Array(n);
    for (const c of cells) {
      const r = find(c);
      if (!seen[r]) {
        seen[r] = 1;
        groups++;
      }
      for (let k = 0; k < 4; k++) {
        const j = next(p, c, k);
        if (j < 0 || isRock(p, j) || find(j) === r) continue;
        if (can(d[c]!, SIDES[k]!) & 1) grows[r] = 1;
      }
    }
    if (groups === 1) return true;
    for (const c of cells) if (find(c) === c && !grows[c]) return false;
    return true;
  };
  const go = (d: Uint16Array): void => {
    if (found.length >= max || !joinable(d)) return;
    let best = -1;
    let bestN = 99;
    for (const c of cells) {
      let k = 0;
      for (let v = d[c]!; v; v &= v - 1) k++;
      if (k > 1 && k < bestN) {
        best = c;
        bestN = k;
      }
    }
    if (best < 0) {
      found.push(Array.from({ length: n }, (_, i) => (isRock(p, i) ? 0 : 31 - Math.clz32(d[i]!))));
      return;
    }
    for (let m = 0; m < 16 && found.length < max; m++) {
      if (!(d[best]! & (1 << m))) continue;
      const e = d.slice();
      e[best] = 1 << m;
      if (propagate(e, [best])) go(e);
    }
  };
  // The edge and the rocks are closed; the sluice is open into the square under it.
  const d = allowed.slice();
  const s = sluiceCell(p);
  for (const c of cells) {
    for (let k = 0; k < 4; k++) {
      const j = next(p, c, k);
      if (c === s && k === 0) d[c] = keep(d[c]!, N, true);
      else if (j < 0 || isRock(p, j)) d[c] = keep(d[c]!, SIDES[k]!, false);
    }
    if (!d[c]) return [];
  }
  if (propagate(d, [...cells])) go(d);
  return found;
}

/** Up to `max` ways to set the mill right, turning every flume but the nailed ones. */
export function solve(p: Puzzle, max = 2): number[][] {
  const allowed = new Uint16Array(p.cols * p.rows);
  for (const i of flumes(p)) {
    if (p.nailed.includes(i)) allowed[i] = 1 << p.solution[i]!;
    else for (const m of turnings(p.solution[i]!)) allowed[i] = allowed[i]! | (1 << m);
  }
  return search(p, allowed, max);
}

// ---- difficulty ----

export interface Tier {
  cols: number;
  rows: number;
  rocks: number;
}

const T = (cols: number, rows: number, rocks: number): Tier => ({ cols, rows, rocks });

/** One step per order at first, then one every two, up to the last. */
export const TIERS: readonly Tier[] = [
  T(4, 4, 0),
  T(4, 5, 0),
  T(5, 5, 1),
  T(5, 6, 1),
  T(6, 6, 2),
  T(6, 7, 2),
  T(6, 7, 3),
  T(7, 7, 3),
  T(7, 8, 4),
  T(7, 8, 5),
];
export const MAX_TIER = TIERS.length - 1;

/** Where on the progress ramp (puzzles finished) each building stage plays: tiers 0, 2, 4, 6 and the last. */
export const STAGE_AT: readonly number[] = [0, 2, 5, 9, 14];

export function tierFor(s: TideMillState): number {
  return orderTier(s, STAGE_AT, s.stage, MAX_TIER);
}

/** Timber paid for an order of a tier: 15 for the easiest, 40 for the hardest. */
export function timberFor(tier: number): number {
  return tierPay(tier, MAX_TIER);
}

// ---- generation ----

/** Rocks scattered so the rest of the floor stays in one piece, clear of the sluice. */
function placeRocks(rng: RngState, t: Tier, sluice: number): number[] {
  const rocks: number[] = [];
  const g = { cols: t.cols, rows: t.rows, rocks };
  for (let tries = 0; rocks.length < t.rocks && tries < t.rocks * 30; tries++) {
    const i = randInt(rng, 0, t.cols * t.rows - 1);
    if (i === sluice || rocks.includes(i)) continue;
    rocks.push(i);
    const floor = flumes(g);
    const seen = new Set([floor[0]!]);
    const todo = [floor[0]!];
    while (todo.length) {
      const c = todo.pop()!;
      for (let k = 0; k < 4; k++) {
        const j = next(g, c, k);
        if (j < 0 || seen.has(j) || rocks.includes(j)) continue;
        seen.add(j);
        todo.push(j);
      }
    }
    if (seen.size !== floor.length) rocks.pop();
  }
  return rocks.sort((a, b) => a - b);
}

/**
 * A random tree of flumes over every square that isn't rock, grown out from
 * the sluice, with no square joined to more than three others (counting the
 * sluice): no crossings. Null if the growth got boxed in.
 */
export function growTree(rng: RngState, g: Grid & Pick<Puzzle, "sluice">): number[] | null {
  const n = g.cols * g.rows;
  const masks = new Array<number>(n).fill(0);
  const s = sluiceCell(g);
  masks[s] = N;
  const inTree = new Uint8Array(n);
  inTree[s] = 1;
  let count = 1;
  const total = flumes(g).length;
  const edges: [number, number][] = [];
  const addEdges = (c: number) => {
    for (let k = 0; k < 4; k++) {
      const j = next(g, c, k);
      if (j >= 0 && !isRock(g, j) && !inTree[j]) edges.push([c, k]);
    }
  };
  addEdges(s);
  while (count < total) {
    if (!edges.length) return null;
    // Mostly the newest edges, now and then any: long runs with some branching.
    const at = nextRandom(rng) < 0.5 ? edges.length - 1 - Math.min(edges.length - 1, randInt(rng, 0, 2)) : randInt(rng, 0, edges.length - 1);
    const [c, k] = edges.splice(at, 1)[0]!;
    const j = next(g, c, k)!;
    if (inTree[j] || ends(masks[c]!) >= 3) continue;
    masks[c] = masks[c]! | SIDES[k]!;
    masks[j] = SIDES[(k + 2) % 4]!;
    inTree[j] = 1;
    count++;
    addEdges(j);
  }
  return masks;
}

/**
 * A mill of tier `t`: rocks, a tree of flumes and, where the flumes alone
 * could be set right more than one way, nails until only one is left. Then
 * every free flume is turned at random, most of them out of true.
 */
export function makeMill(rng: RngState, t: Tier): Pick<Puzzle, "cols" | "rows" | "rocks" | "sluice" | "solution" | "nailed" | "start"> {
  for (;;) {
    const sluice = randInt(rng, 1, t.cols - 2);
    const rocks = placeRocks(rng, t, sluice);
    const g = { cols: t.cols, rows: t.rows, rocks, sluice };
    const solution = growTree(rng, g);
    if (!solution) continue;
    const p = { ...g, solution, nailed: [] as number[], start: solution, tier: 0, who: "", ask: "", reward: {} };
    // Nail a flume where two ways part, until there is only the one way.
    for (;;) {
      const ways = solve(p, 2);
      if (ways.length < 2) break;
      const [a, b] = ways as [number[], number[]];
      const differ = flumes(p).filter((i) => a[i] !== b[i] && !p.nailed.includes(i));
      // Nailed the true way, which rules out at least one of the two.
      const i = differ[randInt(rng, 0, differ.length - 1)]!;
      p.nailed.push(i);
      p.nailed.sort((x, y) => x - y);
    }
    const start = [...solution];
    for (const i of flumes(p)) {
      if (p.nailed.includes(i)) continue;
      const ways = turnings(solution[i]!);
      if (ways.length === 1) continue;
      // Three in four out of true.
      start[i] = nextRandom(rng) < 0.25 ? solution[i]! : ways[randInt(rng, 1, ways.length - 1)]!;
    }
    if (isSolved({ puzzle: p, tiles: start })) continue;
    return { ...g, solution, nailed: p.nailed, start };
  }
}

export function makePuzzle(s: TideMillState): void {
  const tier = tierFor(s);
  const t = TIERS[tier]!;
  const reward: Bundle = { timber: timberFor(tier) };
  if (nextRandom(s) < 0.35) reward[pick(s, TRICKLE)] = randInt(s, 1, tier >= 5 ? 2 : 1) * REWARD_SCALE;
  scalePay("tidemill", reward);
  const last = s.puzzle?.who;
  const who = pick(s, FOLK.filter((f) => f !== last));
  const ask = pick(s, ASKS);
  const m = makeMill(s, t);
  s.puzzle = { ...m, tier, who, ask, reward };
  s.tiles = [...m.start];
  s.pins = [];
  s.history = [];
  s.turns = 0;
  delete s.first;
  if ((s.stage ?? 1) >= STONE_STAGE && nextRandom(s) < STONE_CHANCE) {
    const stone = pickStone(s, s.puzzle);
    if (stone !== null) s.puzzle.stone = stone;
  }
  track(s);
}

export function newTideMill(seed: number, stage = 1): TideMillState {
  const s = { rngState: seed, stage, solved: 0 } as unknown as TideMillState;
  makePuzzle(s);
  return s;
}

/** Hand in a finished order: returns its reward and sets out the next mill, or null if not done yet. */
export function finishPuzzle(s: TideMillState): Bundle | null {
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

/** Flumes for every square: rock 0, every other a turning of the solution's. */
function validTiles(p: Pick<Puzzle, "rocks" | "solution">, x: unknown): x is number[] {
  if (!Array.isArray(x) || x.length !== p.solution.length) return false;
  return x.every((m, i) => (isRock(p, i) ? m === 0 : isInt(m, 1, 15) && turnings(p.solution[i]!).includes(m)));
}

const isFirst = (v: unknown, n: number): v is number => v === FIRST_TIE || isInt(v, 0, n - 1);

/**
 * Restore saved tide mill state, or null if it is unusable. A broken mill is
 * replaced by a fresh one, keeping the player's progress; broken flumes go
 * back to the start, broken undo steps are dropped.
 */
export function parseTideMill(raw: unknown, stage = 1): TideMillState | null {
  if (typeof raw !== "object" || raw === null) return null;
  const r = raw as Record<string, unknown>;
  if (typeof r.rngState !== "number") return null;
  const solved = countOf(r, "solved");
  const s = { rngState: r.rngState | 0, stage, solved } as unknown as TideMillState;
  const p = (typeof r.puzzle === "object" && r.puzzle !== null ? r.puzzle : {}) as Record<string, unknown>;
  const { cols, rows, sluice } = p;
  const shape = isInt(cols, 2, 12) && isInt(rows, 2, 12) && isInt(sluice, 0, (cols as number) - 1);
  const n = shape ? (cols as number) * (rows as number) : 0;
  const rocks = shape ? cellList(p.rocks, n, (i) => i !== sluice) : null;
  const solution = Array.isArray(p.solution) && p.solution.length === n && rocks
    ? (p.solution as unknown[]).map((m, i) => (rocks.includes(i) ? (m === 0 ? 0 : -1) : isInt(m, 1, 15) && ends(m) <= 3 ? m : -1))
    : null;
  const base = shape && rocks && solution && !solution.includes(-1) ? { cols: cols as number, rows: rows as number, rocks, sluice: sluice as number, solution } : null;
  const nailed = base ? cellList(p.nailed, n, (i) => !base.rocks.includes(i)) : null;
  if (!base || !nailed || !isSolved({ puzzle: base, tiles: base.solution }) || !validTiles(base, p.start)) {
    makePuzzle(s);
    return s;
  }
  const tier = isInt(p.tier, 0, MAX_TIER) ? p.tier : 0;
  s.puzzle = {
    ...base, nailed, start: [...(p.start as number[])], tier,
    who: typeof p.who === "string" && p.who.length <= 24 ? p.who : pick(s, FOLK),
    ask: typeof p.ask === "string" && p.ask.length <= 48 ? p.ask : pick(s, ASKS),
    reward: parseBundle(p.reward),
  };
  for (const i of nailed) s.puzzle.start[i] = base.solution[i]!;
  if (!s.puzzle.reward.timber) s.puzzle.reward.timber = payOf("tidemill", timberFor(tier));
  if (isInt(p.stone, 0, n - 1) && !base.rocks.includes(p.stone) && isWheel(base.solution[p.stone]!)) s.puzzle.stone = p.stone;
  s.tiles = validTiles(base, r.tiles) ? [...r.tiles] : [...s.puzzle.start];
  for (const i of nailed) s.tiles[i] = base.solution[i]!;
  s.pins = cellList(r.pins, n, (i) => !base.rocks.includes(i) && !nailed.includes(i)) ?? [];
  s.history = Array.isArray(r.history)
    ? (r.history as unknown[]).slice(-HISTORY).flatMap((h): Step[] => {
      const o = (typeof h === "object" && h !== null ? h : {}) as Record<string, unknown>;
      const cells = cellList(o.cells, n, (i) => !base.rocks.includes(i) && !nailed.includes(i));
      const pins = cellList(o.pins, n, (i) => !base.rocks.includes(i) && !nailed.includes(i));
      if (!cells || !pins || !Array.isArray(o.masks) || o.masks.length !== cells.length) return [];
      const masks = o.masks as unknown[];
      if (!cells.every((c, k) => isInt(masks[k], 1, 15) && turnings(base.solution[c]!).includes(masks[k] as number))) return [];
      const step: Step = { cells, masks: masks as number[], pins, turns: isInt(o.turns, 0, 1_000_000) ? o.turns : 0 };
      if (isFirst(o.first, n)) step.first = o.first;
      return [step];
    })
    : [];
  s.turns = isInt(r.turns, 0, 1_000_000) ? r.turns : 0;
  // A saved first wheel must be a wheel; with none saved, it is whatever turns now.
  if (r.first === FIRST_TIE || (isInt(r.first, 0, n - 1) && !base.rocks.includes(r.first) && isWheel(base.solution[r.first]!))) s.first = r.first;
  else track(s);
  return s;
}
