// SPDX-FileCopyrightText: 2026 Tim Teichmann
// SPDX-License-Identifier: AGPL-3.0-only
/** Shared context handed to every scene: state, saving, navigation and toasts. */
import { audio } from "../engine/audio";
import type { Display } from "../engine/display";
import type { Scene, SceneManager } from "../engine/scene";
import type { Toasts } from "../engine/ui";
import { Guide } from "../menu/guide";
import { Menu } from "../menu/menu";
import { grant } from "./economy";
import { PlayStats } from "./playstats";
import type { Bundle } from "./resources";
import type { SaveManager } from "./saves";
import type { GameState } from "./state";
import { withPerks } from "./works";

export class Game {
  /** The game menu, shown over any scene. Route pointer input through it. */
  readonly menu: Menu;
  /** Trade introductions, shown over the trade under the menu (see menu/guide.ts). */
  readonly guide: Guide;
  /** The trade on screen, or null in town. */
  trade: string | null = null;
  /** Active play time and payouts per trade, for balancing (see playstats.ts). */
  readonly stats = new PlayStats(__APP_VERSION__);

  constructor(
    public state: GameState,
    readonly display: Display,
    readonly scenes: SceneManager,
    readonly toasts: Toasts,
    readonly saves: SaveManager,
    private townFactory: (game: Game) => Scene,
    private tradeFactory: (game: Game, id: string) => Scene | null,
  ) {
    this.guide = new Guide(this, scenes);
    this.menu = new Menu(this, this.guide);
  }

  /** Persist soon (debounced). Call after every meaningful change. */
  save(): void {
    this.saves.queue(this.state);
  }

  /**
   * Pay out a trade's reward, with the perks of finished Cove Works added.
   * Returns what was actually granted, for the trade to show.
   */
  grant(b: Bundle): Bundle {
    const got = withPerks(this.state, b);
    grant(this.state.resources, got);
    this.stats.payout(b, got);
    this.save();
    return got;
  }

  /** Grant a gift that is no trade's payout (a beach find, a keeper's thanks): no perks, no play stats. */
  gift(b: Bundle): void {
    grant(this.state.resources, b);
    this.save();
  }

  goTown(): void {
    this.stats.setTrade(null);
    this.trade = null;
    this.guide.close(false);
    audio.setTheme("town");
    this.scenes.go(this.townFactory(this));
  }

  openTrade(id: string): void {
    // Set first: a trade may pay out while it is built (a puzzle solved before the app was closed).
    const was = this.stats.trade;
    this.stats.setTrade(id);
    const s = this.tradeFactory(this, id);
    if (!s) {
      this.stats.setTrade(was);
      return;
    }
    audio.setTheme(id);
    this.trade = id;
    // An introduction still open belongs to the screen being left.
    this.guide.close(false);
    this.scenes.go(s);
    // The keeper explains the trade the first time it is opened.
    this.guide.openFirstTime(id);
  }

  async replaceState(s: GameState): Promise<void> {
    this.state = s;
    await this.saves.replace(s);
    this.goTown();
  }
}
