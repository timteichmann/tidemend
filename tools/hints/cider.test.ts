// SPDX-FileCopyrightText: 2026 Tim Teichmann
// SPDX-License-Identifier: AGPL-3.0-only
import { hint, isSolved, move, newCider, solve, walkTo, type CiderState, type Dir } from "../../src/trades/cider/logic";
import { hintSweep, randBelow } from "./kit";

hintSweep<CiderState>({
  id: "cider",
  rule: "Every hint is the next push of a shortest solution from here: the worker can walk to its spot and the push goes; from a cellar that can't be finished any more it says a crate is stuck. Following hints stacks the press in exactly the fewest pushes.",
  make: newCider,
  solved: isSolved,
  follow: (s) => {
    const h = hint(s);
    if (!h) return "no hint, cellar not done";
    if (h.kind === "stuck") return "says stuck on a cellar that can be finished";
    // walkTo takes the worker there, round the crates, in one go.
    if (s.worker !== h.stand && !walkTo(s, h.stand)) return `can't walk to ${h.stand}`;
    const r = move(s, h.dir);
    return r.kind === "push" && r.crate === h.crate ? null : `hinted push: ${r.kind}`;
  },
  wander: (s, rng) => move(s, randBelow(rng, 4) as Dir).kind !== "blocked",
  finishable: (s) => solve(s.puzzle, s) !== null,
  stuck: (s) => (hint(s)?.kind === "stuck" ? null : "no stuck note on a cellar that can't be finished"),
  cap: (s) => solve(s.puzzle, s)?.length ?? 0,
});
