// SPDX-FileCopyrightText: 2026 Tim Teichmann
// SPDX-License-Identifier: AGPL-3.0-only
import { DRAW, RECYCLE, board, cardMoves, hint, isWon, move, newKlondike, solveFrom, turnStock, type KlondikeState } from "../../src/trades/tavern/klondike";
import { hintSweep, randBelow } from "./kit";

hintSweep<KlondikeState>({
  id: "klondike",
  rule: "Every hint is a move the table allows (or the stock) on a way the solver can still win from; where the solver finds no win it gives none (the scene says to undo). Following hints wins the deal.",
  make: newKlondike,
  solved: (s) => isWon(board(s)),
  follow: (s) => {
    const m = hint(s);
    if (m === null) return "no hint on a deal that can be won";
    const ok = m === DRAW || m === RECYCLE ? turnStock(s) === m : move(s, m);
    if (!ok) return `hinted move ${m} refused`;
    return isWon(board(s)) || hint(s) !== null ? null : "hinted move leads where no win is found";
  },
  wander: (s, rng) => {
    const ms = cardMoves(board(s));
    if (ms.length && randBelow(rng, 3)) return move(s, ms[randBelow(rng, ms.length)]!);
    return turnStock(s) !== null;
  },
  finishable: (s) => solveFrom(s.deal, board(s)) !== null,
  stuck: (s) => (hint(s) === null ? null : "a hint where the solver finds no win"),
  cap: (s) => 2 * (solveFrom(s.deal, board(s))?.length ?? 0) + 1,
});
