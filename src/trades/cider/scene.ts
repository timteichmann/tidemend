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
import { Critters, isTap } from "../../art/critters";
import type { Game } from "../../core/game";
import type { ResourceId } from "../../core/resources";
import { audio } from "../../engine/audio";
import type { Point } from "../../engine/display";
import { wrapText } from "../../engine/font";
import { CalmClock, Particles, clamp01, easeInQuad, easeOutQuad, pickOne, rand } from "../../engine/fx";
import type { Gfx } from "../../engine/gfx";
import { Layer } from "../../engine/layer";
import type { PaletteKey } from "../../engine/palette";
import { hash2 } from "../../engine/rng";
import { undoIcon } from "../../engine/ui";
import {
  finishPuzzle, hint, isFloor, isSolved, move, newCider, parseCider, restart, step, undo, walkTo,
  type CiderState, type Dir, type Hint, type Puzzle,
} from "./logic";
import { CELLS, HOG_H, HOG_W, type CellSize, type HogPose } from "./sprites";
import { loadTrade } from "../stage";
import { TradeScene } from "../tradeScene";
import { boardShadow, ceilingShade, edgeShade, falloff, floorShade, footShadow, lightMap, lightPool, sunbeam, type Wash } from "../backdrop";
import { cardAway, cardDrop, cardHeart, cardHop, cardPanel, cardPay, cardThanks } from "../card";

const TOP_RESOURCES: ResourceId[] = ["fruit"];
const CARD_Y = 22;
const CARD_H = 32;
const SLIDE_OUT = 0.35;
const SLIDE_IN = 0.5;
const THANKS = 1.8;
/** Seconds per square the hedgehog trots, and a crate takes to slide. */
const WALK = 0.07;
const SLIDE = 0.1;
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
  private critters = new Critters(() => ({ left: 0, right: this.game.display.w }));
  /** The hedgehog's walk still to show: the squares it passes, and time into the current step. */
  private route: number[] = [];
  private routeT = 0;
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
    this.addFootButtons([
      ["Undo", () => this.doUndo(), { icon: undoIcon }],
      ["Restart", () => this.doRestart()],
      ["Hint", () => this.doHint(), { style: "primary" }],
    ]);
  }

  // ---- geometry ----

  private view(): View {
    const p = this.party;
    if (p && p.t < THANKS + SLIDE_OUT) return p.view;
    return this.s;
  }

  /** Room for the cellar: below the card, above the foot (and the press, when it shows). */
  private bounds(): { top: number; bottom: number } {
    const { h } = this.game.display;
    const top = CARD_Y + CARD_H + 8;
    const bottom = h - FOOT - 4 - (h >= PRESS_MIN_H ? PRESS_H : 0);
    return { top, bottom };
  }

  /** The biggest square size the cellar fits at, floor plus its wall band. */
  private cell(v = this.view()): CellSize {
    const { w } = this.game.display;
    const { top, bottom } = this.bounds();
    const n = v.puzzle.cols - 2;
    const m = v.puzzle.rows - 2;
    return CELLS.find((S) => n * S + 2 * WALL <= w - 4 && m * S + 2 * WALL <= bottom - top) ?? 16;
  }

  /** Top-left of the cellar's square 0. Square 0 is outer wall, so it sits a square up and left of the floor. */
  private origin(v = this.view()): Point {
    const { w } = this.game.display;
    const { top, bottom } = this.bounds();
    const S = this.cell(v);
    const fw = (v.puzzle.cols - 2) * S;
    const fh = (v.puzzle.rows - 2) * S;
    const x = Math.floor((w - fw) / 2);
    const y = top + WALL + Math.max(0, Math.floor((bottom - top - fh - 2 * WALL) / 2));
    return { x: x - S, y: y - S };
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
    const cell = this.cellAt(p);
    if (cell === null || cell !== this.cellAt(at)) return this.tapScenery(p);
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
      if (d === undefined) return this.warn("Stand next to a crate to push it");
      return this.doMove(d);
    }
    if (!isFloor(p, i)) return this.tapScenery(this.centre(i));
    if (i === s.worker) return;
    const from = s.worker;
    const route = walkTo(s, i);
    if (!route) return this.warn("No way through there");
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
      this.slides.set(r.crate, { from: r.from, t: 0 });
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

  private startWalk(from: number, route: Dir[]): void {
    const p = this.s.puzzle;
    const cells: number[] = [];
    let at = from;
    for (const d of route) {
      at = step(p, at, d);
      cells.push(at);
      if (d === 1) this.facing = 1;
      if (d === 3) this.facing = -1;
    }
    this.shownWorker = from;
    this.route = cells;
    this.routeT = 0;
  }

  /** Snap any walk still showing to where the rules already are. */
  private finishAnimation(): void {
    this.route = [];
    this.shownWorker = this.s.worker;
    this.slides.clear();
    this.shoveT = 0;
  }

  /** The floor gets a mouse; the wall a spider. */
  private tapScenery(p: Point): void {
    const { h } = this.game.display;
    if (p.y < CARD_Y + CARD_H + 2 || p.y > h - 22) return;
    const cell = this.cellAt(p);
    if (cell !== null && isFloor(this.view().puzzle, cell)) return;
    if (p.y > h - FOOT) return this.critters.play("mouse", p.x, h - FOOT + 3);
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
    this.note = { text: "Back to the start. Undo takes it back", t: 0, warn: false };
    this.persist();
  }

  private doHint(): void {
    if (this.busy()) return;
    const h = hint(this.s);
    if (!h) return;
    this.shownHint = h;
    audio.sfx("tick", 5);
    if (h.kind === "stuck") this.note = { text: "A crate is stuck: undo a few moves", t: 0, warn: true };
    else this.note = { text: "Push this crate the way of the arrow", t: 0, warn: false };
  }

  private finish(): void {
    const s = this.s;
    const view: View = { puzzle: s.puzzle, worker: s.worker, crates: [...s.crates] };
    const who = s.puzzle.who;
    const reward = finishPuzzle(s)!;
    this.party = { t: 0, view, who, burst: false };
    this.shownHint = null;
    // Pay now; the counters wait for the icons.
    this.rewards.pay(reward, this.game.display.w - 30, CARD_Y + 14, 0.5);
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
      }
      if (!this.route.length) this.routeT = 0;
    }
    this.shoveT = Math.max(0, this.shoveT - dt);
    for (const [k, v] of this.slides) (v.t + dt >= SLIDE ? this.slides.delete(k) : (v.t += dt));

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
        this.layout();
      }
      if (p.t >= THANKS + SLIDE_OUT + SLIDE_IN) this.party = null;
    }

    this.rewards.update(dt);
    this.fx.update(dt, this.time);
    this.critters.update(dt);
  }

  private celebrate(p: Celebration): void {
    audio.sfx("win");
    const w = this.game.display.w;
    for (let k = 0; k < 24; k++) {
      this.fx.add({ x: rand(20, w - 20), y: 34 + rand(0, 20), vx: rand(-30, 30), vy: rand(-80, -30), g: 110, life: rand(0.8, 1.3), color: pickOne(["g", "f", "i", "k", "p"]), size: 2 });
    }
    for (const c of p.view.crates) {
      const { x, y } = this.cellXY(c, p.view);
      const S = this.cell(p.view);
      for (let k = 0; k < 5; k++) this.fx.add({ x: x + S / 2, y: y + 4, vx: rand(-25, 25), vy: rand(-60, -30), g: 120, life: rand(0.5, 0.8), color: pickOne<PaletteKey>(["i", "k", "h"]) });
    }
  }

  // ---- drawing ----

  /** Horizontal slide of the cellar: out to the left when done, in from the right when new. */
  private boardOff(): number {
    const p = this.party;
    if (p && p.t >= THANKS && p.t < THANKS + SLIDE_OUT) return -Math.round(easeInQuad(clamp01((p.t - THANKS) / SLIDE_OUT)) * 220);
    if (this.enterT < SLIDE_IN) return Math.round((1 - easeOutQuad(clamp01(this.enterT / SLIDE_IN))) * 220);
    return 0;
  }

  draw(g: Gfx): void {
    const v = this.view();
    const o = this.origin(v);
    const S = this.cell(v);
    const board = { x: o.x + S - WALL, y: o.y + S - WALL, w: (v.puzzle.cols - 2) * S + 2 * WALL, h: (v.puzzle.rows - 2) * S + 2 * WALL };
    this.wallLayer.draw(g, `cellar|${board.y},${board.h}`, (lg) => this.paintCellar(lg, board));
    this.critters.draw(g);
    const off = this.boardOff();
    if (off) {
      g.ctx.save();
      g.ctx.translate(off, 0);
    }
    boardShadow(g, board.x, board.y, board.w, board.h, 3, 0.35);
    this.floorLayer.draw(g, `${v.puzzle.map}|${v.puzzle.goals.join()}|${o.x},${o.y},${S}`, (lg) => this.paintFloor(lg, v));
    this.drawPieces(g, v);
    if (off) g.ctx.restore();
    this.fx.draw(g);
    this.rewards.drawIcons(g);
    this.drawCard(g);
    this.rewards.drawTopBar(g, "Cider Press", "i");
    this.drawInfo(g);
    this.rewards.drawFloaters(g);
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
    const foot = h - FOOT;
    const top = 18;
    const sy = CARD_Y + CARD_H + 16;
    const above = board.y - (sy + 8);
    const below = foot - (board.y + board.h + 4);
    g.clear("s");
    this.paintLimewash(g, top, foot);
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
    boardShadow(g, 2, sy, w - 4, 3, 2, 0.3);
    timber(g, 2, sy, w - 4, 3, 4, false);
    for (const bx of [12, w - 16]) {
      g.rect(bx, sy + 3, 2, 5, "a");
      g.rect(bx + 2, sy + 3, 1, 1, "a");
      g.rectA(bx + 2, sy + 4, 2, 5, "0", 0.25);
    }
    for (let x = 10, k = 0; x < w - 14; x += 13 + (k % 3) * 2, k++) {
      const hsh = hash2(k, 3);
      if (hsh % 5 === 0) continue;
      g.rectA(x + 3, sy - 1, 7, 1, "0", 0.3);
      if (hsh % 2) jug(g, x, sy);
      else bottle(g, x, sy);
    }
    // The light: daylight from the window (or from off the top left when
    // there is no room for it), and the lantern's warm pool.
    const win = above >= 44 ? { x: 14, y: sy + 14 } : null;
    const lantern = above >= 30 ? { x: w - 30, y: sy + 9 } : null;
    if (win) this.paintWindow(g, win.x, win.y);
    if (above >= 22) {
      for (const [k, x] of [w - 70, w - 58, w - 46].entries()) appleString(g, x, sy + 3, Math.min(above - 6, 14 + k * 5));
      // A bunch of dried herbs hung from the shelf's left bracket.
      herbs(g, 62, sy + 3);
    }
    if (above >= 16) cobweb(g, w - 3, sy + 4);
    if (lantern) this.paintLantern(g, lantern.x, lantern.y);
    // Below the cellar, on tall enough screens: the press, casks, crates of
    // apples waiting their turn, a bucket and a broom against the wall.
    if (h >= PRESS_MIN_H) this.paintPress(g, Math.floor(w / 2), foot - 2);
    if (below >= 30) {
      broom(g, w - 12, foot - 1);
      this.paintCasks(g, 6, foot - 1);
      appleCrate(g, w - 50, foot - 1);
      appleCrate(g, w - 46, foot - 12);
      bucket(g, 40, foot - 1);
    } else if (below >= 16) {
      bucket(g, 10, foot - 1);
      this.paintSack(g, w - 26, foot - 1);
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

  /** Old limewash: fresher patches, smudges, hairline cracks and bare brick where it has flaked off. */
  private paintLimewash(g: Gfx, top: number, foot: number): void {
    const w = g.w;
    for (let k = 0; k < 30; k++) {
      const hsh = hash2(k, 77);
      const x = hsh % w;
      const y = top + ((hsh >>> 8) % Math.max(1, foot - top));
      const pw = 8 + ((hsh >>> 4) % 16);
      g.rectA(x, y, pw, 3, "f", 0.3);
      g.rectA(x + 2, y - 1, pw - 4, 1, "f", 0.3);
      g.rectA(x + 2, y + 3, pw - 4, 1, "f", 0.3);
    }
    for (let k = 0; k < 18; k++) {
      // Damp: a darker stain creeping up from the floor or down from a beam.
      const hsh = hash2(k, 88);
      const x = hsh % w;
      const y = top + ((hsh >>> 8) % Math.max(1, foot - top));
      g.rectA(x, y, 3 + ((hsh >>> 4) % 8), 2, "r", 0.6);
    }
    for (let k = 0; k < 70; k++) {
      const hsh = hash2(k, 21);
      const x = hsh % w;
      const y = top + ((hsh >>> 8) % Math.max(1, foot - top));
      g.rect(x, y, 2 + (hsh >>> 4) % 6, 1, (hsh >>> 3) % 3 ? "r" : "f");
    }
    for (let k = 0; k < 10; k++) {
      // A hairline crack wandering down the plaster.
      const hsh = hash2(k, 5);
      let x = hsh % w;
      let y = top + ((hsh >>> 8) % Math.max(1, foot - top));
      for (let s = 0; s < 6 + (hsh >>> 16) % 10; s++) {
        g.pixel(x, y, "r");
        const turn = hash2(k * 31 + s, 6) % 3;
        x += turn === 0 ? -1 : turn === 1 ? 1 : 0;
        y += 1;
      }
    }
    for (let k = 0; k < 5; k++) {
      const hsh = hash2(k, 41);
      const pw = 14 + (hsh % 12);
      const ph = 9 + ((hsh >>> 4) % 7);
      const px = 4 + ((hsh >>> 8) % Math.max(1, w - pw - 8));
      const py = top + 10 + ((hsh >>> 16) % Math.max(1, foot - top - ph - 20));
      brickPatch(g, px, py, pw, ph);
    }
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
      g.rect(x + 1, y + 1, S - 2, S - 2, tone);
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
    const order = [...v.crates.keys()].sort((a, b) => crateAt[a]!.y - crateAt[b]!.y);
    let hogDrawn = false;
    const drawHog = () => {
      const pose: HogPose =
        live && this.shoveT > 0 ? "push"
        : walking ? (Math.floor(this.routeT / (WALK / 2)) % 2 === 1 ? "walk1" : "walk0")
        : this.time % BLINK_EVERY < 0.15 ? "blink"
        : "walk0";
      g.ellipse(hog.x + S / 2 + 1, hog.y + S - 2, 7, 1, "0", 0.35);
      g.sprite(`cp_hog_${pose}`, hog.x + Math.floor((S - HOG_W) / 2), hog.y + S - HOG_H, { flipX: this.facing < 0 });
      hogDrawn = true;
    };
    for (const k of order) {
      const at = crateAt[k]!;
      if (!hogDrawn && hog.y < at.y) drawHog();
      const on = done(v.crates[k]!) && !(live && this.slides.has(k));
      g.rectA(at.x + 2, at.y + S - 1, S - 2, 1, "0", 0.35);
      g.sprite(`cp_crate_${S}`, at.x, at.y);
      if (on) {
        // Pressed into its bed: juice glowing round its foot.
        const blink = this.party ? 1 : 0.6 + Math.sin(this.time * 3 + k) * 0.2;
        g.rectA(at.x + 1, at.y + S - 1, S - 2, 1, "g", blink);
        g.rectA(at.x + 1, at.y + S - 2, 1, 1, "g", blink);
        g.rectA(at.x + S - 2, at.y + S - 2, 1, 1, "g", blink);
      }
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
    const x = 4;
    const w = g.w - 8;
    const h = CARD_H;
    let y = CARD_Y;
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
      cardThanks(g, x, y + 5, p!.who, "Sweet as summer! Thank you!");
      cardHeart(g, x + w - 14, y + 15, this.time);
      return;
    }
    g.sprite("cp_sign", x + 3, y + 8);
    const tx = x + 22;
    g.text(puzzle.who, tx, y + 3, "a");
    const lines = wrapText(puzzle.ask, w - 22 - 34);
    lines.slice(0, 2).forEach((l, k) => g.text(l, tx, y + 12 + k * 9, "c"));
    cardPay(g, x + w, y, h, puzzle.reward, (n, k) => (n === 1 ? 13 : 8 + k * 11));
  }

  private drawInfo(g: Gfx): void {
    const y = g.h - FOOT + 6;
    const s = this.s;
    let text: string;
    let color: PaletteKey = "f";
    if (this.party) text = "Pressed! The cider runs";
    else if (this.note) {
      text = this.note.text;
      color = this.note.warn ? "k" : "f";
    } else if (s.solved < 1 && s.history.length === 0) text = "Push every crate onto a bed";
    else {
      const left = s.crates.filter((c) => !s.puzzle.goals.includes(c)).length;
      text = `Crates to go ${left}   Pushes ${s.pushes}`;
    }
    if (text) g.text(text, g.w / 2, y, color, { align: "center", shadow: "0" });
  }
}

/** Light over the press house: ink in the far shade, nothing mid-room, a pale wash by the window. */
const ROOM_LIGHT: readonly Wash[] = [["0", 0.42], ["0", 0.29], ["0", 0.16], ["0", 0.05], ["f", 0.14]];

/** A beam: lit along the top and left, dark along the bottom and right, with long grain and the odd knot. */
function timber(g: Gfx, x: number, y: number, bw: number, bh: number, seed: number, upright: boolean): void {
  g.rect(x, y, bw, bh, "b");
  const len = upright ? bh : bw;
  const across = upright ? bw : bh;
  for (let k = 0; k * 19 < len; k++) {
    const hsh = hash2(seed, k);
    const at = k * 19 + (hsh % 7);
    const off = 1 + ((hsh >>> 4) % Math.max(1, across - 2));
    const run = Math.min(6 + ((hsh >>> 8) % 9), len - at);
    if (run <= 0) continue;
    const c: PaletteKey = hsh % 3 ? "a" : "c";
    if (upright) g.rect(x + off, y + at, 1, run, c);
    else g.rect(x + at, y + off, run, 1, c);
    if (hsh % 6 === 0 && at + run + 5 < len) {
      // A knot, drawn long along the grain.
      if (upright) g.rect(x + Math.min(off, across - 3), y + at + run + 2, 2, 3, "a");
      else g.rect(x + at + run + 2, y + Math.min(off, across - 3), 3, 2, "a");
    }
  }
  g.rect(x, y, bw, 1, "c");
  g.rect(x, y, 1, bh, "c");
  g.rect(x, y + bh - 1, bw, 1, "a");
  g.rect(x + bw - 1, y, 1, bh, "a");
}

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

/** A patch of bare brick where the limewash has flaked off: ragged edge, a lit lip along the bottom. */
function brickPatch(g: Gfx, x: number, y: number, pw: number, ph: number): void {
  for (let r = 0; r < ph; r++) {
    // Ragged ends: each row a little shorter or longer.
    const cut = hash2(x + r, y) % 4;
    const edge = r === 0 || r === ph - 1;
    const x0 = x + (edge ? 2 + cut : cut % 2);
    const x1 = x + pw - (edge ? 2 + (cut >> 1) : (cut >> 1) % 2);
    const course = Math.floor(r / 3);
    const mortar = r % 3 === 2;
    for (let px = x0; px < x1; px++) {
      const joint = (px - x + (course % 2) * 3) % 6 === 5;
      const lit = r % 3 === 0 && !joint;
      g.pixel(px, y + r, mortar || joint ? "8" : hash2(px >> 3, course) % 4 === 0 ? "j" : lit ? "h" : "i");
    }
  }
  // The broken plaster edge: shade under its top lip, a lit lip along the bottom.
  g.rectA(x + 2, y, pw - 4, 2, "0", 0.3);
  g.rect(x + 2, y + ph, pw - 4, 1, "f");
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

/** A bunch of herbs hung head down from a nail. */
function herbs(g: Gfx, x: number, y: number): void {
  g.rect(x, y, 1, 3, "c");
  g.rect(x - 1, y + 3, 3, 2, "e");
  for (const [dx, len, c] of [[-3, 9, "o"], [-1, 11, "n"], [1, 10, "o"], [3, 8, "p"]] as const) {
    g.rectA(x + dx + 1, y + 6, 1, len, "0", 0.25);
    g.rect(x + dx, y + 5, 1, len, c);
    g.pixel(x + dx, y + 5 + len, "l");
  }
}

/** A cobweb tucked into a corner whose right edge is `x`. */
function cobweb(g: Gfx, x: number, y: number): void {
  for (let k = 0; k < 6; k++) {
    g.rectA(x - k, y + k * 2, 1, 1, "6", 0.5);
    g.rectA(x - k * 2, y + k, 1, 1, "6", 0.5);
  }
  g.rectA(x - 5, y + 3, 3, 1, "6", 0.4);
  g.rectA(x - 3, y + 5, 1, 2, "6", 0.4);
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

/** A wooden bucket with two iron hoops and a rope handle. */
function bucket(g: Gfx, x: number, base: number): void {
  footShadow(g, x + 5, base, 7, 0.35);
  g.rect(x, base - 9, 10, 9, "0");
  g.rect(x + 1, base - 8, 8, 8, "c");
  g.rect(x + 1, base - 8, 2, 8, "d");
  g.rect(x + 7, base - 8, 2, 8, "b");
  g.rect(x + 1, base - 7, 8, 1, "t");
  g.rect(x + 1, base - 3, 8, 1, "t");
  g.pixel(x + 2, base - 7, "v");
  g.rect(x + 1, base - 9, 8, 1, "a");
  for (let k = 0; k < 7; k++) g.pixel(x + 1 + k, base - 12 + Math.abs(k - 3) / 2, "e");
}

/** A broom leaning on the wall, its head on the floor at `base`. */
function broom(g: Gfx, x: number, base: number): void {
  g.ellipse(x + 3, base, 6, 1, "0", 0.35);
  for (let t = 0; t < 40; t++) {
    const px = x - 2 + Math.round(t * 0.15);
    g.pixel(px + 2, base - 9 - t, "0");
    g.pixel(px + 1, base - 9 - t, "d");
    g.rectA(px + 3, base - 9 - t, 2, 1, "0", 0.2);
  }
  g.rect(x - 3, base - 10, 7, 2, "0");
  g.rect(x - 4, base - 8, 9, 8, "0");
  g.rect(x - 3, base - 8, 7, 7, "e");
  g.rect(x - 3, base - 8, 7, 1, "h");
  for (let k = 0; k < 7; k += 2) g.rect(x - 3 + k, base - 6, 1, 5, "d");
}
