// SPDX-FileCopyrightText: 2026 Tim Teichmann
// SPDX-License-Identifier: AGPL-3.0-only
import { BUOY, TIERS, buoyLit, isSolved, isTurnable, minFlips, newLighthouse, solve, turn, type LighthouseState } from "../../src/trades/lighthouse/logic";
import { problems, sweep } from "./kit";

/** Turn the mirrors that differ from a solution, through the game's own `turn`; returns the state after. */
function turnTo(s: LighthouseState, sol: Int8Array): LighthouseState {
  const work = { ...s, orient: [...s.puzzle.start], moves: [] } as LighthouseState;
  for (let i = 0; i < sol.length; i++) if (sol[i]! >= 0 && isTurnable(s.puzzle.cells[i]) && sol[i] !== work.orient[i]) turn(work, i);
  return work;
}

sweep<LighthouseState>({
  id: "lighthouse",
  rule: "Not every boat is lit at the start; some setting of the turnable mirrors lights every boat (turned through `turn`), and the solver's count of such routes is within the tier's limit (one more with a buoy); with a bell buoy, some solving route lights it and some does not, so it is a choice.",
  make: newLighthouse,
  check: (s) => {
    const p = s.puzzle;
    const all = solve(p, Infinity, 2_000_000);
    const buoy = p.cells.includes(BUOY);
    const max = TIERS[p.tier]!.maxSolutions + (buoy ? 1 : 0);
    const played = all.list.map((sol) => turnTo(s, sol));
    const lit = played.filter((w) => buoyLit(p, w.orient)).length;
    return problems(
      isSolved(s) && "every boat lit from the start",
      !all.complete && "the solver gave up",
      all.list.length === 0 && "no way to light every boat",
      played.some((w) => !isSolved(w)) && "a solver's route doesn't light every boat when turned",
      all.list.length > max && `${all.list.length} routes solve it, the tier allows ${max}`,
      buoy && lit === 0 && "no route lights the buoy",
      buoy && lit === played.length && "every route lights the buoy",
    );
  },
  stats: (s) => ({ tier: s.puzzle.tier, routes: solve(s.puzzle, Infinity, 2_000_000).list.length, flips: minFlips(s.puzzle, s.puzzle.start, solve(s.puzzle, Infinity, 2_000_000).list), buoy: s.puzzle.cells.includes(BUOY) ? 1 : 0 }),
  tide: { trade: "lighthouse" },
});
