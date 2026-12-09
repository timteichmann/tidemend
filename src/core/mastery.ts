// SPDX-FileCopyrightText: 2026 Tim Teichmann
// SPDX-License-Identifier: AGPL-3.0-only
/**
 * Trade mastery: every trade counts the puzzles finished in it, and at three
 * milestones its keeper says thanks. The first brings a gift, the second a
 * decoration for the town made in the trade (see decor.ts) and a bigger gift,
 * the third a gold ribbon on the building's sign and the biggest gift.
 *
 * Puzzles take very different times from trade to trade (a Smithy chain about
 * half a minute, a Garden sudoku about nine), so each trade has its own
 * counts, set from a play stats export (see playstats.ts) so that every
 * milestone takes about the same active play anywhere: about 20 minutes,
 * an hour and three hours.
 *
 * A puzzle counts when a trade pays it out as finished (see Game.grant),
 * tide puzzles included; extras like a golden apple or a moonwater drop don't.
 */
import { REWARD_SCALE, type Bundle, type ResourceId } from "./resources";

export const MASTERY_TIERS = 3;

/**
 * Puzzles finished for each milestone, per trade. In the comments: the active
 * minutes a puzzle took (stats of 2026-12-08, mostly stages 1 and 2).
 */
export const MASTERY_AT: Readonly<Record<string, readonly [number, number, number]>> = {
  smithy: [35, 105, 320], // 0.56
  tavern: [20, 60, 180], // 1.0
  nets: [18, 55, 160], // 1.1
  lighthouse: [17, 50, 155], // 1.15
  belltower: [17, 50, 150], // 1.2
  harbor: [15, 45, 140], // 1.3
  cider: [14, 40, 125], // 1.45
  market: [13, 40, 120], // 1.55
  workshop: [12, 35, 110], // 1.7
  orchard: [10, 30, 90], // 1.95
  tidemill: [10, 30, 90], // 2.0
  croft: [7, 20, 60], // 2.9
  bakery: [7, 20, 60], // 2.9
  apothecary: [6, 17, 50], // 3.5
  sailloft: [4, 13, 40], // 4.6
  clams: [4, 12, 35], // 5.2
  garden: [3, 7, 20], // 8.8, from only two puzzles
  // Not measured yet: guesses near the Orchard's, to set from play stats.
  moorings: [10, 30, 90],
  cargo: [10, 30, 90],
};

/** What each milestone's gift is worth in all, shared out over what the trade produces. */
export const MASTERY_GIFT: readonly [number, number, number] = [100, 200, 500];

export interface MasteryHost {
  /** Puzzles finished, by trade. */
  mastery: Record<string, number>;
}

/** The counts for a trade's milestones; a trade missing from the table gets the Workshop's. */
export function masteryAt(trade: string): readonly [number, number, number] {
  return MASTERY_AT[trade] ?? MASTERY_AT.workshop!;
}

/** Milestones reached with `count` puzzles finished: 0 to MASTERY_TIERS. */
export function masteryTier(trade: string, count: number): number {
  return masteryAt(trade).filter((n) => count >= n).length;
}

/** The milestone a trade has reached. */
export function tierOf(h: MasteryHost, trade: string): number {
  return masteryTier(trade, h.mastery[trade] ?? 0);
}

/** Count a puzzle finished in `trade`. Returns the milestone this reaches (1 to MASTERY_TIERS), or 0. */
export function countSolve(h: MasteryHost, trade: string): number {
  const before = h.mastery[trade] ?? 0;
  h.mastery[trade] = before + 1;
  const tier = masteryTier(trade, before + 1);
  return tier > masteryTier(trade, before) ? tier : 0;
}

/** The gift at milestone `tier` of a trade that produces `produces`: an even share of each, in REWARD_SCALE steps. */
export function masteryGift(tier: number, produces: readonly ResourceId[]): Bundle {
  const total = MASTERY_GIFT[tier - 1] ?? 0;
  const out: Bundle = {};
  if (!total || !produces.length) return out;
  const each = Math.max(1, Math.round(total / produces.length / REWARD_SCALE)) * REWARD_SCALE;
  for (const id of produces) out[id] = each;
  return out;
}
