// SPDX-FileCopyrightText: 2026 Tim Teichmann
// SPDX-License-Identifier: AGPL-3.0-only
/**
 * Klondike, the Tavern's first table: the patience everyone knows, rules
 * free of any rendering.
 *
 * The deck is Tideturn's (see logic.ts): two warm suits (shells, lanterns)
 * and two cool ones (anchors, fish) stand in for red and black. Seven
 * columns are dealt, one card to seven, the top card of each face up; the
 * other 24 cards are the stock. A face-up card, with everything on it, goes
 * onto a card one rank higher of the other warmth; only a King (with what
 * is on it) goes into an empty column. Each suit is built up on its own
 * foundation from Ace to King. The stock turns one card at a time onto the
 * waste, whose top card plays like a column's; an empty stock turns the
 * waste over again, as often as the tier allows (`passes`). A face-down card
 * left on top of its column turns up by itself. All 52 cards home wins the
 * deal; stuck, the cards home pay a little.
 *
 * The stock and waste are kept as one list in the order the cards turn up,
 * `talon`, with `pos` cards of it turned in this pass: the waste is
 * talon[0..pos-1], its top talon[pos - 1]. Taking the waste's top takes it
 * out of the list; turning the waste over sets `pos` back to 0, so the next
 * pass turns the cards left in the same order.
 *
 * Deals are shuffled at random and kept only once the solver (solveFrom)
 * clears them within the tier's budget, so every deal can be won, and the
 * easy tiers only keep deals it clears quickly. The solution is stored, for
 * hints and to check a saved deal.
 *
 * From the second stage on, some deals have the patron's lucky coin on a
 * card dealt face down. Get that card home before the stock is turned over
 * for the first time and the coin is yours (coinPay in logic.ts). It only
 * goes on a card the deal's own solution brings home in time.
 */
import { REWARD_SCALE, type Bundle } from "../../core/resources";
import { nextRandom, pick, randInt, type RngState } from "../../engine/rng";
import { rampAt } from "../stage";
import { COIN_CHANCE, COIN_STAGE, DECK, ORDERS, PATRONS, RANKS, SUITS, TRICKLE, cardOf, coinPay, parseCards, parseOrder, rankOf, suitOf, type Card } from "./logic";
import { countOf, savedState } from "../saved";
import { payOf } from "../pay";
import { pickOther } from "../orders";

/** Move codes for turning a stock card and for turning the waste over. */
export const DRAW = -1;
export const RECYCLE = -2;
/** Places cards move between: the columns 0..6, the waste, and a foundation per suit. */
export const COLUMNS = 7;
export const WASTE = 7;
export const FOUNDATION = 8;
/** The foundation of `suit`. */
export const home = (suit: number): number => FOUNDATION + suit;

/** A move of the top `n` cards from place `from` to place `to`. */
export const moveCode = (from: number, to: number, n = 1): number => (from * 12 + to) * 16 + n;
export function moveParts(m: number): { from: number; to: number; n: number } {
  return { from: Math.floor(m / 16 / 12), to: Math.floor(m / 16) % 12, n: m % 16 };
}

/** Shells and lanterns are warm, anchors and fish cool: a column alternates them. */
export const isWarm = (c: Card): boolean => {
  const s = suitOf(c);
  return s === 0 || s === 3;
};

// ---- difficulty ----

export interface Tier {
  /** Times through the stock; 0: as often as you like. */
  passes: number;
  /** Solver positions a deal may need: a small budget keeps only deals that clear easily. */
  budget: number;
  tincture: number;
}

/**
 * One tier per building stage: fewer passes through the stock, and deals
 * that need more planning. The budgets stay small so a deal is shuffled in
 * a blink (a tenth of a second at most, mostly far less).
 */
export const TIERS: readonly Tier[] = [
  { passes: 0, budget: 1_500, tincture: 9 },
  { passes: 0, budget: 3_000, tincture: 11 },
  { passes: 3, budget: 4_000, tincture: 13 },
  { passes: 3, budget: 5_000, tincture: 16 },
  { passes: 2, budget: 5_000, tincture: 18 },
];

/** The tier each building stage plays. */
export const STAGE_AT: readonly number[] = [0, 1, 2, 3, 4];

// ---- state ----

export interface KlondikeDeal {
  tier: number;
  /** The shuffled deck: the columns' cards first (column by column, its top card last), then the stock in the order it turns. */
  deck: Card[];
  /** One way to win (for hints, and to check saved deals). */
  solution: number[];
  patron: string;
  order: string;
  /** Paid in full for a win; `bonus` tinctures of it only for a win. */
  reward: Bundle;
  bonus: number;
  /** The card that carries the lucky coin, on some deals from the second stage on. */
  coin?: Card;
}

export interface KlondikeState extends RngState {
  deal: KlondikeDeal;
  /** Moves made in this deal; undo pops them. */
  moves: number[];
  solved: number;
  rounds: number;
  /** The building's stage (1..5); difficulty follows it. */
  stage?: number;
}

export interface KlondikeBoard {
  /** The columns, bottom card first. */
  cols: Card[][];
  /** How many cards at the bottom of each column lie face down. */
  down: number[];
  /** The top rank on each suit's foundation, 0 while it is empty. */
  found: number[];
  /** Stock and waste in the order they turn up (see the file comment). */
  talon: Card[];
  pos: number;
  /** Times the waste was turned over. */
  recycles: number;
}

const STOCK_FROM = (COLUMNS * (COLUMNS + 1)) / 2;

/** The board as dealt. */
export function dealt(d: KlondikeDeal): KlondikeBoard {
  const cols: Card[][] = [];
  let k = 0;
  for (let c = 0; c < COLUMNS; c++) {
    cols.push(d.deck.slice(k, k + c + 1));
    k += c + 1;
  }
  return { cols, down: cols.map((c) => c.length - 1), found: [0, 0, 0, 0], talon: d.deck.slice(STOCK_FROM), pos: 0, recycles: 0 };
}

function copyBoard(b: KlondikeBoard): KlondikeBoard {
  return { cols: b.cols.map((c) => [...c]), down: [...b.down], found: [...b.found], talon: [...b.talon], pos: b.pos, recycles: b.recycles };
}

/** Times the waste may still be turned over; Infinity without a limit. */
export function recyclesLeft(d: KlondikeDeal, b: KlondikeBoard): number {
  const passes = TIERS[d.tier]?.passes ?? 0;
  return passes === 0 ? Infinity : Math.max(0, passes - 1 - b.recycles);
}

export const wasteTop = (b: KlondikeBoard): Card | null => (b.pos > 0 ? b.talon[b.pos - 1]! : null);
export const stockLeft = (b: KlondikeBoard): number => b.talon.length - b.pos;
export const homeCount = (b: KlondikeBoard): number => b.found.reduce((n, r) => n + r, 0);
export const isWon = (b: KlondikeBoard): boolean => homeCount(b) === DECK;

/** The top `n` cards a place offers, or null if it can't give that many face up. */
export function cardsAt(b: KlondikeBoard, from: number, n: number): Card[] | null {
  if (n < 1) return null;
  if (from >= 0 && from < COLUMNS) {
    const col = b.cols[from]!;
    if (n > col.length - b.down[from]!) return null;
    return col.slice(col.length - n);
  }
  if (n !== 1) return null;
  if (from === WASTE) {
    const c = wasteTop(b);
    return c === null ? null : [c];
  }
  const s = from - FOUNDATION;
  if (s >= 0 && s < SUITS && b.found[s]! > 0) return [cardOf(s, b.found[s]!)];
  return null;
}

/** Whether `card` may go onto column `to` (with whatever is on it). */
export function fitsColumn(b: KlondikeBoard, card: Card, to: number): boolean {
  const col = b.cols[to]!;
  if (col.length === 0) return rankOf(card) === RANKS;
  const top = col[col.length - 1]!;
  return rankOf(top) === rankOf(card) + 1 && isWarm(top) !== isWarm(card);
}

/** Whether `card` may go home now. */
export const fitsHome = (b: KlondikeBoard, card: Card): boolean => b.found[suitOf(card)] === rankOf(card) - 1;

function legal(b: KlondikeBoard, m: number): boolean {
  const { from, to, n } = moveParts(m);
  if (from === to || to === WASTE) return false;
  const cards = cardsAt(b, from, n);
  if (!cards) return false;
  if (to >= 0 && to < COLUMNS) return fitsColumn(b, cards[0]!, to);
  if (to >= FOUNDATION && to < FOUNDATION + SUITS) return from < FOUNDATION && n === 1 && suitOf(cards[0]!) === to - FOUNDATION && fitsHome(b, cards[0]!);
  return false;
}

/** Apply one move to a board; false (and no change) if it is not legal. */
function step(d: KlondikeDeal, b: KlondikeBoard, m: number): boolean {
  if (m === DRAW) {
    if (b.pos >= b.talon.length) return false;
    b.pos++;
    return true;
  }
  if (m === RECYCLE) {
    if (b.pos < b.talon.length || b.pos === 0 || recyclesLeft(d, b) <= 0) return false;
    b.pos = 0;
    b.recycles++;
    return true;
  }
  if (!Number.isInteger(m) || m < 0 || m >= 12 * 12 * 16 || !legal(b, m)) return false;
  const { from, to, n } = moveParts(m);
  let cards: Card[];
  if (from < COLUMNS) {
    cards = b.cols[from]!.splice(b.cols[from]!.length - n, n);
    // A face-down card left on top turns up.
    if (b.down[from]! > 0 && b.down[from] === b.cols[from]!.length) b.down[from]!--;
  } else if (from === WASTE) {
    cards = b.talon.splice(--b.pos, 1);
  } else {
    const s = from - FOUNDATION;
    cards = [cardOf(s, b.found[s]!)];
    b.found[s]!--;
  }
  if (to < COLUMNS) b.cols[to]!.push(...cards);
  else b.found[to - FOUNDATION] = rankOf(cards[0]!);
  return true;
}

/** Play `moves` from the deal; null if any of them is illegal. */
export function replay(d: KlondikeDeal, moves: readonly number[]): KlondikeBoard | null {
  const b = dealt(d);
  for (const m of moves) if (!step(d, b, m)) return null;
  return b;
}

export function board(s: KlondikeState): KlondikeBoard {
  return replay(s.deal, s.moves)!;
}

/** Make a move. Returns false (and changes nothing) if it isn't allowed. */
export function move(s: KlondikeState, m: number): boolean {
  const b = board(s);
  if (!step(s.deal, b, m)) return false;
  s.moves.push(m);
  return true;
}

/** Tap on the stock: turn a card, or turn the waste over once the stock is empty. Returns the move, or null. */
export function turnStock(s: KlondikeState): number | null {
  const b = board(s);
  const m = b.pos < b.talon.length ? DRAW : RECYCLE;
  return move(s, m) ? m : null;
}

/** Take back the last move. Returns it, or null if there is nothing to undo. */
export function undo(s: KlondikeState): number | null {
  return s.moves.pop() ?? null;
}

export function restart(s: KlondikeState): void {
  s.moves = [];
}

/** Every legal move of cards (no stock turns), foundations last. */
export function cardMoves(b: KlondikeBoard): number[] {
  const out: number[] = [];
  const froms = [...Array.from({ length: COLUMNS }, (_, c) => c), WASTE, ...Array.from({ length: SUITS }, (_, s) => home(s))];
  for (const from of froms) {
    const most = from < COLUMNS ? b.cols[from]!.length - b.down[from]! : 1;
    for (let n = 1; n <= most; n++) {
      const cards = cardsAt(b, from, n);
      if (!cards) continue;
      for (let to = 0; to < COLUMNS; to++) if (to !== from && fitsColumn(b, cards[0]!, to)) out.push(moveCode(from, to, n));
      if (n === 1 && from < FOUNDATION && fitsHome(b, cards[0]!)) out.push(moveCode(from, home(suitOf(cards[0]!))));
    }
  }
  return out;
}

/**
 * Where a tapped card goes: home if it can, else onto the first column that
 * takes it (a column with cards before an empty one). `n` cards from `from`.
 * Null if it fits nowhere.
 */
export function autoMove(b: KlondikeBoard, from: number, n: number): number | null {
  const cards = cardsAt(b, from, n);
  if (!cards) return null;
  const card = cards[0]!;
  if (n === 1 && from < FOUNDATION && fitsHome(b, card)) return moveCode(from, home(suitOf(card)));
  let empty: number | null = null;
  for (let to = 0; to < COLUMNS; to++) {
    if (to === from || !fitsColumn(b, card, to)) continue;
    if (b.cols[to]!.length > 0) return moveCode(from, to, n);
    // A King that already heads a column has nowhere better to be.
    if (empty === null && !(from < COLUMNS && b.down[from] === 0 && n === b.cols[from]!.length)) empty = to;
  }
  return empty === null ? null : moveCode(from, empty, n);
}

/**
 * A move that gets somewhere: turning a face-down card, emptying a column,
 * freeing a card that goes home, or playing a card off the waste or home.
 * Shuffling runs between columns and taking cards back from home don't count.
 */
function progresses(b: KlondikeBoard, m: number): boolean {
  const { from, to, n } = moveParts(m);
  if (from === WASTE || (to >= FOUNDATION && from < FOUNDATION)) return true;
  if (from >= FOUNDATION) return false;
  const col = b.cols[from]!;
  const left = col.length - n;
  if (left === 0) return rankOf(col[0]!) !== RANKS;
  if (left === b.down[from]) return true;
  return fitsHome(b, col[left - 1]!);
}

/**
 * Nothing more to do: no move gets anywhere, and no card the stock can still
 * turn up fits anywhere either (not won).
 */
export function isOut(s: KlondikeState): boolean {
  const b = board(s);
  if (isWon(b)) return false;
  if (cardMoves(b).some((m) => progresses(b, m))) return false;
  // The cards the stock can still bring to the waste's top.
  const reach = recyclesLeft(s.deal, b) > 0 ? b.talon : b.talon.slice(Math.max(0, b.pos - 1));
  return !reach.some((c) => fitsHome(b, c) || Array.from({ length: COLUMNS }, (_, to) => to).some((to) => fitsColumn(b, c, to)));
}

// ---- solver ----

/** A card that may go home for good: nothing still out could ever need to be laid on it. */
function safeHome(b: KlondikeBoard, c: Card): boolean {
  if (!fitsHome(b, c)) return false;
  const r = rankOf(c);
  if (r <= 2) return true;
  const warm = isWarm(c);
  for (let s = 0; s < SUITS; s++) if (isWarm(cardOf(s, 1)) !== warm && b.found[s]! < r - 1) return false;
  return true;
}

/** One character per card, for position keys. */
const CH = Array.from({ length: DECK }, (_, c) => String.fromCharCode(65 + c));

function keyOf(b: KlondikeBoard, limited: boolean): string {
  let k = String.fromCharCode(65 + b.found[0]!, 65 + b.found[1]!, 65 + b.found[2]!, 65 + b.found[3]!);
  for (let c = 0; c < COLUMNS; c++) {
    const col = b.cols[c]!;
    k += b.down[c];
    for (let i = 0; i < col.length; i++) k += CH[col[i]!];
    k += "|";
  }
  // Without a limit any stock card can be reached again, so where the stock stands doesn't matter.
  if (limited) k += b.pos + "/" + b.recycles;
  return k;
}

/**
 * Find moves that win from board `b` (depth first, safe moves home made at
 * once, the stock's cards reached in one go with the turns they need, and
 * positions that failed remembered). Returns null if it can't, or gives up
 * after `limit` positions. Fills `stats.nodes` with the positions tried.
 */
export function solveFrom(d: KlondikeDeal, b: KlondikeBoard, limit = 60_000, stats?: { nodes: number }): number[] | null {
  const limited = (TIERS[d.tier]?.passes ?? 0) !== 0;
  const dead = new Set<string>();
  /** Positions on the path being tried: moves can lead back to one. */
  const open = new Set<string>();
  const path: number[] = [];
  let budget = limit;
  let nodes = 0;

  /** Play moves on a copy of `b`, adding them to the path; null if one fails. */
  const apply = (b: KlondikeBoard, ms: number[]): KlondikeBoard | null => {
    const nb = copyBoard(b);
    for (const m of ms) if (!step(d, nb, m)) return null;
    return nb;
  };

  const dfs = (b: KlondikeBoard): boolean => {
    if (isWon(b)) return true;
    const key = keyOf(b, limited);
    if (dead.has(key) || open.has(key)) return false;
    if (budget-- <= 0) return false;
    nodes++;
    open.add(key);
    const won = expand(b, key);
    open.delete(key);
    return won;
  };

  const expand = (b: KlondikeBoard, key: string): boolean => {

    // A safe move home is made at once, with no alternatives to try.
    for (let c = 0; c < COLUMNS; c++) {
      const col = b.cols[c]!;
      if (col.length > b.down[c]! && safeHome(b, col[col.length - 1]!)) {
        const m = moveCode(c, home(suitOf(col[col.length - 1]!)));
        path.push(m);
        if (dfs(apply(b, [m])!)) return true;
        path.pop();
        dead.add(key);
        return false;
      }
    }
    const top = wasteTop(b);
    if (top !== null && safeHome(b, top)) {
      const m = moveCode(WASTE, home(suitOf(top)));
      path.push(m);
      if (dfs(apply(b, [m])!)) return true;
      path.pop();
      dead.add(key);
      return false;
    }

    const tries: { ms: number[]; score: number }[] = [];
    const firstEmpty = b.cols.findIndex((c) => c.length === 0);
    // Emptying a column only helps a King that could move into it: from the stock, or off face-down cards.
    const kingWaiting = b.talon.some((c) => rankOf(c) === RANKS) || b.cols.some((col, c) => b.down[c]! > 0 && rankOf(col[b.down[c]!]!) === RANKS);
    // Moves off the columns.
    for (let from = 0; from < COLUMNS; from++) {
      const col = b.cols[from]!;
      const up = col.length - b.down[from]!;
      if (up === 0) continue;
      const topCard = col[col.length - 1]!;
      if (fitsHome(b, topCard)) {
        const turns = up === 1 && b.down[from]! > 0;
        tries.push({ ms: [moveCode(from, home(suitOf(topCard)))], score: turns ? 60 + b.down[from]! : 20 });
      }
      for (let n = 1; n <= up; n++) {
        const card = col[col.length - n]!;
        const whole = n === up;
        const turns = whole && b.down[from]! > 0;
        const empties = whole && b.down[from] === 0;
        const freesHome = !whole && fitsHome(b, col[col.length - n - 1]!);
        if (!turns && !freesHome && !(empties && rankOf(card) !== RANKS && kingWaiting)) continue;
        for (let to = 0; to < COLUMNS; to++) {
          if (to === from || !fitsColumn(b, card, to)) continue;
          if (b.cols[to]!.length === 0 && to !== firstEmpty) continue;
          tries.push({ ms: [moveCode(from, to, n)], score: turns ? 50 + b.down[from]! : freesHome ? 30 : 10 });
        }
      }
    }
    // The stock's cards: the waste's top as it is, the rest after turning to them (or turning the waste over).
    const again = recyclesLeft(d, b) > 0;
    for (let j = 0; j < b.talon.length; j++) {
      let turns: number[];
      if (j >= b.pos - 1) turns = Array<number>(j - (b.pos - 1)).fill(DRAW);
      else if (again) turns = [...Array<number>(b.talon.length - b.pos).fill(DRAW), RECYCLE, ...Array<number>(j + 1).fill(DRAW)];
      else continue;
      const card = b.talon[j]!;
      const cost = turns.length > 0 ? 1 : 0;
      if (fitsHome(b, card)) tries.push({ ms: [...turns, moveCode(WASTE, home(suitOf(card)))], score: 25 - cost });
      for (let to = 0; to < COLUMNS; to++) {
        if (!fitsColumn(b, card, to)) continue;
        if (b.cols[to]!.length === 0 && to !== firstEmpty) continue;
        tries.push({ ms: [...turns, moveCode(WASTE, to)], score: 40 - cost });
      }
    }
    tries.sort((a, z) => z.score - a.score);
    for (const tr of tries) {
      const nb = apply(b, tr.ms);
      if (!nb) continue;
      path.push(...tr.ms);
      if (dfs(nb)) return true;
      path.length -= tr.ms.length;
      if (budget <= 0) return false;
    }
    if (budget > 0) dead.add(key);
    return false;
  };
  const won = dfs(copyBoard(b));
  if (stats) stats.nodes = nodes;
  return won ? path : null;
}

/** The last plan a hint searched for, per table: the moves it was found after, and the way on from there. */
const plans = new WeakMap<KlondikeState, { deal: KlondikeDeal; moves: number[] }>();

/**
 * The next move toward a win: the stored solution while the player follows
 * it, else the plan the last hint found while they follow that, else a
 * fresh search (kept as the new plan, so hint after hint leads one way to
 * a win). Null if the solver finds no win from here.
 */
export function hint(s: KlondikeState): number | null {
  const follows = (way: readonly number[]) => s.moves.length < way.length && s.moves.every((m, i) => m === way[i]);
  if (follows(s.deal.solution)) return s.deal.solution[s.moves.length]!;
  const plan = plans.get(s);
  if (plan && plan.deal === s.deal && follows(plan.moves)) return plan.moves[s.moves.length]!;
  const way = solveFrom(s.deal, board(s));
  if (!way) return null;
  plans.set(s, { deal: s.deal, moves: [...s.moves, ...way] });
  return way[0] ?? null;
}

// ---- generation ----

function shuffled(rng: RngState): Card[] {
  const deck = Array.from({ length: DECK }, (_, c) => c);
  for (let i = deck.length - 1; i > 0; i--) {
    const j = randInt(rng, 0, i);
    [deck[i], deck[j]] = [deck[j]!, deck[i]!];
  }
  return deck;
}

/** Shuffle until the solver wins a deal within the tier's budget (the cheapest found, should none). */
export function buildKlondike(rng: RngState, tier: number): { deck: Card[]; solution: number[] } {
  for (let tries = 0; ; tries++) {
    const deck = shuffled(rng);
    // Later tries get a little more room, so a run of hard shuffles still ends.
    const budget = TIERS[tier]!.budget * (tries < 40 ? 1 : 4);
    const d = { tier, deck } as KlondikeDeal;
    const solution = solveFrom(d, dealt(d), budget);
    if (solution) return { deck, solution };
  }
}

/** Tinctures for a deal of this tier, and how many of them are the win's bonus. */
export function tinctureFor(tier: number): { tincture: number; bonus: number } {
  const tincture = TIERS[Math.max(0, Math.min(TIERS.length - 1, tier))]!.tincture;
  return { tincture: payOf("tavern", tincture * REWARD_SCALE), bonus: payOf("tavern", Math.ceil(tincture * 0.4) * REWARD_SCALE) };
}

/** What a round pays when it ends with `homed` cards home, without a win. */
export function partialReward(d: KlondikeDeal, homed: number): Bundle {
  const per = (d.reward.tincture ?? 0) - d.bonus;
  const n = Math.floor((per * homed) / DECK);
  return n > 0 ? { tincture: n } : {};
}

export function makeDeal(s: KlondikeState): void {
  const tier = rampAt(STAGE_AT, s.stage);
  const built = buildKlondike(s, tier);
  const { tincture, bonus } = tinctureFor(tier);
  const reward: Bundle = { tincture };
  if (nextRandom(s) < 0.35) reward[pick(s, TRICKLE)] = payOf("tavern", randInt(s, 1, tier >= 3 ? 2 : 1) * REWARD_SCALE);
  const patron = pickOther(s, PATRONS, s.deal?.patron);
  const order = pick(s, ORDERS);
  s.deal = { tier, ...built, patron, order, reward, bonus };
  s.moves = [];
  if ((s.stage ?? 1) >= COIN_STAGE && nextRandom(s) < COIN_CHANCE) {
    const coin = pickCoin(s, s.deal);
    if (coin !== null) s.deal.coin = coin;
  }
}

// ---- the lucky coin ----

/** How the coin stands after `moves`: "won" once its card is home before the waste was first turned over, "lost" once it was turned over first, else "open". Null without a coin or with illegal moves. */
export function coinState(d: KlondikeDeal, moves: readonly number[]): "won" | "lost" | "open" | null {
  const c = d.coin;
  if (c === undefined) return null;
  const b = dealt(d);
  for (const m of moves) {
    if (m === RECYCLE) return "lost";
    if (!step(d, b, m)) return null;
    if (b.found[suitOf(c)]! >= rankOf(c)) return "won";
  }
  return "open";
}

/** The coin's pay if this round won it, or null. Call once, before the deal is handed in. */
export function takeCoin(s: KlondikeState): Bundle | null {
  return coinState(s.deal, s.moves) === "won" ? coinPay(s.deal.tier) : null;
}

/** A card for the coin: dealt face down, and brought home by the solution before it turns the waste over. */
function pickCoin(rng: RngState, d: KlondikeDeal): Card | null {
  const faceDown = new Set(dealt(d).cols.flatMap((col) => col.slice(0, -1)));
  const ok = [...faceDown].filter((c) => coinState({ ...d, coin: c }, d.solution) === "won");
  return ok.length ? pick(rng, ok.sort((a, b) => a - b)) : null;
}

export function newKlondike(seed: number, stage = 1): KlondikeState {
  const s = { rngState: seed, stage, solved: 0, rounds: 0, moves: [] } as unknown as KlondikeState;
  makeDeal(s);
  return s;
}

/** Hand in a won deal: returns the reward and deals the next one, or null if not won. */
export function finishDeal(s: KlondikeState): Bundle | null {
  if (!isWon(board(s))) return null;
  const reward = s.deal.reward;
  s.solved++;
  s.rounds++;
  makeDeal(s);
  return reward;
}

/** End a round that is stuck: returns the (possibly empty) partial reward and deals the next one. */
export function collectRound(s: KlondikeState): Bundle | null {
  if (!isOut(s)) return null;
  const reward = partialReward(s.deal, homeCount(board(s)));
  s.rounds++;
  makeDeal(s);
  return reward;
}

/**
 * The moves that finish a won-in-all-but-name board, every card face up and
 * the stock and waste empty: each card home in turn. Null while it isn't so.
 */
export function finishingMoves(b: KlondikeBoard): number[] | null {
  if (b.talon.length > 0 || b.down.some((n) => n > 0) || isWon(b)) return null;
  const work = copyBoard(b);
  const out: number[] = [];
  while (!isWon(work)) {
    let moved = false;
    for (let c = 0; c < COLUMNS && !moved; c++) {
      const col = work.cols[c]!;
      const top = col[col.length - 1];
      if (top !== undefined && fitsHome(work, top)) {
        col.pop();
        work.found[suitOf(top)] = rankOf(top);
        out.push(moveCode(c, home(suitOf(top))));
        moved = true;
      }
    }
    if (!moved) return null;
  }
  return out;
}

// ---- validation of saved data ----

/** Most moves kept for one deal: enough for many passes through the stock. */
const MAX_MOVES = 4000;

function parseMoves(v: unknown): number[] | null {
  if (!Array.isArray(v) || v.length > MAX_MOVES) return null;
  for (const m of v) if (typeof m !== "number" || !Number.isInteger(m) || m < RECYCLE || m >= 12 * 12 * 16) return null;
  return [...(v as number[])];
}

function parseDeal(v: unknown): KlondikeDeal | null {
  if (typeof v !== "object" || v === null) return null;
  const r = v as Record<string, unknown>;
  const deck = parseCards(r.deck, DECK);
  const solution = parseMoves(r.solution);
  if (!deck || deck.length !== DECK || new Set(deck).size !== DECK || !solution) return null;
  const tier = typeof r.tier === "number" && Number.isInteger(r.tier) && TIERS[r.tier] ? r.tier : 0;
  const d: KlondikeDeal = { tier, deck, solution, ...parseOrder(r, tinctureFor(tier)) };
  const b = replay(d, solution);
  if (!b || !isWon(b)) return null;
  if (typeof r.coin === "number" && coinState({ ...d, coin: r.coin }, solution) === "won") d.coin = r.coin;
  return d;
}

/** Restore a saved Klondike table, or null if unusable. A damaged deal is replaced, keeping the counts. */
export function parseKlondike(raw: unknown, stage = 1): KlondikeState | null {
  const r = savedState(raw);
  if (!r) return null;
  const s = {
    rngState: r.rngState | 0, stage,
    solved: countOf(r, "solved"),
    rounds: countOf(r, "rounds"),
    moves: [],
  } as unknown as KlondikeState;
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
