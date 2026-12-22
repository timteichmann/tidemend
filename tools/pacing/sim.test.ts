// SPDX-FileCopyrightText: 2026 Tim Teichmann
// SPDX-License-Identifier: AGPL-3.0-only
/**
 * Quick checks of the pacing simulator on a made-up model (every trade pays
 * only what it produces), so `npm test` needn't deal thousands of puzzles.
 * The full run is `npm run pacing`.
 */
import { afterEach, describe, expect, it } from "vitest";
import { BUILDINGS } from "../../src/core/buildings";
import { RESOURCE_IDS, type ResourceId } from "../../src/core/resources";
import { STAGES } from "../../src/core/stages";
import { TRADE_IDS, producesOf, type TradeModel } from "./model";
import { simulate } from "./sim";

function fakeModels(): Map<string, TradeModel> {
  const out = new Map<string, TradeModel>();
  for (const id of TRADE_IDS) {
    const produces = producesOf(id);
    const share = Object.fromEntries(RESOURCE_IDS.map((r) => [r, produces.includes(r) ? 1 / produces.length : 0])) as Record<ResourceId, number>;
    const mean = Object.fromEntries(RESOURCE_IDS.map((r) => [r, share[r] * 25])) as Record<ResourceId, number>;
    out.set(id, { id, produces, stages: Array.from({ length: STAGES }, () => ({ mean, size: 25, share })) });
  }
  return out;
}

const run = () => simulate({ profile: { kind: "balanced" }, speed: 1, models: fakeModels() });

describe("pacing simulator", () => {
  const saved = [...BUILDINGS];
  afterEach(() => BUILDINGS.splice(0, BUILDINGS.length, ...saved));

  it("finishes the town: every building restored and at the last stage", () => {
    const r = run();
    expect(r.finished).toBe(true);
    expect(r.unreached).toEqual([]);
    for (const b of BUILDINGS) expect(r.timeline[b.id]!.filter((t) => t !== undefined)).toHaveLength(STAGES);
    // What was earned is what was spent, lost at the exchange and left.
    for (const id of RESOURCE_IDS) expect(r.atTown!.earned[id]).toBeCloseTo(r.atTown!.spent[id] + r.atTown!.swapLoss[id] + r.left[id], 6);
  });

  it("reads the game's real costs: dearer upgrades make the town take longer", () => {
    const before = run();
    const i = BUILDINGS.findIndex((b) => b.id === "lighthouse");
    const b = BUILDINGS[i]!;
    // A copy, so stages.ts's upgrade cache (kept per building) doesn't serve the old costs.
    BUILDINGS[i] = { ...b, recipes: b.recipes.map((r) => Object.fromEntries(Object.entries(r).map(([k, n]) => [k, n * 3]))) };
    const after = run();
    expect(after.minutes).toBeGreaterThan(before.minutes);
    expect(after.timeline.lighthouse![STAGES - 1]).toBeGreaterThan(before.timeline.lighthouse![STAGES - 1]!);
  });

  it("starts a town without the Workshop with Auntie Marrow's gift, and only with it", () => {
    const r = simulate({ profile: { kind: "avoider", avoid: "workshop" }, speed: 1, models: fakeModels(), capMinutes: 30 });
    expect(Object.keys(r.played)).toEqual([]);
    const gift = simulate({ profile: { kind: "avoider", avoid: "workshop" }, speed: 1, models: fakeModels(), gift: "orchard" });
    expect(gift.finished).toBe(true);
    expect(gift.played.workshop).toBeUndefined();
    expect(gift.played.orchard).toBeGreaterThan(0);
  });
});
