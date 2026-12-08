// SPDX-FileCopyrightText: 2026 Tim Teichmann
// SPDX-License-Identifier: AGPL-3.0-only
/**
 * Pyramid, the Tavern's second table: rules free of any rendering.
 *
 * The cards are Tideturn's deck (see logic.ts). A deal lays a pyramid of
 * overlapping rows on the table, all face up; a card is covered while a
 * card in the row below overlaps it. Two uncovered cards whose ranks add up
 * to 13 (Jack 11, Queen 12) are taken off together, and a King (13) on its
 * own. The top card of the waste counts as uncovered, so it pairs with the
 * table too. Tapping the stock turns its next card onto the waste; the
 * cards under the waste's top come back into play as the top is taken.
 * Clearing the table wins the deal, whatever is left in the stock. When the
 * stock is empty and nothing pairs, the round ends and the cards cleared pay
 * a little, as in Tideturn.
 *
 * Deals are built forward from a solution, so every deal can be cleared:
 * the generator takes uncovered slots in a random order and gives them
 * ranks as it goes, two at a time adding up to 13, a King alone, or one
 * partnered with a card it turns from the stock. Spare cards go at the end
 * of the stock. Harder deals are re-rolled while random play clears them
 * too often.
 *
 * From the second stage on, some deals have the patron's lucky coin on a
 * table card (never a King). Pair that card with the top turned card from
 * the stock and the coin is yours, for extra tinctures (coinPay in
 * logic.ts). It only goes on a card the deal's own solution pairs so.
 */
import { msg } from "../../engine/i18n";
import { REWARD_SCALE, type Bundle } from "../../core/resources";
import { nextRandom, pick, randInt, type RngState } from "../../engine/rng";
import { rampAt } from "../stage";
import { COIN_CHANCE, COIN_STAGE, DECK, ORDERS, PATRONS, RANKS, TRICKLE, cardOf, coinPay, layout, rankOf, type Card, type Layout, parseCards, parseOrder } from "./logic";
import { countOf } from "../saved";
import { payOf } from "../pay";
import { pickOther } from "../orders";

/** Move code for turning a stock card. */
export const DRAW = -1;
/** Stands for the top of the waste in a move (table slots are 0..27). */
export const WASTE = 31;
/** What a pair adds up to; a King is that on its own. */
export const SUM = 13;

/** A move that takes `a` and `b` off together (or `a` alone when they are the same: a King). */
export const takeMove = (a: number, b: number = a): number => Math.min(a, b) * 32 + Math.max(a, b);
/** The one or two places a take move takes from. */
export function partsOf(m: number): number[] {
  const a = m >> 5;
  const b = m & 31;
  return a === b ? [a] : [a, b];
}

// ---- layouts ----

/** A pyramid of `rows` rows, the widest at the bottom. */
function pyramid(name: string, rows: number): Layout {
  const lines: string[] = [];
  for (let r = 0; r < rows; r++) {
    const pad = ".".repeat(rows - 1 - r);
    lines.push(pad + Array.from({ length: r + 1 }, () => "x").join(".") + pad);
  }
  return layout(name, lines);
}

/** Table shapes, smallest first. */
export const LAYOUTS: readonly Layout[] = [
  pyramid(msg("Cairn"), 4),
  pyramid(msg("Haystack"), 5),
  layout("Ziggurat", [
    "...x.x.x...",
    "..x.x.x.x..",
    ".x.x.x.x.x.",
    "x.x.x.x.x.x",
  ]),
  layout("Twin Peaks", [
    "...x.......x...",
    "..x.x.....x.x..",
    ".x.x.x...x.x.x.",
    "x.x.x.x.x.x.x.x",
  ]),
  pyramid(msg("Bell Tower"), 6),
  layout("Two Masts", [
    "..x.......x..",
    "..x.......x..",
    ".x.x.....x.x.",
    "x.x.x...x.x.x",
    ".x.x.x.x.x.x.",
  ]),
  pyramid(msg("Great Pyramid"), 7),
];

// ---- difficulty ----

export interface Tier {
  layouts: readonly number[];
  /** Spare cards at the end of the stock. */
  slack: number;
  /** Chance that the generator turns a stock card where it could pair on the table. */
  draws: number;
  /** Re-roll while more than this share of random playouts clear the deal (1: no check). */
  luck: number;
  tincture: number;
}

/** One tier per building stage: bigger pyramids, fewer spare cards, less luck. */
export const TIERS: readonly Tier[] = [
  { layouts: [0], slack: 5, draws: 0.2, luck: 1, tincture: 3 },
  { layouts: [1, 2], slack: 4, draws: 0.3, luck: 0.7, tincture: 4 },
  { layouts: [2, 3, 4], slack: 3, draws: 0.35, luck: 0.45, tincture: 5 },
  { layouts: [3, 4, 5], slack: 2, draws: 0.4, luck: 0.3, tincture: 7 },
  { layouts: [4, 5, 6], slack: 2, draws: 0.4, luck: 0.15, tincture: 8 },
];

/** The tier each building stage plays. */
export const STAGE_AT: readonly number[] = [0, 1, 2, 3, 4];

// ---- state ----

export interface PyramidDeal {
  layout: number;
  tier: number;
  table: Card[];
  /** The stock, in the order it is turned. */
  stock: Card[];
  /** One way to clear the table (for hints, and to check saved deals). */
  solution: number[];
  patron: string;
  order: string;
  /** Paid in full for clearing the table; `bonus` tinctures of it only for a full clear. */
  reward: Bundle;
  bonus: number;
  /** The slot whose card carries the lucky coin, on some deals from the second stage on. */
  coin?: number;
}

export interface PyramidState extends RngState {
  deal: PyramidDeal;
  /** Moves made in this deal: take moves or DRAW. Undo pops them. */
  moves: number[];
  solved: number;
  rounds: number;
  /** The building's stage (1..5); difficulty follows it. */
  stage?: number;
}

export interface PyramidBoard {
  removed: boolean[];
  /** Stock cards turned so far. */
  drawn: number;
  /** Turned cards still in play, bottom first; the last is the top. */
  waste: Card[];
  /** Cards taken off, in order (the last two or one are the latest move). */
  gone: Card[];
}

export const wasteTop = (b: PyramidBoard): Card | null => b.waste[b.waste.length - 1] ?? null;

export function isUncovered(l: Layout, b: PyramidBoard, slot: number): boolean {
  return !b.removed[slot] && l.coveredBy[slot]!.every((j) => b.removed[j]);
}

/** The card at a place (a slot, or WASTE for the waste's top) if it can be taken now, else null. */
export function openCard(d: PyramidDeal, b: PyramidBoard, at: number): Card | null {
  if (at === WASTE) return wasteTop(b);
  const l = LAYOUTS[d.layout]!;
  if (!Number.isInteger(at) || at < 0 || at >= l.slots.length || !isUncovered(l, b, at)) return null;
  return d.table[at]!;
}

/** Ranks that may go together: two adding up to 13, or a King alone (`b` null). */
export const fits = (a: number, b: number | null): boolean => (b === null ? a === SUM : a + b === SUM);

function step(d: PyramidDeal, b: PyramidBoard, m: number): boolean {
  if (m === DRAW) {
    if (b.drawn >= d.stock.length) return false;
    b.waste.push(d.stock[b.drawn++]!);
    return true;
  }
  if (!Number.isInteger(m) || m < 0 || m >= 32 * 32) return false;
  const parts = partsOf(m);
  const cards = parts.map((at) => openCard(d, b, at));
  if (cards.some((c) => c === null)) return false;
  const ranks = cards.map((c) => rankOf(c!));
  if (!fits(ranks[0]!, ranks[1] ?? null)) return false;
  for (const at of parts) {
    if (at === WASTE) b.waste.pop();
    else b.removed[at] = true;
  }
  b.gone.push(...(cards as Card[]));
  return true;
}

/** Play `moves` from the start of the deal; null if any of them is illegal. */
export function replay(d: PyramidDeal, moves: readonly number[]): PyramidBoard | null {
  const b: PyramidBoard = { removed: d.table.map(() => false), drawn: 0, waste: [], gone: [] };
  for (const m of moves) if (!step(d, b, m)) return null;
  return b;
}

export function board(s: PyramidState): PyramidBoard {
  return replay(s.deal, s.moves)!;
}

export const clearedCount = (b: PyramidBoard): number => b.removed.filter(Boolean).length;
export const isCleared = (b: PyramidBoard): boolean => b.removed.every(Boolean);

/** Every take move that could be made now. */
export function takes(d: PyramidDeal, b: PyramidBoard): number[] {
  const open: number[] = [];
  d.table.forEach((_, i) => (openCard(d, b, i) !== null ? open.push(i) : 0));
  if (wasteTop(b) !== null) open.push(WASTE);
  const out: number[] = [];
  for (let x = 0; x < open.length; x++) {
    const rx = rankOf(openCard(d, b, open[x]!)!);
    if (rx === SUM) out.push(takeMove(open[x]!));
    for (let y = x + 1; y < open.length; y++) if (rx + rankOf(openCard(d, b, open[y]!)!) === SUM) out.push(takeMove(open[x]!, open[y]!));
  }
  return out;
}

/** Nothing left to do: the stock is empty, nothing pairs and the table is not clear. */
export function isOut(s: PyramidState): boolean {
  const b = board(s);
  return !isCleared(b) && b.drawn >= s.deal.stock.length && takes(s.deal, b).length === 0;
}

/** Take `a` and `b` off together, or `a` alone (a King). Returns false if they don't go. */
export function take(s: PyramidState, a: number, b: number = a): boolean {
  const m = takeMove(a, b);
  const bd = board(s);
  if (!step(s.deal, bd, m)) return false;
  s.moves.push(m);
  return true;
}

/** Turn the next stock card. Returns false if the stock is empty. */
export function draw(s: PyramidState): boolean {
  if (board(s).drawn >= s.deal.stock.length) return false;
  s.moves.push(DRAW);
  return true;
}

export function undo(s: PyramidState): number | null {
  return s.moves.pop() ?? null;
}

export function restart(s: PyramidState): void {
  s.moves = [];
}

// ---- solver ----

/**
 * Find moves that clear the table from `b` (depth-first over the table,
 * the stock position and which turned cards are gone, remembering dead
 * ends). Takes are tried before turning the stock. Null if the table cannot
 * be cleared or the search gives up after `limit` positions.
 */
export function solveFrom(d: PyramidDeal, b: PyramidBoard, limit = 150_000): number[] | null {
  const l = LAYOUTS[d.layout]!;
  const n = d.table.length;
  const ranks = d.table.map(rankOf);
  const sranks = d.stock.map(rankOf);
  const cover = l.coveredBy.map((js) => js.reduce((m, j) => m | (1 << j), 0));
  const full = (1 << n) - 1;
  let mask = 0;
  b.removed.forEach((r, i) => (r ? (mask |= 1 << i) : 0));
  // Which turned stock cards are gone: the waste is the turned ones that aren't.
  let goneMask = 0;
  const inWaste = new Set(b.waste);
  for (let k = 0; k < b.drawn; k++) if (!inWaste.has(d.stock[k]!)) goneMask |= 1 << k;
  const dead = new Set<string>();
  const path: number[] = [];
  let budget = limit;
  const top = (drawn: number, gm: number): number => {
    for (let k = drawn - 1; k >= 0; k--) if (!(gm & (1 << k))) return k;
    return -1;
  };
  const dfs = (mask: number, drawn: number, gm: number): boolean => {
    if (mask === full) return true;
    const key = `${mask},${drawn},${gm}`;
    if (dead.has(key) || budget-- <= 0) return false;
    const open: number[] = [];
    for (let i = 0; i < n; i++) if (!(mask & (1 << i)) && !(cover[i]! & ~mask)) open.push(i);
    const t = top(drawn, gm);
    const tr = t >= 0 ? sranks[t]! : -1;
    // Kings first: taking one never hurts.
    for (const i of open) {
      if (ranks[i] !== SUM) continue;
      path.push(takeMove(i));
      if (dfs(mask | (1 << i), drawn, gm)) return true;
      path.pop();
    }
    if (tr === SUM) {
      path.push(takeMove(WASTE));
      if (dfs(mask, drawn, gm | (1 << t))) return true;
      path.pop();
    }
    for (let x = 0; x < open.length; x++) {
      const i = open[x]!;
      if (tr >= 0 && ranks[i]! + tr === SUM) {
        path.push(takeMove(i, WASTE));
        if (dfs(mask | (1 << i), drawn, gm | (1 << t))) return true;
        path.pop();
      }
      for (let y = x + 1; y < open.length; y++) {
        const j = open[y]!;
        if (ranks[i]! + ranks[j]! !== SUM) continue;
        path.push(takeMove(i, j));
        if (dfs(mask | (1 << i) | (1 << j), drawn, gm)) return true;
        path.pop();
      }
    }
    if (drawn < sranks.length) {
      path.push(DRAW);
      if (dfs(mask, drawn + 1, gm)) return true;
      path.pop();
    }
    if (budget > 0) dead.add(key);
    return false;
  };
  return dfs(mask, b.drawn, goneMask) ? path : null;
}

/** The next move toward a clear table: the stored solution while followed, else a fresh search. Null if none. */
export function hint(s: PyramidState): number | null {
  const sol = s.deal.solution;
  if (s.moves.length < sol.length && s.moves.every((m, i) => m === sol[i])) return sol[s.moves.length]!;
  return solveFrom(s.deal, board(s))?.[0] ?? null;
}

/** Share of `trials` random playouts (any take, the stock only when none) that clear the table. */
export function luckShare(d: PyramidDeal, trials: number, rng: RngState): number {
  let wins = 0;
  for (let t = 0; t < trials; t++) {
    const b = replay(d, [])!;
    for (;;) {
      const ms = takes(d, b);
      if (ms.length) step(d, b, ms[Math.floor(nextRandom(rng) * ms.length)]!);
      else if (!step(d, b, DRAW)) break;
      if (isCleared(b)) break;
    }
    if (isCleared(b)) wins++;
  }
  return wins / trials;
}

// ---- generation ----

/**
 * Build a deal forward from a solution (see the file comment), or null if
 * the deck ran short of a rank it needed (the caller tries again).
 */
export function buildPyramid(rng: RngState, layoutIndex: number, slack: number, draws: number): { table: Card[]; stock: Card[]; solution: number[] } | null {
  const l = LAYOUTS[layoutIndex]!;
  const n = l.slots.length;
  const used = new Set<Card>();
  const free = (rank: number): number[] => [0, 1, 2, 3].filter((s) => !used.has(cardOf(s, rank)));
  const takeRank = (rank: number): Card => {
    const c = cardOf(pick(rng, free(rank)), rank);
    used.add(c);
    return c;
  };
  const anyRank = (): number | null => {
    const ok: number[] = [];
    for (let r = 1; r <= RANKS; r++) if (free(r).length) ok.push(r);
    return ok.length ? pick(rng, ok) : null;
  };
  const table: Card[] = new Array<Card>(n).fill(-1);
  const removed = new Array<boolean>(n).fill(false);
  const stock: Card[] = [];
  const waste: Card[] = [];
  const solution: number[] = [];
  let left = n;
  for (let guard = 0; left > 0; guard++) {
    if (guard > 400) return null;
    const open = l.slots.flatMap((_, i) => (!removed[i] && l.coveredBy[i]!.every((j) => removed[j]) ? [i] : []));
    const top = waste[waste.length - 1];
    const tr = top === undefined ? null : rankOf(top);
    const put = (slot: number, rank: number) => {
      table[slot] = takeRank(rank);
      removed[slot] = true;
      left--;
    };
    // A turned King goes at once; a turned card pairs with a slot when the deck allows.
    if (tr === SUM) {
      waste.pop();
      solution.push(takeMove(WASTE));
      continue;
    }
    if (tr !== null && free(SUM - tr).length && nextRandom(rng) < 0.8) {
      const slot = pick(rng, open);
      put(slot, SUM - tr);
      waste.pop();
      solution.push(takeMove(slot, WASTE));
      continue;
    }
    const pairs: number[] = [];
    for (let r = 1; r < SUM; r++) if (free(r).length && free(SUM - r).length) pairs.push(r);
    const roll = nextRandom(rng);
    if (open.length >= 2 && pairs.length && roll >= draws) {
      const a = pick(rng, open);
      const b = pick(rng, open.filter((i) => i !== a));
      const r = pick(rng, pairs);
      put(a, r);
      put(b, SUM - r);
      solution.push(takeMove(a, b));
      continue;
    }
    if (free(SUM).length && nextRandom(rng) < (open.length === 1 ? 0.5 : 0.12)) {
      const slot = pick(rng, open);
      put(slot, SUM);
      solution.push(takeMove(slot));
      continue;
    }
    // Turn a stock card that a slot can partner (or a King).
    const partner: number[] = [];
    for (let r = 1; r <= SUM; r++) if (free(r).length && (r === SUM || free(SUM - r).length)) partner.push(r);
    if (!partner.length) return null;
    const c = takeRank(pick(rng, partner));
    stock.push(c);
    waste.push(c);
    solution.push(DRAW);
  }
  for (let k = 0; k < slack; k++) {
    const r = anyRank();
    if (r === null) break;
    stock.push(takeRank(r));
  }
  return { table, stock, solution };
}

/** Tinctures for a deal of this tier, and how many of them are the clear bonus. */
export function tinctureFor(tier: number): { tincture: number; bonus: number } {
  const tincture = TIERS[Math.max(0, Math.min(TIERS.length - 1, tier))]!.tincture;
  return { tincture: payOf("tavern", tincture * REWARD_SCALE), bonus: payOf("tavern", Math.ceil(tincture * 0.4) * REWARD_SCALE) };
}

/** What a round pays when it ends with `cleared` cards gone, without a clear. */
export function partialReward(d: PyramidDeal, cleared: number): Bundle {
  const per = (d.reward.tincture ?? 0) - d.bonus;
  const n = Math.floor((per * cleared) / d.table.length);
  return n > 0 ? { tincture: n } : {};
}

export function makeDeal(s: PyramidState): void {
  const tier = rampAt(STAGE_AT, s.stage);
  const t = TIERS[tier]!;
  const lastLayout = s.deal?.layout;
  const options = t.layouts.length > 1 ? t.layouts.filter((i) => i !== lastLayout) : t.layouts;
  const layoutIndex = pick(s, options);
  const build = () => {
    for (;;) {
      const b = buildPyramid(s, layoutIndex, t.slack, t.draws);
      if (b) return b;
    }
  };
  let built = build();
  let best = built;
  let bestLuck = 2;
  for (let tries = 0; t.luck < 1 && tries < 30; tries++) {
    const luck = luckShare({ layout: layoutIndex, ...built } as PyramidDeal, 24, s);
    if (luck < bestLuck) [best, bestLuck] = [built, luck];
    if (luck <= t.luck) break;
    built = build();
  }
  const { tincture, bonus } = tinctureFor(tier);
  const reward: Bundle = { tincture };
  if (nextRandom(s) < 0.35) reward[pick(s, TRICKLE)] = payOf("tavern", randInt(s, 1, tier >= 3 ? 2 : 1) * REWARD_SCALE);
  const patron = pickOther(s, PATRONS, s.deal?.patron);
  const order = pick(s, ORDERS);
  s.deal = { layout: layoutIndex, tier, ...best, patron, order, reward, bonus };
  s.moves = [];
  if ((s.stage ?? 1) >= COIN_STAGE && nextRandom(s) < COIN_CHANCE) {
    const coin = pickCoin(s, s.deal);
    if (coin !== null) s.deal.coin = coin;
  }
}

// ---- the lucky coin ----

/** How the coin stands after `moves`: "won" once its card went with a stock card, "lost" once it went with a table card, else "open". Null without a coin. */
export function coinState(d: PyramidDeal, moves: readonly number[]): "won" | "lost" | "open" | null {
  const c = d.coin;
  if (c === undefined) return null;
  for (const m of moves) {
    if (m === DRAW) continue;
    const parts = partsOf(m);
    if (parts.includes(c)) return parts.includes(WASTE) ? "won" : "lost";
  }
  return "open";
}

/** The coin's pay if this round won it, or null. Call once, before the deal is handed in. */
export function takeCoin(s: PyramidState): Bundle | null {
  return coinState(s.deal, s.moves) === "won" ? coinPay(s.deal.tier) : null;
}

/** A slot for the coin: one the solution pairs with a stock card. */
function pickCoin(rng: RngState, d: PyramidDeal): number | null {
  const ok = d.solution.flatMap((m) => (m !== DRAW && partsOf(m).includes(WASTE) ? partsOf(m).filter((p) => p !== WASTE) : []));
  return ok.length ? pick(rng, ok) : null;
}

export function newPyramid(seed: number, stage = 1): PyramidState {
  const s = { rngState: seed, stage, solved: 0, rounds: 0, moves: [] } as unknown as PyramidState;
  makeDeal(s);
  return s;
}

/** Hand in a cleared table: returns the reward and deals the next one, or null if not cleared. */
export function finishDeal(s: PyramidState): Bundle | null {
  if (!isCleared(board(s))) return null;
  const reward = s.deal.reward;
  s.solved++;
  s.rounds++;
  makeDeal(s);
  return reward;
}

/** End a round that ran out of cards: returns the (possibly empty) partial reward and deals the next one. */
export function collectRound(s: PyramidState): Bundle | null {
  if (!isOut(s)) return null;
  const reward = partialReward(s.deal, clearedCount(board(s)));
  s.rounds++;
  makeDeal(s);
  return reward;
}

// ---- validation of saved data ----



function parseMoves(v: unknown): number[] | null {
  if (!Array.isArray(v) || v.length > 200) return null;
  for (const m of v) if (typeof m !== "number" || !Number.isInteger(m) || m < DRAW || m >= 32 * 32) return null;
  return [...(v as number[])];
}

function parseDeal(v: unknown): PyramidDeal | null {
  if (typeof v !== "object" || v === null) return null;
  const r = v as Record<string, unknown>;
  const li = r.layout;
  if (typeof li !== "number" || !Number.isInteger(li) || !LAYOUTS[li]) return null;
  const n = LAYOUTS[li]!.slots.length;
  const table = parseCards(r.table, n);
  const stock = parseCards(r.stock, DECK);
  const solution = parseMoves(r.solution);
  if (!table || table.length !== n || !stock || !solution) return null;
  const all = [...table, ...stock];
  if (new Set(all).size !== all.length) return null;
  const tier = typeof r.tier === "number" && Number.isInteger(r.tier) && TIERS[r.tier] ? r.tier : 0;
  const d: PyramidDeal = {
    layout: li, tier, table, stock, solution,
    ...parseOrder(r, tinctureFor(tier)),
  };
  const b = replay(d, solution);
  if (!b || !isCleared(b)) return null;
  if (Number.isInteger(r.coin) && coinState({ ...d, coin: r.coin as number }, solution) === "won") d.coin = r.coin as number;
  return d;
}

/** Restore a saved Pyramid table, or null if unusable. A damaged deal is replaced, keeping the counts. */
export function parsePyramid(raw: unknown, stage = 1): PyramidState | null {
  if (typeof raw !== "object" || raw === null) return null;
  const r = raw as Record<string, unknown>;
  if (typeof r.rngState !== "number" || !Number.isFinite(r.rngState)) return null;
  const s = {
    rngState: r.rngState | 0, stage,
    solved: countOf(r, "solved"),
    rounds: countOf(r, "rounds"),
    moves: [],
  } as unknown as PyramidState;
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
