// SPDX-FileCopyrightText: 2026 Tim Teichmann
// SPDX-License-Identifier: AGPL-3.0-only
/**
 * Time of day for the town, from the device's clock: the cove is dark when
 * it's night for the player. The menu can keep it day or night instead
 * (look.ts). Dawn runs from 5:30 to 7:30 and dusk from 19:00
 * to 21:00, each with a warm glow in the middle.
 *
 * `?time=21.5` in the URL pins the hour (0-24, fractions allowed), to look
 * at any time of day without waiting for it.
 */

import { getTimeChoice } from "./look";

export interface Daylight {
  /** How dark it is: 0 by day, 1 at night. */
  night: number;
  /** Sunrise/sunset glow: 0 most of the time, 1 at its strongest. */
  warm: number;
  /** Which painted sky to show. */
  sky: "day" | "dawn" | "dusk" | "night";
}

export const DAWN = [5.5, 7.5] as const;
export const DUSK = [19, 21] as const;
/** The hours shown when the player keeps it day or night: the sun's and the moon's highest. */
export const DAY_HOUR = (DAWN[1] + DUSK[0]) / 2;
export const NIGHT_HOUR = ((DUSK[1] + DAWN[0] + 24) / 2) % 24;

function smooth(t: number): number {
  const c = Math.min(1, Math.max(0, t));
  return c * c * (3 - 2 * c);
}

/** The town's light at `hour` (0-24). */
export function daylightAt(hour: number): Daylight {
  const h = ((hour % 24) + 24) % 24;
  let night: number;
  let warm = 0;
  if (h < DAWN[0] || h >= DUSK[1]) night = 1;
  else if (h < DAWN[1]) {
    const t = (h - DAWN[0]) / (DAWN[1] - DAWN[0]);
    night = 1 - smooth(t);
    warm = Math.sin(t * Math.PI);
  } else if (h < DUSK[0]) night = 0;
  else {
    const t = (h - DUSK[0]) / (DUSK[1] - DUSK[0]);
    night = smooth(t);
    warm = Math.sin(t * Math.PI);
  }
  const sky = night > 0.6 ? "night" : warm > 0.35 ? (h < 12 ? "dawn" : "dusk") : "day";
  return { night, warm, sky };
}

/** The hour pinned with `?time=`, or null to follow the clock. */
function pinnedHour(): number | null {
  if (typeof location === "undefined") return null;
  const v = new URLSearchParams(location.search).get("time");
  if (v === null) return null;
  const n = Number(v);
  return Number.isFinite(n) ? n : null;
}

let pinned = pinnedHour();

/** Pin the hour (tests and screenshots), or follow the clock again with null. */
export function pinHour(hour: number | null): void {
  pinned = hour;
}

/** The current hour, 0-24 with fractions: the device's local time, unless pinned or set in the menu. */
export function hourNow(now = new Date()): number {
  if (pinned !== null) return pinned;
  const choice = getTimeChoice();
  if (choice === "day") return DAY_HOUR;
  if (choice === "night") return NIGHT_HOUR;
  return now.getHours() + now.getMinutes() / 60 + now.getSeconds() / 3600;
}
