// SPDX-FileCopyrightText: 2026 Tim Teichmann
// SPDX-License-Identifier: AGPL-3.0-only
/**
 * Switches for trying rendering changes on a real phone without a new build
 * for each: add them to the URL, e.g. `?perf&native&noskip`. All of them
 * keep the picture pixel-identical (except `blur`); they only change how it gets to the
 * screen. Off by default.
 *
 * - `nobitmap`: cached images stay canvases instead of becoming ImageBitmaps
 *   (see bake.ts), the way it was before.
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
  nobitmap: params.has("nobitmap"),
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
