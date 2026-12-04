// SPDX-FileCopyrightText: 2026 Tim Teichmann
// SPDX-License-Identifier: AGPL-3.0-only
/**
 * Cider Press (crate pushing) rules, free of any rendering so they can be
 * tested.
 *
 * The cellar under the press is a grid of flagstones and walls. Crates of
 * apples stand about; the press has a bed for each, marked on the floor. The
 * cellar hand walks the floor and pushes crates, one at a time and never
 * pulls them. An order is done when every crate sits on a bed.
 *
 * Cellars are made backwards (see `makeCellar`): every crate starts on a bed
 * and is pulled away as far as the room allows, so each one can be solved.
 * Undo and starting over are free and unlimited, and a hint shows the next
 * push of a shortest way from where things stand (see `solve`).
 */
import { REWARD_SCALE, type Bundle, type ResourceId, parseBundle } from "../../core/resources";
import { nextRandom, pick, randInt, type RngState } from "../../engine/rng";
import { rampAt } from "../stage";

/** Up, right, down, left. */
export type Dir = 0 | 1 | 2 | 3;
export const DIRS: readonly Dir[] = [0, 1, 2, 3];
const DX = [0, 1, 0, -1] as const;
const DY = [-1, 0, 1, 0] as const;

export interface Puzzle {
  cols: number;
  rows: number;
  /** One character per square, row by row: "#" wall, "." floor. */
  map: string;
  /** Squares with a bed of the press, ascending. */
  goals: number[];
  /** Where the crates and the cellar hand stand at the start. */
  crates: number[];
  worker: number;
  /** Pushes of a shortest solution. */
  pushes: number;
  /** Difficulty step this cellar was made for (see TIERS). */
  tier: number;
  who: string;
  ask: string;
  reward: Bundle;
}

/** Where everything stands: the cellar hand and each crate (in a fixed order, so crates keep who they are). */
export interface Pose {
  worker: number;
  crates: number[];
}

/** A pose before a move, with the pushes made by then, for undo. */
export interface Step extends Pose {
  pushes: number;
}

export interface CiderState extends RngState, Pose {
  puzzle: Puzzle;
  /** Poses before each move, for undo; the newest last. */
  history: Step[];
  /** Pushes made on this cellar so far (undone ones taken back). */
  pushes: number;
  /** Orders finished so far. */
  solved: number;
  /** The building's stage (1..5), set by the scene; difficulty follows it (see STAGE_AT). */
  stage?: number;
}

export const FOLK = [
  "Old Pim", "Nell Baker", "The harbourmaster", "Widow Tansy", "The ferryman", "Bran the cooper", "Miss Wick",
  "The Dory twins", "Captain Hale", "Auntie Marrow", "Young Tam", "The net menders",
] as const;

export const ASKS = [
  "wants a cask for the harvest supper", "asks for sweet cider for the fair", "wants a jug for the wedding",
  "asks for apple juice for the children", "wants a barrel for the tavern", "asks for cider for the long voyage",
  "wants a flagon for the dance", "asks for the first pressing", "wants apples pressed for jelly",
  "asks for mulled cider for winter",
] as const;

/** Off-trade resources the press yields as a trickle (soft interdependence). */
export const TRICKLE: readonly ResourceId[] = ["timber", "iron", "cloth", "herbs", "tincture", "goods", "fish"];

/** Most undo steps kept. */
const HISTORY = 400;

// ---- the grid ----

export function step(p: Pick<Puzzle, "cols" | "rows">, i: number, d: Dir): number {
  const x = (i % p.cols) + DX[d];
  const y = Math.floor(i / p.cols) + DY[d];
  return x < 0 || y < 0 || x >= p.cols || y >= p.rows ? -1 : y * p.cols + x;
}

export function isFloor(p: Pick<Puzzle, "map">, i: number): boolean {
  return i >= 0 && p.map[i] === ".";
}

/** Squares the cellar hand can walk to from `from` without moving a crate, as a 0/1 array. */
export function reach(p: Pick<Puzzle, "cols" | "rows" | "map">, from: number, crates: readonly number[]): Uint8Array {
  const seen = new Uint8Array(p.cols * p.rows);
  const blocked = new Set(crates);
  const todo = [from];
  seen[from] = 1;
  while (todo.length) {
    const i = todo.pop()!;
    for (const d of DIRS) {
      const j = step(p, i, d);
      if (j < 0 || seen[j] || !isFloor(p, j) || blocked.has(j)) continue;
      seen[j] = 1;
      todo.push(j);
    }
  }
  return seen;
}

/** A shortest walk from `from` to `to` around the crates, as directions; null if there is none. */
export function path(p: Pick<Puzzle, "cols" | "rows" | "map">, from: number, to: number, crates: readonly number[]): Dir[] | null {
  if (from === to) return [];
  if (!isFloor(p, to) || crates.includes(to)) return null;
  const prev = new Int32Array(p.cols * p.rows).fill(-1);
  const how = new Int8Array(p.cols * p.rows);
  const blocked = new Set(crates);
  prev[from] = from;
  const queue = [from];
  for (let h = 0; h < queue.length; h++) {
    const i = queue[h]!;
    if (i === to) break;
    for (const d of DIRS) {
      const j = step(p, i, d);
      if (j < 0 || prev[j]! >= 0 || !isFloor(p, j) || blocked.has(j)) continue;
      prev[j] = i;
      how[j] = d;
      queue.push(j);
    }
  }
  if (prev[to]! < 0) return null;
  const out: Dir[] = [];
  for (let i = to; i !== from; i = prev[i]!) out.push(how[i] as Dir);
  return out.reverse();
}

export function isSolved(s: Pose & { puzzle: Pick<Puzzle, "goals"> }): boolean {
  return s.crates.every((c) => s.puzzle.goals.includes(c));
}

// ---- play ----

function pose(s: Pose): Pose {
  return { worker: s.worker, crates: [...s.crates] };
}

function remember(s: CiderState): void {
  s.history.push({ ...pose(s), pushes: s.pushes });
  if (s.history.length > HISTORY) s.history.splice(0, s.history.length - HISTORY);
}

export type MoveResult =
  | { kind: "walk" }
  | { kind: "push"; crate: number; from: number; to: number }
  | { kind: "blocked" };

/** One step in direction `d`, pushing a crate ahead if there is room behind it. */
export function move(s: CiderState, d: Dir): MoveResult {
  const p = s.puzzle;
  const to = step(p, s.worker, d);
  if (!isFloor(p, to)) return { kind: "blocked" };
  const k = s.crates.indexOf(to);
  if (k < 0) {
    remember(s);
    s.worker = to;
    return { kind: "walk" };
  }
  const beyond = step(p, to, d);
  if (!isFloor(p, beyond) || s.crates.includes(beyond)) return { kind: "blocked" };
  remember(s);
  s.crates[k] = beyond;
  s.worker = to;
  s.pushes++;
  return { kind: "push", crate: k, from: to, to: beyond };
}

/** Walk to square `to` the shortest way, as one move for undo. Returns the steps taken, or null if it can't be reached. */
export function walkTo(s: CiderState, to: number): Dir[] | null {
  const route = path(s.puzzle, s.worker, to, s.crates);
  if (!route || route.length === 0) return route;
  remember(s);
  s.worker = to;
  return route;
}

/** Take back the last move. Returns false if there is nothing to undo. */
export function undo(s: CiderState): boolean {
  const last = s.history.pop();
  if (!last) return false;
  s.worker = last.worker;
  s.crates = [...last.crates];
  s.pushes = last.pushes;
  return true;
}

/** Put everything back where it started. That can be undone too. */
export function restart(s: CiderState): boolean {
  const p = s.puzzle;
  if (s.worker === p.worker && s.crates.every((c, k) => c === p.crates[k])) return false;
  remember(s);
  s.worker = p.worker;
  s.crates = [...p.crates];
  s.pushes = 0;
  return true;
}

// ---- reasoning ----

/**
 * Squares a crate can never leave towards a bed: corners and the like. Found
 * by pulling a lone crate away from every bed; whatever it can't reach is
 * dead.
 */
export function liveSquares(p: Pick<Puzzle, "cols" | "rows" | "map" | "goals">): Uint8Array {
  const live = new Uint8Array(p.cols * p.rows);
  const todo = [...p.goals];
  for (const g of todo) live[g] = 1;
  while (todo.length) {
    const c = todo.pop()!;
    for (const d of DIRS) {
      // Pull: the hand stands at c + d and steps on to c + 2d, bringing the crate to c + d.
      const a = step(p, c, d);
      const b = a < 0 ? -1 : step(p, a, d);
      if (!isFloor(p, a) || !isFloor(p, b) || live[a]) continue;
      live[a] = 1;
      todo.push(a);
    }
  }
  return live;
}

/** The lowest square the hand can reach: one name for every place it can stand without pushing. */
function region(p: Pick<Puzzle, "cols" | "rows" | "map">, worker: number, crates: readonly number[]): { seen: Uint8Array; min: number } {
  const seen = reach(p, worker, crates);
  return { seen, min: seen.indexOf(1) };
}

const keyOf = (crates: readonly number[], min: number) => `${[...crates].sort((a, b) => a - b).join(",")}|${min}`;

/** One push of a solution: the crate (by its index in `crates`) and the way it goes. */
export interface Push {
  crate: number;
  dir: Dir;
}

/**
 * A shortest solution in pushes from a pose, or null if there is none (a
 * crate is stuck) or the search gave up after `limit` poses.
 */
export function solve(p: Puzzle, from: Pose, limit = 200_000): Push[] | null {
  if (isSolved({ ...from, puzzle: p })) return [];
  const live = liveSquares(p);
  if (from.crates.some((c) => !live[c])) return null;
  interface Node { worker: number; crates: number[]; prev: number; push: Push | null }
  const nodes: Node[] = [{ worker: from.worker, crates: [...from.crates], prev: -1, push: null }];
  const seen = new Set([keyOf(from.crates, region(p, from.worker, from.crates).min)]);
  for (let h = 0; h < nodes.length; h++) {
    if (nodes.length > limit) return null;
    const n = nodes[h]!;
    const { seen: can } = region(p, n.worker, n.crates);
    for (let k = 0; k < n.crates.length; k++) {
      const c = n.crates[k]!;
      for (const d of DIRS) {
        const stand = step(p, c, ((d + 2) % 4) as Dir);
        const to = step(p, c, d);
        if (stand < 0 || !can[stand] || !isFloor(p, to) || !live[to] || n.crates.includes(to)) continue;
        const crates = [...n.crates];
        crates[k] = to;
        const key = keyOf(crates, region(p, c, crates).min);
        if (seen.has(key)) continue;
        seen.add(key);
        const node: Node = { worker: c, crates, prev: h, push: { crate: k, dir: d } };
        nodes.push(node);
        if (crates.every((x) => p.goals.includes(x))) {
          const out: Push[] = [];
          for (let i = nodes.length - 1; i > 0; i = nodes[i]!.prev) out.push(nodes[i]!.push!);
          return out.reverse();
        }
      }
    }
  }
  return null;
}

/** What a hint tells: the next push of a shortest solution, or that the cellar is stuck and needs undoing. */
export type Hint =
  | { kind: "push"; crate: number; dir: Dir; stand: number }
  | { kind: "stuck" };

export function hint(s: CiderState): Hint | null {
  if (isSolved(s)) return null;
  const sol = solve(s.puzzle, s);
  if (!sol) return { kind: "stuck" };
  const first = sol[0]!;
  const c = s.crates[first.crate]!;
  return { kind: "push", crate: first.crate, dir: first.dir, stand: step(s.puzzle, c, ((first.dir + 2) % 4) as Dir) };
}

// ---- difficulty ----

export interface Tier {
  /** Floor inside the outer wall. */
  w: number;
  h: number;
  crates: number;
  /** Inner wall squares to scatter. */
  walls: number;
  /** Fewest pushes a cellar of this tier should need. */
  minPushes: number;
}

const T = (w: number, h: number, crates: number, walls: number, minPushes: number): Tier => ({ w, h, crates, walls, minPushes });

/** One step per order at first, then one every two, up to the last. */
export const TIERS: readonly Tier[] = [
  T(5, 5, 2, 4, 5),
  T(5, 6, 2, 6, 7),
  T(6, 6, 2, 8, 9),
  T(6, 6, 3, 8, 10),
  T(6, 7, 3, 10, 12),
  T(7, 7, 3, 12, 14),
  T(7, 7, 3, 14, 16),
  T(7, 8, 4, 16, 17),
  T(7, 8, 4, 18, 19),
  T(8, 8, 4, 20, 21),
];
export const MAX_TIER = TIERS.length - 1;

/** Where on the progress ramp (puzzles finished) each building stage plays: tiers 0, 2, 4, 6 and the last. */
export const STAGE_AT: readonly number[] = [0, 2, 5, 9, 14];

export function tierFor(s: CiderState): number {
  const n = rampAt(STAGE_AT, s.stage);
  const base = Math.min(MAX_TIER, n < 4 ? n : 4 + Math.floor((n - 4) / 2));
  if (base > 5 && nextRandom(s) < 0.15) return base - 1;
  return base;
}

/** Fruit paid for an order of a tier: 15 for the easiest, 40 for the hardest. */
export function fruitFor(tier: number): number {
  return Math.round(3 + (Math.max(0, Math.min(MAX_TIER, tier)) * 5) / MAX_TIER) * REWARD_SCALE;
}

// ---- generation ----

/** A walled room with inner walls scattered so that all of its floor stays joined up. */
export function makeRoom(rng: RngState, t: Tier): { cols: number; rows: number; map: string } {
  const cols = t.w + 2;
  const rows = t.h + 2;
  const cells: string[] = [];
  for (let y = 0; y < rows; y++) for (let x = 0; x < cols; x++) cells.push(x === 0 || y === 0 || x === cols - 1 || y === rows - 1 ? "#" : ".");
  const room = () => ({ cols, rows, map: cells.join("") });
  let placed = 0;
  for (let tries = 0; placed < t.walls && tries < t.walls * 20; tries++) {
    const x = randInt(rng, 1, t.w);
    const y = randInt(rng, 1, t.h);
    const i = y * cols + x;
    if (cells[i] !== ".") continue;
    cells[i] = "#";
    // Keep the floor in one piece, with no dead-end nooks of a single square.
    const r = room();
    const floor = cells.reduce<number[]>((a, c, j) => (c === "." ? (a.push(j), a) : a), []);
    const seen = reach(r, floor[0]!, []);
    const joined = floor.every((j) => seen[j]);
    const nook = floor.some((j) => DIRS.filter((d) => isFloor(r, step(r, j, d))).length <= 1);
    if (!joined || nook) {
      cells[i] = ".";
      continue;
    }
    placed++;
  }
  return room();
}

/**
 * Pull every crate away from its bed as far as it goes: a search over all the
 * poses reachable by pulling from the finished cellar. The pose that took the
 * most pulls is the start, its pull count the shortest solution in pushes.
 * Returns null if no pose needs at least `minPushes`.
 */
export function pullApart(
  room: { cols: number; rows: number; map: string }, goals: readonly number[], minPushes: number, limit = 60_000,
): { crates: number[]; worker: number; pushes: number } | null {
  const p = { ...room, goals: [...goals] };
  interface Node { crates: number[]; worker: number; depth: number }
  const nodes: Node[] = [];
  const seen = new Set<string>();
  // The hand may finish anywhere it can stand: one start per separate part of the floor.
  const covered = new Uint8Array(room.cols * room.rows);
  for (let i = 0; i < room.cols * room.rows; i++) {
    if (!isFloor(room, i) || goals.includes(i) || covered[i]) continue;
    const { seen: area, min } = region(room, i, goals);
    area.forEach((v, j) => v && (covered[j] = 1));
    seen.add(keyOf(goals, min));
    nodes.push({ crates: [...goals], worker: i, depth: 0 });
  }
  let best: Node | null = null;
  for (let h = 0; h < nodes.length && nodes.length < limit; h++) {
    const n = nodes[h]!;
    const { seen: can } = region(room, n.worker, n.crates);
    for (let k = 0; k < n.crates.length; k++) {
      const c = n.crates[k]!;
      for (const d of DIRS) {
        // The hand stands next to the crate on side d and steps back from it.
        const stand = step(room, c, d);
        const back = stand < 0 ? -1 : step(room, stand, d);
        if (stand < 0 || !can[stand] || !isFloor(room, back) || n.crates.includes(back)) continue;
        const crates = [...n.crates];
        crates[k] = stand;
        const key = keyOf(crates, region(room, back, crates).min);
        if (seen.has(key)) continue;
        seen.add(key);
        const node = { crates, worker: back, depth: n.depth + 1 };
        nodes.push(node);
        // Deepest wins; among equals, the first that leaves no crate on a bed.
        if (!best || node.depth > best.depth || (node.depth === best.depth && onBeds(best, p) > 0 && onBeds(node, p) === 0)) best = node;
      }
    }
  }
  if (!best || best.depth < minPushes) return null;
  return { crates: best.crates, worker: best.worker, pushes: best.depth };
}

function onBeds(n: { crates: number[] }, p: { goals: number[] }): number {
  return n.crates.filter((c) => p.goals.includes(c)).length;
}

/**
 * A cellar of tier `t`: a room, beds on its floor and the crates pulled away
 * from them. Tries fresh rooms until one is hard enough; after many tries it
 * settles for fewer pushes.
 */
export function makeCellar(rng: RngState, t: Tier): Pick<Puzzle, "cols" | "rows" | "map" | "goals" | "crates" | "worker" | "pushes"> {
  let want = t.minPushes;
  for (let attempt = 1; ; attempt++) {
    if (attempt % 25 === 0 && want > 1) want--;
    const room = makeRoom(rng, t);
    const floor: number[] = [];
    for (let i = 0; i < room.map.length; i++) if (room.map[i] === ".") floor.push(i);
    if (floor.length < t.crates + 4) continue;
    const goals: number[] = [];
    while (goals.length < t.crates) {
      const g = floor[randInt(rng, 0, floor.length - 1)]!;
      if (!goals.includes(g)) goals.push(g);
    }
    goals.sort((a, b) => a - b);
    const start = pullApart(room, goals, want);
    if (!start) continue;
    return { ...room, goals, ...start };
  }
}

export function makePuzzle(s: CiderState): void {
  const tier = tierFor(s);
  const t = TIERS[tier]!;
  const reward: Bundle = { fruit: fruitFor(tier) };
  if (nextRandom(s) < 0.35) reward[pick(s, TRICKLE)] = randInt(s, 1, tier >= 5 ? 2 : 1) * REWARD_SCALE;
  const last = s.puzzle?.who;
  const who = pick(s, FOLK.filter((f) => f !== last));
  const ask = pick(s, ASKS);
  const c = makeCellar(s, t);
  s.puzzle = { ...c, tier, who, ask, reward };
  s.worker = c.worker;
  s.crates = [...c.crates];
  s.history = [];
  s.pushes = 0;
}

export function newCider(seed: number, stage = 1): CiderState {
  const s = { rngState: seed, stage, solved: 0 } as unknown as CiderState;
  makePuzzle(s);
  return s;
}

/** Hand in a finished order: returns its reward and sets out the next cellar, or null if not done yet. */
export function finishPuzzle(s: CiderState): Bundle | null {
  if (!isSolved(s)) return null;
  const reward = s.puzzle.reward;
  s.solved++;
  makePuzzle(s);
  return reward;
}

// ---- Validation of saved data ----

const int = (x: unknown, lo: number, hi: number): x is number => typeof x === "number" && Number.isInteger(x) && x >= lo && x <= hi;

/** A pose that fits the cellar: the hand and every crate on floor, no two on one square. */
function validPose(p: Pick<Puzzle, "map" | "cols" | "rows">, n: number, worker: unknown, crates: unknown): crates is number[] {
  if (!int(worker, 0, p.map.length - 1) || !isFloor(p, worker)) return false;
  if (!Array.isArray(crates) || crates.length !== n) return false;
  if (!crates.every((c) => int(c, 0, p.map.length - 1) && isFloor(p, c) && c !== worker)) return false;
  return new Set(crates).size === n;
}

/**
 * Restore saved cider press state, or null if it is unusable. A broken
 * cellar is replaced by a fresh one, keeping the player's progress; a broken
 * pose goes back to the start, broken undo steps are dropped.
 */
export function parseCider(raw: unknown, stage = 1): CiderState | null {
  if (typeof raw !== "object" || raw === null) return null;
  const r = raw as Record<string, unknown>;
  if (typeof r.rngState !== "number") return null;
  const solved = typeof r.solved === "number" && Number.isFinite(r.solved) && r.solved >= 0 ? Math.floor(r.solved) : 0;
  const s = { rngState: r.rngState | 0, stage, solved } as unknown as CiderState;
  const p = (typeof r.puzzle === "object" && r.puzzle !== null ? r.puzzle : {}) as Record<string, unknown>;
  const { cols, rows, map, goals } = p;
  const shape = int(cols, 3, 16) && int(rows, 3, 16) && typeof map === "string" && map.length === cols * rows && /^[#.]+$/.test(map);
  const room = shape ? { cols: cols as number, rows: rows as number, map: map as string } : null;
  const goalsOk = room && Array.isArray(goals) && goals.length >= 1 && goals.length <= 8 &&
    goals.every((g) => int(g, 0, room.map.length - 1) && isFloor(room, g)) && new Set(goals).size === goals.length;
  if (!room || !goalsOk || !validPose(room, (goals as number[]).length, p.worker, p.crates)) {
    makePuzzle(s);
    return s;
  }
  const n = (goals as number[]).length;
  const tier = int(p.tier, 0, MAX_TIER) ? p.tier : 0;
  s.puzzle = {
    ...room, goals: [...(goals as number[])].sort((a, b) => a - b), crates: [...(p.crates as number[])], worker: p.worker as number,
    pushes: int(p.pushes, 0, 10_000) ? p.pushes : 0, tier,
    who: typeof p.who === "string" && p.who.length <= 24 ? p.who : pick(s, FOLK),
    ask: typeof p.ask === "string" && p.ask.length <= 48 ? p.ask : pick(s, ASKS),
    reward: parseBundle(p.reward),
  };
  if (!s.puzzle.reward.fruit) s.puzzle.reward.fruit = fruitFor(tier);
  if (validPose(room, n, r.worker, r.crates)) {
    s.worker = r.worker as number;
    s.crates = [...r.crates];
  } else {
    s.worker = s.puzzle.worker;
    s.crates = [...s.puzzle.crates];
  }
  s.history = Array.isArray(r.history)
    ? (r.history as unknown[]).slice(-HISTORY).filter((h): h is Step => {
      const o = (typeof h === "object" && h !== null ? h : {}) as Record<string, unknown>;
      return validPose(room, n, o.worker, o.crates) && int(o.pushes, 0, 100_000);
    }).map((h) => ({ ...pose(h), pushes: h.pushes }))
    : [];
  s.pushes = int(r.pushes, 0, 100_000) ? r.pushes : 0;
  return s;
}
