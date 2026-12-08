// SPDX-FileCopyrightText: 2026 Tim Teichmann
// SPDX-License-Identifier: AGPL-3.0-only
/**
 * The catch log: what a mended net now and then brings up. From the second
 * stage on, some nets hide a catch, chosen when the net is laid out (so it is
 * saved with it) and shown when it is mended. Rarer catches come less often
 * and pay more fish; every one is counted in `GameState.catches` for the
 * logbook's Finds tab. Their pictures are in catchArt.ts.
 */
import type { Game } from "../../core/game";
import { REWARD_SCALE, type Bundle } from "../../core/resources";
import { msg } from "../../engine/i18n";
import { nextRandom, type RngState } from "../../engine/rng";
import { scalePay } from "../pay";

/** 0 common, 1 uncommon, 2 rare (as the beach's keepsakes). */
export type Rarity = 0 | 1 | 2;

export interface Catch {
  id: string;
  /** "a mackerel": how it is told when caught. */
  name: string;
  rarity: Rarity;
}

export const CATCHES: readonly Catch[] = [
  { id: "mackerel", name: msg("a mackerel"), rarity: 0 },
  { id: "herring", name: msg("a herring"), rarity: 0 },
  { id: "pollack", name: msg("a pollack"), rarity: 0 },
  { id: "gurnard", name: msg("a gurnard"), rarity: 0 },
  { id: "bass", name: msg("a sea bass"), rarity: 1 },
  { id: "mullet", name: msg("a red mullet"), rarity: 1 },
  { id: "plaice", name: msg("a plaice"), rarity: 1 },
  { id: "cuttle", name: msg("a cuttlefish"), rarity: 1 },
  { id: "dory", name: msg("a john dory"), rarity: 2 },
  { id: "seahorse", name: msg("a sea horse"), rarity: 2 },
  { id: "lobster", name: msg("a blue lobster"), rarity: 2 },
  { id: "sunfish", name: msg("a sunfish"), rarity: 2 },
];

/** Building stage from which nets may hide a catch. */
export const CATCH_STAGE = 2;
/** Chance that a net does. */
export const CATCH_CHANCE = 0.3;
/** How often each rarity is drawn, relatively. */
const WEIGHT: Record<Rarity, number> = { 0: 6, 1: 3, 2: 1 };

export const getCatch = (id: string): Catch | undefined => CATCHES.find((c) => c.id === id);

/** What a catch pays: a little fish, more for rarer ones. */
export function catchPay(c: Catch): Bundle {
  return scalePay("nets", { fish: [1, 2, 4][c.rarity]! * REWARD_SCALE });
}

/**
 * Now and then, from the second stage on, a catch for a new net; null
 * otherwise. Draws from `rng` only past the first stage.
 */
export function maybeCatch(rng: RngState, stage: number | undefined): Catch | null {
  if ((stage ?? 1) < CATCH_STAGE || nextRandom(rng) >= CATCH_CHANCE) return null;
  const total = CATCHES.reduce((n, c) => n + WEIGHT[c.rarity], 0);
  let r = nextRandom(rng) * total;
  for (const c of CATCHES) {
    r -= WEIGHT[c.rarity];
    if (r < 0) return c;
  }
  return CATCHES[CATCHES.length - 1]!;
}

/** Note a catch in the logbook. Returns whether it is the first of its kind, or null for an unknown id. */
export function recordCatch(game: Pick<Game, "state">, id: string): boolean | null {
  if (!getCatch(id)) return null;
  const log = game.state.catches;
  log[id] = (log[id] ?? 0) + 1;
  return log[id] === 1;
}
