// SPDX-FileCopyrightText: 2026 Tim Teichmann
// SPDX-License-Identifier: AGPL-3.0-only
/** For tests that run scenes without looking at them: a canvas that swallows every draw. */

export function stubCtx(): CanvasRenderingContext2D {
  const noop = () => {};
  const blank = (_x: number, _y: number, w: number, h: number) => ({ width: w, height: h, data: new Uint8ClampedArray(w * h * 4) });
  return new Proxy({}, {
    get: (_t, k) => (k === "globalAlpha" || k === "fillStyle" ? 1 : k === "getImageData" ? blank : k === "measureText" ? () => ({ width: 0 }) : noop),
    set: () => true,
  }) as never;
}

/** Fake the few browser globals the game touches. */
export function stubBrowser(): void {
  (globalThis as Record<string, unknown>).__APP_VERSION__ = "test";
  (globalThis as Record<string, unknown>).document = {
    createElement: () => ({ width: 0, height: 0, getContext: () => stubCtx() }),
  };
}
