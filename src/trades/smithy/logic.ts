// SPDX-FileCopyrightText: 2026 Tim Teichmann
// SPDX-License-Identifier: AGPL-3.0-only
/**
 * Smithy (chain links) rules, free of any rendering so they can be tested.
 *
 * An iron plate is a grid with rivets on some of its points. Each rivet shows
 * how many chain links it must hold. A chain runs straight along a row or a
 * column between two rivets with nothing in between, one or two side by side.
 * Chains never cross. An order is done when every rivet holds exactly its
 * number and all the rivets hang together as one piece.
 *
 * There are no timers or move limits; undo and restart are free. Plates are
 * generated from the RNG kept inside the state by forging a chain first and
 * are only kept when the solver below works them out by reasoning alone, so
 * every plate has exactly one answer and never needs a guess.
 *
 * From the second stage on, some plates have a brass rivet. Make the last link
 * laid one that hangs on it, and the chain is sealed in brass, for extra
 * ironwork; the plate is done without it too. The answer is the same either
 * way, so this is about the order: holding back a link that is already sure.
 */
import { msg } from "../../engine/i18n";
import { REWARD_SCALE, type Bundle, type ResourceId, parseBundle } from "../../core/resources";
import { nextRandom, pick, randInt, type RngState } from "../../engine/rng";
import { FOLK, orderTier, tierPay } from "../orders";
import { countOf, isInt } from "../saved";
import { payOf, scalePay } from "../pay";

export interface Rivet {
  x: number;
  y: number;
  /** Links it must hold, 1 to 8. */
  n: number;
}

/** A place a chain can go: between rivet `a` and the next rivet `b` to its right or below. */
export interface Span {
  a: number;
  b: number;
  horiz: boolean;
}

export interface Plate {
  rows: number;
  cols: number;
  rivets: Rivet[];
}

export interface Puzzle extends Plate {
  /** Difficulty step this plate was made for (see TIERS). */
  tier: number;
  who: string;
  ask: string;
  reward: Bundle;
  /** The brass rivet, on some plates from the second stage on. */
  brass?: number;
}

export interface SmithyState extends RngState {
  puzzle: Puzzle;
  /** Links per span (0, 1 or 2), in the order of `spansOf(puzzle)`. */
  links: number[];
  /** Spans changed in this order, for undo. */
  moves: number[];
  /** Orders finished so far. */
  solved: number;
  /** The building's stage (1..5), set by the scene; difficulty follows it (see STAGE_AT). */
  stage?: number;
}

export const ASKS = [
  msg("needs an anchor chain"), msg("wants a new gate hinge"), msg("lost the kettle hook"), msg("needs hoops for the barrels"),
  msg("wants a chain for the well bucket"), msg("needs mooring chain"), msg("wants a swing for the orchard"),
  msg("needs a crane for the hearth pot"), msg("wants a lantern bracket"), msg("needs a chain for the drawbridge"),
] as const;

/** Off-trade resources the smithy yields as a trickle (soft interdependence). */
export const TRICKLE: readonly ResourceId[] = ["timber", "cloth", "fruit", "herbs", "tincture", "goods", "fish"];

// ---- spans ----

/** Every place a chain can go, from each rivet to the next one right of it and below it. */
export function spansOf(p: Plate): Span[] {
  const at = new Map<number, number>();
  p.rivets.forEach((r, i) => at.set(r.y * p.cols + r.x, i));
  const out: Span[] = [];
  p.rivets.forEach((r, i) => {
    for (let x = r.x + 1; x < p.cols; x++) {
      const j = at.get(r.y * p.cols + x);
      if (j !== undefined) {
        out.push({ a: i, b: j, horiz: true });
        break;
      }
    }
    for (let y = r.y + 1; y < p.rows; y++) {
      const j = at.get(y * p.cols + r.x);
      if (j !== undefined) {
        out.push({ a: i, b: j, horiz: false });
        break;
      }
    }
  });
  return out;
}

/** Whether a horizontal and a vertical span would cross. */
function crosses(p: Plate, h: Span, v: Span): boolean {
  const ha = p.rivets[h.a]!;
  const hb = p.rivets[h.b]!;
  const va = p.rivets[v.a]!;
  const vb = p.rivets[v.b]!;
  return va.x > ha.x && va.x < hb.x && ha.y > va.y && ha.y < vb.y;
}

/** For each span, the spans it would cross. */
export function crossings(p: Plate, spans: readonly Span[]): number[][] {
  const out: number[][] = spans.map(() => []);
  spans.forEach((h, i) => {
    if (!h.horiz) return;
    spans.forEach((v, j) => {
      if (!v.horiz && crosses(p, h, v)) {
        out[i]!.push(j);
        out[j]!.push(i);
      }
    });
  });
  return out;
}

/** Per rivet, the spans that touch it. */
function spansAt(p: Plate, spans: readonly Span[]): number[][] {
  const out: number[][] = p.rivets.map(() => []);
  spans.forEach((s, i) => {
    out[s.a]!.push(i);
    out[s.b]!.push(i);
  });
  return out;
}

/** Links each rivet holds. */
export function held(p: Plate, spans: readonly Span[], links: readonly number[]): number[] {
  const out = p.rivets.map(() => 0);
  spans.forEach((s, i) => {
    out[s.a]! += links[i]!;
    out[s.b]! += links[i]!;
  });
  return out;
}

/** Rivets grouped into the pieces the chains hold together. */
export function pieces(p: Plate, spans: readonly Span[], links: readonly number[]): number[] {
  const parent = p.rivets.map((_, i) => i);
  const find = (i: number): number => (parent[i] === i ? i : (parent[i] = find(parent[i]!)));
  spans.forEach((s, i) => {
    if (links[i]! > 0) parent[find(s.a)] = find(s.b);
  });
  return p.rivets.map((_, i) => find(i));
}

function connected(p: Plate, spans: readonly Span[], links: readonly number[]): boolean {
  const roots = pieces(p, spans, links);
  return roots.every((r) => r === roots[0]);
}

export function isDone(p: Plate, spans: readonly Span[], links: readonly number[]): boolean {
  const h = held(p, spans, links);
  return p.rivets.every((r, i) => h[i] === r.n) && connected(p, spans, links);
}

export function isSolved(s: SmithyState): boolean {
  return isDone(s.puzzle, spansOf(s.puzzle), s.links);
}

// ---- play ----

/**
 * The next count for a span when it is worked: 0, 1, 2 and back to 0.
 * A chain that would cross a link already there is refused: returns the
 * spans in the way instead.
 */
export function blockers(s: SmithyState, span: number): number[] {
  if (s.links[span]! > 0) return [];
  const spans = spansOf(s.puzzle);
  return crossings(s.puzzle, spans)[span]!.filter((j) => s.links[j]! > 0);
}

/** Add a link to a span (two links go back to none). Returns false if a crossing chain is in the way. */
export function work(s: SmithyState, span: number): boolean {
  if (span < 0 || span >= s.links.length) return false;
  if (blockers(s, span).length > 0) return false;
  s.links[span] = (s.links[span]! + 1) % 3;
  s.moves.push(span);
  return true;
}

/** Take back the last change. Returns its span, or null if there is nothing to undo. */
export function undo(s: SmithyState): number | null {
  const span = s.moves.pop();
  if (span === undefined) return null;
  s.links[span] = (s.links[span]! + 2) % 3;
  return span;
}

/** Take every chain off the plate. */
export function restart(s: SmithyState): void {
  s.links = s.links.map(() => 0);
  s.moves = [];
}

// ---- solver ----

/**
 * What a reasoning player can work out about a plate: for every span the
 * fewest (lo) and most (hi) links it can still hold. Deductions are only ever
 * sound, so if they pin every span the plate has exactly that one answer.
 */
interface Bounds {
  lo: Int8Array;
  hi: Int8Array;
}

interface Ctx {
  p: Plate;
  spans: Span[];
  cross: number[][];
  at: number[][];
}

function ctxOf(p: Plate): Ctx {
  const spans = spansOf(p);
  return { p, spans, cross: crossings(p, spans), at: spansAt(p, spans) };
}

/** The starting bounds: at most two links, no more than either end can hold. */
function initial(c: Ctx): Bounds {
  const { p, spans } = c;
  const lo = new Int8Array(spans.length);
  const hi = new Int8Array(spans.length);
  const many = p.rivets.length > 2;
  spans.forEach((s, i) => {
    const na = p.rivets[s.a]!.n;
    const nb = p.rivets[s.b]!.n;
    let h = Math.min(2, na, nb);
    // Two ones joined, or two twos joined twice, would hang on their own.
    if (many && na === 1 && nb === 1) h = 0;
    if (many && na === 2 && nb === 2) h = Math.min(h, 1);
    hi[i] = h;
  });
  return { lo, hi };
}

/** Spans whose removal would split the rivets that may still be linked (bridges of that graph). */
function cutSpans(c: Ctx, hi: Int8Array): number[] {
  const n = c.p.rivets.length;
  const disc = new Int32Array(n).fill(-1);
  const low = new Int32Array(n);
  const out: number[] = [];
  let time = 0;
  let reached = 0;
  const visit = (u: number, via: number): void => {
    disc[u] = low[u] = time++;
    reached++;
    for (const e of c.at[u]!) {
      if (e === via || hi[e]! === 0) continue;
      const s = c.spans[e]!;
      const v = s.a === u ? s.b : s.a;
      if (disc[v]! < 0) {
        visit(v, e);
        low[u] = Math.min(low[u]!, low[v]!);
        if (low[v]! > disc[u]!) out.push(e);
      } else low[u] = Math.min(low[u]!, disc[v]!);
    }
  };
  visit(0, -1);
  return reached === n ? out : [-1];
}

/** A set of rivets already full and linked only among themselves, short of the whole plate. */
function closedPiece(c: Ctx, b: Bounds): boolean {
  const { p, spans } = c;
  const n = p.rivets.length;
  const parent = p.rivets.map((_, i) => i);
  const find = (i: number): number => (parent[i] === i ? i : (parent[i] = find(parent[i]!)));
  spans.forEach((s, i) => {
    if (b.lo[i]! > 0) parent[find(s.a)] = find(s.b);
  });
  // A piece is open if any of its rivets could still take more links.
  const open = new Uint8Array(n);
  const size = new Int32Array(n);
  for (let r = 0; r < n; r++) {
    size[find(r)]! += 1;
    let lo = 0;
    let hi = 0;
    for (const e of c.at[r]!) {
      lo += b.lo[e]!;
      hi += b.hi[e]!;
    }
    if (lo < p.rivets[r]!.n || hi > lo) open[find(r)] = 1;
  }
  for (let r = 0; r < n; r++) if (find(r) === r && !open[r] && size[r]! < n) return true;
  return false;
}

/**
 * Tighten the bounds as far as simple reasoning goes: what each rivet still
 * needs, chains that would cross a sure link, spans every connection depends
 * on, and pieces that would close off. Returns false on a contradiction.
 */
function propagate(c: Ctx, b: Bounds): boolean {
  const { p, spans, cross, at } = c;
  const { lo, hi } = b;
  for (let changed = true; changed; ) {
    changed = false;
    for (let r = 0; r < p.rivets.length; r++) {
      const need = p.rivets[r]!.n;
      let sumLo = 0;
      let sumHi = 0;
      for (const e of at[r]!) {
        sumLo += lo[e]!;
        sumHi += hi[e]!;
      }
      if (sumLo > need || sumHi < need) return false;
      for (const e of at[r]!) {
        const l = Math.max(lo[e]!, need - (sumHi - hi[e]!));
        const h = Math.min(hi[e]!, need - (sumLo - lo[e]!));
        if (l > h) return false;
        if (l !== lo[e] || h !== hi[e]) {
          sumLo += l - lo[e]!;
          sumHi += h - hi[e]!;
          lo[e] = l;
          hi[e] = h;
          changed = true;
        }
      }
    }
    for (let e = 0; e < spans.length; e++) {
      if (lo[e]! === 0) continue;
      for (const f of cross[e]!) {
        if (lo[f]! > 0) return false;
        if (hi[f]! > 0) {
          hi[f] = 0;
          changed = true;
        }
      }
    }
    if (changed) continue;
    const cuts = cutSpans(c, hi);
    if (cuts[0] === -1) return false;
    for (const e of cuts) {
      if (lo[e]! === 0) {
        lo[e] = 1;
        changed = true;
      }
    }
    if (!changed && closedPiece(c, b)) return false;
  }
  return true;
}

const copy = (b: Bounds): Bounds => ({ lo: b.lo.slice(), hi: b.hi.slice() });
const pinned = (b: Bounds): boolean => b.lo.every((l, i) => l === b.hi[i]);

/**
 * Try each count a span could take; counts that lead to a contradiction
 * straight away are ruled out. Returns false on a contradiction, and how many
 * spans were narrowed this way in `steps`.
 */
function probe(c: Ctx, b: Bounds, steps: { n: number }): boolean {
  for (let changed = true; changed; ) {
    changed = false;
    for (let e = 0; e < c.spans.length; e++) {
      if (b.lo[e] === b.hi[e]) continue;
      const ok: number[] = [];
      for (let v = b.lo[e]!; v <= b.hi[e]!; v++) {
        const t = copy(b);
        t.lo[e] = t.hi[e] = v;
        if (propagate(c, t)) ok.push(v);
      }
      if (ok.length === 0) return false;
      const l = ok[0]!;
      const h = ok[ok.length - 1]!;
      if (l !== b.lo[e] || h !== b.hi[e]) {
        b.lo[e] = l;
        b.hi[e] = h;
        steps.n++;
        if (!propagate(c, b)) return false;
        changed = true;
      }
    }
  }
  return true;
}

interface Reasoned {
  /** The links worked out, or null if reasoning alone does not settle every span. */
  links: number[] | null;
  /** Spans that needed trying a count to rule it out (0: plain counting does it all). */
  probes: number;
}

/** Work a plate out by reasoning only, never guessing. */
export function reason(p: Plate): Reasoned {
  const c = ctxOf(p);
  const b = initial(c);
  if (!propagate(c, b)) return { links: null, probes: 0 };
  const steps = { n: 0 };
  if (!pinned(b) && !probe(c, b, steps)) return { links: null, probes: steps.n };
  if (!pinned(b)) return { links: null, probes: steps.n };
  const links = [...b.lo];
  return { links: isDone(p, c.spans, links) ? links : null, probes: steps.n };
}

/**
 * Every answer to a plate (up to `max`), by search: for tests and for saved
 * plates that may not have come from this generator.
 */
export function solveAll(p: Plate, max = 2, budget = 20_000): { list: number[][]; complete: boolean } {
  const c = ctxOf(p);
  const list: number[][] = [];
  let nodes = 0;
  let complete = true;
  const dfs = (b: Bounds): void => {
    if (list.length >= max || !complete) return;
    if (++nodes > budget) {
      complete = false;
      return;
    }
    if (!propagate(c, b)) return;
    const e = b.lo.findIndex((l, i) => l !== b.hi[i]);
    if (e < 0) {
      const links = [...b.lo];
      if (isDone(p, c.spans, links)) list.push(links);
      return;
    }
    for (let v = b.hi[e]!; v >= b.lo[e]!; v--) {
      const t = copy(b);
      t.lo[e] = t.hi[e] = v;
      dfs(t);
    }
  };
  dfs(initial(c));
  return { list, complete };
}

/** A hint: a span to work, and whether it has too many links (take one off) or too few. */
export interface Hint {
  span: number;
  remove: boolean;
}

/**
 * What to do next: first a chain that should not be there, else a link that
 * follows from what is already on the plate, else any missing link.
 */
export function hint(s: SmithyState): Hint | null {
  const answer = reason(s.puzzle).links ?? solveAll(s.puzzle, 1).list[0];
  if (!answer) return null;
  const wrong = s.links.findIndex((l, i) => l > answer[i]!);
  if (wrong >= 0) return { span: wrong, remove: true };
  // Narrow from the player's links and look for one that is now certain.
  const c = ctxOf(s.puzzle);
  const b = initial(c);
  s.links.forEach((l, i) => (b.lo[i] = Math.max(b.lo[i]!, l)));
  // Links away from the brass rivet come first, so following hints leaves one there for last.
  const spans = spansOf(s.puzzle);
  const first = (ok: (l: number, i: number) => boolean): number => {
    const away = s.links.findIndex((l, i) => ok(l, i) && !touches(spans[i]!, s.puzzle.brass));
    return away >= 0 ? away : s.links.findIndex(ok);
  };
  if (propagate(c, b)) {
    const sure = first((l, i) => b.lo[i]! > l);
    if (sure >= 0) return { span: sure, remove: false };
  }
  const missing = first((l, i) => l < answer[i]!);
  return missing >= 0 ? { span: missing, remove: false } : null;
}

// ---- the brass rivet ----

/** Building stage from which plates may have a brass rivet. */
export const BRASS_STAGE = 2;
/** Chance that a plate has one. */
export const BRASS_CHANCE = 0.4;

const touches = (sp: Span, rivet: number | undefined): boolean => rivet !== undefined && (sp.a === rivet || sp.b === rivet);

/** What sealing the chain in brass pays: half an order's iron or so, more on harder plates. */
export function brassPay(tier: number): Bundle {
  return scalePay("smithy", { iron: (2 + Math.ceil(tier / 2)) * REWARD_SCALE });
}

/** Whether the last change laid a link on the brass rivet. */
export function sealedInBrass(s: SmithyState): boolean {
  const last = s.moves[s.moves.length - 1];
  return last !== undefined && s.links[last]! > 0 && touches(spansOf(s.puzzle)[last]!, s.puzzle.brass);
}

/** Take the brass pay from a finished plate sealed on its brass rivet, or null. Call once, before `finishPuzzle`. */
export function takeBrass(s: SmithyState): Bundle | null {
  return isSolved(s) && sealedInBrass(s) ? brassPay(s.puzzle.tier) : null;
}

// ---- difficulty ----

export interface Tier {
  rows: number;
  cols: number;
  rivets: number;
  /** Chance a forged chain is doubled. */
  doubles: number;
  /** Chance each free extra span gets a chain too, closing loops. */
  loops: number;
  /** Whether a plate may need trying a count to rule it out (else plain counting solves it). */
  probing: boolean;
}

const T = (rows: number, cols: number, rivets: number, doubles: number, loops: number, probing: boolean): Tier => ({ rows, cols, rivets, doubles, loops, probing });

/** One step per order at first, then one every two, up to the last. */
export const TIERS: readonly Tier[] = [
  T(5, 5, 5, 0.3, 0.1, false),
  T(6, 5, 6, 0.35, 0.15, false),
  T(6, 6, 8, 0.4, 0.2, false),
  T(7, 6, 10, 0.4, 0.25, false),
  T(7, 7, 12, 0.45, 0.25, true),
  T(8, 7, 14, 0.45, 0.3, true),
  T(8, 7, 16, 0.5, 0.3, true),
  T(9, 7, 18, 0.5, 0.3, true),
  T(9, 8, 20, 0.5, 0.35, true),
  T(10, 8, 22, 0.5, 0.35, true),
];
export const MAX_TIER = TIERS.length - 1;

/** Where on the old progress ramp (puzzles finished) each building stage plays: tiers 0, 2, 4, 6 and the last. */
export const STAGE_AT: readonly number[] = [0, 2, 5, 9, 14];

/** Tier for the next order, with now and then an easier one for a breather. */
export function tierFor(s: SmithyState): number {
  return orderTier(s, STAGE_AT, s.stage, MAX_TIER);
}

/** Iron paid for an order of a tier: 15 for the easiest, 40 for the hardest. */
export function ironFor(tier: number): number {
  return tierPay(tier, MAX_TIER);
}

// ---- generation ----

const DX = [0, 1, 0, -1] as const;
const DY = [-1, 0, 1, 0] as const;

/**
 * Forge a chain first: start with one rivet and keep running a straight chain
 * from a rivet to a new one over free plate, then close a few loops between
 * neighbours. The numbers are the links each rivet ended up holding.
 */
function forge(rng: RngState, t: Tier): Plate | null {
  const { rows, cols } = t;
  /** 0 free, 1 rivet, 2 under a chain. */
  const occ = new Uint8Array(rows * cols);
  const rivets: Rivet[] = [];
  const add = (x: number, y: number) => {
    occ[y * cols + x] = 1;
    rivets.push({ x, y, n: 0 });
  };
  add(randInt(rng, 0, cols - 1), randInt(rng, 0, rows - 1));
  const links: { a: number; b: number; n: number }[] = [];
  const isRivet = (x: number, y: number) => x >= 0 && y >= 0 && x < cols && y < rows && occ[y * cols + x] === 1;
  for (let tries = 0; rivets.length < t.rivets && tries < 2000; tries++) {
    const from = randInt(rng, 0, rivets.length - 1);
    const r = rivets[from]!;
    const d = randInt(rng, 0, 3);
    const len = randInt(rng, 2, Math.max(2, Math.min(5, d % 2 ? cols - 1 : rows - 1)));
    const x = r.x + DX[d]! * len;
    const y = r.y + DY[d]! * len;
    if (x < 0 || y < 0 || x >= cols || y >= rows || occ[y * cols + x] !== 0) continue;
    let free = true;
    for (let k = 1; k < len && free; k++) free = occ[(r.y + DY[d]! * k) * cols + r.x + DX[d]! * k] === 0;
    if (!free) continue;
    // Rivets never sit side by side: it makes plates hard to read.
    if ([0, 1, 2, 3].some((e) => isRivet(x + DX[e]!, y + DY[e]!))) continue;
    for (let k = 1; k < len; k++) occ[(r.y + DY[d]! * k) * cols + r.x + DX[d]! * k] = 2;
    add(x, y);
    links.push({ a: from, b: rivets.length - 1, n: nextRandom(rng) < t.doubles ? 2 : 1 });
  }
  if (rivets.length < t.rivets) return null;
  const plate: Plate = { rows, cols, rivets };
  const spans = spansOf(plate);
  const count = spans.map(() => 0);
  const key = (a: number, b: number) => Math.min(a, b) * 1000 + Math.max(a, b);
  const index = new Map(spans.map((s, i) => [key(s.a, s.b), i]));
  for (const l of links) {
    const i = index.get(key(l.a, l.b));
    if (i === undefined) return null;
    count[i] = l.n;
  }
  // Close a few loops where a chain fits without crossing.
  const cross = crossings(plate, spans);
  for (const i of shuffle(rng, spans.map((_, i) => i))) {
    if (count[i]! > 0 || nextRandom(rng) >= t.loops) continue;
    if (cross[i]!.some((j) => count[j]! > 0)) continue;
    count[i] = nextRandom(rng) < t.doubles ? 2 : 1;
  }
  const h = held(plate, spans, count);
  if (h.some((n) => n > 8)) return null;
  return { rows, cols, rivets: rivets.map((r, i) => ({ ...r, n: h[i]! })) };
}

function shuffle<T>(rng: RngState, arr: T[]): T[] {
  for (let i = arr.length - 1; i > 0; i--) {
    const j = Math.floor(nextRandom(rng) * (i + 1));
    [arr[i], arr[j]] = [arr[j]!, arr[i]!];
  }
  return arr;
}

/**
 * A plate for tier `tier` that reasoning alone works out (so it has exactly
 * one answer). Higher tiers forge several and keep the one that needed the
 * most trying-out.
 */
export function generatePlate(rng: RngState, tier: number): Plate {
  const k = Math.max(0, Math.min(MAX_TIER, tier));
  const t = TIERS[k]!;
  const candidates = t.probing ? 1 + Math.floor(k / 3) : 1;
  let best: { plate: Plate; probes: number } | null = null;
  for (let found = 0, tries = 0; found < candidates; tries++) {
    // After many misses, settle for a smaller plate of the tier below.
    const plate = forge(rng, tries < 300 ? t : TIERS[Math.max(0, k - Math.floor(tries / 300))]!);
    if (!plate) continue;
    const r = reason(plate);
    if (!r.links) continue;
    if (!t.probing && r.probes > 0 && tries < 300) continue;
    found++;
    if (!best || r.probes > best.probes) best = { plate, probes: r.probes };
  }
  return best!.plate;
}

export function makePuzzle(s: SmithyState): void {
  const tier = tierFor(s);
  const reward: Bundle = { iron: ironFor(tier) };
  if (nextRandom(s) < 0.35) reward[pick(s, TRICKLE)] = randInt(s, 1, tier >= 5 ? 2 : 1) * REWARD_SCALE;
  scalePay("smithy", reward);
  const last = s.puzzle?.who;
  const who = pick(s, FOLK.filter((f) => f !== last));
  const ask = pick(s, ASKS);
  const plate = generatePlate(s, tier);
  s.puzzle = { ...plate, tier, who, ask, reward };
  // The brass goes on a rivet holding two links or more, so there is something to hold back.
  const brass = plate.rivets.flatMap((r, i) => (r.n >= 2 ? [i] : []));
  if ((s.stage ?? 1) >= BRASS_STAGE && brass.length && nextRandom(s) < BRASS_CHANCE) s.puzzle.brass = pick(s, brass);
  s.links = spansOf(plate).map(() => 0);
  s.moves = [];
}

export function newSmithy(seed: number, stage = 1): SmithyState {
  const s = { rngState: seed, stage, solved: 0, moves: [], links: [] } as unknown as SmithyState;
  makePuzzle(s);
  return s;
}

/** Hand in a finished order: returns its reward and sets out the next one, or null if not done yet. */
export function finishPuzzle(s: SmithyState): Bundle | null {
  if (!isSolved(s)) return null;
  const reward = s.puzzle.reward;
  s.solved++;
  makePuzzle(s);
  return reward;
}

// ---- Validation of saved data ----


function parsePlate(v: Record<string, unknown>): Plate | null {
  const { rows, cols, rivets } = v;
  if (!isInt(rows, 3, 12) || !isInt(cols, 3, 10) || !Array.isArray(rivets) || rivets.length < 2 || rivets.length > 40) return null;
  const seen = new Set<number>();
  const out: Rivet[] = [];
  for (const r of rivets as unknown[]) {
    if (typeof r !== "object" || r === null) return null;
    const { x, y, n } = r as Record<string, unknown>;
    if (!isInt(x, 0, cols - 1) || !isInt(y, 0, rows - 1) || !isInt(n, 1, 8) || seen.has(y * cols + x)) return null;
    seen.add(y * cols + x);
    out.push({ x, y, n });
  }
  return { rows, cols, rivets: out };
}

/**
 * Restore saved smithy state, or null if it is unusable. A damaged move
 * history is dropped (the plate is cleared), and a broken or unsolvable plate
 * is replaced by a fresh one, keeping the player's progress.
 */
export function parseSmithy(raw: unknown, stage = 1): SmithyState | null {
  if (typeof raw !== "object" || raw === null) return null;
  const r = raw as Record<string, unknown>;
  if (typeof r.rngState !== "number") return null;
  const solved = countOf(r, "solved");
  const s = { rngState: r.rngState | 0, stage, solved, moves: [], links: [] } as unknown as SmithyState;
  const p = (typeof r.puzzle === "object" && r.puzzle !== null ? r.puzzle : {}) as Record<string, unknown>;
  const plate = parsePlate(p);
  if (!plate || solveAll(plate, 1).list.length === 0) {
    makePuzzle(s);
    return s;
  }
  const tier = isInt(p.tier, 0, MAX_TIER) ? p.tier : 0;
  s.puzzle = {
    ...plate,
    tier,
    who: typeof p.who === "string" && p.who.length <= 24 ? p.who : pick(s, FOLK),
    ask: typeof p.ask === "string" && p.ask.length <= 40 ? p.ask : pick(s, ASKS),
    reward: parseBundle(p.reward),
  };
  if (!s.puzzle.reward.iron) s.puzzle.reward.iron = payOf("smithy", ironFor(tier));
  if (isInt(p.brass, 0, plate.rivets.length - 1)) s.puzzle.brass = p.brass;
  const n = spansOf(plate).length;
  s.links = new Array<number>(n).fill(0);
  // Replay the move history; it must only name real spans and end at the saved links.
  const moves = r.moves;
  if (Array.isArray(moves) && moves.every((m) => isInt(m, 0, n - 1))) {
    for (const m of moves as number[]) {
      if (!work(s, m)) {
        restart(s);
        break;
      }
    }
    const saved = r.links;
    if (!Array.isArray(saved) || saved.length !== n || saved.some((l, i) => l !== s.links[i])) restart(s);
  }
  return s;
}
