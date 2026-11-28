// SPDX-FileCopyrightText: 2026 Tim Teichmann
// SPDX-License-Identifier: AGPL-3.0-only
import { describe, expect, it } from "vitest";
import { BUILDINGS } from "../core/buildings";
import { getSprite } from "../engine/sprites";
import { PLACEMENTS, registerTownArt } from "./layout";

describe("town layout", () => {
  registerTownArt();

  it("places every building exactly once, inside the map", () => {
    expect(PLACEMENTS.map((p) => p.id).sort()).toEqual(BUILDINGS.map((b) => b.id).sort());
    for (const p of PLACEMENTS) {
      expect(p.x).toBeGreaterThanOrEqual(0);
      expect(p.x + p.art.w).toBeLessThanOrEqual(180);
    }
  });

  it("generates restored and derelict art that differ", () => {
    for (const p of PLACEMENTS) {
      const a = getSprite(`bld_${p.id}`);
      const b = getSprite(`bld_${p.id}_ruin`);
      expect([a.w, a.h]).toEqual([p.art.w, p.art.h]);
      expect(a.px).not.toEqual(b.px);
    }
  });

  it("does not overlap buildings", () => {
    for (const a of PLACEMENTS) {
      for (const b of PLACEMENTS) {
        if (a === b) continue;
        const overlap = a.x < b.x + b.art.w && b.x < a.x + a.art.w && a.y < b.y + b.art.h && b.y < a.y + a.art.h;
        expect(overlap, `${a.id} / ${b.id}`).toBe(false);
      }
    }
  });
});
