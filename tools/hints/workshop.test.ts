// SPDX-FileCopyrightText: 2026 Tim Teichmann
// SPDX-License-Identifier: AGPL-3.0-only
/**
 * The Workshop's hint (the pair that wiggles when the player is idle): the
 * two hinted items merge when dragged one onto the other, and whenever any
 * two items on the board could merge, the hint finds a pair. Checked on
 * dealt boards and after 1 to 40 random taps and drags.
 */
import { describe, expect, it } from "vitest";
import { STAGES } from "../../src/core/stages";
import { canMerge, drop, findMergePair, newWorkshop, spawnFrom, type WorkshopState } from "../../src/trades/workshop/logic";
import { hash2, type RngState } from "../../src/engine/rng";
import { dealCount, randBelow } from "./kit";

/** Whether some drag on the board merges two items, tried on copies. */
function anyMerge(s: WorkshopState): boolean {
  for (let a = 0; a < s.cells.length; a++) {
    for (let b = 0; b < s.cells.length; b++) {
      if (a !== b && canMerge(s.cells[a]!, s.cells[b]!) && drop(structuredClone(s), a, b) === "merge") return true;
    }
  }
  return false;
}

/** A tap on a pile or basket, or a drag between two cells. */
function wander(s: WorkshopState, rng: RngState): void {
  const n = s.cells.length;
  if (randBelow(rng, 2)) {
    const gens = s.cells.flatMap((c, i) => (c?.kind === "generator" ? [i] : []));
    if (gens.length) spawnFrom(s, gens[randBelow(rng, gens.length)]!);
  } else drop(s, randBelow(rng, n), randBelow(rng, n));
}

describe.runIf(process.env.HINTS)("hints: workshop", () => {
  it("point at a pair that merges, whenever there is one", () => {
    const failures: string[] = [];
    let boards = 0;
    for (let stage = 1; stage <= STAGES; stage++) {
      for (let i = 0; i < dealCount(); i++) {
        const seed = hash2(i, 0x41e7 + stage) | 0;
        const s = newWorkshop(seed, stage);
        const rng: RngState = { rngState: hash2(seed, 0x3a1d) };
        for (let step = 0; step <= 40; step += 1) {
          boards++;
          const p = findMergePair(s);
          if (p) {
            const ok = drop(structuredClone(s), p[0], p[1]) === "merge" || drop(structuredClone(s), p[1], p[0]) === "merge";
            if (!ok) failures.push(`${seed}@${stage} after ${step}: hinted pair ${p.join(",")} doesn't merge`);
          } else if (anyMerge(s)) failures.push(`${seed}@${stage} after ${step}: no hint, but two items merge`);
          wander(s, rng);
        }
      }
    }
    console.log(`workshop: ${boards} boards, ${failures.length} failures`);
    for (const f of failures.slice(0, 20)) console.log(f);
    expect(failures).toEqual([]);
  });
});
