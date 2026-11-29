// SPDX-FileCopyrightText: 2026 Tim Teichmann
// SPDX-License-Identifier: AGPL-3.0-only
/**
 * Switches for trying rendering changes on a real phone without a new build
 * for each: add them to the URL, e.g. `?perf&bitmap&native`. All of them
 * keep the picture pixel-identical (except `blur`); they only change how it gets to the
 * screen. Off by default.
 *
 * - `bitmap`: sprites, the font and cached layers become ImageBitmaps
 *   (fixed images) instead of canvases once painted.
 * - `native`: the canvas has one pixel per device pixel and the game is
 *   scaled up while drawing, so the browser shows it without scaling.
 * - `noskip`: draw every frame, even when it looks like the last one.
 * - `alpha`: a canvas with an alpha channel (the default kind).
 * - `noaudio`: never start Web Audio at all (the menu's switches only mute it).
 * - `blur`: let the browser scale the canvas smoothly instead of pixelated.
 *   The one switch that changes the look (blurry), only to find costs.
 */
const params = typeof location === "undefined" ? new URLSearchParams() : new URLSearchParams(location.search);

export const experiments = {
  bitmap: params.has("bitmap") && typeof OffscreenCanvas !== "undefined",
  native: params.has("native"),
  noskip: params.has("noskip"),
  alpha: params.has("alpha"),
  noaudio: params.has("noaudio"),
  blur: params.has("blur"),
};

/** The switches that are on, for the perf readout. */
export function activeExperiments(): string[] {
  return Object.entries(experiments).filter(([, on]) => on).map(([k]) => k);
}

/**
 * Paint a w x h image once with `paint` and return it for drawImage. A
 * canvas normally, or an ImageBitmap with the `bitmap` switch.
 */
export function bake(w: number, h: number, paint: (ctx: CanvasRenderingContext2D) => void): HTMLCanvasElement | ImageBitmap {
  if (experiments.bitmap) {
    const oc = new OffscreenCanvas(w, h);
    paint(oc.getContext("2d") as unknown as CanvasRenderingContext2D);
    return oc.transferToImageBitmap();
  }
  const c = document.createElement("canvas");
  c.width = w;
  c.height = h;
  paint(c.getContext("2d")!);
  return c;
}
