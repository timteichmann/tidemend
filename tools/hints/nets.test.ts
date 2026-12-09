// SPDX-FileCopyrightText: 2026 Tim Teichmann
// SPDX-License-Identifier: AGPL-3.0-only
import { beginStroke, commitStroke, extendStroke, isSolved, newNets, useHint, type NetsState } from "../../src/trades/nets/logic";
import { hintSweep, randBelow } from "./kit";

hintSweep<NetsState>({
  id: "nets",
  rule: "Every hint lays one pair's line as in the solution, longest first, cutting what is in its way. Following hints mends the net with at most two hints per pair (a line cut by a later one is laid again).",
  make: newNets,
  solved: (s) => isSolved(s.net, s.paths),
  follow: (s) => (useHint(s) < 0 ? "no hint, net not mended" : null),
  wander: (s, rng) => {
    // A line wandering from one of a pair's floats, as far as it goes in 2 to 9 steps.
    const n = s.net.size;
    const end = s.net.ends[randBelow(rng, s.net.ends.length)]![randBelow(rng, 2)]!;
    const stroke = beginStroke(s.net, s.paths, end);
    if (!stroke) return false;
    for (let k = 2 + randBelow(rng, 8); k > 0; k--) {
      const head = stroke.path[stroke.path.length - 1]!;
      const nexts = [head - n, head + n, head % n ? head - 1 : -1, (head + 1) % n ? head + 1 : -1].filter((c) => c >= 0 && c < n * n);
      if (!extendStroke(s.net, stroke, nexts[randBelow(rng, nexts.length)]!)) break;
    }
    return stroke.path.length > 1 && commitStroke(s, stroke);
  },
  cap: (s) => 2 * s.net.solution.length,
});
