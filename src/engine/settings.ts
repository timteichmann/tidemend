// SPDX-FileCopyrightText: 2026 Tim Teichmann
// SPDX-License-Identifier: AGPL-3.0-only
/** The player's settings, each kept on the device under its own localStorage key (they are not part of the save). */

/** The saved choice if it is one of `all`, else `fallback`. */
export function loadSetting<T extends string>(key: string, all: readonly T[], fallback: T): T {
  if (typeof window === "undefined") return fallback;
  try {
    const saved = window.localStorage.getItem(key);
    if (saved && (all as readonly string[]).includes(saved)) return saved as T;
  } catch {
    // Storage blocked: fall through to the default.
  }
  return fallback;
}

export function saveSetting(key: string, value: string): void {
  if (typeof window === "undefined") return;
  try {
    window.localStorage.setItem(key, value);
  } catch {
    // Private mode or storage full: the setting just won't stick.
  }
}

/** A switch, saved as "on" or "off". */
export function loadSwitch(key: string, fallback: boolean): boolean {
  return loadSetting(key, ["on", "off"], fallback ? "on" : "off") === "on";
}

export function saveSwitch(key: string, on: boolean): void {
  saveSetting(key, on ? "on" : "off");
}
