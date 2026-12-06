// SPDX-FileCopyrightText: 2026 Tim Teichmann
// SPDX-License-Identifier: AGPL-3.0-only
/** Loading, debounced autosaving, and export/import of save files. */
import { msg } from "../engine/i18n";
import { newGameState, parseState, type GameState } from "./state";
import type { KeyValueStore } from "./storage";

const KEY = "save";
const EXPORT_TAG = "tidemend-save";

export class SaveManager {
  private timer: ReturnType<typeof setTimeout> | null = null;
  private latest: GameState | null = null;

  constructor(
    private store: KeyValueStore,
    private debounceMs = 400,
  ) {}

  async load(): Promise<GameState> {
    const text = await this.store.get(KEY);
    if (!text) return newGameState();
    try {
      return parseState(JSON.parse(text));
    } catch (e) {
      // Keep the unreadable save around instead of silently destroying it.
      console.warn("Could not read save, starting fresh", e);
      await this.store.set(`${KEY}-unreadable-${Date.now()}`, text);
      return newGameState();
    }
  }

  /** Schedule a save; repeated calls within the debounce window are merged. */
  queue(state: GameState): void {
    this.latest = state;
    if (this.timer) return;
    this.timer = setTimeout(() => void this.flush(), this.debounceMs);
  }

  async flush(): Promise<void> {
    if (this.timer) clearTimeout(this.timer);
    this.timer = null;
    const s = this.latest;
    this.latest = null;
    if (!s) return;
    s.updatedAt = Date.now();
    await this.store.set(KEY, JSON.stringify(s));
  }

  async replace(state: GameState): Promise<void> {
    this.latest = state;
    await this.flush();
  }
}

export function exportSave(state: GameState, now = Date.now()): string {
  return JSON.stringify({ format: EXPORT_TAG, exportedAt: new Date(now).toISOString(), state }, null, 2);
}

/** Parses an exported save file. Throws with a player-readable message on failure. */
export function importSave(text: string): GameState {
  let data: unknown;
  try {
    data = JSON.parse(text);
  } catch {
    throw new Error(msg("That file isn't a save file"));
  }
  if (typeof data !== "object" || data === null || (data as { format?: unknown }).format !== EXPORT_TAG) {
    throw new Error(msg("That file isn't a Tidemend save"));
  }
  return parseState((data as { state?: unknown }).state);
}
