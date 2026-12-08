// SPDX-FileCopyrightText: 2026 Tim Teichmann
// SPDX-License-Identifier: AGPL-3.0-only
import { isSolved, newSmithy, reason, sealedInBrass, solveAll, spansOf, work, type SmithyState } from "../../src/trades/smithy/logic";
import { problems, sweep } from "./kit";

/** Lay the answer link by link through the game's own `work`, the brass rivet's last; returns the state after. */
function forge(s: SmithyState, answer: readonly number[]): SmithyState | null {
  const work_ = { ...s, links: s.links.map(() => 0), moves: [] } as SmithyState;
  const spans = spansOf(s.puzzle);
  const brass = s.puzzle.brass;
  const order = answer.map((_, i) => i).sort((a, b) => {
    const ta = Number(spans[a]!.a === brass || spans[a]!.b === brass);
    const tb = Number(spans[b]!.a === brass || spans[b]!.b === brass);
    return ta - tb;
  });
  for (const i of order) for (let k = 0; k < answer[i]!; k++) if (!work(work_, i)) return null;
  return work_;
}

sweep<SmithyState>({
  id: "smithy",
  rule: "Every rivet asks for 1 to 8 links; the plate has exactly one answer (by exhaustive search) and reasoning alone, without a guess, finds that answer; laying it (through `work`) finishes the plate; with a brass rivet, the answer can be laid with a link on the brass rivet last.",
  make: newSmithy,
  check: (s) => {
    const p = s.puzzle;
    const all = solveAll(p, 2, 5_000_000);
    const r = reason(p);
    const done = all.list[0] ? forge(s, all.list[0]) : null;
    return problems(
      p.rivets.some((v) => v.n < 1 || v.n > 8) && "a rivet asks for no links or too many",
      isSolved(s) && "finished from the start",
      !all.complete && "the search gave up",
      all.list.length === 0 && "no answer",
      all.list.length > 1 && "more than one answer",
      !r.links && "reasoning alone gets stuck: it needs a guess",
      r.links && all.list[0] && r.links.join() !== all.list[0].join() && "reasoning reaches another answer",
      all.list[0] && (!done || !isSolved(done)) && "laying the answer doesn't finish the plate",
      done && p.brass !== undefined && !sealedInBrass(done) && "the answer can't end on the brass rivet",
    );
  },
  stats: (s) => ({ tier: s.puzzle.tier, rivets: s.puzzle.rivets.length, probes: reason(s.puzzle).probes, brass: s.puzzle.brass === undefined ? 0 : 1 }),
  tide: { trade: "smithy" },
});
