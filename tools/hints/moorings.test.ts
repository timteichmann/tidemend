// SPDX-FileCopyrightText: 2026 Tim Teichmann
// SPDX-License-Identifier: AGPL-3.0-only
import { BOAT, EMPTY, WATER, hint, isBuoy, isSolved, newMoorings, paint, type MooringsState } from "../../src/trades/moorings/logic";
import { hintSweep, randBelow } from "./kit";

hintSweep<MooringsState>({
  id: "moorings",
  rule: "A hint first takes back a wrong mark (a boat where none goes, or water where one does), then moors a boat the field proves from the marks that are right. Marks can always be changed, so every field can be finished; following hints finishes it with one hint per boat or wrong mark at most.",
  make: newMoorings,
  solved: isSolved,
  follow: (s) => {
    const h = hint(s);
    if (!h) return "no hint, not solved";
    const want = s.puzzle.boats.includes(h.cell);
    if (h.kind === "boat" && !want) return `hinted a boat at ${h.cell}, where none goes`;
    if (h.kind === "wrong" && (s.marks[h.cell] === BOAT) === want) return `called the right mark at ${h.cell} wrong`;
    paint(s, [h.cell], want ? BOAT : WATER);
    return null;
  },
  wander: (s, rng) => {
    const n = s.puzzle.cols * s.puzzle.rows;
    for (let k = 0; k < 20; k++) {
      const i = randBelow(rng, n);
      if (isBuoy(s.puzzle, i)) continue;
      const m = [EMPTY, BOAT, WATER][randBelow(rng, 3)]! as 0 | 1 | 2;
      if (paint(s, [i], m).length) return true;
    }
    return false;
  },
  cap: (s) => s.puzzle.boats.length + s.puzzle.cols * s.puzzle.rows,
});
