// SPDX-FileCopyrightText: 2026 Tim Teichmann
// SPDX-License-Identifier: AGPL-3.0-only
/**
 * Switches for finding costs on a real phone without a new build for each:
 * add them to the URL, e.g. `?perf&noaudio`. None of them changes the
 * picture. Off by default.
 *
 * - `nobitmap`: cached images stay canvases instead of becoming ImageBitmaps
 *   (see bake.ts), the way it was before.
 * - `noskip`: draw every frame, even when it looks like the last one.
 * - `nopartial`: repaint whole frames, not just the part that changed (see recorder.ts).
 * - `noaudio`: never start Web Audio at all (the menu's switches only mute it).
 * - `nosleep`: the frame loop never sleeps, it runs every refresh (see loop.ts).
 */
const params = typeof location === "undefined" ? new URLSearchParams() : new URLSearchParams(location.search);

export const experiments = {
  nobitmap: params.has("nobitmap"),
  noskip: params.has("noskip"),
  nopartial: params.has("nopartial"),
  noaudio: params.has("noaudio"),
  nosleep: params.has("nosleep"),
};

/** The switches that are on, for the perf readout. */
export function activeExperiments(): string[] {
  return Object.entries(experiments).filter(([, on]) => on).map(([k]) => k);
}
