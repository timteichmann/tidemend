// SPDX-FileCopyrightText: 2026 Tim Teichmann
// SPDX-License-Identifier: AGPL-3.0-only
import { hint, isSolved, isTurnable, newLighthouse, turn, type LighthouseState } from "../../src/trades/lighthouse/logic";
import { hintSweep, randBelow } from "./kit";

hintSweep<LighthouseState>({
  id: "lighthouse",
  rule: "Every hint is a turnable mirror that is wrong in the solution closest to the bay (turns are reversible, so every bay can be finished). Following hints, turning the hinted mirror each time, lights the way in at most three turns per mirror.",
  make: newLighthouse,
  solved: isSolved,
  follow: (s) => {
    const c = hint(s);
    if (c === null) return "no hint, not solved";
    if (!isTurnable(s.puzzle.cells[c])) return `hinted cell ${c} can't turn`;
    return turn(s, c) ? null : `hinted turn of ${c} refused`;
  },
  wander: (s, rng) => {
    const cells = s.orient.map((_, i) => i).filter((i) => isTurnable(s.puzzle.cells[i]));
    return cells.length > 0 && turn(s, cells[randBelow(rng, cells.length)]!);
  },
  cap: (s) => 3 * s.orient.filter((_, i) => isTurnable(s.puzzle.cells[i])).length,
});
