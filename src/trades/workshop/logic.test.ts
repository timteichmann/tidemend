// SPDX-FileCopyrightText: 2026 Tim Teichmann
// SPDX-License-Identifier: AGPL-3.0-only
import { describe, expect, it } from "vitest";
import { getSprite } from "../../engine/sprites";
import {
  CHAINS, COLS, MAX_LEVEL, ORDER_SLOTS, ROWS, FIND_CHANCE, deliver, drop, findMergePair, findOrderItems, idx, nearestEmpty,
  newWorkshop, packItem, parseWorkshop, spawnFrom, spriteFor, type WorkshopState,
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

  it("orders get harder over time and sometimes pay other trades' resources", () => {
    const s = newWorkshop(99);
    let trickle = 0;
    let maxLevel = 0;
    for (let i = 0; i < 60; i++) {
      const o = s.orders[0]!;
      o.wants.forEach((w, n) => (s.cells[n] = { kind: "item", chain: w.chain, level: w.level }));
      maxLevel = Math.max(maxLevel, ...o.wants.map((w) => w.level));
      const r = deliver(s, 0)!;
      if (r.fruit || r.herbs || r.tincture || r.goods) trickle++;
    }
    expect(maxLevel).toBe(MAX_LEVEL);
    expect(trickle).toBeGreaterThan(5);
  });

  it("asks for level 3 from the start, reaches level 6 by the 6th order and asks for several items", () => {
    const s = newWorkshop(4);
    expect(s.orders.every((o) => o.wants.every((w) => w.level <= 3))).toBe(true);
    const sizes = new Map<number, number>();
    let top6At = -1;
    for (let i = 0; i < 80; i++) {
      const o = s.orders[0]!;
      sizes.set(o.wants.length, (sizes.get(o.wants.length) ?? 0) + 1);
      if (top6At < 0 && o.wants.some((w) => w.level === MAX_LEVEL)) top6At = s.delivered;
      o.wants.forEach((w, n) => (s.cells[n] = { kind: "item", chain: w.chain, level: w.level }));
      deliver(s, 0);
    }
    expect(top6At).toBeGreaterThanOrEqual(4);
    expect(top6At).toBeLessThan(12);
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
    expect(parseWorkshop(JSON.parse(JSON.stringify(s)))).toEqual(s);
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
    for (let i = 0; i < 50; i++) cells[i] = { kind: "item", chain: "cloth", level: 1 + (i % MAX_LEVEL) };
    const s = parseWorkshop(old)!;
    expect(s.cells).toHaveLength(COLS * ROWS);
    expect(s.dust.every((d) => !d)).toBe(true);
    expect(s.delivered).toBe(12);
    expect(s.cells.filter((c) => c?.kind === "gen")).toHaveLength(3);
    const levels = s.cells.flatMap((c) => (c?.kind === "item" ? [c.level] : []));
    expect(levels).toHaveLength(COLS * ROWS - 3);
    expect(levels.filter((l) => l === MAX_LEVEL)).toHaveLength(8); // all 8 finished items survived
  });

  it("has a sprite for every item and generator", () => {
    for (const chain of CHAINS) {
      expect(() => getSprite(spriteFor({ kind: "gen", chain }))).not.toThrow();
      for (let l = 1; l <= MAX_LEVEL; l++) {
        const d = getSprite(spriteFor({ kind: "item", chain, level: l }));
        expect(d.w).toBeLessThanOrEqual(16);
        expect(d.h).toBeLessThanOrEqual(16);
      }
    }
  });
});
