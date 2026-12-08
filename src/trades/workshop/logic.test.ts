// SPDX-FileCopyrightText: 2026 Tim Teichmann
// SPDX-License-Identifier: AGPL-3.0-only
import { describe, expect, it } from "vitest";
import { getSprite } from "../../engine/sprites";
import {
  ALL_CHAINS, CHAINS, COLS, MAX_LEVEL, ORDER_SLOTS, RARE, ROWS, canMerge, deliver, drop, findMergePair, findOrderItems, genSpot, idx, maxLevel, nearestEmpty, newWorkshop, packItem,
  parseWorkshop, placeGenerators, spawnFrom, spriteFor, unlockedChains, washIn, flotsamChance, SALVAGE, SALVAGE_ORDERS_AT, salvageTop, rampOf, FLOTSAM_AT, MAX_FLOTSAM, BARNACLE_AT,
  BARNACLE_MAX_LEVEL, MAX_STUCK, barnacleChance, encrust, type WorkshopState,
} from "./logic";
import "./sprites";

const genIdx = (s: WorkshopState, chain: string) => s.cells.findIndex((c) => c?.kind === "gen" && c.chain === chain);

describe("workshop", () => {
  it("starts with three generators, a merge pair and full order slots", () => {
    const s = newWorkshop(42);
    expect(s.cells.filter((c) => c?.kind === "gen")).toHaveLength(3);
    expect(s.orders).toHaveLength(ORDER_SLOTS);
    expect(s.dust.filter(Boolean).length).toBeGreaterThan(COLS * 2);
    expect(drop(s, idx(2, 3), idx(3, 3))).toBe("merge");
    expect(s.cells[idx(3, 3)]).toEqual({ kind: "item", chain: "wood", level: 2 });
    expect(s.dust[idx(3, 2)]).toBe(false); // the sheet above came off
  });

  it("finds a mergeable pair for hints, ignoring finished items and barnacled twins", () => {
    const s = newWorkshop(3);
    expect(findMergePair(s)).toEqual([idx(2, 3), idx(3, 3)]);
    s.cells[idx(2, 3)] = { kind: "item", chain: "iron", level: MAX_LEVEL };
    s.cells[idx(3, 3)] = { kind: "item", chain: "iron", level: MAX_LEVEL };
    expect(findMergePair(s)).toBeNull();
    // Nor two barnacled twins at each other.
    s.cells.fill(null);
    s.cells[0] = { kind: "item", chain: "wood", level: 2, stuck: true };
    s.cells[1] = { kind: "item", chain: "wood", level: 2, stuck: true };
    expect(findMergePair(s)).toBeNull();
    s.cells[5] = { kind: "item", chain: "wood", level: 2 };
    expect(findMergePair(s)).toEqual([0, 5]);
  });

  it("spawns next to the generator and stops when the board is full", () => {
    const s = newWorkshop(1);
    const g = genIdx(s, "iron");
    const at = spawnFrom(s, g)!;
    const d = Math.abs((at % COLS) - (g % COLS)) + Math.abs(Math.floor(at / COLS) - Math.floor(g / COLS));
    expect(d).toBe(1);
    expect(s.cells[at]).toMatchObject({ kind: "item", chain: "iron" });
    let n = 0;
    while (spawnFrom(s, g) !== null) n++;
    expect(nearestEmpty(s, 0)).toBeNull();
    s.cells.forEach((c, i) => s.dust[i] && expect(c).toBeNull()); // spawns skip dust
    expect(n).toBeLessThan(COLS * ROWS);
  });

  it("moves, swaps and refuses to merge max-level or mismatched items", () => {
    const s = newWorkshop(3);
    s.cells.fill(null);
    s.dust.fill(false);
    s.cells[0] = { kind: "item", chain: "wood", level: MAX_LEVEL };
    s.cells[1] = { kind: "item", chain: "wood", level: MAX_LEVEL };
    s.cells[2] = { kind: "item", chain: "iron", level: 2 };
    expect(drop(s, 0, 1)).toBe("swap");
    expect(drop(s, 2, 1)).toBe("swap");
    expect(drop(s, 1, 10)).toBe("move");
    s.dust[11] = true;
    expect(drop(s, 10, 11)).toBe("none"); // nothing goes onto dust
    expect(drop(s, 5, 6)).toBe("none");
  });

  it("merging next to dust pulls off every neighbouring sheet, sometimes with a find", () => {
    for (let seed = 0; seed < 40; seed++) {
      const s = newWorkshop(seed);
      s.cells.fill(null);
      s.dust.fill(true);
      const at = idx(2, 2);
      s.dust[at] = s.dust[idx(1, 2)] = false;
      s.cells[at] = { kind: "item", chain: "iron", level: 1 };
      s.cells[idx(1, 2)] = { kind: "item", chain: "iron", level: 1 };
      expect(drop(s, idx(1, 2), at)).toBe("merge");
      for (const n of [idx(2, 1), idx(3, 2), idx(2, 3)]) {
        expect(s.dust[n]).toBe(false);
        const c = s.cells[n];
        if (c) expect(c.kind === "item" && c.level <= 3).toBe(true);
      }
      expect(s.dust[idx(0, 2)]).toBe(true); // not a neighbour of the merge
    }
  });

  it("delivers orders and pays their reward", () => {
    const s = newWorkshop(7);
    const order = s.orders[0]!;
    expect(findOrderItems(s, order)).toBeNull();
    order.wants.forEach((w, n) => (s.cells[n] = { kind: "item", chain: w.chain, level: w.level }));
    const reward = deliver(s, 0);
    expect(reward).toEqual(order.reward);
    expect(s.delivered).toBe(1);
    expect(s.orders[0]!.id).not.toBe(order.id);
  });

  it("packs items into the crate but never generators", () => {
    const s = newWorkshop(5);
    expect(packItem(s, genIdx(s, "wood"))).toBeNull();
    s.cells[0] = { kind: "item", chain: "cloth", level: 5 };
    expect(packItem(s, 0)).toEqual({ cloth: 3 });
    expect(s.cells[0]).toBeNull();
  });

  it("round-trips through JSON and repairs damaged saves", () => {
    const s = newWorkshop(11);
    expect(parseWorkshop(JSON.parse(JSON.stringify(s)), s.stage)).toEqual(s);
    const broken = JSON.parse(JSON.stringify(s));
    broken.cells = broken.cells.map(() => ({ kind: "item", chain: "gold", level: 99 }));
    broken.orders = [{ id: 1, patron: "X", wants: [], reward: {} }];
    const fixed = parseWorkshop(broken)!;
    expect(fixed.cells.filter((c) => c?.kind === "gen")).toHaveLength(3);
    expect(fixed.orders).toHaveLength(ORDER_SLOTS);
    expect(parseWorkshop({ cells: [] })).toBeNull();
  });

  it("keeps crates, barnacles, beach finds, salvage orders and new chains in a save, and drops what can't be", () => {
    const s = newWorkshop(2);
    s.dust.fill(false);
    s.cells[0] = { kind: "item", chain: RARE, level: 6 };
    s.cells[1] = { kind: "item", chain: "brass", level: 8 };
    s.cells[5] = { kind: "flotsam", hits: 2 };
    s.cells[6] = { kind: "flotsam", hits: 1, banded: true };
    s.cells[7] = { kind: "item", chain: "iron", level: 3, stuck: true };
    s.orders[0] = { id: 1, patron: "Nell", wants: [{ chain: SALVAGE, level: 3 }], reward: { timber: 5 } };
    const raw = JSON.parse(JSON.stringify(s));
    raw.cells[2] = { kind: "item", chain: RARE, level: 7 }; // too high for a beach find
    raw.cells[3] = { kind: "gen", chain: "brass" }; // not unlocked yet
    raw.cells[4] = { kind: "gen", chain: RARE }; // beach finds have no generator
    raw.cells[8] = { kind: "item", chain: "iron", level: MAX_LEVEL, stuck: true }; // top level can't be barnacled
    raw.orders[1] = { id: 2, patron: "Nell", wants: [{ chain: SALVAGE, level: 7 }], reward: {} }; // past a figurehead
    const p = parseWorkshop(raw, s.stage)!;
    expect(p.cells.slice(0, 9)).toEqual([...s.cells.slice(0, 2), null, null, null, ...s.cells.slice(5, 8), { kind: "item", chain: "iron", level: MAX_LEVEL }]);
    expect(p.cells.filter((c) => c?.kind === "gen")).toHaveLength(3);
    expect(p.orders[0]).toEqual(s.orders[0]);
    expect(p.orders[1]!.id).not.toBe(2);
  });

  it("moves an old 7x8 board onto the new board, keeping the best items and progress", () => {
    const old = { cells: new Array(56).fill(null), orders: [], nextOrderId: 9, delivered: 12, rngState: 5 } as Record<string, unknown>;
    const cells = old.cells as unknown[];
    cells[50] = { kind: "gen", chain: "wood" };
    for (let i = 0; i < 50; i++) cells[i] = { kind: "item", chain: "cloth", level: 1 + (i % 6) };
    const s = parseWorkshop(old, 3)!;
    expect(s.cells).toHaveLength(COLS * ROWS);
    expect(s.dust.every((d) => !d)).toBe(true);
    expect(s.delivered).toBe(12);
    // The board is full, so the two newer generators wait for space.
    expect(s.cells.filter((c) => c?.kind === "gen")).toHaveLength(3);
    const levels = s.cells.flatMap((c) => (c?.kind === "item" ? [c.level] : []));
    expect(levels).toHaveLength(COLS * ROWS - 3);
    expect(levels.filter((l) => l === 6)).toHaveLength(8); // all 8 level-6 items survived
  });

  it("merges each chain up to its own top level, and never across chains", () => {
    for (const chain of CHAINS) expect(maxLevel(chain)).toBe(MAX_LEVEL);
    expect(canMerge({ kind: "item", chain: SALVAGE, level: 5 }, { kind: "item", chain: SALVAGE, level: 5 })).toBe(true);
    expect(canMerge({ kind: "item", chain: SALVAGE, level: 6 }, { kind: "item", chain: SALVAGE, level: 6 })).toBe(false);
    expect(canMerge({ kind: "item", chain: RARE, level: 5 }, { kind: "item", chain: RARE, level: 5 })).toBe(true);
    expect(canMerge({ kind: "item", chain: RARE, level: 6 }, { kind: "item", chain: RARE, level: 6 })).toBe(false);
    expect(canMerge({ kind: "item", chain: "wood", level: 7 }, { kind: "item", chain: "wood", level: 7 })).toBe(true);
    expect(canMerge({ kind: "item", chain: RARE, level: 1 }, { kind: "item", chain: "wood", level: 1 })).toBe(false);
  });

  it("unlocks the Whittling Stump, Tinker's Tray and Hemp Bale as the workshop is upgraded", () => {
    const s = newWorkshop(8);
    expect(s.cells.filter((c) => c?.kind === "gen")).toHaveLength(3);
    expect(unlockedChains(s)).toEqual(["wood", "iron", "cloth"]);
    // Something stands on the stump's spot: it hops aside.
    s.cells[genSpot("carving")] = { kind: "item", chain: "iron", level: 2 };
    s.delivered = 2;
    expect(unlockedChains(s)).toEqual(["wood", "iron", "cloth"]);
    s.stage = 2;
    const placed = placeGenerators(s);
    expect(placed).toHaveLength(1);
    expect(placed[0]).toMatchObject({ at: genSpot("carving"), chain: "carving" });
    expect(s.cells[placed[0]!.moved!]).toEqual({ kind: "item", chain: "iron", level: 2 });
    expect(placeGenerators(s)).toEqual([]); // only once
    // A full board makes the tray wait until a cell is free.
    s.stage = 3;
    const free = s.cells.flatMap((c, i) => (!c && !s.dust[i] ? [i] : []));
    for (const i of free) s.cells[i] = { kind: "item", chain: "wood", level: 1 };
    s.cells[genSpot("brass")] = { kind: "item", chain: "wood", level: 3 };
    expect(placeGenerators(s)).toEqual([]);
    s.cells[free[0]!] = null;
    expect(placeGenerators(s)).toEqual([{ at: genSpot("brass"), chain: "brass", moved: free[0] }]);
    // The hemp bale comes last, onto the free end of the shelf.
    s.stage = 4;
    s.cells[genSpot("rope")] = null;
    expect(placeGenerators(s)).toEqual([{ at: genSpot("rope"), chain: "rope" }]);
    expect(new Set(s.cells.flatMap((c) => (c?.kind === "gen" ? [c.chain] : [])))).toEqual(new Set(CHAINS));
  });

  it("has a sprite for every item and generator", () => {
    for (const chain of CHAINS) expect(() => getSprite(spriteFor({ kind: "gen", chain }))).not.toThrow();
    for (const chain of ALL_CHAINS) {
      for (let l = 1; l <= maxLevel(chain); l++) {
        const d = getSprite(spriteFor({ kind: "item", chain, level: l }));
        expect(d.w).toBeLessThanOrEqual(16);
        expect(d.h).toBeLessThanOrEqual(16);
      }
    }
    for (const hits of [1, 2]) expect(getSprite(spriteFor({ kind: "flotsam", hits })).w).toBe(16);
    expect(() => getSprite("ws_barnacles")).not.toThrow();
  });

  it("brings no crates at first, then more as orders go out", () => {
    expect(flotsamChance(0)).toBe(0);
    expect(flotsamChance(FLOTSAM_AT - 1)).toBe(0);
    expect(flotsamChance(FLOTSAM_AT)).toBeGreaterThan(0);
    expect(flotsamChance(40)).toBeGreaterThan(flotsamChance(FLOTSAM_AT));
    expect(flotsamChance(1000)).toBeLessThanOrEqual(1 / 24);
    const s = newWorkshop(4);
    const rng = s.rngState;
    for (let k = 0; k < 200; k++) expect(washIn(s)).toBeNull();
    expect(s.rngState).toBe(rng); // early taps play exactly as before
  });

  it("washes crates onto free cells, at most four, never the last free cell", () => {
    const s = newWorkshop(9);
    s.dust.fill(false);
    s.delivered = 40;
    s.stage = 5;
    let banded = 0;
    for (let k = 0; k < 2000; k++) {
      s.cells.forEach((c, i) => c?.kind === "flotsam" && (s.cells[i] = null));
      const before = s.cells.slice();
      const at = washIn(s);
      if (at === null) continue;
      expect(before[at]).toBeNull();
      if ((s.cells[at] as { hits: number }).hits === 2) banded++;
    }
    expect(banded).toBeGreaterThan(0);
    for (let k = 0; k < 500; k++) washIn(s);
    expect(s.cells.filter((c) => c?.kind === "flotsam")).toHaveLength(MAX_FLOTSAM);
    // A nearly full board keeps its last free cell.
    s.cells = s.cells.map((c) => c ?? { kind: "item", chain: "wood", level: 1 });
    s.cells[0] = null;
    s.cells.forEach((c, i) => c?.kind === "flotsam" && (s.cells[i] = { kind: "item", chain: "iron", level: 1 }));
    for (let k = 0; k < 500; k++) expect(washIn(s)).toBeNull();
  });

  it("can't move, merge or pack a crate, and a merge next to it knocks it open", () => {
    const s = newWorkshop(3);
    s.cells.fill(null);
    s.dust.fill(false);
    s.cells[idx(2, 2)] = { kind: "flotsam", hits: 2 };
    s.cells[idx(0, 0)] = { kind: "item", chain: "wood", level: 1 };
    expect(drop(s, idx(2, 2), idx(4, 4))).toBe("none");
    expect(drop(s, idx(0, 0), idx(2, 2))).toBe("none");
    expect(packItem(s, idx(2, 2))).toBeNull();
    s.cells[idx(1, 2)] = { kind: "item", chain: "wood", level: 1 };
    expect(drop(s, idx(0, 0), idx(1, 2))).toBe("merge");
    expect(s.cells[idx(2, 2)]).toEqual({ kind: "flotsam", hits: 1, banded: true });
    s.cells[idx(0, 0)] = { kind: "item", chain: "wood", level: 2 };
    expect(drop(s, idx(0, 0), idx(1, 2))).toBe("merge");
    expect(s.cells[idx(2, 2)]?.kind).not.toBe("flotsam");
  });

  it("orders ask only for unlocked chains or salvage up to a figurehead, at most one big item and one salvage card at a time", () => {
    const s = newWorkshop(17);
    const seen = new Set<string>();
    const salvaged = new Set<number>();
    for (let i = 0; i < 600; i++) {
      s.stage = i < 20 ? 1 : 2 + Math.floor((i - 20) / 150);
      const slot = i % ORDER_SLOTS;
      const o = s.orders[slot]!;
      expect(o.wants.filter((w) => w.level > 6).length).toBeLessThanOrEqual(1);
      for (const w of o.wants) if (w.chain !== SALVAGE) {
        expect(unlockedChains(s)).toContain(w.chain);
        seen.add(w.chain);
      }
      const salvage = o.wants.filter((w) => w.chain === SALVAGE);
      expect(salvage.length).toBeLessThanOrEqual(1);
      if (salvage.length) {
        expect(rampOf(s)).toBeGreaterThanOrEqual(SALVAGE_ORDERS_AT);
        expect(salvage[0]!.level).toBeLessThanOrEqual(salvageTop(rampOf(s)));
        expect(o.wants.at(-1)!.chain).toBe(SALVAGE);
        expect(o.wants.length).toBeLessThanOrEqual(3);
        salvaged.add(salvage[0]!.level);
      }
      expect(s.orders.filter((x) => x.wants.some((w) => w.chain === SALVAGE)).length).toBeLessThanOrEqual(1);
      s.cells.forEach((c, k) => c?.kind === "item" && (s.cells[k] = null));
      o.wants.forEach((w, n) => (s.cells[n] = { kind: "item", chain: w.chain, level: w.level }));
      expect(deliver(s, slot)).not.toBeNull();
    }
    expect(seen).toEqual(new Set(CHAINS));
    expect(salvaged).toContain(5); // a ship in a bottle
    expect(salvaged).toContain(6); // a figurehead
  });

  it("crusts barnacles onto small items only later on, at most three, never on finds or salvage", () => {
    expect(barnacleChance(BARNACLE_AT - 1)).toBe(0);
    expect(barnacleChance(BARNACLE_AT)).toBeGreaterThan(0);
    expect(barnacleChance(1000)).toBeLessThanOrEqual(0.1);
    const s = newWorkshop(8);
    const rng = s.rngState;
    for (let k = 0; k < 100; k++) expect(encrust(s)).toBeNull();
    expect(s.rngState).toBe(rng);
    s.cells.fill(null);
    s.dust.fill(false);
    s.delivered = 30;
    s.stage = 5;
    s.cells[0] = { kind: "item", chain: "wood", level: BARNACLE_MAX_LEVEL + 1 };
    s.cells[1] = { kind: "item", chain: RARE, level: 1 };
    s.cells[3] = { kind: "item", chain: SALVAGE, level: 1 };
    s.cells[2] = { kind: "item", chain: "iron", level: 1 }; // just spawned
    for (let k = 0; k < 200; k++) expect(encrust(s, 2)).toBeNull();
    for (let i = 4; i < 10; i++) s.cells[i] = { kind: "item", chain: "cloth", level: 2 };
    for (let k = 0; k < 2000; k++) encrust(s, 2);
    expect(s.cells.filter((c) => c?.kind === "item" && c.stuck)).toHaveLength(MAX_STUCK);
    expect(s.cells.slice(0, 4).some((c) => c?.kind === "item" && c.stuck)).toBe(false);
  });

  it("keeps a barnacled item in place until a twin is merged onto it", () => {
    const s = newWorkshop(3);
    s.cells.fill(null);
    s.dust.fill(false);
    s.cells[0] = { kind: "item", chain: "wood", level: 2, stuck: true };
    s.cells[1] = { kind: "item", chain: "iron", level: 1 };
    s.cells[2] = { kind: "item", chain: "wood", level: 2 };
    expect(drop(s, 0, 5)).toBe("none"); // can't move
    expect(drop(s, 1, 0)).toBe("none"); // can't be swapped away
    expect(packItem(s, 0)).toBeNull();
    s.orders[0] = { id: 99, patron: "Bram", wants: [{ chain: "wood", level: 2 }], reward: {} };
    s.cells[2] = null;
    expect(findOrderItems(s, s.orders[0])).toBeNull(); // can't be delivered
    s.cells[2] = { kind: "item", chain: "wood", level: 2 };
    expect(findOrderItems(s, s.orders[0])).toEqual([2]);
    expect(drop(s, 2, 0)).toBe("merge");
    expect(s.cells[0]).toEqual({ kind: "item", chain: "wood", level: 3 });
  });
});
