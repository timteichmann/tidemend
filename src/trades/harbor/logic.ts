// SPDX-FileCopyrightText: 2026 Tim Teichmann
// SPDX-License-Identifier: AGPL-3.0-only
/**
 * Harbor (sliding blocks) rules, free of any rendering so they can be tested.
 *
 * The basin is a SIZE x SIZE grid of water crowded with moored boats, two or
 * three cells long. Each boat slides only along its own length, any number of
 * free cells at a time; rocks never move. Boat 0 is the timber barge, lying
 * north-south in column EXIT_COL. It wants out through the harbor mouth on
 * the top edge, and the charter is done when its bow reaches row 0.
 *
 * One slide of one boat counts as one move, however far it goes, and sliding
 * the same boat again straight after merges into that move. Every charter is
 * generated from the RNG kept inside the state, picked from a fully explored
 * state graph by its exact shortest solution, so every charter can be finished
 * and the "best" move count shown to the player is the true optimum. There
 * are no timers or move limits; undo and restart are free.
 *
 * From the second stage on, some charters have a log raft among the boats and
 * a slipway at one end of its line. Have the raft against the slipway when the
 * barge gets out and its logs are landed, for extra timber; the charter is
 * done without it too. Landing it always takes a few moves more than the
 * shortest way out, so it is a choice between the raft and the best route.
 */
import { msg } from "../../engine/i18n";
import { REWARD_SCALE, type Bundle, type ResourceId, parseBundle } from "../../core/resources";
import { nextRandom, pick, randInt, type RngState } from "../../engine/rng";
import { rampAt, rampBelow } from "../stage";
import { isInt } from "../saved";
import { payOf, scalePay } from "../pay";

export const SIZE = 6;
/** Column of the harbor mouth (on the top edge), and of the barge. */
export const EXIT_COL = 3;
const MAX_BOATS = 14;
const MAX_ROCKS = 3;
/** Number of hull paint looks (see sprites.ts); look 0 is reserved for the barge. */
export const LOOKS = 7;
/** Deck kinds by length (see sprites.ts). */
export const KINDS: Record<2 | 3, number> = { 2: 3, 3: 3 };

/**
 * A boat. `line` is the fixed coordinate (the column of a north-south boat,
 * the row of an east-west one); its position along the line lives in
 * HarborState.pos, so a position is one small number per boat.
 */
export interface Boat {
  len: 2 | 3;
  /** Lies north-south (moves up and down). */
  v: boolean;
  line: number;
  /** Hull paint and deck kind; visual only, but part of the charter so it stays put. */
  look: number;
  kind: number;
}

/** A fixed obstacle: [row, col, look] (look picks rock or buoy art). */
export type Rock = [r: number, c: number, look: number];

/** A slide, as [boat, from, to] so it stays small in saves. */
export type Move = [boat: number, from: number, to: number];

/** Skippers who bring their barges in. */
const SKIPPERS = ["Wren", "Hollis", "Maren", "Tobin", "Isolde", "Cato", "Agnes", "Fenwick", "Sunniva", "Pell"] as const;

/** Timber ships waiting outside the mouth for the barge. */
const SHIPS = [
  msg("the Oak Queen"), msg("the Larch"), msg("the Sawdust Sal"), msg("the Good Elm"), msg("the Brave Birch"), msg("the Spruce Goose"),
  msg("the Old Ash"), msg("the Pine Marten"), msg("the Cedar Lass"), msg("the Driftwood"), msg("the Alder Rose"), msg("the Tall Beech"),
] as const;

/** Off-trade resources the harbor yields as a trickle (soft interdependence). */
export const TRICKLE: readonly ResourceId[] = ["iron", "cloth", "fruit", "herbs", "tincture", "goods"];

/** The log raft: which boat it is, and the position along its line that puts it against the slipway. */
export interface Raft {
  boat: number;
  berth: number;
}

export interface Charter {
  skipper: string;
  ship: string;
  /** Fewest moves that free the barge from the start. */
  optimal: number;
  reward: Bundle;
  /** Extra timber for matching `optimal` exactly. */
  bonus: number;
  boats: Boat[];
  rocks: Rock[];
  /** Positions as set out, for restarting. */
  start: number[];
  /** The log raft and its slipway, on some charters from the second stage on. */
  raft?: Raft;
}

export interface HarborState extends RngState {
  charter: Charter;
  pos: number[];
  /** Slides made in this charter, for undo and the move count. */
  moves: Move[];
  /** Charters finished so far. */
  solved: number;
  /** The building's stage (1..5), set by the scene; difficulty follows it (see STAGE_AT). */
  stage?: number;
}

// ---- board helpers ----

export const span = (b: Boat): number => SIZE - b.len;

/** Cells covered by boat `b` at `p`, as row * SIZE + col. */
export function cellsOf(b: Boat, p: number): number[] {
  const out: number[] = [];
  for (let k = 0; k < b.len; k++) out.push(b.v ? (p + k) * SIZE + b.line : b.line * SIZE + p + k);
  return out;
}

/** Occupancy grid: 0 water, -1 rock, i + 1 boat i. */
export function occupancy(boats: readonly Boat[], rocks: readonly Rock[], pos: readonly number[], into?: Int8Array): Int8Array {
  const g = into ?? new Int8Array(SIZE * SIZE);
  g.fill(0);
  for (const [r, c] of rocks) g[r * SIZE + c] = -1;
  boats.forEach((b, i) => {
    for (const cell of cellsOf(b, pos[i]!)) g[cell] = i + 1;
  });
  return g;
}

/** How far boat `i` can slide: [lowest, highest] position reachable from where it is. */
export function slideRange(boats: readonly Boat[], grid: Int8Array, pos: readonly number[], i: number): [number, number] {
  const b = boats[i]!;
  const at = (p: number) => (b.v ? p * SIZE + b.line : b.line * SIZE + p);
  const p = pos[i]!;
  let lo = p;
  while (lo > 0 && grid[at(lo - 1)] === 0) lo--;
  let hi = p;
  while (hi < span(b) && grid[at(hi + b.len)] === 0) hi++;
  return [lo, hi];
}

export const isSolved = (pos: readonly number[]): boolean => pos[0] === 0;

/**
 * Slide boat `i` to position `to`. Returns false (and changes nothing) if the
 * way is blocked. A slide of the boat moved last merges into that move.
 */
export function slide(s: HarborState, i: number, to: number): boolean {
  const c = s.charter;
  if (!Number.isInteger(i) || i < 0 || i >= c.boats.length || !Number.isInteger(to) || to === s.pos[i]) return false;
  const [lo, hi] = slideRange(c.boats, occupancy(c.boats, c.rocks, s.pos), s.pos, i);
  if (to < lo || to > hi) return false;
  const last = s.moves[s.moves.length - 1];
  if (last && last[0] === i) {
    last[2] = to;
    if (last[1] === to) s.moves.pop();
  } else {
    s.moves.push([i, s.pos[i]!, to]);
  }
  s.pos[i] = to;
  return true;
}

/** Take back the last move. Returns it, or null if there is nothing to undo. */
export function undo(s: HarborState): Move | null {
  const m = s.moves.pop();
  if (!m) return null;
  s.pos[m[0]] = m[1];
  return m;
}

/** Put the boats back as they were moored. */
export function restart(s: HarborState): void {
  s.pos = [...s.charter.start];
  s.moves = [];
}

// ---- search ----

/** Positions as one number (base 5; every position is 0..4), for visited sets. */
function keyOf(pos: ArrayLike<number>): number {
  let k = 0;
  for (let i = 0; i < pos.length; i++) k = k * 5 + pos[i]!;
  return k;
}

/** Calls `visit(boat, to)` for every legal slide from `pos`. */
function forEachMove(boats: readonly Boat[], rocks: readonly Rock[], pos: number[], grid: Int8Array, visit: (i: number, to: number) => void): void {
  occupancy(boats, rocks, pos, grid);
  for (let i = 0; i < boats.length; i++) {
    const [lo, hi] = slideRange(boats, grid, pos, i);
    for (let p = lo; p <= hi; p++) if (p !== pos[i]) visit(i, p);
  }
}

/**
 * Shortest sequence of moves that frees the barge (breadth-first), or null if
 * there is none or the search gives up after `limit` positions. With `goal`,
 * only a freed barge with the boats as `goal` wants counts; any other freed
 * position ends the charter, so it is a dead end.
 */
export function solve(
  boats: readonly Boat[], rocks: readonly Rock[], start: readonly number[], limit = 200_000, goal?: (pos: readonly number[]) => boolean,
): Move[] | null {
  if (isSolved(start)) return !goal || goal(start) ? [] : null;
  const grid = new Int8Array(SIZE * SIZE);
  const parent = new Map<number, { key: number; move: Move } | null>([[keyOf(start), null]]);
  let frontier: number[][] = [[...start]];
  while (frontier.length > 0 && parent.size < limit) {
    const next: number[][] = [];
    for (const pos of frontier) {
      const from = keyOf(pos);
      let found: number[] | null = null;
      forEachMove(boats, rocks, pos, grid, (i, to) => {
        if (found) return;
        const q = [...pos];
        q[i] = to;
        const k = keyOf(q);
        if (parent.has(k)) return;
        parent.set(k, { key: from, move: [i, pos[i]!, to] });
        if (!isSolved(q)) next.push(q);
        else if (!goal || goal(q)) found = q;
      });
      if (found) {
        const path: Move[] = [];
        for (let k: number = keyOf(found); ; ) {
          const step = parent.get(k);
          if (!step) break;
          path.push(step.move);
          k = step.key;
        }
        return path.reverse();
      }
    }
    frontier = next;
  }
  return null;
}

/** A move on a shortest way out from here, or null if the barge is already free. */
export function hint(s: HarborState): Move | null {
  return solve(s.charter.boats, s.charter.rocks, s.pos)?.[0] ?? null;
}

interface Component {
  /** Positions of state n at [n * boats, (n + 1) * boats). */
  states: Int8Array;
  count: number;
  /** Distance of each state to the nearest solved one (-1: no way out). */
  dist: Int16Array;
  maxDist: number;
}

/** Reused buffers, so exploring many basins in a row does not churn memory. */
const scratch = { states: new Int8Array(0), table: new Int32Array(0), edges: new Int32Array(0), edgeStart: new Int32Array(0) };

/**
 * Every position reachable from `start`, each with its exact distance to the
 * nearest solved position. Null if the graph is bigger than `limit` (too open
 * to be a puzzle anyway). This is the hot loop of generation, so it works on
 * flat typed arrays with its own hash table rather than Maps of arrays.
 */
function explore(boats: readonly Boat[], rocks: readonly Rock[], start: readonly number[], limit: number): Component | null {
  const nb = boats.length;
  if (scratch.states.length < (limit + 1) * nb) scratch.states = new Int8Array((limit + 1) * MAX_BOATS);
  const tableSize = 1 << Math.ceil(Math.log2(limit * 2 + 2));
  if (scratch.table.length < tableSize) scratch.table = new Int32Array(tableSize);
  if (scratch.edgeStart.length < limit + 2) scratch.edgeStart = new Int32Array(limit + 2);
  if (scratch.edges.length === 0) scratch.edges = new Int32Array(1 << 16);
  const st = scratch.states;
  const table = scratch.table;
  const mask = tableSize - 1;
  table.fill(0, 0, tableSize);
  const base = new Int8Array(SIZE * SIZE);
  for (const [r, c] of rocks) base[r * SIZE + c] = -1;
  const grid = new Int8Array(SIZE * SIZE);
  const vert = boats.map((b) => b.v);
  const line = boats.map((b) => b.line);
  const lens = boats.map((b) => b.len);

  // Look up the state at offset `at` in `st`; adds it at index `count` if new. Returns its index.
  let count = 0;
  const find = (at: number): number => {
    let h = 0;
    for (let i = 0; i < nb; i++) h = Math.imul(h ^ st[at + i]!, 0x9e3779b1) + i;
    h = (h ^ (h >>> 15)) & mask;
    for (;;) {
      const e = table[h]!;
      if (e === 0) {
        table[h] = count + 1;
        return count++;
      }
      const o = (e - 1) * nb;
      let same = true;
      for (let i = 0; i < nb; i++) if (st[o + i] !== st[at + i]) { same = false; break; }
      if (same) return e - 1;
      h = (h + 1) & mask;
    }
  };

  for (let i = 0; i < nb; i++) st[i] = start[i]!;
  find(0);
  let edges = scratch.edges;
  let ne = 0;
  const edgeStart = scratch.edgeStart;
  for (let head = 0; head < count; head++) {
    edgeStart[head] = ne;
    const o = head * nb;
    grid.set(base);
    for (let i = 0; i < nb; i++) {
      const p = st[o + i]!;
      for (let k = 0; k < lens[i]!; k++) grid[vert[i] ? (p + k) * SIZE + line[i]! : line[i]! * SIZE + p + k] = i + 1;
    }
    for (let i = 0; i < nb; i++) {
      const p = st[o + i]!;
      const v = vert[i]!;
      const ln = line[i]!;
      const len = lens[i]!;
      for (let dir = -1; dir <= 1; dir += 2) {
        for (let q = p + dir; q >= 0 && q + len <= SIZE; q += dir) {
          // The cell the boat moves into (written out rather than a closure made per boat and state).
          const into = dir < 0 ? q : q + len - 1;
          if (grid[v ? into * SIZE + ln : ln * SIZE + into] !== 0) break;
          // Write the neighbour into the free slot after the last state, then intern it.
          const at = count * nb;
          if (count >= limit) return null;
          for (let j = 0; j < nb; j++) st[at + j] = st[o + j]!;
          st[at + i] = q;
          const n = find(at);
          if (ne >= edges.length) {
            const bigger = new Int32Array(edges.length * 2);
            bigger.set(edges);
            edges = scratch.edges = bigger;
          }
          edges[ne++] = n;
        }
      }
    }
  }
  edgeStart[count] = ne;
  // Moves are reversible, so distances to the goal are one breadth-first search from all goals at once.
  const dist = new Int16Array(count).fill(-1);
  const queue = new Int32Array(count);
  let qh = 0;
  let qt = 0;
  for (let n = 0; n < count; n++) {
    if (st[n * nb] === 0) {
      dist[n] = 0;
      queue[qt++] = n;
    }
  }
  let maxDist = qt > 0 ? 0 : -1;
  while (qh < qt) {
    const n = queue[qh++]!;
    const d = dist[n]! + 1;
    for (let e = edgeStart[n]!; e < edgeStart[n + 1]!; e++) {
      const m = edges[e]!;
      if (dist[m] === -1) {
        dist[m] = d;
        maxDist = d;
        queue[qt++] = m;
      }
    }
  }
  return { states: st, count, dist, maxDist };
}

// ---- generation ----

export interface Layout {
  boats: Boat[];
  rocks: Rock[];
  start: number[];
  optimal: number;
}

/** Where on the old progress ramp (charters solved) each building stage plays: shortest ways out from 4, 7, 10, 13 and 18 moves. */
export const STAGE_AT: readonly number[] = [0, 4, 8, 13, 19];

/** How crowded the basin gets and how many moves the shortest way out takes, at point `solved` of the old progress ramp. */
export function targetFor(solved: number): { lo: number; hi: number; boats: [number, number]; rocks: number } {
  const lo = Math.min(18, 4 + Math.floor(solved * 0.75));
  return {
    lo,
    hi: lo + (lo >= 14 ? 5 : 3),
    boats: lo < 8 ? [7, 9] : lo < 14 ? [9, 11] : [10, 13],
    rocks: lo < 6 ? 0 : lo < 12 ? 1 : 2,
  };
}

interface Basin {
  boats: Boat[];
  rocks: Rock[];
  pos: number[];
}

/** Moor one more boat at random on free water, if it finds room within a few tries. */
function addBoat(rng: RngState, basin: Basin, grid: Int8Array): boolean {
  for (let tries = 0; tries < 20; tries++) {
    const len: 2 | 3 = nextRandom(rng) < 0.62 ? 2 : 3;
    const v = nextRandom(rng) < 0.5;
    const line = randInt(rng, 0, SIZE - 1);
    // A north-south boat in the barge's column could never make way.
    if (v && line === EXIT_COL) continue;
    const b: Boat = { len, v, line, look: randInt(rng, 1, LOOKS - 1), kind: randInt(rng, 0, KINDS[len] - 1) };
    const p = randInt(rng, 0, span(b));
    const cells = cellsOf(b, p);
    if (cells.some((cell) => grid[cell] !== 0)) continue;
    for (const cell of cells) grid[cell] = basin.boats.length + 1;
    basin.boats.push(b);
    basin.pos.push(p);
    return true;
  }
  return false;
}

/** Moor up to `n` boats and up to `rocks` rocks at random around the barge. */
function randomBasin(rng: RngState, n: number, rocks: number): Basin {
  const basin: Basin = { boats: [{ len: 2, v: true, line: EXIT_COL, look: 0, kind: 0 }], rocks: [], pos: [randInt(rng, 1, 4)] };
  const grid = occupancy(basin.boats, [], basin.pos);
  for (let k = 0; k < rocks; k++) {
    const r = randInt(rng, 1, SIZE - 1);
    const c = randInt(rng, 0, SIZE - 1);
    // Never in the barge's own column: it would simply wall the mouth off.
    if (c === EXIT_COL || grid[r * SIZE + c] !== 0) continue;
    grid[r * SIZE + c] = -1;
    basin.rocks.push([r, c, randInt(rng, 0, 1)]);
  }
  while (basin.boats.length <= n && addBoat(rng, basin, grid));
  return basin;
}

/** A small change to a basin: one boat taken away, one added, or both. */
function mutate(rng: RngState, from: Basin, maxBoats: number): Basin {
  const basin: Basin = { boats: [...from.boats], rocks: from.rocks, pos: [...from.pos] };
  const roll = nextRandom(rng);
  if ((roll < 0.6 || basin.boats.length > maxBoats) && basin.boats.length > 2) {
    const i = randInt(rng, 1, basin.boats.length - 1);
    basin.boats.splice(i, 1);
    basin.pos.splice(i, 1);
  }
  if (roll >= 0.3 && basin.boats.length <= maxBoats) addBoat(rng, basin, occupancy(basin.boats, basin.rocks, basin.pos));
  return basin;
}

/** The positions of state `n` of a component. */
const stateOf = (comp: Component, n: number, nb: number): number[] => Array.from(comp.states.subarray(n * nb, (n + 1) * nb));

/**
 * A basin whose shortest way out takes `lo`..`hi` moves (or as close below as
 * it got). Always solvable: the start is picked from an explored graph by its
 * exact distance to a solved position.
 *
 * Random basins are rarely hard, so this climbs: it keeps nudging the best
 * basin so far (taking a boat away, mooring another) from its hardest
 * position, and keeps any change that does not make it easier.
 *
 * Hard basins can take a few hundred milliseconds to find on a phone, so this
 * is a generator that yields after every explored basin; the scene runs it a
 * slice per frame while the current charter is being played (see planCharter).
 * The result depends only on the RNG, never on how it was sliced.
 */
function* searchBasin(rng: RngState, solved: number): Generator<void, Layout> {
  const t = targetFor(solved);
  let cur: Basin | null = null;
  let curMax = 0;
  let optimal = 0;
  for (let step = 0; step < 1000; step++) {
    if (step > 0) yield;
    // Start afresh now and then, in case the climb got stuck on a plateau.
    const fresh: boolean = !cur || step % 200 === 0;
    const basin: Basin = fresh ? randomBasin(rng, randInt(rng, t.boats[0], t.boats[1]), randInt(rng, 0, t.rocks)) : mutate(rng, cur!, t.boats[1]);
    // Big graphs mean open water: easy, and slow to explore, so they are dropped early.
    const comp = explore(basin.boats, basin.rocks, basin.pos, 2000);
    if (!comp || comp.maxDist < 1 || (cur && comp.maxDist < curMax)) continue;
    const want = comp.maxDist >= t.lo ? randInt(rng, t.lo, Math.min(t.hi, comp.maxDist)) : comp.maxDist;
    const options: number[] = [];
    for (let n = 0; n < comp.count; n++) if (comp.dist[n] === want) options.push(n);
    const n = options[Math.floor(nextRandom(rng) * options.length)]!;
    // Below the target `want` is the hardest position, where the next climb step starts.
    cur = { boats: basin.boats, rocks: basin.rocks, pos: stateOf(comp, n, basin.boats.length) };
    curMax = comp.maxDist;
    optimal = want;
    if (want >= t.lo) break;
  }
  return { boats: paintBoats(rng, cur!.boats), rocks: cur!.rocks, start: cur!.pos, optimal };
}

/** Give the boats distinct looks where possible (paint and deck), so the basin reads at a glance. */
function paintBoats(rng: RngState, boats: Boat[]): Boat[] {
  const deal = (len: 2 | 3): [number, number][] => {
    const all: [number, number][] = [];
    for (let look = 1; look < LOOKS; look++) for (let kind = 0; kind < KINDS[len]; kind++) all.push([look, kind]);
    for (let i = all.length - 1; i > 0; i--) {
      const j = Math.floor(nextRandom(rng) * (i + 1));
      [all[i], all[j]] = [all[j]!, all[i]!];
    }
    // Spread the paints: no look twice until every look has been used once.
    return all.sort((a, b) => all.filter((x) => x[0] === a[0]).indexOf(a) - all.filter((x) => x[0] === b[0]).indexOf(b));
  };
  const decks = { 2: deal(2), 3: deal(3) };
  return boats.map((b, i) => {
    if (i === 0) return b;
    const [look, kind] = decks[b.len].shift() ?? [b.look, b.kind];
    return { ...b, look, kind };
  });
}

/** Run a generator to its end. */
function runToEnd<T>(gen: Generator<void, T>): T {
  for (;;) {
    const r = gen.next();
    if (r.done) return r.value;
  }
}

export function generateBasin(rng: RngState, solved: number): Layout {
  return runToEnd(searchBasin(rng, solved));
}

/** Timber paid for a charter: 15 for the shortest, 40 from 20 moves up. */
export function timberFor(optimal: number): number {
  return Math.round(3 + 5 * Math.max(0, Math.min(1, (optimal - 4) / 16))) * REWARD_SCALE;
}

/** Fish the skipper shares from the hold: 5 for the shortest, 20 from 20 moves up. */
export function fishFor(optimal: number): number {
  return Math.round(1 + 3 * Math.max(0, Math.min(1, (optimal - 4) / 16))) * REWARD_SCALE;
}

/** Extra timber for matching the shortest way out. */
const bonusFor = (optimal: number): number => payOf("harbor", (optimal >= 12 ? 2 : 1) * REWARD_SCALE);

// ---- the log raft ----

/** Building stage from which charters may have a log raft. */
export const RAFT_STAGE = 2;
/** Chance that a charter has one. */
export const RAFT_CHANCE = 0.4;
/** Moves that landing the raft may add to the shortest way out. */
const RAFT_EXTRA: readonly [number, number] = [1, 6];

/** Timber for landing the raft's logs: more than the best-route bonus it costs. */
export function raftPay(optimal: number): Bundle {
  return scalePay("harbor", { timber: (optimal >= 12 ? 4 : 3) * REWARD_SCALE });
}

/** Slipway positions for boat `i`: the side walls at either end of an east-west line, the quay below a north-south one. */
export function berths(boats: readonly Boat[], i: number): number[] {
  const b = boats[i]!;
  return b.v ? [span(b)] : [0, span(b)];
}

/** Is the raft against its slipway as the boats stand? */
export function raftLanded(c: Charter, pos: readonly number[]): boolean {
  return !!c.raft && pos[c.raft.boat] === c.raft.berth;
}

/** Shortest way out with the raft landed, or null if there is none. */
export function solveRaft(c: Pick<Charter, "boats" | "rocks" | "raft">, pos: readonly number[]): Move[] | null {
  const r = c.raft;
  return r ? solve(c.boats, c.rocks, pos, 200_000, (q) => q[r.boat] === r.berth) : null;
}

/** Take the raft's pay from a freed barge with the raft landed, or null. Call once, before `finishCharter`. */
export function takeRaft(s: HarborState): Bundle | null {
  return isSolved(s.pos) && raftLanded(s.charter, s.pos) ? raftPay(s.charter.optimal) : null;
}

/**
 * A raft for a basin: a short boat and a slipway at one end of its line that it
 * is not already against, where landing it costs a few moves more than the
 * shortest way out. Null if no boat fits.
 */
function* pickRaft(rng: RngState, layout: Layout): Generator<void, Raft | null> {
  const options: Raft[] = [];
  for (let i = 1; i < layout.boats.length; i++) {
    if (layout.boats[i]!.len !== 2) continue;
    for (const berth of berths(layout.boats, i)) {
      if (layout.start[i] === berth) continue;
      yield;
      const way = solveRaft({ ...layout, raft: { boat: i, berth } }, layout.start);
      const extra = way ? way.length - layout.optimal : -1;
      if (extra >= RAFT_EXTRA[0] && extra <= RAFT_EXTRA[1]) options.push({ boat: i, berth });
    }
  }
  return options.length ? pick(rng, options) : null;
}

/** Set out the next charter for the harbor's stage, a slice at a time (see searchBasin). */
function* setOut(s: HarborState): Generator<void, void> {
  let at = rampAt(STAGE_AT, s.stage);
  // Now and then an easier charter from the stage below, for a breather.
  if (at > 8 && nextRandom(s) < 0.15) at = rampBelow(STAGE_AT, s.stage);
  const layout = yield* searchBasin(s, at);
  const reward: Bundle = { timber: timberFor(layout.optimal), fish: fishFor(layout.optimal) };
  if (nextRandom(s) < 0.35) reward[pick(s, TRICKLE)] = randInt(s, 1, layout.optimal >= 12 ? 2 : 1) * REWARD_SCALE;
  scalePay("harbor", reward);
  const last = s.charter?.skipper;
  const skipper = pick(s, SKIPPERS.filter((p) => p !== last));
  const ship = pick(s, SHIPS);
  const raft = (s.stage ?? 1) >= RAFT_STAGE && nextRandom(s) < RAFT_CHANCE ? yield* pickRaft(s, layout) : null;
  s.charter = { skipper, ship, optimal: layout.optimal, reward, bonus: bonusFor(layout.optimal), boats: layout.boats, rocks: layout.rocks, start: layout.start };
  if (raft) s.charter.raft = raft;
  s.pos = [...layout.start];
  s.moves = [];
}

export function makeCharter(s: HarborState): void {
  runToEnd(setOut(s));
}

/** The charter that will follow the current one, worked out ahead of time. */
export interface Plan {
  /** RNG state, progress and stage it was planned from; it only fits a state that still has them. */
  from: number;
  solved: number;
  stage: number | undefined;
  rngState: number;
  charter: Charter;
}

/**
 * Work out the next charter while the current one is played. Nothing uses the
 * RNG during play, so the next charter is already fixed by the state and this
 * gives exactly what finishCharter would make on its own; it only moves the
 * work to idle frames.
 */
export function* planCharter(s: Readonly<HarborState>): Generator<void, Plan> {
  const next = { rngState: s.rngState, solved: s.solved + 1, stage: s.stage, charter: s.charter, pos: [], moves: [] } as HarborState;
  yield* setOut(next);
  return { from: s.rngState, solved: next.solved, stage: s.stage, rngState: next.rngState, charter: next.charter };
}

export function newHarbor(seed: number, stage = 1): HarborState {
  const s = { rngState: seed, stage, solved: 0, moves: [], pos: [] } as unknown as HarborState;
  makeCharter(s);
  return s;
}

/** Whether the barge got out in the fewest possible moves. */
export const isBest = (s: HarborState): boolean => isSolved(s.pos) && s.moves.length <= s.charter.optimal;

/**
 * Hand in a finished charter: returns its reward (with the bonus when it took
 * the fewest moves) and sets out the next one, or null if the barge is not out.
 * A matching `plan` from planCharter saves generating the next charter here.
 */
export function finishCharter(s: HarborState, plan: Plan | null = null): Bundle | null {
  if (!isSolved(s.pos)) return null;
  const reward: Bundle = { ...s.charter.reward };
  if (isBest(s)) reward.timber = (reward.timber ?? 0) + s.charter.bonus;
  if (plan && plan.from === s.rngState && plan.solved === s.solved + 1 && plan.stage === s.stage) {
    s.solved = plan.solved;
    s.rngState = plan.rngState;
    s.charter = plan.charter;
    restart(s);
  } else {
    s.solved++;
    makeCharter(s);
  }
  return reward;
}

// ---- Validation of saved data ----


function parseBoats(v: unknown): Boat[] | null {
  if (!Array.isArray(v) || v.length < 1 || v.length > MAX_BOATS) return null;
  const out: Boat[] = [];
  for (const raw of v) {
    if (typeof raw !== "object" || raw === null) return null;
    const b = raw as Record<string, unknown>;
    if ((b.len !== 2 && b.len !== 3) || typeof b.v !== "boolean" || !isInt(b.line, 0, SIZE - 1)) return null;
    const len = b.len as 2 | 3;
    out.push({ len, v: b.v, line: b.line, look: isInt(b.look, 0, LOOKS - 1) ? b.look : 1, kind: isInt(b.kind, 0, KINDS[len] - 1) ? b.kind : 0 });
  }
  const barge = out[0]!;
  if (barge.len !== 2 || !barge.v || barge.line !== EXIT_COL) return null;
  barge.look = 0;
  barge.kind = 0;
  return out;
}

function parseRocks(v: unknown): Rock[] | null {
  if (!Array.isArray(v) || v.length > MAX_ROCKS) return null;
  const out: Rock[] = [];
  for (const r of v) {
    if (!Array.isArray(r) || !isInt(r[0], 0, SIZE - 1) || !isInt(r[1], 0, SIZE - 1)) return null;
    out.push([r[0], r[1], isInt(r[2], 0, 1) ? r[2] : 0]);
  }
  return out;
}

/** Positions that fit the boats, in range and without overlaps; null otherwise. */
function parsePositions(v: unknown, boats: readonly Boat[], rocks: readonly Rock[]): number[] | null {
  if (!Array.isArray(v) || v.length !== boats.length) return null;
  if (!v.every((p, i) => isInt(p, 0, span(boats[i]!)))) return null;
  const pos = v as number[];
  const seen = new Set(rocks.map(([r, c]) => r * SIZE + c));
  if (seen.size !== rocks.length) return null;
  for (let i = 0; i < boats.length; i++) {
    for (const cell of cellsOf(boats[i]!, pos[i]!)) {
      if (seen.has(cell)) return null;
      seen.add(cell);
    }
  }
  return [...pos];
}

/** A saved raft, kept only if it is a short boat with a slipway it can still be landed against. */
function parseRaft(v: unknown, c: Charter): Raft | null {
  if (typeof v !== "object" || v === null) return null;
  const { boat, berth } = v as Record<string, unknown>;
  if (!isInt(boat, 1, c.boats.length - 1) || c.boats[boat]!.len !== 2 || !berths(c.boats, boat).includes(berth as number)) return null;
  const raft = { boat, berth: berth as number };
  return solveRaft({ ...c, raft }, c.start) ? raft : null;
}

/** Replay `moves` from `start`; null if any of them is not a legal slide. */
function replay(c: Charter, moves: unknown): { pos: number[]; moves: Move[] } | null {
  if (!Array.isArray(moves) || moves.length > 500) return null;
  const s = { charter: c, pos: [...c.start], moves: [] as Move[] } as HarborState;
  for (const m of moves) {
    if (!Array.isArray(m) || m.length !== 3) return null;
    const [i, from, to] = m as unknown[];
    if (typeof i !== "number" || typeof to !== "number" || s.pos[i] !== from) return null;
    const before = s.moves.length;
    if (!slide(s, i, to)) return null;
    // Saved moves were already merged; a merge here means the history was tampered with.
    if (s.moves.length !== before + 1) return null;
  }
  return { pos: s.pos, moves: s.moves };
}

/**
 * Restore saved harbor state, or null if it is unusable. A damaged basin is
 * set back to the charter's start (or a fresh charter is set out), keeping the
 * player's progress in `solved`.
 */
export function parseHarbor(raw: unknown, stage = 1): HarborState | null {
  if (typeof raw !== "object" || raw === null) return null;
  const r = raw as Record<string, unknown>;
  if (typeof r.rngState !== "number" || !Number.isFinite(r.rngState)) return null;
  const solved = typeof r.solved === "number" && Number.isFinite(r.solved) && r.solved >= 0 ? Math.min(1e6, Math.floor(r.solved)) : 0;
  const s = { rngState: r.rngState | 0, stage, solved, moves: [], pos: [] } as unknown as HarborState;
  const c = (typeof r.charter === "object" && r.charter !== null ? r.charter : {}) as Record<string, unknown>;
  const boats = parseBoats(c.boats);
  const rocks = boats && parseRocks(c.rocks);
  const start = boats && rocks && parsePositions(c.start, boats, rocks);
  const way = boats && rocks && start && !isSolved(start) ? solve(boats, rocks, start) : null;
  if (!boats || !rocks || !start || !way) {
    makeCharter(s);
    return s;
  }
  // The optimum is re-derived rather than trusted, so the bonus stays honest.
  const optimal = way.length;
  s.charter = {
    skipper: typeof c.skipper === "string" && c.skipper.length <= 12 ? c.skipper : pick(s, SKIPPERS),
    ship: typeof c.ship === "string" && c.ship.length <= 24 ? c.ship : pick(s, SHIPS),
    optimal,
    reward: parseBundle(c.reward),
    bonus: bonusFor(optimal),
    boats,
    rocks,
    start,
  };
  const raft = parseRaft(c.raft, s.charter);
  if (raft) s.charter.raft = raft;
  if (!s.charter.reward.timber) s.charter.reward.timber = payOf("harbor", timberFor(optimal));
  if (!s.charter.reward.fish) s.charter.reward.fish = payOf("harbor", fishFor(optimal));
  const played = replay(s.charter, r.moves);
  const saved = parsePositions(r.pos, boats, rocks);
  if (played && saved && played.pos.every((p, i) => p === saved[i])) {
    s.pos = played.pos;
    s.moves = played.moves;
  } else {
    restart(s);
  }
  return s;
}
