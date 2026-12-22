// SPDX-FileCopyrightText: 2026 Tim Teichmann
// SPDX-License-Identifier: AGPL-3.0-only
/**
 * Asks the browser to keep the game's storage when space runs low, instead of
 * clearing it away. Some browsers decide by themselves, some ask the player,
 * so it waits until there is a town worth keeping and asks once a week at most.
 */
import { saveSetting } from "../engine/settings";
import type { GameState } from "./state";

const STORAGE_KEY = "tidemend.persistAsked";
const WEEK_MS = 7 * 86_400_000;

function lastAsked(): number {
  try {
    return Number(window.localStorage.getItem(STORAGE_KEY)) || 0;
  } catch {
    return 0;
  }
}

/** Call after a save: asks once a second building is mended (the first is there from the start). */
export async function askToKeep(state: GameState, now = Date.now()): Promise<void> {
  if (typeof navigator === "undefined" || !navigator.storage?.persist) return;
  if (state.restored.length < 2 || Math.abs(now - lastAsked()) < WEEK_MS) return;
  saveSetting(STORAGE_KEY, String(now));
  try {
    if (!(await navigator.storage.persisted())) await navigator.storage.persist();
  } catch {
    // Not allowed here: the storage stays as it is.
  }
}
