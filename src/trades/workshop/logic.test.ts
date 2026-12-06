// SPDX-FileCopyrightText: 2026 Tim Teichmann
// SPDX-License-Identifier: AGPL-3.0-only
import { describe, expect, it } from "vitest";
import { getSprite } from "../../engine/sprites";
import {
  ALL_CHAINS, CHAINS, COLS, HAUL, MAX_LEVEL, STAGE_AT, topLevel, ORDER_SLOTS, RARE, RARE_CHANCE, ROWS, FIND_CHANCE,
  canMerge, deliver, drop, findMergePair, findOrderItems, genSpot, idx, maxLevel, nearestEmpty, newWorkshop, packItem,
  parseWorkshop, placeGenerators, spawnFrom, spriteFor, unlockedChains, washIn, knockAround, flotsamChance,
  SALVAGE, SALVAGE_CHANCE, SALVAGE_HAUL, SALVAGE_PAY, SALVAGE_ORDERS_AT, salvageTop, rampOf,
  BANDED_AT, FLOTSAM_AT, MAX_FLOTSAM, BARNACLE_AT, BARNACLE_MAX_LEVEL, MAX_STUCK, barnacleChance, encrust, type WorkshopState,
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

  it("finds a mergeable pair for hints, ignoring finished items", () => {
    const s = newWorkshop(3);
    expect(findMergePair(s)).toEqual([idx(2, 3), idx(3, 3)]);
    s.cells[idx(2, 3)] = { kind: "item", chain: "iron", level: MAX_LEVEL };
    s.cells[idx(3, 3)] = { kind: "item", chain: "iron", level: MAX_LEVEL };
    expect(findMergePair(s)).toBeNull();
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
    let finds = 0;
    for (let seed = 0; seed < 200; seed++) {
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
        if (c) {
          finds++;
          expect(c.kind === "item" && c.level <= 3).toBe(true);
        }
      }
      expect(s.dust[idx(0, 2)]).toBe(true); // not a neighbour of the merge
    }
    expect(finds).toBeGreaterThan(200 * 3 * FIND_CHANCE * 0.7);
    expect(finds).toBeLessThan(200 * 3 * FIND_CHANCE * 1.3);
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

  it("orders get harder with the workshop's stage and sometimes pay other trades' resources", () => {
    const s = newWorkshop(99);
    let trickle = 0;
    let maxLevel = 0;
    for (let i = 0; i < 60; i++) {
      s.stage = 1 + Math.floor(i / 12);
      const o = s.orders[0]!;
      o.wants.forEach((w, n) => (s.cells[n] = { kind: "item", chain: w.chain, level: w.level }));
      maxLevel = Math.max(maxLevel, ...o.wants.map((w) => w.level));
      const r = deliver(s, 0)!;
      if (r.fruit || r.herbs || r.tincture || r.goods) trickle++;
    }
    expect(maxLevel).toBe(MAX_LEVEL);
    expect(trickle).toBeGreaterThan(5);
  });

  it("asks for level 3 at first, a level more with the second stage, and for several items", () => {
    const s = newWorkshop(4);
    expect(s.orders.every((o) => o.wants.every((w) => w.level <= 3))).toBe(true);
    const play = (n: number) => {
      const sizes = new Map<number, number>();
      let top = 0;
      for (let i = 0; i < n; i++) {
        const o = s.orders[0]!;
        sizes.set(o.wants.length, (sizes.get(o.wants.length) ?? 0) + 1);
        top = Math.max(top, ...o.wants.map((w) => w.level));
        o.wants.forEach((w, n) => (s.cells[n] = { kind: "item", chain: w.chain, level: w.level }));
        deliver(s, 0);
      }
      return { sizes, top };
    };
    // Orders delivered don't make it harder past the first few: only upgrades do.
    expect(play(40).top).toBe(4);
    s.stage = 2;
    const { sizes, top } = play(80);
    expect(top).toBe(5);
    expect(sizes.get(2) ?? 0).toBeGreaterThan(15);
    expect(sizes.get(3) ?? 0).toBeGreaterThan(5);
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

  it("has eight levels in every generator chain and six beach finds", () => {
    for (const chain of CHAINS) expect(maxLevel(chain)).toBe(MAX_LEVEL);
    expect(MAX_LEVEL).toBe(8);
    expect(maxLevel(RARE)).toBe(6);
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

  it("orders only ask for unlocked chains or salvage, and never for beach finds", () => {
    const s = newWorkshop(21);
    const seen = new Set<string>();
    for (let i = 0; i < 60; i++) {
      s.stage = 1 + Math.floor(i / 12);
      const o = s.orders[0]!;
      for (const w of o.wants) {
        if (w.chain === SALVAGE) continue;
        expect(unlockedChains(s)).toContain(w.chain);
        seen.add(w.chain);
      }
      o.wants.forEach((w, n) => (s.cells[n] = { kind: "item", chain: w.chain, level: w.level }));
      deliver(s, 0);
    }
    expect(seen).toEqual(new Set(CHAINS));
  });

  it("asks for level 7 and 8 items only at later stages, and at most one of them per order", () => {
    const s = newWorkshop(13);
    let first7 = -1;
    let first8 = -1;
    for (let i = 0; i < 150; i++) {
      s.stage = 1 + Math.floor(i / 30);
      const o = s.orders[0]!;
      const big = o.wants.filter((w) => w.level > 6);
      expect(big.length).toBeLessThanOrEqual(1);
      if (first7 < 0 && big.some((w) => w.level === 7)) first7 = s.stage;
      if (first8 < 0 && big.some((w) => w.level === 8)) first8 = s.stage;
      o.wants.forEach((w, n) => (s.cells[n] = { kind: "item", chain: w.chain, level: w.level }));
      deliver(s, 0);
    }
    expect(topLevel(STAGE_AT[2]!)).toBe(7);
    expect(first7).toBe(3);
    expect(first8).toBe(5);
  });

  it("drops a rare beach find about once in twenty taps", () => {
    let rare = 0;
    const n = 4000;
    for (let seed = 0; seed < n / 20; seed++) {
      const s = newWorkshop(seed);
      const g = genSpot("wood");
      for (let k = 0; k < 20; k++) {
        s.cells.forEach((c, i) => c?.kind === "item" && (s.cells[i] = null));
        const at = spawnFrom(s, g)!;
        const c = s.cells[at]!;
        if (c.kind === "item" && c.chain === RARE) {
          rare++;
          expect(c.level).toBe(1);
        }
      }
    }
    expect(rare).toBeGreaterThan(n * RARE_CHANCE * 0.75);
    expect(rare).toBeLessThan(n * RARE_CHANCE * 1.25);
  });

  it("pays a growing haul for beach finds in the crate", () => {
    for (let l = 2; l <= maxLevel(RARE); l++) expect(HAUL[l]).toBeGreaterThan(2 * HAUL[l - 1]!);
    const s = newWorkshop(5);
    for (let l = 1; l <= maxLevel(RARE); l++) {
      s.cells[0] = { kind: "item", chain: RARE, level: l };
      const b = packItem(s, 0)!;
      expect(Object.values(b).reduce((a, n) => a + (n ?? 0), 0)).toBe(HAUL[l]);
      if (l >= 2) expect(b.timber).toBe(b.iron);
    }
  });

  it("parses beach finds, the new chains and drops generators that are still locked", () => {
    const s = newWorkshop(2);
    s.cells[0] = { kind: "item", chain: RARE, level: 6 };
    s.cells[1] = { kind: "item", chain: "brass", level: 8 };
    s.dust[0] = s.dust[1] = false;
    const raw = JSON.parse(JSON.stringify(s));
    raw.cells[2] = { kind: "item", chain: RARE, level: 7 }; // too high for a beach find
    raw.cells[3] = { kind: "gen", chain: "brass" }; // not unlocked yet
    raw.cells[4] = { kind: "gen", chain: RARE }; // beach finds have no generator
    const p = parseWorkshop(raw)!;
    expect(p.cells[0]).toEqual({ kind: "item", chain: RARE, level: 6 });
    expect(p.cells[1]).toEqual({ kind: "item", chain: "brass", level: 8 });
    expect(p.cells[2]).toBeNull();
    expect(p.cells[3]).toBeNull();
    expect(p.cells[4]).toBeNull();
    expect(p.cells.filter((c) => c?.kind === "gen")).toHaveLength(3);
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
  });

  it("brings no crates at first, then more as orders go out", () => {
    expect(flotsamChance(0)).toBe(0);
    expect(flotsamChance(FLOTSAM_AT - 1)).toBe(0);
    expect(flotsamChance(FLOTSAM_AT)).toBeGreaterThan(0);
    expect(flotsamChance(40)).toBeGreaterThan(flotsamChance(FLOTSAM_AT));
    expect(flotsamChance(1000)).toBeLessThanOrEqual(1 / 6);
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

  it("brings only plain crates before banded ones are due", () => {
    const s = newWorkshop(11);
    s.dust.fill(false);
    s.delivered = BANDED_AT - 1;
    s.stage = 2;
    for (let k = 0; k < 1000; k++) {
      const at = washIn(s);
      if (at !== null) {
        expect(s.cells[at]).toEqual({ kind: "flotsam", hits: 1 });
        s.cells[at] = null;
      }
    }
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

  it("leaves salvage in most plain crates and always in banded ones", () => {
    let finds = 0;
    const s = newWorkshop(21);
    for (let k = 0; k < 1000; k++) {
      s.cells[idx(2, 2)] = { kind: "flotsam", hits: 1 };
      expect(knockAround(s, idx(1, 2))).toEqual([idx(2, 2)]);
      const c = s.cells[idx(2, 2)];
      if (c) {
        expect(c).toEqual({ kind: "item", chain: SALVAGE, level: 1 });
        finds++;
      }
    }
    expect(finds).toBeGreaterThan(1000 * SALVAGE_CHANCE * 0.9);
    expect(finds).toBeLessThan(1000 * SALVAGE_CHANCE * 1.1);
    const levels = [0, 0, 0];
    for (let k = 0; k < 400; k++) {
      s.cells[idx(2, 2)] = { kind: "flotsam", hits: 2 };
      knockAround(s, idx(1, 2));
      expect(s.cells[idx(2, 2)]).toEqual({ kind: "flotsam", hits: 1, banded: true });
      knockAround(s, idx(1, 2));
      const c = s.cells[idx(2, 2)];
      expect(c?.kind === "item" && c.chain).toBe(SALVAGE);
      levels[(c as { level: number }).level]!++;
    }
    expect(levels[1]).toBeGreaterThan(120);
    expect(levels[2]).toBeGreaterThan(120);
  });

  it("merges salvage up to a ship in a bottle, and the crate pays a small haul for it", () => {
    expect(maxLevel(SALVAGE)).toBe(5);
    expect(canMerge({ kind: "item", chain: SALVAGE, level: 4 }, { kind: "item", chain: SALVAGE, level: 4 })).toBe(true);
    expect(canMerge({ kind: "item", chain: SALVAGE, level: 5 }, { kind: "item", chain: SALVAGE, level: 5 })).toBe(false);
    const s = newWorkshop(5);
    for (let l = 1; l <= maxLevel(SALVAGE); l++) {
      s.cells[0] = { kind: "item", chain: SALVAGE, level: l };
      const b = packItem(s, 0)!;
      expect(Object.values(b).reduce((a, n) => a + (n ?? 0), 0)).toBe(SALVAGE_HAUL[l]);
      // An order pays more for it than the crate does.
      expect(SALVAGE_PAY[l]).toBeGreaterThan(SALVAGE_HAUL[l]!);
    }
  });

  it("never barnacles salvage", () => {
    const s = newWorkshop(3);
    s.stage = 5;
    s.cells.forEach((c, i) => c?.kind === "item" && (s.cells[i] = null));
    s.cells[idx(0, 3)] = { kind: "item", chain: SALVAGE, level: 1 };
    for (let k = 0; k < 500; k++) expect(encrust(s)).toBeNull();
  });

  it("now and then asks for salvage, only later on, and on one card at a time", () => {
    const s = newWorkshop(17);
    let asked = 0;
    let total = 0;
    for (let i = 0; i < 600; i++) {
      s.stage = i < 20 ? 1 : 2 + Math.floor((i - 20) / 150);
      const slot = i % ORDER_SLOTS;
      const o = s.orders[slot]!;
      const salvage = o.wants.filter((w) => w.chain === SALVAGE);
      expect(salvage.length).toBeLessThanOrEqual(1);
      if (salvage.length) {
        expect(rampOf(s)).toBeGreaterThanOrEqual(SALVAGE_ORDERS_AT);
        expect(salvage[0]!.level).toBeLessThanOrEqual(salvageTop(rampOf(s)));
        expect(o.wants.at(-1)!.chain).toBe(SALVAGE);
        expect(o.wants.length).toBeLessThanOrEqual(3);
        asked++;
      }
      total++;
      expect(s.orders.filter((x) => x.wants.some((w) => w.chain === SALVAGE)).length).toBeLessThanOrEqual(1);
      s.cells.forEach((c, k) => c?.kind === "item" && (s.cells[k] = null));
      o.wants.forEach((w, n) => (s.cells[n] = { kind: "item", chain: w.chain, level: w.level }));
      expect(deliver(s, slot)).not.toBeNull();
    }
    // Sometimes, but not often.
    expect(asked).toBeGreaterThan(total * 0.04);
    expect(asked).toBeLessThan(total * 0.15);
    // Salvage orders survive a save.
    const p = parseWorkshop(JSON.parse(JSON.stringify({ ...s, orders: [{ id: 1, patron: "Nell", wants: [{ chain: SALVAGE, level: 3 }], reward: { timber: 5 } }] })))!;
    expect(p.orders[0]!.wants).toEqual([{ chain: SALVAGE, level: 3 }]);
    const bad = parseWorkshop(JSON.parse(JSON.stringify({ ...s, orders: [{ id: 1, patron: "Nell", wants: [{ chain: SALVAGE, level: 6 }], reward: {} }] })))!;
    expect(bad.orders[0]!.id).not.toBe(1);
  });

  it("saves and restores crates", () => {
    const s = newWorkshop(2);
    s.dust[0] = s.dust[1] = false;
    s.cells[0] = { kind: "flotsam", hits: 2 };
    s.cells[1] = { kind: "flotsam", hits: 1 };
    s.cells[2] = { kind: "flotsam", hits: 1, banded: true };
    const p = parseWorkshop(JSON.parse(JSON.stringify(s)), s.stage)!;
    expect(p.cells[0]).toEqual({ kind: "flotsam", hits: 2 });
    expect(p.cells[1]).toEqual({ kind: "flotsam", hits: 1 });
    expect(p.cells[2]).toEqual({ kind: "flotsam", hits: 1, banded: true });
    for (const hits of [1, 2]) expect(getSprite(spriteFor({ kind: "flotsam", hits })).w).toBe(16);
  });

  it("crusts barnacles onto small items only later on, at most three", () => {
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
    s.cells[2] = { kind: "item", chain: "iron", level: 1 }; // just spawned
    for (let k = 0; k < 200; k++) expect(encrust(s, 2)).toBeNull();
    for (let i = 3; i < 10; i++) s.cells[i] = { kind: "item", chain: "cloth", level: 2 };
    for (let k = 0; k < 2000; k++) encrust(s, 2);
    expect(s.cells.filter((c) => c?.kind === "item" && c.stuck)).toHaveLength(MAX_STUCK);
    expect(s.cells.slice(0, 3).some((c) => c?.kind === "item" && c.stuck)).toBe(false);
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

  it("never hints two barnacled twins at each other", () => {
    const s = newWorkshop(3);
    s.cells.fill(null);
    s.cells[0] = { kind: "item", chain: "wood", level: 2, stuck: true };
    s.cells[1] = { kind: "item", chain: "wood", level: 2, stuck: true };
    expect(findMergePair(s)).toBeNull();
    s.cells[5] = { kind: "item", chain: "wood", level: 2 };
    expect(findMergePair(s)).toEqual([0, 5]);
  });

  it("saves barnacles, but never on a top-level item", () => {
    const s = newWorkshop(2);
    s.dust[0] = s.dust[1] = false;
    s.cells[0] = { kind: "item", chain: "iron", level: 3, stuck: true };
    s.cells[1] = { kind: "item", chain: "iron", level: MAX_LEVEL, stuck: true };
    const p = parseWorkshop(JSON.parse(JSON.stringify(s)), s.stage)!;
    expect(p.cells[0]).toEqual({ kind: "item", chain: "iron", level: 3, stuck: true });
    expect(p.cells[1]).toEqual({ kind: "item", chain: "iron", level: MAX_LEVEL });
    expect(() => getSprite("ws_barnacles")).not.toThrow();
  });
});
