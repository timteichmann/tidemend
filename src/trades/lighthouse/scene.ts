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
import { t } from "../../engine/i18n";
import { msg } from "../../engine/i18n";
import type { Game } from "../../core/game";
import { audio } from "../../engine/audio";
import { type Bundle, type ResourceId } from "../../core/resources";
import type { Point } from "../../engine/display";
import { capitalize } from "../../engine/font";
import { Critters, isTap } from "../../art/critters";
import { CalmClock, Particles, chance, clamp01, easeInQuad, easeOutQuad, lerp, pickOne, rand, sway, wobble, shakeOffset } from "../../engine/fx";
import { bake, type Baked } from "../../engine/bake";
import { Gfx } from "../../engine/gfx";
import { Layer, Stamps } from "../../engine/layer";
import { hash2 } from "../../engine/rng";
import { water } from "../../engine/shade";
import type { PaletteKey } from "../../engine/palette";
import { drawHintArrow } from "../../engine/ui";
import {
  BOAT, BUOY, LAMP, ROCK, finishPuzzle, takeBuoy, hint, isMirrorLike, isSolved, isSplitter, isTurnable, newLighthouse, parseLighthouse,
  restart, trace, turn, undo, type LighthouseState, type Piece, type Puzzle, type Trace,
} from "./logic";
import { HULLS, LANTERN } from "./sprites";
import { loadTrade } from "../stage";
import { TradeScene } from "../tradeScene";
import { FindLabel } from "../rewards";
import { recordFind } from "../finds";
import { cardAway, cardDrop, cardHeart, cardHop, cardPanel, cardPay, cardThanks, cardAsk, signY } from "../card";
import { drawInfo, drawSide, payFrom } from "../frame";
import { ceilingShade, falloff } from "../backdrop";
import { registerTownArt } from "../../town/layout";
import { buildingSprite } from "../../town/buildingArt";
import { stageOf } from "../../core/stages";
import { getSprite, hasSprite } from "../../engine/sprites";

const TOP_RESOURCES: ResourceId[] = ["iron"];
/** Beam speed while it is being revealed, in cells per second. */
const BEAM_SPEED = 16;
const TURN_TIME = 0.16;
const SLIDE_OUT = 0.35;
const SLIDE_IN = 0.5;
const THANKS = 1.6;
const CARD_Y = 22;
const CARD_H = 32;
/** Where the beach meets the water, up from the bottom: the status line and the buttons sit on the sand. */
const SHORE = 37;
/** On its side the beach is only a strip along the foot. */
const SIDE_SHORE = 12;
/** A bay cell's size: big for small bays, never so big the bay crowds the rest. */
const MIN_CELL = 16;
const MAX_CELL = 24;
/** Room for the bay's stone rim, and a little water, around its cells (on its side). */
const BAY_RIM = 8;

/** What the bay shows: the live puzzle, or the solved one while it celebrates. */
interface View {
  puzzle: Puzzle;
  orient: number[];
  tr: Trace;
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

export class LighthouseScene extends TradeScene<LighthouseState> {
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
  private critters = new Critters(() => ({ left: this.board.play.x, right: this.board.w }));
  private downAt: Point | null = null;
  /** How far from the lamp the beam is shown, in cells. */
  private reveal = 0;
  private turning = new Map<number, { t: number; from: number }>();
  private shakes = new Map<number, number>();
  private hops = new Map<number, number>();
  /** Boats whose lantern is shown lit, with the time since it lit (for the pop). */
  private lanterns = new Map<number, number>();
  private party: Celebration | null = null;
  private findLabel = new FindLabel();
  private enterT = 10;
  private cardT = 10;
  private hintCell: number | null = null;
  private shake = 0;
  private glints: { x: number; y: number; ph: number }[] = [];
  /** Gulls riding the swell outside the bay, and a jetty when tall screens leave room. */
  private gulls: { x: number; y: number; ph: number; flip: boolean }[] = [];
  private jetty: { x: number; top: number } | null = null;
  private islet: { x: number; base: number } | null = null;
  private buoy: { x: number; y: number } | null = null;
  private rocks: { x: number; y: number; n: number }[] = [];
  /** The water lit by the moon: painted once, the swell drawn over it. */
  private seaLayer = new Layer();

  constructor(game: Game) {
    super(game, "lighthouse", loadTrade(game, "lighthouse", parseLighthouse, newLighthouse), TOP_RESOURCES);
    // A bay saved in its solved state is handed in right away.
    if (isSolved(this.s)) {
      // Solved but not handed in (saved just then): pay it, and a lit buoy, without the show.
      const { reward, buoy } = this.collect();
      if (buoy) this.game.grant(buoy, false);
      this.handIn(reward);
    }
    this.tr = trace(this.s.puzzle, this.s.orient);
  }

  enter(): void {
    super.enter();
    this.enterT = 0;
    this.reveal = -SLIDE_IN * BEAM_SPEED;
  }

  protected frameSpec(): [number, number, number] {
    return [CARD_Y, CARD_H, SHORE - 8]; // down to the hint line, under the foam
  }

  /**
   * Zoomed where the bay fits with its cells at their smallest, so they come
   * out bigger than they ever grow unzoomed.
   */
  protected boardSize(): { w: number; h: number } {
    const p = this.view().puzzle;
    return { w: p.cols * MIN_CELL + 20, h: p.rows * MIN_CELL + 2 * BAY_RIM + SIDE_SHORE };
  }

  protected layout(): void {
    const F = this.board;
    const { w, h } = F;
    const p = this.view().puzzle;
    let top: number;
    if (F.landscape) {
      // Beside the side column, between the top bar and the strip of beach.
      top = F.top + BAY_RIM;
      const bottom = h - SIDE_SHORE - BAY_RIM;
      this.cell = Math.max(MIN_CELL, Math.min(MAX_CELL, Math.floor((F.play.w - 20) / p.cols), Math.floor((bottom - top) / p.rows)));
      this.bx = F.play.x + Math.floor((F.play.w - p.cols * this.cell) / 2);
      this.by = top + Math.max(0, Math.floor((bottom - top - p.rows * this.cell) / 2));
    } else {
      top = CARD_Y + CARD_H + 10;
      const bottom = h - 40;
      // Big cells for small bays, never so big that the bay crowds the buttons.
      this.cell = Math.max(MIN_CELL, Math.min(MAX_CELL, Math.floor((w - 20) / p.cols), Math.floor((bottom - top - 8) / p.rows)));
      this.bx = Math.floor((w - p.cols * this.cell) / 2);
      this.by = top + Math.max(4, Math.floor((bottom - top - p.rows * this.cell) / 2));
    }
    this.resetButtons();
    this.addPlayButtons(() => this.doUndo(), () => this.doRestart(), () => this.doHint());
    this.glints = Array.from({ length: Math.floor(h / 14) }, () => ({ x: rand(F.play.x, w), y: rand(this.seaTop(), h - this.shore() + 13), ph: rand(0, 10) }));
    if (F.landscape) this.placeSceneryBeside(p.rows * this.cell);
    else this.placeScenery(top, p.rows * this.cell);
  }

  /** Where the beach meets the water, up from the bottom. */
  private shore(): number {
    return this.frame.landscape ? SIDE_SHORE : SHORE;
  }

  /** Top of the open water: under the card upright, under the top bar on its side. */
  private seaTop(): number {
    return this.frame.landscape ? this.board.top : CARD_Y + CARD_H + 4;
  }

  /**
   * On its side: the town's lighthouse on its islet in the water left of the
   * bay, the buoy and a gull right of it, where there is room.
   */
  private placeSceneryBeside(bh: number): void {
    const F = this.board;
    const left = this.bx - F.play.x;
    const right = F.w - (this.bx + this.view().puzzle.cols * this.cell);
    this.gulls = [];
    this.rocks = [];
    this.jetty = null;
    this.islet = null;
    if (left >= 76) {
      registerTownArt();
      const name = buildingSprite("lighthouse", Math.max(1, stageOf(this.game.state, "lighthouse")));
      const tall = hasSprite(name) ? getSprite(name).h : 0;
      const base = Math.min(F.h - SIDE_SHORE - 8, this.by + bh - 4);
      if (tall && base - 6 - tall >= F.top + 4) this.islet = { x: F.play.x + Math.floor(left / 2), base };
    }
    if (!this.islet && left >= 40) this.rocks.push({ x: F.play.x + Math.floor(left / 2) - 8, y: this.by + Math.floor(bh * 0.7), n: 2 });
    this.buoy = right >= 30 ? { x: F.w - Math.floor(right / 2) - 4, y: this.by + Math.floor(bh * 0.6) } : null;
    if (right >= 24) this.gulls.push({ x: F.w - Math.floor(right / 2) - 5, y: this.by + Math.floor(bh * 0.25), ph: rand(0, 10), flip: true });
  }

  /** Fill open water above and below the bay so tall screens don't feel empty. */
  private placeScenery(top: number, bh: number): void {
    const { w, h } = this.board;
    this.gulls = [];
    const above = this.by - 8 - top;
    const belowTop = this.by + bh + 10;
    const below = h - 40 - belowTop;
    // The lighthouse itself on its islet, where tall screens leave room above the bay.
    this.islet = above >= 84 ? { x: 30, base: this.by - 14 } : null;
    if (this.islet) registerTownArt();
    this.buoy = above >= 40 ? { x: w - 34, y: top + Math.floor(above * 0.5) } : below >= 60 ? { x: w - 30, y: belowTop + Math.floor(below * 0.2) } : null;
    this.rocks = [];
    if (below >= 40) this.rocks.push({ x: w - 46, y: belowTop + Math.floor(below * 0.62), n: 3 });
    if (this.islet) this.rocks.push({ x: this.islet.x + 30, y: this.islet.base + 2, n: 2 });
    if (above >= 24 && !this.islet) {
      this.gulls.push({ x: rand(14, 50), y: top + Math.floor(above * 0.35), ph: rand(0, 10), flip: false });
      if (above >= 60) this.gulls.push({ x: rand(90, 120), y: top + Math.floor(above * 0.75), ph: rand(0, 10), flip: true });
    }
    this.jetty = below >= 40 ? { x: 16, top: belowTop + Math.floor(below * 0.25) } : null;
    if (below >= 24) this.gulls.push({ x: rand(w / 2 - 10, w / 2 + 20), y: belowTop + Math.floor(below * 0.5), ph: rand(0, 10), flip: chance(0.5) });
  }

  // ---- geometry ----

  private view(): View {
    const p = this.party;
    if (p && p.t < p.at + THANKS + SLIDE_OUT) return p.view;
    return { puzzle: this.s.puzzle, orient: this.s.orient, tr: this.tr };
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

  /** Bay cell `i` on the screen, for the lesson (see lesson.ts). */
  lessonCell(i: number): { x: number; y: number; w: number; h: number } {
    const c = this.cellPos(i);
    return this.screenRect({ x: c.x, y: c.y, w: this.cell, h: this.cell });
  }

  private cellAt(p: Point): number | null {
    const { cols, rows } = this.view().puzzle;
    const c = Math.floor((p.x - this.bx) / this.cell);
    const r = Math.floor((p.y - this.by) / this.cell);
    if (c < 0 || r < 0 || c >= cols || r >= rows) return null;
    return r * cols + c;
  }

  private busy(): boolean {
    return this.party !== null;
  }

  /** Distance along the beam at which each lit boat (and the buoy) is first reached. */
  private boatReach(v: View): Map<number, number> {
    const out = new Map<number, number>();
    const { cols, cells } = v.puzzle;
    for (const pc of v.tr.pieces) {
      if (pc.x1 % 1 !== 0.5 || pc.y1 % 1 !== 0.5) continue;
      const c = Math.floor(pc.y1) * cols + Math.floor(pc.x1);
      if ((cells[c] === BOAT || cells[c] === BUOY) && !(out.get(c)! <= pc.d1)) out.set(c, pc.d1);
    }
    return out;
  }

  // ---- input ----

  pointerDown(p: Point): void {
    this.downAt = null;
    if (this.ui.down(p)) return;
    this.downAt = p;
    this.downCell = this.busy() ? null : this.cellAt(this.toBoard(p));
  }

  pointerMove(p: Point): void {
    this.ui.move(p);
  }

  pointerUp(p: Point): void {
    if (this.ui.up(p)) return;
    const i = this.downCell;
    this.downCell = null;
    if (i === null && isTap(this.downAt, p)) return this.tapSea(this.toBoard(p));
    if (i === null || this.busy()) return;
    if (this.cellAt(this.toBoard(p)) === i) this.tapCell(i);
  }

  /** Open water outside the bay: not the board, the jetty or the beach. */
  private tapSea(p: Point): void {
    const { cols, rows } = this.view().puzzle;
    const top = this.seaTop() + 2;
    const m = 6;
    if (p.x < this.board.play.x || p.y < top || p.y > this.board.h - this.shore()) return;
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
    const k = this.s.puzzle.cells[i];
    if (!isTurnable(k)) {
      // Fixed mirrors shake their head; boats and the lamp just bob.
      if (isMirrorLike(k)) {
        this.shakes.set(i, 0);
        audio.sfx("invalid");
      } else if (k === BOAT || k === LAMP || k === ROCK) this.hops.set(i, 0);
      return;
    }
    const from = this.s.orient[i]!;
    turn(this.s, i);
    audio.sfx("tick", 2);
    this.turned(i, from);
    if (isSolved(this.s)) this.solved();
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
    this.tr = trace(this.s.puzzle, this.s.orient);
    // Everything up to the first new piece stays lit; the rest is revealed again.
    let first = Infinity;
    for (const pc of this.tr.pieces) if (!before.has(pieceKey(pc))) first = Math.min(first, pc.d0);
    this.reveal = Math.min(this.reveal, first);
    const reach = this.boatReach(this.view());
    for (const b of [...this.lanterns.keys()]) if (!(reach.get(b)! <= this.reveal)) this.lanterns.delete(b);
  }

  private solved(): void {
    const view = { puzzle: this.s.puzzle, orient: [...this.s.orient], tr: this.tr };
    const vessel = this.s.puzzle.vessel;
    const buoyAt = this.s.puzzle.cells.indexOf(BUOY);
    const { reward, buoy } = this.collect();
    const far = Math.max(0, ...this.boatReach(view).values());
    const at = Math.max(0, far - this.reveal) / BEAM_SPEED + 0.45;
    this.party = { t: 0, at, view, vessel, reward, burst: false };
    // Pay now; the counters wait for the icons.
    const from = payFrom(this.frame, CARD_Y + 14);
    this.rewards.pay(reward, from.x, from.y, at + 0.35);
    if (buoy) {
      const c = this.cellPos(buoyAt, view.puzzle.cols);
      const at1 = this.toScreen({ x: c.x + this.cell / 2, y: c.y + this.cell / 2 });
      const at2 = this.toScreen({ x: c.x + this.cell / 2, y: c.y - 6 });
      this.rewards.pay(buoy, at1.x, at1.y, at + 0.6, false);
      this.findLabel.say(t("The bell buoy rings!"), at2.x, at2.y, at + 0.2);
    }
  }

  /**
   * Hand in the solved night and set out the next: its pay, and the buoy's
   * (counted, not granted yet) if the beam lights it too. Both ways of
   * handing in go through here, so neither forgets the buoy.
   */
  private collect(): { reward: Bundle; buoy: Bundle | null } {
    const buoy = takeBuoy(this.s);
    if (buoy) recordFind(this.game, "buoy");
    return { reward: finishPuzzle(this.s)!, buoy };
  }

  private doUndo(): void {
    if (this.busy()) return;
    this.hintCell = null;
    const before = [...this.s.orient];
    const c = undo(this.s);
    if (c === null) return this.refuse(t("Nothing to undo"));
    audio.sfx("undo");
    this.turned(c, before[c]!);
    this.persist();
  }

  private doRestart(): void {
    if (this.busy()) return;
    this.hintCell = null;
    if (this.s.moves.length === 0) return;
    const before = [...this.s.orient];
    restart(this.s);
    audio.sfx("slide");
    this.s.orient.forEach((o, i) => {
      if (o !== before[i]) this.turning.set(i, { t: -this.turning.size * 0.04, from: before[i]! });
    });
    this.retrace();
    this.persist();
  }

  private doHint(): void {
    if (this.busy()) return;
    const c = hint(this.s);
    if (c === null) return;
    // A tick, not a ping: pings belong to the lanterns.
    audio.sfx("tick", 5);
    this.hintCell = c;
  }

  // ---- effects ----

  private lanternFx(i: number): void {
    const c = this.cellPos(i);
    const x = c.x + Math.floor((this.cell - 16) / 2) + LANTERN.x + 1;
    const y = c.y + this.cell - 16 + LANTERN.y;
    this.fx.burst(x, y, 7, 30, { life: 0.4, twinkle: true, drag: 0.05 }, ["6", "f", "g"]);
  }

  private celebrate(p: Celebration): void {
    audio.sfx("win");
    const w = this.board.w;
    // Over the card: across the top upright, in the side column on its side.
    const card = this.board.card;
    const side = this.frame.landscape;
    for (const b of this.boatReach(p.view).keys()) {
      const c = this.center(b);
      this.fx.burst(c.x, c.y - 4, 10, 45, { g: 40, life: 0.6, drag: 0.1 }, ["6", "g", "f", "5"]);
    }
    for (let k = 0; k < 24; k++) {
      this.fx.add({ x: side ? rand(card.x + 16, card.x + card.w - 16) : rand(20, w - 20), y: (side ? card.y + 8 : 34) + rand(0, 20), vx: rand(-30, 30), vy: rand(-80, -30), g: 110, life: rand(0.8, 1.3), color: pickOne(["g", "f", "5", "k", "6"]), size: 2 });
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

    // Lanterns light as the beam reaches them.
    const v = this.view();
    for (const [b, d] of this.boatReach(v)) {
      if (d > this.reveal) continue;
      if (!this.lanterns.has(b)) {
        this.lanterns.set(b, 0);
        this.lanternFx(b);
        // Each lantern the beam reaches rings a little higher; the buoy rings its bell.
        if (v.puzzle.cells[b] === BUOY) audio.sfx("clang", 2);
        else audio.sfx("ping", Math.min(6, this.lanterns.size - 1));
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
        this.tr = trace(this.s.puzzle, this.s.orient);
        this.lanterns.clear();
        this.turning.clear();
        this.enterT = 0;
        this.cardT = 0;
        this.reveal = -SLIDE_IN * BEAM_SPEED;
        // The next bay may be another size, and zoom differently.
        this.relayout();
      }
      if (p.t >= p.at + THANKS + SLIDE_OUT + SLIDE_IN) this.party = null;
    }

    this.findLabel.update(dt);
    this.rewards.update(dt);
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
    // Far enough to leave the screen: 200 px upright, the screen's width on its side.
    const away = this.frame.landscape ? this.board.w : 200;
    if (p && p.t >= p.at + THANKS && p.t < p.at + THANKS + SLIDE_OUT) return -Math.round(easeInQuad(clamp01((p.t - p.at - THANKS) / SLIDE_OUT)) * away);
    if (this.enterT < SLIDE_IN) return Math.round((1 - easeOutQuad(clamp01(this.enterT / SLIDE_IN))) * away);
    return 0;
  }

  draw(g: Gfx): void {
    const sh = shakeOffset(this.shake, 8);
    if (sh) {
      g.ctx.save();
      g.ctx.translate(sh, 0);
    }
    this.zoomed(g, (bg) => this.drawBackdrop(bg));
    drawSide(g, this.frame);
    this.zoomed(g, (bg) => {
      this.critters.draw(bg);
      const off = this.boardOff();
      if (off) {
        bg.ctx.save();
        bg.ctx.translate(off, 0);
      }
      this.drawBay(bg);
      if (off) bg.ctx.restore();
      this.fx.draw(bg);
    });
    this.rewards.drawIcons(g);
    if (sh) g.ctx.restore();
    this.drawCard(g);
    this.drawTopBar(g);
    this.drawInfo(g);
    this.rewards.drawFloaters(g);
    this.findLabel.draw(g, this.frame.play.x + 2, g.w - 2);
    this.ui.draw(g);
  }

  /** Sand and pebbles, painted once; a strip of one row of swells, copied per row (see engine/layer.ts). */
  private sandLayer = new Layer();
  private swellStrip: Baked | null = null;

  /** Open water at dusk around the bay, with starlight glinting on the swell. */
  private drawBackdrop(g: Gfx): void {
    this.seaLayer.draw(g, `${this.seaTop()},${this.shore()}`, (lg) => this.paintSea(lg));
    for (let y = this.seaTop(); y < g.h - this.shore() + 15; y += 9) {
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
    for (let y = this.seaTop() + 4, k = 0; y < g.h - this.shore() + 7; y += 4, k++) {
      const len = 2 + ((k * 5) % 4) + Math.round(Math.sin(this.time * 0.8 + k) * 1.5);
      if (len <= 1) continue;
      const x = Math.round(mx + Math.sin(k * 1.9 + this.time * 0.5) * 4 - len / 2);
      g.rect(x, y, len, 1, k % 3 === 0 ? "4" : "3");
      if (Math.sin(this.time * 1.3 + k * 2.7) > 0.9) g.pixel(x + Math.floor(len / 2), y, "5");
    }
    this.drawRocks(g);
    for (const r of this.rocks) this.drawFoam(g, r);
    if (this.islet) this.drawLighthouse(g, this.islet);
    if (this.buoy) this.drawBuoy(g, this.buoy);
    this.drawBeach(g);
    if (this.jetty) this.drawJetty(g, this.jetty.x, this.jetty.top);
    for (const gl of this.gulls) {
      const bob = sway(this.time * 0.7, gl.x, 1);
      g.ellipse(gl.x + 4, gl.y + 6, 5, 1, "3", 0.8);
      g.sprite("lh_gull", gl.x, gl.y + bob, { flipX: gl.flip });
    }
  }

  /**
   * Light over the open water: the moon's glow on the right, the far water
   * darker under the card. The swell, glints and rocks are drawn over it
   * every frame.
   */
  private paintSea(g: Gfx): void {
    const { w, h } = g;
    const top = this.seaTop();
    const bottom = h - this.shore();
    g.clear("1");
    water(g, 0, top, w, bottom - top, (x, y) =>
      23 - 7 * falloff(x, y, w - 34, top + (bottom - top) * 0.35, (bottom - top) * 0.6, 2.4) - 2 * ((y - top) / (bottom - top))
      // The moon's road over the water, wider as it comes nearer.
      - 6.5 * Math.exp(-(((x - (w - 34)) / (7 + 13 * ((y - top) / (bottom - top)))) ** 2)), 260);
    ceilingShade(g, top, 6, 0, w, [0.25, 0.15, 0.08]);
  }

  /** The rocks and the lighthouse's islet, standing out of the swell. */
  private drawRocks(g: Gfx): void {
    for (const r of this.rocks) seaRocks(g, r.x, r.y, r.n);
    if (this.islet) {
      const { x, base } = this.islet;
      // A hump of dark rock with a lit crown, and a scrap of turf on top.
      g.ellipse(x + 4, base + 3, 34, 5, "0", 0.35);
      rockStamps.draw(g, "islet", x - 30, base - 9, 60, 18, (g, l, t) => {
        const x = l + 30;
        const base = t + 9;
        g.ellipse(x, base, 30, 9, "0");
        g.ellipse(x, base - 1, 29, 8, "9");
        g.ellipse(x - 3, base - 3, 22, 5, "8");
        g.ellipse(x - 6, base - 5, 12, 3, "7");
        g.rect(x - 26, base, 52, 2, "2");
        g.ellipse(x + 2, base - 6, 14, 3, "n");
        g.ellipse(x, base - 7, 10, 2, "o");
        for (const [dx, dy] of [[-18, -2], [-8, -4], [12, -3], [20, -1]] as const) g.pixel(x + dx, base + dy, "7");
      });
    }
  }

  /** Foam breaking round a cluster of rocks, rising and falling with the swell. */
  private drawFoam(g: Gfx, r: { x: number; y: number; n: number }): void {
    const lap = Math.round(sway(this.time * 0.7, r.x, 1));
    for (let k = 0; k < r.n * 9; k++) {
      const x = r.x - 4 + k * 2;
      if ((k + Math.floor(this.time * 2)) % 5 < 3) g.pixel(x, r.y + 3 + lap + (k % 3 === 0 ? 1 : 0), k % 2 ? "5" : "6");
    }
  }

  /** The town's own lighthouse on its islet, its lamp lit, and the beam it throws out to sea. */
  private drawLighthouse(g: Gfx, isl: { x: number; base: number }): void {
    const name = buildingSprite("lighthouse", Math.max(1, stageOf(this.game.state, "lighthouse")));
    if (!hasSprite(name)) return;
    const sp = getSprite(name);
    const sx = isl.x - Math.floor(sp.w / 2);
    const sy = isl.base - 6 - sp.h;
    g.sprite(`${name}_shadow`, sx + 2, sy + 2, { alpha: 0.3 });
    g.sprite(name, sx, sy);
    // The beam: two long faint wedges from the lamp, breathing slowly.
    const lamp = { x: isl.x, y: sy + 6 };
    const a = 0.07 + 0.03 * Math.sin(this.time * 0.6);
    for (const dir of [1, -1]) {
      const len = dir > 0 ? g.w - lamp.x : lamp.x;
      for (let t = 4; t < len; t++) {
        const spread = Math.round(1 + t * 0.12);
        g.rectA(lamp.x + dir * t, lamp.y - spread, 1, spread * 2, "f", a * (1 - t / (len + 40)));
      }
    }
    g.ellipse(lamp.x, lamp.y, 6, 5, "g", 0.35);
    g.ellipse(lamp.x, lamp.y, 3, 3, "f", 0.6);
  }

  /** A red channel buoy riding the swell, its lamp blinking every few seconds. */
  private drawBuoy(g: Gfx, b: { x: number; y: number }): void {
    const bob = Math.round(sway(this.time * 0.7, b.x, 1));
    const y = b.y + bob;
    g.ellipse(b.x + 5, b.y + 8, 7, 1, "0", 0.35);
    const on = (this.time % 3) < 0.5;
    rockStamps.draw(g, `buoy${on}`, b.x, y - 6, 9, 14, (g, x, y) => {
      y += 6;
      g.rect(x, y + 2, 9, 6, "0");
      g.rect(x + 1, y + 3, 7, 4, "i");
      g.rect(x + 1, y + 3, 2, 4, "k");
      g.rect(x + 1, y + 5, 7, 1, "6");
      g.rect(x + 3, y - 4, 3, 6, "0");
      g.rect(x + 4, y - 3, 1, 5, "t");
      g.rect(x + 2, y - 6, 5, 2, "0");
      g.rect(x + 3, y - 6, 3, 1, on ? "i" : "j");
    });
    if (on) g.ellipse(b.x + 4, y - 6, 6, 5, "i", 0.25);
    g.rect(b.x - 1, y + 8, 11, 1, "5");
  }

  /** A plank jetty running out from the beach, with a dinghy tied up alongside. */
  private drawJetty(g: Gfx, x: number, top: number): void {
    const bottom = g.h - this.shore() + 4;
    g.rectA(x + 2, top + 2, 12, bottom - top, "0", 0.3);
    const len = bottom - top;
    rockStamps.draw(g, `jetty${len}`, x - 2, top - 1, 16, len + 5, (g, l, t) => {
      const x = l + 2;
      const top = t + 1;
      const bottom = top + len;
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
    });
    const by = top + 6 + sway(this.time * 0.7, x, 1);
    g.rect(x + 12, by + 4, 6, 1, "s");
    g.sprite(`lh_boat_${this.hullFor(3)}`, x + 16, by);
  }

  /** One row of swells as an image, from x = 0 (see drawBackdrop). */
  private swells(w: number): Baked {
    if (!this.swellStrip || this.swellStrip.width !== w + 46) {
      const sw = w + 46;
      this.swellStrip = bake(sw, 2, (ctx) => paintSwells(new Gfx(ctx, sw, 2), 0, 0, sw));
    }
    return this.swellStrip;
  }

  private beachEdge(x: number, h: number): number {
    return h - this.shore() + Math.round(Math.sin(x * 0.11 + 1) * 1.5 + Math.sin(x * 0.27) * 0.8);
  }

  /** The cove's beach under the buttons: wet sand, pebbles and foam that laps in and out. */
  private drawBeach(g: Gfx): void {
    this.sandLayer.draw(g, `${this.shore()}`, (lg) => this.paintSand(lg));
    // Foam rides up the sand and slides back.
    const lap = Math.round(Math.sin(this.time * 0.6) * 1.5);
    const step = Math.floor(this.time * 2);
    // Columns don't overlap, so neighbours at the same height and in the same light merge into one run.
    for (let x = 0; x < g.w; ) {
      const foam = this.beachEdge(x, g.h) + lap;
      const lit = (x + step) % 9 < 6;
      let n = 1;
      while (x + n < g.w && this.beachEdge(x + n, g.h) + lap === foam && ((x + n + step) % 9 < 6) === lit) n++;
      if (lit) {
        g.rect(x, foam, n, 1, "6");
        g.rect(x, foam + 1, n, 1, "5");
      } else g.rect(x, foam, n, 2, "5");
      x += n;
    }
  }

  /** The sand below the waterline, and pebbles (the foam is drawn over it live). */
  private paintSand(g: Gfx): void {
    // Sand by night: dark and wet where the waves reach, drier and paler up the beach.
    for (let x = 0; x < g.w; x++) {
      const edge = this.beachEdge(x, g.h);
      g.rect(x, edge + 2, 1, g.h - edge, "c");
      g.rect(x, edge + 2, 1, 4, "b");
      g.pixel(x, edge + 6, (x * 7) % 5 ? "b" : "c");
    }
    g.rectA(0, g.h - 14, g.w, 14, "d", 0.25);
    // Ripples in the wet sand.
    for (let k = 0; k < 14; k++) {
      const hsh = hash2(k, 29);
      const x = hsh % g.w;
      const y = this.beachEdge(x, g.h) + 9 + ((hsh >>> 8) % 8);
      g.rect(x, y, 4 + (hsh >>> 4) % 4, 1, "b");
    }
    // Pebbles, each lit on top with a little shadow, and a shell or two.
    for (let k = 0; k < 16; k++) {
      const hsh = hash2(k, 71);
      const x = hsh % g.w;
      const y = g.h - 3 - ((hsh >>> 8) % 22);
      if (y < this.beachEdge(x, g.h) + 7) continue;
      const kind = (hsh >>> 4) % 4;
      g.rectA(x + 1, y + 1, 3, 1, "0", 0.3);
      if (kind === 0) {
        g.rect(x, y, 2, 1, "6");
        g.pixel(x + 1, y - 1, "7");
      } else {
        g.rect(x, y, 3, 1, kind === 1 ? "9" : "8");
        g.pixel(x + 1, y - 1, kind === 1 ? "8" : "7");
      }
    }
  }

  private drawTopBar(g: Gfx): void {
    this.rewards.drawTopBar(g, msg("Lamp Room"), "g");
  }

  private drawCard(g: Gfx): void {
    const p = this.party;
    const { x, w, h } = this.frame.card;
    let y = this.frame.card.y;
    let puzzle = this.s.puzzle;
    let thanks = false;
    if (p && p.t < p.at + THANKS + SLIDE_OUT) {
      puzzle = p.view.puzzle;
      if (p.t >= p.at) {
        thanks = true;
        const k = p.t - p.at;
        // A small happy hop, then up and away.
        y -= cardHop(k) + cardAway(k - THANKS, SLIDE_OUT);
      }
    } else {
      y -= cardDrop(this.cardT);
    }
    cardPanel(g, x, y, w, h, thanks);
    const boat = `lh_boat_${this.hullFor(puzzle.vessel.length)}`;
    if (thanks) {
      cardThanks(g, x, y + 5, capitalize(t(p!.vessel)), t("Home safe, thank you!"), w, h);
      cardHeart(g, x + w - 14, y + 15, this.time);
      return;
    }
    // The boat's call on the left, the payment on the right.
    const bob = Math.round(Math.sin(this.time * 1.3) * 0.6);
    g.sprite(boat, x + 3, signY(y, h, 9) + bob);
    cardAsk(g, x, y, w, capitalize(t(puzzle.vessel)), t(puzzle.ask), h);
    cardPay(g, x + w, y, h, puzzle.reward, (n, k) => (n === 1 ? 13 : 8 + k * 11), undefined, w);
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
    // Quay stones around the bay, casting their shadow down and to the right on the open water.
    g.rectA(x0 - 1, y0 - 1, bw + 8, bh + 8, "0", 0.35);
    // The quay and the water inside it are opaque and only change with the bay's size: painted once.
    rockStamps.draw(g, `quay${bw}x${bh}`, x0 - 5, y0 - 5, bw + 10, bh + 10, (g, l, t) => paintQuay(g, l + 5, t + 5, bw, bh));
    // The stones' shadow on the sheltered water along the top and left.
    g.rectA(x0, y0, bw, 3, "0", 0.3);
    g.rectA(x0, y0 + 3, 3, bh - 3, "0", 0.3);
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
      else if (k === BUOY) this.drawBellBuoy(g, i);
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

  /** The bell buoy: a red and white float with a bell in its cage, and a light on top once the beam finds it. */
  private drawBellBuoy(g: Gfx, i: number): void {
    const v = this.view();
    const c = this.cellPos(i, v.puzzle.cols);
    const lit = this.lanterns.get(i);
    // It sways as well as bobbing: the bell swings.
    const tilt = Math.round(Math.sin(this.time * 1.6 + i) * 1.2);
    const x = c.x + Math.floor(this.cell / 2);
    const bottom = c.y + this.cell - 2;
    const y = bottom + this.bob(i, v.puzzle.cols);
    if (lit !== undefined) g.ellipse(x, bottom, 9, 3, "g", 0.18);
    g.ellipse(x + 1, bottom + 1, 6, 1.5, "0", 0.3);
    // The float: a squat drum in bands.
    g.rect(x - 5, y - 4, 11, 5, "0");
    g.rect(x - 4, y - 3, 9, 3, "i");
    g.rect(x - 4, y - 3, 9, 1, "k");
    g.rect(x - 1, y - 3, 3, 3, "6");
    // The cage, leaning with the swell, the bell inside.
    const tx = x + tilt;
    g.rect(tx - 3, y - 12, 1, 8, "0");
    g.rect(tx + 3, y - 12, 1, 8, "0");
    g.rect(tx - 3, y - 13, 7, 1, "0");
    g.rect(tx - 1, y - 10, 3, 3, "0");
    g.rect(tx, y - 10, 2, 2, lit !== undefined ? "g" : "h");
    g.pixel(tx, y - 10, "f");
    // The light on top.
    if (lit !== undefined) {
      const fl = Math.floor(this.time * 6 + i) % 3;
      g.ellipse(tx, y - 15, 6 + (fl === 0 ? 1 : 0), 4, "g", 0.25);
      g.rect(tx - 1, y - 16, 3, 2, "g");
      g.pixel(tx, y - 16, fl === 1 ? "6" : "f");
    } else {
      g.rect(tx - 1, y - 16, 3, 2, "0");
      g.pixel(tx, y - 15, "8");
    }
    // Wavelets at the float.
    const f = Math.floor(this.time * 3 + i) % 3;
    g.rect(x - 6 + f, bottom, 3, 1, "5");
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
    drawHintArrow(g, c.x + Math.floor(cs / 2), c.y - 7 + bob, "g");
  }

  private drawInfo(g: Gfx): void {
    const y = g.h - SHORE + 8;
    const p = this.s.puzzle;
    const boats = [...p.cells].filter((k) => k === BOAT).length;
    const lit = [...this.lanterns.keys()].filter((c) => p.cells[c] === BOAT).length;
    let text: string;
    if (this.party && this.party.t >= this.party.at) text = t("Every boat sees the light!");
    else if (this.party) text = "";
    else if (this.s.moves.length === 0 && this.s.solved < 2) text = t("Tap a mirror to turn it");
    else if (this.s.moves.length < 2 && p.cells.includes(BUOY)) text = t("A bell buoy! Light it too");
    else if (this.s.moves.length === 0 && /[sS]/.test(p.cells) && this.s.solved < 8) text = t("Glass splits the beam in two");
    else if (this.s.moves.length === 0 && boats > 1 && this.s.solved < 4) text = t("Light all {n} boats at once", { n: boats });
    else text = t("Night {n}   Lit {lit}/{all}", { n: this.s.solved + 1, lit, all: boats });
    drawInfo(g, this.frame, text, y);
  }
}

/** A cluster of `n` dark sea rocks at (x, y), lit on their crowns, weed at the waterline. */
function seaRocks(g: Gfx, x: number, y: number, n: number): void {
  for (let k = 0; k < n; k++) {
    const hsh = hash2(x + k, y);
    const rx = x + k * 9 + (hsh % 3);
    const r = 4 + ((hsh >>> 4) % 3) - (k === n - 1 ? 1 : 0);
    g.ellipse(rx + 2, y + 3, r + 2, 1.5, "0", 0.35);
    // The opaque rock, painted once per size; the shadow stays live, as the next rock's falls over this one.
    const left = rx - r - 1;
    const top = y - r + 1;
    rockStamps.draw(g, `${r}`, left, top, 2 * r + 3, 2 * r + 3, (g, x, y) => {
      const cx = x + r + 1;
      const cy = y + r - 1;
      g.ellipse(cx, cy, r + 1, r, "0");
      g.ellipse(cx, cy, r, r - 1, "9");
      g.ellipse(cx - 1, cy - 1, r - 2, r - 2, "8");
      g.pixel(cx - 2, cy - r + 1, "7");
      g.rect(cx - r, cy + 1, r * 2, 1, "n");
      g.rect(cx - r, cy + 2, r * 2 + 1, 2, "2");
    });
  }
}

const rockStamps = new Stamps();

/** The quay stones round a bay of bw x bh at (x0, y0), and the water inside. */
function paintQuay(g: Gfx, x0: number, y0: number, bw: number, bh: number): void {
  g.rect(x0 - 5, y0 - 5, bw + 10, bh + 10, "0");
  const stone = (sx: number, sy: number, w: number, h: number, k: number) => {
    const hsh = hash2(k, 37);
    g.rect(sx, sy, w, h, hsh % 4 === 0 ? "9" : "8");
    g.rect(sx, sy, w, 1, "7");
    g.rect(sx, sy, 1, h, "7");
    g.rect(sx + 1, sy + h - 1, w - 1, 1, "9");
    g.rect(sx + w - 1, sy + 1, 1, h - 1, "9");
    if (hsh % 3 === 0 && w > 4) g.pixel(sx + 2 + (hsh >>> 4) % (w - 3), sy + 1 + ((hsh >>> 8) % 2), "o");
  };
  let k = 0;
  for (let sx = x0 - 4; sx < x0 + bw + 4; sx += 9) {
    const w = Math.min(8, x0 + bw + 4 - sx);
    stone(sx, y0 - 4, w, 4, k++);
    stone(sx, y0 + bh, w, 4, k++);
  }
  for (let sy = y0; sy < y0 + bh; sy += 9) {
    const h = Math.min(8, y0 + bh - sy);
    stone(x0 - 4, sy, 4, h, k++);
    stone(x0 + bw, sy, 4, h, k++);
  }
  g.rect(x0 - 1, y0 - 1, bw + 2, bh + 2, "0");
  // Sheltered water, palest where the moon reaches in over the stones.
  water(g, x0, y0, bw, bh, (x, y) => 18.4 - 4 * falloff(x, y, x0 + bw, y0 + bh * 0.3, Math.max(bw, bh) * 1.1), 0);
}
