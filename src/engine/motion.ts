// SPDX-FileCopyrightText: 2026 Tim Teichmann
// SPDX-License-Identifier: AGPL-3.0-only
/**
 * The player's motion setting: how much the background moves on its own.
 * Idle animation (swaying grass, bobbing boats, drifting clouds, ambient
 * particles) all runs on the calm clock (see `CalmClock` in fx.ts), which
 * scales its time by `calmRate()`. It is meant for the trades: the town's
 * clocks are steady and keep moving. Responses to the player are not affected,
 * except screen shakes (`shakeOffset` in fx.ts), which move the whole view.
 */

import { msg } from "./i18n";

type Motion = "normal" | "reduced" | "off";

export const MOTIONS: readonly Motion[] = ["normal", "reduced", "off"];

/** Each setting's name on the menu button (translated there). */
export const MOTION_NAMES: Record<Motion, string> = { normal: msg("normal"), reduced: msg("reduced"), off: msg("off") };

const RATES: Record<Motion, number> = { normal: 1, reduced: 0.5, off: 0 };

const STORAGE_KEY = "tidemend.motion";

let current: Motion = load();

export function getMotion(): Motion {
  return current;
}

export function setMotion(m: Motion): void {
  current = m;
  if (typeof window === "undefined") return;
  try {
    window.localStorage.setItem(STORAGE_KEY, m);
  } catch {
    // Private mode or storage full: the setting just won't stick.
  }
}

/** The next setting in the Normal > Reduced > Off cycle. */
export function nextMotion(m: Motion): Motion {
  return MOTIONS[(MOTIONS.indexOf(m) + 1) % MOTIONS.length]!;
}

/** How fast the calm clock runs: 1 normally, slower when reduced, 0 when off. */
export function calmRate(): number {
  return RATES[current];
}

function load(): Motion {
  if (typeof window === "undefined") return "normal";
  try {
    const saved = window.localStorage.getItem(STORAGE_KEY);
    if (saved && (MOTIONS as readonly string[]).includes(saved)) return saved as Motion;
    // No choice made yet: follow the system's reduce-motion preference.
    if (window.matchMedia?.("(prefers-reduced-motion: reduce)").matches) return "reduced";
  } catch {
    // Storage blocked: fall through to the default.
  }
  return "normal";
}
