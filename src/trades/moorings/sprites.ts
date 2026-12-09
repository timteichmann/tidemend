// SPDX-FileCopyrightText: 2026 Tim Teichmann
// SPDX-License-Identifier: AGPL-3.0-only
/**
 * Moorings art. The water, the pontoon round the field and the marks are
 * drawn in code (see scene.ts); the buoys, the boats seen from above and
 * the sign are sprites. Boats come in every square size, pointing each of
 * the four ways (towards their buoy), with one of a few fruit cargoes.
 * Style (see docs/art-style.md): ink ("0") outline, light from the top
 * left, three tones per material.
 */
import type { PaletteKey } from "../../engine/palette";
import { defineSprite, defineSpriteFromGrid, defineSpritesLater } from "../../engine/sprites";

/** Square sizes the field can be drawn at; every piece comes in each. Biggest that fits wins. */
export const CELLS = [28, 24, 20, 16] as const;
export type CellSize = (typeof CELLS)[number];

/** The ways a boat can point: up, right, down, left (towards its buoy). */
export const DIRS = 4;

/** Fruit cargoes: apples, pears, plums, oranges. Each fruit's base and its shine. */
export const CARGO: readonly (readonly [PaletteKey, PaletteKey])[] = [["i", "k"], ["p", "q"], ["l", "k"], ["h", "g"]];

type K = PaletteKey | null;

// ---- Sign icon: a rowing boat with its fruit, moored to a post (not a buoy: that is the net mender's float) ----
defineSprite("mo_sign", [
  "................",
  "................",
  "................",
  "................",
  "0d0.............",
  "0c0...00.00..0..",
  "0c0..0ki0gh00d0.",
  "0c0d.0ij0hh00d0.",
  "0c0.d000000000d0",
  "0c0.0dddddddddd0",
  "0c0..0cccccccc0.",
  "0c0...0bbbbbb0..",
  "545..4400000044.",
  "3333333333333333",
  "3333333333333333",
  ".33333333333333.",
]);

/** Buoy radius at square size S. */
export function buoyRadius(S: number): number {
  return Math.max(3, Math.round(S * 0.27));
}

/**
 * A mooring buoy seen from above, (2r+1) px across: a red float lit on its
 * top left, a white band round it, and the iron eye the boats tie up to.
 */
function buoy(r: number): K[] {
  const d = 2 * r + 1;
  const px = new Array<K>(d * d).fill(null);
  for (let y = 0; y < d; y++) {
    for (let x = 0; x < d; x++) {
      const dx = x - r;
      const dy = y - r;
      const q = Math.hypot(dx, dy);
      if (q > r + 0.35) continue;
      let k: PaletteKey;
      if (q > r - 0.65) k = "0";
      else if (q < 1.2) k = x <= r && y <= r ? "u" : "t";
      else if (q < 1.9) k = "0";
      // The white band only where the buoy is big enough to keep its red; small ones show a glint.
      else if (r >= 5 ? Math.abs(q - r * 0.62) < 0.75 : dx === -1 && dy === -2) k = dx + dy < 0 ? "6" : "s";
      else k = dx + dy < -r * 0.7 ? "k" : dx + dy > r * 0.6 ? "j" : "i";
      px[y * d + x] = k;
    }
  }
  return px;
}

for (const S of CELLS) {
  const r = buoyRadius(S);
  defineSpritesLater([`mo_buoy_${S}`], () => defineSpriteFromGrid(`mo_buoy_${S}`, 2 * r + 1, 2 * r + 1, buoy(r)));
}

/** Boat sprite name at size S, pointing `dir`, with cargo `cargo`. */
export function boatName(S: number, dir: number, cargo: number): string {
  return `mo_boat_${S}_${dir}_${cargo}`;
}

/** What a pixel of a boat is, before it is lit: outline, gunwale, floorboards, thwart, or fruit (0 base, 1 shine). */
const enum Part { None, Ink, Rim, Floor, Thwart, Fruit }

/**
 * A rowing boat seen from above, pointing up, S px square: a pointed bow,
 * a broad square stern, a gunwale round a floor of boards, two thwarts,
 * and a heap of fruit between them.
 */
function boatParts(S: number): { parts: Part[]; fruit: number[] } {
  const parts = new Array<Part>(S * S).fill(Part.None);
  /** Which fruit each fruit pixel belongs to (1 up), so each one is lit on its own. */
  const fruit = new Array<number>(S * S).fill(0);
  const len = S - 2;
  const beam = Math.max(7, Math.round(S * 0.5)) | 1;
  const top = 1;
  const cx = (S - 1) / 2;
  const half = (y: number): number => {
    const t = (y - top) / (len - 1);
    if (t < 0.45) return (beam / 2) * Math.sqrt(Math.max(0, t / 0.45)) ** 0.9;
    if (t > 0.88) return (beam / 2) * 0.86;
    return beam / 2;
  };
  const inside = (x: number, y: number) => y >= top && y < top + len && Math.abs(x - cx) <= half(y) - 0.2;
  for (let y = 0; y < S; y++) for (let x = 0; x < S; x++) if (inside(x, y)) parts[y * S + x] = Part.Floor;
  const at = (x: number, y: number) => (x >= 0 && y >= 0 && x < S && y < S ? parts[y * S + x]! : Part.None);
  // The outline round the hull, then the gunwale just inside it.
  const hull = parts.map((p) => p !== Part.None);
  const isHull = (x: number, y: number) => x >= 0 && y >= 0 && x < S && y < S && hull[y * S + x]!;
  for (let y = 0; y < S; y++) {
    for (let x = 0; x < S; x++) {
      if (!isHull(x, y)) continue;
      const edge = !isHull(x - 1, y) || !isHull(x + 1, y) || !isHull(x, y - 1) || !isHull(x, y + 1);
      if (edge) parts[y * S + x] = Part.Ink;
    }
  }
  for (let y = 0; y < S; y++) {
    for (let x = 0; x < S; x++) {
      if (at(x, y) !== Part.Floor) continue;
      if ([at(x - 1, y), at(x + 1, y), at(x, y - 1), at(x, y + 1)].includes(Part.Ink)) parts[y * S + x] = Part.Rim;
    }
  }
  // Two thwarts across, and the stern seat.
  for (const t of [0.42, 0.7, 0.9]) {
    const y = Math.round(top + t * (len - 1));
    for (let x = 0; x < S; x++) if (at(x, y) === Part.Floor) parts[y * S + x] = Part.Thwart;
  }
  // Fruit heaped between the thwarts: 2x2 fruits in a loose cluster.
  const y0 = Math.round(top + 0.48 * (len - 1));
  const y1 = Math.round(top + 0.66 * (len - 1));
  let n = 0;
  for (let y = y0; y < y1; y += 2) {
    for (let x = Math.ceil(cx - half(y)) + 1; x + 1 < cx + half(y) - 1; x += 2) {
      if (![at(x, y), at(x + 1, y), at(x, y + 1), at(x + 1, y + 1)].every((p) => p === Part.Floor)) continue;
      n++;
      for (const [fx, fy] of [[x, y], [x + 1, y], [x, y + 1], [x + 1, y + 1]] as const) {
        parts[fy * S + fx] = Part.Fruit;
        fruit[fy * S + fx] = n;
      }
    }
  }
  return { parts, fruit };
}

/** A square grid turned a quarter clockwise `dir` times. */
function rotate<T>(cells: T[], S: number, dir: number): T[] {
  let out = cells;
  for (let k = 0; k < dir; k++) {
    const next = new Array<T>(S * S);
    for (let y = 0; y < S; y++) for (let x = 0; x < S; x++) next[x * S + (S - 1 - y)] = out[y * S + x]!;
    out = next;
  }
  return out;
}

/** A boat's pixels, lit in screen space so every way it points has its light from the top left. */
function boat(S: number, dir: number, cargo: number): K[] {
  const up = boatParts(S);
  const parts = rotate(up.parts, S, dir);
  const ids = rotate(up.fruit, S, dir);
  const at = (x: number, y: number) => (x >= 0 && y >= 0 && x < S && y < S ? parts[y * S + x]! : Part.None);
  const id = (x: number, y: number) => (x >= 0 && y >= 0 && x < S && y < S ? ids[y * S + x]! : 0);
  const [fruit, shine] = CARGO[cargo]!;
  const inner = (p: Part) => p === Part.Floor || p === Part.Thwart || p === Part.Fruit;
  const px = new Array<K>(S * S).fill(null);
  for (let y = 0; y < S; y++) {
    for (let x = 0; x < S; x++) {
      const p = at(x, y);
      let k: K = null;
      if (p === Part.Ink) k = "0";
      else if (p === Part.Rim) {
        // Lit where the hull's outside faces up or left; in shade facing down or right.
        const lit = inner(at(x + 1, y)) || inner(at(x, y + 1));
        const dark = inner(at(x - 1, y)) || inner(at(x, y - 1));
        k = lit && !dark ? "e" : dark && !lit ? "c" : "d";
      } else if (p === Part.Floor) k = (x + y) % 3 === 0 ? "a" : "b";
      else if (p === Part.Thwart) k = at(x, y - 1) === Part.Thwart || at(x - 1, y) === Part.Thwart ? "c" : "d";
      else if (p === Part.Fruit) k = id(x - 1, y) !== id(x, y) && id(x, y - 1) !== id(x, y) ? shine : fruit;
      px[y * S + x] = k;
    }
  }
  return px;
}

for (const S of CELLS) {
  for (let dir = 0; dir < DIRS; dir++) {
    for (let cargo = 0; cargo < CARGO.length; cargo++) {
      const name = boatName(S, dir, cargo);
      defineSpritesLater([name], () => defineSpriteFromGrid(name, S, S, boat(S, dir, cargo)));
    }
  }
}
