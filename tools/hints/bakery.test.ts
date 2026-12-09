// SPDX-FileCopyrightText: 2026 Tim Teichmann
// SPDX-License-Identifier: AGPL-3.0-only
import { hint, isSolved, newBakery, place, type BakeryState } from "../../src/trades/bakery/logic";
import { hintSweep, randBelow } from "./kit";

hintSweep<BakeryState>({
  id: "bakery",
  rule: "Every hint sets a piece where it fits, keeping a full tray possible with what is already on it; when nothing can fill the tray from here, it names the pieces to lift off. Following hints fills the tray, at most two hints per piece.",
  make: newBakery,
  solved: isSolved,
  follow: (s) => {
    const h = hint(s);
    if (!h) return "no hint, tray not full";
    if (h.kind === "place") return place(s, h.piece, h.spot) ? null : `placing piece ${h.piece} refused`;
    for (const i of h.pieces) if (!place(s, i, [s.spots[i]![0], -1, -1])) return `lifting piece ${i} refused`;
    return null;
  },
  wander: (s, rng) => {
    const b = s.batch;
    for (let k = 0; k < 80; k++) if (place(s, randBelow(rng, b.pieces.length), [randBelow(rng, 4), randBelow(rng, b.cols), randBelow(rng, b.rows)])) return true;
    return false;
  },
  cap: (s) => 2 * s.batch.pieces.length,
});
