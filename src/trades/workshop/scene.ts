// SPDX-FileCopyrightText: 2026 Tim Teichmann
// SPDX-License-Identifier: AGPL-3.0-only
/**
 * Workshop screen: order cards on top, the merge board in the middle, crate and
 * item info below.
 *
 * The rules live in logic.ts and change instantly; everything here only
 * animates the result. Items that are "in flight" are hidden in their cell
 * until they land, and resource counters lag behind until reward icons
 * arrive, so what you see always catches up with the real state.
 */
import { t } from "../../engine/i18n";
import { msg } from "../../engine/i18n";
import { entries } from "../../core/economy";
import type { Game } from "../../core/game";
import { audio } from "../../engine/audio";
import { RESOURCES, type Bundle, type ResourceId } from "../../core/resources";
import { contentX, type Point } from "../../engine/display";
import { LINE_H, textWidth, upTo, wrapText } from "../../engine/font";
import { Critters, isTap } from "../../art/critters";
import { CalmClock, Particles, chance, clamp01, easeInQuad, easeOutBack, lerp, pickOne, rand, wobble, shakeOffset } from "../../engine/fx";
import type { Gfx } from "../../engine/gfx";
import type { PaletteKey } from "../../engine/palette";
import { Layer } from "../../engine/layer";
import { edgeShade, falloff, footShadow, lightMap, type Wash } from "../backdrop";
import { hash2 } from "../../engine/rng";
import {
  CHAIN_DEFS, COLS, HAUL, ORDER_SLOTS, RARE, ROWS, SALVAGE, SALVAGE_HAUL, canMerge, deliver, drop, findMergePair, findOrderItems, itemName,
  maxLevel, neighbours, newWorkshop, packItem, parseWorkshop, placeGenerators, spawnFrom, spriteFor, washIn, encrust, type ChainId, type Order,
  type WorkshopState,
} from "./logic";
import "./sprites";
import { loadTrade } from "../stage";
import { LIVELY, drawFlyer, stepFlyers, type Flyer } from "../rewards";
import { slipHead, slipSlide, slipThanks, SLIP_WANTS } from "../card";
import { MIN_PLAY, drawSide, drawSideNote, sideSlips, type Rect } from "../frame";
import { TradeScene } from "../tradeScene";

const CELL = 24;
/** Height of the band that shows what an order pays: room for two rows of icons. */
const REWARD_H = 17;
/** Height of an order card: name, wants, reward band and the Give button. */
const ORDER_H = 44 + REWARD_H;
/** Top of the board on the shortest screen, just below the order cards. */
export const BOARD_Y = 19 + ORDER_H + 5;
/** The dark foot along the bottom, where the crate and the info text sit. */
export const FOOT_H = 65;
const DRAG_START = 3;
/** Height of a plank of the bench. */
const PLANK = 12;
/** Seconds without input before a merge hint wiggles. */
const HINT_AFTER = 6;
const TOP_RESOURCES: ResourceId[] = ["timber", "iron", "cloth"];

/** Per-chain particle look: sawdust, sparks, fluff, shavings, brass glints, hemp fibres, sand and glitter. */
const CHAIN_FX: Record<ChainId, { colors: PaletteKey[]; g: number; windy: number }> = {
  wood: { colors: ["d", "e", "c"], g: 90, windy: 0 },
  iron: { colors: ["g", "f", "v", "h"], g: 140, windy: 0 },
  cloth: { colors: ["k", "6", "j"], g: -10, windy: 6 },
  carving: { colors: ["5", "4", "6"], g: 60, windy: 3 },
  brass: { colors: ["g", "f", "h", "6"], g: 140, windy: 0 },
  rope: { colors: ["p", "q", "o"], g: 50, windy: 4 },
  beach: { colors: ["e", "5", "6", "g"], g: 70, windy: 0 },
  salvage: { colors: ["5", "4", "o", "d"], g: 90, windy: 0 },
};
/** Splinters and bands flying off a flotsam crate. */
const SPLINTERS: PaletteKey[] = ["d", "c", "b", "e"];
const BANDS: PaletteKey[] = ["u", "t", "v"];
/** Barnacle shells and weed scraped off an item. */
const SHELLS: PaletteKey[] = ["6", "7", "8", "o"];
/** Colours of the glitter around beach finds. */
const RARE_GLINT: PaletteKey[] = ["6", "g", "5"];
/** Colours of the sea-glass glints around salvage. */
const SALVAGE_GLINT: PaletteKey[] = ["6", "5", "p"];

/** Short squash-and-stretch on a cell, plus an optional white flash. */
interface CellAnim {
  t: number;
  dur: number;
  amount: number;
  flash?: number;
}

interface CardAnim {
  old: Order;
  t: number;
}

export class WorkshopScene extends TradeScene<WorkshopState> {
  private time = 0;
  private calm = new CalmClock();
  private bx = 0;
  private by = 0;
  /** The crate: in the play area's terms on its side, on the screen's foot strip upright (see crateBox). */
  private crate = { x: 0, y: 0, w: 30, h: 28 };
  /** A board square's size: smaller only where a landscape screen is too short for 24. */
  private cell = CELL;
  /** Top of the dark foot. */
  private footTop = 0;

  private downAt: Point | null = null;
  private downCell: number | null = null;
  private downOrder: number | null = null;
  private dragging = false;
  private dragPos: Point = { x: 0, y: 0 };
  private dragVel = 0;
  private selected: number | null = null;

  // ---- visual-only state ----
  private fx = new Particles();
  /** Mice that scurry off when the bench is tapped (art/critters.ts). */
  private critters = new Critters(() => ({ left: this.board.play.x, right: this.board.w }));
  private flyers: Flyer[] = [];
  private anims = new Map<number, CellAnim>();
  /** Cells whose item is still on its way there. */
  private hidden = new Map<number, number>();
  private cards = new Map<number, CardAnim>();
  /** Dust sheets being pulled off: cell index -> seconds since. */
  private sheetsOff = new Map<number, number>();
  private shake = 0;
  /** Generators about to pop up: cell -> seconds until they do. */
  private unlocking = new Map<number, number>();
  private combo = 0;
  private comboT = 0;
  private idle = 0;
  private crateT = 0;
  private phases: number[] = Array.from({ length: COLS * ROWS }, () => rand(0, Math.PI * 2));
  private grain: { x: number; y: number; w: number }[] = [];
  /** Static parts, painted once (see engine/layer.ts). */
  private backLayer = new Layer();
  private boardLayer = new Layer();

  constructor(game: Game) {
    super(game, "workshop", loadTrade(game, "workshop", parseWorkshop, newWorkshop), TOP_RESOURCES, LIVELY);
  }

  enter(): void {
    placeGenerators(this.s);
    super.enter();
    // Items tumble onto the board when the workshop opens.
    this.s.cells.forEach((c, i) => {
      if (c) this.anims.set(i, { t: -((i % COLS) + Math.floor(i / COLS)) * 0.025, dur: 0.4, amount: 0.1 });
    });
  }

  protected frameSpec(): [number, number, number] {
    return [19, ORDER_H, FOOT_H];
  }

  /** Zoomed as far as the smallest screen's room fits (see TradeScene.zoom). */
  protected boardSize(): { w: number; h: number } {
    return MIN_PLAY;
  }

  protected layout(): void {
    const { w, h } = this.board;
    const extra = h - 320;
    if (this.board.landscape) this.layoutSide();
    else {
      this.cell = CELL;
      this.bx = Math.floor((w - COLS * this.cell) / 2);
      this.footTop = h - FOOT_H;
      this.by = Math.min(BOARD_Y + Math.floor(extra / 2), this.footTop - 2 - ROWS * this.cell);
      // On the foot strip, which keeps its size: in the screen's terms.
      this.crate.x = Math.round(this.toScreen({ x: this.bx, y: 0 }).x);
      this.crate.y = this.frame.h - FOOT_H + 6;
    }
    this.resetButtons();
    // Grain streaks for the workbench backdrop, seeded so the bench looks the same every visit.
    this.grain = Array.from({ length: Math.floor(h / 4) }, (_, k) => {
      const hsh = hash2(k, 307);
      return { x: hsh % w, y: (hsh >>> 8) % h, w: 4 + ((hsh >>> 4) % 16) };
    });
    this.backLayer.invalidate();
  }

  /**
   * Landscape: the orders are slips in the side column every trade has (see
   * frame.ts), and the board lies on the bench right of it, as big as fits,
   * with the crate at its left foot. No dark foot.
   */
  private layoutSide(): void {
    const { h, play, top } = this.board;
    const c = this.crate;
    // From the crate's side to the board's first square: a gap and the tray's rim.
    const gap = 14;
    this.cell = Math.max(16, Math.min(CELL, Math.floor((h - top - 10) / ROWS), Math.floor((play.w - c.w - gap - 16) / COLS)));
    const bh = ROWS * this.cell;
    c.x = play.x + Math.floor((play.w - (c.w + gap + COLS * this.cell + 4)) / 2);
    this.bx = c.x + c.w + gap;
    this.by = top + 4 + Math.floor((h - top - 4 - bh) / 2);
    // Its label (3 px under it) lies on one plank of the bench, clear of the gaps between them.
    c.y = Math.floor((this.by + bh - 8) / PLANK) * PLANK + 2 - 3 - c.h;
    this.footTop = h;
  }

  // ---- geometry ----

  private cellAt(p: Point): number | null {
    const x = Math.floor((p.x - this.bx) / this.cell);
    const y = Math.floor((p.y - this.by) / this.cell);
    if (x < 0 || y < 0 || x >= COLS || y >= ROWS) return null;
    return y * COLS + x;
  }

  private cellPos(i: number): Point {
    return { x: this.bx + (i % COLS) * this.cell, y: this.by + Math.floor(i / COLS) * this.cell };
  }

  private cellCenter(i: number): Point {
    const p = this.cellPos(i);
    return { x: p.x + this.cell / 2, y: p.y + this.cell / 2 };
  }

  /** An order card's box on the screen (never zoomed). */
  private orderRect(slot: number): Rect {
    if (this.frame.landscape) return sideSlips(this.frame, ORDER_SLOTS)[slot]!;
    return { x: contentX(this.game.display.w) + 4 + slot * 58, y: 19, w: 56, h: ORDER_H };
  }

  /** The order card at `p` in the play area's terms. */
  private orderAt(p: Point): number | null {
    p = this.toScreen(p);
    for (let i = 0; i < ORDER_SLOTS; i++) {
      const r = this.orderRect(i);
      if (p.x >= r.x && p.x < r.x + r.w && p.y >= r.y && p.y < r.y + r.h) return i;
    }
    return null;
  }

  // ---- for the lesson (see lesson.ts) ----

  /** Cell `i` on the screen. */
  lessonCell(i: number): Rect {
    const p = this.cellPos(i);
    return this.screenRect({ x: p.x, y: p.y, w: this.cell, h: this.cell });
  }

  /** Order card `slot` on the screen. */
  lessonOrder(slot: number): Rect {
    return this.orderRect(slot);
  }

  /** The crate on the screen. */
  lessonCrate(): Rect {
    return this.screenRect({ ...this.crateBox() });
  }

  /** Bare workbench: not the board, the crate, an order or the top bar. */
  private onBench(p: Point): boolean {
    const m = 5;
    const onBoard = p.x >= this.bx - m && p.x < this.bx + COLS * this.cell + m && p.y >= this.by - m && p.y < this.by + ROWS * this.cell + m;
    return p.y > 22 && p.x >= this.board.play.x && this.orderAt(p) === null && !onBoard && !this.inCrate(p);
  }

  /** The crate in the play area's terms. */
  private crateBox(): Rect {
    const c = this.crate;
    if (this.board.landscape || this.zoom === 1) return c;
    return { ...this.toBoard(c), w: c.w / this.zoom, h: c.h / this.zoom };
  }

  private inCrate(p: Point): boolean {
    const c = this.crateBox();
    return p.x >= c.x - 2 && p.x < c.x + c.w + 2 && p.y >= c.y - 2 && p.y < c.y + c.h + 2;
  }

  // ---- input ----

  pointerDown(p: Point): void {
    this.idle = 0;
    if (this.ui.down(p)) return;
    p = this.toBoard(p);
    this.downAt = p;
    this.dragPos = p;
    this.dragging = false;
    const i = this.cellAt(p);
    this.downCell = i !== null && this.s.cells[i] && !this.hidden.has(i) && !this.unlocking.has(i) ? i : null;
    this.downOrder = this.orderAt(p);
  }

  pointerMove(p: Point): void {
    this.ui.move(p);
    p = this.toBoard(p);
    if (!this.downAt) return;
    this.dragVel = lerp(this.dragVel, p.x - this.dragPos.x, 0.5);
    this.dragPos = p;
    if (!this.dragging && this.downCell !== null && Math.hypot(p.x - this.downAt.x, p.y - this.downAt.y) > DRAG_START) {
      const c = this.s.cells[this.downCell];
      if (c?.kind === "item" && !c.stuck) {
        this.dragging = true;
        this.selected = this.downCell;
        audio.sfx("pick");
      }
    }
  }

  pointerUp(p: Point): void {
    this.idle = 0;
    if (this.ui.up(p)) return;
    p = this.toBoard(p);
    const from = this.downCell;
    if (this.dragging && from !== null) this.finishDrag(from, p);
    else if (from !== null && this.cellAt(p) === from) this.tapCell(from);
    else if (this.downOrder !== null && this.orderAt(p) === this.downOrder) this.tapOrder(this.downOrder);
    else if (!this.dragging && this.downAt) {
      const i = this.cellAt(p);
      if (i !== null && this.s.dust[i] && i === this.cellAt(this.downAt)) {
        this.refuse(t("Merge next to a dust sheet"));
        this.squash(i, 0.3, 0.05);
      } else if (isTap(this.downAt, p) && this.onBench(p)) {
        this.critters.play("mouse", p.x, p.y);
      }
    }
    this.pointerCancel();
  }

  pointerCancel(): void {
    this.ui.cancel();
    this.downAt = null;
    this.downCell = null;
    this.downOrder = null;
    this.dragging = false;
    this.dragVel = 0;
  }

  /** Send the item in cell `i` flying from `from` back into its cell. */
  private flyInto(i: number, from: Point, dur: number, arc: number, land?: () => void): void {
    const c = this.s.cells[i];
    if (!c) return;
    this.hidden.set(i, (this.hidden.get(i) ?? 0) + 1);
    const to = this.cellCenter(i);
    this.flyers.push({
      sprite: spriteFor(c), from, to, t: 0, dur, arc, delay: 0,
      land: () => {
        const n = (this.hidden.get(i) ?? 1) - 1;
        if (n <= 0) this.hidden.delete(i);
        else this.hidden.set(i, n);
        land?.();
      },
    });
  }

  private finishDrag(from: number, p: Point): void {
    const lifted = { x: p.x, y: p.y - 8 };
    if (this.inCrate(p)) {
      const c = this.s.cells[from];
      const refund = packItem(this.s, from);
      if (refund === null) return;
      audio.sfx("drop");
      const cr = this.crateBox();
      this.crateT = 0.0001;
      this.puff(cr.x + cr.w / 2, cr.y + 6, ["d", "e", "f"], 8);
      if (c?.kind === "item") this.fx.burst(cr.x + cr.w / 2, cr.y + 4, 6, 40, { g: 120, life: 0.4 }, CHAIN_FX[c.chain].colors);
      if (c?.kind === "item" && c.chain === RARE) {
        // A haul: coins and glitter spill over the crate.
        audio.sfx("reward");
        this.fx.burst(cr.x + cr.w / 2, cr.y + 2, 10 + c.level * 4, 70, { g: 160, size: 2 }, ["g", "h", "f"]);
        this.fx.burst(cr.x + cr.w / 2, cr.y + 2, 8, 35, { life: 0.7, twinkle: true, drag: 0.05 }, RARE_GLINT);
        if (c.level >= 4) this.shake = 0.08;
      }
      // Selling an item is no finished order: it neither solves the tide puzzle nor counts as one.
      const s = this.toScreen({ x: cr.x + cr.w / 2, y: cr.y });
      this.rewards.pay(refund, s.x, s.y, 0, false);
      this.selected = null;
      this.unlockGenerators();
      this.persist();
      return;
    }
    const to = this.cellAt(p);
    const dustBefore = this.s.dust.slice();
    const cellsBefore = this.s.cells.slice();
    const scraped = to !== null && cellsBefore[to]?.kind === "item" && (cellsBefore[to] as { stuck?: true }).stuck === true;
    const r = to === null || this.hidden.has(to) ? "none" : drop(this.s, from, to);
    if (to === null || r === "none") {
      // Snap back home; a refused drop onto another cell gets a soft "no".
      if (to !== null && to !== from) audio.sfx("invalid");
      this.flyInto(from, lifted, 0.16, 4, () => this.squash(from, 0.3, 0.08));
      return;
    }
    this.selected = to;
    if (r === "merge") {
      const uncovered = dustBefore.flatMap((d, i) => (d && !this.s.dust[i] ? [i] : []));
      // Sheets stay put (and finds stay hidden) until the merge lands.
      for (const i of uncovered) {
        this.sheetsOff.set(i, -0.1);
        if (this.s.cells[i]) this.anims.set(i, { t: -0.3, dur: 0.4, amount: 0.12, flash: 0.06 });
      }
      // Crates next to the merge take a knock; one that breaks may hold a find.
      const knocked = neighbours(to).filter((i) => cellsBefore[i]?.kind === "flotsam");
      for (const i of knocked) if (this.s.cells[i]?.kind === "item") this.anims.set(i, { t: -0.25, dur: 0.4, amount: 0.12, flash: 0.06 });
      this.flyInto(to, lifted, 0.07, 0, () => {
        this.mergeFx(to);
        if (scraped) this.scrapeFx(to);
        for (const i of uncovered) this.pullSheet(i);
        for (const i of knocked) this.knockFx(i);
      });
      this.unlockGenerators();
    } else if (r === "move") {
      this.flyInto(to, lifted, 0.07, 0, () => {
        this.squash(to, 0.3, 0.1);
        audio.sfx("drop");
      });
    } else {
      this.flyInto(to, lifted, 0.07, 0, () => {
        this.squash(to, 0.3, 0.1);
        audio.sfx("drop");
      });
      this.flyInto(from, this.cellCenter(to), 0.18, 8, () => this.squash(from, 0.3, 0.1));
    }
    this.persist();
  }

  private mergeFx(i: number): void {
    const c = this.s.cells[i];
    if (!c || c.kind !== "item") return;
    this.combo = this.comboT > 0 ? this.combo + 1 : 1;
    this.comboT = 1.6;
    const top = maxLevel(c.chain);
    const big = c.level >= 4;
    const { x, y } = this.cellCenter(i);
    const look = CHAIN_FX[c.chain];
    audio.sfx("merge", Math.min(7, c.level - 1 + this.combo - 1));
    this.squash(i, 0.45, big ? 0.22 : 0.16, 0.08);
    this.fx.burst(x, y, 8 + c.level * 3 + this.combo * 2, 55 + c.level * 8, { g: look.g, windy: look.windy, drag: 0.08, size: 2 }, look.colors);
    this.fx.burst(x, y, 6 + c.level, 30, { life: 0.5, twinkle: true, drag: 0.05 }, ["6", "g"]);
    this.ring(x, y, big ? 16 : 11);
    if (c.chain === RARE) this.fx.burst(x, y, 10 + c.level * 2, 45, { life: 0.8, twinkle: true, drag: 0.04 }, RARE_GLINT);
    // Only the biggest merges nudge the screen, and only a little.
    if (c.level >= top - 1) this.shake = c.level === top ? 0.15 : 0.08;
    if (c.level === top) {
      for (let k = 0; k < 18; k++) this.fx.add({ x: x + rand(-8, 8), y, vx: rand(-40, 40), vy: rand(-120, -60), g: 160, life: rand(0.8, 1.3), color: pickOne(["g", "k", "5", "p", "6"]), size: 2 });
    }
    const label = itemName(c.chain, c.level) + (this.combo > 1 ? ` x${this.combo}` : "");
    this.float(label, x, y - 10, this.combo > 1 ? "g" : "6");
  }

  /** Expanding ring of sparkles (drawn as particles). */
  private ring(x: number, y: number, r: number): void {
    for (let k = 0; k < 16; k++) {
      const a = (k / 16) * Math.PI * 2;
      this.fx.add({ x, y, vx: Math.cos(a) * r * 5, vy: Math.sin(a) * r * 5, drag: 0.001, life: 0.22, color: "6" });
    }
  }

  private puff(x: number, y: number, colors: PaletteKey[], n: number): void {
    for (let k = 0; k < n; k++) this.fx.add({ x: x + rand(-5, 5), y: y + rand(-2, 2), vx: rand(-20, 20), vy: rand(-25, -5), drag: 0.05, life: rand(0.3, 0.55), color: pickOne(colors), size: 2 });
  }

  /** A dust sheet lifts off and drifts away; a find underneath pops up. */
  private pullSheet(i: number): void {
    this.sheetsOff.set(i, 0);
    audio.sfx("slide");
    const p = this.cellPos(i);
    for (let k = 0; k < 7; k++) {
      this.fx.add({ x: p.x + rand(3, this.cell - 3), y: p.y + rand(4, this.cell - 4), vx: rand(-12, 12), vy: rand(-20, -6), drag: 0.1, life: rand(0.5, 0.9), color: pickOne<PaletteKey>(["7", "8", "s"]), size: 2 });
    }
    if (this.s.cells[i]) {
      this.anims.set(i, { t: -0.2, dur: 0.4, amount: 0.12, flash: 0.06 });
      const c = this.cellCenter(i);
      this.fx.burst(c.x, c.y, 8, 30, { life: 0.6, twinkle: true, drag: 0.05 }, ["6", "g"]);
    }
  }

  /** A crate takes a knock: its bands spring off, or it bursts into splinters. */
  private knockFx(i: number): void {
    const p = this.cellCenter(i);
    const c = this.s.cells[i];
    if (c?.kind === "flotsam") {
      audio.sfx("tick", 2);
      this.squash(i, 0.35, 0.14, 0.06);
      this.fx.burst(p.x, p.y, 10, 55, { g: 160, size: 2 }, BANDS);
      this.float(t("Crack!"), p.x, p.y - 10, "7");
      return;
    }
    audio.sfx("drop");
    audio.sfx("slide");
    this.shake = Math.max(this.shake, 0.05);
    this.fx.burst(p.x, p.y, 18, 70, { g: 180, size: 2 }, SPLINTERS);
    this.puff(p.x, p.y + 6, ["7", "s"], 6);
    if (c?.kind === "item" && c.chain === SALVAGE) {
      // Salvage! It hops out of the wreck with a glint.
      audio.sfx("merge", 2 + c.level);
      this.squash(i, 0.45, 0.18, 0.08);
      this.fx.burst(p.x, p.y, 12 + c.level * 4, 40, { life: 0.8, twinkle: true, drag: 0.05 }, SALVAGE_GLINT);
      this.ring(p.x, p.y, 12);
      this.float(t("Salvage!"), p.x, p.y - 20, "5");
    } else if (c) this.fx.burst(p.x, p.y, 8, 30, { life: 0.6, twinkle: true, drag: 0.05 }, ["6", "g"]);
    if (this.selected === i && !c) this.selected = null;
  }

  /** Barnacles fly off an item that a twin was merged onto. */
  private scrapeFx(i: number): void {
    const p = this.cellCenter(i);
    audio.sfx("scuttle");
    this.fx.burst(p.x, p.y, 14, 60, { g: 170, size: 2 }, SHELLS);
    this.float(t("Scraped clean!"), p.x, p.y - 18, "5");
  }

  /** Barnacles crust onto an item with a wet crunch. */
  private encrustFx(i: number): void {
    const p = this.cellCenter(i);
    audio.sfx("scuttle");
    this.squash(i, 0.4, 0.14, 0.06);
    this.fx.burst(p.x, p.y + 4, 10, 35, { g: 120, size: 2 }, ["5", "4", "7"]);
    this.float(t("Barnacles!"), p.x, p.y - 10, "7");
  }

  /** A crate drifts in from the side of the board and lands with a splash. */
  private washInFx(at: number): void {
    const p = this.cellCenter(at);
    const fromLeft = at % COLS < COLS / 2;
    const from = { x: fromLeft ? this.bx - 20 : this.bx + COLS * this.cell + 20, y: p.y - 6 };
    this.flyInto(at, from, 0.5, 18, () => {
      audio.sfx("splash");
      this.squash(at, 0.45, 0.18);
      this.fx.burst(p.x, p.y + 8, 12, 45, { g: 140, size: 2 }, ["5", "4", "6"]);
      this.float(t("Washed in!"), p.x, p.y - 10, "5");
    });
  }

  private squash(i: number, dur: number, amount: number, flash?: number): void {
    this.anims.set(i, { t: 0, dur, amount, flash });
  }

  private tapCell(i: number): void {
    const c = this.s.cells[i];
    if (!c) return;
    // (Dusty cells are always empty, see logic.ts.)
    if (c.kind === "gen") {
      const at = spawnFrom(this.s, i);
      this.squash(i, 0.3, 0.12);
      if (at === null) return this.refuse(t("Board full - merge or pack items"));
      const g = this.cellCenter(i);
      const rare = this.s.cells[at]?.kind === "item" && (this.s.cells[at] as { chain: ChainId }).chain === RARE;
      audio.sfx("pick");
      this.puff(g.x, g.y + 6, CHAIN_FX[c.chain].colors, 5);
      const d = Math.hypot(this.cellCenter(at).x - g.x, this.cellCenter(at).y - g.y);
      // A rare find flies higher and lands with a sparkle.
      this.flyInto(at, { x: g.x, y: g.y - 4 }, (rare ? 0.4 : 0.22) + d / 500, (rare ? 26 : 14) + d / 8, () => {
        const p = this.cellCenter(at);
        if (rare) {
          this.squash(at, 0.45, 0.18, 0.08);
          audio.sfx("merge", 4);
          this.fx.burst(p.x, p.y, 14, 40, { life: 0.8, twinkle: true, drag: 0.05 }, RARE_GLINT);
          this.ring(p.x, p.y, 12);
          this.float(t("Rare find!"), p.x, p.y - 10, "g");
        } else {
          this.squash(at, 0.35, 0.12);
        }
        this.puff(p.x, p.y + 7, ["f", "e"], 3);
      });
      if (rare) this.selected = at;
      const box = washIn(this.s);
      if (box !== null) this.washInFx(box);
      const crusted = encrust(this.s, at);
      if (crusted !== null) this.encrustFx(crusted);
      this.persist();
      if (rare) return;
    } else if (c.kind === "flotsam") {
      this.squash(i, 0.3, 0.1);
      audio.sfx("invalid");
      this.game.toasts.show(c.hits > 1 ? t("Merge next to it twice to break it") : t("Merge next to it to break it"));
    } else if (c.stuck) {
      this.squash(i, 0.3, 0.06);
      audio.sfx("invalid");
      this.game.toasts.show(t("Stuck! Drop a twin onto it"));
    } else {
      this.squash(i, 0.3, 0.08);
      audio.sfx("tick");
    }
    this.selected = i;
  }

  private tapOrder(slot: number): void {
    const order = this.s.orders[slot];
    if (!order || this.cards.has(slot)) return;
    const cells = findOrderItems(this.s, order);
    if (!cells) return this.refuse(t("{name} is still waiting", { name: order.patron }));
    // Capture the items before the rules remove them.
    const leaving = cells.map((i) => ({ sprite: spriteFor(this.s.cells[i]!), from: this.cellCenter(i) }));
    const reward = deliver(this.s, slot)!;
    const r = this.orderRect(slot);
    const target = this.toBoard({ x: r.x + r.w / 2, y: r.y + 19 });
    // The card thanks you once the last item lands.
    this.cards.set(slot, { old: order, t: -(0.35 + (leaving.length - 1) * 0.08) });
    leaving.forEach((it, k) => {
      this.flyers.push({
        ...it, to: target, t: 0, dur: 0.35, arc: 30, delay: k * 0.08,
        land: () => {
          this.fx.burst(target.x, target.y, 10, 60, { g: 80, size: 2 }, ["g", "k", "6", "p"]);
          if (k === leaving.length - 1) {
            audio.sfx("reward");
            this.rewards.pay(reward, r.x + r.w / 2, r.y + 29, 0.15);
          } else audio.sfx("tick", k);
        },
      });
    });
    this.selected = null;
    this.unlockGenerators(0.35 + leaving.length * 0.08 + 0.8);
    this.persist();
  }

  /**
   * Put newly unlocked generators on the board (they wait while it is full).
   * They pop up after `delay` seconds; an item standing on the spot hops aside.
   */
  private unlockGenerators(delay = 0.2): void {
    for (const p of placeGenerators(this.s)) {
      if (p.moved !== undefined) this.flyInto(p.moved, this.cellCenter(p.at), 0.3, 12, () => this.squash(p.moved!, 0.3, 0.1));
      this.anims.set(p.at, { t: -delay, dur: 0.6, amount: 0.25, flash: 0.1 });
      this.unlocking.set(p.at, delay);
      this.game.toasts.show(t("New: {name}!", { name: t(CHAIN_DEFS[p.chain].generator!) }));
    }
  }

  // ---- frame ----

  update(dt: number): void {
    // Background animation steps on the calm clock (see engine/fx.ts).
    this.calm.tick(dt);
    this.time = this.calm.t;
    this.idle += dt;
    this.comboT = Math.max(0, this.comboT - dt);
    this.shake = Math.max(0, this.shake - dt);
    if (this.crateT > 0) this.crateT = this.crateT > 0.5 ? 0 : this.crateT + dt;
    for (const [k, a] of this.anims) {
      a.t += dt;
      if (a.t > a.dur) this.anims.delete(k);
    }
    for (const [k, v] of this.sheetsOff) (v + dt > 0.5 ? this.sheetsOff.delete(k) : this.sheetsOff.set(k, v + dt));
    for (const [k, v] of this.unlocking) {
      if (v - dt > 0) {
        this.unlocking.set(k, v - dt);
        continue;
      }
      this.unlocking.delete(k);
      const c = this.s.cells[k];
      if (c?.kind !== "gen") continue;
      const p = this.cellCenter(k);
      audio.sfx("reward");
      this.fx.burst(p.x, p.y, 20, 60, { g: 80, size: 2 }, CHAIN_FX[c.chain].colors);
      this.fx.burst(p.x, p.y, 10, 35, { life: 0.8, twinkle: true, drag: 0.05 }, ["6", "g"]);
      this.ring(p.x, p.y, 14);
      this.float(t(CHAIN_DEFS[c.chain].generator!), p.x, p.y - 12, "g");
      this.selected = k;
    }
    for (const [k, c] of this.cards) {
      c.t += dt;
      if (c.t > 1.1) this.cards.delete(k);
    }
    this.rewards.update(dt);
    this.flyers = stepFlyers(this.flyers, dt);
    this.fx.update(dt, this.time);
    this.critters.update(dt);
    this.ambient(dt);
  }

  /** Little bits of life: sparkles on finished items, hints when idle. */
  private ambient(dt: number): void {
    // Rates per second, so a fast screen doesn't sparkle more.
    this.s.cells.forEach((c, i) => {
      if (c?.kind !== "item" || this.hidden.has(i)) return;
      // Finished items and beach finds glint now and then.
      const rate = c.level === maxLevel(c.chain) ? 0.5 : c.chain === RARE || c.chain === SALVAGE ? 0.35 : 0;
      if (rate && chance(dt * rate)) {
        const p = this.cellPos(i);
        this.fx.add({ x: p.x + rand(3, this.cell - 3), y: p.y + rand(3, this.cell - 6), vy: -6, life: 0.6, twinkle: true, color: pickOne(c.chain === RARE ? RARE_GLINT : c.chain === SALVAGE ? SALVAGE_GLINT : ["6", "g"]), calm: true });
      }
    });
    // Dust motes drift up from the sheets now and then.
    this.s.dust.forEach((d, i) => {
      if (!d || !chance(dt * 0.06)) return;
      const p = this.cellPos(i);
      this.fx.add({ x: p.x + rand(2, this.cell - 2), y: p.y + rand(2, this.cell - 6), vx: rand(-3, 3), vy: rand(-8, -4), life: rand(1, 1.8), color: "7", twinkle: true, calm: true });
    });
    if (this.idle > HINT_AFTER && !this.dragging) {
      const pair = findMergePair(this.s);
      if (pair && Math.floor(this.idle * 10) % 60 === 0 && !this.anims.has(pair[0])) {
        for (const i of pair) this.squash(i, 0.8, 0.08);
      }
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
      if (this.board.landscape) this.drawCrate(bg);
    });
    if (!this.board.landscape) this.drawCrate(g);
    this.zoomed(g, (bg) => this.critters.draw(bg));
    // The orders and the words about them are the screen's own size, however far the bench is zoomed.
    drawSide(g, this.frame);
    for (let i = 0; i < ORDER_SLOTS; i++) this.drawOrder(g, i);
    this.drawInfo(g);
    this.zoomed(g, (bg) => {
      this.fx.draw(bg);
      for (const f of this.flyers) drawFlyer(bg, f, true);
    });
    this.rewards.drawIcons(g);
    this.zoomed(g, (bg) => this.drawDragged(bg));
    if (sh || sv) g.ctx.restore();

    this.drawTopBar(g);
    this.rewards.drawFloaters(g);
    this.ui.draw(g);
  }

  private drawBackdrop(g: Gfx): void {
    this.backLayer.draw(g, "", (lg) => this.paintBackdrop(lg));
  }

  private paintBackdrop(g: Gfx): void {
    g.clear("b");
    // Workbench planks, each its own shade, with grain, knots, nails, and the dark gap between them.
    for (let y = 0, row = 0; y < g.h; y += PLANK, row++) {
      const hsh = hash2(row, 27);
      if (hsh % 3 === 0) g.rectA(0, y, g.w, 12, "a", 0.3);
      else if (hsh % 3 === 1) g.rectA(0, y, g.w, 12, "c", 0.18);
      g.rect(0, y, g.w, 1, "0");
      g.rect(0, y + 1, g.w, 1, "c");
      g.rect(0, y + 11, g.w, 1, "a");
      if (hsh % 2 === 0) {
        const kx = (hsh >>> 4) % g.w;
        // A knot drawn out along the grain.
        g.rect(kx - 4, y + 5, 9, 1, "a");
        g.rect(kx - 2, y + 6, 5, 1, "a");
        g.rect(kx - 1, y + 5, 2, 1, "0");
        g.rect(kx - 3, y + 4, 6, 1, "c");
      }
      const off = (y * 7) % 60;
      for (let x = off; x < g.w; x += 60) {
        g.rect(x, y + 1, 1, 10, "0");
        g.rect(x + 1, y + 1, 1, 10, "c");
        g.pixel(x + 3, y + 3, "0");
        g.pixel(x + 3, y + 2, "8");
        g.pixel(x - 3, y + 9, "0");
        g.pixel(x - 3, y + 8, "8");
      }
    }
    for (const s of this.grain) {
      g.rect(s.x, s.y, s.w, 1, "a");
      g.rect(s.x + 2, s.y - 1, Math.max(1, s.w - 5), 1, "c");
    }
    // Tools left about the bench where the board leaves room: a plane, a
    // try square and chisels above it, a saw, a pot of nails and a mallet
    // below the crate.
    const top = 19 + ORDER_H + 4;
    const above = this.board.landscape ? 0 : this.by - 10 - top;
    if (above >= 26) {
      const y = top + Math.round(above / 2);
      handPlane(g, 14, y - 4);
      trySquare(g, g.w / 2 - 14, y - 9);
      chisels(g, g.w - 46, y - 8);
    }
    const low = this.by + ROWS * this.cell + 8;
    const below = this.board.landscape ? 0 : this.footTop - 4 - low;
    if (below >= 26) {
      const y = low + Math.round(below / 2);
      handSaw(g, 10, y - 6);
      nailPot(g, g.w / 2 + 4, y + 2);
      mallet(g, g.w - 40, y - 4);
    }
    // The light: a lamp over the middle of the bench, its ends in shade.
    // Plank by plank, so the steps follow the boards.
    lightMap(g, 0, 18, g.w, g.h - 18, BENCH_LIGHT, (x, py) => {
      const y = Math.floor(py / 12) * 12 + 6;
      return 0.7 + 2.6 * falloff(x, y, this.board.landscape ? this.bx + (COLS * this.cell) / 2 : g.w / 2, this.by + (ROWS * this.cell) / 2, Math.max(150, g.h * 0.55), 0.75);
    }, 0.15);
    edgeShade(g);
    // Curls of shavings and sawdust about the bench.
    for (let k = 0; k < 18; k++) {
      const hsh = hash2(k, 91);
      const x = hsh % g.w;
      const y = 20 + ((hsh >>> 8) % Math.max(1, g.h - 20));
      if (k % 3 === 0) {
        g.rect(x, y, 3, 1, "e");
        g.pixel(x + 3, y + 1, "d");
        g.pixel(x - 1, y + 1, "d");
      } else g.pixel(x, y, (hsh >>> 4) % 2 ? "d" : "e");
    }
    // The dark foot: the floor in the bench's shadow, under the crate and the info text.
    const f = this.footTop;
    g.rectA(0, f, g.w, g.h - f, "0", 0.4);
    g.rect(0, f, g.w, 1, "0");
    g.rect(0, f + 1, g.w, 1, "c");
    g.rectA(0, f + 2, g.w, 4, "0", 0.25);
  }

  private drawTopBar(g: Gfx): void {
    this.rewards.drawTopBar(g, msg("Workshop"), "g");
  }

  private drawOrder(g: Gfx, slot: number): void {
    const anim = this.cards.get(slot);
    const r = this.orderRect(slot);
    // While animating: the old card says thanks and hops away, then the new one drops in.
    let order = this.s.orders[slot];
    let dy = 0;
    let thanks = false;
    if (anim && anim.t < 0) {
      order = anim.old;
    } else if (anim) {
      if (anim.t < 0.6) {
        order = anim.old;
        thanks = true;
        dy = anim.t < 0.45 ? -Math.round(Math.sin(clamp01(anim.t / 0.2) * Math.PI) * 4) : Math.round(easeInQuad((anim.t - 0.45) / 0.15) * -70);
      } else {
        dy = Math.round((1 - easeOutBack(clamp01((anim.t - 0.6) / 0.5))) * -70);
      }
    }
    if (!order) return;
    const side = this.frame.landscape;
    const ready = !thanks && (anim !== undefined || findOrderItems(this.s, order) !== null);
    const pressed = this.downOrder === slot && !this.dragging;
    const bob = ready ? Math.round(Math.sin(this.time * 2.2 + slot) * 1) : 0;
    const off = (pressed ? 1 : 0) + dy + bob;
    if (side) return this.drawSlip(g, slot, order, ready, thanks, (pressed ? 1 : 0) + bob, anim ? slipSlide(anim.t, r.w) : 0);
    const y = r.y + off;
    if (dy === 0) g.shadow(r.x, r.y, r.w, r.h);
    g.panel(r.x, y, r.w, r.h, thanks ? "p" : ready ? "q" : "f", ready || thanks ? "n" : "a");
    g.text(order.patron, r.x + r.w / 2, y + 2, "a", { align: "center" });
    if (thanks) {
      g.text(t("Thank"), r.x + r.w / 2, y + 14, "n", { align: "center" });
      g.text(t("you!"), r.x + r.w / 2, y + 24, "n", { align: "center" });
      g.sprite("ui_heart", r.x + r.w / 2, y + ORDER_H - 11 + Math.round(Math.sin(this.time * 5)), { center: true });
      return;
    }
    this.drawWants(g, order, r.x, y + 11, r.w);
    this.drawReward(g, order.reward, r.x, y + 31, r.w);
    const by = y + ORDER_H - 13;
    if (ready) {
      g.panel(r.x + 8, by, r.w - 16, 12, "g", "a", "f");
      // A glint sweeps across the button.
      // Slowly, with a pause between sweeps.
      const sweep = ((this.time * 25) % 110) - 10;
      if (sweep > 0 && sweep < r.w - 18) g.rect(r.x + 9 + sweep, by + 1, 2, 10, "f");
      g.text(t("Give"), r.x + r.w / 2, by + 3, "a", { align: "center" });
    } else {
      g.text(t("Wants"), r.x + r.w / 2, by + 3, "8", { align: "center" });
    }
  }

  /** An order in the side column: who and the pay in a row, under it what is wanted, and Give at the right once it's all there. */
  private drawSlip(g: Gfx, slot: number, order: Order, ready: boolean, thanks: boolean, dy: number, slid: number): void {
    const r = this.orderRect(slot);
    const x = r.x - slid;
    const y = r.y + dy;
    if (!slid) g.shadow(r.x, r.y, r.w, r.h);
    g.panel(x, y, r.w, r.h, thanks ? "p" : ready ? "q" : "f", ready || thanks ? "n" : "a");
    if (thanks) return slipThanks(g, x, y, r.w, order.patron, t("Thank you!"), this.time);
    slipHead(g, x, y, r.w, order.patron, order.reward);
    this.drawWants(g, order, x, y + SLIP_WANTS, r.w, true);
    if (!ready) return;
    const label = t("Give");
    const bw = Math.min(r.w - 8 - order.wants.length * 21, 44);
    const bx = x + r.w - 4 - bw;
    const by = y + SLIP_WANTS + 4;
    g.panel(bx, by, bw, 12, "g", "a", "f");
    const sweep = ((this.time * 25) % 110) - 10;
    if (sweep > 0 && sweep < bw - 2) g.rect(bx + 1 + sweep, by + 1, Math.min(2, bw - 2 - sweep), 10, "f");
    g.text(label, bx + bw / 2, by + 3, "a", { align: "center" });
  }

  /**
   * What an order pays, as icons with counts in a band `REWARD_H` tall: one
   * row in its middle, or two rows when one would run past the card's edges.
   */
  private drawReward(g: Gfx, reward: Bundle, x: number, y: number, w: number): void {
    const items = entries(reward);
    const itemW = (n: number) => 9 + textWidth(String(n));
    const rowW = (row: typeof items) => row.reduce((s, [, n]) => s + itemW(n) + 4, -4);
    const rows = rowW(items) <= w - 4 ? [items] : [items.slice(0, Math.ceil(items.length / 2)), items.slice(Math.ceil(items.length / 2))];
    let ry = y + Math.floor((REWARD_H - rows.length * 9 + 1) / 2);
    for (const row of rows) {
      let rx = x + Math.floor((w - rowW(row)) / 2);
      for (const [id, n] of row) {
        g.sprite(RESOURCES[id].icon, rx, ry);
        g.text(String(n), rx + 9, ry, "a");
        rx += itemW(n) + 4;
      }
      ry += 9;
    }
  }

  /** What an order wants, spread over a card `w` wide, or from its left edge. */
  private drawWants(g: Gfx, order: Order, x: number, y: number, w: number, left = false): void {
    const have = new Set<number>();
    const n = order.wants.length;
    order.wants.forEach((want, k) => {
      const cx = left ? x + 14 + k * 21 : Math.round(x + (w * (k + 1)) / (n + 1));
      // Salvage stands out: it only comes out of crates.
      if (want.chain === SALVAGE) g.panel(cx - 10, y, 20, 19, "5", "4", null);
      else g.panel(cx - 10, y, 20, 19, "e", "d", null);
      g.sprite(spriteFor({ kind: "item", ...want }), cx, y + 9, { center: true });
      const i = this.s.cells.findIndex((c, i) => !have.has(i) && c?.kind === "item" && !c.stuck && c.chain === want.chain && c.level === want.level);
      if (i >= 0) {
        have.add(i);
        g.sprite("ui_check", cx + 4, y + 13);
      }
    });
  }

  private drawBoard(g: Gfx): void {
    const bw = COLS * this.cell;
    const bh = ROWS * this.cell;
    // Frame with a soft drop shadow (drawn live: translucent pixels stay exact that way).
    g.rectA(this.bx - 1, this.by - 1, bw + 8, bh + 8, "0", 0.35);
    // Frame, tiles and resting dust sheets are one cached layer; a sheet that wobbles is drawn live.
    const wobbles = (i: number) => {
      const a = this.anims.get(i);
      return !!a && a.t >= 0;
    };
    let dust = "";
    for (let i = 0; i < COLS * ROWS; i++) dust += this.s.dust[i] ? (wobbles(i) ? "w" : "d") : ".";
    this.boardLayer.draw(g, `${this.bx},${this.by},${this.cell},${dust}`, (lg) => {
      // A tray of oak: grain along its sides, lit on its top and left edges, in shade on the others.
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
        // Each square a shallow compartment: shade under its top and left lip, lit at its foot.
        lg.rect(p.x, p.y, this.cell, this.cell, light ? "f" : "e");
        lg.rect(p.x, p.y, this.cell, 1, light ? "e" : "d");
        lg.rect(p.x, p.y, 1, this.cell, light ? "e" : "d");
        lg.rect(p.x + 1, p.y + this.cell - 1, this.cell - 1, 1, light ? "6" : "f");
        lg.rect(p.x + this.cell - 1, p.y + 1, 1, this.cell - 1, light ? "6" : "f");
        if (dust[i] === "d") this.drawSheet(lg, p.x, p.y, i, 0);
      }
    });
    const dragged = this.dragging ? this.downCell : null;
    const draggedCell = dragged !== null ? this.s.cells[dragged] ?? null : null;
    const hover = this.dragging ? this.cellAt(this.dragPos) : null;

    for (let i = 0; i < COLS * ROWS; i++) {
      const p = this.cellPos(i);
      const c = this.s.cells[i];
      if (this.s.dust[i]) {
        if (dust[i] === "w") this.drawSheet(g, p.x, p.y, i, 0);
        continue;
      }
      const off = this.sheetsOff.get(i);
      if (off !== undefined) this.drawSheet(g, p.x, p.y, i, Math.max(0, off) / 0.5);
      if (dragged !== null && i !== dragged && canMerge(draggedCell, c ?? null)) {
        const pulse = Math.sin(this.time * 10) > 0;
        g.rectA(p.x, p.y, this.cell, this.cell, "g", pulse ? 0.55 : 0.3);
        g.frame(p.x, p.y, this.cell, this.cell, i === hover ? "6" : "h");
      } else if (i === hover && i !== dragged) {
        g.frame(p.x + 1, p.y + 1, this.cell - 2, this.cell - 2, "c");
      }
      if (i === this.selected && !this.dragging) this.drawSelection(g, p.x, p.y);
    }

    // Items in a second pass so stretched sprites can overlap tile edges.
    for (let i = 0; i < COLS * ROWS; i++) {
      const c = this.s.cells[i];
      if (!c || i === dragged || this.hidden.has(i)) continue;
      const p = this.cellPos(i);
      const cx = p.x + this.cell / 2;
      const a = this.anims.get(i);
      let [sx, sy] = a && a.t >= 0 ? wobble(a.t / a.dur, a.amount) : [1, 1];
      if (a && a.t < 0) continue;
      if (!a && c.kind === "item") {
        // Idle breathing: a slow, one-pixel rise, every item on its own beat.
        if (Math.sin(this.time * 0.9 + this.phases[i]!) > 0.94) sy = 1.06;
      }
      const shadowW = c.kind === "gen" ? 8 : 6;
      g.ellipse(cx + 1, p.y + this.cell - 4, shadowW * sx, 2, "0", 0.25);
      const flash = a?.flash !== undefined && a.t < a.flash;
      if (c.kind === "gen") {
        // Generators hop now and then to invite a tap.
        const hop = Math.sin(this.time * 1.1 + i) > 0.99 ? -1 : 0;
        g.sprite(spriteFor(c), cx, p.y + this.cell / 2 - 1 + hop, { center: true, sx, sy, variant: flash ? "white" : "normal" });
      } else if (c.kind === "flotsam") {
        g.sprite(spriteFor(c), cx, p.y + this.cell / 2 - 1, { center: true, sx, sy, variant: flash ? "white" : "normal" });
      } else {
        if (c.level === maxLevel(c.chain)) g.rectA(p.x + 2, p.y + 2, this.cell - 4, this.cell - 4, "g", 0.25 + Math.sin(this.time * 1.8 + i) * 0.1);
        else if (c.chain === RARE) g.rectA(p.x + 2, p.y + 2, this.cell - 4, this.cell - 4, "5", 0.2 + Math.sin(this.time * 1.8 + i) * 0.08);
        else if (c.chain === SALVAGE) g.rectA(p.x + 2, p.y + 2, this.cell - 4, this.cell - 4, "4", 0.18 + Math.sin(this.time * 1.8 + i) * 0.07);
        g.sprite(spriteFor(c), cx, p.y + this.cell / 2 - 1, { center: true, sx, sy, variant: flash ? "white" : "normal" });
        if (c.stuck) g.sprite("ws_barnacles", cx, p.y + this.cell / 2 - 1, { center: true, sx, sy, variant: flash ? "white" : "normal" });
      }
    }
  }

  /** A dust sheet over a cell; `lift` 0..1 animates it lifting off and fading. */
  private drawSheet(g: Gfx, x: number, y: number, i: number, lift: number): void {
    const sq = this.anims.get(i);
    const dy = Math.round(-lift * 12);
    const inset = Math.round(lift * 4);
    const alpha = 1 - lift;
    if (alpha <= 0) return;
    const wob = sq && sq.t >= 0 && !lift ? Math.round(Math.sin(sq.t * 40)) : 0;
    const ctx = g.ctx;
    ctx.globalAlpha = alpha;
    const x0 = x + 1 + inset + wob;
    const y0 = y + 1 + dy + inset;
    const w = this.cell - 2 - inset * 2;
    const h = this.cell - 2 - inset * 2;
    // Draped linen: light from the top left, a shaded hem, diagonal folds.
    g.rect(x0, y0, w, h, "r");
    g.rect(x0, y0, w - 1, h - 2, "s");
    g.rect(x0 + 1, y0, w - 3, 1, "6");
    g.rect(x0, y0 + 1, 1, h - 4, "6");
    const f = (i * 5) % 7;
    for (let k = 0; k < h - 4; k++) {
      const fx = x0 + 3 + f + Math.floor(k / 2);
      if (fx < x0 + w - 2) {
        g.pixel(fx, y0 + 2 + k, "r");
        g.pixel(fx - 1, y0 + 2 + k, "6");
      }
      const fx2 = fx - 9;
      if (fx2 > x0 + 1 && k > 4) g.pixel(fx2, y0 + 2 + k, "r");
    }
    // Scalloped hem.
    for (let k = 1; k < w - 1; k += 3) g.pixel(x0 + k, y0 + h - 1, "8");
    // A few specks of dust.
    g.pixel(x0 + 3 + ((i * 3) % 8), y0 + 4 + ((i * 7) % 9), "7");
    g.pixel(x0 + 12 - ((i * 5) % 6), y0 + 13 - ((i * 2) % 5), "7");
    ctx.globalAlpha = 1;
  }

  private drawSelection(g: Gfx, x: number, y: number): void {
    // Corner brackets that breathe in and out.
    const o = Math.sin(this.time * 3.5) > 0 ? 0 : 1;
    const k: PaletteKey = "3";
    for (const [cx, cy, dx, dy] of [[x, y, 1, 1], [x + this.cell - 1, y, -1, 1], [x, y + this.cell - 1, 1, -1], [x + this.cell - 1, y + this.cell - 1, -1, -1]] as const) {
      const px = cx + dx * o;
      const py = cy + dy * o;
      g.rect(dx > 0 ? px : px - 3, py, 4, 1, k);
      g.rect(px, dy > 0 ? py : py - 3, 1, 4, k);
    }
  }

  private drawCrate(g: Gfx): void {
    const c = this.crate;
    const hot = this.dragging && this.inCrate(this.dragPos);
    const gulp = this.crateT > 0 ? wobble(this.crateT / 0.5, 0.12) : ([1, 1] as [number, number]);
    g.rectA(c.x + 3, c.y + 3, c.w, c.h, "0", 0.35);
    g.panel(c.x, c.y, c.w, c.h, hot ? "g" : "d", "a", hot ? "f" : "e");
    // Slats and an open/closed lid.
    for (let y = c.y + 8; y < c.y + c.h - 2; y += 6) g.rect(c.x + 2, y, c.w - 4, 1, "c");
    const lid = hot ? -4 : this.crateT > 0 ? -2 : 0;
    g.rect(c.x - 1, c.y + lid, c.w + 2, 4, "0");
    g.rect(c.x, c.y + 1 + lid, c.w, 2, hot ? "h" : "b");
    g.sprite("res_goods", c.x + c.w / 2, c.y + 16, { center: true, sx: gulp[0], sy: gulp[1] });
    g.text(t("Crate"), c.x + c.w / 2, c.y + c.h + 3, "f", { align: "center", shadow: "0" });
  }

  /** What the picked item is and makes, or how to play: beside the crate, or in the side column. */
  private drawInfo(g: Gfx): void {
    const c = this.crate;
    const F = this.frame;
    const tx = c.x + c.w + 6;
    const tw = F.side ? F.side.w - 10 : Math.round(this.toScreen({ x: this.bx + COLS * this.cell, y: 0 }).x) - tx;
    const sel = this.selected !== null ? this.s.cells[this.selected] : null;
    let lines: string[];
    if (sel?.kind === "item") {
      const top = maxLevel(sel.chain);
      const next = sel.level < top ? t("Merge two for: {name}", { name: itemName(sel.chain, sel.level + 1) }) : t("Finest of its kind!");
      const haul = sel.chain === RARE ? HAUL[sel.level]! : sel.chain === SALVAGE ? SALVAGE_HAUL[sel.level]! : 0;
      const crate = haul ? t(". Crate pays {n}.", { n: haul }) : "";
      const info = sel.stuck ? t("Barnacled! Drop a twin onto it.") : next + crate;
      lines = [`${itemName(sel.chain, sel.level)}`, `${t(CHAIN_DEFS[sel.chain].name)} ${sel.level}/${top}`, ...wrapText(info, tw)];
    } else if (sel?.kind === "flotsam") {
      const how = sel.hits > 1 ? t("Iron bands: merge next to it twice.") : t("Merge next to it to break it open.");
      lines = [sel.hits > 1 ? t("Banded Crate") : t("Flotsam Crate"), ...wrapText(t("Holds salvage. {how}", { how }), tw)];
    } else if (sel?.kind === "gen") {
      lines = [t(CHAIN_DEFS[sel.chain].generator!), ...wrapText(t("Tap for {name}. Sometimes a rare beach find!", { name: t(CHAIN_DEFS[sel.chain].items[0]!) }), tw)];
    } else {
      lines = wrapText(t("Tap a pile or basket for items. Drag twin items together to merge."), tw);
    }
    if (F.side) {
      const last = this.orderRect(ORDER_SLOTS - 1);
      const under = drawSideNote(g, F, lines, !!sel, last.y + last.h + 4, sel?.kind === "item" ? 5 : 0);
      if (sel?.kind === "item") this.drawPips(g, sel.chain, sel.level, Math.floor((F.side.w - maxLevel(sel.chain) * 5 + 1) / 2), under);
      return;
    }
    const most = 5;
    upTo(lines, most).forEach((l, k) => g.text(l, tx, c.y - 1 + k * LINE_H, k === 0 && sel ? "g" : "f", { shadow: "0" }));
    // Level pips, below the crate's foot or below the text if that runs longer.
    if (sel?.kind === "item") this.drawPips(g, sel.chain, sel.level, tx, c.y + Math.max(c.h + 3, Math.min(lines.length, most) * LINE_H + 1));
  }

  /** A pip for each level of a chain from (x, y), lit up to `level`. */
  private drawPips(g: Gfx, chain: ChainId, level: number, x: number, y: number): void {
    for (let l = 1; l <= maxLevel(chain); l++) g.rect(x + (l - 1) * 5, y, 4, 3, l <= level ? (chain === RARE ? "5" : chain === SALVAGE ? "4" : "g") : "a");
  }

  private drawDragged(g: Gfx): void {
    if (!this.dragging || this.downCell === null) return;
    const c = this.s.cells[this.downCell];
    if (!c) return;
    const lean = Math.max(-0.08, Math.min(0.08, this.dragVel * 0.015));
    g.ellipse(this.dragPos.x + 2, this.dragPos.y + 4, 7, 2, "0", 0.3);
    g.sprite(spriteFor(c), this.dragPos.x, this.dragPos.y - 8, { center: true, sx: 1 + Math.abs(lean), sy: 1 - Math.abs(lean) * 0.6 });
  }
}

/** Lamplight on the workbench: bright in the middle, the far ends dim. */
const BENCH_LIGHT: readonly Wash[] = [["0", 0.32], ["0", 0.2], ["0", 0.08], ["0", 0], ["g", 0.06]];

/** A wooden smoothing plane lying on the bench, its iron showing. */
function handPlane(g: Gfx, x: number, y: number): void {
  g.rectA(x + 3, y + 3, 26, 8, "0", 0.3);
  g.rect(x, y, 26, 8, "0");
  g.rect(x + 1, y + 1, 24, 6, "d");
  g.rect(x + 1, y + 1, 24, 1, "e");
  g.rect(x + 1, y + 6, 24, 1, "c");
  // The iron and its wedge, and the tote at the back.
  g.rect(x + 11, y + 1, 3, 6, "0");
  g.rect(x + 12, y + 2, 1, 4, "v");
  g.rect(x + 14, y + 2, 3, 4, "b");
  g.rect(x + 20, y - 2, 5, 4, "0");
  g.rect(x + 21, y - 1, 3, 2, "c");
}

/** A try square: a dark wooden stock with a steel blade at right angles. */
function trySquare(g: Gfx, x: number, y: number): void {
  g.rectA(x + 2, y + 2, 5, 18, "0", 0.3);
  g.rectA(x + 2, y + 2, 22, 4, "0", 0.3);
  g.rect(x, y, 5, 18, "0");
  g.rect(x + 1, y + 1, 3, 16, "b");
  g.rect(x + 1, y + 1, 1, 16, "c");
  g.rect(x + 5, y + 1, 18, 3, "0");
  g.rect(x + 5, y + 2, 17, 1, "u");
  for (let k = 8; k < 22; k += 3) g.pixel(x + k, y + 1, "t");
  g.pixel(x + 2, y + 5, "g");
  g.pixel(x + 2, y + 12, "g");
}

/** Three chisels laid side by side, handles up. */
function chisels(g: Gfx, x: number, y: number): void {
  for (let k = 0; k < 3; k++) {
    const cx = x + k * 9;
    const len = 18 - k * 2;
    g.rectA(cx + 2, y + 2, 4, len, "0", 0.3);
    g.rect(cx, y, 4, 8, "0");
    g.rect(cx + 1, y + 1, 2, 6, k === 1 ? "i" : "c");
    g.pixel(cx + 1, y + 1, k === 1 ? "k" : "d");
    g.rect(cx + 1, y + 8, 2, len - 8, "0");
    g.rect(cx + 1, y + 8, 1, len - 9, "u");
  }
}

/** A hand saw: a steel blade with teeth along its foot and a wooden handle. */
function handSaw(g: Gfx, x: number, y: number): void {
  g.rectA(x + 3, y + 3, 40, 8, "0", 0.3);
  for (let t = 0; t < 32; t++) {
    const hh = 7 - Math.round(t * 0.12);
    g.rect(x + 10 + t, y + 1 + (7 - hh), 1, hh, "0");
    if (hh > 2) g.rect(x + 10 + t, y + 2 + (7 - hh), 1, hh - 2, t % 6 === 0 ? "v" : "u");
    if (t % 2 === 0) g.pixel(x + 10 + t, y + 8, "t");
  }
  g.rect(x, y, 11, 9, "0");
  g.rect(x + 1, y + 1, 9, 7, "c");
  g.rect(x + 1, y + 1, 9, 1, "d");
  g.rect(x + 3, y + 3, 5, 3, "0");
  g.pixel(x + 9, y + 4, "g");
}

/** A tin of nails, a few spilled beside it. */
function nailPot(g: Gfx, x: number, y: number): void {
  footShadow(g, x + 5, y, 7, 0.3);
  g.rect(x, y - 9, 10, 9, "0");
  g.rect(x + 1, y - 8, 8, 8, "u");
  g.rect(x + 1, y - 8, 2, 8, "v");
  g.rect(x + 7, y - 8, 2, 8, "t");
  g.rect(x + 1, y - 9, 8, 2, "9");
  for (let k = 0; k < 4; k++) g.pixel(x + 2 + k * 2, y - 10, "v");
  for (const [nx, ny] of [[12, -2], [14, 0], [11, 1]] as const) {
    g.rect(x + nx, y + ny, 3, 1, "t");
    g.pixel(x + nx, y + ny, "v");
  }
}

/** A carpenter's mallet: a square beech head on a short handle. */
function mallet(g: Gfx, x: number, y: number): void {
  g.rectA(x + 3, y + 3, 30, 10, "0", 0.3);
  g.rect(x + 12, y + 4, 20, 3, "0");
  g.rect(x + 13, y + 5, 18, 1, "d");
  g.rect(x, y, 13, 11, "0");
  g.rect(x + 1, y + 1, 11, 9, "d");
  g.rect(x + 1, y + 1, 11, 1, "e");
  g.rect(x + 1, y + 1, 1, 9, "e");
  g.rect(x + 1, y + 9, 11, 1, "c");
  g.rect(x + 3, y + 3, 6, 1, "c");
}
