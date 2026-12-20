// SPDX-FileCopyrightText: 2026 Tim Teichmann
// SPDX-License-Identifier: AGPL-3.0-only
import { describe, expect, it } from "vitest";
import { TABLES, newHouse, openTable, parseHouse, tideTable } from "./house";
import { newPyramid } from "./pyramid";

describe("tavern house", () => {
  it("keeps every table's own state and the one on show, at the house's stage", () => {
    const h = newHouse(1, 2);
    expect(h.table).toBe("klondike");
    const p = openTable(h, "pyramid", () => 9);
    expect(h.pyramid).toBe(p);
    expect(p.stage).toBe(2);
    h.table = "pyramid";
    const back = parseHouse(JSON.parse(JSON.stringify(h)), 4)!;
    expect(back.table).toBe("pyramid");
    expect(back.pyramid!.deal).toEqual(h.pyramid!.deal);
    expect(back.klondike!.deal).toEqual(h.klondike!.deal);
    expect(back.tideturn).toBeUndefined();
    expect(back.squares).toBeUndefined();
    // A table opened later plays at the house's stage.
    expect(openTable({ ...newHouse(1), pyramid: newPyramid(3, 1), stage: 5 }, "pyramid", () => 0).stage).toBe(5);
  });

  it("opens a table without a state yet from a seed, and only then asks for one", () => {
    const h = newHouse(1);
    let asked = 0;
    openTable(h, "klondike", () => ++asked);
    expect(asked).toBe(0);
    openTable(h, "squares", () => ++asked);
    expect(asked).toBe(1);
    expect(h.squares!.deal.deck.length).toBe(25);
  });

  it("drops damaged tables and unknown table names", () => {
    const h = parseHouse({ table: "darts", tideturn: { rngState: "x" }, pyramid: 3 })!;
    expect(h.table).toBe("klondike");
    expect(h.tideturn).toBeUndefined();
    expect(h.pyramid).toBeUndefined();
    expect(parseHouse(null)).toBeNull();
    expect(parseHouse([1])).toBeNull();
  });

  it("deals the tide puzzle at every table over the days", () => {
    const seen = new Set<string>();
    for (let seed = 0; seed < 30; seed++) seen.add(tideTable(seed * 7919));
    expect([...seen].sort()).toEqual([...TABLES].sort());
    const h = newHouse(12, 1, tideTable(12));
    expect(h[h.table]).toBeDefined();
  });
});
