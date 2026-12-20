// SPDX-FileCopyrightText: 2026 Tim Teichmann
// SPDX-License-Identifier: AGPL-3.0-only
/**
 * Lamp Room (light-beam routing) rules, free of any rendering so they can be
 * tested.
 *
 * The bay is a grid seen from above. The lamp on one edge shines a beam in a
 * straight line. Mirrors turn it by 90 degrees: "/" or "\". Splitters are
 * half-silvered panes that let the beam through *and* turn a copy of it, so
 * one beam becomes two. Rocks stop a beam, the bay's edge swallows it, and
 * boats let it pass and light their lantern as it goes by. Tapping a mirror
 * or splitter on a raft turns it to the other diagonal; ones set in stone
 * are fixed. A night's puzzle is solved when every boat is lit at once.
 *
 * There are no timers or move limits; undo and restart are free. Puzzles are
 * generated from the RNG kept inside the state by laying a beam path first
 * and are always checked with the solver, so every puzzle can be solved.
 *
 * From the second stage on, some nights have a bell buoy bobbing in the bay.
 * Light it along with every boat for a bonus; the night is solved without it
 * too. Those bays allow one route more than usual: at least one of their
 * routes passes the buoy, and at least one doesn't, so it is a choice.
 *
 * The final building stage has a tier of its own past the ramp (see TIERS):
 * a bigger bay, more boats and turns, and every mirror on a raft.
 */
import { msg } from "../../engine/i18n";
import { REWARD_SCALE, type Bundle, type ResourceId, parseBundle } from "../../core/resources";
import { STAGES, clampStage } from "../../core/stages";
import { nextRandom, pick, randInt, type RngState } from "../../engine/rng";
import { orderTier, tierPay, orderReward, pickOther } from "../orders";
import { countOf, isInt, savedState } from "../saved";
import { payOf, scalePay } from "../pay";

/** 0 up, 1 right, 2 down, 3 left. */
export type Dir = 0 | 1 | 2 | 3;
export const DX = [0, 1, 0, -1] as const;
export const DY = [-1, 0, 1, 0] as const;

/**
 * Where a beam travelling in `dir` goes after a mirror of orientation `o`:
 * 0 is "/" (right turns up), 1 is "\" (right turns down).
 */
const REFLECT: readonly (readonly Dir[])[] = [
  [1, 0, 3, 2],
  [3, 2, 1, 0],
];

/**
 * Cell kinds, one character each so a board is a short string in saves:
 * water, rock, the lamp, a boat (target), a fixed / turnable mirror and a
 * fixed / turnable splitter.
 */
export const WATER = ".";
export const ROCK = "#";
export const LAMP = "L";
export const BOAT = "o";
/** The bell buoy: lit like a boat, but optional. */
export const BUOY = "b";
const FIXED_MIRROR = "M";
const MIRROR = "m";
const FIXED_SPLITTER = "S";
const SPLITTER = "s";
const KINDS = new Set([WATER, ROCK, LAMP, BOAT, BUOY, FIXED_MIRROR, MIRROR, FIXED_SPLITTER, SPLITTER]);

export const isTurnable = (k: string | undefined): boolean => k === MIRROR || k === SPLITTER;
export const isMirrorLike = (k: string | undefined): boolean => k === MIRROR || k === FIXED_MIRROR || k === SPLITTER || k === FIXED_SPLITTER;
export const isSplitter = (k: string | undefined): boolean => k === SPLITTER || k === FIXED_SPLITTER;

/** Boats that come home past the point at dusk. */
const VESSELS = [
  msg("the Kestrel"), msg("the Marigold"), msg("the Puffin"), msg("the Salty Nell"), msg("the Bramble"), msg("the Grey Gull"), msg("the Tern"),
  msg("the Little Wren"), msg("the Periwinkle"), msg("the Dory Mae"), msg("the Cormorant"), msg("the Juniper"),
] as const;

export const ASKS = [
  msg("is coming home at dusk"), msg("is out in the fog"), msg("needs a light past the rocks"), msg("is bringing the catch in"),
  msg("is late back from the reef"), msg("lost sight of the cove"), msg("is rowing in with lobster pots"), msg("is looking for the harbour mouth"),
] as const;

/** Off-trade resources the lamp room yields as a trickle (soft interdependence). */
export const TRICKLE: readonly ResourceId[] = ["timber", "cloth", "fruit", "herbs", "tincture", "goods", "fish"];

export interface Puzzle {
  rows: number;
  cols: number;
  /** Row-major cell kinds, one character per cell (see the kinds above). */
  cells: string;
  /** The way the lamp shines. */
  lampDir: Dir;
  /** Orientation per cell as set out (0 "/", 1 "\"); only mirrors and splitters use it. */
  start: number[];
  /** Difficulty step this puzzle was made for (see TIERS). */
  tier: number;
  vessel: string;
  ask: string;
  reward: Bundle;
}

export interface LighthouseState extends RngState {
  puzzle: Puzzle;
  /** Current orientation per cell. */
  orient: number[];
  /** Cells turned in this puzzle, for undo. */
  moves: number[];
  /** Puzzles solved so far. */
  solved: number;
  /** The building's stage (1..5), set by the scene; difficulty follows it (see STAGE_AT). */
  stage?: number;
}

// ---- difficulty ----

export interface Tier {
  rows: number;
  cols: number;
  /** Mirrors and splitters on the intended beam path. */
  turns: number;
  boats: number;
  splitters: number;
  /** Whether splitters are fixed (the first time they appear, they are). */
  fixedSplitters: boolean;
  /** Extra turnable mirrors off the path, where wrong turns lead. */
  decoys: number;
  rocks: number;
  /** Share of path mirrors set in stone: anchors that make big boards readable. */
  fixed: number;
  /** At least this many mirrors must be turned to solve it from the start. */
  minFlips: number;
  /** At most this many different beam routes may solve it. */
  maxSolutions: number;
}

const T = (rows: number, cols: number, turns: number, boats: number, splitters: number, decoys: number, rocks: number, fixed: number, minFlips: number, maxSolutions: number, fixedSplitters = false): Tier =>
  ({ rows, cols, turns, boats, splitters, fixedSplitters, decoys, rocks, fixed, minFlips, maxSolutions });

/**
 * One step per solved puzzle at first, then one every two, up to the one
 * before last. The last is the final building stage's own: a bigger bay with
 * more boats, more turns and more wrong turns, and no mirror set in stone to
 * read it by.
 */
export const TIERS: readonly Tier[] = [
  T(5, 5, 2, 1, 0, 1, 1, 0, 1, 2),
  T(6, 5, 3, 1, 0, 2, 1, 0, 2, 2),
  T(6, 6, 3, 2, 0, 3, 2, 0, 2, 2),
  T(7, 6, 4, 2, 0, 3, 2, 0, 3, 1),
  T(7, 6, 4, 2, 1, 3, 2, 0, 3, 1, true),
  T(7, 7, 5, 3, 1, 4, 2, 0, 3, 1),
  T(8, 7, 5, 3, 1, 5, 3, 0, 4, 1),
  T(8, 7, 6, 3, 1, 5, 3, 0.2, 4, 1),
  T(9, 7, 8, 4, 2, 6, 3, 0.2, 5, 1),
  T(9, 8, 9, 4, 2, 8, 4, 0.2, 6, 1),
  T(10, 8, 12, 5, 2, 12, 4, 0, 7, 1),
];
export const MAX_TIER = TIERS.length - 1;
/** The last tier on the progress ramp; past it is only the final stage's. */
const RAMP_TIER = MAX_TIER - 1;

/** Where on the old progress ramp (puzzles finished) each building stage plays: tiers 0, 2, 4, 6 and 9. */
export const STAGE_AT: readonly number[] = [0, 2, 5, 9, 14];

/**
 * Tier for the next puzzle, with now and then an easier one for a breather.
 * The final stage plays one tier past the ramp (its breathers are the ramp's last).
 */
export function tierFor(s: LighthouseState): number {
  const t = orderTier(s, STAGE_AT, s.stage, RAMP_TIER);
  return clampStage(s.stage) === STAGES ? t + 1 : t;
}

/** Iron paid for a puzzle of a tier: 15 for the easiest, 40 for the ramp's last and the final stage's. */
export function ironFor(tier: number): number {
  return tierPay(tier, RAMP_TIER);
}

// ---- beam tracing ----

/** A straight piece of beam in cell units (cell centres are at .5), with its distance from the lamp. */
export interface Piece {
  x0: number;
  y0: number;
  x1: number;
  y1: number;
  d0: number;
  d1: number;
}

export interface Trace {
  pieces: Piece[];
  /** Per cell: lit by the beam (only boats matter for solving). */
  lit: boolean[];
  /** Mirrors and splitters the beam touched, in the order first reached. */
  hits: number[];
  /** Turnable cell the beam reached whose orientation was still open (-1), for the solver. */
  need: number;
}

export function lampIndex(p: Puzzle): number {
  return p.cells.indexOf(LAMP);
}

/**
 * Follow the beam (and every copy a splitter makes) until it leaves the bay,
 * hits a rock or the lamp, or repeats itself. With `orient[i] === -1` the
 * trace stops at that cell and reports it in `need`.
 */
export function trace(p: Puzzle, orient: ArrayLike<number>): Trace {
  const { rows, cols, cells } = p;
  const n = rows * cols;
  const lit = new Array<boolean>(n).fill(false);
  const hit = new Uint8Array(n);
  const hits: number[] = [];
  const pieces: Piece[] = [];
  const seen = new Uint8Array(n * 4);
  const queue: { cell: number; dir: Dir; dist: number }[] = [{ cell: lampIndex(p), dir: p.lampDir, dist: 0 }];
  while (queue.length > 0) {
    let { cell, dir, dist } = queue.shift()!;
    for (;;) {
      const key = cell * 4 + dir;
      if (seen[key]) break;
      seen[key] = 1;
      const x = cell % cols;
      const y = Math.floor(cell / cols);
      const nx = x + DX[dir];
      const ny = y + DY[dir];
      const cx = x + 0.5;
      const cy = y + 0.5;
      const out = nx < 0 || ny < 0 || nx >= cols || ny >= rows;
      const next = ny * cols + nx;
      const k = out ? ROCK : cells[next]!;
      if (k === ROCK || k === LAMP) {
        // Stops at the near edge of the rock (or the bay).
        pieces.push({ x0: cx, y0: cy, x1: cx + DX[dir] * 0.5, y1: cy + DY[dir] * 0.5, d0: dist, d1: dist + 0.5 });
        break;
      }
      pieces.push({ x0: cx, y0: cy, x1: nx + 0.5, y1: ny + 0.5, d0: dist, d1: dist + 1 });
      dist += 1;
      cell = next;
      if (k === BOAT || k === BUOY) {
        lit[next] = true;
        continue;
      }
      if (!isMirrorLike(k)) continue;
      const o = orient[next]!;
      if (o !== 0 && o !== 1) return { pieces, lit, hits, need: next };
      if (!hit[next]) {
        hit[next] = 1;
        hits.push(next);
      }
      lit[next] = true;
      if (isSplitter(k)) queue.push({ cell: next, dir, dist });
      dir = REFLECT[o]![dir]!;
    }
  }
  return { pieces, lit, hits, need: -1 };
}

export function boatsOf(p: Puzzle): number[] {
  const out: number[] = [];
  for (let i = 0; i < p.cells.length; i++) if (p.cells[i] === BOAT) out.push(i);
  return out;
}

export function allLit(p: Puzzle, lit: readonly boolean[]): boolean {
  for (let i = 0; i < p.cells.length; i++) if (p.cells[i] === BOAT && !lit[i]) return false;
  return true;
}

export function isSolved(s: LighthouseState): boolean {
  return allLit(s.puzzle, trace(s.puzzle, s.orient).lit);
}

// ---- play ----

/** Turn the mirror or splitter at `cell`. Returns false if it cannot be turned. */
export function turn(s: LighthouseState, cell: number): boolean {
  if (!isTurnable(s.puzzle.cells[cell])) return false;
  s.orient[cell] = 1 - s.orient[cell]!;
  s.moves.push(cell);
  return true;
}

/** Take back the last turn. Returns its cell, or null if there is nothing to undo. */
export function undo(s: LighthouseState): number | null {
  const c = s.moves.pop();
  if (c === undefined) return null;
  s.orient[c] = 1 - s.orient[c]!;
  return c;
}

/** Set the bay back as it was set out. */
export function restart(s: LighthouseState): void {
  s.orient = [...s.puzzle.start];
  s.moves = [];
}

// ---- solver ----

export interface Solutions {
  /** Each a full orientation; -1 on turnable cells the beam never reaches (they don't matter). */
  list: Int8Array[];
  /** Search nodes visited: a rough measure of how much there is to think about. */
  nodes: number;
  /** False if the search gave up before it was done. */
  complete: boolean;
}

/** What `Beam.run` returns when the beam is decided and lights every boat (else NOT_ALL_LIT or the cell it needs). */
const ALL_LIT = -2;
const NOT_ALL_LIT = -1;

/**
 * The solver's beam: the same walk as `trace`, but it only tells which
 * turnable cell is still open, or whether every boat is lit. It keeps its
 * buffers between runs (marked with a run number instead of cleared), as the
 * solver traces the bay thousands of times.
 */
class Beam {
  private readonly seen: Uint32Array;
  private readonly lit: Uint32Array;
  private readonly queue: Int32Array;
  private readonly boats: number[];
  private run_ = 0;

  constructor(private readonly p: Puzzle) {
    const n = p.rows * p.cols;
    this.seen = new Uint32Array(n * 4);
    this.lit = new Uint32Array(n);
    // Each cell and direction is queued at most once.
    this.queue = new Int32Array(n * 4 + 1);
    this.boats = boatsOf(p);
  }

  run(orient: ArrayLike<number>): number {
    const { rows, cols, cells } = this.p;
    const { seen, lit, queue } = this;
    const id = ++this.run_;
    let head = 0;
    let tail = 0;
    queue[tail++] = lampIndex(this.p) * 4 + this.p.lampDir;
    while (head < tail) {
      let cell = queue[head]! >> 2;
      let dir = (queue[head++]! & 3) as Dir;
      for (;;) {
        const key = cell * 4 + dir;
        if (seen[key] === id) break;
        seen[key] = id;
        const nx = (cell % cols) + DX[dir];
        const ny = Math.floor(cell / cols) + DY[dir];
        if (nx < 0 || ny < 0 || nx >= cols || ny >= rows) break;
        const next = ny * cols + nx;
        const k = cells[next]!;
        if (k === ROCK || k === LAMP) break;
        cell = next;
        if (k === BOAT) {
          lit[next] = id;
          continue;
        }
        if (!isMirrorLike(k)) continue;
        const o = orient[next]!;
        if (o !== 0 && o !== 1) return next;
        if (isSplitter(k)) queue[tail++] = next * 4 + dir;
        dir = REFLECT[o]![dir]!;
      }
    }
    for (const b of this.boats) if (lit[b] !== id) return NOT_ALL_LIT;
    return ALL_LIT;
  }
}

/**
 * Find beam routes that light every boat. Turnable cells are decided only
 * when the beam reaches them, so the search follows the light instead of
 * trying every combination. Stops after `max` solutions or `budget` nodes.
 */
export function solve(p: Puzzle, max = Infinity, budget = 50_000): Solutions {
  const n = p.cells.length;
  const assign = new Int8Array(n);
  for (let i = 0; i < n; i++) assign[i] = isTurnable(p.cells[i]) ? -1 : (p.start[i] ?? 0);
  const list: Int8Array[] = [];
  let nodes = 0;
  let complete = true;
  const beam = new Beam(p);
  const dfs = (): void => {
    if (list.length >= max || !complete) return;
    if (++nodes > budget) {
      complete = false;
      return;
    }
    const need = beam.run(assign);
    if (need >= 0) {
      for (const o of [0, 1]) {
        assign[need] = o;
        dfs();
      }
      assign[need] = -1;
    } else if (need === ALL_LIT) {
      list.push(assign.slice());
    }
  };
  dfs();
  return { list, nodes, complete };
}

/** Mirrors that differ between a solution and an orientation. */
function diffs(p: Puzzle, sol: Int8Array, orient: readonly number[]): number[] {
  const out: number[] = [];
  for (let i = 0; i < sol.length; i++) if (sol[i]! >= 0 && isTurnable(p.cells[i]) && sol[i] !== orient[i]) out.push(i);
  return out;
}

/** Fewest turns needed to solve from `orient` (Infinity if it cannot be solved). */
export function minFlips(p: Puzzle, orient: readonly number[], sols = solve(p).list): number {
  let best = Infinity;
  for (const sol of sols) best = Math.min(best, diffs(p, sol, orient).length);
  return best;
}

/**
 * A mirror worth turning: from the solution closest to the current bay, the
 * wrong one the beam reaches first. Null if already solved.
 */
export function hint(s: LighthouseState): number | null {
  const sols = solve(s.puzzle).list;
  let best: number[] | null = null;
  for (const sol of sols) {
    const d = diffs(s.puzzle, sol, s.orient);
    if (!best || d.length < best.length) best = d;
  }
  if (!best || best.length === 0) return null;
  const hits = trace(s.puzzle, s.orient).hits;
  return hits.find((c) => best!.includes(c)) ?? best[0]!;
}

// ---- generation ----

/** A puzzle's board, without the story and reward around it. */
type Bay = Omit<Puzzle, "tier" | "vessel" | "ask" | "reward">;

interface Laid {
  cells: string[];
  sol: number[];
  lampDir: Dir;
  /** Turnable path cells with the direction the beam arrives from, for placing decoys. */
  nodes: { cell: number; dir: Dir }[];
  /** The boat at the end of each branch, with the direction the beam reaches it. */
  ends: { cell: number; dir: Dir }[];
}

function shuffle<T>(rng: RngState, arr: T[]): T[] {
  for (let i = arr.length - 1; i > 0; i--) {
    const j = Math.floor(nextRandom(rng) * (i + 1));
    [arr[i], arr[j]] = [arr[j]!, arr[i]!];
  }
  return arr;
}

/**
 * Lay a beam path: straight runs from the lamp, a mirror (or splitter) at
 * each turn, and a boat at the end of every branch. Runs may cross each other
 * at right angles but never share a line, and turns only go on fresh water so
 * they cannot bend an earlier run. Null if the walk paints itself in.
 */
function layPath(rng: RngState, t: Tier): Laid | null {
  const { rows, cols } = t;
  const n = rows * cols;
  const cells = new Array<string>(n).fill(WATER);
  const sol = new Array<number>(n).fill(0);
  /** Bit 1: crossed left-right, bit 2: crossed up-down. */
  const trav = new Uint8Array(n);
  const at = (x: number, y: number) => y * cols + x;
  const side = randInt(rng, 0, 3);
  const along = (len: number) => randInt(rng, 1, len - 2);
  const [lx, ly, lampDir]: [number, number, Dir] =
    side === 0 ? [along(cols), 0, 2] : side === 1 ? [cols - 1, along(rows), 3] : side === 2 ? [along(cols), rows - 1, 0] : [0, along(rows), 1];
  const lamp = at(lx, ly);
  cells[lamp] = LAMP;
  const nodes: Laid["nodes"] = [];
  const ends: Laid["ends"] = [];
  let splits = t.splitters;
  let boats = 0;
  const stack: { cell: number; dir: Dir; turns: number }[] = [{ cell: lamp, dir: lampDir, turns: t.turns }];
  while (stack.length > 0) {
    let { cell, dir, turns } = stack.pop()!;
    for (;;) {
      const axis = dir % 2 === 1 ? 1 : 2;
      // Walk ahead to find where this run may stop.
      const stops: number[] = [];
      let x = cell % cols;
      let y = Math.floor(cell / cols);
      for (;;) {
        x += DX[dir];
        y += DY[dir];
        if (x < 0 || y < 0 || x >= cols || y >= rows) break;
        const c = at(x, y);
        if (cells[c] !== WATER && cells[c] !== BOAT) break;
        if (trav[c]! & axis) break;
        if (cells[c] === WATER && trav[c] === 0) stops.push(c);
      }
      if (stops.length === 0) return null;
      // Mostly short runs keep the path winding through the bay.
      const stop = stops[Math.min(stops.length - 1, Math.floor(nextRandom(rng) ** 1.6 * stops.length))]!;
      // Mark the run as crossed, up to and including the stop.
      for (let c = cell; ; ) {
        c += DX[dir] + DY[dir] * cols;
        trav[c]! |= axis;
        if (c === stop) break;
      }
      cell = stop;
      if (turns === 0) {
        cells[stop] = BOAT;
        ends.push({ cell: stop, dir });
        boats++;
        break;
      }
      const o = randInt(rng, 0, 1);
      // Spread the splitters over the turns that are left.
      const split = splits > 0 && nextRandom(rng) < (splits * 1.5) / turns;
      if (split) {
        splits--;
        cells[stop] = t.fixedSplitters ? FIXED_SPLITTER : SPLITTER;
        const rest = turns - 1;
        const mine = randInt(rng, 0, rest);
        stack.push({ cell: stop, dir, turns: rest - mine });
        turns = mine + 1;
      } else {
        cells[stop] = MIRROR;
      }
      sol[stop] = o;
      nodes.push({ cell: stop, dir });
      dir = REFLECT[o]![dir]!;
      turns--;
    }
  }
  // Splitters left over (the walk did not find a spot) would leave too few boats.
  if (splits > 0) return null;
  // Extra boats along the way.
  const free = shuffle(rng, [...Array(n).keys()].filter((c) => cells[c] === WATER && trav[c] !== 0));
  while (boats < t.boats && free.length > 0) {
    cells[free.pop()!] = BOAT;
    boats++;
  }
  return boats === t.boats ? { cells, sol, lampDir, nodes, ends } : null;
}

/** Free water cells a wrong turn at a path mirror would send the beam over. */
function wrongTurnCells(l: Laid, rows: number, cols: number): number[] {
  const out: number[] = [];
  for (const { cell, dir } of l.nodes) {
    const alt = REFLECT[1 - l.sol[cell]!]![dir]!;
    let x = cell % cols;
    let y = Math.floor(cell / cols);
    for (let k = 0; k < 4; k++) {
      x += DX[alt];
      y += DY[alt];
      if (x < 0 || y < 0 || x >= cols || y >= rows) break;
      out.push(y * cols + x);
    }
  }
  return out;
}

/**
 * Try once to build a puzzle for tier `t`: "unlaid" if the beam path painted
 * itself in (cheap, and common on big bays), null if the puzzle does not meet
 * the tier's bar.
 */
function attempt(rng: RngState, t: Tier, strict: boolean): { bay: Bay; nodes: number } | "unlaid" | null {
  const l = layPath(rng, t);
  if (!l) return "unlaid";
  const { rows, cols } = t;
  const n = rows * cols;
  const cells = l.cells;
  // A rock behind a branch's last boat now and then, so the beam ends at something.
  for (const { cell, dir } of l.ends) {
    const x = (cell % cols) + DX[dir];
    const y = Math.floor(cell / cols) + DY[dir];
    if (x >= 0 && y >= 0 && x < cols && y < rows && cells[y * cols + x] === WATER && nextRandom(rng) < 0.3) cells[y * cols + x] = ROCK;
  }
  const base: Puzzle = { rows, cols, cells: cells.join(""), lampDir: l.lampDir, start: l.sol, tier: 0, vessel: "", ask: "", reward: {} };
  const tr = trace(base, l.sol);
  if (!allLit(base, tr.lit)) return null;
  for (const { cell } of l.nodes) if (!tr.hits.includes(cell)) return null;
  // Decoys and rocks go only where the intended beam never passes.
  const used = new Uint8Array(n);
  for (const pc of tr.pieces) {
    used[Math.floor(pc.y0) * cols + Math.floor(pc.x0)] = 1;
    // Pieces end on a cell centre, or on the edge of the cell they started in.
    if (pc.x1 % 1 === 0.5 && pc.y1 % 1 === 0.5) used[Math.floor(pc.y1) * cols + Math.floor(pc.x1)] = 1;
  }
  const isFree = (c: number) => cells[c] === WATER && !used[c];
  // Decoys mostly where a wrong turn leads, so they tempt; the rest anywhere.
  const near = shuffle(rng, wrongTurnCells(l, rows, cols));
  const anywhere = shuffle(rng, [...Array(n).keys()]);
  let decoys = 0;
  for (const c of [...near, ...anywhere]) {
    if (decoys >= t.decoys) break;
    if (!isFree(c)) continue;
    cells[c] = MIRROR;
    l.sol[c] = randInt(rng, 0, 1);
    decoys++;
  }
  let rocks = 0;
  for (const c of shuffle(rng, [...Array(n).keys()])) {
    if (rocks >= t.rocks) break;
    if (isFree(c)) {
      cells[c] = ROCK;
      rocks++;
    }
  }
  // Set some path mirrors in stone.
  const path = shuffle(rng, l.nodes.map((nd) => nd.cell).filter((c) => cells[c] === MIRROR));
  for (let k = 0; k < Math.round(path.length * t.fixed); k++) cells[path[k]!] = FIXED_MIRROR;
  const puzzle: Puzzle = { ...base, cells: cells.join(""), start: [...l.sol] };
  // Which routes solve it does not depend on how the mirrors start out.
  const sols = solve(puzzle, t.maxSolutions + 1, 20_000);
  if (!sols.complete || sols.list.length === 0) return null;
  if (strict && sols.list.length > t.maxSolutions) return null;
  // Scramble the turnable ones until it takes enough turns to solve.
  for (let tries = 0; tries < 8; tries++) {
    const start = l.sol.map((o, i) => (isTurnable(cells[i]) ? randInt(rng, 0, 1) : o));
    puzzle.start = start;
    const flips = minFlips(puzzle, start, sols.list);
    if (flips >= (strict ? t.minFlips : 1)) return { bay: puzzle, nodes: sols.nodes };
  }
  return null;
}

// ---- the bell buoy ----

/** Building stage from which nights may have a bell buoy. */
export const BUOY_STAGE = 2;
/** Chance that a night has one. */
export const BUOY_CHANCE = 0.4;
/** Bays tried for one with a spot for the buoy before the night goes without. */
const BUOY_TRIES = 200;

/** What lighting the buoy pays: half a night's iron or so, more on harder nights. */
export function buoyPay(tier: number): Bundle {
  return scalePay("lighthouse", { iron: (2 + Math.ceil(tier / 2)) * REWARD_SCALE });
}

/** Is the buoy lit by the beam as the bay stands? */
export function buoyLit(p: Puzzle, orient: ArrayLike<number>): boolean {
  const b = p.cells.indexOf(BUOY);
  return b >= 0 && trace(p, orient).lit[b]!;
}

/** Take the buoy's pay from a solved bay with the buoy lit too, or null. Call once, before `finishPuzzle`. */
export function takeBuoy(s: LighthouseState): Bundle | null {
  return isSolved(s) && buoyLit(s.puzzle, s.orient) ? buoyPay(s.puzzle.tier) : null;
}

/** Water cells a beam with these orientations passes over. */
function waterPassed(p: Puzzle, orient: ArrayLike<number>): Set<number> {
  const out = new Set<number>();
  for (const pc of trace(p, orient).pieces) {
    for (const [x, y] of [[pc.x0, pc.y0], [pc.x1, pc.y1]] as const) {
      if (x % 1 !== 0.5 || y % 1 !== 0.5) continue;
      const c = Math.floor(y) * p.cols + Math.floor(x);
      if (p.cells[c] === WATER) out.add(c);
    }
  }
  return out;
}

/**
 * A bay for tier `tier` with a bell buoy: allowed one more route than the
 * tier would, and kept only if some water is crossed by some routes and not
 * others; the buoy goes on the one fewest routes cross. Null if none turns
 * up in a few tries.
 */
function bayWithBuoy(rng: RngState, tier: number): Bay | null {
  const t = TIERS[Math.max(0, Math.min(MAX_TIER, tier))]!;
  const loose = { ...t, maxSolutions: t.maxSolutions + 1 };
  for (let k = 0; k < BUOY_TRIES; k++) {
    const p = attempt(rng, loose, true);
    if (!p || p === "unlaid") continue;
    const bay = p.bay as Puzzle;
    const sols = solve(bay, loose.maxSolutions + 1, 20_000).list;
    if (sols.length < 2) continue;
    const count = new Map<number, number>();
    for (const sol of sols) for (const c of waterPassed(bay, sol)) count.set(c, (count.get(c) ?? 0) + 1);
    const options = [...count].filter(([, n]) => n < sols.length);
    if (!options.length) continue;
    const fewest = Math.min(...options.map(([, n]) => n));
    const spot = pick(rng, options.filter(([, n]) => n === fewest).map(([c]) => c));
    const cells = [...bay.cells];
    cells[spot] = BUOY;
    return { ...p.bay, cells: cells.join("") };
  }
  return null;
}

/**
 * A solvable bay for tier `tier`, meeting the tier's bar for turns and
 * uniqueness. Higher tiers lay out several and keep the one the solver had to
 * search longest: the one with the most tempting wrong turns.
 */
export function generateBay(rng: RngState, tier: number): Bay {
  const k = Math.max(0, Math.min(MAX_TIER, tier));
  const t = TIERS[k]!;
  const candidates = 1 + Math.floor(k * 0.7);
  let best: { bay: Bay; nodes: number } | null = null;
  for (let found = 0, tries = 0; found < candidates; ) {
    // After many misses, accept any solvable bay that is not already solved. Only laid paths count as tries.
    const p = attempt(rng, t, tries < 400);
    if (p !== "unlaid") tries++;
    if (!p || p === "unlaid") continue;
    found++;
    if (!best || p.nodes > best.nodes) best = p;
  }
  return best!.bay;
}

export function makePuzzle(s: LighthouseState): void {
  const tier = tierFor(s);
  const reward = orderReward(s, "lighthouse", { iron: ironFor(tier) }, TRICKLE, tier >= 5 ? 2 : 1);
  const vessel = pickOther(s, VESSELS, s.puzzle?.vessel);
  const ask = pick(s, ASKS);
  const buoy = (s.stage ?? 1) >= BUOY_STAGE && nextRandom(s) < BUOY_CHANCE;
  const bay = (buoy ? bayWithBuoy(s, tier) : null) ?? generateBay(s, tier);
  s.puzzle = { ...bay, tier, vessel, ask, reward };
  s.orient = [...bay.start];
  s.moves = [];
}

export function newLighthouse(seed: number, stage = 1): LighthouseState {
  const s = { rngState: seed, stage, solved: 0, moves: [], orient: [] } as unknown as LighthouseState;
  makePuzzle(s);
  return s;
}

/** Hand in a solved puzzle: returns its reward and sets out the next one, or null if not solved yet. */
export function finishPuzzle(s: LighthouseState): Bundle | null {
  if (!isSolved(s)) return null;
  const reward = s.puzzle.reward;
  s.solved++;
  makePuzzle(s);
  return reward;
}

// ---- Validation of saved data ----

function parseBay(v: Record<string, unknown>): Bay | null {
  const { rows, cols, cells, lampDir, start } = v;
  if (!isInt(rows, 3, 12) || !isInt(cols, 3, 10) || !isInt(lampDir, 0, 3)) return null;
  const n = rows * cols;
  if (typeof cells !== "string" || cells.length !== n) return null;
  for (const k of cells) if (!KINDS.has(k)) return null;
  if (cells.indexOf(LAMP) < 0 || cells.indexOf(LAMP) !== cells.lastIndexOf(LAMP) || cells.indexOf(BOAT) < 0) return null;
  if (cells.indexOf(BUOY) !== cells.lastIndexOf(BUOY)) return null;
  if (!Array.isArray(start) || start.length !== n || !start.every((o) => o === 0 || o === 1)) return null;
  return { rows, cols, cells, lampDir: lampDir as Dir, start: [...(start as number[])] };
}

/**
 * Restore saved lamp room state, or null if it is unusable. A damaged turn
 * history is dropped (the bay is set back to its start), and a broken or
 * unsolvable bay is replaced by a fresh one, keeping the player's progress.
 */
export function parseLighthouse(raw: unknown, stage = 1): LighthouseState | null {
  const r = savedState(raw);
  if (!r) return null;
  const solved = countOf(r, "solved");
  const s = { rngState: r.rngState | 0, stage, solved, moves: [], orient: [] } as unknown as LighthouseState;
  const p = (typeof r.puzzle === "object" && r.puzzle !== null ? r.puzzle : {}) as Record<string, unknown>;
  const bay = parseBay(p);
  if (!bay || solve({ ...bay, tier: 0, vessel: "", ask: "", reward: {} }, 1).list.length === 0) {
    makePuzzle(s);
    return s;
  }
  const tier = typeof p.tier === "number" && Number.isInteger(p.tier) && p.tier >= 0 && p.tier <= MAX_TIER ? p.tier : 0;
  s.puzzle = {
    ...bay,
    tier,
    vessel: typeof p.vessel === "string" && p.vessel.length <= 20 ? p.vessel : pick(s, VESSELS),
    ask: typeof p.ask === "string" && p.ask.length <= 40 ? p.ask : pick(s, ASKS),
    reward: parseBundle(p.reward),
  };
  if (!s.puzzle.reward.iron) s.puzzle.reward.iron = payOf("lighthouse", ironFor(tier));
  restart(s);
  // Replay the turn history; it must only touch turnable cells and match the saved orientation.
  const moves = r.moves;
  if (Array.isArray(moves) && moves.every((c) => typeof c === "number" && isTurnable(bay.cells[c]))) {
    for (const c of moves as number[]) turn(s, c);
    const saved = r.orient;
    if (!Array.isArray(saved) || saved.length !== s.orient.length || saved.some((o, i) => o !== s.orient[i])) restart(s);
  }
  return s;
}
