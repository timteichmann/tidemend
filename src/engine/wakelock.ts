// SPDX-FileCopyrightText: 2026 Tim Teichmann
// SPDX-License-Identifier: AGPL-3.0-only
/**
 * Keeps the screen on while the game is showing (Screen Wake Lock API), so a
 * phone doesn't dim and lock while someone thinks over a puzzle. The browser
 * drops the lock whenever the tab is hidden, so it is asked for again each
 * time the game comes back. Browsers without the API just keep their usual
 * screen timeout.
 */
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
  void request();
  document.addEventListener("visibilitychange", () => void request());
  // Some browsers only grant the lock after the player has interacted with the page.
  window.addEventListener("pointerdown", () => void request());
}
