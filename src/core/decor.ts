// SPDX-FileCopyrightText: 2026 Tim Teichmann
// SPDX-License-Identifier: AGPL-3.0-only
/**
 * Decorations for the town: benches, flower tubs, a lantern post and the
 * like, bought from the notice board's traders, and one made in every trade
 * for whoever masters it (see mastery.ts). The town has a few fixed spots on
 * the grass and along the lanes; each takes one decoration, and each
 * decoration stands in one spot at a time. Taking one down keeps it for later.
 *
 * Decorating opens with the notice board (see works.ts), or as soon as a
 * keeper has made one.
 */
import { msg } from "../engine/i18n";
import { spend } from "./economy";
import type { Bundle, Wallet } from "./resources";
import { worksUnlocked } from "./works";

export interface DecorDef {
  id: string;
  name: string;
  /** What it costs at the board; absent for those a trade's keeper makes. */
  cost?: Bundle;
  /** The trade whose mastery brings it (its second milestone). */
  trade?: string;
}

/** A spot for a decoration on the town map: its foot's centre in the 180x320 base frame. */
export interface DecorSpot {
  id: string;
  /** Centre column. */
  x: number;
  /** The row its foot stands on. */
  y: number;
}

/** The widest and tallest a decoration's sprite may be, so every one fits every spot. */
export const DECOR_W = 14;
export const DECOR_H = 15;

/**
 * Clear of the buildings, their signs, the lamp posts, the beach's finds and
 * the paths the animals take most; the animals walk round whatever stands in
 * one (town/decor.ts decorBlock). Rows below 110 stay with the upper lane on
 * tall screens (see TownFrame), so those stand at 109 at most.
 */
export const DECOR_SPOTS: readonly DecorSpot[] = [
  { id: "light", x: 168, y: 109 },
  { id: "smithy", x: 70, y: 109 },
  { id: "board", x: 102, y: 109 },
  { id: "fold", x: 34, y: 121 },
  { id: "gate", x: 129, y: 123 },
  { id: "press", x: 156, y: 122 },
  { id: "well", x: 116, y: 138 },
  { id: "loft", x: 34, y: 177 },
  { id: "tavern", x: 78, y: 177 },
  { id: "market", x: 138, y: 178 },
];

export const DECOR: readonly DecorDef[] = [
  { id: "bench", name: msg("Garden bench"), cost: { timber: 120, iron: 40 } },
  { id: "tub", name: msg("Flower tub"), cost: { timber: 80, herbs: 120 } },
  { id: "lantern", name: msg("Lantern post"), cost: { iron: 140, tincture: 80 } },
  { id: "birdtable", name: msg("Bird table"), cost: { timber: 100, fruit: 120 } },
  { id: "signpost", name: msg("Signpost"), cost: { timber: 120, goods: 100 } },
  { id: "sundial", name: msg("Sundial"), cost: { iron: 100, goods: 140 } },
  { id: "well", name: msg("Old well"), cost: { timber: 100, iron: 80, goods: 120 } },
  { id: "arch", name: msg("Rose arch"), cost: { timber: 140, herbs: 160 } },
  { id: "sawhorse", name: msg("Sawhorse"), trade: "workshop" },
  { id: "barrow", name: msg("Apple barrow"), trade: "orchard" },
  { id: "herbrack", name: msg("Herb rack"), trade: "apothecary" },
  { id: "handcart", name: msg("Handcart"), trade: "market" },
  { id: "netrack", name: msg("Net rack"), trade: "nets" },
  { id: "oven", name: msg("Clay oven"), trade: "bakery" },
  { id: "mast", name: msg("Pennant mast"), trade: "sailloft" },
  { id: "wheel", name: msg("Spinning wheel"), trade: "croft" },
  { id: "anchor", name: msg("Old anchor"), trade: "harbor" },
  { id: "scarecrow", name: msg("Scarecrow"), trade: "garden" },
  { id: "barrel", name: msg("Barrel table"), trade: "tavern" },
  { id: "telescope", name: msg("Brass telescope"), trade: "lighthouse" },
  { id: "anvil", name: msg("Anvil"), trade: "smithy" },
  { id: "bellframe", name: msg("Bell frame"), trade: "belltower" },
  { id: "creel", name: msg("Clam creel"), trade: "clams" },
  { id: "cask", name: msg("Cider cask"), trade: "cider" },
  { id: "millstone", name: msg("Millstone"), trade: "tidemill" },
  { id: "buoy", name: msg("Striped buoy"), trade: "moorings" },
  { id: "birdbath", name: msg("Stone birdbath"), trade: "cargo" },
];

export interface DecorState {
  /** Decorations bought or given, by id. */
  owned: string[];
  /** What stands where: decoration id by spot id. */
  placed: Record<string, string>;
}

export interface DecorHost {
  decor: DecorState;
  resources: Wallet;
  restored: string[];
}

export function newDecorState(): DecorState {
  return { owned: [], placed: {} };
}

export function getDecor(id: string): DecorDef | undefined {
  return DECOR.find((d) => d.id === id);
}

/** The decoration a trade's keeper makes for whoever masters it. */
export function decorOfTrade(trade: string): DecorDef | undefined {
  return DECOR.find((d) => d.trade === trade);
}

/** Decorating can start: the notice board is up, or a keeper has made something already. */
export function decorOpen(h: DecorHost): boolean {
  return worksUnlocked(h) || h.decor.owned.length > 0;
}

export function owns(h: DecorHost, id: string): boolean {
  return h.decor.owned.includes(id);
}

/** The spot decoration `id` stands in, or null. */
export function spotOf(h: DecorHost, id: string): string | null {
  for (const [spot, item] of Object.entries(h.decor.placed)) if (item === id) return spot;
  return null;
}

/** Give decoration `id` (a keeper's thanks). Returns false if it was owned already. */
export function giveDecor(h: DecorHost, id: string): boolean {
  if (!getDecor(id) || owns(h, id)) return false;
  h.decor.owned.push(id);
  return true;
}

/** Buy decoration `id` at the board's price. Returns whether it was bought. */
export function buyDecor(h: DecorHost, id: string): boolean {
  const d = getDecor(id);
  if (!d?.cost || owns(h, id) || !spend(h.resources, d.cost)) return false;
  h.decor.owned.push(id);
  return true;
}

/**
 * Put owned decoration `id` up in `spot`: moved there if it stood elsewhere;
 * whatever stood in the spot is taken down and kept. Returns whether it was placed.
 */
export function placeDecor(h: DecorHost, id: string, spot: string): boolean {
  if (!owns(h, id) || !DECOR_SPOTS.some((s) => s.id === spot)) return false;
  const was = spotOf(h, id);
  if (was) delete h.decor.placed[was];
  h.decor.placed[spot] = id;
  return true;
}

/** Take down whatever stands in `spot`; it is kept. Returns whether anything stood there. */
export function takeDown(h: DecorHost, spot: string): boolean {
  if (!(spot in h.decor.placed)) return false;
  delete h.decor.placed[spot];
  return true;
}

/** Decorations from saved data: known ones only, owned before they are placed, one spot each. */
export function parseDecor(raw: unknown): DecorState {
  const s = newDecorState();
  if (typeof raw !== "object" || raw === null || Array.isArray(raw)) return s;
  const r = raw as Record<string, unknown>;
  if (Array.isArray(r.owned)) {
    for (const id of r.owned) if (typeof id === "string" && getDecor(id) && !s.owned.includes(id)) s.owned.push(id);
  }
  if (typeof r.placed === "object" && r.placed !== null && !Array.isArray(r.placed)) {
    const used = new Set<string>();
    for (const spot of DECOR_SPOTS) {
      const id = (r.placed as Record<string, unknown>)[spot.id];
      if (typeof id !== "string" || !s.owned.includes(id) || used.has(id)) continue;
      used.add(id);
      s.placed[spot.id] = id;
    }
  }
  return s;
}
