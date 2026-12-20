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
    const stories = TRADES.filter((t) => !t.lesson).flatMap((t) => [{ id: t.id, pages: t.intro ?? [] }, ...Object.entries(t.topics ?? {}).filter(([k]) => !t.lessons?.[k]).map(([k, pages]) => ({ id: `${t.id}:${k}`, pages }))]);
    for (const t of stories) {
      const pages = t.pages;
      expect(pages.length, t.id).toBeGreaterThanOrEqual(2);
      expect(pages.length, t.id).toBeLessThanOrEqual(5);
      for (const page of pages) {
        // The box on the narrowest screen: 180 px less margins and padding.
        expect(wrapText(page, 180 - 8 - 14).length, page).toBeLessThanOrEqual(7);
        for (const ch of page) expect(glyphs.has(ch), `"${ch}" in ${t.id}`).toBe(true);
      }
    }
  });
});

describe("trade lessons", () => {
  it("teach in a handful of short steps, in letters the font has", () => {
    const glyphs = new Set(GLYPH_ORDER);
    const lessons = TRADES.flatMap((t) => [...(t.lesson ? [{ id: t.id, l: t.lesson }] : []), ...Object.entries(t.lessons ?? {}).map(([k, l]) => ({ id: `${t.id}:${k}`, l }))]);
    for (const { id, l } of lessons) {
      expect(l.steps.length, id).toBeGreaterThanOrEqual(3);
      expect(l.steps.length, id).toBeLessThanOrEqual(12);
      for (const step of l.steps) {
        // Beside the keeper's portrait on the narrowest screen: a box of few lines leaves the board in view.
        expect(wrapText(step.say, 180 - 8 - 10 - 29).length, step.say).toBeLessThanOrEqual(6);
        for (const ch of step.say) expect(glyphs.has(ch), `"${ch}" in ${id}`).toBe(true);
        if (step.done || step.moves) expect(step.cue, `${id}: a move to make needs a cue`).toBeDefined();
      }
    }
  });
});
