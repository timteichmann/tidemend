// SPDX-FileCopyrightText: 2026 Tim Teichmann
// SPDX-License-Identifier: AGPL-3.0-only
import { flumes, hint, isSolved, newTideMill, turn, type TideMillState } from "../../src/trades/tidemill/logic";
import { hintSweep, randBelow } from "./kit";

hintSweep<TideMillState>({
  id: "tidemill",
  rule: "Every hint sets one wrong flume right and pins it (turns are reversible, so every mill can be finished). Following hints finishes the mill with one hint per wrong flume at most.",
  make: newTideMill,
  solved: isSolved,
  follow: (s) => {
    const before = s.tiles.join();
    const h = hint(s);
    if (!h) return "no hint, not solved";
    if (s.tiles[h.cell] !== s.puzzle.solution[h.cell]) return `hinted flume ${h.cell} not set right`;
    return s.tiles.join() === before && !h.wasPinned ? "hint changed nothing" : null;
  },
  wander: (s, rng) => {
    const f = flumes(s.puzzle);
    for (let k = 0; k < 20; k++) if (turn(s, f[randBelow(rng, f.length)]!)) return true;
    return false;
  },
  cap: (s) => flumes(s.puzzle).length,
});
