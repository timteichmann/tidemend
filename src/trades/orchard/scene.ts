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
import { entries } from "../../core/economy";
import type { Game } from "../../core/game";
import { audio } from "../../engine/audio";
import { RESOURCES, type Bundle, type ResourceId } from "../../core/resources";
import { contentX, type Point } from "../../engine/display";
import { wrapText } from "../../engine/font";
import { Critters, isTap } from "../../art/critters";
import { CalmClock, Particles, chance, clamp01, easeInOut, easeInQuad, easeOutBack, easeOutQuad, lerp, pickOne, rand, sway, wind, wobble } from "../../engine/fx";
import type { Gfx } from "../../engine/gfx";
import type { PaletteKey } from "../../engine/palette";
import { freshSeed, hash2 } from "../../engine/rng";
import type { Scene } from "../../engine/scene";
import { getSprite, spriteImage } from "../../engine/sprites";
import { Layer } from "../../engine/layer";
import { ButtonGroup } from "../../engine/ui";
import {
  BASKET_SLOTS, COLS, KIND_DEFS, ROWS, TASK_DEFS, adjacent, findMove, fixed, goalSprite, isTask, newOrchard, parseOrchard, spriteFor, trySwap, xy,
  type Basket, type Goal, type Kind, type Task, type Want, type MoveResult, type OrchardState, type Step, type Tile,
} from "./logic";
import "./sprites";
import { tradeStage } from "../stage";
import * as topBar from "../topbar";

const CELL = 22;
/** Pointer travel (px) that turns a press into a swipe. */
const SWIPE = 6;
/** Seconds without input before a valid swap wiggles as a hint. */
const HINT_AFTER = 6;
const SWAP_TIME = 0.16;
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

interface Flyer {
  sprite: string;
  from: Point;
  to: Point;
  t: number;
  dur: number;
  arc: number;
  delay: number;
  scale?: number;
  trail?: PaletteKey[];
  flipX?: boolean;
  land?: () => void;
}

interface Floater {
  text: string;
  icon?: string;
  x: number;
  y: number;
  t: number;
  color: PaletteKey;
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

export function loadOrchard(game: Game): OrchardState {
  const stage = tradeStage(game, "orchard");
  const s = parseOrchard(game.state.trades.orchard, stage) ?? newOrchard(freshSeed(), stage);
  s.stage = stage;
  game.state.trades.orchard = s;
  return s;
}

export class OrchardScene implements Scene {
  private os: OrchardState;
  private ui = new ButtonGroup();
  private time = 0;
  private calm = new CalmClock();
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
  private fx = new Particles();
  /** Hares and butterflies in the meadow, when it is tapped (art/critters.ts). */
  private critters = new Critters(() => ({ left: 0, right: this.game.display.w }));
  private flyers: Flyer[] = [];
  private floaters: Floater[] = [];
  private anims = new Map<number, CellAnim>();
  private nudges = new Map<number, Nudge>();
  private cards = new Map<number, CardAnim>();
  /** Produce still flying to a basket, per `${slot}:${kind}`; cards show their count minus these. */
  private pendingWant = new Map<string, number>();
  private pendingSlot = new Map<number, number>();
  private cardBump = new Map<number, number>();
  /** Reward icons still flying, per resource; counters show the total minus these. */
  private pending = new Map<ResourceId, number>();
  private bumps = new Map<ResourceId, number>();
  private shake = 0;
  private idle = 0;
  private phases: number[] = Array.from({ length: COLS * ROWS }, () => rand(0, Math.PI * 2));
  private tufts: { x: number; y: number; c: PaletteKey; h: number }[] = [];
  /** Static parts, painted once (see engine/layer.ts). */
  private backLayer = new Layer();
  private boardLayer = new Layer();
  private unsubscribe: (() => void) | null = null;

  constructor(private game: Game) {
    this.os = loadOrchard(game);
  }

  enter(): void {
    this.layout();
    this.unsubscribe = this.game.display.onResize(() => this.layout());
    // Produce drops onto the board when the orchard opens, bottom rows first.
    this.view = this.os.tiles.map((tile, i) => {
      const { x, y } = xy(i);
      return { tile, ox: 0, oy: -(ROWS + 1) * CELL * 0.5 - (ROWS - y) * 4, t: 0, dur: 0.42, delay: (ROWS - 1 - y) * 0.05 + x * 0.02, ease: "fall", arc: 0, land: true };
    });
  }

  exit(): void {
    this.unsubscribe?.();
  }

  private layout(): void {
    const { w, h } = this.game.display;
    const extra = h - 320;
    this.bx = Math.floor((w - COLS * CELL) / 2);
    this.by = 76 + Math.floor(extra / 2);
    this.ui.clear();
    topBar.addButtons(this.ui, this.game);
    // Grass tufts and wild flowers for the meadow backdrop.
    this.tufts = Array.from({ length: Math.floor((w * h) / 260) }, () => ({
      x: Math.floor(rand(0, w)), y: Math.floor(rand(18, h)), c: chance(0.06) ? pickOne<PaletteKey>(["k", "6", "g", "5"]) : chance(0.5) ? "o" : "p", h: chance(0.5) ? 2 : 3,
    }));
  }

  private persist(): void {
    this.game.state.trades.orchard = this.os;
    this.game.save();
  }

  // ---- geometry ----

  private cellAt(p: Point): number | null {
    const x = Math.floor((p.x - this.bx) / CELL);
    const y = Math.floor((p.y - this.by) / CELL);
    if (x < 0 || y < 0 || x >= COLS || y >= ROWS) return null;
    return y * COLS + x;
  }

  /** Open grass: not the board, the cards, the legend or the top bar. */
  private onMeadow(p: Point): boolean {
    const m = 5;
    const bw = COLS * CELL;
    if (p.y < 22 || p.y < this.cardRect(0).y + this.cardRect(0).h + 2) return false;
    if (p.x >= this.bx - m && p.x < this.bx + bw + m && p.y >= this.by - m && p.y < this.by + ROWS * CELL + m) return false;
    const y0 = this.by + ROWS * CELL + 7;
    return !(p.x >= this.bx - 2 && p.x < this.bx + 66 && p.y >= y0 - 2 && p.y < y0 + 42);
  }

  private cellPos(i: number): Point {
    return { x: this.bx + (i % COLS) * CELL, y: this.by + Math.floor(i / COLS) * CELL };
  }

  private cellCenter(i: number): Point {
    const p = this.cellPos(i);
    return { x: p.x + CELL / 2, y: p.y + CELL / 2 };
  }

  private cardRect(slot: number) {
    return { x: contentX(this.game.display.w) + 4 + slot * 58, y: 19, w: 56, h: 52 };
  }

  /** The basket a card currently shows (the old one while it is being delivered). */
  private shownBasket(slot: number): Basket | undefined {
    const c = this.cards.get(slot);
    return c && c.t < 0.6 ? c.old : this.os.baskets[slot];
  }

  private wantPos(slot: number, k: number, n: number): Point {
    const r = this.cardRect(slot);
    const step = n === 3 ? 17 : 22;
    return { x: Math.round(r.x + r.w / 2 + (k - (n - 1) / 2) * step), y: r.y + 18 };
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
    this.downAt = p;
    this.swiped = false;
    this.downCell = this.cellAt(p);
  }

  pointerMove(p: Point): void {
    this.ui.move(p);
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

  private cardAt(p: Point): number | null {
    for (let slot = 0; slot < BASKET_SLOTS; slot++) {
      const r = this.cardRect(slot);
      if (p.x >= r.x && p.x < r.x + r.w && p.y >= r.y && p.y < r.y + r.h) return slot;
    }
    return null;
  }

  /** Cleared produce fills this basket first. */
  private focusCard(slot: number): void {
    if (this.os.focus === slot) return;
    this.os.focus = slot;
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
    const before = this.os.baskets.map((bk) => ({ ...bk, wants: bk.wants.map((w) => ({ ...w })) }));
    const res = trySwap(this.os, a, b);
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
      for (const [id, n] of entries(got)) this.pending.set(id, (this.pending.get(id) ?? 0) + n);
    }
    // Every collected tile is "in flight" until it lands, so cards don't fill up early.
    for (const step of res.steps) {
      for (const c of step.cleared) {
        if (c.basket < 0) continue;
        this.addPending(c.basket, c.tile.kind);
      }
      for (const c of step.tasks) if (c.basket >= 0) this.addPending(c.basket, c.task);
    }
    this.persist();
    this.play(res);
  }

  private addPending(slot: number, goal: Goal): void {
    const key = `${slot}:${goal}`;
    this.pendingWant.set(key, (this.pendingWant.get(key) ?? 0) + 1);
    this.pendingSlot.set(slot, (this.pendingSlot.get(slot) ?? 0) + 1);
  }

  private play(res: MoveResult): void {
    let t = SWAP_TIME;
    res.steps.forEach((step, k) => {
      const popDur = this.popDelays(step);
      this.at(t, () => this.popStep(step, k));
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

  private popStep(step: Step, k: number): void {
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
            ? { x: dir < 0 ? this.bx - 12 : this.bx + COLS * CELL + 12, y: from.y }
            : { x: from.x, y: dir < 0 ? this.by - 12 : this.by + ROWS * CELL + 12 };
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
      this.floaters.push({ text: `x${k + 1}`, x: cx, y: cy - 6, t: 0, color: k >= 2 ? "g" : "6" });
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
      this.place(f.i, f.tile, { oy: -rows * CELL, dur: this.fallDur(rows), delay: this.fallDelay(x), ease: "fall", land: true });
    }
  }

  /** Make the view match the rules exactly (after a move or a shuffle). */
  private sync(skip: ReadonlySet<number> = new Set()): void {
    this.os.tiles.forEach((tile, i) => {
      if (this.view[i]?.tile !== tile && !skip.has(i)) this.place(i, tile);
    });
  }

  /** Brambles creep over produce and stones thump down, after a delivery. */
  private sproutIn(cells: number[]): void {
    cells.forEach((i, k) => {
      const tile = this.os.tiles[i]!;
      if (tile.stone) {
        this.at(0.25 + k * 0.12, () => {
          // The stone drops onto the produce, which pops away as it lands.
          const old = this.view[i];
          const fall = 0.28;
          this.place(i, tile, { oy: -CELL * 2, dur: fall, ease: "fall", land: true });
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
    this.game.toasts.show("NO MOVES LEFT - SHUFFLING");
    audio.sfx("slide");
    perm.forEach((from, to) => {
      if (skip.has(to)) return;
      const a = this.cellPos(from);
      const b = this.cellPos(to);
      this.place(to, this.os.tiles[to]!, { ox: a.x - b.x, oy: a.y - b.y, dur: 0.55, delay: rand(0, 0.12), arc: 10, land: true });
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
    const to = this.wantPos(slot, k, basket.wants.length);
    this.flyers.push({
      sprite: goalSprite(goal), from, to, t: 0, dur: 0.42 + rand(0, 0.08), arc: 16 + rand(0, 10), delay: rand(0.02, 0.1), scale: 1,
      land: () => {
        settle();
        this.cardBump.set(slot, 0.12);
        this.fx.burst(to.x, to.y, 3, 25, { g: 60, life: 0.3 }, goalFx(goal));
      },
    });
  }

  /** Fly reward icons from a card to the counters (already granted). */
  private payOut(b: Bundle, x: number, y: number): void {
    entries(b).forEach(([id, n], k) => {
      const icon = RESOURCES[id].icon;
      this.floaters.push({ text: `+${n}`, icon, x, y: y - k * 9, t: 0, color: "f" });
      const shown = Math.min(n, 6);
      const per = n / shown;
      for (let m = 0; m < shown; m++) {
        const amount = Math.round(per * (m + 1)) - Math.round(per * m);
        this.flyers.push({
          sprite: icon, from: { x: x + rand(-6, 6), y: y + rand(-4, 4) }, to: this.counterPos(id), t: 0, dur: 0.45 + m * 0.02,
          arc: rand(10, 25), delay: 0.12 + k * 0.1 + m * 0.06,
          land: () => {
            this.pending.set(id, (this.pending.get(id) ?? 0) - amount);
            this.bumps.set(id, 0.2);
          },
        });
      }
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
    this.idle += dt;
    this.shake = Math.max(0, this.shake - dt);

    const due = this.timers.filter((tm) => (tm.at -= dt) <= 0);
    this.timers = this.timers.filter((tm) => tm.at > 0);
    for (const tm of due) tm.fn();

    this.view.forEach((v, i) => {
      if (!v || v.t >= v.delay + v.dur) return;
      v.t += dt;
      if (v.t >= v.delay + v.dur && v.land) {
        this.squash(i, 0.3, 0.12);
        if (v.oy < -CELL * 1.5) {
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
    for (const [k, v] of this.bumps) (v - dt <= 0 ? this.bumps.delete(k) : this.bumps.set(k, v - dt));
    for (const [k, v] of this.cardBump) (v - dt <= 0 ? this.cardBump.delete(k) : this.cardBump.set(k, v - dt));
    for (const [slot, c] of this.cards) {
      if (c.t < 0) {
        if (c.armed && (this.pendingSlot.get(slot) ?? 0) <= 0) {
          c.t = 0;
          const r = this.cardRect(slot);
          this.fx.burst(r.x + r.w / 2, r.y + 20, 12, 55, { g: 80, size: 2 }, ["g", "k", "6", "p"]);
          this.payOut(c.reward, r.x + r.w / 2, r.y + 30);
          audio.sfx("reward");
        }
        continue;
      }
      c.t += dt;
      if (c.t > 1.1) this.cards.delete(slot);
    }
    for (const f of this.floaters) f.t += dt;
    this.floaters = this.floaters.filter((f) => f.t < 1.2);
    const landed: Flyer[] = [];
    for (const f of this.flyers) {
      if (f.delay > 0) {
        f.delay -= dt;
        continue;
      }
      f.t += dt / f.dur;
      if (f.trail && chance(0.7)) {
        const p = this.flyerPos(f);
        this.fx.add({ x: p.x + rand(-1, 1), y: p.y + rand(-1, 1), vy: rand(-4, 4), life: 0.3, color: pickOne(f.trail), twinkle: chance(0.3) });
      }
      if (f.t >= 1) landed.push(f);
    }
    this.flyers = this.flyers.filter((f) => f.t < 1);
    for (const f of landed) f.land?.();
    this.fx.update(dt, this.time);
    this.critters.update(dt);
    this.ambient(dt);
  }

  /** Little bits of life: sparkles on specials, leaves and petals on the wind. */
  private ambient(dt: number): void {
    this.view.forEach((v, i) => {
      // Per second, so a fast screen doesn't sparkle more.
      if (!v?.tile.special || v.t < v.delay + v.dur || !chance(dt * (v.tile.special === "sun" ? 1.2 : 0.6))) return;
      const p = this.cellPos(i);
      this.fx.add({ x: p.x + rand(2, CELL - 2), y: p.y + rand(2, CELL - 6), vy: -6, life: 0.6, twinkle: true, color: pickOne(["6", "g"]), calm: true });
    });
    if (chance(dt * (0.15 + wind(this.time) * 0.3))) {
      const { h } = this.game.display;
      const petal = chance(0.35);
      this.fx.add({
        x: -2, y: rand(20, h - 10), vx: rand(10, 18), vy: rand(-2, 3), g: 1.5, windy: 22, life: 14,
        color: petal ? pickOne<PaletteKey>(["k", "6"]) : pickOne<PaletteKey>(["p", "o", "q"]), size: petal ? 1 : 2, calm: true,
      });
    }
  }

  private flyerPos(f: Flyer): Point {
    const t = clamp01(f.t);
    return { x: lerp(f.from.x, f.to.x, easeInOut(t)), y: lerp(f.from.y, f.to.y, t) - Math.sin(t * Math.PI) * f.arc };
  }

  draw(g: Gfx): void {
    const sh = this.shake > 0 ? Math.round(rand(-1, 1) * this.shake * 8) : 0;
    const sv = this.shake > 0 ? Math.round(rand(-1, 1) * this.shake * 6) : 0;
    if (sh || sv) {
      g.ctx.save();
      g.ctx.translate(sh, sv);
    }
    this.drawBackdrop(g);
    for (let i = 0; i < BASKET_SLOTS; i++) this.drawCard(g, i);
    this.drawBoard(g);
    this.drawBottom(g);
    this.critters.draw(g);
    this.fx.draw(g);
    for (const f of this.flyers) this.drawFlyer(g, f);
    if (sh || sv) g.ctx.restore();

    this.drawTopBar(g);
    for (const f of this.floaters) {
      const k = easeOutQuad(clamp01(f.t / 1.2));
      const y = Math.round(f.y - k * 16);
      const pop = f.t < 0.1 ? 1 : 0;
      if (f.t > 0.9 && Math.floor(f.t * 20) % 2 === 0) continue;
      if (f.icon) {
        g.sprite(f.icon, f.x - 9, y - 1 - pop);
        g.text(f.text, f.x, y - pop, f.color, { shadow: "0" });
      } else {
        g.text(f.text, f.x, y - pop, f.color, { align: "center", shadow: "0", scale: f.text.startsWith("x") ? 2 : 1 });
      }
    }
    this.ui.draw(g);
  }

  private drawFlyer(g: Gfx, f: Flyer): void {
    if (f.delay > 0) return;
    const { x, y } = this.flyerPos(f);
    const stretch = 1 + Math.sin(clamp01(f.t) * Math.PI) * 0.05;
    g.sprite(f.sprite, x, y, { center: true, sx: 1 / stretch, sy: stretch, flipX: f.flipX, scale: f.scale });
  }

  private drawBackdrop(g: Gfx): void {
    // Soft mown stripes (cached), then swaying tufts of grass.
    // Soft mown stripes, dappled shade from the trees overhead, clover, and the board's shadow (cached).
    const bw = COLS * CELL;
    const bh = ROWS * CELL;
    this.backLayer.draw(g, `${this.bx},${this.by}`, (lg) => {
      lg.clear("n");
      for (let y = 18; y < lg.h; y += 24) lg.rectA(0, y, lg.w, 12, "o", 0.25);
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
      // Leaf shade along the edges, cast by the orchard's trees just off screen.
      for (const [cx, cy, r] of [[-6, 40, 26], [lg.w + 4, 70, 30], [-10, lg.h - 60, 34], [lg.w + 8, lg.h - 20, 28]] as const) {
        lg.ellipse(cx, cy, r, r * 0.7, "1", 0.22);
      }
      // The board's shadow falls down and to the right.
      lg.rectA(this.bx - 1, this.by + bh + 4, bw + 8, 3, "0", 0.28);
      lg.rectA(this.bx + bw + 4, this.by - 1, 3, bh + 5, "0", 0.28);
    });
    for (const t of this.tufts) {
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

  private drawTopBar(g: Gfx): void {
    topBar.draw(g, "ORCHARD", "g", this.counters());
  }

  private drawCard(g: Gfx, slot: number): void {
    const anim = this.cards.get(slot);
    const r = this.cardRect(slot);
    // While delivering: the old card fills up, thanks you and hops away, then a new one drops in.
    let basket = this.os.baskets[slot];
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
    const y = r.y + dy + bump;
    if (dy === 0) g.rectA(r.x + 2, r.y + r.h + 1, r.w - 4, 2, "0", 0.35);
    if (slot === this.os.focus && !thanks) this.drawSelection(g, r.x - 2, y - 1, r.w + 4, r.h + 3, "g");
    const total = basket.wants.reduce((a, w) => a + weight(w, w.n), 0);
    const have = basket.wants.reduce((a, w) => a + weight(w, Math.max(0, this.shownHave(slot, w.kind, w.have))), 0);
    const full = have >= total;
    g.panel(r.x, y, r.w, r.h, thanks ? "p" : full ? "q" : "f", thanks || full ? "n" : "a");
    g.text(basket.patron, r.x + r.w / 2, y + 3, "a", { align: "center" });
    if (thanks) {
      g.text("THANK", r.x + r.w / 2, y + 17, "n", { align: "center" });
      g.text("YOU!", r.x + r.w / 2, y + 24, "n", { align: "center" });
      g.sprite("ui_heart", r.x + r.w / 2, y + 38 + Math.round(Math.sin(this.time * 5)), { center: true });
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
      else g.text(String(left), c.x + 1, cy + 11, "a", { align: "center" });
    });
    const items = entries(basket.reward);
    const totalW = items.reduce((s, [, m]) => s + 9 + String(m).length * 4 + 3, -3);
    let x = r.x + Math.floor((r.w - totalW) / 2);
    for (const [id, m] of items) {
      g.sprite(RESOURCES[id].icon, x, y + 35);
      g.text(String(m), x + 9, y + 36, "a");
      x += 9 + String(m).length * 4 + 3;
    }
    // Woven progress bar: fills with each piece of produce that lands.
    const bw = r.w - 12;
    const fill = Math.round((bw - 2) * clamp01(have / total));
    const by = y + 44;
    g.rect(r.x + 6, by, bw, 5, "a");
    g.rect(r.x + 7, by + 1, bw - 2, 3, "c");
    for (let k = 0; k < bw - 2; k += 3) g.pixel(r.x + 7 + k, by + 1 + (k % 2), "b");
    if (fill > 0) {
      g.rect(r.x + 7, by + 1, fill, 3, full ? "g" : "p");
      g.rect(r.x + 7, by + 1, fill, 1, full ? "f" : "q");
      g.rect(r.x + 7, by + 3, fill, 1, full ? "h" : "o");
    }
  }

  /** A want's icon on a card: produce, or the thing a task is about. */
  private drawGoal(g: Gfx, goal: Goal, x: number, y: number): void {
    if (goal === "sun") g.sprite(Math.sin(this.time * 2) > 0 ? "or_sun" : "or_sun_2", x, y, { center: true });
    else g.sprite(goalSprite(goal), x, y + (goal === "bee" ? Math.round(Math.sin(this.time * 4)) : 0), { center: true });
  }

  private drawBoard(g: Gfx): void {
    const bw = COLS * CELL;
    const bh = ROWS * CELL;
    // The drop shadow is drawn live (translucent pixels stay exact that way); frame and tiles are cached.
    g.rectA(this.bx - 2, this.by - 1, bw + 6, bh + 6, "0", 0.35);
    this.boardLayer.draw(g, `${this.bx},${this.by}`, (lg) => {
      lg.rect(this.bx - 4, this.by - 4, bw + 8, bh + 8, "0");
      lg.rect(this.bx - 3, this.by - 3, bw + 6, bh + 6, "c");
      lg.rect(this.bx - 3, this.by - 3, bw + 6, 1, "d");
      lg.rect(this.bx - 1, this.by - 1, bw + 2, bh + 2, "a");
      for (let i = 0; i < COLS * ROWS; i++) {
        const p = this.cellPos(i);
        const light = ((i % COLS) + Math.floor(i / COLS)) % 2 === 0;
        lg.rect(p.x, p.y, CELL, CELL, light ? "f" : "e");
        lg.rect(p.x, p.y, CELL, 1, light ? "6" : "f");
        lg.rect(p.x, p.y + CELL - 1, CELL, 1, light ? "e" : "d");
      }
    });
    if (this.selected !== null) {
      const p = this.cellPos(this.selected);
      this.drawSelection(g, p.x, p.y, CELL, CELL);
    }

    const hint = this.idle > HINT_AFTER && !this.busy ? findMove(this.os.tiles) : null;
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
        this.drawTile(g, -1, p.tile, p.x - CELL / 2, p.y - CELL / 2, false);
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
    const cx = x + CELL / 2;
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
    if (t.special) {
      const pulse = 0.18 + Math.sin(this.time * 1.8 + (i % 7)) * 0.08;
      g.rectA(x + 2, y + 2, CELL - 4, CELL - 4, t.special === "sun" ? "g" : "f", pulse);
    }
    if (!moving) g.ellipse(cx, y + CELL - 4, 6 * sx, 2, "0", 0.18);
    const flash = a?.flash !== undefined && a.t < a.flash;
    g.sprite(name, cx, y + CELL / 2 - 1, { center: true, sx, sy, variant: flash ? "white" : "normal" });
    if (t.bramble) g.sprite("or_bramble", cx, y + CELL / 2 - 1, { center: true, sx, sy, variant: flash ? "white" : "normal" });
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

  private drawBottom(g: Gfx): void {
    const y0 = this.by + ROWS * CELL + 7;
    const x0 = this.bx;
    // Legend for the specials on a small signboard.
    g.rectA(x0 + 2, y0 + 39, 62, 2, "0", 0.3);
    g.panel(x0, y0, 64, 40, "d", "a", "e");
    g.rect(x0 + 2, y0 + 20, 60, 1, "c");
    g.sprite("or_bee", x0 + 5, y0 + 6 + Math.round(Math.sin(this.time * 1.8)));
    g.text("4 IN A", x0 + 20, y0 + 4, "a");
    g.text("ROW", x0 + 20, y0 + 11, "a");
    g.sprite(Math.sin(this.time * 2) > 0 ? "or_sun" : "or_sun_2", x0 + 10, y0 + 30, { center: true });
    g.text("5 OR L", x0 + 20, y0 + 25, "a");
    g.text("SHAPE", x0 + 20, y0 + 32, "a");

    const tx = x0 + 70;
    const tw = this.bx + COLS * CELL - tx;
    const sel = this.selected !== null ? this.os.tiles[this.selected] : null;
    let lines: string[];
    if (sel?.stone) {
      lines = ["STONE", ...wrapText(`MATCH NEXT TO IT OR SEND A BEE OVER. ${sel.stone > 1 ? "TWO HITS" : "ONE MORE HIT"} TO BREAK.`, tw)];
    } else if (sel?.bramble) {
      lines = ["BRAMBLE", ...wrapText("STUCK FAST. LINE IT UP OR SEND A BEE TO CUT IT FREE.", tw)];
    } else if (sel) {
      const what = sel.special === "sun" ? ["SUNBEAM", ...wrapText("SWAP WITH ANY NEIGHBOUR TO CLEAR ALL OF ITS KIND", tw)]
        : [KIND_DEFS[sel.kind].name, KIND_DEFS[sel.kind].resource === "fruit" ? "FRUIT" : "HERB",
          ...(sel.special ? wrapText(`BEE: CLEARS ITS ${sel.special === "row" ? "ROW" : "COLUMN"}`, tw) : [])];
      lines = what;
    } else {
      lines = [...wrapText("SWAP NEIGHBOURS TO LINE UP 3 OR MORE.", tw), ...wrapText("TAP A BASKET TO FILL IT FIRST.", tw), `BASKETS: ${this.os.delivered}`];
    }
    lines.slice(0, 5).forEach((l, k) => g.text(l, tx, y0 + 1 + k * 7, k === 0 && sel ? "g" : "f", { shadow: "0" }));
  }
}
