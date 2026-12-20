// SPDX-FileCopyrightText: 2026 Tim Teichmann
// SPDX-License-Identifier: AGPL-3.0-only
/**
 * Tide Mill screen: the order on a card on top, the tide pond under it
 * behind a stone dam with the sluice, and the mill floor of wooden flumes
 * below, framed in timber. Undo / restart / hint below that.
 *
 * Tap a flume to turn it a quarter round clockwise; hold one to pin it so
 * it can't be turned by mistake. Water runs from the sluice along every
 * flume it can reach, square by square, and the wheels at the ends turn
 * once it gets there. Where an open end meets nothing the water spills.
 *
 * The rules live in logic.ts and change instantly; everything here only
 * animates the result. When the mill runs, every wheel spins, sawdust
 * flies, the card says thanks and the floor slides away for the next.
 * Resource counters lag behind until the reward icons arrive.
 */
import { t } from "../../engine/i18n";
import { msg } from "../../engine/i18n";
import { Critters, isTap } from "../../art/critters";
import type { Game } from "../../core/game";
import type { Bundle, ResourceId } from "../../core/resources";
import { audio } from "../../engine/audio";
import type { Point } from "../../engine/display";
import { CalmClock, Particles, chance, clamp01, easeInQuad, easeOutQuad, pickOne, rand } from "../../engine/fx";
import type { Gfx } from "../../engine/gfx";
import { Layer } from "../../engine/layer";
import { boardShadow, ceilingShade, edgeShade, falloff, floorShade, footShadow, lightMap, lightPool, sunbeam, type Wash } from "../backdrop";
import type { PaletteKey } from "../../engine/palette";
import { hash2 } from "../../engine/rng";
import {
  SIDES, finishPuzzle, sharpened, takeStone, hint, isRock, isSolved, isWheel, leaks, newTideMill, next, parseTideMill, restart, togglePin,
  turn, undo, wheelCount, type Leak, type Puzzle, type TideMillState,
} from "./logic";
import { CELLS, WHEEL_FRAMES, trough, wheelRadius, type CellSize } from "./sprites";
import { loadTrade } from "../stage";
import { TradeScene } from "../tradeScene";
import { FindLabel } from "../rewards";
import { recordFind } from "../finds";
import { cardAway, cardDrop, cardHeart, cardHop, cardPanel, cardPay, cardThanks, cardAsk, signY } from "../card";
import { drawInfo, drawSide, payFrom } from "../frame";

const TOP_RESOURCES: ResourceId[] = ["timber"];
const CARD_Y = 22;
const CARD_H = 32;
const SLIDE_OUT = 0.35;
const SLIDE_IN = 0.5;
const THANKS = 1.8;
/** Seconds a flume takes to turn: lifted, swung and set down. */
const TURN_T = 0.14;
/** Seconds to hold a flume to pin it. */
const HOLD = 0.4;
/** Squares a second the water runs along the flumes. */
const FLOW = 14;
/** The timber frame round the floor: a band this thick. */
const FRAME = 6;
/** The pond above the dam: at least this tall, and up to this much taller on roomy screens. */
const POND_MIN = 14;
const POND_EXTRA = 90;
/** Dark tarred timbers along the foot, under the status line and the buttons. */
const FOOT = 38;
/** The saw bench, drawn under the floor on screens tall enough for it. */
const SAW_H = 46;
const SAW_MIN_H = 430;
/** On its side the tarred timbers are only a strip along the foot. */
const SIDE_FOOT = 8;

/** What the floor shows: the live order, or the finished one while it celebrates. */
interface View {
  puzzle: Puzzle;
  tiles: number[];
  pins: number[];
}

interface Celebration {
  t: number;
  view: View;
  who: string;
  burst: boolean;
  /** The grindstone turned first. */
  won: boolean;
}

interface Geo {
  S: CellSize;
  /** Top left of square 0. */
  x: number;
  y: number;
  /** The pond's top edge (its bottom is the dam, FRAME above the floor). */
  pondY: number;
}

/** Steps along the flumes from the sluice to each square, -1 where the water doesn't get. */
function flowDistances(p: Puzzle, tiles: readonly number[]): Int16Array {
  const dist = new Int16Array(tiles.length).fill(-1);
  const s = p.sluice;
  if (!(tiles[s]! & 1)) return dist;
  dist[s] = 0;
  const queue = [s];
  for (let h = 0; h < queue.length; h++) {
    const i = queue[h]!;
    for (let k = 0; k < 4; k++) {
      if (!(tiles[i]! & SIDES[k]!)) continue;
      const j = next(p, i, k);
      if (j < 0 || dist[j]! >= 0 || isRock(p, j) || !(tiles[j]! & SIDES[(k + 2) % 4]!)) continue;
      dist[j] = dist[i]! + 1;
      queue.push(j);
    }
  }
  return dist;
}

export class TideMillScene extends TradeScene<TideMillState> {
  private time = 0;
  private calm = new CalmClock();

  // ---- input ----
  private downAt: Point | null = null;
  private downCell: number | null = null;
  private heldT = 0;
  /** The hold already pinned; the release does nothing more. */
  private held = false;

  // ---- visual-only state ----
  private fx = new Particles();
  /** Fish in the pond, mice on the floor, spiders down the wall (art/critters.ts). */
  private critters = new Critters(() => ({ left: this.board.play.x, right: this.board.w }));
  /** Flumes turning: square -> how it lay before and time since. */
  private turning = new Map<number, { from: number; t: number }>();
  /** Flumes just pinned or unpinned, or set by a hint, with time since. */
  private pops = new Map<number, number>();
  /** Where the water is in the rules, and how far along it the shown water has run. */
  private dist: Int16Array = new Int16Array(0);
  private reveal = 0;
  /** Squares shown wet. */
  private shown: Uint8Array = new Uint8Array(0);
  /** Spills of the shown water, for the drips. */
  private spills: Leak[] = [];
  private party: Celebration | null = null;
  private findLabel = new FindLabel();
  private enterT = 10;
  private cardT = 10;
  private note: { text: string; t: number; warn: boolean } | null = null;
  private roomLayer = new Layer();
  private floorLayer = new Layer();

  constructor(game: Game) {
    super(game, "tidemill", loadTrade(game, "tidemill", parseTideMill, newTideMill), TOP_RESOURCES);
    // A mill saved in its finished state is handed in right away.
    if (isSolved(this.s)) {
      // Running but not handed in (saved just then): pay it, and sharp saws, without the show.
      const { reward, stone } = this.collect();
      if (stone) this.game.grant(stone, false);
      this.handIn(reward);
    }
    this.reflow(true);
  }

  enter(): void {
    super.enter();
    this.enterT = 0;
    this.cardT = 0;
    this.reflow(true);
  }

  protected layout(): void {
    this.resetButtons();
    this.addPlayButtons(() => this.doUndo(), () => this.doRestart(), () => this.doHint());
  }

  /**
   * Zoomed where the floor and its pond fit at the smallest squares, so they
   * come out bigger than its biggest unzoomed.
   */
  protected boardSize(): { w: number; h: number } {
    const p = this.view().puzzle;
    const S = CELLS[CELLS.length - 1]!;
    return { w: p.cols * S + 2 * FRAME + 4, h: p.rows * S + 2 * FRAME + POND_MIN + 8 + SIDE_FOOT };
  }

  /** Top of the wall: under the top bar. */
  private wallTop(): number {
    return this.frame.landscape ? this.board.top : 18;
  }

  /** Top of the tarred timbers along the foot. */
  private floorY(): number {
    return this.board.h - (this.frame.landscape ? SIDE_FOOT : FOOT);
  }

  /** The rack of saws: under the card upright, under the top bar on its side. */
  private rackY(): number {
    return this.frame.landscape ? this.board.top + 6 : CARD_Y + CARD_H + 10;
  }

  /**
   * After the rules changed the flumes: water drains at once from flumes it
   * no longer reaches, and runs on from where it stands into the new ones.
   * `fresh`: a new floor, the water runs in from the sluice.
   */
  private reflow(fresh = false): void {
    const s = this.s;
    this.dist = flowDistances(s.puzzle, s.tiles);
    if (fresh || this.shown.length !== s.tiles.length) {
      this.shown = new Uint8Array(s.tiles.length);
      this.reveal = -1;
    }
    let from = Infinity;
    for (let i = 0; i < s.tiles.length; i++) {
      if (this.dist[i]! < 0) this.shown[i] = 0;
      else if (!this.shown[i]) from = Math.min(from, this.dist[i]!);
    }
    if (from < Infinity) this.reveal = Math.min(this.reveal, from - 0.5);
    this.spills = leaks(s.puzzle, s.tiles, this.shown);
  }

  // ---- geometry ----

  private view(): View {
    const p = this.party;
    if (p && p.t < THANKS + SLIDE_OUT) return p.view;
    return this.s;
  }

  /** Room for the pond and the floor: below the card, above the foot (and the saw, when it shows). */
  private bounds(): { top: number; bottom: number } {
    const { h } = this.board;
    if (this.frame.landscape) return { top: this.board.top + 4, bottom: this.floorY() - 4 };
    return { top: CARD_Y + CARD_H + 6, bottom: h - FOOT - 4 - (h >= SAW_MIN_H ? SAW_H : 0) };
  }

  private geo(v = this.view()): Geo {
    const { play } = this.board;
    const { top, bottom } = this.bounds();
    const { cols, rows } = v.puzzle;
    const room = bottom - top - 2 * FRAME - POND_MIN;
    const S = CELLS.find((S) => cols * S + 2 * FRAME <= play.w - 4 && rows * S <= room) ?? 16;
    const slack = Math.max(0, room - rows * S);
    // The pond grows into spare height, but never dwarfs a small floor.
    const pond = POND_MIN + Math.min(POND_EXTRA, Math.floor(slack * 0.7), Math.floor(rows * S * 0.5));
    const rest = slack - (pond - POND_MIN);
    const y = top + Math.floor(rest / 2) + pond + FRAME;
    return { S, x: play.x + Math.floor((play.w - cols * S) / 2), y, pondY: y - FRAME - pond };
  }

  /** Square `i` of the mill floor on the screen, for the lesson (see lesson.ts). */
  lessonCell(i: number): { x: number; y: number; w: number; h: number } {
    const v = this.view();
    const g = this.geo(v);
    const at = this.cellXY(i, g, v.puzzle.cols);
    return this.screenRect({ x: at.x, y: at.y, w: g.S, h: g.S });
  }

  private cellAt(p: Point): number | null {
    const v = this.view();
    const g = this.geo(v);
    const c = Math.floor((p.x - g.x) / g.S);
    const r = Math.floor((p.y - g.y) / g.S);
    if (c < 0 || r < 0 || c >= v.puzzle.cols || r >= v.puzzle.rows) return null;
    return r * v.puzzle.cols + c;
  }

  private cellXY(i: number, g: Geo, cols: number): Point {
    return { x: g.x + (i % cols) * g.S, y: g.y + Math.floor(i / cols) * g.S };
  }

  private busy(): boolean {
    return this.party !== null;
  }

  // ---- input ----

  pointerDown(p: Point): void {
    this.downAt = null;
    this.downCell = null;
    this.held = false;
    if (this.ui.down(p)) return;
    p = this.toBoard(p);
    this.downAt = p;
    this.downCell = this.cellAt(p);
    this.heldT = 0;
  }

  pointerMove(p: Point): void {
    this.ui.move(p);
    p = this.toBoard(p);
    if (this.downAt && !isTap(this.downAt, p)) this.downCell = null;
  }

  pointerUp(p: Point): void {
    if (this.ui.up(p)) return;
    p = this.toBoard(p);
    const at = this.downAt;
    const cell = this.downCell;
    this.downAt = null;
    this.downCell = null;
    if (this.held || !at || !isTap(at, p)) return;
    if (cell !== null && this.cellAt(p) === cell) return this.tapCell(cell);
    this.tapScenery(p);
  }

  pointerCancel(): void {
    this.ui.cancel();
    this.downAt = null;
    this.downCell = null;
  }

  private tapCell(i: number): void {
    if (this.busy()) return;
    const s = this.s;
    const before = s.tiles[i]!;
    const first = s.first;
    const r = turn(s, i);
    if (r === "rock") {
      const v = this.view();
      const g = this.geo(v);
      const at = this.cellXY(i, g, v.puzzle.cols);
      return this.critters.play("crab", at.x + g.S / 2, at.y + g.S / 2);
    }
    if (r === "nailed") return this.warn(t("That one's nailed down"));
    if (r === "pinned") return this.warn(t("Pinned: hold it to unpin"));
    this.turning.set(i, { from: before, t: 0 });
    audio.sfx("tap");
    this.note = null;
    this.reflow();
    this.raced(first);
    if (isSolved(s)) this.finish();
    this.persist();
  }

  private holdCell(i: number): void {
    if (this.busy()) return;
    if (!togglePin(this.s, i)) return;
    this.pops.set(i, 0);
    const pinned = this.s.pins.includes(i);
    audio.sfx(pinned ? "drop" : "pick");
    this.note = { text: pinned ? t("Pinned: it won't turn now") : t("Unpinned"), t: 0, warn: false };
    this.persist();
  }

  /** The pond gets a fish; the floor round the frame a mouse; the wall a spider. */
  private tapScenery(p: Point): void {
    const { h } = this.board;
    const side = this.frame.landscape;
    if (p.x < this.board.play.x || p.y < (side ? this.wallTop() + 2 : CARD_Y + CARD_H + 2) || (!side && p.y > h - 22)) return;
    const v = this.view();
    const g = this.geo(v);
    const left = g.x - FRAME;
    const right = g.x + v.puzzle.cols * g.S + FRAME;
    if (p.x >= left && p.x < right && p.y >= g.pondY && p.y < g.y - FRAME) return this.critters.play("fish", p.x, p.y);
    if (p.x >= left && p.x < right && p.y >= g.pondY && p.y < g.y + v.puzzle.rows * g.S + FRAME) return;
    if (p.y > this.floorY()) return this.critters.play("mouse", p.x, this.floorY() + 3);
    this.critters.play("spider", p.x, p.y);
  }

  private warn(text: string): void {
    audio.sfx("invalid");
    this.note = { text, t: 0, warn: true };
  }

  private doUndo(): void {
    if (this.busy()) return;
    const before = [...this.s.tiles];
    if (!undo(this.s)) return;
    this.s.tiles.forEach((m, i) => m !== before[i] && this.turning.set(i, { from: before[i]!, t: 0 }));
    audio.sfx("undo");
    this.note = null;
    this.reflow();
    this.persist();
  }

  private doRestart(): void {
    if (this.busy()) return;
    if (!restart(this.s)) return;
    this.turning.clear();
    audio.sfx("slide");
    this.note = { text: t("Back to the start. Undo takes it back"), t: 0, warn: false };
    this.reflow();
    this.persist();
  }

  private doHint(): void {
    if (this.busy()) return;
    const s = this.s;
    const before = [...s.tiles];
    const first = s.first;
    const h = hint(s);
    if (!h) return;
    if (s.tiles[h.cell] !== before[h.cell]) this.turning.set(h.cell, { from: before[h.cell]!, t: 0 });
    this.pops.set(h.cell, 0);
    audio.sfx("tick", 5);
    this.note = { text: h.wasPinned ? t("That one was pinned wrong: set right") : t("Set right and pinned"), t: 0, warn: false };
    this.reflow();
    this.raced(first);
    if (isSolved(s)) this.finish();
    this.persist();
  }

  /** After a move: say so when the water has just reached its first wheel on a mill with a grindstone. */
  private raced(before: number | undefined): void {
    const s = this.s;
    if (s.puzzle.stone === undefined || before !== undefined || s.first === undefined || isSolved(s)) return;
    if (sharpened(s)) {
      audio.sfx("clang", 4);
      this.note = { text: t("The grindstone turns first!"), t: 0, warn: false };
    } else this.note = { text: t("Another wheel beat the grindstone"), t: 0, warn: true };
  }

  private finish(): void {
    const s = this.s;
    const view: View = { puzzle: s.puzzle, tiles: [...s.tiles], pins: [...s.pins] };
    const who = s.puzzle.who;
    const at = s.puzzle.stone;
    const { reward, stone } = this.collect();
    this.party = { t: 0, view, who, burst: false, won: stone !== null };
    // Pay now; the counters wait for the icons.
    const from = payFrom(this.frame, CARD_Y + 14);
    this.rewards.pay(reward, from.x, from.y, 0.5);
    if (stone && at !== undefined) {
      const g = this.geo(view);
      const c = this.cellXY(at, g, view.puzzle.cols);
      const mid = this.toScreen({ x: c.x + g.S / 2, y: c.y + g.S / 2 });
      const label = this.toScreen({ x: c.x + g.S / 2, y: c.y - 6 });
      this.rewards.pay(stone, mid.x, mid.y, 0.75, false);
      this.findLabel.say(t("Sharp saws!"), label.x, label.y, 0.3);
    }
  }

  /**
   * Hand in the running mill and set out the next: its pay, and the
   * grindstone's (counted, not granted yet) if that wheel turned first. Both
   * ways of handing in go through here, so neither forgets the grindstone.
   */
  private collect(): { reward: Bundle; stone: Bundle | null } {
    const stone = takeStone(this.s);
    if (stone) recordFind(this.game, "stone");
    return { reward: finishPuzzle(this.s)!, stone };
  }

  // ---- frame ----

  update(dt: number): void {
    // Background animation steps on the calm clock (see engine/fx.ts).
    const calmStep = this.calm.tick(dt);
    this.time = this.calm.t;
    this.enterT += dt;
    this.cardT += dt;
    if (this.note) this.note.t += dt;
    if (this.note && this.note.t > 2.6) this.note = null;
    for (const [k, v] of this.turning) (v.t + dt >= TURN_T ? this.turning.delete(k) : (v.t += dt));
    for (const [k, v] of this.pops) (v + dt > 0.35 ? this.pops.delete(k) : this.pops.set(k, v + dt));

    // A hold pins (or unpins) the flume under it.
    if (this.downAt && this.downCell !== null && !this.held) {
      this.heldT += dt;
      if (this.heldT >= HOLD) {
        this.held = true;
        this.holdCell(this.downCell);
      }
    }

    const p = this.party;
    if (!p) this.runWater(dt);
    else {
      const before = p.t;
      p.t += dt;
      if (!p.burst && p.t > 0.15) {
        p.burst = true;
        this.celebrate(p);
      }
      if (before < THANKS + SLIDE_OUT && p.t >= THANKS + SLIDE_OUT) {
        // The next floor slides in, and the water runs in afresh.
        this.enterT = 0;
        this.cardT = 0;
        this.turning.clear();
        this.reflow(true);
        // The next floor may be another size, and zoom differently.
        this.relayout();
      }
      if (p.t >= THANKS + SLIDE_OUT + SLIDE_IN) this.party = null;
    }

    // Drips where the water spills.
    if (calmStep > 0 && !p) {
      const v = this.view();
      const g = this.geo(v);
      for (const l of this.spills) {
        if (!chance(calmStep * 5)) continue;
        const e = this.endXY(l.cell, l.side, g, v.puzzle.cols);
        const dx = [0, 1, 0, -1][l.side]!;
        const dy = [-1, 0, 1, 0][l.side]!;
        this.fx.add({ x: e.x, y: e.y, vx: dx * rand(8, 18) + rand(-4, 4), vy: dy * rand(8, 18) - rand(2, 10), g: 60, life: rand(0.3, 0.5), color: pickOne<PaletteKey>(["5", "4", "6"]), calm: true });
      }
    }

    this.findLabel.update(dt);
    this.rewards.update(dt);
    this.fx.update(dt, this.time);
    this.critters.update(dt);
  }

  /** Let the shown water run on, and splash the wheels it reaches. */
  private runWater(dt: number): void {
    if (this.enterT < SLIDE_IN * 0.6) return;
    const before = this.reveal;
    this.reveal += dt * FLOW;
    let reached = false;
    let wheels = 0;
    const s = this.s;
    for (let i = 0; i < s.tiles.length; i++) {
      const d = this.dist[i]!;
      if (d < 0 || this.shown[i] || d > this.reveal) continue;
      this.shown[i] = 1;
      reached = true;
      if (d > before && isWheel(s.tiles[i]!)) {
        wheels++;
        const v = this.view();
        const g = this.geo(v);
        const at = this.cellXY(i, g, v.puzzle.cols);
        for (let k = 0; k < 4; k++) this.fx.add({ x: at.x + g.S / 2 + rand(-3, 3), y: at.y + g.S / 2 - 2, vx: rand(-16, 16), vy: rand(-36, -14), g: 110, life: rand(0.3, 0.5), color: pickOne<PaletteKey>(["5", "6"]) });
      }
    }
    if (reached) this.spills = leaks(s.puzzle, s.tiles, this.shown);
    if (wheels) audio.sfx("splash", wheels > 1 ? 2 : 1);
  }

  private celebrate(p: Celebration): void {
    audio.sfx("win");
    const w = this.board.w;
    // Over the card: across the top upright, in the side column on its side.
    const card = this.board.card;
    const side = this.frame.landscape;
    for (let k = 0; k < 24; k++) {
      this.fx.add({ x: side ? rand(card.x + 16, card.x + card.w - 16) : rand(20, w - 20), y: (side ? card.y + 8 : 34) + rand(0, 20), vx: rand(-30, 30), vy: rand(-80, -30), g: 110, life: rand(0.8, 1.3), color: pickOne(["g", "f", "e", "5", "p"]), size: 2 });
    }
    // Sawdust off every wheel.
    const g = this.geo(p.view);
    p.view.tiles.forEach((m, i) => {
      if (isRock(p.view.puzzle, i) || !isWheel(m)) return;
      const at = this.cellXY(i, g, p.view.puzzle.cols);
      for (let k = 0; k < 4; k++) this.fx.add({ x: at.x + g.S / 2, y: at.y + g.S / 2, vx: rand(-25, 25), vy: rand(-55, -25), g: 120, life: rand(0.5, 0.8), color: pickOne<PaletteKey>(["e", "f", "d"]) });
    });
  }

  // ---- drawing ----

  /** Horizontal slide of the floor: out to the left when done, in from the right when new. */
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
    const geo = this.geo(v);
    const p = v.puzzle;
    const fw = p.cols * geo.S + 2 * FRAME;
    const fh = p.rows * geo.S + (geo.y - geo.pondY) + FRAME;
    this.zoomed(g, (bg) => this.roomLayer.draw(bg, `mill|${geo.pondY},${geo.pondY + fh}:${geo.x - FRAME},${fw}:${this.wallTop()},${this.floorY()}`, (lg) => this.paintRoom(lg, geo.pondY, geo.pondY + fh, geo.x - FRAME)));
    drawSide(g, this.frame);
    this.zoomed(g, (bg) => {
      this.critters.draw(bg);
      const off = this.boardOff();
      if (off) {
        bg.ctx.save();
        bg.ctx.translate(off, 0);
      }
      boardShadow(bg, geo.x - FRAME, geo.pondY, fw, fh, 3, 0.32);
      this.floorLayer.draw(bg, `${p.cols}x${p.rows}|${p.rocks.join()}|${p.sluice}|${geo.x},${geo.y},${geo.S},${geo.pondY}`, (lg) => this.paintFloor(lg, v, geo));
      this.drawPond(bg, v, geo);
      this.drawFlumes(bg, v, geo);
      if (off) bg.ctx.restore();
      this.fx.draw(bg);
    });
    this.rewards.drawIcons(g);
    this.drawCard(g);
    this.rewards.drawTopBar(g, msg("Tide Mill"), "g");
    this.drawInfo(g);
    this.rewards.drawFloaters(g);
    this.findLabel.draw(g, this.frame.play.x + 2, g.w - 2);
    this.ui.draw(g);
  }

  /**
   * Inside the mill: a wall of tarred weatherboards with a timber frame,
   * a rack of saws under the card, the saw bench below the floor on tall
   * screens, and dark tarred timbers along the foot. Daylight comes in at a
   * window over the estuary, throwing the water's ripples on the boards; a
   * lantern warms the other side. `top` and `bottom` bound the pond and
   * floor, so the window and clutter go where they show. Painted once per
   * layout.
   */
  private paintRoom(g: Gfx, top: number, bottom: number, left: number): void {
    const { w, h } = g;
    const foot = this.floorY();
    const side = this.frame.landscape;
    const c = this.wallTop();
    // The play area's left edge (the side column covers what is left of it, on its side).
    const px = this.board.play.x;
    // The boards start at 18 as upright, two at a time higher where the wall reaches higher.
    const y0 = 18 - 18 * Math.ceil(Math.max(0, 18 - c) / 18);
    g.clear("b");
    // Weatherboards: overlapping planks, each a slightly different tone, lit along the top lip.
    for (let y = y0, k = 0; y < foot; y += 9, k++) {
      const tone: PaletteKey = hash2(k, 5) % 3 === 0 ? "b" : "a";
      g.rect(0, y, w, 9, tone);
      g.rect(0, y, w, 1, tone === "a" ? "b" : "c");
      g.rectA(0, y + 8, w, 1, "0", 0.3);
      for (let n = 0; n < 4; n++) {
        const hsh = hash2(k, n + 40);
        g.rect(hsh % w, y + 2 + ((hsh >>> 8) % 5), 6 + ((hsh >>> 4) % 10), 1, tone === "a" ? "b" : "c");
      }
    }
    // Posts and a beam.
    const beam = (x: number, y: number, bw: number, bh: number) => {
      g.rect(x, y, bw, bh, "c");
      g.rect(x, y, bw, 1, "d");
      g.rect(x, y, 1, bh, "d");
      g.rect(x, y + bh - 1, bw, 1, "a");
      g.rect(x + bw - 1, y, 1, bh, "a");
    };
    for (let x = -3; x < w + 40; x += 58) {
      g.rectA(x + 7, c, 2, foot - c, "0", 0.2);
      beam(x, c, 7, foot - c);
      for (let y = 28; y < foot; y += 34) {
        g.pixel(x + 2, y, "t");
        g.pixel(x + 2, y + 1, "a");
      }
    }
    // A rack of saws under the card: a peg rail with a bow saw and a pit saw hanging.
    const ry = this.rackY();
    g.rectA(px + 4, ry + 3, w - px - 8, 2, "0", 0.25);
    beam(px + 2, ry, w - px - 4, 3);
    for (let x = px + 14, k = 0; x < w - 24; x += 34, k++) {
      g.rect(x, ry + 1, 2, 2, "a");
      if (k % 2 === 0) this.paintBowSaw(g, x, ry + 3);
      else this.paintPitSaw(g, x, ry + 3);
    }
    if (h >= SAW_MIN_H && !side) this.paintBench(g, Math.floor(w / 2), foot - 3);
    // Above the pond, where there is room: a window over the estuary; below
    // the floor, a spare cog leaning on the wall and sacks of meal.
    const above = top - (ry + 22);
    // On its side the window looks out beside the floor, where the wall left of it has room.
    const beside = left - px;
    const win = side
      ? (beside >= 46 && bottom - top >= 60 ? { x: px + Math.floor((beside - 30) / 2), y: top + 12, w: 30, h: 26 } : null)
      : above >= 40 ? { x: 16, y: ry + 22 + Math.round((above - 32) / 2), w: 30, h: 26 } : null;
    if (win) estuaryWindow(g, win.x, win.y, win.w, win.h);
    const below = foot - (h >= SAW_MIN_H && !side ? SAW_H : 0) - bottom;
    if (below >= 40) {
      spareCog(g, w - 34, foot - 3 - (h >= SAW_MIN_H ? 0 : 0));
      mealSacks(g, px + 10, foot - 2);
    }
    // The lantern hangs between the third and fourth saws.
    const lantern = { x: px + 14 + 34 * 2 + 17 - 3, y: ry + 24 };
    hangingLantern(g, lantern.x, lantern.y);
    // The light: daylight from the window (or the top left), the lantern's
    // warmth, the low corners in shade. Board by board, so the steps follow them.
    const sun = win ? { x: win.x + win.w / 2, y: win.y + win.h / 2 } : { x: px - 10, y: c };
    const reach = Math.hypot(w, foot - c);
    lightMap(g, 0, c, w, foot - c, MILL_LIGHT, (x, py) => {
      const y = y0 + Math.floor((py - y0) / 9) * 9 + 4;
      return 0.6 + 2.8 * falloff(x, y, sun.x, sun.y, reach * 0.85, 1.1) + 1.4 * falloff(x, y, lantern.x + 3, lantern.y + 6, 50, 0.8);
    }, 0.15);
    if (win) {
      // Ripples of light thrown up off the water, wavering across the boards.
      for (let k = 0; k < 9; k++) {
        const hsh = hash2(k, 59);
        const rx = win.x + win.w + 6 + (hsh % 60);
        const rw = 5 + ((hsh >>> 4) % 8);
        const yy = win.y + 2 + ((hsh >>> 8) % (win.h + 30));
        g.rectA(rx, yy, rw, 1, "5", 0.22);
        g.rectA(rx + 2, yy + 1, rw - 3, 1, "5", 0.14);
      }
      sunbeam(g, win.x + 4, win.y + win.h + 3, win.w - 8, Math.min(140, Math.max(20, foot - win.y - win.h - 3)), 0.55, "f", 0.08);
    }
    lightPool(g, lantern.x + 3, lantern.y + 7, 26, "g", 0.08);
    ceilingShade(g, c, 6);
    floorShade(g, foot, 6);
    edgeShade(g, c, foot - c);
    // Tarred timbers along the foot, dark enough for the status line to read on.
    g.rect(0, foot, w, h - foot, "1");
    g.rect(0, foot, w, 1, "0");
    g.rect(0, foot + 1, w, 1, "2");
    for (let y = foot + 9; y < h; y += 9) g.rect(0, y, w, 1, "0");
    for (let row = 0, y = foot + 2; y < h; row++, y += 9) {
      for (let x = (row * 19) % 37; x < w; x += 37) g.rect(x, y, 1, 7, "0");
      for (let x = (row * 11) % 29 + 6; x < w; x += 29) g.rect(x, y + 4, 4, 1, "2");
    }
  }

  /** A bow saw hanging from a peg: a bent wooden frame with the blade across its foot. */
  private paintBowSaw(g: Gfx, x: number, y: number): void {
    for (let k = 0; k < 12; k++) {
      const bx = x - 6 + k;
      const by = y + 2 + Math.round(Math.abs(k - 5.5) * 0.5);
      g.pixel(bx, by, "0");
      g.pixel(bx, by + 1, "c");
    }
    g.rect(x - 6, y + 4, 1, 7, "c");
    g.rect(x + 5, y + 4, 1, 7, "c");
    g.rect(x - 6, y + 11, 12, 1, "u");
    for (let k = 0; k < 12; k += 2) g.pixel(x - 6 + k, y + 12, "t");
  }

  /** A pit saw: a long blade with a wooden handle across the top. */
  private paintPitSaw(g: Gfx, x: number, y: number): void {
    g.rect(x - 4, y + 1, 9, 2, "0");
    g.rect(x - 3, y + 1, 7, 1, "d");
    g.rect(x, y + 3, 2, 14, "0");
    g.rect(x, y + 3, 1, 14, "v");
    for (let k = 4; k < 17; k += 2) g.pixel(x + 2, y + k, "t");
  }

  /** The saw bench: a log on trestles half sawn into planks, with a stack of fresh boards beside it. */
  private paintBench(g: Gfx, cx: number, base: number): void {
    g.ellipse(cx + 6, base, 52, 3, "0", 0.25);
    // Trestles.
    for (const x of [cx - 34, cx + 10]) {
      for (let k = 0; k < 14; k++) {
        g.pixel(x + Math.round(k * 0.4), base - k, "0");
        g.pixel(x + 12 - Math.round(k * 0.4), base - k, "0");
        g.pixel(x + 1 + Math.round(k * 0.4), base - k, "c");
        g.pixel(x + 11 - Math.round(k * 0.4), base - k, "b");
      }
      g.rect(x + 3, base - 15, 7, 2, "0");
    }
    // The log: bark, and its sawn half showing pale planks.
    const ly = base - 26;
    g.rect(cx - 40, ly, 62, 12, "0");
    g.rect(cx - 39, ly + 1, 30, 10, "b");
    g.rect(cx - 39, ly + 1, 30, 2, "c");
    for (let x = cx - 37; x < cx - 10; x += 5) g.rect(x, ly + 4 + (x % 3), 3, 1, "a");
    for (let k = 0; k < 3; k++) {
      g.rect(cx - 8, ly + 1 + k * 3 + (k ? 1 : 0), 29, 2, k === 0 ? "e" : "d");
    }
    g.rect(cx - 8, ly + 1, 1, 10, "a");
    // The end grain, rings round a dark heart.
    g.ellipse(cx + 21, ly + 6, 2, 5, "0");
    g.ellipse(cx + 21, ly + 6, 1, 4, "d");
    g.pixel(cx + 21, ly + 6, "c");
    // The saw stuck in the cut.
    g.rect(cx - 9, ly - 10, 1, 13, "0");
    g.rect(cx - 10, ly - 10, 1, 13, "v");
    g.rect(cx - 13, ly - 12, 7, 2, "0");
    g.rect(cx - 12, ly - 12, 5, 1, "d");
    // Sawdust under it.
    for (let k = 0; k < 9; k++) g.pixel(cx - 12 + ((k * 7) % 9), base - 1 - (k % 2), k % 3 ? "e" : "f");
    // A stack of fresh boards.
    const sx = cx + 30;
    for (let k = 0; k < 4; k++) {
      const y = base - 4 - k * 4;
      g.rect(sx, y, 26, 4, "0");
      g.rect(sx + 1, y + 1, 24, 2, k % 2 ? "d" : "e");
      g.rect(sx + 1, y + 1, 24, 1, "f");
    }
  }

  /**
   * The pond basin and its stone dam, the timber frame round the floor and
   * the floor planks under the flumes, with the rocks. Painted once per
   * floor.
   */
  private paintFloor(g: Gfx, v: View, geo: Geo): void {
    const p = v.puzzle;
    const { S } = geo;
    const fx = geo.x;
    const fy = geo.y;
    const fw = p.cols * S;
    const fh = p.rows * S;
    const left = fx - FRAME;
    const width = fw + 2 * FRAME;
    // The pond: deep water, lighter towards the dam where it shallows.
    const py = geo.pondY;
    const ph = fy - FRAME - py;
    g.rect(left, py, width, ph, "0");
    g.rect(left + 1, py + 1, width - 2, ph - 1, "3");
    g.rect(left + 1, py + 1, width - 2, 2, "2");
    for (let k = 0; k < Math.floor(width * ph / 90); k++) {
      const hsh = hash2(k, 77);
      g.rect(left + 2 + (hsh % (width - 8)), py + 4 + ((hsh >>> 8) % Math.max(1, ph - 6)), 3 + ((hsh >>> 4) % 4), 1, "4");
    }
    // The timber frame: beams along each side, lit along the top and left, and pegged.
    const beam = (x: number, y: number, bw: number, bh: number) => {
      g.rect(x, y, bw, bh, "0");
      g.rect(x + 1, y + 1, bw - 2, bh - 2, "c");
      g.rect(x + 1, y + 1, bw - 2, 1, "d");
      g.rect(x + 1, y + 1, 1, bh - 2, "d");
      g.rect(x + 1, y + bh - 2, bw - 2, 1, "b");
    };
    beam(left, fy + fh, width, FRAME);
    beam(left, fy - FRAME, FRAME, fh + 2 * FRAME);
    beam(fx + fw, fy - FRAME, FRAME, fh + 2 * FRAME);
    // The dam between pond and floor: dressed stone, with the sluice's gap.
    const sx = fx + p.sluice * S;
    const { tw, c0 } = trough(S);
    for (let x = left; x < left + width; x += 8) {
      const bw = Math.min(8, left + width - x);
      g.rect(x, fy - FRAME, bw, FRAME, "0");
      g.rect(x + 1, fy - FRAME + 1, bw - 1, FRAME - 2, hash2(x, 9) % 4 ? "8" : "9");
      g.rect(x + 1, fy - FRAME + 1, bw - 1, 1, "7");
    }
    // The sluice: a channel through the dam, water running down it into the flume below.
    g.rect(sx + c0, fy - FRAME, tw, FRAME, "0");
    g.rect(sx + c0 + 1, fy - FRAME, tw - 2, FRAME, "4");
    g.rect(sx + c0 + 1, fy - FRAME, 1, FRAME, "5");
    // Floor planks under the flumes, a square each, calm in tone.
    for (let i = 0; i < p.cols * p.rows; i++) {
      const x = fx + (i % p.cols) * S;
      const y = fy + Math.floor(i / p.cols) * S;
      const hsh = hash2(i, 31);
      if (isRock(p, i)) {
        // A rock comes up through a hole in the boards: wet stone round it.
        g.rect(x, y, S, S, "9");
        g.rect(x + 1, y + 1, S - 2, S - 2, "2");
        for (let k = 0; k < 3; k++) g.rect(x + 2 + ((hsh >>> (k * 3)) % (S - 6)), y + 3 + k * Math.floor(S / 3), 3, 1, "9");
        continue;
      }
      // Dark, well-trodden boards, so the pale flumes stand out on them.
      const tone: PaletteKey = hsh % 3 === 0 ? "b" : "a";
      const board = Math.floor(S / 3);
      for (let b = 0; b < 3; b++) {
        const by = y + b * board;
        const bh = b === 2 ? S - 2 * board : board;
        g.rect(x, by, S, bh, tone);
        g.rect(x, by, S, 1, tone === "a" ? "b" : "c");
        if ((hsh >>> (b * 4)) % 3 === 0) g.rect(x + 3 + ((hsh >>> (b * 5)) % (S - 10)), by + Math.floor(bh / 2), 4, 1, tone === "a" ? "b" : "a");
      }
      g.rect(x, y + S - 1, S, 1, "0");
      g.rect(x + S - 1, y, 1, S, "0");
      // Nail pairs at the joists.
      g.pixel(x + 2, y + 2, "t");
      g.pixel(x + 2, y + S - 3, "t");
    }
    // The frame's shadow on the floor's top row and down its left side.
    g.rectA(fx, fy, fw, 2, "0", 0.3);
    g.rectA(fx, fy + 2, 2, fh - 2, "0", 0.2);
  }

  /** Glints drifting across the pond, and the sluice gate raised over its channel. */
  private drawPond(g: Gfx, v: View, geo: Geo): void {
    const p = v.puzzle;
    const { S } = geo;
    const left = geo.x - FRAME;
    const width = p.cols * S + 2 * FRAME;
    const ph = geo.y - FRAME - geo.pondY;
    for (let k = 0; k < Math.max(3, Math.floor(width / 30)); k++) {
      const hsh = hash2(k, 4);
      const x = left + 3 + ((hsh % width) + Math.floor(this.time * (2 + (k % 3)))) % (width - 8);
      const y = geo.pondY + 3 + ((hsh >>> 8) % Math.max(1, ph - 5));
      g.rect(x, y, 2 + (k % 2), 1, Math.floor(this.time * 2 + k) % 3 ? "5" : "6");
    }
    // The gate: a plank lifted in iron guides over the sluice.
    const { tw, c0 } = trough(S);
    const gx = geo.x + p.sluice * S + c0 - 2;
    const gy = geo.y - FRAME - 7;
    g.rect(gx, gy - 2, 2, 9, "0");
    g.rect(gx + tw + 2, gy - 2, 2, 9, "0");
    g.rect(gx + 1, gy - 2, 1, 9, "t");
    g.rect(gx + tw + 2, gy - 2, 1, 9, "u");
    g.rect(gx + 1, gy, tw + 2, 4, "0");
    g.rect(gx + 2, gy + 1, tw, 2, "d");
    g.rect(gx + 2, gy + 1, tw, 1, "e");
    // Foam where the water drops in.
    const f = Math.floor(this.time * 4) % 2;
    g.pixel(gx + 3 + f, geo.y - FRAME + 1, "6");
    g.pixel(gx + tw - f, geo.y - FRAME + 2, "5");
  }

  /** Where an open end on `side` of square `i` meets the square's edge. */
  private endXY(i: number, side: number, geo: Geo, cols: number): Point {
    const at = this.cellXY(i, geo, cols);
    const h = geo.S / 2;
    return { x: at.x + h + [0, h, 0, -h][side]!, y: at.y + h + [-h, 0, h, 0][side]! };
  }

  /** The flumes, wet or dry, with their wheels, pins, nails, spills and the water running along them. */
  private drawFlumes(g: Gfx, v: View, geo: Geo): void {
    const p = v.puzzle;
    const { S } = geo;
    const live = v === this.s;
    const shown = live ? this.shown : null;
    const fast = this.party ? 2 : 1;
    const r = wheelRadius(S);
    for (let i = 0; i < v.tiles.length; i++) {
      const at = this.cellXY(i, geo, p.cols);
      if (isRock(p, i)) {
        g.ellipse(at.x + S / 2 + 2, at.y + S - 3, S * 0.36, 2, "0", 0.3);
        g.sprite(`tm_rock_${S}`, at.x, at.y);
        continue;
      }
      const wet = shown ? shown[i] === 1 : true;
      let mask = v.tiles[i]!;
      let lift = 0;
      const tt = live ? this.turning.get(i) : undefined;
      if (tt) {
        if (tt.t < TURN_T / 2) mask = tt.from;
        lift = Math.round(Math.sin((tt.t / TURN_T) * Math.PI) * 2);
      }
      const pop = live ? this.pops.get(i) : undefined;
      if (pop !== undefined) lift = Math.max(lift, Math.round(Math.sin((pop / 0.35) * Math.PI) * 2));
      const name = `tm_${wet ? "wet" : "flume"}_${S}_${mask}`;
      g.sprite(name, at.x + 1, at.y + 1 + lift, { variant: "shadow", alpha: lift ? 0.35 : 0.2 });
      g.sprite(name, at.x, at.y - lift);
      if (wet && !isWheel(mask)) this.drawRipples(g, at.x, at.y - lift, S, mask, i);
      if (isWheel(mask)) {
        const spin = wet ? Math.floor(this.time * 8 * fast + i) % WHEEL_FRAMES : 0;
        g.sprite(`tm_wheel_${S}_${spin}`, at.x + S / 2 - r, at.y + S / 2 - r - lift);
        if (p.stone === i) this.drawGrindstone(g, v, at.x + S / 2, at.y + S / 2 - lift, r, wet, i);
      }
      if (p.nailed.includes(i)) this.drawNails(g, at.x, at.y - lift, S);
      else if (v.pins.includes(i)) this.drawPin(g, at.x, at.y - lift, S);
    }
    // Spilling ends: water lapping over the trough's rim.
    if (live) {
      for (const l of this.spills) {
        const e = this.endXY(l.cell, l.side, geo, p.cols);
        const on = Math.floor(this.time * 4 + l.cell) % 2;
        const dx = [0, 1, 0, -1][l.side]!;
        const dy = [-1, 0, 1, 0][l.side]!;
        g.pixel(e.x - dx - (dy ? 1 : 0), e.y - dy - (dx ? 1 : 0), on ? "5" : "6");
        g.pixel(e.x - dx + (dy ? 1 : 0) * on, e.y - dy + (dx ? 1 : 0) * on, "5");
      }
    }
  }

  /**
   * The grindstone on its wheel's axle: a solid grey disc over the hub, a
   * notch going round with the wheel, sparks once it has turned first.
   */
  private drawGrindstone(g: Gfx, v: View, cx: number, cy: number, r: number, wet: boolean, i: number): void {
    const rs = Math.max(3, Math.round(r * 0.6));
    g.ellipse(cx, cy, rs + 1, rs + 1, "0");
    g.ellipse(cx, cy, rs, rs, "8");
    g.ellipse(cx - 1, cy - 1, rs - 1, rs - 1, "7");
    g.ellipse(cx, cy, rs - 2, rs - 2, "8");
    g.pixel(cx, cy, "0");
    // The notch on its rim goes round while the water turns the wheel.
    const a = wet ? this.time * 6 : 0;
    g.pixel(Math.round(cx + Math.cos(a) * (rs - 1)), Math.round(cy + Math.sin(a) * (rs - 1)), "9");
    const won = v === this.s ? sharpened(this.s) : this.party !== null && this.party.won;
    if (won && wet && Math.floor(this.time * 5 + i) % 3 === 0) {
      g.pixel(cx + rs + 1, cy - rs, "g");
      g.pixel(cx + rs + 2, cy - rs - 2, "f");
    }
  }

  /** Light catching the water as it runs along a flume's arms. */
  private drawRipples(g: Gfx, x: number, y: number, S: number, mask: number, i: number): void {
    const { tw, c0 } = trough(S);
    const mid = c0 + Math.floor(tw / 2);
    const len = S / 2;
    for (let k = 0; k < 4; k++) {
      if (!(mask & SIDES[k]!)) continue;
      const t = (this.time * 10 + hash2(i, k) % 7) % len;
      const d = Math.floor(t);
      const px = x + mid + [0, 1, 0, -1][k]! * d + (k % 2 === 0 ? (hash2(i, k) % 2 ? 1 : -2) : 0);
      const py = y + mid + [-1, 0, 1, 0][k]! * d + (k % 2 === 1 ? (hash2(i, k) % 2 ? 1 : -2) : 0);
      g.pixel(px, py, "5");
    }
  }

  /** Iron nails in the corners of a flume that can't be turned. */
  private drawNails(g: Gfx, x: number, y: number, S: number): void {
    for (const [nx, ny] of [[2, 2], [S - 4, 2], [2, S - 4], [S - 4, S - 4]] as const) {
      g.rect(x + nx, y + ny, 2, 2, "0");
      g.pixel(x + nx, y + ny, "v");
    }
  }

  /** Brass brackets in the corners of a flume the player pinned. */
  private drawPin(g: Gfx, x: number, y: number, S: number): void {
    const L = 4;
    for (const [cx, cy, sx, sy] of [[1, 1, 1, 1], [S - 2, 1, -1, 1], [1, S - 2, 1, -1], [S - 2, S - 2, -1, -1]] as const) {
      for (let k = 0; k < L; k++) {
        g.pixel(x + cx + sx * k, y + cy, k === 0 ? "f" : "g");
        g.pixel(x + cx, y + cy + sy * k, k === 0 ? "f" : "g");
        g.pixel(x + cx + sx * k, y + cy + sy, "h");
        g.pixel(x + cx + sx, y + cy + sy * k, "h");
      }
    }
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
      cardThanks(g, x, y + 5, t(p!.who), t("Fine straight boards! Thank you!"), w, h);
      cardHeart(g, x + w - 14, y + 15, this.time);
      return;
    }
    g.sprite("tm_sign", x + 3, signY(y, h, 8));
    cardAsk(g, x, y, w, t(puzzle.who), t(puzzle.ask), h);
    cardPay(g, x + w, y, h, puzzle.reward, (n, k) => (n === 1 ? 13 : 8 + k * 11), undefined, w);
  }

  private drawInfo(g: Gfx): void {
    const y = g.h - FOOT + 6;
    const s = this.s;
    let text: string;
    let color: PaletteKey = "f";
    if (this.party) text = t("The saws are singing!");
    else if (this.note) {
      text = this.note.text;
      color = this.note.warn ? "k" : "f";
    } else if (s.solved < 1 && s.history.length === 0) text = t("Tap a flume to turn it");
    else if (s.puzzle.stone !== undefined && s.first === undefined) text = t("A grindstone! Turn its wheel first");
    else {
      const { turning, all } = wheelCount(s);
      text = this.spills.length ? t("Wheels {n}/{all}   Spilling {spills}", { n: turning, all, spills: this.spills.length }) : t("Wheels turning {n}/{all}", { n: turning, all });
    }
    if (text) drawInfo(g, this.frame, text, y, 3, undefined, color);
  }
}

/** Light in the mill: deep shade in the corners, daylight from the window, warm by the lantern. */
const MILL_LIGHT: readonly Wash[] = [["0", 0.36], ["0", 0.22], ["0", 0.1], ["0", 0], ["g", 0.08]];

/** A window over the estuary: sky, a far shore and bright water, in a deep timber reveal. */
function estuaryWindow(g: Gfx, x: number, y: number, w: number, h: number): void {
  g.rectA(x + w + 2, y + 2, 3, h + 2, "0", 0.3);
  g.rect(x - 2, y - 2, w + 4, h + 4, "0");
  g.rect(x - 1, y - 1, w + 2, h + 2, "c");
  g.rect(x - 1, y - 1, w + 2, 1, "d");
  g.rect(x, y, w, h, "5");
  g.rect(x, y, w, 4, "4");
  // The far shore and the bright water.
  g.rect(x, y + 10, w, 3, "o");
  g.rect(x, y + 10, w, 1, "p");
  g.rect(x, y + 13, w, h - 13, "4");
  for (let k = 0; k < 5; k++) g.rect(x + 2 + ((k * 11) % (w - 6)), y + 15 + k * 2, 4, 1, k % 2 ? "6" : "5");
  // Glazing bars, the reveal's shade inside its top and left, and the sill.
  g.rect(x + Math.floor(w / 2), y, 1, h, "b");
  g.rect(x, y + Math.floor(h / 2), w, 1, "b");
  g.rectA(x, y, w, 2, "0", 0.3);
  g.rectA(x, y + 2, 2, h - 2, "0", 0.3);
  g.rect(x - 4, y + h + 1, w + 8, 3, "0");
  g.rect(x - 3, y + h + 1, w + 6, 1, "e");
  g.rect(x - 3, y + h + 2, w + 6, 1, "d");
}

/** A lantern hung from the saw rack on a short chain. */
function hangingLantern(g: Gfx, x: number, y: number): void {
  for (let k = 0; k < 6; k += 2) g.pixel(x + 3, y - 7 + k, "t");
  g.rect(x + 1, y - 1, 5, 1, "0");
  g.rect(x, y, 7, 2, "0");
  g.rect(x + 1, y + 2, 5, 7, "0");
  g.rect(x + 2, y + 3, 3, 5, "g");
  g.pixel(x + 2, y + 3, "6");
  g.rect(x + 3, y + 4, 1, 3, "f");
  g.rect(x, y + 9, 7, 2, "0");
  g.rectA(x + 7, y + 3, 2, 9, "0", 0.3);
}

/** A spare wooden cog for the wheel, leaning on the wall: a rim of teeth round spokes. */
function spareCog(g: Gfx, x: number, base: number): void {
  const r = 13;
  const cx = x + r;
  const cy = base - r;
  g.ellipse(cx + 4, base, r + 2, 2, "0", 0.35);
  g.ellipse(cx + 3, cy + 3, r + 2, r + 2, "0", 0.25);
  for (let k = 0; k < 12; k++) {
    const a = (k / 12) * Math.PI * 2;
    const tx = Math.round(cx + Math.cos(a) * (r + 1));
    const ty = Math.round(cy + Math.sin(a) * (r + 1));
    g.rect(tx - 2, ty - 2, 4, 4, "0");
    g.rect(tx - 1, ty - 1, 2, 2, "d");
  }
  g.ellipse(cx, cy, r, r, "0");
  g.ellipse(cx, cy, r - 1, r - 1, "c");
  g.ellipse(cx - 1, cy - 1, r - 3, r - 3, "d");
  g.ellipse(cx, cy, r - 4, r - 4, "0");
  g.ellipse(cx, cy, r - 5, r - 5, "a");
  for (const [dx, dy] of [[1, 0], [0, 1], [0.7, 0.7], [0.7, -0.7]] as const) {
    for (let t = -(r - 5); t <= r - 5; t++) g.pixel(Math.round(cx + dx * t), Math.round(cy + dy * t), "c");
  }
  g.ellipse(cx, cy, 2, 2, "0");
  g.pixel(cx, cy, "t");
}

/** Sacks of meal slumped against the wall, one tied, one open with a scoop. */
function mealSacks(g: Gfx, x: number, base: number): void {
  footShadow(g, x + 14, base, 16, 0.35);
  for (const [sx, hh] of [[0, 16], [14, 13]] as const) {
    g.ellipse(x + sx + 7, base - hh / 2, 8, hh / 2 + 1, "0");
    g.ellipse(x + sx + 7, base - hh / 2, 7, hh / 2, "d");
    g.ellipse(x + sx + 5, base - hh / 2 - 2, 3, hh / 2 - 3, "e");
    g.rect(x + sx + 9, base - hh + 3, 1, hh - 5, "c");
    g.rect(x + sx + 3, base - hh / 2, 6, 1, "i");
  }
  g.rect(x + 5, base - 19, 5, 3, "0");
  g.rect(x + 6, base - 18, 3, 1, "c");
  // Meal spilling from the open one.
  g.rect(x + 17, base - 14, 7, 2, "f");
  g.rect(x + 20, base - 16, 5, 2, "0");
  g.rect(x + 21, base - 15, 3, 1, "u");
}
