// SPDX-FileCopyrightText: 2026 Tim Teichmann
// SPDX-License-Identifier: AGPL-3.0-only
/**
 * How much each trade pays, relative to its own reward formulas: the balance
 * knob between trades.
 *
 * Every trade should earn about the same resources per minute of active
 * play, so no puzzle is the one to grind. The factors come from a play stats
 * export (menu, PLAY STATS; see core/playstats.ts): TARGET divided by the
 * base resources a trade paid per active minute. To rebalance, export fresh
 * stats and multiply each factor by TARGET / its new rate.
 *
 * Everything a trade pays is scaled alike (orders, their side resources and
 * finds like a golden apple), when it is set out, so the order card shows
 * what will be paid. Amounts are rounded to REWARD_SCALE steps, like
 * everything else the cove pays; the factors were fitted with that rounding
 * (replaying the export, every trade comes out at 23 to 27 a minute).
 */
import { REWARD_SCALE, type Bundle } from "../core/resources";

/** Base resources per active minute that every trade is balanced to. */
export const TARGET_PER_MINUTE = 25;

/**
 * Pay factor per trade. Measured rates (base per active minute, stats of
 * 2026-12-08, mostly at stages 1 and 2) in the comments.
 */
export const PAY_FACTOR: Readonly<Record<string, number>> = {
  market: 0.9, // 57.5, when it paid double
  harbor: 0.6, // 41.0
  smithy: 0.5, // 40.5
  nets: 0.65, // 38.7
  orchard: 0.65, // 38.1
  lighthouse: 0.65, // 37.3
  belltower: 1.1, // 22.8
  croft: 1.15, // 21.5
  workshop: 1, // 20.4 overall, 25 over its last 40 payouts
  tavern: 1.25, // 20.0
  cider: 1.5, // 16.2
  tidemill: 1.9, // 12.9
  apothecary: 2.2, // 11.5
  bakery: 2.25, // 11.1
  sailloft: 3.1, // 8.1
  garden: 6.25, // 4.0
  clams: 6.65, // 3.7
  // Not measured yet: set from play stats like the others.
  moorings: 1,
  cargo: 1,
};

/** `n` resources of `trade`'s formulas as it pays them: scaled, rounded to REWARD_SCALE steps, at least one step. */
export function payOf(trade: string, n: number): number {
  if (n <= 0) return n;
  return Math.max(1, Math.round((n * (PAY_FACTOR[trade] ?? 1)) / REWARD_SCALE)) * REWARD_SCALE;
}

/** Scale every amount in `b` for `trade` (see payOf), in place. Returns `b`. */
export function scalePay(trade: string, b: Bundle): Bundle {
  for (const id of Object.keys(b) as (keyof Bundle)[]) b[id] = payOf(trade, b[id]!);
  return b;
}
