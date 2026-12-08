// SPDX-FileCopyrightText: 2026 Tim Teichmann
// SPDX-License-Identifier: AGPL-3.0-only
/**
 * The player's battery saver, off unless chosen in the settings. When on:
 *
 *  - Screens faster than 60 Hz get 60 frames a second at most (loop.ts):
 *    a 120 Hz phone draws half as often, motion a touch less smooth there.
 *  - The screen is no longer kept on after a while without input
 *    (wakelock.ts), so the phone dims and locks on its own timeout.
 *
 * Off, the game looks and behaves exactly as it always has.
 */

const STORAGE_KEY = "tidemend.battery";

let enabled = load();
const listeners: ((on: boolean) => void)[] = [];

export function batterySaverOn(): boolean {
  return enabled;
}

export function setBatterySaver(on: boolean): void {
  enabled = on;
  for (const fn of listeners) fn(on);
  if (typeof window === "undefined") return;
  try {
    window.localStorage.setItem(STORAGE_KEY, on ? "on" : "off");
  } catch {
    // Private mode or storage full: the setting just won't stick.
  }
}

/** Call `fn` whenever the setting changes. */
export function onBatterySaver(fn: (on: boolean) => void): void {
  listeners.push(fn);
}

function load(): boolean {
  if (typeof window === "undefined") return false;
  try {
    return window.localStorage.getItem(STORAGE_KEY) === "on";
  } catch {
    return false;
  }
}
