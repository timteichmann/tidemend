// SPDX-FileCopyrightText: 2026 Tim Teichmann
// SPDX-License-Identifier: AGPL-3.0-only
/**
 * What the trades that fill orders in tiers share (Bell Tower, Cider Press,
 * Clam Flats, Lamp Room, Smithy, Tide Mill): who comes asking, how hard the
 * next order is and what a tier pays.
 */
import { msg } from "../engine/i18n";
import { REWARD_SCALE } from "../core/resources";
import { nextRandom, type RngState } from "../engine/rng";
import { rampAt } from "./stage";

/** The townsfolk who place the orders. */
export const FOLK = [
  msg("Old Pim"), msg("Nell Baker"), msg("The harbourmaster"), msg("Widow Tansy"), msg("The ferryman"), msg("Bran the cooper"), msg("Miss Wick"),
  msg("The Dory twins"), msg("Captain Hale"), msg("Auntie Marrow"), msg("Young Tam"), msg("The net menders"),
] as const;

/**
 * Tier of the next order at a building stage (`at`: the trade's STAGE_AT):
 * one step per order at first, then one every two, up to `maxTier`; now and
 * then an easier one near the top for a breather.
 */
export function orderTier(rng: RngState, at: readonly number[], stage: number | undefined, maxTier: number): number {
  const n = rampAt(at, stage);
  const base = Math.min(maxTier, n < 4 ? n : 4 + Math.floor((n - 4) / 2));
  if (base > 5 && nextRandom(rng) < 0.15) return base - 1;
  return base;
}

/** What an order of a tier pays in the trade's own resource, before PAY_FACTOR (pay.ts): 15 for the easiest, 40 for the hardest. */
export function tierPay(tier: number, maxTier: number): number {
  return Math.round(3 + (Math.max(0, Math.min(maxTier, tier)) * 5) / maxTier) * REWARD_SCALE;
}
