// SPDX-FileCopyrightText: 2026 Tim Teichmann
// SPDX-License-Identifier: AGPL-3.0-only
import { describe, expect, it } from "vitest";
import { BUILDINGS } from "../core/buildings";
import { getSprite } from "../engine/sprites";
import { STAGES } from "../core/stages";
import { buildingSprite } from "./buildingArt";
import { depthOf } from "./depth";
import { PLACEMENTS, TownFrame, footprint, registerTownArt } from "./layout";

describe("town layout", () => {
  registerTownArt();

  it("places every building exactly once, inside the map", () => {
    expect(PLACEMENTS.map((p) => p.id).sort()).toEqual(BUILDINGS.map((b) => b.id).sort());
    for (const p of PLACEMENTS) {
      expect(p.x).toBeGreaterThanOrEqual(0);
      expect(p.x + p.art.w + depthOf(p.art).x).toBeLessThanOrEqual(180);
    }
  });

  it("generates restored and derelict art that differ, and dresses every building up at every stage", () => {
    for (const p of PLACEMENTS) {
      const a = getSprite(`bld_${p.id}`);
      const b = getSprite(`bld_${p.id}_ruin`);
      const d = depthOf(p.art);
      expect([a.w, a.h]).toEqual([p.art.w + d.x, p.art.h + d.y]);
      expect(a.px).not.toEqual(b.px);
    }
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
    // Each part of a building's footprint (a pier's deck and its stem), its side wall and roof included.
    const boxes = (p: (typeof PLACEMENTS)[number]) => {
      const d = depthOf(p.art);
      return footprint(p).map((r) => ({ x0: r.x, x1: r.x + r.w + d.x, y0: r.y - d.y, y1: r.y + r.h }));
    };
    for (const a of PLACEMENTS) {
      for (const b of PLACEMENTS) {
        if (a === b) continue;
        for (const p of boxes(a)) {
          for (const q of boxes(b)) {
            const overlap = p.x0 < q.x1 && q.x0 < p.x1 && p.y0 < q.y1 && q.y0 < p.y1;
            expect(overlap, `${a.id} / ${b.id}`).toBe(false);
          }
        }
      }
    }
  });
});

describe("beach finds", () => {
  it("never lie under a building", async () => {
    const { SPOTS } = await import("../core/beach");
    const { findBox } = await import("./beachFinds");
    const f = new TownFrame(180, 320);
    for (const x of SPOTS) {
      for (const y of [0, 1, 2]) {
        const b = findBox(f, { id: "", x, y });
        for (const p of PLACEMENTS) {
          for (const r of footprint(p)) {
            const hit = b.x < r.x + r.w && r.x < b.x + 7 && b.y < f.y(r.y) + r.h && f.y(r.y) < b.y + 7;
            expect(hit, `find at ${x},${y} under ${p.id}`).toBe(false);
          }
        }
      }
    }
  });
});

describe("daylight", () => {
  it("is bright by day, dark at night, and warm around sunrise and sunset, by the clock unless pinned", async () => {
    const { daylightAt, hourNow, pinHour } = await import("./daylight");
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
    // The clock, unless an hour is pinned.
    expect(hourNow(new Date(2026, 0, 1, 21, 30))).toBeCloseTo(21.5);
    pinHour(3);
    expect(hourNow(new Date(2026, 0, 1, 21, 30))).toBe(3);
    pinHour(null);
  });

  it("keeps it day or night when the menu says so, with the sun or moon at its highest", async () => {
    const { daylightAt, hourNow } = await import("./daylight");
    const { heavensAt } = await import("./sky");
    const { setTimeChoice } = await import("./look");
    const at = new Date(2026, 0, 1, 21, 30);
    setTimeChoice("day");
    expect(daylightAt(hourNow(at)).sky).toBe("day");
    expect(heavensAt(hourNow(at), 0).sun.height).toBeCloseTo(1);
    setTimeChoice("night");
    expect(daylightAt(hourNow(at)).sky).toBe("night");
    expect(heavensAt(hourNow(at), 0).moon.height).toBeCloseTo(1);
    setTimeChoice("clock");
    expect(hourNow(at)).toBeCloseTo(21.5);
  });

  it("shows the calendar's season unless the menu keeps one", async () => {
    const { SEASON_CHOICES, nextChoice, setSeasonChoice, shownSeason } = await import("./look");
    expect(shownSeason("2026-12-05")).toBe("winter");
    setSeasonChoice("summer");
    expect(shownSeason("2026-12-05")).toBe("summer");
    setSeasonChoice("calendar");
    expect(SEASON_CHOICES.map((c) => nextChoice(SEASON_CHOICES, c))).toEqual(["spring", "summer", "autumn", "winter", "calendar"]);
  });
});

describe("sky", () => {
  it("raises the sun at dawn, high at midday, down at dusk; the moon through the night", async () => {
    const { heavensAt } = await import("./sky");
    expect(heavensAt(6.5, 0).sun).toEqual({ along: 0, height: 0 });
    expect(heavensAt(20, 0).sun.along).toBeCloseTo(1);
    expect(heavensAt(13.25, 0).sun.height).toBeCloseTo(1);
    expect(heavensAt(3, 0).sun.height).toBeLessThan(0);
    // The moon comes up as the sun goes down, and sets as it rises.
    expect(heavensAt(20, 0).moon.along).toBeCloseTo(0);
    expect(heavensAt(6.5, 0).moon.along).toBeCloseTo(1);
    expect(heavensAt(1.25, 0).moon.height).toBeCloseTo(1);
    expect(heavensAt(12, 0).moon.height).toBeLessThan(0);
    expect(heavensAt(24 + 9, 0)).toEqual(heavensAt(9, 0));
  });

  it("follows the real moon's phases", async () => {
    const { moonPhase, moonLit } = await import("./sky");
    // A new moon (2024-04-08 18:21 UTC) and a full moon (2024-04-23 23:49 UTC).
    expect(moonLit(moonPhase(Date.UTC(2024, 3, 8, 18, 21)))).toBeLessThan(0.01);
    expect(moonPhase(Date.UTC(2024, 3, 23, 23, 49))).toBeCloseTo(0.5, 1);
    expect(moonLit(moonPhase(Date.UTC(2024, 3, 23, 23, 49)))).toBeGreaterThan(0.99);
  });

  it("lights the moon from the right while waxing and the left while waning", async () => {
    const { moonRows } = await import("./sky");
    const lit = (phase: number) => moonRows(5, phase).reduce((n, r) => n + r.l1 - r.l0, 0);
    const disc = moonRows(5, 0.5).reduce((n, r) => n + r.x1 - r.x0, 0);
    expect(lit(0)).toBe(0);
    expect(lit(0.5)).toBe(disc);
    for (const r of moonRows(5, 0.25)) expect([r.l0, r.l1]).toEqual([0, r.x1]);
    for (const r of moonRows(5, 0.75)) expect([r.l0, r.l1]).toEqual([r.x0, 0]);
    // A thin crescent still keeps a bright rim on every row.
    for (const r of moonRows(5, 0.03)) expect(r.l1 - r.l0).toBe(1);
    for (const r of moonRows(5, 0.97)) expect(r.l1 - r.l0).toBe(1);
  });
});
