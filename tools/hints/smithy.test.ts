// SPDX-FileCopyrightText: 2026 Tim Teichmann
// SPDX-License-Identifier: AGPL-3.0-only
import { hint, isSolved, newSmithy, work, type SmithyState } from "../../src/trades/smithy/logic";
import { hintSweep, randBelow } from "./kit";

hintSweep<SmithyState>({
  id: "smithy",
  rule: "Every hint names a span the smith can work (no crossing chain in the way): a wrong chain to take off first, else a link that follows. Following hints, one hammer stroke each, forges the answer in at most three strokes per span.",
  make: newSmithy,
  solved: isSolved,
  follow: (s) => {
    const h = hint(s);
    if (!h) return "no hint, not solved";
    return work(s, h.span) ? null : `hinted span ${h.span} refused (a crossing chain in the way)`;
  },
  wander: (s, rng) => {
    for (let k = 0; k < 40; k++) if (work(s, randBelow(rng, s.links.length))) return true;
    return false;
  },
  cap: (s) => 3 * s.links.length,
});
