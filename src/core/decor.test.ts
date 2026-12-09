// SPDX-FileCopyrightText: 2026 Tim Teichmann
// SPDX-License-Identifier: AGPL-3.0-only
import { describe, expect, it } from "vitest";
import { BUILDINGS } from "./buildings";
import { DECOR, DECOR_SPOTS, buyDecor, decorOpen, giveDecor, parseDecor, placeDecor, spotOf, takeDown } from "./decor";
import { newGameState, parseState } from "./state";

function rich() {
  const st = newGameState();
  for (const id of Object.keys(st.resources) as (keyof typeof st.resources)[]) st.resources[id] = 1000;
  return st;
}

describe("decorations", () => {
  it("each have a price or a trade, and unique ids", () => {
    expect(new Set(DECOR.map((d) => d.id)).size).toBe(DECOR.length);
    expect(new Set(DECOR_SPOTS.map((s) => s.id)).size).toBe(DECOR_SPOTS.length);
    for (const d of DECOR) expect(!!d.cost !== !!d.trade, d.id).toBe(true);
  });

  it("open with the notice board, or with a keeper's gift", () => {
    const st = newGameState();
    expect(decorOpen(st)).toBe(false);
    giveDecor(st, "anvil");
    expect(decorOpen(st)).toBe(true);
    const later = newGameState();
    later.restored.push(...BUILDINGS.filter((b) => !b.startsRestored).slice(0, 3).map((b) => b.id));
    expect(decorOpen(later)).toBe(true);
  });

  it("are bought once, at their price, and never the trades' own", () => {
    const st = rich();
    expect(buyDecor(st, "bench")).toBe(true);
    expect(st.resources.timber).toBe(880);
    expect(st.resources.iron).toBe(960);
    expect(buyDecor(st, "bench")).toBe(false);
    expect(buyDecor(st, "anvil")).toBe(false);
    const poor = newGameState();
    expect(buyDecor(poor, "bench")).toBe(false);
    expect(poor.decor.owned).toEqual([]);
  });

  it("stand in one spot each; what a spot held is kept", () => {
    const st = rich();
    buyDecor(st, "bench");
    buyDecor(st, "tub");
    expect(placeDecor(st, "well", "board")).toBe(false);
    expect(placeDecor(st, "bench", "nowhere")).toBe(false);
    expect(placeDecor(st, "bench", "board")).toBe(true);
    expect(placeDecor(st, "bench", "gate")).toBe(true);
    expect(st.decor.placed).toEqual({ gate: "bench" });
    expect(placeDecor(st, "tub", "gate")).toBe(true);
    expect(spotOf(st, "bench")).toBe(null);
    expect(st.decor.owned).toContain("bench");
    expect(takeDown(st, "gate")).toBe(true);
    expect(takeDown(st, "gate")).toBe(false);
    expect(st.decor.placed).toEqual({});
  });

  it("load safely", () => {
    const st = rich();
    buyDecor(st, "bench");
    placeDecor(st, "bench", "market");
    expect(parseState(JSON.parse(JSON.stringify(st))).decor).toEqual({ owned: ["bench"], placed: { market: "bench" } });
    expect(parseDecor({ owned: ["bench", "bench", "nope", 3], placed: { market: "bench", gate: "bench", loft: "tub", x: "bench" } }))
      .toEqual({ owned: ["bench"], placed: { gate: "bench" } });
    expect(parseDecor(null)).toEqual({ owned: [], placed: {} });
  });
});
