// SPDX-FileCopyrightText: 2026 Tim Teichmann
// SPDX-License-Identifier: AGPL-3.0-only
import { BOAT, BARGE_STAGE, bargeBoat, isSolved, moors, newMoorings, paint, solve, type MooringsState, type Puzzle } from "../../src/trades/moorings/logic";
import { problems, sweep } from "./kit";

/**
 * Count the ways to moor the field, up to `cap`, by brute force: boats laid
 * row by row within the counts, none touching, checked whole by `moors`.
 * Shares nothing with the game's reasoning, so it checks that reasoning.
 */
function countWays(p: Puzzle, cap = 2): number {
  const { cols, rows } = p;
  const colLeft = [...p.colCounts];
  const boats: number[] = [];
  const near = (i: number) => [...Array(cols * rows).keys()].filter((j) => Math.abs((j % cols) - (i % cols)) <= 1 && Math.abs(Math.floor(j / cols) - Math.floor(i / cols)) <= 1);
  const byBuoy = (i: number) => [i - cols, i + cols, i % cols ? i - 1 : -1, i % cols < cols - 1 ? i + 1 : -1].some((j) => p.buoys.includes(j));
  let found = 0;
  const row = (r: number, c: number, need: number): void => {
    if (found >= cap) return;
    if (need === 0) {
      if (r + 1 === rows) {
        if (colLeft.every((n) => n === 0) && moors(p, boats)) found++;
      } else row(r + 1, 0, p.rowCounts[r + 1]!);
      return;
    }
    for (let cc = c; cc <= cols - need; cc++) {
      const i = r * cols + cc;
      if (!colLeft[cc] || p.buoys.includes(i) || !byBuoy(i) || near(i).some((j) => boats.includes(j))) continue;
      colLeft[cc]!--;
      boats.push(i);
      row(r, cc + 2, need - 1);
      boats.pop();
      colLeft[cc]!++;
    }
  };
  row(0, 0, p.rowCounts[0]!);
  return found;
}

sweep<MooringsState>({
  id: "moorings",
  rule: "The stored boats moor the field and are the only way to (counted by brute force); the field reads to the end without a guess, every square it proves agreeing with the answer; nothing is marked at the start; mooring the answer through `paint` finishes it; a barge buoy has exactly one boat beside it, and only from its stage.",
  make: newMoorings,
  check: (s, stage) => {
    const p = s.puzzle;
    const r = solve(p, undefined, Infinity, true);
    const play = { ...s, marks: [...s.marks], history: [] } as MooringsState;
    paint(play, p.boats, BOAT);
    return problems(
      !moors(p, p.boats) && "the stored boats don't moor the field",
      countWays(p) !== 1 && `${countWays(p)} ways to moor it`,
      !r.done && "needs a guess",
      r.log.some((x) => (x.mark === BOAT) !== p.boats.includes(x.cell)) && "proved something the answer contradicts",
      s.marks.some((m) => m !== 0) && "marked at the start",
      !isSolved(play) && "mooring the answer doesn't finish it",
      p.barge !== undefined && bargeBoat(p) === null && "the barge's buoy has no single boat beside it",
      p.barge !== undefined && stage < BARGE_STAGE && "a barge before its stage",
    );
  },
  stats: (s) => ({ tier: s.puzzle.tier, boats: s.puzzle.boats.length, tries: solve(s.puzzle, undefined, Infinity, true).tries, barge: s.puzzle.barge === undefined ? 0 : 1 }),
  tide: { trade: "moorings" },
});
