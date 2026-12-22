// SPDX-FileCopyrightText: 2026 Tim Teichmann
// SPDX-License-Identifier: AGPL-3.0-only
/**
 * What every Tavern table's screen shares: the room (room.ts), the top bar
 * with the tincture counter, the signs to switch tables, the critters on
 * the wall and the baize, the status line, and saving the house (house.ts).
 * Each table (Tideturn, Pyramid, Poker Squares) is its own scene on top of
 * this; switching tables swaps the scene.
 */
import { t } from "../../engine/i18n";
import type { Game } from "../../core/game";
import type { Bundle, ResourceId } from "../../core/resources";
import { tideSeed } from "../../core/tide";
import { Critters, isTap } from "../../art/critters";
import { MIN_H, type Point } from "../../engine/display";
import { Particles, clamp01, easeOutQuad, lerp, rand, pickOne } from "../../engine/fx";
import type { Gfx } from "../../engine/gfx";
import type { PaletteKey } from "../../engine/palette";
import { freshSeed } from "../../engine/rng";
import type { Scene } from "../../engine/scene";
import { Button, drawPaper } from "../../engine/ui";
import { textWidth } from "../../engine/font";
import { audio } from "../../engine/audio";
import { TradeScene } from "../tradeScene";
import { loadTrade } from "../stage";
import { TABLES, TABLE_INFO, newHouse, openTable, parseHouse, tideTable, type HouseState, type TableId } from "./house";
import { Room, SIGN_H, WALL_TOP, sideSigns, wallSigns } from "./room";
import { MIN_PLAY, drawSide, payFrom, type Rect } from "../frame";
import type { Card } from "./logic";
import { CH, CW, cardSprite } from "./sprites";
import { RESOURCES } from "../../core/resources";
import { FindLabel } from "../rewards";
import { recordFind } from "../finds";

const TOP_RESOURCES: ResourceId[] = ["tincture"];
/** On its side: the table's front rim along the bottom edge. */
const SIDE_FOOT = 4;

/** The tables' names on their signs, in the current language. */
const signNames = (): string[] => TABLES.map((id) => t(TABLE_INFO[id].name));
/** Every sign as wide as the longest name. */
const signW = (): number => Math.max(...signNames().map((n) => textWidth(n))) + 6;

/** A card flying across the table to `dest`. */
export interface Flight<D> {
  card: Card;
  from: Point;
  to: Point;
  t: number;
  dur: number;
  delay: number;
  arc: number;
  /** +1 turns face up on the way, -1 face down, 0 stays face up (or face down with `back`). */
  flip: number;
  back?: boolean;
  /** Shown where it starts while it waits to go (else it shows only once it moves). */
  waits?: boolean;
  dest: D;
}

/** Makes the scene of the house's table on show; set by index.ts (the scenes import this module). */
let makeScene: ((game: Game, house: HouseState) => Scene) | null = null;

export function setTableScenes(make: (game: Game, house: HouseState) => Scene): void {
  makeScene = make;
}

/** Upright: the strip under the cloth, where the buttons are. */
const TABLE_FOOT = 25;

export abstract class TableScene extends TradeScene<HouseState> {
  protected room = new Room();
  protected fx = new Particles();
  /** A spider on the wall, a coin flipped on the baize, when tapped (art/critters.ts). */
  protected critters = new Critters(() => ({ left: this.board.play.x, right: this.board.w }));
  protected downAt: Point | null = null;
  /** Top of the cards along the bottom of the table (stock, pile, hand). */
  protected deckY = 0;
  protected note = "";
  protected noteT = 10;
  /** Seconds since the order card came in. */
  protected cardT = 10;
  protected shake = 0;
  /** "The lucky coin is yours!" over the coin as it pays. */
  protected findLabel = new FindLabel();

  constructor(game: Game, house: HouseState, readonly table: TableId) {
    super(game, "tavern", house, TOP_RESOURCES);
    // Each table tells its own introduction (Klondike's is the trade's).
    game.tradeTopic = table === "klondike" ? null : table;
  }

  enter(): void {
    super.enter();
    this.entered();
  }

  /** Something is playing out (a finished deal's thanks) and taps wait. */
  protected busy(): boolean {
    return false;
  }

  /** The signs to switch tables show: not while today's tide puzzle is played, which has one table. */
  protected get signs(): boolean {
    return this.game.tideTrade !== "tavern";
  }

  /** Move to another table. Its deal is kept, and so is this one's. */
  protected switchTo(table: TableId): void {
    if (table === this.table || this.busy() || !makeScene) return;
    audio.sfx("card");
    this.s.table = table;
    this.persist();
    this.game.scenes.go(makeScene(this.game, this.s));
    this.game.guide.openFirstTime("tavern");
  }

  /** The signs to switch tables, on the screen, if they show: for the lessons. */
  lessonSigns(): Rect | null {
    if (!this.signs) return null;
    const b = this.signBoxes();
    const x = Math.min(...b.map((r) => r.x));
    const y = Math.min(...b.map((r) => r.y));
    return { x, y, w: Math.max(...b.map((r) => r.x + r.w)) - x, h: Math.max(...b.map((r) => r.y + r.h)) - y };
  }

  /** Where the signs hang: on the wall under the order card, or on its side in the side column under it. */
  protected signBoxes(): Rect[] {
    const F = this.frame;
    if (F.side) return sideSigns(F.side, F.card.y + F.card.h + 6, TABLES.length, signW());
    return wallSigns(F.w, TABLES.length, signW());
  }

  /** Upright: how far down the wall the signs reach from its top, a little below them; 0 without signs. */
  protected signsRoom(): number {
    if (!this.signs || this.frame.side) return 0;
    const b = this.signBoxes();
    return b[b.length - 1]!.y + SIGN_H + 3 - WALL_TOP;
  }

  /** The lowest the signs reach (or the card's foot without them), for what the side column shows under them. */
  protected signsBottom(): number {
    const F = this.frame;
    if (!this.signs) return F.card.y + F.card.h + 4;
    const b = this.signBoxes();
    return b[b.length - 1]!.y + b[b.length - 1]!.h + 2;
  }

  /**
   * The wall, the table and the signs; on its side the side column too,
   * over the room's left and under the signs.
   */
  protected drawRoom(g: Gfx): void {
    const F = this.frame;
    if (!F.side) {
      this.zoomed(g, (bg) => this.room.drawWall(bg, this.chalk, this.signsRoom()));
      this.drawSigns(g);
      this.zoomed(g, (bg) => this.room.drawTable(bg));
      return;
    }
    this.zoomed(g, (bg) => {
      this.room.drawWall(bg, this.chalk);
      this.room.drawTable(bg);
    });
    drawSide(g, F);
    this.drawSigns(g);
  }

  /**
   * The room, zoomed (see TradeScene.zoom) as far as the smallest screen's
   * play area fits: the same for every table, so switching keeps the zoom.
   */
  protected boardSize(): { w: number; h: number } {
    return MIN_PLAY;
  }

  /** Upright: the room from under the signs, which keep their size, to the table's front edge. */
  protected zoomSpan(): { top: number; foot: number; need: number } {
    const top = WALL_TOP + this.signsRoom();
    return { top, foot: TABLE_FOOT, need: MIN_H - top - TABLE_FOOT };
  }

  /** A panel `w` x `h` over the middle of `area` (in the play area's terms), on the screen. */
  protected panelOver(area: { y: number; h: number }, w: number, h: number): Rect {
    const z = this.zoom;
    const y = z === 1 ? area.y + Math.floor((area.h - h) / 2) : Math.round(this.toScreen({ x: 0, y: area.y + area.h / 2 }).y - h / 2);
    return { x: Math.round(this.frame.cx - w / 2), y, w, h };
  }

  /** Draw the signs over the table, on the wall. */
  protected drawSigns(g: Gfx): void {
    if (this.signs) this.room.drawSigns(g, signNames(), TABLES.indexOf(this.table), this.signBoxes(), null);
  }

  /** A row of figures centred at (`cx`, `y`), a little apart: on its side, under the cards. */
  protected drawStats(g: Gfx, items: readonly [text: string, color: PaletteKey][], cx: number, y: number): void {
    const gap = 8;
    const total = items.reduce((n, [s]) => n + textWidth(s), 0) + gap * (items.length - 1);
    let x = Math.round(cx - total / 2);
    for (const [s, c] of items) {
      g.text(s, x, y, c, { shadow: "0" });
      x += textWidth(s) + gap;
    }
  }

  /** Where a patron's payment flies from: off the order card. */
  protected payFrom(): Point {
    return payFrom(this.frame, 40);
  }

  /** Called once the scene is on screen and laid out: deal the cards in. */
  protected abstract entered(): void;

  /**
   * Height of the tallest thing the table puts on the cloth, above the deck row: what it
   * would like. On a short screen the cloth may be lower; the table fits its cards into it.
   */
  protected abstract tableHeight(): number;

  protected say(text: string): void {
    this.note = text;
    this.noteT = 0;
  }

  protected get chalk() {
    return TABLE_INFO[this.table].chalk;
  }

  /** The room's part of the layout: the cloth's top, the top bar's buttons. Call first from `layout`. */
  protected layoutRoom(): void {
    const F = this.board;
    const { h } = F;
    if (F.side) {
      // On its side the room is right of the side column, the wall from under the top bar,
      // and the table runs nearly to the bottom edge with its cards side by side (see `felt`).
      this.room.left = F.play.x;
      this.room.wallTop = F.top + 6;
      this.room.ceiling = F.top;
      this.room.foot = SIDE_FOOT;
      const bottom = F.h - SIDE_FOOT - 6;
      this.room.feltTop = Math.max(F.top + 6, Math.min(bottom - this.tableHeight() - 8, this.room.wallTop + 140));
      this.deckY = 0;
    } else {
      this.room.left = 0;
      this.room.wallTop = WALL_TOP;
      this.room.foot = TABLE_FOOT;
      this.room.ceiling = 18;
      this.deckY = h - 30 - CH;
      // On tall screens the table grows upward rather than leaving a bare wall; on short ones
      // it stops under the signs, and the table packs its cards closer (see `tableHeight`).
      const lowest = WALL_TOP + (this.signs ? this.signsRoom() : 4) + 14;
      this.room.feltTop = Math.max(lowest, Math.min(this.deckY - 16 - this.tableHeight() - 8, WALL_TOP + 140));
    }
    this.resetButtons();
    if (this.signs) {
      this.signBoxes().forEach((b, k) => {
        this.ui.add(new Button(b.x, b.y, b.w, b.h, "", () => this.switchTo(TABLES[k]!), { style: "bare" }));
      });
    }
  }

  /** On its side: the cloth inside the table's rim, where the cards are laid out. */
  protected felt(): Rect {
    const F = this.board;
    const y = this.room.feltTop + 8;
    return { x: F.play.x + 8, y, w: F.w - F.play.x - 16, h: F.h - SIDE_FOOT - 6 - y };
  }

  /** The bare wall or the baize away from the cards. */
  protected tapBackdrop(p: Point): void {
    const F = this.board;
    if (F.side) {
      if (p.x < F.play.x + 6 || p.x > F.w - 6) return;
      if (p.y > this.room.wallTop && p.y < this.room.feltTop - 12) return this.critters.play("spider", p.x, p.y, { top: Math.max(this.room.wallTop, p.y - 34) });
      if (p.y > this.room.feltTop + 8 && p.y < F.h - SIDE_FOOT - 6) this.critters.play("coin", p.x, p.y);
      return;
    }
    // The order card ends at y 58; the shelf sits just above the table.
    if (p.y > (this.signs ? WALL_TOP + this.signsRoom() : 62) && p.y < this.room.feltTop - 12) {
      return this.critters.play("spider", p.x, p.y, { top: Math.max(this.signs ? WALL_TOP + this.signsRoom() - 1 : 59, p.y - 34) });
    }
    if (p.y > this.room.feltTop + 8 && p.y < this.deckY - 6 && p.x > 6 && p.x < F.w - 6) this.critters.play("coin", p.x, p.y);
  }

  /** A tap that landed on nothing of the table's: the backdrop's critters. */
  protected isBackdropTap(p: Point): boolean {
    return isTap(this.downAt, p);
  }

  protected puff(x: number, y: number, colors: PaletteKey[], n: number): void {
    for (let k = 0; k < n; k++) this.fx.add({ x: x + rand(-4, 4), y: y + rand(-2, 2), vx: rand(-15, 15), vy: rand(-25, -8), drag: 0.05, life: rand(0.3, 0.5), color: pickOne(colors) });
  }

  /** Confetti from the top for a finished deal. */
  protected confetti(): void {
    const w = this.board.w;
    for (let k = 0; k < 24; k++) {
      this.fx.add({ x: rand(this.board.play.x + 20, w - 20), y: 30 + rand(0, 20), vx: rand(-30, 30), vy: rand(-80, -30), g: 110, life: rand(0.8, 1.3), color: pickOne(["g", "k", "5", "p", "6"]), size: 2 });
    }
  }

  protected drawCard(g: Gfx, card: Card, x: number, y: number, o: { sx?: number; sy?: number; back?: boolean; white?: boolean } = {}): void {
    g.sprite(o.back ? "tv_back" : cardSprite(card), x + CW / 2, y + CH / 2, { center: true, sx: o.sx, sy: o.sy, variant: o.white ? "white" : "normal" });
  }

  /** A card in flight with its shadow on the cloth, lifted to `scale` while it stays face up. */
  protected drawFlight(g: Gfx, f: Flight<unknown>, scale = 1.08): void {
    if (f.delay > 0 && !f.waits) return;
    const t = f.delay > 0 ? 0 : clamp01(f.t);
    const k = easeOutQuad(t);
    const x = lerp(f.from.x, f.to.x, k);
    const y = lerp(f.from.y, f.to.y, k) - Math.sin(t * Math.PI) * f.arc;
    g.ellipse(x + CW / 2, lerp(f.from.y, f.to.y, k) + CH + 2, CW / 2 - 2, 1.5, "0", 0.2);
    if (f.flip === 0) return this.drawCard(g, f.card, x, y, f.back ? { back: true } : { sx: scale, sy: scale });
    // Turn over halfway: squeeze to an edge, then open up showing the other side.
    const faceUp = f.flip > 0 ? t >= 0.5 : t < 0.5;
    this.drawCard(g, f.card, x, y, { sx: Math.max(0.08, Math.abs(1 - t * 2)), back: !faceUp });
  }

  /** The panel over the table when a deal ends short: what it came to, and what it pays or else `none`. */
  protected drawShort(g: Gfx, p: { x: number; y: number; w: number; h: number }, title: string, line: string, pay: number, none: string): void {
    g.dim(0.25);
    drawPaper(g, p.x, p.y, p.w, p.h);
    g.text(title, p.x + p.w / 2, p.y + 6, "a", { align: "center" });
    g.text(line, p.x + p.w / 2, p.y + 17, "c", { align: "center" });
    if (pay > 0) {
      const pays = t("Pays {n}", { n: pay });
      const tw = (textWidth(pays) + 1) + 9;
      g.text(pays, p.x + p.w / 2 - tw / 2, p.y + 28, "c");
      g.sprite(RESOURCES.tincture.icon, p.x + p.w / 2 + tw / 2 - 7, p.y + 28);
    } else {
      g.text(none, p.x + p.w / 2, p.y + 28, "c", { align: "center" });
    }
  }

  /**
   * The patron's lucky coin, its middle at (x, y): bright gold while it can
   * still be won (with a glint once it is), dull pewter once it can't.
   */
  protected drawCoin(g: Gfx, x: number, y: number, state: "open" | "lost" | "won"): void {
    const dull = state === "lost";
    g.ellipse(x + 1, y + 1, 4, 4, "0", 0.3);
    g.ellipse(x, y, 4, 4, "0");
    g.ellipse(x, y, 3, 3, dull ? "8" : "h");
    g.ellipse(x - 0.5, y - 0.5, 2, 2, dull ? "7" : "g");
    g.pixel(x - 1, y - 1, dull ? "7" : "f");
    g.pixel(x, y, dull ? "9" : "h");
    if (state === "won" && Math.floor(this.room.time * 3) % 4 === 0) {
      g.pixel(x + 3, y - 3, "6");
      g.pixel(x + 4, y - 4, "f");
    }
  }

  /** The lucky coin on the card whose top left is (x, y): over the suit's pip in its top strip, which shows on a covered card too. */
  protected drawCardCoin(g: Gfx, x: number, y: number, state: "open" | "lost" | "won"): void {
    this.drawCoin(g, x + CW - 4, y + 6, state);
  }

  /** Count a won coin and pay it out of the spot (x, y), with its label; does nothing for no coin. */
  protected payCoin(coin: Bundle | null, x: number, y: number, delay: number): void {
    if (!coin) return;
    // From the play area, zoomed or not, to the screen's top bar.
    ({ x, y } = this.toScreen({ x, y }));
    recordFind(this.game, "coin");
    this.rewards.pay(coin, x, y, delay, false);
    this.findLabel.say(t("The lucky coin is yours!"), x, y - 10, Math.max(0, delay - 0.3));
  }

  /** The shared per-frame bookkeeping; returns the calm clock's step for `endUpdate`. */
  protected beginUpdate(dt: number): number {
    // Background animation steps on the calm clock (see engine/fx.ts).
    const calmStep = this.room.tick(dt);
    this.cardT += dt;
    this.noteT += dt;
    this.shake = Math.max(0, this.shake - dt);
    return calmStep;
  }

  protected endUpdate(dt: number, calmStep: number): void {
    this.findLabel.update(dt);
    this.rewards.update(dt);
    this.fx.update(dt, this.room.time);
    this.critters.update(dt);
    this.room.flicker(calmStep);
  }
}

/** A fresh seed for a table opened for the first time: from the day for the tide puzzle, else at random. */
function tableSeed(game: Game): number {
  return game.tideTrade === "tavern" ? tideSeed(game.state.daily.tide) : freshSeed();
}

/** The state of one of the house's tables, made if it has none yet. */
export function tableState<S>(game: Game, house: HouseState, table: TableId): S {
  return openTable(house, table, () => tableSeed(game)) as S;
}

/** The Tavern's saved house at the building's stage (the tide puzzle's own, while that is played). */
export function loadHouse(game: Game): HouseState {
  return loadTrade(game, "tavern", parseHouse, (seed, stage) => newHouse(seed, stage, game.tideTrade === "tavern" ? tideTable(seed) : "klondike"));
}
