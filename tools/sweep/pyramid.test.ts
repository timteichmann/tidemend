// SPDX-FileCopyrightText: 2026 Tim Teichmann
// SPDX-License-Identifier: AGPL-3.0-only
import { DRAW, LAYOUTS, TIERS, board, coinState, draw, isCleared, newPyramid, partsOf, replay, solveFrom, take, type PyramidState } from "../../src/trades/tavern/pyramid";
import { RANKS, rankOf } from "../../src/trades/tavern/logic";
import { tideTable } from "../../src/trades/tavern/house";
import { problems, sweep } from "./kit";

/** Play moves through the game's own `take` and `draw`; returns the state after, or null if one isn't allowed. */
function playOut(s: PyramidState, moves: readonly number[]): PyramidState | null {
  const work = { ...s, moves: [] } as PyramidState;
  for (const m of moves) {
    if (m === DRAW) {
      if (!draw(work)) return null;
      continue;
    }
    const [a, b] = partsOf(m);
    if (!take(work, a!, b)) return null;
  }
  return work;
}

sweep<PyramidState>({
  id: "pyramid",
  rule: "Every card is a different card of the deck and the table fits its layout; the table's ranks can all pair off to 13 (Kings alone) with the stock's help; the stored solution clears the table (played through `take` and `draw`) and so does an independent search; the tier is its stage's; a lucky coin is on no King and can be won along the stored solution.",
  make: newPyramid,
  check: (s, stage) => {
    const d = s.deal;
    const cards = [...d.table, ...d.stock];
    const out = playOut(s, d.solution);
    const again = solveFrom(d, replay(d, [])!, 5_000_000);
    return problems(
      new Set(cards).size !== cards.length && "a card is dealt twice",
      d.table.length !== LAYOUTS[d.layout]!.slots.length && "the table doesn't fit its layout",
      !TIERS[d.tier]!.layouts.includes(d.layout) && "the layout isn't one of its tier's",
      d.tier !== stage - 1 && `tier ${d.tier} at stage ${stage}`,
      isCleared(board(s)) && "clear from the start",
      (!out || !isCleared(board(out))) && "the stored solution doesn't clear the table",
      !again && "an independent search can't clear it",
      again && !isCleared(board(playOut(s, again) ?? s)) && "the search's moves don't clear the table",
      d.coin !== undefined && rankOf(d.table[d.coin]!) === RANKS && "the coin is on a King",
      d.coin !== undefined && coinState(d, d.solution) !== "won" && "the coin can't be won along the solution",
    );
  },
  stats: (s) => ({ tier: s.deal.tier, table: s.deal.table.length, stock: s.deal.stock.length, coin: s.deal.coin === undefined ? 0 : 1 }),
  tide: { trade: "tavern", deals: (seed) => tideTable(seed) === "pyramid" },
});
