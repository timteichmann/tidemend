// SPDX-FileCopyrightText: 2026 Tim Teichmann
// SPDX-License-Identifier: AGPL-3.0-only
/** Where each building sits on the town map (180x320 base frame) and how it is drawn. */
import { registerBuildingArt, type BuildingArt } from "./buildingArt";

export interface Placement {
  id: string;
  x: number;
  y: number;
  art: BuildingArt;
}

export const TOWN_NAME = "Pellbury Cove";

export const PLACEMENTS: Placement[] = [
  { id: "lighthouse", x: 148, y: 42, art: { style: "tower", w: 20, h: 58 } },
  { id: "apothecary", x: 8, y: 60, art: { style: "house", w: 40, h: 38, roofH: 14, wall: "l", wallDark: "m", roof: "n", roofDark: "0", windows: 2 } },
  { id: "bakery", x: 64, y: 54, art: { style: "house", w: 44, h: 42, roofH: 15, wall: "f", wallDark: "e", roof: "i", roofDark: "j", windows: 2, chimney: true } },
  { id: "workshop", x: 60, y: 120, art: { style: "house", w: 48, h: 42, roofH: 14, wall: "c", wallDark: "b", roof: "3", roofDark: "2", windows: 2, chimney: true } },
  { id: "market", x: 8, y: 132, art: { style: "stall", w: 40, h: 30, awning: "i" } },
  { id: "orchard", x: 126, y: 124, art: { style: "gate", w: 46, h: 36 } },
  { id: "sailloft", x: 4, y: 178, art: { style: "house", w: 38, h: 36, roofH: 13, wall: "s", wallDark: "r", roof: "2", roofDark: "1", windows: 2 } },
  { id: "tavern", x: 44, y: 178, art: { style: "house", w: 38, h: 36, roofH: 13, wall: "d", wallDark: "c", roof: "j", roofDark: "a", windows: 2, chimney: true } },
  { id: "harbor", x: 94, y: 178, art: { style: "house", w: 40, h: 36, roofH: 13, wall: "5", wallDark: "4", roof: "9", roofDark: "0", windows: 2 } },
  { id: "boardwalk", x: 56, y: 232, art: { style: "pier", w: 72, h: 14 } },
];

let registered = false;

export function registerTownArt(): void {
  if (registered) return;
  registered = true;
  for (const p of PLACEMENTS) registerBuildingArt(p.id, p.art);
}
