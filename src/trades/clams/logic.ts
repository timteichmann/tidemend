// SPDX-FileCopyrightText: 2026 Tim Teichmann
// SPDX-License-Identifier: AGPL-3.0-only
/**
 * Clam Flats (dig logic) rules, free of any rendering so they can be tested.
 *
 * At low tide the flats are a grid of wet sand with clams buried under some
 * squares. Digging an empty square shows how many clams lie in the eight
 * squares around it; a square with none around it opens up its neighbours
 * too. The digger marks the squares that must hold a clam and digs all the
 * others. An order is done when every empty square is dug.
 *
 * Every flat can be read to the end without guessing (see `deduce`), starting
 * from the dry patch the tide leaves open. Digging into a clam by mistake
 * doesn't end anything: the clam gets away, the square shows where it was,
 * and the order pays a little less (see `payFor`). Hints only ever tell what
 * the open squares already prove.
 *
 * From the second stage on, some flats have a pearl in one of their clams.
 * The order card shows it. Finish the flat without a clam getting away and
 * the pearl is found, for extra fish; once one gets away, the pearl is lost.
 */
import { msg } from "../../engine/i18n";
import { REWARD_SCALE, type Bundle, type ResourceId, parseBundle } from "../../core/resources";
import { nextRandom, pick, randInt, type RngState } from "../../engine/rng";
import { FOLK, orderTier, tierPay, orderReward, pickOther } from "../orders";
import { countOf, isInt, savedState } from "../saved";
import { payOf, scalePay } from "../pay";

export interface Puzzle {
  cols: number;
  rows: number;
  /** Squares with a clam under them, as `row * cols + col`, ascending. */
  clams: number[];
  /** The dry square the tide left open; it and its neighbours never hold a clam. */
  start: number;
  /** Difficulty step this flat was made for (see TIERS). */
  tier: number;
  who: string;
  ask: string;
  /** The full pay, before any clams got away. */
  reward: Bundle;
  /** The clam (one of `clams`) with a pearl in it, if this flat has one. */
  pearl?: number;
}

export interface ClamState extends RngState {
  puzzle: Puzzle;
  /** 1 for every dug (open) square, 0 for sand still covered. */
  dug: number[];
  /** Squares the digger has marked as a clam, ascending. */
  marks: number[];
  /** Clams dug into by mistake: they got away, but their square shows. Ascending. */
  escaped: number[];
  /** Orders finished so far. */
  solved: number;
  /** The building's stage (1..5), set by the scene; difficulty follows it (see STAGE_AT). */
  stage?: number;
}

export const ASKS = [
  msg("wants clams for a chowder"), msg("asks for a bucket of cockles"), msg("wants bait for the long lines"),
  msg("asks for clams to steam with herbs"), msg("wants a supper for the whole crew"), msg("asks for clams for the fish pie"),
  msg("wants a pail for the beach fire"), msg("asks for clams for the harvest feast"), msg("wants a few for the sick cat"),
  msg("asks for the biggest razor clams"), msg("wants clams for the Sunday broth"),
] as const;

/** Off-trade resources the flats yield as a trickle (soft interdependence). */
export const TRICKLE: readonly ResourceId[] = ["timber", "iron", "cloth", "fruit", "herbs", "tincture", "goods"];

// ---- the grid ----

/** The up to eight squares around square `i`. */
export function around(cols: number, rows: number, i: number): number[] {
  const r = Math.floor(i / cols);
  const c = i % cols;
  const out: number[] = [];
  for (let dr = -1; dr <= 1; dr++) {
    for (let dc = -1; dc <= 1; dc++) {
      if (!dr && !dc) continue;
      const rr = r + dr;
      const cc = c + dc;
      if (rr >= 0 && rr < rows && cc >= 0 && cc < cols) out.push(rr * cols + cc);
    }
  }
  return out;
}

/** For every square, how many clams lie around it. */
export function counts(p: Pick<Puzzle, "cols" | "rows" | "clams">): number[] {
  const out = new Array<number>(p.cols * p.rows).fill(0);
  for (const k of p.clams) for (const j of around(p.cols, p.rows, k)) out[j]!++;
  return out;
}

/** Open square `i` and, where it has no clams around it, its neighbours too, spreading on. Returns the newly opened squares. */
export function open(p: Pick<Puzzle, "cols" | "rows" | "clams">, dug: number[], i: number, near = counts(p)): number[] {
  const opened: number[] = [];
  const todo = [i];
  while (todo.length) {
    const k = todo.pop()!;
    if (dug[k] || p.clams.includes(k)) continue;
    dug[k] = 1;
    opened.push(k);
    if (near[k] === 0) for (const j of around(p.cols, p.rows, k)) if (!dug[j]) todo.push(j);
  }
  return opened;
}

export function isSolved(s: ClamState): boolean {
  const p = s.puzzle;
  for (let i = 0; i < p.cols * p.rows; i++) if (!s.dug[i] && !p.clams.includes(i)) return false;
  return true;
}

// ---- reasoning ----

/**
 * What the open squares prove: covered squares that must be empty (`safe`)
 * and ones that must hold a clam (`clams`). `known` are clam squares already
 * certain (clams that got away, or marks known to be right).
 *
 * Reads each number on its own, then pairs of numbers whose covered
 * neighbours overlap, then the count of clams left over the whole flat.
 */
export function deduce(
  p: Pick<Puzzle, "cols" | "rows" | "clams">, dug: readonly number[], known: ReadonlySet<number>, near = counts(p),
): { safe: Set<number>; clams: Set<number> } {
  const safe = new Set<number>();
  const clams = new Set<number>();
  const n = p.cols * p.rows;
  const isMine = (j: number) => known.has(j) || clams.has(j);
  // A constraint: these covered, undecided squares hold exactly `need` clams.
  interface Con { cells: number[]; need: number }
  const cons: Con[] = [];
  for (let i = 0; i < n; i++) {
    if (!dug[i]) continue;
    const cells: number[] = [];
    let need = near[i]!;
    for (const j of around(p.cols, p.rows, i)) {
      if (dug[j]) continue;
      if (isMine(j)) need--;
      else if (!safe.has(j)) cells.push(j);
    }
    if (cells.length) cons.push({ cells, need });
  }
  const settle = (cells: Iterable<number>, mine: boolean): boolean => {
    let any = false;
    for (const j of cells) {
      if (mine ? clams.has(j) : safe.has(j)) continue;
      (mine ? clams : safe).add(j);
      any = true;
    }
    return any;
  };
  const live = (c: Con): Con => {
    const cells: number[] = [];
    let need = c.need;
    for (const j of c.cells) {
      if (clams.has(j)) need--;
      else if (!safe.has(j)) cells.push(j);
    }
    return { cells, need };
  };
  for (let progress = true; progress; ) {
    progress = false;
    const now = cons.map(live).filter((c) => c.cells.length > 0);
    for (const c of now) {
      if (c.need === 0) progress = settle(c.cells, false) || progress;
      else if (c.need === c.cells.length) progress = settle(c.cells, true) || progress;
    }
    if (progress) continue;
    // Pairs: if one number's covered squares all lie among another's, the rest hold the difference.
    for (const a of now) {
      for (const b of now) {
        if (a === b || a.cells.length >= b.cells.length) continue;
        if (!a.cells.every((j) => b.cells.includes(j))) continue;
        const rest = b.cells.filter((j) => !a.cells.includes(j));
        const need = b.need - a.need;
        if (need === 0) progress = settle(rest, false) || progress;
        else if (need === rest.length) progress = settle(rest, true) || progress;
      }
      if (progress) break;
    }
    if (progress) continue;
    // The whole flat: when the clams left fill every covered square, or none are left.
    const covered: number[] = [];
    let left = p.clams.length;
    for (let i = 0; i < n; i++) {
      if (dug[i]) continue;
      if (isMine(i)) left--;
      else if (!safe.has(i)) covered.push(i);
    }
    if (covered.length && left === 0) progress = settle(covered, false);
    else if (covered.length && left === covered.length) progress = settle(covered, true);
  }
  return { safe, clams };
}

/** Whether the flat can be read to the end from its open squares without a guess. */
export function solvable(p: Pick<Puzzle, "cols" | "rows" | "clams">, dug: readonly number[]): boolean {
  const near = counts(p);
  const d = [...dug];
  const known = new Set<number>();
  const total = p.cols * p.rows - p.clams.length;
  for (;;) {
    let open_ = 0;
    for (const v of d) open_ += v;
    if (open_ === total) return true;
    const r = deduce(p, d, known, near);
    for (const j of r.clams) known.add(j);
    let moved = false;
    for (const j of r.safe) if (!d[j]) moved = open(p, d, j, near).length > 0 || moved;
    if (!moved) return false;
  }
}

/**
 * What a hint tells, in this order: a mark on a square that is really empty,
 * then a square the open numbers prove is empty (`dig`) or holds a clam
 * (`clam`). On the rare board where nothing is proved from the digger's
 * squares alone, it shows an empty square next to the open ones (`dig`).
 */
export type Hint =
  | { kind: "wrong"; cell: number }
  | { kind: "dig"; cell: number }
  | { kind: "clam"; cell: number };

export function hint(s: ClamState): Hint | null {
  if (isSolved(s)) return null;
  const p = s.puzzle;
  const wrong = s.marks.find((i) => !p.clams.includes(i));
  if (wrong !== undefined) return { kind: "wrong", cell: wrong };
  const near = counts(p);
  const known = new Set([...s.escaped, ...s.marks]);
  const r = deduce(p, s.dug, known, near);
  // The first proved square in reading order.
  const safe = [...r.safe].filter((j) => !s.dug[j]).sort((a, b) => a - b);
  if (safe.length) return { kind: "dig", cell: safe[0]! };
  const clams = [...r.clams].filter((j) => !known.has(j)).sort((a, b) => a - b);
  if (clams.length) return { kind: "clam", cell: clams[0]! };
  for (let i = 0; i < p.cols * p.rows; i++) {
    if (s.dug[i] || p.clams.includes(i)) continue;
    if (around(p.cols, p.rows, i).some((j) => s.dug[j])) return { kind: "dig", cell: i };
  }
  const any = s.dug.findIndex((v, i) => !v && !p.clams.includes(i));
  return any < 0 ? null : { kind: "dig", cell: any };
}

// ---- play ----

export type DigResult =
  | { kind: "opened"; cells: number[] }
  | { kind: "escaped"; cell: number }
  | { kind: "none" };

/** Dig a covered square. Marked squares are left alone. */
export function dig(s: ClamState, i: number): DigResult {
  const p = s.puzzle;
  if (i < 0 || i >= p.cols * p.rows || s.dug[i] || s.marks.includes(i) || s.escaped.includes(i)) return { kind: "none" };
  if (p.clams.includes(i)) {
    s.escaped.push(i);
    s.escaped.sort((a, b) => a - b);
    return { kind: "escaped", cell: i };
  }
  const cells = open(p, s.dug, i);
  // Empty sand opened round the dig loses any mark on it: it would stay on a dug square,
  // count as a clam and could never be taken off.
  if (s.marks.some((m) => s.dug[m])) s.marks = s.marks.filter((m) => !s.dug[m]);
  return { kind: "opened", cells };
}

/**
 * Dig around an open number whose clams are all marked (or got away): every
 * other covered square next to it. A wrong mark lets a clam get away here
 * too. Returns what happened to each square dug.
 */
export function digAround(s: ClamState, i: number): DigResult[] {
  const p = s.puzzle;
  if (!s.dug[i]) return [];
  const nb = around(p.cols, p.rows, i);
  const flagged = nb.filter((j) => s.marks.includes(j) || s.escaped.includes(j)).length;
  if (flagged !== counts(p)[i]) return [];
  const out: DigResult[] = [];
  for (const j of nb) {
    const r = dig(s, j);
    if (r.kind !== "none") out.push(r);
  }
  return out;
}

/** Put a mark on a covered square, or take it off. Returns whether anything changed. */
export function toggleMark(s: ClamState, i: number): boolean {
  if (i < 0 || i >= s.puzzle.cols * s.puzzle.rows || s.dug[i] || s.escaped.includes(i)) return false;
  const k = s.marks.indexOf(i);
  if (k >= 0) s.marks.splice(k, 1);
  else {
    s.marks.push(i);
    s.marks.sort((a, b) => a - b);
  }
  return true;
}

/** Clams not yet marked or got away, as the digger sees it: total less marks and escapes. */
export function clamsLeft(s: ClamState): number {
  return s.puzzle.clams.length - s.marks.length - s.escaped.length;
}

// ---- difficulty ----

export interface Tier {
  cols: number;
  rows: number;
  clams: number;
}

const T = (cols: number, rows: number, clams: number): Tier => ({ cols, rows, clams });

/** One step per order at first, then one every two, up to the last. */
export const TIERS: readonly Tier[] = [
  T(6, 7, 5),
  T(7, 7, 7),
  T(7, 8, 9),
  T(7, 9, 11),
  T(8, 9, 13),
  T(8, 10, 15),
  T(8, 11, 17),
  T(9, 11, 19),
  T(9, 12, 22),
  T(10, 12, 25),
];
export const MAX_TIER = TIERS.length - 1;

/** Where on the progress ramp (puzzles finished) each building stage plays: tiers 0, 2, 4, 6 and the last. */
export const STAGE_AT: readonly number[] = [0, 2, 5, 9, 14];

export function tierFor(s: ClamState): number {
  return orderTier(s, STAGE_AT, s.stage, MAX_TIER);
}

/** Fish paid for an order of a tier: 15 for the easiest, 40 for the hardest. */
export function fishFor(tier: number): number {
  return tierPay(tier, MAX_TIER);
}

/**
 * What an order actually pays: every clam that got away takes a tenth of its
 * main pay, down to half at most, rounded down to whole reward steps. The trickle is kept.
 */
export function payFor(p: Pick<Puzzle, "reward">, escaped: number): Bundle {
  const out: Bundle = { ...p.reward };
  const fish = p.reward.fish ?? 0;
  if (escaped > 0 && fish > 0) {
    const cut = Math.min(0.5, escaped * 0.1);
    out.fish = Math.max(REWARD_SCALE, Math.floor((fish * (1 - cut)) / REWARD_SCALE) * REWARD_SCALE);
  }
  return out;
}

// ---- the pearl ----

/** Building stage from which flats may hold a pearl. */
export const PEARL_STAGE = 2;
/** Chance that a flat holds a pearl. */
export const PEARL_CHANCE = 0.5;

/** What a found pearl pays: half an order's fish or so, more on harder flats. */
export function pearlPay(tier: number): Bundle {
  return scalePay("clams", { fish: (2 + Math.ceil(tier / 2)) * REWARD_SCALE });
}

/** Is there a pearl on this flat still to be found (no clam got away yet)? */
export const pearlWaiting = (s: ClamState): boolean => s.puzzle.pearl !== undefined && s.escaped.length === 0;

/**
 * Take the pearl from a finished flat where no clam got away: returns what it
 * pays (once), or null if there is none to take. Call before `finishPuzzle`.
 */
export function takePearl(s: ClamState): Bundle | null {
  if (!isSolved(s) || !pearlWaiting(s)) return null;
  delete s.puzzle.pearl;
  return pearlPay(s.puzzle.tier);
}

// ---- generation ----

/**
 * Bury clams on a flat of tier `t` that reads to the end without a guess from
 * its dry patch, but is not all opened by it. Tries fresh layouts until one does; very rarely that takes a
 * while, so after many tries it drops a clam and goes on.
 */
export function makeFlat(rng: RngState, t: Tier): { clams: number[]; start: number } {
  const n = t.cols * t.rows;
  let want = t.clams;
  for (let attempt = 0; ; attempt++) {
    if (attempt > 0 && attempt % 400 === 0 && want > 1) want--;
    // The dry patch: somewhere away from the edge.
    const sr = randInt(rng, 1, t.rows - 2);
    const sc = randInt(rng, 1, t.cols - 2);
    const start = sr * t.cols + sc;
    const keep = new Set([start, ...around(t.cols, t.rows, start)]);
    const free: number[] = [];
    for (let i = 0; i < n; i++) if (!keep.has(i)) free.push(i);
    if (free.length < want) continue;
    // Partial Fisher-Yates over the free squares.
    for (let k = 0; k < want; k++) {
      const j = k + Math.floor(nextRandom(rng) * (free.length - k));
      [free[k], free[j]] = [free[j]!, free[k]!];
    }
    const clams = free.slice(0, want).sort((a, b) => a - b);
    const p = { cols: t.cols, rows: t.rows, clams };
    const dug = new Array<number>(n).fill(0);
    // A dry patch that opens the whole flat leaves nothing to dig.
    if (open(p, dug, start).length === n - want) continue;
    if (solvable(p, dug)) return { clams, start };
  }
}

export function makePuzzle(s: ClamState): void {
  const tier = tierFor(s);
  const t = TIERS[tier]!;
  const reward = orderReward(s, "clams", { fish: fishFor(tier) }, TRICKLE, tier >= 5 ? 2 : 1);
  const who = pickOther(s, FOLK, s.puzzle?.who);
  const ask = pick(s, ASKS);
  const { clams, start } = makeFlat(s, t);
  s.puzzle = { cols: t.cols, rows: t.rows, clams, start, tier, who, ask, reward };
  if ((s.stage ?? 1) >= PEARL_STAGE && nextRandom(s) < PEARL_CHANCE) s.puzzle.pearl = pick(s, clams);
  s.dug = new Array<number>(t.cols * t.rows).fill(0);
  open(s.puzzle, s.dug, start);
  s.marks = [];
  s.escaped = [];
}

export function newClams(seed: number, stage = 1): ClamState {
  const s = { rngState: seed, stage, solved: 0 } as unknown as ClamState;
  makePuzzle(s);
  return s;
}

/** Hand in a finished order: returns what it pays and sets out the next flat, or null if not done yet. */
export function finishPuzzle(s: ClamState): Bundle | null {
  if (!isSolved(s)) return null;
  const reward = payFor(s.puzzle, s.escaped.length);
  s.solved++;
  makePuzzle(s);
  return reward;
}

// ---- Validation of saved data ----


/** Ascending unique squares of a list, keeping only those `ok` allows. */
function cellList(v: unknown, ok: (i: number) => boolean): number[] {
  if (!Array.isArray(v)) return [];
  return [...new Set((v as unknown[]).filter((i): i is number => typeof i === "number" && ok(i)))].sort((a, b) => a - b);
}

/**
 * Restore saved clam flats state, or null if it is unusable. A broken flat is
 * replaced by a fresh one, keeping the player's progress; broken digging or
 * marks are dropped back to the dry patch.
 */
export function parseClams(raw: unknown, stage = 1): ClamState | null {
  const r = savedState(raw);
  if (!r) return null;
  const solved = countOf(r, "solved");
  const s = { rngState: r.rngState | 0, stage, solved } as unknown as ClamState;
  const p = (typeof r.puzzle === "object" && r.puzzle !== null ? r.puzzle : {}) as Record<string, unknown>;
  const { cols, rows, start } = p;
  const ok = isInt(cols, 3, 16) && isInt(rows, 3, 16) && isInt(start, 0, cols * rows - 1) && Array.isArray(p.clams);
  const n = ok ? (cols as number) * (rows as number) : 0;
  const clams = ok ? cellList(p.clams, (i) => isInt(i, 0, n - 1)) : [];
  const keep = ok ? new Set([start as number, ...around(cols as number, rows as number, start as number)]) : new Set<number>();
  if (!ok || clams.length === 0 || clams.length !== (p.clams as unknown[]).length || clams.some((i) => keep.has(i))) {
    makePuzzle(s);
    return s;
  }
  const tier = isInt(p.tier, 0, MAX_TIER) ? p.tier : 0;
  s.puzzle = {
    cols: cols as number, rows: rows as number, clams, start: start as number, tier,
    who: typeof p.who === "string" && p.who.length <= 24 ? p.who : pick(s, FOLK),
    ask: typeof p.ask === "string" && p.ask.length <= 48 ? p.ask : pick(s, ASKS),
    reward: parseBundle(p.reward),
  };
  if (!s.puzzle.reward.fish) s.puzzle.reward.fish = payOf("clams", fishFor(tier));
  if (typeof p.pearl === "number" && clams.includes(p.pearl)) s.puzzle.pearl = p.pearl;
  // Dug squares must be empty ones; otherwise start again from the dry patch.
  const dug = r.dug;
  if (Array.isArray(dug) && dug.length === n && dug.every((v, i) => (v === 0 || v === 1) && !(v === 1 && clams.includes(i)))) {
    s.dug = [...(dug as number[])];
    s.dug[s.puzzle.start] = 1;
  } else {
    s.dug = new Array<number>(n).fill(0);
    open(s.puzzle, s.dug, s.puzzle.start);
  }
  s.escaped = cellList(r.escaped, (i) => clams.includes(i));
  s.marks = cellList(r.marks, (i) => isInt(i, 0, n - 1) && !s.dug[i] && !s.escaped.includes(i));
  return s;
}
