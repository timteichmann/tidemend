// SPDX-FileCopyrightText: 2026 Tim Teichmann
// SPDX-License-Identifier: AGPL-3.0-only
/**
 * Days on the player's clock, for everything that comes once a day: the
 * ship's crate, beach finds, keepers' favours and the tide puzzle.
 *
 * A day is a local "YYYY-MM-DD" key. Nothing daily ever punishes a missed
 * day: what a day brings either waits (up to a limit) or simply passes.
 * Turning the clock back does no harm either, it only holds the next day off.
 *
 * `?day=2026-12-24` in the URL pins the date (tests and screenshots pin it
 * with `pinDay`), so a day's finds and the seasons can be looked at any time.
 * The moon phase lives here too, since the tides follow it.
 */

const DAY_MS = 86_400_000;

/** The local date of `now` as a day key. */
export function dayKey(now = new Date()): string {
  const p = (n: number) => String(n).padStart(2, "0");
  return `${now.getFullYear()}-${p(now.getMonth() + 1)}-${p(now.getDate())}`;
}

const KEY = /^(\d{4})-(\d{2})-(\d{2})$/;

/** Whether `s` is a day key of a real date. */
export function isDayKey(s: unknown): s is string {
  if (typeof s !== "string") return false;
  const m = KEY.exec(s);
  if (!m) return false;
  return dayFromNumber(dayNumber(s)) === s;
}

/** Days since 1970-01-01 of a day key (NaN if it is none). */
export function dayNumber(day: string): number {
  const m = KEY.exec(day);
  if (!m) return NaN;
  return Math.round(Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3])) / DAY_MS);
}

/** The day key `n` days after 1970-01-01. */
export function dayFromNumber(n: number): string {
  const d = new Date(n * DAY_MS);
  const p = (v: number) => String(v).padStart(2, "0");
  return `${d.getUTCFullYear()}-${p(d.getUTCMonth() + 1)}-${p(d.getUTCDate())}`;
}

/** Month (1-12) of a day key. */
export function monthOf(day: string): number {
  return Number(day.slice(5, 7));
}

/** Noon of a day, in ms, for the moon on that day. */
export function noonOf(day: string): number {
  return dayNumber(day) * DAY_MS + DAY_MS / 2;
}

function pinnedDay(): string | null {
  if (typeof location === "undefined") return null;
  const v = new URLSearchParams(location.search).get("day");
  return isDayKey(v) ? v : null;
}

let pinned = pinnedDay();

/** Pin today's date (tests and screenshots), or follow the clock again with null. */
export function pinDay(day: string | null): void {
  pinned = day;
}

/** Today's day key, unless pinned. */
export function todayKey(): string {
  return pinned ?? dayKey();
}

// ---- the moon ----

/** Days from new moon to new moon. */
const SYNODIC = 29.530588853;
/** A known new moon: 2000-01-06 18:14 UTC. */
const NEW_MOON = Date.UTC(2000, 0, 6, 18, 14);

/** The moon's phase at time `ms` (0 new, 0.5 full). */
export function moonPhase(ms: number): number {
  const days = (ms - NEW_MOON) / DAY_MS;
  return (((days / SYNODIC) % 1) + 1) % 1;
}

/** How near a phase is to new or full moon, when the tides run highest and lowest: within about two days. */
const SPRING_WITHIN = 2.2 / SYNODIC;

/** Spring tides on `day`: around new and full moon the sea goes out furthest and leaves the most behind. */
export function springTide(day: string): boolean {
  const p = moonPhase(noonOf(day));
  const off = Math.min(p, Math.abs(p - 0.5), 1 - p);
  return off <= SPRING_WITHIN;
}
