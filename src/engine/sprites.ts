// SPDX-FileCopyrightText: 2026 Tim Teichmann
// SPDX-License-Identifier: AGPL-3.0-only
/**
 * Sprite registry. Sprites are written as text maps of palette keys
 * (see palette.ts), so the art lives in the source and is easy to edit and diff.
 * Space or "." mean transparent. Rows are right-padded with transparency to the widest row.
 */
import { DERELICT, PALETTE, SHADOW, TRANSPARENT, isPaletteKey, type PaletteKey } from "./palette";
import { finish } from "./finish";
import { bake, type Baked } from "./bake";

export interface SpriteDef {
  readonly name: string;
  readonly w: number;
  readonly h: number;
  /** Row-major palette keys, null = transparent. */
  readonly px: readonly (PaletteKey | null)[];
}

export type Variant = "normal" | "derelict" | "shadow" | "white";

const defs = new Map<string, SpriteDef>();
/** Every name in the order it was first registered, made yet or not (for allSprites). */
const order = new Set<string>();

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
  order.add(name);
  defs.set(name, def);
  cache.delete(name);
  return def;
}

/** A key grid for defineSpriteFromGrid, set pixel by pixel; what falls outside it is left out. */
export function paintGrid(w: number, h: number, paint: (set: (x: number, y: number, k: PaletteKey | null) => void) => void): (PaletteKey | null)[] {
  const px = new Array<PaletteKey | null>(w * h).fill(null);
  paint((x, y, k) => {
    if (x >= 0 && y >= 0 && x < w && y < h) px[y * w + x] = k;
  });
  return px;
}

/** Register a sprite built procedurally from a key grid. */
export function defineSpriteFromGrid(name: string, w: number, h: number, px: (PaletteKey | null)[]): SpriteDef {
  if (px.length !== w * h) throw new Error(`Sprite "${name}": grid size mismatch`);
  const def: SpriteDef = { name, w, h, px };
  order.add(name);
  defs.set(name, def);
  cache.delete(name);
  return def;
}

/** Sprites made on first use, by name: the maker may define several of them at once. */
const makers = new Map<string, () => void>();

/**
 * Register sprites to be made the first time any of them is asked for:
 * `make` defines them (with defineSpriteFromGrid, say), or only some of them.
 * Spares the start of the game working out art it may never show.
 */
export function defineSpritesLater(names: readonly string[], make: () => void): void {
  let done = false;
  const once = () => {
    if (done) return;
    done = true;
    for (const n of names) makers.delete(n);
    make();
  };
  for (const n of names) {
    order.add(n);
    makers.set(n, once);
    defs.delete(n);
    cache.delete(n);
  }
}

export function hasSprite(name: string): boolean {
  makers.get(name)?.();
  return defs.has(name);
}

export function getSprite(name: string): SpriteDef {
  makers.get(name)?.();
  const d = defs.get(name);
  if (!d) throw new Error(`Unknown sprite "${name}"`);
  return d;
}

export function allSprites(): SpriteDef[] {
  for (const make of [...makers.values()]) make();
  return [...order].flatMap((n) => defs.get(n) ?? []);
}

// ---- Rendering (browser only) ----

const cache = new Map<string, Map<Variant, Baked>>();

function variantColor(k: PaletteKey, v: Variant): string {
  switch (v) {
    case "normal":
      return PALETTE[k];
    case "derelict":
      return PALETTE[DERELICT[k]];
    case "shadow":
      return SHADOW;
    case "white":
      return PALETTE["6"];
  }
}

export function spriteImage(name: string, variant: Variant = "normal"): Baked {
  let byVariant = cache.get(name);
  if (!byVariant) {
    byVariant = new Map();
    cache.set(name, byVariant);
  }
  let img = byVariant.get(variant);
  if (img) return img;
  const def = getSprite(name);
  // A bare shape has one colour; everything else gets its light and shade (finish.ts).
  const shape = variant === "shadow" || variant === "white";
  const look = (k: PaletteKey) => variantColor(k, variant);
  const colors = shape ? def.px.map((k) => (k ? look(k) : null)) : finish(def, look);
  img = bake(def.w, def.h, (ctx) => {
    // Opaque pixels side by side in one colour are filled as one run.
    for (let y = 0; y < def.h; y++) {
      const row = y * def.w;
      for (let x = 0; x < def.w; ) {
        const c = colors[row + x];
        let n = 1;
        while (x + n < def.w && colors[row + x + n] === c) n++;
        if (c) {
          ctx.fillStyle = c;
          ctx.fillRect(x, y, n, 1);
        }
        x += n;
      }
    }
  });
  byVariant.set(variant, img);
  return img;
}
