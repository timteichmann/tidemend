// SPDX-FileCopyrightText: 2026 Tim Teichmann
// SPDX-License-Identifier: AGPL-3.0-only
/** Checks shared by the trades' parsers of saved data (parse<Trade> in each logic.ts). */

/** A non-negative count field of raw saved trade data, 0 if missing. */
export function countOf(raw: unknown, key: string): number {
  if (typeof raw !== "object" || raw === null) return 0;
  const n = (raw as Record<string, unknown>)[key];
  return typeof n === "number" && Number.isFinite(n) && n > 0 ? Math.floor(n) : 0;
}

/** A whole number from `lo` to `hi`. */
export const isInt = (v: unknown, lo: number, hi: number): v is number => typeof v === "number" && Number.isInteger(v) && v >= lo && v <= hi;
