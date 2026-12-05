// SPDX-FileCopyrightText: 2026 Tim Teichmann
// SPDX-License-Identifier: AGPL-3.0-only
/**
 * The sun and the moon over the cove. The sun rises on the left at the height
 * of dawn, climbs over the town and sets on the right at the height of dusk.
 * The moon takes the same path through the night. It shows the real phase for
 * the date, so it waxes and wanes along with the one outside.
 *
 * `?moon=0.25` in the URL pins the phase (0 new, 0.25 first quarter, 0.5 full,
 * 0.75 last quarter), so you can look at any phase without waiting for it.
 */
import { DAWN, DUSK } from "./daylight";

/** Where a body is on its arc. */
export interface Body {
  /** Across the sky: 0 rising on the left, 1 setting on the right; outside 0-1 it is down. */
  along: number;
  /** Height over the horizon: 1 at the top of the arc, 0 on the horizon, below 0 under it. */
  height: number;
}

export interface Heavens {
  sun: Body;
  moon: Body;
  /** Moon phase: 0 new, 0.25 first quarter, 0.5 full, 0.75 last quarter. */
  phase: number;
}

/** The sun is on the horizon at the middle of dawn and of dusk, when the glow is warmest. */
const SUNRISE = (DAWN[0] + DAWN[1]) / 2;
const SUNSET = (DUSK[0] + DUSK[1]) / 2;

function arc(along: number): Body {
  return { along, height: Math.sin(along * Math.PI) };
}

/** The sun and the moon at `hour` (0-24), with the moon in `phase`. */
export function heavensAt(hour: number, phase = phaseNow()): Heavens {
  const h = ((hour % 24) + 24) % 24;
  // Before sunrise the sun is still under the hills on the left; after sunset under them on the right.
  const sun = arc((h - SUNRISE) / (SUNSET - SUNRISE));
  const nightHours = 24 - (SUNSET - SUNRISE);
  const moon = arc((((h - SUNSET) % 24) + 24) % 24 / nightHours);
  return { sun, moon, phase };
}

/** Days from new moon to new moon. */
const SYNODIC = 29.530588853;
/** A known new moon: 2000-01-06 18:14 UTC. */
const NEW_MOON = Date.UTC(2000, 0, 6, 18, 14);

/** The moon's phase at time `ms` (0 new, 0.5 full). */
export function moonPhase(ms: number): number {
  const days = (ms - NEW_MOON) / 86_400_000;
  return (((days / SYNODIC) % 1) + 1) % 1;
}

/** How much of the disc is lit: 0 at new moon, 1 at full. */
export function moonLit(phase: number): number {
  return (1 - Math.cos(phase * 2 * Math.PI)) / 2;
}

/** One row of the moon's disc, relative to its centre: the disc spans x0..x1, the lit part l0..l1 (empty when equal). */
export interface MoonRow {
  y: number;
  x0: number;
  x1: number;
  l0: number;
  l1: number;
}

/**
 * The rows of a moon of radius `r` in `phase`, the same disc Gfx.ellipse
 * draws. Waxing, the light grows from the right; waning, it shrinks to the
 * left. Any crescent at all keeps at least a pixel on each row, so a thin
 * one shows as a fine bright rim.
 */
export function moonRows(r: number, phase: number): MoonRow[] {
  const k = Math.cos(phase * 2 * Math.PI);
  const lit = moonLit(phase) > 0.005;
  const rows: MoonRow[] = [];
  for (let y = -r + 1; y < r; y++) {
    const half = Math.round(r * Math.sqrt(1 - (y / r) ** 2));
    let l0 = half;
    let l1 = half;
    if (lit && half > 0) {
      if (phase < 0.5) l0 = Math.min(half - 1, Math.round(k * half));
      else {
        l0 = -half;
        l1 = Math.max(-half + 1, Math.round(-k * half));
      }
    }
    rows.push({ y, x0: -half, x1: half, l0, l1 });
  }
  return rows;
}

/** The phase pinned with `?moon=`, or null to follow the date. */
function pinnedPhase(): number | null {
  if (typeof location === "undefined") return null;
  const v = new URLSearchParams(location.search).get("moon");
  if (v === null) return null;
  const n = Number(v);
  return Number.isFinite(n) ? ((n % 1) + 1) % 1 : null;
}

let pinned = pinnedPhase();

/** Pin the moon's phase (tests and screenshots), or follow the date again with null. */
export function pinMoon(phase: number | null): void {
  pinned = phase;
}

/** Today's moon phase, unless pinned. */
export function phaseNow(now = Date.now()): number {
  return pinned ?? moonPhase(now);
}
