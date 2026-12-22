// SPDX-FileCopyrightText: 2026 Tim Teichmann
// SPDX-License-Identifier: AGPL-3.0-only
/**
 * The Pyramid table: the pyramid of cards on the baize, the stock and the
 * waste along the bottom, and undo / restart / hint along the edge.
 *
 * A tap picks a card up (it lifts and glows); a second tap on a card that
 * makes 13 with it takes both off: they fly together and vanish in a puff.
 * A King goes on its own at the first tap. The rules live in pyramid.ts and
 * change instantly; everything here only animates the result, as at the
 * Tideturn table (scene.ts).
 */
import { msg, t, tn } from "../../engine/i18n";
import { entries } from "../../core/economy";
import type { Game } from "../../core/game";
import { audio } from "../../engine/audio";
import type { Point } from "../../engine/display";
import { textWidth } from "../../engine/font";
import { clamp01, shakeOffset, wobble } from "../../engine/fx";
import type { Gfx } from "../../engine/gfx";
import type { PaletteKey } from "../../engine/palette";
import { Button, undoIcon, drawHintArrow, drawHintArrowRight } from "../../engine/ui";
import type { HouseState } from "./house";
import { rankOf, type Card } from "./logic";
import {
  DRAW, LAYOUTS, SUM, WASTE, board, clearedCount, coinState, collectRound, draw, finishDeal, hint, isCleared, isOut, isUncovered, takeCoin,
  openCard, partialReward, partsOf, restart, take, takes, undo, wasteTop,
  type PyramidBoard, type PyramidDeal, type PyramidState,
} from "./pyramid";
import { AT, SLIDE_OUT, THANKS, drawOrder } from "./room";
import { CH, CW, RANK_LABELS } from "./sprites";
import { recordFind } from "../finds";
import { TableScene, loadHouse, tableState, type Flight as CardFlight } from "./table";
import { drawInfo, footLabels, type Rect } from "../frame";

/** Horizontal step per half card and vertical step per row (as at Tideturn). */
const STEP_X = (CW + 1) / 2;
const STEP_Y = 13;
/** Height of the tallest pyramid (seven rows). */
const MAX_TAB_H = 6 * STEP_Y + CH;
const STOCK_X = 20;
const WASTE_X = 60;
/** On its side: the stock over the waste at the cloth's left, and the line of figures under the cards. */
const DECK_X = 6;
const DECK_GAP = 10;
const DECK_H = 2 * CH + DECK_GAP;
const STATS_H = 14;

type Dest = { kind: "slot"; i: number } | { kind: "waste" } | { kind: "stock" } | { kind: "gone" };

type Flight = CardFlight<Dest>;

interface Celebration {
  t: number;
  deal: PyramidDeal;
  board: PyramidBoard;
  burst: boolean;
  /** The lucky coin was won. */
  won: boolean;
}

const FLY = 0.24;
const label = (c: Card): string => RANK_LABELS[rankOf(c) - 1]!;

export class PyramidScene extends TableScene {
  private ps: PyramidState;
  /** What a press went down on: a table slot, WASTE, or the stock. */
  private down: number | "stock" | null = null;
  private outShown = false;
  /** The card picked up, waiting for its partner: a slot or WASTE. */
  private selected: number | null = null;
  private flights: Flight[] = [];
  private shakes = new Map<number, number>();
  private landT = new Map<number | "waste", number>();
  private stockHop = 10;
  private party: Celebration | null = null;
  private hintMove: number | null = null;

  constructor(game: Game, house: HouseState = loadHouse(game)) {
    super(game, house, "pyramid");
    this.ps = tableState<PyramidState>(game, house, "pyramid");
    // A table saved already cleared is handed in right away, with a coin won on it.
    const coin = isCleared(board(this.ps)) ? takeCoin(this.ps) : null;
    const r = finishDeal(this.ps);
    if (r) this.game.grant(r);
    if (r && coin) {
      recordFind(this.game, "coin");
      this.game.grant(coin, false);
    }
    this.persist();
  }

  protected entered(): void {
    this.dealIn(0.15);
  }

  protected tableHeight(): number {
    return MAX_TAB_H + (this.frame.side ? STATS_H : 0);
  }

  protected layout(): void {
    this.outShown = !this.party && isOut(this.ps);
    this.layoutRoom();
    if (this.frame.side) {
      // The stock over the waste, in the middle of the cloth's height.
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
      const pay = partialReward(this.ps.deal, clearedCount(board(this.ps))).tincture ?? 0;
      this.ui.add(new Button(p.x + 8, p.y + p.h - 20, 62, 14, t("Try again"), () => this.doRestart()));
      this.ui.add(new Button(p.x + p.w - 70, p.y + p.h - 20, 62, 14, pay > 0 ? t("Collect") : t("Next deal"), () => this.doCollect(), { style: "primary" }));
    }
  }

  // ---- geometry ----

  private view(): { deal: PyramidDeal; board: PyramidBoard } {
    const p = this.party;
    if (p && p.t < AT + THANKS + SLIDE_OUT) return { deal: p.deal, board: p.board };
    return { deal: this.ps.deal, board: board(this.ps) };
  }

  private tabBox(deal: PyramidDeal = this.view().deal): { x: number; y: number } {
    const l = LAYOUTS[deal.layout]!;
    const cols = Math.max(...l.slots.map((s) => s.col)) + 2;
    const rows = Math.max(...l.slots.map((s) => s.row)) + 1;
    const tabH = (rows - 1) * STEP_Y + CH;
    const area = this.tabArea();
    return {
      x: area.x + Math.round((area.w - (cols * STEP_X - 1)) / 2),
      y: area.y + Math.floor((area.h - tabH) / 2),
    };
  }

  /** Where the layout is centred: above the stock, or on its side right of it, above the figures. */
  private tabArea(): { x: number; y: number; w: number; h: number } {
    if (this.frame.side) {
      const f = this.felt();
      const x = f.x + DECK_X + CW + 6;
      return { x, y: f.y, w: f.x + f.w - x, h: f.h - STATS_H };
    }
    const y = this.room.feltTop + 8;
    return { x: 0, y, w: this.board.w, h: this.deckY - 16 - y };
  }

  private home(i: number, deal: PyramidDeal = this.view().deal): Point {
    const s = LAYOUTS[deal.layout]!.slots[i]!;
    const b = this.tabBox(deal);
    return { x: b.x + s.col * STEP_X, y: b.y + s.row * STEP_Y };
  }

  private stockPos(left: number): Point {
    const x = this.frame.side ? this.felt().x + DECK_X : STOCK_X;
    return { x, y: this.deckY - Math.min(3, Math.floor(left / 4)) };
  }

  private wastePos(): Point {
    if (this.frame.side) return { x: this.felt().x + DECK_X, y: this.deckY + CH + DECK_GAP };
    return { x: WASTE_X, y: this.deckY };
  }

  /** Where a card at a place (a slot or WASTE) sits. */
  private placePos(at: number): Point {
    return at === WASTE ? this.wastePos() : this.home(at);
  }

  /** Where the cards of a take meet and vanish: between the two, or just above a King. */
  private meetPos(parts: readonly number[]): Point {
    const ps = parts.map((at) => this.placePos(at));
    if (ps.length === 1) return { x: ps[0]!.x, y: ps[0]!.y - 12 };
    return { x: Math.round((ps[0]!.x + ps[1]!.x) / 2), y: Math.round((ps[0]!.y + ps[1]!.y) / 2) - 8 };
  }

  private outPanel() {
    const w = 150;
    const h = 68;
    return this.panelOver(this.tabArea(), w, h);
  }

  // ---- for the lesson (see pyramidLesson.ts) ----

  /** The card at a place (a slot, or WASTE), on the screen. */
  lessonPlace(at: number): Rect {
    const q = this.placePos(at);
    return this.screenRect({ x: q.x, y: q.y, w: CW, h: CH });
  }

  /** The stock, on the screen. */
  lessonStock(): Rect {
    const q = this.stockPos(0);
    return this.screenRect({ x: q.x, y: q.y, w: CW, h: CH });
  }

  /** The stock with the tag that counts its cards, on the screen. */
  lessonStockLit(): Rect {
    const q = this.stockPos(0);
    return this.screenRect({ x: q.x, y: q.y, w: CW, h: CH + 6 });
  }

  /** The card picked up, waiting for its partner. */
  get lessonSelected(): number | null {
    return this.selected;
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

  private onWaste(p: Point): boolean {
    const w = this.wastePos();
    return wasteTop(this.view().board) !== null && p.x >= w.x - 3 && p.x < w.x + CW + 3 && p.y >= w.y - 4 && p.y < w.y + CH + 4;
  }

  private onStock(p: Point): boolean {
    const s = this.stockPos(0);
    return p.x >= s.x - 4 && p.x < s.x + CW + 4 && p.y >= s.y - 6 && p.y < s.y + CH + 4;
  }

  private slotHidden(i: number): boolean {
    return this.flights.some((f) => f.dest.kind === "slot" && f.dest.i === i);
  }

  protected busy(): boolean {
    return this.party !== null;
  }

  // ---- input ----

  pointerDown(p: Point): void {
    this.downAt = null;
    if (this.ui.down(p)) return;
    p = this.toBoard(p);
    this.downAt = p;
    if (this.busy() || this.outShown) {
      this.down = null;
      return;
    }
    this.down = this.onStock(p) ? "stock" : this.onWaste(p) ? WASTE : this.slotAt(p);
  }

  pointerMove(p: Point): void {
    this.ui.move(p);
  }

  pointerUp(p: Point): void {
    if (this.ui.up(p)) return;
    p = this.toBoard(p);
    const d = this.down;
    this.down = null;
    if (d === null && !this.outShown && this.isBackdropTap(p) && this.slotAt(p) === null && !this.onStock(p) && !this.onWaste(p)) {
      if (this.selected !== null) this.selected = null;
      return this.tapBackdrop(p);
    }
    if (d === null || this.busy() || this.outShown) return;
    if (d === "stock" && this.onStock(p)) this.tapStock();
    else if (d === WASTE && this.onWaste(p)) this.tapCard(WASTE);
    else if (typeof d === "number" && d !== WASTE && this.slotAt(p) === d) this.tapCard(d);
  }

  pointerCancel(): void {
    this.ui.cancel();
    this.down = null;
  }

  private refuseCard(at: number, text: string): void {
    this.shakes.set(at, 0);
    audio.sfx("invalid");
    this.say(text);
  }

  private tapCard(at: number): void {
    this.landAll();
    this.hintMove = null;
    const before = board(this.ps);
    const card = openCard(this.ps.deal, before, at);
    if (card === null) return this.refuseCard(at, t("Clear the cards on top first"));
    if (rankOf(card) === SUM) {
      take(this.ps, at);
      this.selected = null;
      return this.took([at], [card]);
    }
    const sel = this.selected;
    if (sel === null || sel === at) {
      // Pick a card up, or put it back down.
      this.selected = sel === at ? null : at;
      audio.sfx(sel === at ? "drop" : "pick");
      return;
    }
    const other = openCard(this.ps.deal, before, sel)!;
    if (!take(this.ps, sel, at)) {
      const sum = rankOf(other) + rankOf(card);
      this.shakes.set(sel, 0);
      this.selected = at;
      return this.refuseCard(at, t("{a} and {b} make {sum}, not 13", { a: label(other), b: label(card), sum }));
    }
    this.selected = null;
    this.took([sel, at], [other, card]);
  }

  /** Cards taken off: they fly together and vanish, and the deal may be won. */
  private took(parts: number[], cards: Card[]): void {
    const meet = this.meetPos(parts);
    const c = this.ps.deal.coin;
    if (c !== undefined && parts.includes(c)) {
      if (coinState(this.ps.deal, this.ps.moves) === "won") audio.sfx("clang", 4);
      else this.say(t("Paired on the table: the coin is gone"));
    }
    parts.forEach((at, k) => {
      this.flights.push({ card: cards[k]!, from: this.placePos(at), to: meet, t: 0, dur: FLY, delay: 0, arc: 6, flip: 0, dest: { kind: "gone" } });
    });
    audio.sfx("match", Math.min(6, this.chain() - 1));
    this.note = "";
    const b = board(this.ps);
    if (isCleared(b)) this.cleared(b);
    else this.afterMove();
    this.persist();
  }

  private tapStock(): void {
    this.landAll();
    this.hintMove = null;
    const left = this.ps.deal.stock.length - board(this.ps).drawn;
    if (!draw(this.ps)) {
      this.stockHop = 0;
      audio.sfx("invalid");
      return;
    }
    if (this.selected === WASTE) this.selected = null;
    audio.sfx("card");
    const card = wasteTop(board(this.ps))!;
    this.flights.push({ card, from: this.stockPos(left), to: this.wastePos(), t: 0, dur: FLY + 0.04, delay: 0, arc: 8, flip: 1, dest: { kind: "waste" } });
    this.note = "";
    this.afterMove();
    this.persist();
  }

  /** Takes since the stock was last turned. */
  private chain(): number {
    let n = 0;
    for (let k = this.ps.moves.length - 1; k >= 0 && this.ps.moves[k] !== DRAW; k--) n++;
    return n;
  }

  private afterMove(): void {
    if (isOut(this.ps) !== this.outShown) this.layout();
  }

  private landAll(): void {
    if (this.party) return;
    for (const f of this.flights) this.land(f);
    this.flights = [];
  }

  private land(f: Flight): void {
    if (f.dest.kind === "slot") this.landT.set(f.dest.i, 0);
    if (f.dest.kind === "waste") this.landT.set("waste", 0);
  }

  private cleared(b: PyramidBoard): void {
    const deal = this.ps.deal;
    const coin = takeCoin(this.ps);
    const reward = finishDeal(this.ps)!;
    this.party = { t: 0, deal, board: b, burst: false, won: coin !== null };
    this.outShown = false;
    this.selected = null;
    const from = this.payFrom();
    this.rewards.pay(reward, from.x, from.y, AT + 0.35);
    if (deal.coin !== undefined) {
      const h = this.home(deal.coin, deal);
      this.payCoin(coin, h.x + CW / 2, h.y + CH / 2, AT + 0.55);
    }
  }

  private doUndo(): void {
    if (this.busy()) return;
    this.landAll();
    this.hintMove = null;
    this.selected = null;
    const before = board(this.ps);
    const m = undo(this.ps);
    if (m === null) return this.refuse(t("Nothing to undo"));
    audio.sfx("undo");
    const after = board(this.ps);
    if (m === DRAW) {
      const left = this.ps.deal.stock.length - after.drawn;
      this.flights.push({ card: wasteTop(before)!, from: this.wastePos(), to: this.stockPos(left), t: 0, dur: FLY, delay: 0, arc: 8, flip: -1, dest: { kind: "stock" } });
    } else {
      // The cards come back out of the puff they went into.
      const parts = partsOf(m);
      const meet = this.meetPos(parts);
      const cards = before.gone.slice(-parts.length);
      parts.forEach((at, k) => {
        const dest: Dest = at === WASTE ? { kind: "waste" } : { kind: "slot", i: at };
        this.flights.push({ card: cards[k]!, from: meet, to: this.placePos(at), t: 0, dur: FLY, delay: 0, arc: 6, flip: 0, dest });
      });
      this.puff(meet.x + CW / 2, meet.y + CH / 2, ["6", "5"], 4);
    }
    this.note = "";
    this.afterMove();
    this.persist();
  }

  private doRestart(): void {
    if (this.busy()) return;
    this.hintMove = null;
    this.selected = null;
    if (this.ps.moves.length === 0) return;
    restart(this.ps);
    this.flights = [];
    this.note = "";
    this.layout();
    this.dealIn(0);
    this.persist();
  }

  private doHint(): void {
    if (this.busy() || this.outShown) return;
    this.landAll();
    const m = hint(this.ps);
    if (m === null) return this.refuse(t("No clear from here - try undo"));
    audio.sfx("ping", 2);
    this.selected = null;
    this.hintMove = m;
  }

  private doCollect(): void {
    if (this.busy()) return;
    const p = this.outPanel();
    const deal = this.ps.deal;
    const coin = isOut(this.ps) ? takeCoin(this.ps) : null;
    const r = collectRound(this.ps);
    if (!r) return;
    if (deal.coin !== undefined) {
      const h = this.home(deal.coin, deal);
      this.payCoin(coin, h.x + CW / 2, h.y + CH / 2, 0.2);
    }
    this.flights = [];
    this.note = "";
    this.selected = null;
    this.layout();
    if (entries(r).length) {
      audio.sfx("reward");
      this.rewards.pay(r, p.x + p.w / 2, p.y + 20, 0, false);
    }
    this.cardT = 0;
    this.dealIn(0.2);
    this.persist();
  }

  /** Deal the live pyramid out from the stock, card by card. */
  private dealIn(delay: number): void {
    const s = this.ps;
    const b = board(s);
    const from = this.stockPos(s.deal.stock.length);
    audio.sfx("card");
    s.deal.table.forEach((card, i) => {
      if (b.removed[i]) return;
      this.flights.push({ card, from, to: this.home(i, s.deal), t: 0, dur: 0.22, delay: delay + i * 0.03, arc: 6, flip: 1, dest: { kind: "slot", i } });
    });
  }

  // ---- effects ----

  private landFx(f: Flight): void {
    if (f.dest.kind === "gone") {
      const x = f.to.x + CW / 2;
      const y = f.to.y + CH / 2;
      this.fx.burst(x, y, 8, 34, { life: 0.4, twinkle: true, drag: 0.06 }, ["6", "g", "f"]);
      this.puff(x, y, ["6", "7"], 4);
    } else if (f.dest.kind === "waste") {
      const x = f.to.x + CW / 2;
      const y = f.to.y + CH;
      this.fx.add({ x: x - 9, y: y - 1, vx: -18, vy: -6, drag: 0.02, life: 0.25, color: "o" });
      this.fx.add({ x: x + 9, y: y - 1, vx: 18, vy: -6, drag: 0.02, life: 0.25, color: "o" });
    }
  }

  private celebrate(): void {
    audio.sfx("win");
    const b = this.tabBox(this.party?.deal);
    this.fx.burst(this.board.cx, b.y + 8, 14, 50, { g: 40, life: 0.7, drag: 0.1 }, ["6", "g", "k", "5"]);
    this.confetti();
    this.shake = 0.06;
  }

  // ---- frame ----

  update(dt: number): void {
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
      this.drawDeck(bg);
      for (const f of this.flights) this.drawFlight(bg, f, f.dest.kind === "gone" ? 1.08 - clamp01(f.t) * 0.5 : 1.08); // taken cards shrink into their puff
      if (this.hintMove !== null && this.flights.length === 0) this.drawHint(bg, this.hintMove);
      this.fx.draw(bg);
      if (this.frame.side) this.drawFigures(bg);
    });
    this.rewards.drawIcons(g);
    if (sh) g.ctx.restore();
    const p = this.party;
    if (p) drawOrder(g, p.deal, p.t >= AT ? p.t - AT : null, Infinity, this.room.time, this.frame.card);
    else drawOrder(g, this.ps.deal, null, this.cardT, this.room.time, this.frame.card);
    this.rewards.drawTopBar(g, msg("Tavern"), "g");
    this.drawInfo(g);
    if (this.outShown) this.drawOut(g);
    this.rewards.drawFloaters(g);
    this.findLabel.draw(g, this.frame.play.x + 2, g.w - 2);
    this.ui.draw(g);
  }

  /** Places that are part of some take right now, to light up for newcomers (with a card picked up: its partners). */
  private glowing(): Set<number> {
    if (this.ps.solved >= 3 || this.party || this.outShown) return new Set();
    const ms = takes(this.ps.deal, board(this.ps)).map(partsOf);
    const sel = this.selected;
    if (sel !== null) return new Set(ms.filter((ps) => ps.includes(sel) && ps.length === 2).flatMap((ps) => ps.filter((at) => at !== sel)));
    return new Set(ms.flat());
  }

  /** The lift and glow of the picked-up card. */
  private drawPicked(g: Gfx, x: number, y: number): void {
    const pulse = 0.55 + Math.sin(this.room.time * 4) * 0.2;
    g.rectA(x - 1, y - 1, CW + 2, CH + 2, "g", pulse);
  }

  private drawCards(g: Gfx): void {
    const { deal, board: b } = this.view();
    const l = LAYOUTS[deal.layout]!;
    const glow = this.glowing();
    deal.table.forEach((card, i) => {
      if (b.removed[i] || this.slotHidden(i)) return;
      const h = this.home(i);
      let x = h.x;
      const picked = this.selected === i && !this.party;
      const y = h.y - (picked ? 2 : 0);
      const shake = this.shakes.get(i);
      if (shake !== undefined) x += Math.round(Math.sin(shake * 45) * 1.5 * (1 - shake / 0.3));
      const land = this.landT.get(i);
      const [sx, sy] = land !== undefined ? wobble(land / 0.4, 0.12) : [1, 1];
      g.rectA(x + 2, h.y + 2, CW, CH, "0", picked ? 0.4 : 0.3);
      if (picked) this.drawPicked(g, x, y);
      else if (glow.has(i)) g.rectA(x - 1, y - 1, CW + 2, CH + 2, "g", 0.35 + Math.sin(this.room.time * 3) * 0.15);
      this.drawCard(g, card, x, y, { sx, sy });
      if (!isUncovered(l, b, i)) g.rectA(x, y, CW, CH, "0", 0.22);
    });
    // The lucky coin: on its card's free top corner, or left on the cloth once its card went with a stock card.
    if (deal.coin !== undefined) {
      const st = this.party ? (this.party.won ? "won" : null) : coinState(deal, this.ps.moves);
      const h = this.home(deal.coin, deal);
      if (st && st !== "lost" && !(this.party && this.party.t >= AT + 0.55)) this.drawCardCoin(g, h.x, h.y, st);
    }
  }

  private drawDeck(g: Gfx): void {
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
      const tag = String(left);
      // A pixel clear of the lit edge on the left and of the border on the right.
      const tw = textWidth(tag, true) + 5;
      const tx = s.x + Math.floor((CW - tw) / 2);
      g.panel(tx, this.deckY + CH - 3, tw, 9, "g", "a", "f");
      g.text(tag, tx + 3, this.deckY + CH - 1, "a", { small: true });
    }
    // The waste: its top card (which plays) and the edges of the two under it.
    const hidden = this.flights.filter((f) => f.dest.kind === "waste").length;
    const waste = b.waste.slice(0, b.waste.length - hidden);
    const p = this.wastePos();
    g.frame(p.x + 1, p.y + 1, CW - 2, CH - 2, "o");
    const shown = waste.slice(-3);
    const glow = this.glowing();
    shown.forEach((c, k) => {
      const off = (shown.length - 1 - k) * 3;
      const top = k === shown.length - 1;
      const land = top ? this.landT.get("waste") : undefined;
      const [sx, sy] = land !== undefined ? wobble(land / 0.4, 0.15) : [1, 1];
      const picked = top && this.selected === WASTE && !this.party;
      let x = p.x - off;
      const shake = top ? this.shakes.get(WASTE) : undefined;
      if (shake !== undefined) x += Math.round(Math.sin(shake * 45) * 1.5 * (1 - shake / 0.3));
      const y = p.y - (picked ? 2 : 0);
      if (top) g.rectA(p.x + 1, p.y + CH, CW - 2, 1, "0", 0.35);
      if (picked) this.drawPicked(g, x, y);
      else if (top && glow.has(WASTE)) g.rectA(x - 1, y - 1, CW + 2, CH + 2, "g", 0.35 + Math.sin(this.room.time * 3) * 0.15);
      this.drawCard(g, c, x, y, { sx, sy, white: land !== undefined && land < 0.035 });
    });
  }

  private drawHint(g: Gfx, m: number): void {
    const bob = Math.round(Math.sin(this.room.time * 3));
    if (m === DRAW) {
      const p = this.stockPos(this.ps.deal.stock.length - board(this.ps).drawn);
      // From the left: the status line sits right above the stock.
      return drawHintArrowRight(g, p.x - 8 + bob, p.y + Math.floor(CH / 2), "6");
    }
    for (const at of partsOf(m)) {
      const p = this.placePos(at);
      drawHintArrow(g, p.x + CW / 2, p.y - 8 + bob, "g");
    }
  }

  private drawInfo(g: Gfx): void {
    const y = this.deckY - 11;
    const { deal, board: b } = this.view();
    let text: string;
    let c: PaletteKey = "f";
    if (this.party) text = this.party.t >= AT ? t("Pyramid cleared!") : "";
    else if (this.outShown) text = "";
    else if (this.note && this.noteT < 2.2) {
      text = this.note;
      c = "e";
    } else if (this.flights.some((f) => f.delay > 0)) text = "";
    else if (this.selected !== null) {
      const card = openCard(deal, b, this.selected);
      text = card === null ? "" : t("{a} needs a {b}", { a: label(card), b: RANK_LABELS[SUM - rankOf(card) - 1]! });
    } else if (this.ps.moves.length === 0 && this.ps.solved < 2) text = t("Tap two cards that make 13");
    else if (this.ps.moves.length < 2 && coinState(deal, this.ps.moves) === "open") text = t("Lucky coin! Pair its card with the stock");
    else if (takes(deal, b).length === 0 && b.drawn < deal.stock.length) text = t("Nothing pairs - turn the stock");
    else text = tn(deal.table.length - clearedCount(b), "{n} card left on the table", "{n} cards left on the table");
    // On its side in the side column under the signs (the figures go under the cards: drawFigures).
    if (this.frame.side) return drawInfo(g, this.frame, text, y, footLabels(), this.signsBottom(), c);
    if (text) g.text(text, g.w / 2, Math.round(this.toScreen({ x: 0, y }).y), c, { align: "center", shadow: "0" });
    const at = this.toScreen({ x: WASTE_X + CW, y: this.deckY });
    const ix = Math.round(at.x) + 12;
    const dy = Math.round(at.y);
    g.text(t(LAYOUTS[deal.layout]!.name), ix, dy + 1, "e", { shadow: "0" });
    g.text(t("Deal {n}", { n: this.ps.rounds + (this.party ? 0 : 1) }), ix, dy + 11, "p", { shadow: "0" });
  }

  /** On its side: the layout's name and the deal in a line under the cards. */
  private drawFigures(g: Gfx): void {
    const { deal } = this.view();
    const a = this.tabArea();
    this.drawStats(g, [[t(LAYOUTS[deal.layout]!.name), "e"], [t("Deal {n}", { n: this.ps.rounds + (this.party ? 0 : 1) }), "p"]], a.x + a.w / 2, a.y + a.h + 4);
  }

  private drawOut(g: Gfx): void {
    const b = board(this.ps);
    const cleared = clearedCount(b);
    this.drawShort(g, this.outPanel(), t("Out of cards"), t("Cleared {n} of {all}", { n: cleared, all: b.removed.length }), partialReward(this.ps.deal, cleared).tincture ?? 0, t("Undo or try again?"));
  }
}
