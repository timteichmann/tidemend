// SPDX-FileCopyrightText: 2026 Tim Teichmann
// SPDX-License-Identifier: AGPL-3.0-only
import { DRAW, board, draw, hint, isCleared, newPyramid, partsOf, solveFrom, take, takes, type PyramidState } from "../../src/trades/tavern/pyramid";
import { hintSweep, randBelow } from "./kit";

hintSweep<PyramidState>({
  id: "pyramid",
  rule: "Every hint is a take the pyramid allows (or the stock) on a way to a clear table; from a table that can't be cleared any more it gives none (the scene says to undo). Following hints clears the table.",
  make: newPyramid,
  solved: (s) => isCleared(board(s)),
  follow: (s) => {
    const m = hint(s);
    if (m === null) return "no hint on a table that can be cleared";
    const ok = m === DRAW ? draw(s) : take(s, ...(partsOf(m) as [number, number?]));
    if (!ok) return `hinted move ${m} refused`;
    return isCleared(board(s)) || solveFrom(s.deal, board(s)) ? null : "hinted move leaves the table uncleared";
  },
  wander: (s, rng) => {
    const ms = takes(s.deal, board(s));
    if (ms.length && randBelow(rng, 3)) {
      const m = ms[randBelow(rng, ms.length)]!;
      return take(s, ...(partsOf(m) as [number, number?]));
    }
    return draw(s);
  },
  finishable: (s) => solveFrom(s.deal, board(s)) !== null,
  stuck: (s) => (hint(s) === null ? null : "a hint on a table that can't be cleared"),
  cap: (s) => 4 * (solveFrom(s.deal, board(s))?.length ?? 0) + 1,
});
