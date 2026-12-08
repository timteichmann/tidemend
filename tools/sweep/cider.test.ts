// SPDX-FileCopyrightText: 2026 Tim Teichmann
// SPDX-License-Identifier: AGPL-3.0-only
import { isFloor, isSolved, move, newCider, solve, step, walkTo, type CiderState, type Dir, type Push } from "../../src/trades/cider/logic";
import { problems, sweep } from "./kit";

/** Play pushes from the start through the game's own `walkTo` and `move`; returns the finished state or null. */
function play(s: CiderState, pushes: readonly Push[]): CiderState | null {
  const work = { ...s, crates: [...s.puzzle.crates], worker: s.puzzle.worker, history: [], pushes: 0 } as CiderState;
  for (const { crate, dir } of pushes) {
    const c = work.crates[crate]!;
    const stand = step(work.puzzle, c, ((dir + 2) % 4) as Dir);
    if (stand !== work.worker && !walkTo(work, stand)) return null;
    const r = move(work, dir);
    if (r.kind !== "push" || r.crate !== crate) return null;
  }
  return work;
}

sweep<CiderState>({
  id: "cider",
  rule: "Every crate and the hedgehog stand on floor, one to a square, as many crates as beds (plus the russets); not every crate starts on a bed; the crates can all be pushed onto beds (played through `walkTo` and `move`) and the stated pushes are the fewest that do it; with russets, the order can be finished both with them sent down the hatch and with them left standing.",
  make: newCider,
  check: (s) => {
    const p = s.puzzle;
    const pose = { worker: p.worker, crates: p.crates };
    const sol = solve(p, pose, 3_000_000);
    const done = sol && play(s, sol);
    const down = p.russet !== undefined ? solve(p, pose, 3_000_000, true) : null;
    const downDone = down && play(s, down);
    const beds = p.crates.length - (p.russet !== undefined ? 1 : 0);
    return problems(
      beds !== p.goals.length && `${beds} crates for ${p.goals.length} beds`,
      [p.worker, ...p.crates].some((i) => !isFloor(p, i)) && "something stands in a wall",
      new Set([p.worker, ...p.crates]).size !== p.crates.length + 1 && "two things on one square",
      isSolved({ ...pose, puzzle: p }) && "done from the start",
      !sol && "the crates can't all reach a bed",
      sol && !done && "the solver's pushes don't play",
      done && !isSolved(done) && "the solver's pushes don't finish",
      sol && sol.length !== p.pushes && `${sol.length} pushes do it, the cellar says ${p.pushes}`,
      p.russet !== undefined && !down && "the russets can't go down the hatch on a finished order",
      down && (!downDone || !isSolved(downDone) || downDone.crates[p.russet!] !== -1) && "the hatch solution doesn't play",
    );
  },
  stats: (s) => ({ tier: s.puzzle.tier, crates: s.puzzle.goals.length, pushes: s.puzzle.pushes, russets: s.puzzle.russet === undefined ? 0 : 1 }),
  tide: { trade: "cider" },
});
