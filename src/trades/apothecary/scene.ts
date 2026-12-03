// SPDX-FileCopyrightText: 2026 Tim Teichmann
// SPDX-License-Identifier: AGPL-3.0-only
/**
 * Apothecary screen: the patron's request card on top, shelves of bottles in
 * the middle, undo / restart / hint below.
 *
 * The rules live in logic.ts and change instantly; everything here only
 * animates the result. While a pour plays, the shown liquid levels are the
 * real ones offset by what is still "in the air", and when a brew is solved
 * the finished shelf is kept as a snapshot until it has slid away. Resource
 * counters lag behind until the reward icons arrive.
 */
import { entries } from "../../core/economy";
import type { Game } from "../../core/game";
import { audio } from "../../engine/audio";
import { RESOURCES, type Bundle, type ResourceId } from "../../core/resources";
import type { Point } from "../../engine/display";
import { wrapText } from "../../engine/font";
import { Critters, isTap } from "../../art/critters";
import { CalmClock, Particles, sway, chance, clamp01, easeInOut, easeInQuad, easeOutBack, easeOutQuad, lerp, pickOne, rand } from "../../engine/fx";
import { bake, type Baked } from "../../engine/bake";
import { Gfx } from "../../engine/gfx";
import { Layer as CachedLayer } from "../../engine/layer";
import type { PaletteKey } from "../../engine/palette";
import { freshSeed } from "../../engine/rng";
import type { Scene } from "../../engine/scene";
import { Button, ButtonGroup } from "../../engine/ui";
import {
  cloneShelf, finishBrew, hasMoves, hint, isComplete, isSolved, newApothecary, parseApothecary, pour,
  restart, undo, type ApothecaryState, type Bottle, type Brew, type Move,
} from "./logic";
import { LIQUIDS } from "./sprites";
import { tradeStage } from "../stage";
import * as topBar from "../topbar";

// ---- bottle geometry ----

/** Bottle size in pixels, and pixels per unit of liquid. */
export const BW = 14;
export const BH = 36;
const UNIT = 6;
const SLOT = 28;
const ROW_H = 58;
const LIFT = 6;
const TOP_RESOURCES: ResourceId[] = ["tincture"];

/**
 * Bottle shape: "0" ink, "~" glass, "v"/"6" glass highlights, "L" interior
 * that liquid can fill. Liquid fills the bottom CAPACITY * UNIT rows of "L".
 */
const SHAPE = [
  "....000000....",
  "...0v66vvu0...",
  "...00000000...",
  "....06~~~0....",
  "....06~~~0....",
  "....0v~~~0....",
  "..000~~~~000..",
  ".0~6~~~~~~~=0.",
  ...Array.from({ length: 27 }, (_, k) => (k < 13 && k !== 11 ? "0L6LLLLLLLLL=0" : "0LLLLLLLLLLL=0")),
  ".000000000000.",
];
const LIQUID_BOTTOM = BH - 2;

type Cell = PaletteKey | "~" | "=" | null;

interface Layer {
  c: number;
  units: number;
}

/** Group a bottle into runs of one colour. */
function layersOf(b: readonly number[]): Layer[] {
  const out: Layer[] = [];
  for (const c of b) {
    const last = out[out.length - 1];
    if (last && last.c === c) last.units++;
    else out.push({ c, units: 1 });
  }
  return out;
}

/** Pixel grid of a bottle with the given liquid layers (bottom first). */
function bottleGrid(layers: readonly Layer[]): Cell[] {
  const g: Cell[] = [];
  for (const row of SHAPE) {
    for (const ch of row) g.push(ch === "." ? null : ch === "L" ? "~" : ch === "6" || ch === "v" || ch === "u" || ch === "0" || ch === "~" || ch === "=" ? (ch as Cell) : null);
  }
  // Liquid, from the bottom up.
  let y = LIQUID_BOTTOM + 1;
  const total = Math.round(layers.reduce((s, l) => s + l.units, 0) * UNIT);
  const surface = LIQUID_BOTTOM + 1 - total;
  layers.forEach((l) => {
    const h = Math.round(l.units * UNIT);
    const liq = LIQUIDS[l.c] ?? LIQUIDS[0]!;
    for (let k = 0; k < h; k++) {
      y--;
      if (y < 8) break;
      for (let x = 1; x <= 12; x++) {
        let c: PaletteKey = liq.base;
        if (x >= 11 || y === LIQUID_BOTTOM) c = liq.shadow;
        if (x === 1 && y !== LIQUID_BOTTOM) c = liq.hi;
        if (y === surface) c = x >= 11 ? liq.base : liq.hi;
        if (x === 2 && y < 21 && y !== 19 && y > surface) c = liq.hi;
        g[y * BW + x] = c;
      }
    }
    // The colour-blind mark sits in the middle of every full-ish layer unit.
    if (h >= 5) {
      const units = Math.round(h / UNIT) || 1;
      for (let u = 0; u < units; u++) {
        const top = y + u * UNIT + Math.floor((h - units * UNIT) / 2) + 1;
        if (top <= surface) continue;
        liq.mark.forEach((row, my) => {
          for (let mx = 0; mx < 3; mx++) if (row[mx] === "x") g[(top + my) * BW + 6 + mx] = liq.markColor;
        });
      }
    }
  });
  return g;
}

/** Integer three-shear rotation of a point (Paeth): pixel-exact, no holes and no blur. */
function shearRotate(x: number, y: number, a: number): [number, number] {
  const t = -Math.tan(a / 2);
  const s = Math.sin(a);
  const x1 = x + Math.round(t * y);
  const y1 = y + Math.round(s * x1);
  return [x1 + Math.round(t * y1), y1];
}

const PIVOT_X = 7;
const PIVOT_Y = 18;
const MOUTH: Point = { x: 7, y: 0 };

/** Where the mouth ends up, relative to the rotation pivot. */
function mouthAt(a: number): Point {
  const [x, y] = shearRotate(MOUTH.x - PIVOT_X, MOUTH.y - PIVOT_Y, a);
  return { x, y };
}

/** Opaque pixels of upright bottles, cached by their contents (see drawGrid). */
const opaqueCache = new Map<string, Baked>();

/** The opaque cells of a grid as an image; built once per distinct content. */
function opaqueImage(grid: readonly Cell[]): Baked {
  const key = grid.map((c) => c ?? ".").join("");
  let img = opaqueCache.get(key);
  if (!img) {
    // Pours animate the levels, so many short-lived grids pass through; keep it small.
    if (opaqueCache.size >= 64) opaqueCache.clear();
    img = bake(BW, BH, (ctx) => {
      const lg = new Gfx(ctx, BW, BH);
      for (let r = 0; r < BH; r++) {
        let start = 0;
        for (let c = 1; c <= BW; c++) {
          if (c === BW || grid[r * BW + c] !== grid[r * BW + start]) {
            const v = grid[r * BW + start];
            if (v && v !== "~" && v !== "=") lg.rect(start, r, c - start, 1, v);
            start = c;
          }
        }
      }
    });
    opaqueCache.set(key, img);
  }
  return img;
}

function drawGrid(g: Gfx, grid: readonly Cell[], x: number, y: number, angle = 0): void {
  const cell = (c: Cell, px: number, py: number, w: number) => {
    if (c === "~") g.rectA(px, py, w, 1, "5", 0.3);
    else if (c === "=") g.rectA(px, py, w, 1, "0", 0.22);
    else if (c) g.rect(px, py, w, 1, c);
  };
  if (angle === 0 && CachedLayer.enabled) {
    // Opaque cells from the cache in one copy; the see-through glass is drawn live so it blends exactly.
    g.ctx.drawImage(opaqueImage(grid), Math.round(x), Math.round(y));
    for (let r = 0; r < BH; r++) {
      let start = 0;
      for (let c = 1; c <= BW; c++) {
        if (c === BW || grid[r * BW + c] !== grid[r * BW + start]) {
          const v = grid[r * BW + start]!;
          if (v === "~" || v === "=") cell(v, x + start, y + r, c - start);
          start = c;
        }
      }
    }
    return;
  }
  if (angle === 0) {
    // Horizontal runs keep the draw calls few.
    for (let r = 0; r < BH; r++) {
      let start = 0;
      for (let c = 1; c <= BW; c++) {
        if (c === BW || grid[r * BW + c] !== grid[r * BW + start]) {
          cell(grid[r * BW + start]!, x + start, y + r, c - start);
          start = c;
        }
      }
    }
    return;
  }
  for (let r = 0; r < BH; r++) {
    for (let c = 0; c < BW; c++) {
      const v = grid[r * BW + c];
      if (!v) continue;
      const [rx, ry] = shearRotate(c - PIVOT_X, r - PIVOT_Y, angle);
      cell(v, x + PIVOT_X + rx, y + PIVOT_Y + ry, 1);
    }
  }
}

function drawCork(g: Gfx, x: number, y: number): void {
  g.rect(x + 4, y - 3, 6, 6, "0");
  g.rect(x + 5, y - 2, 4, 4, "d");
  g.rect(x + 5, y - 2, 3, 1, "e");
  g.rect(x + 8, y - 2, 1, 4, "c");
  g.rect(x + 5, y + 1, 4, 1, "c");
  g.pixel(x + 8, y + 1, "b");
  g.pixel(x + 6, y, "c");
}

// ---- animation records ----

/** A pour (or an undo, which only slides the levels). Liquid "in the air" is `n * (1 - flow)`. */
interface PourAnim {
  src: number;
  dst: number;
  color: number;
  n: number;
  t: number;
  /** Which way the bottle tips: +1 pours to the right. */
  dir: number;
  moving: boolean;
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

interface Bubble {
  b: number;
  x: number;
  y: number;
  v: number;
}

/** A solved brew on its way out. `t` counts from the moment of solving. */
interface Celebration {
  t: number;
  /** When the thanks start (after the last pour and cork). */
  at: number;
  shelf: Bottle[];
  brew: Brew;
  reward: Bundle;
  burst: boolean;
}

const GLIDE = 0.2;
const TIP = 0.14;
const BACK = 0.2;
const pourTime = (n: number) => 0.1 + n * 0.09;
const SLIDE_OUT = 0.35;
const SLIDE_IN = 0.5;
const THANKS = 1.5;

function animTimes(a: PourAnim) {
  if (!a.moving) return { flowStart: 0, flowEnd: 0.28, end: 0.28 };
  const flowStart = GLIDE + TIP;
  const flowEnd = flowStart + pourTime(a.n);
  return { flowStart, flowEnd, end: flowEnd + TIP + BACK };
}

export function loadApothecary(game: Game): ApothecaryState {
  const stage = tradeStage(game, "apothecary");
  const s = parseApothecary(game.state.trades.apothecary, stage) ?? newApothecary(freshSeed(), stage);
  s.stage = stage;
  game.state.trades.apothecary = s;
  return s;
}

export class ApothecaryScene implements Scene {
  private ap: ApothecaryState;
  private ui = new ButtonGroup();
  private time = 0;
  private calm = new CalmClock();
  private selected: number | null = null;
  private downBottle: number | null = null;
  private shelfTop = 0;

  // ---- visual-only state ----
  private fx = new Particles();
  /** A spider drops down the wall when it is tapped (art/critters.ts). */
  private critters = new Critters(() => ({ left: 0, right: this.game.display.w }));
  private downAt: Point | null = null;
  private pourAnim: PourAnim | null = null;
  private lift: number[] = [];
  private shakes = new Map<number, number>();
  private hops = new Map<number, number>();
  private corks = new Map<number, number>();
  private bubbles: Bubble[] = [];
  private floaters: Floater[] = [];
  private flyers: Flyer[] = [];
  private pending = new Map<ResourceId, number>();
  private bumps = new Map<ResourceId, number>();
  private party: Celebration | null = null;
  /** Time since the current shelf started sliding in (for the entrance). */
  private enterT = 10;
  private cardT = 10;
  private hintMove: Move | null = null;
  private flame = 0;
  private shake = 0;
  private dust: { x: number; y: number; ph: number }[] = [];
  private unsubscribe: (() => void) | null = null;

  constructor(private game: Game) {
    this.ap = loadApothecary(game);
    // A shelf saved in its solved state is handed in right away.
    if (isSolved(this.ap.bottles)) {
      const r = finishBrew(this.ap);
      if (r) this.game.grant(r);
      this.persist();
    }
  }

  enter(): void {
    this.layout();
    this.unsubscribe = this.game.display.onResize(() => this.layout());
    this.enterT = 0;
    this.syncCorks();
  }

  exit(): void {
    this.unsubscribe?.();
  }

  private layout(): void {
    const { w, h } = this.game.display;
    // Always two shelves; a small brew uses the lower one and props fill the upper.
    this.shelfTop = Math.max(84, Math.floor((h + 22) / 2) - 62);
    this.ui.clear();
    topBar.addButtons(this.ui, this.game);
    const by = h - 19;
    const bw = 52;
    const gap = Math.floor((w - 3 * bw) / 4);
    this.ui.add(new Button(gap, by, bw, 14, "UNDO", () => this.doUndo(), { icon: (g, x, y) => this.arrowIcon(g, x, y) }));
    this.ui.add(new Button(gap * 2 + bw, by, bw, 14, "RESTART", () => this.doRestart()));
    this.ui.add(new Button(gap * 3 + bw * 2, by, bw, 14, "HINT", () => this.doHint(), { style: "primary" }));
    this.dust = Array.from({ length: 10 }, () => ({ x: rand(0, w), y: rand(60, h - 40), ph: rand(0, 10) }));
  }

  private arrowIcon(g: Gfx, x: number, y: number): void {
    g.rect(x + 1, y + 2, 1, 3, "a");
    g.rect(x + 2, y + 1, 1, 5, "a");
    g.rect(x + 3, y + 3, 3, 1, "a");
    g.rect(x + 5, y + 4, 1, 2, "a");
  }

  private persist(): void {
    this.game.state.trades.apothecary = this.ap;
    this.game.save();
  }

  // ---- geometry ----

  private rowsFor(n: number): number {
    return n > 5 ? 2 : 1;
  }

  /** The shelf being shown: the solved one while it is still celebrating, otherwise the live one. */
  private view(): Bottle[] {
    return this.party && this.party.t < this.party.at + THANKS + SLIDE_OUT ? this.party.shelf : this.ap.bottles;
  }

  /** Top-left of bottle `i` standing on its shelf. */
  private home(i: number, n = this.view().length): Point {
    const perRow = n > 5 ? Math.ceil(n / 2) : n;
    const row = Math.floor(i / perRow);
    const inRow = row === 0 ? perRow : n - perRow;
    const col = i - row * perRow;
    const x0 = Math.round((this.game.display.w - inRow * SLOT) / 2) + (SLOT - BW) / 2;
    const first = this.rowsFor(n) === 1 ? 1 : 0;
    return { x: x0 + col * SLOT, y: this.shelfTop + (row + first) * ROW_H };
  }

  private bottleAt(p: Point): number | null {
    const n = this.view().length;
    for (let i = 0; i < n; i++) {
      const h = this.home(i);
      if (p.x >= h.x - 6 && p.x < h.x + BW + 6 && p.y >= h.y - 10 && p.y < h.y + BH + 4) return i;
    }
    return null;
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

  // ---- input ----

  pointerDown(p: Point): void {
    this.downAt = null;
    if (this.ui.down(p)) return;
    this.downAt = p;
    this.downBottle = this.busy() ? null : this.bottleAt(p);
  }

  pointerMove(p: Point): void {
    this.ui.move(p);
  }

  pointerUp(p: Point): void {
    if (this.ui.up(p)) return;
    const i = this.downBottle;
    this.downBottle = null;
    // Bare wall below the order card (the card ends at y 58).
    if (i === null && isTap(this.downAt, p) && p.y > 64 && p.y < this.game.display.h - 22 && this.bottleAt(p) === null) {
      return this.critters.play("spider", p.x, p.y, { top: Math.max(59, p.y - 34) });
    }
    if (i === null || this.busy()) return;
    const at = this.bottleAt(p);
    if (at === i) this.tapBottle(i);
  }

  pointerCancel(): void {
    this.ui.cancel();
    this.downBottle = null;
  }

  private tapBottle(i: number): void {
    this.skipPour();
    this.hintMove = null;
    const b = this.ap.bottles;
    if (this.selected === null) {
      if (b[i]!.length === 0 || isComplete(b[i]!)) {
        this.hops.set(i, 0);
        audio.sfx("tick");
        return;
      }
      this.selected = i;
      audio.sfx("pick");
      return;
    }
    const from = this.selected;
    this.selected = null;
    if (from === i) {
      audio.sfx("drop");
      return;
    }
    const color = b[from]![b[from]!.length - 1]!;
    const n = pour(this.ap, from, i);
    if (n === 0) {
      // A soft "no": the lifted bottle shakes its head and settles.
      this.shakes.set(from, 0);
      audio.sfx("invalid");
      return;
    }
    const dir = this.home(i).x >= this.home(from).x ? 1 : -1;
    this.pourAnim = { src: from, dst: i, color, n, t: 0, dir, moving: true };
    if (isSolved(this.ap.bottles)) this.solved();
    else if (!hasMoves(this.ap.bottles)) this.game.toasts.show("STUCK? TRY UNDO OR RESTART");
    this.persist();
  }

  /** Finish the running pour at once (when the player is quicker than the animation). */
  private skipPour(): void {
    const a = this.pourAnim;
    if (!a || this.party) return;
    this.pourAnim = null;
    // Skipped before the liquid started flowing: still let it be heard.
    if (a.moving && a.t < animTimes(a).flowStart) audio.sfx("pour");
    this.landed(a);
  }

  /** After the liquid has arrived: cork a bottle that just became complete. */
  private landed(a: PourAnim): void {
    if (a.moving && isComplete(this.view()[a.dst]!) && !this.corks.has(a.dst)) this.corks.set(a.dst, 0);
  }

  /** Corks on every complete bottle, none on the others (after undo, restart or a new shelf). */
  private syncCorks(): void {
    this.view().forEach((b, i) => {
      if (!isComplete(b)) this.corks.delete(i);
      else if (!this.corks.has(i)) this.corks.set(i, 99);
    });
  }

  private solved(): void {
    const a = this.pourAnim!;
    const shelf = cloneShelf(this.ap.bottles);
    const brew = this.ap.brew;
    const reward = finishBrew(this.ap)!;
    const at = animTimes(a).end + 0.55;
    this.party = { t: 0, at, shelf, brew, reward, burst: false };
    // Pay now; the counters wait for the icons.
    this.reward(reward, this.game.display.w - 30, 40, at + 0.35);
  }

  private doUndo(): void {
    if (this.busy()) return;
    this.skipPour();
    this.hintMove = null;
    this.selected = null;
    const m = undo(this.ap);
    if (!m) {
      this.game.toasts.show("NOTHING TO UNDO");
      audio.sfx("invalid");
      return;
    }
    audio.sfx("undo");
    const [from, to, n] = m;
    const b = this.ap.bottles[from]!;
    // The liquid flows back: out of `to`, into `from`.
    this.pourAnim = { src: to, dst: from, color: b[b.length - 1]!, n, t: 0, dir: 1, moving: false };
    this.syncCorks();
    const h = this.home(from);
    this.puff(h.x + BW / 2, h.y - 2, ["6", "5"], 4);
    this.persist();
  }

  private doRestart(): void {
    if (this.busy()) return;
    this.pourAnim = null;
    this.hintMove = null;
    this.selected = null;
    if (this.ap.moves.length === 0) return;
    restart(this.ap);
    audio.sfx("slide");
    this.syncCorks();
    this.bubbles = [];
    this.ap.bottles.forEach((_, i) => this.hops.set(i, -i * 0.04));
    this.persist();
  }

  private doHint(): void {
    if (this.busy()) return;
    this.skipPour();
    this.selected = null;
    const m = hint(this.ap);
    if (!m) {
      this.game.toasts.show("NO WAY ON FROM HERE - TRY UNDO");
      audio.sfx("invalid");
      return;
    }
    this.hintMove = m;
  }

  // ---- effects ----

  private puff(x: number, y: number, colors: PaletteKey[], n: number): void {
    for (let k = 0; k < n; k++) this.fx.add({ x: x + rand(-4, 4), y: y + rand(-2, 2), vx: rand(-15, 15), vy: rand(-25, -8), drag: 0.05, life: rand(0.3, 0.5), color: pickOne(colors) });
  }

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

  // ---- frame ----

  update(dt: number): void {
    // A wisp of candle smoke now and then (the candle sits on the lower working shelf).
    if (chance(dt * 0.8)) this.fx.add({ x: 10, y: this.shelfTop + ROW_H + BH - 14, vy: -10, windy: 4, drag: 0.6, life: 1.2, color: "8", fade: "9", calm: true });
    // Background animation steps on the calm clock (see engine/fx.ts).
    const calmStep = this.calm.tick(dt);
    this.time = this.calm.t;
    this.enterT += dt;
    this.cardT += dt;
    this.shake = Math.max(0, this.shake - dt);
    const n = this.view().length;
    while (this.lift.length < 9) this.lift.push(0);
    for (let i = 0; i < this.lift.length; i++) {
      const want = i === this.selected ? 1 : 0;
      this.lift[i] = want > this.lift[i]! ? Math.min(1, this.lift[i]! + dt / 0.12) : Math.max(0, this.lift[i]! - dt / 0.15);
    }
    for (const m of [this.shakes, this.hops, this.corks]) for (const [k, v] of m) m.set(k, v + dt);
    for (const [k, v] of this.shakes) if (v > 0.3) this.shakes.delete(k);
    for (const [k, v] of this.hops) if (v > 0.35) this.hops.delete(k);
    for (const [k, v] of this.corks) {
      if (v - dt < 0.22 && v >= 0.22) this.corkFx(k);
      if (v > 0.8) this.corks.set(k, 99);
    }
    for (const [k, v] of this.bumps) (v - dt <= 0 ? this.bumps.delete(k) : this.bumps.set(k, v - dt));

    const a = this.pourAnim;
    if (a) {
      const before = a.t;
      a.t += dt;
      const tm = animTimes(a);
      if (a.moving && before < tm.flowStart && a.t >= tm.flowStart) audio.sfx("pour");
      if (a.moving && before < tm.flowEnd && a.t >= tm.flowStart) this.splash(a);
      if (before < tm.flowEnd && a.t >= tm.flowEnd) this.landed(a);
      if (a.t >= tm.end) {
        this.pourAnim = null;
        this.landed(a);
      }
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
        // The new shelf slides in.
        this.corks.clear();
        this.syncCorks();
        this.bubbles = [];
        this.enterT = 0;
        this.cardT = 0;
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
    if (calmStep > 0) {
      this.updateBubbles(calmStep, n);
      if (chance(calmStep * 4)) this.flame = Math.floor(rand(0, 4));
    }
  }

  /** Slow bubbles drifting up through the liquids. */
  private updateBubbles(dt: number, n: number): void {
    const shelf = this.view();
    if (chance(dt * 0.8)) {
      const b = Math.floor(rand(0, n));
      const len = shelf[b]?.length ?? 0;
      if (len > 0 && !this.inPour(b)) this.bubbles.push({ b, x: Math.floor(rand(3, 11)), y: rand(1, 4), v: rand(3, 6) });
    }
    for (const bb of this.bubbles) {
      bb.y += bb.v * dt;
      if (chance(dt * 1)) bb.x += pickOne([-1, 1]);
      bb.x = Math.max(2, Math.min(11, bb.x));
    }
    this.bubbles = this.bubbles.filter((bb) => !this.inPour(bb.b) && bb.y < this.level(bb.b) * UNIT - 1);
  }

  private inPour(i: number): boolean {
    const a = this.pourAnim;
    return !!a && (a.src === i || a.dst === i);
  }

  /** Units shown in bottle `i`, including liquid still on its way. */
  private level(i: number): number {
    return this.shownLayers(i).reduce((s, l) => s + l.units, 0);
  }

  private flow(a: PourAnim): number {
    const tm = animTimes(a);
    return easeInOut(clamp01((a.t - tm.flowStart) / (tm.flowEnd - tm.flowStart)));
  }

  private shownLayers(i: number): Layer[] {
    const ls = layersOf(this.view()[i] ?? []);
    const a = this.pourAnim;
    if (!a) return ls;
    const rest = a.n * (1 - this.flow(a));
    if (rest <= 0) return ls;
    if (a.src === i) {
      const last = ls[ls.length - 1];
      if (last && last.c === a.color) last.units += rest;
      else ls.push({ c: a.color, units: rest });
    }
    if (a.dst === i) {
      const last = ls[ls.length - 1];
      if (last) {
        last.units -= rest;
        if (last.units <= 0.01) ls.pop();
      }
    }
    return ls;
  }

  private splash(a: PourAnim): void {
    if (!chance(0.5)) return;
    const h = this.home(a.dst);
    const liq = LIQUIDS[a.color]!;
    const y = h.y + LIQUID_BOTTOM + 1 - Math.round(this.level(a.dst) * UNIT);
    this.fx.add({ x: h.x + 7 + rand(-2, 2), y, vx: rand(-14, 14), vy: rand(-28, -12), g: 140, life: 0.25, color: pickOne([liq.hi, liq.base]) });
  }

  private corkFx(i: number): void {
    audio.sfx("ping", 3);
    const h = this.home(i);
    const liq = LIQUIDS[this.view()[i]![0]!]!;
    this.fx.burst(h.x + 7, h.y, 10, 38, { life: 0.45, twinkle: true, drag: 0.05 }, ["6", "g", liq.hi]);
    for (let k = 0; k < 5; k++) this.bubbles.push({ b: i, x: Math.floor(rand(3, 11)), y: rand(0, 10), v: rand(14, 24) });
  }

  private celebrate(p: Celebration): void {
    audio.sfx("win");
    const w = this.game.display.w;
    for (let i = 0; i < p.shelf.length; i++) {
      if (p.shelf[i]!.length === 0) continue;
      const h = this.home(i);
      this.fx.burst(h.x + 7, h.y + 12, 8, 45, { g: 40, life: 0.6, drag: 0.1 }, ["6", "g", LIQUIDS[p.shelf[i]![0]!]!.hi]);
    }
    for (let k = 0; k < 24; k++) {
      this.fx.add({ x: rand(20, w - 20), y: 30 + rand(0, 20), vx: rand(-30, 30), vy: rand(-80, -30), g: 110, life: rand(0.8, 1.3), color: pickOne(["g", "k", "5", "p", "6"]), size: 2 });
    }
    this.shake = 0.06;
  }

  // ---- drawing ----

  draw(g: Gfx): void {
    const sh = this.shake > 0 ? Math.round(rand(-1, 1) * this.shake * 8) : 0;
    if (sh) {
      g.ctx.save();
      g.ctx.translate(sh, 0);
    }
    this.drawBackdrop(g);
    this.drawCard(g);
    this.drawShelves(g);
    this.critters.draw(g);
    this.fx.draw(g);
    for (const f of this.flyers) this.drawFlyer(g, f);
    if (sh) g.ctx.restore();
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

  private drawBackdrop(g: Gfx): void {
    g.clear("b");
    // Wood panelling: vertical boards with a darker seam and a lit edge.
    for (let x = 0; x < g.w; x += 15) {
      g.rect(x, 18, 1, g.h, "a");
      g.rect(x + 1, 18, 1, g.h, "c");
    }
    // Candlelight pooled around the lower shelf.
    const cx = 14;
    const cy = this.candleY();
    const flick = this.flame % 2;
    for (const [r, al] of [[26, 0.04], [14, 0.05]] as const) g.ellipse(cx, cy, r + flick, r * 0.7 + flick, "g", al);
    // Motes of dust drift through the light.
    for (const d of this.dust) {
      const x = Math.round(d.x + Math.sin(this.time * 0.4 + d.ph) * 6);
      const y = Math.round(d.y - ((this.time * 1.2 + d.ph * 10) % 30));
      if (Math.sin(this.time * 0.8 + d.ph) > 0.2) g.pixel(x, y, "d");
    }
  }

  private candleY(): number {
    return this.shelfTop + ROW_H + BH - 9;
  }

  private drawTopBar(g: Gfx): void {
    topBar.draw(g, "APOTHECARY", "k", this.counters());
  }

  private drawCard(g: Gfx): void {
    const p = this.party;
    const x = 4;
    const w = g.w - 8;
    const h = 36;
    let y = 22;
    let brew = this.ap.brew;
    let thanks = false;
    if (p && p.t < p.at + THANKS + SLIDE_OUT) {
      brew = p.brew;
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
    if (thanks) {
      g.text(`${brew.patron}:`, x + 8, y + 7, "n");
      g.text("THANK YOU KINDLY!", x + 8, y + 16, "n");
      g.sprite("ui_heart", x + w - 14, y + 13 + Math.round(Math.sin(this.time * 4)), { center: true });
      return;
    }
    // Patron's request on the left, the payment on the right.
    g.sprite("ap_flask", x + 3, y + 10);
    const tx = x + 22;
    g.text(brew.patron, tx, y + 5, "a");
    const lines = wrapText(`needs ${brew.remedy}`, w - 22 - 34);
    lines.slice(0, 3).forEach((l, k) => g.text(l, tx, y + 13 + k * 7, "c"));
    g.rect(x + w - 34, y + 4, 1, h - 8, "e");
    const items = entries(brew.reward);
    items.forEach(([id, n], k) => {
      const ry = y + (items.length === 1 ? 14 : 8 + k * 12);
      g.sprite(RESOURCES[id].icon, x + w - 28, ry);
      g.text(String(n), x + w - 18, ry + 1, "a");
    });
  }

  private drawShelves(g: Gfx): void {
    const shelf = this.view();
    const n = shelf.length;
    const rows = this.rowsFor(n);
    // Planks: the two working shelves, plus stock shelves where tall screens leave room.
    for (const r of this.shelfRows()) {
      const y = this.shelfTop + r * ROW_H + BH;
      g.rectA(4, y + 5, g.w - 8, 3, "0", 0.3);
      g.rect(3, y, g.w - 6, 5, "0");
      g.rect(4, y + 1, g.w - 8, 1, "e");
      g.rect(4, y + 2, g.w - 8, 2, "d");
      g.rect(4, y + 4, g.w - 8, 1, "c");
      for (const bx of [16, g.w - 20]) {
        g.rect(bx, y + 5, 4, 5, "0");
        g.rect(bx + 1, y + 5, 2, 4, "c");
      }
    }
    this.drawProps(g, rows);

    // Slide the shelf out (to the left) and the next one in (from the right).
    const p = this.party;
    const outK = p ? clamp01((p.t - p.at - THANKS) / SLIDE_OUT) : 0;
    const a = this.pourAnim;
    const order = [...Array(n).keys()].filter((i) => !a || i !== a.src);
    if (a) order.push(a.src);
    for (const i of order) {
      let off = 0;
      if (outK > 0) off = -Math.round(easeInQuad(clamp01(outK * 1.4 - i * 0.05)) * 200);
      else if (this.enterT < SLIDE_IN + 0.3) off = Math.round((1 - easeOutQuad(clamp01((this.enterT - i * 0.04) / SLIDE_IN))) * 200);
      this.drawBottle(g, i, off);
    }
    if (this.hintMove && !a) this.drawHint(g, this.hintMove);
  }

  private drawProps(g: Gfx, rows: number): void {
    const lowY = this.shelfTop + ROW_H + BH;
    const upY = this.shelfTop + BH;
    // Candle on the left end of the lowest shelf, a mortar on the right.
    g.ellipse(10, lowY, 4, 1, "0", 0.25);
    g.sprite("ap_candle", 7, lowY - 8);
    const fl = this.flame;
    g.pixel(10, lowY - 9, "0");
    g.rect(10, lowY - 12 - (fl === 3 ? 1 : 0), 1, 3, fl === 1 ? "f" : "g");
    g.pixel(10, lowY - 10, "6");
    if (fl !== 2) g.pixel(fl === 0 ? 9 : 11, lowY - 11, "h");
    g.sprite("ap_mortar", g.w - 17, lowY - 9);
    if (rows > 1) {
      g.sprite("ap_jar", 6, upY - 8);
      g.sprite("ap_book", g.w - 15, upY - 6);
    } else {
      this.drawStock(g, upY, 0);
    }
    for (const r of this.shelfRows()) if (r < 0 || r > 1) this.drawStock(g, this.shelfTop + r * ROW_H + BH, r);
    // Herbs drying on a string under the card.
    const sy = 66;
    g.rect(0, sy, g.w, 1, "a");
    // Five bunches 35 px apart on the 180 px design; more on wider screens, centred.
    const bunches = Math.floor((g.w - 40) / 35) + 1;
    const x0 = Math.round((g.w - (bunches - 1) * 35) / 2);
    for (let k = 0; k < bunches; k++) {
      const hx = x0 + k * 35;
      const sw = sway(this.time * 0.6, hx * 3, 1);
      const [hi, base, dark] = (k % 2 ? ["q", "p", "o"] : ["p", "o", "n"]) as [PaletteKey, PaletteKey, PaletteKey];
      g.rect(hx, sy + 1, 1, 2, "c");
      g.rect(hx - 1, sy + 3, 3, 1, "i");
      g.rect(hx - 3 + sw, sy + 4, 7, 2, "0");
      g.rect(hx - 2 + sw, sy + 4, 5, 2, base);
      g.pixel(hx - 2 + sw, sy + 4, hi);
      g.rect(hx - 3 + sw, sy + 6, 7, 3, "0");
      g.rect(hx - 2 + sw, sy + 6, 5, 3, base);
      g.rect(hx - 2 + sw, sy + 6, 1, 2, hi);
      g.rect(hx + 1 + sw, sy + 7, 1, 2, dark);
      g.rect(hx - 1 + sw, sy + 9, 3, 2, "0");
      g.pixel(hx + sw, sy + 9, dark);
    }
  }

  /** Shelf rows to draw, relative to the first working shelf (0 and 1 are the working ones). */
  private shelfRows(): number[] {
    const rows = [0, 1];
    // At most one stock shelf above and one below, so the working shelves stay the focus.
    if (this.shelfTop - ROW_H + BH - 20 > 80) rows.push(-1);
    if (this.shelfTop + 2 * ROW_H + BH < this.game.display.h - 44) rows.push(2);
    return rows;
  }

  /** The shop's own stock on a shelf that is not in use; `variant` shuffles the arrangement. */
  private drawStock(g: Gfx, y: number, variant: number): void {
    const props: [string, number][] = [
      ["ap_jar", 8], ["ap_flask", 16], ["ap_book", 6], ["ap_jar", 8], ["ap_mortar", 9], ["ap_flask", 16], ["ap_jar", 8], ["ap_candle", 8],
    ];
    const shift = ((variant % props.length) + props.length) % props.length;
    let x = 20 + (variant & 1) * 6;
    for (let k = 0; k < props.length && x < g.w - 26; k++) {
      const [name, h] = props[(k + shift * 3) % props.length]!;
      g.ellipse(x + 4, y, 4, 1, "0", 0.2);
      g.sprite(name, x, y - h);
      if (name === "ap_book") g.sprite("ap_book", x + 1, y - h - 5);
      x += name === "ap_mortar" || name === "ap_flask" ? 22 : 18;
    }
  }

  private drawBottle(g: Gfx, i: number, off: number): void {
    const h = this.home(i);
    let x = h.x + off;
    let y = h.y;
    const layers = this.shownLayers(i);
    const grid = bottleGrid(layers);
    const a = this.pourAnim;
    const lift = easeOutQuad(this.lift[i] ?? 0);
    const shake = this.shakes.get(i);
    const hop = this.hops.get(i);
    if (shake !== undefined) x += Math.round(Math.sin(shake * 45) * 1.5 * (1 - shake / 0.3));
    if (hop !== undefined && hop >= 0) y -= Math.round(Math.sin((hop / 0.35) * Math.PI) * 2);
    y -= Math.round(lift * LIFT);

    if (a && a.moving && a.src === i) {
      this.drawPouring(g, a, grid, x, y);
      return;
    }
    // Shadow on the shelf shrinks a little as the bottle lifts.
    g.ellipse(h.x + off + 7, h.y + BH, 7 - lift * 2, 1.5, "0", 0.25);
    if (lift > 0) {
      // A warm glow behind the picked-up bottle.
      const pulse = 0.16 + Math.sin(this.time * 3) * 0.05;
      g.rectA(x - 2, y + 5, BW + 4, BH - 3, "g", pulse * lift);
      g.rectA(x - 1, y + 2, BW + 2, BH, "g", pulse * lift);
    }
    drawGrid(g, grid, x, y);
    const cork = this.corks.get(i);
    if (cork !== undefined && cork >= 0.22) {
      const k = clamp01((cork - 0.22) / 0.3);
      // One soft bounce as the cork seats.
      const bounce = k < 1 ? Math.round(Math.sin(k * Math.PI) * 2) : 0;
      drawCork(g, x, y - bounce);
    } else if (cork !== undefined) {
      drawCork(g, x, y - Math.round((1 - easeInQuad(cork / 0.22)) * 14));
    }
    // Bubbles.
    for (const bb of this.bubbles) {
      if (bb.b !== i) continue;
      const py = y + LIQUID_BOTTOM - Math.floor(bb.y);
      const liq = this.liquidAtHeight(layers, bb.y);
      if (liq) g.pixel(x + bb.x, py, liq.hi);
    }
  }

  private liquidAtHeight(layers: Layer[], px: number) {
    let acc = 0;
    for (const l of layers) {
      acc += l.units * UNIT;
      if (px < acc) return LIQUIDS[l.c];
    }
    return undefined;
  }

  /** The source bottle of a pour: glides over the target, tips, pours, and comes home. */
  private drawPouring(g: Gfx, a: PourAnim, grid: Cell[], x: number, y: number): void {
    const tm = animTimes(a);
    const t = a.t;
    const th = this.home(a.dst);
    const angle = 1.0 * a.dir;
    // Where the mouth sits when tipped: just above and beside the target's mouth.
    const spout = { x: th.x + 7 - a.dir * 2, y: th.y - 14 };
    const upright = { x: spout.x - a.dir * 9, y: spout.y - 12 };
    let k: number;
    let ang = 0;
    let mouth: Point;
    if (t < GLIDE) {
      k = easeInOut(t / GLIDE);
      mouth = { x: lerp(x + MOUTH.x, upright.x, k), y: lerp(y + MOUTH.y, upright.y, k) - Math.sin(k * Math.PI) * 8 };
    } else if (t < tm.flowStart) {
      k = easeOutQuad((t - GLIDE) / TIP);
      ang = angle * k;
      mouth = { x: lerp(upright.x, spout.x, k), y: lerp(upright.y, spout.y, k) };
    } else if (t < tm.flowEnd) {
      ang = angle;
      mouth = spout;
    } else if (t < tm.flowEnd + TIP) {
      k = easeInQuad((t - tm.flowEnd) / TIP);
      ang = angle * (1 - k);
      mouth = { x: lerp(spout.x, upright.x, k), y: lerp(spout.y, upright.y, k) };
    } else {
      k = easeInOut((t - tm.flowEnd - TIP) / BACK);
      mouth = { x: lerp(upright.x, x + MOUTH.x, k), y: lerp(upright.y, y + MOUTH.y, k) - Math.sin(k * Math.PI) * 8 };
    }
    const m = mouthAt(ang);
    const px = Math.round(mouth.x - PIVOT_X - m.x);
    const py = Math.round(mouth.y - PIVOT_Y - m.y);
    // The shadow follows along on the shelf below.
    g.ellipse(Math.round(mouth.x), th.y + BH, 5, 1.5, "0", 0.18);
    drawGrid(g, grid, px, py, ang);
    if (t >= tm.flowStart && t < tm.flowEnd) this.drawStream(g, a, spout, th);
  }

  private drawStream(g: Gfx, a: PourAnim, spout: Point, th: Point): void {
    const liq = LIQUIDS[a.color]!;
    const surface = th.y + LIQUID_BOTTOM + 1 - Math.round(this.level(a.dst) * UNIT);
    const tm = animTimes(a);
    const k = (a.t - tm.flowStart) / (tm.flowEnd - tm.flowStart);
    // The stream thins out at the very end.
    const w = k > 0.85 ? 1 : 2;
    const x0 = spout.x + (a.dir > 0 ? 0 : -1);
    for (let y = spout.y + 1; y < surface; y++) {
      const wig = Math.sin(y * 0.7 - this.time * 30) > 0.6 ? 1 : 0;
      g.rect(x0 + (w === 1 ? wig : 0), y, w, 1, liq.base);
      if (w === 2) g.pixel(x0, y, liq.hi);
    }
  }

  private drawHint(g: Gfx, m: Move): void {
    const [from, to] = m;
    const bob = Math.round(Math.sin(this.time * 3));
    const f = this.home(from);
    const t = this.home(to);
    this.drawArrow(g, f.x + 7, f.y - 8 + bob, "6");
    this.drawArrow(g, t.x + 7, t.y - 8 - bob, "g");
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
    const brewNo = this.ap.brewed + 1;
    const pours = this.ap.moves.length;
    let text: string;
    if (this.party && this.party.t >= this.party.at) text = "BREWED TO PERFECTION!";
    else if (this.party) text = "";
    else if (this.selected !== null) text = "NOW TAP WHERE TO POUR";
    else if (pours === 0 && this.ap.brewed < 2) text = "TAP A BOTTLE, THEN ANOTHER";
    else text = `BREW ${brewNo}   POURS ${pours}`;
    g.text(text, g.w / 2, y, "f", { align: "center", shadow: "0" });
  }
}
