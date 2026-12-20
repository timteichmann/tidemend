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
import { Gfx } from "../engine/gfx";
import type { Point } from "../engine/display";
import type { PaletteKey } from "../engine/palette";
import type { Scene } from "../engine/scene";
import { t } from "../engine/i18n";
import { Button, ButtonGroup, type ButtonOpts, undoIcon } from "../engine/ui";
import { Rewards, type RewardStyle } from "./rewards";
import { storeTrade } from "./stage";
import { MAX_ZOOM, sideButtons, tradeFrame, zoomFrame, type TradeFrame } from "./frame";
import * as topBar from "./topbar";

export abstract class TradeScene<S> implements Scene {
  protected ui = new ButtonGroup();
  protected rewards: Rewards;
  private unsubscribe: (() => void) | null = null;
  /** Where the card, the puzzle and the hint go on this screen (see frame.ts); set before each layout. */
  protected frame: TradeFrame;
  /**
   * On its side, where the screen has room for the play area two or three
   * times over (see boardSize), it is drawn that many times larger, whole
   * pixels to a pixel. `board` is the frame as the play area sees it then:
   * lay the puzzle out and draw it in that, inside `zoomed`, and take taps
   * there through `toBoard`. Unzoomed, `board` is `frame` itself.
   */
  protected zoom = 1;
  protected board: TradeFrame;

  /** `s`: the trade's state (see loadTrade); `shown`: the resources the top bar counts. */
  constructor(protected game: Game, protected readonly tradeId: string, protected s: S, shown: readonly ResourceId[], style?: RewardStyle) {
    this.rewards = new Rewards(game, tradeId, shown, style);
    this.frame = this.makeFrame();
    this.board = this.frame;
  }

  enter(): void {
    this.relayout();
    this.unsubscribe = this.game.display.onResize(() => this.relayout());
  }

  /** The frame and then the trade's own layout, for the display's size now. */
  protected relayout(): void {
    this.frame = this.makeFrame();
    const F = this.frame;
    const need = F.side ? this.boardSize() : null;
    const room = this.zoomRoom();
    this.zoom = need ? Math.max(1, Math.min(MAX_ZOOM, Math.floor(Math.min(room.w / need.w, room.h / need.h)))) : 1;
    this.board = zoomFrame(F, this.zoom);
    this.layout();
  }

  /**
   * The least room the trade's play area needs on its side, in its own
   * pixels, to zoom it as many whole times as fit; null: never zoomed.
   * Usually MIN_PLAY: every landscape layout fits the smallest screen.
   */
  protected boardSize(): { w: number; h: number } | null {
    return null;
  }

  /** The room the zoom is measured against: the play area, or more for a trade that does without the side column. */
  protected zoomRoom(): { w: number; h: number } {
    return this.frame.play;
  }

  /** Draw the play area's part of the screen: zoomed if it is, on a Gfx the board's size. */
  protected zoomed(g: Gfx, fn: (g: Gfx) => void): void {
    const z = this.zoom;
    if (z === 1) return fn(g);
    g.ctx.save();
    g.ctx.scale(z, z);
    try {
      // Big enough to reach the screen's edges when they aren't a whole number of zoomed pixels away.
      fn(new Gfx(g.ctx, Math.ceil(g.w / z), Math.ceil(g.h / z)));
    } finally {
      g.ctx.restore();
    }
  }

  /** A point on the screen as the zoomed play area sees it. */
  protected toBoard(p: Point): Point {
    return this.zoom === 1 ? p : { x: p.x / this.zoom, y: p.y / this.zoom };
  }

  /** A word floating up from a spot in the play area (zoomed or not): it floats on the screen, over the top bar too. */
  protected float(text: string, x: number, y: number, color: PaletteKey, scale?: number): void {
    const s = this.toScreen({ x, y });
    this.rewards.floaters.say(text, s.x, s.y, color, scale);
  }

  /** A point in the zoomed play area on the screen. */
  protected toScreen(p: Point): Point {
    return this.zoom === 1 ? p : { x: p.x * this.zoom, y: p.y * this.zoom };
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
