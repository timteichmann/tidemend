// SPDX-FileCopyrightText: 2026 Tim Teichmann
// SPDX-License-Identifier: AGPL-3.0-only
import { MAX_SIZE, MIN_SIZE, STAGE_AT, TIERS, cellsAt, isConnected, isSolved, newBakery, place, restart, solve, tierFor, type BakeryState, type Spot } from "../../src/trades/bakery/logic";
import { rampAt } from "../../src/trades/stage";
import { problems, sweep } from "./kit";

/** Set the solver's answer on a fresh copy of the batch, piece by piece, through the game's own `place`. */
function fills(s: BakeryState, sol: readonly Spot[]): boolean {
  const work = { ...s, spots: [], moves: [] } as unknown as BakeryState;
  restart(work);
  for (const [i, spot] of sol.entries()) if (!place(work, i, spot)) return false;
  return isSolved(work);
}

/** Ways to fill the tray (up to 5000), and how many put the tart over the warm spot. */
function tartWays(s: BakeryState): { ways: number; warm: number; gaveUp: boolean } {
  const b = s.batch;
  let warm = 0;
  const r = solve(b, [], 5000, 2_000_000, (spots) => {
    if (cellsAt(b.pieces[b.tart!]!, spots[b.tart!]!).some(([x, y]) => y * b.cols + x === b.warm)) warm++;
  });
  return { ways: r.count, warm, gaveUp: r.gaveUp };
}

sweep<BakeryState>({
  id: "bakery",
  rule: "The pastries cover exactly the tray's unburnt cells; each is one connected piece of 2 to 5 cells; the tray starts empty; some placing of them fills it (set through `place`); with a cherry tart, some way of filling the tray puts it over the warm spot and some way does not.",
  make: newBakery,
  check: (s, stage) => {
    const b = s.batch;
    const area = b.cols * b.rows - b.blocked.length;
    const cells = b.pieces.reduce((n, p) => n + p.cells.length, 0);
    const r = solve(b, [], 1, 5_000_000);
    const top = tierFor(rampAt(STAGE_AT, stage));
    const tart = b.tart !== undefined ? tartWays(s) : null;
    return problems(
      cells !== area && `pieces cover ${cells} cells, the tray has ${area}`,
      b.pieces.some((p) => p.cells.length < MIN_SIZE || p.cells.length > MAX_SIZE || !isConnected(p.cells)) && "a piece is too small, too big or in bits",
      (b.cols !== TIERS[b.tier]!.cols || b.rows !== TIERS[b.tier]!.rows) && "tray size does not match its tier",
      b.tier !== top && !(top >= 5 && b.tier === top - 2) && `tier ${b.tier} at stage ${stage}`,
      s.spots.some((sp) => sp[1] >= 0) && "a piece starts on the tray",
      !r.first && (r.gaveUp ? "solver gave up" : "no way to fill the tray"),
      r.first && !fills(s, r.first) && "the solver's answer does not place",
      tart && !tart.gaveUp && tart.warm === 0 && "the tart can never sit over the warm spot",
      tart && !tart.gaveUp && tart.warm === tart.ways && "every way of filling the tray bakes the tart",
    );
  },
  stats: (s) => {
    const r = solve(s.batch, [], 50, 2_000_000);
    return { pieces: s.batch.pieces.length, ways: r.gaveUp ? 999 : r.count, tart: s.batch.tart === undefined ? 0 : 1 };
  },
  tide: { trade: "bakery" },
});
