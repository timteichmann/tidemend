// SPDX-FileCopyrightText: 2026 Tim Teichmann
// SPDX-License-Identifier: AGPL-3.0-only
import { hint, isSolved, newApothecary, pour, solve, type ApothecaryState } from "../../src/trades/apothecary/logic";
import { hintSweep, randBelow } from "./kit";

hintSweep<ApothecaryState>({
  id: "apothecary",
  rule: "Every hint is a pour the shelf allows that keeps the brew solvable; from a shelf that can't be sorted any more the hint gives none (the scene says to undo). Following hints sorts the shelf in at most 4x the solver's pours.",
  make: newApothecary,
  solved: (s) => isSolved(s.bottles),
  follow: (s) => {
    const m = hint(s);
    if (!m) return "no hint on a solvable shelf";
    if (pour(s, m[0], m[1]) <= 0) return `hinted pour ${m[0]}>${m[1]} refused`;
    return isSolved(s.bottles) || solve(s.bottles) ? null : "hinted pour leaves the shelf unsolvable";
  },
  wander: (s, rng) => {
    for (let k = 0; k < 40; k++) if (pour(s, randBelow(rng, s.bottles.length), randBelow(rng, s.bottles.length)) > 0) return true;
    return false;
  },
  finishable: (s) => solve(s.bottles) !== null,
  stuck: (s) => (hint(s) === null ? null : "a hint on a shelf that can't be sorted"),
  cap: (s) => 4 * (solve(s.bottles)?.length ?? 0) + 1,
});
