// SPDX-FileCopyrightText: 2026 Tim Teichmann
// SPDX-License-Identifier: AGPL-3.0-only
import { DRAW, board, draw, hint, isCleared, newTavern, play, playable, solveFrom, type TavernState } from "../../src/trades/tavern/logic";
import { hintSweep, randBelow } from "./kit";

hintSweep<TavernState>({
  id: "tideturn",
  rule: "Every hint is a card the table lets you play (or the stock) on a way to a clear table; from a table that can't be cleared any more it gives none (the scene says to undo). Following hints clears the table.",
  make: newTavern,
  solved: (s) => isCleared(board(s)),
  follow: (s) => {
    const m = hint(s);
    if (m === null) return "no hint on a table that can be cleared";
    const ok = m === DRAW ? draw(s) : play(s, m);
    if (!ok) return `hinted move ${m} refused`;
    return isCleared(board(s)) || solveFrom(s.deal, board(s)) ? null : "hinted move leaves the table uncleared";
  },
  wander: (s, rng) => {
    const ms = playable(s);
    return ms.length && randBelow(rng, 3) ? play(s, ms[randBelow(rng, ms.length)]!) : draw(s);
  },
  finishable: (s) => solveFrom(s.deal, board(s)) !== null,
  stuck: (s) => (hint(s) === null ? null : "a hint on a table that can't be cleared"),
  cap: (s) => 4 * (solveFrom(s.deal, board(s))?.length ?? 0) + 1,
});
