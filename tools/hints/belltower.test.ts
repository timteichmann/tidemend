// SPDX-FileCopyrightText: 2026 Tim Teichmann
// SPDX-License-Identifier: AGPL-3.0-only
import { candidates, hint, isSolved, newBellTower, place, ring, clearDraft, useHint, type BellState } from "../../src/trades/belltower/logic";
import { hintSweep, randBelow } from "./kit";

hintSweep<BellState>({
  id: "belltower",
  rule: "Every hint is proved by the answers so far: a bell's place, a bell that isn't in the peal, or a peal that fits every answer (which the ringer then rings). Following hints rings the peal, never ringing a peal twice.",
  make: newBellTower,
  solved: isSolved,
  follow: (s) => {
    const h = hint(s);
    if (!h) return "no hint, peal not found";
    const left = candidates(s.puzzle, s.tries).map((c) => c.join());
    if (h.kind === "place" && !left.every((c) => c.split(",")[h.slot] === String(h.bell))) return `place of bell ${h.bell} not proved`;
    if (h.kind === "try" && !left.includes(h.peal.join())) return "hinted peal doesn't fit the answers";
    useHint(s, h);
    if (h.kind !== "try") return null;
    const r = ring(s);
    return r === "ok" ? null : `ringing the hinted peal: ${r}`;
  },
  wander: (s, rng) => {
    // A ringer's own guess: any peal they may ring.
    clearDraft(s);
    for (let k = 0; k < 40 && s.draft.includes(-1); k++) place(s, randBelow(rng, s.puzzle.bells));
    return ring(s) === "ok";
  },
  cap: (s) => 3 * s.puzzle.slots + s.puzzle.bells + 20,
});
