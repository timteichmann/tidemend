// SPDX-FileCopyrightText: 2026 Tim Teichmann
// SPDX-License-Identifier: AGPL-3.0-only
import { TIERS, around, counts, deduce, dig, isSolved, newClams, toggleMark, type ClamState } from "../../src/trades/clams/logic";
import { problems, sweep } from "./kit";

/**
 * Read the flat to the end as a careful digger: dig only what the open
 * numbers prove empty and mark only what they prove holds a clam, through
 * the game's own `dig` and `toggleMark`. Returns a problem, or null and the
 * squares dug.
 */
function readOut(s: ClamState): string | null {
  const work = { ...s, dug: [...s.dug], marks: [], escaped: [] } as ClamState;
  const p = work.puzzle;
  const near = counts(p);
  for (let step = 0; step < 1000 && !isSolved(work); step++) {
    const r = deduce(p, work.dug, new Set(work.marks), near);
    for (const j of r.clams) {
      if (!p.clams.includes(j)) return `"proved" a clam under empty square ${j}`;
      if (!work.marks.includes(j)) toggleMark(work, j);
    }
    const safe = [...r.safe].filter((j) => !work.dug[j]);
    if (!safe.length) return "needs a guess";
    for (const j of safe) {
      const d = dig(work, j);
      if (d.kind === "escaped") return `"proved" square ${j} empty, but a clam was there`;
    }
  }
  return isSolved(work) && work.escaped.length === 0 ? null : "never finished";
}

sweep<ClamState>({
  id: "clams",
  rule: "The dry patch and its neighbours hold no clam, so it opens; the flat reads to the end by digging only squares the open numbers prove empty (played through `dig` and `toggleMark`, every proof checked against the real clams); a pearl sits in a real clam.",
  make: newClams,
  check: (s) => {
    const p = s.puzzle;
    return problems(
      [p.start, ...around(p.cols, p.rows, p.start)].some((i) => p.clams.includes(i)) && "a clam by the dry patch",
      !s.dug[p.start] && "the dry patch isn't open",
      new Set(p.clams).size !== p.clams.length && "two clams on one square",
      p.pearl !== undefined && !p.clams.includes(p.pearl) && "the pearl is in no clam",
      isSolved(s) && "done from the start",
      readOut(s),
    );
  },
  stats: (s) => ({ tier: s.puzzle.tier, clams: s.puzzle.clams.length, short: TIERS[s.puzzle.tier]!.clams - s.puzzle.clams.length, open: s.dug.filter(Boolean).length }),
  tide: { trade: "clams" },
});
