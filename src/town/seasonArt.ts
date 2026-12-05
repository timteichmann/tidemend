// SPDX-FileCopyrightText: 2026 Tim Teichmann
// SPDX-License-Identifier: AGPL-3.0-only
/** Snow on the buildings in winter: a cap over the top edge of any sprite, made from the sprite itself. */
import { hash2 } from "../engine/rng";
import { defineSpriteFromGrid, getSprite, hasSprite } from "../engine/sprites";
import type { PaletteKey } from "../engine/palette";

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
