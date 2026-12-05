// SPDX-FileCopyrightText: 2026 Tim Teichmann
// SPDX-License-Identifier: AGPL-3.0-only
/**
 * The tide puzzle: each day the tide favours one of the open trades. Its
 * building offers one extra puzzle, laid out from the date, that pays double
 * and stamps the logbook. It is played in its own slot, so the trade's own
 * puzzle in progress is left as it was.
 *
 * Missing a day loses nothing but that day's stamp; stamps are a count, not
 * a streak. The Workshop and the Orchard are left out: they are running
 * boards with orders rather than single puzzles.
 */
import { dayNumber, isDayKey } from "./days";
import { hash2 } from "../engine/rng";

/** Trades whose play is a running board, not single puzzles. */
export const NOT_TIDAL: readonly string[] = ["workshop", "orchard"];

export interface TideState {
  /** The day the tide puzzle below is for. */
  day: string;
  /** Its trade, or "" while no trade can host it. */
  trade: string;
  solved: boolean;
  /** The trade's saved state for the tide puzzle, once it has been opened. */
  puzzle: unknown;
  /** Tide puzzles solved in all. */
  stamps: number;
}

export function newTide(): TideState {
  return { day: "", trade: "", solved: false, puzzle: null, stamps: 0 };
}

export function parseTide(raw: unknown): TideState {
  const s = newTide();
  if (typeof raw !== "object" || raw === null || Array.isArray(raw)) return s;
  const r = raw as Record<string, unknown>;
  if (isDayKey(r.day) && typeof r.trade === "string") {
    s.day = r.day;
    s.trade = r.trade;
    s.solved = r.solved === true;
    s.puzzle = r.puzzle ?? null;
  }
  s.stamps = typeof r.stamps === "number" && Number.isFinite(r.stamps) && r.stamps > 0 ? Math.floor(r.stamps) : 0;
  return s;
}

/**
 * Set up `day`'s tide puzzle among the open `trades`, if it is not set yet.
 * Once a day has its trade it keeps it. Returns whether anything changed.
 */
export function tideOn(s: TideState, day: string, trades: readonly string[]): boolean {
  if (s.day === day && s.trade) return false;
  const can = trades.filter((t) => !NOT_TIDAL.includes(t));
  const trade = can.length ? can[hash2(dayNumber(day), 0x71de) % can.length]! : "";
  if (s.day === day && trade === s.trade) return false;
  s.day = day;
  s.trade = trade;
  s.solved = false;
  s.puzzle = null;
  return true;
}

/** The tide puzzle of `day` in `trade` is there to be played. */
export function tideOpen(s: TideState, day: string, trade: string): boolean {
  return s.day === day && s.trade === trade && !!trade && !s.solved;
}

/** The seed a trade lays its tide puzzle out from. */
export function tideSeed(s: TideState): number {
  let h = 0;
  for (const ch of s.trade) h = (Math.imul(h, 31) + ch.charCodeAt(0)) | 0;
  return hash2(dayNumber(s.day), h) | 0;
}

/** Mark the tide puzzle solved. Returns false if it already was. */
export function solveTide(s: TideState): boolean {
  if (s.solved || !s.trade) return false;
  s.solved = true;
  s.stamps++;
  return true;
}
