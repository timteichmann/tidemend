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
import { LOGICAL_W, MIN_H, boardZoom, type Point } from "../engine/display";
import type { PaletteKey } from "../engine/palette";
import type { Scene } from "../engine/scene";
import { t } from "../engine/i18n";
import { Button, ButtonGroup, type ButtonOpts, undoIcon } from "../engine/ui";
import { Rewards, type RewardStyle } from "./rewards";
import { storeTrade } from "./stage";
import { MAX_ZOOM, buttonNeeds, footButtons, tradeFrame, zoomFrame, zoomUpright, type TradeFrame } from "./frame";
import * as topBar from "./topbar";

export abstract class TradeScene<S> implements Scene {
  protected ui = new ButtonGroup();
  protected rewards: Rewards;
  private unsubscribe: (() => void) | null = null;
  /** Where the card, the puzzle and the hint go on this screen (see frame.ts); set before each layout. */
  protected frame: TradeFrame;
  /**
   * Where the screen has room for more than the play area (see
   * boardSize), it is drawn larger: as large as fits with each of its pixels
   * the same whole number of device pixels (see boardZoom), so the zoom may
   * be a fraction, e.g. 7/6 where a logical pixel is 6 device pixels. `board` is the frame as the play area sees it then:
   * lay the puzzle out and draw it in that, inside `zoomed`, and take taps
   * there through `toBoard`. Unzoomed, `board` is `frame` itself.
   *
   * Upright the card and the foot strip keep their size and what lies
   * between them (see zoomSpan) is zoomed about the span's top: down to
   * there, and up from the foot, a trade's upright layout holds as it is.
   */
  protected zoom = 1;
  /** How far down the screen the zoomed play area's row 0 is: 0 on its side, above the screen upright. */
  private zoomY = 0;
  protected board: TradeFrame;

  /** `s`: the trade's state (see loadTrade); `shown`: the resources the top bar counts. */
  /** Made for a lesson (see menu/lessons.ts): never saved, even after the lesson is over. */
  protected readonly practice: boolean;

  constructor(protected game: Game, protected readonly tradeId: string, protected s: S, shown: readonly ResourceId[], style?: RewardStyle) {
    this.practice = game.practice;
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
    const d = this.game.display;
    let fit = 1;
    const span = F.side ? null : this.zoomSpan();
    if (span) fit = Math.min(F.w / LOGICAL_W, (F.h - span.top - span.foot) / span.need);
    else {
      const need = this.boardSize();
      const room = this.zoomRoom();
      if (need) fit = Math.min(room.w / need.w, room.h / need.h);
    }
    // (Stand-in displays in tests have no scale: whole-number zooms there.)
    const z = boardZoom(fit, d.scale || 1, MAX_ZOOM);
    this.zoom = z.zoom;
    d.setResolution?.(z.res);
    this.zoomY = span ? span.top * (1 - this.zoom) : 0;
    this.board = span ? zoomUpright(F, this.zoom, span.top, span.foot) : zoomFrame(F, this.zoom);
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

  /**
   * Upright: the part of the screen that is zoomed, from `top` down to
   * `foot` above the bottom, and how tall it is at the design size
   * (180 x 320), which every upright layout fits.
   */
  protected zoomSpan(): { top: number; foot: number; need: number } {
    const F = this.frame;
    const foot = F.h - F.foot;
    return { top: F.top, foot, need: MIN_H - F.top - foot };
  }

  /** On its side, the room the zoom is measured against: the play area, or more for a trade that does without the side column. */
  protected zoomRoom(): { w: number; h: number } {
    return this.frame.play;
  }

  /** Draw the play area's part of the screen: zoomed if it is, on a Gfx the board's size. */
  protected zoomed(g: Gfx, fn: (g: Gfx) => void): void {
    const z = this.zoom;
    if (z === 1) return fn(g);
    g.ctx.save();
    if (this.zoomY) g.ctx.translate(0, this.zoomY);
    g.ctx.scale(z, z);
    try {
      // Big enough to reach the screen's edges when they aren't a whole number of zoomed pixels away.
      fn(new Gfx(g.ctx, Math.ceil(g.w / z), this.frame.side ? Math.ceil(g.h / z) : this.board.h));
    } finally {
      g.ctx.restore();
    }
  }

  /** A point on the screen as the zoomed play area sees it. */
  protected toBoard(p: Point): Point {
    return this.zoom === 1 ? p : { x: p.x / this.zoom, y: (p.y - this.zoomY) / this.zoom };
  }

  /** A word floating up from a spot in the play area (zoomed or not): it floats on the screen, over the top bar too. */
  protected float(text: string, x: number, y: number, color: PaletteKey, scale?: number): void {
    const s = this.toScreen({ x, y });
    this.rewards.floaters.say(text, s.x, s.y, color, scale);
  }

  /** A point in the zoomed play area on the screen. */
  protected toScreen(p: Point): Point {
    return this.zoom === 1 ? p : { x: p.x * this.zoom, y: p.y * this.zoom + this.zoomY };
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
    this.game.display.setResolution?.(1);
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

  /** The foot buttons, where every trade has them (see footButtons). */
  protected addFootButtons(buttons: readonly [label: string, act: () => void, opts?: ButtonOpts][]): void {
    const boxes = footButtons(this.frame, buttons.length, buttons.map(([label, , opts]) => buttonNeeds(label, !!opts?.icon)));
    buttons.forEach(([label, act, opts], k) => {
      const b = boxes[k]!;
      this.ui.add(new Button(b.x, b.y, b.w, b.h, label, act, opts));
    });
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

  /** The puzzle as it stands, for a lesson to watch (see trades/lesson.ts). */
  get lessonState(): S {
    return this.s;
  }

  /** A rect in the (zoomed) play area on the screen, for a lesson's cues. */
  screenRect(r: { x: number; y: number; w: number; h: number }): { x: number; y: number; w: number; h: number } {
    const z = this.zoom;
    return z === 1 ? r : { x: r.x * z, y: r.y * z + this.zoomY, w: r.w * z, h: r.h * z };
  }

  /** On its side, the room in the side column for a lesson's box (see menu/lessons.ts); null upright. */
  lessonSide(): { x: number; y: number; w: number; h: number } | null {
    const s = this.frame.side;
    return s ? { x: s.x + 4, y: s.y + 3, w: s.w - 9, h: s.h - 7 } : null;
  }

  /** All its buttons, for a lesson's box to keep clear of (see menu/lessons.ts). */
  lessonButtons(): { x: number; y: number; w: number; h: number }[] {
    return this.ui.buttons.map((b) => ({ x: b.x, y: b.y, w: b.w, h: b.h }));
  }

  /** The buttons by label, for a lesson's cues. */
  buttonRect(label: string): { x: number; y: number; w: number; h: number } | null {
    const b = this.ui.buttons.find((k) => k.label === label);
    return b ? { x: b.x, y: b.y, w: b.w, h: b.h } : null;
  }

  protected persist(): void {
    // A lesson's scene, once the lesson is over, must not write into the real state.
    if (this.practice && !this.game.practice) return;
    storeTrade(this.game, this.tradeId, this.s);
    this.game.save();
  }

  /** Grant the reward of a puzzle that was saved finished, and save its next one. */
  protected handIn(reward: Bundle | null): void {
    if (reward) this.game.grant(reward);
    this.persist();
  }
}
