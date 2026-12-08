// SPDX-FileCopyrightText: 2026 Tim Teichmann
// SPDX-License-Identifier: AGPL-3.0-only
import { TIERS, candidates, isSolved, newBellTower, parOf, place, ring, clearDraft, type BellState } from "../../src/trades/belltower/logic";
import { hash2 } from "../../src/engine/rng";
import { problems, sweep } from "./kit";

/**
 * Ring the peal as a ringer who always tries some peal that fits every answer
 * so far (picked at random), through the game's own `place` and `ring`.
 * Returns the tries it took.
 */
function ringOut(s: BellState, salt: number): number {
  const work = { ...s, tries: [], draft: s.draft.map(() => -1) } as BellState;
  for (let k = 0; k < 50 && !isSolved(work); k++) {
    const left = candidates(work.puzzle, work.tries);
    if (!left.length) return Infinity;
    const next = left[hash2(salt, k) % left.length]!;
    clearDraft(work);
    for (const b of next) if (place(work, b) !== "ok") return Infinity;
    if (ring(work) !== "ok") return Infinity;
  }
  return isSolved(work) ? work.tries.length : Infinity;
}

sweep<BellState>({
  id: "belltower",
  rule: "The peal has one bell per place from the tower's bells, none twice unless the tier allows repeats; a ringer who only tries peals that fit every answer so far finds it (rung through `place` and `ring`); the par for a clean peal is met by such a ringer about three times in four.",
  make: newBellTower,
  check: (s) => {
    const p = s.puzzle;
    const t = TIERS[p.tier]!;
    return problems(
      (p.slots !== t.slots || p.bells !== t.bells || p.repeats !== t.repeats) && "puzzle does not match its tier",
      p.peal.length !== p.slots && "peal has the wrong length",
      p.peal.some((b) => !Number.isInteger(b) || b < 0 || b >= p.bells) && "peal rings a bell the tower lacks",
      !p.repeats && new Set(p.peal).size !== p.peal.length && "a bell rings twice in a peal without repeats",
      s.tries.length > 0 && "starts with tries",
      ringOut(s, 1) === Infinity && "a careful ringer never finds it",
    );
  },
  stats: (s) => {
    let inPar = 0;
    let sum = 0;
    for (let k = 0; k < 4; k++) {
      const n = ringOut(s, k + 7);
      sum += n;
      if (n <= parOf(s.puzzle)) inPar++;
    }
    return { tier: s.puzzle.tier, tries: sum / 4, inPar: inPar / 4 };
  },
  tide: { trade: "belltower" },
});
