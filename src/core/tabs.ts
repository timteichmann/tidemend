// SPDX-FileCopyrightText: 2026 Tim Teichmann
// SPDX-License-Identifier: AGPL-3.0-only
/**
 * One tab plays at a time. Every tab holds the whole town and saves all of
 * it, so two at once would overwrite each other's progress. The newest tab
 * takes over: it asks the one playing to save and let go, and takes the game
 * from one that doesn't answer (a tab the browser has frozen).
 */
import type { KeyValueStore } from "./storage";

const NAME = "tidemend-game";
/** How long the other tab has to save and let go. */
const WAIT_MS = 1500;

/** A store that stops writing once `open` is false: another tab has the game. */
export class GatedStore implements KeyValueStore {
  open = true;
  constructor(private store: KeyValueStore) {}

  get(key: string): Promise<string | undefined> {
    return this.store.get(key);
  }

  async set(key: string, value: string): Promise<void> {
    if (this.open) await this.store.set(key, value);
  }
}

export interface TabCallbacks {
  /** Another tab asks for the game: save everything. */
  save(): Promise<void>;
  /** The game is another tab's now: write nothing any more. Called once. */
  lost(): void;
}

/**
 * Take the game for this tab; resolves when it may load the save. Where the
 * browser has no locks it resolves at once, and tabs aren't told apart.
 */
export async function claimGame(on: TabCallbacks, waitMs = WAIT_MS): Promise<void> {
  if (typeof navigator === "undefined" || !navigator.locks || typeof BroadcastChannel === "undefined") return;
  let release = () => {};
  let gone = false;
  const lose = () => {
    if (gone) return;
    gone = true;
    on.lost();
  };
  /** Resolves when the lock is held; it is then kept until `release`, or until another tab steals it. */
  const hold = (options: LockOptions) => new Promise<void>((resolve, reject) => {
    let held = false;
    navigator.locks.request(NAME, options, () => {
      held = true;
      resolve();
      return new Promise<void>((r) => (release = r));
    }).catch((e: unknown) => (held ? lose() : reject(e)));
  });

  const channel = new BroadcastChannel(NAME);
  channel.postMessage("let go");
  const patience = new AbortController();
  const timer = setTimeout(() => patience.abort(), waitMs);
  try {
    await hold({ signal: patience.signal });
  } catch {
    try {
      await hold({ steal: true });
    } catch {
      // Locks are blocked here (a page opened from a file): play without.
      channel.close();
      return;
    }
  } finally {
    clearTimeout(timer);
  }
  channel.onmessage = async () => {
    channel.close();
    try {
      await on.save();
    } finally {
      lose();
      release();
    }
  };
}
