// SPDX-FileCopyrightText: 2026 Tim Teichmann
// SPDX-License-Identifier: AGPL-3.0-only
/** Where each building sits on the town map (180x320 base frame) and how it is drawn. */
import { contentX } from "../engine/display";
import { registerBuildingArt, type BuildingArt } from "./buildingArt";
import { OFFICE, PIER_TOP, STEM_W, officeX, pierTop, stemX } from "./dressing";

/** Base-frame rows from here down belong to the middle row of buildings (just below the upper lane). */
const MIDDLE_ROW = 110;
/** And from here down to the bottom row, the beach and the bay (just below the lower lane). */
const BOTTOM_ROW = 175;

/** The town's height: the base frame's. A screen shorter than this scrolls it (see TownFrame.camY). */
export const TOWN_H = 320;

/** The frame for a w x h screen: the map as tall as the screen, or as the town where the screen is shorter. */
export function townFrame(w: number, h: number): TownFrame {
  return new TownFrame(w, Math.max(h, TOWN_H), h);
}

/** How far the camera may scroll: none when the whole map shows. */
export function maxCam(f: TownFrame): number {
  return Math.max(0, f.h - f.screenH);
}

/**
 * Fits the 180x320 base frame to the screen. The design area is centred
 * horizontally (`ox`). Extra height goes into the sky and the gaps between
 * the rows of buildings, so the town fills tall screens; only what is left
 * over widens the bay. Map base-frame rows with `y()`: everything moves with
 * the row it stands in, and the grass, cliff and lanes stretch to match.
 */
export class TownFrame {
  readonly ox: number;
  readonly sky: number;
  readonly upperGap: number;
  readonly lowerGap: number;
  /**
   * The camera: map rows scrolled off the screen's top. The map is never
   * shorter than the town (TOWN_H); on a shorter screen (`screenH`, a phone
   * on its side) it scrolls, and screen row y shows map row y + camY.
   */
  camY = 0;

  constructor(readonly w: number, readonly h: number, readonly screenH = h) {
    const extra = Math.max(0, h - 320);
    this.ox = contentX(w);
    this.sky = Math.min(40, Math.round(extra * 0.3));
    this.upperGap = Math.min(32, Math.round(extra * 0.25));
    this.lowerGap = Math.min(32, Math.round(extra * 0.25));
  }

  /** Screen row of base-frame row `y`. */
  y(y: number): number {
    return y + this.sky + (y >= MIDDLE_ROW ? this.upperGap : 0) + (y >= BOTTOM_ROW ? this.lowerGap : 0);
  }

  /**
   * Screen row of a walker at base-frame row `y`, which may be fractional:
   * the same as `y()` on whole rows, but each gap is spread over the row
   * before it, so an animal walking down a path crosses the gap instead of
   * jumping it.
   */
  ground(y: number): number {
    const spread = (row: number, gap: number) => gap * Math.max(0, Math.min(1, y - (row - 1)));
    return y + this.sky + spread(MIDDLE_ROW, this.upperGap) + spread(BOTTOM_ROW, this.lowerGap);
  }

  /** The base-frame row a walker stands on at screen row `sy` (the inverse of `ground()`). */
  unground(sy: number): number {
    let s = sy - this.sky;
    for (const [row, gap] of [[MIDDLE_ROW, this.upperGap], [BOTTOM_ROW, this.lowerGap]] as const) {
      if (s <= row - 1) return s;
      if (s < row + gap) return row - 1 + (s - (row - 1)) / (1 + gap);
      s -= gap;
    }
    return s;
  }

  /** Identifies the frame, for cached layers. */
  get key(): string {
    return `${this.w}x${this.h}`;
  }
}

export interface Placement {
  id: string;
  x: number;
  y: number;
  art: BuildingArt;
}

export const TOWN_NAME = "Pellbury Cove";

export const PLACEMENTS: Placement[] = [
  { id: "lighthouse", x: 157, y: 42, art: { style: "tower", w: 20, h: 58 } },
  { id: "apothecary", x: 1, y: 60, art: { style: "house", w: 40, h: 38, roofH: 14, wall: "l", wallDark: "m", roof: "n", roofDark: "0", windows: 2 } },
  { id: "garden", x: 120, y: 72, art: { style: "garden", w: 36, h: 24 } },
  { id: "bakery", x: 71, y: 54, art: { style: "house", w: 44, h: 42, roofH: 15, wall: "f", wallDark: "e", roof: "i", roofDark: "j", windows: 2, chimney: true } },
  { id: "workshop", x: 64, y: 120, art: { style: "house", w: 44, h: 42, roofH: 14, wall: "c", wallDark: "b", roof: "3", roofDark: "2", windows: 2, chimney: true } },
  { id: "croft", x: 0, y: 124, art: { style: "house", w: 40, h: 38, roofH: 14, wall: "7", wallDark: "8", roof: "e", roofDark: "d", windows: 2, chimney: true } },
  { id: "orchard", x: 124, y: 124, art: { style: "gate", w: 36, h: 36 } },
  { id: "cider", x: 161, y: 128, art: { style: "press", w: 18, h: 32 } },
  { id: "sailloft", x: 0, y: 178, art: { style: "house", w: 38, h: 36, roofH: 13, wall: "s", wallDark: "r", roof: "2", roofDark: "1", windows: 2 } },
  { id: "tavern", x: 43, y: 178, art: { style: "house", w: 38, h: 36, roofH: 13, wall: "d", wallDark: "c", roof: "j", roofDark: "a", windows: 2, chimney: true } },
  { id: "market", x: 139, y: 184, art: { style: "stall", w: 40, h: 30, awning: "i" } },
  // The net loft, in the house that was the harbor office.
  { id: "netloft", x: 95, y: 178, art: { style: "house", w: 38, h: 36, roofH: 13, wall: "5", wallDark: "4", roof: "9", roofDark: "0", windows: 2 } },
  { id: "smithy", x: 46, y: 60, art: { style: "forge", w: 20, h: 38 } },
  { id: "belltower", x: 45, y: 108, art: { style: "belfry", w: 14, h: 54 } },
  // The harbor: the pier with its office, and a stem out to sea with the moorings on its left and the cargo dock on its right.
  // Listed before those two, so a tap on either finds them first.
  { id: "harbor", x: 56, y: 214, art: { style: "pier", w: 72, h: 76, top: 18, stem: true, office: true } },
  { id: "clams", x: 6, y: 288, art: { style: "flats", w: 48, h: 26 } },
  { id: "tidemill", x: 144, y: 262, art: { style: "mill", w: 34, h: 34 } },
  { id: "moorings", x: 56, y: 252, art: { style: "moorings", w: 32, h: 28 } },
  { id: "cargo", x: 96, y: 252, art: { style: "cargo", w: 32, h: 26 } },
];

export interface Rect {
  x: number;
  y: number;
  w: number;
  h: number;
}

/**
 * The ground a building covers, in base-frame rows: its box, except for a
 * pier with a stem: its deck (rails and lamps above, posts below), the stem
 * out to sea and the office, leaving the water either side of the stem free
 * for the buildings beside it, and the sand either side of the office.
 */
export function footprint(p: Placement): Rect[] {
  const a = p.art;
  if (a.style !== "pier" || !a.stem) return [{ x: p.x, y: p.y, w: a.w, h: a.h }];
  const top = pierTop(a);
  const parts = [
    // The deck, with the rails and lamps of later stages above it and the posts below.
    { x: p.x, y: p.y + top - PIER_TOP, w: a.w, h: PIER_TOP + 14 },
    { x: p.x + stemX(a), y: p.y + top, w: STEM_W, h: a.h - top },
  ];
  const roof = OFFICE.wallH + OFFICE.roofH;
  if (a.office) parts.push({ x: p.x + officeX(a), y: p.y + top - roof, w: OFFICE.w, h: roof });
  return parts;
}

let registered = false;

export function registerTownArt(): void {
  if (registered) return;
  registered = true;
  for (const p of PLACEMENTS) registerBuildingArt(p.id, p.art);
}
