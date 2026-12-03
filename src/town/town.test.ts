// SPDX-FileCopyrightText: 2026 Tim Teichmann
// SPDX-License-Identifier: AGPL-3.0-only
import { describe, expect, it } from "vitest";
import { BUILDINGS } from "../core/buildings";
import { getSprite } from "../engine/sprites";
import { STAGES } from "../core/stages";
import { buildingSprite } from "./buildingArt";
import { depthOf } from "./depth";
import { PLACEMENTS, registerTownArt } from "./layout";

describe("town layout", () => {
  registerTownArt();

  it("places every building exactly once, inside the map", () => {
    expect(PLACEMENTS.map((p) => p.id).sort()).toEqual(BUILDINGS.map((b) => b.id).sort());
    for (const p of PLACEMENTS) {
      expect(p.x).toBeGreaterThanOrEqual(0);
      expect(p.x + p.art.w + depthOf(p.art).x).toBeLessThanOrEqual(180);
    }
  });

  it("generates restored and derelict art that differ", () => {
    for (const p of PLACEMENTS) {
      const a = getSprite(`bld_${p.id}`);
      const b = getSprite(`bld_${p.id}_ruin`);
      const d = depthOf(p.art);
      expect([a.w, a.h]).toEqual([p.art.w + d.x, p.art.h + d.y]);
      expect(a.px).not.toEqual(b.px);
    }
  });

  it("dresses every building up a little more at every stage", () => {
    for (const p of PLACEMENTS) {
      for (let stage = 2; stage <= STAGES; stage++) {
        const a = getSprite(buildingSprite(p.id, stage - 1));
        const b = getSprite(buildingSprite(p.id, stage));
        expect([b.w, b.h]).toEqual([p.art.w + depthOf(p.art).x, p.art.h + depthOf(p.art).y]);
        const changed = b.px.filter((k, i) => k !== a.px[i]).length;
        expect(changed, `${p.id} stage ${stage}`).toBeGreaterThan(5);
      }
    }
  });

  it("does not overlap buildings, side walls and roofs included", () => {
    const box = (p: (typeof PLACEMENTS)[number]) => {
      const d = depthOf(p.art);
      return { x0: p.x, x1: p.x + p.art.w + d.x, y0: p.y - d.y, y1: p.y + p.art.h };
    };
    for (const a of PLACEMENTS) {
      for (const b of PLACEMENTS) {
        if (a === b) continue;
        const [p, q] = [box(a), box(b)];
        const overlap = p.x0 < q.x1 && q.x0 < p.x1 && p.y0 < q.y1 && q.y0 < p.y1;
        expect(overlap, `${a.id} / ${b.id}`).toBe(false);
      }
    }
  });
});

describe("daylight", () => {
  it("is bright by day, dark at night, and warm around sunrise and sunset", async () => {
    const { daylightAt } = await import("./daylight");
    expect(daylightAt(12)).toEqual({ night: 0, warm: 0, sky: "day" });
    expect(daylightAt(23)).toEqual({ night: 1, warm: 0, sky: "night" });
    expect(daylightAt(2).night).toBe(1);
    expect(daylightAt(24 + 12)).toEqual(daylightAt(12));
    expect(daylightAt(6.5).sky).toBe("dawn");
    expect(daylightAt(20).sky).toBe("dusk");
    expect(daylightAt(6.5).warm).toBeCloseTo(1);
    // Dusk darkens steadily; dawn brightens steadily.
    for (let h = 19; h < 21; h += 0.1) expect(daylightAt(h + 0.1).night).toBeGreaterThanOrEqual(daylightAt(h).night);
    for (let h = 5.5; h < 7.5; h += 0.1) expect(daylightAt(h + 0.1).night).toBeLessThanOrEqual(daylightAt(h).night);
  });

  it("follows the clock unless an hour is pinned", async () => {
    const { hourNow, pinHour } = await import("./daylight");
    expect(hourNow(new Date(2026, 0, 1, 21, 30))).toBeCloseTo(21.5);
    pinHour(3);
    expect(hourNow(new Date(2026, 0, 1, 21, 30))).toBe(3);
    pinHour(null);
  });
});
