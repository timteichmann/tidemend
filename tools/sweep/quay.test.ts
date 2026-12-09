// SPDX-FileCopyrightText: 2026 Tim Teichmann
// SPDX-License-Identifier: AGPL-3.0-only
import { CARVED_STAGE, RUBBLE, TIERS, fitsAnywhere, fullLines, hint, isSolved, newQuay, place, restart, type QuayState } from "../../src/trades/quay/logic";
import { problems, sweep } from "./kit";

/** Lay the order to the end following hints, as a player would, checking the barrow never leaves them stuck. Returns a problem, or null and the stones it took. */
function layOut(s: QuayState): { problem: string | null; stones: number } {
  const work = JSON.parse(JSON.stringify(s)) as QuayState;
  for (let n = 0; n < 400; n++) {
    if (isSolved(work)) return { problem: null, stones: n };
    if (!work.barrow.some((b) => b && fitsAnywhere(work.grid, b.shape))) return { problem: `stuck after ${n} stones`, stones: n };
    const h = hint(work);
    if (!h) return { problem: "no hint, not done", stones: n };
    if (!place(work, h.slot, h.at)) return { problem: `hinted stone ${h.slot} doesn't fit at ${h.at}`, stones: n };
  }
  return { problem: "never finished in 400 stones", stones: 400 };
}

sweep<QuayState>({
  id: "quay",
  rule: "The frame starts with no full line and the tier's rubble; some stone on the barrow fits; following hints through `place` lays the order's courses, never left with no stone that fits; Restart deals the same stones again; a carved stone comes only from its stage.",
  make: newQuay,
  check: (s, stage) => {
    const { rows, cols } = fullLines(s.grid);
    const r = layOut(s);
    const again = JSON.parse(JSON.stringify(s)) as QuayState;
    const h = hint(again)!;
    place(again, h.slot, h.at);
    restart(again);
    return problems(
      rows.length + cols.length > 0 && "a full line at the start",
      s.grid.filter((v) => v === RUBBLE).length !== TIERS[s.puzzle.tier]!.rubble && "rubble count off the tier's",
      !s.barrow.some((b) => b && fitsAnywhere(s.grid, b.shape)) && "nothing on the barrow fits",
      isSolved(s) && "done from the start",
      r.problem,
      JSON.stringify([again.grid, again.barrow, again.rngState]) !== JSON.stringify([s.grid, s.barrow, s.rngState]) && "restart deals differently",
      s.puzzle.carveAt !== undefined && stage < CARVED_STAGE && "a carved stone before its stage",
    );
  },
  stats: (s) => ({ tier: s.puzzle.tier, need: s.puzzle.need, stones: layOut(s).stones }),
  tide: { trade: "quay" },
});
