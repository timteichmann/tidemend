// SPDX-FileCopyrightText: 2026 Tim Teichmann
// SPDX-License-Identifier: AGPL-3.0-only
/**
 * Orchard screen: basket cards on top, the match-3 board in the middle and a
 * little legend below.
 *
 * The rules live in logic.ts and resolve a whole move (all cascades)
 * instantly. This scene keeps its own "view" of the board and replays the
 * move step by step: swap slide, pops, falling tiles, specials going off,
 * produce flying into baskets. Resource counters and basket progress lag
 * behind until the flying icons arrive, so what you see always catches up
 * with the real state.
 */
import { t } from "../../engine/i18n";
import { msg } from "../../engine/i18n";
import type { Game } from "../../core/game";
import { audio } from "../../engine/audio";
import type { Bundle, ResourceId } from "../../core/resources";
import { contentX, type Point } from "../../engine/display";
import { LINE_H, upTo, wrapText } from "../../engine/font";
import { Critters, isTap } from "../../art/critters";
import { CalmClock, Particles, chance, clamp01, easeInOut, easeInQuad, easeOutBack, lerp, pickOne, rand, sway, wind, wobble, shakeOffset } from "../../engine/fx";
import type { Gfx } from "../../engine/gfx";
import type { PaletteKey } from "../../engine/palette";
import { hash2 } from "../../engine/rng";
import { getSprite, spriteImage } from "../../engine/sprites";
import { Layer } from "../../engine/layer";
import { falloff, footShadow, lightMap, type Wash } from "../backdrop";
import { leafBall } from "../props";
import {
  BASKET_SLOTS, COLS, KIND_DEFS, ROWS, TASK_DEFS, adjacent, findMove, fixed, goalSprite, isTask, newOrchard, parseOrchard, spriteFor, trySwap, xy,
  type Basket, type Goal, type Kind, type Task, type Want, type MoveResult, type OrchardState, type Step, type Tile,
} from "./logic";
import "./sprites";
import { loadTrade } from "../stage";
import { recordFind } from "../finds";
import { FindLabel, LIVELY, flyerPos, stepFlyers, type Flyer } from "../rewards";
import { payRow, slipHead, slipSlide, slipThanks, SLIP_WANTS } from "../card";
import { MIN_PLAY, drawSide, drawSideNote, sideSlips, type Rect } from "../frame";
import { TradeScene } from "../tradeScene";

const CELL = 22;
/** The dark foot along the bottom, where the signboard and the info text sit. */
export const FOOT_H = 66;
/** Pointer travel (px) that turns a press into a swipe. */
const SWIPE = 6;
/** Seconds without input before a valid swap wiggles as a hint. */
const HINT_AFTER = 6;
const SWAP_TIME = 0.16;
/** Glints a picked golden apple bursts into. */
const GOLDEN_FX: PaletteKey[] = ["g", "f", "h", "6"];
const TOP_RESOURCES: ResourceId[] = ["fruit", "herbs"];
const BRAMBLE_FX: PaletteKey[] = ["k", "j", "o", "p"];
const STONE_FX: PaletteKey[] = ["7", "8", "9"];
const TASK_FX: Record<Task, PaletteKey[]> = { bee: ["g", "f", "a"], sun: ["g", "f", "h"], bramble: BRAMBLE_FX, stone: STONE_FX };

const goalFx = (g: Goal): PaletteKey[] => (isTask(g) ? TASK_FX[g] : KIND_FX[g]);
/** How much a want counts on the progress bar: a task weighs as much as the produce it stands in for. */
const weight = (w: Want, n: number) => (isTask(w.kind) ? TASK_DEFS[w.kind].worth * n : n);

/** Juice colours per kind: highlight, base, shadow. */
const KIND_FX: Record<Kind, PaletteKey[]> = {
  apple: ["k", "i", "j"],
  pear: ["f", "g", "h"],
  plum: ["k", "l", "m"],
  mint: ["q", "p", "o"],
  chamomile: ["6", "s", "g"],
  lavender: ["5", "4", "3"],
};

/** A tile as drawn: it may still be travelling from an offset back to its cell. */
interface VTile {
  tile: Tile;
  ox: number;
  oy: number;
  t: number;
  dur: number;
  delay: number;
  ease: "fall" | "slide";
  arc: number;
  /** Squash softly on arrival. */
  land: boolean;
}

/** A tile popping: flashes white, shrinks and bursts into particles. */
interface Pop {
  tile: Tile;
  x: number;
  y: number;
  t: number;
  delay: number;
  fire: () => void;
  fired: boolean;
}

interface OrchardFlyer extends Flyer {
  scale?: number;
  /** Sparkle colours left behind in flight. */
  trail?: PaletteKey[];
  flipX?: boolean;
}

interface CellAnim {
  t: number;
  dur: number;
  amount: number;
  flash?: number;
}

/** A basket card that is being delivered: waits for its produce, thanks, hops away. */
interface CardAnim {
  old: Basket;
  reward: Bundle;
  /** Negative while waiting for the move to finish and the last produce to land. */
  t: number;
  armed: boolean;
}

interface Nudge {
  dx: number;
  dy: number;
  t: number;
  dur: number;
}

/** The signboard (which lines make a bee and a sunbeam): upright, and standing beside the board on a screen on its side. */
const SIGN = { w: 64, h: 45 };
const SIGN_TALL = { w: 46, h: 78 };

export class OrchardScene extends TradeScene<OrchardState> {
  private time = 0;
  private calm = new CalmClock();
  /**
   * The hint's beat: steps 15 times a second like the calm clock, but steady (the motion setting
   * doesn't hold back a hint), so its wiggle changes the picture on calm steps only (see loop.ts).
   */
  private beat = new CalmClock(true);
  private bx = 0;
  private by = 0;

  private downAt: Point | null = null;
  private downCell: number | null = null;
  private swiped = false;
  private selected: number | null = null;

  // ---- visual-only state ----
  private view: (VTile | null)[] = [];
  private timers: { at: number; fn: () => void }[] = [];
  private pops: Pop[] = [];
  /** "Golden apple!", rising from where one was picked. */
  private findLabel = new FindLabel();
  private fx = new Particles();
  /** Hares and butterflies in the meadow, when it is tapped (art/critters.ts). */
  private critters = new Critters(() => ({ left: this.board.play.x, right: this.board.w }));
  private flyers: OrchardFlyer[] = [];
  private anims = new Map<number, CellAnim>();
  private nudges = new Map<number, Nudge>();
  private cards = new Map<number, CardAnim>();
  /** Produce still flying to a basket, per `${slot}:${kind}`; cards show their count minus these. */
  private pendingWant = new Map<string, number>();
  private pendingSlot = new Map<number, number>();
  private cardBump = new Map<number, number>();
  private shake = 0;
  private idle = 0;
  private phases: number[] = Array.from({ length: COLS * ROWS }, () => rand(0, Math.PI * 2));
  private tufts: { x: number; y: number; c: PaletteKey; h: number }[] = [];
  /** Static parts, painted once (see engine/layer.ts). */
  private backLayer = new Layer();
  /** Top of the dark foot (the screen's foot in landscape, which has none). */
  private footTop = 0;
  /** A board square's size: smaller only where a landscape screen is too short for 22. */
  private cell = CELL;
  /** The signboard's top-left: in the play area's terms on its side, on the screen's foot strip upright. */
  private sign: Point = { x: 0, y: 0 };
  private boardLayer = new Layer();

  constructor(game: Game) {
    super(game, "orchard", loadTrade(game, "orchard", parseOrchard, newOrchard), TOP_RESOURCES, LIVELY);
  }

  enter(): void {
    super.enter();
    // Produce drops onto the board when the orchard opens, bottom rows first.
    this.view = this.s.tiles.map((tile, i) => {
      const { x, y } = xy(i);
      return { tile, ox: 0, oy: -(ROWS + 1) * this.cell * 0.5 - (ROWS - y) * 4, t: 0, dur: 0.42, delay: (ROWS - 1 - y) * 0.05 + x * 0.02, ease: "fall", arc: 0, land: true };
    });
  }

  protected frameSpec(): [number, number, number] {
    return [19, 52, FOOT_H];
  }

  /** Zoomed as far as the smallest screen's room fits (see TradeScene.zoom). */
  protected boardSize(): { w: number; h: number } {
    return MIN_PLAY;
  }

  protected layout(): void {
    const { w, h } = this.board;
    const extra = h - 320;
    if (this.frame.landscape) {
      this.layoutSide();
      this.resetButtons();
      this.scatterTufts(w, h);
      return;
    }
    this.cell = CELL;
    this.bx = Math.floor((w - COLS * this.cell) / 2);
    this.footTop = h - FOOT_H;
    this.by = Math.min(76 + Math.floor(extra / 2), this.footTop - 2 - ROWS * this.cell);
    this.sign = { x: Math.round(this.toScreen({ x: this.bx, y: 0 }).x), y: this.frame.h - FOOT_H + 5 };
    this.resetButtons();
    this.scatterTufts(w, h);
  }

  /**
   * Landscape: the baskets are slips in the side column every trade has (see
   * frame.ts), and the board stands on the meadow right of it, as big as
   * fits, with the signboard at its left. No foot.
   */
  private layoutSide(): void {
    const { h, play, top } = this.board;
    // From the sign's side to the board's first square: a gap and the tray's rim.
    const gap = 12;
    this.cell = Math.max(14, Math.min(CELL, Math.floor((h - top - 12) / ROWS), Math.floor((play.w - SIGN_TALL.w - gap - 12) / COLS)));
    const bh = ROWS * this.cell;
    const x = play.x + Math.floor((play.w - (SIGN_TALL.w + gap + COLS * this.cell + 4)) / 2);
    this.bx = x + SIGN_TALL.w + gap;
    this.by = top + 4 + Math.floor((h - top - 4 - bh) / 2);
    this.sign = { x, y: this.by + Math.floor((bh - SIGN_TALL.h) / 2) };
    this.footTop = h;
  }

  private scatterTufts(w: number, h: number): void {
    // Grass tufts and wild flowers for the meadow backdrop.
    this.tufts = Array.from({ length: Math.floor((w * h) / 260) }, () => ({
      x: Math.floor(rand(0, w)), y: Math.floor(rand(18, h)), c: chance(0.06) ? pickOne<PaletteKey>(["k", "6", "g", "5"]) : chance(0.5) ? "o" : "p", h: chance(0.5) ? 2 : 3,
    }));
  }

  // ---- geometry ----

  private cellAt(p: Point): number | null {
    const x = Math.floor((p.x - this.bx) / this.cell);
    const y = Math.floor((p.y - this.by) / this.cell);
    if (x < 0 || y < 0 || x >= COLS || y >= ROWS) return null;
    return y * COLS + x;
  }

  // ---- for the lesson (see lesson.ts) ----

  /** Cell `i` on the screen. */
  lessonCell(i: number): Rect {
    const p = this.cellPos(i);
    return this.screenRect({ x: p.x, y: p.y, w: this.cell, h: this.cell });
  }

  /** Basket card `slot` on the screen. */
  lessonCard(slot: number): Rect {
    return this.cardRect(slot);
  }

  /** Open grass: not the board, the cards, the legend or the top bar. */
  private onMeadow(p: Point): boolean {
    const m = 5;
    const bw = COLS * this.cell;
    const F = this.board;
    if (p.y < (F.landscape ? F.top + 2 : this.cardRect(0).y + this.cardRect(0).h + 2) || p.x < F.play.x) return false;
    if (p.x >= this.bx - m && p.x < this.bx + bw + m && p.y >= this.by - m && p.y < this.by + ROWS * this.cell + m) return false;
    const { x: x0, y: y0 } = this.sign;
    const size = F.landscape ? SIGN_TALL : SIGN;
    if (!F.landscape) p = this.toScreen(p);
    return !(p.x >= x0 - 2 && p.x < x0 + size.w + 2 && p.y >= y0 - 2 && p.y < y0 + size.h - 3);
  }

  private cellPos(i: number): Point {
    return { x: this.bx + (i % COLS) * this.cell, y: this.by + Math.floor(i / COLS) * this.cell };
  }

  private cellCenter(i: number): Point {
    const p = this.cellPos(i);
    return { x: p.x + this.cell / 2, y: p.y + this.cell / 2 };
  }

  /** A basket card's box on the screen (never zoomed). */
  private cardRect(slot: number): Rect {
    if (this.frame.landscape) return sideSlips(this.frame, BASKET_SLOTS)[slot]!;
    return { x: contentX(this.game.display.w) + 4 + slot * 58, y: 19, w: 56, h: 52 };
  }

  /** The basket a card currently shows (the old one while it is being delivered). */
  private shownBasket(slot: number): Basket | undefined {
    const c = this.cards.get(slot);
    return c && c.t < 0.6 ? c.old : this.s.baskets[slot];
  }

  /** Where the `k`th of `n` wants sits on a card, on the screen. */
  private wantPos(slot: number, k: number, n: number): Point {
    const r = this.cardRect(slot);
    if (this.frame.landscape) return { x: r.x + 13 + k * 32, y: r.y + SLIP_WANTS + 7 };
    const step = n === 3 ? 17 : 22;
    // A row under the name's descenders (the y of "Ivy").
    return { x: Math.round(r.x + r.w / 2 + (k - (n - 1) / 2) * step), y: r.y + 19 };
  }

  private shownHave(slot: number, kind: Goal, have: number): number {
    return have - (this.pendingWant.get(`${slot}:${kind}`) ?? 0);
  }

  // ---- input ----

  private get busy(): boolean {
    return this.timers.length > 0 || this.view.some((v) => v && v.t < v.delay + v.dur) || this.nudges.size > 0;
  }

  pointerDown(p: Point): void {
    this.idle = 0;
    if (this.ui.down(p)) return;
    p = this.toBoard(p);
    this.downAt = p;
    this.swiped = false;
    this.downCell = this.cellAt(p);
  }

  pointerMove(p: Point): void {
    this.ui.move(p);
    p = this.toBoard(p);
    if (!this.downAt || this.downCell === null || this.swiped) return;
    const dx = p.x - this.downAt.x;
    const dy = p.y - this.downAt.y;
    if (Math.max(Math.abs(dx), Math.abs(dy)) < SWIPE) return;
    this.swiped = true;
    const { x, y } = xy(this.downCell);
    const [nx, ny] = Math.abs(dx) > Math.abs(dy) ? [x + Math.sign(dx), y] : [x, y + Math.sign(dy)];
    if (nx < 0 || ny < 0 || nx >= COLS || ny >= ROWS) return;
    this.swap(this.downCell, ny * COLS + nx);
  }

  pointerUp(p: Point): void {
    this.idle = 0;
    if (this.ui.up(p)) return;
    p = this.toBoard(p);
    const i = this.downCell;
    if (!this.swiped && i !== null && this.cellAt(p) === i) this.tapCell(i);
    else if (i === null && isTap(this.downAt, p) && this.cardAt(p) !== null) this.focusCard(this.cardAt(p)!);
    else if (i === null && isTap(this.downAt, p) && this.onMeadow(p)) {
      this.critters.play(chance(0.25) ? "butterfly" : "hare", p.x, p.y);
    }
    this.pointerCancel();
  }

  pointerCancel(): void {
    this.ui.cancel();
    this.downAt = null;
    this.downCell = null;
    this.swiped = false;
  }

  private tapCell(i: number): void {
    if (this.busy) return;
    if (this.selected !== null && this.selected !== i && adjacent(this.selected, i)) {
      this.swap(this.selected, i);
      return;
    }
    this.selected = this.selected === i ? null : i;
    if (this.selected !== null) {
      this.squash(i, 0.3, 0.08);
      audio.sfx("tick");
    }
  }

  /** The basket card at `p` in the play area's terms. */
  private cardAt(p: Point): number | null {
    p = this.toScreen(p);
    for (let slot = 0; slot < BASKET_SLOTS; slot++) {
      const r = this.cardRect(slot);
      if (p.x >= r.x && p.x < r.x + r.w && p.y >= r.y && p.y < r.y + r.h) return slot;
    }
    return null;
  }

  /** Cleared produce fills this basket first. */
  private focusCard(slot: number): void {
    if (this.s.focus === slot) return;
    this.s.focus = slot;
    this.cardBump.set(slot, 0.12);
    audio.sfx("tick");
    this.persist();
  }

  // ---- playing a move ----

  private at(delay: number, fn: () => void): void {
    this.timers.push({ at: delay, fn });
  }

  private place(i: number, tile: Tile, o: Partial<VTile> = {}): void {
    this.view[i] = { tile, ox: 0, oy: 0, t: 0, dur: 0, delay: 0, ease: "slide", arc: 0, land: false, ...o };
  }

  private swap(a: number, b: number): void {
    if (this.busy) return;
    this.selected = null;
    this.idle = 0;
    const va = this.view[a];
    const vb = this.view[b];
    if (!va || !vb) return;
    // Remember the cards before the rules replace delivered baskets.
    const before = this.s.baskets.map((bk) => ({ ...bk, wants: bk.wants.map((w) => ({ ...w })) }));
    const res = trySwap(this.s, a, b);
    const pa = this.cellPos(a);
    const pb = this.cellPos(b);
    if (!res) {
      // Not a match: slide halfway over and back with a little shrug (brambles and stones only shiver).
      const stuck = fixed(va.tile) || fixed(vb.tile);
      const k = stuck ? 0.25 : 1;
      if (!fixed(va.tile)) this.nudges.set(a, { dx: (pb.x - pa.x) * k, dy: (pb.y - pa.y) * k, t: 0, dur: 0.32 });
      if (!fixed(vb.tile)) this.nudges.set(b, { dx: (pa.x - pb.x) * k, dy: (pa.y - pb.y) * k, t: 0, dur: 0.32 });
      for (const i of [a, b]) if (fixed(this.view[i]!.tile)) this.squash(i, 0.25, 0.06);
      audio.sfx("invalid");
      return;
    }
    audio.sfx("slide");
    this.place(b, va.tile, { ox: pa.x - pb.x, oy: pa.y - pb.y, dur: SWAP_TIME });
    this.place(a, vb.tile, { ox: pb.x - pa.x, oy: pb.y - pa.y, dur: SWAP_TIME });
    for (const d of res.deliveries) {
      const old = before[d.slot]!;
      old.wants.forEach((w) => (w.have = w.n));
      // Paid right away (and saved); the counters catch up when the icons land.
      const got = this.game.grant(d.reward);
      this.cards.set(d.slot, { old, reward: got, t: -1, armed: false });
      this.rewards.hold(got);
    }
    // A golden apple picked: paid now too (not a finished puzzle), flown in when it pops.
    if (res.golden) recordFind(this.game, "golden", res.steps.reduce((n, st) => n + st.picked.length, 0));
    const golden = res.golden ? this.game.grant(res.golden, false) : null;
    if (golden) this.rewards.hold(golden);
    // Every collected tile is "in flight" until it lands, so cards don't fill up early.
    for (const step of res.steps) {
      for (const c of step.cleared) {
        if (c.basket < 0) continue;
        this.addPending(c.basket, c.tile.kind);
      }
      for (const c of step.tasks) if (c.basket >= 0) this.addPending(c.basket, c.task);
    }
    this.persist();
    this.play(res, golden);
  }

  private addPending(slot: number, goal: Goal): void {
    const key = `${slot}:${goal}`;
    this.pendingWant.set(key, (this.pendingWant.get(key) ?? 0) + 1);
    this.pendingSlot.set(slot, (this.pendingSlot.get(slot) ?? 0) + 1);
  }

  private play(res: MoveResult, golden: Bundle | null): void {
    let t = SWAP_TIME;
    res.steps.forEach((step, k) => {
      const popDur = this.popDelays(step);
      this.at(t, () => this.popStep(step, k, step.picked.length ? golden : null));
      t += popDur + 0.2;
      this.at(t, () => this.fallStep(step));
      t += this.fallTime(step) + 0.03;
    });
    this.at(t, () => {
      for (const c of this.cards.values()) c.armed = true;
      // Sprouting cells keep their old produce until their turn comes.
      const later = new Set(res.sprouted);
      if (res.shuffle) this.shuffle(res.shuffle, later);
      else this.sync(later);
      this.sproutIn(res.sprouted);
    });
  }

  /** How long after a step starts each cleared tile pops: bees and sunbeams sweep across. */
  private popDelays(step: Step): number {
    let max = 0;
    for (const c of step.cleared) max = Math.max(max, this.popDelay(step, c.i));
    return max;
  }

  private popDelay(step: Step, i: number): number {
    const p = xy(i);
    let d = Infinity;
    for (const e of step.effects) {
      const q = xy(e.at);
      if (e.type === "row" && q.y === p.y) d = Math.min(d, Math.abs(q.x - p.x) * 0.04);
      else if (e.type === "col" && q.x === p.x) d = Math.min(d, Math.abs(q.y - p.y) * 0.04);
      else if (e.type === "sun" && (i === e.at || e.cells.includes(i))) d = Math.min(d, 0.1 + Math.hypot(q.x - p.x, q.y - p.y) * 0.025);
    }
    return d === Infinity ? 0 : d;
  }

  private popStep(step: Step, k: number, golden: Bundle | null): void {
    // One chime per cascade step, climbing as the chain goes on.
    audio.sfx("match", Math.min(6, k));
    if (step.effects.some((e) => e.type === "sun")) audio.sfx("ping", 4);
    const centres: Point[] = [];
    for (const c of step.cleared) {
      const v = this.view[c.i];
      const tile = v?.tile ?? c.tile;
      const { x, y } = this.cellCenter(c.i);
      centres.push({ x, y });
      this.view[c.i] = null;
      this.anims.delete(c.i);
      const slot = c.basket;
      this.pops.push({
        tile, x, y, t: 0, delay: this.popDelay(step, c.i), fired: false,
        fire: () => {
          const fx = KIND_FX[tile.kind];
          this.fx.burst(x, y, 6 + Math.min(4, k * 2), 40 + k * 6, { g: 110, drag: 0.1, size: 2, life: 0.45 }, tile.special === "sun" ? ["g", "f", "h"] : fx);
          this.fx.burst(x, y - 2, 2, 18, { life: 0.4, twinkle: true, drag: 0.05 }, ["6"]);
          if (slot >= 0) this.sendToBasket(tile.kind, slot, { x, y });
        },
      });
    }
    for (const e of step.effects) {
      const from = this.cellCenter(e.at);
      if (e.type === "row" || e.type === "col") {
        // The bee zips off both ways along its line.
        for (const dir of [-1, 1]) {
          const to = e.type === "row"
            ? { x: dir < 0 ? this.bx - 12 : this.bx + COLS * this.cell + 12, y: from.y }
            : { x: from.x, y: dir < 0 ? this.by - 12 : this.by + ROWS * this.cell + 12 };
          const dist = Math.hypot(to.x - from.x, to.y - from.y);
          this.flyers.push({ sprite: "or_bee", from, to, t: 0, dur: dist / 550, arc: 0, delay: 0, trail: ["g", "6", "f"], flipX: dir > 0 });
        }
        this.ring(from.x, from.y, 10, "g");
      } else if (e.type === "sun") {
        // Sunbeam: rays reach out to every tile it clears.
        this.ring(from.x, from.y, 16, "g");
        this.shake = Math.max(this.shake, e.target === "all" ? 0.1 : 0.05);
        for (const c of e.cells) {
          const to = this.cellCenter(c);
          const n = Math.ceil(Math.hypot(to.x - from.x, to.y - from.y) / 5);
          for (let m = 1; m <= n; m++) {
            const f = m / n;
            this.fx.add({ x: lerp(from.x, to.x, f), y: lerp(from.y, to.y, f), life: 0.12 + f * 0.2, color: m % 2 ? "g" : "f", twinkle: m % 3 === 0 });
          }
        }
      }
    }
    for (const c of step.picked) {
      // Picked: the golden apple flashes, bursts into glints and its pay flies up.
      const { x, y } = this.cellCenter(c.i);
      const tile = this.view[c.i]?.tile ?? c.tile;
      this.view[c.i] = null;
      this.anims.delete(c.i);
      this.pops.push({
        tile, x, y, t: 0, delay: 0.12, fired: false,
        fire: () => {
          audio.sfx("ping", 5);
          this.ring(x, y, 16, "g");
          this.fx.burst(x, y, 16, 60, { g: 90, drag: 0.08, size: 2, life: 0.6 }, GOLDEN_FX);
          this.fx.burst(x, y - 2, 8, 30, { life: 0.8, twinkle: true, drag: 0.05 }, ["6", "f"]);
          // Labels and pay go from the play area (zoomed or not) to the screen.
          const s = this.toScreen({ x, y });
          this.findLabel.say(t("Golden apple!"), s.x, s.y - 14 * this.zoom);
          if (golden) {
            this.rewards.fly(golden, s.x, s.y);
            audio.sfx("reward");
          }
        },
      });
    }
    for (const c of step.tasks) {
      if (c.basket < 0) continue;
      this.at(this.popDelay(step, c.i) + 0.05, () => this.sendToBasket(c.task, c.basket, this.cellCenter(c.i)));
    }
    for (const c of step.cut) {
      // Snip: the bramble falls away in bits and the produce underneath wakes up.
      this.at(this.popDelay(step, c.i), () => {
        this.place(c.i, c.tile);
        this.squash(c.i, 0.35, 0.14, 0.06);
        audio.sfx("pick");
        const { x, y } = this.cellCenter(c.i);
        this.fx.burst(x, y, 9, 45, { g: 120, drag: 0.08, life: 0.5 }, BRAMBLE_FX);
      });
    }
    for (const c of step.chipped) {
      this.at(this.popDelay(step, c.i), () => {
        const { x, y } = this.cellCenter(c.i);
        audio.sfx("drop");
        this.fx.burst(x, y + 2, c.tile ? 5 : 12, c.tile ? 35 : 55, { g: 140, drag: 0.08, size: 2, life: 0.45 }, STONE_FX);
        if (c.tile) {
          this.place(c.i, c.tile);
          this.squash(c.i, 0.25, 0.1, 0.05);
        } else {
          // Broken: the stone crumbles away and the gap is filled by the fall.
          const v = this.view[c.i];
          this.view[c.i] = null;
          if (v) this.pops.push({ tile: v.tile, x, y, t: 0, delay: 0, fired: true, fire: () => {} });
          this.shake = Math.max(this.shake, 0.04);
        }
      });
    }
    for (const c of step.created) {
      // The new special appears where the line was made, with a sparkle.
      this.at(0.14, () => {
        this.place(c.i, c.tile);
        this.squash(c.i, 0.4, 0.15, 0.1);
        audio.sfx("ping", 2);
        const { x, y } = this.cellCenter(c.i);
        this.ring(x, y, 12, "6");
        this.fx.burst(x, y, 8, 30, { life: 0.6, twinkle: true, drag: 0.05 }, ["6", "g", "f"]);
      });
    }
    if (k >= 1 && centres.length) {
      const cx = centres.reduce((a, p) => a + p.x, 0) / centres.length;
      const cy = Math.min(...centres.map((p) => p.y));
      const s = this.toScreen({ x: cx, y: cy - 6 });
      this.rewards.floaters.say(`x${k + 1}`, s.x, s.y, k >= 2 ? "g" : "6", 2);
      if (k >= 3) this.shake = Math.max(this.shake, 0.06);
    }
  }

  private fallTime(step: Step): number {
    let max = 0;
    for (const f of step.falls) {
      const { x, y } = xy(f.i);
      max = Math.max(max, this.fallDelay(x) + this.fallDur(y - f.from));
    }
    return max;
  }

  private fallDelay(x: number): number {
    return x * 0.012;
  }

  private fallDur(rows: number): number {
    return 0.1 + Math.sqrt(rows) * 0.085;
  }

  private fallStep(step: Step): void {
    // Lift every moving tile first: a cell can be both a source and a destination.
    for (const f of step.falls) if (f.from >= 0) this.view[f.from * COLS + (f.i % COLS)] = null;
    for (const f of step.falls) {
      const { x, y } = xy(f.i);
      const rows = y - f.from;
      this.place(f.i, f.tile, { oy: -rows * this.cell, dur: this.fallDur(rows), delay: this.fallDelay(x), ease: "fall", land: true });
    }
  }

  /** Make the view match the rules exactly (after a move or a shuffle). */
  private sync(skip: ReadonlySet<number> = new Set()): void {
    this.s.tiles.forEach((tile, i) => {
      if (this.view[i]?.tile !== tile && !skip.has(i)) this.place(i, tile);
    });
  }

  /** Brambles creep over produce and stones thump down, after a delivery. */
  private sproutIn(cells: number[]): void {
    cells.forEach((i, k) => {
      const tile = this.s.tiles[i]!;
      if (tile.stone) {
        this.at(0.25 + k * 0.12, () => {
          // The stone drops onto the produce, which pops away as it lands.
          const old = this.view[i];
          const fall = 0.28;
          this.place(i, tile, { oy: -this.cell * 2, dur: fall, ease: "fall", land: true });
          const { x, y } = this.cellCenter(i);
          const thud = () => {
            audio.sfx("drop");
            this.fx.burst(x, y + 6, 8, 35, { g: 80, drag: 0.1, life: 0.4 }, ["e", "d", ...STONE_FX]);
            this.shake = Math.max(this.shake, 0.04);
          };
          if (old && !fixed(old.tile)) this.pops.push({ tile: old.tile, x, y, t: 0, delay: fall, fired: false, fire: thud });
          else this.at(fall, thud);
        });
      } else {
        this.at(0.25 + k * 0.12, () => {
          this.place(i, tile);
          this.squash(i, 0.4, 0.16, 0.08);
          audio.sfx("pick");
          const { x, y } = this.cellCenter(i);
          this.fx.burst(x, y, 6, 25, { g: 40, drag: 0.08, life: 0.5 }, BRAMBLE_FX);
        });
      }
    });
  }

  private shuffle(perm: number[], skip: ReadonlySet<number>): void {
    this.game.toasts.show(t("No moves left - shuffling"));
    audio.sfx("slide");
    perm.forEach((from, to) => {
      if (skip.has(to)) return;
      const a = this.cellPos(from);
      const b = this.cellPos(to);
      this.place(to, this.s.tiles[to]!, { ox: a.x - b.x, oy: a.y - b.y, dur: 0.55, delay: rand(0, 0.12), arc: 10, land: true });
    });
  }

  private sendToBasket(goal: Goal, slot: number, from: Point): void {
    const key = `${slot}:${goal}`;
    const settle = () => {
      this.pendingWant.set(key, (this.pendingWant.get(key) ?? 1) - 1);
      this.pendingSlot.set(slot, (this.pendingSlot.get(slot) ?? 1) - 1);
    };
    const basket = this.shownBasket(slot);
    const k = basket ? basket.wants.findIndex((w) => w.kind === goal) : -1;
    if (!basket || k < 0) return settle();
    const to = this.toBoard(this.wantPos(slot, k, basket.wants.length));
    this.flyers.push({
      sprite: goalSprite(goal), from, to, t: 0, dur: 0.42 + rand(0, 0.08), arc: 16 + rand(0, 10), delay: rand(0.02, 0.1), scale: 1,
      land: () => {
        settle();
        this.cardBump.set(slot, 0.12);
        this.fx.burst(to.x, to.y, 3, 25, { g: 60, life: 0.3 }, goalFx(goal));
      },
    });
  }

  /** Expanding ring of sparkles. */
  private ring(x: number, y: number, r: number, color: PaletteKey): void {
    for (let k = 0; k < 14; k++) {
      const a = (k / 14) * Math.PI * 2;
      this.fx.add({ x, y, vx: Math.cos(a) * r * 5, vy: Math.sin(a) * r * 5, drag: 0.001, life: 0.2, color });
    }
  }

  private squash(i: number, dur: number, amount: number, flash?: number): void {
    this.anims.set(i, { t: 0, dur, amount, flash });
  }

  // ---- frame ----

  update(dt: number): void {
    // Background animation steps on the calm clock (see engine/fx.ts).
    this.calm.tick(dt);
    this.time = this.calm.t;
    // Counted on the beat: the hint's wiggle, timed by it, then steps with the calm clock.
    this.idle += this.beat.tick(dt);
    this.shake = Math.max(0, this.shake - dt);

    const due = this.timers.filter((tm) => (tm.at -= dt) <= 0);
    this.timers = this.timers.filter((tm) => tm.at > 0);
    for (const tm of due) tm.fn();

    this.view.forEach((v, i) => {
      if (!v || v.t >= v.delay + v.dur) return;
      v.t += dt;
      if (v.t >= v.delay + v.dur && v.land) {
        this.squash(i, 0.3, 0.12);
        if (v.oy < -this.cell * 1.5) {
          const { x, y } = this.cellCenter(i);
          this.fx.add({ x: x - 4, y: y + 8, vx: -12, vy: -6, drag: 0.05, life: 0.25, color: "e" });
          this.fx.add({ x: x + 4, y: y + 8, vx: 12, vy: -6, drag: 0.05, life: 0.25, color: "e" });
        }
      }
    });
    for (const [k, n] of this.nudges) {
      n.t += dt;
      if (n.t >= n.dur) {
        this.nudges.delete(k);
        this.squash(k, 0.25, 0.08);
      }
    }
    for (const p of this.pops) {
      if (p.delay > 0) p.delay -= dt;
      else {
        if (!p.fired) {
          p.fired = true;
          p.fire();
        }
        p.t += dt;
      }
    }
    this.pops = this.pops.filter((p) => p.t < 0.2);
    for (const [k, a] of this.anims) {
      a.t += dt;
      if (a.t > a.dur) this.anims.delete(k);
    }
    for (const [k, v] of this.cardBump) (v - dt <= 0 ? this.cardBump.delete(k) : this.cardBump.set(k, v - dt));
    for (const [slot, c] of this.cards) {
      if (c.t < 0) {
        if (c.armed && (this.pendingSlot.get(slot) ?? 0) <= 0) {
          c.t = 0;
          const r = this.cardRect(slot);
          this.fx.burst(r.x + r.w / 2, r.y + 20, 12, 55, { g: 80, size: 2 }, ["g", "k", "6", "p"]);
          const s = this.toScreen({ x: r.x + r.w / 2, y: r.y + 30 });
          this.rewards.fly(c.reward, s.x, s.y);
          audio.sfx("reward");
        }
        continue;
      }
      c.t += dt;
      if (c.t > 1.1) this.cards.delete(slot);
    }
    this.rewards.update(dt);
    this.flyers = stepFlyers(this.flyers, dt, (f) => {
      if (!f.trail || !chance(0.7)) return;
      const p = flyerPos(f);
      this.fx.add({ x: p.x + rand(-1, 1), y: p.y + rand(-1, 1), vy: rand(-4, 4), life: 0.3, color: pickOne(f.trail), twinkle: chance(0.3) });
    });
    this.fx.update(dt, this.time);
    this.critters.update(dt);
    this.ambient(dt);
    this.findLabel.update(dt);
    // The golden apple twinkles now and then where it hangs (on the calm clock, like the other sparkles).
    const gi = this.view.findIndex((v) => v?.tile.golden && v.t >= v.dur);
    if (gi >= 0 && chance(dt * 2.5)) {
      const { x, y } = this.cellCenter(gi);
      this.fx.add({ x: x + rand(-7, 7), y: y + rand(-8, 5), vy: -4, life: 0.5, color: pickOne<PaletteKey>(["6", "f"]), twinkle: true, calm: true });
    }
  }

  /** Little bits of life: sparkles on specials, leaves and petals on the wind. */
  private ambient(dt: number): void {
    this.view.forEach((v, i) => {
      // Per second, so a fast screen doesn't sparkle more.
      if (!v?.tile.special || v.t < v.delay + v.dur || !chance(dt * (v.tile.special === "sun" ? 1.2 : 0.6))) return;
      const p = this.cellPos(i);
      this.fx.add({ x: p.x + rand(2, this.cell - 2), y: p.y + rand(2, this.cell - 6), vy: -6, life: 0.6, twinkle: true, color: pickOne(["6", "g"]), calm: true });
    });
    if (chance(dt * (0.15 + wind(this.time) * 0.3))) {
      const { h } = this.board;
      const petal = chance(0.35);
      this.fx.add({
        x: this.board.play.x - 2, y: rand(20, h - 10), vx: rand(10, 18), vy: rand(-2, 3), g: 1.5, windy: 22, life: 14,
        color: petal ? pickOne<PaletteKey>(["k", "6"]) : pickOne<PaletteKey>(["p", "o", "q"]), size: petal ? 1 : 2, calm: true,
      });
    }
  }

  draw(g: Gfx): void {
    const sh = shakeOffset(this.shake, 8);
    const sv = shakeOffset(this.shake, 6, 1);
    if (sh || sv) {
      g.ctx.save();
      g.ctx.translate(sh, sv);
    }
    this.zoomed(g, (bg) => {
      this.drawBackdrop(bg);
      this.drawBoard(bg);
    });
    if (!this.board.landscape) this.drawSign(g);
    this.zoomed(g, (bg) => this.critters.draw(bg));
    // The baskets and the words about them are the screen's own size, however far the meadow is zoomed.
    drawSide(g, this.frame);
    for (let i = 0; i < BASKET_SLOTS; i++) this.drawCard(g, i);
    this.drawInfo(g);
    this.zoomed(g, (bg) => {
      this.fx.draw(bg);
      // Beside the board the sign stands in the way of the petals on the wind: over them, to keep its words clear.
      if (this.board.landscape) this.drawSign(bg);
      for (const f of this.flyers) this.drawFlyer(bg, f);
    });
    this.rewards.drawIcons(g);
    if (sh || sv) g.ctx.restore();

    this.drawTopBar(g);
    this.rewards.drawFloaters(g);
    this.findLabel.draw(g, this.bx * this.zoom, (this.bx + COLS * this.cell) * this.zoom);
    this.ui.draw(g);
  }

  private drawFlyer(g: Gfx, f: OrchardFlyer): void {
    if (f.delay > 0) return;
    const { x, y } = flyerPos(f);
    const stretch = 1 + Math.sin(clamp01(f.t) * Math.PI) * 0.05;
    g.sprite(f.sprite, x, y, { center: true, sx: 1 / stretch, sy: stretch, flipX: f.flipX, scale: f.scale });
  }

  private drawBackdrop(g: Gfx): void {
    // Soft mown stripes (cached), then swaying tufts of grass.
    // Soft mown stripes, dappled shade from the trees overhead, clover, and the board's shadow (cached).
    const bw = COLS * this.cell;
    const bh = ROWS * this.cell;
    this.backLayer.draw(g, `${this.bx},${this.by},${this.footTop},${this.cell}`, (lg) => {
      lg.clear("n");
      for (let y = 18; y < lg.h; y += 24) lg.rectA(0, y, lg.w, 12, "o", 0.25);
      // Patches of lusher and sunnier grass.
      for (let n = 0; n < 14; n++) {
        const hsh = hash2(n, 71);
        lg.ellipse(hsh % lg.w, 18 + ((hsh >>> 8) % (lg.h - 18)), 12 + (hsh >>> 4) % 14, 5 + (hsh >>> 12) % 5, (hsh >>> 3) % 2 ? "p" : "1", 0.12);
      }
      // Windfalls and leaves the trees have dropped.
      for (let n = 0; n < 10; n++) {
        const hsh = hash2(n, 83);
        const x = hsh % lg.w;
        const y = 18 + ((hsh >>> 8) % (lg.h - 18));
        if (x > this.bx - 8 && x < this.bx + bw + 8 && y > this.by - 8 && y < this.by + bh + 8) continue;
        if (n % 3 === 0) {
          lg.rectA(x + 1, y + 2, 3, 1, "0", 0.3);
          lg.rect(x, y, 3, 2, "i");
          lg.pixel(x, y, "k");
          lg.pixel(x + 1, y - 1, "a");
        } else {
          lg.pixel(x, y, n % 2 ? "q" : "h");
          lg.pixel(x + 1, y, n % 2 ? "p" : "g");
        }
      }
      for (let n = 0; n < 140; n++) {
        const x = hash2(n, 1) % lg.w;
        const y = 18 + (hash2(n, 2) % (lg.h - 18));
        if (n % 4 === 0) {
          // A clover leaf, lit on top.
          lg.pixel(x, y, "p");
          lg.pixel(x - 1, y + 1, "o");
          lg.pixel(x + 1, y + 1, "o");
        } else {
          lg.pixel(x, y, "o");
          lg.pixel(x + 1, y - 1, "o");
        }
      }
      // Apple trees where tall screens leave room above the board and below
      // the signboard, with bee skeps and baskets between them; on short
      // screens just a skep and a basket in the grass where they fit.
      const above = this.by - 8 - 64;
      const below = this.footTop - (this.by + bh + 8);
      const rows: [number, number][] = [];
      if (above >= 130) rows.push([64 + 8 + Math.round((above - 56) * 0.55), 3]);
      if (above >= 56) rows.push([this.by - 10, 1]);
      if (below >= 64) rows.push([this.footTop - 6 - Math.floor((below - 64) / 3), 2]);
      // Dappled light: shade pooled on the ground under the trees (and the
      // orchard's trees just off screen), sun breaking through between them.
      const shade = [
        ...rows.flatMap(([base, seed]) => treeSpots(lg.w, seed).map((t) => ({ x: t.x + 8, y: base - 4, r: t.r * 2.4 }))),
        { x: -6, y: 40, r: 50 }, { x: lg.w + 4, y: 70, r: 56 }, { x: -10, y: lg.h - 60, r: 60 }, { x: lg.w + 8, y: lg.h - 20, r: 52 },
      ];
      const sun = Array.from({ length: Math.round((lg.w * lg.h) / 2400) }, (_, n) => {
        const hsh = hash2(n, 191);
        return { x: hsh % lg.w, y: 18 + ((hsh >>> 8) % (lg.h - 18)), r: 10 + ((hsh >>> 4) % 14) };
      });
      lightMap(lg, 0, 18, lg.w, lg.h - 18, DAPPLE, (x, y) => {
        let l = 1.9;
        for (const p of sun) l += 1.3 * falloff(x, y, p.x, p.y, p.r, 0.6);
        for (const t of shade) l -= 2.2 * falloff(x, y, t.x, t.y, t.r, 0.5);
        return l;
      });
      for (const [base, seed] of rows) this.paintTrees(lg, base, seed);
      if (above >= 18 && above < 56) this.paintClutter(lg, this.by - 6, 1);
      if (below >= 18 && below < 64) this.paintClutter(lg, this.footTop - 4, 2);
      // The board's shadow falls down and to the right.
      lg.rectA(this.bx - 1, this.by + bh + 4, bw + 8, 3, "0", 0.28);
      lg.rectA(this.bx + bw + 4, this.by - 1, 3, bh + 5, "0", 0.28);
      // The dark foot: a bare earth path along the bottom, the grass fringing its top edge.
      const f = this.footTop;
      lg.rect(0, f, lg.w, lg.h - f, "b");
      for (let n = 0; n < Math.round((lg.w * (lg.h - f)) / 90); n++) {
        const hsh = hash2(n, 131);
        lg.pixel(hsh % lg.w, f + 4 + ((hsh >>> 8) % (lg.h - f - 4)), (hsh >>> 4) % 3 ? "a" : "c");
      }
      for (let x = 0; x < lg.w; x++) {
        const hsh = hash2(x, 137);
        lg.rect(x, f, 1, 1 + (hsh % 3 === 0 ? 1 : 0), hsh % 2 ? "n" : "o");
      }
      lg.rectA(0, f + 1, lg.w, 4, "0", 0.25);
    });
    const left = this.board.play.x;
    for (const t of this.tufts) {
      if (t.y >= this.footTop || t.x < left) continue;
      const s = sway(this.time, t.x, 1);
      if (t.c === "o" || t.c === "p") {
        if (t.h <= 2) g.rect(t.x, t.y - 1, 1, 2, t.c);
        else if (s === 0) g.rect(t.x, t.y - 2, 1, 3, t.c);
        else {
          // Upright, a tuft is one line; leaning, its top is a second one.
          g.pixel(t.x, t.y, t.c);
          g.rect(t.x + s, t.y - 2, 1, 2, t.c);
        }
      } else {
        g.pixel(t.x + s, t.y - 1, t.c);
        g.pixel(t.x, t.y, "o");
      }
    }
  }

  /**
   * A row of apple trees standing on `base`, each casting its shadow down
   * and to the right, with a bee skep, a basket of windfalls or a ladder in
   * the gaps.
   */
  private paintTrees(g: Gfx, base: number, seed: number): void {
    const n = Math.max(2, Math.floor(g.w / 52));
    const step = g.w / n;
    // Between the trees of the front rows: skeps and baskets of windfalls.
    for (let k = 0; k < n - 1 && seed < 3; k++) {
      const gx = Math.round(step * (k + 1)) - 6;
      if ((k + seed) % 2) beeSkep(g, gx, base);
      else appleBasket(g, gx, base);
    }
    for (const [k, { x, r }] of treeSpots(g.w, seed).entries()) {
      const top = base - 14 - r * 2 + 4;
      g.ellipse(x + 8, base + 1, r + 4, 4, "0", 0.3);
      // Trunk, lit on its left.
      g.rect(x - 2, base - 16, 5, 16, "0");
      g.rect(x - 1, base - 16, 3, 16, "b");
      g.rect(x - 1, base - 16, 1, 16, "c");
      g.rect(x - 3, base - 1, 7, 1, "a");
      // Canopy: shaded like the town's tree crowns, lit to the top left.
      const cy = top + r;
      g.ellipse(x, cy + 1, r + 1, r - 2, "0");
      leafBall(g, x, cy, r, r - 3, k + seed * 7);
      for (let j = 0; j < 12; j++) {
        const v = hash2(k * 13 + j, seed);
        const ax = x - r + 3 + (v % (2 * r - 6));
        const ay = cy - r + 6 + ((v >>> 8) % (2 * r - 12));
        if ((ax - x) ** 2 / (r - 2) ** 2 + (ay - cy) ** 2 / (r - 5) ** 2 > 1) continue;
        if (j % 3 === 0) {
          g.rect(ax, ay, 2, 2, "i");
          g.pixel(ax, ay, "k");
        } else g.pixel(ax, ay, j % 2 ? "n" : "q");
      }
      // A ladder left against the first tree of the top row.
      if (k === 0 && seed === 1) ladder(g, x + 6, base, 26);
    }
  }

  /** A skep and a basket of windfalls in the grass at `base`, for screens too short for trees. */
  private paintClutter(g: Gfx, base: number, seed: number): void {
    if (seed === 1) beeSkep(g, 8, base);
    else appleBasket(g, g.w - 22, base);
  }

  private drawTopBar(g: Gfx): void {
    this.rewards.drawTopBar(g, msg("Orchard"), "g");
  }

  private drawCard(g: Gfx, slot: number): void {
    const anim = this.cards.get(slot);
    const r = this.cardRect(slot);
    // While delivering: the old card fills up, thanks you and hops away, then a new one drops in.
    let basket = this.s.baskets[slot];
    let dy = 0;
    let thanks = false;
    if (anim && anim.t < 0) {
      basket = anim.old;
    } else if (anim) {
      if (anim.t < 0.6) {
        basket = anim.old;
        thanks = true;
        dy = anim.t < 0.45 ? -Math.round(Math.sin(clamp01(anim.t / 0.2) * Math.PI) * 4) : Math.round(easeInQuad((anim.t - 0.45) / 0.15) * -70);
      } else {
        dy = Math.round((1 - easeOutBack(clamp01((anim.t - 0.6) / 0.5))) * -70);
      }
    }
    if (!basket) return;
    const bump = this.cardBump.has(slot) ? -1 : 0;
    if (this.frame.landscape) return this.drawSlip(g, slot, basket, thanks, bump, anim ? slipSlide(anim.t, r.w) : 0);
    const y = r.y + dy + bump;
    if (dy === 0) g.shadow(r.x, r.y, r.w, r.h);
    if (slot === this.s.focus && !thanks) this.drawSelection(g, r.x - 2, y - 1, r.w + 4, r.h + 3, "g");
    const done = this.progress(slot, basket);
    const full = done >= 1;
    g.panel(r.x, y, r.w, r.h, thanks ? "p" : full ? "q" : "f", thanks || full ? "n" : "a");
    g.text(basket.patron, r.x + r.w / 2, y + 2, "a", { align: "center" });
    if (thanks) {
      g.text(t("Thank"), r.x + r.w / 2, y + 14, "n", { align: "center" });
      g.text(t("you!"), r.x + r.w / 2, y + 24, "n", { align: "center" });
      g.sprite("ui_heart", r.x + r.w / 2, y + 40 + Math.round(Math.sin(this.time * 5)), { center: true });
      return;
    }
    const n = basket.wants.length;
    basket.wants.forEach((w, k) => {
      const c = this.wantPos(slot, k, n);
      const pw = n === 3 ? 17 : 20;
      const cy = c.y + dy + bump;
      g.panel(c.x - Math.floor(pw / 2), cy - 8, pw, 18, "e", "d", null);
      const left = w.n - Math.max(0, this.shownHave(slot, w.kind, w.have));
      this.drawGoal(g, w.kind, c.x, cy);
      // How many are still missing; a tick once there are enough.
      if (left <= 0) g.sprite("ui_check", c.x - 3, cy + 11);
      else g.text(String(left), c.x + 1, cy + 11, "a", { align: "center", small: true });
    });
    // The pay, centred; three items close up, then take the compact numerals, to stay on the card.
    const pay = payRow(basket.reward, r.w - 2);
    pay.draw(g, r.x + Math.floor((r.w - pay.w) / 2), y + 35);
    this.drawProgress(g, r.x + 6, y + 44, r.w - 12, done);
  }

  /** How full a basket is as shown, 0..1. */
  private progress(slot: number, basket: Basket): number {
    const total = basket.wants.reduce((a, w) => a + weight(w, w.n), 0);
    return clamp01(basket.wants.reduce((a, w) => a + weight(w, Math.max(0, this.shownHave(slot, w.kind, w.have))), 0) / total);
  }

  /** Woven progress bar `bw` wide: fills with each piece of produce that lands. */
  private drawProgress(g: Gfx, x: number, by: number, bw: number, done: number): void {
    const full = done >= 1;
    const fill = Math.round((bw - 2) * done);
    g.rect(x, by, bw, 5, "a");
    g.rect(x + 1, by + 1, bw - 2, 3, "c");
    for (let k = 0; k < bw - 2; k += 3) g.pixel(x + 1 + k, by + 1 + (k % 2), "b");
    if (fill > 0) {
      g.rect(x + 1, by + 1, fill, 3, full ? "g" : "p");
      g.rect(x + 1, by + 1, fill, 1, full ? "f" : "q");
      g.rect(x + 1, by + 3, fill, 1, full ? "h" : "o");
    }
  }

  /** A basket in the side column: who and the pay in a row, under it what is wanted, each with how many are missing, and the bar along the foot. */
  private drawSlip(g: Gfx, slot: number, basket: Basket, thanks: boolean, dy: number, slid: number): void {
    const r = this.cardRect(slot);
    const x = r.x - slid;
    const y = r.y + dy;
    if (!slid) g.shadow(r.x, r.y, r.w, r.h);
    const done = this.progress(slot, basket);
    const full = done >= 1;
    g.panel(x, y, r.w, r.h, thanks ? "p" : full ? "q" : "f", thanks || full ? "n" : "a");
    if (slot === this.s.focus && !thanks && !slid) this.drawSelection(g, r.x, y, r.w, r.h, "g");
    if (thanks) return slipThanks(g, x, y, r.w, basket.patron, t("Thank you!"), this.time);
    slipHead(g, x, y, r.w, basket.patron, basket.reward);
    basket.wants.forEach((w, k) => {
      const c = this.wantPos(slot, k, basket.wants.length);
      const cx = c.x - slid;
      const cy = c.y + dy;
      g.panel(cx - 8, cy - 7, 17, 15, "e", "d", null);
      this.drawGoal(g, w.kind, cx, cy);
      const left = w.n - Math.max(0, this.shownHave(slot, w.kind, w.have));
      if (left <= 0) g.sprite("ui_check", cx + 11, cy - 3);
      else g.text(String(left), cx + 11, cy - 3, "a");
    });
    this.drawProgress(g, x + 4, y + r.h - 6, r.w - 8, done);
  }

  /** A want's icon on a card: produce, or the thing a task is about. */
  private drawGoal(g: Gfx, goal: Goal, x: number, y: number): void {
    if (goal === "sun") g.sprite(Math.sin(this.time * 2) > 0 ? "or_sun" : "or_sun_2", x, y, { center: true });
    else g.sprite(goalSprite(goal), x, y + (goal === "bee" ? Math.round(Math.sin(this.time * 4)) : 0), { center: true });
  }

  private drawBoard(g: Gfx): void {
    const bw = COLS * this.cell;
    const bh = ROWS * this.cell;
    // The drop shadow is drawn live (translucent pixels stay exact that way); frame and tiles are cached.
    g.rectA(this.bx - 2, this.by - 1, bw + 6, bh + 6, "0", 0.35);
    this.boardLayer.draw(g, `${this.bx},${this.by},${this.cell}`, (lg) => {
      // A wooden tray: grain along its sides, lit on its top and left edges, in shade on the others.
      const fx = this.bx - 4;
      const fy = this.by - 4;
      const fw = bw + 8;
      const fh = bh + 8;
      lg.rect(fx, fy, fw, fh, "0");
      lg.rect(fx + 1, fy + 1, fw - 2, fh - 2, "c");
      lg.rect(fx + 1, fy + 1, fw - 2, 1, "e");
      lg.rect(fx + 1, fy + 1, 1, fh - 2, "e");
      lg.rect(fx + 2, fy + fh - 2, fw - 3, 1, "b");
      lg.rect(fx + fw - 2, fy + 2, 1, fh - 3, "b");
      for (let k = 6; k < fw - 6; k += 13) {
        lg.rect(fx + k, fy + 2, 5, 1, "d");
        lg.rect(fx + k + 4, fy + fh - 3, 5, 1, "b");
      }
      for (let k = 8; k < fh - 8; k += 15) {
        lg.rect(fx + 2, fy + k, 1, 5, "d");
        lg.rect(fx + fw - 3, fy + k + 6, 1, 5, "b");
      }
      lg.rect(this.bx - 1, this.by - 1, bw + 2, bh + 2, "a");
      for (let i = 0; i < COLS * ROWS; i++) {
        const p = this.cellPos(i);
        const light = ((i % COLS) + Math.floor(i / COLS)) % 2 === 0;
        // Each square a shallow straw-lined hollow: shade under its top and left lip, lit at its foot.
        lg.rect(p.x, p.y, this.cell, this.cell, light ? "f" : "e");
        lg.rect(p.x, p.y, this.cell, 1, light ? "e" : "d");
        lg.rect(p.x, p.y, 1, this.cell, light ? "e" : "d");
        lg.rect(p.x + 1, p.y + this.cell - 1, this.cell - 1, 1, light ? "6" : "f");
        lg.rect(p.x + this.cell - 1, p.y + 1, 1, this.cell - 1, light ? "6" : "f");
        // A wisp or two of straw.
        const hsh = hash2(i, 61);
        lg.rect(p.x + 3 + (hsh % 12), p.y + 4 + ((hsh >>> 5) % 13), 3, 1, light ? "e" : "d");
        if (hsh % 3 === 0) lg.pixel(p.x + 4 + ((hsh >>> 9) % 12), p.y + 3 + ((hsh >>> 13) % 14), light ? "e" : "d");
      }
    });
    if (this.selected !== null) {
      const p = this.cellPos(this.selected);
      this.drawSelection(g, p.x, p.y, this.cell, this.cell);
    }

    const hint = this.idle > HINT_AFTER && !this.busy ? findMove(this.s.tiles) : null;
    const hintPhase = (this.idle - HINT_AFTER) % 3;
    // Movable tiles first: falling produce slips behind brambles and stones.
    for (let pass = 0; pass < 2; pass++) for (let i = 0; i < COLS * ROWS; i++) {
      const v = this.view[i];
      if (!v || fixed(v.tile) !== (pass === 1)) continue;
      const p = this.cellPos(i);
      let x = p.x;
      let y = p.y;
      const moving = v.t < v.delay + v.dur;
      if (moving) {
        const k = clamp01((v.t - v.delay) / v.dur);
        const e = v.ease === "fall" ? easeInQuad(k) : easeInOut(k);
        x += v.ox * (1 - e);
        y += v.oy * (1 - e) - Math.sin(k * Math.PI) * v.arc;
      }
      const n = this.nudges.get(i);
      if (n) {
        const k = Math.sin(clamp01(n.t / n.dur) * Math.PI) * 0.4;
        x += n.dx * k;
        y += n.dy * k;
      }
      if (hint && hintPhase < 0.8 && (i === hint[0] || i === hint[1])) {
        const o = hint[0] === i ? hint[1] : hint[0];
        const w = Math.round(Math.sin((hintPhase / 0.8) * Math.PI * 3) * 1.2);
        x += Math.sign((o % COLS) - (i % COLS)) * w;
        y += Math.sign(Math.floor(o / COLS) - Math.floor(i / COLS)) * w;
      }
      this.drawTile(g, i, v.tile, Math.round(x), Math.round(y), moving);
    }

    for (const p of this.pops) {
      if (p.delay > 0) {
        this.drawTile(g, -1, p.tile, p.x - this.cell / 2, p.y - this.cell / 2, false);
        continue;
      }
      const name = this.tileSprite(p.tile);
      if (p.t < 0.07) g.sprite(name, p.x, p.y - 1, { center: true, variant: "white", scale: 1.1 });
      else g.sprite(name, p.x, p.y - 1, { center: true, variant: p.t < 0.1 ? "white" : "normal", scale: Math.max(0.1, 1 - (p.t - 0.07) / 0.13) });
    }
  }

  private tileSprite(t: Tile): string {
    if (t.special === "sun") return Math.sin(this.time * 2) > 0 ? "or_sun" : "or_sun_2";
    return spriteFor(t);
  }

  private drawTile(g: Gfx, i: number, t: Tile, x: number, y: number, moving: boolean): void {
    const cx = x + this.cell / 2;
    const a = i >= 0 ? this.anims.get(i) : undefined;
    let [sx, sy] = a ? wobble(a.t / a.dur, a.amount) : [1, 1];
    // Idle life: now and then a tile rises a pixel, each on its own beat.
    if (!a && !moving && i >= 0 && !fixed(t) && Math.sin(this.time * 0.8 + this.phases[i]!) > 0.96) sy = 1.06;
    const name = this.tileSprite(t);
    const top = y + 2;
    if (top < this.by - 1) {
      // Still dropping in above the board: draw only the part below the top edge.
      this.drawClipped(g, name, cx - 8, top);
      if (t.bramble) this.drawClipped(g, "or_bramble", cx - 8, top);
      return;
    }
    if (t.special || t.golden) {
      const pulse = 0.18 + Math.sin(this.time * 1.8 + (i % 7)) * 0.08;
      g.rectA(x + 2, y + 2, this.cell - 4, this.cell - 4, t.special === "sun" || t.golden ? "g" : "f", pulse);
    }
    if (!moving) g.ellipse(cx + 1, y + this.cell - 4, 6 * sx, 2, "0", 0.25);
    const flash = a?.flash !== undefined && a.t < a.flash;
    g.sprite(name, cx, y + this.cell / 2 - 1, { center: true, sx, sy, variant: flash ? "white" : "normal" });
    if (t.bramble) g.sprite("or_bramble", cx, y + this.cell / 2 - 1, { center: true, sx, sy, variant: flash ? "white" : "normal" });
    if (t.special === "row" || t.special === "col") {
      // The bee buzzes along the line it will clear.
      const w = Math.sin(this.time * 1.4 + i);
      const bx = t.special === "row" ? Math.round(w * 2.5) : 0;
      const by = t.special === "col" ? Math.round(w * 2.5) : Math.round(Math.sin(this.time * 4 + i) * 0.6);
      g.sprite("or_bee", x + 11 + bx, y + (t.special === "col" ? 6 : 1) + by, { flipX: t.special === "row" && Math.cos(this.time * 1.4 + i) > 0 });
    }
  }

  /** Draw a 16x16 sprite cropped at the board's top edge (canvas clipping is not available everywhere). */
  private drawClipped(g: Gfx, name: string, x: number, y: number): void {
    const cut = Math.round(this.by - 1 - y);
    const def = getSprite(name);
    if (cut >= def.h) return;
    g.ctx.drawImage(spriteImage(name), 0, cut, def.w, def.h - cut, Math.round(x), Math.round(y) + cut, def.w, def.h - cut);
  }

  /** Corner brackets that breathe in and out (selected tile, focused basket). */
  private drawSelection(g: Gfx, x: number, y: number, w: number, h: number, k: PaletteKey = "3"): void {
    const o = Math.sin(this.time * 3.5) > 0 ? 0 : 1;
    for (const [cx, cy, dx, dy] of [[x, y, 1, 1], [x + w - 1, y, -1, 1], [x, y + h - 1, 1, -1], [x + w - 1, y + h - 1, -1, -1]] as const) {
      const px = cx + dx * o;
      const py = cy + dy * o;
      g.rect(dx > 0 ? px : px - 3, py, 4, 1, k);
      g.rect(px, dy > 0 ? py : py - 3, 1, 4, k);
    }
  }

  /** Legend for the specials on a small signboard: on the foot under the board, or standing in the grass beside it. */
  private drawSign(g: Gfx): void {
    const { x: x0, y: y0 } = this.sign;
    const bob = Math.round(Math.sin(this.time * 1.8));
    const sun = Math.sin(this.time * 2) > 0 ? "or_sun" : "or_sun_2";
    if (this.board.landscape) {
      const { w, h } = SIGN_TALL;
      const cx = x0 + w / 2;
      g.rectA(x0 + 3, y0 + 3, w, h, "0", 0.3);
      g.panel(x0, y0, w, h, "d", "a", "e");
      g.rect(x0 + 2, y0 + h / 2, w - 4, 1, "c");
      g.sprite("or_bee", cx, y0 + 10 + bob, { center: true });
      g.text(t("4 in a"), cx, y0 + 18, "a", { align: "center" });
      g.text(t("row"), cx, y0 + 27, "a", { align: "center" });
      g.sprite(sun, cx, y0 + 49, { center: true });
      g.text(t("5 or L"), cx, y0 + 57, "a", { align: "center" });
      g.text(t("shape"), cx, y0 + 66, "a", { align: "center" });
      return;
    }
    g.rectA(x0 + 2, y0 + 44, 62, 2, "0", 0.3);
    g.panel(x0, y0, SIGN.w, SIGN.h, "d", "a", "e");
    g.rect(x0 + 2, y0 + 22, 60, 1, "c");
    g.sprite("or_bee", x0 + 5, y0 + 7 + bob);
    g.text(t("4 in a"), x0 + 20, y0 + 3, "a");
    g.text(t("row"), x0 + 20, y0 + 12, "a");
    g.sprite(sun, x0 + 10, y0 + 33, { center: true });
    g.text(t("5 or L"), x0 + 20, y0 + 25, "a");
    g.text(t("shape"), x0 + 20, y0 + 34, "a");
  }

  /** What the picked tile is, or how to play: beside the signboard, or in the side column. */
  private drawInfo(g: Gfx): void {
    const F = this.frame;
    const { x: x0, y: y0 } = this.sign;
    const tx = x0 + 70;
    const tw = F.side ? F.side.w - 10 : Math.round(this.toScreen({ x: this.bx + COLS * this.cell, y: 0 }).x) - tx;
    const ty = y0 - 1;
    const sel = this.selected !== null ? this.s.tiles[this.selected] : null;
    let lines: string[];
    if (sel?.stone) {
      lines = [t("Stone"), ...wrapText(sel.stone > 1 ? t("Match next to it or send a bee over. Two hits to break.") : t("Match next to it or send a bee over. One more hit to break."), tw)];
    } else if (sel?.bramble) {
      lines = [t("Bramble"), ...wrapText(t("Stuck fast. Line it up or send a bee to cut it free."), tw)];
    } else if (sel?.golden) {
      lines = [t("Golden apple"), ...wrapText(t("Bring it down to the bottom to pick it. It pays well."), tw)];
    } else if (sel) {
      const what = sel.special === "sun" ? [t("Sunbeam"), ...wrapText(t("Swap with any neighbour to clear all of its kind"), tw)]
        : [t(KIND_DEFS[sel.kind].name), KIND_DEFS[sel.kind].resource === "fruit" ? t("Fruit") : t("Herb"),
          ...(sel.special ? wrapText(sel.special === "row" ? t("Bee: clears its row") : t("Bee: clears its column"), tw) : [])];
      lines = what;
    } else {
      lines = [...wrapText(t("Swap neighbours to line up 3 or more."), tw), ...wrapText(t("Tap a basket to fill it first."), tw), t("Baskets: {n}", { n: this.s.delivered })];
    }
    if (F.side) {
      const last = this.cardRect(BASKET_SLOTS - 1);
      drawSideNote(g, F, lines, !!sel, last.y + last.h + 4);
      return;
    }
    upTo(lines, 5).forEach((l, k) => g.text(l, tx, ty + k * LINE_H, k === 0 && sel ? "g" : "f", { shadow: "0" }));
  }
}

/** Where each tree of row `seed` stands across the screen, and its canopy's radius. */
function treeSpots(w: number, seed: number): { x: number; r: number }[] {
  const n = Math.max(2, Math.floor(w / 52));
  const step = w / n;
  return Array.from({ length: n }, (_, k) => {
    const hsh = hash2(k, seed * 97);
    return { x: Math.round(step * (k + 0.5) + ((hsh % 11) - 5)), r: 15 + ((hsh >>> 4) % 5) };
  });
}

/** Dappled light on the orchard grass: leaf shade, plain grass, and sun breaking through. */
const DAPPLE: readonly Wash[] = [["0", 0.3], ["0", 0.16], ["0", 0], ["p", 0.1], ["q", 0.12]];

/** A straw bee skep on a little wooden stand, three bees about its door. */
function beeSkep(g: Gfx, x: number, base: number): void {
  footShadow(g, x + 7, base, 9, 0.3);
  // The stand.
  g.rect(x, base - 4, 14, 2, "0");
  g.rect(x + 1, base - 4, 12, 1, "d");
  g.rect(x + 2, base - 2, 2, 2, "a");
  g.rect(x + 10, base - 2, 2, 2, "a");
  // Coiled straw, lit on the left, each coil a band.
  for (let t = 0; t < 12; t++) {
    const hw = Math.round(6 * Math.sqrt(1 - ((11 - t) / 12) ** 2)) + (t > 3 ? 1 : 0);
    g.rect(x + 7 - hw - 1, base - 16 + t, hw * 2 + 2, 1, "0");
    g.rect(x + 7 - hw, base - 16 + t, hw * 2, 1, t % 3 === 2 ? "d" : "e");
    g.pixel(x + 7 - hw, base - 16 + t, "f");
    g.pixel(x + 6 + hw, base - 16 + t, "d");
  }
  g.rect(x + 5, base - 7, 4, 3, "0");
  // Bees.
  for (const [bx, by] of [[x + 13, base - 12], [x - 2, base - 9], [x + 10, base - 17]] as const) {
    g.pixel(bx, by, "g");
    g.pixel(bx + 1, by, "0");
    g.pixel(bx, by - 1, "6");
  }
}

/** A wicker basket of apples standing in the grass. */
function appleBasket(g: Gfx, x: number, base: number): void {
  footShadow(g, x + 7, base, 9, 0.3);
  g.rect(x, base - 8, 14, 8, "0");
  g.rect(x + 1, base - 7, 12, 6, "c");
  for (let k = 0; k < 12; k += 2) g.rect(x + 1 + k, base - 7 + (k % 4 ? 1 : 0), 1, 5, "d");
  g.rect(x + 1, base - 7, 12, 1, "e");
  g.rect(x + 1, base - 2, 12, 1, "b");
  for (const [ax, ay, c] of [[2, -11, "i"], [5, -12, "j"], [8, -11, "i"], [10, -10, "q"], [4, -9, "i"]] as const) {
    g.rect(x + ax - 1, base + ay - 1, 4, 4, "0");
    g.rect(x + ax, base + ay, 2, 2, c);
    g.pixel(x + ax, base + ay, c === "q" ? "6" : "k");
  }
  // The handle arching over.
  for (let k = 0; k < 12; k++) g.pixel(x + 1 + k, base - 9 - Math.round(Math.sin((k / 11) * Math.PI) * 6), "b");
}

/** A wooden ladder leaning against a tree trunk at `x`, its feet on `base`. */
function ladder(g: Gfx, x: number, base: number, len: number): void {
  for (let t = 0; t < len; t++) {
    const lx = x + 6 - Math.round(t * 0.25);
    g.rectA(lx + 2, base - t, 1, 1, "0", 0.25);
    g.pixel(lx - 4, base - t, "c");
    g.pixel(lx, base - t, "c");
    g.pixel(lx - 3, base - t, "a");
    g.pixel(lx + 1, base - t, "a");
    if (t % 5 === 3) g.rect(lx - 3, base - t, 4, 1, "d");
  }
}
