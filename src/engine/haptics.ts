// SPDX-FileCopyrightText: 2026 Tim Teichmann
// SPDX-License-Identifier: AGPL-3.0-only
/**
 * Haptic feedback: a short buzz on phones that can vibrate (Android browsers;
 * iOS Safari has no Vibration API and simply stays still). It follows the
 * player's own sound effects (see `audio.sfx`), so every pick, match and
 * reward is felt as well as heard, whether sounds are on or off. Animals and
 * counters ticking up are left out: they happen on their own, not under the
 * player's finger.
 */
import type { SfxName } from "./audio";

const STORAGE_KEY = "tidemend.haptics";

/** Vibration pattern (ms on, off, on...) for each sound that is felt. */
const PATTERNS: Partial<Record<SfxName, number | number[]>> = {
  tap: 6, pick: 8, drop: 8, slide: 6, card: 6, undo: 6,
  match: 14, merge: 18, pour: 10, clang: 16, ping: 10,
  invalid: [18, 40, 18],
  reward: 22,
  win: [25, 60, 40],
  restore: [30, 60, 30, 60, 50],
};

/** No two buzzes closer than this (ms): a chain of matches is one long rumble otherwise. */
const MIN_GAP = 50;

let enabled = load();
let last = -Infinity;

export function canVibrate(): boolean {
  return typeof navigator !== "undefined" && typeof navigator.vibrate === "function";
}

export function hapticsOn(): boolean {
  return enabled;
}

export function setHaptics(on: boolean): void {
  enabled = on;
  if (typeof window === "undefined") return;
  try {
    window.localStorage.setItem(STORAGE_KEY, on ? "on" : "off");
  } catch {
    // Private mode or storage full: the setting just won't stick.
  }
}

/** The pattern a sound is felt with, or undefined if it isn't. */
export function hapticPattern(name: SfxName): number | number[] | undefined {
  return PATTERNS[name];
}

/** Buzz for a sound effect, if haptics are on and the device can. */
export function buzz(name: SfxName, now = performance.now()): void {
  if (!enabled || !canVibrate()) return;
  const pattern = PATTERNS[name];
  if (pattern === undefined || now - last < MIN_GAP) return;
  last = now;
  try {
    navigator.vibrate(pattern);
  } catch {
    // Some browsers throw before the first user gesture: nothing to feel then.
  }
}

function load(): boolean {
  if (typeof window === "undefined") return true;
  try {
    return window.localStorage.getItem(STORAGE_KEY) !== "off";
  } catch {
    return true;
  }
}
