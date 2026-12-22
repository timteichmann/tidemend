// SPDX-FileCopyrightText: 2026 Tim Teichmann
// SPDX-License-Identifier: AGPL-3.0-only
/** Shared context handed to every scene: state, saving, navigation and toasts. */
import { t } from "../engine/i18n";
import { audio } from "../engine/audio";
import type { Display } from "../engine/display";
import type { Scene, SceneManager } from "../engine/scene";
import type { Toasts } from "../engine/ui";
import { Guide } from "../menu/guide";
import { celebrateMastery } from "../menu/mastery";
import { Menu } from "../menu/menu";
import { dealAnew, levelChanged } from "../trades/stage";
import { addBundle, bundleSize, grant } from "./economy";
import { giftHelp } from "./gift";
import { countSolve } from "./mastery";
import { PlayStats } from "./playstats";
import type { Bundle } from "./resources";
import type { SaveManager } from "./saves";
import { unlockAll } from "./stages";
import type { GameState } from "./state";
import { solveTide } from "./tide";
import { withPerks } from "./works";

export class Game {
  /** The game menu, shown over any scene. Route pointer input through it. */
  readonly menu: Menu;
  /** Trade introductions, shown over the trade under the menu (see menu/guide.ts). */
  readonly guide: Guide;
  /** The trade on screen, or null in town. */
  trade: string | null = null;
  /**
   * The part of the trade on show, for trades made of several (the Tavern's
   * tables): its own introduction is told (see TradeDef.lessons). Set by the
   * trade's scene; null for the trade as a whole.
   */
  tradeTopic: string | null = null;
  /** The trade being played for the tide puzzle (see core/tide.ts), or null. */
  tideTrade: string | null = null;
  /**
   * A lesson is being played (see menu/lessons.ts): `state` is a copy of the
   * real one, thrown away afterwards. Nothing is saved, and payouts count
   * towards nothing.
   */
  practice = false;
  /** Called when a trade has been opened or left (see core/back.ts). */
  onTrade: (() => void) | null = null;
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
    if (this.practice) return;
    this.saves.queue(this.state);
  }

  /**
   * Pay out a trade's reward, with the perks of finished Cove Works added.
   * Returns what was actually granted, for the trade to show.
   */
  grant(b: Bundle, finished = true): Bundle {
    const got = withPerks(this.state, b);
    if (this.practice) {
      grant(this.state.resources, got);
      return got;
    }
    // The tide puzzle's first payout for a finished puzzle comes twice over.
    if (finished && this.tideTrade && this.stats.trade === this.tideTrade && solveTide(this.state.daily.tide)) {
      addBundle(got, b);
      this.toasts.show(t("Tide puzzle solved: double pay!"));
    }
    // After the first mend, a little of what the next one lacks.
    if (finished && this.stats.trade) {
      const help = giftHelp(this.state, this.stats.trade, got);
      if (bundleSize(help)) {
        addBundle(got, help);
        this.toasts.show(t("A little extra from Auntie Marrow"));
      }
    }
    grant(this.state.resources, got);
    this.stats.payout(b, got);
    // A finished puzzle counts towards the trade's mastery.
    const tier = finished && this.stats.trade ? countSolve(this.state, this.stats.trade) : 0;
    this.save();
    if (tier) celebrateMastery(this, this.stats.trade!, tier);
    return got;
  }

  /** Grant a gift that is no trade's payout (a beach find, a keeper's thanks): no perks, no play stats. */
  gift(b: Bundle): void {
    if (this.practice) return;
    grant(this.state.resources, b);
    this.save();
  }

  goTown(): void {
    this.guide.lessons.drop();
    this.stats.setTrade(null);
    this.trade = null;
    this.tradeTopic = null;
    this.tideTrade = null;
    this.guide.close(false);
    audio.setTheme("town");
    this.scenes.go(this.townFactory(this));
    this.onTrade?.();
  }

  /** Open a trade; with `tide`, to play today's tide puzzle in it. */
  openTrade(id: string, tide = false): void {
    // Set first: a trade may pay out while it is built (a puzzle solved before the app was closed).
    const was = this.stats.trade;
    const wasTide = this.tideTrade;
    const wasTopic = this.tradeTopic;
    this.tradeTopic = null;
    this.stats.setTrade(id);
    this.tideTrade = tide ? id : null;
    if (!this.practice && levelChanged(this, id)) {
      // Another stage was picked: built once as it was, which pays a puzzle left finished, then set out anew.
      this.tradeFactory(this, id);
      dealAnew(this, id);
    }
    const s = this.tradeFactory(this, id);
    if (!s) {
      this.stats.setTrade(was);
      this.tideTrade = wasTide;
      this.tradeTopic = wasTopic;
      return;
    }
    audio.setTheme(id);
    this.trade = id;
    // An introduction still open belongs to the screen being left.
    this.guide.close(false);
    this.scenes.go(s);
    // The keeper teaches the trade the first time it is opened.
    this.guide.openFirstTime(id);
    this.onTrade?.();
  }

  /** Open every trade and stage at once (see stages.ts), note it in the save and show the town. */
  unlockAll(): void {
    // A lesson plays in a copy of the state: back to the real one first.
    this.guide.lessons.drop();
    unlockAll(this.state);
    this.state.unlockedAll = Date.now();
    this.save();
    this.goTown();
  }

  async replaceState(s: GameState): Promise<void> {
    this.guide.lessons.drop();
    this.state = s;
    await this.saves.replace(s);
    this.goTown();
  }
}
