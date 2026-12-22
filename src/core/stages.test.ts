// SPDX-FileCopyrightText: 2026 Tim Teichmann
// SPDX-License-Identifier: AGPL-3.0-only
import { describe, expect, it } from "vitest";
import { BUILDINGS } from "./buildings";
import {  } from "./economy";
import { RESOURCE_IDS } from "./resources";
import { STAGES, levelOf, nextUpgrade, savedFor, setLevel, stageOf, upgrade, upgradeRecipes } from "./stages";
import { newGameState, parseState } from "./state";
import { TRADES } from "../trades/registry";

describe("building stages", () => {
  it("has a price for every upgrade of every building that never needs a given trade's resources", () => {
    for (const b of BUILDINGS) {
      for (let s = 2; s <= STAGES; s++) expect(upgradeRecipes(b, s).length, `${b.id} stage ${s}`).toBeGreaterThan(0);
      expect(upgradeRecipes(b, STAGES + 1)).toEqual([]);
      for (const t of TRADES) {
        const ok = upgradeRecipes(b, 2).some((r) => t.produces.every((id) => !r[id]));
        expect(ok, `${b.id} without ${t.id}`).toBe(true);
      }
    }
  });

  it("upgrades a restored building step by step, paying one recipe, once it can be paid", () => {
    const st = newGameState();
    expect(upgrade(st, "workshop", 0)).toBe(0); // can't be paid
    for (const id of RESOURCE_IDS) st.resources[id] = 100000;
    expect(stageOf(st, "workshop")).toBe(1);
    expect(stageOf(st, "bakery")).toBe(0);
    expect(nextUpgrade(st, "bakery")).toEqual([]);
    const before = st.resources.timber;
    expect(upgrade(st, "workshop", 0)).toBe(2);
    expect(st.resources.timber).toBe(before - upgradeRecipes(BUILDINGS[0]!, 2)[0]!.timber!);
    for (let s = 3; s <= STAGES; s++) expect(upgrade(st, "workshop", 1)).toBe(s);
    expect(upgrade(st, "workshop", 0)).toBe(0);
    expect(stageOf(st, "workshop")).toBe(STAGES);
  });

  it("tells how much of the closest upgrade recipe is saved up", () => {
    const st = newGameState();
    const recipes = [{ timber: 10, iron: 10 }, { fish: 4 }];
    expect(savedFor(st.resources, recipes)).toBe(0);
    st.resources.timber = 15;
    expect(savedFor(st.resources, recipes)).toBe(0.5);
    st.resources.fish = 3;
    expect(savedFor(st.resources, recipes)).toBe(0.75);
    st.resources.fish = 4;
    expect(savedFor(st.resources, recipes)).toBe(1);
    expect(savedFor(st.resources, [])).toBe(0);
  });

  it("keeps stages through saving and repairs bad ones", () => {
    const st = newGameState();
    st.stages.workshop = 3;
    expect(parseState(JSON.parse(JSON.stringify(st))).stages.workshop).toBe(3);
    const bad = parseState({ version: 1, restored: ["bakery"], stages: { bakery: 99, workshop: -2, nope: 2 } });
    expect(bad.stages).toEqual({ bakery: STAGES, workshop: 1 });
  });

  it("plays at any stage reached that is picked, and upgrades leave an easier pick alone", () => {
    const st = newGameState();
    for (const id of RESOURCE_IDS) st.resources[id] = 100000;
    st.stages.workshop = 3;
    expect(levelOf(st, "workshop")).toBe(3);
    expect(levelOf(st, "bakery")).toBe(0);
    for (const bad of [0, 4, 1.5, NaN, 3]) expect(setLevel(st, "workshop", bad)).toBe(false);
    expect(setLevel(st, "bakery", 1)).toBe(false);
    expect(setLevel(st, "workshop", 1)).toBe(true);
    expect(levelOf(st, "workshop")).toBe(1);
    expect(stageOf(st, "workshop")).toBe(3);
    upgrade(st, "workshop", 0);
    expect(levelOf(st, "workshop")).toBe(1);
    // Back at the top, upgrades take the puzzles along again.
    expect(setLevel(st, "workshop", 4)).toBe(true);
    upgrade(st, "workshop", 0);
    expect(levelOf(st, "workshop")).toBe(5);
  });

  it("keeps the picked stages through saving", () => {
    const st = newGameState();
    st.stages.workshop = 3;
    setLevel(st, "workshop", 2);
    const got = parseState(JSON.parse(JSON.stringify(st)));
    expect(got.levels).toEqual({ workshop: 2 });
    const old = JSON.parse(JSON.stringify(st));
    delete old.levels;
    expect(parseState(old)).toMatchObject({ levels: {} });
    expect(parseState({ ...old, levels: { workshop: 9, nope: 1 } })).toMatchObject({ levels: { workshop: 5 } });
  });
});
