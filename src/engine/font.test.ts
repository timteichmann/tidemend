// SPDX-FileCopyrightText: 2026 Tim Teichmann
// SPDX-License-Identifier: AGPL-3.0-only
import { describe, expect, it } from "vitest";
import { shortCount, GLYPH_H, GLYPH_ORDER, glyph, textWidth, wrapText } from "./font";

describe("font", () => {
  it("has rectangular glyphs that fit the glyph height", () => {
    for (const ch of GLYPH_ORDER) {
      const { rows, w } = glyph(ch);
      expect(rows.length, ch).toBeLessThanOrEqual(GLYPH_H);
      for (const r of rows) expect(r, ch).toMatch(new RegExp(`^[.#]{${w}}$`));
    }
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

  it("shortens counts, to three characters where it is tight", () => {
    expect([999, 12_345, 123_456, 3_400_000].map((n) => shortCount(n))).toEqual(["999", "12K", "123K", "3M"]);
    expect([999, 99_999, 100_000, 999_999, 1_000_000].map((n) => shortCount(n, true))).toEqual(["999", "99K", ".1M", ".9M", "1M"]);
  });
});
