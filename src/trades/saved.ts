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

/** Squares of a grid of `n` in strictly ascending order, each passing `ok`; null if they aren't. */
export function cellList(x: unknown, n: number, ok: (i: number) => boolean): number[] | null {
  if (!Array.isArray(x) || x.length > n) return null;
  if (!x.every((i, k) => isInt(i, 0, n - 1) && ok(i) && (k === 0 || i > (x[k - 1] as number)))) return null;
  return [...(x as number[])];
}

/**
 * Raw saved trade data as a record, or null unless it is an object with an
 * RNG state to resume from (JSON never holds NaN or Infinity, so any number
 * a save holds there is finite).
 */
export function savedState(raw: unknown): (Record<string, unknown> & { rngState: number }) | null {
  if (typeof raw !== "object" || raw === null) return null;
  const r = raw as Record<string, unknown>;
  return typeof r.rngState === "number" && Number.isFinite(r.rngState) ? (r as Record<string, unknown> & { rngState: number }) : null;
}
