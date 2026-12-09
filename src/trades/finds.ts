// SPDX-FileCopyrightText: 2026 Tim Teichmann
// SPDX-License-Identifier: AGPL-3.0-only
/**
 * The rare finds of the trades, counted for the logbook's Finds tab in
 * `GameState.finds`: kept with the game, not with a trade's puzzle, so finds
 * made in a day's tide puzzle (which has a puzzle state of its own) count too.
 * Each scene records a find when it pays it. Heirlooms are counted on their
 * own, by kind (see heirlooms.ts).
 */
import type { Game } from "../core/game";
import { msg } from "../engine/i18n";

export const FINDS = [
  { id: "golden", trade: "orchard", label: msg("Golden apples picked: {n}") },
  { id: "moonwater", trade: "apothecary", label: msg("Drops of moonwater bottled: {n}") },
  { id: "russets", trade: "cider", label: msg("Crates of russets sent down: {n}") },
  { id: "pearl", trade: "clams", label: msg("Pearls found: {n}") },
  { id: "clean", trade: "belltower", label: msg("Clean peals rung: {n}") },
  { id: "tart", trade: "bakery", label: msg("Cherry tarts baked golden: {n}") },
  { id: "buoy", trade: "lighthouse", label: msg("Bell buoys lit: {n}") },
  { id: "tidy", trade: "market", label: msg("Tidy stalls: {n}") },
  { id: "raft", trade: "harbor", label: msg("Log rafts landed: {n}") },
  { id: "brass", trade: "smithy", label: msg("Chains sealed in brass: {n}") },
  { id: "stone", trade: "tidemill", label: msg("Saws sharpened: {n}") },
  { id: "barge", trade: "moorings", label: msg("Fruit barges in first: {n}") },
  { id: "carving", trade: "quay", label: msg("Sealed crates loaded: {n}") },
  { id: "honey", trade: "garden", label: msg("Jars of honey: {n}") },
  { id: "coin", trade: "tavern", label: msg("Lucky coins won: {n}") },
] as const;

export type FindId = (typeof FINDS)[number]["id"];

/** Count `n` more of a find. */
export function recordFind(game: Pick<Game, "state">, id: FindId, n = 1): void {
  const finds = game.state.finds;
  finds[id] = (finds[id] ?? 0) + n;
}

/** How many of a find have been made. */
export const findCount = (game: Pick<Game, "state">, id: FindId): number => game.state.finds[id] ?? 0;
