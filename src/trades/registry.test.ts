// SPDX-FileCopyrightText: 2026 Tim Teichmann
// SPDX-License-Identifier: AGPL-3.0-only
import { describe, expect, it } from "vitest";
import { BUILDINGS } from "../core/buildings";
import { entries } from "../core/economy";
import { GLYPH_ORDER, wrapText } from "../engine/font";
import { TRADES } from "./registry";

describe("soft interdependence", () => {
  const restorable = BUILDINGS.filter((b) => !b.startsRestored);

  it("every restorable building has at least two recipes", () => {
    for (const b of restorable) expect(b.recipes.length, b.id).toBeGreaterThanOrEqual(2);
  });

  it("skipping any single trade never blocks a building", () => {
    for (const t of TRADES) {
      for (const b of restorable) {
        const ok = b.recipes.some((r) => entries(r).every(([id]) => !t.produces.includes(id)));
        expect(ok, `${b.id} needs ${t.id}`).toBe(true);
      }
    }
  });

  it("every resource is produced by some trade, and unlocked trades exist", () => {
    const produced = new Set(TRADES.flatMap((t) => t.produces));
    for (const b of BUILDINGS) {
      for (const r of b.recipes) for (const [id] of entries(r)) expect(produced.has(id), id).toBe(true);
      if (b.unlocksTrade) expect(TRADES.some((t) => t.id === b.unlocksTrade), b.unlocksTrade).toBe(true);
    }
  });
});

describe("trade introductions", () => {
  it("tell every trade in a few pages that fit the guide's box and font", () => {
    const glyphs = new Set(GLYPH_ORDER);
    for (const t of TRADES) {
      const pages = t.intro ?? [];
      expect(pages.length, t.id).toBeGreaterThanOrEqual(2);
      expect(pages.length, t.id).toBeLessThanOrEqual(5);
      for (const page of pages) {
        // The box on the narrowest screen: 180 px less margins and padding, in double-size print.
        expect(wrapText(page, (180 - 8 - 14) / 2).length, page).toBeLessThanOrEqual(9);
        for (const ch of page.toUpperCase()) expect(glyphs.has(ch), `"${ch}" in ${t.id}`).toBe(true);
      }
    }
  });
});
