// SPDX-FileCopyrightText: 2026 Tim Teichmann
// SPDX-License-Identifier: AGPL-3.0-only
import { describe, expect, it } from "vitest";
import { LOGICAL_W, MAX_W, MIN_H, contentX, fitViewport } from "./display";

describe("fitViewport", () => {
  it("fills a tall phone screen instead of letterboxing it", () => {
    // 1080x2400 phone with browser bars: 2160 device px of height.
    expect(fitViewport(1080, 2160)).toEqual({ scale: 6, w: 180, h: 360 });
    // 20:9 in fullscreen: taller than the old 400 cap.
    expect(fitViewport(1080, 2520)).toEqual({ scale: 6, w: 180, h: 420 });
  });

  it("widens instead of leaving bars at the sides", () => {
    // iPhone 390x844 @3: 6x leaves 90 device px, so the game is 195 wide.
    expect(fitViewport(1170, 2532)).toEqual({ scale: 6, w: 195, h: 422 });
    // iPad portrait 820x1180 @2.
    expect(fitViewport(1640, 2360)).toEqual({ scale: 7, w: 234, h: 337 });
  });

  it("tolerates rounding noise from fractional device pixel ratios", () => {
    expect(fitViewport(411.4286 * 2.625, 2100).scale).toBe(6);
  });

  it("is limited by height on wide screens", () => {
    expect(fitViewport(1920, 1080)).toEqual({ scale: 3, w: MAX_W, h: 360 });
  });

  it("never goes below the minimum size", () => {
    expect(fitViewport(100, 100)).toEqual({ scale: 1, w: LOGICAL_W, h: MIN_H });
  });

  it("centres the design area", () => {
    expect(contentX(180)).toBe(0);
    expect(contentX(195)).toBe(7);
    expect(contentX(240)).toBe(30);
  });
});
