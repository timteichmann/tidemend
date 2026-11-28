// SPDX-FileCopyrightText: 2026 Tim Teichmann
// SPDX-License-Identifier: AGPL-3.0-only
/**
 * Browser fullscreen. Chrome, Firefox and Samsung Internet on Android support
 * it, as does Safari on iPad (prefixed). Safari on iPhone does not; there the
 * menu hides the option ("Add to Home Screen" gives a similar result).
 */
type Doc = Document & { webkitFullscreenEnabled?: boolean; webkitFullscreenElement?: Element | null; webkitExitFullscreen?: () => void };
type El = HTMLElement & { webkitRequestFullscreen?: () => void };

function doc(): Doc | null {
  return typeof document === "undefined" ? null : (document as Doc);
}

export function canFullscreen(): boolean {
  const d = doc();
  return !!d && !!(d.fullscreenEnabled ?? d.webkitFullscreenEnabled);
}

export function isFullscreen(): boolean {
  const d = doc();
  return !!d && !!(d.fullscreenElement ?? d.webkitFullscreenElement);
}

/** Enter or leave fullscreen. Must be called from a user gesture (a tap). */
export async function toggleFullscreen(): Promise<void> {
  const d = doc();
  if (!d) return;
  try {
    if (isFullscreen()) {
      if (d.exitFullscreen) await d.exitFullscreen();
      else d.webkitExitFullscreen?.();
      return;
    }
    const el = d.documentElement as El;
    if (el.requestFullscreen) await el.requestFullscreen({ navigationUI: "hide" });
    else el.webkitRequestFullscreen?.();
    // Keep portrait where the browser allows it; ignored elsewhere.
    const orientation = screen.orientation as ScreenOrientation & { lock?: (o: string) => Promise<void> };
    await orientation.lock?.("portrait").catch(() => {});
  } catch {
    // Refused by the browser (e.g. not triggered by a tap); nothing to do.
  }
}

/** Call `fn` whenever fullscreen is entered or left; returns an unsubscribe function. */
export function onFullscreenChange(fn: () => void): () => void {
  const d = doc();
  if (!d?.addEventListener) return () => {};
  d.addEventListener("fullscreenchange", fn);
  d.addEventListener("webkitfullscreenchange", fn);
  return () => {
    d.removeEventListener("fullscreenchange", fn);
    d.removeEventListener("webkitfullscreenchange", fn);
  };
}
