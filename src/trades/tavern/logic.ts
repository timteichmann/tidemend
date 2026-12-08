// SPDX-FileCopyrightText: 2026 Tim Teichmann
// SPDX-License-Identifier: AGPL-3.0-only
/**
 * Tavern (card patience) rules, free of any rendering so they can be tested.
 *
 * The Tavern plays "Tideturn" with its own deck: four harbour suits (shells,
 * anchors, fish and lanterns), ranks 1 to 13 (shown as A, 2-10, J, Q, K).
 * A deal lays cards out on the table in overlapping rows; a card is covered
 * while a card in the row below overlaps it. Every card on the table lies
 * face up, so a deal can be planned like a puzzle.
 *
 * Tapping an uncovered card whose rank is one higher or one lower than the
 * top of the discard pile moves it there (King and Ace count as neighbours).
 * Tapping the stock turns its next card onto the discard pile. Clearing the
 * table finishes the deal. When the stock is empty and nothing fits, the
 * round simply ends: the cards cleared still pay a little, and the deal can
 * be tried again. Undo and restart are free.
 *
 * Deals are built backwards from a solution, so every deal can be cleared:
 * the generator walks the table in a random order that only ever takes
 * uncovered cards, hands out ranks one up or down from the current top, and
 * turns a stock card whenever it breaks a run. A few spare stock cards are
 * shuffled in as slack. Harder deals are re-rolled until a naive "play the
 * first card that fits" strategy fails on them, so they need some thought.
 *
 * From the second stage on, some deals have the patron's lucky coin on a
 * table card. Play that card without turning the stock between uncovering it
 * and playing it, and the coin is yours, for extra tinctures; the deal is
 * cleared without it too. The coin only goes on a card the deal's own
 * solution plays that way, so it can always be had.
 */
import { msg } from "../../engine/i18n";
import { REWARD_SCALE, type Bundle, type ResourceId, parseBundle } from "../../core/resources";
import { nextRandom, pick, randInt, type RngState } from "../../engine/rng";
import { rampAt } from "../stage";
import { countOf } from "../saved";
import { payOf, scalePay } from "../pay";
import { pickOther } from "../orders";

export const SUITS = 4;
export const RANKS = 13;
export const DECK = SUITS * RANKS;
/** Move code for turning a stock card (any other move is a table slot index). */
export const DRAW = -1;

/** A card is a number 0..51: suit * 13 + (rank - 1). */
export type Card = number;
export const rankOf = (c: Card): number => (c % RANKS) + 1;
export const suitOf = (c: Card): number => Math.floor(c / RANKS);
export const cardOf = (suit: number, rank: number): Card => suit * RANKS + rank - 1;

/** Neighbouring ranks, with King and Ace wrapping round. */
export function adjacent(a: number, b: number): boolean {
  const d = Math.abs(a - b);
  return d === 1 || d === RANKS - 1;
}

// ---- layouts ----

export interface Slot {
  /** Column in half cards (a card covers col..col+1) and row. */
  col: number;
  row: number;
}

export interface Layout {
  name: string;
  slots: Slot[];
  /** For every slot, the slots that cover it (overlapping cards one row down). */
  coveredBy: number[][];
}

/** Table width in half cards: cards start in columns 0..16, so at most nine side by side. */
export const COLS = 18;

export function layout(name: string, rows: readonly string[]): Layout {
  const slots: Slot[] = [];
  rows.forEach((r, row) => {
    for (let col = 0; col < r.length; col++) if (r[col] === "x") slots.push({ col, row });
  });
  const coveredBy = slots.map((a) =>
    slots.flatMap((b, j) => (b.row === a.row + 1 && Math.abs(b.col - a.col) <= 1 ? [j] : [])),
  );
  return { name, slots, coveredBy };
}

/** Table shapes named after things around the cove, smallest first. */
export const LAYOUTS: readonly Layout[] = [
  layout(msg("Three Mugs"), [
    "..x.....x.....x..",
    ".x.x...x.x...x.x.",
    "..x.....x.....x..",
  ]),
  layout(msg("Rowboat"), [
    "...x.x.x.x.x.x...",
    "....x.x.x.x.x....",
    ".....x.x.x.x.....",
  ]),
  layout(msg("Gull"), [
    "x.x...........x.x",
    ".x.x.........x.x.",
    "...x.x.....x.x...",
    ".....x.x.x.x.....",
  ]),
  layout(msg("Lighthouse"), [
    ".......x.x.......",
    "........x........",
    ".......x.x.......",
    "......x.x.x......",
    ".......x.x.......",
    "......x.x.x......",
    ".....x.x.x.x.....",
  ]),
  layout(msg("Anchor"), [
    "........x........",
    ".......x.x.......",
    "........x........",
    "..x.....x.....x..",
    "...x...x.x...x...",
    "....x.x...x.x....",
    "......x.x.x......",
  ]),
  layout(msg("Twin Taps"), [
    "...x.........x...",
    "..x.x.......x.x..",
    ".x.x.x.....x.x.x.",
    "x.x.x.x.x.x.x.x.x",
  ]),
  layout(msg("Keg"), [
    "....x.x.x.x.x....",
    "...x.x.x.x.x.x...",
    "...x.x.x.x.x.x...",
    "....x.x.x.x.x....",
  ]),
  layout(msg("Harbour Wall"), [
    "x.x.x.x.x.x.x.x.x",
    ".x.x.x.x.x.x.x.x.",
    "x.x.x.x.x.x.x.x.x",
  ]),
  layout(msg("Galleon"), [
    "....x...x...x....",
    "....x...x...x....",
    "...x.x.x.x.x.x...",
    "..x.x.x.x.x.x.x..",
    ".x.x.x.x.x.x.x.x.",
  ]),
];

// ---- difficulty ----

export interface Tier {
  /** Deals solved before this tier starts. */
  from: number;
  layouts: readonly number[];
  /** Cards one run of the built-in solution plays, before it turns the stock. */
  run: readonly [min: number, max: number];
  /** Spare stock cards on top of the ones the solution needs. */
  slack: number;
  /**
   * Harder deals are re-rolled while more than this share of random
   * playouts clear them (1 turns the check off), and from `luck` 0.4 down
   * also while a naive "first card that fits" player does.
   */
  luck: number;
  tincture: number;
}

/** A gentle ramp: bigger tables, longer runs, less slack in the stock. */
export const TIERS: readonly Tier[] = [
  { from: 0, layouts: [0], run: [1, 3], slack: 5, luck: 1, tincture: 3 },
  { from: 1, layouts: [0, 1], run: [2, 3], slack: 4, luck: 1, tincture: 3 },
  { from: 2, layouts: [1, 2, 3], run: [2, 4], slack: 4, luck: 0.75, tincture: 4 },
  { from: 4, layouts: [2, 3, 4], run: [2, 4], slack: 3, luck: 0.5, tincture: 5 },
  { from: 6, layouts: [4, 5, 6], run: [2, 5], slack: 3, luck: 0.35, tincture: 6 },
  { from: 9, layouts: [5, 6, 7, 8], run: [3, 5], slack: 2, luck: 0.2, tincture: 7 },
  { from: 13, layouts: [6, 7, 8], run: [3, 6], slack: 1, luck: 0.1, tincture: 8 },
];

/** Where on the old progress ramp (deals solved) each building stage plays: tiers 0, 2, 3, 5 and the last. */
export const STAGE_AT: readonly number[] = [0, 2, 4, 9, 13];

/** The tier `solved` deals reached on the old progress ramp. */
export function tierIndexFor(solved: number): number {
  let t = 0;
  TIERS.forEach((tier, i) => (solved >= tier.from ? (t = i) : 0));
  return t;
}

// ---- state ----

/** Townsfolk who drop in for a drink, and what they order. */
export const PATRONS = ["Nell", "Bram", "Pip", "Marisol", "Odalys", "Tove", "Wynn", "Ada", "Kofi", "Ruth", "Hale", "Isolde"] as const;

export const ORDERS = [
  msg("a mug of hot cider"), msg("a sloe cordial"), msg("a round for the crew"), msg("a ginger brew"), msg("a honey mead"),
  msg("a nip of plum cordial"), msg("a warm spiced punch"), msg("an elderflower fizz"), msg("a pot of nettle beer"),
  msg("a cup of mulled wine"), msg("a blackberry shrub"), msg("a toast to the tide"),
] as const;

/** Off-trade resources the tavern yields as a trickle (soft interdependence). */
export const TRICKLE: readonly ResourceId[] = ["timber", "iron", "cloth", "fruit", "herbs", "goods", "fish"];

export interface Deal {
  layout: number;
  tier: number;
  /** Card in each table slot. */
  table: Card[];
  /** The stock, in the order it is turned. */
  stock: Card[];
  /** The first card on the discard pile. */
  start: Card;
  /** One way to clear the table (kept for hints and to check saved deals). */
  solution: number[];
  patron: string;
  order: string;
  /** Paid in full for clearing the table; `bonus` tinctures of it only for a full clear. */
  reward: Bundle;
  bonus: number;
  /** The slot whose card carries the lucky coin, on some deals from the second stage on. */
  coin?: number;
}

export interface TavernState extends RngState {
  deal: Deal;
  /** Moves made in this deal: a slot index or DRAW. Undo pops them. */
  moves: number[];
  /** Deals cleared. */
  solved: number;
  /** The building's stage (1..5), set by the scene; difficulty follows it (see STAGE_AT). */
  stage?: number;
  /** Deals finished either way. */
  rounds: number;
}

/** The table as it stands after some moves. */
export interface Board {
  removed: boolean[];
  /** Stock cards turned so far. */
  drawn: number;
  /** Discard pile, bottom first. */
  pile: Card[];
}

export const topOf = (b: Board): Card => b.pile[b.pile.length - 1]!;

export function isUncovered(l: Layout, b: Board, slot: number): boolean {
  return !b.removed[slot] && l.coveredBy[slot]!.every((j) => b.removed[j]);
}

function canPlayOn(d: Deal, b: Board, slot: number): boolean {
  const l = LAYOUTS[d.layout]!;
  if (slot < 0 || slot >= l.slots.length || !isUncovered(l, b, slot)) return false;
  return adjacent(rankOf(d.table[slot]!), rankOf(topOf(b)));
}

/** Apply one move to a board; false (and no change) if it is not legal. */
function step(d: Deal, b: Board, m: number): boolean {
  if (m === DRAW) {
    if (b.drawn >= d.stock.length) return false;
    b.pile.push(d.stock[b.drawn++]!);
    return true;
  }
  if (!Number.isInteger(m) || !canPlayOn(d, b, m)) return false;
  b.removed[m] = true;
  b.pile.push(d.table[m]!);
  return true;
}

/** Play `moves` from the start of the deal; null if any of them is illegal. */
export function replay(d: Deal, moves: readonly number[]): Board | null {
  const b: Board = { removed: d.table.map(() => false), drawn: 0, pile: [d.start] };
  for (const m of moves) if (!step(d, b, m)) return null;
  return b;
}

export function board(s: TavernState): Board {
  return replay(s.deal, s.moves)!;
}

export function canPlay(s: TavernState, slot: number): boolean {
  return canPlayOn(s.deal, board(s), slot);
}

/** Every slot that could be played right now. */
export function playable(s: TavernState): number[] {
  const b = board(s);
  return s.deal.table.flatMap((_, i) => (canPlayOn(s.deal, b, i) ? [i] : []));
}

export const clearedCount = (b: Board): number => b.removed.filter(Boolean).length;
export const isCleared = (b: Board): boolean => b.removed.every(Boolean);

/** Nothing left to do: the stock is empty and no card fits (and the table is not clear). */
export function isOut(s: TavernState): boolean {
  const b = board(s);
  return !isCleared(b) && b.drawn >= s.deal.stock.length && playable(s).length === 0;
}

/** Move a table card to the discard pile. Returns false if it does not fit. */
export function play(s: TavernState, slot: number): boolean {
  if (!canPlay(s, slot)) return false;
  s.moves.push(slot);
  return true;
}

/** Turn the next stock card. Returns false if the stock is empty. */
export function draw(s: TavernState): boolean {
  if (board(s).drawn >= s.deal.stock.length) return false;
  s.moves.push(DRAW);
  return true;
}

/** Take back the last move. Returns it, or null if there is nothing to undo. */
export function undo(s: TavernState): number | null {
  return s.moves.pop() ?? null;
}

export function restart(s: TavernState): void {
  s.moves = [];
}

// ---- the lucky coin (all three tables) ----

/** Building stage from which deals may have a lucky coin. */
export const COIN_STAGE = 2;
/** Chance that a deal has one. */
export const COIN_CHANCE = 0.4;

/** What the lucky coin pays at any table: a few tinctures, more on harder deals. */
export function coinPay(tier: number): Bundle {
  return scalePay("tavern", { tincture: (2 + Math.ceil(tier / 2)) * REWARD_SCALE });
}

/**
 * How the coin stands after `moves`: "won" once its card was played with no
 * stock turned since it was uncovered, "lost" once that can no longer be,
 * else "open". Null if the deal has no coin or the moves are not legal.
 */
export function coinState(d: Deal, moves: readonly number[]): "won" | "lost" | "open" | null {
  const c = d.coin;
  if (c === undefined) return null;
  const l = LAYOUTS[d.layout]!;
  const b: Board = { removed: d.table.map(() => false), drawn: 0, pile: [d.start] };
  let clean = isUncovered(l, b, c);
  for (const m of moves) {
    const open = isUncovered(l, b, c);
    if (!step(d, b, m)) return null;
    if (m === c) return clean ? "won" : "lost";
    if (m === DRAW && open) clean = false;
    else if (!open && isUncovered(l, b, c)) clean = true;
  }
  return clean || !isUncovered(l, b, c) ? "open" : "lost";
}

/** Whether `moves` won the coin. */
export const coinWon = (d: Deal, moves: readonly number[]): boolean => coinState(d, moves) === "won";

/** The coin's pay if this round won it, or null. Call once, before the deal is handed in. */
export function takeCoin(s: TavernState): Bundle | null {
  return coinWon(s.deal, s.moves) ? coinPay(s.deal.tier) : null;
}

/** A slot for the coin: one the solution plays without a stock turn since uncovering it, covered at the start where possible. */
function pickCoin(rng: RngState, d: Deal): number | null {
  const l = LAYOUTS[d.layout]!;
  const start: Board = { removed: d.table.map(() => false), drawn: 0, pile: [d.start] };
  const ok = d.table.map((_, i) => i).filter((i) => coinWon({ ...d, coin: i }, d.solution));
  const covered = ok.filter((i) => !isUncovered(l, start, i));
  const from = covered.length ? covered : ok;
  return from.length ? pick(rng, from) : null;
}

// ---- solver ----

interface Packed {
  ranks: number[];
  cover: number[];
  stock: number[];
  full: number;
}

function pack(d: Deal): Packed {
  const l = LAYOUTS[d.layout]!;
  return {
    ranks: d.table.map(rankOf),
    cover: l.coveredBy.map((js) => js.reduce((m, j) => m | (1 << j), 0)),
    stock: d.stock.map(rankOf),
    full: (1 << d.table.length) - 1,
  };
}

/**
 * Find moves that clear the table from the given board (depth-first over
 * removed cards, stock position and top rank, remembering dead ends). Card
 * plays are tried before turning the stock. Returns null if the table
 * cannot be cleared or the search gives up after `limit` positions.
 */
export function solveFrom(d: Deal, b: Board, limit = 150_000): number[] | null {
  const p = pack(d);
  const n = p.ranks.length;
  let mask = 0;
  b.removed.forEach((r, i) => (r ? (mask |= 1 << i) : 0));
  const dead = new Set<number>();
  const path: number[] = [];
  let budget = limit;
  const dfs = (mask: number, drawn: number, top: number): boolean => {
    if (mask === p.full) return true;
    const key = (mask * 64 + drawn) * 16 + top;
    if (dead.has(key) || budget-- <= 0) return false;
    for (let i = 0; i < n; i++) {
      if (mask & (1 << i) || p.cover[i]! & ~mask || !adjacent(p.ranks[i]!, top)) continue;
      path.push(i);
      if (dfs(mask | (1 << i), drawn, p.ranks[i]!)) return true;
      path.pop();
    }
    if (drawn < p.stock.length) {
      path.push(DRAW);
      if (dfs(mask, drawn + 1, p.stock[drawn]!)) return true;
      path.pop();
    }
    if (budget > 0) dead.add(key);
    return false;
  };
  return dfs(mask, b.drawn, rankOf(topOf(b))) ? path : null;
}

/**
 * The next move toward a clear table: the stored solution while the player
 * follows it, otherwise a fresh search. Null if the table cannot be cleared
 * from here (undo helps then).
 */
export function hint(s: TavernState): number | null {
  const sol = s.deal.solution;
  if (s.moves.length < sol.length && s.moves.every((m, i) => m === sol[i])) return sol[s.moves.length]!;
  return solveFrom(s.deal, board(s))?.[0] ?? null;
}

/**
 * Plays greedily without looking ahead: the first card that fits (in slot
 * order, or the one that uncovers most when `smart`), else the stock. True if
 * that clears the table, i.e. the deal needs no planning.
 */
export function greedyClears(d: Deal, smart = false): boolean {
  const l = LAYOUTS[d.layout]!;
  const b = replay(d, [])!;
  for (;;) {
    if (isCleared(b)) return true;
    let best = -1;
    let bestScore = -1;
    for (let i = 0; i < d.table.length; i++) {
      if (!canPlayOn(d, b, i)) continue;
      // Cards that free others look best to a hasty player.
      const score = smart ? l.coveredBy.filter((js, k) => !b.removed[k] && js.includes(i)).length : 0;
      if (score > bestScore) [best, bestScore] = [i, score];
    }
    if (best >= 0) step(d, b, best);
    else if (!step(d, b, DRAW)) return false;
  }
}

/**
 * Share of `trials` random playouts (any card that fits, the stock only when
 * nothing does) that clear the table: how far luck alone gets you.
 */
export function luckShare(d: Deal, trials: number, rng: RngState): number {
  const p = pack(d);
  const n = p.ranks.length;
  let wins = 0;
  const open: number[] = [];
  for (let t = 0; t < trials; t++) {
    let mask = 0;
    let drawn = 0;
    let top = rankOf(d.start);
    for (;;) {
      open.length = 0;
      for (let i = 0; i < n; i++) if (!(mask & (1 << i)) && !(p.cover[i]! & ~mask) && adjacent(p.ranks[i]!, top)) open.push(i);
      if (open.length > 0) {
        const i = open[Math.floor(nextRandom(rng) * open.length)]!;
        mask |= 1 << i;
        top = p.ranks[i]!;
      } else if (drawn < p.stock.length) {
        top = p.stock[drawn++]!;
      } else break;
    }
    if (mask === p.full) wins++;
  }
  return wins / trials;
}

// ---- generation ----

/**
 * Build a deal backwards from a solution (see the file comment). Returns the
 * cards and the solution. Each card appears at most once in the deal.
 */
export function buildDeal(rng: RngState, layoutIndex: number, run: readonly [number, number], slack: number) {
  const l = LAYOUTS[layoutIndex]!;
  const n = l.slots.length;
  const used = new Set<Card>();
  /** Take an unused card of this rank (random suit), or null if all four are out. */
  const take = (rank: number): Card | null => {
    const free = [0, 1, 2, 3].filter((s) => !used.has(cardOf(s, rank)));
    if (free.length === 0) return null;
    const c = cardOf(pick(rng, free), rank);
    used.add(c);
    return c;
  };
  const anyRank = (): number => {
    const free: number[] = [];
    for (let r = 1; r <= RANKS; r++) if ([0, 1, 2, 3].some((s) => !used.has(cardOf(s, r)))) free.push(r);
    return pick(rng, free);
  };
  const wrap = (r: number) => ((r - 1 + RANKS) % RANKS) + 1;

  const table: Card[] = new Array<Card>(n).fill(-1);
  const removed = new Array<boolean>(n).fill(false);
  const draws: Card[] = [];
  const solution: number[] = [];
  const start = take(randInt(rng, 1, RANKS))!;
  let top = rankOf(start);
  let left = n;
  while (left > 0) {
    const len = randInt(rng, run[0], run[1]);
    for (let k = 0; k < len && left > 0; k++) {
      const open = l.slots.flatMap((_, i) => (!removed[i] && l.coveredBy[i]!.every((j) => removed[j]) ? [i] : []));
      const up = nextRandom(rng) < 0.5;
      const choices = up ? [wrap(top + 1), wrap(top - 1)] : [wrap(top - 1), wrap(top + 1)];
      let card: Card | null = null;
      for (const r of choices) if ((card = take(r)) !== null) break;
      if (card === null) break;
      const slot = pick(rng, open);
      table[slot] = card;
      removed[slot] = true;
      solution.push(slot);
      top = rankOf(card);
      left--;
    }
    if (left > 0) {
      const c = take(anyRank())!;
      draws.push(c);
      solution.push(DRAW);
      top = rankOf(c);
    }
  }
  // Spare cards go anywhere in the stock; the solution simply turns past them.
  const stock = [...draws];
  for (let k = 0; k < slack; k++) {
    const at = randInt(rng, 0, stock.length);
    stock.splice(at, 0, take(anyRank())!);
    // The solution turns this card just before the stock card that now follows
    // it. Cards slipped in after the last needed one are never turned at all.
    let seen = 0;
    for (let i = 0; i < solution.length; i++) {
      if (solution[i] !== DRAW) continue;
      if (seen++ === at) {
        solution.splice(i, 0, DRAW);
        break;
      }
    }
  }
  return { table, stock, start, solution };
}

/** Tinctures for a deal of this tier (15 for the easiest, 40 for the hardest), and how many are the clear bonus. */
export function tinctureFor(tier: number): { tincture: number; bonus: number } {
  const tincture = TIERS[Math.max(0, Math.min(TIERS.length - 1, tier))]!.tincture;
  return { tincture: payOf("tavern", tincture * REWARD_SCALE), bonus: payOf("tavern", Math.ceil(tincture * 0.4) * REWARD_SCALE) };
}

/** What a round pays when it ends with `cleared` of `total` cards gone, without a clear. */
export function partialReward(d: Deal, cleared: number): Bundle {
  const per = (d.reward.tincture ?? 0) - d.bonus;
  const n = Math.floor((per * cleared) / d.table.length);
  return n > 0 ? { tincture: n } : {};
}

export function makeDeal(s: TavernState): void {
  let tier = tierIndexFor(rampAt(STAGE_AT, s.stage));
  // Now and then an easier deal for a breather.
  if (tier >= 4 && nextRandom(s) < 0.15) tier--;
  const t = TIERS[tier]!;
  const lastLayout = s.deal?.layout;
  const options = t.layouts.length > 1 ? t.layouts.filter((i) => i !== lastLayout) : t.layouts;
  const layoutIndex = pick(s, options);
  let built = buildDeal(s, layoutIndex, t.run, t.slack);
  // Keep the deal whose outcome depends least on luck if none passes in time.
  let best = built;
  let bestLuck = 2;
  for (let tries = 0; t.luck < 1 && tries < 30; tries++) {
    const d = { layout: layoutIndex, ...built } as Deal;
    const naive = t.luck <= 0.4 && (greedyClears(d) || greedyClears(d, true));
    const luck = naive ? 1 : luckShare(d, 24, s);
    if (luck < bestLuck) [best, bestLuck] = [built, luck];
    if (luck <= t.luck) break;
    built = buildDeal(s, layoutIndex, t.run, t.slack);
  }
  built = best;
  const { tincture, bonus } = tinctureFor(tier);
  const reward: Bundle = { tincture };
  if (nextRandom(s) < 0.35) reward[pick(s, TRICKLE)] = payOf("tavern", randInt(s, 1, tier >= 4 ? 2 : 1) * REWARD_SCALE);
  const patron = pickOther(s, PATRONS, s.deal?.patron);
  const order = pick(s, ORDERS);
  s.deal = { layout: layoutIndex, tier, ...built, patron, order, reward, bonus };
  s.moves = [];
  if ((s.stage ?? 1) >= COIN_STAGE && nextRandom(s) < COIN_CHANCE) {
    const coin = pickCoin(s, s.deal);
    if (coin !== null) s.deal.coin = coin;
  }
}

export function newTavern(seed: number, stage = 1): TavernState {
  const s = { rngState: seed, stage, solved: 0, rounds: 0, moves: [] } as unknown as TavernState;
  makeDeal(s);
  return s;
}

/** Hand in a cleared table: returns the full reward and deals the next one, or null if not cleared. */
export function finishDeal(s: TavernState): Bundle | null {
  if (!isCleared(board(s))) return null;
  const reward = s.deal.reward;
  s.solved++;
  s.rounds++;
  makeDeal(s);
  return reward;
}

/** End a round that ran out of cards: returns the (possibly empty) partial reward and deals the next one. */
export function collectRound(s: TavernState): Bundle | null {
  if (!isOut(s)) return null;
  const reward = partialReward(s.deal, clearedCount(board(s)));
  s.rounds++;
  makeDeal(s);
  return reward;
}

// ---- validation of saved data ----


export function parseCards(v: unknown, max: number): Card[] | null {
  if (!Array.isArray(v) || v.length > max) return null;
  for (const c of v) if (typeof c !== "number" || !Number.isInteger(c) || c < 0 || c >= DECK) return null;
  return [...(v as Card[])];
}

function parseMoves(v: unknown): number[] | null {
  if (!Array.isArray(v) || v.length > 200) return null;
  for (const m of v) if (typeof m !== "number" || !Number.isInteger(m) || m < DRAW || m >= 32) return null;
  return [...(v as number[])];
}

/** The order on a saved deal of any table, with the tier's pay (`due`) where it is missing and the bonus no more than the pay. */
export function parseOrder(r: Record<string, unknown>, due: { tincture: number; bonus: number }): Pick<Deal, "patron" | "order" | "reward" | "bonus"> {
  const reward = parseBundle(r.reward);
  if (!reward.tincture) reward.tincture = due.tincture;
  return {
    patron: typeof r.patron === "string" && r.patron.length <= 12 ? r.patron : PATRONS[0],
    order: typeof r.order === "string" && r.order.length <= 30 ? r.order : ORDERS[0],
    reward,
    bonus: Math.min(due.bonus, reward.tincture),
  };
}

/** A saved deal, or null if it is damaged or could not be cleared. */
function parseDeal(v: unknown): Deal | null {
  if (typeof v !== "object" || v === null) return null;
  const r = v as Record<string, unknown>;
  const li = r.layout;
  if (typeof li !== "number" || !Number.isInteger(li) || !LAYOUTS[li]) return null;
  const n = LAYOUTS[li]!.slots.length;
  const table = parseCards(r.table, n);
  const stock = parseCards(r.stock, DECK);
  const start = parseCards([r.start], 1);
  const solution = parseMoves(r.solution);
  if (!table || table.length !== n || !stock || !start || !solution) return null;
  const all = [...table, ...stock, start[0]!];
  if (new Set(all).size !== all.length) return null;
  const tier = typeof r.tier === "number" && Number.isInteger(r.tier) && TIERS[r.tier] ? r.tier : 0;
  const d: Deal = {
    layout: li,
    tier,
    table,
    stock,
    start: start[0]!,
    solution,
    ...parseOrder(r, tinctureFor(tier)),
  };
  // The stored solution must really clear the table, or we cannot promise the deal is fair.
  const b = replay(d, solution);
  if (!b || !isCleared(b)) return null;
  if (Number.isInteger(r.coin) && (r.coin as number) >= 0 && (r.coin as number) < n && coinWon({ ...d, coin: r.coin as number }, solution)) d.coin = r.coin as number;
  return d;
}

/**
 * Restore saved tavern state, or null if it is unusable. A damaged deal is
 * replaced by a fresh one and damaged moves are dropped, keeping the
 * player's progress in `solved`.
 */
export function parseTavern(raw: unknown, stage = 1): TavernState | null {
  if (typeof raw !== "object" || raw === null) return null;
  const r = raw as Record<string, unknown>;
  if (typeof r.rngState !== "number" || !Number.isFinite(r.rngState)) return null;
  const s = {
    rngState: r.rngState | 0, stage,
    solved: countOf(r, "solved"),
    rounds: countOf(r, "rounds"),
    moves: [],
  } as unknown as TavernState;
  const deal = parseDeal(r.deal);
  if (!deal) {
    makeDeal(s);
    return s;
  }
  s.deal = deal;
  const moves = parseMoves(r.moves);
  s.moves = moves && replay(deal, moves) ? moves : [];
  return s;
}
