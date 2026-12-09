// SPDX-FileCopyrightText: 2026 Tim Teichmann
// SPDX-License-Identifier: AGPL-3.0-only
import { dig, hint, isSolved, newClams, toggleMark, type ClamState } from "../../src/trades/clams/logic";
import { hintSweep, randBelow } from "./kit";

hintSweep<ClamState>({
  id: "clams",
  rule: "Every hint names a wrong mark (to lift), a square proved empty (to dig) or proved a clam (to mark), and is right; it never sends the digger onto a clam. Following hints clears the flat, at most two hints per square.",
  make: newClams,
  solved: isSolved,
  follow: (s) => {
    const h = hint(s);
    if (!h) return "no hint, flat not done";
    if (h.kind === "dig") {
      const r = dig(s, h.cell);
      return r.kind === "escaped" ? `hint dug ${h.cell}, a clam` : r.kind === "none" ? `digging ${h.cell} refused` : null;
    }
    return toggleMark(s, h.cell) ? null : `marking ${h.cell} refused`;
  },
  wander: (s, rng) => {
    // A lucky dig of empty sand, or a mark anywhere (right or wrong).
    const n = s.dug.length;
    for (let k = 0; k < 40; k++) {
      const i = randBelow(rng, n);
      if (randBelow(rng, 3) === 0) {
        if (toggleMark(s, i)) return true;
      } else if (!s.puzzle.clams.includes(i) && !s.marks.includes(i) && dig(s, i).kind === "opened") return true;
    }
    return false;
  },
  cap: (s) => 2 * s.dug.length,
});
