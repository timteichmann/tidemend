// SPDX-FileCopyrightText: 2026 Tim Teichmann
// SPDX-License-Identifier: AGPL-3.0-only
import { describe, expect, it } from "vitest";
import { LOGICAL_W, MAX_H, MAX_W, MIN_H, boardZoom, contentX, fitViewport, isLandscape } from "./display";

describe("fitViewport", () => {
  it("fills a tall phone screen instead of letterboxing it", () => {
    // 1080x2400 phone with browser bars: 2160 device px of height.
    expect(fitViewport(1080, 2160)).toEqual({ scale: 6, w: 180, h: 360 });
    // 20:9 in fullscreen: taller than the old 400 cap.
    expect(fitViewport(1080, 2520)).toEqual({ scale: 6, w: 180, h: 420 });
  });

  it("widens instead of leaving bars at the sides, despite rounding noise", () => {
    // iPhone 390x844 @3: 6x leaves 90 device px, so the game is 195 wide.
    expect(fitViewport(1170, 2532)).toEqual({ scale: 6, w: 195, h: 422 });
    expect(fitViewport(411.4286 * 2.625, 2100).scale).toBe(6);
  });

  it("leaves phones alone under the normal cap of 3 CSS px", () => {
    expect(fitViewport(1170, 2532, 9)).toEqual({ scale: 6, w: 195, h: 422 });
    expect(fitViewport(1082, 2402, 3 * 2.625)).toEqual({ scale: 6, w: 180, h: 400 });
  });

  it("turns the design size on its side on wide screens", () => {
    // iPhone 844x390 @3, held sideways.
    expect(fitViewport(2532, 1170, 9)).toEqual({ scale: 6, w: 422, h: 195 });
    expect(isLandscape(422, 195)).toBe(true);
    expect(fitViewport(2532, 1170, 9).h).toBeGreaterThanOrEqual(LOGICAL_W);
  });

  it("caps the scale, so tablets and desktops get more room instead of a giant UI", () => {
    // iPad portrait 820x1180 @2: 3 CSS px.
    expect(fitViewport(1640, 2360, 6)).toEqual({ scale: 6, w: 273, h: 393 });
    // A 1080p desktop: 3, 2 or 4 CSS px per game pixel.
    expect(fitViewport(1920, 1080, 3)).toEqual({ scale: 3, w: 640, h: 360 });
    expect(fitViewport(1920, 1080, 2)).toEqual({ scale: 2, w: 960, h: 540 });
    expect(fitViewport(1920, 1080, 4)).toEqual({ scale: 4, w: 480, h: 270 });
    // Never above what fits.
    expect(fitViewport(1280, 720, 4)).toEqual({ scale: 4, w: 320, h: 180 });
  });

  it("scales up past the cap rather than grow beyond the safety limits", () => {
    const f = fitViewport(3840, 2160, 2);
    expect(f.scale).toBe(4);
    expect(f.w).toBeLessThanOrEqual(MAX_W);
    expect(f.h).toBeLessThanOrEqual(MAX_H);
  });

  it("never goes below the minimum size", () => {
    expect(fitViewport(100, 200)).toEqual({ scale: 1, w: LOGICAL_W, h: MIN_H });
    expect(fitViewport(200, 100)).toEqual({ scale: 1, w: MIN_H, h: LOGICAL_W });
  });

  it("centres the design area", () => {
    expect(contentX(180)).toBe(0);
    expect(contentX(195)).toBe(7);
    expect(contentX(240)).toBe(30);
  });
});

describe("boardZoom", () => {
  it("zooms by whole device pixels, at a resolution that keeps them whole", () => {
    // iPad on its side: 6 device px a logical px, room for 1.32 times: 7 device px a play-area px.
    expect(boardZoom(1.32, 6, 3)).toEqual({ zoom: 7 / 6, res: 6 });
    // A laptop at 3: room for 1.62 times, 4 device px.
    expect(boardZoom(1.62, 3, 3)).toEqual({ zoom: 4 / 3, res: 3 });
    // 10 of 6 needs only every other device pixel: half the canvas pixels of res 6.
    expect(boardZoom(1.71, 6, 3)).toEqual({ zoom: 10 / 6, res: 3 });
  });

  it("keeps whole-number zooms at the plain resolution", () => {
    expect(boardZoom(2.11, 3, 3)).toEqual({ zoom: 2, res: 1 });
    expect(boardZoom(2.9, 1, 3)).toEqual({ zoom: 2, res: 1 });
    expect(boardZoom(7 / 6, 6, 3)).toEqual({ zoom: 7 / 6, res: 6 });
  });

  it("never zooms out or past the cap", () => {
    expect(boardZoom(0.8, 6, 3)).toEqual({ zoom: 1, res: 1 });
    expect(boardZoom(5, 2, 3)).toEqual({ zoom: 3, res: 1 });
  });
});
