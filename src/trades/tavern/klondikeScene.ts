// SPDX-FileCopyrightText: 2026 Tim Teichmann
// SPDX-License-Identifier: AGPL-3.0-only
/**
 * The Klondike table: the stock, the waste and the four foundations in a
 * row along the top of the cloth, the seven columns under them. A card is
 * tapped to send it where it fits (home first) or dragged to where it
 * should go; the stock is tapped to turn a card, or the waste over.
 *
 * The rules live in klondike.ts and change at once; everything here only
 * animates the result. Every move is shown by comparing where each card
 * lay before and after it, so moves, undo, cards turning up and the deal
 * itself all fly the same way. A card in flight is hidden where it lands
 * until it gets there.
 */
import { t, tn } from "../../engine/i18n";
import { msg } from "../../engine/i18n";
import { entries } from "../../core/economy";
import type { Game } from "../../core/game";
import { audio } from "../../engine/audio";
import type { Point } from "../../engine/display";
import { textWidth } from "../../engine/font";
import { shakeOffset, wobble } from "../../engine/fx";
import type { Gfx } from "../../engine/gfx";
import type { PaletteKey } from "../../engine/palette";
import { Button, drawHintArrow, drawHintArrowRight, undoIcon } from "../../engine/ui";
import { DECK, SUITS, cardOf, suitOf, type Card } from "./logic";
import {
  COLUMNS, DRAW, FOUNDATION, RECYCLE, WASTE, autoMove, board, cardMoves, cardsAt, coinState, collectRound, finishDeal, finishingMoves, fitsColumn, fitsHome,
  hint, home, homeCount, isOut, isWon, moveCode, moveParts, move, partialReward, recyclesLeft, restart, stockLeft, takeCoin, turnStock, undo, wasteTop,
  type KlondikeBoard, type KlondikeDeal, type KlondikeState,
} from "./klondike";
import { CH, CW } from "./sprites";
import type { HouseState } from "./house";
import { AT, SLIDE_OUT, THANKS, drawOrder } from "./room";
import { TableScene, loadHouse, tableState, type Flight as CardFlight } from "./table";
import { drawInfo, footLabels, type Rect } from "../frame";

// ---- geometry ----

/** How far down a face-down card and a face-up card lie on the one before, as far as the cloth allows. */
const DOWN_STEP = 4;
const UP_STEP = 13;
/** The least they close up to on a short cloth: the rank still shows on a face-up card. */
const MIN_DOWN_STEP = 2;
const MIN_UP_STEP = 9;
/** Between the row along the top and the columns. */
const ROW_GAP = 6;
/** Upright: room under the columns for the status line, over the table's rim. */
const STATUS_H = 13;
/** A drag starts once the finger has moved this far. */
const DRAG_START = 3;
const FLY = 0.2;

type Flight = CardFlight<null>;

/** Where a card lies on the cloth, and which way up. */
interface Spot {
  x: number;
  y: number;
  up: boolean;
}

/** A won deal on its way out. `t` counts from the last card home (below 0 while the last cards are still flying there). */
interface Celebration {
  t: number;
  deal: KlondikeDeal;
  board: KlondikeBoard;
  burst: boolean;
  won: boolean;
}

/** Cards picked up off a place: by a finger still down, moved far enough to be dragged, or not yet. */
interface Grab {
  from: number;
  n: number;
  /** Where the finger went down, and the top card's offset from it. */
  at: Point;
  dx: number;
  dy: number;
  dragging: boolean;
  /** Where the finger is now. */
  now: Point;
}

export class KlondikeScene extends TableScene {
  private ks: KlondikeState;
  private grab: Grab | null = null;
  private stockDown = false;
  private outShown = false;

  // ---- visual-only state ----
  private flights: Flight[] = [];
  /** A card that didn't fit, shaking its head, and how long since. */
  private shakes = new Map<Card, number>();
  /** Cards just landed, wobbling. */
  private landT = new Map<Card, number>();
  private stockHop = 10;
  private party: Celebration | null = null;
  private hintMove: number | null = null;

  // ---- layout ----
  private x0 = 0;
  private gap = 2;
  private topY = 0;
  private tabY = 0;
  private bottom = 0;

  constructor(game: Game, house: HouseState = loadHouse(game)) {
    super(game, house, "klondike");
    this.ks = tableState<KlondikeState>(game, house, "klondike");
    // A table saved already won is handed in right away, with a coin won on it.
    const coin = isWon(board(this.ks)) ? takeCoin(this.ks) : null;
    const r = finishDeal(this.ks);
    if (r) {
      this.game.grant(r);
      if (coin) this.game.grant(coin, false);
    }
  }

  protected entered(): void {
    this.dealIn(0.15);
  }

  /** The cloth as tall as it gets: the columns need every row they can have. */
  protected tableHeight(): number {
    return CH + ROW_GAP + 6 * DOWN_STEP + 12 * UP_STEP + CH;
  }

  protected busy(): boolean {
    return this.party !== null;
  }

  protected layout(): void {
    this.outShown = !this.party && isOut(this.ks);
    this.layoutRoom();
    const a = this.area();
    this.gap = Math.max(1, Math.min(6, Math.floor((a.w - COLUMNS * CW) / (COLUMNS - 1))));
    const w = COLUMNS * CW + (COLUMNS - 1) * this.gap;
    this.x0 = a.x + Math.floor((a.w - w) / 2);
    this.topY = a.y;
    this.tabY = a.y + CH + ROW_GAP;
    this.bottom = a.y + a.h;
    this.addFootButtons([
      [t("Undo"), () => this.doUndo(), { icon: undoIcon }],
      [t("Restart"), () => this.doRestart()],
      [t("Hint"), () => this.doHint(), { style: "primary", enabled: !this.outShown }],
    ]);
    if (this.outShown) {
      const p = this.outPanel();
      const pay = partialReward(this.ks.deal, homeCount(board(this.ks))).tincture ?? 0;
      this.ui.add(new Button(p.x + 8, p.y + p.h - 20, 62, 14, t("Try again"), () => this.doRestart()));
      this.ui.add(new Button(p.x + p.w - 70, p.y + p.h - 20, 62, 14, pay > 0 ? t("Collect") : t("Next deal"), () => this.doCollect(), { style: "primary" }));
    }
  }

  /** The cloth the cards are laid out on: upright from the table's top down to the status line, on its side inside the rim. */
  private area(): { x: number; y: number; w: number; h: number } {
    if (this.frame.side) {
      const f = this.felt();
      return { x: f.x, y: f.y + 2, w: f.w, h: f.h - 2 };
    }
    const y = this.room.feltTop + 8;
    const { w, h } = this.board;
    return { x: 4, y, w: w - 8, h: h - 25 - STATUS_H - y };
  }

  private outPanel() {
    return this.panelOver({ y: this.tabY, h: this.bottom - this.tabY }, 150, 68);
  }

  // ---- where things lie ----

  private colX(c: number): number {
    return this.x0 + c * (CW + this.gap);
  }

  private stockSpot(): Point {
    return { x: this.colX(0), y: this.topY };
  }

  private wasteSpot(): Point {
    return { x: this.colX(1), y: this.topY };
  }

  private homeSpot(suit: number): Point {
    return { x: this.colX(COLUMNS - SUITS + suit), y: this.topY };
  }

  /** How far apart the face-down and the face-up cards of column `c` lie, closed up to fit the cloth. */
  private steps(b: KlondikeBoard, c: number): [down: number, up: number] {
    const down = b.down[c]!;
    const up = b.cols[c]!.length - down;
    const room = this.bottom - this.tabY - CH;
    let ds = DOWN_STEP;
    let us = UP_STEP;
    if (up > 1 && down * ds + (up - 1) * us > room) us = Math.max(MIN_UP_STEP, Math.floor((room - down * ds) / (up - 1)));
    if (down * ds + (up - 1) * us > room) ds = MIN_DOWN_STEP;
    if (up > 1 && down * ds + (up - 1) * us > room) us = Math.max(4, Math.floor((room - down * ds) / (up - 1)));
    return [ds, us];
  }

  /** Top left of card `i` of column `c`. */
  private colSpot(b: KlondikeBoard, c: number, i: number): Point {
    const [ds, us] = this.steps(b, c);
    const down = b.down[c]!;
    const y = this.tabY + Math.min(i, down) * ds + Math.max(0, i - down) * us;
    return { x: this.colX(c), y };
  }

  /** Where every card lies on board `b`. Cards in the stock all lie on its top. */
  private spots(b: KlondikeBoard): Spot[] {
    const out: Spot[] = new Array(DECK);
    b.cols.forEach((col, c) => col.forEach((card, i) => (out[card] = { ...this.colSpot(b, c, i), up: i >= b.down[c]! })));
    const w = this.wasteSpot();
    const st = this.stockSpot();
    b.talon.forEach((card, j) => {
      if (j < b.pos) {
        // The waste fans its top three a little to the left.
        const k = Math.min(2, b.pos - 1 - j);
        out[card] = { x: w.x - k * 3, y: w.y, up: true };
      } else out[card] = { x: st.x, y: st.y, up: false };
    });
    for (let s = 0; s < SUITS; s++) for (let r = 1; r <= b.found[s]!; r++) out[cardOf(s, r)] = { ...this.homeSpot(s), up: true };
    return out;
  }

  /** The deal and board on show: the won one while it is celebrated, else the live one. */
  private view(): { deal: KlondikeDeal; board: KlondikeBoard } {
    const p = this.party;
    if (p && p.t < AT + THANKS + SLIDE_OUT) return { deal: p.deal, board: p.board };
    return { deal: this.ks.deal, board: board(this.ks) };
  }

  // ---- for the lesson (see klondikeLesson.ts) ----

  /** The top card of column `c` (where it would lie, if the column is empty), on the screen. */
  lessonColumn(c: number): Rect {
    const b = this.view().board;
    const n = b.cols[c]!.length;
    const q = n ? this.colSpot(b, c, n - 1) : { x: this.colX(c), y: this.tabY };
    return this.screenRect({ x: q.x, y: q.y, w: CW, h: CH });
  }

  /** The stock, on the screen. */
  lessonStock(): Rect {
    const q = this.stockSpot();
    return this.screenRect({ x: q.x, y: q.y, w: CW, h: CH });
  }

  /** The stock with the tag that counts its cards, on the screen. */
  lessonStockLit(): Rect {
    const q = this.stockSpot();
    return this.screenRect({ x: q.x, y: q.y, w: CW, h: CH + 6 });
  }

  /** The place and number of cards under point `p` that could be picked up, or null. */
  private pickAt(b: KlondikeBoard, p: Point): { from: number; n: number; top: Point } | null {
    const inCard = (q: Point, h = CH) => p.x >= q.x - 1 && p.x < q.x + CW + 1 && p.y >= q.y - 1 && p.y < q.y + h + 1;
    const w = this.wasteSpot();
    if (wasteTop(b) !== null && inCard(w)) return { from: WASTE, n: 1, top: w };
    for (let s = 0; s < SUITS; s++) if (b.found[s]! > 0 && inCard(this.homeSpot(s))) return { from: home(s), n: 1, top: this.homeSpot(s) };
    for (let c = 0; c < COLUMNS; c++) {
      const col = b.cols[c]!;
      for (let i = col.length - 1; i >= b.down[c]!; i--) {
        const q = this.colSpot(b, c, i);
        const h = i === col.length - 1 ? CH : this.colSpot(b, c, i + 1).y - q.y;
        if (inCard(q, h)) return { from: c, n: col.length - i, top: q };
      }
    }
    return null;
  }

  private onStock(p: Point): boolean {
    const s = this.stockSpot();
    return p.x >= s.x - 3 && p.x < s.x + CW + 3 && p.y >= s.y - 4 && p.y < s.y + CH + 4;
  }

  /** The place a card dropped with the finger at `p` would go: a column under it, or a foundation along the top. */
  private dropAt(p: Point, card: Card, n: number): number | null {
    if (p.y < this.tabY - 2 && p.y >= this.topY - 6) {
      // Anywhere over the foundations: its own suit's.
      if (n === 1 && p.x >= this.homeSpot(0).x - this.gap && p.x < this.homeSpot(SUITS - 1).x + CW + this.gap) return home(suitOf(card));
      return null;
    }
    for (let c = 0; c < COLUMNS; c++) {
      const x = this.colX(c);
      if (p.x >= x - Math.ceil(this.gap / 2) && p.x < x + CW + Math.floor(this.gap / 2) + 1) return c;
    }
    return null;
  }

  // ---- input ----

  pointerDown(p: Point): void {
    this.downAt = null;
    this.grab = null;
    this.stockDown = false;
    if (this.ui.down(p)) return;
    p = this.toBoard(p);
    this.downAt = p;
    if (this.busy() || this.outShown || this.finishing()) return;
    if (this.onStock(p)) {
      this.stockDown = true;
      return;
    }
    this.landAll();
    const pick = this.pickAt(board(this.ks), p);
    if (pick) this.grab = { from: pick.from, n: pick.n, at: p, dx: pick.top.x - p.x, dy: pick.top.y - p.y, dragging: false, now: p };
  }

  pointerMove(p: Point): void {
    this.ui.move(p);
    const g = this.grab;
    if (!g) return;
    g.now = this.toBoard(p);
    if (!g.dragging && Math.hypot(g.now.x - g.at.x, g.now.y - g.at.y) >= DRAG_START) {
      g.dragging = true;
      this.hintMove = null;
    }
  }

  pointerUp(p: Point): void {
    if (this.ui.up(p)) return;
    p = this.toBoard(p);
    const g = this.grab;
    this.grab = null;
    if (this.stockDown) {
      this.stockDown = false;
      if (this.onStock(p)) this.tapStock();
      return;
    }
    if (!g) {
      if (!this.outShown && this.isBackdropTap(p) && !this.inPlay(p)) this.tapBackdrop(p);
      return;
    }
    if (this.busy() || this.outShown) return;
    if (g.dragging) this.drop(g, p);
    else this.tapCards(g.from, g.n);
  }

  pointerCancel(): void {
    this.ui.cancel();
    this.grab = null;
    this.stockDown = false;
  }

  /** Over the cards' part of the cloth (no critters there). */
  private inPlay(p: Point): boolean {
    return p.x >= this.x0 - 2 && p.x < this.colX(COLUMNS - 1) + CW + 2 && p.y >= this.topY - 2 && p.y < this.bottom;
  }

  private tapCards(from: number, n: number): void {
    const before = board(this.ks);
    const m = autoMove(before, from, n);
    if (m === null) return this.noFit(before, from, n);
    this.play(m, before);
  }

  private drop(g: Grab, p: Point): void {
    const before = board(this.ks);
    const cards = cardsAt(before, g.from, g.n)!;
    const top = { x: Math.round(p.x + g.dx), y: Math.round(p.y + g.dy) };
    const lifted = new Map<Card, Point>(cards.map((c, k) => [c, { x: top.x, y: top.y + k * UP_STEP }]));
    // Where the dragged card's middle is, not the finger: that is what the player sees land.
    const to = this.dropAt({ x: top.x + CW / 2, y: top.y + 8 }, cards[0]!, g.n);
    const m = to === null ? null : moveCode(g.from, to, g.n);
    if (to === null || to === g.from || m === null || !cardMoves(before).includes(m)) {
      // Back where they came from.
      if (to !== null && to !== g.from) {
        audio.sfx("invalid");
        this.explain(before, cards[0]!, to);
      }
      this.animate(before, before, { from: lifted });
      return;
    }
    this.play(m, before, lifted);
  }

  /** Make move `m` (known to be legal from `before`), fly the cards, and see what it led to. */
  private play(m: number, before: KlondikeBoard, lifted?: Map<Card, Point>): void {
    this.hintMove = null;
    const coin = coinState(this.ks.deal, this.ks.moves);
    move(this.ks, m);
    const { to } = moveParts(m);
    // Home chimes a step higher the more cards are home.
    if (to >= FOUNDATION) audio.sfx("match", Math.min(6, Math.floor(homeCount(board(this.ks)) / 8)));
    else audio.sfx("card");
    let after = board(this.ks);
    if (coin === "open" && coinState(this.ks.deal, this.ks.moves) === "won") audio.sfx("clang", 4);
    this.animate(before, after, { from: lifted });
    // Every card face up and the stock used up: the rest go home by themselves.
    const rest = finishingMoves(after);
    let last = 0;
    if (rest) {
      const mid = after;
      for (const r of rest) move(this.ks, r);
      after = board(this.ks);
      // One after another, in the order they go home.
      const delays = new Map<Card, number>();
      const cols = mid.cols.map((col) => [...col]);
      rest.forEach((r, k) => delays.set(cols[moveParts(r).from]!.pop()!, (last = FLY + k * 0.07)));
      this.animate(mid, after, { delays });
    }
    this.note = "";
    if (isWon(after)) this.won(after, last);
    else if (isOut(this.ks) !== this.outShown) this.layout();
    this.persist();
  }

  private tapStock(): void {
    if (this.busy() || this.outShown || this.finishing()) return;
    this.landAll();
    this.hintMove = null;
    const before = board(this.ks);
    const coin = coinState(this.ks.deal, this.ks.moves);
    const m = turnStock(this.ks);
    if (m === null) {
      this.stockHop = 0;
      audio.sfx("invalid");
      if (stockLeft(before) === 0 && before.pos > 0) this.say(t("No more turns of the stock"));
      return;
    }
    audio.sfx("card");
    this.animate(before, board(this.ks));
    this.note = "";
    if (m === RECYCLE && coin === "open" && coinState(this.ks.deal, this.ks.moves) === "lost") this.say(t("The stock turned over: the coin is gone"));
    if (isOut(this.ks) !== this.outShown) this.layout();
    this.persist();
  }

  /** A tapped card that fits nowhere: a shake, and why. */
  private noFit(b: KlondikeBoard, from: number, n: number): void {
    const cards = cardsAt(b, from, n)!;
    this.shakes.set(cards[0]!, 0);
    audio.sfx("invalid");
    this.say(t("It fits nowhere yet"));
  }

  /** Why `card` can't go to place `to`. */
  private explain(b: KlondikeBoard, card: Card, to: number): void {
    if (to >= FOUNDATION) this.say(fitsHome(b, card) ? "" : t("Home goes up from the Ace, a suit each"));
    else if (b.cols[to]!.length === 0) this.say(t("Only a King goes in an empty column"));
    else if (!fitsColumn(b, card, to)) this.say(t("One lower, warm on cool or cool on warm"));
  }

  private won(b: KlondikeBoard, after: number): void {
    const deal = this.ks.deal;
    const coin = takeCoin(this.ks);
    const reward = finishDeal(this.ks)!;
    this.party = { t: -after, deal, board: b, burst: false, won: coin !== null };
    this.outShown = false;
    const from = this.payFrom();
    this.rewards.pay(reward, from.x, from.y, after + AT + 0.35);
    if (deal.coin !== undefined && coin) {
      const h = this.homeSpot(suitOf(deal.coin));
      this.payCoin(coin, h.x + CW / 2, h.y + CH / 2, after + AT + 0.55);
    }
  }

  /** The last cards are flying home by themselves. */
  private finishing(): boolean {
    return this.party !== null && this.party.t < 0;
  }

  private doUndo(): void {
    if (this.busy()) return;
    this.landAll();
    this.hintMove = null;
    const before = board(this.ks);
    if (undo(this.ks) === null) return this.refuse(t("Nothing to undo"));
    audio.sfx("undo");
    this.animate(before, board(this.ks));
    this.note = "";
    if (isOut(this.ks) !== this.outShown) this.layout();
    this.persist();
  }

  private doRestart(): void {
    if (this.busy()) return;
    this.hintMove = null;
    if (this.ks.moves.length === 0) return;
    restart(this.ks);
    this.flights = [];
    this.note = "";
    this.layout();
    this.dealIn(0);
    this.persist();
  }

  private doHint(): void {
    if (this.busy() || this.outShown) return;
    this.landAll();
    const m = hint(this.ks);
    if (m === null) return this.refuse(t("No clear from here - try undo"));
    audio.sfx("ping", 2);
    this.hintMove = m;
  }

  private doCollect(): void {
    if (this.busy()) return;
    const p = this.outPanel();
    const deal = this.ks.deal;
    const coin = isOut(this.ks) ? takeCoin(this.ks) : null;
    const r = collectRound(this.ks);
    if (!r) return;
    if (deal.coin !== undefined && coin) {
      const h = this.homeSpot(suitOf(deal.coin));
      this.payCoin(coin, h.x + CW / 2, h.y + CH / 2, 0.2);
    }
    this.flights = [];
    this.note = "";
    this.layout();
    if (entries(r).length) {
      audio.sfx("reward");
      // A share for the cards home: the deal isn't won, so it is no tide puzzle solved.
      this.rewards.pay(r, p.x + p.w / 2, p.y + 20, 0, false);
    }
    this.cardT = 0;
    this.dealIn(0.2);
    this.persist();
  }

  // ---- animation ----

  /**
   * Fly every card that lies elsewhere (or the other way up) on `after` than
   * on `before`: from `from` where given (cards let go by a drag), after
   * `delays` where given. Cards in the stock don't fly about inside it.
   */
  private animate(before: KlondikeBoard, after: KlondikeBoard, o: { from?: Map<Card, Point>; delays?: Map<Card, number> } = {}): void {
    const a = this.spots(before);
    const z = this.spots(after);
    for (let card = 0; card < DECK; card++) {
      const p = a[card]!;
      const q = z[card]!;
      const lifted = o.from?.get(card);
      const start = lifted ?? p;
      if (start.x === q.x && start.y === q.y && p.up === q.up) continue;
      if (!p.up && !q.up) continue;
      this.flights = this.flights.filter((f) => f.card !== card);
      const flip = p.up === q.up ? 0 : q.up ? 1 : -1;
      const far = Math.hypot(q.x - start.x, q.y - start.y);
      this.flights.push({
        card, from: { x: start.x, y: start.y }, to: { x: q.x, y: q.y }, t: 0, dur: far < 4 ? 0.12 : FLY,
        delay: o.delays?.get(card) ?? (far < 4 && flip !== 0 ? 0.12 : 0), arc: far < 20 ? 2 : 8, flip, dest: null, waits: o.delays?.has(card),
      });
    }
  }

  /** Land every card in flight at once (when the player is quicker than the animation). */
  private landAll(): void {
    if (this.party) return;
    for (const f of this.flights) this.landT.set(f.card, 0);
    this.flights = [];
  }

  /** Deal the live board out from the stock, column by column, the top cards turning up. */
  private dealIn(delay: number): void {
    const b = board(this.ks);
    const st = this.stockSpot();
    const z = this.spots(b);
    audio.sfx("card");
    let k = 0;
    // In dealing order: a card to each column, row by row.
    for (let row = 0; row < COLUMNS; row++) {
      for (let c = row; c < COLUMNS; c++) {
        const card = b.cols[c]![row];
        if (card === undefined) continue;
        const q = z[card]!;
        this.flights.push({ card, from: st, to: { x: q.x, y: q.y }, t: 0, dur: 0.2, delay: delay + k++ * 0.025, arc: 6, flip: q.up ? 1 : 0, back: !q.up, dest: null });
      }
    }
    // Whatever else lies out (a saved game): from the stock as well.
    for (let card = 0; card < DECK; card++) {
      const q = z[card]!;
      if (!q.up || this.flights.some((f) => f.card === card)) continue;
      this.flights.push({ card, from: st, to: { x: q.x, y: q.y }, t: 0, dur: 0.2, delay: delay + k++ * 0.025, arc: 6, flip: 1, dest: null });
    }
  }

  private celebrate(): void {
    audio.sfx("win");
    const h = this.homeSpot(0);
    this.fx.burst(h.x + (SUITS * (CW + this.gap)) / 2, h.y + CH / 2, 16, 50, { g: 40, life: 0.7, drag: 0.1 }, ["6", "g", "k", "5"]);
    this.confetti();
    this.shake = 0.06;
  }

  // ---- frame ----

  update(dt: number): void {
    const calmStep = this.beginUpdate(dt);
    this.stockHop += dt;
    for (const [k, v] of this.shakes) (v + dt > 0.3 ? this.shakes.delete(k) : this.shakes.set(k, v + dt));
    for (const [k, v] of this.landT) (v + dt > 0.4 ? this.landT.delete(k) : this.landT.set(k, v + dt));
    for (const f of this.flights) {
      if (f.delay > 0) f.delay -= dt;
      else f.t += dt / f.dur;
      if (f.t >= 1) {
        this.landT.set(f.card, 0);
        if (f.to.y <= this.topY + 1 && f.to.x >= this.homeSpot(0).x - 1) this.homeFx(f.to);
      }
    }
    this.flights = this.flights.filter((f) => f.t < 1);
    const p = this.party;
    if (p) {
      const before = p.t;
      p.t += dt;
      if (!p.burst && p.t >= AT) {
        p.burst = true;
        this.celebrate();
      }
      if (before < AT + THANKS + SLIDE_OUT && p.t >= AT + THANKS + SLIDE_OUT) {
        // The next patron sits down and the next deal is dealt.
        this.party = null;
        this.cardT = 0;
        this.flights = [];
        this.layout();
        this.dealIn(0.2);
      }
    }
    this.endUpdate(dt, calmStep);
  }

  /** A little sparkle where a card lands home. */
  private homeFx(at: Point): void {
    this.fx.add({ x: at.x + 3, y: at.y + CH - 1, vx: -14, vy: -6, drag: 0.02, life: 0.25, color: "o" });
    this.fx.add({ x: at.x + CW - 3, y: at.y + CH - 1, vx: 14, vy: -6, drag: 0.02, life: 0.25, color: "o" });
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
      this.drawTable(bg);
      // Cards waiting to go home lie in their columns, top-down; the ones on their way fly over them.
      const waiting = this.flights.filter((f) => f.delay > 0 && f.waits).sort((a, z) => a.from.y - z.from.y);
      for (const f of waiting) this.drawFlight(bg, f, 1.04);
      for (const f of this.flights) if (!waiting.includes(f)) this.drawFlight(bg, f, 1.04);
      this.drawDragged(bg);
      if (this.hintMove !== null && this.flights.length === 0 && !this.grab?.dragging) this.drawHint(bg, this.hintMove);
      this.fx.draw(bg);
    });
    this.rewards.drawIcons(g);
    if (sh) g.ctx.restore();
    const p = this.party;
    if (p) drawOrder(g, p.deal, p.t >= AT ? p.t - AT : null, Infinity, this.room.time, this.frame.card);
    else drawOrder(g, this.ks.deal, null, this.cardT, this.room.time, this.frame.card);
    this.rewards.drawTopBar(g, msg("Tavern"), "g");
    this.drawInfo(g);
    if (this.outShown) this.drawOut(g);
    this.rewards.drawFloaters(g);
    this.findLabel.draw(g, this.frame.play.x + 2, g.w - 2);
    this.ui.draw(g);
  }

  /** The cards being dragged: hidden where they lay. */
  private dragged(): Set<Card> {
    const g = this.grab;
    if (!g?.dragging) return new Set();
    return new Set(cardsAt(board(this.ks), g.from, g.n) ?? []);
  }

  private drawTable(g: Gfx): void {
    const { deal, board: b } = this.view();
    const hidden = new Set([...this.flights.map((f) => f.card), ...this.dragged()]);
    // Stock: a pile of backs, or the place to turn the waste over.
    const st = this.stockSpot();
    const left = stockLeft(b);
    const hop = this.stockHop < 0.3 ? Math.round(Math.sin((this.stockHop / 0.3) * Math.PI * 3) * 1.5) : 0;
    if (left > 0) {
      g.ellipse(st.x + CW / 2, st.y + CH, CW / 2 + 1, 2, "0", 0.25);
      for (let k = Math.min(3, Math.floor(left / 6)); k > 0; k--) g.sprite("tv_back", st.x, st.y + k);
      this.drawCard(g, 0, st.x + hop, st.y, { back: true });
      const tag = String(left);
      const tw = textWidth(tag, true) + 5;
      const tx = st.x + Math.floor((CW - tw) / 2);
      g.panel(tx, st.y + CH - 3, tw, 9, "g", "a", "f");
      g.text(tag, tx + 3, st.y + CH - 1, "a", { small: true });
    } else {
      g.frame(st.x + 1, st.y + 1, CW - 2, CH - 2, "o");
      const again = b.pos > 0 ? recyclesLeft(deal, b) : 0;
      // Turn the waste over: a round arrow, and how often still if that is counted.
      const cx = st.x + Math.floor(CW / 2);
      const cy = st.y + 12;
      g.ellipse(cx, cy, 5, 5, again > 0 ? "o" : "n");
      g.ellipse(cx, cy, 3, 3, "n");
      g.rect(cx + 2, cy - 6, 4, 3, "n");
      g.rect(cx + 3, cy - 5, 2, 2, again > 0 ? "o" : "n");
      if (again > 0 && again < Infinity) g.text(String(again), cx, st.y + CH - 9, "o", { align: "center", small: true });
    }
    // The waste: its top three, fanned.
    const w = this.wasteSpot();
    g.frame(w.x + 1, w.y + 1, CW - 2, CH - 2, "o");
    const fan: Card[] = [];
    for (let j = b.pos - 1; j >= 0 && fan.length < 3; j--) if (!hidden.has(b.talon[j]!)) fan.unshift(b.talon[j]!);
    fan.forEach((c, k) => {
      const off = (fan.length - 1 - k) * 3;
      this.drawLaid(g, c, w.x - off, w.y, k === fan.length - 1);
    });
    // The foundations: an outline with the suit's pip, or the top card home.
    for (let s = 0; s < SUITS; s++) {
      const h = this.homeSpot(s);
      let r = b.found[s]!;
      while (r > 0 && hidden.has(cardOf(s, r))) r--;
      if (r === 0) {
        g.frame(h.x + 1, h.y + 1, CW - 2, CH - 2, "o");
        g.sprite(`tv_pip_${s}`, h.x + Math.floor((CW - 5) / 2), h.y + Math.floor((CH - 5) / 2), { variant: "shadow" });
      } else this.drawLaid(g, cardOf(s, r), h.x, h.y, true);
    }
    // The columns.
    for (let c = 0; c < COLUMNS; c++) {
      const col = b.cols[c]!;
      if (col.length === 0 || col.every((card) => hidden.has(card))) g.frame(this.colX(c) + 1, this.tabY + 1, CW - 2, CH - 2, "o");
      col.forEach((card, i) => {
        if (hidden.has(card)) return;
        const q = this.colSpot(b, c, i);
        if (i < b.down[c]!) {
          if (i === 0) g.rectA(q.x + 2, q.y + 2, CW, CH, "0", 0.3);
          this.drawCard(g, card, q.x, q.y, { back: true });
        } else this.drawLaid(g, card, q.x, q.y, i === 0 || i === b.down[c]);
      });
    }
    this.drawTableCoin(g, deal, b, hidden);
  }

  /** A face-up card where it lies, shaking or wobbling if it just did; `shadow` under the first of a pile. */
  private drawLaid(g: Gfx, card: Card, x: number, y: number, shadow: boolean): void {
    const shake = this.shakes.get(card);
    if (shake !== undefined) x += Math.round(Math.sin(shake * 45) * 1.5 * (1 - shake / 0.3));
    const land = this.landT.get(card);
    const [sx, sy] = land !== undefined ? wobble(land / 0.4, 0.1) : [1, 1];
    if (shadow) g.rectA(x + 2, y + 2, CW, CH, "0", 0.3);
    this.drawCard(g, card, x, y, { sx, sy, white: land !== undefined && land < 0.035 });
  }

  /** The lucky coin on its card, wherever that lies, until the deal is over. */
  private drawTableCoin(g: Gfx, deal: KlondikeDeal, b: KlondikeBoard, hidden: Set<Card>): void {
    const c = deal.coin;
    if (c === undefined || hidden.has(c)) return;
    const p = this.party;
    if (p && p.t >= AT + 0.55) return;
    const st = p ? (p.won ? "won" : null) : coinState(deal, this.ks.moves);
    if (!st) return;
    const at = this.spots(b)[c]!;
    if (at.x === this.stockSpot().x && at.y === this.stockSpot().y && !at.up) return;
    this.drawCardCoin(g, at.x, at.y, st);
  }

  private drawDragged(g: Gfx): void {
    const gr = this.grab;
    if (!gr?.dragging) return;
    const cards = cardsAt(board(this.ks), gr.from, gr.n);
    if (!cards) return;
    const x = Math.round(gr.now.x + gr.dx);
    const y = Math.round(gr.now.y + gr.dy);
    g.rectA(x + 3, y + 3, CW, CH + (cards.length - 1) * UP_STEP, "0", 0.25);
    cards.forEach((c, k) => this.drawCard(g, c, x, y + k * UP_STEP));
  }

  private drawHint(g: Gfx, m: number): void {
    const bob = Math.round(Math.sin(this.room.time * 3));
    if (m === DRAW || m === RECYCLE) {
      const s = this.stockSpot();
      return drawHintArrow(g, s.x + CW / 2, s.y - 6 + bob, "6");
    }
    const b = board(this.ks);
    const { from, to, n } = moveParts(m);
    const card = cardsAt(b, from, n)?.[0];
    if (card === undefined) return;
    const p = this.spots(b)[card]!;
    // The card to move, and a glow where it goes.
    const dest = to >= FOUNDATION ? this.homeSpot(to - FOUNDATION) : b.cols[to]!.length ? this.colSpot(b, to, b.cols[to]!.length - 1) : { x: this.colX(to), y: this.tabY };
    g.rectA(dest.x - 1, dest.y - 1, CW + 2, CH + 2, "g", 0.3 + Math.sin(this.room.time * 3) * 0.12);
    if (p.y > this.topY + 4) drawHintArrow(g, p.x + CW / 2, p.y - 6 + bob, "g");
    else drawHintArrowRight(g, p.x - 7 + bob, p.y + Math.floor(CH / 2), "g");
  }

  private drawInfo(g: Gfx): void {
    const { deal, board: b } = this.view();
    let text: string;
    let c: PaletteKey = "f";
    if (this.party) text = this.party.t >= AT ? t("Table cleared!") : "";
    else if (this.outShown) text = "";
    else if (this.note && this.noteT < 2.2) {
      text = this.note;
      c = "e";
    } else if (this.flights.some((f) => f.delay > 0)) text = "";
    else if (this.ks.moves.length === 0 && this.ks.solved < 2) text = t("Tap a card to send it on, or drag it");
    else if (coinState(deal, this.ks.moves) === "open" && this.ks.moves.length < 6) text = t("Lucky coin! Get its card home before the stock turns over");
    else text = tn(homeCount(b), "{n} card home", "{n} cards home");
    if (this.frame.side) return drawInfo(g, this.frame, text, 0, footLabels(), this.signsBottom(), c);
    if (text) g.text(text, g.w / 2, Math.round(this.toScreen({ x: 0, y: this.board.h - 25 - STATUS_H + 2 }).y), c, { align: "center", shadow: "0" });
  }

  private drawOut(g: Gfx): void {
    const n = homeCount(board(this.ks));
    this.drawShort(g, this.outPanel(), t("No moves left"), t("Home {n} of {all}", { n, all: DECK }), partialReward(this.ks.deal, n).tincture ?? 0, t("Undo or try again?"));
  }
}
