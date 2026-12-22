// SPDX-FileCopyrightText: 2026 Tim Teichmann
// SPDX-License-Identifier: AGPL-3.0-only
/**
 * The system's way back (Android's edge swipe or back button, a browser's
 * back) leads from a trade to town, and only from town out of the game.
 *
 * Browsers deliver it as a step back in the page's history, so while a trade
 * is open the history holds one entry more than in town. Leaving a trade by
 * its "< Town" button takes that entry away again; otherwise the next swipe
 * in town would seem to do nothing.
 */

/** What of the browser's `window` is needed (tests stand in for it). */
export interface BackWindow {
  history: Pick<History, "state" | "pushState" | "back">;
  addEventListener(type: "popstate", fn: () => void): void;
}

const ENTRY = "tidemend:trade";

export class BackGesture {
  /** Stepping back ourselves: the step lands a moment later, and nothing may be pushed until then. */
  private stepping = false;

  /** `inTrade`: a trade is on screen. `leave`: take the player to town. */
  constructor(private win: BackWindow, private inTrade: () => boolean, private leave: () => void) {
    win.addEventListener("popstate", () => {
      const own = this.stepping;
      this.stepping = false;
      // The player's own step back out of a trade's entry; otherwise only the history is put right.
      if (!own && !this.onEntry && this.inTrade()) this.leave();
      else this.sync();
    });
    // Reloaded inside a trade: the game starts in town, the entry is left over.
    this.sync();
  }

  private get onEntry(): boolean {
    return this.win.history.state === ENTRY;
  }

  /** Bring the history in step with the screen; call whenever a trade is opened or left. */
  sync(): void {
    if (this.stepping || this.inTrade() === this.onEntry) return;
    if (this.inTrade()) this.win.history.pushState(ENTRY, "");
    else {
      this.stepping = true;
      this.win.history.back();
    }
  }
}
