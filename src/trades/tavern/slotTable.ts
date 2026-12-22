// SPDX-FileCopyrightText: 2026 Tim Teichmann
// SPDX-License-Identifier: AGPL-3.0-only
/**
 * What the Tideturn and Pyramid tables' screens share: a layout of
 * overlapping cards to clear, with the stock and the pile it is turned onto
 * (Pyramid's waste) along the bottom, and undo / restart / hint along the edge.
 *
 * The rules live in logic.ts and pyramid.ts and change instantly; everything
 * here only animates the result. Cards in flight hide the spot they are
 * heading for until they land, and when a table is cleared the old deal is
 * kept as a snapshot until the thanks are over. Resource counters lag behind
 * until the reward icons arrive.
 */
import { msg, t } from "../../engine/i18n";
import { entries } from "../../core/economy";
import type { Game } from "../../core/game";
import type { Bundle } from "../../core/resources";
import { audio } from "../../engine/audio";
import type { Point, Rect } from "../../engine/display";
import { textWidth } from "../../engine/font";
import { shakeOffset, wobble } from "../../engine/fx";
import type { Gfx } from "../../engine/gfx";
import type { PaletteKey } from "../../engine/palette";
import { Button, undoIcon, drawHintArrow, drawHintArrowRight } from "../../engine/ui";
import { recordFind } from "../finds";
import { drawInfo, footLabels } from "../frame";
import type { HouseState, TableId } from "./house";
import type { Card, Layout } from "./logic";
import { WASTE } from "./pyramid";
import { AT, SLIDE_OUT, THANKS, drawOrder } from "./room";
import { CH, CW } from "./sprites";
import { TableScene, tableState, type Flight as CardFlight } from "./table";

// ---- table geometry ----

/** Horizontal step per half card and vertical step per row. */
const STEP_X = (CW + 1) / 2;
const STEP_Y = 13;
/** Height of the tallest layout (seven rows). */
const MAX_TAB_H = 6 * STEP_Y + CH;
const STOCK_X = 20;
const PILE_X = 60;
/** On its side: the stock over the pile at the cloth's left, and the line of figures under the cards. */
const DECK_X = 6;
const DECK_GAP = 10;
const DECK_H = 2 * CH + DECK_GAP;
const STATS_H = 14;

/** The place of the pile's top card: past every slot's number, as Pyramid's moves have it. */
export const PILE = WASTE;

// ---- animation records ----

type Dest = { kind: "slot"; i: number } | { kind: "pile" } | { kind: "stock" } | { kind: "gone" };

/** A card moving between table, stock and pile. `flip` turns it over on the way. */
export type Flight = CardFlight<Dest>;

/** Seconds a card flies. */
export const FLY = 0.24;

/** A cleared table on its way out. `t` counts from the last card played. */
interface Celebration<D, B> {
  t: number;
  deal: D;
  board: B;
  burst: boolean;
  /** The lucky coin was won. */
  won: boolean;
}

// ---- the rules, as logic.ts and pyramid.ts both export them ----

interface SlotDeal {
  layout: number;
  table: Card[];
  stock: Card[];
  patron: string;
  order: string;
  reward: Bundle;
  coin?: number;
}

interface SlotBoard {
  removed: boolean[];
  drawn: number;
}

interface SlotState<D> {
  deal: D;
  moves: number[];
  solved: number;
  rounds: number;
}

type CoinState = "won" | "lost" | "open" | null;

interface SlotRules<S, D, B> {
  readonly DRAW: number;
  readonly LAYOUTS: readonly Layout[];
  board(s: S): B;
  clearedCount(b: B): number;
  coinState(d: D, moves: readonly number[]): CoinState;
  collectRound(s: S): Bundle | null;
  draw(s: S): boolean;
  finishDeal(s: S): Bundle | null;
  hint(s: S): number | null;
  isCleared(b: B): boolean;
  isOut(s: S): boolean;
  isUncovered(l: Layout, b: B, slot: number): boolean;
  partialReward(d: D, cleared: number): Bundle;
  restart(s: S): void;
  takeCoin(s: S): Bundle | null;
  undo(s: S): number | null;
}

export abstract class SlotTableScene<S extends SlotState<D>, D extends SlotDeal, B extends SlotBoard> extends TableScene {
  /** The table's own state, in the house's. */
  protected own: S;
  /** What a press went down on: a table slot, PILE, or the stock. */
  private down: number | "stock" | null = null;
  protected outShown = false;

  // ---- visual-only state ----
  protected flights: Flight[] = [];
  protected shakes = new Map<number, number>();
  /** Time since a card landed, by slot or PILE. */
  private landT = new Map<number, number>();
  private stockHop = 10;
  protected party: Celebration<D, B> | null = null;
  protected hintMove: number | null = null;

  constructor(game: Game, house: HouseState, table: TableId, private readonly rules: SlotRules<S, D, B>) {
    super(game, house, table);
    this.own = tableState<S>(game, house, table);
    // A table saved already cleared is handed in right away, with a coin won on it.
    const coin = rules.isCleared(rules.board(this.own)) ? rules.takeCoin(this.own) : null;
    const r = rules.finishDeal(this.own);
    if (r) this.game.grant(r);
    if (r && coin) {
      recordFind(this.game, "coin");
      this.game.grant(coin, false);
    }
    this.persist();
  }

  // ---- what each table does its own way ----

  /** The pile the stock is turned onto, bottom first. */
  protected abstract pileOf(b: B): readonly Card[];
  protected abstract tapCard(at: number): void;
  /** Move `m` was taken back from board `before`: fly its cards back (a card from the stock is already on its way). */
  protected abstract undone(m: number, before: B): void;
  /** The stock was turned; `coin` is how the lucky coin stood before. */
  protected abstract turned(coin: CoinState): void;
  /** The places move `m` plays, for the hint's arrows. */
  protected abstract hintPlaces(m: number): readonly number[];
  /** Places that can be played right now, to light up for newcomers. */
  protected abstract glowing(): Set<number>;
  /** The lucky coin still shows on the table, on a card that is there or not. */
  protected abstract coinShows(state: "won" | "lost" | "open", removed: boolean): boolean;
  /** Where the burst for a cleared table goes off. */
  protected abstract burstFrom(): Point;
  /** The status line for a cleared table. */
  protected abstract clearedText(): string;
  /** The status line while nothing else is to be said. */
  protected abstract statusText(deal: D, b: B): string;

  /** Put a picked-up card back down. */
  protected letGo(): void {}

  /** The card at `at` is picked up. */
  protected isPicked(_at: number): boolean {
    return false;
  }

  /** How large flight `f`'s card is drawn. */
  protected flightScale(_f: Flight): number {
    return 1.08;
  }

  /** The layout's name and the deal, beside the pile or (on its side) in a line under the cards. */
  protected figures(): [string, PaletteKey][] {
    const { deal } = this.view();
    return [[t(this.rules.LAYOUTS[deal.layout]!.name), "e"], [t("Deal {n}", { n: this.own.rounds + (this.party ? 0 : 1) }), "p"]];
  }

  protected entered(): void {
    this.dealIn(0.15);
  }

  protected tableHeight(): number {
    return MAX_TAB_H + (this.frame.side ? STATS_H : 0);
  }

  protected layout(): void {
    this.outShown = !this.party && this.rules.isOut(this.own);
    this.layoutRoom();
    if (this.frame.side) {
      // The stock over the pile, in the middle of the cloth's height.
      const a = this.tabArea();
      this.deckY = a.y + Math.floor((a.h - DECK_H) / 2);
    }
    this.addFootButtons([
      [t("Undo"), () => this.doUndo(), { icon: undoIcon }],
      [t("Restart"), () => this.doRestart()],
      [t("Hint"), () => this.doHint(), { style: "primary", enabled: !this.outShown }],
    ]);
    if (this.outShown) {
      const p = this.outPanel();
      this.ui.add(new Button(p.x + 8, p.y + p.h - 20, 62, 14, t("Try again"), () => this.doRestart()));
      this.ui.add(new Button(p.x + p.w - 70, p.y + p.h - 20, 62, 14, this.outPay() > 0 ? t("Collect") : t("Next deal"), () => this.doCollect(), { style: "primary" }));
    }
  }

  // ---- geometry ----

  /** The deal and board being shown: the cleared one while it is still celebrating, otherwise the live one. */
  protected view(): { deal: D; board: B } {
    const p = this.party;
    if (p && p.t < AT + THANKS + SLIDE_OUT) return { deal: p.deal, board: p.board };
    return { deal: this.own.deal, board: this.rules.board(this.own) };
  }

  protected tabBox(deal: D = this.view().deal): Point {
    const l = this.rules.LAYOUTS[deal.layout]!;
    const cols = Math.max(...l.slots.map((s) => s.col)) + 2;
    const rows = Math.max(...l.slots.map((s) => s.row)) + 1;
    const tabH = (rows - 1) * STEP_Y + CH;
    const area = this.tabArea();
    return {
      x: area.x + Math.round((area.w - (cols * STEP_X - 1)) / 2),
      y: area.y + Math.floor((area.h - tabH) / 2),
    };
  }

  /** The part of the cloth above the stock (on its side: right of it, above the figures) where the layout is centred. */
  private tabArea(): Rect {
    if (this.frame.side) {
      const f = this.felt();
      const x = f.x + DECK_X + CW + 6;
      return { x, y: f.y, w: f.x + f.w - x, h: f.h - STATS_H };
    }
    const y = this.room.feltTop + 8;
    return { x: 0, y, w: this.board.w, h: this.deckY - 16 - y };
  }

  /** Top-left of the card in table slot `i`. */
  protected home(i: number, deal: D = this.view().deal): Point {
    const s = this.rules.LAYOUTS[deal.layout]!.slots[i]!;
    const b = this.tabBox(deal);
    return { x: b.x + s.col * STEP_X, y: b.y + s.row * STEP_Y };
  }

  protected stockPos(left: number): Point {
    // The pile of backs grows a pixel taller every four cards.
    const x = this.frame.side ? this.felt().x + DECK_X : STOCK_X;
    return { x, y: this.deckY - Math.min(3, Math.floor(left / 4)) };
  }

  protected pilePos(): Point {
    if (this.frame.side) return { x: this.felt().x + DECK_X, y: this.deckY + CH + DECK_GAP };
    return { x: PILE_X, y: this.deckY };
  }

  /** Where the card at a place (a slot or PILE) sits. */
  protected placePos(at: number): Point {
    return at === PILE ? this.pilePos() : this.home(at);
  }

  private outPanel(): Rect {
    const w = 150;
    const h = 68;
    return this.panelOver(this.tabArea(), w, h);
  }

  /** What the cards cleared so far pay when the deal ends short. */
  private outPay(): number {
    return this.rules.partialReward(this.own.deal, this.rules.clearedCount(this.rules.board(this.own))).tincture ?? 0;
  }

  // ---- for the lessons (see tideturnLesson.ts and pyramidLesson.ts) ----

  /** The card at a place (a slot or PILE), on the screen. */
  lessonPlace(at: number): Rect {
    const q = this.placePos(at);
    return this.screenRect({ x: q.x, y: q.y, w: CW, h: CH });
  }

  /** The stock, on the screen. */
  lessonStock(): Rect {
    const s = this.stockPos(0);
    return this.screenRect({ x: s.x, y: s.y, w: CW, h: CH });
  }

  /** The stock with the tag that counts its cards, on the screen. */
  lessonStockLit(): Rect {
    const s = this.stockPos(0);
    return this.screenRect({ x: s.x, y: s.y, w: CW, h: CH + 6 });
  }

  private slotAt(p: Point): number | null {
    const { deal, board: b } = this.view();
    for (let i = deal.table.length - 1; i >= 0; i--) {
      if (b.removed[i] || this.slotHidden(i)) continue;
      const h = this.home(i);
      if (p.x >= h.x - 1 && p.x < h.x + CW + 1 && p.y >= h.y - 1 && p.y < h.y + CH) return i;
    }
    return null;
  }

  private onStock(p: Point): boolean {
    const s = this.stockPos(0);
    return p.x >= s.x - 4 && p.x < s.x + CW + 4 && p.y >= s.y - 6 && p.y < s.y + CH + 4;
  }

  /** On a pile whose top card can be tapped; at Tideturn it never can. */
  protected onPile(_p: Point): boolean {
    return false;
  }

  private slotHidden(i: number): boolean {
    return this.flights.some((f) => f.dest.kind === "slot" && f.dest.i === i);
  }

  protected busy(): boolean {
    return this.party !== null;
  }

  // ---- input ----

  /** What is under `p`: the stock, the pile, a slot or nothing. */
  private placeAt(p: Point): number | "stock" | null {
    return this.onStock(p) ? "stock" : this.onPile(p) ? PILE : this.slotAt(p);
  }

  pointerDown(p: Point): void {
    this.downAt = null;
    if (this.ui.down(p)) return;
    p = this.toBoard(p);
    this.downAt = p;
    this.down = this.busy() || this.outShown ? null : this.placeAt(p);
  }

  pointerMove(p: Point): void {
    this.ui.move(p);
  }

  pointerUp(p: Point): void {
    if (this.ui.up(p)) return;
    p = this.toBoard(p);
    const d = this.down;
    this.down = null;
    if (d === null && !this.outShown && this.isBackdropTap(p) && this.placeAt(p) === null) {
      this.letGo();
      return this.tapBackdrop(p);
    }
    if (d === null || this.busy() || this.outShown) return;
    if (d === "stock") {
      if (this.onStock(p)) this.tapStock();
    } else if (d === PILE ? this.onPile(p) : this.slotAt(p) === d) this.tapCard(d);
  }

  pointerCancel(): void {
    this.ui.cancel();
    this.down = null;
  }

  /** Before a move: land what is in flight and drop the hint. */
  protected beginMove(): void {
    this.landAll();
    this.hintMove = null;
  }

  /** After cards were played: the chime (each take in a run a step higher), and the deal may be won. */
  protected played(): void {
    audio.sfx("match", Math.min(6, this.chain() - 1));
    this.note = "";
    const b = this.rules.board(this.own);
    if (this.rules.isCleared(b)) this.cleared(b);
    else this.afterMove();
    this.persist();
  }

  private tapStock(): void {
    this.beginMove();
    const { deal } = this.own;
    const left = deal.stock.length - this.rules.board(this.own).drawn;
    const coin = this.rules.coinState(deal, this.own.moves);
    if (!this.rules.draw(this.own)) {
      this.stockHop = 0;
      audio.sfx("invalid");
      return;
    }
    audio.sfx("card");
    this.flights.push({ card: this.pileTop(this.rules.board(this.own)), from: this.stockPos(left), to: this.pilePos(), t: 0, dur: FLY + 0.04, delay: 0, arc: 8, flip: 1, dest: { kind: "pile" } });
    this.note = "";
    this.turned(coin);
    this.afterMove();
    this.persist();
  }

  private pileTop(b: B): Card {
    const pile = this.pileOf(b);
    return pile[pile.length - 1]!;
  }

  /** Moves made since the stock was last turned (visual only: the "run" shown as you go). */
  protected chain(): number {
    let n = 0;
    for (let k = this.own.moves.length - 1; k >= 0 && this.own.moves[k] !== this.rules.DRAW; k--) n++;
    return n;
  }

  private afterMove(): void {
    if (this.rules.isOut(this.own) !== this.outShown) this.layout();
  }

  /** Land every card in flight at once (when the player is quicker than the animation). */
  private landAll(): void {
    if (this.party) return;
    for (const f of this.flights) this.land(f);
    this.flights = [];
  }

  private land(f: Flight): void {
    if (f.dest.kind === "slot") this.landT.set(f.dest.i, 0);
    if (f.dest.kind === "pile") this.landT.set(PILE, 0);
  }

  private cleared(b: B): void {
    const deal = this.own.deal;
    const coin = this.rules.takeCoin(this.own);
    const reward = this.rules.finishDeal(this.own)!;
    this.party = { t: 0, deal, board: b, burst: false, won: coin !== null };
    this.outShown = false;
    this.letGo();
    // Pay now; the counters wait for the icons.
    const from = this.payFrom();
    this.rewards.pay(reward, from.x, from.y, AT + 0.35);
    this.payDealCoin(deal, coin, AT + 0.55);
  }

  /** Pay the lucky coin out of its card's spot, if it was won. */
  private payDealCoin(deal: D, coin: Bundle | null, delay: number): void {
    if (deal.coin === undefined) return;
    const h = this.home(deal.coin, deal);
    this.payCoin(coin, h.x + CW / 2, h.y + CH / 2, delay);
  }

  private doUndo(): void {
    if (this.busy()) return;
    this.beginMove();
    this.letGo();
    const before = this.rules.board(this.own);
    const m = this.rules.undo(this.own);
    if (m === null) return this.refuse(t("Nothing to undo"));
    audio.sfx("undo");
    if (m === this.rules.DRAW) {
      const left = this.own.deal.stock.length - this.rules.board(this.own).drawn;
      this.flights.push({ card: this.pileTop(before), from: this.pilePos(), to: this.stockPos(left), t: 0, dur: FLY, delay: 0, arc: 8, flip: -1, dest: { kind: "stock" } });
    }
    this.undone(m, before);
    this.note = "";
    this.afterMove();
    this.persist();
  }

  private doRestart(): void {
    if (this.busy()) return;
    this.hintMove = null;
    this.letGo();
    if (this.own.moves.length === 0) return;
    this.rules.restart(this.own);
    this.flights = [];
    this.note = "";
    this.layout();
    this.dealIn(0);
    this.persist();
  }

  private doHint(): void {
    if (this.busy() || this.outShown) return;
    this.landAll();
    const m = this.rules.hint(this.own);
    if (m === null) return this.refuse(t("No clear from here - try undo"));
    audio.sfx("ping", 2);
    this.letGo();
    this.hintMove = m;
  }

  private doCollect(): void {
    if (this.busy()) return;
    const p = this.outPanel();
    const deal = this.own.deal;
    const coin = this.rules.isOut(this.own) ? this.rules.takeCoin(this.own) : null;
    const r = this.rules.collectRound(this.own);
    if (!r) return;
    this.payDealCoin(deal, coin, 0.2);
    this.flights = [];
    this.note = "";
    this.letGo();
    this.layout();
    if (entries(r).length) {
      audio.sfx("reward");
      // A share for the cards cleared: the deal isn't finished, so it is no tide puzzle solved.
      this.rewards.pay(r, p.x + p.w / 2, p.y + 20, 0, false);
    }
    this.cardT = 0;
    this.dealIn(0.2);
    this.persist();
  }

  /** Deal the live table out from the stock, card by card. */
  protected dealIn(delay: number): void {
    const { deal } = this.own;
    const b = this.rules.board(this.own);
    const from = this.stockPos(deal.stock.length);
    audio.sfx("card");
    deal.table.forEach((card, i) => {
      if (b.removed[i]) return;
      this.flights.push({ card, from, to: this.home(i, deal), t: 0, dur: 0.22, delay: delay + i * 0.03, arc: 6, flip: 1, dest: { kind: "slot", i } });
    });
  }

  // ---- effects ----

  /** Flight `f` has landed: on the pile, dust flies up either side. */
  protected landFx(f: Flight): void {
    if (f.dest.kind !== "pile") return;
    const x = f.to.x + CW / 2;
    const y = f.to.y + CH;
    this.fx.add({ x: x - 9, y: y - 1, vx: -18, vy: -6, drag: 0.02, life: 0.25, color: "o" });
    this.fx.add({ x: x + 9, y: y - 1, vx: 18, vy: -6, drag: 0.02, life: 0.25, color: "o" });
  }

  private celebrate(): void {
    audio.sfx("win");
    const from = this.burstFrom();
    this.fx.burst(from.x, from.y, 14, 50, { g: 40, life: 0.7, drag: 0.1 }, ["6", "g", "k", "5"]);
    this.confetti();
    this.shake = 0.06;
  }

  // ---- frame ----

  update(dt: number): void {
    // Background animation steps on the calm clock (see engine/fx.ts).
    const calmStep = this.beginUpdate(dt);
    this.stockHop += dt;
    for (const [k, v] of this.shakes) (v + dt > 0.3 ? this.shakes.delete(k) : this.shakes.set(k, v + dt));
    for (const [k, v] of this.landT) (v + dt > 0.4 ? this.landT.delete(k) : this.landT.set(k, v + dt));

    const done: Flight[] = [];
    for (const f of this.flights) {
      if (f.delay > 0) f.delay -= dt;
      else f.t += dt / f.dur;
      if (f.t >= 1) done.push(f);
    }
    this.flights = this.flights.filter((f) => f.t < 1);
    for (const f of done) {
      this.land(f);
      this.landFx(f);
    }

    const p = this.party;
    if (p) {
      const before = p.t;
      p.t += dt;
      if (!p.burst && p.t >= AT) {
        p.burst = true;
        this.celebrate();
      }
      if (before < AT + THANKS + SLIDE_OUT && p.t >= AT + THANKS + SLIDE_OUT) {
        // The next patron sits down and the next table is dealt.
        this.party = null;
        this.cardT = 0;
        this.layout();
        this.dealIn(0.2);
      }
    }
    this.endUpdate(dt, calmStep);
  }

  // ---- drawing ----

  draw(g: Gfx): void {
    const sh = shakeOffset(this.shake, 8);
    if (sh) {
      g.ctx.save();
      g.ctx.translate(sh, 0);
    }
    this.drawRoom(g);
    this.zoomed(g, (bg) => {
      this.critters.draw(bg);
      this.drawCards(bg);
      this.drawStock(bg);
      this.drawPile(bg);
      for (const f of this.flights) this.drawFlight(bg, f, this.flightScale(f));
      if (this.hintMove !== null && this.flights.length === 0) this.drawHint(bg, this.hintMove);
      this.fx.draw(bg);
      if (this.frame.side) {
        const a = this.tabArea();
        this.drawStats(bg, this.figures(), a.x + a.w / 2, a.y + a.h + 4);
      }
    });
    this.rewards.drawIcons(g);
    if (sh) g.ctx.restore();
    const p = this.party;
    if (p) drawOrder(g, p.deal, p.t >= AT ? p.t - AT : null, Infinity, this.room.time, this.frame.card);
    else drawOrder(g, this.own.deal, null, this.cardT, this.room.time, this.frame.card);
    this.rewards.drawTopBar(g, msg("Tavern"), "g");
    this.drawInfo(g);
    if (this.outShown) this.drawOut(g);
    this.rewards.drawFloaters(g);
    this.findLabel.draw(g, this.frame.play.x + 2, g.w - 2);
    this.ui.draw(g);
  }

  /** How far sideways the card at `at` shakes, refusing. */
  private shakeX(at: number): number {
    const shake = this.shakes.get(at);
    return shake === undefined ? 0 : Math.round(Math.sin(shake * 45) * 1.5 * (1 - shake / 0.3));
  }

  /** The glow round a card at (x, y) that is picked up, or can be played. */
  private drawGlow(g: Gfx, x: number, y: number, picked: boolean): void {
    const pulse = picked ? 0.55 + Math.sin(this.room.time * 4) * 0.2 : 0.35 + Math.sin(this.room.time * 3) * 0.15;
    g.rectA(x - 1, y - 1, CW + 2, CH + 2, "g", pulse);
  }

  private drawCards(g: Gfx): void {
    const { deal, board: b } = this.view();
    const l = this.rules.LAYOUTS[deal.layout]!;
    const glow = this.glowing();
    deal.table.forEach((card, i) => {
      if (b.removed[i] || this.slotHidden(i)) return;
      const h = this.home(i);
      const picked = this.isPicked(i);
      const x = h.x + this.shakeX(i);
      const y = h.y - (picked ? 2 : 0);
      const land = this.landT.get(i);
      const [sx, sy] = land !== undefined ? wobble(land / 0.4, 0.12) : [1, 1];
      g.rectA(x + 2, h.y + 2, CW, CH, "0", picked ? 0.4 : 0.3);
      if (picked || glow.has(i)) this.drawGlow(g, x, y, picked);
      this.drawCard(g, card, x, y, { sx, sy });
      // Covered cards sit in the shade of the ones on top.
      if (!this.rules.isUncovered(l, b, i)) g.rectA(x, y, CW, CH, "0", 0.22);
    });
    // The lucky coin: on its card's free top corner, or left on the cloth once its card is played to win it.
    if (deal.coin !== undefined) {
      const st = this.party ? (this.party.won ? "won" : null) : this.rules.coinState(deal, this.own.moves);
      const h = this.home(deal.coin, deal);
      if (st && this.coinShows(st, b.removed[deal.coin]!) && !(this.party && this.party.t >= AT + 0.55)) this.drawCardCoin(g, h.x, h.y, st);
    }
  }

  /** The stock: a pile of backs, or an empty outline once it is used up. */
  private drawStock(g: Gfx): void {
    const { deal, board: b } = this.view();
    const toStock = this.flights.filter((f) => f.dest.kind === "stock").length;
    const dealing = this.flights.some((f) => f.flip === 1 && f.dest.kind === "slot" && f.delay > 0);
    const left = deal.stock.length - b.drawn - toStock;
    const s = this.stockPos(left);
    const hop = this.stockHop < 0.3 ? Math.round(Math.sin((this.stockHop / 0.3) * Math.PI * 3) * 1.5) : 0;
    if (left > 0 || dealing) {
      g.ellipse(s.x + CW / 2, this.deckY + CH, CW / 2 + 1, 2, "0", 0.25);
      for (let k = Math.min(3, Math.floor(left / 4)); k > 0; k--) g.sprite("tv_back", s.x, s.y + k);
      this.drawCard(g, 0, s.x + hop, s.y, { back: true });
    } else {
      g.frame(s.x + 1, this.deckY + 1, CW - 2, CH - 2, "o");
      g.text("0", s.x + CW / 2, this.deckY + 9, "o", { align: "center" });
    }
    if (left > 0) {
      // How many are left, on a brass tag.
      const tag = String(left);
      // A pixel clear of the lit edge on the left and of the border on the right.
      const tw = textWidth(tag, true) + 5;
      const tx = s.x + Math.floor((CW - tw) / 2);
      g.panel(tx, this.deckY + CH - 3, tw, 9, "g", "a", "f");
      g.text(tag, tx + 3, this.deckY + CH - 1, "a", { small: true });
    }
  }

  /** The pile: its top card and the edges of the two before it. */
  private drawPile(g: Gfx): void {
    const all = this.pileOf(this.view().board);
    const hidden = this.flights.filter((f) => f.dest.kind === "pile").length;
    const p = this.pilePos();
    g.frame(p.x + 1, p.y + 1, CW - 2, CH - 2, "o");
    const shown = all.slice(0, all.length - hidden).slice(-3);
    const glow = this.glowing();
    shown.forEach((c, k) => {
      const off = (shown.length - 1 - k) * 3;
      if (k < shown.length - 1) return this.drawCard(g, c, p.x - off, p.y, { sx: 1, sy: 1 });
      const land = this.landT.get(PILE);
      const [sx, sy] = land !== undefined ? wobble(land / 0.4, 0.15) : [1, 1];
      const picked = this.isPicked(PILE);
      const x = p.x + this.shakeX(PILE);
      const y = p.y - (picked ? 2 : 0);
      g.rectA(p.x + 1, p.y + CH, CW - 2, 1, "0", 0.35);
      if (picked || glow.has(PILE)) this.drawGlow(g, x, y, picked);
      this.drawCard(g, c, x, y, { sx, sy, white: land !== undefined && land < 0.035 });
    });
  }

  private drawHint(g: Gfx, m: number): void {
    const bob = Math.round(Math.sin(this.room.time * 3));
    if (m === this.rules.DRAW) {
      const p = this.stockPos(this.own.deal.stock.length - this.rules.board(this.own).drawn);
      // From the left: the status line sits right above the stock.
      return drawHintArrowRight(g, p.x - 8 + bob, p.y + Math.floor(CH / 2), "6");
    }
    for (const at of this.hintPlaces(m)) {
      const p = this.placePos(at);
      drawHintArrow(g, p.x + CW / 2, p.y - 8 + bob, "g");
    }
  }

  private drawInfo(g: Gfx): void {
    const y = this.deckY - 11;
    const { deal, board: b } = this.view();
    let text: string;
    let c: PaletteKey = "f";
    if (this.party) text = this.party.t >= AT ? this.clearedText() : "";
    else if (this.outShown) text = "";
    else if (this.note && this.noteT < 2.2) {
      text = this.note;
      c = "e";
    } else if (this.flights.some((f) => f.delay > 0)) text = "";
    else text = this.statusText(deal, b);
    // On its side in the side column under the signs (the figures go under the cards: see draw).
    if (this.frame.side) return drawInfo(g, this.frame, text, y, footLabels(), this.signsBottom(), c);
    if (text) g.text(text, g.w / 2, Math.round(this.toScreen({ x: 0, y }).y), c, { align: "center", shadow: "0" });
    // The figures beside the pile.
    const at = this.toScreen({ x: PILE_X + CW, y: this.deckY });
    const ix = Math.round(at.x) + 12;
    const dy = Math.round(at.y);
    this.figures().forEach(([s, col], k) => g.text(s, ix, dy + 1 + k * 10, col, { shadow: "0" }));
  }

  private drawOut(g: Gfx): void {
    const b = this.rules.board(this.own);
    this.drawShort(g, this.outPanel(), t("Out of cards"), t("Cleared {n} of {all}", { n: this.rules.clearedCount(b), all: b.removed.length }), this.outPay(), t("Undo or try again?"));
  }
}
