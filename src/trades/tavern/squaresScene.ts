// SPDX-FileCopyrightText: 2026 Tim Teichmann
// SPDX-License-Identifier: AGPL-3.0-only
/**
 * The Poker Squares table: the five by five grid on the baize, each row's
 * score to its right and each column's below it; along the bottom the
 * stock, the card in hand and the coming cards, with the score and the
 * patron's target beside them. Hands (the scoring card) and Hint below.
 *
 * A tap on an empty square sends the card in hand there and turns the next
 * one. A line that scores more says so with a label rising from its score.
 * The rules live in squares.ts; this only animates the result.
 */
import { msg, t, tn } from "../../engine/i18n";
import { entries } from "../../core/economy";
import type { Game } from "../../core/game";
import { audio } from "../../engine/audio";
import type { Point } from "../../engine/display";
import { shakeOffset, wobble } from "../../engine/fx";
import type { Gfx } from "../../engine/gfx";
import type { PaletteKey } from "../../engine/palette";
import { Button, drawHintArrow, drawPaper } from "../../engine/ui";
import type { HouseState } from "./house";
import type { Card } from "./logic";
import { AT, SLIDE_OUT, THANKS, drawOrder } from "./room";
import { CH, CW } from "./sprites";
import {
  CELLS, HAND_LIST, LINES, SIZE, coinScores, coming, current, finishGrid, takeCoin, grid, handOf, hint, isFull, lineScore, partialReward,
  place, reachedTarget, score, totalScore, tryAgain, type SquaresDeal, type SquaresState,
} from "./squares";
import { recordFind } from "../finds";
import { TableScene, loadHouse, tableState, type Flight as CardFlight } from "./table";
import { drawInfo, type Rect } from "../frame";

const GAP_X = 3;
const GAP_Y = 2;
const GRID_W = SIZE * CW + (SIZE - 1) * GAP_X;
/** The grid's height with its rows apart; on a short cloth they overlap, down to MIN_ROW apart. */
const GRID_H = SIZE * CH + (SIZE - 1) * GAP_Y;
const MIN_ROW = 20;
/** Room for the row scores right of the grid, and the column scores under it. */
const LABEL_W = 16;
const LABEL_H = 10;
const STOCK_X = 8;
const HAND_X = 34;
const NEXT_X = 62;
/** Each coming card shows this much of the one before it: its rank, "10" too. */
const NEXT_STEP = 13;
const INFO_X = 102;
/**
 * On its side: the deck's column at the cloth's left (stock and hand, the coming
 * cards under them), and the figures in a line under the grid.
 */
const DECK_X = 2;
const DECK_W = HAND_X - STOCK_X + CW;
const DECK_H = 2 * CH + 8;
const STATS_H = 12;

type Dest = { kind: "cell"; i: number } | { kind: "hand" };

interface Flight extends CardFlight<Dest> {
  /** Dealt back in (a saved grid): the lines it completes aren't announced. */
  quiet?: boolean;
}

/** A grid that reached its target, shown until the thanks are over. */
interface Celebration {
  t: number;
  deal: SquaresDeal;
  grid: Card[];
  burst: boolean;
  /** The coin card's square, and whether it won the coin. */
  coinAt: number | null;
  won: boolean;
}

const FLY = 0.22;

export class SquaresScene extends TableScene {
  private sq: SquaresState;
  private down: number | null = null;
  private outShown = false;
  private handsShown = false;
  private flights: Flight[] = [];
  private landT = new Map<number | "hand", number>();
  /** Each line's score as last shown, to tell when one goes up. */
  private shownScores: number[] = [];
  /** Lines that just went up, with the time since. */
  private lineUp = new Map<number, number>();
  private party: Celebration | null = null;
  private hintCell: number | null = null;

  constructor(game: Game, house: HouseState = loadHouse(game)) {
    super(game, house, "squares");
    this.sq = tableState<SquaresState>(game, house, "squares");
    // A grid saved full at its target is handed in right away.
    if (reachedTarget(this.sq)) {
      const coin = takeCoin(this.sq);
      this.game.grant(finishGrid(this.sq)!.reward);
      if (coin) {
        recordFind(this.game, "coin");
        this.game.grant(coin, false);
      }
    }
    this.shownScores = LINES.map((_, k) => lineScore(grid(this.sq), k));
    this.persist();
  }

  protected entered(): void {
    this.dealIn(0.15);
  }

  protected tableHeight(): number {
    return GRID_H + LABEL_H + (this.frame.side ? STATS_H : 0);
  }

  /** How far apart the grid's rows are: apart if the cloth has room, else overlapping. */
  private rowStep = CH + GAP_Y;

  private gridH(): number {
    return (SIZE - 1) * this.rowStep + CH;
  }

  protected layout(): void {
    this.outShown = !this.party && isFull(this.sq) && !reachedTarget(this.sq);
    this.layoutRoom();
    if (this.frame.side) {
      // The stock, the hand, the coming cards and the figures in a column at the cloth's left.
      const f = this.felt();
      this.deckY = f.y + Math.floor((f.h - DECK_H) / 2);
    }
    const room = this.frame.side ? this.felt().h - STATS_H : this.deckY - 16 - (this.room.feltTop + 8);
    this.rowStep = Math.max(MIN_ROW, Math.min(CH + GAP_Y, Math.floor((room - LABEL_H - CH) / (SIZE - 1))));
    this.addFootButtons([
      [this.handsShown ? t("Close") : t("Hands"), () => this.toggleHands()],
      [t("Hint"), () => this.doHint(), { style: "primary", enabled: !this.outShown && !this.handsShown }],
    ]);
    if (this.outShown && !this.handsShown) {
      const p = this.outPanel();
      const pay = partialReward(this.sq.deal, score(this.sq)).tincture ?? 0;
      this.ui.add(new Button(p.x + 8, p.y + p.h - 20, 62, 14, t("Try again"), () => this.doTryAgain()));
      this.ui.add(new Button(p.x + p.w - 70, p.y + p.h - 20, 62, 14, pay > 0 ? t("Collect") : t("Next deal"), () => this.doCollect(), { style: "primary" }));
    }
  }

  // ---- geometry ----

  private view(): { deal: SquaresDeal; grid: Card[] } {
    const p = this.party;
    if (p && p.t < AT + THANKS + SLIDE_OUT) return { deal: p.deal, grid: p.grid };
    return { deal: this.sq.deal, grid: this.liveGrid() };
  }

  /** The live grid, less the cards still flying to it. */
  private liveGrid(): Card[] {
    const g = grid(this.sq);
    for (const f of this.flights) if (f.dest.kind === "cell") g[f.dest.i] = -1;
    return g;
  }

  private gridBox(): { x: number; y: number } {
    if (this.frame.side) {
      // Right of the deck's column, in the middle of what is left.
      const f = this.felt();
      const x0 = f.x + DECK_X + DECK_W + 6;
      return {
        x: x0 + Math.round((f.x + f.w - x0 - (GRID_W + LABEL_W)) / 2) + 2,
        y: f.y + Math.floor((f.h - STATS_H - (this.gridH() + LABEL_H)) / 2),
      };
    }
    const y0 = this.room.feltTop + 8;
    const h = this.deckY - 16 - y0;
    return {
      x: Math.round((this.board.w - (GRID_W + LABEL_W)) / 2) + 2,
      y: y0 + Math.floor((h - (this.gridH() + LABEL_H)) / 2),
    };
  }

  private cellPos(i: number): Point {
    const b = this.gridBox();
    return { x: b.x + (i % SIZE) * (CW + GAP_X), y: b.y + Math.floor(i / SIZE) * this.rowStep };
  }

  /** Where line `k`'s score is written: right of a row, under a column. */
  private labelPos(k: number): Point {
    const b = this.gridBox();
    if (k < SIZE) return { x: b.x + GRID_W + 3 + LABEL_W / 2, y: b.y + k * this.rowStep + Math.floor(Math.min(CH, this.rowStep) / 2) - 3 };
    return { x: b.x + (k - SIZE) * (CW + GAP_X) + CW / 2, y: b.y + this.gridH() + 3 };
  }

  /** On its side: the left edge of the deck's column. */
  private deckX(): number {
    return this.felt().x + DECK_X;
  }

  private handPos(): Point {
    return { x: this.frame.side ? this.deckX() + HAND_X - STOCK_X : HAND_X, y: this.deckY };
  }

  private stockPos(left: number): Point {
    return { x: this.frame.side ? this.deckX() : STOCK_X, y: this.deckY - Math.min(3, Math.floor(left / 4)) };
  }

  /** The `k`th coming card: beside the hand, or on its side in a row under it. */
  private nextPos(k: number): Point {
    if (this.frame.side) return { x: this.deckX() + k * NEXT_STEP, y: this.deckY + CH + 8 };
    return { x: NEXT_X + k * NEXT_STEP, y: this.deckY };
  }

  private outPanel() {
    const w = 150;
    const h = 68;
    return this.panelOver({ y: this.gridBox().y, h: this.gridH() }, w, h);
  }

  private handsPanel() {
    const w = 150;
    const h = 18 + HAND_LIST.length * 10;
    return this.panelOver({ y: this.gridBox().y, h: this.gridH() + LABEL_H }, w, h);
  }

  /** Square `i` of the grid, on the screen, for the lesson (see squaresLesson.ts). */
  lessonCell(i: number): Rect {
    const c = this.cellPos(i);
    return this.screenRect({ x: c.x, y: c.y, w: CW, h: CH });
  }

  private cellAt(p: Point): number | null {
    // From the bottom row up: overlapping rows, the lower one lies on top.
    for (let i = CELLS - 1; i >= 0; i--) {
      const c = this.cellPos(i);
      if (p.x >= c.x - 1 && p.x < c.x + CW + 2 && p.y >= c.y - 1 && p.y < c.y + CH + 1) return i;
    }
    return null;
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
    if (this.handsShown) {
      this.down = null;
      return;
    }
    this.down = this.busy() || this.outShown ? null : this.cellAt(p);
  }

  pointerMove(p: Point): void {
    this.ui.move(p);
  }

  pointerUp(p: Point): void {
    if (this.ui.up(p)) return;
    if (this.handsShown) return this.toggleHands();
    p = this.toBoard(p);
    const d = this.down;
    this.down = null;
    if (d === null && !this.outShown && this.isBackdropTap(p) && this.cellAt(p) === null) return this.tapBackdrop(p);
    if (d === null || this.busy() || this.outShown) return;
    if (this.cellAt(p) === d) this.tapCell(d);
  }

  pointerCancel(): void {
    this.ui.cancel();
    this.down = null;
  }

  private tapCell(i: number): void {
    this.landAll();
    this.hintCell = null;
    const card = current(this.sq);
    if (card === null) return;
    if (!place(this.sq, i)) {
      audio.sfx("invalid");
      this.say(t("That square is taken"));
      return;
    }
    audio.sfx("card");
    this.flights.push({ card, from: this.handPos(), to: this.cellPos(i), t: 0, dur: FLY, delay: 0, arc: 10, flip: 0, dest: { kind: "cell", i } });
    this.note = "";
    if (reachedTarget(this.sq)) this.reached();
    else {
      this.turnNext(0.08);
      if (isFull(this.sq) !== this.outShown) this.layout();
    }
    this.persist();
  }

  /** The next card comes off the stock into the hand. */
  private turnNext(delay: number): void {
    const s = this.sq;
    const card = current(s);
    if (card === null) return;
    const left = CELLS - s.moves.length - 1 - s.deal.preview;
    this.flights.push({ card, from: this.stockPos(Math.max(0, left)), to: this.handPos(), t: 0, dur: FLY + 0.04, delay, arc: 8, flip: 1, dest: { kind: "hand" } });
  }

  private reached(): void {
    const deal = this.sq.deal;
    const g = grid(this.sq);
    const coinAt = this.coinCell();
    const coin = takeCoin(this.sq);
    const r = finishGrid(this.sq)!;
    this.party = { t: 0, deal, grid: g, burst: false, coinAt, won: coin !== null };
    this.outShown = false;
    const from = this.payFrom();
    this.rewards.pay(r.reward, from.x, from.y, AT + 0.35);
    if (coinAt !== null) {
      const c = this.cellPos(coinAt);
      this.payCoin(coin, c.x + CW / 2, c.y + CH / 2, AT + 0.55);
    }
  }

  private toggleHands(): void {
    this.handsShown = !this.handsShown;
    audio.sfx(this.handsShown ? "pick" : "drop");
    this.layout();
  }

  private doHint(): void {
    if (this.busy() || this.outShown) return;
    this.landAll();
    const c = hint(this.sq);
    if (c === null) return;
    audio.sfx("ping", 2);
    this.hintCell = c;
  }

  private doTryAgain(): void {
    if (this.busy()) return;
    tryAgain(this.sq);
    this.flights = [];
    this.lineUp.clear();
    this.shownScores = LINES.map(() => 0);
    this.note = "";
    this.layout();
    this.dealIn(0);
    this.persist();
  }

  private doCollect(): void {
    if (this.busy()) return;
    const p = this.outPanel();
    const coinAt = this.coinCell();
    const coin = takeCoin(this.sq);
    const r = finishGrid(this.sq);
    if (!r) return;
    if (coinAt !== null) {
      const c = this.cellPos(coinAt);
      this.payCoin(coin, c.x + CW / 2, c.y + CH / 2, 0.2);
    }
    this.flights = [];
    this.lineUp.clear();
    this.shownScores = LINES.map(() => 0);
    this.note = "";
    this.layout();
    if (entries(r.reward).length) {
      audio.sfx("reward");
      // A share for a grid short of its target: no tide puzzle solved.
      this.rewards.pay(r.reward, p.x + p.w / 2, p.y + 20, 0, false);
    }
    this.cardT = 0;
    this.dealIn(0.2);
    this.persist();
  }

  /** Bring the cards in: those already placed (a saved grid) fly to their squares, then the hand is turned. */
  private dealIn(delay: number): void {
    const s = this.sq;
    const from = this.stockPos(CELLS);
    s.moves.forEach((cell, k) => {
      this.flights.push({ card: s.deal.deck[k]!, from, to: this.cellPos(cell), t: 0, dur: 0.22, delay: delay + k * 0.03, arc: 6, flip: 1, dest: { kind: "cell", i: cell }, quiet: true });
    });
    if (current(s) !== null) {
      audio.sfx("card");
      this.turnNext(delay + s.moves.length * 0.03 + 0.05);
    }
  }

  private landAll(): void {
    if (this.party) return;
    const landed = this.flights;
    this.flights = [];
    for (const f of landed) this.land(f);
  }

  private land(f: Flight): void {
    if (f.dest.kind === "hand") return void this.landT.set("hand", 0);
    this.landT.set(f.dest.i, 0);
    this.scoreLines(!f.quiet);
  }

  /** Tell the lines that went up since last shown, with a label of the hand they make now (`announce`), or only note them. */
  private scoreLines(announce: boolean): void {
    const g = this.view().grid;
    LINES.forEach((line, k) => {
      const now = lineScore(g, k);
      const was = this.shownScores[k] ?? 0;
      this.shownScores[k] = now;
      if (now <= was || !announce) return;
      const cards = line.flatMap((i) => (g[i]! >= 0 ? [g[i]!] : []));
      const name = t(handOf(cards)?.name ?? "");
      const at = this.labelPos(k);
      this.lineUp.set(k, 0);
      this.rewards.floaters.say(name, k < SIZE ? at.x - 12 : at.x, at.y - 4, now >= 20 ? "g" : "f");
      audio.sfx("match", Math.min(6, Math.floor(now / 10)));
      this.fx.burst(at.x, at.y + 3, now >= 20 ? 10 : 5, 30, { life: 0.4, twinkle: true, drag: 0.05 }, ["6", "g", "f"]);
    });
  }

  private celebrate(): void {
    audio.sfx("win");
    const b = this.gridBox();
    this.fx.burst(b.x + GRID_W / 2, b.y + this.gridH() / 2, 16, 60, { g: 40, life: 0.7, drag: 0.1 }, ["6", "g", "k", "5"]);
    this.confetti();
    this.shake = 0.06;
  }

  // ---- frame ----

  update(dt: number): void {
    const calmStep = this.beginUpdate(dt);
    for (const [k, v] of this.landT) (v + dt > 0.4 ? this.landT.delete(k) : this.landT.set(k, v + dt));
    for (const [k, v] of this.lineUp) (v + dt > 0.6 ? this.lineUp.delete(k) : this.lineUp.set(k, v + dt));

    const done: Flight[] = [];
    for (const f of this.flights) {
      if (f.delay > 0) f.delay -= dt;
      else f.t += dt / f.dur;
      if (f.t >= 1) done.push(f);
    }
    if (done.length) {
      this.flights = this.flights.filter((f) => f.t < 1);
      for (const f of done) this.land(f);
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
        this.lineUp.clear();
        this.shownScores = LINES.map(() => 0);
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
      this.drawGrid(bg);
      this.drawDeck(bg);
      for (const f of this.flights) this.drawFlight(bg, f);
      if (this.hintCell !== null && this.flights.length === 0 && !this.handsShown) {
        const c = this.cellPos(this.hintCell);
        drawHintArrow(bg, c.x + CW / 2, c.y - 6 + Math.round(Math.sin(this.room.time * 3)), "g");
      }
      this.fx.draw(bg);
      if (this.frame.side) this.drawFigures(bg);
    });
    this.rewards.drawIcons(g);
    if (sh) g.ctx.restore();
    const p = this.party;
    if (p) drawOrder(g, p.deal, p.t >= AT ? p.t - AT : null, Infinity, this.room.time, this.frame.card);
    else drawOrder(g, this.sq.deal, null, this.cardT, this.room.time, this.frame.card);
    this.rewards.drawTopBar(g, msg("Tavern"), "g");
    this.drawInfo(g);
    if (this.handsShown) this.drawHands(g);
    else if (this.outShown) this.drawOut(g);
    this.rewards.drawFloaters(g);
    this.findLabel.draw(g, this.frame.play.x + 2, g.w - 2);
    this.ui.draw(g);
  }

  /** The square the coin card went to, or null. */
  private coinCell(): number | null {
    const k = this.sq.deal.coin;
    return k === undefined ? null : this.sq.moves[k] ?? null;
  }

  /** The coin on the coin card's corner: open until the grid is full, then won or dull. */
  private drawGridCoin(g: Gfx): void {
    const p = this.party;
    const at = p ? p.coinAt : this.coinCell();
    if (at === null || (p && p.t >= AT + 0.55) || this.flights.some((f) => f.dest.kind === "cell" && f.dest.i === at)) return;
    const st = p ? (p.won ? "won" : "lost") : !isFull(this.sq) ? "open" : coinScores(this.sq) ? "won" : "lost";
    const c = this.cellPos(at);
    this.drawCardCoin(g, c.x, c.y, st);
  }

  private drawGrid(g: Gfx): void {
    const { grid: cards } = this.view();
    for (let i = 0; i < CELLS; i++) {
      const c = this.cellPos(i);
      const card = cards[i]!;
      if (card < 0) {
        // An empty square: a chalk outline on the baize, cut short where the next row overlaps it.
        const h = i < CELLS - SIZE ? Math.min(CH, this.rowStep - 1) : CH;
        g.frame(c.x + 1, c.y + 1, CW - 2, h - 2, "o");
        continue;
      }
      const land = this.landT.get(i);
      const [sx, sy] = land !== undefined ? wobble(land / 0.4, 0.12) : [1, 1];
      g.rectA(c.x + 2, c.y + 2, CW, CH, "0", 0.3);
      this.drawCard(g, card, c.x, c.y, { sx, sy });
    }
    this.drawGridCoin(g);
    // Each line's score as it stands.
    LINES.forEach((_, k) => {
      const n = this.shownScores[k] ?? 0;
      const at = this.labelPos(k);
      const up = this.lineUp.get(k);
      const hop = up !== undefined && up < 0.2 ? 1 : 0;
      const color: PaletteKey = n === 0 ? "o" : n >= 20 ? "g" : "f";
      g.text(n === 0 ? "-" : String(n), at.x, at.y - hop, color, { align: "center", shadow: n === 0 ? undefined : "0" });
    });
  }

  private drawDeck(g: Gfx): void {
    const s = this.sq;
    const party = this.party !== null;
    const toHand = this.flights.filter((f) => f.dest.kind === "hand").length;
    // The stock: what is left after the hand and the coming cards on show.
    const left = party ? CELLS : Math.max(0, CELLS - s.moves.length - 1 - s.deal.preview + toHand);
    const st = this.stockPos(left);
    if (left > 0) {
      g.ellipse(st.x + CW / 2, this.deckY + CH, CW / 2 + 1, 2, "0", 0.25);
      for (let k = Math.min(3, Math.floor(left / 4)); k > 0; k--) g.sprite("tv_back", st.x, st.y + k);
      this.drawCard(g, 0, st.x, st.y, { back: true });
    } else {
      g.frame(st.x + 1, this.deckY + 1, CW - 2, CH - 2, "o");
    }
    // The card in hand, in a brass frame.
    const h = this.handPos();
    g.rectA(h.x - 2, h.y - 2, CW + 4, CH + 4, "g", 0.18 + Math.sin(this.room.time * 3) * 0.06);
    g.frame(h.x - 1, h.y - 1, CW + 2, CH + 2, "o");
    const hand = current(s);
    if (hand !== null && !party && toHand === 0) {
      const land = this.landT.get("hand");
      const [sx, sy] = land !== undefined ? wobble(land / 0.4, 0.15) : [1, 1];
      g.rectA(h.x + 1, h.y + CH, CW - 2, 1, "0", 0.35);
      this.drawCard(g, hand, h.x, h.y, { sx, sy });
      if (s.deal.coin === s.moves.length) this.drawCardCoin(g, h.x, h.y, "open");
    }
    // The coming cards, in the shade, each over the edge of the one before.
    const next = party ? [] : coming(s);
    next.forEach((c, k) => {
      const { x, y } = this.nextPos(k);
      g.rectA(x + 2, y + 2, CW, CH, "0", 0.3);
      this.drawCard(g, c, x, y);
      g.rectA(x, y, CW, CH, "0", 0.18);
      if (s.deal.coin === s.moves.length + 1 + k) this.drawCardCoin(g, x, y, "open");
    });
  }

  private drawInfo(g: Gfx): void {
    let text: string;
    let c: PaletteKey = "f";
    if (this.party) text = this.party.t >= AT ? t("Target reached!") : "";
    else if (this.outShown || this.handsShown) text = "";
    else if (this.note && this.noteT < 2.2) {
      text = this.note;
      c = "e";
    } else if (this.sq.moves.length === 0 && this.sq.rounds < 2) text = t("Tap a square for the card in hand");
    else if (this.sq.tries > 0 && this.sq.moves.length === 0) text = t("The same cards again");
    else if (this.sq.deal.coin === this.sq.moves.length) text = t("Lucky coin! Score it in row and column");
    else text = tn(CELLS - this.sq.moves.length, "{n} card to go", "{n} cards to go");
    // On its side the line goes in the side column under the signs, the figures under the coming cards (drawFigures).
    if (this.frame.side) return drawInfo(g, this.frame, text, 0, [t("Hands"), t("Hint")], this.signsBottom(), c);
    if (text) g.text(text, g.w / 2, Math.round(this.toScreen({ x: 0, y: this.deckY - 11 }).y), c, { align: "center", shadow: "0" });
    this.drawFigures(g);
  }

  /** The score, the target and how far through the deal: beside the hand, or on its side in a line under the grid. */
  private drawFigures(g: Gfx): void {
    const { deal, grid: cards } = this.view();
    const pts = totalScore(cards);
    const placed = this.party ? CELLS : this.sq.moves.length;
    const items: [string, PaletteKey][] = [
      [t("Score {n}", { n: pts }), pts >= deal.target ? "g" : "f"],
      [t("Target {n}", { n: deal.target }), "e"],
      [t("Card {n} of {all}", { n: Math.min(CELLS, placed + 1), all: CELLS }), "p"],
    ];
    if (this.frame.side) {
      const f = this.felt();
      return this.drawStats(g, items, f.x + f.w / 2, this.gridBox().y + this.gridH() + LABEL_H + 2);
    }
    const at = this.toScreen({ x: INFO_X, y: this.deckY });
    items.forEach(([s, c], k) => g.text(s, Math.round(at.x), Math.round(at.y) + k * 10, c, { shadow: "0" }));
  }

  /** The scoring card: every hand and what it scores. */
  private drawHands(g: Gfx): void {
    const p = this.handsPanel();
    g.dim(0.25);
    drawPaper(g, p.x, p.y, p.w, p.h);
    g.text(t("Each row and column"), p.x + p.w / 2, p.y + 5, "a", { align: "center" });
    HAND_LIST.forEach((h, k) => {
      const y = p.y + 16 + k * 10;
      g.text(t(h.name), p.x + 10, y, "c");
      g.text(String(h.points), p.x + p.w - 10, y, "a", { align: "right" });
    });
  }

  private drawOut(g: Gfx): void {
    const pts = score(this.sq);
    this.drawShort(g, this.outPanel(), t("Short of the mark"), t("Scored {n} of {all}", { n: pts, all: this.sq.deal.target }), partialReward(this.sq.deal, pts).tincture ?? 0, t("Try the same cards again?"));
  }
}
