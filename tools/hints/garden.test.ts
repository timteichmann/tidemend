// SPDX-FileCopyrightText: 2026 Tim Teichmann
// SPDX-License-Identifier: AGPL-3.0-only
import { hint, isSolved, newGarden, plant, type GardenState } from "../../src/trades/garden/logic";
import { hintSweep, randBelow } from "./kit";

hintSweep<GardenState>({
  id: "garden",
  rule: "Every hint names a herb planted in the wrong patch (to dig up) or a patch whose herb follows from the plot as planted, and the herb is the right one. Following hints fills the plot, at most one hint per patch plus one per wrong herb.",
  make: newGarden,
  solved: isSolved,
  follow: (s) => {
    const h = hint(s);
    if (!h) return "no hint, plot not full";
    if (h.kind === "mistake") {
      if (s.cells[h.cell] === s.puzzle.solution[h.cell]) return `patch ${h.cell} called wrong but is right`;
      // Tapping the planted herb again digs it up.
      return plant(s, h.cell, s.cells[h.cell]!) ? null : `digging up ${h.cell} refused`;
    }
    if (h.herb !== s.puzzle.solution[h.cell]) return `hinted herb ${h.herb} at ${h.cell} is wrong`;
    return plant(s, h.cell, h.herb) ? null : `planting ${h.herb} at ${h.cell} refused`;
  },
  wander: (s, rng) => {
    for (let k = 0; k < 40; k++) if (plant(s, randBelow(rng, s.cells.length), 1 + randBelow(rng, s.puzzle.size))) return true;
    return false;
  },
  cap: (s) => 2 * s.cells.length,
});
