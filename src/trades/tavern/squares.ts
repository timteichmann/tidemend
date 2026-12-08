// SPDX-FileCopyrightText: 2026 Tim Teichmann
// SPDX-License-Identifier: AGPL-3.0-only
/**
 * Poker Squares, the Tavern's pub game: rules free of any rendering.
 *
 * Twenty-five cards of Tideturn's deck (see logic.ts) are turned one at a
 * time, and each goes into an empty square of a five by five grid, where it
 * stays. Every row and every column is then a poker hand, and the ten hands
 * score (American points: a pair 2 up to a royal flush 100). Aces count high
 * or low in a straight, which never wraps round.
 *
 * It is not won or lost card by card: the patron names a target score, and
 * a full grid that reaches it pays in full; one that falls short pays a
 * share and may be played again with the same cards, now known. There is no
 * undo, as the next card is the whole game, but a few of the coming cards
 * show at the lower building stages, and the hint suggests a square.
 *
 * From the second stage on, some deals have the patron's lucky coin on one
 * of the cards. Have that card score twice, in its row and in its column, and
 * the coin is yours, for extra tinctures (coinPay in logic.ts).
 */
import { msg } from "../../engine/i18n";
import { REWARD_SCALE, type Bundle } from "../../core/resources";
import { nextRandom, pick, randInt, type RngState } from "../../engine/rng";
import { rampAt } from "../stage";
import { COIN_CHANCE, COIN_STAGE, DECK, ORDERS, PATRONS, RANKS, TRICKLE, coinPay, rankOf, suitOf, type Card, parseCards, parseOrder } from "./logic";
import { countOf } from "../saved";
import { payOf } from "../pay";
import { pickOther } from "../orders";

export const SIZE = 5;
export const CELLS = SIZE * SIZE;

// ---- hands ----

interface HandKind {
  name: string;
  points: number;
}

/** From best to worst, as the scoring card lists them. */
export const HANDS = {
  royal: { name: msg("Royal flush"), points: 100 },
  straightFlush: { name: msg("Straight flush"), points: 75 },
  four: { name: msg("Four of a kind"), points: 50 },
  fullHouse: { name: msg("Full house"), points: 25 },
  flush: { name: msg("Flush"), points: 20 },
  straight: { name: msg("Straight"), points: 15 },
  three: { name: msg("Three of a kind"), points: 10 },
  twoPair: { name: msg("Two pair"), points: 5 },
  pair: { name: msg("One pair"), points: 2 },
} as const satisfies Record<string, HandKind>;

export const HAND_LIST: readonly HandKind[] = Object.values(HANDS);

/** Rank counts, highest count first. */
function counts(ranks: readonly number[]): number[] {
  const m = new Map<number, number>();
  for (const r of ranks) m.set(r, (m.get(r) ?? 0) + 1);
  return [...m.values()].sort((a, b) => b - a);
}

/** Five distinct ranks in a row; the Ace may be low (A-5) or high (10-A). */
export function isStraight(ranks: readonly number[]): boolean {
  if (ranks.length !== 5 || new Set(ranks).size !== 5) return false;
  const s = [...ranks].sort((a, b) => a - b);
  if (s[4]! - s[0]! === 4) return true;
  return s[0] === 1 && s[1] === 10 && s[4] === RANKS;
}

/** The hand five cards make, or null for nothing (a high card scores 0). Fewer cards score the pairs they hold. */
export function handOf(cards: readonly Card[]): HandKind | null {
  const ranks = cards.map(rankOf);
  const flush = cards.length === 5 && new Set(cards.map(suitOf)).size === 1;
  const straight = isStraight(ranks);
  if (flush && straight) {
    const s = [...ranks].sort((a, b) => a - b);
    return s[0] === 1 && s[1] === 10 ? HANDS.royal : HANDS.straightFlush;
  }
  const c = counts(ranks);
  if (c[0] === 4) return HANDS.four;
  if (c[0] === 3 && c[1] === 2) return HANDS.fullHouse;
  if (flush) return HANDS.flush;
  if (straight) return HANDS.straight;
  if (c[0] === 3) return HANDS.three;
  if (c[0] === 2 && c[1] === 2) return HANDS.twoPair;
  if (c[0] === 2) return HANDS.pair;
  return null;
}

/** The ten lines: five rows, then five columns, each the cells in order. */
export const LINES: readonly (readonly number[])[] = [
  ...Array.from({ length: SIZE }, (_, r) => Array.from({ length: SIZE }, (_, c) => r * SIZE + c)),
  ...Array.from({ length: SIZE }, (_, c) => Array.from({ length: SIZE }, (_, r) => r * SIZE + c)),
];

/** The cards placed in a line so far. */
const lineCards = (grid: readonly Card[], line: readonly number[]): Card[] => line.flatMap((i) => (grid[i]! >= 0 ? [grid[i]!] : []));

/** Points a line scores as it stands (pairs and the like count before it is full). */
export function lineScore(grid: readonly Card[], k: number): number {
  return handOf(lineCards(grid, LINES[k]!))?.points ?? 0;
}

export function totalScore(grid: readonly Card[]): number {
  let t = 0;
  for (let k = 0; k < LINES.length; k++) t += lineScore(grid, k);
  return t;
}

// ---- difficulty ----

export interface Tier {
  /** Coming cards shown after the one in hand. */
  preview: number;
  /** The score a full grid must reach. */
  target: number;
  tincture: number;
}

/**
 * One tier per building stage: higher targets, fewer coming cards in sight.
 * The hint's player, which never looks ahead, reaches them in about 82%,
 * 71%, 58%, 45% and 36% of deals.
 */
export const TIERS: readonly Tier[] = [
  { preview: 2, target: 60, tincture: 3 },
  { preview: 2, target: 70, tincture: 4 },
  { preview: 1, target: 80, tincture: 5 },
  { preview: 1, target: 90, tincture: 7 },
  { preview: 0, target: 100, tincture: 8 },
];

export const STAGE_AT: readonly number[] = [0, 1, 2, 3, 4];

// ---- state ----

export interface SquaresDeal {
  tier: number;
  /** The 25 cards, in the order they are turned. */
  deck: Card[];
  target: number;
  preview: number;
  patron: string;
  order: string;
  /** Paid in full for reaching the target; `bonus` tinctures of it only then. */
  reward: Bundle;
  bonus: number;
  /** Which of the 25 cards (by turn) carries the lucky coin, on some deals from the second stage on. */
  coin?: number;
}

export interface SquaresState extends RngState {
  deal: SquaresDeal;
  /** The square each card went to, in the order turned. */
  moves: number[];
  /** Grids that reached their target. */
  solved: number;
  rounds: number;
  /** Tries at this deal before the current one (its cards are known then). */
  tries: number;
  /** The best score ever made. */
  best: number;
  stage?: number;
}

/** The grid as it stands: the card in each square, or -1. */
function gridOf(d: SquaresDeal, moves: readonly number[]): Card[] {
  const g = new Array<Card>(CELLS).fill(-1);
  moves.forEach((cell, k) => (g[cell] = d.deck[k]!));
  return g;
}

export const grid = (s: SquaresState): Card[] => gridOf(s.deal, s.moves);

/** The card to place now, or null once the grid is full. */
export const current = (s: SquaresState): Card | null => s.deal.deck[s.moves.length] ?? null;

/** The coming cards that show after the current one. */
export const coming = (s: SquaresState): Card[] => s.deal.deck.slice(s.moves.length + 1, s.moves.length + 1 + s.deal.preview);

export const isFull = (s: SquaresState): boolean => s.moves.length >= CELLS;
export const score = (s: SquaresState): number => totalScore(grid(s));
export const reachedTarget = (s: SquaresState): boolean => isFull(s) && score(s) >= s.deal.target;

/** Put the current card in `cell`. False if the square is taken or the grid is full. */
export function place(s: SquaresState, cell: number): boolean {
  if (isFull(s) || !Number.isInteger(cell) || cell < 0 || cell >= CELLS || s.moves.includes(cell)) return false;
  s.moves.push(cell);
  return true;
}

/** Play the same cards again, from an empty grid. */
export function tryAgain(s: SquaresState): void {
  if (!s.moves.length) return;
  s.moves = [];
  s.tries++;
}

// ---- a sensible player, for the hint and to set the targets ----

/** How promising a partly filled line is, in rough points: what it holds plus what it could still become. */
export function linePotential(cards: readonly Card[]): number {
  const n = cards.length;
  if (n === 0) return 0;
  const made = handOf(cards)?.points ?? 0;
  if (n === 5) return made;
  const left = 5 - n;
  const ranks = cards.map(rankOf);
  const c = counts(ranks);
  let v = made;
  // Sets grow: a pair hopes for trips or a full house, trips for a full house or four.
  if (c[0]! >= 2) v += left * (c[0] === 3 ? 6 : c[1] === 2 ? 5 : 3);
  else v += left * 0.4;
  // One suit all along: a flush in the making, worth more the closer it is.
  if (new Set(cards.map(suitOf)).size === 1) v += HANDS.flush.points * [0, 0.1, 0.2, 0.4, 0.65][n]!;
  // Distinct ranks within a span of five: a straight in the making.
  if (c[0] === 1) {
    const spanOf = (rs: number[]) => Math.max(...rs) - Math.min(...rs);
    const span = Math.min(spanOf(ranks), spanOf(ranks.map((r) => (r === 1 ? RANKS + 1 : r))));
    if (span <= 4) v += HANDS.straight.points * [0, 0.05, 0.12, 0.25, 0.45][n]!;
  }
  return v;
}

/** The value of a grid by its lines' potential. */
function gridValue(g: readonly Card[]): number {
  let v = 0;
  for (const line of LINES) v += linePotential(lineCards(g, line));
  return v;
}

/** The square the sensible player would choose for `card`. */
export function bestCell(g: readonly Card[], card: Card): number {
  let best = -1;
  let bestV = -Infinity;
  const base = gridValue(g);
  const work = [...g];
  for (let i = 0; i < CELLS; i++) {
    if (g[i]! >= 0) continue;
    work[i] = card;
    // Only the row and column of `i` change.
    const v = gridValue(work) - base;
    work[i] = -1;
    if (v > bestV + 1e-9) [best, bestV] = [i, v];
  }
  return best;
}

/** The suggested square for the current card, or null when the grid is full. */
export function hint(s: SquaresState): number | null {
  const c = current(s);
  return c === null ? null : bestCell(grid(s), c);
}

/** The score the sensible player makes with a deck. */
export function sensibleScore(deck: readonly Card[]): number {
  const g = new Array<Card>(CELLS).fill(-1);
  for (const c of deck.slice(0, CELLS)) g[bestCell(g, c)] = c;
  return totalScore(g);
}

// ---- dealing ----

/** 25 cards shuffled from the deck. */
function shuffled(rng: RngState): Card[] {
  const d = Array.from({ length: DECK }, (_, i) => i);
  for (let i = d.length - 1; i > 0; i--) {
    const j = Math.floor(nextRandom(rng) * (i + 1));
    [d[i], d[j]] = [d[j]!, d[i]!];
  }
  return d.slice(0, CELLS);
}

export function tinctureFor(tier: number): { tincture: number; bonus: number } {
  const tincture = TIERS[Math.max(0, Math.min(TIERS.length - 1, tier))]!.tincture;
  return { tincture: payOf("tavern", tincture * REWARD_SCALE), bonus: payOf("tavern", Math.ceil(tincture * 0.4) * REWARD_SCALE) };
}

/** What a full grid short of its target pays: a share of the reward less the bonus, by score. */
export function partialReward(d: SquaresDeal, points: number): Bundle {
  const per = (d.reward.tincture ?? 0) - d.bonus;
  const n = Math.floor((per * Math.min(points, d.target)) / d.target);
  return n > 0 ? { tincture: n } : {};
}

export function makeDeal(s: SquaresState): void {
  const tier = rampAt(STAGE_AT, s.stage);
  const t = TIERS[tier]!;
  const { tincture, bonus } = tinctureFor(tier);
  const reward: Bundle = { tincture };
  const deck = shuffled(s);
  if (nextRandom(s) < 0.35) reward[pick(s, TRICKLE)] = payOf("tavern", randInt(s, 1, tier >= 3 ? 2 : 1) * REWARD_SCALE);
  const patron = pickOther(s, PATRONS, s.deal?.patron);
  const order = pick(s, ORDERS);
  s.deal = { tier, deck, target: t.target, preview: t.preview, patron, order, reward, bonus };
  s.moves = [];
  s.tries = 0;
  // Never one of the first few cards, so there is room to plan for it.
  if ((s.stage ?? 1) >= COIN_STAGE && nextRandom(s) < COIN_CHANCE) s.deal.coin = randInt(s, 3, CELLS - 1);
}

// ---- the lucky coin ----

/** The row and column (indices into LINES) through the coin card's square, or null if it is not placed yet. */
export function coinLines(s: SquaresState): [number, number] | null {
  const k = s.deal.coin;
  const cell = k === undefined ? undefined : s.moves[k];
  return cell === undefined ? null : [Math.floor(cell / SIZE), SIZE + (cell % SIZE)];
}

/** Whether the coin card scores in both its row and its column. */
export function coinScores(s: SquaresState): boolean {
  const lines = coinLines(s);
  const g = grid(s);
  return !!lines && lines.every((k) => lineScore(g, k) > 0);
}

/** The coin's pay for a full grid where the coin card scores twice, or null. Call once, before `finishGrid`. */
export function takeCoin(s: SquaresState): Bundle | null {
  return isFull(s) && coinScores(s) ? coinPay(s.deal.tier) : null;
}

export function newSquares(seed: number, stage = 1): SquaresState {
  const s = { rngState: seed, stage, solved: 0, rounds: 0, tries: 0, best: 0, moves: [] } as unknown as SquaresState;
  makeDeal(s);
  return s;
}

/** Hand in a full grid. Returns what it pays and whether it reached the target, and deals the next; null if not full. */
export function finishGrid(s: SquaresState): { reward: Bundle; reached: boolean; points: number } | null {
  if (!isFull(s)) return null;
  const points = score(s);
  const reached = points >= s.deal.target;
  const reward = reached ? s.deal.reward : partialReward(s.deal, points);
  s.best = Math.max(s.best, points);
  if (reached) s.solved++;
  s.rounds++;
  makeDeal(s);
  return { reward, reached, points };
}

// ---- validation of saved data ----


function parseDeal(v: unknown): SquaresDeal | null {
  if (typeof v !== "object" || v === null) return null;
  const r = v as Record<string, unknown>;
  const deck = parseCards(r.deck, CELLS);
  if (!deck || deck.length !== CELLS || new Set(deck).size !== CELLS) return null;
  const tier = typeof r.tier === "number" && Number.isInteger(r.tier) && TIERS[r.tier] ? r.tier : 0;
  const t = TIERS[tier]!;
  const d: SquaresDeal = {
    tier, deck, target: t.target, preview: t.preview,
    ...parseOrder(r, tinctureFor(tier)),
  };
  if (Number.isInteger(r.coin) && (r.coin as number) >= 0 && (r.coin as number) < CELLS) d.coin = r.coin as number;
  return d;
}

/** Restore a saved Poker Squares table, or null if unusable. A damaged deal is replaced, keeping the counts. */
export function parseSquares(raw: unknown, stage = 1): SquaresState | null {
  if (typeof raw !== "object" || raw === null) return null;
  const r = raw as Record<string, unknown>;
  if (typeof r.rngState !== "number" || !Number.isFinite(r.rngState)) return null;
  const s = {
    rngState: r.rngState | 0, stage,
    solved: countOf(r, "solved"),
    rounds: countOf(r, "rounds"),
    tries: Math.min(99, countOf(r, "tries")),
    best: Math.min(1000, countOf(r, "best")),
    moves: [],
  } as unknown as SquaresState;
  const deal = parseDeal(r.deal);
  if (!deal) {
    makeDeal(s);
    return s;
  }
  s.deal = deal;
  const m = r.moves;
  const ok = Array.isArray(m) && m.length <= CELLS && m.every((c) => typeof c === "number" && Number.isInteger(c) && c >= 0 && c < CELLS) && new Set(m).size === m.length;
  s.moves = ok ? [...(m as number[])] : [];
  return s;
}
