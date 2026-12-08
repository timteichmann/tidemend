// SPDX-FileCopyrightText: 2026 Tim Teichmann
// SPDX-License-Identifier: AGPL-3.0-only
/**
 * Keeps the screen on while the game is showing (Screen Wake Lock API), so a
 * phone doesn't dim and lock while someone thinks over a puzzle. The browser
 * drops the lock whenever the tab is hidden, so it is asked for again each
 * time the game comes back. Browsers without the API just keep their usual
 * screen timeout. The battery saver (battery.ts) lets the screen dim after a
 * couple of minutes without input.
 */
import { batterySaverOn, onBatterySaver } from "./battery";

export function keepScreenOn(): void {
  if (typeof navigator === "undefined" || !("wakeLock" in navigator)) return;
  let lock: WakeLockSentinel | null = null;
  let asking = false;
  const request = async () => {
    if (document.visibilityState !== "visible" || (lock && !lock.released) || asking) return;
    asking = true;
    try {
      lock = await navigator.wakeLock.request("screen");
    } catch {
      // Refused, e.g. in battery saver mode or without a user gesture yet; the next try may work.
    } finally {
      asking = false;
    }
  };
  // With the battery saver on (battery.ts), the lock is let go after a while without input, so the
  // phone dims and locks on its own timeout; the next touch takes it again.
  let idle: ReturnType<typeof setTimeout> | null = null;
  const release = () => {
    idle = null;
    if (!batterySaverOn() || !lock) return;
    void lock.release().catch(() => {});
    lock = null;
  };
  const touched = () => {
    if (idle !== null) clearTimeout(idle);
    idle = batterySaverOn() ? setTimeout(release, IDLE_MS) : null;
    void request();
  };
  touched();
  document.addEventListener("visibilitychange", () => void request());
  // Some browsers only grant the lock after the player has interacted with the page.
  for (const type of ["pointerdown", "keydown"]) window.addEventListener(type, touched, { capture: true, passive: true });
  onBatterySaver(touched);
}

/** With the battery saver on: how long without input before the screen may dim. */
const IDLE_MS = 2 * 60 * 1000;
