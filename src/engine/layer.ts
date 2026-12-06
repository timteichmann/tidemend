// SPDX-FileCopyrightText: 2026 Tim Teichmann
// SPDX-License-Identifier: AGPL-3.0-only
/**
 * A cached drawing. Static parts of a scene (sky, walls, empty boards) are
 * painted into an offscreen canvas once and then copied with a single
 * drawImage per frame, instead of hundreds of fillRects. That keeps phones
 * cool and leaves CPU time for the audio thread.
 *
 * The layer repaints whenever its key changes; the screen size is always
 * part of the key. Pixels come out exactly as if drawn directly (see
 * tools/layers.test.ts, which compares both ways for every scene).
 */
import { language } from "./i18n";
import { bake, caching, type Baked } from "./bake";
import { Gfx } from "./gfx";

export class Layer {
  /** Off draws straight to the screen every frame, Stamps and panels too (used by tests to compare). */
  static get enabled(): boolean {
    return caching.on;
  }
  static set enabled(on: boolean) {
    caching.on = on;
  }

  private canvas: Baked | null = null;
  private key = "";

  /** Draw the layer, repainting it with `paint` first if `key` (or the size) changed. */
  draw(g: Gfx, key: string, paint: (g: Gfx) => void): void {
    if (!Layer.enabled) {
      paint(g);
      return;
    }
    // The language too: a layer may have text painted in.
    const full = `${g.w}x${g.h}+${g.ox}:${language()}:${key}`;
    if (!this.canvas || full !== this.key) {
      // A fresh image rather than repainting the old one: the frame recorder compares images
      // by identity, so a changed layer must be a different image (see recorder.ts).
      this.canvas = bake(g.w, g.h, (ctx) => {
        ctx.imageSmoothingEnabled = false;
        const lg = new Gfx(ctx, g.w, g.h);
        // The layer covers the whole screen; inside Gfx.content it paints with the same shift.
        if (g.ox) {
          ctx.translate(g.ox, 0);
          lg.ox = g.ox;
        }
        paint(lg);
      });
      this.key = full;
    }
    g.ctx.drawImage(this.canvas, -g.ox, 0);
  }

  /** Forget the cached pixels (e.g. when something the key doesn't cover changed). */
  invalidate(): void {
    this.key = "";
  }
}

/**
 * Small cached drawings, such as one look of a game piece, each painted once
 * into an image of its own and then copied with one drawImage. Like Layer,
 * pixels come out exactly as if drawn directly, so only opaque pixels belong
 * in a stamp: see-through ones would blend twice. Off with Layer.enabled.
 */
export class Stamps {
  private images = new Map<string, Baked>();

  /** At most `max` looks are kept; past that the cache starts over. */
  constructor(private max = 256) {}

  /**
   * Draw the look `key`, w x h, with its top-left at (x, y). `paint` draws it
   * with its top-left at the given point: (0, 0) in the cache, or (x, y)
   * straight onto the screen.
   */
  draw(g: Gfx, key: string, x: number, y: number, w: number, h: number, paint: (g: Gfx, x: number, y: number) => void): void {
    if (!Layer.enabled) {
      paint(g, x, y);
      return;
    }
    let img = this.images.get(key);
    if (!img) {
      if (this.images.size >= this.max) this.images.clear();
      img = bake(w, h, (ctx) => {
        ctx.imageSmoothingEnabled = false;
        paint(new Gfx(ctx, w, h), 0, 0);
      });
      this.images.set(key, img);
    }
    g.ctx.drawImage(img, Math.round(x), Math.round(y));
  }
}
