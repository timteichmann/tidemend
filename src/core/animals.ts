// SPDX-FileCopyrightText: 2026 Tim Teichmann
// SPDX-License-Identifier: AGPL-3.0-only
/**
 * The town's animals, from the dog to the fireflies, each bought once from
 * the traders at the notice board (see town/animalsTab.ts). Until then it
 * stays away: no dog on the lanes, no hare in the grass when it is tapped.
 *
 * An animal that has come still keeps its own ways: the owl only comes out
 * at night, the fireflies on summer nights, the hens in the Wool Croft's yard.
 * Those that live at a building can only be bought once it is mended.
 */
import { msg } from "../engine/i18n";
import { spend } from "./economy";
import type { Bundle, Wallet } from "./resources";

export interface AnimalDef {
  id: string;
  name: string;
  /** When and where it shows, for the board. */
  about: string;
  cost: Bundle;
  /** The building it lives at: it can only come once that is mended. */
  home?: string;
}

export const ANIMALS: readonly AnimalDef[] = [
  { id: "dog", name: msg("The dog"), about: msg("Trots from door to door all day, and sleeps by the Workshop."), cost: { timber: 40, goods: 60 } },
  { id: "ginger", name: msg("Ginger cat"), about: msg("Naps in the sun and plays chase with the grey cat."), cost: { cloth: 30, fish: 50 } },
  { id: "grey", name: msg("Grey cat"), about: msg("Fishes off the pier and plays chase with the ginger cat."), cost: { cloth: 30, fish: 50 } },
  { id: "hens", name: msg("Hens"), about: msg("Peck about the Wool Croft's yard, and go in to roost at night."), cost: { timber: 60, fruit: 60 }, home: "croft" },
  { id: "sheep", name: msg("Sheep"), about: msg("Graze on the grass round the Wool Croft."), cost: { timber: 60, herbs: 80 }, home: "croft" },
  { id: "gulls", name: msg("Gulls"), about: msg("Wheel over the cove, and raid the market's fish."), cost: { fish: 40 } },
  { id: "songbirds", name: msg("Songbirds"), about: msg("Live in the trees: tap one to see them."), cost: { fruit: 40 } },
  { id: "hares", name: msg("Hares"), about: msg("Hide in the grass: tap the meadow to see one."), cost: { herbs: 40 } },
  { id: "butterflies", name: msg("Butterflies"), about: msg("Flutter up from the meadow when it is tapped."), cost: { fruit: 30, herbs: 30 } },
  { id: "crabs", name: msg("Crabs"), about: msg("Hide in the sand: tap the beach to see one."), cost: { fish: 30, goods: 20 } },
  { id: "shoal", name: msg("Little fish"), about: msg("Dart about the shallows when they are tapped."), cost: { fish: 40 } },
  { id: "dolphin", name: msg("Dolphin"), about: msg("Leaps out in the bay when it is tapped."), cost: { fish: 120, goods: 80 } },
  { id: "ducks", name: msg("Ducks"), about: msg("A mother and her ducklings walk down to the sea by day."), cost: { cloth: 40, fruit: 80 } },
  { id: "seal", name: msg("Seal"), about: msg("Hauls out on the clam flats now and then for a laze."), cost: { fish: 150 } },
  { id: "owl", name: msg("Owl"), about: msg("Sits on the orchard gate at night."), cost: { timber: 100, tincture: 60 } },
  { id: "hedgehog", name: msg("Hedgehog"), about: msg("Snuffles along the lane by the garden at night."), cost: { fruit: 60, herbs: 60 } },
  { id: "bats", name: msg("Bats"), about: msg("Flit round the bell tower from dusk till dawn."), cost: { iron: 40, tincture: 80 } },
  { id: "fireflies", name: msg("Fireflies"), about: msg("Blink over the meadows on summer nights."), cost: { herbs: 60, tincture: 100 } },
];

export interface AnimalsHost {
  /** Animals bought, by id. */
  animals: string[];
  resources: Wallet;
  restored: string[];
}

export function getAnimal(id: string): AnimalDef | undefined {
  return ANIMALS.find((a) => a.id === id);
}

export function hasAnimal(h: Pick<AnimalsHost, "animals">, id: string): boolean {
  return h.animals.includes(id);
}

/** The animal can be bought now: not yet come, and its home (if any) is mended. */
export function canBringIn(h: AnimalsHost, id: string): boolean {
  const a = getAnimal(id);
  return !!a && !hasAnimal(h, id) && (!a.home || h.restored.includes(a.home));
}

/** Buy animal `id` at its price. Returns whether it came. */
export function buyAnimal(h: AnimalsHost, id: string): boolean {
  const a = getAnimal(id);
  if (!a || !canBringIn(h, id) || !spend(h.resources, a.cost)) return false;
  h.animals.push(id);
  return true;
}

/** Animals from saved data: known ids, each once. */
export function parseAnimals(raw: unknown): string[] {
  if (!Array.isArray(raw)) return [];
  return [...new Set(raw.filter((id): id is string => typeof id === "string" && !!getAnimal(id)))];
}
