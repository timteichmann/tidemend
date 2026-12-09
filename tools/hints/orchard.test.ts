// SPDX-FileCopyrightText: 2026 Tim Teichmann
// SPDX-License-Identifier: AGPL-3.0-only
/**
 * The Orchard's hint (the swap that wiggles when the player is idle) on a
 * running board: whenever a swap makes a line, the hint finds one, and the
 * swap it shows is taken. Checked on dealt boards and after 1 to 30 hinted
 * swaps (with their cascades), against every adjacent swap tried for real.
 */
import { describe, expect, it } from "vitest";
import { STAGES } from "../../src/core/stages";
import { COLS, ROWS, findMove, newOrchard, trySwap, type OrchardState } from "../../src/trades/orchard/logic";
import { hash2 } from "../../src/engine/rng";
import { dealCount } from "./kit";

/** Every swap the game takes, tried on copies. */
function anySwap(s: OrchardState): boolean {
  for (let i = 0; i < COLS * ROWS; i++) {
    for (const j of [i % COLS < COLS - 1 ? i + 1 : -1, i + COLS < COLS * ROWS ? i + COLS : -1]) {
      if (j >= 0 && trySwap(structuredClone(s), i, j)) return true;
    }
  }
  return false;
}

describe.runIf(process.env.HINTS)("hints: orchard", () => {
  it("find a swap whenever there is one, and only ones the board takes", () => {
    const failures: string[] = [];
    let boards = 0;
    for (let stage = 1; stage <= STAGES; stage++) {
      for (let i = 0; i < dealCount(); i++) {
        const seed = hash2(i, 0x41e7 + stage) | 0;
        const s = newOrchard(seed, stage);
        for (let step = 0; step <= 30; step++) {
          boards++;
          const m = findMove(s.tiles);
          if (!m) {
            if (anySwap(s)) failures.push(`${seed}@${stage} after ${step}: no hint, but a swap makes a line`);
            break;
          }
          if (!trySwap(s, m[0], m[1])) {
            failures.push(`${seed}@${stage} after ${step}: hinted swap ${m.join(",")} refused`);
            break;
          }
        }
      }
    }
    console.log(`orchard: ${boards} boards, ${failures.length} failures`);
    for (const f of failures.slice(0, 20)) console.log(f);
    expect(failures).toEqual([]);
  });
});
