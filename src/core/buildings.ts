// SPDX-FileCopyrightText: 2026 Tim Teichmann
// SPDX-License-Identifier: AGPL-3.0-only
/**
 * Town buildings and their restoration recipes.
 *
 * Soft interdependence: every building has at least two recipes, and for
 * every trade there is a recipe that needs none of its resources, so a player
 * who skips any one mini-game is never blocked. In addition, every trade yields a trickle of other trades'
 * resources (see trades/*). Tests enforce both rules.
 */
import { msg } from "../engine/i18n";
import type { Bundle } from "./resources";

export interface BuildingDef {
  id: string;
  name: string;
  /** Shown while derelict. */
  blurb: string;
  /** Shown once restored. */
  restoredText: string;
  recipes: Bundle[];
  /** What upgrades are scaled from (see stages.ts), when not the mending recipes: for buildings that start restored. */
  upgrades?: Bundle[];
  /** Trade unlocked by restoring this building. */
  unlocksTrade?: string;
  startsRestored?: boolean;
}

export const BUILDINGS: BuildingDef[] = [
  {
    id: "workshop",
    name: msg("Workshop"),
    blurb: msg("A dusty bench and a box of mismatched tools."),
    restoredText: msg("Sawdust and whistling. Bring it odds and ends to merge."),
    recipes: [],
    upgrades: [{ timber: 4, iron: 3, cloth: 3 }, { fruit: 3, goods: 3, fish: 3 }],
    unlocksTrade: "workshop",
    startsRestored: true,
  },
  {
    id: "boardwalk",
    name: msg("Net Loft"),
    blurb: msg("The loft roof leaks, and the nets lie in a sodden heap."),
    restoredText: msg("Nets hang drying in the sun, and the boats go out with whole ones."),
    recipes: [{ timber: 8, iron: 3 }, { goods: 6, fruit: 3 }],
    unlocksTrade: "nets",
  },
  {
    id: "orchard",
    name: msg("Orchard Gate"),
    blurb: msg("Brambles have swallowed the gate to the old orchard."),
    restoredText: msg("The trees are heavy with fruit again."),
    recipes: [{ timber: 6, iron: 4 }, { goods: 5, tincture: 3 }],
    unlocksTrade: "orchard",
  },
  {
    id: "apothecary",
    name: msg("Apothecary"),
    blurb: msg("Shelves of cloudy bottles, all of them unlabelled."),
    restoredText: msg("Bubbling pots and a calming smell of mint."),
    recipes: [{ timber: 5, cloth: 4, herbs: 3 }, { timber: 6, iron: 4, cloth: 5 }, { fruit: 5, goods: 5 }],
    unlocksTrade: "apothecary",
  },
  {
    id: "market",
    name: msg("Market Stall"),
    blurb: msg("A torn awning flaps over an empty counter."),
    restoredText: msg("Crates of trinkets and the hum of haggling."),
    recipes: [{ timber: 6, cloth: 6 }, { fruit: 5, tincture: 3, herbs: 2 }],
    unlocksTrade: "market",
  },
  {
    id: "bakery",
    name: msg("Bakery"),
    blurb: msg("The oven is cold. Someone left a note: back soon."),
    restoredText: msg("Warm bread at dawn. The whole cove wakes up early."),
    recipes: [{ timber: 6, herbs: 4, fruit: 4 }, { timber: 10, iron: 5, cloth: 4 }, { tincture: 4, goods: 5, fruit: 3 }],
    unlocksTrade: "bakery",
  },
  {
    id: "sailloft",
    name: msg("Sail Loft"),
    blurb: msg("Torn sails hang from the rafters like tired ghosts."),
    restoredText: msg("Needles fly, and fresh canvas billows on the line."),
    recipes: [{ timber: 6, iron: 3 }, { fruit: 4, goods: 4 }],
    unlocksTrade: "sailloft",
  },
  {
    id: "croft",
    name: msg("Wool Croft"),
    blurb: msg("Moths in the wool chest, and the knitting needles gone rusty."),
    restoredText: msg("A fire, a rocking chair, and old knits unravelled for the loom."),
    recipes: [{ timber: 7, goods: 4 }, { fish: 4, fruit: 4, herbs: 2 }],
    unlocksTrade: "croft",
  },
  {
    id: "garden",
    name: msg("Kitchen Garden"),
    blurb: msg("Nettles in the beds, and a rusty watering can on its side."),
    restoredText: msg("Neat beds of herbs, one of each in every row."),
    recipes: [{ timber: 6, cloth: 3 }, { fruit: 4, fish: 3, goods: 2 }],
    unlocksTrade: "garden",
  },
  {
    id: "harbor",
    name: msg("Harbor Office"),
    blurb: msg("Half the pier has washed away, and the office ledger is soaked through."),
    restoredText: msg("A bell for every tide, and boats tie up along the pier again."),
    recipes: [{ timber: 8, cloth: 5 }, { fish: 4, goods: 5, herbs: 2 }],
    unlocksTrade: "harbor",
  },
  {
    id: "tavern",
    name: msg("Tavern"),
    blurb: msg("Chairs stacked on tables, and a hand of cards left mid-game."),
    restoredText: msg("Lanterns, a fiddle and a friendly game of cards."),
    recipes: [{ timber: 9, iron: 4, cloth: 4 }, { fish: 5, fruit: 4, tincture: 3 }],
    unlocksTrade: "tavern",
  },
  {
    id: "lighthouse",
    name: msg("Lighthouse"),
    blurb: msg("Its lamp has been dark for years."),
    restoredText: msg("The lamp turns again, a warm sweep across the bay."),
    recipes: [{ iron: 10, timber: 8, tincture: 4 }, { iron: 14, timber: 10, cloth: 8 }, { goods: 8, fish: 6, tincture: 4 }],
    unlocksTrade: "lighthouse",
  },
  {
    id: "smithy",
    name: msg("Smithy"),
    blurb: msg("A cold forge, and a heap of broken chain by the anvil."),
    restoredText: msg("The bellows roar and the hammer rings. Chains and hinges for the whole cove."),
    recipes: [{ timber: 8, goods: 4 }, { fish: 4, fruit: 4, herbs: 3 }],
    unlocksTrade: "smithy",
  },
  {
    id: "belltower",
    name: msg("Bell Tower"),
    blurb: msg("The bells hang silent. Nobody remembers how the old peal went."),
    restoredText: msg("Bells over the cove again, for weddings, harvests and the fleet coming home."),
    recipes: [{ timber: 8, iron: 5, cloth: 3 }, { fish: 5, fruit: 4, tincture: 3 }],
    unlocksTrade: "belltower",
  },
  {
    id: "clams",
    name: msg("Clam Flats"),
    blurb: msg("A sandbar out in the bay, and a digger's hut with its door hanging off."),
    restoredText: msg("At low tide the flats shine, and there are clams for anyone who reads the sand."),
    recipes: [{ timber: 7, cloth: 3 }, { fruit: 4, goods: 4, herbs: 2 }],
    unlocksTrade: "clams",
  },
  {
    id: "cider",
    name: msg("Cider Press"),
    blurb: msg("A shed by the orchard, its thatch full of holes and the old press seized up."),
    restoredText: msg("The press creaks round again, and the whole lane smells of apples."),
    recipes: [{ timber: 7, iron: 4 }, { fish: 4, goods: 4, herbs: 2 }],
    unlocksTrade: "cider",
  },
  {
    id: "tidemill",
    name: msg("Tide Mill"),
    blurb: msg("A mill on stilts out in the bay, its pond silted up and its wheels stuck fast."),
    restoredText: msg("The ebb runs through the sluice again, and the saws sing across the water."),
    recipes: [{ iron: 6, cloth: 4 }, { fish: 4, goods: 4, fruit: 2 }],
    unlocksTrade: "tidemill",
  },
  {
    id: "moorings",
    name: msg("Moorings"),
    blurb: msg("A pontoon off the pier, its buoys sunk and its booth boarded up."),
    restoredText: msg("Fruit boats from all along the coast tie up here again."),
    recipes: [{ timber: 7, cloth: 4 }, { fish: 4, goods: 4, herbs: 2 }],
    unlocksTrade: "moorings",
  },
  {
    id: "cargo",
    name: msg("Cargo Dock"),
    blurb: msg("A loading berth gone to ruin, its crane fallen into the sea."),
    restoredText: msg("A crane that swings again and a ship to fill. Timber comes back with every tide."),
    recipes: [{ iron: 6, goods: 4 }, { fish: 4, fruit: 4, herbs: 2 }],
    unlocksTrade: "cargo",
  },
];

export function getBuilding(id: string): BuildingDef {
  const b = BUILDINGS.find((b) => b.id === id);
  if (!b) throw new Error(`Unknown building "${id}"`);
  return b;
}
