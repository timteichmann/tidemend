// SPDX-FileCopyrightText: 2026 Tim Teichmann
// SPDX-License-Identifier: AGPL-3.0-only
/**
 * Colour-blind mode: where a trade's pieces differ only by colour, each colour
 * also gets a small symbol, so no puzzle needs colour vision to be read.
 *
 * Most trades never needed it: their pieces differ in shape, number or
 * brightness as well, and the floats of the nets and the apothecary's
 * liquids always carry their marks. The Wool Croft is the one that leans on
 * colour alone (its wools can be any colour of the palette), so it shows
 * these marks on its stitches and spools while the mode is on.
 *
 * The marks are 3x3 so they fit the smallest stitch; where there is room they
 * are drawn at double size, the same shape. They are handed out per picture,
 * the clearest ones to the colours with the most stitches.
 */
import type { Gfx } from "./gfx";
import type { PaletteKey } from "./palette";

/** 3x3 marks, the most distinct first. */
export const MARKS: readonly (readonly string[])[] = [
  [".x.", "xxx", ".x."], // plus
  ["xxx", "x.x", "xxx"], // ring
  ["x.x", ".x.", "x.x"], // cross
  ["...", "xxx", "..."], // bar
  [".x.", ".x.", ".x."], // post
  ["..x", ".x.", "x.."], // slash
  ["x..", ".x.", "..x"], // backslash
  ["...", ".x.", "..."], // dot
  ["x.x", "...", "x.x"], // corners
  [".x.", "x.x", ".x."], // diamond
  ["xxx", "xxx", "xxx"], // block
  ["xxx", ".x.", ".x."], // tee
  ["x..", "x..", "xxx"], // ell
  ["x.x", "x.x", "x.x"], // rails
  ["xxx", "...", "xxx"], // equals
  ["xx.", "xx.", "..."], // corner block
];

const STORAGE_KEY = "tidemend.colourblind";

let enabled = load();

export function colourBlindOn(): boolean {
  return enabled;
}

export function setColourBlind(on: boolean): void {
  enabled = on;
  if (typeof window === "undefined") return;
  try {
    window.localStorage.setItem(STORAGE_KEY, on ? "on" : "off");
  } catch {
    // Private mode or storage full: the setting just won't stick.
  }
}

/**
 * A mark for each colour, from how many pieces each has: the most common
 * colour gets the first mark. Ties keep their first-seen order. Past the
 * last mark they wrap round, which no puzzle reaches today.
 */
export function assignMarks(counts: ReadonlyMap<PaletteKey, number>): Map<PaletteKey, number> {
  const order = [...counts.entries()].sort((a, b) => b[1] - a[1]).map(([c]) => c);
  return new Map(order.map((c, k) => [c, k % MARKS.length]));
}

/** Draw mark `m` with its top-left at (x, y), each of its pixels `scale` pixels square. */
export function drawMark(g: Gfx, m: number, x: number, y: number, color: PaletteKey, scale = 1): void {
  const rows = MARKS[m % MARKS.length]!;
  for (let r = 0; r < 3; r++) {
    for (let c = 0; c < 3; c++) if (rows[r]![c] === "x") g.rect(x + c * scale, y + r * scale, scale, scale, color);
  }
}

function load(): boolean {
  if (typeof window === "undefined") return false;
  try {
    return window.localStorage.getItem(STORAGE_KEY) === "on";
  } catch {
    return false;
  }
}
