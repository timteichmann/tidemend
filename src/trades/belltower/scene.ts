// SPDX-FileCopyrightText: 2026 Tim Teichmann
// SPDX-License-Identifier: AGPL-3.0-only
/**
 * Bell Tower screen: the order on a card on top, the peal board with every
 * try and its answer, the row of places for the next try, and the bells on
 * their beam. Clear / hint / ring below.
 *
 * Tap a bell to hear it and put it in the next empty place; tap a place to
 * empty it. Ringing plays the try bell by bell, then the answer appears on the
 * board one marker at a time: gold for a right bell in the right place, white
 * for a right bell in the wrong place.
 *
 * The rules live in logic.ts and change instantly; everything here only
 * animates the result. When an order is done the finished board is kept as a
 * snapshot until it has slid away. Resource counters lag behind until the
 * reward icons arrive.
 */
import { PALETTE, tone } from "../../engine/palette";
import { toneMap } from "../../engine/shade";
import { t } from "../../engine/i18n";
import { msg } from "../../engine/i18n";
import { Critters, isTap } from "../../art/critters";
import type { Game } from "../../core/game";
import type { Bundle, ResourceId } from "../../core/resources";
import { audio } from "../../engine/audio";
import type { Point } from "../../engine/display";
import { textWidth } from "../../engine/font";
import { CalmClock, Particles, clamp01, easeInQuad, easeOutQuad, pickOne, rand } from "../../engine/fx";
import type { Gfx } from "../../engine/gfx";
import { Layer, Stamps } from "../../engine/layer";
import { hash2 } from "../../engine/rng";
import type { PaletteKey } from "../../engine/palette";
import {
  clearDraft, clearSlot, cleanPossible, finishPuzzle, hint, isSolved, newBellTower, parOf, parseBellTower, place, ring, score, takeClean, useHint,
  type BellState, type Puzzle,
} from "./logic";
import { BELL_H, BELL_INK, BELL_W, DOT } from "./sprites";
import { loadTrade } from "../stage";
import { TradeScene } from "../tradeScene";
import { ceilingShade, edgeShade, falloff, floorShade, lightMap, lightPool, sunbeam, type Wash } from "../backdrop";
import { timber } from "../props";
import { cardAway, cardDrop, cardHeart, cardHop, cardPanel, cardPay, cardThanks, cardAsk, signY } from "../card";
import { drawInfo, drawSide, payFrom, type Rect } from "../frame";
import { FindLabel } from "../rewards";
import { recordFind } from "../finds";

const TOP_RESOURCES: ResourceId[] = ["goods"];
const SLIDE_OUT = 0.35;
const SLIDE_IN = 0.5;
const THANKS = 1.6;
const CARD_Y = 22;
const CARD_H = 32;
/** Time between bells when a try is rung, and between markers as the answer appears. */
const BEAT = 0.3;
const PEG = 0.14;
const SWING = 0.7;
const ROW_H = 12;
const SOCKET = 22;
/** Tries the board shows at most; rows under the newest scroll the oldest off. */
const MAX_ROWS = 16;
/** The board's frame, margins and key round its rows. */
const BOARD_PAD = 30;
/** Floorboards along the foot, under the status line and the buttons. */
const FOOT = 38;
/** On its side the floorboards are only a strip along the foot. */
const SIDE_FOOT = 10;
/** Tries the board should show at least before the tower is zoomed. */
const ZOOM_ROWS = 8;
/** Line step of the board's key when its halves are stacked. */
const KEY_LINE = 9;

/** What the board shows: the live order, or the finished one while it celebrates. */
interface View {
  puzzle: Puzzle;
  tries: number[][];
  draft: number[];
  known: number[];
  ruled: number[];
}

/** A try being rung: its bells play, then its answer appears. `t` counts from the press. */
interface Ringing {
  t: number;
  peal: number[];
  /** Markers in the answer: gold ones first. */
  pegs: ("gold" | "white")[];
  /** Bells already played, and markers already shown (for the sounds). */
  played: number;
  shown: number;
}

/** A finished board on its way out. `t` counts from when its answer is fully shown. */
interface Celebration {
  t: number;
  view: View;
  who: string;
  burst: boolean;
}

export class BellTowerScene extends TradeScene<BellState> {
  private time = 0;
  private calm = new CalmClock();

  // ---- layout ----
  private boardTop = 60;
  private boardBottom = 200;
  private draftY = 220;
  private beamY = 250;
  /** Where the sockets and bells go across (the whole width upright), and the board's sides. */
  private zoneX = 0;
  private zoneW = 180;
  private boardX0 = 8;
  private boardX1 = 172;

  // ---- input ----
  private downAt: Point | null = null;

  // ---- visual-only state ----
  private fx = new Particles();
  /** Spiders down the tower wall and mice on the floor, when tapped (art/critters.ts). */
  private critters = new Critters(() => ({ left: this.board.play.x, right: this.board.w }));
  private swings = new Map<number, number>();
  private pops = new Map<number, number>();
  private ringing: Ringing | null = null;
  /** The finished view waiting for its ringing to end before the party starts. */
  private pendingParty: Celebration | null = null;
  private party: Celebration | null = null;
  private enterT = 10;
  private cardT = 10;
  private note: { text: string; t: number; warn: boolean } | null = null;
  private findLabel = new FindLabel();
  private hintSlot: number | null = null;
  private wallLayer = new Layer();

  constructor(game: Game) {
    super(game, "belltower", loadTrade(game, "belltower", parseBellTower, newBellTower), TOP_RESOURCES);
    // A board saved in its finished state is handed in right away.
    if (isSolved(this.s)) {
      // Finished but not handed in (saved just then): pay it, and a clean peal, without the show.
      const { reward, clean } = this.collect();
      if (clean) this.game.grant(clean, false);
      this.handIn(reward);
    }
  }

  enter(): void {
    super.enter();
    this.enterT = 0;
  }

  /**
   * Zoomed where the sockets and bells fit beside the board with at least
   * ZOOM_ROWS tries on it.
   */
  protected boardSize(): { w: number; h: number } {
    const { left, board } = this.sideWidths();
    return { w: left + board + 16, h: BOARD_PAD + ZOOM_ROWS * ROW_H + 12 + SIDE_FOOT };
  }

  /** The labels of the buttons, for the side column's layout (see sideButtons). */
  private buttonLabels(): string[] {
    return [t("Clear"), t("Hint"), t("Ring")];
  }

  /** Top of the stone wall: under the top bar. */
  private wallTop(): number {
    return this.frame.landscape ? this.board.top : 18;
  }

  /** Top of the floorboards. */
  private floorY(): number {
    return this.board.h - (this.frame.landscape ? SIDE_FOOT : FOOT);
  }

  /** On its side: the room the sockets and bells need across, and the board (its key and a row). */
  private sideWidths(): { left: number; board: number } {
    const p = this.view().puzzle;
    const n = p.slots;
    const left = Math.max(n * (SOCKET + 4), p.bells * 22) + 8;
    const rowW = 14 + n * (DOT + 2) + 4 + Math.ceil(n / 2) * 4;
    // The key may go on two lines (see drawBoard).
    const key = 6 + Math.max(textWidth(t("Right place")), textWidth(t("Wrong place"))) + 1;
    return { left, board: Math.max(rowW, key) + 24 };
  }

  protected layout(): void {
    const F = this.board;
    const { w, h } = F;
    this.resetButtons();
    this.addFootButtons([
      [t("Clear"), () => this.doClear()],
      [t("Hint"), () => this.doHint()],
      [t("Ring"), () => this.doRing(), { style: "primary" }],
    ]);
    if (F.landscape) return this.layoutSide();
    this.zoneX = 0;
    this.zoneW = w;
    this.boardX0 = 8;
    this.boardX1 = w - 8;
    this.beamY = h - 72;
    this.draftY = this.beamY - 34;
    this.boardBottom = this.draftY - 8;
    // The board holds MAX_ROWS tries; taller screens get the louvred window above it.
    this.boardTop = Math.max(CARD_Y + CARD_H + 6, this.boardBottom - (BOARD_PAD + MAX_ROWS * ROW_H));
  }

  /**
   * On its side: where the width allows, the sockets over the bells on the
   * left and the board the full height on the right; otherwise stacked as
   * upright, beside the side column.
   */
  private layoutSide(): void {
    const F = this.board;
    const { w } = F;
    const floor = this.floorY();
    const top = F.top + 4;
    const { left, board } = this.sideWidths();
    if (F.play.w >= left + board + 16) {
      // Spare width mostly to the bells' side: the board needs no more than its key.
      const bw = board + Math.floor((F.play.w - left - board - 16) / 4);
      this.boardX1 = w - 8;
      this.boardX0 = this.boardX1 - bw;
      this.zoneX = F.play.x;
      this.zoneW = this.boardX0 - 4 - F.play.x;
      this.boardTop = top + 2;
      this.boardBottom = floor - 6;
      const mid = Math.round((top + floor) / 2);
      this.draftY = mid - 30;
      this.beamY = mid + 12;
      return;
    }
    this.zoneX = F.play.x;
    this.zoneW = F.play.w;
    this.boardX0 = F.play.x + 8;
    this.boardX1 = w - 8;
    this.beamY = floor - 30;
    this.draftY = this.beamY - 34;
    this.boardBottom = this.draftY - 8;
    this.boardTop = Math.max(top, this.boardBottom - (BOARD_PAD + MAX_ROWS * ROW_H));
  }

  // ---- geometry ----

  private view(): View {
    const p = this.party ?? this.pendingParty;
    if (p && p.t < THANKS + SLIDE_OUT) return p.view;
    return this.s;
  }

  /** Left edge of each bell on the beam, and the spacing. */
  private bellXs(v = this.view()): { xs: number[]; step: number } {
    const { zoneX, zoneW } = this;
    const n = v.puzzle.bells;
    const step = Math.min(24, Math.floor((zoneW - 12) / n));
    const x0 = zoneX + Math.floor((zoneW - step * (n - 1) - BELL_W) / 2);
    return { xs: Array.from({ length: n }, (_, i) => x0 + i * step), step };
  }

  /** Left edge of each place in the row being set up. */
  private socketXs(v = this.view()): number[] {
    const { zoneX, zoneW } = this;
    const n = v.puzzle.slots;
    const step = SOCKET + 4;
    const x0 = zoneX + Math.floor((zoneW - step * n + 4) / 2);
    return Array.from({ length: n }, (_, i) => x0 + i * step);
  }

  // ---- for the lesson (see lesson.ts) ----

  /** Bell `b` on the beam, as it takes taps. */
  lessonBell(b: number): Rect {
    const { xs, step } = this.bellXs();
    return this.screenRect({ x: xs[b]! + Math.ceil(BELL_W / 2 - step / 2), y: this.beamY + 2, w: step, h: BELL_H + 8 });
  }

  /** Place `k` of the peal being set up. */
  lessonSocket(k: number): Rect {
    return this.screenRect({ x: this.socketXs()[k]!, y: this.draftY, w: SOCKET, h: SOCKET });
  }

  /** The board's first line: the first try and its answer. */
  lessonTry(): Rect {
    return this.screenRect({ x: this.boardX0 + 6, y: this.boardTop + 5, w: this.boardX1 - this.boardX0 - 12, h: ROW_H });
  }

  /** The key along the foot of the board. */
  lessonKey(): Rect {
    const y = this.keyRow().ky - 1;
    return this.screenRect({ x: this.boardX0 + 6, y, w: this.boardX1 - this.boardX0 - 12, h: this.boardBottom - 3 - y });
  }

  /** How wide the board's key is on one line, whether it takes two, and its top. */
  private keyRow(): { keyW: number; stacked: boolean; ky: number } {
    const keyW = 6 + (textWidth(t("Right place")) + 1) + 8 + 6 + (textWidth(t("Wrong place")) + 1);
    // On a narrow board (on its side) the two halves of the key go one over the other.
    const stacked = keyW > this.boardX1 - this.boardX0 - 12;
    return { keyW, stacked, ky: this.boardBottom - 15 - (stacked ? KEY_LINE : 0) };
  }

  private bellAt(p: Point): number | null {
    const { xs, step } = this.bellXs();
    const top = this.beamY + 2;
    if (p.y < top || p.y > top + BELL_H + 8) return null;
    const i = xs.findIndex((x) => p.x >= x + BELL_W / 2 - step / 2 && p.x < x + BELL_W / 2 + step / 2);
    return i < 0 ? null : i;
  }

  private socketAt(p: Point): number | null {
    if (p.y < this.draftY - 3 || p.y > this.draftY + SOCKET + 3) return null;
    const i = this.socketXs().findIndex((x) => p.x >= x - 2 && p.x < x + SOCKET + 2);
    return i < 0 ? null : i;
  }

  private busy(): boolean {
    return this.ringing !== null || this.party !== null || this.pendingParty !== null;
  }

  // ---- input ----

  pointerDown(p: Point): void {
    this.downAt = null;
    if (this.ui.down(p)) return;
    this.downAt = this.toBoard(p);
  }

  pointerMove(p: Point): void {
    this.ui.move(p);
  }

  pointerUp(p: Point): void {
    if (this.ui.up(p)) return;
    p = this.toBoard(p);
    const at = this.downAt;
    this.downAt = null;
    if (!at || !isTap(at, p)) return;
    const b = this.bellAt(p);
    if (b !== null && this.bellAt(at) === b) return this.tapBell(b);
    const k = this.socketAt(p);
    if (k !== null && this.socketAt(at) === k) return this.tapSocket(k);
    this.tapScenery(p);
  }

  pointerCancel(): void {
    this.ui.cancel();
    this.downAt = null;
  }

  /** A bell always rings when tapped; while nothing else is going on it also goes into the next place. */
  private tapBell(b: number): void {
    this.swing(b);
    audio.sfx("ping", b);
    if (this.busy()) return;
    this.hintSlot = null;
    const slot = this.s.draft.indexOf(-1);
    const r = place(this.s, b);
    if (r === "twice") return this.warn(t("Each bell rings once here"));
    if (r === "full") return this.warn(t("Tap a place to empty it"));
    this.note = null;
    this.pops.set(slot, 0);
    this.persist();
  }

  private tapSocket(k: number): void {
    if (this.busy()) return;
    this.hintSlot = null;
    if (!clearSlot(this.s, k)) return;
    audio.sfx("pick");
    this.persist();
  }

  /** Bare wall gets a spider; the floor by the buttons a mouse. */
  private tapScenery(p: Point): void {
    const { h } = this.board;
    const side = this.frame.landscape;
    if (p.x < this.board.play.x || p.y < (side ? this.wallTop() + 2 : CARD_Y + CARD_H + 2) || (!side && p.y > h - 22)) return;
    if (p.y > this.floorY()) return this.critters.play("mouse", p.x, side ? h - 3 : h - 23);
    if (p.x > this.boardX0 && p.x < this.boardX1 && p.y > this.boardTop - 4 && p.y < this.boardBottom + 4) return;
    this.critters.play("spider", p.x, p.y);
  }

  private warn(text: string): void {
    audio.sfx("invalid");
    this.note = { text, t: 0, warn: true };
  }

  private doClear(): void {
    if (this.busy()) return;
    this.hintSlot = null;
    if (this.s.draft.every((b) => b < 0)) return;
    clearDraft(this.s);
    audio.sfx("slide");
    this.note = null;
    this.persist();
  }

  private doHint(): void {
    if (this.busy()) return;
    const h = hint(this.s);
    if (!h) return;
    useHint(this.s, h);
    audio.sfx("tick", 5);
    if (h.kind === "place") {
      this.hintSlot = h.slot;
      this.pops.set(h.slot, 0);
      this.note = { text: t("Proved: bell {n} goes there", { n: h.bell + 1 }), t: 0, warn: false };
    } else if (h.kind === "absent") {
      this.hintSlot = null;
      this.swing(h.bell);
      this.note = { text: t("Proved: no bell {n} in this peal", { n: h.bell + 1 }), t: 0, warn: false };
    } else {
      this.hintSlot = null;
      this.s.draft.forEach((_, i) => this.pops.set(i, -i * 0.05));
      this.note = { text: t("This peal fits every answer"), t: 0, warn: false };
    }
    this.persist();
  }

  private doRing(): void {
    if (this.busy()) return;
    const r = ring(this.s);
    if (r === "unfinished") return this.warn(t("Fill every place first"));
    if (r === "again") return this.warn(t("Already rung that one"));
    this.note = null;
    this.hintSlot = null;
    const peal = this.s.tries[this.s.tries.length - 1]!;
    const sc = score(this.s.puzzle.peal, peal);
    const pegs: Ringing["pegs"] = [...Array<"gold">(sc.exact).fill("gold"), ...Array<"white">(sc.near).fill("white")];
    this.ringing = { t: 0, peal: [...peal], pegs, played: 0, shown: 0 };
    if (isSolved(this.s)) {
      const view: View = {
        puzzle: this.s.puzzle, tries: this.s.tries.map((t) => [...t]), draft: [...this.s.draft],
        known: [...this.s.known], ruled: [...this.s.ruled],
      };
      const who = this.s.puzzle.who;
      const { reward, clean } = this.collect();
      this.pendingParty = { t: 0, view, who, burst: false };
      // Pay now; the counters wait for the icons.
      const end = this.ringLength(this.ringing);
      const from = payFrom(this.frame, CARD_Y + 14);
      this.rewards.pay(reward, from.x, from.y, end + 0.35);
      if (clean) {
        const at = this.toScreen({ x: (this.boardX0 + this.boardX1) / 2, y: this.boardBottom - 10 });
        this.rewards.pay(clean, at.x, at.y, end + 0.7, false);
        this.findLabel.say(t("A clean peal!"), at.x, at.y - 10, end + 0.5);
      }
    }
    this.persist();
  }

  /**
   * Hand in the found peal and set out the next: the order's pay, and the
   * clean peal's if it was one, counted but not granted yet. Both ways of
   * handing in go through here, so neither forgets the clean peal.
   */
  private collect(): { reward: Bundle; clean: Bundle | null } {
    const clean = takeClean(this.s);
    if (clean) recordFind(this.game, "clean");
    return { reward: finishPuzzle(this.s)!, clean };
  }

  /** From the press to the last marker of the answer. */
  private ringLength(r: Ringing): number {
    return r.peal.length * BEAT + 0.25 + r.pegs.length * PEG;
  }

  // ---- effects ----

  private swing(b: number): void {
    this.swings.set(b, 0);
    const { xs } = this.bellXs();
    const x = xs[b]! + BELL_W / 2;
    const y = this.beamY + 8;
    for (const side of [-1, 1]) {
      this.fx.add({ x: x + side * 10, y, vx: side * 16, vy: rand(-6, 2), drag: 0.2, life: 0.4, color: "6" });
    }
  }

  private celebrate(p: Celebration): void {
    audio.sfx("win");
    const w = this.board.w;
    // Over the card: across the top upright, in the side column on its side.
    const card = this.board.card;
    const side = this.frame.landscape;
    p.view.puzzle.peal.forEach((b, k) => this.swings.set(b, -k * 0.08));
    for (let k = 0; k < 24; k++) {
      this.fx.add({ x: side ? rand(card.x + 16, card.x + card.w - 16) : rand(20, w - 20), y: (side ? card.y + 8 : 34) + rand(0, 20), vx: rand(-30, 30), vy: rand(-80, -30), g: 110, life: rand(0.8, 1.3), color: pickOne(["g", "f", "k", "p", "6"]), size: 2 });
    }
  }

  // ---- frame ----

  update(dt: number): void {
    // Background animation steps on the calm clock (see engine/fx.ts).
    this.calm.tick(dt);
    this.time = this.calm.t;
    this.enterT += dt;
    this.cardT += dt;
    if (this.note) this.note.t += dt;
    if (this.note && this.note.t > 2.6) this.note = null;
    for (const [k, v] of this.swings) (v + dt > SWING ? this.swings.delete(k) : this.swings.set(k, v + dt));
    for (const [k, v] of this.pops) (v + dt > 0.3 ? this.pops.delete(k) : this.pops.set(k, v + dt));

    const r = this.ringing;
    if (r) {
      r.t += dt;
      // Each bell of the try rings in turn, then the answer's markers drop onto the board.
      while (r.played < r.peal.length && r.t >= r.played * BEAT) {
        const b = r.peal[r.played]!;
        this.swing(b);
        audio.sfx("ping", b);
        r.played++;
      }
      const pegT = r.peal.length * BEAT + 0.25;
      while (r.shown < r.pegs.length && r.t >= pegT + r.shown * PEG) {
        audio.sfx("tick", r.pegs[r.shown] === "gold" ? 6 : 2);
        r.shown++;
      }
      if (r.t >= this.ringLength(r) + 0.15) {
        this.ringing = null;
        if (this.pendingParty) {
          this.party = this.pendingParty;
          this.pendingParty = null;
        }
      }
    }

    const p = this.party;
    if (p) {
      const before = p.t;
      p.t += dt;
      if (!p.burst) {
        p.burst = true;
        this.celebrate(p);
      }
      if (before < THANKS + SLIDE_OUT && p.t >= THANKS + SLIDE_OUT) {
        // The next board slides in.
        this.enterT = 0;
        this.cardT = 0;
        // The next peal may have more places or bells, and zoom differently.
        this.relayout();
      }
      if (p.t >= THANKS + SLIDE_OUT + SLIDE_IN) this.party = null;
    }

    this.findLabel.update(dt);
    this.rewards.update(dt);
    this.fx.update(dt, this.time);
    this.critters.update(dt);
  }

  // ---- drawing ----

  /** Horizontal slide of the board and places: out to the left when done, in from the right when new. */
  private boardOff(): number {
    const p = this.party;
    // Far enough to leave the screen: 220 px upright, the screen's width on its side.
    const away = this.frame.landscape ? this.board.w : 220;
    if (p && p.t >= THANKS && p.t < THANKS + SLIDE_OUT) return -Math.round(easeInQuad(clamp01((p.t - THANKS) / SLIDE_OUT)) * away);
    if (this.enterT < SLIDE_IN) return Math.round((1 - easeOutQuad(clamp01(this.enterT / SLIDE_IN))) * away);
    return 0;
  }

  draw(g: Gfx): void {
    this.zoomed(g, (bg) => this.wallLayer.draw(bg, `${this.beamY},${this.boardTop},${this.view().puzzle.slots}:${this.zoneX},${this.zoneW},${this.wallTop()},${this.floorY()}`, (lg) => this.paintWall(lg)));
    drawSide(g, this.frame);
    this.zoomed(g, (bg) => {
      this.critters.draw(bg);
      const off = this.boardOff();
      if (off) {
        bg.ctx.save();
        bg.ctx.translate(off, 0);
      }
      this.drawBoard(bg);
      this.drawDraft(bg);
      if (off) bg.ctx.restore();
      this.drawBells(bg);
      this.fx.draw(bg);
    });
    this.rewards.drawIcons(g);
    this.drawCard(g);
    this.rewards.drawTopBar(g, msg("Bell Tower"), "g");
    this.drawInfo(g);
    this.rewards.drawFloaters(g);
    this.findLabel.draw(g, this.frame.play.x + 2, g.w - 2);
    this.ui.draw(g);
  }

  /**
   * Inside the tower: dressed stone courses lit from the louvres high up, a
   * louvred lancet window where tall screens leave room above the board,
   * bell ropes with striped sallies down both sides, the bell beam on its
   * brackets, and floorboards along the foot. Painted once per layout.
   */
  private paintWall(g: Gfx): void {
    const { w, h } = g;
    g.clear("1");
    const floor = this.floorY();
    const top = this.wallTop();
    const side = this.frame.landscape;
    const px = this.board.play.x;
    // Each stone bevelled: lit along its top and left, in shade along its foot and right, a chip or two.
    // The courses start at 18 as upright, two at a time higher where the wall reaches higher.
    const y0 = 18 - 18 * Math.ceil(Math.max(0, 18 - top) / 18);
    for (let row = 0, y = y0; y < floor; row++, y += 9) {
      const shift = row % 2 ? 0 : 11;
      for (let x = -shift, k = 0; x < w; x += 22, k++) {
        const hsh = hash2(k + row * 17, 5);
        const tone: PaletteKey = hsh % 6 === 0 ? "8" : hsh % 6 === 1 ? "2" : "9";
        g.rect(x + 1, y + 1, 20, 7, tone);
        g.rect(x + 1, y + 1, 20, 1, tone === "8" ? "7" : "8");
        g.rect(x + 1, y + 2, 1, 5, tone === "8" ? "7" : "8");
        g.rect(x + 2, y + 7, 19, 1, tone === "2" ? "1" : "2");
        g.rect(x + 20, y + 2, 1, 5, tone === "2" ? "1" : "2");
        if (hsh % 3 === 0) g.pixel(x + 4 + ((hsh >>> 4) % 14), y + 3 + ((hsh >>> 8) % 3), "2");
        if (hsh % 5 === 0) g.rect(x + 5 + ((hsh >>> 6) % 10), y + 4, 2, 1, tone === "8" ? "9" : "1");
        // Moss in the joints low down, where the damp gets in.
        if (y > floor - 40 && hsh % 7 === 2) g.rect(x + 2 + ((hsh >>> 5) % 12), y + 7, 3, 1, "n");
        // Pigeon droppings streaking down from the louvres.
        if (y < top + 60 && hsh % 11 === 3) g.rect(x + 6 + ((hsh >>> 7) % 8), y + 2, 1, 2 + ((hsh >>> 9) % 3), "7");
      }
    }
    // A lancet window with louvres, on tall screens, and the ledge under it.
    const above = this.boardTop - (CARD_Y + CARD_H + 6);
    const win = above >= 70 && !side ? this.windowRect(w, above) : null;
    if (win) this.paintLancet(g, win);
    // Beside the sockets, where they leave room: a lantern on a bracket and
    // a peal board recording a famous ringing.
    const xs = this.socketXs();
    const zr = this.zoneX + this.zoneW;
    const leftRoom = xs[0]! - 2 - this.zoneX;
    const rightRoom = zr - (xs[xs.length - 1]! + SOCKET + 2);
    const lamp = leftRoom >= 18 ? { x: this.zoneX + Math.round(leftRoom / 2) - 3, y: this.draftY + 2 } : null;
    if (lamp) wallLantern(g, lamp.x, lamp.y);
    if (rightRoom >= 30) pealBoard(g, zr - rightRoom + 5, this.draftY - 1, rightRoom - 10);
    // The light: daylight through the louvres (or from high up off the top
    // left), fading into the dark at the foot of the tower.
    const sun = win ? { x: win.x + win.w / 2, y: win.y + win.h / 2 } : { x: w * 0.25, y: top - 20 };
    lightMap(g, 0, top, w, floor - top, TOWER_LIGHT, (x, y) =>
      0.3 + 3.4 * falloff(x, y, sun.x, sun.y, Math.hypot(w, floor - top) * (win ? 0.75 : 0.9), 1.3));
    if (lamp) lightPool(g, lamp.x + 3, lamp.y + 6, 26, "g", 0.08);
    // Shafts of daylight slanting down to the right.
    if (win) {
      for (let k = 0; k < 3; k++) sunbeam(g, win.x + 4 + k * Math.round((win.w - 8) / 3), win.y + 16, 5, Math.min(floor - win.y - 16, 220), 0.45, "5", 0.09);
    } else {
      for (const sx of [-30, Math.round(w * 0.45)]) sunbeam(g, sx, top, 26, floor - top, 0.5, "5", 0.07);
    }
    ceilingShade(g, top, 6);
    floorShade(g, floor, 8);
    edgeShade(g, top, floor - top);
    // Bell ropes down both sides, each with a striped woollen sally.
    // On its side the floor is lower down the screen, so the sallies hang that much lower too.
    const lift = side ? FOOT - SIDE_FOOT : 0;
    for (const [rx, sally] of [[px + 3, floor - 92 + lift], [w - 5, floor - 104 + lift]] as const) bellRope(g, rx, top, sally);
    // The beam the bells hang from: grain along it, iron straps, and its shadow on the stone.
    const by = this.beamY - 4;
    g.rectA(2, by + 6, w, 3, "0", 0.4);
    g.rectA(4, by + 9, w, 2, "0", 0.18);
    g.rect(0, by - 1, w, 7, "0");
    timber(g, 0, by, w, 5, 7, false);
    for (let x = 18; x < w; x += 48) {
      g.rect(x, by - 1, 4, 7, "0");
      g.rect(x + 1, by, 2, 5, "t");
      g.pixel(x + 1, by, "u");
      g.pixel(x + 2, by + 3, "8");
    }
    // Floorboards, dark enough for the status line to read on.
    g.rectA(0, floor - 3, w, 3, "0", 0.3);
    g.rect(0, floor, w, h - floor, "a");
    g.rect(0, floor, w, 1, "0");
    g.rect(0, floor + 1, w, 1, "b");
    for (let y = floor + 7; y < h; y += 7) g.rect(0, y, w, 1, "0");
    for (let row = 0, y = floor + 1; y < h; row++, y += 7) {
      for (let x = (row * 17) % 31; x < w; x += 31) g.rect(x, y, 1, 6, "0");
      for (let x = (row * 13) % 23 + 5; x < w; x += 23) g.rect(x, y + 3, 3, 1, "b");
    }
    g.rectA(0, floor + 2, w, 3, "0", 0.3);
  }

  /** The lancet window's box: centred in the room above the board. */
  private windowRect(w: number, above: number): { x: number; y: number; w: number; h: number } {
    const wh = Math.min(150, above - 26);
    const ww = Math.min(64, Math.round(wh * 0.5) + 10);
    return { x: Math.round((w - ww) / 2), y: CARD_Y + CARD_H + 6 + Math.round((above - wh) / 2) - 2, w: ww, h: wh };
  }

  /**
   * A tall pointed window with wooden louvres: sky between the slats, a
   * deep stone reveal, and a ledge under it where two pigeons sit.
   */
  private paintLancet(g: Gfx, r: { x: number; y: number; w: number; h: number }): void {
    const { x, y, w: ww, h: wh } = r;
    const arch = Math.round(ww / 2);
    /** Half the opening's width at row `t` from the top: a pointed arch, then straight sides. */
    const half = (t: number, inset: number) => {
      const hw = ww / 2 - inset;
      if (t >= arch) return hw;
      // Two arcs meeting in a point: steep at the tip, easing into the sides.
      const k = 1 - t / arch;
      return Math.max(0, Math.round(hw * (1 - k * k) ** 0.8 * (1 - 0.15 * k)));
    };
    const cx = x + ww / 2;
    // The reveal's dressed stones, its shadow on the wall.
    for (let t = 0; t < wh; t++) {
      const o = half(t, -4);
      g.rectA(Math.round(cx + o), y + t + 2, 3, 1, "0", 0.3);
      g.rect(Math.round(cx - o), y + t, o * 2, 1, "0");
      if (o > 1) g.rect(Math.round(cx - o) + 1, y + t, o * 2 - 2, 1, t % 9 === 0 ? "9" : "8");
    }
    for (let t = 0; t < wh; t++) {
      const o = half(t, 0);
      if (o < 1) continue;
      g.rect(Math.round(cx - o), y + t, o * 2, 1, "0");
      // Sky behind the louvres, paler near the horizon.
      const sky: PaletteKey = t < wh * 0.6 ? "4" : "5";
      if (o > 1) g.rect(Math.round(cx - o) + 1, y + t, o * 2 - 2, 1, sky);
    }
    // The reveal's inner shade on the top and left.
    for (let t = 2; t < wh; t++) {
      const o = half(t, 1);
      if (o > 2) g.rectA(Math.round(cx - o), y + t, 2, 1, "0", 0.35);
    }
    // Louvres: slanted boards, lit on top, a dark gap of sky-shadow under each.
    for (let t = arch - 2; t < wh - 4; t += 7) {
      const o = half(t, 1);
      g.rect(Math.round(cx - o), y + t, o * 2, 3, "b");
      g.rect(Math.round(cx - o), y + t, o * 2, 1, "d");
      g.rect(Math.round(cx - o), y + t + 3, o * 2, 1, "a");
    }
    // The ledge, its shadow, and two pigeons on it.
    const ly = y + wh;
    g.rect(x - 8, ly, ww + 16, 4, "0");
    g.rect(x - 7, ly, ww + 14, 1, "7");
    g.rect(x - 7, ly + 1, ww + 14, 2, "8");
    g.rectA(x - 5, ly + 4, ww + 14, 3, "0", 0.3);
    pigeon(g, x - 4, ly, false);
    pigeon(g, x + ww - 4, ly, true);
  }

  private drawCard(g: Gfx): void {
    const p = this.party ?? this.pendingParty;
    const { x, w, h } = this.frame.card;
    let y = this.frame.card.y;
    let puzzle = this.s.puzzle;
    let thanks = false;
    if (p && p.t < THANKS + SLIDE_OUT) {
      puzzle = p.view.puzzle;
      if (this.party) {
        thanks = true;
        const k = this.party.t;
        y -= cardHop(k) + cardAway(k - THANKS, SLIDE_OUT);
      }
    } else {
      y -= cardDrop(this.cardT);
    }
    cardPanel(g, x, y, w, h, thanks);
    if (thanks) {
      cardThanks(g, x, y + 5, t(p!.who), t("The old peal! Thank you!"), w, h);
      cardHeart(g, x + w - 14, y + 15, this.time);
      return;
    }
    g.sprite("bt_sign", x + 3, signY(y, h, 8));
    cardAsk(g, x, y, w, t(puzzle.who), t(puzzle.ask), h);
    cardPay(g, x + w, y, h, puzzle.reward, (n, k) => (n === 1 ? 13 : 8 + k * 11), undefined, w);
  }

  /** The peal board: a dark wooden panel ruled like a ledger, one line per try, newest at the bottom. */
  private panelStamps = new Stamps(4);

  private drawBoard(g: Gfx): void {
    const v = this.view();
    const x0 = this.boardX0;
    const x1 = this.boardX1;
    const top = this.boardTop;
    const bottom = this.boardBottom;
    // The board hangs off the wall: its shadow falls down and to the right.
    g.rectA(x0 + 3, top + 3, x1 - x0, bottom - top, "0", 0.35);
    g.rectA(x0 + 5, top + 5, x1 - x0, bottom - top, "0", 0.15);
    // A moulded frame, lit on its top and left edges, in shade on the others.
    g.rect(x0 - 1, top - 1, x1 - x0 + 2, bottom - top + 2, "0");
    g.rect(x0, top, x1 - x0, bottom - top, "c");
    g.rect(x0, top, x1 - x0, 1, "e");
    g.rect(x0, top + 1, x1 - x0, 1, "d");
    g.rect(x0, top, 1, bottom - top, "e");
    g.rect(x0 + 1, top + 1, 1, bottom - top - 1, "d");
    g.rect(x0 + 1, bottom - 1, x1 - x0 - 1, 1, "b");
    g.rect(x1 - 1, top + 1, 1, bottom - top - 1, "b");
    g.rect(x0 + 3, top + 3, x1 - x0 - 6, bottom - top - 6, "0");
    this.panelStamps.draw(g, `${x1 - x0}x${bottom - top}`, x0 + 4, top + 4, x1 - x0 - 8, bottom - top - 8, (g, x, y) => paintPanel(g, x, y, x1 - x0 - 8, bottom - top - 8));
    // The panel is sunk in the frame: shade along its top and left, a lit lip at its foot.
    g.rectA(x0 + 4, top + 4, x1 - x0 - 8, 2, "0", 0.4);
    g.rectA(x0 + 4, top + 6, 2, bottom - top - 10, "0", 0.3);
    g.rect(x0 + 4, bottom - 5, x1 - x0 - 8, 1, "b");
    // Brass pins at the corners.
    for (const [px, py] of [[x0 + 1, top + 1], [x1 - 3, top + 1], [x0 + 1, bottom - 3], [x1 - 3, bottom - 3]] as const) {
      g.rect(px, py, 2, 2, "h");
      g.pixel(px, py, "f");
    }
    // The key along the foot of the board.
    // High enough that the descenders of "Right place" stay off the lit lip under it.
    const legend = t("Right place");
    const other = t("Wrong place");
    const { keyW, stacked, ky } = this.keyRow();
    g.rect(x0 + 4, ky - 2, x1 - x0 - 8, 1, "b");
    if (stacked) {
      for (const [k, text, kind] of [[0, legend, "gold"], [1, other, "white"]] as const) {
        const lx = Math.floor((x0 + x1 - (6 + textWidth(text) + 1)) / 2);
        this.drawPeg(g, lx, ky + 1 + k * KEY_LINE, kind);
        g.text(text, lx + 6, ky + 1 + k * KEY_LINE, "e");
      }
    } else {
      const lx = Math.floor((x0 + x1 - keyW) / 2);
      this.drawPeg(g, lx, ky + 1, "gold");
      g.text(legend, lx + 6, ky + 1, "e");
      const lx2 = lx + 6 + (textWidth(legend) + 1) + 8;
      this.drawPeg(g, lx2, ky + 1, "white");
      g.text(other, lx2 + 6, ky + 1, "e");
    }
    // Rows: the ones that fit, newest last. A try still ringing isn't on the board yet.
    const r = this.ringing;
    const pending = r && !this.party ? 1 : 0;
    const writing = r && r.t >= r.peal.length * BEAT + 0.25 ? r : null;
    const shownTries = v.tries.length - (pending && !writing ? 1 : 0);
    const room = Math.max(1, Math.floor((ky - 4 - (top + 7)) / ROW_H));
    const first = Math.max(0, shownTries - room);
    const n = v.puzzle.slots;
    const rowW = 14 + n * (DOT + 2) + 4 + Math.ceil(n / 2) * 4;
    const rx = Math.floor((x0 + x1 - rowW) / 2);
    for (let line = 0; line < room; line++) {
      const y = top + 7 + line * ROW_H;
      g.rect(x0 + 8, y + ROW_H - 2, x1 - x0 - 16, 1, "b");
      const k = first + line;
      if (k >= shownTries) continue;
      const t = v.tries[k]!;
      g.text(String(k + 1).padStart(2, " "), rx, y + 2, "c", { small: true });
      t.forEach((b, i) => {
        const dx = rx + 14 + i * (DOT + 2);
        g.sprite(`bt_dot_${b}`, dx, y);
        g.text(String(b + 1), dx + 3, y + 2, BELL_INK[b]!, { small: true });
      });
      // The answer: gold markers first, then white, two rows of them.
      const sc = score(v.puzzle.peal, t);
      const pegs: ("gold" | "white")[] = [...Array<"gold">(sc.exact).fill("gold"), ...Array<"white">(sc.near).fill("white")];
      const show = writing && k === v.tries.length - 1 ? writing.shown : pegs.length;
      const px = rx + 14 + n * (DOT + 2) + 4;
      for (let m = 0; m < Math.ceil(n / 2) * 2; m++) {
        const cx = px + Math.floor(m / 2) * 4;
        const cy = y + (m % 2) * 4;
        if (m < show) this.drawPeg(g, cx, cy, pegs[m]!);
        else g.pixel(cx + 1, cy + 1, "b");
      }
      if (sc.exact === n && show === pegs.length) g.sprite("ui_heart", px + Math.ceil(n / 2) * 4 + 6, y + 4, { center: true });
    }
  }

  private drawPeg(g: Gfx, x: number, y: number, kind: "gold" | "white"): void {
    g.rect(x, y, 3, 3, "0");
    if (kind === "gold") {
      g.rect(x, y, 3, 3, "g");
      g.pixel(x, y, "f");
      g.pixel(x + 2, y + 2, "h");
    } else {
      g.rect(x, y, 3, 3, "6");
      g.pixel(x + 1, y + 1, "a");
    }
  }

  /** The places of the next try: empty sockets, or the bell set in each. */
  private drawDraft(g: Gfx): void {
    const v = this.view();
    const xs = this.socketXs(v);
    const y = this.draftY;
    const r = this.ringing;
    const playing = r ? Math.min(r.peal.length - 1, Math.floor(r.t / BEAT)) : -1;
    xs.forEach((x, i) => {
      const b = v.draft[i]!;
      const lit = r && r.t < r.peal.length * BEAT && playing === i;
      // A niche cut into the stone: dark inside, shade under its top and left lip, lit at its sill.
      g.rect(x - 2, y - 2, SOCKET + 4, SOCKET + 4, "8");
      g.rect(x - 2, y - 2, SOCKET + 4, 1, "7");
      g.rect(x - 1, y - 1, SOCKET + 2, SOCKET + 2, "0");
      g.rect(x, y, SOCKET, SOCKET, lit ? "e" : "2");
      g.rect(x, y, SOCKET, 2, lit ? "d" : "1");
      g.rect(x, y, 1, SOCKET, lit ? "d" : "1");
      g.rect(x + 1, y + SOCKET - 1, SOCKET - 1, 1, lit ? "f" : "3");
      if (v.known[i]! >= 0) {
        // A proved place: a gold mark under it.
        g.rect(x + 3, y + SOCKET + 3, SOCKET - 6, 1, "g");
      }
      if (this.hintSlot === i && !this.busy()) {
        const on = Math.floor(this.time * 4) % 2 === 0;
        g.frame(x - 2, y - 2, SOCKET + 4, SOCKET + 4, on ? "6" : "g");
      }
      if (b < 0) {
        g.text(String(i + 1), x + 10, y + 9, "1", { small: true });
        return;
      }
      const pop = this.pops.get(i);
      const [sx, sy] = pop !== undefined && pop >= 0 ? [1 + Math.sin((pop / 0.3) * Math.PI) * 0.2, 1 - Math.sin((pop / 0.3) * Math.PI) * 0.15] : [1, 1];
      const bx = x + Math.floor((SOCKET - BELL_W) / 2);
      g.sprite(`bt_bell_${b}`, bx + BELL_W / 2, y + 1 + BELL_H / 2, { center: true, sx, sy });
      g.text(String(b + 1), bx + 7, y + 10, BELL_INK[b]!, { small: true });
    });
  }

  /** The bells on the beam: they swing when rung, and bells proved absent hang greyed out. */
  private drawBells(g: Gfx): void {
    const v = this.view();
    const { xs } = this.bellXs(v);
    const top = this.beamY + 2;
    xs.forEach((x, b) => {
      const sw = this.swings.get(b);
      const k = sw !== undefined && sw >= 0 ? sw / SWING : 1;
      const dx = Math.round(Math.sin(k * Math.PI * 3) * 2.5 * (1 - k));
      const ruled = v.ruled.includes(b);
      const cx = x + Math.floor(BELL_W / 2);
      // An iron yoke on the beam, the bell's shadow on the stone behind it.
      g.rect(cx - 2, top - 3, 5, 2, "0");
      g.rect(cx - 1, top - 3, 3, 1, "u");
      g.rect(cx, top - 2, 1, 3 + Math.abs(dx) / 2, "a");
      g.sprite(`bt_bell_${b}`, x + dx + 3, top + 3, { variant: "shadow", alpha: 0.3 });
      g.sprite(`bt_bell_${b}`, x + dx, top, { alpha: ruled ? 0.45 : 1 });
      g.text(String(b + 1), x + dx + 7, top + 9, BELL_INK[b]!, { small: true });
      if (ruled) {
        for (let i = 0; i < 9; i++) {
          g.pixel(x + 4 + i + dx, top + 5 + i, "0");
          g.pixel(x + 12 - i + dx, top + 5 + i, "0");
        }
      }
    });
  }

  private drawInfo(g: Gfx): void {
    const y = g.h - FOOT + 9;
    const s = this.s;
    let text: string;
    let color: PaletteKey = "f";
    if (this.party) text = t("The old peal, rung true!");
    else if (this.ringing) text = "";
    else if (this.note) {
      text = this.note.text;
      color = this.note.warn ? "k" : "f";
    } else if (s.tries.length === 0 && s.solved < 1) text = t("Tap bells, then ring them");
    else if (s.tries.length === 0 && s.puzzle.repeats && s.solved < 9) text = t("A bell may ring twice now");
    else if (s.tries.length === 0 && s.solved < 3) text = t("Find the old peal");
    else if (cleanPossible(s)) text = t("Peal {n}   Rings {rings} of {par}", { n: s.solved + 1, rings: s.tries.length, par: parOf(s.puzzle) });
    else text = t("Peal {n}   Rings {rings}", { n: s.solved + 1, rings: s.tries.length });
    if (text) drawInfo(g, this.frame, text, y, this.buttonLabels(), undefined, color);
  }
}

/** Light in the tower: deep shade low down, the louvres' cool daylight up high. */
const TOWER_LIGHT: readonly Wash[] = [["0", 0.42], ["0", 0.28], ["0", 0.14], ["0", 0], ["5", 0.08]];

/** A bell rope hanging from the top at `x`, with a striped sally at `sally` and a tail looped below. */
function bellRope(g: Gfx, x: number, top: number, sally: number): void {
  g.rectA(x + 2, top, 1, sally + 22 - top, "0", 0.3);
  g.rect(x, top, 2, sally - top, "d");
  g.rect(x + 1, top, 1, sally - top, "c");
  for (let y = top + 2; y < sally; y += 4) g.pixel(x, y, "c");
  // The sally: a fat woollen grip in red, white and blue bands.
  g.rect(x - 1, sally, 4, 16, "0");
  const bands: PaletteKey[] = ["i", "6", "3", "6"];
  for (let k = 0; k < 15; k++) g.rect(x, sally + k, 2, 1, bands[Math.floor(k / 2) % 4]!);
  g.pixel(x, sally + 1, "k");
  // The tail below, looped up onto a hook.
  g.rect(x, sally + 16, 2, 6, "d");
  g.rect(x + 1, sally + 16, 1, 6, "c");
}

/** A grey pigeon perched on a ledge at `base`, facing left or right. */
function pigeon(g: Gfx, x: number, base: number, flip: boolean): void {
  const at = (dx: number, dy: number, w: number, h: number, c: PaletteKey) => g.rect(flip ? x + 10 - dx - w : x + dx, base + dy, w, h, c);
  // Body and tail, a lit back, the wing bars and an iridescent neck.
  at(2, -7, 8, 6, "0");
  at(9, -5, 2, 3, "0");
  at(3, -6, 6, 4, "7");
  at(3, -6, 4, 1, "6");
  at(5, -4, 3, 1, "8");
  at(9, -4, 1, 1, "9");
  at(3, -3, 6, 1, "8");
  // Head with its green-and-plum neck, an eye and a beak.
  at(0, -10, 4, 5, "0");
  at(1, -9, 2, 2, "8");
  at(1, -7, 2, 1, "o");
  at(3, -7, 1, 1, "l");
  at(1, -9, 1, 1, "0");
  at(-1, -8, 1, 1, "h");
  // Feet, and its shadow on the ledge.
  at(4, -1, 1, 1, "h");
  at(7, -1, 1, 1, "h");
  g.rectA(flip ? x - 1 : x + 3, base, 9, 1, "0", 0.3);
}

/** A lantern on an iron bracket fixed to the stone. */
function wallLantern(g: Gfx, x: number, y: number): void {
  g.rect(x - 3, y - 2, 7, 1, "0");
  g.rect(x - 3, y - 2, 1, 4, "0");
  g.rect(x + 3, y - 4, 1, 3, "0");
  g.rect(x + 1, y - 1, 5, 1, "0");
  g.rect(x, y, 7, 2, "0");
  g.rect(x + 1, y + 2, 5, 7, "0");
  g.rect(x + 2, y + 3, 3, 5, "g");
  g.pixel(x + 2, y + 3, "6");
  g.rect(x + 3, y + 4, 1, 3, "f");
  g.rect(x, y + 9, 7, 2, "0");
  g.rectA(x + 7, y + 3, 2, 9, "0", 0.3);
}

/** A painted peal board: a dark panel in a gilt frame, lines of gold lettering, its shadow on the wall. */
function pealBoard(g: Gfx, x: number, y: number, w: number): void {
  const h = 22;
  g.rectA(x + 3, y + 3, w, h, "0", 0.35);
  g.rect(x, y, w, h, "0");
  g.rect(x + 1, y + 1, w - 2, h - 2, "h");
  g.rect(x + 1, y + 1, w - 2, 1, "g");
  g.rect(x + 2, y + 2, w - 4, h - 4, "j");
  g.rect(x + 2, y + 2, w - 4, 1, "a");
  // A title, then lines of names and changes, in gold dashes.
  g.rect(x + Math.round(w / 2) - 5, y + 4, 10, 1, "g");
  for (let row = 0; row < 4; row++) {
    for (let k = x + 4, n = 0; k < x + w - 5; n++) {
      const len = 2 + (hash2(row * 7 + n, x) % 4);
      g.rect(k, y + 7 + row * 3, Math.min(len, x + w - 5 - k), 1, row === 3 ? "e" : "f");
      k += len + 1;
    }
  }
}

/** The peal board's panel: a dark walnut board, its grain running across, lit from the top left. */
function paintPanel(g: Gfx, x: number, y: number, w: number, h: number): void {
  toneMap(g, x, y, w, h, WALNUT, (px, py) => 0.8 + 3.2 * falloff(px, py, x + w * 0.2, y, Math.max(w, h) * 0.95) + 0.5 * Math.sin((py - y) / 3.1 + Math.sin((px - x) / 23) * 1.4), 0.4);
}
const WALNUT = [tone("a", "0", 0.3), tone("a", "0", 0.14), PALETTE.a, tone("a", "b", 0.2), tone("a", "b", 0.4)];
