// SPDX-FileCopyrightText: 2026 Tim Teichmann
// SPDX-License-Identifier: AGPL-3.0-only
import { describe, expect, it } from "vitest";
import { Harbour, traderCalls, type HarbourWorld } from "./harbour";
import { TownFrame } from "./layout";

type Boat = { x: number; y: number; away: boolean; path: unknown[] };
const boats = (h: Harbour) => (h as unknown as { boats: Boat[] }).boats;
const world = (o: Partial<HarbourWorld>): HarbourWorld => ({ hour: 12, pier: true, stage: 2, storm: false, market: false, ...o });

function run(h: Harbour, w: HarbourWorld, secs: number): void {
  for (let t = 0; t < secs; t += 0.1) h.step(0.1, w);
}

describe("harbour", () => {
  it("has the boats out fishing by day and moored at night", () => {
    const day = new Harbour(new TownFrame(180, 320));
    run(day, world({ hour: 12 }), 1);
    expect(boats(day).every((b) => b.away && b.path.length === 0)).toBe(true);
    const night = new Harbour(new TownFrame(180, 320));
    run(night, world({ hour: 23 }), 1);
    expect(boats(night).some((b) => b.away)).toBe(false);
  });

  it("sails the boats home at dusk, and keeps them in for a storm", () => {
    const h = new Harbour(new TownFrame(180, 320));
    run(h, world({ hour: 12 }), 1);
    const out = boats(h).map((b) => b.y);
    run(h, world({ hour: 20 }), 30);
    boats(h).forEach((b, i) => expect(b.y).toBeLessThan(out[i]!));
    run(h, world({ hour: 20 }), 120);
    expect(boats(h).every((b) => !b.away && b.path.length === 0)).toBe(true);
    const storm = new Harbour(new TownFrame(180, 320));
    run(storm, world({ hour: 12, storm: true }), 1);
    expect(boats(storm).some((b) => b.away)).toBe(false);
  });

  it("only has boats once the pier is mended", () => {
    const h = new Harbour(new TownFrame(180, 320));
    run(h, world({ pier: false }), 1);
    expect((h as unknown as { count: number }).count).toBe(0);
  });

  it("brings the trader on Saturdays once there has been a festival, by day", () => {
    expect(traderCalls("2026-06-20", 1)).toBe(true);
    expect(traderCalls("2026-06-20", 0)).toBe(false);
    expect(traderCalls("2026-06-21", 3)).toBe(false);
    const h = new Harbour(new TownFrame(180, 320));
    run(h, world({ market: true, hour: 12 }), 1);
    expect(h.traderShown).toBe(true);
    run(h, world({ market: true, hour: 18.5 }), 60);
    expect(h.traderShown).toBe(false);
  });
});
