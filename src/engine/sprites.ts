// SPDX-FileCopyrightText: 2026 Tim Teichmann
// SPDX-License-Identifier: AGPL-3.0-only
/**
 * Sprite registry. Sprites are written as text maps of palette keys
 * (see palette.ts), so the art lives in the source and is easy to edit and diff.
 * Space or "." mean transparent. Rows are right-padded with transparency to the widest row.
 */
import { DERELICT, PALETTE, TRANSPARENT, isPaletteKey, type PaletteKey } from "./palette";
import { bake } from "./experiments";

export interface SpriteDef {
  readonly name: string;
  readonly w: number;
  readonly h: number;
  /** Row-major palette keys, null = transparent. */
  readonly px: readonly (PaletteKey | null)[];
}

export type Variant = "normal" | "derelict" | "shadow" | "white";

const defs = new Map<string, SpriteDef>();

export function parseSprite(name: string, rows: readonly string[]): SpriteDef {
  const w = Math.max(...rows.map((r) => r.length));
  const px: (PaletteKey | null)[] = [];
  rows.forEach((row, y) => {
    for (let x = 0; x < w; x++) {
      const ch = row[x] ?? TRANSPARENT;
      if (ch === TRANSPARENT || ch === " ") px.push(null);
      else if (isPaletteKey(ch)) px.push(ch);
      else throw new Error(`Sprite "${name}": unknown palette key "${ch}" at ${x},${y}`);
    }
  });
  return { name, w, h: rows.length, px };
}

export function defineSprite(name: string, rows: readonly string[]): SpriteDef {
  const def = parseSprite(name, rows);
  defs.set(name, def);
  cache.delete(name);
  return def;
}

/** Register a sprite built procedurally from a key grid. */
export function defineSpriteFromGrid(name: string, w: number, h: number, px: (PaletteKey | null)[]): SpriteDef {
  if (px.length !== w * h) throw new Error(`Sprite "${name}": grid size mismatch`);
  const def: SpriteDef = { name, w, h, px };
  defs.set(name, def);
  cache.delete(name);
  return def;
}

export function hasSprite(name: string): boolean {
  return defs.has(name);
}

export function getSprite(name: string): SpriteDef {
  const d = defs.get(name);
  if (!d) throw new Error(`Unknown sprite "${name}"`);
  return d;
}

export function allSprites(): SpriteDef[] {
  return [...defs.values()];
}

// ---- Rendering (browser only) ----

const cache = new Map<string, Map<Variant, HTMLCanvasElement | ImageBitmap>>();

function variantColor(k: PaletteKey, v: Variant): string {
  switch (v) {
    case "normal":
      return PALETTE[k];
    case "derelict":
      return PALETTE[DERELICT[k]];
    case "shadow":
      return PALETTE["0"];
    case "white":
      return PALETTE["6"];
  }
}

export function spriteImage(name: string, variant: Variant = "normal"): HTMLCanvasElement | ImageBitmap {
  let byVariant = cache.get(name);
  if (!byVariant) {
    byVariant = new Map();
    cache.set(name, byVariant);
  }
  let img = byVariant.get(variant);
  if (img) return img;
  const def = getSprite(name);
  img = bake(def.w, def.h, (ctx) => {
    for (let y = 0; y < def.h; y++) {
      for (let x = 0; x < def.w; x++) {
        const k = def.px[y * def.w + x];
        if (!k) continue;
        ctx.fillStyle = variantColor(k, variant);
        ctx.fillRect(x, y, 1, 1);
      }
    }
  });
  byVariant.set(variant, img);
  return img;
}
