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
import { bake, type Baked } from "./bake";
import { Gfx } from "./gfx";

export class Layer {
  /** Off draws straight to the screen every frame (used by tests to compare). */
  static enabled = true;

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
