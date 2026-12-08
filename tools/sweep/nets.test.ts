// SPDX-FileCopyrightText: 2026 Tim Teichmann
// SPDX-License-Identifier: AGPL-3.0-only
import { MAX_SIZE, MIN_SIZE, STAGE_AT, beginStroke, commitStroke, extendStroke, isSolved, newNets, solveNet, type NetsState } from "../../src/trades/nets/logic";
import { rampAt } from "../../src/trades/stage";
import { problems, sweep } from "./kit";

/** Draw the stored solution, line by line, through the game's own strokes; returns whether the net is mended. */
function mend(s: NetsState): boolean {
  const work = { ...s, paths: s.net.ends.map(() => []), history: [] } as NetsState;
  for (const path of s.net.solution) {
    const st = beginStroke(work.net, work.paths, path[0]!);
    if (!st) return false;
    for (const c of path.slice(1)) if (!extendStroke(work.net, st, c)) return false;
    commitStroke(work, st);
  }
  return isSolved(work.net, work.paths);
}

/** The net size a building stage plays at (the stage below now and then, for a breather). */
const sizeAt = (stage: number) => Math.min(MAX_SIZE, MIN_SIZE + Math.floor(rampAt(STAGE_AT, stage) / 3));

sweep<NetsState>({
  id: "nets",
  rule: "Every float pairs up with its twin and no cell holds two floats; the net is not mended at the start; the stored solution, drawn through the game's strokes, mends it; the net is the size of its building stage (or one smaller, for a breather), the tide puzzle too.",
  make: newNets,
  check: (s, stage) => {
    const n = s.net;
    const floats = n.ends.flat();
    const want = sizeAt(stage);
    return problems(
      new Set(floats).size !== floats.length && "two floats on one cell",
      isSolved(n, s.paths) && "mended from the start",
      !mend(s) && "the stored solution doesn't mend it",
      n.size !== want && !(want >= 8 && n.size === want - 1) && `a ${n.size}x${n.size} net at stage ${stage}`,
    );
  },
  stats: (s) => {
    const r = solveNet(s.net.size, s.net.ends, 2, 2_000_000);
    return { size: s.net.size, pairs: s.net.ends.length, unique: !r.gaveUp && r.count === 1 ? 1 : 0, gaveUp: r.gaveUp ? 1 : 0 };
  },
  tide: { trade: "nets" },
});
