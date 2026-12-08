// SPDX-FileCopyrightText: 2026 Tim Teichmann
// SPDX-License-Identifier: AGPL-3.0-only
import { countSolutions, isSolved, isValidSolution, newGarden, plant, shapeOf, solveLogic, type GardenState } from "../../src/trades/garden/logic";
import { problems, sweep } from "./kit";

/** Plant the answer through the game's own `plant`, the bee's bed first if there is one; returns the unit finished first. */
function plantOut(s: GardenState): { solved: boolean; first: number | undefined } {
  const work = { ...s, cells: [...s.cells], notes: [...s.notes], history: [] } as GardenState;
  delete work.first;
  delete work.firstAt;
  const { size, solution, bee } = s.puzzle;
  const order = [...solution.keys()];
  if (bee !== undefined) {
    const bed = new Set(shapeOf(size).units[2 * size + bee]);
    order.sort((a, b) => Number(bed.has(b)) - Number(bed.has(a)));
  }
  for (const i of order) if (!work.cells[i]) plant(work, i, solution[i]!);
  return { solved: isSolved(work), first: work.first };
}

sweep<GardenState>({
  id: "garden",
  rule: "The plot has exactly one way to finish (counted by brute force); the techniques of its tier alone (singles, and for the hardest locked candidates and naked pairs) work it out to that answer, so it never needs a guess; it is not finished at the start; planting the answer (through `plant`) finishes it; with a bee skep, planting its bed first finishes that bed before any other row, column or bed.",
  make: newGarden,
  check: (s) => {
    const p = s.puzzle;
    const logic = solveLogic(p.size, p.givens, p.tier === 2);
    const out = plantOut(s);
    return problems(
      !isValidSolution(p.size, p.solution) && "the stored answer breaks the rules",
      p.givens.some((v, i) => v && v !== p.solution[i]) && "a starting plant differs from the answer",
      countSolutions(p.size, p.givens, 2) !== 1 && "not exactly one way to finish",
      !logic && "the tier's techniques get stuck: it needs a guess",
      logic && logic.grid.some((v, i) => v !== p.solution[i]) && "the techniques reach a different answer",
      s.cells.every(Boolean) && "finished from the start",
      !out.solved && "planting the answer doesn't finish the plot",
      p.bee !== undefined && out.first !== 2 * p.size + p.bee && "the bee's bed can't be finished first",
    );
  },
  stats: (s) => ({ size: s.puzzle.size, tier: s.puzzle.tier, givens: s.puzzle.givens.filter(Boolean).length, needsMore: s.puzzle.tier === 2 && !solveLogic(s.puzzle.size, s.puzzle.givens, false) ? 1 : 0, bee: s.puzzle.bee === undefined ? 0 : 1 }),
  tide: { trade: "garden" },
});
