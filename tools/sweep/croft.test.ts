// SPDX-FileCopyrightText: 2026 Tim Teichmann
// SPDX-License-Identifier: AGPL-3.0-only
import { colorCounts, isDone, newCroft, playout, replay, solve, startPlay, type CroftState } from "../../src/trades/croft/logic";
import { problems, sweep } from "./kit";

sweep<CroftState>({
  id: "croft",
  rule: "The picture is square with no gaps; the spools of each colour hold exactly its stitches; the picture is not done at the start; the stored solution unravels it (replayed through `take`), and so does an independent search.",
  make: newCroft,
  check: (s) => {
    const p = s.puzzle;
    const size = p.rows.length;
    const held = new Map<string, number>();
    for (const col of p.columns) for (const sp of col) held.set(sp.c, (held.get(sp.c) ?? 0) + sp.n);
    const need = colorCounts(p.rows);
    const r = replay(p, p.solution);
    const again = solve(p, undefined, 200_000);
    return problems(
      p.rows.some((row) => row.length !== size) && "the picture is not square",
      [...need].some(([c, n]) => held.get(c) !== n) || held.size !== need.size ? "spools don't match the picture's colours" : null,
      p.columns.some((c) => c.some((sp) => sp.n <= 0)) && "an empty spool",
      isDone(startPlay(p)) && "done from the start",
      r.valid !== p.solution.length && `the stored solution's tap ${r.valid + 1} can't be made`,
      !isDone(r.play) && "the stored solution doesn't unravel it",
      again && !isDone(replay(p, again).play) && "the search's answer doesn't unravel it",
      !again && "the search finds no way to unravel it",
    );
  },
  stats: (s) => {
    const p = s.puzzle;
    let stuck = 0;
    const rng = { rngState: 12345 };
    for (let k = 0; k < 16; k++) if (!playout(rng, p)) stuck++;
    return { size: p.rows.length, slots: p.slots, spools: p.columns.flat().length, carelessStuck: stuck / 16 };
  },
  tide: { trade: "croft" },
});
