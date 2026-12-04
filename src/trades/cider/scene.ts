// SPDX-FileCopyrightText: 2026 Tim Teichmann
// SPDX-License-Identifier: AGPL-3.0-only
/**
 * Cider Press screen: the order on a card on top, the cellar below it with
 * its flagstones, walls, casks and the beds of the press, the crates and the
 * cellar hand. Undo / restart / hint below.
 *
 * Tap the floor to walk there; tap a crate next to the hand, or swipe, to
 * push it one square. The hand walks the way step by step and crates slide.
 *
 * The rules live in logic.ts and change instantly; everything here only
 * animates the result. When an order is done the apples are pressed: juice
 * runs from every bed, the card says thanks, and the cellar slides away for
 * the next. Resource counters lag behind until the reward icons arrive.
 */
import { Critters, isTap } from "../../art/critters";
import { entries } from "../../core/economy";
import type { Game } from "../../core/game";
import { RESOURCES, type ResourceId } from "../../core/resources";
import { audio } from "../../engine/audio";
import type { Point } from "../../engine/display";
import { wrapText } from "../../engine/font";
import { CalmClock, Particles, clamp01, easeInQuad, easeOutBack, easeOutQuad, pickOne, rand } from "../../engine/fx";
import type { Gfx } from "../../engine/gfx";
import { Layer } from "../../engine/layer";
import type { PaletteKey } from "../../engine/palette";
import { hash2 } from "../../engine/rng";
import type { Scene } from "../../engine/scene";
import { Button, ButtonGroup, undoIcon } from "../../engine/ui";
import {
  finishPuzzle, hint, isFloor, isSolved, move, newCider, parseCider, restart, step, undo, walkTo,
  type CiderState, type Dir, type Hint, type Puzzle,
} from "./logic";
import { CELL } from "./sprites";
import { loadTrade } from "../stage";
import * as topBar from "../topbar";
import { Rewards } from "../rewards";

const TOP_RESOURCES: ResourceId[] = ["fruit"];
const CARD_Y = 22;
const CARD_H = 32;
const SLIDE_OUT = 0.35;
const SLIDE_IN = 0.5;
const THANKS = 1.8;
/** Seconds per square the hand walks, and a crate takes to slide. */
const WALK = 0.07;
const SLIDE = 0.1;
/** A drag this long is a swipe. */
const SWIPE = 10;

/** What the cellar shows: the live order, or the finished one while it celebrates. */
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

export class CiderScene implements Scene {
  private cs: CiderState;
  private ui = new ButtonGroup();
  private time = 0;
  private calm = new CalmClock();

  // ---- input ----
  private downAt: Point | null = null;

  // ---- visual-only state ----
  private fx = new Particles();
  /** Mice on the cellar floor, spiders down the wall (art/critters.ts). */
  private critters = new Critters(() => ({ left: 0, right: this.game.display.w }));
  /** The hand's walk still to show: the squares it passes, and time into the current step. */
  private route: number[] = [];
  private routeT = 0;
  /** Where the hand is drawn from, while it steps. */
  private shownWorker = -1;
  /** Crates sliding: index -> square they came from and time since. */
  private slides = new Map<number, { from: number; t: number }>();
  /** Which way the hand faces: 1 right, -1 left. */
  private facing: 1 | -1 = 1;
  private party: Celebration | null = null;
  private rewards: Rewards;
  private enterT = 10;
  private cardT = 10;
  private note: { text: string; t: number; warn: boolean } | null = null;
  private shownHint: Hint | null = null;
  private wallLayer = new Layer();
  private floorLayer = new Layer();
  private unsubscribe: (() => void) | null = null;

  constructor(private game: Game) {
    this.rewards = new Rewards(game, "cider", TOP_RESOURCES);
    this.cs = loadTrade(game, "cider", parseCider, newCider);
    // A cellar saved in its finished state is handed in right away.
    if (isSolved(this.cs)) {
      const r = finishPuzzle(this.cs);
      if (r) this.game.grant(r);
      this.persist();
    }
    this.shownWorker = this.cs.worker;
  }

  enter(): void {
    this.layout();
    this.unsubscribe = this.game.display.onResize(() => this.layout());
    this.enterT = 0;
    this.cardT = 0;
  }

  exit(): void {
    this.unsubscribe?.();
  }

  private layout(): void {
    const { w, h } = this.game.display;
    this.ui.clear();
    topBar.addButtons(this.ui, this.game, "cider");
    const by = h - 19;
    const bw = 52;
    const gap = Math.floor((w - 3 * bw) / 4);
    this.ui.add(new Button(gap, by, bw, 14, "UNDO", () => this.doUndo(), { icon: undoIcon }));
    this.ui.add(new Button(gap * 2 + bw, by, bw, 14, "RESTART", () => this.doRestart()));
    this.ui.add(new Button(gap * 3 + bw * 2, by, bw, 14, "HINT", () => this.doHint(), { style: "primary" }));
  }

  private persist(): void {
    this.game.state.trades.cider = this.cs;
    this.game.save();
  }

  // ---- geometry ----

  private view(): View {
    const p = this.party;
    if (p && p.t < THANKS + SLIDE_OUT) return p.view;
    return this.cs;
  }

  /** Top-left of the cellar's square 0. */
  private origin(v = this.view()): Point {
    const { w, h } = this.game.display;
    const top = CARD_Y + CARD_H + 8;
    const bottom = h - 38;
    const x = Math.floor((w - v.puzzle.cols * CELL) / 2);
    const y = top + Math.max(0, Math.floor((bottom - top - v.puzzle.rows * CELL) / 2));
    return { x, y };
  }

  private cellAt(p: Point): number | null {
    const v = this.view();
    const o = this.origin(v);
    const c = Math.floor((p.x - o.x) / CELL);
    const r = Math.floor((p.y - o.y) / CELL);
    if (c < 0 || r < 0 || c >= v.puzzle.cols || r >= v.puzzle.rows) return null;
    return r * v.puzzle.cols + c;
  }

  private cellXY(i: number, v = this.view()): Point {
    const o = this.origin(v);
    return { x: o.x + (i % v.puzzle.cols) * CELL, y: o.y + Math.floor(i / v.puzzle.cols) * CELL };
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
    const s = this.cs;
    const p = s.puzzle;
    if (s.crates.includes(i)) {
      const d = ([0, 1, 2, 3] as Dir[]).find((d) => step(p, s.worker, d) === i);
      if (d === undefined) return this.warn("STAND NEXT TO A CRATE TO PUSH IT");
      return this.doMove(d);
    }
    if (!isFloor(p, i)) return this.tapScenery(this.centre(i));
    if (i === s.worker) return;
    const from = s.worker;
    const route = walkTo(s, i);
    if (!route) return this.warn("NO WAY THROUGH THERE");
    this.finishAnimation();
    this.startWalk(from, route);
    audio.sfx("tap");
    this.note = null;
    this.persist();
  }

  private centre(i: number): Point {
    const { x, y } = this.cellXY(i);
    return { x: x + CELL / 2, y: y + CELL / 2 };
  }

  private doMove(d: Dir): void {
    if (this.busy()) return;
    const s = this.cs;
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
    const p = this.cs.puzzle;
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
    this.shownWorker = this.cs.worker;
    this.slides.clear();
  }

  /** The floor gets a mouse; the wall a spider. */
  private tapScenery(p: Point): void {
    const { h } = this.game.display;
    if (p.y < CARD_Y + CARD_H + 2 || p.y > h - 22) return;
    const cell = this.cellAt(p);
    if (cell !== null && isFloor(this.view().puzzle, cell)) return;
    if (p.y > h - 32) return this.critters.play("mouse", p.x, h - 25);
    this.critters.play("spider", p.x, p.y);
  }

  private warn(text: string): void {
    audio.sfx("invalid");
    this.note = { text, t: 0, warn: true };
  }

  private doUndo(): void {
    if (this.busy()) return;
    if (!undo(this.cs)) return;
    this.finishAnimation();
    this.shownHint = null;
    audio.sfx("undo");
    this.note = null;
    this.persist();
  }

  private doRestart(): void {
    if (this.busy()) return;
    if (!restart(this.cs)) return;
    this.finishAnimation();
    this.shownHint = null;
    audio.sfx("slide");
    this.note = { text: "BACK TO THE START. UNDO TAKES IT BACK", t: 0, warn: false };
    this.persist();
  }

  private doHint(): void {
    if (this.busy()) return;
    const h = hint(this.cs);
    if (!h) return;
    this.shownHint = h;
    audio.sfx("tick", 5);
    if (h.kind === "stuck") this.note = { text: "A CRATE IS STUCK: UNDO A FEW MOVES", t: 0, warn: true };
    else this.note = { text: "PUSH THIS CRATE THE WAY OF THE ARROW", t: 0, warn: false };
  }

  private finish(): void {
    const s = this.cs;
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
            this.fx.add({ x: x + rand(3, CELL - 3), y: y + CELL - 2, vx: rand(-4, 4), vy: rand(4, 12), g: 40, life: rand(0.3, 0.6), color: pickOne<PaletteKey>(["g", "h"]) });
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
      for (let k = 0; k < 5; k++) this.fx.add({ x: x + CELL / 2, y: y + 4, vx: rand(-25, 25), vy: rand(-60, -30), g: 120, life: rand(0.5, 0.8), color: pickOne<PaletteKey>(["i", "k", "h"]) });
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
    this.wallLayer.draw(g, "cellar", (lg) => this.paintCellar(lg));
    this.critters.draw(g);
    const off = this.boardOff();
    if (off) {
      g.ctx.save();
      g.ctx.translate(off, 0);
    }
    const v = this.view();
    const o = this.origin(v);
    g.rectA(o.x + 3, o.y + 3, v.puzzle.cols * CELL, v.puzzle.rows * CELL, "0", 0.35);
    this.floorLayer.draw(g, `${v.puzzle.map}|${v.puzzle.goals.join()}|${o.x},${o.y}`, (lg) => this.paintFloor(lg, v));
    this.drawPieces(g, v);
    if (off) g.ctx.restore();
    this.fx.draw(g);
    this.rewards.drawIcons(g);
    this.drawCard(g);
    this.rewards.drawTopBar(g, "CIDER PRESS", "i");
    this.drawInfo(g);
    this.rewards.drawFloaters(g);
    this.ui.draw(g);
  }

  /** Brick vaulting of the cellar, a lamp's warm glow, and the floorboards along the foot. Painted once. */
  private paintCellar(g: Gfx): void {
    const { w, h } = g;
    g.clear("a");
    for (let row = 0, y = 18; y < h - 26; row++, y += 6) {
      const shift = row % 2 ? 0 : 7;
      for (let x = -shift; x < w; x += 14) {
        const n = hash2(x + 40, row) % 13;
        const k: PaletteKey = n === 0 ? "j" : n < 4 ? "9" : "b";
        g.rect(x + 1, y + 1, 12, 5, k);
        g.rect(x + 1, y + 1, 12, 1, k === "j" ? "i" : k === "9" ? "8" : "c");
      }
    }
    // Warm lamplight from above.
    for (let y = 18; y < 80; y += 2) g.rectA(0, y, w, 2, "g", 0.07 * (1 - (y - 18) / 62));
    const floor = h - 26;
    g.rect(0, floor, w, h - floor, "c");
    g.rect(0, floor, w, 1, "0");
    for (let y = floor + 1; y < h; y += 4) g.rect(0, y, w, 1, "b");
    for (let x = 11; x < w; x += 27) g.rect(x, floor + 1, 1, h - floor, "a");
  }

  /** Flagstones, stone walls and the beds of the press. Painted once per cellar. */
  private paintFloor(g: Gfx, v: View): void {
    const p = v.puzzle;
    const o = this.origin(v);
    for (let i = 0; i < p.cols * p.rows; i++) {
      const x = o.x + (i % p.cols) * CELL;
      const y = o.y + Math.floor(i / p.cols) * CELL;
      const r = Math.floor(i / p.cols);
      const c = i % p.cols;
      const inner = r > 0 && c > 0 && r < p.rows - 1 && c < p.cols - 1;
      // Floor, and under the casks that stand about inside the room.
      if (isFloor(p, i) || inner) {
        const hsh = hash2(i, 13);
        g.rect(x, y, CELL, CELL, "9");
        g.rect(x + 1, y + 1, CELL - 2, CELL - 2, "8");
        g.rect(x + 1, y + 1, CELL - 2, 1, "7");
        if (hsh % 3 === 0) g.rect(x + 4 + (hsh >>> 4) % 6, y + 6 + (hsh >>> 8) % 6, 3, 1, "9");
        if (hsh % 4 === 1) g.pixel(x + 3 + (hsh >>> 6) % 9, y + 3 + (hsh >>> 10) % 9, "7");
        continue;
      }
      // A wall: a dark stone block, lit along the top when floor lies below it.
      g.rect(x, y, CELL, CELL, "1");
      g.rect(x + 1, y + 1, CELL - 2, CELL - 2, "2");
      g.rect(x + 1, y + 1, CELL - 2, 1, "3");
      g.rect(x + 1, y + 8, CELL - 2, 1, "1");
      g.rect(x + 8, y + 1, 1, 7, "1");
    }
    // The back wall shades the first row of floor.
    for (let i = p.cols; i < p.cols * 2; i++) {
      if (isFloor(p, i - p.cols) || !isFloor(p, i)) continue;
      g.rectA(o.x + (i % p.cols) * CELL, o.y + Math.floor(i / p.cols) * CELL, CELL, 3, "0", 0.3);
    }
    // The beds: straw mats with a wooden rim, where the crates are pressed.
    for (const b of p.goals) {
      const x = o.x + (b % p.cols) * CELL;
      const y = o.y + Math.floor(b / p.cols) * CELL;
      g.rect(x + 1, y + 1, CELL - 2, CELL - 2, "a");
      g.rect(x + 2, y + 2, CELL - 4, CELL - 4, "e");
      for (let k = 3; k < CELL - 3; k += 2) g.rect(x + 3, y + k, CELL - 6, 1, k % 4 === 1 ? "d" : "e");
      g.rect(x + 2, y + 2, CELL - 4, 1, "f");
    }
  }

  /** Casks, crates and the cellar hand, back rows first so lower things overlap upper ones. */
  private drawPieces(g: Gfx, v: View): void {
    const p = v.puzzle;
    const o = this.origin(v);
    const live = v === this.cs;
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
    let hand = this.cellXY(v.worker, v);
    let walking = false;
    if (live && this.route.length) {
      const a = this.cellXY(this.shownWorker, v);
      const b = this.cellXY(this.route[0]!, v);
      const t = clamp01(this.routeT / WALK);
      hand = { x: Math.round(a.x + (b.x - a.x) * t), y: Math.round(a.y + (b.y - a.y) * t) };
      walking = true;
    }
    // Casks: inner walls, any wall square with floor on both sides or below.
    for (let r = 0; r < p.rows; r++) {
      for (let c = 0; c < p.cols; c++) {
        const i = r * p.cols + c;
        if (r === 0 || c === 0 || r === p.rows - 1 || c === p.cols - 1 || isFloor(p, i)) continue;
        g.ellipse(o.x + c * CELL + 9, o.y + r * CELL + 14, 6, 1.5, "0", 0.3);
        g.sprite("cp_cask", o.x + c * CELL, o.y + r * CELL);
      }
    }
    const order = [...v.crates.keys()].sort((a, b) => crateAt[a]!.y - crateAt[b]!.y);
    let handDrawn = false;
    const drawHand = () => {
      const frame = walking && Math.floor(this.routeT / (WALK / 2)) % 2 === 1 ? 1 : 0;
      g.ellipse(hand.x + 8, hand.y + 14, 4, 1, "0", 0.35);
      g.sprite(`cp_hand_${frame}`, hand.x + 2, hand.y + 1, { flipX: this.facing < 0 });
      handDrawn = true;
    };
    for (const k of order) {
      const at = crateAt[k]!;
      if (!handDrawn && hand.y < at.y) drawHand();
      const on = done(v.crates[k]!) && !(live && this.slides.has(k));
      g.rectA(at.x + 3, at.y + CELL - 1, CELL - 4, 1, "0", 0.3);
      g.sprite("cp_crate", at.x, at.y);
      if (on) {
        // Pressed into its bed: a gold rim and juice in the straw.
        const blink = this.party ? 1 : 0.5 + Math.sin(this.time * 3 + k) * 0.2;
        g.rectA(at.x + 1, at.y + CELL - 2, CELL - 2, 1, "g", blink);
        g.pixel(at.x + 2, at.y + 6, "g");
        g.pixel(at.x + 13, at.y + 6, "g");
      }
    }
    if (!handDrawn) drawHand();
    // A hint: the crate to push, an arrow showing which way, and where to stand.
    const h = this.shownHint;
    if (live && h && h.kind === "push" && !this.busy()) {
      const on = Math.floor(this.time * 4) % 2 === 0;
      const c = this.cellXY(v.crates[h.crate]!, v);
      g.frame(c.x - 1, c.y - 1, CELL + 2, CELL + 2, on ? "6" : "g");
      const s = this.cellXY(h.stand, v);
      g.frame(s.x + 3, s.y + 3, CELL - 6, CELL - 6, on ? "g" : "6");
      this.drawArrow(g, c.x + CELL / 2 + [0, 1, 0, -1][h.dir]! * 12, c.y + CELL / 2 + [-1, 0, 1, 0][h.dir]! * 12, h.dir);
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
    let puzzle = this.cs.puzzle;
    let thanks = false;
    if (p && p.t < THANKS + SLIDE_OUT) {
      puzzle = p.view.puzzle;
      thanks = true;
      const k = p.t;
      y -= k < 0.3 ? Math.round(Math.sin((k / 0.3) * Math.PI) * 3) : 0;
      if (k > THANKS) y -= Math.round(easeInQuad(clamp01((k - THANKS) / SLIDE_OUT)) * 70);
    } else if (this.cardT < 0.5) {
      y -= Math.round((1 - easeOutBack(clamp01(this.cardT / 0.5))) * 60);
    }
    g.rectA(x + 2, y + h + 1, w - 4, 2, "0", 0.35);
    g.panel(x, y, w, h, thanks ? "p" : "f", thanks ? "n" : "a");
    if (thanks) {
      g.text(`${p!.who.toUpperCase()}:`, x + 8, y + 8, "n");
      g.text("SWEET AS SUMMER! THANK YOU!", x + 8, y + 17, "n");
      g.sprite("ui_heart", x + w - 14, y + 15 + Math.round(Math.sin(this.time * 4)), { center: true });
      return;
    }
    g.sprite("cp_sign", x + 3, y + 8);
    const tx = x + 22;
    g.text(puzzle.who, tx, y + 5, "a");
    const lines = wrapText(puzzle.ask, w - 22 - 34);
    lines.slice(0, 3).forEach((l, k) => g.text(l, tx, y + 13 + k * 7, "c"));
    g.rect(x + w - 34, y + 4, 1, h - 8, "e");
    const items = entries(puzzle.reward);
    items.forEach(([id, n], k) => {
      const ry = y + (items.length === 1 ? 13 : 8 + k * 11);
      g.sprite(RESOURCES[id].icon, x + w - 28, ry);
      g.text(String(n), x + w - 18, ry + 1, "a");
    });
  }

  private drawInfo(g: Gfx): void {
    const y = g.h - 32;
    const s = this.cs;
    let text: string;
    let color: PaletteKey = "f";
    if (this.party) text = "PRESSED! THE CIDER RUNS";
    else if (this.note) {
      text = this.note.text;
      color = this.note.warn ? "k" : "f";
    } else if (s.solved < 1 && s.history.length === 0) text = "PUSH EVERY CRATE ONTO A BED";
    else {
      const left = s.crates.filter((c) => !s.puzzle.goals.includes(c)).length;
      text = `CRATES TO GO ${left}   PUSHES ${s.pushes}`;
    }
    if (text) g.text(text, g.w / 2, y, color, { align: "center", shadow: "0" });
  }
}
