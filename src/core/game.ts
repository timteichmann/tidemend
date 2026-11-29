// SPDX-FileCopyrightText: 2026 Tim Teichmann
// SPDX-License-Identifier: AGPL-3.0-only
/** Shared context handed to every scene: state, saving, navigation and toasts. */
import { audio } from "../engine/audio";
import type { Display } from "../engine/display";
import type { Scene, SceneManager } from "../engine/scene";
import type { Toasts } from "../engine/ui";
import { Menu } from "../menu/menu";
import { grant } from "./economy";
import type { Bundle } from "./resources";
import type { SaveManager } from "./saves";
import type { GameState } from "./state";
import { withPerks } from "./works";

export class Game {
  /** The game menu, shown over any scene. Route pointer input through it. */
  readonly menu: Menu;

  constructor(
    public state: GameState,
    readonly display: Display,
    readonly scenes: SceneManager,
    readonly toasts: Toasts,
    readonly saves: SaveManager,
    private townFactory: (game: Game) => Scene,
    private tradeFactory: (game: Game, id: string) => Scene | null,
  ) {
    this.menu = new Menu(this, scenes);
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
    this.save();
    return got;
  }

  goTown(): void {
    audio.setTheme("town");
    this.scenes.go(this.townFactory(this));
  }

  openTrade(id: string): void {
    const s = this.tradeFactory(this, id);
    if (!s) return;
    audio.setTheme(id);
    this.scenes.go(s);
  }

  async replaceState(s: GameState): Promise<void> {
    this.state = s;
    await this.saves.replace(s);
    this.goTown();
  }
}
