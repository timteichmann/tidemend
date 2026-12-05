// SPDX-FileCopyrightText: 2026 Tim Teichmann
// SPDX-License-Identifier: AGPL-3.0-only
/**
 * Smithy screen: the customer's order on a card on top, the iron plate on
 * the forge wall in the middle, undo / restart / hint below.
 *
 * Chains are made three ways, whichever comes naturally: drag from a rivet
 * towards a neighbour, tap one rivet and then the other, or tap the gap
 * between them. Each makes one more link (two at most, then none again).
 *
 * The rules live in logic.ts and change instantly; everything here only
 * animates the result. When an order is done the finished plate is kept as a
 * snapshot until it has slid away. Resource counters lag behind until the
 * reward icons arrive.
 */
import { Critters, isTap } from "../../art/critters";
import { entries } from "../../core/economy";
import type { Game } from "../../core/game";
import { RESOURCES, type ResourceId } from "../../core/resources";
import { audio } from "../../engine/audio";
import type { Point } from "../../engine/display";
import { wrapText } from "../../engine/font";
import { CalmClock, Particles, chance, clamp01, easeInQuad, easeOutBack, easeOutQuad, lerp, pickOne, rand } from "../../engine/fx";
import type { Gfx } from "../../engine/gfx";
import { Layer } from "../../engine/layer";
import { hash2 } from "../../engine/rng";
import type { PaletteKey } from "../../engine/palette";
import type { Scene } from "../../engine/scene";
import { Button, ButtonGroup, undoIcon } from "../../engine/ui";
import {
  blockers, finishPuzzle, held, hint, isSolved, newSmithy, parseSmithy, pieces, restart, spansOf, undo, work,
  type Hint, type Puzzle, type SmithyState, type Span,
} from "./logic";
import { RIVET } from "./sprites";
import { loadTrade } from "../stage";
import * as topBar from "../topbar";
import { Rewards } from "../rewards";

const TOP_RESOURCES: ResourceId[] = ["iron"];
const SLIDE_OUT = 0.35;
const SLIDE_IN = 0.5;
const THANKS = 1.6;
/** From the moment the last link goes on to the thanks: the rivets cool first. */
const COOL = 0.45;
const CARD_Y = 22;
const CARD_H = 32;
/** Flagstones along the foot, under the status line and the buttons. */
const FOOT = 38;
/** How far a drag from a rivet must go before it counts as a drag. */
const DRAG = 7;
/** How long a fresh chain glows. */
const HEAT = 0.7;

/** What the plate shows: the live order, or the finished one while it celebrates. */
interface View {
  puzzle: Puzzle;
  spans: Span[];
  links: number[];
}

/** A finished plate on its way out. `t` counts from the moment it was done. */
interface Celebration {
  t: number;
  view: View;
  who: string;
  burst: boolean;
}

export class SmithyScene implements Scene {
  private sm: SmithyState;
  private spans: Span[] = [];
  private ui = new ButtonGroup();
  private time = 0;
  private calm = new CalmClock();

  // ---- layout ----
  private cell = 20;
  private bx = 0;
  private by = 0;

  // ---- input ----
  private downAt: Point | null = null;
  private downRivet: number | null = null;
  private dragAt: Point | null = null;
  private picked: number | null = null;

  // ---- visual-only state ----
  private fx = new Particles();
  /** Mice on the floor and spiders down the wall, when tapped (art/critters.ts). */
  private critters = new Critters(() => ({ left: 0, right: this.game.display.w }));
  private heat = new Map<number, number>();
  private shakes = new Map<number, number>();
  private hops = new Map<number, number>();
  /** Rivets shown as done, with the time since they cooled (for the puff). */
  private cooled = new Map<number, number>();
  private rewards: Rewards;
  private party: Celebration | null = null;
  private enterT = 10;
  private cardT = 10;
  private hinted: Hint | null = null;
  private note: { text: string; t: number } | null = null;
  private shake = 0;
  private wallLayer = new Layer();
  /** The hearth below the plate, when tall screens leave room. */
  private hearth: { y: number; h: number } | null = null;
  /** The peg rail above the plate and what hangs on it, when there is room. */
  private rail: number | null = null;
  private tools: { x: number; sprite: string }[] = [];
  private unsubscribe: (() => void) | null = null;

  constructor(private game: Game) {
    this.rewards = new Rewards(game, "smithy", TOP_RESOURCES);
    this.sm = loadTrade(game, "smithy", parseSmithy, newSmithy);
    // A plate saved in its finished state is handed in right away.
    if (isSolved(this.sm)) {
      const r = finishPuzzle(this.sm);
      if (r) this.game.grant(r);
      this.persist();
    }
    this.refresh();
    this.markCooled(true);
  }

  enter(): void {
    this.layout();
    this.unsubscribe = this.game.display.onResize(() => this.layout());
    this.enterT = 0;
  }

  exit(): void {
    this.unsubscribe?.();
  }

  private refresh(): void {
    this.spans = spansOf(this.sm.puzzle);
  }

  private layout(): void {
    const { w, h } = this.game.display;
    const p = this.view().puzzle;
    const top = CARD_Y + CARD_H + 12;
    const bottom = h - 42;
    // Big cells for small plates, never so big that the plate crowds the buttons.
    this.cell = Math.max(15, Math.min(24, Math.floor((w - 24) / p.cols), Math.floor((bottom - top - 12) / p.rows)));
    const bh = p.rows * this.cell;
    this.bx = Math.floor((w - p.cols * this.cell) / 2);
    // On tall screens the plate sits a little high, leaving room for the hearth.
    const room = bottom - top - bh;
    this.by = top + Math.max(6, Math.floor(room * (room > 70 ? 0.3 : 0.5)));
    this.ui.clear();
    topBar.addButtons(this.ui, this.game, "smithy");
    const by = h - 19;
    const bw = 52;
    const gap = Math.floor((w - 3 * bw) / 4);
    this.ui.add(new Button(gap, by, bw, 14, "UNDO", () => this.doUndo(), { icon: undoIcon }));
    this.ui.add(new Button(gap * 2 + bw, by, bw, 14, "RESTART", () => this.doRestart()));
    this.ui.add(new Button(gap * 3 + bw * 2, by, bw, 14, "HINT", () => this.doHint(), { style: "primary" }));
    // Scenery in the gaps: tools hung above the plate, the hearth below it.
    const plateBottom = this.by + bh + 8;
    const below = h - 36 - plateBottom;
    // The hearth stands on the floor.
    this.hearth = below >= 44 ? { y: h - FOOT - 36, h: 36 } : null;
    const above = this.by - 8 - top;
    this.rail = above >= 18 ? top - 4 + Math.floor((above - 14) / 2) : null;
    const mid = Math.floor(w / 2);
    this.tools = [
      { x: 16, sprite: "sm_tongs" }, { x: 30, sprite: "sm_hammer" }, { x: mid - 4, sprite: "sm_hammer" },
      { x: w - 40, sprite: "sm_tongs" }, { x: w - 26, sprite: "sm_hammer" },
    ];
  }

  private persist(): void {
    this.game.state.trades.smithy = this.sm;
    this.game.save();
  }

  // ---- geometry ----

  private view(): View {
    const p = this.party;
    if (p && p.t < COOL + THANKS + SLIDE_OUT) return p.view;
    return { puzzle: this.sm.puzzle, spans: this.spans, links: this.sm.links };
  }

  /** Centre of a rivet. */
  private rivetPos(i: number, v = this.view()): Point {
    const r = v.puzzle.rivets[i]!;
    const half = Math.floor(this.cell / 2);
    return { x: this.bx + r.x * this.cell + half, y: this.by + r.y * this.cell + half };
  }

  private rivetAt(p: Point): number | null {
    const v = this.view();
    const reach = Math.max(RIVET / 2 + 2, this.cell / 2);
    let best: number | null = null;
    let bestD = Infinity;
    v.puzzle.rivets.forEach((_, i) => {
      const c = this.rivetPos(i, v);
      const d = Math.hypot(p.x - c.x, p.y - c.y);
      if (d <= reach && d < bestD) {
        best = i;
        bestD = d;
      }
    });
    return best;
  }

  /** The span leaving a rivet in a direction, if there is one. */
  private spanFrom(i: number, dir: number): number | null {
    const k = this.spans.findIndex((s) =>
      (s.a === i && (s.horiz ? dir === 1 : dir === 2)) || (s.b === i && (s.horiz ? dir === 3 : dir === 0)));
    return k < 0 ? null : k;
  }

  private spanBetween(a: number, b: number): number | null {
    const k = this.spans.findIndex((s) => (s.a === a && s.b === b) || (s.a === b && s.b === a));
    return k < 0 ? null : k;
  }

  /** The span whose open gap holds a point: the nearer of a crossing pair, preferring one already chained. */
  private spanInGap(p: Point): number | null {
    const v = this.view();
    const cs = this.cell;
    const cx = Math.floor((p.x - this.bx) / cs);
    const cy = Math.floor((p.y - this.by) / cs);
    const found: number[] = [];
    this.spans.forEach((s, k) => {
      const a = v.puzzle.rivets[s.a]!;
      const b = v.puzzle.rivets[s.b]!;
      if (s.horiz ? cy === a.y && cx > a.x && cx < b.x : cx === a.x && cy > a.y && cy < b.y) found.push(k);
    });
    if (found.length <= 1) return found[0] ?? null;
    const chained = found.filter((k) => this.sm.links[k]! > 0);
    if (chained.length === 1) return chained[0]!;
    const mx = this.bx + cx * cs + cs / 2;
    const my = this.by + cy * cs + cs / 2;
    const horiz = Math.abs(p.y - my) <= Math.abs(p.x - mx);
    return found.find((k) => this.spans[k]!.horiz === horiz) ?? found[0]!;
  }

  private onPlate(p: Point): boolean {
    const { cols, rows } = this.view().puzzle;
    const m = 8;
    return p.x >= this.bx - m && p.x < this.bx + cols * this.cell + m && p.y >= this.by - m && p.y < this.by + rows * this.cell + m;
  }

  private busy(): boolean {
    return this.party !== null;
  }

  // ---- input ----

  pointerDown(p: Point): void {
    this.downAt = null;
    this.downRivet = null;
    this.dragAt = null;
    if (this.ui.down(p)) return;
    this.downAt = p;
    if (!this.busy()) this.downRivet = this.rivetAt(p);
  }

  pointerMove(p: Point): void {
    this.ui.move(p);
    if (this.downRivet !== null && this.downAt && Math.hypot(p.x - this.downAt.x, p.y - this.downAt.y) >= DRAG) this.dragAt = p;
  }

  pointerUp(p: Point): void {
    if (this.ui.up(p)) return;
    const from = this.downRivet;
    const at = this.downAt;
    this.downRivet = null;
    this.dragAt = null;
    if (this.busy() || !at) return;
    if (from !== null) {
      if (Math.hypot(p.x - at.x, p.y - at.y) >= DRAG) {
        const span = this.dragSpan(from, p);
        this.picked = null;
        if (span !== null) this.apply(span);
        else this.hop(from);
        return;
      }
      return this.tapRivet(from);
    }
    if (!isTap(at, p)) return;
    const span = this.spanInGap(p);
    if (span !== null) {
      this.picked = null;
      return this.apply(span);
    }
    if (this.onPlate(p)) {
      this.picked = null;
      return;
    }
    this.tapScenery(p);
  }

  pointerCancel(): void {
    this.ui.cancel();
    this.downRivet = null;
    this.dragAt = null;
  }

  /** The span a drag from a rivet points along: the main direction of the drag. */
  private dragSpan(from: number, p: Point): number | null {
    const c = this.rivetPos(from);
    const dx = p.x - c.x;
    const dy = p.y - c.y;
    const dir = Math.abs(dx) >= Math.abs(dy) ? (dx > 0 ? 1 : 3) : dy > 0 ? 2 : 0;
    return this.spanFrom(from, dir);
  }

  /** Tap one rivet to pick it, then a neighbour to link them. */
  private tapRivet(i: number): void {
    const a = this.picked;
    if (a !== null && a !== i) {
      const span = this.spanBetween(a, i);
      if (span !== null) {
        this.picked = null;
        return this.apply(span);
      }
    }
    this.picked = a === i ? null : i;
    this.hop(i);
    audio.sfx("pick");
  }

  private hop(i: number): void {
    this.hops.set(i, 0);
  }

  /** Bare stone wall gets a spider; the floor by the buttons a mouse. */
  private tapScenery(p: Point): void {
    const { h } = this.game.display;
    if (p.y < CARD_Y + CARD_H + 4 || p.y > h - 22) return;
    if (this.hearth && p.y >= this.hearth.y - 4 && p.y < this.hearth.y + this.hearth.h + 4 && Math.abs(p.x - this.game.display.w / 2) < 44) return;
    if (p.y > h - FOOT) this.critters.play("mouse", p.x, h - 23);
    else this.critters.play("spider", p.x, p.y);
  }

  /** Add a link to a span, or explain why it can't go there. */
  private apply(span: number): void {
    this.hinted = null;
    const block = blockers(this.sm, span);
    if (block.length > 0) {
      for (const k of block) this.shakes.set(k, 0);
      audio.sfx("invalid");
      this.note = { text: "CHAINS CAN'T CROSS", t: 0 };
      return;
    }
    const before = held(this.sm.puzzle, this.spans, this.sm.links);
    work(this.sm, span);
    const n = this.sm.links[span]!;
    if (n > 0) {
      audio.sfx("clang", n - 1);
      this.heat.set(span, 0);
      this.sparks(span);
    } else {
      audio.sfx("slide");
      this.heat.delete(span);
    }
    this.changed(before);
    this.persist();
  }

  /** After the links changed: rivets that now hold their number cool off with a puff. */
  private changed(before: number[]): void {
    this.note = null;
    const after = held(this.sm.puzzle, this.spans, this.sm.links);
    let cooled = 0;
    this.sm.puzzle.rivets.forEach((r, i) => {
      if (after[i] === r.n && before[i] !== r.n) {
        this.cooled.set(i, 0);
        this.puff(i);
        cooled++;
      } else if (after[i] !== r.n) this.cooled.delete(i);
    });
    // Each rivet that cools rings a little higher, the fuller the plate.
    if (cooled > 0 && !isSolved(this.sm)) audio.sfx("ping", Math.min(6, Math.floor((this.cooled.size / this.sm.puzzle.rivets.length) * 6)));
    if (isSolved(this.sm)) this.solved();
  }

  /** Every rivet already holding its number shows cool. */
  private markCooled(clear: boolean): void {
    if (clear) this.cooled.clear();
    const h = held(this.sm.puzzle, this.spans, this.sm.links);
    this.sm.puzzle.rivets.forEach((r, i) => {
      if (h[i] === r.n) this.cooled.set(i, 1);
    });
  }

  private solved(): void {
    const view = { puzzle: this.sm.puzzle, spans: this.spans, links: [...this.sm.links] };
    const who = this.sm.puzzle.who;
    const reward = finishPuzzle(this.sm)!;
    this.party = { t: 0, view, who, burst: false };
    this.picked = null;
    // Pay now; the counters wait for the icons.
    this.rewards.pay(reward, this.game.display.w - 30, CARD_Y + 14, COOL + 0.35);
  }

  private doUndo(): void {
    if (this.busy()) return;
    this.hinted = null;
    this.picked = null;
    const before = held(this.sm.puzzle, this.spans, this.sm.links);
    const span = undo(this.sm);
    if (span === null) {
      this.game.toasts.show("NOTHING TO UNDO");
      audio.sfx("invalid");
      return;
    }
    audio.sfx("undo");
    if (this.sm.links[span]! > 0) this.heat.set(span, HEAT * 0.5);
    this.changed(before);
    this.persist();
  }

  private doRestart(): void {
    if (this.busy()) return;
    this.hinted = null;
    this.picked = null;
    if (this.sm.moves.length === 0) return;
    // Chains clatter off the plate.
    this.spans.forEach((_, k) => {
      if (this.sm.links[k]! > 0) this.sparks(k, ["8", "9", "u"], 0.5);
    });
    restart(this.sm);
    audio.sfx("slide");
    this.heat.clear();
    this.cooled.clear();
    this.markCooled(true);
    this.note = null;
    this.persist();
  }

  private doHint(): void {
    if (this.busy()) return;
    const h = hint(this.sm);
    if (!h) return;
    audio.sfx("tick", 5);
    this.hinted = h;
    this.note = { text: h.remove ? "TAKE A LINK OFF HERE" : "ADD A LINK HERE", t: 0 };
  }

  // ---- effects ----

  private spanEnds(k: number, v = this.view()): { a: Point; b: Point; mid: Point } {
    const s = v.spans[k]!;
    const a = this.rivetPos(s.a, v);
    const b = this.rivetPos(s.b, v);
    return { a, b, mid: { x: Math.round((a.x + b.x) / 2), y: Math.round((a.y + b.y) / 2) } };
  }

  private sparks(k: number, colors: PaletteKey[] = ["g", "f", "h", "6"], scale = 1): void {
    const { a, b } = this.spanEnds(k);
    for (let n = 0; n < Math.round(9 * scale); n++) {
      const t = Math.random();
      this.fx.add({ x: lerp(a.x, b.x, t), y: lerp(a.y, b.y, t), vx: rand(-30, 30), vy: rand(-55, -15), g: 140, drag: 0.2, life: rand(0.25, 0.5), color: pickOne(colors) });
    }
  }

  /** A puff of steam off a rivet that just cooled. */
  private puff(i: number): void {
    const c = this.rivetPos(i);
    for (let n = 0; n < 6; n++) {
      this.fx.add({ x: c.x + rand(-4, 4), y: c.y - 3, vx: rand(-6, 6), vy: rand(-26, -12), g: -6, drag: 0.4, life: rand(0.5, 0.8), color: "7", fade: "8", size: pickOne([1, 2]) });
    }
  }

  private celebrate(p: Celebration): void {
    audio.sfx("win");
    const w = this.game.display.w;
    p.view.puzzle.rivets.forEach((_, i) => {
      const c = this.rivetPos(i, p.view);
      this.fx.burst(c.x, c.y, 6, 40, { g: 60, life: 0.5, drag: 0.1 }, ["g", "f", "6", "h"]);
    });
    for (let k = 0; k < 24; k++) {
      this.fx.add({ x: rand(20, w - 20), y: 34 + rand(0, 20), vx: rand(-30, 30), vy: rand(-80, -30), g: 110, life: rand(0.8, 1.3), color: pickOne(["g", "f", "h", "v", "6"]), size: 2 });
    }
    this.shake = 0.06;
  }

  // ---- frame ----

  update(dt: number): void {
    // Background animation steps on the calm clock (see engine/fx.ts).
    this.calm.tick(dt);
    this.time = this.calm.t;
    this.enterT += dt;
    this.cardT += dt;
    this.shake = Math.max(0, this.shake - dt);
    if (this.note) this.note.t += dt;
    if (this.note && this.note.t > 2.4 && !this.hinted) this.note = null;
    for (const [k, v] of this.heat) (v + dt > HEAT ? this.heat.delete(k) : this.heat.set(k, v + dt));
    for (const m of [this.shakes, this.hops]) for (const [k, v] of m) (v + dt > 0.35 ? m.delete(k) : m.set(k, v + dt));
    for (const [k, v] of this.cooled) if (v < 1) this.cooled.set(k, Math.min(1, v + dt));

    const p = this.party;
    if (p) {
      const before = p.t;
      p.t += dt;
      if (!p.burst && p.t >= COOL) {
        p.burst = true;
        this.celebrate(p);
      }
      if (before < COOL + THANKS + SLIDE_OUT && p.t >= COOL + THANKS + SLIDE_OUT) {
        // The next plate slides in.
        this.refresh();
        this.heat.clear();
        this.markCooled(true);
        this.enterT = 0;
        this.cardT = 0;
        this.layout();
      }
      if (p.t >= COOL + THANKS + SLIDE_OUT + SLIDE_IN) this.party = null;
    }

    this.rewards.update(dt);
    this.fx.update(dt, this.time);
    this.critters.update(dt);
    // Embers drift up from the hearth now and then.
    if (this.hearth && chance(dt * 3)) {
      const w = this.game.display.w;
      this.fx.add({ x: w / 2 + rand(-12, 12), y: this.hearth.y + 12, vx: rand(-4, 4), vy: rand(-18, -8), g: -2, drag: 0.4, life: rand(0.8, 1.6), color: pickOne(["g", "h"]), twinkle: true, calm: true });
    }
  }

  // ---- drawing ----

  /** Horizontal slide of the plate: out to the left when done, in from the right when new. */
  private boardOff(): number {
    const p = this.party;
    if (p && p.t >= COOL + THANKS && p.t < COOL + THANKS + SLIDE_OUT) return -Math.round(easeInQuad(clamp01((p.t - COOL - THANKS) / SLIDE_OUT)) * 220);
    if (this.enterT < SLIDE_IN) return Math.round((1 - easeOutQuad(clamp01(this.enterT / SLIDE_IN))) * 220);
    return 0;
  }

  draw(g: Gfx): void {
    const sh = this.shake > 0 ? Math.round(rand(-1, 1) * this.shake * 8) : 0;
    if (sh) {
      g.ctx.save();
      g.ctx.translate(sh, 0);
    }
    this.wallLayer.draw(g, `${this.hearth?.y ?? -1}:${this.rail ?? -1}`, (lg) => this.paintWall(lg));
    this.drawHearth(g);
    this.critters.draw(g);
    const off = this.boardOff();
    if (off) {
      g.ctx.save();
      g.ctx.translate(off, 0);
    }
    this.drawPlate(g);
    if (off) g.ctx.restore();
    this.fx.draw(g);
    this.rewards.drawIcons(g);
    if (sh) g.ctx.restore();
    this.drawCard(g);
    this.rewards.drawTopBar(g, "SMITHY", "g");
    this.drawInfo(g);
    this.rewards.drawFloaters(g);
    this.ui.draw(g);
  }

  /**
   * Soot-browned stone blocks, each bevelled, darkest up under the roof and
   * warmed from below by the forge; flagstones along the foot. Painted once.
   */
  private paintWall(g: Gfx): void {
    const { w, h } = g;
    g.clear("0");
    const floor = h - FOOT;
    for (let row = 0, y = 18; y < floor; row++, y += 8) {
      const shift = row % 2 ? 0 : 9;
      for (let x = -shift, k = 0; x < w; x += 18, k++) {
        // Now and then a block a shade lighter or darker, so the wall isn't a grid.
        const hsh = hash2(k + row * 23, 3);
        const tone = hsh % 7;
        const base: PaletteKey = tone === 0 ? "b" : "a";
        g.rect(x + 1, y + 1, 16, 7, base);
        g.rect(x + 1, y + 1, 16, 1, base === "b" ? "c" : "b");
        g.rect(x + 1, y + 2, 1, 5, base === "b" ? "c" : "b");
        // A sooty block.
        if (tone === 1) g.rectA(x + 1, y + 1, 16, 7, "0", 0.45);
        g.rect(x + 2, y + 7, 15, 1, "0");
        g.rect(x + 16, y + 2, 1, 6, "1");
        if (hsh % 3 === 0) g.pixel(x + 4 + ((hsh >>> 4) % 10), y + 3 + ((hsh >>> 8) % 3), "0");
        if (hsh % 5 === 0) g.rect(x + 3 + ((hsh >>> 6) % 9), y + 5, 3, 1, base === "b" ? "a" : "0");
      }
    }
    // Soot gathered up under the roof.
    for (let y = 18; y < 70; y += 2) g.rectA(0, y, w, 2, "0", 0.4 * (1 - (y - 18) / 52));
    // Warm light from the hearth, strongest low down.
    const glowTop = Math.floor(h * 0.4);
    for (let y = glowTop; y < floor; y += 2) {
      g.rectA(0, y, w, 2, "h", 0.14 * ((y - glowTop) / (floor - glowTop)));
    }
    // Flagstones, worn and sooty, the forge light catching their front edges.
    g.rectA(0, floor - 3, w, 3, "0", 0.3);
    g.rect(0, floor, w, h - floor, "0");
    for (let row = 0, y = floor + 1; y < h; row++, y += 9) {
      for (let x = row % 2 ? -14 : -4, k = 0; x < w; x += 22, k++) {
        const hsh = hash2(k + row * 11, 19);
        const c: PaletteKey = hsh % 3 === 0 ? "9" : "2";
        g.rect(x + 1, y, 20, 8, c);
        g.rect(x + 1, y, 20, 1, c === "9" ? "8" : "9");
        g.rect(x + 1, y + 7, 20, 1, "1");
        if (hsh % 4 === 0) g.pixel(x + 4 + ((hsh >>> 4) % 14), y + 3, "1");
      }
    }
    g.rectA(0, floor, w, 6, "h", 0.12);
    if (this.hearth) this.paintChimney(g, this.hearth);
    // The peg rail above the plate, tools hanging from it with their shadows on the stone.
    if (this.rail !== null) {
      const y = this.rail;
      g.rectA(10, y + 3, w - 16, 3, "0", 0.4);
      g.rect(8, y - 1, w - 16, 5, "0");
      g.rect(9, y, w - 18, 3, "c");
      g.rect(9, y, w - 18, 1, "d");
      g.rect(9, y + 2, w - 18, 1, "b");
      for (const t of this.tools) {
        g.rect(t.x + 4, y + 1, 2, 2, "a");
        g.sprite(t.sprite, t.x + 2, y + 5, { variant: "shadow", alpha: 0.35 });
        g.sprite(t.sprite, t.x, y + 3);
      }
    }
  }

  /** The chimney breast running up the wall from the hearth's hood: sooty brick, behind the plate and the rail. */
  private paintChimney(g: Gfx, hr: { y: number; h: number }): void {
    const x = Math.floor(g.w / 2) - 26;
    const y = hr.y;
    const cx0 = x + 8;
    const cw = 36;
    g.rectA(cx0 + cw, 18, 4, y - 18, "0", 0.4);
    g.rect(cx0 - 1, 18, cw + 2, y - 18, "0");
    for (let r = 0, by = y - 4; by > 14; r++, by -= 4) {
      const off = r % 2 ? 0 : 3;
      for (let k = -off; k < cw; k += 7) {
        const bx = Math.max(0, k);
        const bw = Math.min(6, cw - bx, k + 6 - bx);
        if (bw <= 0) continue;
        const top = Math.max(18, by);
        if (by + 3 <= top) continue;
        g.rect(cx0 + bx, top, bw, by + 3 - top, (r + k) % 3 ? "i" : "j");
        if (by >= 18) g.rect(cx0 + bx, by, bw, 1, (r + k) % 3 ? "k" : "i");
      }
    }
    // Soot thickens towards the top.
    for (let yy = 18; yy < y; yy += 2) g.rectA(cx0, yy, cw, 2, "0", 0.25 + 0.35 * (1 - (yy - 18) / Math.max(1, y - 18)));
  }

  /** A brick hearth with glowing coals and a bucket beside it, below the plate on tall screens. */
  private drawHearth(g: Gfx): void {
    const hr = this.hearth;
    if (!hr) return;
    const cx = Math.floor(g.w / 2);
    const x = cx - 26;
    const y = hr.y;
    // The hood and chimney breast, standing out from the wall with its shadow to the right.
    g.rectA(x + 53, y + 2, 4, hr.h - 2, "0", 0.4);
    g.rect(x - 1, y - 1, 54, hr.h + 2, "0");
    for (let r = 0; r < hr.h; r += 4) {
      const off = (r / 4) % 2 ? 0 : 3;
      for (let k = -off; k < 52; k += 7) {
        const bx = Math.max(0, k);
        const bw = Math.min(6, 52 - bx, k + 6 - bx);
        if (bw > 0) {
          g.rect(x + bx, y + r, bw, 3, (r + k) % 3 ? "i" : "j");
          g.rect(x + bx, y + r, bw, 1, (r + k) % 3 ? "k" : "i");
        }
      }
    }
    // The fire mouth, glowing.
    const mx = cx - 14;
    const my = y + 12;
    g.rect(mx - 1, my - 1, 30, 16, "0");
    g.rect(mx, my, 28, 14, "a");
    const flick = Math.floor(this.time * 4) % 3;
    g.ellipse(cx, my + 12, 14, 6, "h", 0.5);
    for (let k = 0; k < 7; k++) {
      const bx = mx + 2 + k * 4;
      const hot = (k + flick) % 3 === 0;
      g.rect(bx, my + 9 - (k % 2), 3, 3, hot ? "g" : "h");
      if (hot) g.pixel(bx + 1, my + 9 - (k % 2), "f");
    }
    g.rect(mx + 4 + flick * 6, my + 5, 2, 3, "g");
    g.rect(mx + 16 - flick * 3, my + 6, 2, 2, "f");
    // Glow on the floor in front of it.
    g.ellipse(cx, y + hr.h + 2, 30, 3, "h", 0.18);
    g.sprite("sm_bucket", x + 56, y + hr.h - 11);
  }

  private drawCard(g: Gfx): void {
    const p = this.party;
    const x = 4;
    const w = g.w - 8;
    const h = CARD_H;
    let y = CARD_Y;
    let puzzle = this.sm.puzzle;
    let thanks = false;
    if (p && p.t < COOL + THANKS + SLIDE_OUT) {
      puzzle = p.view.puzzle;
      if (p.t >= COOL) {
        thanks = true;
        const k = p.t - COOL;
        // A small happy hop, then up and away.
        y -= k < 0.3 ? Math.round(Math.sin((k / 0.3) * Math.PI) * 3) : 0;
        if (k > THANKS) y -= Math.round(easeInQuad(clamp01((k - THANKS) / SLIDE_OUT)) * 70);
      }
    } else if (this.cardT < 0.5) {
      y -= Math.round((1 - easeOutBack(clamp01(this.cardT / 0.5))) * 60);
    }
    g.rectA(x + 2, y + h + 1, w - 4, 2, "0", 0.35);
    g.panel(x, y, w, h, thanks ? "p" : "f", thanks ? "n" : "a");
    if (thanks) {
      g.text(`${p!.who.toUpperCase()}:`, x + 8, y + 8, "n");
      g.text("JUST THE THING, THANK YOU!", x + 8, y + 17, "n");
      g.sprite("ui_heart", x + w - 14, y + 15 + Math.round(Math.sin(this.time * 4)), { center: true });
      return;
    }
    // The order on the left, the payment on the right.
    g.sprite("sm_sign", x + 3, y + 8);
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

  private drawPlate(g: Gfx): void {
    const v = this.view();
    const { rows, cols } = v.puzzle;
    const cs = this.cell;
    const x0 = this.bx;
    const y0 = this.by;
    const bw = cols * cs;
    const bh = rows * cs;
    const m = 6;
    // A heavy iron plate hung on the wall: shadow, ink edge, bevel lit from the top left.
    g.rectA(x0 - m + 3, y0 - m + 3, bw + m * 2, bh + m * 2, "0", 0.4);
    g.rect(x0 - m - 1, y0 - m - 1, bw + m * 2 + 2, bh + m * 2 + 2, "0");
    g.rect(x0 - m, y0 - m, bw + m * 2, bh + m * 2, "t");
    g.rect(x0 - m, y0 - m, bw + m * 2, 1, "u");
    g.rect(x0 - m, y0 - m, 1, bh + m * 2, "u");
    g.rect(x0 - m, y0 + bh + m - 1, bw + m * 2, 1, "9");
    g.rect(x0 + bw + m - 1, y0 - m, 1, bh + m * 2, "9");
    // Hammer marks on the rim.
    for (let k = 0; k < (bw + bh) / 3; k++) {
      const hsh = hash2(k, rows * 31 + cols);
      const side = hsh % 4;
      const along = (hsh >>> 3) % (side < 2 ? bw + m : bh + m);
      const across = 1 + ((hsh >>> 12) % (m - 2));
      const [px, py] = side === 0 ? [x0 - m / 2 + along, y0 - m + across] : side === 1 ? [x0 - m / 2 + along, y0 + bh + across - 1]
        : side === 2 ? [x0 - m + across, y0 - m / 2 + along] : [x0 + bw + across - 1, y0 - m / 2 + along];
      g.pixel(px, py, (hsh >>> 9) % 3 ? "9" : "u");
    }
    g.rect(x0 - 2, y0 - 2, bw + 4, bh + 4, "9");
    g.rect(x0 - 1, y0 - 1, bw + 2, bh + 2, "2");
    // The face is sunk a little: shade under the rim along its top and left.
    g.rectA(x0 - 1, y0 - 1, bw + 2, 2, "0", 0.35);
    g.rectA(x0 - 1, y0 + 1, 2, bh, "0", 0.35);
    // Bolts in the corners.
    for (const [bx, by] of [[x0 - m + 1, y0 - m + 1], [x0 + bw + m - 4, y0 - m + 1], [x0 - m + 1, y0 + bh + m - 4], [x0 + bw + m - 4, y0 + bh + m - 4]] as const) {
      g.rect(bx, by, 3, 3, "9");
      g.pixel(bx, by, "v");
    }
    // Faint punch marks where rivets could go.
    const half = Math.floor(cs / 2);
    for (let r = 0; r < rows; r++) for (let c = 0; c < cols; c++) g.pixel(x0 + c * cs + half, y0 + r * cs + half, "9");

    // Chains, then the drag preview and hint, then the rivets on top.
    v.spans.forEach((_, k) => {
      const n = v.links[k]!;
      if (n > 0) this.drawChain(g, v, k, n, 1);
    });
    this.drawPreview(g, v);
    if (this.hinted && !this.party) this.drawHint(g, v, this.hinted);
    const h = held(v.puzzle, v.spans, v.links);
    const roots = pieces(v.puzzle, v.spans, v.links);
    const whole = roots.every((r) => r === roots[0]);
    v.puzzle.rivets.forEach((r, i) => this.drawRivet(g, v, i, r.n, h[i]!, whole));
  }

  /** A chain between two rivets: links seen flat and edge-on in turn, glowing while fresh. */
  private drawChain(g: Gfx, v: View, k: number, n: number, alpha: number): void {
    const s = v.spans[k]!;
    const { a, b } = this.spanEnds(k, v);
    const sh = this.shakes.get(k);
    const jig = sh !== undefined ? Math.round(Math.sin(sh * 45) * 1.5 * (1 - sh / 0.35)) : 0;
    const heat = this.heat.get(k);
    const hot = heat !== undefined && heat < HEAT * 0.6;
    const warm = heat !== undefined && !hot;
    const face: PaletteKey = hot ? "g" : warm ? "h" : "u";
    const lit: PaletteKey = hot ? "f" : warm ? "g" : "v";
    const r = Math.ceil(RIVET / 2);
    const offs = n === 2 ? [-3, 3] : [0];
    const ghost = alpha < 1;
    for (const o of offs) {
      if (s.horiz) {
        const y = a.y + o + jig;
        const xa = a.x + r - 1;
        const xb = b.x - r + 1;
        if (ghost) {
          g.rectA(xa, y - 1, xb - xa, 3, "6", 0.35);
          continue;
        }
        g.rect(xa, y - 1, xb - xa, 3, "0");
        g.rect(xa, y, xb - xa, 1, lit);
        for (let x = xa + 1; x + 6 <= xb; x += 8) {
          g.rect(x, y - 2, 6, 5, "0");
          g.rect(x + 1, y - 1, 4, 3, face);
          g.rect(x + 1, y - 1, 4, 1, lit);
          g.rect(x + 2, y, 2, 1, "0");
        }
      } else {
        const x = a.x + o + jig;
        const ya = a.y + r - 1;
        const yb = b.y - r + 1;
        if (ghost) {
          g.rectA(x - 1, ya, 3, yb - ya, "6", 0.35);
          continue;
        }
        g.rect(x - 1, ya, 3, yb - ya, "0");
        g.rect(x, ya, 1, yb - ya, lit);
        for (let y = ya + 1; y + 6 <= yb; y += 8) {
          g.rect(x - 2, y, 5, 6, "0");
          g.rect(x - 1, y + 1, 3, 4, face);
          g.rect(x - 1, y + 1, 1, 4, lit);
          g.rect(x, y + 2, 1, 2, "0");
        }
      }
    }
    if (hot) {
      const mid = { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 };
      g.ellipse(mid.x, mid.y, s.horiz ? Math.abs(b.x - a.x) / 2 : 5, s.horiz ? 5 : Math.abs(b.y - a.y) / 2, "g", 0.12);
    }
  }

  /** While dragging from a rivet: a faint chain to the neighbour it would link. */
  private drawPreview(g: Gfx, v: View): void {
    if (this.downRivet === null || !this.dragAt || this.party) return;
    const k = this.dragSpan(this.downRivet, this.dragAt);
    if (k === null) return;
    this.drawChain(g, v, k, this.sm.links[k] === 1 ? 2 : 1, 0.5);
  }

  private drawHint(g: Gfx, v: View, h: Hint): void {
    const { a, b, mid } = this.spanEnds(h.span, v);
    const on = Math.floor(this.time * 4) % 2 === 0;
    const col: PaletteKey = h.remove ? (on ? "k" : "i") : on ? "6" : "f";
    // Pulsing rings around both rivets, and an arrow over the middle of the span.
    for (const c of [a, b]) g.sprite("sm_pick", c.x, c.y, { center: true, alpha: on ? 1 : 0.6 });
    const bob = Math.round(Math.sin(this.time * 5) * 1.5);
    const ay = (v.spans[h.span]!.horiz ? mid.y - 9 : mid.y - 5) + bob;
    this.drawArrow(g, v.spans[h.span]!.horiz ? mid.x : mid.x + 9, ay, col);
  }

  private drawArrow(g: Gfx, x: number, y: number, c: PaletteKey): void {
    g.rect(x - 3, y - 1, 7, 1, "0");
    g.rect(x - 4, y, 9, 1, "0");
    g.rect(x - 3, y, 7, 1, c);
    g.rect(x - 3, y + 1, 7, 1, "0");
    g.rect(x - 2, y + 1, 5, 1, c);
    g.rect(x - 2, y + 2, 5, 1, "0");
    g.rect(x - 1, y + 2, 3, 1, c);
    g.rect(x - 1, y + 3, 3, 1, "0");
    g.pixel(x, y + 3, c);
    g.pixel(x, y + 4, "0");
  }

  private drawRivet(g: Gfx, v: View, i: number, need: number, has: number, whole: boolean): void {
    const c = this.rivetPos(i, v);
    const hop = this.hops.get(i);
    const y = c.y - (hop !== undefined ? Math.round(Math.sin((hop / 0.35) * Math.PI) * 2) : 0);
    const done = has === need;
    const over = has > need;
    const party = this.party ? this.party.t : -1;
    // Hot rivets glow softly, breathing; done ones have cooled to steel.
    if (!done && !over) g.ellipse(c.x, y, 9, 9, "h", 0.16 + Math.sin(this.time * 2.4 + i) * 0.05);
    if (this.picked === i && !this.party) g.sprite("sm_pick_dark", c.x, y, { center: true });
    const sprite = over ? "sm_rivet_over" : done ? "sm_rivet_cool" : "sm_rivet_hot";
    g.sprite(sprite, c.x, y, { center: true });
    if (this.picked === i && !this.party) g.sprite("sm_pick", c.x, y, { center: true });
    const ink: PaletteKey = over ? "6" : done ? "0" : "a";
    g.text(String(need), c.x - 1, y - 2, ink);
    // A glint on finished rivets once the whole plate holds together.
    if (done && (whole || party >= 0)) {
      const tw = Math.floor(this.time * 2 + i * 3) % 7;
      if (tw === 0) g.pixel(c.x - 3, y - 3, "6");
    }
  }

  private drawInfo(g: Gfx): void {
    const y = g.h - FOOT + 9;
    const s = this.sm;
    const v = this.view();
    const h = held(v.puzzle, v.spans, v.links);
    const done = v.puzzle.rivets.filter((r, i) => h[i] === r.n).length;
    let text: string;
    let color: PaletteKey = "f";
    if (this.party && this.party.t >= COOL) text = "ALL IN ONE PIECE!";
    else if (this.party) text = "";
    else if (this.note) {
      text = this.note.text;
      color = this.note.text.startsWith("CHAINS") ? "k" : "f";
    } else if (s.moves.length === 0 && s.solved < 1) text = "DRAG FROM A RIVET TO LINK IT";
    else if (s.moves.length === 0 && s.solved < 3) text = "EACH NUMBER COUNTS ITS LINKS";
    else if (done === v.puzzle.rivets.length) text = "JOIN IT ALL INTO ONE PIECE";
    else if (s.moves.length === 0 && s.solved < 5) text = "TWO LINKS AT MOST, NONE CROSS";
    else text = `ORDER ${s.solved + 1}   RIVETS ${done}/${v.puzzle.rivets.length}`;
    if (text) g.text(text, g.w / 2, y, color, { align: "center", shadow: "0" });
  }
}
