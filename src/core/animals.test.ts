// SPDX-FileCopyrightText: 2026 Tim Teichmann
// SPDX-License-Identifier: AGPL-3.0-only
import { describe, expect, it } from "vitest";
import { ANIMALS, buyAnimal, canBringIn, hasAnimal, parseAnimals } from "./animals";
import { getBuilding } from "./buildings";
import { newGameState, parseState } from "./state";

function rich() {
  const st = newGameState();
  for (const id of Object.keys(st.resources) as (keyof typeof st.resources)[]) st.resources[id] = 1000;
  return st;
}

describe("animals", () => {
  it("each have a price, and a home that is a building", () => {
    expect(new Set(ANIMALS.map((a) => a.id)).size).toBe(ANIMALS.length);
    for (const a of ANIMALS) {
      expect(Object.keys(a.cost).length, a.id).toBeGreaterThan(0);
      if (a.home) expect(getBuilding(a.home)).toBeDefined();
    }
  });

  it("none have come in a new game", () => {
    expect(newGameState().animals).toEqual([]);
  });

  it("come once, at their price", () => {
    const st = rich();
    expect(buyAnimal(st, "dog")).toBe(true);
    expect(hasAnimal(st, "dog")).toBe(true);
    expect(st.resources.timber).toBe(960);
    expect(st.resources.goods).toBe(940);
    expect(buyAnimal(st, "dog")).toBe(false);
    expect(buyAnimal(newGameState(), "dog")).toBe(false);
    expect(buyAnimal(st, "unicorn")).toBe(false);
  });

  it("that live at a building wait until it is mended", () => {
    const st = rich();
    expect(canBringIn(st, "hens")).toBe(false);
    expect(buyAnimal(st, "hens")).toBe(false);
    st.restored.push("croft");
    expect(buyAnimal(st, "hens")).toBe(true);
  });

  it("load safely", () => {
    const st = rich();
    buyAnimal(st, "owl");
    expect(parseState(JSON.parse(JSON.stringify(st))).animals).toEqual(["owl"]);
    expect(parseAnimals(["owl", "owl", "dragon", 3])).toEqual(["owl"]);
    expect(parseAnimals("owl")).toEqual([]);
  });
});
