// SPDX-FileCopyrightText: 2026 Tim Teichmann
// SPDX-License-Identifier: AGPL-3.0-only
import { SEALED_STAGE, BARREL, TIERS, fitsAnywhere, fullLines, hint, isSolved, newCargo, place, restart, type CargoState } from "../../src/trades/cargo/logic";
import { problems, sweep } from "./kit";

/** Load the order to the end following hints, as a player would, checking the cart never leaves them stuck. Returns a problem, or null and the crates it took. */
function layOut(s: CargoState): { problem: string | null; crates: number } {
  const work = JSON.parse(JSON.stringify(s)) as CargoState;
  for (let n = 0; n < 400; n++) {
    if (isSolved(work)) return { problem: null, crates: n };
    if (!work.cart.some((b) => b && fitsAnywhere(work.grid, b.shape))) return { problem: `stuck after ${n} crates`, crates: n };
    const h = hint(work);
    if (!h) return { problem: "no hint, not done", crates: n };
    if (!place(work, h.slot, h.at)) return { problem: `hinted crate ${h.slot} doesn't fit at ${h.at}`, crates: n };
  }
  return { problem: "never finished in 400 stones", crates: 400 };
}

sweep<CargoState>({
  id: "cargo",
  rule: "The frame starts with no full line and the tier's rubble; some stone on the barrow fits; following hints through `place` lays the order's courses, never left with no stone that fits; Restart deals the same stones again; a carved stone comes only from its stage.",
  make: newCargo,
  check: (s, stage) => {
    const { rows, cols } = fullLines(s.grid);
    const r = layOut(s);
    const again = JSON.parse(JSON.stringify(s)) as CargoState;
    const h = hint(again)!;
    place(again, h.slot, h.at);
    restart(again);
    return problems(
      rows.length + cols.length > 0 && "a full line at the start",
      s.grid.filter((v) => v === BARREL).length !== TIERS[s.puzzle.tier]!.barrels && "rubble count off the tier's",
      !s.cart.some((b) => b && fitsAnywhere(s.grid, b.shape)) && "nothing on the barrow fits",
      isSolved(s) && "done from the start",
      r.problem,
      JSON.stringify([again.grid, again.cart, again.rngState]) !== JSON.stringify([s.grid, s.cart, s.rngState]) && "restart deals differently",
      s.puzzle.sealAt !== undefined && stage < SEALED_STAGE && "a carved stone before its stage",
    );
  },
  stats: (s) => ({ tier: s.puzzle.tier, need: s.puzzle.need, crates: layOut(s).crates }),
  tide: { trade: "cargo" },
});
