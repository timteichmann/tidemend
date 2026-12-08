// SPDX-FileCopyrightText: 2026 Tim Teichmann
// SPDX-License-Identifier: AGPL-3.0-only
import { CAPACITY, RECIPES, canEmpty, cloneShelf, hasMoves, isSolved, isTrivial, newApothecary, pour, solve, type ApothecaryState } from "../../src/trades/apothecary/logic";
import { problems, sweep } from "./kit";

/** Pour the solver's answer on a copy of the shelf, through the game's own `pour`. */
function solves(s: ApothecaryState): number | null {
  const sol = solve(s.brew.start, 2_000_000);
  if (!sol) return null;
  const work = { ...s, bottles: cloneShelf(s.brew.start), moves: [] } as ApothecaryState;
  for (const [from, to] of sol) if (pour(work, from, to) === 0) return null;
  return isSolved(work.bottles) ? sol.length : null;
}

sweep<ApothecaryState>({
  id: "apothecary",
  rule: "Every colour fills exactly one bottle's worth; the shelf is not sorted at the start and has a pour; a sequence of pours sorts it (replayed through `pour`); it is not trivially near-sorted; a moonwater bottle can be emptied on the way to a sorted shelf.",
  make: newApothecary,
  check: (s, stage) => {
    const start = s.brew.start;
    const units = new Map<number, number>();
    for (const b of start) for (const c of b) units.set(c, (units.get(c) ?? 0) + 1);
    const allowed = new Set([RECIPES[stage - 1]!.colors, RECIPES[Math.max(0, stage - 2)]!.colors]);
    return problems(
      [...units.values()].some((n) => n !== CAPACITY) && "a colour does not fill exactly one bottle",
      start.some((b) => b.length > CAPACITY) && "a bottle is overfull",
      !allowed.has(units.size) && `${units.size} colours at stage ${stage}`,
      isSolved(start) && "sorted from the start",
      !hasMoves(start) && "no pour at the start",
      solves(s) === null && "no way to sort it",
      isTrivial(start, s.brew.colors) && "trivial (nearly sorted)",
      s.brew.moon !== undefined && !canEmpty(start, s.brew.moon, 200_000) && `moonwater bottle ${s.brew.moon} can never be emptied`,
    );
  },
  stats: (s) => ({ pours: solve(s.brew.start, 2_000_000)?.length ?? -1, moon: s.brew.moon === undefined ? 0 : 1 }),
  tide: { trade: "apothecary" },
});
