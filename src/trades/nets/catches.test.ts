// SPDX-FileCopyrightText: 2026 Tim Teichmann
// SPDX-License-Identifier: AGPL-3.0-only
import { describe, expect, it } from "vitest";
import { getSprite } from "../../engine/sprites";
import { newGameState, parseState } from "../../core/state";
import { CATCHES, getCatch, recordCatch } from "./catches";
import { newNets, parseNets } from "./logic";
import "./catchArt";

describe("net mender catch log", () => {
  it("has a unique id and a picture for every catch", () => {
    expect(new Set(CATCHES.map((c) => c.id)).size).toBe(CATCHES.length);
    for (const c of CATCHES) expect(getSprite(`catch_${c.id}`)).toMatchObject({ w: 16, h: 11 });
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
