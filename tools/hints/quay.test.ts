// SPDX-FileCopyrightText: 2026 Tim Teichmann
// SPDX-License-Identifier: AGPL-3.0-only
import { CELLS, hint, isSolved, newQuay, place, type QuayState } from "../../src/trades/quay/logic";
import { hintSweep, randBelow } from "./kit";

hintSweep<QuayState>({
  id: "quay",
  rule: "Every hint names a stone on the barrow and a place it fits. Stones that fit nowhere are swapped, so every order can be finished; following hints lays its courses in a few dozen stones.",
  make: newQuay,
  clone: (s) => JSON.parse(JSON.stringify(s)) as QuayState,
  solved: isSolved,
  follow: (s) => {
    const h = hint(s);
    if (!h) return "no hint, not done";
    return place(s, h.slot, h.at) ? null : `hinted stone ${h.slot} refused at ${h.at}`;
  },
  wander: (s, rng) => {
    for (let k = 0; k < 60; k++) if (place(s, randBelow(rng, 3), randBelow(rng, CELLS))) return true;
    return false;
  },
  cap: (s) => 40 + s.puzzle.need * 12,
});
