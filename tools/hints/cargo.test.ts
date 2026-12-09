// SPDX-FileCopyrightText: 2026 Tim Teichmann
// SPDX-License-Identifier: AGPL-3.0-only
import { CELLS, hint, isSolved, newCargo, place, type CargoState } from "../../src/trades/cargo/logic";
import { hintSweep, randBelow } from "./kit";

hintSweep<CargoState>({
  id: "cargo",
  rule: "Every hint names a crate on the cart and a place it fits. Crates that fit nowhere are swapped, so every order can be finished; following hints sends off its loads in a few dozen crates.",
  make: newCargo,
  clone: (s) => JSON.parse(JSON.stringify(s)) as CargoState,
  solved: isSolved,
  follow: (s) => {
    const h = hint(s);
    if (!h) return "no hint, not done";
    return place(s, h.slot, h.at) ? null : `hinted crate ${h.slot} refused at ${h.at}`;
  },
  wander: (s, rng) => {
    for (let k = 0; k < 60; k++) if (place(s, randBelow(rng, 3), randBelow(rng, CELLS))) return true;
    return false;
  },
  cap: (s) => 40 + s.puzzle.need * 12,
});
