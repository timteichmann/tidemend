// SPDX-FileCopyrightText: 2026 Tim Teichmann
// SPDX-License-Identifier: AGPL-3.0-only
/**
 * How big the game's pixels may get: at most this many CSS pixels per game
 * pixel (see display.ts). Phones never reach the cap, so it only matters on
 * tablets and desktops, where a smaller setting leaves more room and a
 * larger one draws everything bigger. "Normal" unless chosen.
 */
import { msg } from "./i18n";

const STORAGE_KEY = "tidemend.uisize";

export type UiSize = "small" | "normal" | "large";
export const UI_SIZES: readonly UiSize[] = ["small", "normal", "large"];
/** Label of each size in the settings (translated by the menu). */
export const UI_SIZE_NAMES: Record<UiSize, string> = { small: msg("small"), normal: msg("normal"), large: msg("large") };
/** CSS pixels per game pixel at most, for each size. */
export const UI_SIZE_CAP: Record<UiSize, number> = { small: 2, normal: 3, large: 4 };

let size = load();
const listeners: ((s: UiSize) => void)[] = [];

export function uiSize(): UiSize {
  return size;
}

export function setUiSize(s: UiSize): void {
  size = s;
  for (const fn of listeners) fn(s);
  if (typeof window === "undefined") return;
  try {
    window.localStorage.setItem(STORAGE_KEY, s);
  } catch {
    // Private mode or storage full: the setting just won't stick.
  }
}

/** Call `fn` whenever the setting changes. */
export function onUiSize(fn: (s: UiSize) => void): void {
  listeners.push(fn);
}

function load(): UiSize {
  if (typeof window === "undefined") return "normal";
  try {
    const v = window.localStorage.getItem(STORAGE_KEY);
    return UI_SIZES.includes(v as UiSize) ? (v as UiSize) : "normal";
  } catch {
    return "normal";
  }
}
