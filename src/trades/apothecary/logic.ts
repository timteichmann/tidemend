// SPDX-FileCopyrightText: 2026 Tim Teichmann
// SPDX-License-Identifier: AGPL-3.0-only
/**
 * Apothecary (liquid sort) rules, free of any rendering so they can be tested.
 *
 * A brew is a shelf of bottles holding up to CAPACITY units of coloured
 * liquid in layers. Pouring moves the top run of one colour from one bottle
 * into another, as far as it fits, if the target is empty or shows the same
 * colour on top. The brew is done when every bottle is empty or full of one
 * colour. There are no timers or move limits; undo and restart are free.
 *
 * Brews are generated from the RNG kept inside the state and are always
 * checked with the solver, so every brew can be finished. Each building stage
 * has its own recipe (see RECIPES): more colours, then only one spare bottle,
 * and shuffles that trap a careless player more often.
 *
 * From the second stage on, some brews have a drop of moonwater sleeping
 * under the liquid at the bottom of one bottle. It takes up no room. Empty
 * that bottle at any point in the brew and the drop is bottled, for a rare
 * tincture; the brew can be finished without it all the same. The bottle is
 * always one that can be emptied on the way to a finished brew.
 */
import { msg } from "../../engine/i18n";
import { REWARD_SCALE, type Bundle, type ResourceId, parseBundle } from "../../core/resources";
import { nextRandom, pick, type RngState } from "../../engine/rng";
import { clampStage } from "../../core/stages";
import { countOf, savedState } from "../saved";
import { payOf, scalePay } from "../pay";
import { orderReward, pickOther } from "../orders";

export const CAPACITY = 4;
export const MIN_COLORS = 3;
export const MAX_COLORS = 7;
/** Spare (empty) bottles a shelf starts with, at most. */
export const EMPTY_BOTTLES = 2;

/** A bottle lists its liquid from the bottom up, as colour indices. */
export type Bottle = number[];
/** A pour, as [from, to, units] so it stays small in saves. */
export type Move = [from: number, to: number, units: number];

/** Townsfolk who come by for remedies. */
export const PATRONS = ["Nell", "Bram", "Pip", "Marisol", "Odalys", "Tove", "Wynn", "Ada", "Kofi", "Ruth"] as const;

const REMEDIES = [
  msg("a calming draught"), msg("a cough syrup"), msg("a sea-sick tonic"), msg("a sleeping draught"), msg("a salve for sore hands"),
  msg("a warming cordial"), msg("a tonic for the nerves"), msg("a remedy for chills"), msg("a soothing balm"), msg("a fever tea"),
  msg("a draught for courage"), msg("an elixir of cheer"), msg("a drop for tired eyes"), msg("a sweet throat syrup"),
] as const;

/** Off-trade resources the apothecary yields as a trickle (soft interdependence). */
export const TRICKLE: readonly ResourceId[] = ["timber", "iron", "cloth", "fruit", "herbs", "goods"];

export interface Brew {
  patron: string;
  remedy: string;
  colors: number;
  reward: Bundle;
  /** The shelf as it was set out, for restarting. */
  start: Bottle[];
  /** The bottle with a drop of moonwater at its bottom, if this brew has one. */
  moon?: number;
}

export interface ApothecaryState extends RngState {
  brew: Brew;
  bottles: Bottle[];
  /** Pours made in this brew, for undo. */
  moves: Move[];
  /** Brews finished so far. */
  brewed: number;
  /** The building's stage (1..5), set by the scene; difficulty follows it (see RECIPES). */
  stage?: number;
  /** This brew's moonwater has been bottled. */
  moonGot?: true;
}

// ---- bottle helpers ----

export const top = (b: Bottle): number | undefined => b[b.length - 1];

/** Length of the run of one colour at the top of the bottle. */
function topRun(b: Bottle): number {
  const c = top(b);
  let n = 0;
  for (let i = b.length - 1; i >= 0 && b[i] === c; i--) n++;
  return n;
}

/** Full of a single colour. */
export function isComplete(b: Bottle): boolean {
  return b.length === CAPACITY && topRun(b) === CAPACITY;
}

export function isSolved(bottles: readonly Bottle[]): boolean {
  return bottles.every((b) => b.length === 0 || isComplete(b));
}

/** Units that would pour from `from` into `to` (0 if the pour is not allowed). */
export function pourAmount(bottles: readonly Bottle[], from: number, to: number): number {
  const a = bottles[from];
  const b = bottles[to];
  if (!a || !b || from === to || a.length === 0 || b.length >= CAPACITY) return 0;
  if (b.length > 0 && top(b) !== top(a)) return 0;
  return Math.min(topRun(a), CAPACITY - b.length);
}

function applyPour(bottles: Bottle[], from: number, to: number, n: number): void {
  const c = top(bottles[from]!)!;
  bottles[from]!.length -= n;
  for (let k = 0; k < n; k++) bottles[to]!.push(c);
}

/** Pour `from` into `to`. Returns the units moved, or 0 if not allowed. */
export function pour(s: ApothecaryState, from: number, to: number): number {
  const n = pourAmount(s.bottles, from, to);
  if (n === 0) return 0;
  applyPour(s.bottles, from, to, n);
  s.moves.push([from, to, n]);
  if (s.brew.moon === from && s.bottles[from]!.length === 0 && !s.moonGot) {
    s.moonGot = true;
  }
  return n;
}

// ---- moonwater ----

/** Building stage from which brews may have moonwater. */
export const MOON_STAGE = 2;
/** Chance that a brew has a drop of moonwater. */
export const MOON_CHANCE = 0.4;

/** What a bottled drop of moonwater pays: a rare tincture, worth more at later stages. */
export function moonPay(s: ApothecaryState): Bundle {
  return scalePay("apothecary", { tincture: (clampStage(s.stage) + 1) * REWARD_SCALE });
}

/** Is the drop still waiting in its bottle? */
export const moonWaiting = (s: ApothecaryState): boolean => s.brew.moon !== undefined && !s.moonGot;

/**
 * Can bottle `i` be emptied on the way to a finished brew? A search like
 * `solve`'s, until the bottle stands empty and the rest still solves.
 */
export function canEmpty(bottles: readonly Bottle[], i: number, limit = 20_000): boolean {
  const work = cloneShelf(bottles);
  const seen = new Set<string>();
  let budget = limit;
  const dfs = (): boolean => {
    if (work[i]!.length === 0) return solve(work) !== null;
    // Unlike `solve`, which bottle is which matters here.
    const key = work.map((b) => b.join("")).join("|");
    if (seen.has(key) || budget-- <= 0) return false;
    seen.add(key);
    for (const [from, to, n] of candidateMoves(work)) {
      applyPour(work, from, to, n);
      const ok = dfs();
      applyPour(work, to, from, n);
      if (ok) return true;
    }
    return false;
  };
  return dfs();
}

/** Take back the last pour. Returns it, or null if there is nothing to undo. */
export function undo(s: ApothecaryState): Move | null {
  const m = s.moves.pop();
  if (!m) return null;
  const [from, to, n] = m;
  applyPour(s.bottles, to, from, n);
  return m;
}

/** Put the shelf back as it was set out. */
export function restart(s: ApothecaryState): void {
  s.bottles = cloneShelf(s.brew.start);
  s.moves = [];
}

export const cloneShelf = (bottles: readonly Bottle[]): Bottle[] => bottles.map((b) => [...b]);

/** Any legal pour at all (stuck shelves have none). */
export function hasMoves(bottles: readonly Bottle[]): boolean {
  for (let a = 0; a < bottles.length; a++) for (let b = 0; b < bottles.length; b++) if (pourAmount(bottles, a, b) > 0) return true;
  return false;
}

// ---- solver ----

/** Order-independent key: two shelves with the same bottles in any order are the same position. */
function keyOf(bottles: readonly Bottle[]): string {
  return bottles.map((b) => b.join("")).sort().join("|");
}

/** Pours worth trying from this position, most promising first. */
function candidateMoves(bottles: readonly Bottle[]): Move[] {
  const good: Move[] = [];
  const rest: Move[] = [];
  for (let from = 0; from < bottles.length; from++) {
    const a = bottles[from]!;
    if (a.length === 0 || isComplete(a)) continue;
    const run = topRun(a);
    let triedEmpty = false;
    for (let to = 0; to < bottles.length; to++) {
      const b = bottles[to]!;
      const n = pourAmount(bottles, from, to);
      if (n === 0) continue;
      if (b.length === 0) {
        // Moving a single-colour bottle into an empty one changes nothing; and all empties are alike.
        if (run === a.length || triedEmpty) continue;
        triedEmpty = true;
        rest.push([from, to, n]);
      } else if (n === run) {
        good.push([from, to, n]);
      } else {
        rest.push([from, to, n]);
      }
    }
  }
  return good.concat(rest);
}

/**
 * Find a sequence of pours that solves the shelf (depth-first with a visited
 * set and pruning). Not necessarily the shortest. Returns null if there is no
 * solution or the search gives up after `limit` positions.
 */
export function solve(bottles: readonly Bottle[], limit = 60_000): Move[] | null {
  const work = cloneShelf(bottles);
  const seen = new Set<string>();
  const path: Move[] = [];
  let budget = limit;
  const dfs = (): boolean => {
    if (isSolved(work)) return true;
    const key = keyOf(work);
    if (seen.has(key) || budget-- <= 0) return false;
    seen.add(key);
    for (const m of candidateMoves(work)) {
      const [from, to, n] = m;
      applyPour(work, from, to, n);
      path.push(m);
      if (dfs()) return true;
      path.pop();
      applyPour(work, to, from, n);
    }
    return false;
  };
  return dfs() ? path : null;
}

/**
 * The way the last hint found, by shelf (bottles in place, as pours name
 * them). Following hints walks it to the end: a fresh search from the next
 * shelf may start by pouring straight back, and hints would go round in a
 * circle.
 */
const plan = new Map<string, Move>();
const placeKey = (bottles: readonly Bottle[]): string => bottles.map((b) => b.join("")).join("|");

/** A pour that still leads to a solution, or null if the shelf is stuck (undo helps then). */
export function hint(s: ApothecaryState): Move | null {
  const planned = plan.get(placeKey(s.bottles));
  if (planned) return planned;
  const sol = solve(s.bottles);
  if (!sol) return null;
  plan.clear();
  const work = cloneShelf(s.bottles);
  for (const m of sol) {
    plan.set(placeKey(work), m);
    applyPour(work, m[0], m[1], m[2]);
  }
  return sol[0] ?? null;
}

// ---- generation ----

/** Number of single-colour runs on the shelf: a rough measure of how mixed it is. */
function runCount(bottles: readonly Bottle[]): number {
  let n = 0;
  for (const b of bottles) b.forEach((c, i) => (i === 0 || b[i - 1] !== c ? n++ : 0));
  return n;
}

/** Where on the old progress ramp (brews finished) each building stage was reached, for moving old saves over. */
export const STAGE_AT: readonly number[] = [0, 2, 4, 6, 8];

/** How the brews of one building stage are made. */
interface Recipe {
  colors: number;
  /** Empty bottles on the shelf besides the `colors` full ones. */
  spares: number;
  /** Share of careless playouts (see playout) that should get stuck on the shelf. */
  stuck: number;
  /** Tinctures paid, before REWARD_SCALE. */
  tincture: number;
}

/**
 * The recipe at each building stage. Never more than nine bottles, so they
 * stay large on screen: past seven colours it gets harder by taking a spare
 * bottle away instead. Each stage pays what it did before.
 */
export const RECIPES: readonly Recipe[] = [
  { colors: 5, spares: 2, stuck: 0.25, tincture: 3 },
  { colors: 6, spares: 2, stuck: 0.45, tincture: 4 },
  { colors: 7, spares: 2, stuck: 0.65, tincture: 6 },
  { colors: 6, spares: 1, stuck: 0.9, tincture: 7 },
  { colors: 7, spares: 1, stuck: 0.95, tincture: 8 },
];

/** The recipe for the next brew at the apothecary's stage; now and then the stage below's, for a breather. */
function recipeFor(s: ApothecaryState): Recipe {
  const k = clampStage(s.stage) - 1;
  if (k >= 3 && nextRandom(s) < 0.15) return RECIPES[k - 1]!;
  return RECIPES[k]!;
}

/** Too easy: a bottle already nearly sorted, or too few colour changes. */
export function isTrivial(bottles: readonly Bottle[], colors: number): boolean {
  if (bottles.some((b) => b.some((c, i) => i >= 2 && b[i - 1] === c && b[i - 2] === c))) return true;
  return runCount(bottles) < colors * 3 - 1;
}

/**
 * A careless player: pours at random, mostly stacking onto the same colour,
 * never back to a shelf seen before, and with no look ahead. Returns whether
 * it finished the brew; shelves that often trap it need real planning.
 */
export function playout(bottles: readonly Bottle[], rng: RngState): boolean {
  const work = cloneShelf(bottles);
  const seen = new Set<string>();
  // The same string as work.map((b) => b.join("")).join("|"), without the arrays: asked for every pour tried.
  const key = () => {
    let k = "";
    for (let i = 0; i < work.length; i++) {
      if (i) k += "|";
      for (const c of work[i]!) k += c;
    }
    return k;
  };
  for (let step = 0; step < 200; step++) {
    if (isSolved(work)) return true;
    seen.add(key());
    const stack: Move[] = [];
    const other: Move[] = [];
    for (let from = 0; from < work.length; from++) {
      const a = work[from]!;
      if (a.length === 0 || isComplete(a)) continue;
      for (let to = 0; to < work.length; to++) {
        const n = pourAmount(work, from, to);
        if (n === 0 || (work[to]!.length === 0 && topRun(a) === a.length)) continue;
        applyPour(work, from, to, n);
        const fresh = !seen.has(key());
        applyPour(work, to, from, n);
        if (fresh) (work[to]!.length > 0 ? stack : other).push([from, to, n]);
      }
    }
    const pool = stack.length > 0 && nextRandom(rng) < 0.85 ? stack : stack.concat(other);
    if (pool.length === 0) return false;
    const [from, to, n] = pool[Math.floor(nextRandom(rng) * pool.length)]!;
    applyPour(work, from, to, n);
  }
  return false;
}

const PLAYOUTS = 24;

/** Share of careless playouts that get stuck on this shelf. */
export function stuckShare(bottles: readonly Bottle[], rng: RngState): number {
  let stuck = 0;
  for (let k = 0; k < PLAYOUTS; k++) if (!playout(bottles, rng)) stuck++;
  return stuck / PLAYOUTS;
}

/** Shuffled shelves tried before settling for the hardest solvable one seen. */
const SHUFFLES = 400;

/**
 * Shuffle `colors` x CAPACITY units into `colors` bottles plus `spares` empty
 * ones: solvable, not trivial, and stuck on by at least `stuck` of careless
 * playouts (or the hardest of many tries if none is).
 */
export function generateShelf(rng: RngState, colors: number, spares = EMPTY_BOTTLES, stuck = 0): Bottle[] {
  let best: Bottle[] | null = null;
  let bestStuck = -1;
  for (let tries = 0; ; tries++) {
    const units: number[] = [];
    for (let c = 0; c < colors; c++) for (let k = 0; k < CAPACITY; k++) units.push(c);
    for (let i = units.length - 1; i > 0; i--) {
      const j = Math.floor(nextRandom(rng) * (i + 1));
      [units[i], units[j]] = [units[j]!, units[i]!];
    }
    const shelf: Bottle[] = [];
    for (let b = 0; b < colors; b++) shelf.push(units.slice(b * CAPACITY, (b + 1) * CAPACITY));
    for (let e = 0; e < spares; e++) shelf.push([]);
    if (tries < 200 && isTrivial(shelf, colors)) continue;
    if (!solve(shelf)) continue;
    if (stuck <= 0) return shelf;
    const share = stuckShare(shelf, rng);
    if (share >= stuck) return shelf;
    if (share > bestStuck) [best, bestStuck] = [shelf, share];
    if (tries >= SHUFFLES) return best!;
  }
}

/** Tinctures paid for a brew of `colors` colours in saves from before recipes: 15 for 3, 40 for 7. */
export function tinctureFor(colors: number): number {
  return Math.round(3 + ((colors - MIN_COLORS) * 5) / (MAX_COLORS - MIN_COLORS)) * REWARD_SCALE;
}

export function makeBrew(s: ApothecaryState): void {
  const recipe = recipeFor(s);
  const { colors } = recipe;
  const reward = orderReward(s, "apothecary", { tincture: recipe.tincture * REWARD_SCALE }, TRICKLE, recipe.tincture >= 6 ? 2 : 1);
  const patron = pickOther(s, PATRONS, s.brew?.patron);
  const remedy = pick(s, REMEDIES);
  const start = generateShelf(s, colors, recipe.spares, recipe.stuck);
  s.brew = { patron, remedy, colors, reward, start };
  s.bottles = cloneShelf(start);
  s.moves = [];
  delete s.moonGot;
  if (clampStage(s.stage) >= MOON_STAGE && nextRandom(s) < MOON_CHANCE) {
    const options = start.flatMap((b, i) => (b.length > 0 && canEmpty(start, i) ? [i] : []));
    if (options.length) s.brew.moon = pick(s, options);
  }
}

export function newApothecary(seed: number, stage = 1): ApothecaryState {
  const s = { rngState: seed, stage, brewed: 0, moves: [], bottles: [] } as unknown as ApothecaryState;
  makeBrew(s);
  return s;
}

/** Hand in a solved brew: returns its reward and sets out the next one, or null if not solved yet. */
export function finishBrew(s: ApothecaryState): Bundle | null {
  if (!isSolved(s.bottles)) return null;
  const reward = s.brew.reward;
  s.brewed++;
  makeBrew(s);
  return reward;
}

// ---- Validation of saved data ----

function parseShelf(v: unknown, colors: number): Bottle[] | null {
  // Shelves set out before recipes always had two spare bottles; now some have one.
  if (!Array.isArray(v) || v.length <= colors || v.length > colors + EMPTY_BOTTLES) return null;
  const count = new Array<number>(colors).fill(0);
  const out: Bottle[] = [];
  for (const b of v) {
    if (!Array.isArray(b) || b.length > CAPACITY) return null;
    for (const c of b) {
      if (typeof c !== "number" || !Number.isInteger(c) || c < 0 || c >= colors) return null;
      count[c]!++;
    }
    out.push([...(b as number[])]);
  }
  return count.every((n) => n === CAPACITY) ? out : null;
}

/** Replay `moves` from `start`; null if any of them is not a legal pour. */
function replay(start: Bottle[], moves: unknown): { bottles: Bottle[]; moves: Move[] } | null {
  if (!Array.isArray(moves)) return null;
  const bottles = cloneShelf(start);
  const out: Move[] = [];
  for (const m of moves) {
    if (!Array.isArray(m) || m.length !== 3) return null;
    const [from, to, n] = m as unknown[];
    if (typeof from !== "number" || typeof to !== "number" || typeof n !== "number") return null;
    const can = pourAmount(bottles, from, to);
    if (can === 0 || n !== can) return null;
    applyPour(bottles, from, to, n);
    out.push([from, to, n]);
  }
  return { bottles, moves: out };
}

/**
 * Restore saved apothecary state, or null if it is unusable. A damaged shelf
 * is rebuilt from the brew's start (or a fresh brew is set out), keeping the
 * player's progress in `brewed`.
 */
export function parseApothecary(raw: unknown, stage = 1): ApothecaryState | null {
  const r = savedState(raw);
  if (!r) return null;
  const brewed = countOf(r, "brewed");
  const s = { rngState: r.rngState | 0, stage, brewed, moves: [], bottles: [] } as unknown as ApothecaryState;
  const b = (typeof r.brew === "object" && r.brew !== null ? r.brew : {}) as Record<string, unknown>;
  const colors = b.colors;
  const start = typeof colors === "number" && Number.isInteger(colors) && colors >= MIN_COLORS && colors <= MAX_COLORS ? parseShelf(b.start, colors) : null;
  if (!start || !solve(start)) {
    makeBrew(s);
    return s;
  }
  s.brew = {
    patron: typeof b.patron === "string" && b.patron.length <= 12 ? b.patron : pick(s, PATRONS),
    remedy: typeof b.remedy === "string" && b.remedy.length <= 30 ? b.remedy : pick(s, REMEDIES),
    colors: colors as number,
    reward: parseBundle(b.reward),
    start,
  };
  if (typeof b.moon === "number" && Number.isInteger(b.moon) && start[b.moon] !== undefined && start[b.moon]!.length > 0) s.brew.moon = b.moon;
  if (r.moonGot === true && s.brew.moon !== undefined) s.moonGot = true;
  if (!s.brew.reward.tincture) s.brew.reward.tincture = payOf("apothecary", tinctureFor(s.brew.colors));
  const played = replay(start, r.moves);
  const saved = parseShelf(r.bottles, s.brew.colors);
  if (played && saved && JSON.stringify(played.bottles) === JSON.stringify(saved)) {
    s.bottles = played.bottles;
    s.moves = played.moves;
  } else {
    restart(s);
  }
  return s;
}
