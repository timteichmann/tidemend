// SPDX-FileCopyrightText: 2026 Tim Teichmann
// SPDX-License-Identifier: AGPL-3.0-only
import { DRAW, LAYOUTS, STAGE_AT, TIERS, coinState, draw, isCleared, newTavern, play, replay, board, solveFrom, tierIndexFor, type TavernState } from "../../src/trades/tavern/logic";
import { tideTable } from "../../src/trades/tavern/house";
import { rampAt } from "../../src/trades/stage";
import { problems, sweep } from "./kit";

/** Play moves through the game's own `play` and `draw`; returns the state after, or null if one isn't allowed. */
function playOut(s: TavernState, moves: readonly number[]): TavernState | null {
  const work = { ...s, moves: [] } as TavernState;
  for (const m of moves) if (!(m === DRAW ? draw(work) : play(work, m))) return null;
  return work;
}

sweep<TavernState>({
  id: "tideturn",
  rule: "Every card is a different card of the deck and the table fits its layout; the table is not clear at the start; the stored solution clears it (played through `play` and `draw`) and so does an independent search; the tier is its stage's (or one below, for a breather); a lucky coin can be won along the stored solution.",
  make: newTavern,
  check: (s, stage) => {
    const d = s.deal;
    const cards = [...d.table, ...d.stock, d.start];
    const out = playOut(s, d.solution);
    const again = solveFrom(d, replay(d, [])!, 5_000_000);
    const top = tierIndexFor(rampAt(STAGE_AT, stage));
    return problems(
      new Set(cards).size !== cards.length && "a card is dealt twice",
      d.table.length !== LAYOUTS[d.layout]!.slots.length && "the table doesn't fit its layout",
      !TIERS[d.tier]!.layouts.includes(d.layout) && "the layout isn't one of its tier's",
      d.tier !== top && !(top >= 4 && d.tier === top - 1) && `tier ${d.tier} at stage ${stage}`,
      isCleared(board(s)) && "clear from the start",
      (!out || !isCleared(board(out))) && "the stored solution doesn't clear the table",
      !again && "an independent search can't clear it",
      again && !isCleared(board(playOut(s, again) ?? s)) && "the search's moves don't clear the table",
      d.coin !== undefined && coinState(d, d.solution) !== "won" && "the coin can't be won along the solution",
    );
  },
  stats: (s) => ({ tier: s.deal.tier, table: s.deal.table.length, stock: s.deal.stock.length, coin: s.deal.coin === undefined ? 0 : 1 }),
  tide: { trade: "tavern", deals: (seed) => tideTable(seed) === "tideturn" },
});
