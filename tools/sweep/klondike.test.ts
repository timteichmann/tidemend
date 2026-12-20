// SPDX-FileCopyrightText: 2026 Tim Teichmann
// SPDX-License-Identifier: AGPL-3.0-only
import { DECK } from "../../src/trades/tavern/logic";
import { DRAW, RECYCLE, board, coinState, dealt, isWon, move, newKlondike, solveFrom, turnStock, type KlondikeState } from "../../src/trades/tavern/klondike";
import { tideTable } from "../../src/trades/tavern/house";
import { problems, sweep } from "./kit";

/** Play moves through the game's own `move` and `turnStock`; returns the state after, or null if one isn't allowed. */
function playOut(s: KlondikeState, moves: readonly number[]): KlondikeState | null {
  const work = { ...s, moves: [] } as KlondikeState;
  for (const m of moves) if (!(m === DRAW || m === RECYCLE ? turnStock(work) === m : move(work, m))) return null;
  return work;
}

sweep<KlondikeState>({
  id: "klondike",
  rule: "The deck is all 52 cards once; the stored solution wins (played through `move` and `turnStock`) and so does an independent search with a far bigger budget; the tier is its stage's; a lucky coin is on a card dealt face down and can be won along the stored solution.",
  make: newKlondike,
  check: (s, stage) => {
    const d = s.deal;
    const out = playOut(s, d.solution);
    const again = solveFrom(d, dealt(d), 2_000_000);
    const faceDown = new Set(dealt(d).cols.flatMap((col) => col.slice(0, -1)));
    return problems(
      (d.deck.length !== DECK || new Set(d.deck).size !== DECK) && "the deck isn't the 52 cards once each",
      d.tier !== stage - 1 && `tier ${d.tier} at stage ${stage}`,
      isWon(board(s)) && "won from the start",
      (!out || !isWon(board(out))) && "the stored solution doesn't win",
      !again && "an independent search can't win it",
      again && !isWon(board(playOut(s, again) ?? s)) && "the search's moves don't win",
      d.coin !== undefined && !faceDown.has(d.coin) && "the coin is on a card dealt face up",
      d.coin !== undefined && coinState(d, d.solution) !== "won" && "the coin can't be won along the solution",
    );
  },
  stats: (s) => ({ tier: s.deal.tier, moves: s.deal.solution.length, coin: s.deal.coin === undefined ? 0 : 1 }),
  tide: { trade: "tavern", deals: (seed) => tideTable(seed) === "klondike" },
});
