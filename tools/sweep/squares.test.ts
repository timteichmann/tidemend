// SPDX-FileCopyrightText: 2026 Tim Teichmann
// SPDX-License-Identifier: AGPL-3.0-only
import { CELLS, TIERS, bestCell, coinScores, current, isFull, newSquares, place, reachedTarget, score, sensibleScore, totalScore, type SquaresState } from "../../src/trades/tavern/squares";
import { tideTable } from "../../src/trades/tavern/house";
import { randInt } from "../../src/engine/rng";
import { problems, sweep } from "./kit";

/**
 * A grid of the deal's cards scoring at least `want` (and passing `ok`),
 * found by improving the sensible player's grid with swaps (simulated
 * annealing, restarted a few times), as a player who knows the cards from an
 * earlier try could lay them. Returns the best grid found: grid[cell] = the
 * card's place in the deck.
 */
export function arrange(s: SquaresState, want: number, ok: (g: number[]) => boolean = () => true, restarts = 6, steps = 60_000): number[] {
  const deck = s.deal.deck;
  const cards = new Array<number>(CELLS).fill(-1);
  for (const c of deck) cards[bestCell(cards, c)] = c;
  const start = cards.map((c) => deck.indexOf(c));
  const value = (g: number[]) => totalScore(g.map((k) => deck[k]!)) + (ok(g) ? 0 : -1000);
  let best = [...start];
  let bestV = value(best);
  const rng = { rngState: deck[0]! * 31 + deck[1]! };
  for (let r = 0; r < restarts && bestV < want; r++) {
    const at = r === 0 ? [...start] : [...best];
    let cur = value(at);
    for (let step = 0; step < steps && bestV < want; step++) {
      const a = randInt(rng, 0, CELLS - 1);
      const b = randInt(rng, 0, CELLS - 1);
      if (a === b) continue;
      [at[a], at[b]] = [at[b]!, at[a]!];
      const v = value(at);
      const temp = 12 * (1 - step / steps) + 0.2;
      if (v >= cur || Math.exp((v - cur) / temp) > randInt(rng, 0, 999_999) / 1e6) {
        cur = v;
        if (v > bestV) [best, bestV] = [[...at], v];
      } else [at[a], at[b]] = [at[b]!, at[a]!];
    }
  }
  return best;
}

/** Lay a grid through the game's own `place`, card by card as they are turned. */
function lay(s: SquaresState, g: readonly number[]): SquaresState {
  const work = { ...s, moves: [] } as SquaresState;
  const cellOf = new Array<number>(CELLS);
  g.forEach((k, cell) => (cellOf[k] = cell));
  while (!isFull(work) && current(work) !== null) place(work, cellOf[work.moves.length]!);
  return work;
}

sweep<SquaresState>({
  id: "squares",
  rule: "The deal is 25 different cards; the target is its stage's; a player who knows the cards (on a second try) can lay them to reach the target (found by improving the sensible player's grid, then laid through `place`); with a lucky coin, they can reach the target with the coin card scoring in its row and its column too.",
  make: newSquares,
  check: (s, stage) => {
    const d = s.deal;
    const g = arrange(s, d.target);
    const laid = lay(s, g);
    let coin: string | null = null;
    if (d.coin !== undefined) {
      const w = lay(s, arrange(s, d.target, (gg) => coinScores(lay(s, gg)), 3, 20_000));
      if (!coinScores(w)) coin = "the coin card can't score twice";
      else if (!reachedTarget(w)) coin = "the target and the coin can't both be had";
    }
    return problems(
      new Set(d.deck).size !== CELLS && "a card is dealt twice",
      d.target !== TIERS[stage - 1]!.target && `target ${d.target} at stage ${stage}`,
      !reachedTarget(laid) && `best grid found scores ${score(laid)}, the target is ${d.target}`,
      coin,
    );
  },
  stats: (s) => ({ sensible: sensibleScore(s.deal.deck), reached: sensibleScore(s.deal.deck) >= s.deal.target ? 1 : 0, coin: s.deal.coin === undefined ? 0 : 1 }),
  tide: { trade: "tavern", deals: (seed) => tideTable(seed) === "squares" },
});
