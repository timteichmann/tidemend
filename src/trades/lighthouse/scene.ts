// SPDX-FileCopyrightText: 2026 Tim Teichmann
// SPDX-License-Identifier: AGPL-3.0-only
/**
 * Lamp Room screen: the boat's call on a card on top, the bay at dusk in the
 * middle, undo / restart / hint below.
 *
 * The rules live in logic.ts and change instantly; everything here only
 * animates the result. The beam is traced from the rules and then revealed
 * from the lamp outwards at a steady speed, so after a turn the light runs on
 * from the mirror that changed and boats light up when it actually reaches
 * them. When a puzzle is solved the finished bay is kept as a snapshot until
 * it has slid away. Resource counters lag behind until the reward icons arrive.
 */
import { entries } from "../../core/economy";
import type { Game } from "../../core/game";
import { audio } from "../../engine/audio";
import { RESOURCES, type Bundle, type ResourceId } from "../../core/resources";
import type { Point } from "../../engine/display";
import { wrapText } from "../../engine/font";
import { Critters, isTap } from "../../art/critters";
import { CalmClock, Particles, chance, clamp01, easeInOut, easeInQuad, easeOutBack, easeOutQuad, lerp, pickOne, rand, sway, wobble } from "../../engine/fx";
import { bake, type Baked } from "../../engine/bake";
import { Gfx } from "../../engine/gfx";
import { Layer } from "../../engine/layer";
import type { PaletteKey } from "../../engine/palette";
import { freshSeed } from "../../engine/rng";
import type { Scene } from "../../engine/scene";
import { Button, ButtonGroup } from "../../engine/ui";
import {
  BOAT, LAMP, ROCK, finishPuzzle, hint, isMirrorLike, isSolved, isSplitter, isTurnable, newLighthouse, parseLighthouse,
  restart, trace, turn, undo, type LighthouseState, type Piece, type Puzzle, type Trace,
} from "./logic";
import { HULLS, LANTERN } from "./sprites";
import { tradeStage } from "../stage";
import * as topBar from "../topbar";

const TOP_RESOURCES: ResourceId[] = ["iron"];
/** Beam speed while it is being revealed, in cells per second. */
const BEAM_SPEED = 16;
const TURN_TIME = 0.16;
const SLIDE_OUT = 0.35;
const SLIDE_IN = 0.5;
const THANKS = 1.6;
const CARD_Y = 22;
const CARD_H = 32;

export function loadLighthouse(game: Game): LighthouseState {
  const stage = tradeStage(game, "lighthouse");
  const s = parseLighthouse(game.state.trades.lighthouse, stage) ?? newLighthouse(freshSeed(), stage);
  s.stage = stage;
  game.state.trades.lighthouse = s;
  return s;
}

/** What the bay shows: the live puzzle, or the solved one while it celebrates. */
interface View {
  puzzle: Puzzle;
  orient: number[];
  tr: Trace;
}

interface Floater {
  text: string;
  icon?: string;
  x: number;
  y: number;
  t: number;
  color: PaletteKey;
}

interface Flyer {
  sprite: string;
  from: Point;
  to: Point;
  t: number;
  dur: number;
  arc: number;
  delay: number;
  land?: () => void;
}

/** A solved bay on its way out. `t` counts from the moment of solving. */
interface Celebration {
  t: number;
  /** When the thanks start (once the light has reached every boat). */
  at: number;
  view: View;
  vessel: string;
  reward: Bundle;
  burst: boolean;
}

const pieceKey = (p: Piece) => `${p.x0},${p.y0},${p.x1},${p.y1},${p.d0}`;

/** A row of swells starting at x (a swell every 23 px, `width` px long), with its crest one pixel above y + 1. */
function paintSwells(g: Gfx, x0: number, y: number, width: number): void {
  for (let x = x0; x < x0 + width; x += 23) {
    g.rect(x, y + 1, 6, 1, "2");
    g.rect(x + 2, y, 3, 1, "2");
  }
}

export class LighthouseScene implements Scene {
  private lh: LighthouseState;
  private ui = new ButtonGroup();
  private time = 0;
  private calm = new CalmClock();
  private downCell: number | null = null;
  private tr: Trace;

  // ---- layout ----
  private cell = 20;
  private bx = 0;
  private by = 0;

  // ---- visual-only state ----
  private fx = new Particles();
  /** Dolphins and fish in the night sea, when it is tapped (art/critters.ts). */
  private critters = new Critters(() => ({ left: 0, right: this.game.display.w }));
  private downAt: Point | null = null;
  /** How far from the lamp the beam is shown, in cells. */
  private reveal = 0;
  private turning = new Map<number, { t: number; from: number }>();
  private shakes = new Map<number, number>();
  private hops = new Map<number, number>();
  /** Boats whose lantern is shown lit, with the time since it lit (for the pop). */
  private lanterns = new Map<number, number>();
  private floaters: Floater[] = [];
  private flyers: Flyer[] = [];
  private pending = new Map<ResourceId, number>();
  private bumps = new Map<ResourceId, number>();
  private party: Celebration | null = null;
  private enterT = 10;
  private cardT = 10;
  private hintCell: number | null = null;
  private shake = 0;
  private glints: { x: number; y: number; ph: number }[] = [];
  /** Gulls riding the swell outside the bay, and a jetty when tall screens leave room. */
  private gulls: { x: number; y: number; ph: number; flip: boolean }[] = [];
  private jetty: { x: number; top: number } | null = null;
  private unsubscribe: (() => void) | null = null;

  constructor(private game: Game) {
    this.lh = loadLighthouse(game);
    // A bay saved in its solved state is handed in right away.
    if (isSolved(this.lh)) {
      const r = finishPuzzle(this.lh);
      if (r) this.game.grant(r);
      this.persist();
    }
    this.tr = trace(this.lh.puzzle, this.lh.orient);
  }

  enter(): void {
    this.layout();
    this.unsubscribe = this.game.display.onResize(() => this.layout());
    this.enterT = 0;
    this.reveal = -SLIDE_IN * BEAM_SPEED;
  }

  exit(): void {
    this.unsubscribe?.();
  }

  private layout(): void {
    const { w, h } = this.game.display;
    const p = this.view().puzzle;
    const top = CARD_Y + CARD_H + 10;
    const bottom = h - 40;
    // Big cells for small bays, never so big that the bay crowds the buttons.
    this.cell = Math.max(16, Math.min(24, Math.floor((w - 20) / p.cols), Math.floor((bottom - top - 8) / p.rows)));
    this.bx = Math.floor((w - p.cols * this.cell) / 2);
    this.by = top + Math.max(4, Math.floor((bottom - top - p.rows * this.cell) / 2));
    this.ui.clear();
    topBar.addButtons(this.ui, this.game);
    const by = h - 19;
    const bw = 52;
    const gap = Math.floor((w - 3 * bw) / 4);
    this.ui.add(new Button(gap, by, bw, 14, "UNDO", () => this.doUndo(), { icon: (g, x, y) => this.arrowIcon(g, x, y) }));
    this.ui.add(new Button(gap * 2 + bw, by, bw, 14, "RESTART", () => this.doRestart()));
    this.ui.add(new Button(gap * 3 + bw * 2, by, bw, 14, "HINT", () => this.doHint(), { style: "primary" }));
    this.glints = Array.from({ length: Math.floor(h / 14) }, () => ({ x: rand(0, w), y: rand(top - 6, h - 24), ph: rand(0, 10) }));
    this.placeScenery(top, p.rows * this.cell);
  }

  /** Fill open water above and below the bay so tall screens don't feel empty. */
  private placeScenery(top: number, bh: number): void {
    const { w, h } = this.game.display;
    this.gulls = [];
    const above = this.by - 8 - top;
    const belowTop = this.by + bh + 10;
    const below = h - 40 - belowTop;
    if (above >= 24) {
      this.gulls.push({ x: rand(14, 50), y: top + Math.floor(above * 0.35), ph: rand(0, 10), flip: false });
      if (above >= 60) this.gulls.push({ x: rand(90, 120), y: top + Math.floor(above * 0.75), ph: rand(0, 10), flip: true });
    }
    this.jetty = below >= 40 ? { x: 16, top: belowTop + Math.floor(below * 0.25) } : null;
    if (below >= 24) this.gulls.push({ x: rand(w / 2 - 10, w / 2 + 20), y: belowTop + Math.floor(below * 0.5), ph: rand(0, 10), flip: chance(0.5) });
  }

  private arrowIcon(g: Gfx, x: number, y: number): void {
    g.rect(x + 1, y + 2, 1, 3, "a");
    g.rect(x + 2, y + 1, 1, 5, "a");
    g.rect(x + 3, y + 3, 3, 1, "a");
    g.rect(x + 5, y + 4, 1, 2, "a");
  }

  private persist(): void {
    this.game.state.trades.lighthouse = this.lh;
    this.game.save();
  }

  // ---- geometry ----

  private view(): View {
    const p = this.party;
    if (p && p.t < p.at + THANKS + SLIDE_OUT) return p.view;
    return { puzzle: this.lh.puzzle, orient: this.lh.orient, tr: this.tr };
  }

  /** Top-left of a cell's square. */
  private cellPos(i: number, cols = this.view().puzzle.cols): Point {
    return { x: this.bx + (i % cols) * this.cell, y: this.by + Math.floor(i / cols) * this.cell };
  }

  private center(i: number): Point {
    const c = this.cellPos(i);
    const half = Math.floor(this.cell / 2);
    return { x: c.x + half, y: c.y + half };
  }

  /** Pixel position of a beam coordinate (cell units, centres at .5). */
  private px(v: number, base: number): number {
    const whole = Math.floor(v);
    return base + whole * this.cell + (v - whole > 0.25 ? Math.floor(this.cell / 2) : 0);
  }

  private cellAt(p: Point): number | null {
    const { cols, rows } = this.view().puzzle;
    const c = Math.floor((p.x - this.bx) / this.cell);
    const r = Math.floor((p.y - this.by) / this.cell);
    if (c < 0 || r < 0 || c >= cols || r >= rows) return null;
    return r * cols + c;
  }

  private counterPos(id: ResourceId): Point {
    return topBar.counterPos(this.game.display.w, this.counters(), id);
  }

  private counters(): topBar.Counter[] {
    return TOP_RESOURCES.map((id) => ({ id, amount: this.shownAmount(id), bump: this.bumps.has(id) }));
  }

  private shownAmount(id: ResourceId): number {
    return this.game.state.resources[id] - (this.pending.get(id) ?? 0);
  }

  private busy(): boolean {
    return this.party !== null;
  }

  /** Distance along the beam at which each lit boat is first reached. */
  private boatReach(v: View): Map<number, number> {
    const out = new Map<number, number>();
    const { cols, cells } = v.puzzle;
    for (const pc of v.tr.pieces) {
      if (pc.x1 % 1 !== 0.5 || pc.y1 % 1 !== 0.5) continue;
      const c = Math.floor(pc.y1) * cols + Math.floor(pc.x1);
      if (cells[c] === BOAT && !(out.get(c)! <= pc.d1)) out.set(c, pc.d1);
    }
    return out;
  }

  // ---- input ----

  pointerDown(p: Point): void {
    this.downAt = null;
    if (this.ui.down(p)) return;
    this.downAt = p;
    this.downCell = this.busy() ? null : this.cellAt(p);
  }

  pointerMove(p: Point): void {
    this.ui.move(p);
  }

  pointerUp(p: Point): void {
    if (this.ui.up(p)) return;
    const i = this.downCell;
    this.downCell = null;
    if (i === null && isTap(this.downAt, p)) return this.tapSea(p);
    if (i === null || this.busy()) return;
    if (this.cellAt(p) === i) this.tapCell(i);
  }

  /** Open water outside the bay: not the board, the jetty or the beach. */
  private tapSea(p: Point): void {
    const { cols, rows } = this.view().puzzle;
    const top = CARD_Y + CARD_H + 6;
    const m = 6;
    if (p.y < top || p.y > this.game.display.h - 30) return;
    if (p.x >= this.bx - m && p.x < this.bx + cols * this.cell + m && p.y >= this.by - m && p.y < this.by + rows * this.cell + m) return;
    const j = this.jetty;
    if (j && p.x >= j.x - 3 && p.x < j.x + 30 && p.y >= j.top - 3) return;
    this.critters.play(p.y - 22 > top && chance(0.7) ? "dolphin" : "fish", p.x, p.y);
  }

  pointerCancel(): void {
    this.ui.cancel();
    this.downCell = null;
  }

  private tapCell(i: number): void {
    const k = this.lh.puzzle.cells[i];
    if (!isTurnable(k)) {
      // Fixed mirrors shake their head; boats and the lamp just bob.
      if (isMirrorLike(k)) {
        this.shakes.set(i, 0);
        audio.sfx("invalid");
      } else if (k === BOAT || k === LAMP || k === ROCK) this.hops.set(i, 0);
      return;
    }
    const from = this.lh.orient[i]!;
    turn(this.lh, i);
    audio.sfx("tick", 2);
    this.turned(i, from);
    if (isSolved(this.lh)) this.solved();
    this.persist();
  }

  /** After the rules changed a mirror: spin it, splash, and let the light run on from where it changed. */
  private turned(i: number, from: number): void {
    this.hintCell = null;
    this.turning.set(i, { t: 0, from });
    const c = this.center(i);
    for (let k = 0; k < 5; k++) {
      const a = rand(0, Math.PI * 2);
      this.fx.add({ x: c.x + Math.cos(a) * 7, y: c.y + Math.sin(a) * 6, vx: Math.cos(a) * 18, vy: Math.sin(a) * 14 - 10, g: 60, drag: 0.1, life: rand(0.25, 0.4), color: pickOne(["5", "6", "4"]) });
    }
    this.retrace();
  }

  private retrace(): void {
    const before = new Set(this.tr.pieces.map(pieceKey));
    this.tr = trace(this.lh.puzzle, this.lh.orient);
    // Everything up to the first new piece stays lit; the rest is revealed again.
    let first = Infinity;
    for (const pc of this.tr.pieces) if (!before.has(pieceKey(pc))) first = Math.min(first, pc.d0);
    this.reveal = Math.min(this.reveal, first);
    const reach = this.boatReach(this.view());
    for (const b of [...this.lanterns.keys()]) if (!(reach.get(b)! <= this.reveal)) this.lanterns.delete(b);
  }

  private solved(): void {
    const view = { puzzle: this.lh.puzzle, orient: [...this.lh.orient], tr: this.tr };
    const vessel = this.lh.puzzle.vessel;
    const reward = finishPuzzle(this.lh)!;
    const far = Math.max(0, ...this.boatReach(view).values());
    const at = Math.max(0, far - this.reveal) / BEAM_SPEED + 0.45;
    this.party = { t: 0, at, view, vessel, reward, burst: false };
    // Pay now; the counters wait for the icons.
    this.reward(reward, this.game.display.w - 30, CARD_Y + 14, at + 0.35);
  }

  private doUndo(): void {
    if (this.busy()) return;
    this.hintCell = null;
    const before = [...this.lh.orient];
    const c = undo(this.lh);
    if (c === null) {
      this.game.toasts.show("NOTHING TO UNDO");
      audio.sfx("invalid");
      return;
    }
    audio.sfx("undo");
    this.turned(c, before[c]!);
    this.persist();
  }

  private doRestart(): void {
    if (this.busy()) return;
    this.hintCell = null;
    if (this.lh.moves.length === 0) return;
    const before = [...this.lh.orient];
    restart(this.lh);
    audio.sfx("slide");
    this.lh.orient.forEach((o, i) => {
      if (o !== before[i]) this.turning.set(i, { t: -this.turning.size * 0.04, from: before[i]! });
    });
    this.retrace();
    this.persist();
  }

  private doHint(): void {
    if (this.busy()) return;
    const c = hint(this.lh);
    if (c === null) return;
    // A tick, not a ping: pings belong to the lanterns.
    audio.sfx("tick", 5);
    this.hintCell = c;
  }

  // ---- effects ----

  private reward(b: Bundle, x: number, y: number, delay = 0): void {
    b = this.game.grant(b);
    entries(b).forEach(([id, n], k) => {
      const icon = RESOURCES[id].icon;
      const shown = Math.min(n, 6);
      const per = n / shown;
      for (let m = 0; m < shown; m++) {
        const amount = Math.round(per * (m + 1)) - Math.round(per * m);
        this.pending.set(id, (this.pending.get(id) ?? 0) + amount);
        this.flyers.push({
          sprite: icon, from: { x: x + rand(-8, 8), y: y + rand(-4, 4) }, to: this.counterPos(id), t: 0, dur: 0.5 + m * 0.02,
          arc: rand(10, 22), delay: delay + 0.12 + k * 0.12 + m * 0.07,
          land: () => {
            this.pending.set(id, (this.pending.get(id) ?? 0) - amount);
            this.bumps.set(id, 0.2);
          },
        });
      }
      this.floaters.push({ text: `+${n}`, icon, x: x - 8, y: y + 26 + k * 9, t: -delay, color: "f" });
    });
  }

  private lanternFx(i: number): void {
    const c = this.cellPos(i);
    const x = c.x + Math.floor((this.cell - 16) / 2) + LANTERN.x + 1;
    const y = c.y + this.cell - 16 + LANTERN.y;
    this.fx.burst(x, y, 7, 30, { life: 0.4, twinkle: true, drag: 0.05 }, ["6", "f", "g"]);
  }

  private celebrate(p: Celebration): void {
    audio.sfx("win");
    const w = this.game.display.w;
    for (const b of this.boatReach(p.view).keys()) {
      const c = this.center(b);
      this.fx.burst(c.x, c.y - 4, 10, 45, { g: 40, life: 0.6, drag: 0.1 }, ["6", "g", "f", "5"]);
    }
    for (let k = 0; k < 24; k++) {
      this.fx.add({ x: rand(20, w - 20), y: 34 + rand(0, 20), vx: rand(-30, 30), vy: rand(-80, -30), g: 110, life: rand(0.8, 1.3), color: pickOne(["g", "f", "5", "k", "6"]), size: 2 });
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
    this.reveal += dt * BEAM_SPEED;
    for (const [k, v] of this.turning) (v.t + dt > TURN_TIME ? this.turning.delete(k) : (v.t += dt));
    for (const m of [this.shakes, this.hops]) for (const [k, v] of m) (v + dt > 0.35 ? m.delete(k) : m.set(k, v + dt));
    for (const [k, v] of this.bumps) (v - dt <= 0 ? this.bumps.delete(k) : this.bumps.set(k, v - dt));

    // Lanterns light as the beam reaches them.
    const v = this.view();
    for (const [b, d] of this.boatReach(v)) {
      if (d > this.reveal) continue;
      if (!this.lanterns.has(b)) {
        this.lanterns.set(b, 0);
        this.lanternFx(b);
        // Each lantern the beam reaches rings a little higher.
        audio.sfx("ping", Math.min(6, this.lanterns.size - 1));
      } else this.lanterns.set(b, this.lanterns.get(b)! + dt);
    }

    const p = this.party;
    if (p) {
      const before = p.t;
      p.t += dt;
      if (!p.burst && p.t >= p.at) {
        p.burst = true;
        this.celebrate(p);
      }
      if (before < p.at + THANKS + SLIDE_OUT && p.t >= p.at + THANKS + SLIDE_OUT) {
        // The next bay slides in, and its lamp lights once it has arrived.
        this.tr = trace(this.lh.puzzle, this.lh.orient);
        this.lanterns.clear();
        this.turning.clear();
        this.enterT = 0;
        this.cardT = 0;
        this.reveal = -SLIDE_IN * BEAM_SPEED;
        this.layout();
      }
      if (p.t >= p.at + THANKS + SLIDE_OUT + SLIDE_IN) this.party = null;
    }

    for (const f of this.floaters) f.t += dt;
    this.floaters = this.floaters.filter((f) => f.t < 1.2);
    const landed: Flyer[] = [];
    for (const f of this.flyers) {
      if (f.delay > 0) f.delay -= dt;
      else f.t += dt / f.dur;
      if (f.t >= 1) landed.push(f);
    }
    this.flyers = this.flyers.filter((f) => f.t < 1);
    for (const f of landed) f.land?.();
    this.fx.update(dt, this.time);
    this.critters.update(dt);
    // Sparks drift off the beam now and then.
    if (chance(dt * 2.5)) this.beamSpark(v);
  }

  private beamSpark(v: View): void {
    const lit = v.tr.pieces.filter((pc) => pc.d1 <= this.reveal);
    if (lit.length === 0) return;
    const pc = pickOne(lit);
    const k = Math.random();
    const x = lerp(this.px(pc.x0, this.bx), this.px(pc.x1, this.bx), k) + this.boardOff();
    const y = lerp(this.px(pc.y0, this.by), this.px(pc.y1, this.by), k);
    this.fx.add({ x, y, vx: rand(-4, 4), vy: rand(-10, -4), drag: 0.3, life: rand(0.4, 0.8), color: pickOne(["f", "g"]), twinkle: true, calm: true });
  }

  // ---- drawing ----

  /** Horizontal slide of the bay: out to the left when solved, in from the right when new. */
  private boardOff(): number {
    const p = this.party;
    if (p && p.t >= p.at + THANKS && p.t < p.at + THANKS + SLIDE_OUT) return -Math.round(easeInQuad(clamp01((p.t - p.at - THANKS) / SLIDE_OUT)) * 200);
    if (this.enterT < SLIDE_IN) return Math.round((1 - easeOutQuad(clamp01(this.enterT / SLIDE_IN))) * 200);
    return 0;
  }

  draw(g: Gfx): void {
    const sh = this.shake > 0 ? Math.round(rand(-1, 1) * this.shake * 8) : 0;
    if (sh) {
      g.ctx.save();
      g.ctx.translate(sh, 0);
    }
    this.drawBackdrop(g);
    this.critters.draw(g);
    const off = this.boardOff();
    if (off) {
      g.ctx.save();
      g.ctx.translate(off, 0);
    }
    this.drawBay(g);
    if (off) g.ctx.restore();
    this.fx.draw(g);
    for (const f of this.flyers) this.drawFlyer(g, f);
    if (sh) g.ctx.restore();
    this.drawCard(g);
    this.drawTopBar(g);
    this.drawInfo(g);
    for (const f of this.floaters) {
      if (f.t < 0) continue;
      const k = easeOutQuad(clamp01(f.t / 1.2));
      const y = Math.round(f.y - k * 14);
      if (f.t > 0.9 && Math.floor(f.t * 20) % 2 === 0) continue;
      if (f.icon) g.sprite(f.icon, f.x - 9, y - 1);
      g.text(f.text, f.x, y, f.color, { shadow: "0" });
    }
    this.ui.draw(g);
  }

  private drawFlyer(g: Gfx, f: Flyer): void {
    if (f.delay > 0) return;
    const t = clamp01(f.t);
    const x = lerp(f.from.x, f.to.x, easeInOut(t));
    const y = lerp(f.from.y, f.to.y, t) - Math.sin(t * Math.PI) * f.arc;
    g.sprite(f.sprite, x, y, { center: true });
  }

  /** Open water at dusk around the bay, with starlight glinting on the swell. */
  /** Sand and pebbles, painted once; a strip of one row of swells, copied per row (see engine/layer.ts). */
  private sandLayer = new Layer();
  private swellStrip: Baked | null = null;

  private drawBackdrop(g: Gfx): void {
    g.clear("1");
    for (let y = CARD_Y + CARD_H + 4; y < g.h - 22; y += 9) {
      // Long low swells, drifting with the wind. Every row is the same pattern (a swell every 23 px), shifted.
      const row = Math.floor(y / 9);
      const start = ((row * 37) % 23) - 23 + Math.round((this.time * 1.8 + row * 5) % 23);
      if (Layer.enabled) g.ctx.drawImage(this.swells(g.w), start, y - 1);
      else paintSwells(g, start, y - 1, g.w + 46);
    }
    for (const s of this.glints) {
      const on = Math.sin(this.time * 1 + s.ph * 3);
      if (on > 0.6) g.pixel(Math.round(s.x + sway(this.time, s.x, 1)), Math.round(s.y), on > 0.9 ? "5" : "3");
    }
    // A path of moonlight across the open water, broken up by the swell.
    const mx = g.w - 34;
    for (let y = CARD_Y + CARD_H + 8, k = 0; y < g.h - 30; y += 4, k++) {
      const len = 2 + ((k * 5) % 4) + Math.round(Math.sin(this.time * 0.8 + k) * 1.5);
      if (len <= 1) continue;
      const x = Math.round(mx + Math.sin(k * 1.9 + this.time * 0.5) * 4 - len / 2);
      g.rect(x, y, len, 1, k % 3 === 0 ? "4" : "3");
      if (Math.sin(this.time * 1.3 + k * 2.7) > 0.9) g.pixel(x + Math.floor(len / 2), y, "5");
    }
    this.drawBeach(g);
    if (this.jetty) this.drawJetty(g, this.jetty.x, this.jetty.top);
    for (const gl of this.gulls) {
      const bob = sway(this.time * 0.7, gl.x, 1);
      g.ellipse(gl.x + 4, gl.y + 6, 5, 1, "3", 0.8);
      g.sprite("lh_gull", gl.x, gl.y + bob, { flipX: gl.flip });
    }
  }

  /** A plank jetty running out from the beach, with a dinghy tied up alongside. */
  private drawJetty(g: Gfx, x: number, top: number): void {
    const bottom = g.h - 24;
    g.rectA(x + 2, top + 2, 12, bottom - top, "0", 0.3);
    g.rect(x - 1, top - 1, 14, bottom - top + 1, "0");
    for (let y = top; y < bottom; y += 4) {
      g.rect(x, y, 12, 3, "d");
      g.rect(x, y, 12, 1, "e");
      g.rect(x + 11, y, 1, 3, "c");
      g.rect(x, y + 3, 12, 1, "b");
    }
    for (const py of [top, Math.floor((top + bottom) / 2)]) {
      for (const px of [x - 2, x + 11]) {
        g.rect(px, py, 3, 3, "0");
        g.pixel(px + 1, py + 1, "c");
      }
    }
    const by = top + 6 + sway(this.time * 0.7, x, 1);
    g.rect(x + 12, by + 4, 6, 1, "s");
    g.sprite(`lh_boat_${this.hullFor(3)}`, x + 16, by);
  }

  /** The cove's beach under the buttons: wet sand, pebbles and foam that laps in and out. */
  /** One row of swells as an image, from x = 0 (see drawBackdrop). */
  private swells(w: number): Baked {
    if (!this.swellStrip || this.swellStrip.width !== w + 46) {
      const sw = w + 46;
      this.swellStrip = bake(sw, 2, (ctx) => paintSwells(new Gfx(ctx, sw, 2), 0, 0, sw));
    }
    return this.swellStrip;
  }

  private beachEdge(x: number, h: number): number {
    return h - 26 + Math.round(Math.sin(x * 0.11 + 1) * 1.5 + Math.sin(x * 0.27) * 0.8);
  }

  private drawBeach(g: Gfx): void {
    this.sandLayer.draw(g, "", (lg) => this.paintSand(lg));
    // Foam rides up the sand and slides back.
    const lap = Math.round(Math.sin(this.time * 0.6) * 1.5);
    for (let x = 0; x < g.w; x++) {
      const foam = this.beachEdge(x, g.h) + lap;
      if ((x + Math.floor(this.time * 2)) % 9 < 6) {
        g.pixel(x, foam, "6");
        g.pixel(x, foam + 1, "5");
      } else g.rect(x, foam, 1, 2, "5");
    }
  }

  /** The sand below the waterline, and pebbles (the foam is drawn over it live). */
  private paintSand(g: Gfx): void {
    for (let x = 0; x < g.w; x++) {
      const edge = this.beachEdge(x, g.h);
      g.rect(x, edge + 2, 1, g.h - edge, "e");
      g.rect(x, edge + 2, 1, 2, "d");
    }
    for (let k = 0; k < 9; k++) {
      const x = (k * 47 + 13) % g.w;
      const y = g.h - 4 - ((k * 3) % 5);
      g.rect(x, y, 2, 1, k % 2 ? "c" : "d");
      g.pixel(x, y - 1, k % 2 ? "d" : "f");
    }
  }

  private drawTopBar(g: Gfx): void {
    topBar.draw(g, "LAMP ROOM", "g", this.counters());
  }

  private drawCard(g: Gfx): void {
    const p = this.party;
    const x = 4;
    const w = g.w - 8;
    const h = CARD_H;
    let y = CARD_Y;
    let puzzle = this.lh.puzzle;
    let thanks = false;
    if (p && p.t < p.at + THANKS + SLIDE_OUT) {
      puzzle = p.view.puzzle;
      if (p.t >= p.at) {
        thanks = true;
        const k = p.t - p.at;
        // A small happy hop, then up and away.
        y -= k < 0.3 ? Math.round(Math.sin((k / 0.3) * Math.PI) * 3) : 0;
        if (k > THANKS) y -= Math.round(easeInQuad(clamp01((k - THANKS) / SLIDE_OUT)) * 70);
      }
    } else if (this.cardT < 0.5) {
      y -= Math.round((1 - easeOutBack(clamp01(this.cardT / 0.5))) * 60);
    }
    g.rectA(x + 2, y + h + 1, w - 4, 2, "0", 0.35);
    g.panel(x, y, w, h, thanks ? "p" : "f", thanks ? "n" : "a");
    const boat = `lh_boat_${this.hullFor(puzzle.vessel.length)}`;
    if (thanks) {
      g.text(`${p!.vessel}:`, x + 8, y + 8, "n");
      g.text("HOME SAFE, THANK YOU!", x + 8, y + 17, "n");
      g.sprite("ui_heart", x + w - 14, y + 15 + Math.round(Math.sin(this.time * 4)), { center: true });
      return;
    }
    // The boat's call on the left, the payment on the right.
    const bob = Math.round(Math.sin(this.time * 1.3) * 0.6);
    g.sprite(boat, x + 3, y + 9 + bob);
    const tx = x + 22;
    g.text(puzzle.vessel, tx, y + 5, "a");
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

  /** Boats get a hull paint from where they sit, so neighbours differ; purely for looks. */
  private hullFor(i: number): number {
    return ((i * 7) >> 1) % HULLS.length;
  }

  private drawBay(g: Gfx): void {
    const v = this.view();
    const { rows, cols, cells } = v.puzzle;
    const cs = this.cell;
    const x0 = this.bx;
    const y0 = this.by;
    const bw = cols * cs;
    const bh = rows * cs;
    // Quay stones around the bay, then the sheltered water inside.
    g.rectA(x0 - 3, y0 + bh + 4, bw + 6, 3, "0", 0.35);
    g.rect(x0 - 5, y0 - 5, bw + 10, bh + 10, "0");
    g.rect(x0 - 4, y0 - 4, bw + 8, bh + 8, "8");
    g.rect(x0 - 4, y0 - 4, bw + 8, 1, "7");
    g.rect(x0 - 4, y0 - 4, 1, bh + 8, "7");
    g.rect(x0 - 4, y0 + bh + 3, bw + 8, 1, "9");
    g.rect(x0 + bw + 3, y0 - 4, 1, bh + 8, "9");
    for (let k = 0; k < bw + 8; k += 9) {
      g.rect(x0 - 4 + k, y0 - 4, 1, 4, "9");
      g.rect(x0 - 4 + k + 4, y0 + bh, 1, 4, "9");
    }
    for (let k = 0; k < bh + 8; k += 9) {
      g.rect(x0 - 4, y0 - 4 + k + 4, 4, 1, "9");
      g.rect(x0 + bw, y0 - 4 + k, 4, 1, "9");
    }
    g.rect(x0 - 1, y0 - 1, bw + 2, bh + 2, "0");
    g.rect(x0, y0, bw, bh, "2");
    // Soft checker so cells read as places to put things, and lazy ripples.
    for (let i = 0; i < rows * cols; i++) {
      const c = this.cellPos(i, cols);
      const r = Math.floor(i / cols);
      if ((r + (i % cols)) % 2 === 0) g.rectA(c.x, c.y, cs, cs, "3", 0.18);
      const ph = (i * 53) % 17;
      const rx = c.x + 3 + ((ph + Math.floor(this.time * 1.2 + ph)) % (cs - 9));
      const ry = c.y + 4 + (ph % (cs - 8));
      if (cells[i] === "." && Math.sin(this.time * 0.8 + ph) > -0.3) {
        g.rect(rx, ry, 4, 1, "3");
        g.rect(rx + 1, ry - 1, 2, 1, "3");
      }
    }
    // Bases under the beam, the beam, then everything that stands up.
    for (let i = 0; i < cells.length; i++) if (isMirrorLike(cells[i])) this.drawBase(g, v, i);
    this.drawBeam(g, v);
    for (let i = 0; i < cells.length; i++) if (isMirrorLike(cells[i])) this.drawMirror(g, v, i);
    for (let i = 0; i < cells.length; i++) {
      const k = cells[i];
      if (k === ROCK) this.drawRock(g, i);
      else if (k === BOAT) this.drawBoat(g, i);
      else if (k === LAMP) this.drawLamp(g, v, i);
    }
    if (this.hintCell !== null && !this.party) this.drawHint(g, this.hintCell);
  }

  private bob(i: number, cols: number): number {
    // Floating things rise and fall with the swell; neighbours move together.
    const x = (i % cols) * 10 + Math.floor(i / cols) * 4;
    return sway(this.time * 0.7, x, 1);
  }

  private drawBase(g: Gfx, v: View, i: number): void {
    const k = v.puzzle.cells[i]!;
    const c = this.center(i);
    if (isTurnable(k)) {
      const y = c.y + Math.max(0, this.bob(i, v.puzzle.cols));
      const tt = this.turning.get(i);
      const [sx, sy] = tt && tt.t >= 0 ? wobble(clamp01(tt.t / TURN_TIME) * 0.6 + 0.1, 0.2) : [1, 1];
      g.ellipse(c.x, c.y + 8, 7, 1.5, "0", 0.25);
      g.sprite("lh_raft", c.x, y, { center: true, sx, sy });
    } else {
      g.sprite("lh_plinth", c.x, c.y, { center: true });
    }
  }

  private drawMirror(g: Gfx, v: View, i: number): void {
    const k = v.puzzle.cells[i]!;
    const c = this.center(i);
    let x = c.x;
    let y = c.y;
    if (isTurnable(k)) y += Math.max(0, this.bob(i, v.puzzle.cols));
    const sh = this.shakes.get(i);
    if (sh !== undefined) x += Math.round(Math.sin(sh * 45) * 1.5 * (1 - sh / 0.35));
    const mat = isSplitter(k) ? "lh_glass" : "lh_mirror";
    const o = v.orient[i]!;
    const tt = this.turning.get(i);
    // Turning always spins clockwise: "/" passes through "-" to "\", "\" through "|" to "/".
    if (tt && tt.t >= 0 && tt.t < TURN_TIME * 0.55 && tt.from !== o) {
      g.sprite(`${mat}_${tt.from === 0 ? "h" : "v"}`, x, y, { center: true });
    } else {
      g.sprite(`${mat}_d`, x, y, { center: true, flipX: o === 1 });
    }
    // A glint where the beam strikes.
    if (v.tr.lit[i] && this.reachedCell(v, i)) {
      const tw = Math.floor(this.time * 3.5 + i) % 4;
      g.pixel(x, y, "6");
      if (tw !== 0) {
        g.pixel(x - 1, y, "f");
        g.pixel(x + 1, y, "f");
        g.pixel(x, y - 1, "f");
        g.pixel(x, y + 1, "f");
      }
    }
  }

  /** Whether the shown beam has reached the centre of a cell. */
  private reachedCell(v: View, i: number): boolean {
    const { cols } = v.puzzle;
    const cx = (i % cols) + 0.5;
    const cy = Math.floor(i / cols) + 0.5;
    return v.tr.pieces.some((pc) => pc.x1 === cx && pc.y1 === cy && pc.d1 <= this.reveal);
  }

  private drawBeam(g: Gfx, v: View): void {
    const party = this.party && this.party.t >= this.party.at ? this.party.t - this.party.at : -1;
    const pulse = party >= 0 ? 0.12 * Math.max(0, Math.sin(party * 6)) * Math.max(0, 1 - party / THANKS) : 0;
    const layers: [number, PaletteKey, number][] = [
      [7, "g", 0.12 + pulse],
      [5, "g", 0.18 + pulse],
      [3, "h", 0.35 + pulse],
    ];
    const segs: { x0: number; y0: number; x1: number; y1: number; d0: number; len: number }[] = [];
    for (const pc of v.tr.pieces) {
      if (pc.d0 >= this.reveal) continue;
      const k = clamp01((this.reveal - pc.d0) / (pc.d1 - pc.d0));
      const ax = this.px(pc.x0, this.bx);
      const ay = this.px(pc.y0, this.by);
      const bx = Math.round(lerp(ax, this.px(pc.x1, this.bx), k));
      const by = Math.round(lerp(ay, this.px(pc.y1, this.by), k));
      segs.push({ x0: ax, y0: ay, x1: bx, y1: by, d0: pc.d0, len: Math.abs(bx - ax) + Math.abs(by - ay) });
    }
    const box = (s: (typeof segs)[number], wd: number) => {
      const h = Math.floor(wd / 2);
      const lx = Math.min(s.x0, s.x1);
      const ly = Math.min(s.y0, s.y1);
      return { x: lx - h, y: ly - h, w: Math.abs(s.x1 - s.x0) + wd, h: Math.abs(s.y1 - s.y0) + wd };
    };
    for (const [wd, c, a] of layers) {
      for (const s of segs) {
        const b = box(s, wd);
        g.rectA(b.x, b.y, b.w, b.h, c, a);
      }
    }
    for (const s of segs) {
      const b = box(s, 1);
      g.rect(b.x, b.y, b.w, b.h, "f");
    }
    // Light travelling outwards along the core.
    const step = 9;
    for (const s of segs) {
      const dx = Math.sign(s.x1 - s.x0);
      const dy = Math.sign(s.y1 - s.y0);
      const start = s.d0 * this.cell;
      for (let t = 0; t <= s.len; t++) {
        if (((start + t - this.time * 20) % step + step) % step < 2) g.pixel(s.x0 + dx * t, s.y0 + dy * t, "6");
      }
    }
  }

  private drawRock(g: Gfx, i: number): void {
    const c = this.center(i);
    const bottom = c.y + 5;
    // Foam breaks around the foot of the rock.
    const f = Math.floor(this.time * 1.2 + i) % 2;
    g.ellipse(c.x, bottom, 9 + f, 2.5, "4", 0.6);
    g.ellipse(c.x, bottom, 7, 1.5, "5", 0.5);
    g.sprite("lh_rock", c.x - 8, bottom - 9);
  }

  private drawBoat(g: Gfx, i: number): void {
    const v = this.view();
    const c = this.cellPos(i, v.puzzle.cols);
    const hop = this.hops.get(i);
    const bob = this.bob(i, v.puzzle.cols) + (hop !== undefined ? -Math.round(Math.sin((hop / 0.35) * Math.PI) * 2) : 0);
    const x = c.x + Math.floor((this.cell - 16) / 2);
    const bottom = c.y + this.cell - 2;
    const y = bottom - 15 + bob;
    const lit = this.lanterns.get(i);
    if (lit !== undefined) {
      // Lamplight pooled on the water around a lit boat.
      g.ellipse(x + 8, bottom, 10, 3, "g", 0.18);
    }
    g.ellipse(x + 8, bottom + 1, 8, 1.5, "0", 0.3);
    const [sx, sy] = lit !== undefined && lit < 0.4 ? wobble(lit / 0.4, 0.25) : [1, 1];
    g.sprite(`lh_boat_${this.hullFor(i)}`, x + 8, y + 8, { center: true, sx, sy });
    // Wavelets at the waterline.
    const f = Math.floor(this.time * 3 + i) % 3;
    g.rect(x + 1 + f, bottom, 3, 1, "5");
    g.rect(x + 11 - f, bottom, 3, 1, "4");
    const lx = x + LANTERN.x;
    const ly = Math.round(y + 16 - 16 * sy) + LANTERN.y;
    if (lit !== undefined) {
      const fl = Math.floor(this.time * 8 + i) % 3;
      g.ellipse(lx + 1, ly + 1, 6 + (fl === 0 ? 1 : 0), 5, "g", 0.22);
      g.rect(lx, ly, 3, 2, "g");
      g.rect(lx, ly, 2, 1, "f");
      g.pixel(lx + 1, ly + 1, fl === 1 ? "6" : "f");
    }
  }

  private drawLamp(g: Gfx, v: View, i: number): void {
    const c = this.cellPos(i, v.puzzle.cols);
    const x = c.x + Math.floor((this.cell - 12) / 2);
    const bottom = c.y + this.cell - 1;
    const y = bottom - 20;
    const hop = this.hops.get(i);
    const dy = hop !== undefined ? -Math.round(Math.sin((hop / 0.35) * Math.PI) * 2) : 0;
    g.ellipse(x + 6, bottom, 8, 2, "4", 0.5);
    // The lantern glows warm, breathing slowly.
    const breathe = 0.2 + Math.sin(this.time * 2.4) * 0.06;
    g.ellipse(x + 6, y + 6 + dy, 10, 8, "g", breathe);
    g.sprite("lh_lamp", x, y + dy);
    const fl = Math.floor(this.time * 7) % 3;
    if (fl === 0) g.pixel(x + 5, y + 6 + dy, "6");
  }

  private drawHint(g: Gfx, i: number): void {
    const c = this.cellPos(i);
    const cs = this.cell;
    const on = Math.floor(this.time * 4) % 2 === 0;
    const col: PaletteKey = on ? "g" : "f";
    // Pulsing corner brackets around the mirror to turn, and a bobbing arrow above.
    for (const [cx, cy, sx, sy] of [[c.x, c.y, 1, 1], [c.x + cs - 1, c.y, -1, 1], [c.x, c.y + cs - 1, 1, -1], [c.x + cs - 1, c.y + cs - 1, -1, -1]] as const) {
      g.rect(Math.min(cx, cx + sx * 3), cy, 4, 1, col);
      g.rect(cx, Math.min(cy, cy + sy * 3), 1, 4, col);
    }
    const bob = Math.round(Math.sin(this.time * 5) * 1.5);
    this.drawArrow(g, c.x + Math.floor(cs / 2), c.y - 7 + bob, "g");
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

  private drawInfo(g: Gfx): void {
    const y = g.h - 32;
    const p = this.lh.puzzle;
    const boats = [...p.cells].filter((k) => k === BOAT).length;
    const lit = [...this.lanterns.keys()].length;
    let text: string;
    if (this.party && this.party.t >= this.party.at) text = "EVERY BOAT SEES THE LIGHT!";
    else if (this.party) text = "";
    else if (this.lh.moves.length === 0 && this.lh.solved < 2) text = "TAP A MIRROR TO TURN IT";
    else if (this.lh.moves.length === 0 && /[sS]/.test(p.cells) && this.lh.solved < 8) text = "GLASS SPLITS THE BEAM IN TWO";
    else if (this.lh.moves.length === 0 && boats > 1 && this.lh.solved < 4) text = `LIGHT ALL ${boats} BOATS AT ONCE`;
    else text = `NIGHT ${this.lh.solved + 1}   LIT ${lit}/${boats}`;
    g.text(text, g.w / 2, y, "f", { align: "center", shadow: "0" });
  }
}
