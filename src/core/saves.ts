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
  /** Counts the writes, to tell whether a newer one has started. */
  private writes = 0;
  private failing = false;
  /** The stored save's text if `load` could not read it and started a new town. */
  unreadable: string | null = null;
  /** Called when saving starts to fail; it is tried again until it works. */
  onProblem: (() => void) | null = null;
  /** Called after each save that worked. */
  onSaved: ((state: GameState) => void) | null = null;

  constructor(
    private store: KeyValueStore,
    private debounceMs = 400,
    private retryMs = 5000,
  ) {}

  async load(): Promise<GameState> {
    const text = await this.store.get(KEY);
    if (!text) return newGameState();
    try {
      return parseState(JSON.parse(text));
    } catch (e) {
      // Keep the unreadable save around instead of silently destroying it.
      console.warn("Could not read save, starting fresh", e);
      this.unreadable = text;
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

  /** Save what is queued now. Never rejects: a failed write is queued again. */
  async flush(): Promise<void> {
    if (this.timer) clearTimeout(this.timer);
    this.timer = null;
    const s = this.latest;
    this.latest = null;
    if (!s) return;
    s.updatedAt = Date.now();
    const write = ++this.writes;
    try {
      await this.store.set(KEY, JSON.stringify(s));
      this.failing = false;
      this.onSaved?.(s);
    } catch (e) {
      console.warn("Could not save, trying again", e);
      // A newer write has a newer state, maybe another town's: leave it to that one.
      if (write === this.writes) {
        this.latest ??= s;
        this.timer ??= setTimeout(() => void this.flush(), this.retryMs);
      }
      if (!this.failing) this.onProblem?.();
      this.failing = true;
    }
  }

  async replace(state: GameState): Promise<void> {
    this.latest = state;
    await this.flush();
  }
}

export function exportSave(state: GameState, now = Date.now()): string {
  return JSON.stringify({ format: EXPORT_TAG, exportedAt: new Date(now).toISOString(), state }, null, 2);
}

/**
 * An unreadable save as a file to keep. As long as it is JSON at all it is a
 * proper save file, so a version of the game that can read it can import it.
 */
export function exportUnreadable(text: string, now = Date.now()): string {
  try {
    const state: unknown = JSON.parse(text);
    return JSON.stringify({ format: EXPORT_TAG, exportedAt: new Date(now).toISOString(), state }, null, 2);
  } catch {
    return text;
  }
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
