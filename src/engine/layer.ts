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
import { Gfx } from "./gfx";

export class Layer {
  /** Off draws straight to the screen every frame (used by tests to compare). */
  static enabled = true;

  private canvas: HTMLCanvasElement | null = null;
  private key = "";

  /** Draw the layer, repainting it with `paint` first if `key` (or the size) changed. */
  draw(g: Gfx, key: string, paint: (g: Gfx) => void): void {
    if (!Layer.enabled) {
      paint(g);
      return;
    }
    const full = `${g.w}x${g.h}+${g.ox}:${key}`;
    if (!this.canvas || full !== this.key) {
      // A fresh canvas rather than repainting the old one: the frame recorder compares images
      // by identity, so a changed layer must be a different image (see recorder.ts).
      const c = document.createElement("canvas");
      c.width = g.w;
      c.height = g.h;
      const ctx = c.getContext("2d")!;
      ctx.imageSmoothingEnabled = false;
      const lg = new Gfx(ctx, g.w, g.h);
      // The layer covers the whole screen; inside Gfx.content it paints with the same shift.
      if (g.ox) {
        ctx.translate(g.ox, 0);
        lg.ox = g.ox;
      }
      paint(lg);
      this.canvas = c;
      this.key = full;
    }
    g.ctx.drawImage(this.canvas, -g.ox, 0);
  }

  /** Forget the cached pixels (e.g. when something the key doesn't cover changed). */
  invalidate(): void {
    this.key = "";
  }
}
