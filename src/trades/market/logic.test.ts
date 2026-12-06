// SPDX-FileCopyrightText: 2026 Tim Teichmann
// SPDX-License-Identifier: AGPL-3.0-only
import { describe, expect, it } from "vitest";
import { getSprite } from "../../engine/sprites";
import {
  GH, GOODS, GW, TIDY, TIDY_STAGE, tidyPay, tidyPossible, MAX_CRATES, MAX_TILES, MIN_TILES, SHUFFLES, TRAY_SLOTS, UNDOS, crateCount, freeCrates, freeTiles, goodsFor, heapCount, insertIndex, isFree, makeLayout,
  maxHits, newMarket, STAGE_AT, overlaps, parseMarket, restart, shuffle, startRound, take, trayCount, undo, type MarketState, type Tile,
} from "./logic";
import { goodSprite } from "./sprites";

const clone = (s: MarketState): MarketState => JSON.parse(JSON.stringify(s));

/** A hand-made round: tiles given as [x, y, z, kind], crates as [x, y, z, lids]. */
function handmade(tiles: [number, number, number, number][], crates: [number, number, number, number][] = []): MarketState {
  const s = newMarket(1);
  s.tiles = tiles.map(([x, y, z, kind]): Tile => ({ x, y, z, kind, at: "heap" }));
  s.startKinds = s.tiles.map((t) => t.kind);
  s.crates = crates.map(([x, y, z, hits]) => ({ x, y, z, at: "heap", hits, start: hits }));
  s.tray = [];
  s.undo = [];
  s.lost = false;
  return s;
}

/** Plays `order`, expecting every tap to work; returns the result of the last tap. */
function play(s: MarketState, order: number[]) {
  let last = null;
  for (const i of order) {
    last = take(s, i);
    expect(last, `tile ${i}`).not.toBeNull();
    expect(last!.lost).toBe(false);
  }
  return last;
}

/** Depth-first solver over (heap, tray); true if the heap can be cleared. */
function solvable(start: MarketState, budget = 200_000): boolean | "unknown" {
  const seen = new Set<string>();
  let steps = 0;
  const go = (s: MarketState): boolean | "unknown" => {
    if (++steps > budget) return "unknown";
    if (s.tiles.every((t) => t.at === "gone")) return true;
    const key = [...s.tiles, ...s.crates].map((t) => (t.at === "heap" ? "h" : t.at === "tray" ? "t" : "g")).join("") +
      s.crates.map((c) => c.hits).join("");
    if (seen.has(key)) return false;
    seen.add(key);
    const counts = new Map<number, number>();
    for (const id of s.tray) counts.set(s.tiles[id]!.kind, (counts.get(s.tiles[id]!.kind) ?? 0) + 1);
    // Try tiles that complete or extend a tray group first.
    const free = freeTiles(s).sort((a, b) => (counts.get(s.tiles[b]!.kind) ?? 0) - (counts.get(s.tiles[a]!.kind) ?? 0));
    for (const i of [...free, ...freeCrates(s).map((k) => ~k)]) {
      const n = clone(s);
      const r = take(n, i)!;
      if (r.won) return true;
      if (r.lost) continue;
      const res = go(n);
      if (res !== false) return res;
    }
    return false;
  };
  return go(clone(start));
}

describe("market", () => {
  it("finds free and blocked tiles across layers", () => {
    const s = handmade([[0, 0, 0, 0], [2, 0, 0, 0], [1, 0, 1, 0], [6, 6, 0, 1], [6, 6, 1, 1], [10, 0, 0, 1]]);
    expect(isFree(s, 0)).toBe(false);
    expect(isFree(s, 1)).toBe(false);
    expect(isFree(s, 2)).toBe(true);
    expect(isFree(s, 3)).toBe(false);
    expect(isFree(s, 4)).toBe(true);
    expect(isFree(s, 5)).toBe(true);
    expect(freeTiles(s)).toEqual([2, 4, 5]);
    take(s, 2);
    expect(isFree(s, 0)).toBe(true);
    expect(isFree(s, 1)).toBe(true);
    expect(isFree(s, 2)).toBe(false); // in the tray now
    expect(overlaps({ x: 0, y: 0, z: 0 }, { x: 2, y: 1, z: 1 })).toBe(false);
  });

  it("blocks tiles wedged between neighbours on both sides", () => {
    // A row of three, plus a half-offset neighbour and one with a gap.
    const s = handmade([[0, 0, 0, 0], [2, 0, 0, 0], [4, 1, 0, 0], [9, 0, 0, 1], [11, 0, 0, 1], [14, 0, 0, 1]]);
    expect(isFree(s, 0)).toBe(true); // open on the left
    expect(isFree(s, 1)).toBe(false); // neighbours left and right (half a tile lower still touches)
    expect(isFree(s, 2)).toBe(true);
    expect(isFree(s, 3)).toBe(true);
    expect(isFree(s, 4)).toBe(true); // half a tile gap to the right is open
    take(s, 0);
    expect(isFree(s, 1)).toBe(true);
  });

  it("inserts tiles next to their twins, else at the end", () => {
    const s = handmade([[0, 0, 0, 0], [2, 0, 0, 1], [4, 0, 0, 2], [6, 0, 0, 1], [8, 0, 0, 0], [10, 0, 0, 0]]);
    take(s, 0);
    take(s, 1);
    take(s, 2);
    expect(s.tray).toEqual([0, 1, 2]);
    expect(insertIndex(s, 1)).toBe(2);
    const r = take(s, 3)!;
    expect(r.slot).toBe(2);
    expect(s.tray).toEqual([0, 1, 3, 2]);
    expect(take(s, 4)!.slot).toBe(1);
    expect(s.tray).toEqual([0, 4, 1, 3, 2]);
  });

  it("clears triples, wins the round and pays the reward", () => {
    const s = handmade([[0, 0, 0, 3], [2, 0, 0, 3], [4, 0, 0, 3], [0, 4, 0, 5], [2, 4, 0, 5], [4, 4, 0, 5]]);
    const reward = { ...s.reward };
    const stocked = s.stocked;
    const round = s.roundId;
    take(s, 0);
    take(s, 3);
    take(s, 1);
    const r = take(s, 2)!;
    expect(r.cleared).toEqual([0, 1, 2]);
    expect(s.tray).toEqual([3]);
    expect(s.tiles[0]!.at).toBe("gone");
    take(s, 4);
    const w = take(s, 5)!;
    expect(w.cleared).toEqual([3, 4, 5]);
    expect(w.won).toEqual(reward);
    expect(s.stocked).toBe(stocked + 1);
    expect(s.roundId).toBe(round + 1);
    expect(heapCount(s)).toBe(s.tiles.length);
  });

  it("loses when the tray fills without a triple, then tries again or undoes", () => {
    const tiles: [number, number, number, number][] = [];
    for (let k = 0; k < 9; k++) tiles.push([(k % 5) * 2, Math.floor(k / 5) * 2, 0, k % 7]);
    const s = handmade(tiles);
    for (let k = 0; k < TRAY_SLOTS - 1; k++) expect(take(s, k)!.lost).toBe(false);
    const r = take(s, TRAY_SLOTS - 1)!;
    expect(r.lost).toBe(true);
    expect(s.lost).toBe(true);
    expect(s.tray).toHaveLength(TRAY_SLOTS);
    expect(take(s, 7)).toBeNull();
    expect(shuffle(s)).toBeNull();
    expect(undo(s)).toBe(TRAY_SLOTS - 1);
    expect(s.lost).toBe(false);
    take(s, TRAY_SLOTS - 1);
    restart(s);
    expect(s.tray).toEqual([]);
    expect(s.lost).toBe(false);
    expect(s.tiles.map((t) => t.kind)).toEqual(s.startKinds);
    expect(heapCount(s)).toBe(9);
  });

  it("undoes placed tiles back to the heap, but not across a clear", () => {
    const s = handmade([[0, 0, 0, 1], [2, 0, 0, 1], [4, 0, 0, 1], [6, 0, 0, 2], [1, 0, 1, 2], [8, 0, 0, 2]]);
    expect(undo(s)).toBeNull();
    take(s, 4);
    expect(isFree(s, 0)).toBe(true);
    expect(undo(s)).toBe(4);
    expect(s.tiles[4]!.at).toBe("heap");
    expect(isFree(s, 0)).toBe(false);
    take(s, 4);
    take(s, 0);
    take(s, 1);
    take(s, 2); // clears the 1s
    expect(undo(s)).toBeNull();
    take(s, 3);
    expect(undo(s)).toBe(3);
    expect(s.tray).toEqual([4]);
  });

  it("limits undos and shuffles per order and refills them on try again and the next order", () => {
    const tiles: [number, number, number, number][] = [];
    for (let k = 0; k < 18; k++) tiles.push([(k % 6) * 2, Math.floor(k / 6) * 2, 0, k % 6]);
    const s = handmade(tiles);
    expect(s.undosLeft).toBe(UNDOS);
    expect(s.shufflesLeft).toBe(SHUFFLES);
    // A failed undo costs nothing.
    expect(undo(s)).toBeNull();
    expect(s.undosLeft).toBe(UNDOS);
    for (let k = 0; k < UNDOS; k++) {
      take(s, 0);
      expect(undo(s)).toBe(0);
    }
    expect(s.undosLeft).toBe(0);
    take(s, 0);
    expect(undo(s)).toBeNull();
    expect(s.tiles[0]!.at).toBe("tray");
    for (let k = 0; k < SHUFFLES; k++) expect(shuffle(s)).not.toBeNull();
    expect(s.shufflesLeft).toBe(0);
    expect(shuffle(s)).toBeNull();

    restart(s);
    expect(s.undosLeft).toBe(UNDOS);
    expect(s.shufflesLeft).toBe(SHUFFLES);
    s.undosLeft = 0;
    s.shufflesLeft = 0;
    startRound(s);
    expect(s.undosLeft).toBe(UNDOS);
    expect(s.shufflesLeft).toBe(SHUFFLES);
  });

  it("deals heaps with tile counts in whole triples that grow quickly", () => {
    const sizes: number[] = [];
    const s = newMarket(5);
    for (let r = 0; r < 40; r++) {
      expect(s.tiles.length % 3).toBe(0);
      expect(s.tiles.length).toBeGreaterThanOrEqual(MIN_TILES);
      expect(s.tiles.length).toBeLessThanOrEqual(MAX_TILES);
      const counts = new Map<number, number>();
      for (const t of s.tiles) counts.set(t.kind, (counts.get(t.kind) ?? 0) + 1);
      for (const c of counts.values()) expect(c % 3).toBe(0);
      sizes.push(s.tiles.length);
      s.stocked++;
      s.stage = 1 + Math.floor((r + 1) / 8);
      startRound(s);
    }
    // Orders filled don't grow the heap: only the building's stage does.
    expect(Math.max(...sizes.slice(0, 8))).toBeLessThanOrEqual(27);
    expect(sizes.slice(24)).toEqual(new Array(16).fill(MAX_TILES)); // full size from the fourth stage
    const avg = (k: number) => sizes.slice(k * 8, k * 8 + 8).reduce((a, b) => a + b, 0) / 8;
    for (let k = 1; k < 4; k++) expect(avg(k)).toBeGreaterThan(avg(k - 1));
  });

  it("adds kinds of goods with every stage, past full-size heaps, up to every good", () => {
    const kinds: number[] = [];
    for (let stage = 1; stage <= 5; stage++) {
      const s = newMarket(11, stage);
      kinds.push(new Set(s.tiles.map((t) => t.kind)).size);
    }
    expect(kinds).toEqual([4, 6, 8, 11, GOODS.length]);
  });

  it("layouts fit the grid, never overlap within a layer and rest on the layer below", () => {
    for (let seed = 1; seed <= 300; seed++) {
      const rng = { rngState: seed };
      const n = MIN_TILES + 3 * (seed % 13);
      const spots = makeLayout(rng, n);
      expect(spots).toHaveLength(n);
      for (const p of spots) {
        expect(p.x).toBeGreaterThanOrEqual(0);
        expect(p.x).toBeLessThanOrEqual(GW - 2);
        expect(p.y).toBeGreaterThanOrEqual(0);
        expect(p.y).toBeLessThanOrEqual(GH - 2);
        for (const q of spots) if (p !== q && p.z === q.z) expect(overlaps(p, q)).toBe(false);
        if (p.z > 0) expect(spots.some((q) => q.z === p.z - 1 && overlaps(p, q))).toBe(true);
      }
      expect(Math.max(...spots.map((p) => p.z))).toBeGreaterThanOrEqual(1);
    }
  });

  it("every dealt heap is solvable: its dealing order replays to a win", () => {
    for (let seed = 1; seed <= 400; seed++) {
      const s = newMarket(seed);
      s.stage = 1 + (seed % 5);
      const order = startRound(s);
      const reward = s.reward;
      for (const i of order.slice(0, -1)) {
        const r = take(s, i)!;
        expect(r.lost).toBe(false);
        // Even before a clear, the tile found room in the tray.
        expect(r.slot).toBeLessThan(TRAY_SLOTS);
      }
      expect(take(s, order[order.length - 1]!)!.won).toEqual(reward);
    }
  });

  it("a solver agrees that dealt heaps are solvable", () => {
    for (let seed = 1; seed <= 20; seed++) {
      const s = newMarket(seed * 7919);
      expect(solvable(s)).not.toBe(false);
    }
  });

  it("shuffle keeps the round solvable with the tray contents", () => {
    for (let seed = 1; seed <= 200; seed++) {
      const s = newMarket(seed);
      const order = startRound(s);
      // Play a few tiles of the deal, then a random free tile, then shuffle.
      play(s, order.slice(0, seed % 7));
      const f = freeTiles(s);
      const extra = f[seed % f.length]!;
      if (!take(s, extra)?.lost) {
        const before = s.tiles.filter((t) => t.at === "heap").map((t) => t.kind).sort();
        const sol = shuffle(s);
        if (sol === null) continue;
        expect(s.tiles.filter((t) => t.at === "heap").map((t) => t.kind).sort()).toEqual(before);
        expect(play(s, sol)!.won).not.toBeNull();
      }
    }
  });

  it("refuses to shuffle when no deal can fit the tray", () => {
    const tiles: [number, number, number, number][] = [];
    for (let k = 0; k < 18; k++) tiles.push([(k % 6) * 2, Math.floor(k / 6) * 2, 0, k % 6]);
    const s = handmade(tiles);
    // A tray one short of full, all singles: completing any of them needs two more slots.
    for (let k = 0; k < TRAY_SLOTS - 1; k++) take(s, k);
    expect(s.tray).toHaveLength(TRAY_SLOTS - 1);
    expect(shuffle(s)).toBeNull();
    undo(s);
    expect(shuffle(s)).not.toBeNull();
  });

  it("pays more goods for bigger heaps and sometimes a trickle of other resources", () => {
    expect(goodsFor(MIN_TILES)).toBe(30);
    expect(goodsFor(MAX_TILES)).toBe(80);
    let trickle = 0;
    for (let seed = 1; seed <= 200; seed++) {
      const r = newMarket(seed).reward;
      expect(r.goods).toBeGreaterThanOrEqual(15);
      if (Object.keys(r).length > 1) trickle++;
    }
    expect(trickle).toBeGreaterThan(40);
    expect(trickle).toBeLessThan(110);
  });

  it("round-trips through JSON and repairs damaged saves", () => {
    const s = newMarket(11);
    take(s, freeTiles(s)[0]!);
    expect(parseMarket(clone(s))).toEqual(s);
    expect(parseMarket(null)).toBeNull();
    expect(parseMarket({ tiles: [] })).toBeNull();

    const bad = clone(s) as unknown as Record<string, unknown>;
    (bad.tiles as Tile[])[0]!.kind = 99;
    bad.stocked = 7;
    const fixed = parseMarket(bad)!;
    expect(fixed.stocked).toBe(7);
    expect(fixed.tray).toEqual([]);
    expect(fixed.tiles.length % 3).toBe(0);

    const broken = clone(s);
    broken.tiles.pop(); // no longer whole triples
    broken.startKinds.pop();
    expect(parseMarket(broken)!.tiles.every((t) => t.at === "heap")).toBe(true);

    const tray = clone(s);
    tray.tray = [tray.tray[0]!, tray.tray[0]!];
    expect(parseMarket(tray)!.tray).toEqual([]);

    const spent = clone(s);
    spent.undosLeft = 1;
    spent.shufflesLeft = 0;
    expect(parseMarket(spent)).toEqual(spent);
    // Saves from before the limits get a full set; nonsense counts too.
    const old = clone(s) as unknown as Record<string, unknown>;
    delete old.undosLeft;
    old.shufflesLeft = 99;
    expect(parseMarket(old)).toMatchObject({ undosLeft: UNDOS, shufflesLeft: SHUFFLES, tray: s.tray });

    // Saves from before crates play on without them.
    const noCrates = clone(s) as unknown as Record<string, unknown>;
    delete noCrates.crates;
    expect(parseMarket(noCrates)).toMatchObject({ crates: [], tray: s.tray, tiles: s.tiles });
    const crate = clone(s);
    crate.crates[0]!.hits = 7;
    expect(parseMarket(crate)!.tray).toEqual([]);
    const inTray = clone(s);
    take(inTray, ~freeCrates(inTray)[0]!);
    expect(parseMarket(clone(inTray))).toEqual(inTray);

    const lost = clone(s);
    lost.undo = [12345, ...lost.tray];
    lost.reward = { goods: -4, iron: 2.5 } as never;
    const p = parseMarket(lost)!;
    expect(p.tiles.length).toBeGreaterThan(0);
    expect(p.reward.goods ?? 0).toBeGreaterThan(0);
  });

  it("crates block like tiles, then hold a tray slot until enough sets sell", () => {
    // A crate on top of tile 0, one wedging tile 2 between itself and tile 3.
    const s = handmade(
      [[0, 0, 0, 0], [0, 4, 0, 0], [6, 4, 0, 0], [8, 0, 0, 1], [10, 4, 0, 1], [12, 4, 0, 1]],
      [[0, 0, 1, 2], [4, 0, 0, 1]],
    );
    expect(isFree(s, 0)).toBe(false);
    expect(freeCrates(s)).toEqual([0, 1]);
    expect(take(s, ~0)!.slot).toBe(0);
    expect(s.crates[0]!.at).toBe("tray");
    expect(trayCount(s)).toBe(1);
    expect(isFree(s, 0)).toBe(true);
    expect(take(s, ~0)).toBeNull(); // already taken
    // Undo puts it back on the heap.
    expect(undo(s)).toBe(~0);
    expect(s.crates[0]!.at).toBe("heap");
    expect(isFree(s, 0)).toBe(false);
    take(s, ~0);
    take(s, ~1);
    expect(trayCount(s)).toBe(2);
    take(s, 0);
    take(s, 1);
    const r = take(s, 2)!;
    expect(r.cleared).toEqual([0, 1, 2]);
    expect(r.lidded).toEqual([0, 1]);
    expect(r.opened).toEqual([1]);
    expect(s.crates.map((c) => [c.at, c.hits])).toEqual([["tray", 1], ["gone", 0]]);
    expect(trayCount(s)).toBe(1);
    // Try again puts every crate back with all its lids.
    restart(s);
    expect(s.crates.map((c) => [c.at, c.hits])).toEqual([["heap", 2], ["heap", 1]]);
    expect(trayCount(s)).toBe(0);
  });

  it("loses when crates and tiles fill the tray, and finishes with crates still standing", () => {
    const s = handmade(
      [[0, 4, 0, 0], [4, 4, 0, 1], [8, 4, 0, 2], [12, 4, 0, 3], [0, 8, 0, 0], [4, 8, 0, 0], [8, 8, 0, 1], [12, 8, 0, 1],
        [0, 12, 0, 2], [4, 12, 0, 2], [8, 12, 0, 3], [12, 12, 0, 3]],
      [[0, 0, 0, 3], [4, 0, 0, 3]],
    );
    take(s, ~0);
    take(s, ~1);
    take(s, 0);
    take(s, 1);
    const r = take(s, 2)!;
    expect(r.lost).toBe(true);
    expect(s.lost).toBe(true);
    expect(take(s, 3)).toBeNull();
    undo(s);
    expect(s.lost).toBe(false);
    // Without the crates the heap sells out; the one still standing doesn't hold up the order.
    restart(s);
    const reward = s.reward;
    play(s, [0, 4, 5, 1, 6, 7, 2, 8, 9, 3, 10]);
    expect(take(s, 11)!.won).toEqual(reward);
  });

  it("deals more crates with more lids stage by stage, all taken by the dealing order", () => {
    expect(crateCount(0)).toBeGreaterThanOrEqual(1);
    for (let k = 1; k < 30; k++) {
      expect(crateCount(k)).toBeGreaterThanOrEqual(crateCount(k - 1));
      expect(maxHits(k)).toBeGreaterThanOrEqual(maxHits(k - 1));
    }
    expect(crateCount(40)).toBe(MAX_CRATES);
    for (let seed = 1; seed <= 60; seed++) {
      const s = newMarket(seed);
      s.stage = 1 + (seed % 5);
      startRound(s);
      const at = STAGE_AT[s.stage - 1]!;
      expect(s.crates).toHaveLength(crateCount(at));
      for (const c of s.crates) {
        expect(c.hits).toBeGreaterThanOrEqual(1);
        expect(c.hits).toBeLessThanOrEqual(maxHits(at));
      }
    }
  });

  it("shuffle keeps rounds with crates in the tray solvable", () => {
    let tested = 0;
    for (let seed = 1; seed <= 300 && tested < 60; seed++) {
      const s = newMarket(seed);
      s.stage = 4 + (seed % 2);
      const order = startRound(s);
      // Play the deal up to just after its first crate, then shuffle.
      const at = order.findIndex((i) => i < 0);
      if (at < 0) continue;
      play(s, order.slice(0, at + 1 + (seed % 3)));
      if (s.lost || !s.crates.some((c) => c.at === "tray")) continue;
      const sol = shuffle(s);
      if (sol === null) continue;
      tested++;
      expect(play(s, sol)!.won).not.toBeNull();
    }
    expect(tested).toBeGreaterThan(30);
  });

  it("has a 16x16 sprite for every good", () => {
    for (let k = 0; k < GOODS.length; k++) {
      const d = getSprite(goodSprite(k));
      expect(d.w).toBe(16);
      expect(d.h).toBe(16);
    }
  });
});

describe("market tidy stall", () => {
  it("comes from the second stage on, and its own solution keeps the tray to three tiles and earns the tip", () => {
    expect(newMarket(5, 1).tidy).toBeUndefined();
    let seen = 0;
    for (let seed = 1; seed < 60; seed++) {
      const s = newMarket(seed, TIDY_STAGE + (seed % 4));
      // startRound hands back the solution the new heap was dealt along.
      const order = startRound(s);
      if (!s.tidy) continue;
      seen++;
      const n = s.tiles.length;
      let tip = null;
      for (const i of order) {
        const r = take(s, i)!;
        expect(r).not.toBeNull();
        if (r.won) {
          tip = r.tidy;
          break;
        }
        expect(s.tray.length).toBeLessThanOrEqual(TIDY);
      }
      expect(tip).toEqual(tidyPay(n));
    }
    expect(seen).toBeGreaterThan(5);
  });

  it("is lost once the tray holds a fourth tile, until the order is tried again", () => {
    // Four different goods, three of each, side by side on one layer.
    const tiles: [number, number, number, number][] = [];
    // Spaced apart, so every one is free.
    for (let k = 0; k < 12; k++) tiles.push([(k % 4) * 4, Math.floor(k / 4) * 4, 0, k % 4]);
    const s = handmade(tiles);
    s.tidy = true;
    // One of each of four goods: four tiles in the tray.
    for (const i of [0, 1, 2, 3]) take(s, i);
    expect(s.messy).toBe(true);
    expect(tidyPossible(s)).toBe(false);
    restart(s);
    expect(tidyPossible(s)).toBe(true);
  });

  it("pays the tip with the order when kept tidy", () => {
    const tiles: [number, number, number, number][] = [];
    for (let k = 0; k < 6; k++) tiles.push([(k % 4) * 4, Math.floor(k / 4) * 4, 0, k < 3 ? 0 : 1]);
    const s = handmade(tiles);
    s.tidy = true;
    let last = null;
    for (const i of [0, 1, 2, 3, 4, 5]) last = take(s, i);
    expect(last!.won).not.toBeNull();
    expect(last!.tidy).toEqual(tidyPay(6));
    const m = handmade(tiles);
    m.tidy = true;
    let r = null;
    for (const i of [0, 3, 1, 4, 2, 5]) r = take(m, i);
    expect(r!.won).not.toBeNull();
    expect(r!.tidy).toBeNull();
  });

  it("saves whether it is asked for and still possible", () => {
    const s = newMarket(3, 3);
    s.tidy = true;
    s.messy = true;
    const back = parseMarket(clone(s), 3)!;
    expect(back.tidy).toBe(true);
    expect(back.messy).toBe(true);
  });
});
