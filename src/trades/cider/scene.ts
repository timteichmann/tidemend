// SPDX-FileCopyrightText: 2026 Tim Teichmann
// SPDX-License-Identifier: AGPL-3.0-only
/**
 * Cider Press screen: the order on a card on top, the cellar below it with
 * its flagstones, walls, casks and the beds of the press, the crates and the
 * hedgehog. Undo / restart / hint below.
 *
 * Tap the floor to walk there; tap a crate next to the hedgehog, or swipe,
 * to push it one square. The hedgehog trots the way step by step and crates slide.
 *
 * The rules live in logic.ts and change instantly; everything here only
 * animates the result. When an order is done the apples are pressed: juice
 * runs from every bed, the card says thanks, and the cellar slides away for
 * the next. Resource counters lag behind until the reward icons arrive.
 */
import { t } from "../../engine/i18n";
import { msg } from "../../engine/i18n";
import { Critters, isTap } from "../../art/critters";
import type { Game } from "../../core/game";
import type { ResourceId } from "../../core/resources";
import { audio } from "../../engine/audio";
import type { Point } from "../../engine/display";
import { CalmClock, Particles, clamp01, easeInQuad, easeOutQuad, pickOne, rand } from "../../engine/fx";
import type { Gfx } from "../../engine/gfx";
import { Layer } from "../../engine/layer";
import type { PaletteKey } from "../../engine/palette";
import { hash2 } from "../../engine/rng";
import { face } from "../../engine/shade";
import {
  finishPuzzle, hint, isFloor, isSolved, move, newCider, parseCider, restart, russetPay, russetWaiting, step, undo, walkTo,
  type CiderState, type Dir, type Hint, type Puzzle,
} from "./logic";
import { CELLS, HOG_H, HOG_W, type CellSize, type HogPose } from "./sprites";
import { loadTrade } from "../stage";
import { TradeScene } from "../tradeScene";
import { FindLabel } from "../rewards";
import { recordFind } from "../finds";
import { bucket, broom, cobweb, herbs, limewash, timber } from "../props";
import { boardShadow, ceilingShade, edgeShade, falloff, floorShade, footShadow, lightMap, lightPool, sunbeam, type Wash } from "../backdrop";
import { cardAway, cardDrop, cardHeart, cardHop, cardPanel, cardPay, cardThanks, cardAsk, signY } from "../card";
import { drawInfo, drawSide, payFrom } from "../frame";

const TOP_RESOURCES: ResourceId[] = ["fruit"];
const CARD_Y = 22;
const CARD_H = 32;
const SLIDE_OUT = 0.35;
const SLIDE_IN = 0.5;
const THANKS = 1.8;
/** Seconds per square the hedgehog trots, and a crate takes to slide. */
const WALK = 0.09;
/** Trot frames per square: a whole stride (four frames) every two squares. */
const STRIDE = 2;
const SLIDE = 0.1;
/** Seconds the russets take to sink through the hatch. */
const SINK = 0.45;
/** Seconds the hedgehog shows its shove, and how often it blinks while it waits. */
const SHOVE = 0.2;
const BLINK_EVERY = 3.7;
/** A drag this long is a swipe. */
const SWIPE = 10;
/** The outer wall: a band this thick round the floor, not a whole square. */
const WALL = 7;
/** Dark floorboards along the foot, under the status line and the buttons. */
const FOOT = 38;
/** The press, drawn under the cellar on screens tall enough for it. */
const PRESS_H = 58;
const PRESS_MIN_H = 420;
/** On its side: floorboards only a strip along the foot, and the room the press takes beside the cellar. */
const SIDE_FOOT = 8;
const PRESS_ROOM = 76;

/** What the cellar shows: the live order, or the finished one while it celebrates. */
interface Rect {
  x: number;
  y: number;
  w: number;
  h: number;
}

interface View {
  puzzle: Puzzle;
  worker: number;
  crates: number[];
}

interface Celebration {
  t: number;
  view: View;
  who: string;
  burst: boolean;
}

export class CiderScene extends TradeScene<CiderState> {
  private time = 0;
  private calm = new CalmClock();

  // ---- input ----
  private downAt: Point | null = null;

  // ---- visual-only state ----
  private fx = new Particles();
  /** Mice on the cellar floor, spiders down the wall (art/critters.ts). */
  private critters = new Critters(() => ({ left: this.board.play.x, right: this.board.w }));
  /** The hedgehog's walk still to show: the squares it passes, and time into the current step. */
  private route: number[] = [];
  private routeT = 0;
  /** The way of each step still to show, to turn as it goes, and the squares walked so far (its stride). */
  private routeDirs: Dir[] = [];
  private walked = 0;
  /** Where the hedgehog is drawn from, while it steps. */
  private shownWorker = -1;
  /** Crates sliding: index -> square they came from and time since. */
  private slides = new Map<number, { from: number; t: number }>();
  /** Which way the hedgehog faces: 1 right, -1 left. */
  private facing: 1 | -1 = 1;
  /** Seconds the hedgehog keeps its head down after a shove. */
  private shoveT = 0;
  private party: Celebration | null = null;
  private enterT = 10;
  private cardT = 10;
  private note: { text: string; t: number; warn: boolean } | null = null;
  private shownHint: Hint | null = null;
  private wallLayer = new Layer();
  private floorLayer = new Layer();
  /** The russets going down the hatch: they slide onto it from `from`, then sink; `t` counts up. */
  private sinking: { from: number; to: number; t: number } | null = null;
  private findLabel = new FindLabel();

  constructor(game: Game) {
    super(game, "cider", loadTrade(game, "cider", parseCider, newCider), TOP_RESOURCES);
    // A cellar saved in its finished state is handed in right away.
    if (isSolved(this.s)) this.handIn(finishPuzzle(this.s));
    this.shownWorker = this.s.worker;
  }

  enter(): void {
    super.enter();
    this.enterT = 0;
    this.cardT = 0;
  }

  protected layout(): void {
    this.resetButtons();
    this.addPlayButtons(() => this.doUndo(), () => this.doRestart(), () => this.doHint());
  }

  /**
   * Zoomed where the cellar fits at its smallest squares, so they come out
   * bigger than its biggest unzoomed.
   */
  protected boardSize(): { w: number; h: number } {
    const p = this.view().puzzle;
    const S = CELLS[CELLS.length - 1]!;
    return { w: (p.cols - 2) * S + 2 * WALL + 4, h: (p.rows - 2) * S + 2 * WALL + 8 + 4 + SIDE_FOOT };
  }

  /** Top of the wall: under the top bar. */
  private wallTop(): number {
    return this.frame.landscape ? this.board.top : 18;
  }

  /** Top of the floorboards. */
  private floorY(): number {
    return this.board.h - (this.frame.landscape ? SIDE_FOOT : FOOT);
  }

  /** The jug shelf: under the card upright, under the top bar on its side. */
  private shelfY(): number {
    return this.frame.landscape ? this.board.top + 12 : CARD_Y + CARD_H + 16;
  }

  /** On its side, where the cellar leaves room beside it: the middle of the press standing on the floor. */
  private pressBeside(v = this.view()): number | null {
    const F = this.board;
    if (!F.landscape) return null;
    const fw = (v.puzzle.cols - 2) * this.cell(v) + 2 * WALL;
    if (F.play.w - fw < 24 + PRESS_ROOM || this.floorY() - F.top < PRESS_H + 20) return null;
    return F.w - Math.floor(PRESS_ROOM / 2) - 6;
  }

  // ---- geometry ----

  private view(): View {
    const p = this.party;
    if (p && p.t < THANKS + SLIDE_OUT) return p.view;
    return this.s;
  }

  /** Room for the cellar: below the card, above the foot (and the press, when it shows). */
  private bounds(): { top: number; bottom: number } {
    const { h } = this.board;
    if (this.frame.landscape) return { top: this.board.top + 4, bottom: this.floorY() - 4 };
    const top = CARD_Y + CARD_H + 8;
    const bottom = h - FOOT - 4 - (h >= PRESS_MIN_H ? PRESS_H : 0);
    return { top, bottom };
  }

  /** The biggest square size the cellar fits at, floor plus its wall band. */
  private cell(v = this.view()): CellSize {
    const { play } = this.board;
    const { top, bottom } = this.bounds();
    const n = v.puzzle.cols - 2;
    const m = v.puzzle.rows - 2;
    return CELLS.find((S) => n * S + 2 * WALL <= play.w - 4 && m * S + 2 * WALL <= bottom - top) ?? 16;
  }

  /** Top-left of the cellar's square 0. Square 0 is outer wall, so it sits a square up and left of the floor. */
  private origin(v = this.view()): Point {
    const { play } = this.board;
    const { top, bottom } = this.bounds();
    const S = this.cell(v);
    const fw = (v.puzzle.cols - 2) * S;
    const fh = (v.puzzle.rows - 2) * S;
    // Left of the press, where it stands beside the cellar.
    const room = play.w - (this.pressBeside(v) !== null ? PRESS_ROOM : 0);
    const x = play.x + Math.floor((room - fw) / 2);
    const y = top + WALL + Math.max(0, Math.floor((bottom - top - fh - 2 * WALL) / 2));
    return { x: x - S, y: y - S };
  }

  /** The squares from `a` to `b` (on one row or column, or the same) on the screen, for the lesson (see lesson.ts). */
  lessonCells(a: number, b: number): Rect {
    const S = this.cell();
    const p = this.cellXY(Math.min(a, b));
    const q = this.cellXY(Math.max(a, b));
    return this.screenRect({ x: p.x, y: p.y, w: q.x - p.x + S, h: q.y - p.y + S });
  }

  private cellAt(p: Point): number | null {
    const v = this.view();
    const o = this.origin(v);
    const S = this.cell(v);
    const c = Math.floor((p.x - o.x) / S);
    const r = Math.floor((p.y - o.y) / S);
    if (c < 0 || r < 0 || c >= v.puzzle.cols || r >= v.puzzle.rows) return null;
    return r * v.puzzle.cols + c;
  }

  private cellXY(i: number, v = this.view()): Point {
    const o = this.origin(v);
    const S = this.cell(v);
    return { x: o.x + (i % v.puzzle.cols) * S, y: o.y + Math.floor(i / v.puzzle.cols) * S };
  }

  private busy(): boolean {
    return this.party !== null;
  }

  // ---- input ----

  pointerDown(p: Point): void {
    this.downAt = null;
    if (this.ui.down(p)) return;
    this.downAt = p;
  }

  pointerMove(p: Point): void {
    this.ui.move(p);
  }

  pointerUp(p: Point): void {
    if (this.ui.up(p)) return;
    const at = this.downAt;
    this.downAt = null;
    if (!at) return;
    const dx = p.x - at.x;
    const dy = p.y - at.y;
    if (Math.max(Math.abs(dx), Math.abs(dy)) >= SWIPE) {
      const d: Dir = Math.abs(dx) > Math.abs(dy) ? (dx > 0 ? 1 : 3) : (dy > 0 ? 2 : 0);
      return this.doMove(d);
    }
    if (!isTap(at, p)) return;
    // Swipes are measured on the screen; squares are found in the (zoomed) cellar.
    const cell = this.cellAt(this.toBoard(p));
    if (cell === null || cell !== this.cellAt(this.toBoard(at))) return this.tapScenery(this.toBoard(p));
    this.tapCell(cell);
  }

  pointerCancel(): void {
    this.ui.cancel();
    this.downAt = null;
  }

  private tapCell(i: number): void {
    if (this.busy()) return;
    const s = this.s;
    const p = s.puzzle;
    if (s.crates.includes(i)) {
      const d = ([0, 1, 2, 3] as Dir[]).find((d) => step(p, s.worker, d) === i);
      if (d === undefined) return this.warn(t("Stand next to a crate to push it"));
      return this.doMove(d);
    }
    if (!isFloor(p, i)) return this.tapScenery(this.centre(i));
    if (i === s.worker) return;
    const from = s.worker;
    const route = walkTo(s, i);
    if (!route) return this.warn(t("No way through there"));
    this.finishAnimation();
    this.startWalk(from, route);
    audio.sfx("tap");
    this.note = null;
    this.persist();
  }

  private centre(i: number): Point {
    const { x, y } = this.cellXY(i);
    const S = this.cell();
    return { x: x + S / 2, y: y + S / 2 };
  }

  private doMove(d: Dir): void {
    if (this.busy()) return;
    const s = this.s;
    const from = s.worker;
    const r = move(s, d);
    if (r.kind === "blocked") {
      audio.sfx("invalid");
      return;
    }
    this.finishAnimation();
    this.startWalk(from, [d]);
    if (r.kind === "push") {
      if (r.hatch) this.sinkRussets(r.from, r.to, r.hatch.paid);
      else this.slides.set(r.crate, { from: r.from, t: 0 });
      this.shoveT = SHOVE;
      audio.sfx("slide");
      if (s.puzzle.goals.includes(r.to)) {
        audio.sfx("drop");
        const { x, y } = this.centre(r.to);
        for (let k = 0; k < 6; k++) this.fx.add({ x: x + rand(-6, 6), y: y + rand(-4, 4), vx: rand(-20, 20), vy: rand(-40, -15), g: 90, life: rand(0.3, 0.6), color: pickOne<PaletteKey>(["g", "f", "q"]) });
      }
      this.shownHint = null;
    } else {
      audio.sfx("tap");
    }
    this.note = null;
    if (isSolved(s)) this.finish();
    this.persist();
  }

  /** The russets slide onto the hatch at `to` and go down it; the first time in a cellar, they pay. */
  private sinkRussets(from: number, to: number, paid: boolean): void {
    this.sinking = { from, to, t: 0 };
    const { x, y } = this.toScreen(this.centre(to));
    if (!paid) return;
    recordFind(this.game, "russets");
    const z = this.zoom;
    this.rewards.pay(russetPay(this.s.puzzle.tier), x, y - 6 * z, SLIDE + SINK, false);
    this.findLabel.say(t("Russets for the cellar!"), x, y - 16 * z, SLIDE + SINK * 0.6);
  }

  private startWalk(from: number, route: Dir[]): void {
    const p = this.s.puzzle;
    const cells: number[] = [];
    let at = from;
    for (const d of route) {
      at = step(p, at, d);
      cells.push(at);
    }
    this.shownWorker = from;
    this.route = cells;
    this.routeDirs = [...route];
    this.routeT = 0;
    this.walked = 0;
    this.turn();
  }

  /** Face the way of the step it is on, if that's left or right. */
  private turn(): void {
    const d = this.routeDirs[0];
    if (d === 1) this.facing = 1;
    if (d === 3) this.facing = -1;
  }

  /** Snap any walk still showing to where the rules already are. */
  private finishAnimation(): void {
    while (this.routeDirs.length) {
      this.turn();
      this.routeDirs.shift();
    }
    this.route = [];
    this.shownWorker = this.s.worker;
    this.slides.clear();
    this.shoveT = 0;
    this.sinking = null;
  }

  /** The floor gets a mouse; the wall a spider. */
  private tapScenery(p: Point): void {
    const { h } = this.board;
    const side = this.frame.landscape;
    if (p.x < this.board.play.x || p.y < (side ? this.wallTop() + 2 : CARD_Y + CARD_H + 2) || (!side && p.y > h - 22)) return;
    const cell = this.cellAt(p);
    if (cell !== null && isFloor(this.view().puzzle, cell)) return;
    if (p.y > this.floorY()) return this.critters.play("mouse", p.x, this.floorY() + 3);
    this.critters.play("spider", p.x, p.y);
  }

  private warn(text: string): void {
    audio.sfx("invalid");
    this.note = { text, t: 0, warn: true };
  }

  private doUndo(): void {
    if (this.busy()) return;
    if (!undo(this.s)) return;
    this.finishAnimation();
    this.shownHint = null;
    audio.sfx("undo");
    this.note = null;
    this.persist();
  }

  private doRestart(): void {
    if (this.busy()) return;
    if (!restart(this.s)) return;
    this.finishAnimation();
    this.shownHint = null;
    audio.sfx("slide");
    this.note = { text: t("Back to the start. Undo takes it back"), t: 0, warn: false };
    this.persist();
  }

  private doHint(): void {
    if (this.busy()) return;
    const h = hint(this.s);
    if (!h) return;
    this.shownHint = h;
    audio.sfx("tick", 5);
    if (h.kind === "stuck") this.note = { text: t("A crate is stuck: undo a few moves"), t: 0, warn: true };
    else this.note = { text: t("Push this crate the way of the arrow"), t: 0, warn: false };
  }

  private finish(): void {
    const s = this.s;
    const view: View = { puzzle: s.puzzle, worker: s.worker, crates: [...s.crates] };
    const who = s.puzzle.who;
    const reward = finishPuzzle(s)!;
    this.party = { t: 0, view, who, burst: false };
    this.shownHint = null;
    // Pay now; the counters wait for the icons.
    const from = payFrom(this.frame, CARD_Y + 14);
    this.rewards.pay(reward, from.x, from.y, 0.5);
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

    if (this.route.length) {
      this.routeT += dt;
      while (this.route.length && this.routeT >= WALK) {
        this.routeT -= WALK;
        this.shownWorker = this.route.shift()!;
        this.routeDirs.shift();
        this.walked++;
        this.turn();
      }
      if (!this.route.length) this.routeT = 0;
    }
    this.shoveT = Math.max(0, this.shoveT - dt);
    for (const [k, v] of this.slides) (v.t + dt >= SLIDE ? this.slides.delete(k) : (v.t += dt));
    const sk = this.sinking;
    if (sk) {
      const before = sk.t;
      sk.t += dt;
      if (before < SLIDE && sk.t >= SLIDE) audio.sfx("drop");
      if (sk.t >= SLIDE && sk.t < SLIDE + SINK && Math.random() < dt * 30) {
        // Dust and a leaf or two puff up round the hatch as the crate drops.
        const { x, y } = this.cellXY(sk.to);
        const S = this.cell();
        this.fx.add({ x: x + rand(1, S - 1), y: y + rand(S * 0.5, S - 2), vx: rand(-10, 10), vy: rand(-22, -8), drag: 0.1, life: rand(0.3, 0.5), color: pickOne<PaletteKey>(["7", "8", "e", "h"]) });
      }
      if (before < SLIDE + SINK && sk.t >= SLIDE + SINK) audio.sfx("reward");
      if (sk.t >= SLIDE + SINK) this.sinking = null;
    }
    this.findLabel.update(dt);

    const p = this.party;
    if (p) {
      const before = p.t;
      p.t += dt;
      if (!p.burst && p.t > 0.15) {
        p.burst = true;
        this.celebrate(p);
      }
      // Juice runs from every bed for a while.
      if (p.t < THANKS) {
        for (const c of p.view.puzzle.goals) {
          if (Math.random() < dt * 6) {
            const { x, y } = this.cellXY(c, p.view);
            const S = this.cell(p.view);
            this.fx.add({ x: x + rand(3, S - 3), y: y + S - 2, vx: rand(-4, 4), vy: rand(4, 12), g: 40, life: rand(0.3, 0.6), color: pickOne<PaletteKey>(["g", "h"]) });
          }
        }
      }
      if (before < THANKS + SLIDE_OUT && p.t >= THANKS + SLIDE_OUT) {
        // The next cellar slides in.
        this.enterT = 0;
        this.cardT = 0;
        this.finishAnimation();
        // The next cellar may be another size, and zoom differently.
        this.relayout();
      }
      if (p.t >= THANKS + SLIDE_OUT + SLIDE_IN) this.party = null;
    }

    this.rewards.update(dt);
    this.fx.update(dt, this.time);
    this.critters.update(dt);
  }

  private celebrate(p: Celebration): void {
    audio.sfx("win");
    const w = this.board.w;
    // Over the card: across the top upright, in the side column on its side.
    const card = this.board.card;
    const side = this.frame.landscape;
    for (let k = 0; k < 24; k++) {
      this.fx.add({ x: side ? rand(card.x + 16, card.x + card.w - 16) : rand(20, w - 20), y: (side ? card.y + 8 : 34) + rand(0, 20), vx: rand(-30, 30), vy: rand(-80, -30), g: 110, life: rand(0.8, 1.3), color: pickOne(["g", "f", "i", "k", "p"]), size: 2 });
    }
    for (const c of p.view.crates) {
      if (c < 0) continue;
      const { x, y } = this.cellXY(c, p.view);
      const S = this.cell(p.view);
      for (let k = 0; k < 5; k++) this.fx.add({ x: x + S / 2, y: y + 4, vx: rand(-25, 25), vy: rand(-60, -30), g: 120, life: rand(0.5, 0.8), color: pickOne<PaletteKey>(["i", "k", "h"]) });
    }
  }

  // ---- drawing ----

  /** Horizontal slide of the cellar: out to the left when done, in from the right when new. */
  private boardOff(): number {
    const p = this.party;
    // Far enough to leave the screen: 220 px upright, the screen's width on its side.
    const away = this.frame.landscape ? this.board.w : 220;
    if (p && p.t >= THANKS && p.t < THANKS + SLIDE_OUT) return -Math.round(easeInQuad(clamp01((p.t - THANKS) / SLIDE_OUT)) * away);
    if (this.enterT < SLIDE_IN) return Math.round((1 - easeOutQuad(clamp01(this.enterT / SLIDE_IN))) * away);
    return 0;
  }

  draw(g: Gfx): void {
    const v = this.view();
    const o = this.origin(v);
    const S = this.cell(v);
    const board = { x: o.x + S - WALL, y: o.y + S - WALL, w: (v.puzzle.cols - 2) * S + 2 * WALL, h: (v.puzzle.rows - 2) * S + 2 * WALL };
    this.zoomed(g, (bg) => this.wallLayer.draw(bg, `cellar|${board.x},${board.y},${board.w},${board.h}:${this.wallTop()},${this.floorY()},${this.pressBeside(v)}`, (lg) => this.paintCellar(lg, board)));
    drawSide(g, this.frame);
    this.zoomed(g, (bg) => {
      this.critters.draw(bg);
      const off = this.boardOff();
      if (off) {
        bg.ctx.save();
        bg.ctx.translate(off, 0);
      }
      boardShadow(bg, board.x, board.y, board.w, board.h, 3, 0.35);
      this.floorLayer.draw(bg, `${v.puzzle.map}|${v.puzzle.goals.join()}|${v.puzzle.hatch}|${o.x},${o.y},${S}`, (lg) => this.paintFloor(lg, v));
      this.drawPieces(bg, v);
      if (off) bg.ctx.restore();
      this.fx.draw(bg);
    });
    this.rewards.drawIcons(g);
    this.drawCard(g);
    this.rewards.drawTopBar(g, msg("Cider Press"), "g");
    this.drawInfo(g);
    this.rewards.drawFloaters(g);
    this.findLabel.draw(g, this.frame.play.x + 2, g.w - 2);
    this.ui.draw(g);
  }

  /**
   * The press house: a timber-framed wall of limewashed panels, a shelf of
   * jugs under the card, the press itself below the cellar on tall screens,
   * and dark floorboards along the foot. Daylight comes from a window high on
   * the left and a lantern warms the right; the far corner and the ceiling
   * sink into shade. `board` is the cellar's rectangle, so the window,
   * lantern and floor clutter go where they show. Painted once per cellar size.
   */
  private paintCellar(g: Gfx, board: Rect): void {
    const { w, h } = g;
    const foot = this.floorY();
    const top = this.wallTop();
    const sy = this.shelfY();
    // The play area's left edge (the side column covers what is left of it, on its side).
    const px = this.board.play.x;
    const press = this.pressBeside();
    const above = board.y - (sy + 8);
    const below = foot - (board.y + board.h + 4);
    g.clear("s");
    limewash(g, top, foot);
    // Timber frame: posts, a rail at a third and two thirds, braces in the outer panels.
    const posts: number[] = [];
    for (let x = -4; x < w + 40; x += 44) posts.push(x);
    const rails = [Math.round(top + (foot - top) * 0.38), Math.round(top + (foot - top) * 0.74)];
    for (const y of rails) {
      g.rectA(0, y + 5, w, 2, "0", 0.3);
      g.rectA(0, y + 7, w, 2, "0", 0.14);
      timber(g, 0, y, w, 5, y, false);
      for (let x = 8; x < w; x += 22) g.pixel(x, y + 2, "a");
    }
    for (const [k, x] of posts.entries()) {
      // A brace across the middle panel, alternating its lean, with its shadow beside it.
      const y0 = rails[0]! + 5;
      const y1 = rails[1]!;
      for (let t = 0; t < y1 - y0; t++) {
        const bx = k % 2 ? x + 6 + Math.round((t / (y1 - y0)) * 30) : x + 36 - Math.round((t / (y1 - y0)) * 30);
        g.rectA(bx + 4, y0 + t + 1, 3, 1, "0", 0.22);
        g.rect(bx, y0 + t, 4, 1, "b");
        g.pixel(bx, y0 + t, "c");
        g.pixel(bx + 3, y0 + t, "a");
      }
      g.rectA(x + 6, top, 2, foot - top, "0", 0.3);
      g.rectA(x + 8, top, 2, foot - top, "0", 0.14);
      timber(g, x, top, 6, foot - top, k + 9, true);
      for (const y of rails) {
        // Trenails pinning the rails to the post.
        g.pixel(x + 2, y + 1, "a");
        g.pixel(x + 3, y + 3, "a");
      }
    }
    // A shelf of jugs and bottles just under the card, on two brackets.
    boardShadow(g, px + 2, sy, w - px - 4, 3, 2, 0.3);
    timber(g, px + 2, sy, w - px - 4, 3, 4, false);
    for (const bx of [px + 12, w - 16]) {
      g.rect(bx, sy + 3, 2, 5, "a");
      g.rect(bx + 2, sy + 3, 1, 1, "a");
      g.rectA(bx + 2, sy + 4, 2, 5, "0", 0.25);
    }
    for (let x = px + 10, k = 0; x < w - 14; x += 13 + (k % 3) * 2, k++) {
      const hsh = hash2(k, 3);
      if (hsh % 5 === 0) continue;
      g.rectA(x + 3, sy - 1, 7, 1, "0", 0.3);
      if (hsh % 2) jug(g, x, sy);
      else bottle(g, x, sy);
    }
    // The light: daylight from the window (or from off the top left when
    // there is no room for it), and the lantern's warm pool.
    const win = above >= 44 ? { x: px + 14, y: sy + 14 } : null;
    const lantern = above >= 30 ? { x: w - 30, y: sy + 9 } : null;
    if (win) this.paintWindow(g, win.x, win.y);
    if (above >= 22) {
      for (const [k, x] of [w - 70, w - 58, w - 46].entries()) appleString(g, x, sy + 3, Math.min(above - 6, 14 + k * 5));
      // A bunch of dried herbs hung from the shelf's left bracket.
      herbs(g, px + 62, sy + 3);
    }
    if (above >= 16) cobweb(g, w - 3, sy + 4);
    if (lantern) this.paintLantern(g, lantern.x, lantern.y);
    // Below the cellar, on tall enough screens: the press, casks, crates of
    // apples waiting their turn, a bucket and a broom against the wall.
    if (press !== null) this.paintPress(g, press, foot - 2);
    else if (h >= PRESS_MIN_H && !this.frame.landscape) this.paintPress(g, Math.floor(w / 2), foot - 2);
    if (below >= 30) {
      // The right-hand corner is the press's, where it stands beside the cellar.
      if (press === null) broom(g, w - 12, foot - 1);
      this.paintCasks(g, px + 6, foot - 1);
      if (press === null) {
        appleCrate(g, w - 50, foot - 1);
        appleCrate(g, w - 46, foot - 12);
      }
      bucket(g, px + 40, foot - 1);
    } else if (below >= 16) {
      bucket(g, px + 10, foot - 1);
      if (press === null) this.paintSack(g, w - 26, foot - 1);
    }
    const sun = win ?? { x: -10, y: top };
    const reach = Math.hypot(w, foot - top);
    lightMap(g, 0, top, w, foot - top, ROOM_LIGHT, (x, y) => {
      let l = 0.5 + 3.4 * falloff(x, y, sun.x + 10, sun.y + 12, reach, 1.2);
      if (lantern) l += 1.6 * falloff(x, y, lantern.x + 3, lantern.y + 6, 56, 0.9);
      return l;
    });
    if (win) sunbeam(g, win.x + 3, win.y + 24, 14, Math.min(foot - win.y - 24, 150), 0.7, "f", 0.16);
    if (lantern) {
      lightPool(g, lantern.x + 3, lantern.y + 7, 30, "g", 0.08);
      lightPool(g, lantern.x + 3, lantern.y + 7, 12, "f", 0.1);
    }
    // Shade under the ceiling and gathering towards the floor.
    ceilingShade(g, top, 7);
    floorShade(g, foot, 6);
    edgeShade(g, top, foot - top);
    // Floorboards along the foot, dark enough for the status line to read on.
    g.rect(0, foot, w, h - foot, "a");
    g.rect(0, foot, w, 1, "0");
    g.rect(0, foot + 1, w, 1, "b");
    for (let y = foot + 7; y < h; y += 7) g.rect(0, y, w, 1, "0");
    for (let row = 0, y = foot + 1; y < h; row++, y += 7) {
      for (let x = (row * 17) % 31; x < w; x += 31) g.rect(x, y, 1, 6, "0");
      for (let x = (row * 13) % 23 + 5; x < w; x += 23) g.rect(x, y + 3, 3, 1, "b");
    }
    // The wall's shade on the boards, and the lantern's glow reaching the floor.
    g.rectA(0, foot + 2, w, 3, "0", 0.3);
    if (lantern) g.rectA(lantern.x - 20, foot + 1, 46, 1, "h", 0.35);
  }

  /** A small four-paned window with a sill, looking out on sky and hill. */
  private paintWindow(g: Gfx, x: number, y: number): void {
    const ww = 20;
    const wh = 24;
    g.rect(x - 1, y - 1, ww + 2, wh + 2, "0");
    g.rect(x, y, ww, wh, "b");
    g.rect(x + 2, y + 2, ww - 4, wh - 4, "4");
    g.rect(x + 2, y + 2, ww - 4, 5, "5");
    g.rect(x + 2, y + wh - 9, ww - 4, 7, "o");
    g.rect(x + 2, y + wh - 9, 6, 1, "p");
    g.rect(x + 2, y + wh - 10, 4, 1, "p");
    g.rect(x + 3, y + 3, 1, 4, "6");
    g.rect(x + 4, y + 3, 1, 2, "6");
    g.rect(x + ww / 2 - 1, y + 2, 2, wh - 4, "b");
    g.rect(x + 2, y + wh / 2 - 1, ww - 4, 2, "b");
    g.rect(x, y, ww, 1, "c");
    g.rect(x, y, 1, wh, "c");
    // The reveal's shadow inside the top and left, the frame's on the wall, and the sill.
    g.rectA(x + 2, y + 2, ww - 4, 1, "0", 0.25);
    g.rectA(x + 2, y + 3, 1, wh - 5, "0", 0.25);
    g.rectA(x + ww + 1, y + 2, 3, wh, "0", 0.25);
    g.rect(x - 3, y + wh, ww + 6, 3, "0");
    g.rect(x - 2, y + wh, ww + 4, 1, "d");
    g.rect(x - 2, y + wh + 1, ww + 4, 1, "c");
    g.rectA(x - 1, y + wh + 3, ww + 6, 2, "0", 0.3);
    // A pot of geraniums on the sill.
    g.rect(x + 13, y + wh - 5, 5, 5, "0");
    g.rect(x + 14, y + wh - 4, 3, 4, "i");
    g.pixel(x + 14, y + wh - 4, "h");
    g.rect(x + 12, y + wh - 9, 7, 4, "0");
    g.rect(x + 13, y + wh - 8, 5, 2, "o");
    g.pixel(x + 13, y + wh - 9, "k");
    g.pixel(x + 16, y + wh - 9, "i");
    g.pixel(x + 15, y + wh - 8, "k");
  }

  /** A lantern hung from the shelf on a short chain. */
  private paintLantern(g: Gfx, x: number, y: number): void {
    for (let k = 0; k < 5; k += 2) g.pixel(x + 3, y - 6 + k, "t");
    g.rect(x + 1, y - 1, 5, 1, "0");
    g.rect(x, y, 7, 2, "0");
    g.rect(x + 1, y, 5, 1, "t");
    g.rect(x + 1, y + 2, 5, 7, "0");
    g.rect(x + 2, y + 3, 3, 5, "g");
    g.pixel(x + 2, y + 3, "6");
    g.rect(x + 3, y + 4, 1, 3, "f");
    g.rect(x, y + 9, 7, 2, "0");
    g.rect(x + 1, y + 9, 5, 1, "t");
    g.rectA(x + 7, y + 3, 2, 9, "0", 0.25);
  }

  /** Two casks on their sides with a third on top, chocked on the floor. */
  private paintCasks(g: Gfx, x: number, base: number): void {
    footShadow(g, x + 16, base, 18, 0.35);
    const cask = (cx: number, cy: number) => {
      g.rectA(cx + 2, cy + 2, 6, 5, "0", 0.25);
      g.ellipse(cx, cy, 6, 6, "0");
      g.ellipse(cx, cy, 5, 5, "c");
      g.ellipse(cx - 1, cy - 1, 3, 3, "d");
      g.pixel(cx - 2, cy - 3, "e");
      g.rect(cx - 5, cy - 2, 10, 1, "t");
      g.rect(cx - 5, cy + 2, 10, 1, "t");
      g.pixel(cx - 4, cy - 2, "v");
      g.ellipse(cx, cy, 1, 1, "a");
    };
    cask(x + 7, base - 6);
    cask(x + 20, base - 6);
    cask(x + 13, base - 17);
    // A wedge under each lower cask.
    g.rect(x + 1, base - 2, 2, 2, "b");
    g.rect(x + 25, base - 2, 2, 2, "b");
  }

  /** A burlap sack slumped against the wall, an apple rolled out of it. */
  private paintSack(g: Gfx, x: number, base: number): void {
    footShadow(g, x + 7, base, 10, 0.35);
    g.ellipse(x + 7, base - 6, 7, 7, "0");
    g.ellipse(x + 7, base - 6, 6, 6, "d");
    g.ellipse(x + 6, base - 7, 3, 4, "e");
    g.rect(x + 9, base - 9, 1, 5, "c");
    g.rect(x + 5, base - 15, 5, 3, "0");
    g.rect(x + 6, base - 14, 3, 2, "c");
    g.rect(x + 4, base - 12, 7, 1, "b");
    g.ellipse(x + 17, base - 2, 2, 2, "0");
    g.rect(x + 16, base - 3, 2, 2, "i");
    g.pixel(x + 16, base - 3, "k");
  }

  /** A screw press: two posts, a beam, an iron screw with a bar, the slatted basket and a trough with a jug under the spout. */
  private paintPress(g: Gfx, cx: number, base: number): void {
    const top = base - PRESS_H + 6;
    g.ellipse(cx + 6, base, 36, 3, "0", 0.25);
    // Bed and trough.
    g.rect(cx - 30, base - 10, 60, 8, "0");
    g.rect(cx - 29, base - 9, 58, 6, "c");
    g.rect(cx - 29, base - 9, 58, 1, "d");
    g.rect(cx - 29, base - 4, 58, 1, "b");
    g.rect(cx - 26, base - 8, 52, 2, "h");
    g.rect(cx - 26, base - 8, 52, 1, "g");
    // Posts and the head beam.
    for (const x of [cx - 26, cx + 21]) {
      g.rect(x, top, 6, base - 10 - top, "0");
      g.rect(x + 1, top + 1, 4, base - 11 - top, "c");
      g.rect(x + 1, top + 1, 1, base - 11 - top, "d");
      g.rect(x + 4, top + 1, 1, base - 11 - top, "b");
    }
    g.rect(cx - 30, top - 2, 60, 8, "0");
    g.rect(cx - 29, top - 1, 58, 6, "c");
    g.rect(cx - 29, top - 1, 58, 1, "d");
    g.rect(cx - 29, top + 4, 58, 1, "b");
    // The screw and its bar.
    for (let y = top + 6; y < top + 18; y++) {
      g.rect(cx - 2, y, 5, 1, "0");
      g.rect(cx - 1, y, 3, 1, (y - top) % 3 === 0 ? "v" : "t");
    }
    g.rect(cx - 16, top + 10, 33, 3, "0");
    g.rect(cx - 15, top + 11, 31, 1, "u");
    // The pressing board and the slatted basket of apples.
    g.rect(cx - 16, top + 18, 33, 4, "0");
    g.rect(cx - 15, top + 19, 31, 2, "d");
    const by = top + 22;
    const bh = base - 10 - by;
    g.rect(cx - 15, by, 31, bh, "0");
    for (let x = cx - 14; x < cx + 15; x++) {
      const slat = (x - cx + 14) % 4 === 3;
      g.rect(x, by, 1, bh, slat ? "0" : (x - cx + 14) % 4 === 0 ? "d" : "c");
      if (slat && (x * 7) % 3) g.rect(x, by + 2 + (x % 3), 1, 2, "i");
    }
    g.rect(cx - 15, by + 2, 31, 1, "t");
    g.rect(cx - 15, by + bh - 3, 31, 1, "t");
    // The spout and a jug catching the juice.
    g.rect(cx + 30, base - 8, 5, 2, "0");
    g.rect(cx + 30, base - 7, 4, 1, "c");
    g.rect(cx + 33, base - 6, 1, 4, "g");
    g.rect(cx + 30, base - 4, 8, 7, "0");
    g.rect(cx + 31, base - 3, 6, 5, "f");
    g.rect(cx + 31, base - 3, 6, 2, "c");
    g.rect(cx + 31, base - 3, 1, 5, "6");
    // Apples waiting in a heap by the press.
    for (const [ax, ay, k] of [[-40, 0, "i"], [-35, 0, "h"], [-37, -4, "i"], [-44, 1, "j"]] as const) {
      g.ellipse(cx + ax, base - 2 + ay, 2, 2, "0");
      g.rect(cx + ax - 1, base - 3 + ay, 2, 2, k);
      g.pixel(cx + ax - 1, base - 3 + ay, "k");
    }
  }

  /** Flagstones, the wall band round them and the beds of the press. Painted once per cellar. */
  private paintFloor(g: Gfx, v: View): void {
    const p = v.puzzle;
    const o = this.origin(v);
    const S = this.cell(v);
    const fx = o.x + S;
    const fy = o.y + S;
    const fw = (p.cols - 2) * S;
    const fh = (p.rows - 2) * S;
    // The wall band: dressed stone blocks, lit along the top, a darker inner lip.
    g.rect(fx - WALL, fy - WALL, fw + 2 * WALL, fh + 2 * WALL, "0");
    g.rect(fx - WALL + 1, fy - WALL + 1, fw + 2 * WALL - 2, fh + 2 * WALL - 2, "9");
    for (let x = fx - WALL + 1; x < fx + fw + WALL - 1; x += 9) {
      g.rect(x, fy - WALL + 1, 1, WALL - 2, "0");
      g.rect(x, fy + fh + 1, 1, WALL - 2, "0");
    }
    for (let y = fy - WALL + 1; y < fy + fh + WALL - 1; y += 9) {
      g.rect(fx - WALL + 1, y, WALL - 2, 1, "0");
      g.rect(fx + fw + 1, y, WALL - 2, 1, "0");
    }
    g.rect(fx - WALL + 1, fy - WALL + 1, fw + 2 * WALL - 2, 1, "7");
    g.rect(fx - WALL + 1, fy - WALL + 1, 1, fh + 2 * WALL - 2, "8");
    // Flagstones: worn grey, joints in wet stone, a straw or a pip here and there.
    for (let i = 0; i < p.cols * p.rows; i++) {
      const r = Math.floor(i / p.cols);
      const c = i % p.cols;
      if (r === 0 || c === 0 || r === p.rows - 1 || c === p.cols - 1) continue;
      const x = o.x + c * S;
      const y = o.y + r * S;
      const hsh = hash2(i, 13);
      const tone: PaletteKey = hsh % 3 === 0 ? "t" : "8";
      g.rect(x, y, S, S, "9");
      face(g, x + 1, y + 1, S - 2, S - 2, tone, tone === "t" ? "8" : "u", "9", 0.4);
      g.rect(x + 1, y + 1, S - 2, 1, tone === "t" ? "8" : "u");
      g.rect(x + 1, y + 1, 1, S - 2, tone === "t" ? "8" : "u");
      g.rect(x + 2, y + S - 2, S - 3, 1, "9");
      if (hsh % 4 === 0) g.rect(x + 4 + (hsh >>> 4) % (S - 10), y + 5 + (hsh >>> 8) % (S - 10), 3, 1, "9");
      if (hsh % 5 === 1) {
        // A straw from the beds.
        const sx = x + 3 + (hsh >>> 6) % (S - 9);
        const sy = y + 4 + (hsh >>> 10) % (S - 8);
        g.rect(sx, sy, 4, 1, "e");
        g.pixel(sx + 4, sy + 1, "d");
      }
    }
    // The wall's shadow on the top row of floor, and down its left side.
    g.rectA(fx, fy, fw, 3, "0", 0.3);
    g.rectA(fx, fy + 3, 2, fh - 3, "0", 0.2);
    // The beds: shallow wooden trays of straw, where the crates are pressed.
    for (const b of p.goals) {
      const x = o.x + (b % p.cols) * S;
      const y = o.y + Math.floor(b / p.cols) * S;
      g.rect(x + 1, y + 1, S - 2, S - 2, "0");
      g.rect(x + 2, y + 2, S - 4, S - 4, "c");
      g.rect(x + 2, y + 2, S - 4, 1, "d");
      g.rect(x + 2, y + 2, 1, S - 4, "d");
      g.rect(x + 4, y + 4, S - 8, S - 8, "e");
      for (let k = 0; k < S - 8; k++) {
        for (let j = (k * 3) % 4; j < S - 8; j += 4) g.pixel(x + 4 + j, y + 4 + k, (j + k) % 3 ? "d" : "f");
      }
      g.rect(x + 4, y + 4, S - 8, 1, "b");
      // Juice stains in the corners.
      g.pixel(x + S - 5, y + S - 5, "h");
      g.pixel(x + 4, y + S - 5, "g");
    }
    // The hatch down to the cider cellar: a trapdoor of dark planks with an iron ring.
    if (p.hatch !== undefined) {
      const x = o.x + (p.hatch % p.cols) * S;
      const y = o.y + Math.floor(p.hatch / p.cols) * S;
      g.rect(x + 1, y + 1, S - 2, S - 2, "0");
      for (let k = 0; k < 3; k++) {
        const px = x + 2 + Math.floor((k * (S - 4)) / 3);
        const pw = Math.floor(((k + 1) * (S - 4)) / 3) - Math.floor((k * (S - 4)) / 3) - 1;
        g.rect(px, y + 2, pw, S - 4, k === 1 ? "b" : "a");
        g.rect(px, y + 2, pw, 1, "c");
      }
      // Two iron straps across the planks, and the ring to lift it by.
      g.rect(x + 2, y + 4, S - 4, 1, "t");
      g.rect(x + 2, y + S - 5, S - 4, 1, "t");
      const cx = x + Math.floor(S / 2);
      const cy = y + Math.floor(S / 2);
      g.frame(cx - 2, cy - 1, 5, 4, "u");
      g.pixel(cx, cy - 2, "t");
    }
  }

  /** Casks, crates and the hedgehog, back rows first so lower things overlap upper ones. */
  private drawPieces(g: Gfx, v: View): void {
    const p = v.puzzle;
    const o = this.origin(v);
    const S = this.cell(v);
    const live = v === this.s;
    const done = (c: number) => p.goals.includes(c);
    // Where each piece is drawn this frame.
    const crateAt = v.crates.map((c, k) => {
      if (c < 0) return { x: 0, y: -999 };
      const at = this.cellXY(c, v);
      const sl = live ? this.slides.get(k) : undefined;
      if (!sl) return at;
      const from = this.cellXY(sl.from, v);
      const t = easeOutQuad(clamp01(sl.t / SLIDE));
      return { x: Math.round(from.x + (at.x - from.x) * t), y: Math.round(from.y + (at.y - from.y) * t) };
    });
    let hog = this.cellXY(v.worker, v);
    let walking = false;
    if (live && this.route.length) {
      const a = this.cellXY(this.shownWorker, v);
      const b = this.cellXY(this.route[0]!, v);
      const t = clamp01(this.routeT / WALK);
      hog = { x: Math.round(a.x + (b.x - a.x) * t), y: Math.round(a.y + (b.y - a.y) * t) };
      walking = true;
    }
    // Casks: inner walls, any wall square with floor on both sides or below.
    for (let r = 0; r < p.rows; r++) {
      for (let c = 0; c < p.cols; c++) {
        const i = r * p.cols + c;
        if (r === 0 || c === 0 || r === p.rows - 1 || c === p.cols - 1 || isFloor(p, i)) continue;
        g.ellipse(o.x + c * S + S / 2 + 1, o.y + r * S + S - 2, S * 0.38, 1.5, "0", 0.3);
        g.sprite(`cp_cask_${S}`, o.x + c * S, o.y + r * S);
      }
    }
    const order = [...v.crates.keys()].filter((k) => v.crates[k]! >= 0).sort((a, b) => crateAt[a]!.y - crateAt[b]!.y);
    let hogDrawn = false;
    const drawHog = () => {
      const pose: HogPose =
        live && this.shoveT > 0 ? "push"
        : walking ? (`walk${Math.floor((this.walked + this.routeT / WALK) * STRIDE) % 4}` as HogPose)
        : this.time % BLINK_EVERY < 0.15 ? "blink"
        : "stand";
      g.ellipse(hog.x + S / 2 + 1, hog.y + S - 2, 7, 1, "0", 0.35);
      g.sprite(`cp_hog_${pose}`, hog.x + Math.floor((S - HOG_W) / 2), hog.y + S - HOG_H, { flipX: this.facing < 0 });
      hogDrawn = true;
    };
    for (const k of order) {
      const at = crateAt[k]!;
      if (!hogDrawn && hog.y < at.y) drawHog();
      const on = done(v.crates[k]!) && !(live && this.slides.has(k));
      g.rectA(at.x + 2, at.y + S - 1, S - 2, 1, "0", 0.35);
      g.sprite(k === p.russet ? `cp_russet_${S}` : `cp_crate_${S}`, at.x, at.y);
      if (on) {
        // Pressed into its bed: juice glowing round its foot.
        const blink = this.party ? 1 : 0.6 + Math.sin(this.time * 3 + k) * 0.2;
        g.rectA(at.x + 1, at.y + S - 1, S - 2, 1, "g", blink);
        g.rectA(at.x + 1, at.y + S - 2, 1, 1, "g", blink);
        g.rectA(at.x + S - 2, at.y + S - 2, 1, 1, "g", blink);
      }
    }
    // The russets sliding onto the hatch, then sinking through it.
    const sk = live ? this.sinking : null;
    if (sk) {
      const from = this.cellXY(sk.from, v);
      const to = this.cellXY(sk.to, v);
      const k = easeOutQuad(clamp01(sk.t / SLIDE));
      const x = Math.round(from.x + (to.x - from.x) * k);
      const y = Math.round(from.y + (to.y - from.y) * k);
      const drop = Math.round(easeInQuad(clamp01((sk.t - SLIDE) / SINK)) * S);
      // Cut off at the hatch's bottom edge as it goes down.
      g.clip(to.x - S, to.y - S, 3 * S, 2 * S - 1, () => g.sprite(`cp_russet_${S}`, x, y + drop));
      if (sk.t >= SLIDE) g.rectA(to.x + 1, to.y + 1, S - 2, S - 2, "0", 0.5 * (1 - clamp01((sk.t - SLIDE) / SINK)));
    }
    if (!hogDrawn) drawHog();
    // A hint: the crate to push, an arrow showing which way, and where to stand.
    const h = this.shownHint;
    if (live && h && h.kind === "push" && !this.busy()) {
      const on = Math.floor(this.time * 4) % 2 === 0;
      const c = this.cellXY(v.crates[h.crate]!, v);
      g.frame(c.x - 1, c.y - 1, S + 2, S + 2, on ? "6" : "g");
      const s = this.cellXY(h.stand, v);
      g.frame(s.x + 3, s.y + 3, S - 6, S - 6, on ? "g" : "6");
      const reach = Math.round(S * 0.75);
      this.drawArrow(g, c.x + S / 2 + [0, 1, 0, -1][h.dir]! * reach, c.y + S / 2 + [-1, 0, 1, 0][h.dir]! * reach, h.dir);
    }
  }

  /** A small gold arrow pointing `d`, centred on (cx, cy). */
  private drawArrow(g: Gfx, cx: number, cy: number, d: Dir): void {
    const [ax, ay] = [[0, -1], [1, 0], [0, 1], [-1, 0]][d]! as [number, number];
    const [px, py] = [-ay, ax];
    // A head of rows shrinking towards the tip, with an ink point.
    for (let k = 0; k <= 3; k++) {
      for (let s = -(3 - k); s <= 3 - k; s++) g.pixel(cx + ax * k + px * s, cy + ay * k + py * s, k === 3 ? "0" : "g");
    }
    // The shaft behind it.
    for (let k = -3; k < 0; k++) g.pixel(cx + ax * k, cy + ay * k, "g");
  }

  private drawCard(g: Gfx): void {
    const p = this.party;
    const { x, w, h } = this.frame.card;
    let y = this.frame.card.y;
    let puzzle = this.s.puzzle;
    let thanks = false;
    if (p && p.t < THANKS + SLIDE_OUT) {
      puzzle = p.view.puzzle;
      thanks = true;
      const k = p.t;
      y -= cardHop(k) + cardAway(k - THANKS, SLIDE_OUT);
    } else {
      y -= cardDrop(this.cardT);
    }
    cardPanel(g, x, y, w, h, thanks);
    if (thanks) {
      cardThanks(g, x, y + 5, t(p!.who), t("Sweet as summer! Thank you!"), w, h);
      cardHeart(g, x + w - 14, y + 15, this.time);
      return;
    }
    g.sprite("cp_sign", x + 3, signY(y, h, 8));
    cardAsk(g, x, y, w, t(puzzle.who), t(puzzle.ask), h);
    cardPay(g, x + w, y, h, puzzle.reward, (n, k) => (n === 1 ? 13 : 8 + k * 11), undefined, w);
  }

  private drawInfo(g: Gfx): void {
    const y = g.h - FOOT + 6;
    const s = this.s;
    let text: string;
    let color: PaletteKey = "f";
    if (this.party) text = t("Pressed! The cider runs");
    else if (this.note) {
      text = this.note.text;
      color = this.note.warn ? "k" : "f";
    } else if (s.solved < 1 && s.history.length === 0) text = t("Push every crate onto a bed");
    else if (s.history.length === 0 && russetWaiting(s)) text = t("Russets? Push them down the hatch");
    else {
      const left = s.crates.filter((c, k) => k !== s.puzzle.russet && !s.puzzle.goals.includes(c)).length;
      text = t("Crates to go {n}   Pushes {pushes}", { n: left, pushes: s.pushes });
    }
    if (text) drawInfo(g, this.frame, text, y, 3, undefined, color);
  }
}

/** Light over the press house: ink in the far shade, nothing mid-room, a pale wash by the window. */
const ROOM_LIGHT: readonly Wash[] = [["0", 0.42], ["0", 0.29], ["0", 0.16], ["0", 0.05], ["f", 0.14]];

/** A stoneware jug standing on a shelf at `sy`: cream body, brown dipped top, a handle. */
function jug(g: Gfx, x: number, sy: number): void {
  g.rect(x, sy - 9, 7, 9, "0");
  g.rect(x + 1, sy - 8, 5, 8, "f");
  g.rect(x + 1, sy - 8, 5, 3, "c");
  g.rect(x + 1, sy - 8, 1, 8, "6");
  g.rect(x + 5, sy - 4, 1, 4, "e");
  g.rect(x + 2, sy - 11, 3, 3, "0");
  g.pixel(x + 3, sy - 10, "b");
  g.rect(x + 7, sy - 7, 1, 4, "0");
}

/** A green bottle of last year's cider standing on a shelf at `sy`. */
function bottle(g: Gfx, x: number, sy: number): void {
  g.rect(x + 1, sy - 10, 5, 10, "0");
  g.rect(x + 2, sy - 9, 3, 9, "n");
  g.rect(x + 2, sy - 9, 1, 9, "o");
  g.rect(x + 2, sy - 13, 3, 4, "0");
  g.pixel(x + 3, sy - 12, "c");
  g.rect(x + 2, sy - 5, 3, 2, "f");
}

/** A string of dried apple rings hanging from a shelf. */
function appleString(g: Gfx, x: number, y: number, len: number): void {
  g.rect(x, y, 1, len, "c");
  for (let t = 3; t < len - 1; t += 4) {
    g.rectA(x + 2, t + y + 1, 2, 3, "0", 0.25);
    g.rect(x - 1, y + t, 3, 3, "e");
    g.pixel(x - 1, y + t, "f");
    g.pixel(x, y + t + 1, "c");
    g.pixel(x + 1, y + t + 2, "i");
  }
}

/** A slatted crate heaped with apples, standing on `base`. */
function appleCrate(g: Gfx, x: number, base: number): void {
  footShadow(g, x + 9, base, 10, 0.35);
  g.rectA(x + 17, base - 9, 2, 9, "0", 0.25);
  g.rect(x, base - 9, 17, 9, "0");
  g.rect(x + 1, base - 8, 15, 3, "d");
  g.rect(x + 1, base - 4, 15, 3, "c");
  g.rect(x + 1, base - 8, 15, 1, "e");
  g.rect(x + 1, base - 5, 15, 1, "b");
  g.rect(x + 1, base - 1, 15, 1, "b");
  for (const ax of [2, 6, 10, 13]) {
    g.rect(x + ax, base - 11, 3, 3, "0");
    g.rect(x + ax, base - 11, 2, 2, ax % 4 ? "i" : "j");
    g.pixel(x + ax, base - 11, "k");
  }
  g.pixel(x + 7, base - 12, "n");
}

