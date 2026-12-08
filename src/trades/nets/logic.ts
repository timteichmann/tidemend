// SPDX-FileCopyrightText: 2026 Tim Teichmann
// SPDX-License-Identifier: AGPL-3.0-only
/**
 * Net Mender (connect the pairs) rules, free of any rendering so they can be
 * tested.
 *
 * A torn net is a square grid of cells. Pairs of matching floats sit on some
 * cells. The player draws a line of twine from a float to its twin through
 * orthogonally neighbouring cells; lines may not cross or share a cell. The
 * net is mended when every pair is joined and every cell is part of a line.
 * Drawing over another line cuts that line back to where it was crossed.
 * There are no timers or move limits; undo, restart and hints are free.
 *
 * Nets are generated from the RNG kept inside the state by covering the grid
 * with random non-crossing lines, so every net has a full solution by
 * construction (it is kept in the state for hints). The generator prefers
 * nets the solver proves to have exactly one solution.
 *
 * From the second stage on, a net now and then hides a catch for the catch
 * log, shown when it is mended (see catches.ts).
 */
import { msg } from "../../engine/i18n";
import { REWARD_SCALE, type Bundle, type ResourceId, parseBundle } from "../../core/resources";
import { nextRandom, pick, randInt, type RngState } from "../../engine/rng";
import { clampStage } from "../../core/stages";
import { rampAt } from "../stage";
import { countOf } from "../saved";
import { getCatch, maybeCatch } from "./catches";
import { payOf, scalePay } from "../pay";

export const MIN_SIZE = 5;
export const MAX_SIZE = 9;
const MIN_PAIRS = 3;
export const MAX_PAIRS = 10;
/** Undo steps kept in the save. */
export const HISTORY = 40;

/** Fisherfolk of Pellbury Cove who bring their nets by. */
const FISHERS = [msg("Old Tam"), msg("Morwenna"), msg("Jory"), msg("Elowen"), msg("Kit"), msg("Bryok"), msg("Senara"), msg("Davy"), msg("Loveday"), msg("Pasco")] as const;

const JOBS = [
  msg("the herring net"), msg("a crab-pot net"), msg("the old trawl"), msg("a shrimping net"), msg("the seine net"), msg("a lobster net"),
  msg("the drift net"), msg("a landing net"), msg("the mackerel net"), msg("a sprat net"), msg("the pilchard net"), msg("a keep net"),
] as const;

/** Off-trade resources the boardwalk yields as a trickle (soft interdependence). */
export const TRICKLE: readonly ResourceId[] = ["timber", "iron", "cloth", "fruit", "herbs", "tincture", "goods"];

/** A cell is `y * size + x`. A path lists cells from one of its floats onwards. */
export type Path = number[];

export interface Net {
  size: number;
  /** The two floats of every pair. */
  ends: [number, number][];
  /** One full solution, a path per pair from ends[i][0] to ends[i][1]. */
  solution: Path[];
  fisher: string;
  job: string;
  reward: Bundle;
  /** A catch the net hides, shown when it is mended (see catches.ts). */
  catch?: string;
}

export interface NetsState extends RngState {
  net: Net;
  /** The player's twine, one path per pair ([] when not drawn). */
  paths: Path[];
  /** Earlier `paths`, newest last, for undo. */
  history: Path[][];
  /** Nets finished so far. */
  mended: number;
  /** The building's stage (1..5), set by the scene; difficulty follows it (see STAGE_AT). */
  stage?: number;
}

/** A line being drawn: which pair, and its cells so far. */
export interface Stroke {
  pair: number;
  path: Path;
}

// ---- grid helpers ----

export function neighbours(size: number, c: number): number[] {
  const x = c % size;
  const out: number[] = [];
  if (c >= size) out.push(c - size);
  if (x > 0) out.push(c - 1);
  if (x < size - 1) out.push(c + 1);
  if (c < size * size - size) out.push(c + size);
  return out;
}

export function adjacent(size: number, a: number, b: number): boolean {
  const d = Math.abs(a - b);
  return (d === size) || (d === 1 && Math.floor(a / size) === Math.floor(b / size));
}

/** The pair whose float sits on `cell`, or -1. */
function pairAt(net: Net, cell: number): number {
  return net.ends.findIndex(([a, b]) => a === cell || b === cell);
}

/** The pair's line runs from one float to the other. */
export function isJoined(net: Net, paths: readonly Path[], pair: number): boolean {
  const p = paths[pair];
  const e = net.ends[pair];
  if (!p || !e || p.length < 2) return false;
  const first = p[0]!;
  const last = p[p.length - 1]!;
  return (first === e[0] && last === e[1]) || (first === e[1] && last === e[0]);
}

/** Cells covered by twine. */
export function covered(paths: readonly Path[]): number {
  return paths.reduce((n, p) => n + p.length, 0);
}

export function isSolved(net: Net, paths: readonly Path[]): boolean {
  return net.ends.every((_, i) => isJoined(net, paths, i)) && covered(paths) === net.size * net.size;
}

// ---- drawing twine ----

const norm = (p: Path): Path => (p.length < 2 ? [] : p);

/**
 * Start a line at `cell`. A float starts its pair afresh; a cell on a line
 * picks that line up there (cutting off what came after). Null on free cells.
 */
export function beginStroke(net: Net, paths: readonly Path[], cell: number): Stroke | null {
  const p = pairAt(net, cell);
  if (p >= 0) return { pair: p, path: [cell] };
  for (let q = 0; q < paths.length; q++) {
    const k = paths[q]!.indexOf(cell);
    if (k >= 0) return { pair: q, path: paths[q]!.slice(0, k + 1) };
  }
  return null;
}

/**
 * Drag the line's head onto the neighbouring `cell`. Going back over the
 * line shortens it; other floats block it, and a line that has reached its
 * twin stops there. Crossing another line is allowed: `applyStroke` cuts it.
 * Returns whether the head moved.
 */
export function extendStroke(net: Net, stroke: Stroke, cell: number): boolean {
  const path = stroke.path;
  const head = path[path.length - 1]!;
  if (!adjacent(net.size, head, cell)) return false;
  const k = path.indexOf(cell);
  if (k >= 0) {
    path.length = k + 1;
    return true;
  }
  const [a, b] = net.ends[stroke.pair]!;
  const twin = path[0] === a ? b : a;
  if (head === twin) return false;
  const q = pairAt(net, cell);
  if (q >= 0 && cell !== twin) return false;
  path.push(cell);
  return true;
}

/** The lines as they would be with `stroke` laid down: lines it crosses are cut back to the crossing. */
export function applyStroke(paths: readonly Path[], stroke: Stroke): Path[] {
  const mine = new Set(stroke.path);
  return paths.map((p, i) => {
    if (i === stroke.pair) return norm([...stroke.path]);
    const k = p.findIndex((c) => mine.has(c));
    return k < 0 ? [...p] : norm(p.slice(0, k));
  });
}

const samePaths = (a: readonly Path[], b: readonly Path[]) => a.length === b.length && a.every((p, i) => p.length === b[i]!.length && p.every((c, k) => c === b[i]![k]));

function remember(s: NetsState): void {
  s.history.push(s.paths.map((p) => [...p]));
  if (s.history.length > HISTORY) s.history.splice(0, s.history.length - HISTORY);
}

/** Lay the stroke down for good. Returns false if nothing changed. */
export function commitStroke(s: NetsState, stroke: Stroke): boolean {
  const next = applyStroke(s.paths, stroke);
  if (samePaths(next, s.paths)) return false;
  remember(s);
  s.paths = next;
  return true;
}

/** Take back the last change. Returns false if there is nothing to undo. */
export function undo(s: NetsState): boolean {
  const prev = s.history.pop();
  if (!prev) return false;
  s.paths = prev;
  return true;
}

/** Clear all twine. Undoable. Returns false if the net was already bare. */
export function restart(s: NetsState): boolean {
  if (s.paths.every((p) => p.length === 0)) return false;
  remember(s);
  s.paths = s.net.ends.map(() => []);
  return true;
}

const matches = (p: Path, sol: Path) => p.length === sol.length && (p.every((c, k) => c === sol[k]) || p.every((c, k) => c === sol[sol.length - 1 - k]));

/** The pair a hint would lay down: the longest one not yet drawn as in the solution, or -1. */
export function hintPair(s: NetsState): number {
  let best = -1;
  s.net.solution.forEach((sol, i) => {
    if (matches(s.paths[i] ?? [], sol)) return;
    if (best < 0 || sol.length > s.net.solution[best]!.length) best = i;
  });
  return best;
}

/** Lay one line of the solution down (cutting whatever is in its way). Returns the pair, or -1. */
export function useHint(s: NetsState): number {
  const p = hintPair(s);
  if (p < 0) return -1;
  commitStroke(s, { pair: p, path: [...s.net.solution[p]!] });
  return p;
}

// ---- solver ----

export interface SolveResult {
  /** Solutions found, up to the limit. */
  count: number;
  /** The first solution found. */
  first: Path[] | null;
  /** The search ran out of budget before it could finish counting. */
  gaveUp: boolean;
}

/**
 * Count solutions (up to `limit`) by growing one line at a time from its
 * first float, always the line with the fewest ways on. Lines may not touch
 * themselves sideways: a line that brushes past its own earlier cells could
 * always take a shortcut, so good nets never need it, and it prunes hard.
 * Dead cells and walled-off pairs are cut early.
 */
export function solveNet(size: number, ends: readonly (readonly [number, number])[], limit = 1, budget = 200_000): SolveResult {
  const N = size * size;
  const P = ends.length;
  const col = new Int8Array(N).fill(-1);
  const head = new Int16Array(P);
  const target = new Int16Array(P);
  const done = new Uint8Array(P);
  const lines: number[][] = [];
  const nb: number[][] = [];
  for (let c = 0; c < N; c++) nb.push(neighbours(size, c));
  ends.forEach(([a, b], i) => {
    col[a] = i;
    col[b] = i;
    head[i] = a;
    target[i] = b;
    lines.push([a]);
  });
  let empty = N - 2 * P;
  let count = 0;
  let first: Path[] | null = null;
  let nodes = 0;
  let gaveUp = false;
  const region = new Int16Array(N);
  const stack = new Int16Array(N);
  const stamp = new Int32Array(N + 1);
  let stampNo = 0;
  const served = new Uint8Array(N + 1);

  const options = (p: number, out: number[]): void => {
    out.length = 0;
    const h = head[p]!;
    const t = target[p]!;
    for (const c of nb[h]!) if (c === t) {
      out.push(t);
      return;
    }
    for (const c of nb[h]!) {
      if (col[c] !== -1) continue;
      let ok = true;
      for (const x of nb[c]!) if (x !== h && x !== t && col[x] === p) ok = false;
      if (ok) out.push(c);
    }
  };

  /** Necessary conditions for the rest of the net to still be fillable. */
  const feasible = (): boolean => {
    // Every free cell must be passable: two ways in and out.
    for (let c = 0; c < N; c++) {
      if (col[c] !== -1) continue;
      let open = 0;
      for (const x of nb[c]!) {
        const q = col[x]!;
        if (q === -1 || (!done[q] && (head[q] === x || target[q] === x))) open++;
      }
      if (open < 2) return false;
    }
    // Label the free regions.
    region.fill(-1);
    let regions = 0;
    for (let c = 0; c < N; c++) {
      if (col[c] !== -1 || region[c] !== -1) continue;
      let sp = 0;
      stack[sp++] = c;
      region[c] = regions;
      while (sp > 0) {
        const v = stack[--sp]!;
        for (const x of nb[v]!) if (col[x] === -1 && region[x] === -1) {
          region[x] = regions;
          stack[sp++] = x;
        }
      }
      regions++;
    }
    served.fill(0, 0, regions);
    // Every open pair must still reach its twin, and every region must be someone's way through.
    for (let p = 0; p < P; p++) {
      if (done[p]) continue;
      const h = head[p]!;
      const t = target[p]!;
      let near = false;
      stampNo++;
      for (const x of nb[h]!) {
        if (x === t) near = true;
        if (col[x] === -1) stamp[region[x]!] = stampNo;
      }
      let reach = near;
      for (const x of nb[t]!) if (col[x] === -1 && stamp[region[x]!] === stampNo) {
        reach = true;
        served[region[x]!] = 1;
      }
      if (!reach) return false;
    }
    for (let r = 0; r < regions; r++) if (!served[r]) return false;
    return true;
  };

  const opt: number[][] = Array.from({ length: N + 1 }, () => []);
  const dfs = (depth: number): boolean => {
    if (++nodes > budget) {
      gaveUp = true;
      return true;
    }
    // Pick the open line with the fewest ways on.
    let best = -1;
    let bestN = 99;
    const tmp = opt[depth]!;
    for (let p = 0; p < P; p++) {
      if (done[p]) continue;
      options(p, tmp);
      if (tmp.length < bestN) {
        bestN = tmp.length;
        best = p;
        if (bestN <= 1) break;
      }
    }
    if (best < 0) {
      if (empty !== 0) return false;
      count++;
      if (!first) first = lines.map((l) => [...l]);
      return count >= limit;
    }
    if (bestN === 0) return false;
    options(best, tmp);
    const choices = [...tmp];
    const h = head[best]!;
    for (const c of choices) {
      const finishing = c === target[best];
      if (!finishing) {
        col[c] = best;
        empty--;
      } else done[best] = 1;
      head[best] = c;
      lines[best]!.push(c);
      const stop = feasible() && dfs(depth + 1);
      lines[best]!.pop();
      head[best] = h;
      if (!finishing) {
        col[c] = -1;
        empty++;
      } else done[best] = 0;
      if (stop) return true;
    }
    return false;
  };
  if (feasible()) dfs(0);
  return { count, first, gaveUp };
}

// ---- generation ----

/** True if two non-consecutive cells of the path are neighbours. */
export function touchesItself(size: number, p: Path): boolean {
  const at = new Map(p.map((c, k) => [c, k]));
  for (let k = 0; k < p.length; k++) {
    for (const x of neighbours(size, p[k]!)) {
      const j = at.get(x);
      if (j !== undefined && Math.abs(j - k) > 1) return true;
    }
  }
  return false;
}

/**
 * Cover the grid with `pairs` lines of at least three cells that never touch
 * themselves. It starts from single cells and joins neighbouring line ends at
 * random, short lines first. When no join fits, a needy line (a short one,
 * or any while there are too many) is rewired: a neighbouring line is split
 * next to it and one half joins it. Too few lines are fixed by splitting a
 * long one. Null if this random walk takes too long (the caller retries).
 */
export function coverGrid(rng: RngState, size: number, pairs: number): Path[] | null {
  const N = size * size;
  const id = new Int16Array(N);
  const lines = new Map<number, Path>();
  for (let c = 0; c < N; c++) {
    id[c] = c;
    lines.set(c, [c]);
  }
  let nextId = N;
  const maxLen = Math.ceil((N / pairs) * 2);
  const nb: number[][] = [];
  for (let c = 0; c < N; c++) nb.push(neighbours(size, c));
  const isEnd = (p: Path, c: number) => p[0] === c || p[p.length - 1] === c;
  const tips = (p: Path) => (p.length === 1 ? [p[0]!] : [p[0]!, p[p.length - 1]!]);
  /** Cells of `a` touch line `bid` nowhere but at a-end `e` and b-end `v`. */
  const canJoin = (a: Path, e: number, v: number, bid: number): boolean => {
    for (const c of a) for (const x of nb[c]!) if (id[x] === bid && !(c === e && x === v)) return false;
    return true;
  };
  const join = (aid: number, bid: number, e: number, v: number) => {
    const a = lines.get(aid)!;
    const b = lines.get(bid)!;
    if (a[a.length - 1] !== e) a.reverse();
    if (b[0] !== v) b.reverse();
    lines.delete(bid);
    lines.set(aid, a.concat(b));
    for (const c of b) id[c] = aid;
  };
  /** Split line `lid` after index `k`; returns the id of the second half. */
  const split = (lid: number, k: number): number => {
    const l = lines.get(lid)!;
    const tail = l.splice(k + 1);
    const tid = nextId++;
    lines.set(tid, tail);
    for (const c of tail) id[c] = tid;
    return tid;
  };
  const pickRandom = <T>(arr: readonly T[]): T => arr[Math.floor(nextRandom(rng) * arr.length)]!;

  for (let step = 0; step < N * 40; step++) {
    const shorts = [...lines.keys()].filter((k) => lines.get(k)!.length < 3);
    if (lines.size === pairs && shorts.length === 0) return [...lines.values()];
    if (lines.size > pairs || shorts.length > 0) {
      const cand: [number, number, number, number, number][] = [];
      let total = 0;
      for (const [aid, a] of lines) {
        for (const e of tips(a)) {
          for (const v of nb[e]!) {
            const bid = id[v]!;
            if (bid <= aid) continue;
            const b = lines.get(bid)!;
            if (lines.size <= pairs && a.length >= 3 && b.length >= 3) continue;
            if (!isEnd(b, v) || a.length + b.length > maxLen || !canJoin(a, e, v, bid)) continue;
            // Short lines join first, so no single cell is left behind.
            const w = 1 / (Math.min(a.length, b.length) ** 2 * (a.length + b.length));
            cand.push([aid, bid, e, v, w]);
            total += w;
          }
        }
      }
      if (cand.length > 0) {
        let r = nextRandom(rng) * total;
        let chosen = cand[cand.length - 1]!;
        for (const c of cand) {
          r -= c[4];
          if (r <= 0) {
            chosen = c;
            break;
          }
        }
        join(chosen[0], chosen[1], chosen[2], chosen[3]);
        continue;
      }
    }
    if (lines.size < pairs) {
      const long = [...lines.keys()].filter((k) => lines.get(k)!.length >= 6);
      if (long.length === 0) return null;
      const lid = pickRandom(long);
      split(lid, randInt(rng, 2, lines.get(lid)!.length - 4));
      continue;
    }
    // Stuck: rewire a needy line through a neighbour.
    const sid = shorts.length > 0 ? pickRandom(shorts) : pickRandom([...lines.keys()]);
    const s = lines.get(sid)!;
    const e = pickRandom(tips(s));
    const others = nb[e]!.filter((x) => id[x] !== sid);
    if (others.length === 0) continue;
    const x = pickRandom(others);
    const lid = id[x]!;
    const l = lines.get(lid)!;
    const k = l.indexOf(x);
    // Either keep the part ending at x (split after it) or the part starting at x (split before it).
    if (nextRandom(rng) < 0.5) {
      if (k < l.length - 1) split(lid, k);
      if (canJoin(s, e, x, lid)) join(sid, lid, e, x);
    } else {
      const tid = k > 0 ? split(lid, k - 1) : lid;
      if (canJoin(s, e, x, tid)) join(sid, tid, e, x);
    }
  }
  return null;
}

/** Bends along a path: straight lines are the easy ones. */
export function bends(p: Path): number {
  let n = 0;
  for (let k = 2; k < p.length; k++) if (p[k]! - p[k - 1]! !== p[k - 1]! - p[k - 2]!) n++;
  return n;
}

/**
 * A net of the given size: the lines of a full solution. Tries several
 * covers and keeps the first one the solver proves unique; failing that,
 * the cover with the most bends (still solvable, it is its own solution).
 */
export function generateNet(rng: RngState, size: number, pairs: number, tries = 14): Path[] {
  let fallback: Path[] | null = null;
  let fallbackBends = -1;
  for (let t = 0; t < tries || !fallback; t++) {
    const cover = coverGrid(rng, size, pairs);
    if (!cover) continue;
    // Shuffle so the first, most distinct colours land anywhere.
    for (let i = cover.length - 1; i > 0; i--) {
      const j = Math.floor(nextRandom(rng) * (i + 1));
      [cover[i], cover[j]] = [cover[j]!, cover[i]!];
    }
    const b = cover.reduce((n, p) => n + bends(p), 0);
    // Nets that are mostly straight runs are too easy to bother checking.
    if (b < pairs && t < tries - 1) continue;
    const ends = cover.map((p) => [p[0]!, p[p.length - 1]!] as [number, number]);
    const r = solveNet(size, ends, 2, 6000);
    if (!r.gaveUp && r.count === 1) return cover;
    if (b > fallbackBends) {
      fallback = cover;
      fallbackBends = b;
    }
  }
  return fallback;
}

/** Where on the old progress ramp (nets mended) each building stage plays: 5x5, 6x6, 7x7, 8x8 and 9x9. */
export const STAGE_AT: readonly number[] = [0, 3, 6, 9, 12];

/**
 * Size and pair count for the next net: one size up per stage, up to 9x9. The
 * very first net at the first stage is 5x5 with 4 pairs, to learn on; a fresh
 * net at a later stage (the tide puzzle's, say) is that stage's size.
 */
function planFor(s: NetsState): { size: number; pairs: number } {
  if (s.mended === 0 && clampStage(s.stage) === 1) return { size: 5, pairs: 4 };
  let size = Math.min(MAX_SIZE, MIN_SIZE + Math.floor(rampAt(STAGE_AT, s.stage) / 3));
  // Now and then a smaller net for a breather.
  if (size >= 8 && nextRandom(s) < 0.15) size--;
  const pairs = size === MAX_SIZE ? randInt(s, 8, 10) : randInt(s, size - 1, size);
  return { size, pairs };
}

/** Fish paid for a net: 15 for 5x5, 40 for 9x9. */
export function fishFor(size: number): number {
  return Math.round(3 + ((size - MIN_SIZE) * 5) / (MAX_SIZE - MIN_SIZE)) * REWARD_SCALE;
}

export function makeNet(s: NetsState): void {
  const { size, pairs } = planFor(s);
  const reward: Bundle = { fish: fishFor(size) };
  if (nextRandom(s) < 0.35) reward[pick(s, TRICKLE)] = randInt(s, 1, size >= 7 ? 2 : 1) * REWARD_SCALE;
  scalePay("nets", reward);
  const last = s.net?.fisher;
  const fisher = pick(s, FISHERS.filter((f) => f !== last));
  const job = pick(s, JOBS);
  const solution = generateNet(s, size, pairs);
  const ends = solution.map((p) => [p[0]!, p[p.length - 1]!] as [number, number]);
  s.net = { size, ends, solution, fisher, job, reward };
  const caught = maybeCatch(s, s.stage);
  if (caught) s.net.catch = caught.id;
  s.paths = ends.map(() => []);
  s.history = [];
}

export function newNets(seed: number, stage = 1): NetsState {
  const s = { rngState: seed, stage, mended: 0, paths: [], history: [] } as unknown as NetsState;
  makeNet(s);
  return s;
}

/** Hand in a mended net: returns its reward and lays out the next one, or null if not mended yet. */
export function finishNet(s: NetsState): Bundle | null {
  if (!isSolved(s.net, s.paths)) return null;
  const reward = s.net.reward;
  s.mended++;
  makeNet(s);
  return reward;
}

// ---- Validation of saved data ----

const isCell = (v: unknown, N: number): v is number => typeof v === "number" && Number.isInteger(v) && v >= 0 && v < N;

/** A list of lines that starts at one of its pair's floats, steps to neighbours, and shares no cell with another line. */
function parsePaths(v: unknown, net: Net): Path[] | null {
  const N = net.size * net.size;
  if (!Array.isArray(v) || v.length !== net.ends.length) return null;
  const used = new Uint8Array(N);
  const out: Path[] = [];
  for (let i = 0; i < v.length; i++) {
    const p = v[i] as unknown;
    if (!Array.isArray(p) || p.length > N || p.length === 1) return null;
    if (!p.every((c) => isCell(c, N))) return null;
    const path = p as number[];
    if (path.length > 0) {
      const [a, b] = net.ends[i]!;
      if (path[0] !== a && path[0] !== b) return null;
      const twin = path[0] === a ? b : a;
      for (let k = 0; k < path.length; k++) {
        const c = path[k]!;
        if (used[c] || (k > 0 && !adjacent(net.size, path[k - 1]!, c))) return null;
        const q = pairAt(net, c);
        if (q >= 0 && q !== i) return null;
        if (k > 0 && c === twin && k !== path.length - 1) return null;
        used[c] = 1;
      }
    }
    out.push([...path]);
  }
  return out;
}

function parseNet(v: unknown): Net | null {
  if (typeof v !== "object" || v === null) return null;
  const r = v as Record<string, unknown>;
  const size = r.size;
  if (typeof size !== "number" || !Number.isInteger(size) || size < MIN_SIZE || size > MAX_SIZE) return null;
  const N = size * size;
  if (!Array.isArray(r.ends) || r.ends.length < MIN_PAIRS || r.ends.length > MAX_PAIRS) return null;
  const seen = new Set<number>();
  const ends: [number, number][] = [];
  for (const e of r.ends as unknown[]) {
    if (!Array.isArray(e) || e.length !== 2 || !isCell(e[0], N) || !isCell(e[1], N)) return null;
    if (seen.has(e[0]) || seen.has(e[1]) || e[0] === e[1]) return null;
    seen.add(e[0]);
    seen.add(e[1]);
    ends.push([e[0], e[1]]);
  }
  const net: Net = { size, ends, solution: [], fisher: "", job: "", reward: {} };
  const sol = parsePaths(r.solution, net);
  // The solution must be a real one, or hints and the promise of solvability break.
  if (!sol || !sol.every((p, i) => p[0] === ends[i]![0]) || !isSolved(net, sol)) return null;
  net.solution = sol;
  net.fisher = typeof r.fisher === "string" && r.fisher.length > 0 && r.fisher.length <= 12 ? r.fisher : FISHERS[0];
  net.job = typeof r.job === "string" && r.job.length > 0 && r.job.length <= 24 ? r.job : JOBS[0];
  net.reward = parseBundle(r.reward);
  if (!net.reward.fish) net.reward.fish = payOf("nets", fishFor(size));
  if (typeof r.catch === "string" && getCatch(r.catch)) net.catch = r.catch;
  return net;
}

/**
 * Restore saved state, or null if it is unusable. A broken net is replaced
 * by a fresh one and broken twine is cleared, keeping the player's progress
 * in `mended`. Undo steps that don't fit the net are dropped.
 */
export function parseNets(raw: unknown, stage = 1): NetsState | null {
  if (typeof raw !== "object" || raw === null) return null;
  const r = raw as Record<string, unknown>;
  if (typeof r.rngState !== "number" || !Number.isFinite(r.rngState)) return null;
  const mended = countOf(r, "mended");
  const s = { rngState: r.rngState | 0, stage, mended, paths: [], history: [] } as unknown as NetsState;
  const net = parseNet(r.net);
  if (!net) {
    makeNet(s);
    return s;
  }
  s.net = net;
  s.paths = parsePaths(r.paths, net) ?? net.ends.map(() => []);
  const hist = Array.isArray(r.history) ? (r.history as unknown[]).slice(-HISTORY) : [];
  s.history = hist.map((h) => parsePaths(h, net)).filter((h): h is Path[] => h !== null);
  return s;
}
