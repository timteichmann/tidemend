// SPDX-FileCopyrightText: 2026 Tim Teichmann
// SPDX-License-Identifier: AGPL-3.0-only
import { describe, expect, it } from "vitest";
import { GLYPH_H, GLYPH_ORDER, glyph, textWidth, wrapText } from "./font";

describe("font", () => {
  it("has rectangular glyphs that fit the glyph height", () => {
    for (const ch of GLYPH_ORDER) {
      const { rows, w } = glyph(ch);
      expect(rows.length, ch).toBeLessThanOrEqual(GLYPH_H);
      for (const r of rows) expect(r, ch).toMatch(new RegExp(`^[.#]{${w}}$`));
    }
  });

  it("covers both cases, digits and the punctuation in use", () => {
    for (const ch of "AZaz09.,!?:-+/'()%><=* ") expect(GLYPH_ORDER, ch).toContain(ch);
  });

  it("measures variable widths with one blank column between glyphs", () => {
    expect(textWidth("")).toBe(0);
    expect(textWidth("i")).toBe(1);
    expect(textWidth("Mi")).toBe(5 + 1 + 1);
  });

  it("wraps by measured width and breaks words that are too long", () => {
    for (const line of wrapText("The oven is cold. Someone left a note: back soon.", 60)) {
      expect(textWidth(line), line).toBeLessThanOrEqual(60);
    }
    expect(wrapText("Mmmmmmmmmm", 20).every((l) => textWidth(l) <= 20)).toBe(true);
    expect(wrapText("a\nb", 100)).toEqual(["a", "b"]);
  });
});
