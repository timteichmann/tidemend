// SPDX-FileCopyrightText: 2026 Tim Teichmann
// SPDX-License-Identifier: AGPL-3.0-only
import { hint, isSolved, newHarbor, slide, solve, type HarborState } from "../../src/trades/harbor/logic";
import { hintSweep, randBelow } from "./kit";

const shortest = (s: HarborState) => solve(s.charter.boats, s.charter.rocks, s.pos)?.length ?? 0;

hintSweep<HarborState>({
  id: "harbor",
  rule: "Every hint is a slide the boat can make, on a shortest way out from the position (slides are reversible, so every position can be finished): following hints frees the barge in exactly the fewest moves.",
  make: newHarbor,
  solved: (s) => isSolved(s.pos),
  follow: (s) => {
    const m = hint(s);
    if (!m) return "no hint, barge not out";
    const before = shortest(s);
    if (!slide(s, m[0], m[2])) return `hinted slide ${m.join(",")} refused`;
    return shortest(s) === before - 1 ? null : `hinted slide is off a shortest way (${before} to ${shortest(s)})`;
  },
  wander: (s, rng) => {
    for (let k = 0; k < 40; k++) if (slide(s, randBelow(rng, s.pos.length), randBelow(rng, 36))) return true;
    return false;
  },
  cap: (s) => shortest(s),
});
