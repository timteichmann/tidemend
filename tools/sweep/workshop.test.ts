// SPDX-FileCopyrightText: 2026 Tim Teichmann
// SPDX-License-Identifier: AGPL-3.0-only
import {
  COLS, ROWS, SALVAGE, deliver, drop, encrust, findMergePair, findOrderItems, maxLevel, newWorkshop, packItem, placeGenerators, spawnFrom,
  unlockedChains, washIn, type WorkshopState,
} from "../../src/trades/workshop/logic";
import { randInt } from "../../src/engine/rng";
import { problems, sweep } from "./kit";

/** Turns played per board. */
const TURNS = 1500;

interface Session {
  problem: string | null;
  delivered: number;
  packed: number;
}

/** What an order card asks for that can't come: a chain not unlocked, or a level past its chain's top. */
function badWant(s: WorkshopState): string | null {
  for (const o of s.orders) for (const w of o.wants) {
    if (w.level < 1 || w.level > maxLevel(w.chain)) return `an order wants ${w.chain} level ${w.level}`;
    if (w.chain !== SALVAGE && !unlockedChains(s).includes(w.chain)) return `an order wants ${w.chain}, which isn't unlocked`;
  }
  return null;
}

/**
 * Play a workshop as a simple player through the game's own moves: deliver
 * what's ready, merge what the orders need, tap the generators of the chains
 * wanted (the tide and barnacles coming in after each tap, as in the scene),
 * and pack the least useful item when the board is full.
 */
function play(s: WorkshopState): Session {
  const work = structuredClone(s);
  const rng = { rngState: s.rngState ^ 0x77 };
  let delivered = 0;
  let packed = 0;
  const need = () => {
    const out = new Map<string, number>();
    for (const o of work.orders) for (const w of o.wants) out.set(w.chain, Math.max(out.get(w.chain) ?? 0, w.level));
    return out;
  };
  for (let turn = 0; turn < TURNS; turn++) {
    placeGenerators(work);
    const bad = badWant(work);
    if (bad) return { problem: `${bad} (turn ${turn})`, delivered, packed };
    const ready = work.orders.findIndex((o) => findOrderItems(work, o));
    if (ready >= 0) {
      if (!deliver(work, ready)) return { problem: "a ready order won't deliver", delivered, packed };
      delivered++;
      continue;
    }
    const wants = need();
    const pair = findMergePair(work);
    if (pair) {
      const [a, b] = pair;
      const ca = work.cells[a]!;
      const useful = ca.kind === "item" && ca.level < (wants.get(ca.chain) ?? 0);
      if (useful || ca.kind === "item" && ca.stuck || (work.cells[b]?.kind === "item" && (work.cells[b] as { stuck?: true }).stuck)) {
        const from = ca.kind === "item" && ca.stuck ? b : a;
        const r = drop(work, from, from === a ? b : a);
        if (r !== "merge") return { problem: `the hinted pair won't merge (turn ${turn})`, delivered, packed };
        continue;
      }
    }
    const gens = work.cells.flatMap((c, i) => (c?.kind === "gen" && wants.has(c.chain) ? [i] : []));
    const all = work.cells.flatMap((c, i) => (c?.kind === "gen" ? [i] : []));
    const g = (gens.length ? gens : all)[randInt(rng, 0, (gens.length ? gens : all).length - 1)]!;
    const at = spawnFrom(work, g);
    if (at !== null) {
      washIn(work);
      encrust(work, at);
      continue;
    }
    // Full: pack the item furthest from anything wanted, never one an order needs as it stands.
    const items = work.cells.flatMap((c, i) => (c?.kind === "item" && !c.stuck ? [i] : []));
    if (!items.length) return { problem: `full with nothing to pack (turn ${turn})`, delivered, packed };
    const worth = (i: number) => {
      const c = work.cells[i]!;
      if (c.kind !== "item") return 0;
      const w = wants.get(c.chain);
      return w === undefined ? -10 : c.level <= w ? c.level : -5;
    };
    items.sort((a, b) => worth(a) - worth(b));
    if (packItem(work, items[0]!) === null) return { problem: "an item won't pack", delivered, packed };
    packed++;
  }
  return { problem: null, delivered, packed };
}

const sessions = new WeakMap<WorkshopState, Session>();
const session = (s: WorkshopState) => {
  let r = sessions.get(s);
  if (!r) sessions.set(s, (r = play(s)));
  return r;
};

sweep<WorkshopState>({
  id: "workshop",
  rule: "A running board, not single puzzles: a fresh board has its generators, a ready pair and three orders; over 1500 turns of a simple player (deliver, merge what's wanted, tap a wanted generator, pack when full), played through the game's own moves, no order asks for a chain that isn't unlocked or a level past its top, the board never locks up with nothing to merge, tap or pack, and orders keep being delivered.",
  make: newWorkshop,
  check: (s) => {
    const r = session(s);
    return problems(
      s.cells.length !== COLS * ROWS && "the board is the wrong size",
      !findMergePair(s) && "no ready pair on a fresh board",
      s.orders.length !== 3 && `${s.orders.length} orders on a fresh board`,
      !unlockedChains(s).every((c) => s.cells.some((x) => x?.kind === "gen" && x.chain === c)) && "an unlocked generator is missing",
      r.problem,
      r.delivered === 0 && "never delivered an order",
    );
  },
  stats: (s) => ({ delivered: session(s).delivered, packed: session(s).packed, chains: unlockedChains(s).length }),
});
