// SPDX-FileCopyrightText: 2026 Tim Teichmann
// SPDX-License-Identifier: AGPL-3.0-only
import { SHUFFLES, TIDY, TRAY_SLOTS, UNDOS, freeCrates, freeTiles, newMarket, startRound, take, type MarketState } from "../../src/trades/market/logic";
import { problems, sweep } from "./kit";

interface Dealt {
  s: MarketState;
  /** The generator's own way through: tile indices, crate k as ~k. */
  order: number[];
}

/** newMarket, keeping the way through that startRound dealt the heap along. */
function deal(seed: number, stage: number): Dealt {
  const s: MarketState = {
    rngState: seed, stage, stocked: 0, roundId: 0, patron: "", occasion: "", reward: {}, tiles: [], crates: [], startKinds: [], tray: [], undo: [], lost: false,
    undosLeft: UNDOS, shufflesLeft: SHUFFLES,
  };
  const order = startRound(s);
  return { s, order };
}

/** Take the heap in `order` through the game's own `take`; returns what went wrong, or null if the order was filled. */
function fill({ s, order }: Dealt): { problem: string | null; most: number } {
  const work = structuredClone(s);
  let most = 0;
  for (const [k, i] of order.entries()) {
    const r = take(work, i);
    if (!r) return { problem: `take ${k + 1} (${i}) isn't free`, most };
    if (r.won) return { problem: k === order.length - 1 || order.slice(k + 1).every((j) => j < 0) ? null : "won before the end", most: Math.max(most, TIDY) };
    if (r.lost) return { problem: `the tray filled up at take ${k + 1}`, most };
    most = Math.max(most, work.tray.length);
  }
  return { problem: "the heap is still there after the whole order", most };
}

sweep<Dealt>({
  id: "market",
  rule: "Every good comes in a multiple of three; something on the heap can be taken at the start; the heap can be cleared without filling the tray (the generator's order, taken through `take`, crates and all); for a tidy stall, that way never holds more than three tiles.",
  make: deal,
  check: (d) => {
    const counts = new Map<number, number>();
    for (const t of d.s.tiles) counts.set(t.kind, (counts.get(t.kind) ?? 0) + 1);
    const r = fill(d);
    // A tidy order's way through: replayed once more to see the tray never held more than three.
    const tidy = d.s.tidy ? (() => {
      const work = structuredClone(d.s);
      for (const i of d.order) {
        const t = take(work, i);
        if (!t || t.won) return t?.tidy ? null : "the tidy way through isn't tidy";
      }
      return null;
    })() : null;
    return problems(
      [...counts.values()].some((n) => n % 3 !== 0) && "a good doesn't come in threes",
      freeTiles(d.s).length + freeCrates(d.s).length === 0 && "nothing can be taken at the start",
      r.problem,
      tidy,
    );
  },
  stats: (d) => ({ tiles: d.s.tiles.length, crates: d.s.crates.length, kinds: new Set(d.s.tiles.map((t) => t.kind)).size, tidy: d.s.tidy ? 1 : 0, slots: TRAY_SLOTS }),
  tide: { trade: "market" },
});
