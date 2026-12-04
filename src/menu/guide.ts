// SPDX-FileCopyrightText: 2026 Tim Teichmann
// SPDX-License-Identifier: AGPL-3.0-only
/**
 * A trade's introduction, told by the keeper of its building
 * (core/characters.ts) in a dialog box in the middle of the screen, in
 * large print beside the keeper's large portrait. It plays the first
 * time a trade is opened and can be heard again from the menu's HOW TO PLAY.
 *
 * Like the menu, the guide is drawn over whatever scene is showing and takes
 * all input while open; the scene underneath keeps running. Text types out
 * while the keeper talks; a tap on the box shows the rest of the page at
 * once, or turns to the next. With motion off, pages show whole and the
 * keeper keeps still.
 */
import { BIG_PORTRAIT_H, BIG_PORTRAIT_W, drawBigPortrait } from "../art/bigPortraits";
import { hostOf, type Character } from "../core/characters";
import type { Game } from "../core/game";
import { audio } from "../engine/audio";
import type { Point } from "../engine/display";
import { wrapText } from "../engine/font";
import { CalmClock } from "../engine/fx";
import type { Gfx } from "../engine/gfx";
import type { PointerHandler } from "../engine/input";
import { getMotion } from "../engine/motion";
import { Button, ButtonGroup } from "../engine/ui";
import { getTrade } from "../trades/registry";

/** Letters typed per second. */
const TYPE_RATE = 55;
/** Mouth movements per second while typing. */
const TALK_RATE = 7;
/** Seconds between blinks, and how long one lasts. */
const BLINK_EVERY = 3.4;
const BLINK_FOR = 0.15;
/** The text is printed at twice the font's size, for easy reading. */
const TEXT_SCALE = 2;
const LINE_H = 13;
/** The box's widest, and its margin to the screen's edges. */
const MAX_W = 196;
const MARGIN = 4;
const PAD = 7;
const HEAD_H = BIG_PORTRAIT_H + 10;
const FOOT_H = 23;

export class Guide implements PointerHandler {
  private trade: string | null = null;
  private host: Character | null = null;
  private pages: readonly string[] = [];
  private page = 0;
  /** Letters of the page typed so far. */
  private typed = 0;
  private talk = 0;
  private calm = new CalmClock();
  private ui = new ButtonGroup();
  private unsubscribe: (() => void)[] = [];
  /** A press on the box (not a button) turns the page when it is let go. */
  private pressedBox = false;

  /** `scenes` gets the input while the guide is closed. */
  constructor(private game: Game, private scenes: PointerHandler) {}

  get isOpen(): boolean {
    return this.trade !== null;
  }

  /** The trade has an introduction to tell. */
  has(tradeId: string): boolean {
    return !!getTrade(tradeId)?.intro?.length && !!hostOf(tradeId);
  }

  /** Tell the trade's introduction, if it has one. */
  open(tradeId: string): void {
    const trade = getTrade(tradeId);
    const host = hostOf(tradeId);
    if (!trade?.intro?.length || !host) return;
    this.scenes.pointerCancel();
    this.trade = tradeId;
    this.host = host;
    this.pages = trade.intro;
    this.unsubscribe = [this.game.display.onResize(() => this.layout())];
    this.turnTo(0);
  }

  /** Play the introduction once, the first time the trade is opened. */
  openFirstTime(tradeId: string): void {
    if (!this.game.state.seenGuides.includes(tradeId)) this.open(tradeId);
  }

  /** Put the guide away; `seen` counts the introduction as heard. */
  close(seen = true): void {
    if (!this.trade) return;
    if (seen && !this.game.state.seenGuides.includes(this.trade)) {
      this.game.state.seenGuides.push(this.trade);
      this.game.save();
    }
    for (const off of this.unsubscribe) off();
    this.unsubscribe = [];
    this.trade = null;
    this.host = null;
    this.ui.clear();
  }

  private turnTo(page: number): void {
    this.page = page;
    this.typed = getMotion() === "off" ? Infinity : 0;
    this.talk = 0;
    this.layout();
  }

  private next(): void {
    audio.sfx("tap");
    if (this.page + 1 < this.pages.length) this.turnTo(this.page + 1);
    else this.close();
  }

  private back(): void {
    audio.sfx("tap");
    if (this.page > 0) this.turnTo(this.page - 1);
  }

  /** The current page is typed out in full. */
  private get done(): boolean {
    return this.typed >= (this.pages[this.page]?.length ?? 0);
  }

  // ---- layout ----

  private box() {
    const { w, h } = this.game.display;
    const bw = Math.min(MAX_W, w - 2 * MARGIN);
    const lines = Math.max(...this.pages.map((p) => this.wrap(p, bw).length));
    const bh = HEAD_H + lines * LINE_H + 6 + FOOT_H;
    return { x: Math.floor((w - bw) / 2), y: Math.floor((h - bh) / 2), w: bw, h: bh };
  }

  private wrap(text: string, bw: number): string[] {
    return wrapText(text, Math.floor((bw - 2 * PAD) / TEXT_SCALE));
  }

  private layout(): void {
    this.ui.clear();
    if (!this.isOpen) return;
    const r = this.box();
    const by = r.y + r.h - FOOT_H + 3;
    const last = this.page + 1 >= this.pages.length;
    this.ui.add(new Button(r.x + r.w - 19, r.y + 6, 13, 13, "X", () => this.close()));
    if (this.page > 0) this.ui.add(new Button(r.x + PAD, by, 44, 15, "BACK", () => this.back()));
    this.ui.add(new Button(r.x + r.w - PAD - 56, by, 56, 15, last ? "LET'S GO" : "NEXT", () => this.next(), { style: "primary" }));
  }

  // ---- input: the open guide takes everything, otherwise the scene gets it ----

  pointerDown(p: Point): void {
    if (!this.isOpen) return this.scenes.pointerDown(p);
    const r = this.box();
    this.pressedBox = !this.ui.down(p) && p.x >= r.x && p.x < r.x + r.w && p.y >= r.y && p.y < r.y + r.h;
  }

  pointerMove(p: Point): void {
    if (this.isOpen) this.ui.move(p);
    else this.scenes.pointerMove(p);
  }

  pointerUp(p: Point): void {
    if (!this.isOpen) return this.scenes.pointerUp(p);
    if (!this.pressedBox) {
      this.ui.up(p);
      return;
    }
    this.pressedBox = false;
    if (!this.done) this.typed = Infinity;
    else this.next();
  }

  pointerCancel(): void {
    this.pressedBox = false;
    this.ui.cancel();
    this.scenes.pointerCancel();
  }

  // ---- animation and drawing ----

  update(dt: number): void {
    if (!this.isOpen) return;
    this.calm.tick(dt);
    if (this.done) return;
    this.typed += dt * TYPE_RATE;
    this.talk += dt;
  }

  private face(): "open" | "blink" | "talk" {
    if (!this.done && Math.floor(this.talk * TALK_RATE) % 2 === 1) return "talk";
    return this.calm.t % BLINK_EVERY < BLINK_FOR ? "blink" : "open";
  }

  draw(g: Gfx): void {
    if (!this.isOpen || !this.host) return;
    g.dim(0.35);
    const r = this.box();
    g.rectA(r.x + 2, r.y + 2, r.w, r.h, "0", 0.25);
    g.panel(r.x, r.y, r.w, r.h, "f", "a");
    // The keeper in a frame, with name and role beside.
    const px = r.x + PAD;
    const py = r.y + 6;
    drawBigPortrait(g, this.host.id, px, py, this.face());
    const nx = px + BIG_PORTRAIT_W + 6;
    g.text(this.host.name.toUpperCase(), nx, py + 17, "a", { scale: TEXT_SCALE });
    g.text(this.host.role.toUpperCase(), nx, py + 31, "c");
    g.rect(r.x + PAD, r.y + HEAD_H, r.w - 2 * PAD, 1, "e");

    let left = Math.floor(this.typed);
    const ty = r.y + HEAD_H + 6;
    this.wrap(this.pages[this.page] ?? "", r.w).forEach((line, i) => {
      if (left <= 0) return;
      g.text(line.slice(0, left), r.x + PAD, ty + i * LINE_H, "a", { scale: TEXT_SCALE });
      // The space the wrap dropped counts as typed too.
      left -= line.length + 1;
    });

    // A dot per page, the current one lit.
    const n = this.pages.length;
    const dx = r.x + Math.floor(r.w / 2) - Math.floor((n * 5 - 2) / 2);
    const dy = r.y + r.h - FOOT_H + 9;
    for (let i = 0; i < n; i++) g.rect(dx + i * 5, dy, 3, 3, i === this.page ? "h" : "e");
    this.ui.draw(g);
  }
}
