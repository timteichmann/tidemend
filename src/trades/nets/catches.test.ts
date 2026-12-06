// SPDX-FileCopyrightText: 2026 Tim Teichmann
// SPDX-License-Identifier: AGPL-3.0-only
import { describe, expect, it } from "vitest";
import { getSprite } from "../../engine/sprites";
import { newGameState, parseState } from "../../core/state";
import { CATCHES, CATCH_STAGE, catchPay, getCatch, maybeCatch, recordCatch } from "./catches";
import { newNets, parseNets } from "./logic";
import "./catchArt";

describe("net mender catch log", () => {
  it("has a picture for every catch, and rarer ones pay more", () => {
    expect(new Set(CATCHES.map((c) => c.id)).size).toBe(CATCHES.length);
    for (const c of CATCHES) expect(getSprite(`catch_${c.id}`)).toMatchObject({ w: 16, h: 11 });
    for (const r of [0, 1, 2] as const) expect(CATCHES.some((c) => c.rarity === r)).toBe(true);
    const pay = (r: number) => catchPay(CATCHES.find((c) => c.rarity === r)!).fish!;
    expect(pay(2)).toBeGreaterThan(pay(1));
    expect(pay(1)).toBeGreaterThan(pay(0));
  });

  it("comes now and then from the second stage on, rare ones least, and never touches the dice at the first", () => {
    const rng = { rngState: 4 };
    expect(maybeCatch(rng, 1)).toBeNull();
    expect(rng.rngState).toBe(4);
    const by = [0, 0, 0];
    let none = 0;
    for (let k = 0; k < 3000; k++) {
      const c = maybeCatch(rng, CATCH_STAGE);
      if (c) by[c.rarity]!++;
      else none++;
    }
    expect(none).toBeGreaterThan(by[0]! + by[1]! + by[2]!);
    expect(by[0]).toBeGreaterThan(by[1]!);
    expect(by[1]).toBeGreaterThan(by[2]!);
    expect(by[2]).toBeGreaterThan(0);
  });

  it("hides in some nets, saved with them", () => {
    let seen = 0;
    for (let seed = 1; seed < 40; seed++) {
      expect(newNets(seed, 1).net.catch).toBeUndefined();
      const s = newNets(seed, 3);
      if (!s.net.catch) continue;
      seen++;
      expect(getCatch(s.net.catch)).toBeDefined();
      expect(parseNets(JSON.parse(JSON.stringify(s)), 3)!.net.catch).toBe(s.net.catch);
    }
    expect(seen).toBeGreaterThan(3);
  });

  it("is logged with the game, the first of each kind told apart", () => {
    const game = { state: newGameState() };
    expect(recordCatch(game, "kraken")).toBeNull();
    expect(recordCatch(game, "dory")).toBe(true);
    expect(recordCatch(game, "dory")).toBe(false);
    expect(parseState(JSON.parse(JSON.stringify(game.state))).catches).toEqual({ dory: 2 });
  });
});
