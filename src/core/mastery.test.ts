// SPDX-FileCopyrightText: 2026 Tim Teichmann
// SPDX-License-Identifier: AGPL-3.0-only
import { describe, expect, it } from "vitest";
import { TRADES } from "../trades/registry";
import { decorOfTrade } from "./decor";
import { MASTERY_AT, MASTERY_GIFT, countSolve, masteryGift, masteryTier, tierOf } from "./mastery";
import { REWARD_SCALE } from "./resources";
import { newGameState, parseState } from "./state";

describe("mastery", () => {
  it("has milestones, rising, and a decoration for every trade", () => {
    expect(Object.keys(MASTERY_AT).sort()).toEqual(TRADES.map((t) => t.id).sort());
    for (const [id, at] of Object.entries(MASTERY_AT)) {
      expect(at[0]).toBeGreaterThan(0);
      expect(at[1]).toBeGreaterThan(at[0]);
      expect(at[2]).toBeGreaterThan(at[1]);
      expect(decorOfTrade(id), id).toBeDefined();
    }
  });

  it("reports each milestone once, as it is reached", () => {
    const st = newGameState();
    const reached: [number, number][] = [];
    for (let n = 1; n <= MASTERY_AT.garden![2] + 5; n++) {
      const tier = countSolve(st, "garden");
      if (tier) reached.push([n, tier]);
    }
    expect(reached).toEqual(MASTERY_AT.garden!.map((n, i) => [n, i + 1]));
    expect(tierOf(st, "garden")).toBe(3);
    expect(tierOf(st, "orchard")).toBe(0);
    expect(masteryTier("smithy", 34)).toBe(0);
    expect(masteryTier("smithy", 35)).toBe(1);
  });

  it("shares the gift out over what the trade produces", () => {
    expect(masteryGift(1, ["timber"])).toEqual({ timber: MASTERY_GIFT[0] });
    const two = masteryGift(3, ["fruit", "herbs"]);
    expect(two).toEqual({ fruit: MASTERY_GIFT[2] / 2, herbs: MASTERY_GIFT[2] / 2 });
    for (const n of Object.values(masteryGift(2, ["timber", "iron", "cloth"]))) expect(n! % REWARD_SCALE).toBe(0);
    expect(masteryGift(4, ["timber"])).toEqual({});
  });

  it("is saved and loaded", () => {
    const st = newGameState();
    countSolve(st, "nets");
    countSolve(st, "nets");
    const back = parseState(JSON.parse(JSON.stringify(st)));
    expect(back.mastery).toEqual({ nets: 2 });
    expect(parseState({ ...st, mastery: { nets: -1, x: "a" } }).mastery).toEqual({});
  });
});
