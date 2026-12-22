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
import { glow } from "../../engine/shade";
import { t } from "../../engine/i18n";
import { msg } from "../../engine/i18n";
import type { Game } from "../../core/game";
import { audio } from "../../engine/audio";
import { type Bundle, type ResourceId } from "../../core/resources";
import type { Point } from "../../engine/display";
import { Critters, isTap } from "../../art/critters";
import { CalmClock, Particles, sway, chance, clamp01, easeInOut, easeInQuad, easeOutQuad, lerp, pickOne, rand, shakeOffset } from "../../engine/fx";
import { bake, type Baked } from "../../engine/bake";
import { Gfx } from "../../engine/gfx";
import { Layer as CachedLayer } from "../../engine/layer";
import { ceilingShade, edgeShade, falloff, floorShade, footShadow, lightMap, lightPool, type Wash } from "../backdrop";
import { hash2 } from "../../engine/rng";
import { finish } from "../../engine/finish";
import type { PaletteKey } from "../../engine/palette";
import { drawHintArrow } from "../../engine/ui";
import {
  cloneShelf, finishBrew, hasMoves, hint, isComplete, isSolved, moonPay, moonWaiting, newApothecary, parseApothecary, pour,
  restart, undo, type ApothecaryState, type Bottle, type Brew, type Move,
} from "./logic";
import { LIQUIDS } from "./sprites";
import { loadTrade } from "../stage";
import { TradeScene } from "../tradeScene";
import { FindLabel } from "../rewards";
import { recordFind } from "../finds";
import { cardAway, cardDrop, cardHeart, cardHop, cardPanel, cardPay, cardThanks, cardAsk, signY } from "../card";
import { MIN_PLAY, drawInfo, drawSide, payFrom, type Rect } from "../frame";

// ---- bottle geometry ----

/** Bottle size in pixels, and pixels per unit of liquid. */
export const BW = 22;
export const BH = 60;
const UNIT = 11;
const SLOT = 34;
const ROW_H = 84;
/** The shelves' spacing in landscape. */
const SIDE_ROW_H = 68;
/** In landscape the counter is only a thin edge along the foot. */
const SIDE_FOOT = 6;
const LIFT = 7;
/** First row of the bottle's body, and the last row of its glass highlight stripe. */
const BODY_TOP = 13;
const STRIPE_END = 32;
/** Side of the colour-blind marks (sprites.ts). */
const MARK = 5;
const TOP_RESOURCES: ResourceId[] = ["tincture"];
/** The counter along the foot, under the status line and the buttons. */
const FOOT = 38;
/** Width of a wall board. */
const BOARD = 15;

/**
 * Bottle shape: "0" ink, "~" glass, "v"/"6" glass highlights, "L" interior
 * that liquid can fill. Liquid fills the bottom CAPACITY * UNIT rows of "L".
 */
const SHAPE = [
  ".......00000000.......",
  "......0v666vvvu0......",
  "......0vvvvvvvu0......",
  "......0000000000......",
  ...Array.from({ length: 6 }, (_, k) => (k < 4 ? ".......06~~~~~0......." : ".......0v~~~~~0.......")),
  "....0000~~~~~~0000....",
  "..00~6~~~~~~~~~~~=00..",
  ".0~6~~~~~~~~~~~~~~~=0.",
  ...Array.from({ length: BH - BODY_TOP - 1 }, (_, k) =>
    BODY_TOP + k <= STRIPE_END && BODY_TOP + k !== STRIPE_END - 2 ? "0L6LLLLLLLLLLLLLLLLL=0" : "0LLLLLLLLLLLLLLLLLLL=0"),
  ".00000000000000000000.",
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
      if (y < BODY_TOP) break;
      for (let x = 1; x <= BW - 2; x++) {
        let c: PaletteKey = liq.base;
        if (x >= BW - 3 || y === LIQUID_BOTTOM) c = liq.shadow;
        if (x === 1 && y !== LIQUID_BOTTOM) c = liq.hi;
        if (y === surface) c = x >= BW - 3 ? liq.base : liq.hi;
        if (x === 2 && y <= STRIPE_END && y !== STRIPE_END - 2 && y > surface) c = liq.hi;
        g[y * BW + x] = c;
      }
    }
    // The colour-blind mark sits in the middle of every full-ish layer unit.
    if (h >= UNIT - 1) {
      const units = Math.round(h / UNIT) || 1;
      const left = Math.floor((BW - MARK) / 2);
      for (let u = 0; u < units; u++) {
        const top = y + u * UNIT + Math.floor((h - units * UNIT) / 2) + Math.floor((UNIT - MARK) / 2);
        if (top <= surface) continue;
        liq.mark.forEach((row, my) => {
          for (let mx = 0; mx < MARK; mx++) if (row[mx] === "x") g[(top + my) * BW + left + mx] = liq.markColor;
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

const PIVOT_X = BW / 2;
const PIVOT_Y = BH / 2;
const MOUTH: Point = { x: BW / 2, y: 0 };

/** Where the mouth ends up, relative to the rotation pivot. */
function mouthAt(a: number): Point {
  const [x, y] = shearRotate(MOUTH.x - PIVOT_X, MOUTH.y - PIVOT_Y, a);
  return { x, y };
}

/** A bottle's pixel grid, with what drawGrid needs to draw it upright: made once per distinct content. */
interface BottleArt {
  grid: Cell[];
  /** The opaque cells' colours, lit and shaded. */
  colors: (string | null)[];
  /** The opaque cells as one image (see opaqueImage). */
  opaque?: Baked;
  /** Runs of see-through glass, drawn live so they blend exactly: x, y, width, height, cell, repeated. */
  glass?: (number | Cell)[];
}

/** Bottles by their liquid layers; pours animate the levels, so many short-lived ones pass through. */
const bottleCache = new Map<string, BottleArt>();

function bottleOf(layers: readonly Layer[]): BottleArt {
  let key = "";
  for (const l of layers) key += `${l.c}:${l.units},`;
  let b = bottleCache.get(key);
  if (!b) {
    if (bottleCache.size >= 64) bottleCache.clear();
    const grid = bottleGrid(layers);
    // Lit like every sprite (engine/finish.ts); the see-through glass stays as it is.
    const px = grid.map((c) => (c === "~" || c === "=" ? null : c));
    b = { grid, colors: finish({ name: "bottle", w: BW, h: BH, px }) };
    bottleCache.set(key, b);
  }
  return b;
}

/** Opaque pixels of upright bottles, cached by their contents (see drawGrid). */
const opaqueCache = new Map<string, Baked>();

/** The opaque cells of a grid as an image; built once per distinct content. */
function opaqueImage(grid: readonly Cell[], colors: readonly (string | null)[]): Baked {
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
          if (c === BW || colors[r * BW + c] !== colors[r * BW + start]) {
            const v = colors[r * BW + start];
            if (v) lg.fill(start, r, c - start, 1, v);
            start = c;
          }
        }
      }
    });
    opaqueCache.set(key, img);
  }
  return img;
}

function drawGrid(g: Gfx, bottle: BottleArt, x: number, y: number, angle = 0): void {
  const grid = bottle.grid;
  const cell = (at: number, px: number, py: number) => {
    const c = grid[at];
    if (c === "~") g.rectA(px, py, 1, 1, "5", 0.3);
    else if (c === "=") g.rectA(px, py, 1, 1, "0", 0.22);
    else if (c) g.fill(px, py, 1, 1, bottle.colors[at]!);
  };
  if (angle === 0 && CachedLayer.enabled) {
    // Opaque cells from the cache in one copy; the see-through glass is drawn live so it blends exactly.
    g.ctx.drawImage((bottle.opaque ??= opaqueImage(grid, bottle.colors)), Math.round(x), Math.round(y));
    if (!bottle.glass) {
      const runs: (number | Cell)[] = (bottle.glass = []);
      // The same run on the next row down just grows taller: the runs never overlap, so one
      // translucent rectangle blends exactly like its rows one by one.
      const open = new Map<string, number>();
      for (let r = 0; r < BH; r++) {
        let start = 0;
        for (let c = 1; c <= BW; c++) {
          if (c === BW || grid[r * BW + c] !== grid[r * BW + start]) {
            const v = grid[r * BW + start]!;
            if (v === "~" || v === "=") {
              const key = `${start},${c - start},${v}`;
              const at = open.get(key);
              if (at !== undefined && (runs[at + 1] as number) + (runs[at + 3] as number) === r) runs[at + 3] = (runs[at + 3] as number) + 1;
              else {
                open.set(key, runs.length);
                runs.push(start, r, c - start, 1, v);
              }
            }
            start = c;
          }
        }
      }
    }
    const runs = bottle.glass;
    for (let i = 0; i < runs.length; i += 5) {
      const v = runs[i + 4] as Cell;
      const px = x + (runs[i] as number);
      const py = y + (runs[i + 1] as number);
      const w = runs[i + 2] as number;
      const h = runs[i + 3] as number;
      if (v === "~") g.rectA(px, py, w, h, "5", 0.3);
      else g.rectA(px, py, w, h, "0", 0.22);
    }
    return;
  }
  if (angle === 0) {
    for (let at = 0; at < BW * BH; at++) cell(at, x + (at % BW), y + Math.floor(at / BW));
    return;
  }
  for (let r = 0; r < BH; r++) {
    for (let c = 0; c < BW; c++) {
      const v = grid[r * BW + c];
      if (!v) continue;
      const [rx, ry] = shearRotate(c - PIVOT_X, r - PIVOT_Y, angle);
      cell(r * BW + c, x + PIVOT_X + rx, y + PIVOT_Y + ry);
    }
  }
}

function drawCork(g: Gfx, x: number, y: number): void {
  g.rect(x + 7, y - 4, 8, 8, "0");
  g.rect(x + 8, y - 3, 6, 6, "d");
  g.rect(x + 8, y - 3, 5, 1, "e");
  g.rect(x + 8, y - 2, 1, 2, "e");
  g.rect(x + 13, y - 3, 1, 6, "c");
  g.rect(x + 8, y + 2, 6, 1, "c");
  g.pixel(x + 13, y + 2, "b");
  g.pixel(x + 10, y, "c");
  g.pixel(x + 11, y - 1, "c");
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
/** Seconds a freed drop of moonwater takes to rise out of its bottle. */
const MOON_RISE = 0.7;

function animTimes(a: PourAnim) {
  if (!a.moving) return { flowStart: 0, flowEnd: 0.28, end: 0.28 };
  const flowStart = GLIDE + TIP;
  const flowEnd = flowStart + pourTime(a.n);
  return { flowStart, flowEnd, end: flowEnd + TIP + BACK };
}

export class ApothecaryScene extends TradeScene<ApothecaryState> {
  private time = 0;
  private calm = new CalmClock();
  private selected: number | null = null;
  private downBottle: number | null = null;
  private shelfTop = 0;
  /** From one working shelf to the next: closer in landscape, where the height is short. */
  private rowH = ROW_H;

  // ---- visual-only state ----
  private fx = new Particles();
  /** A spider drops down the wall when it is tapped (art/critters.ts). */
  private critters = new Critters(() => ({ left: this.board.play.x, right: this.board.w }));
  private downAt: Point | null = null;
  private pourAnim: PourAnim | null = null;
  private lift: number[] = [];
  private shakes = new Map<number, number>();
  private hops = new Map<number, number>();
  private corks = new Map<number, number>();
  private bubbles: Bubble[] = [];
  private party: Celebration | null = null;
  /** Time since the current shelf started sliding in (for the entrance). */
  private enterT = 10;
  private cardT = 10;
  private hintMove: Move | null = null;
  private flame = 0;
  private shake = 0;
  private dust: { x: number; y: number; ph: number }[] = [];
  /** The wall, with the candle's light on it for each flicker of the flame (see drawBackdrop). */
  private wallLayers = [new CachedLayer(), new CachedLayer()];
  /** A drop of moonwater rising out of the bottle it slept in; `t` counts up from a wait while the pour runs. */
  private moonRise: { i: number; t: number } | null = null;
  private findLabel = new FindLabel();

  constructor(game: Game) {
    super(game, "apothecary", loadTrade(game, "apothecary", parseApothecary, newApothecary), TOP_RESOURCES);
    // A shelf saved in its solved state is handed in right away.
    if (isSolved(this.s.bottles)) this.handIn(finishBrew(this.s));
  }

  enter(): void {
    super.enter();
    this.enterT = 0;
    this.syncCorks();
  }

  /** Zoomed as far as the smallest screen's room fits (see TradeScene.zoom). */
  protected boardSize(): { w: number; h: number } {
    return MIN_PLAY;
  }

  protected layout(): void {
    const { w, h } = this.board;
    const F = this.board;
    if (F.landscape) {
      // Both shelves centred in the room right of the side column, closer together.
      this.rowH = SIDE_ROW_H;
      this.shelfTop = F.top + 12 + Math.max(0, Math.floor((h - F.top - 12 - (this.rowH + BH + 10)) / 2));
    } else {
      this.rowH = ROW_H;
      // Always two shelves, centred between the herbs and the buttons; a small brew uses the lower one and props fill the upper.
      this.shelfTop = Math.max(96, Math.floor((h + 46) / 2) - Math.floor((this.rowH + BH) / 2));
    }
    this.resetButtons();
    this.addPlayButtons(() => this.doUndo(), () => this.doRestart(), () => this.doHint());
    this.dust = Array.from({ length: 10 }, () => ({ x: rand(0, w), y: rand(60, h - 40), ph: rand(0, 10) }));
  }

  // ---- geometry ----

  private rowsFor(n: number): number {
    // In landscape a row holds as many as fit the width beside the side column.
    if (this.board.landscape) return n * SLOT <= this.board.play.w - 40 ? 1 : 2;
    return n > 5 ? 2 : 1;
  }

  /** The shelf being shown: the solved one while it is still celebrating, otherwise the live one. */
  private view(): Bottle[] {
    return this.party && this.party.t < this.party.at + THANKS + SLIDE_OUT ? this.party.shelf : this.s.bottles;
  }

  /** Bottles on each working shelf, upper first. */
  private rowSizes(n = this.view().length): [number, number] {
    if (this.rowsFor(n) === 1) return [0, n];
    const perRow = Math.ceil(n / 2);
    return [perRow, n - perRow];
  }

  /** Top-left of bottle `i` standing on its shelf. */
  private home(i: number, n = this.view().length): Point {
    const perRow = this.rowsFor(n) > 1 ? Math.ceil(n / 2) : n;
    const row = Math.floor(i / perRow);
    const inRow = row === 0 ? perRow : n - perRow;
    const col = i - row * perRow;
    const F = this.board;
    const x0 = F.play.x + Math.round((F.play.w - inRow * SLOT) / 2) + (SLOT - BW) / 2;
    const first = this.rowsFor(n) === 1 ? 1 : 0;
    return { x: x0 + col * SLOT, y: this.shelfTop + (row + first) * this.rowH };
  }

  private bottleAt(p: Point): number | null {
    const n = this.view().length;
    for (let i = 0; i < n; i++) {
      const h = this.home(i);
      if (p.x >= h.x - 6 && p.x < h.x + BW + 6 && p.y >= h.y - 10 && p.y < h.y + BH + 4) return i;
    }
    return null;
  }

  private busy(): boolean {
    return this.party !== null;
  }

  // ---- for the lesson (see lesson.ts) ----

  /** Bottle `i` on the screen, as it takes taps. */
  lessonBottle(i: number): Rect {
    const h = this.home(i);
    return this.screenRect({ x: h.x - 4, y: h.y - 6, w: BW + 8, h: BH + 8 });
  }

  /** The bottle lifted to pour from, if any. */
  get lessonSelected(): number | null {
    return this.selected;
  }

  // ---- input ----

  pointerDown(p: Point): void {
    this.downAt = null;
    if (this.ui.down(p)) return;
    p = this.toBoard(p);
    this.downAt = p;
    this.downBottle = this.busy() ? null : this.bottleAt(p);
  }

  pointerMove(p: Point): void {
    this.ui.move(p);
  }

  pointerUp(p: Point): void {
    if (this.ui.up(p)) return;
    p = this.toBoard(p);
    const i = this.downBottle;
    this.downBottle = null;
    // Bare wall below the order card (the card ends at y 58).
    const F = this.board;
    const wallTop = F.landscape ? F.top + 4 : 64;
    const wallFoot = F.landscape ? F.h - SIDE_FOOT : this.board.h - 22;
    if (i === null && isTap(this.downAt, p) && p.x >= F.play.x && p.y > wallTop && p.y < wallFoot && this.bottleAt(p) === null) {
      return this.critters.play("spider", p.x, p.y, { top: Math.max(wallTop - 5, p.y - 34) });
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
    const b = this.s.bottles;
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
    const hadMoon = moonWaiting(this.s);
    const n = pour(this.s, from, i);
    if (n === 0) {
      // A soft "no": the lifted bottle shakes its head and settles.
      this.shakes.set(from, 0);
      audio.sfx("invalid");
      return;
    }
    const dir = this.home(i).x >= this.home(from).x ? 1 : -1;
    this.pourAnim = { src: from, dst: i, color, n, t: 0, dir, moving: true };
    if (hadMoon && !moonWaiting(this.s)) this.freeMoon(from, animTimes(this.pourAnim).end);
    if (isSolved(this.s.bottles)) this.solved();
    else if (!hasMoves(this.s.bottles)) this.game.toasts.show(t("Stuck? Try undo or restart"));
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
    const shelf = cloneShelf(this.s.bottles);
    const brew = this.s.brew;
    const reward = finishBrew(this.s)!;
    const at = animTimes(a).end + 0.55;
    this.party = { t: 0, at, shelf, brew, reward, burst: false };
    // Pay now; the counters wait for the icons.
    const from = payFrom(this.frame, 40);
    this.rewards.pay(reward, from.x, from.y, at + 0.35);
  }

  /** The drop of moonwater in bottle `i` is free: it rises out once the pour is done (`wait`), and pays. */
  private freeMoon(i: number, wait: number): void {
    recordFind(this.game, "moonwater");
    this.moonRise = { i, t: -wait };
    const h = this.home(i);
    // Out of the play area (zoomed or not) to the screen.
    const s = this.toScreen({ x: h.x + BW / 2, y: h.y - 6 });
    this.rewards.pay(moonPay(this.s), s.x, s.y, wait + 0.5, false);
    this.findLabel.say(t("Moonwater!"), s.x, s.y - 10, wait + 0.4);
  }

  private doUndo(): void {
    if (this.busy()) return;
    this.skipPour();
    this.hintMove = null;
    this.selected = null;
    const m = undo(this.s);
    if (!m) return this.refuse(t("Nothing to undo"));
    audio.sfx("undo");
    const [from, to, n] = m;
    const b = this.s.bottles[from]!;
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
    if (this.s.moves.length === 0) return;
    restart(this.s);
    audio.sfx("slide");
    this.syncCorks();
    this.bubbles = [];
    this.s.bottles.forEach((_, i) => this.hops.set(i, -i * 0.04));
    this.persist();
  }

  private doHint(): void {
    if (this.busy()) return;
    this.skipPour();
    this.selected = null;
    const m = hint(this.s);
    if (!m) return this.refuse(t("No way on from here - try undo"));
    this.hintMove = m;
  }

  // ---- effects ----

  private puff(x: number, y: number, colors: PaletteKey[], n: number): void {
    for (let k = 0; k < n; k++) this.fx.add({ x: x + rand(-4, 4), y: y + rand(-2, 2), vx: rand(-15, 15), vy: rand(-25, -8), drag: 0.05, life: rand(0.3, 0.5), color: pickOne(colors) });
  }

  // ---- frame ----

  update(dt: number): void {
    // A wisp of candle smoke now and then (the candle sits on the lower working shelf).
    if (this.hasCandle() && chance(dt * 0.8)) this.fx.add({ x: this.board.play.x + 10, y: this.shelfTop + this.rowH + BH - 14, vy: -10, windy: 4, drag: 0.6, life: 1.2, color: "8", fade: "9", calm: true });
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

    // The sleeping drop twinkles now and then (on the calm clock: it is ambient, not an answer to a tap).
    if (!this.party && moonWaiting(this.s) && !(this.pourAnim?.moving && this.pourAnim.src === this.s.brew.moon) && chance(dt * 2)) {
      const h = this.home(this.s.brew.moon!);
      this.fx.add({ x: h.x + BW / 2 + rand(-3, 3), y: h.y + LIQUID_BOTTOM - 4 + rand(-3, 2), vy: -5, life: 0.5, color: "6", twinkle: true, calm: true });
    }
    const m = this.moonRise;
    if (m) {
      const before = m.t;
      m.t += dt;
      const h = this.home(m.i);
      if (before < 0 && m.t >= 0) audio.sfx("ping", 5);
      if (m.t >= 0 && m.t < MOON_RISE) {
        const p = this.moonAt(m.i, m.t);
        this.fx.add({ x: p.x + rand(-1, 1), y: p.y + rand(0, 2), vy: rand(-6, 4), life: 0.4, color: pickOne<PaletteKey>(["5", "6"]), twinkle: chance(0.4) });
      }
      if (before < MOON_RISE && m.t >= MOON_RISE) {
        this.fx.burst(h.x + BW / 2, h.y - 14, 14, 40, { life: 0.7, twinkle: true, drag: 0.06 }, ["6", "5", "4"]);
        audio.sfx("reward");
      }
      if (m.t > MOON_RISE + 0.2) this.moonRise = null;
    }
    this.findLabel.update(dt);
    this.rewards.update(dt);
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
      if (len > 0 && !this.inPour(b)) this.bubbles.push({ b, x: Math.floor(rand(3, BW - 3)), y: rand(1, 4), v: rand(3, 6) });
    }
    for (const bb of this.bubbles) {
      bb.y += bb.v * dt;
      if (chance(dt * 1)) bb.x += pickOne([-1, 1]);
      bb.x = Math.max(2, Math.min(BW - 3, bb.x));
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
    this.fx.add({ x: h.x + BW / 2 + rand(-3, 3), y, vx: rand(-14, 14), vy: rand(-28, -12), g: 140, life: 0.25, color: pickOne([liq.hi, liq.base]) });
  }

  private corkFx(i: number): void {
    audio.sfx("ping", 3);
    const h = this.home(i);
    const liq = LIQUIDS[this.view()[i]![0]!]!;
    this.fx.burst(h.x + BW / 2, h.y, 10, 38, { life: 0.45, twinkle: true, drag: 0.05 }, ["6", "g", liq.hi]);
    for (let k = 0; k < 7; k++) this.bubbles.push({ b: i, x: Math.floor(rand(3, BW - 3)), y: rand(0, 16), v: rand(14, 24) });
  }

  private celebrate(p: Celebration): void {
    audio.sfx("win");
    const card = this.board.card;
    for (let i = 0; i < p.shelf.length; i++) {
      if (p.shelf[i]!.length === 0) continue;
      const h = this.home(i);
      this.fx.burst(h.x + BW / 2, h.y + 20, 8, 45, { g: 40, life: 0.6, drag: 0.1 }, ["6", "g", LIQUIDS[p.shelf[i]![0]!]!.hi]);
    }
    for (let k = 0; k < 24; k++) {
      this.fx.add({ x: rand(card.x + 16, card.x + card.w - 16), y: card.y + 8 + rand(0, 20), vx: rand(-30, 30), vy: rand(-80, -30), g: 110, life: rand(0.8, 1.3), color: pickOne(["g", "k", "5", "p", "6"]), size: 2 });
    }
    this.shake = 0.06;
  }

  // ---- drawing ----

  draw(g: Gfx): void {
    const sh = shakeOffset(this.shake, 8);
    if (sh) {
      g.ctx.save();
      g.ctx.translate(sh, 0);
    }
    this.zoomed(g, (bg) => this.drawBackdrop(bg));
    drawSide(g, this.frame);
    this.drawCard(g);
    this.zoomed(g, (bg) => {
      this.drawShelves(bg);
      this.critters.draw(bg);
      const m = this.moonRise;
      if (m && m.t >= 0 && m.t < MOON_RISE + 0.2) {
        const p = this.moonAt(m.i, Math.min(m.t, MOON_RISE));
        this.drawMoonDrop(bg, p.x, p.y, m.t < MOON_RISE ? 1 : 1 - (m.t - MOON_RISE) / 0.2);
      }
      this.fx.draw(bg);
    });
    this.rewards.drawIcons(g);
    if (sh) g.ctx.restore();
    this.drawTopBar(g);
    this.drawInfoLine(g);
    this.rewards.drawFloaters(g);
    this.findLabel.draw(g, this.frame.play.x + 2, g.w - 2);
    this.ui.draw(g);
  }

  private drawBackdrop(g: Gfx): void {
    // Candlelight pooled around the lower shelf, painted into the wall: one wall for each flicker.
    const flick = this.flame % 2;
    this.wallLayers[flick]!.draw(g, `wall|${this.shelfTop}|${this.rowH}|${this.shelfRows().join()}|${this.hasCandle()}`, (lg) => {
      this.paintWall(lg);
      if (this.hasCandle()) this.drawCandlelight(lg, flick);
    });
    // Motes of dust drift through the light.
    for (const d of this.dust) {
      const x = Math.round(d.x + Math.sin(this.time * 0.4 + d.ph) * 6);
      const y = Math.round(d.y - ((this.time * 1.2 + d.ph * 10) % 30));
      if (Math.sin(this.time * 0.8 + d.ph) > 0.2) g.pixel(x, y, "d");
    }
  }

  /**
   * The shop wall: boards of slightly different tones with grain, knots and
   * nails, warm lamplight from above fading into shade below, and the
   * counter along the foot. Painted once.
   */
  private paintWall(g: Gfx): void {
    const { w, h } = g;
    const foot = this.board.landscape ? h - SIDE_FOOT : h - FOOT;
    const px = this.board.play.x;
    g.clear("b");
    for (let k = 0, x = 0; x < w; k++, x += BOARD) {
      const hsh = hash2(k, 17);
      // Each board a shade lighter or darker than its neighbours.
      const tone = hsh % 3;
      if (tone === 0) g.rectA(x, 18, BOARD, foot - 18, "a", 0.3);
      else if (tone === 1) g.rectA(x, 18, BOARD, foot - 18, "c", 0.15);
      // Grain: long wavy streaks running down the board.
      for (let s = 0; s < 2; s++) {
        const gx = x + 3 + ((hsh >>> (4 + s * 3)) % (BOARD - 5));
        let y = 18 + ((hsh >>> (6 + s)) % 40);
        while (y < foot) {
          const len = 14 + (hash2(k * 7 + s, y) % 30);
          for (let j = 0; j < len && y + j < foot; j++) {
            g.pixel(gx + Math.round(Math.sin((y + j) / 9 + s * 2) * 0.7), y + j, s === 1 ? "c" : "a");
          }
          y += len + 6 + (hash2(y, s) % 20);
        }
      }
      // Now and then a knot, dark in the middle with a lit rim.
      if (hsh % 4 === 0) {
        const kx = x + 4 + ((hsh >>> 9) % (BOARD - 8));
        const ky = 40 + ((hsh >>> 12) % Math.max(1, foot - 60));
        g.ellipse(kx, ky, 2, 3, "c");
        g.ellipse(kx, ky, 1, 2, "a");
        g.pixel(kx, ky, "0");
      }
      // A dark seam with a lit edge, and a pair of nails at the top.
      g.rect(x, 18, 1, foot - 18, "a");
      g.rect(x + 1, 18, 1, foot - 18, "c");
      for (const ny of [24]) {
        g.pixel(x + 4, ny, "0");
        g.pixel(x + 4, ny - 1, "8");
        g.pixel(x + BOARD - 4, ny, "0");
        g.pixel(x + BOARD - 4, ny - 1, "8");
      }
    }
    // Where the shelves leave room: a hanging oil lamp and a framed herbal
    // print above them, a cabinet of little drawers and a crock below.
    const rows = this.shelfRows();
    const topShelf = this.shelfTop + Math.min(...rows) * this.rowH + BH;
    const lowShelf = this.shelfTop + Math.max(...rows) * this.rowH + BH;
    const above = topShelf - 34 - 80;
    const below = foot - (lowShelf + 12);
    const lamp = above >= 40 ? { x: Math.round(w / 2) + 30, y: 80 + Math.min(18, Math.round(above * 0.25)) } : null;
    if (above >= 40) herbalPrint(g, px + 18, 84 + Math.round((above - 40) * 0.3), Math.min(46, above - 6));
    if (lamp) oilLamp(g, lamp.x, lamp.y);
    if (below >= 40) {
      drawerCabinet(g, px + 14, foot - 1, Math.min(56, below - 6));
      crock(g, w - 40, foot - 1);
    }
    // The light: the oil lamp (or lamplight from above), the candle on the
    // lower shelf, the rest of the shop sinking into shade.
    const glow = lamp ? { x: lamp.x + 4, y: lamp.y + 14 } : { x: this.board.cx, y: 30 };
    const candle = this.hasCandle() ? { x: px + 10, y: this.candleY() } : null;
    lightMap(g, 0, 18, w, foot - 18, SHOP_LIGHT, (x, y) =>
      0.5 + 2.8 * falloff(x, y, glow.x, glow.y, Math.max(120, (foot - 18) * 0.6), 0.9) + (candle ? 1.6 * falloff(x, y, candle.x, candle.y, 44, 0.8) : 0));
    if (lamp) lightPool(g, glow.x, glow.y - 4, 34, "g", 0.07);
    ceilingShade(g, 18, 6);
    floorShade(g, foot, 8);
    edgeShade(g, 18, foot - 18);
    // The counter: a lit, worn top edge, then its dark front in panels.
    g.rectA(0, foot - 3, w, 3, "0", 0.3);
    g.rect(0, foot, w, h - foot, "a");
    g.rect(0, foot, w, 1, "0");
    g.rect(0, foot + 1, w, 1, "d");
    g.rect(0, foot + 2, w, 2, "c");
    g.rect(0, foot + 4, w, 1, "b");
    g.rect(0, foot + 5, w, 1, "0");
    for (let x = 0, k = 0; x < w; x += 34 + (k % 2) * 6, k++) {
      g.rect(x + 2, foot + 8, 1, h - foot - 10, "b");
      g.rect(x + 3, foot + 8, 1, h - foot - 10, "0");
    }
    for (let k = 0; k < 24; k++) {
      const hsh = hash2(k, 63);
      g.pixel(hsh % w, foot + 2 + ((hsh >>> 8) % 2), (hsh >>> 4) % 2 ? "e" : "b");
    }
  }

  private drawCandlelight(g: Gfx, flick: number): void {
    const cx = this.board.play.x + 14;
    const cy = this.candleY();
    glow(g, cx, cy, 30 + flick, 22 + flick, "g", 0.32);
  }

  private candleY(): number {
    return this.shelfTop + this.rowH + BH - 9;
  }

  private drawTopBar(g: Gfx): void {
    this.rewards.drawTopBar(g, msg("Apothecary"), "g");
  }

  private drawCard(g: Gfx): void {
    const p = this.party;
    const { x, w } = this.frame.card;
    const h = this.frame.landscape ? this.frame.card.h : 36;
    let y = this.frame.card.y;
    let brew = this.s.brew;
    let thanks = false;
    if (p && p.t < p.at + THANKS + SLIDE_OUT) {
      brew = p.brew;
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
    if (thanks) {
      cardThanks(g, x, y + 6, brew.patron, t("Thank you kindly!"), w, h);
      cardHeart(g, x + w - 14, y + 13, this.time);
      return;
    }
    // Patron's request on the left, the payment on the right.
    g.sprite("ap_flask", x + 3, signY(y, h, 10));
    cardAsk(g, x, y, w, brew.patron, t("needs {remedy}", { remedy: t(brew.remedy) }), h);
    cardPay(g, x + w, y, h, brew.reward, (n, k) => (n === 1 ? 14 : 8 + k * 12), undefined, w);
  }

  private drawShelves(g: Gfx): void {
    const shelf = this.view();
    const n = shelf.length;
    const rows = this.rowsFor(n);
    // Planks: the two working shelves, plus stock shelves where tall screens leave room.
    for (const r of this.shelfRows()) {
      const y = this.shelfTop + r * this.rowH + BH;
      const px = this.board.play.x;
      const pw = g.w - px;
      // The plank casts its shadow down and to the right onto the wall.
      g.rectA(px + 6, y + 5, pw - 9, 3, "0", 0.3);
      g.rectA(px + 7, y + 8, pw - 10, 2, "0", 0.15);
      // A lit top seen from just above, then the front of the plank.
      g.rect(px + 3, y - 2, pw - 6, 7, "0");
      g.rect(px + 4, y - 1, pw - 8, 1, "d");
      g.rect(px + 4, y, pw - 8, 1, "f");
      g.rect(px + 4, y + 1, pw - 8, 1, "e");
      g.rect(px + 4, y + 2, pw - 8, 2, "d");
      g.rect(px + 4, y + 4, pw - 8, 1, "c");
      for (let x = px + 12; x < g.w - 8; x += 23) g.rect(x, y + 2, 3, 1, "c");
      // Iron brackets, lit on their upper edge.
      for (const bx of [px + 14, g.w - 20]) {
        g.rectA(bx + 2, y + 6, 6, 7, "0", 0.25);
        g.rect(bx, y + 5, 6, 2, "0");
        g.rect(bx + 3, y + 7, 3, 2, "0");
        g.rect(bx + 4, y + 9, 2, 2, "0");
        g.rect(bx + 1, y + 5, 4, 1, "u");
        g.rect(bx + 4, y + 6, 1, 4, "t");
      }
    }
    this.drawProps(g, rows);

    // Slide the shelf out (to the left) and the next one in (from the right).
    const p = this.party;
    const outK = p ? clamp01((p.t - p.at - THANKS) / SLIDE_OUT) : 0;
    const a = this.pourAnim;
    const order = [...Array(n).keys()].filter((i) => !a || i !== a.src);
    if (a) order.push(a.src);
    // Far enough to leave the screen: 200 px upright, the screen's width on its side.
    const away = this.board.landscape ? this.board.w : 200;
    for (const i of order) {
      let off = 0;
      if (outK > 0) off = -Math.round(easeInQuad(clamp01(outK * 1.4 - i * 0.05)) * away);
      else if (this.enterT < SLIDE_IN + 0.3) off = Math.round((1 - easeOutQuad(clamp01((this.enterT - i * 0.04) / SLIDE_IN))) * away);
      this.drawBottle(g, i, off);
    }
    if (this.hintMove && !a) this.drawHint(g, this.hintMove);
  }

  /** A shelf with `k` bottles leaves room for props at both ends. */
  private roomAtEnds(k: number): boolean {
    return k * SLOT <= this.board.play.w - 36;
  }

  private hasCandle(): boolean {
    return this.roomAtEnds(this.rowSizes()[1]);
  }

  private drawCandle(g: Gfx, lowY: number): void {
    const cx = this.board.play.x + 10;
    g.ellipse(cx, lowY, 4, 1, "0", 0.25);
    g.sprite("ap_candle", cx - 3, lowY - 8);
    const fl = this.flame;
    g.pixel(cx, lowY - 9, "0");
    g.rect(cx, lowY - 12 - (fl === 3 ? 1 : 0), 1, 3, fl === 1 ? "f" : "g");
    g.pixel(cx, lowY - 10, "6");
    if (fl !== 2) g.pixel(fl === 0 ? cx - 1 : cx + 1, lowY - 11, "h");
  }

  private drawProps(g: Gfx, rows: number): void {
    const lowY = this.shelfTop + this.rowH + BH;
    const upY = this.shelfTop + BH;
    // The end props only stand where a full row of bottles leaves them room.
    const [upper, lower] = this.rowSizes().map((k) => this.roomAtEnds(k));
    // Candle on the left end of the lowest shelf, a mortar on the right.
    if (this.hasCandle()) this.drawCandle(g, lowY);
    if (lower) g.sprite("ap_mortar", g.w - 17, lowY - 9);
    if (rows > 1) {
      if (upper) g.sprite("ap_jar", this.board.play.x + 6, upY - 8);
      if (upper) g.sprite("ap_book", g.w - 15, upY - 6);
    } else {
      this.drawStock(g, upY, 0);
    }
    for (const r of this.shelfRows()) if (r < 0 || r > 1) this.drawStock(g, this.shelfTop + r * this.rowH + BH, r);
    // Herbs drying on a string under the card (in landscape under the top bar, where the shelves leave room).
    const F = this.board;
    const sy = F.landscape ? F.top + 4 : 66;
    if (F.landscape && this.shelfTop < sy + 16) return;
    g.rect(F.play.x, sy, F.play.w, 1, "a");
    // Five bunches 35 px apart on the 180 px design; more on wider screens, centred.
    const bunches = Math.floor((F.play.w - 40) / 35) + 1;
    const x0 = F.play.x + Math.round((F.play.w - (bunches - 1) * 35) / 2);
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
    if (this.board.landscape) return rows;
    if (this.shelfTop - this.rowH + BH - 20 > 80) rows.push(-1);
    if (this.shelfTop + 2 * this.rowH + BH < this.board.h - 44) rows.push(2);
    return rows;
  }

  /** The shop's own stock on a shelf that is not in use; `variant` shuffles the arrangement. */
  private drawStock(g: Gfx, y: number, variant: number): void {
    const props: [string, number][] = [
      ["ap_jar", 8], ["ap_flask", 16], ["ap_book", 6], ["ap_jar", 8], ["ap_mortar", 9], ["ap_flask", 16], ["ap_jar", 8], ["ap_candle", 8],
    ];
    const shift = ((variant % props.length) + props.length) % props.length;
    let x = this.board.play.x + 20 + (variant & 1) * 6;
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
    const grid = bottleOf(layers);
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
    // Its shadow on the wall behind, cast down and to the right, and on the shelf under it.
    this.drawWallShadow(g, x + 3, y + 2, h.y + BH);
    g.ellipse(h.x + off + BW / 2 + 1, h.y + BH, BW / 2 - lift * 3, 2, "0", 0.3);
    if (lift > 0) {
      // A warm glow behind the picked-up bottle.
      const pulse = 0.16 + Math.sin(this.time * 3) * 0.05;
      g.rectA(x - 2, y + 11, BW + 4, BH - 9, "g", pulse * lift);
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
      drawCork(g, x, y - Math.round((1 - easeInQuad(cork / 0.22)) * 20));
    }
    // The drop of moonwater asleep at the bottom, glimmering through the liquid.
    const m = this.moonRise;
    if (!this.party && this.s.brew.moon === i && (moonWaiting(this.s) || (m && m.i === i && m.t < 0))) this.drawMoonDrop(g, x + BW / 2, y + LIQUID_BOTTOM - 3, 1);
    // Bubbles.
    for (const bb of this.bubbles) {
      if (bb.b !== i) continue;
      const py = y + LIQUID_BOTTOM - Math.floor(bb.y);
      const liq = this.liquidAtHeight(layers, bb.y);
      if (liq) g.pixel(x + bb.x, py, liq.hi);
    }
  }

  /** A drop of moonwater centred on (x, y): a pale bead with a soft pulsing glow; `a` fades it. */
  private drawMoonDrop(g: Gfx, x: number, y: number, a: number): void {
    const pulse = 0.5 + Math.sin(this.time * 2.4) * 0.2;
    g.rectA(x - 4, y - 3, 8, 7, "5", pulse * 0.45 * a);
    g.rectA(x - 3, y - 4, 6, 9, "5", pulse * 0.45 * a);
    // A bead with a point on top, lit from the top left.
    g.rectA(x - 1, y - 3, 2, 1, "5", a);
    g.rectA(x - 2, y - 2, 4, 3, "6", a);
    g.rectA(x - 2, y + 1, 4, 1, "5", a);
    g.rectA(x - 1, y + 2, 2, 1, "4", a);
  }

  /** Where the rising drop is, `t` seconds after it left the bottom of bottle `i`. */
  private moonAt(i: number, t: number): Point {
    const h = this.home(i);
    const k = easeOutQuad(clamp01(t / MOON_RISE));
    return { x: h.x + BW / 2 + Math.round(Math.sin(t * 9) * 1.5 * (1 - k)), y: Math.round(h.y + LIQUID_BOTTOM - 3 - k * (LIQUID_BOTTOM + 12)) };
  }

  /** A bottle's silhouette in shade on the wall, cut off where the shelf stands in front of it. */
  private drawWallShadow(g: Gfx, x: number, y: number, floor: number): void {
    const band = (bx: number, by: number, bw: number, bh: number) => {
      const b = Math.min(by + bh, floor - 2);
      if (b > by) g.rectA(bx, by, bw, b - by, "0", 0.25);
    };
    band(x + 7, y, 8, BODY_TOP - 3);
    band(x + 4, y + BODY_TOP - 3, 14, 2);
    band(x + 1, y + BODY_TOP - 1, BW - 2, 1);
    band(x, y + BODY_TOP, BW, BH - BODY_TOP - 1);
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
  private drawPouring(g: Gfx, a: PourAnim, grid: BottleArt, x: number, y: number): void {
    const tm = animTimes(a);
    const t = a.t;
    const th = this.home(a.dst);
    const angle = 1.0 * a.dir;
    // Where the mouth sits when tipped: just above and beside the target's mouth.
    const spout = { x: th.x + BW / 2 - a.dir * 3, y: th.y - 24 };
    const upright = { x: spout.x - a.dir * 14, y: spout.y - 20 };
    let k: number;
    let ang = 0;
    let mouth: Point;
    if (t < GLIDE) {
      k = easeInOut(t / GLIDE);
      mouth = { x: lerp(x + MOUTH.x, upright.x, k), y: lerp(y + MOUTH.y, upright.y, k) - Math.sin(k * Math.PI) * 12 };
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
      mouth = { x: lerp(upright.x, x + MOUTH.x, k), y: lerp(upright.y, y + MOUTH.y, k) - Math.sin(k * Math.PI) * 12 };
    }
    const m = mouthAt(ang);
    const px = Math.round(mouth.x - PIVOT_X - m.x);
    const py = Math.round(mouth.y - PIVOT_Y - m.y);
    // The shadow follows along on the shelf below.
    g.ellipse(Math.round(mouth.x), th.y + BH, 8, 2, "0", 0.18);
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
    drawHintArrow(g, f.x + BW / 2, f.y - 10 + bob, "6");
    drawHintArrow(g, t.x + BW / 2, t.y - 10 - bob, "g");
  }

  private drawInfoLine(g: Gfx): void {
    const y = g.h - FOOT + 9;
    const brewNo = this.s.brewed + 1;
    const pours = this.s.moves.length;
    let text: string;
    if (this.party && this.party.t >= this.party.at) text = t("Brewed to perfection!");
    else if (this.party) text = "";
    else if (this.selected !== null) text = t("Now tap where to pour");
    else if (pours === 0 && this.s.brewed < 2) text = t("Tap a bottle, then another");
    else if (pours === 0 && moonWaiting(this.s)) text = t("Empty the moonwater's bottle");
    else text = t("Brew {n}   Pours {pours}", { n: brewNo, pours });
    drawInfo(g, this.frame, text, y);
  }
}

/** Light in the shop: shade far from the lamp and the candle, warm close to them. */
const SHOP_LIGHT: readonly Wash[] = [["0", 0.36], ["0", 0.23], ["0", 0.1], ["0", 0], ["g", 0.08]];

/** A framed herbal print: a botanical drawing of a foxglove on cream paper, in a dark frame. */
function herbalPrint(g: Gfx, x: number, y: number, h: number): void {
  const w = Math.round(h * 0.72);
  g.rectA(x + 3, y + 3, w, h, "0", 0.35);
  g.rect(x, y, w, h, "0");
  g.rect(x + 1, y + 1, w - 2, h - 2, "b");
  g.rect(x + 1, y + 1, w - 2, 1, "c");
  g.rect(x + 3, y + 3, w - 6, h - 6, "f");
  g.rect(x + 3, y + 3, w - 6, 1, "e");
  // The plant: a stem rising from leaves, bells hanging down one side.
  const cx = x + Math.round(w / 2);
  const base = y + h - 7;
  g.rect(cx, y + 7, 1, base - y - 7, "n");
  for (const [dx, dy] of [[-4, 0], [2, -1], [-3, -3], [1, -4]] as const) {
    g.rect(cx + dx, base + dy, 3, 2, "o");
    g.pixel(cx + dx, base + dy, "p");
  }
  for (let t = y + 9; t < base - 6; t += 4) {
    g.rect(cx + 1, t, 2, 3, "l");
    g.pixel(cx + 2, t + 2, "k");
  }
  // A line of caption under it.
  g.rect(x + 6, y + h - 5, w - 12, 1, "c");
}

/** A brass oil lamp hung on a chain from the ceiling, its glass chimney lit. */
function oilLamp(g: Gfx, x: number, y: number): void {
  for (let k = 18; k < y - 2; k += 2) g.pixel(x + 4, k, "h");
  g.rect(x + 1, y - 2, 7, 2, "0");
  g.rect(x + 2, y - 2, 5, 1, "g");
  // The chimney.
  g.rect(x + 2, y, 5, 9, "0");
  g.rect(x + 3, y + 1, 3, 7, "f");
  g.rect(x + 4, y + 3, 1, 4, "6");
  // The brass font under it.
  g.rect(x, y + 9, 9, 5, "0");
  g.rect(x + 1, y + 10, 7, 3, "g");
  g.rect(x + 1, y + 10, 2, 1, "f");
  g.rect(x + 6, y + 11, 2, 2, "h");
  g.rect(x + 3, y + 14, 3, 2, "0");
  g.rectA(x + 9, y + 2, 2, 12, "0", 0.25);
}

/** A cabinet of little apothecary drawers with brass pulls and paper labels. */
function drawerCabinet(g: Gfx, x: number, base: number, h: number): void {
  const w = 44;
  footShadow(g, x + w / 2 + 2, base, w / 2 + 2, 0.35);
  g.rectA(x + w, base - h + 3, 3, h - 3, "0", 0.3);
  g.rect(x, base - h, w, h, "0");
  g.rect(x + 1, base - h + 1, w - 2, h - 2, "b");
  g.rect(x - 1, base - h - 2, w + 2, 3, "0");
  g.rect(x, base - h - 2, w, 1, "d");
  g.rect(x, base - h - 1, w, 1, "c");
  const cols = 3;
  const rowsN = Math.max(2, Math.floor((h - 6) / 10));
  const dw = Math.floor((w - 4) / cols);
  const dh = Math.floor((h - 6) / rowsN);
  for (let r = 0; r < rowsN; r++) {
    for (let c = 0; c < cols; c++) {
      const dx = x + 2 + c * dw;
      const dy = base - h + 2 + r * dh;
      g.rect(dx, dy, dw - 1, dh - 1, "c");
      g.rect(dx, dy, dw - 1, 1, "d");
      g.rect(dx + 2, dy + 2, dw - 5, 2, "f");
      g.rect(dx + Math.floor(dw / 2) - 1, dy + dh - 4, 2, 1, "g");
    }
  }
  g.rect(x + 1, base - 3, w - 2, 2, "a");
}

/** A big stoneware crock with a cloth tied over its mouth. */
function crock(g: Gfx, x: number, base: number): void {
  footShadow(g, x + 9, base, 10, 0.35);
  g.ellipse(x + 9, base - 9, 9, 9, "0");
  g.ellipse(x + 9, base - 9, 8, 8, "e");
  g.ellipse(x + 7, base - 11, 4, 4, "f");
  g.rect(x + 1, base - 13, 16, 3, "c");
  g.rect(x + 3, base - 21, 12, 4, "0");
  g.rect(x + 4, base - 20, 10, 2, "s");
  g.rect(x + 4, base - 18, 10, 1, "i");
  g.pixel(x + 5, base - 20, "6");
}
