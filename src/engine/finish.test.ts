// SPDX-FileCopyrightText: 2026 Tim Teichmann
// SPDX-License-Identifier: AGPL-3.0-only
import { describe, expect, it } from "vitest";
import { finish } from "./finish";
import { PALETTE, SHADOW, rgbOf } from "./palette";
import { parseSprite } from "./sprites";

const lum = (hex: string | null) => {
  const [r, g, b] = rgbOf(hex!);
  return 0.3 * r + 0.59 * g + 0.11 * b;
};
const block = ["000000000000", ...Array.from({ length: 10 }, () => "0dddddddddd0"), "000000000000"];

describe("finish", () => {
  it("keeps the sprite's shape: see-through stays see-through, the rest stays opaque", () => {
    const d = parseSprite("t", ["..00..", ".0dd0.", "0dddd0", ".0dd0.", "..00.."]);
    finish(d).forEach((c, i) => expect(c === null).toBe(d.px[i] === null));
  });

  it("lights the top left and shades the bottom right", () => {
    const out = finish(parseSprite("t", block));
    const at = (x: number, y: number) => lum(out[y * 12 + x]!);
    expect(at(1, 1)).toBeGreaterThan(at(5, 5));
    expect(at(5, 5)).toBeGreaterThan(at(10, 10));
  });

  it("takes the outline from what it borders, and keeps it darker than that", () => {
    const out = finish(parseSprite("t", block));
    expect(out[5]).not.toBe(PALETTE["0"]);
    expect(lum(out[5]!)).toBeLessThan(lum(out[5 + 12]!) / 2);
  });

  it("leaves overlays flat and casts shadows in the shadows' colour", () => {
    expect(new Set(finish(parseSprite("t_lit", ["gg", "gg"])))).toEqual(new Set([PALETTE.g]));
    expect(new Set(finish(parseSprite("t_shadow", ["00", "00"])))).toEqual(new Set([SHADOW]));
  });
});
