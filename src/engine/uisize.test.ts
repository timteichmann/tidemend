// SPDX-FileCopyrightText: 2026 Tim Teichmann
// SPDX-License-Identifier: AGPL-3.0-only
import { describe, expect, it } from "vitest";
import { fitViewport } from "./display";
import { UI_SIZES, type UiSize, uiCap } from "./uisize";

/** Device pixels per game pixel on a screen of this CSS size, as Display.resize works it out. */
const scale = (w: number, h: number, dpr: number, size: UiSize = "normal") => fitViewport(w * dpr, h * dpr, uiCap(size, Math.min(w, h)) * dpr).scale;

describe("uiCap", () => {
  it("is 2, 3 and 4 on everything up to a 1080p screen", () => {
    // Phones, tablets up to the largest, a phone browser's desktop mode, desktop windows.
    for (const short of [320, 360, 390, 430, 820, 980, 1032, 1080, 1200, 1279]) {
      expect(UI_SIZES.map((s) => uiCap(s, short))).toEqual([2, 3, 4]);
    }
  });

  it("keeps the scale of phones and tablets, either way up", () => {
    const screens: [number, number, number, number][] = [
      [360, 740, 3, 6],
      [390, 844, 3, 6],
      [430, 932, 3, 7],
      [412, 915, 2.625, 6],
      [820, 1180, 2, 6],
      [1024, 1366, 2, 6],
    ];
    for (const [w, h, dpr, s] of screens) {
      expect(scale(w, h, dpr)).toBe(s);
      expect(scale(h, w, dpr)).toBe(s);
    }
  });

  it("grows on large monitors, also in a window with the browser's bars", () => {
    expect(scale(1920, 1080, 1)).toBe(3);
    expect(scale(2560, 1440, 1)).toBe(4);
    expect(scale(2560, 1310, 1)).toBe(4);
    expect(scale(1440, 2560, 1)).toBe(4);
    expect(scale(2560, 1310, 1.5)).toBe(6);
    expect(scale(3840, 2160, 1)).toBe(6);
    expect(scale(3840, 2020, 1)).toBe(6);
  });

  it("has three different sizes on large monitors too", () => {
    expect(UI_SIZES.map((s) => scale(2560, 1310, 1, s))).toEqual([3, 4, 5]);
    expect(UI_SIZES.map((s) => scale(3840, 2020, 1, s))).toEqual([5, 6, 7]);
  });
});
