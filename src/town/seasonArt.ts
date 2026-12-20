// SPDX-FileCopyrightText: 2026 Tim Teichmann
// SPDX-License-Identifier: AGPL-3.0-only
/** Snow in winter: a cap over the top edge of any sprite, made from the sprite itself, or over a round crown. */
import { hash2 } from "../engine/rng";
import { defineSpriteFromGrid, getSprite, hasSprite } from "../engine/sprites";
import type { PaletteKey } from "../engine/palette";
import type { Gfx } from "../engine/gfx";

/**
 * The name of a sprite of snow lying on sprite `name`: white on the top
 * pixel of every column, a little deeper here and there, shaded where it
 * thins. Made the first time it is asked for.
 */
export function snowCap(name: string): string {
  const out = `${name}_snow`;
  if (hasSprite(out)) return out;
  const d = getSprite(name);
  const px: (PaletteKey | null)[] = new Array(d.w * d.h).fill(null);
  for (let x = 0; x < d.w; x++) {
    let y = 0;
    while (y < d.h && d.px[y * d.w + x] === null) y++;
    if (y >= d.h) continue;
    px[y * d.w + x] = "6";
    const deeper = hash2(x, d.w) % 3 !== 0;
    if (y + 1 < d.h && d.px[(y + 1) * d.w + x] !== null) px[(y + 1) * d.w + x] = deeper ? "6" : "7";
    if (deeper && y + 2 < d.h && d.px[(y + 2) * d.w + x] !== null && hash2(x, y) % 2) px[(y + 2) * d.w + x] = "7";
  }
  defineSpriteFromGrid(out, d.w, d.h, px);
  return out;
}

/**
 * Snow lying on an ellipse as Gfx.ellipse fills it: white on the top pixel
 * of every column, deeper here and there, shaded where it thins.
 */
export function snowOn(g: Gfx, cx: number, cy: number, rx: number, ry: number, seed: number): void {
  const r = Math.max(1, Math.round(ry));
  const capped = new Set<number>();
  for (let j = -r + 1; j < r; j++) {
    const half = Math.round(rx * Math.sqrt(1 - (j / r) ** 2));
    for (let x = Math.round(cx - half); x < Math.round(cx - half) + half * 2; x++) {
      if (capped.has(x)) continue;
      capped.add(x);
      const y = Math.round(cy + j);
      const h = hash2(seed, x - cx + 40);
      g.pixel(x, y, "6");
      // Not deeper at the very edges, where the crown falls away.
      if (h % 3 && j < r - 2 && x > cx - rx + 1 && x < cx + rx - 2) g.pixel(x, y + 1, h % 3 === 1 ? "6" : "7");
    }
  }
}
