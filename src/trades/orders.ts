// SPDX-FileCopyrightText: 2026 Tim Teichmann
// SPDX-License-Identifier: AGPL-3.0-only
/**
 * What the trades that fill orders in tiers share (Bell Tower, Cider Press,
 * Clam Flats, Lamp Room, Smithy, Tide Mill): who comes asking, how hard the
 * next order is and what a tier pays.
 */
import { REWARD_SCALE } from "../core/resources";
import { nextRandom, type RngState } from "../engine/rng";
import { rampAt } from "./stage";

/** The townsfolk who place the orders. */
export const FOLK = [
  "Old Pim", "Nell Baker", "The harbourmaster", "Widow Tansy", "The ferryman", "Bran the cooper", "Miss Wick",
  "The Dory twins", "Captain Hale", "Auntie Marrow", "Young Tam", "The net menders",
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

/** What an order of a tier pays in the trade's own resource: 15 for the easiest, 40 for the hardest. */
export function tierPay(tier: number, maxTier: number): number {
  return Math.round(3 + (Math.max(0, Math.min(maxTier, tier)) * 5) / maxTier) * REWARD_SCALE;
}
