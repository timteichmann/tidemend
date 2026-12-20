// SPDX-FileCopyrightText: 2026 Tim Teichmann
// SPDX-License-Identifier: AGPL-3.0-only
/**
 * What every trade's screen shares: its saved state, the buttons (the top
 * bar's first), the reward icons and counters, laying out again when the
 * display is resized, and saving.
 */
import type { Game } from "../core/game";
import type { Bundle, ResourceId } from "../core/resources";
import { audio } from "../engine/audio";
import type { Gfx } from "../engine/gfx";
import type { Scene } from "../engine/scene";
import { t } from "../engine/i18n";
import { Button, ButtonGroup, type ButtonOpts, undoIcon } from "../engine/ui";
import { Rewards, type RewardStyle } from "./rewards";
import { storeTrade } from "./stage";
import { sideButtons, tradeFrame, type TradeFrame } from "./frame";
import * as topBar from "./topbar";

export abstract class TradeScene<S> implements Scene {
  protected ui = new ButtonGroup();
  protected rewards: Rewards;
  private unsubscribe: (() => void) | null = null;
  /** Where the card, the puzzle and the hint go on this screen (see frame.ts); set before each layout. */
  protected frame: TradeFrame;

  /** `s`: the trade's state (see loadTrade); `shown`: the resources the top bar counts. */
  constructor(protected game: Game, protected readonly tradeId: string, protected s: S, shown: readonly ResourceId[], style?: RewardStyle) {
    this.rewards = new Rewards(game, tradeId, shown, style);
    this.frame = this.makeFrame();
  }

  enter(): void {
    this.relayout();
    this.unsubscribe = this.game.display.onResize(() => this.relayout());
  }

  /** The frame and then the trade's own layout, for the display's size now. */
  protected relayout(): void {
    this.frame = this.makeFrame();
    this.layout();
  }

  private makeFrame(): TradeFrame {
    const { w, h } = this.game.display;
    return tradeFrame(w, h, ...this.frameSpec());
  }

  /** The trade's portrait card top, card height and foot strip height (see tradeFrame). */
  protected frameSpec(): [cardY: number, cardH: number, foot: number] {
    return [22, 32, 38];
  }

  exit(): void {
    this.unsubscribe?.();
  }

  abstract update(dt: number): void;
  abstract draw(g: Gfx): void;

  /** Lay the screen out for the display's size. */
  protected abstract layout(): void;

  /** Take the buttons away but the top bar's: call first when laying out. */
  protected resetButtons(): void {
    this.ui.clear();
    topBar.addButtons(this.ui, this.game, this.tradeId);
  }

  /** Equal buttons spread evenly along the foot of the screen; in landscape stacked down the side column's foot. */
  protected addFootButtons(buttons: readonly [label: string, act: () => void, opts?: ButtonOpts][]): void {
    if (this.frame.side) {
      const boxes = sideButtons(this.frame, buttons.length, buttons.map(([label]) => label));
      buttons.forEach(([label, act, opts], k) => {
        const b = boxes[k]!;
        this.ui.add(new Button(b.x, b.y, b.w, b.h, label, act, opts));
      });
      return;
    }
    const { w, h } = this.game.display;
    const bw = 52;
    const gap = Math.floor((w - buttons.length * bw) / (buttons.length + 1));
    buttons.forEach(([label, act, opts], k) => this.ui.add(new Button(gap * (k + 1) + bw * k, h - 19, bw, 14, label, act, opts)));
  }

  /** Undo, Restart and Hint along the foot of the screen, as most puzzles have them. */
  protected addPlayButtons(undo: () => void, restart: () => void, hint: () => void): void {
    this.addFootButtons([
      [t("Undo"), undo, { icon: undoIcon }],
      [t("Restart"), restart],
      [t("Hint"), hint, { style: "primary" }],
    ]);
  }

  /** Tell the player why that can't be done. */
  protected refuse(why: string): void {
    this.game.toasts.show(why);
    audio.sfx("invalid");
  }

  protected persist(): void {
    storeTrade(this.game, this.tradeId, this.s);
    this.game.save();
  }

  /** Grant the reward of a puzzle that was saved finished, and save its next one. */
  protected handIn(reward: Bundle | null): void {
    if (reward) this.game.grant(reward);
    this.persist();
  }
}
