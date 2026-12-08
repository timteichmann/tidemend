// SPDX-FileCopyrightText: 2026 Tim Teichmann
// SPDX-License-Identifier: AGPL-3.0-only
import { BASKET_SLOTS, COLS, ROWS, findMove, findRuns, isTask, newOrchard, obstaclesFor, rampOf, trySwap, type OrchardState } from "../../src/trades/orchard/logic";
import { randInt } from "../../src/engine/rng";
import { problems, sweep } from "./kit";

/** Swaps played per board. */
const SWAPS = 200;

interface Session {
  problem: string | null;
  delivered: number;
  /** Most swaps any basket stood on the rack. */
  longest: number;
}

/**
 * Play a board as a player trying swaps at random (and the hint's swap when
 * none of a few tries works), through the game's own `trySwap`, checking
 * after every swap that the board settled with no line left, still has a
 * move, and keeps three baskets that ask only for what can come.
 */
function play(s: OrchardState): Session {
  const work = structuredClone(s);
  const rng = { rngState: s.rngState ^ 0x5a5a };
  const since = new Map<number, number>();
  let longest = 0;
  let delivered = 0;
  for (let k = 0; k < SWAPS; k++) {
    let done = false;
    for (let t = 0; t < 30 && !done; t++) {
      const a = randInt(rng, 0, COLS * ROWS - 1);
      const b = a + (randInt(rng, 0, 1) ? 1 : COLS);
      if (b >= COLS * ROWS || (b === a + 1 && a % COLS === COLS - 1)) continue;
      const r = trySwap(work, a, b);
      if (r) {
        done = true;
        delivered += r.deliveries.length;
      }
    }
    if (!done) {
      const m = findMove(work.tiles);
      if (!m) return { problem: `no move after swap ${k}`, delivered, longest };
      const r = trySwap(work, m[0], m[1]);
      if (!r) return { problem: `the hint's swap is refused after swap ${k}`, delivered, longest };
      delivered += r.deliveries.length;
    }
    if (work.tiles.length !== COLS * ROWS || work.tiles.some((t) => !t)) return { problem: `holes in the board after swap ${k}`, delivered, longest };
    if (findRuns(work.tiles).length) return { problem: `a line left standing after swap ${k}`, delivered, longest };
    if (!findMove(work.tiles)) return { problem: `stuck after swap ${k}`, delivered, longest };
    if (work.baskets.length !== BASKET_SLOTS) return { problem: `${work.baskets.length} baskets after swap ${k}`, delivered, longest };
    const obs = obstaclesFor(rampOf(work));
    for (const b of work.baskets) {
      since.set(b.id, (since.get(b.id) ?? 0) + 1);
      longest = Math.max(longest, since.get(b.id)!);
      for (const w of b.wants) {
        if (w.kind === "bramble" && w.n > obs.brambles) return { problem: `a basket wants ${w.n} brambles, the board grows ${obs.brambles}`, delivered, longest };
        if (w.kind === "stone" && w.n > obs.stones) return { problem: `a basket wants ${w.n} stones, the board sets ${obs.stones}`, delivered, longest };
        if (!isTask(w.kind) && w.n <= 0) return { problem: "a basket wants nothing", delivered, longest };
      }
    }
  }
  return { problem: null, delivered, longest };
}

const sessions = new WeakMap<OrchardState, Session>();
const session = (s: OrchardState) => {
  let r = sessions.get(s);
  if (!r) sessions.set(s, (r = play(s)));
  return r;
};

sweep<OrchardState>({
  id: "orchard",
  rule: "A running board, not single puzzles: a fresh board has no line already made and a move; over 200 swaps (random, else the hint's), played through `trySwap`, every swap settles with no line left, the board never runs out of moves (it reshuffles), there are always three baskets, and no basket asks for more brambles or stones than the board grows.",
  make: newOrchard,
  check: (s) => problems(
    findRuns(s.tiles).length > 0 && "a line already made on a fresh board",
    !findMove(s.tiles) && "no move on a fresh board",
    session(s).problem,
  ),
  stats: (s) => ({ delivered: session(s).delivered, longestBasket: session(s).longest }),
});
