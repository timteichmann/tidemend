// SPDX-FileCopyrightText: 2026 Tim Teichmann
// SPDX-License-Identifier: AGPL-3.0-only
/**
 * Images painted once and then copied many times a frame: sprites, the font,
 * cached layers and the trades' own caches. They are painted on an
 * OffscreenCanvas and handed out as ImageBitmaps (fixed images). Firefox for
 * Android is slow to copy one canvas onto another and dropped to about 15
 * fps on a Pixel 8 Pro; with bitmaps it runs at 60. Pixels are the same.
 *
 * Browsers without OffscreenCanvas (and tests) get a plain canvas, as does
 * the `nobitmap` switch (see experiments.ts), to compare on a phone.
 */
import { experiments } from "./experiments";

export type Baked = HTMLCanvasElement | ImageBitmap;

/**
 * Whether drawings are cached (Layer, Stamps, Gfx.panel) or drawn directly
 * every time. Only tests turn it off, to compare the two (Layer.enabled).
 */
export const caching = { on: true };

/** Paint a w x h image once with `paint` and return it for drawImage. Never repaint it afterwards. */
export function bake(w: number, h: number, paint: (ctx: CanvasRenderingContext2D) => void): Baked {
  if (typeof OffscreenCanvas !== "undefined" && !experiments.nobitmap) {
    const oc = new OffscreenCanvas(w, h);
    paint(pixelated(oc.getContext("2d") as unknown as CanvasRenderingContext2D));
    return oc.transferToImageBitmap();
  }
  const c = document.createElement("canvas");
  c.width = w;
  c.height = h;
  paint(pixelated(c.getContext("2d")!));
  return c;
}

/**
 * A fresh context smooths whatever it draws scaled, as the screen's doesn't
 * (display.ts): text printed at twice its size into the text cache came
 * out blurred.
 */
function pixelated(ctx: CanvasRenderingContext2D): CanvasRenderingContext2D {
  ctx.imageSmoothingEnabled = false;
  return ctx;
}
