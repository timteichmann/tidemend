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
import { entries } from "../../core/economy";
import type { Game } from "../../core/game";
import { audio } from "../../engine/audio";
import { RESOURCES, type Bundle, type ResourceId } from "../../core/resources";
import { contentX, type Point } from "../../engine/display";
import { wrapText } from "../../engine/font";
import { Critters, isTap } from "../../art/critters";
import { CalmClock, Particles, chance, clamp01, easeInOut, easeInQuad, easeOutBack, easeOutQuad, lerp, pickOne, rand, wobble } from "../../engine/fx";
import type { Gfx } from "../../engine/gfx";
import type { PaletteKey } from "../../engine/palette";
import { freshSeed } from "../../engine/rng";
import type { Scene } from "../../engine/scene";
import { Layer } from "../../engine/layer";
import { ButtonGroup } from "../../engine/ui";
import {
  CHAIN_DEFS, COLS, HAUL, ORDER_SLOTS, RARE, ROWS, canMerge, deliver, drop, findMergePair, findOrderItems, itemName,
  maxLevel, neighbours, newWorkshop, packItem, parseWorkshop, placeGenerators, spawnFrom, spriteFor, washIn, encrust, type ChainId, type Order,
  type WorkshopState,
} from "./logic";
import "./sprites";
import { tradeStage } from "../stage";
import * as topBar from "../topbar";

const CELL = 24;
const DRAG_START = 3;
/** Seconds without input before a merge hint wiggles. */
const HINT_AFTER = 6;
const TOP_RESOURCES: ResourceId[] = ["timber", "iron", "cloth"];

/** Per-chain particle look: sawdust, sparks, fluff, shavings, brass glints, hemp fibres, sand and glitter. */
const CHAIN_FX: Record<ChainId, { colors: PaletteKey[]; g: number; windy: number }> = {
  wood: { colors: ["d", "e", "c"], g: 90, windy: 0 },
  iron: { colors: ["g", "f", "v", "h"], g: 140, windy: 0 },
  cloth: { colors: ["6", "s", "k"], g: -10, windy: 6 },
  carving: { colors: ["e", "f", "d"], g: 60, windy: 3 },
  brass: { colors: ["g", "f", "h", "6"], g: 140, windy: 0 },
  rope: { colors: ["e", "d", "s"], g: 50, windy: 4 },
  beach: { colors: ["e", "5", "6", "g"], g: 70, windy: 0 },
};
/** Splinters and bands flying off a flotsam crate. */
const SPLINTERS: PaletteKey[] = ["d", "c", "b", "e"];
const BANDS: PaletteKey[] = ["u", "t", "v"];
/** Barnacle shells and weed scraped off an item. */
const SHELLS: PaletteKey[] = ["6", "7", "8", "o"];
/** Colours of the glitter around beach finds. */
const RARE_GLINT: PaletteKey[] = ["6", "g", "5"];

interface Floater {
  text: string;
  icon?: string;
  x: number;
  y: number;
  t: number;
  color: PaletteKey;
}

/** A sprite travelling along an arc; `land` runs on arrival. */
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

export function loadWorkshop(game: Game): WorkshopState {
  const stage = tradeStage(game, "workshop");
  const s = parseWorkshop(game.state.trades.workshop, stage) ?? newWorkshop(freshSeed(), stage);
  s.stage = stage;
  game.state.trades.workshop = s;
  return s;
}

export class WorkshopScene implements Scene {
  private ws: WorkshopState;
  private ui = new ButtonGroup();
  private time = 0;
  private calm = new CalmClock();
  private bx = 0;
  private by = 0;
  private crate = { x: 0, y: 0, w: 30, h: 28 };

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
  private critters = new Critters(() => ({ left: 0, right: this.game.display.w }));
  private floaters: Floater[] = [];
  private flyers: Flyer[] = [];
  private anims = new Map<number, CellAnim>();
  /** Cells whose item is still on its way there. */
  private hidden = new Map<number, number>();
  private cards = new Map<number, CardAnim>();
  /** Dust sheets being pulled off: cell index -> seconds since. */
  private sheetsOff = new Map<number, number>();
  /** Reward icons still flying, per resource; counters show the total minus these. */
  private pending = new Map<ResourceId, number>();
  private bumps = new Map<ResourceId, number>();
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
  private unsubscribe: (() => void) | null = null;

  constructor(private game: Game) {
    this.ws = loadWorkshop(game);
  }

  enter(): void {
    placeGenerators(this.ws);
    this.layout();
    this.unsubscribe = this.game.display.onResize(() => this.layout());
    // Items tumble onto the board when the workshop opens.
    this.ws.cells.forEach((c, i) => {
      if (c) this.anims.set(i, { t: -((i % COLS) + Math.floor(i / COLS)) * 0.025, dur: 0.4, amount: 0.1 });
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
    this.crate.x = this.bx;
    this.crate.y = this.by + ROWS * CELL + 6;
    this.ui.clear();
    topBar.addButtons(this.ui, this.game);
    // Random knots and grain streaks for the workbench backdrop.
    this.grain = Array.from({ length: Math.floor(h / 4) }, () => ({ x: rand(0, w), y: rand(0, h), w: rand(4, 20) }));
    this.backLayer.invalidate();
  }

  private persist(): void {
    this.game.state.trades.workshop = this.ws;
    this.game.save();
  }

  // ---- geometry ----

  private cellAt(p: Point): number | null {
    const x = Math.floor((p.x - this.bx) / CELL);
    const y = Math.floor((p.y - this.by) / CELL);
    if (x < 0 || y < 0 || x >= COLS || y >= ROWS) return null;
    return y * COLS + x;
  }

  private cellPos(i: number): Point {
    return { x: this.bx + (i % COLS) * CELL, y: this.by + Math.floor(i / COLS) * CELL };
  }

  private cellCenter(i: number): Point {
    const p = this.cellPos(i);
    return { x: p.x + CELL / 2, y: p.y + CELL / 2 };
  }

  private orderRect(slot: number) {
    return { x: contentX(this.game.display.w) + 4 + slot * 58, y: 19, w: 56, h: 52 };
  }

  private orderAt(p: Point): number | null {
    for (let i = 0; i < ORDER_SLOTS; i++) {
      const r = this.orderRect(i);
      if (p.x >= r.x && p.x < r.x + r.w && p.y >= r.y && p.y < r.y + r.h) return i;
    }
    return null;
  }

  /** Bare workbench: not the board, the crate, an order or the top bar. */
  private onBench(p: Point): boolean {
    const m = 5;
    const onBoard = p.x >= this.bx - m && p.x < this.bx + COLS * CELL + m && p.y >= this.by - m && p.y < this.by + ROWS * CELL + m;
    return p.y > 22 && this.orderAt(p) === null && !onBoard && !this.inCrate(p);
  }

  private inCrate(p: Point): boolean {
    const c = this.crate;
    return p.x >= c.x - 2 && p.x < c.x + c.w + 2 && p.y >= c.y - 2 && p.y < c.y + c.h + 2;
  }

  /** Where a resource counter sits in the top bar (falls back to the title for off-trade resources). */
  private counterPos(id: ResourceId): Point {
    return topBar.counterPos(this.game.display.w, this.counters(), id);
  }

  private counters(): topBar.Counter[] {
    return TOP_RESOURCES.map((id) => ({ id, amount: this.shownAmount(id), bump: this.bumps.has(id) }));
  }

  private shownAmount(id: ResourceId): number {
    return this.game.state.resources[id] - (this.pending.get(id) ?? 0);
  }

  // ---- input ----

  pointerDown(p: Point): void {
    this.idle = 0;
    if (this.ui.down(p)) return;
    this.downAt = p;
    this.dragPos = p;
    this.dragging = false;
    const i = this.cellAt(p);
    this.downCell = i !== null && this.ws.cells[i] && !this.hidden.has(i) && !this.unlocking.has(i) ? i : null;
    this.downOrder = this.orderAt(p);
  }

  pointerMove(p: Point): void {
    this.ui.move(p);
    if (!this.downAt) return;
    this.dragVel = lerp(this.dragVel, p.x - this.dragPos.x, 0.5);
    this.dragPos = p;
    if (!this.dragging && this.downCell !== null && Math.hypot(p.x - this.downAt.x, p.y - this.downAt.y) > DRAG_START) {
      const c = this.ws.cells[this.downCell];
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
    const from = this.downCell;
    if (this.dragging && from !== null) this.finishDrag(from, p);
    else if (from !== null && this.cellAt(p) === from) this.tapCell(from);
    else if (this.downOrder !== null && this.orderAt(p) === this.downOrder) this.tapOrder(this.downOrder);
    else if (!this.dragging && this.downAt) {
      const i = this.cellAt(p);
      if (i !== null && this.ws.dust[i] && i === this.cellAt(this.downAt)) {
        this.game.toasts.show("MERGE NEXT TO A DUST SHEET");
        audio.sfx("invalid");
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
    const c = this.ws.cells[i];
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
      const c = this.ws.cells[from];
      const refund = packItem(this.ws, from);
      if (refund === null) return;
      audio.sfx("drop");
      const cr = this.crate;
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
      this.reward(refund, cr.x + cr.w / 2, cr.y);
      this.selected = null;
      this.unlockGenerators();
      this.persist();
      return;
    }
    const to = this.cellAt(p);
    const dustBefore = this.ws.dust.slice();
    const cellsBefore = this.ws.cells.slice();
    const scraped = to !== null && cellsBefore[to]?.kind === "item" && (cellsBefore[to] as { stuck?: true }).stuck === true;
    const r = to === null || this.hidden.has(to) ? "none" : drop(this.ws, from, to);
    if (to === null || r === "none") {
      // Snap back home; a refused drop onto another cell gets a soft "no".
      if (to !== null && to !== from) audio.sfx("invalid");
      this.flyInto(from, lifted, 0.16, 4, () => this.squash(from, 0.3, 0.08));
      return;
    }
    this.selected = to;
    if (r === "merge") {
      const uncovered = dustBefore.flatMap((d, i) => (d && !this.ws.dust[i] ? [i] : []));
      // Sheets stay put (and finds stay hidden) until the merge lands.
      for (const i of uncovered) {
        this.sheetsOff.set(i, -0.1);
        if (this.ws.cells[i]) this.anims.set(i, { t: -0.3, dur: 0.4, amount: 0.12, flash: 0.06 });
      }
      // Crates next to the merge take a knock; one that breaks may hold a find.
      const knocked = neighbours(to).filter((i) => cellsBefore[i]?.kind === "flotsam");
      for (const i of knocked) if (this.ws.cells[i]?.kind === "item") this.anims.set(i, { t: -0.25, dur: 0.4, amount: 0.12, flash: 0.06 });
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
    const c = this.ws.cells[i];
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
    const label = itemName(c.chain, c.level).toUpperCase() + (this.combo > 1 ? ` x${this.combo}` : "");
    this.floaters.push({ text: label, x, y: y - 10, t: 0, color: this.combo > 1 ? "g" : "6" });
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
      this.fx.add({ x: p.x + rand(3, CELL - 3), y: p.y + rand(4, CELL - 4), vx: rand(-12, 12), vy: rand(-20, -6), drag: 0.1, life: rand(0.5, 0.9), color: pickOne<PaletteKey>(["7", "8", "s"]), size: 2 });
    }
    if (this.ws.cells[i]) {
      this.anims.set(i, { t: -0.2, dur: 0.4, amount: 0.12, flash: 0.06 });
      const c = this.cellCenter(i);
      this.fx.burst(c.x, c.y, 8, 30, { life: 0.6, twinkle: true, drag: 0.05 }, ["6", "g"]);
    }
  }

  /** A crate takes a knock: its bands spring off, or it bursts into splinters. */
  private knockFx(i: number): void {
    const p = this.cellCenter(i);
    const c = this.ws.cells[i];
    if (c?.kind === "flotsam") {
      audio.sfx("tick", 2);
      this.squash(i, 0.35, 0.14, 0.06);
      this.fx.burst(p.x, p.y, 10, 55, { g: 160, size: 2 }, BANDS);
      this.floaters.push({ text: "CRACK!", x: p.x, y: p.y - 10, t: 0, color: "7" });
      return;
    }
    audio.sfx("drop");
    audio.sfx("slide");
    this.shake = Math.max(this.shake, 0.05);
    this.fx.burst(p.x, p.y, 18, 70, { g: 180, size: 2 }, SPLINTERS);
    this.puff(p.x, p.y + 6, ["7", "s"], 6);
    if (c) this.fx.burst(p.x, p.y, 8, 30, { life: 0.6, twinkle: true, drag: 0.05 }, c.kind === "item" && c.chain === RARE ? RARE_GLINT : ["6", "g"]);
    if (this.selected === i && !c) this.selected = null;
  }

  /** Barnacles fly off an item that a twin was merged onto. */
  private scrapeFx(i: number): void {
    const p = this.cellCenter(i);
    audio.sfx("scuttle");
    this.fx.burst(p.x, p.y, 14, 60, { g: 170, size: 2 }, SHELLS);
    this.floaters.push({ text: "SCRAPED CLEAN!", x: p.x, y: p.y - 18, t: 0, color: "5" });
  }

  /** Barnacles crust onto an item with a wet crunch. */
  private encrustFx(i: number): void {
    const p = this.cellCenter(i);
    audio.sfx("scuttle");
    this.squash(i, 0.4, 0.14, 0.06);
    this.fx.burst(p.x, p.y + 4, 10, 35, { g: 120, size: 2 }, ["5", "4", "7"]);
    this.floaters.push({ text: "BARNACLES!", x: p.x, y: p.y - 10, t: 0, color: "7" });
  }

  /** A crate drifts in from the side of the board and lands with a splash. */
  private washInFx(at: number): void {
    const p = this.cellCenter(at);
    const fromLeft = at % COLS < COLS / 2;
    const from = { x: fromLeft ? this.bx - 20 : this.bx + COLS * CELL + 20, y: p.y - 6 };
    this.flyInto(at, from, 0.5, 18, () => {
      audio.sfx("splash");
      this.squash(at, 0.45, 0.18);
      this.fx.burst(p.x, p.y + 8, 12, 45, { g: 140, size: 2 }, ["5", "4", "6"]);
      this.floaters.push({ text: "WASHED IN!", x: p.x, y: p.y - 10, t: 0, color: "5" });
    });
  }

  private squash(i: number, dur: number, amount: number, flash?: number): void {
    this.anims.set(i, { t: 0, dur, amount, flash });
  }

  private tapCell(i: number): void {
    const c = this.ws.cells[i];
    if (!c) return;
    // (Dusty cells are always empty, see logic.ts.)
    if (c.kind === "gen") {
      const at = spawnFrom(this.ws, i);
      this.squash(i, 0.3, 0.12);
      if (at === null) {
        this.game.toasts.show("BOARD FULL - MERGE OR PACK ITEMS");
        audio.sfx("invalid");
        return;
      }
      const g = this.cellCenter(i);
      const rare = this.ws.cells[at]?.kind === "item" && (this.ws.cells[at] as { chain: ChainId }).chain === RARE;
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
          this.floaters.push({ text: "RARE FIND!", x: p.x, y: p.y - 10, t: 0, color: "g" });
        } else {
          this.squash(at, 0.35, 0.12);
        }
        this.puff(p.x, p.y + 7, ["f", "e"], 3);
      });
      if (rare) this.selected = at;
      const box = washIn(this.ws);
      if (box !== null) this.washInFx(box);
      const crusted = encrust(this.ws, at);
      if (crusted !== null) this.encrustFx(crusted);
      this.persist();
      if (rare) return;
    } else if (c.kind === "flotsam") {
      this.squash(i, 0.3, 0.1);
      audio.sfx("invalid");
      this.game.toasts.show(c.hits > 1 ? "MERGE NEXT TO IT TWICE TO BREAK IT" : "MERGE NEXT TO IT TO BREAK IT");
    } else if (c.stuck) {
      this.squash(i, 0.3, 0.06);
      audio.sfx("invalid");
      this.game.toasts.show("STUCK! DROP A TWIN ONTO IT");
    } else {
      this.squash(i, 0.3, 0.08);
      audio.sfx("tick");
    }
    this.selected = i;
  }

  private tapOrder(slot: number): void {
    const order = this.ws.orders[slot];
    if (!order || this.cards.has(slot)) return;
    const cells = findOrderItems(this.ws, order);
    if (!cells) {
      this.game.toasts.show(`${order.patron.toUpperCase()} IS STILL WAITING`);
      audio.sfx("invalid");
      return;
    }
    // Capture the items before the rules remove them.
    const leaving = cells.map((i) => ({ sprite: spriteFor(this.ws.cells[i]!), from: this.cellCenter(i) }));
    const reward = deliver(this.ws, slot)!;
    const r = this.orderRect(slot);
    const target = { x: r.x + r.w / 2, y: r.y + 19 };
    // The card thanks you once the last item lands.
    this.cards.set(slot, { old: order, t: -(0.35 + (leaving.length - 1) * 0.08) });
    leaving.forEach((it, k) => {
      this.flyers.push({
        ...it, to: target, t: 0, dur: 0.35, arc: 30, delay: k * 0.08,
        land: () => {
          this.fx.burst(target.x, target.y, 10, 60, { g: 80, size: 2 }, ["g", "k", "6", "p"]);
          if (k === leaving.length - 1) {
            audio.sfx("reward");
            this.reward(reward, target.x, target.y + 10, 0.15);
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
    for (const p of placeGenerators(this.ws)) {
      if (p.moved !== undefined) this.flyInto(p.moved, this.cellCenter(p.at), 0.3, 12, () => this.squash(p.moved!, 0.3, 0.1));
      this.anims.set(p.at, { t: -delay, dur: 0.6, amount: 0.25, flash: 0.1 });
      this.unlocking.set(p.at, delay);
      this.game.toasts.show(`NEW: ${CHAIN_DEFS[p.chain].generator!.toUpperCase()}!`);
    }
  }

  /** Grant resources and fly their icons to the counters in the top bar. */
  private reward(b: Bundle, x: number, y: number, delay = 0): void {
    b = this.game.grant(b);
    entries(b).forEach(([id, n], k) => {
      const icon = RESOURCES[id].icon;
      this.floaters.push({ text: `+${n}`, icon, x, y: y - k * 9, t: 0, color: "f" });
      const shown = Math.min(n, 6);
      const per = n / shown;
      for (let m = 0; m < shown; m++) {
        const amount = Math.round(per * (m + 1)) - Math.round(per * m);
        this.pending.set(id, (this.pending.get(id) ?? 0) + amount);
        this.flyers.push({
          sprite: icon, from: { x: x + rand(-6, 6), y: y + rand(-4, 4) }, to: this.counterPos(id), t: 0, dur: 0.45 + m * 0.02,
          arc: rand(10, 25), delay: delay + 0.12 + k * 0.1 + m * 0.06,
          land: () => {
            this.pending.set(id, (this.pending.get(id) ?? 0) - amount);
            this.bumps.set(id, 0.2);
          },
        });
      }
    });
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
    for (const [k, v] of this.bumps) (v - dt <= 0 ? this.bumps.delete(k) : this.bumps.set(k, v - dt));
    for (const [k, v] of this.unlocking) {
      if (v - dt > 0) {
        this.unlocking.set(k, v - dt);
        continue;
      }
      this.unlocking.delete(k);
      const c = this.ws.cells[k];
      if (c?.kind !== "gen") continue;
      const p = this.cellCenter(k);
      audio.sfx("reward");
      this.fx.burst(p.x, p.y, 20, 60, { g: 80, size: 2 }, CHAIN_FX[c.chain].colors);
      this.fx.burst(p.x, p.y, 10, 35, { life: 0.8, twinkle: true, drag: 0.05 }, ["6", "g"]);
      this.ring(p.x, p.y, 14);
      this.floaters.push({ text: CHAIN_DEFS[c.chain].generator!.toUpperCase(), x: p.x, y: p.y - 12, t: 0, color: "g" });
      this.selected = k;
    }
    for (const [k, c] of this.cards) {
      c.t += dt;
      if (c.t > 1.1) this.cards.delete(k);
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
    this.ambient(dt);
  }

  /** Little bits of life: sparkles on finished items, hints when idle. */
  private ambient(dt: number): void {
    // Rates per second, so a fast screen doesn't sparkle more.
    this.ws.cells.forEach((c, i) => {
      if (c?.kind !== "item" || this.hidden.has(i)) return;
      // Finished items and beach finds glint now and then.
      const rate = c.level === maxLevel(c.chain) ? 0.5 : c.chain === RARE ? 0.35 : 0;
      if (rate && chance(dt * rate)) {
        const p = this.cellPos(i);
        this.fx.add({ x: p.x + rand(3, CELL - 3), y: p.y + rand(3, CELL - 6), vy: -6, life: 0.6, twinkle: true, color: pickOne(c.chain === RARE ? RARE_GLINT : ["6", "g"]), calm: true });
      }
    });
    // Dust motes drift up from the sheets now and then.
    this.ws.dust.forEach((d, i) => {
      if (!d || !chance(dt * 0.06)) return;
      const p = this.cellPos(i);
      this.fx.add({ x: p.x + rand(2, CELL - 2), y: p.y + rand(2, CELL - 6), vx: rand(-3, 3), vy: rand(-8, -4), life: rand(1, 1.8), color: "7", twinkle: true, calm: true });
    });
    if (this.idle > HINT_AFTER && !this.dragging) {
      const pair = findMergePair(this.ws);
      if (pair && Math.floor(this.idle * 10) % 60 === 0 && !this.anims.has(pair[0])) {
        for (const i of pair) this.squash(i, 0.8, 0.08);
      }
    }
  }

  draw(g: Gfx): void {
    const sh = this.shake > 0 ? Math.round(rand(-1, 1) * this.shake * 8) : 0;
    const sv = this.shake > 0 ? Math.round(rand(-1, 1) * this.shake * 6) : 0;
    if (sh || sv) {
      g.ctx.save();
      g.ctx.translate(sh, sv);
    }
    this.drawBackdrop(g);
    for (let i = 0; i < ORDER_SLOTS; i++) this.drawOrder(g, i);
    this.drawBoard(g);
    this.drawBottom(g);
    this.critters.draw(g);
    this.fx.draw(g);
    for (const f of this.flyers) this.drawFlyer(g, f);
    this.drawDragged(g);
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
        g.text(f.text, f.x, y - pop, f.color, { align: "center", shadow: "0" });
      }
    }
    this.ui.draw(g);
  }

  private drawFlyer(g: Gfx, f: Flyer): void {
    if (f.delay > 0) return;
    const t = clamp01(f.t);
    const x = lerp(f.from.x, f.to.x, easeInOut(t));
    const y = lerp(f.from.y, f.to.y, t) - Math.sin(t * Math.PI) * f.arc;
    const stretch = 1 + Math.sin(t * Math.PI) * 0.05;
    g.sprite(f.sprite, x, y, { center: true, sx: 1 / stretch, sy: stretch });
  }

  private drawBackdrop(g: Gfx): void {
    this.backLayer.draw(g, "", (lg) => this.paintBackdrop(lg));
  }

  private paintBackdrop(g: Gfx): void {
    g.clear("b");
    // Workbench planks with grain, knots and nails.
    for (let y = 0; y < g.h; y += 12) {
      g.rect(0, y, g.w, 1, "a");
      g.rect(0, y + 1, g.w, 1, "c");
      const off = (y * 7) % 60;
      for (let x = off; x < g.w; x += 60) {
        g.rect(x, y + 1, 1, 11, "a");
        g.pixel(x + 3, y + 3, "0");
        g.pixel(x - 3, y + 9, "0");
      }
    }
    for (const s of this.grain) g.rect(s.x, s.y, s.w, 1, "a");
  }

  private drawTopBar(g: Gfx): void {
    topBar.draw(g, "WORKSHOP", "g", this.counters());
  }

  private drawOrder(g: Gfx, slot: number): void {
    const anim = this.cards.get(slot);
    const r = this.orderRect(slot);
    // While animating: the old card says thanks and hops away, then the new one drops in.
    let order = this.ws.orders[slot];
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
    const ready = !thanks && (anim !== undefined || findOrderItems(this.ws, order) !== null);
    const pressed = this.downOrder === slot && !this.dragging;
    const bob = ready ? Math.round(Math.sin(this.time * 2.2 + slot) * 1) : 0;
    const off = (pressed ? 1 : 0) + dy + bob;
    const y = r.y + off;
    if (dy === 0) g.rectA(r.x + 2, r.y + r.h + 1, r.w - 4, 2, "0", 0.35);
    g.panel(r.x, y, r.w, r.h, thanks ? "p" : ready ? "q" : "f", ready || thanks ? "n" : "a");
    g.text(order.patron, r.x + r.w / 2, y + 3, "a", { align: "center" });
    if (thanks) {
      g.text("THANK", r.x + r.w / 2, y + 17, "n", { align: "center" });
      g.text("YOU!", r.x + r.w / 2, y + 24, "n", { align: "center" });
      g.sprite("ui_heart", r.x + r.w / 2, y + 38 + Math.round(Math.sin(this.time * 5)), { center: true });
      return;
    }
    this.drawWants(g, order, r.x, y + 10, r.w);
    const items = entries(order.reward);
    const totalW = items.reduce((s, [, n]) => s + 9 + String(n).length * 4 + 3, -3);
    let x = r.x + Math.floor((r.w - totalW) / 2);
    for (const [id, n] of items) {
      g.sprite(RESOURCES[id].icon, x, y + 30);
      g.text(String(n), x + 9, y + 31, "a");
      x += 9 + String(n).length * 4 + 3;
    }
    if (ready) {
      g.panel(r.x + 10, y + 39, r.w - 20, 10, "g", "a", "f");
      // A glint sweeps across the button.
      // Slowly, with a pause between sweeps.
      const sweep = ((this.time * 25) % 110) - 10;
      if (sweep > 0 && sweep < r.w - 22) g.rect(r.x + 11 + sweep, y + 40, 2, 8, "f");
      g.text("GIVE", r.x + r.w / 2, y + 41, "a", { align: "center" });
    } else {
      g.text("WANTS", r.x + r.w / 2, y + 42, "8", { align: "center" });
    }
  }

  private drawWants(g: Gfx, order: Order, x: number, y: number, w: number): void {
    const have = new Set<number>();
    const n = order.wants.length;
    order.wants.forEach((want, k) => {
      const cx = Math.round(x + (w * (k + 1)) / (n + 1));
      g.panel(cx - 10, y, 20, 19, "e", "d", null);
      g.sprite(spriteFor({ kind: "item", ...want }), cx, y + 9, { center: true });
      const i = this.ws.cells.findIndex((c, i) => !have.has(i) && c?.kind === "item" && !c.stuck && c.chain === want.chain && c.level === want.level);
      if (i >= 0) {
        have.add(i);
        g.sprite("ui_check", cx + 4, y + 13);
      }
    });
  }

  private drawBoard(g: Gfx): void {
    const bw = COLS * CELL;
    const bh = ROWS * CELL;
    // Frame with a soft drop shadow (drawn live: translucent pixels stay exact that way).
    g.rectA(this.bx - 2, this.by - 1, bw + 6, bh + 6, "0", 0.35);
    // Frame, tiles and resting dust sheets are one cached layer; a sheet that wobbles is drawn live.
    const wobbles = (i: number) => {
      const a = this.anims.get(i);
      return !!a && a.t >= 0;
    };
    let dust = "";
    for (let i = 0; i < COLS * ROWS; i++) dust += this.ws.dust[i] ? (wobbles(i) ? "w" : "d") : ".";
    this.boardLayer.draw(g, `${this.bx},${this.by},${dust}`, (lg) => {
      lg.rect(this.bx - 4, this.by - 4, bw + 8, bh + 8, "0");
      lg.rect(this.bx - 3, this.by - 3, bw + 6, bh + 6, "c");
      lg.rect(this.bx - 3, this.by - 3, bw + 6, 1, "d");
      lg.rect(this.bx - 1, this.by - 1, bw + 2, bh + 2, "a");
      for (let i = 0; i < COLS * ROWS; i++) {
        const p = this.cellPos(i);
        const light = ((i % COLS) + Math.floor(i / COLS)) % 2 === 0;
        // Bevelled tile: lit top-left edge, shaded bottom-right edge.
        lg.rect(p.x, p.y, CELL, CELL, light ? "f" : "e");
        lg.rect(p.x, p.y, CELL, 1, light ? "6" : "f");
        lg.rect(p.x, p.y + CELL - 1, CELL, 1, light ? "e" : "d");
        if (dust[i] === "d") this.drawSheet(lg, p.x, p.y, i, 0);
      }
    });
    const dragged = this.dragging ? this.downCell : null;
    const draggedCell = dragged !== null ? this.ws.cells[dragged] ?? null : null;
    const hover = this.dragging ? this.cellAt(this.dragPos) : null;

    for (let i = 0; i < COLS * ROWS; i++) {
      const p = this.cellPos(i);
      const c = this.ws.cells[i];
      if (this.ws.dust[i]) {
        if (dust[i] === "w") this.drawSheet(g, p.x, p.y, i, 0);
        continue;
      }
      const off = this.sheetsOff.get(i);
      if (off !== undefined) this.drawSheet(g, p.x, p.y, i, Math.max(0, off) / 0.5);
      if (dragged !== null && i !== dragged && canMerge(draggedCell, c ?? null)) {
        const pulse = Math.sin(this.time * 10) > 0;
        g.rectA(p.x, p.y, CELL, CELL, "g", pulse ? 0.55 : 0.3);
        g.frame(p.x, p.y, CELL, CELL, i === hover ? "6" : "h");
      } else if (i === hover && i !== dragged) {
        g.frame(p.x + 1, p.y + 1, CELL - 2, CELL - 2, "c");
      }
      if (i === this.selected && !this.dragging) this.drawSelection(g, p.x, p.y);
    }

    // Items in a second pass so stretched sprites can overlap tile edges.
    for (let i = 0; i < COLS * ROWS; i++) {
      const c = this.ws.cells[i];
      if (!c || i === dragged || this.hidden.has(i)) continue;
      const p = this.cellPos(i);
      const cx = p.x + CELL / 2;
      const a = this.anims.get(i);
      let [sx, sy] = a && a.t >= 0 ? wobble(a.t / a.dur, a.amount) : [1, 1];
      if (a && a.t < 0) continue;
      if (!a && c.kind === "item") {
        // Idle breathing: a slow, one-pixel rise, every item on its own beat.
        if (Math.sin(this.time * 0.9 + this.phases[i]!) > 0.94) sy = 1.06;
      }
      const shadowW = c.kind === "gen" ? 8 : 6;
      g.ellipse(cx, p.y + CELL - 4, shadowW * sx, 2, "0", 0.18);
      const flash = a?.flash !== undefined && a.t < a.flash;
      if (c.kind === "gen") {
        // Generators hop now and then to invite a tap.
        const hop = Math.sin(this.time * 1.1 + i) > 0.99 ? -1 : 0;
        g.sprite(spriteFor(c), cx, p.y + CELL / 2 - 1 + hop, { center: true, sx, sy, variant: flash ? "white" : "normal" });
      } else if (c.kind === "flotsam") {
        g.sprite(spriteFor(c), cx, p.y + CELL / 2 - 1, { center: true, sx, sy, variant: flash ? "white" : "normal" });
      } else {
        if (c.level === maxLevel(c.chain)) g.rectA(p.x + 2, p.y + 2, CELL - 4, CELL - 4, "g", 0.25 + Math.sin(this.time * 1.8 + i) * 0.1);
        else if (c.chain === RARE) g.rectA(p.x + 2, p.y + 2, CELL - 4, CELL - 4, "5", 0.2 + Math.sin(this.time * 1.8 + i) * 0.08);
        g.sprite(spriteFor(c), cx, p.y + CELL / 2 - 1, { center: true, sx, sy, variant: flash ? "white" : "normal" });
        if (c.stuck) g.sprite("ws_barnacles", cx, p.y + CELL / 2 - 1, { center: true, sx, sy, variant: flash ? "white" : "normal" });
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
    const w = CELL - 2 - inset * 2;
    const h = CELL - 2 - inset * 2;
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
    for (const [cx, cy, dx, dy] of [[x, y, 1, 1], [x + CELL - 1, y, -1, 1], [x, y + CELL - 1, 1, -1], [x + CELL - 1, y + CELL - 1, -1, -1]] as const) {
      const px = cx + dx * o;
      const py = cy + dy * o;
      g.rect(dx > 0 ? px : px - 3, py, 4, 1, k);
      g.rect(px, dy > 0 ? py : py - 3, 1, 4, k);
    }
  }

  private drawBottom(g: Gfx): void {
    const c = this.crate;
    const hot = this.dragging && this.inCrate(this.dragPos);
    const gulp = this.crateT > 0 ? wobble(this.crateT / 0.5, 0.12) : ([1, 1] as [number, number]);
    g.rectA(c.x + 2, c.y + c.h, c.w - 2, 2, "0", 0.35);
    g.panel(c.x, c.y, c.w, c.h, hot ? "g" : "d", "a", hot ? "f" : "e");
    // Slats and an open/closed lid.
    for (let y = c.y + 8; y < c.y + c.h - 2; y += 6) g.rect(c.x + 2, y, c.w - 4, 1, "c");
    const lid = hot ? -4 : this.crateT > 0 ? -2 : 0;
    g.rect(c.x - 1, c.y + lid, c.w + 2, 4, "0");
    g.rect(c.x, c.y + 1 + lid, c.w, 2, hot ? "h" : "b");
    g.sprite("res_goods", c.x + c.w / 2, c.y + 16, { center: true, sx: gulp[0], sy: gulp[1] });
    g.text("CRATE", c.x + c.w / 2, c.y + c.h + 3, "f", { align: "center", shadow: "0" });

    const tx = c.x + c.w + 6;
    const tw = this.bx + COLS * CELL - tx;
    const sel = this.selected !== null ? this.ws.cells[this.selected] : null;
    let lines: string[];
    if (sel?.kind === "item") {
      const top = maxLevel(sel.chain);
      const next = sel.level < top ? `MERGE TWO FOR: ${itemName(sel.chain, sel.level + 1)}` : "FINEST OF ITS KIND!";
      const crate = sel.chain === RARE ? `. CRATE PAYS ${HAUL[sel.level]}.` : "";
      const info = sel.stuck ? "BARNACLED! DROP A TWIN ONTO IT." : next + crate;
      lines = [`${itemName(sel.chain, sel.level)}`, `${CHAIN_DEFS[sel.chain].name} ${sel.level}/${top}`, ...wrapText(info, tw)];
    } else if (sel?.kind === "flotsam") {
      const how = sel.hits > 1 ? "IRON BANDS: MERGE NEXT TO IT TWICE." : "MERGE NEXT TO IT TO BREAK IT OPEN.";
      lines = [sel.hits > 1 ? "Banded Crate" : "Flotsam Crate", ...wrapText(`WASHED IN BY THE TIDE. ${how}`, tw)];
    } else if (sel?.kind === "gen") {
      lines = [CHAIN_DEFS[sel.chain].generator!, ...wrapText(`TAP FOR ${CHAIN_DEFS[sel.chain].items[0]}. SOMETIMES A RARE BEACH FIND!`, tw)];
    } else {
      lines = wrapText("TAP A PILE OR BASKET FOR ITEMS. DRAG TWIN ITEMS TOGETHER TO MERGE.", tw);
    }
    lines.slice(0, 5).forEach((l, k) => g.text(l, tx, c.y + 1 + k * 7, k === 0 && sel ? "g" : "f", { shadow: "a" }));
    if (sel?.kind === "item") {
      // Level pips.
      for (let l = 1; l <= maxLevel(sel.chain); l++) g.rect(tx + (l - 1) * 5, c.y + c.h + 3, 4, 3, l <= sel.level ? (sel.chain === RARE ? "5" : "g") : "a");
    }
  }

  private drawDragged(g: Gfx): void {
    if (!this.dragging || this.downCell === null) return;
    const c = this.ws.cells[this.downCell];
    if (!c) return;
    const lean = Math.max(-0.08, Math.min(0.08, this.dragVel * 0.015));
    g.ellipse(this.dragPos.x + 2, this.dragPos.y + 4, 7, 2, "0", 0.3);
    g.sprite(spriteFor(c), this.dragPos.x, this.dragPos.y - 8, { center: true, sx: 1 + Math.abs(lean), sy: 1 - Math.abs(lean) * 0.6 });
  }
}

