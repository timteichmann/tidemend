// SPDX-FileCopyrightText: 2026 Tim Teichmann
// SPDX-License-Identifier: AGPL-3.0-only
/**
 * Town buildings and their restoration recipes.
 *
 * Soft interdependence: every building has at least two recipes, and the
 * recipes lean on different trades, so a player who skips a mini-game is never
 * blocked. In addition, every trade yields a trickle of other trades'
 * resources (see trades/*). Tests enforce both rules.
 */
import type { Bundle } from "./resources";

export interface BuildingDef {
  id: string;
  name: string;
  /** Shown while derelict. */
  blurb: string;
  /** Shown once restored. */
  restoredText: string;
  recipes: Bundle[];
  /** Trade unlocked by restoring this building. */
  unlocksTrade?: string;
  startsRestored?: boolean;
}

export const BUILDINGS: BuildingDef[] = [
  {
    id: "workshop",
    name: "Workshop",
    blurb: "A dusty bench and a box of mismatched tools.",
    restoredText: "Sawdust and whistling. Bring it odds and ends to merge.",
    recipes: [],
    unlocksTrade: "workshop",
    startsRestored: true,
  },
  {
    id: "boardwalk",
    name: "Boardwalk",
    blurb: "Half the planks have washed away. Boats steer clear.",
    restoredText: "Boats tie up again, and the evening stroll is back.",
    recipes: [{ timber: 8, iron: 3 }, { timber: 4, goods: 4 }],
  },
  {
    id: "orchard",
    name: "Orchard Gate",
    blurb: "Brambles have swallowed the gate to the old orchard.",
    restoredText: "The trees are heavy with fruit again.",
    recipes: [{ timber: 6, iron: 4 }, { cloth: 4, herbs: 3 }],
    unlocksTrade: "orchard",
  },
  {
    id: "apothecary",
    name: "Apothecary",
    blurb: "Shelves of cloudy bottles, all of them unlabelled.",
    restoredText: "Bubbling pots and a calming smell of mint.",
    recipes: [{ timber: 5, cloth: 4, herbs: 3 }, { timber: 6, iron: 4, cloth: 5 }],
    unlocksTrade: "apothecary",
  },
  {
    id: "market",
    name: "Market Stall",
    blurb: "A torn awning flaps over an empty counter.",
    restoredText: "Crates of trinkets and the hum of haggling.",
    recipes: [{ timber: 6, cloth: 6 }, { timber: 4, fruit: 4, tincture: 2 }],
    unlocksTrade: "market",
  },
  {
    id: "bakery",
    name: "Bakery",
    blurb: "The oven is cold. Someone left a note: back soon.",
    restoredText: "Warm bread at dawn. The whole cove wakes up early.",
    recipes: [{ timber: 6, herbs: 4, fruit: 4 }, { timber: 10, iron: 5, cloth: 4 }, { timber: 5, tincture: 3, goods: 4 }],
  },
  {
    id: "lighthouse",
    name: "Lighthouse",
    blurb: "Its lamp has been dark for years.",
    restoredText: "The lamp turns again, a warm sweep across the bay.",
    recipes: [{ iron: 10, timber: 8, tincture: 4 }, { iron: 14, timber: 10, cloth: 8 }, { iron: 8, goods: 8, fruit: 4 }],
  },
];

export function getBuilding(id: string): BuildingDef {
  const b = BUILDINGS.find((b) => b.id === id);
  if (!b) throw new Error(`Unknown building "${id}"`);
  return b;
}
