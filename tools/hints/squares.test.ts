// SPDX-FileCopyrightText: 2026 Tim Teichmann
// SPDX-License-Identifier: AGPL-3.0-only
import { CELLS, hint, isFull, newSquares, place, type SquaresState } from "../../src/trades/tavern/squares";
import { hintSweep, randBelow } from "./kit";

hintSweep<SquaresState>({
  id: "squares",
  rule: "Every hint is an empty square for the card in hand. Following hints fills the grid, one hint per card. (Whether a hinted grid reaches the target is the deal sweep's sensible-player check.)",
  make: newSquares,
  solved: isFull,
  follow: (s) => {
    const c = hint(s);
    if (c === null) return "no hint, grid not full";
    return place(s, c) ? null : `hinted square ${c} refused`;
  },
  wander: (s, rng) => {
    for (let k = 0; k < 40; k++) if (place(s, randBelow(rng, CELLS))) return true;
    return false;
  },
  cap: () => CELLS,
});
