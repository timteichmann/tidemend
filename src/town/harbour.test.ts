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
  it("has the boats out fishing by day, moored at night, sailing home at dusk and kept in for a storm", () => {
    const day = new Harbour(new TownFrame(180, 320));
    run(day, world({ hour: 12 }), 1);
    expect(boats(day).every((b) => b.away && b.path.length === 0)).toBe(true);
    const night = new Harbour(new TownFrame(180, 320));
    run(night, world({ hour: 23 }), 1);
    expect(boats(night).some((b) => b.away)).toBe(false);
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

describe("the sailboat", () => {
  type V = { x: number; y: number };
  const yacht = (h: Harbour) => (h as unknown as { yacht: V }).yacht;

  it("keeps its hull off everything lying still in the water, through a whole market day", async () => {
    const { WORKS, newWorksState } = await import("../core/works");
    const { worksBlocks } = await import("./works");
    // The breakwater and the ship too.
    const water = worksBlocks({ ...newWorksState(), done: WORKS.length }).water;
    const h = new Harbour(new TownFrame(180, 320));
    /** How long each footprint has been there, in seconds. */
    let age = new Map<string, number>();
    let checked = 0;
    // Dawn to dusk in fast time: the boats put out, the trader comes and goes, the boats come home.
    for (let s = 0; s < 6000; s++) {
      const hour = 5 + (s / 6000) * 15;
      h.step(0.5, world({ hour, market: true, water }));
      expect(h.stillBlocks()).toEqual(expect.arrayContaining(water));
      const y = yacht(h);
      const still = h.stillBlocks();
      const now = new Map(still.map((b) => {
        const k = `${b.x0},${b.y0},${b.x1},${b.y1}`;
        return [k, (age.get(k) ?? 0) + 0.5] as const;
      }));
      for (const b of still) {
        // One just marked out round it gets a few seconds to sail off (a boat takes longer to get there).
        if (now.get(`${b.x0},${b.y0},${b.x1},${b.y1}`)! < 5) continue;
        const across = y.x + 7 >= b.x0 && y.x - 7 <= b.x1;
        const hull = y.y >= b.y0 && y.y - 3 <= b.y1;
        expect(across && hull, `sailboat at ${y.x.toFixed(1)},${y.y.toFixed(1)} on ${JSON.stringify(b)} at ${hour.toFixed(2)}h`).toBe(false);
        checked++;
      }
      age = now;
    }
    expect(checked).toBeGreaterThan(0);
  });

  it("crosses the bay again and again", () => {
    const h = new Harbour(new TownFrame(180, 320));
    h.step(0.1, world({}));
    const xs: number[] = [];
    for (let t = 0; t < 400; t += 1) {
      h.step(1, world({}));
      xs.push(yacht(h).x);
    }
    // It wrapped round at least once, and got all the way across.
    expect(xs.some((x, i) => i > 0 && x < xs[i - 1]!)).toBe(true);
    expect(Math.max(...xs)).toBeGreaterThan(180);
  });
});
