// SPDX-FileCopyrightText: 2026 Tim Teichmann
// SPDX-License-Identifier: AGPL-3.0-only
import { describe, expect, it } from "vitest";
import { MIN_H, fitViewport } from "./display";

describe("fitViewport", () => {
  it("fills a tall phone screen instead of letterboxing it", () => {
    // 1080x2400 phone with browser bars: 2160 device px of height.
    expect(fitViewport(1080, 2160)).toEqual({ scale: 6, h: 360 });
    // 20:9 in fullscreen: taller than the old 400 cap.
    expect(fitViewport(1080, 2520)).toEqual({ scale: 6, h: 420 });
  });

  it("tolerates rounding noise from fractional device pixel ratios", () => {
    expect(fitViewport(411.4286 * 2.625, 2100).scale).toBe(6);
  });

  it("is limited by height on wide screens", () => {
    expect(fitViewport(1920, 1080)).toEqual({ scale: 3, h: 360 });
  });

  it("never goes below the minimum size", () => {
    expect(fitViewport(100, 100)).toEqual({ scale: 1, h: MIN_H });
  });
});
