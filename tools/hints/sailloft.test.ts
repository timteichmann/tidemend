// SPDX-FileCopyrightText: 2026 Tim Teichmann
// SPDX-License-Identifier: AGPL-3.0-only
import { BLANK, CROSS, FILL, hint, isSolved, newSailloft, paint, type SailloftState } from "../../src/trades/sailloft/logic";
import { hintSweep, randBelow } from "./kit";

hintSweep<SailloftState>({
  id: "sailloft",
  rule: "Every hint names a wrong mark (to clear) or a square its row or column already decides, and says it right. Following hints finishes the sail, at most one hint per square plus one per wrong mark.",
  make: newSailloft,
  solved: isSolved,
  follow: (s) => {
    const h = hint(s);
    if (!h) return "no hint, sail not finished";
    if (h.kind === "mistake") return paint(s, [h.cell], BLANK) > 0 ? null : `clearing ${h.cell} refused`;
    return paint(s, [h.cell], h.fill ? FILL : CROSS) > 0 ? null : `marking ${h.cell} refused`;
  },
  wander: (s, rng) => paint(s, [randBelow(rng, s.cells.length)], randBelow(rng, 2) ? FILL : CROSS) > 0,
  cap: (s) => 2 * s.cells.length,
});
