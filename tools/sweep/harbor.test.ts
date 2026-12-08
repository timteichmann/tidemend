// SPDX-FileCopyrightText: 2026 Tim Teichmann
// SPDX-License-Identifier: AGPL-3.0-only
import { STAGE_AT, cellsOf, isSolved, newHarbor, raftLanded, slide, solve, solveRaft, targetFor, type HarborState, type Move } from "../../src/trades/harbor/logic";
import { rampAt } from "../../src/trades/stage";
import { problems, sweep } from "./kit";

/** Make the moves through the game's own `slide`; returns the state after, or null if one is blocked. */
function sail(s: HarborState, moves: readonly Move[]): HarborState | null {
  const work = { ...s, pos: [...s.charter.start], moves: [] } as HarborState;
  for (const [i, , to] of moves) if (!slide(work, i, to)) return null;
  return work;
}

sweep<HarborState>({
  id: "harbor",
  rule: "No two boats or rocks share a cell and none pokes out of the basin; the barge is not free at the start; the fewest moves that free it (breadth-first) are the charter's stated best, so the best-route bonus can be earned, and they play through `slide` counting that many moves; with a log raft, the barge can be freed with the raft landed, at 1 to 6 moves more than the best.",
  make: newHarbor,
  check: (s) => {
    const c = s.charter;
    const cells = new Set<number>();
    let clash = false;
    c.boats.forEach((b, i) => {
      for (const cell of cellsOf(b, c.start[i]!)) {
        if (cell < 0 || cell >= 36 || cells.has(cell)) clash = true;
        cells.add(cell);
      }
    });
    for (const [r, col] of c.rocks) {
      if (cells.has(r * 6 + col)) clash = true;
      cells.add(r * 6 + col);
    }
    const best = solve(c.boats, c.rocks, c.start, 5_000_000);
    const out = best && sail(s, best);
    const raft = c.raft ? solveRaft(c, c.start) : null;
    const rafted = raft && sail(s, raft);
    return problems(
      clash && "boats or rocks overlap or poke out",
      isSolved(c.start) && "the barge is free from the start",
      !best && "the barge can't get out",
      best && best.length !== c.optimal && `the best way out takes ${best.length} moves, the charter says ${c.optimal}`,
      best && (!out || !isSolved(out.pos) || out.moves.length !== best.length) && "the best way out doesn't play move for move",
      c.raft && !raft && "the barge can't get out with the raft landed",
      raft && (raft.length - c.optimal < 1 || raft.length - c.optimal > 6) && `landing the raft costs ${raft.length - c.optimal} moves`,
      raft && (!rafted || !isSolved(rafted.pos) || !raftLanded(c, rafted.pos)) && "the raft's way out doesn't play",
    );
  },
  stats: (s) => {
    const t = targetFor(rampAt(STAGE_AT, s.stage));
    return { optimal: s.charter.optimal, belowTarget: s.charter.optimal < t.lo ? 1 : 0, boats: s.charter.boats.length, raft: s.charter.raft ? 1 : 0 };
  },
  tide: { trade: "harbor" },
});
