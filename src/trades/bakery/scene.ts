// SPDX-FileCopyrightText: 2026 Tim Teichmann
// SPDX-License-Identifier: AGPL-3.0-only
/**
 * Bakery screen: the patron's order card on top, the baking tray on a floured
 * table in the middle, the pastries waiting on a tea towel below it, and
 * undo / restart / hint at the bottom.
 *
 * The rules live in logic.ts and change instantly; everything here only
 * animates the result. Pieces that are moving (snapping back, undone, sliding
 * home) are drawn from their own flight records instead of their real spot,
 * and when a tray is filled the finished batch is kept as a snapshot until it
 * has slid away. Resource counters lag behind until the reward icons arrive.
 */
import { t } from "../../engine/i18n";
import { msg } from "../../engine/i18n";
import type { Game } from "../../core/game";
import { audio } from "../../engine/audio";
import { type Bundle, type ResourceId } from "../../core/resources";
import type { Point } from "../../engine/display";
import { Critters, isTap } from "../../art/critters";
import { CalmClock, Particles, chance, clamp01, easeInQuad, easeOutBack, easeOutQuad, lerp, pickOne, rand, wobble, shakeOffset } from "../../engine/fx";
import type { Gfx } from "../../engine/gfx";
import { getSprite } from "../../engine/sprites";
import { Layer, Stamps } from "../../engine/layer";
import { blockAt, falloff, lightMap, type Wash } from "../backdrop";
import { hash2 } from "../../engine/rng";
import { face } from "../../engine/shade";
import { tone, type PaletteKey } from "../../engine/palette";
import { drawHintArrow } from "../../engine/ui";
import {
  cellsAt, extent, finishBatch, fits, hint, isSolved, takeTart, newBakery, occupancy, onTray, parseBakery, place, restart, rotated, turn,
  turnOnTray, undo, type BakeryState, type Batch, type Hint, type Spot,
} from "./logic";
import { pastrySprite } from "./pastry";
import { loadTrade } from "../stage";
import { TradeScene } from "../tradeScene";
import { MIN_PLAY, drawInfo, drawSide, payFrom, type Rect } from "../frame";
import { FindLabel } from "../rewards";
import { recordFind } from "../finds";
import { cardAway, cardDrop, cardHeart, cardHop, cardPanel, cardPay, cardThanks, signY, cardAsk } from "../card";

const TOP_RESOURCES: ResourceId[] = ["goods"];
/** Tin rim around the tray cells. */
const RIM = 4;
/** The table's front edge along the foot, under the status line and the buttons. */
const FOOT = 38;
const DRAG_START = 3;
/** The dragged piece floats a little above the finger so it stays in view. */
const LIFT = 6;
const SLIDE_OUT = 0.35;
const SLIDE_IN = 0.5;
const THANKS = 1.5;

/** A piece gliding home from where it was last seen (top-left and cell size). */
interface Glide {
  from: Point;
  fromS: number;
  t: number;
  dur: number;
  delay: number;
  /** Lands on the tray: a wobble and a puff of flour. */
  thump: boolean;
}

interface Drag {
  i: number;
  /** Where the finger holds the piece, in cells from its top-left. */
  gx: number;
  gy: number;
  p: Point;
  /** Shown cell size, easing from the counter size to the tray size. */
  s: number;
  vx: number;
}

/** A filled tray on its way out. `t` counts from the moment of filling. */
interface Celebration {
  t: number;
  at: number;
  batch: Batch;
  spots: Spot[];
  reward: Bundle;
  burst: boolean;
}

/** A piece's place on the towel: a square big enough for it in any turn, so turning never moves it. */
interface Box {
  x: number;
  y: number;
  size: number;
}

interface Layout {
  cell: number;
  mini: number;
  trayX: number;
  trayY: number;
  boxes: Box[];
  towelX: number;
  towelW: number;
  towelY: number;
  towelH: number;
  tableY: number;
  /** The table's front edge: the foot strip in portrait, a thin apron in landscape. */
  footY: number;
}

/** In landscape the table's front edge is only this thin apron. */
const APRON = 6;

const TOWEL_PAD = 5;

/** Pack the pieces' boxes in rows across the towel at `mini` pixels per cell; returns the boxes (relative) and the height. */
function packTowel(b: Batch, mini: number, width: number): { boxes: Box[]; h: number } {
  const sizes = b.pieces.map((p) => Math.max(...extent(p.cells)) * mini + 6);
  const rows: number[][] = [[]];
  let used = 0;
  sizes.forEach((sz, i) => {
    const row = rows[rows.length - 1]!;
    if (row.length > 0 && used + sz > width) {
      rows.push([i]);
      used = sz;
    } else {
      row.push(i);
      used += sz;
    }
  });
  const boxes: Box[] = [];
  let y = 0;
  for (const row of rows) {
    const total = row.reduce((t, i) => t + sizes[i]!, 0);
    const rh = Math.max(...row.map((i) => sizes[i]!));
    // Spread the row out evenly across the towel.
    const gap = (width - total) / (row.length + 1);
    let x = gap;
    for (const i of row) {
      boxes[i] = { x: Math.round(x), y: y + Math.floor((rh - sizes[i]!) / 2), size: sizes[i]! };
      x += sizes[i]! + gap;
    }
    y += rh;
  }
  return { boxes, h: y };
}

export class BakeryScene extends TradeScene<BakeryState> {
  private time = 0;
  private calm = new CalmClock();
  private lay!: Layout;
  private down: { i: number | null; at: Point } | null = null;
  private drag: Drag | null = null;

  // ---- visual-only state ----
  private fx = new Particles();
  /** A spider on the tiles, a mouse on the table, when tapped (art/critters.ts). */
  private critters = new Critters(() => ({ left: this.board.play.x, right: this.board.w }));
  private glides = new Map<number, Glide>();
  private squash = new Map<number, number>();
  private shakes = new Map<number, number>();
  private party: Celebration | null = null;
  private findLabel = new FindLabel();
  /** Where a tart just baked golden, and time since (negative while the tray settles). */
  private goldenAt: { x: number; y: number; t: number } | null = null;
  private enterT = 10;
  private cardT = 10;
  private hintShown: { h: Hint; t: number } | null = null;
  private shine = -1;
  private shake = 0;
  private motes: { x: number; y: number; ph: number }[] = [];

  constructor(game: Game) {
    super(game, "bakery", loadTrade(game, "bakery", parseBakery, newBakery), TOP_RESOURCES);
    // A tray saved full is handed in right away.
    if (isSolved(this.s)) {
      // Filled but not handed in (saved just then): pay it, and a golden tart, without the show.
      const { reward, tart } = this.collect();
      if (tart) this.game.grant(tart, false);
      this.handIn(reward);
    }
  }

  enter(): void {
    super.enter();
    this.enterT = 0;
  }

  // ---- layout ----

  private cardH(): number {
    return this.game.display.h < 360 ? 32 : 36;
  }

  protected frameSpec(): [number, number, number] {
    return [22, this.cardH(), FOOT];
  }

  protected zoomSpan(): { top: number; foot: number; need: number } {
    // The card is lower at the design size than on tall screens.
    return { ...super.zoomSpan(), need: 320 - 22 - 32 - FOOT };
  }

  /** The least room the play area needs on its side (see TradeScene.zoom). */
  protected boardSize(): { w: number; h: number } {
    return MIN_PLAY;
  }

  protected layout(): void {
    const { w, h } = this.board;
    this.lay = this.fit(this.view().batch, w, h);
    this.resetButtons();
    this.addPlayButtons(() => this.doUndo(), () => this.doRestart(), () => this.doHint());
    this.motes = Array.from({ length: 12 }, () => ({ x: rand(0, w), y: rand(60, h - 40), ph: rand(0, 10) }));
  }

  /**
   * Biggest tray cells that leave room on the towel for every piece at a
   * readable size. Pieces wait on the towel smaller than on the tray, in a
   * fixed place each, so nothing shuffles around while you play.
   */
  private fit(b: Batch, w: number, h: number): Layout {
    if (this.frame.landscape) return this.fitSide(b);
    const top = 21 + this.cardH() + 5;
    const bottom = h - 36;
    const towelW = w - 8 - TOWEL_PAD * 2;
    const maxCell = Math.min(22, Math.floor((w - 34) / b.cols));
    let best: { cell: number; mini: number; boxes: Box[]; h: number } | null = null;
    for (let cell = maxCell; cell >= 9 && !best; cell--) {
      const room = bottom - top - (b.rows * cell + RIM * 2) - 14;
      for (let mini = Math.min(cell, 16); mini >= Math.max(7, Math.ceil(cell * 0.6)); mini--) {
        const pack = packTowel(b, mini, towelW);
        if (pack.h + TOWEL_PAD * 2 <= room) {
          best = { cell, mini, ...pack };
          break;
        }
      }
    }
    // Nothing fits comfortably (can't happen with the tiers as they are): smallest sizes.
    best ??= { cell: 9, mini: 7, ...packTowel(b, 7, towelW) };
    const trayW = b.cols * best.cell + RIM * 2;
    const trayH = b.rows * best.cell + RIM * 2;
    const towelH = best.h + TOWEL_PAD * 2;
    // Spread spare height: some above the tray, a little between tray and towel.
    const spare = Math.max(0, bottom - top - trayH - towelH - 14);
    const above = Math.min(72, Math.floor(spare * 0.4));
    const between = Math.min(24, Math.floor(spare * 0.2));
    const trayY = top + above + RIM + 2;
    const towelY = trayY + trayH - RIM + 8 + between;
    return {
      cell: best.cell, mini: best.mini, trayX: Math.round((w - trayW) / 2) + RIM, trayY,
      boxes: best.boxes.map((bx) => ({ ...bx, x: bx.x + 4 + TOWEL_PAD, y: bx.y + towelY + TOWEL_PAD })),
      towelX: 4, towelW: w - 8, towelY, towelH, tableY: trayY - RIM - Math.min(10, 4 + Math.floor(above / 3)), footY: h - FOOT,
    };
  }

  /**
   * Landscape: the tray on the left of the table and the towel beside it on
   * the right, both as big as the height allows, under a strip of wall.
   */
  private fitSide(b: Batch): Layout {
    const F = this.board;
    const footY = F.h - APRON;
    const left = F.play.x + 8;
    const right = F.w - 6;
    // A strip of tiles above the table, a little more where the screen is tall.
    const tableY = F.top + Math.min(40, 12 + Math.floor((F.h - 180) / 3));
    const top = tableY + 8;
    const bottom = footY - 6;
    const maxCell = Math.min(22, Math.floor((bottom - top - RIM * 2) / b.rows), Math.floor((right - left) * 0.55 / b.cols));
    let best: { cell: number; mini: number; boxes: Box[]; h: number; towelW: number } | null = null;
    for (let cell = maxCell; cell >= 9 && !best; cell--) {
      const towelW = right - left - (b.cols * cell + RIM * 2) - 12;
      for (let mini = Math.min(cell, 16); mini >= Math.max(7, Math.ceil(cell * 0.6)); mini--) {
        const pack = packTowel(b, mini, towelW - TOWEL_PAD * 2);
        if (pack.h + TOWEL_PAD * 2 <= bottom - top) {
          best = { cell, mini, towelW, ...pack };
          break;
        }
      }
    }
    best ??= { cell: 9, mini: 7, towelW: right - left - (b.cols * 9 + RIM * 2) - 12, ...packTowel(b, 7, right - left - (b.cols * 9 + RIM * 2) - 12 - TOWEL_PAD * 2) };
    const trayW = b.cols * best.cell + RIM * 2;
    const trayH = b.rows * best.cell + RIM * 2;
    const towelH = best.h + TOWEL_PAD * 2;
    // The tray a little off the side column, the towel filling the rest; both centred on the table.
    const gap = Math.min(24, Math.floor((right - left - trayW - best.towelW) / 2) + 12);
    const trayX = left + RIM;
    const towelX = left + trayW + gap;
    const towelW = right - towelX;
    const trayY = Math.round(top + (bottom - top - trayH) / 2) + RIM;
    const towelY = Math.round(top + (bottom - top - towelH) / 2);
    const packed = packTowel(b, best.mini, towelW - TOWEL_PAD * 2);
    return {
      cell: best.cell, mini: best.mini, trayX, trayY,
      boxes: packed.boxes.map((bx) => ({ ...bx, x: bx.x + towelX + TOWEL_PAD, y: bx.y + towelY + Math.floor((towelH - packed.h) / 2) })),
      towelX, towelW, towelY, towelH, tableY, footY,
    };
  }

  // ---- geometry ----

  /** The batch being shown: the filled one while it is still celebrating, otherwise the live one. */
  private view(): { batch: Batch; spots: Spot[] } {
    const p = this.party;
    if (p && p.t < p.at + THANKS + SLIDE_OUT) return { batch: p.batch, spots: p.spots };
    return { batch: this.s.batch, spots: this.s.spots };
  }

  private cellsOf(i: number, rot: number) {
    return rotated(this.view().batch.pieces[i]!.cells, rot);
  }

  /** Where piece `i` rests at `spot`: top-left and cell size. */
  private home(i: number, spot: Spot): { x: number; y: number; s: number } {
    const L = this.lay;
    if (onTray(spot)) return { x: L.trayX + spot[1] * L.cell, y: L.trayY + spot[2] * L.cell, s: L.cell };
    const [cw, ch] = extent(this.cellsOf(i, spot[0]));
    const bx = L.boxes[i] ?? { x: 0, y: 0, size: 0 };
    const cx = bx.x + bx.size / 2;
    const cy = bx.y + bx.size / 2;
    return { x: Math.round(cx - (cw * L.mini) / 2), y: Math.round(cy - (ch * L.mini) / 2), s: L.mini };
  }

  private trayCellAt(p: Point): [number, number] | null {
    const L = this.lay;
    const b = this.s.batch;
    const x = Math.floor((p.x - L.trayX) / L.cell);
    const y = Math.floor((p.y - L.trayY) / L.cell);
    return x >= 0 && y >= 0 && x < b.cols && y < b.rows ? [x, y] : null;
  }

  private pieceAt(p: Point): number | null {
    const c = this.trayCellAt(p);
    if (c) {
      const o = occupancy(this.s.batch, this.s.spots)[c[1] * this.s.batch.cols + c[0]]!;
      return o >= 0 ? o : null;
    }
    for (let i = 0; i < this.s.spots.length; i++) {
      if (onTray(this.s.spots[i]!)) continue;
      const r = this.lay.boxes[i];
      if (r && p.x >= r.x && p.x < r.x + r.size && p.y >= r.y && p.y < r.y + r.size) return i;
    }
    return null;
  }

  private busy(): boolean {
    return this.party !== null;
  }

  // ---- for the lesson (see lesson.ts) ----

  /** Where piece `i` lies, on the screen: its place on the counter, or its cells on the tray. */
  lessonPiece(i: number): Rect {
    const spot = this.s.spots[i]!;
    if (onTray(spot)) {
      const cells = cellsAt(this.s.batch.pieces[i]!, spot);
      const xs = cells.map((c) => c[0]);
      const ys = cells.map((c) => c[1]);
      const x = Math.min(...xs);
      const y = Math.min(...ys);
      return this.lessonTray(x, y, Math.max(...xs) - x + 1, Math.max(...ys) - y + 1);
    }
    const b = this.lay.boxes[i]!;
    return this.screenRect({ x: b.x, y: b.y, w: b.size, h: b.size });
  }

  /** Tray cells from (`x`, `y`), `w` by `h`, on the screen. */
  lessonTray(x: number, y: number, w: number, h: number): Rect {
    const L = this.lay;
    return this.screenRect({ x: L.trayX + x * L.cell, y: L.trayY + y * L.cell, w: w * L.cell, h: h * L.cell });
  }

  // ---- input ----

  pointerDown(p: Point): void {
    if (this.ui.down(p)) return;
    p = this.toBoard(p);
    if (this.busy()) return;
    const i = this.pieceAt(p);
    this.down = { i: i !== null && !this.glides.has(i) ? i : null, at: p };
  }

  pointerMove(p: Point): void {
    this.ui.move(p);
    p = this.toBoard(p);
    const d = this.drag;
    if (d) {
      d.vx = lerp(d.vx, p.x - d.p.x, 0.5);
      d.p = p;
      return;
    }
    const dn = this.down;
    if (dn && dn.i !== null && Math.hypot(p.x - dn.at.x, p.y - dn.at.y) > DRAG_START) this.startDrag(dn.i, dn.at, p);
  }

  pointerUp(p: Point): void {
    if (this.ui.up(p)) return;
    p = this.toBoard(p);
    const d = this.drag;
    const dn = this.down;
    this.down = null;
    this.drag = null;
    if (this.busy()) return;
    if (d) this.drop(d);
    else if (dn && dn.i !== null && this.pieceAt(p) === dn.i) this.tapPiece(dn.i, p);
    else if (dn && dn.i === null && isTap(dn.at, p)) this.tapBackdrop(p);
  }

  /** The bare wall tiles or table planks. */
  private tapBackdrop(p: Point): void {
    const L = this.lay;
    const b = this.view().batch;
    const F = this.board;
    const top = F.landscape ? F.top - 4 : 21 + this.cardH();
    if (p.x < F.play.x || p.y < top + 4 || p.y > (F.landscape ? L.footY : this.board.h - 22)) return;
    if (p.y < L.tableY - 1) return this.critters.play("spider", p.x, p.y, { top: Math.max(top + 1, p.y - 34) });
    const tw = b.cols * L.cell + RIM * 2;
    const th = b.rows * L.cell + RIM * 2;
    if (p.x >= L.trayX - 8 && p.x < L.trayX + tw + 8 && p.y >= L.trayY - 3 && p.y < L.trayY + th + 4) return;
    if (p.x >= L.towelX - 2 && p.x < L.towelX + L.towelW + 2 && p.y >= L.towelY - 2 && p.y < L.towelY + L.towelH + 3) return;
    this.critters.play("mouse", p.x, p.y);
  }

  pointerCancel(): void {
    this.ui.cancel();
    // A lost drag goes back where it came from.
    const d = this.drag;
    if (d) this.glideHome(d.i, this.dragTopLeft(d), d.s, false);
    this.drag = null;
    this.down = null;
  }

  private startDrag(i: number, at: Point, p: Point): void {
    const h = this.home(i, this.s.spots[i]!);
    this.hintShown = null;
    audio.sfx("pick");
    this.drag = { i, gx: (at.x - h.x) / h.s, gy: (at.y - h.y) / h.s, p, s: h.s, vx: 0 };
  }

  private dragTopLeft(d: Drag): Point {
    return { x: Math.round(d.p.x - d.gx * d.s), y: Math.round(d.p.y - d.gy * d.s - LIFT * clamp01((d.s - this.lay.mini + 1) / 3)) };
  }

  /** Tray spot the dragged piece would snap to, or null if it isn't over a place where it fits. */
  private snapSpot(d: Drag): Spot | null {
    const L = this.lay;
    const b = this.s.batch;
    const rot = this.s.spots[d.i]![0];
    const tl = this.dragTopLeft(d);
    // Measured at the tray's cell size, wherever the shown size has got to.
    const fx = (d.p.x - d.gx * L.cell - L.trayX) / L.cell;
    const fy = (tl.y + d.gy * d.s - d.gy * L.cell - L.trayY) / L.cell;
    const [cw, ch] = extent(this.cellsOf(d.i, rot));
    if (fx < -cw + 0.5 || fy < -ch + 0.5 || fx > b.cols - 0.5 || fy > b.rows - 0.5) return null;
    const bx = Math.round(fx);
    const by = Math.round(fy);
    const tries: [number, number, number][] = [];
    for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) tries.push([bx + dx, by + dy, (bx + dx - fx) ** 2 + (by + dy - fy) ** 2]);
    tries.sort((a, c) => a[2] - c[2]);
    for (const [x, y, dist] of tries) {
      if (dist > 1.1) break;
      if (x < 0 || y < 0) continue;
      const spot: Spot = [rot, x, y];
      if (fits(b, this.s.spots, d.i, spot)) return spot;
    }
    return null;
  }

  private drop(d: Drag): void {
    const spot = this.snapSpot(d);
    const from = this.dragTopLeft(d);
    const before = this.s.spots[d.i]!;
    if (spot) {
      const moved = place(this.s, d.i, spot);
      this.glideHome(d.i, from, d.s, true, 0.09);
      if (moved) this.afterMove();
      return;
    }
    // Over the tray but nowhere it fits: a soft "no" as it goes back.
    if (this.overTray(d)) audio.sfx("invalid");
    if (onTray(before)) {
      place(this.s, d.i, [before[0], -1, -1]);
      this.persist();
    }
    this.glideHome(d.i, from, d.s, false);
  }

  private tapPiece(i: number, p: Point): void {
    this.hintShown = null;
    const spot = this.s.spots[i]!;
    if (!onTray(spot)) {
      turn(this.s, i);
      audio.sfx("tick");
      this.squash.set(i, 0);
      this.persist();
      return;
    }
    const c = this.trayCellAt(p)!;
    if (turnOnTray(this.s, i, c)) {
      audio.sfx("tick", 2);
      this.squash.set(i, 0);
      const h = this.home(i, this.s.spots[i]!);
      this.puff(h.x + h.s, h.y + h.s, ["6", "f"], 3);
      this.afterMove();
    } else {
      // A soft "no": the piece shakes its head and stays.
      this.shakes.set(i, 0);
      audio.sfx("invalid");
    }
  }

  private afterMove(): void {
    if (isSolved(this.s)) this.solved();
    this.persist();
  }

  private glideHome(i: number, from: Point, fromS: number, thump: boolean, dur = 0.16, delay = 0): void {
    this.glides.set(i, { from, fromS, t: 0, dur, delay, thump });
  }

  private solved(): void {
    const spots = this.s.spots.map((s) => [...s] as Spot);
    const batch = this.s.batch;
    const { reward, tart } = this.collect();
    const at = 0.45;
    this.party = { t: 0, at, batch, spots, reward, burst: false };
    const from = payFrom(this.frame, 40);
    this.rewards.pay(reward, from.x, from.y, at + 0.35);
    if (tart && batch.warm !== undefined) {
      // The tart on the warm spot bakes golden: its pay flies up from there.
      const c = this.lay.cell;
      const x = this.lay.trayX + (batch.warm % batch.cols) * c + c / 2;
      const y = this.lay.trayY + Math.floor(batch.warm / batch.cols) * c + c / 2;
      // Out of the play area (zoomed or not) to the top bar.
      const s = this.toScreen({ x, y });
      this.rewards.pay(tart, s.x, s.y, at + 0.6, false);
      this.findLabel.say(t("Baked golden!"), s.x, s.y - c * this.zoom, at + 0.3);
      this.goldenAt = { x, y, t: -(at + 0.3) };
    }
  }

  /**
   * Hand in the filled tray and set out the next: the batch's pay, and the
   * golden tart's (counted, not granted yet) if it lies on the warm spot.
   * Both ways of handing in go through here, so neither forgets the tart.
   */
  private collect(): { reward: Bundle; tart: Bundle | null } {
    const tart = takeTart(this.s);
    if (tart) recordFind(this.game, "tart");
    return { reward: finishBatch(this.s)!, tart };
  }

  private doUndo(): void {
    if (this.busy()) return;
    this.hintShown = null;
    const before = this.s.spots.map((s) => [...s] as Spot);
    const i = undo(this.s);
    if (i === null) return this.refuse(t("Nothing to undo"));
    audio.sfx("undo");
    const was = this.home(i, before[i]!);
    this.glideHome(i, was, was.s, onTray(this.s.spots[i]!), 0.2);
    this.puff(was.x + was.s, was.y + was.s / 2, ["6", "f"], 4);
    this.persist();
  }

  private doRestart(): void {
    if (this.busy()) return;
    this.hintShown = null;
    if (this.s.moves.length === 0) return;
    const before = this.s.spots.map((s) => [...s] as Spot);
    restart(this.s);
    audio.sfx("slide");
    let k = 0;
    before.forEach((sp, i) => {
      const was = this.home(i, sp);
      const now = this.home(i, this.s.spots[i]!);
      if (was.x !== now.x || was.y !== now.y || was.s !== now.s) this.glideHome(i, was, was.s, false, 0.25, k++ * 0.04);
    });
    this.persist();
  }

  private doHint(): void {
    if (this.busy()) return;
    const h = hint(this.s);
    if (!h) return;
    audio.sfx("ping", 2);
    this.hintShown = { h, t: 0 };
    if (h.kind === "lift") {
      this.game.toasts.show(h.pieces.length === 1 ? t("Lift this one off") : t("Lift these off"));
      for (const i of h.pieces) this.shakes.set(i, 0);
    }
  }

  // ---- effects ----

  private puff(x: number, y: number, colors: PaletteKey[], n: number): void {
    for (let k = 0; k < n; k++) this.fx.add({ x: x + rand(-4, 4), y: y + rand(-2, 2), vx: rand(-15, 15), vy: rand(-25, -8), drag: 0.05, life: rand(0.3, 0.5), color: pickOne(colors) });
  }

  /** Flour flies up from under a piece that lands on the tray. */
  private flour(i: number): void {
    const spot = this.view().spots[i];
    if (!spot) return;
    const h = this.home(i, spot);
    const cells = this.cellsOf(i, spot[0]);
    for (const [cx, cy] of cells) {
      if (!chance(0.6)) continue;
      const x = h.x + cx * h.s + h.s / 2;
      const y = h.y + cy * h.s + h.s;
      this.fx.add({ x: x + rand(-4, 4), y, vx: rand(-22, 22), vy: rand(-26, -8), drag: 0.04, life: rand(0.3, 0.55), color: pickOne(["6", "f", "s"]) });
    }
  }

  private celebrate(p: Celebration): void {
    audio.sfx("win");
    const L = this.lay;
    const b = p.batch;
    const card = this.board.card; // the fx are in the play area's terms
    // Steam rises off the whole tray, and a shine sweeps across it.
    for (let k = 0; k < 18; k++) {
      this.fx.add({
        x: L.trayX + rand(0, b.cols * L.cell), y: L.trayY + rand(0, b.rows * L.cell), vx: rand(-4, 4), vy: rand(-22, -10),
        drag: 0.5, life: rand(0.8, 1.4), color: "6", fade: "7", size: 2,
      });
    }
    for (let k = 0; k < 24; k++) {
      this.fx.add({ x: rand(card.x + 16, card.x + card.w - 16), y: card.y + 9 + rand(0, 20), vx: rand(-30, 30), vy: rand(-80, -30), g: 110, life: rand(0.8, 1.3), color: pickOne(["g", "k", "5", "p", "6"]), size: 2 });
    }
    this.shine = 0;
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
    if (this.shine >= 0) this.shine = this.shine > 1 ? -1 : this.shine + dt / 0.6;
    if (this.hintShown) this.hintShown.t += dt;
    for (const m of [this.squash, this.shakes]) for (const [k, v] of m) m.set(k, v + dt);
    for (const [k, v] of this.squash) if (v > 0.35) this.squash.delete(k);
    for (const [k, v] of this.shakes) if (v > 0.35) this.shakes.delete(k);
    for (const [i, gl] of this.glides) {
      if (gl.delay > 0) gl.delay -= dt;
      else gl.t += dt / gl.dur;
      if (gl.t >= 1) {
        this.glides.delete(i);
        if (gl.thump) {
          this.squash.set(i, 0);
          this.flour(i);
          audio.sfx("drop");
        } else this.squash.set(i, 0.12);
      }
    }
    const d = this.drag;
    if (d) {
      const want = this.snapSpot(d) || this.overTray(d) ? this.lay.cell : Math.round(lerp(this.lay.mini, this.lay.cell, 0.75));
      d.s = d.s < want ? Math.min(want, d.s + dt * 60) : Math.max(want, d.s - dt * 60);
      d.vx *= 0.8;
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
        // The next batch is set out.
        this.glides.clear();
        this.enterT = 0;
        this.cardT = 0;
        this.layout();
      }
      if (p.t >= p.at + THANKS + SLIDE_OUT + SLIDE_IN) this.party = null;
    }

    this.findLabel.update(dt);
    const gl = this.goldenAt;
    if (gl) {
      const before = gl.t;
      gl.t += dt;
      // Sparks off the golden tart as it comes out.
      if (before < 0 && gl.t >= 0) {
        this.fx.burst(gl.x, gl.y, 14, 45, { life: 0.6, twinkle: true, drag: 0.06 }, ["6", "g", "f"]);
        audio.sfx("ping", 5);
      }
      if (gl.t > 1) this.goldenAt = null;
    }
    this.rewards.update(dt);
    this.fx.update(dt, this.time);
    this.critters.update(dt);
  }

  /** The dragged piece is roughly over the tray (so it shows at tray size). */
  private overTray(d: Drag): boolean {
    const L = this.lay;
    const b = this.s.batch;
    return d.p.x > L.trayX - 6 && d.p.x < L.trayX + b.cols * L.cell + 6 && d.p.y > L.trayY - 6 && d.p.y < L.trayY + b.rows * L.cell + 12;
  }

  // ---- drawing ----

  draw(g: Gfx): void {
    const sh = shakeOffset(this.shake, 8);
    if (sh) {
      g.ctx.save();
      g.ctx.translate(sh, 0);
    }
    this.zoomed(g, (bg) => {
      this.drawBackdrop(bg);
      this.drawTable(bg);
    });
    drawSide(g, this.frame);
    this.zoomed(g, (bg) => {
      this.critters.draw(bg);
      this.drawBatch(bg);
      this.fx.draw(bg);
    });
    this.rewards.drawIcons(g);
    if (sh) g.ctx.restore();
    this.drawTopBar(g);
    this.drawCard(g);
    this.drawHint(g);
    this.rewards.drawFloaters(g);
    this.findLabel.draw(g, this.frame.play.x + 2, g.w - 2);
    this.ui.draw(g);
    this.zoomed(g, (bg) => this.drawDragged(bg));
  }

  /** Wall and table planks, painted once (see engine/layer.ts). */
  private backLayer = new Layer();

  private drawBackdrop(g: Gfx): void {
    this.backLayer.draw(g, `${this.lay.tableY},${this.lay.footY},${this.cardH()}`, (lg) => {
      this.paintWall(lg);
      this.paintPlanks(lg);
    });
  }

  /** Tiled back wall with a shelf of bread where tall screens leave room. */
  private paintWall(g: Gfx): void {
    g.clear("d");
    const tableY = this.lay.tableY;
    // The tiles start under the top bar: lower down when zoomed, on rows a whole tile apart.
    const y0 = 18 - 8 * Math.max(0, Math.ceil((18 - this.board.top) / 8));
    // Glazed tiles, every other row offset: each one lit along its top and left, in shade at its foot.
    for (let y = y0, row = 0; y < tableY; y += 8, row++) {
      const off = row % 2 ? 6 : 0;
      for (let x = off - 12, k = 0; x < g.w; x += 12, k++) {
        const hsh = hash2(k + row * 31, 9);
        g.rect(x, y, 11, 7, hsh % 5 === 0 ? "f" : "e");
        g.rect(x, y, 11, 1, "6");
        g.rect(x, y, 1, 6, "f");
        g.rect(x + 1, y + 6, 10, 1, "d");
        // A glint on the glaze now and then.
        if (hsh % 4 === 1) g.pixel(x + 2 + (hsh >>> 5) % 6, y + 2, "6");
        // Now and then a painted tile: a little blue flower.
        if (hsh % 23 === 7) {
          g.rect(x + 2, y + 1, 7, 5, "6");
          g.rect(x + 5, y + 2, 1, 3, "4");
          g.rect(x + 4, y + 3, 3, 1, "4");
          g.pixel(x + 5, y + 3, "g");
          g.pixel(x + 3, y + 5, "o");
        }
      }
    }
    // The light, tile by tile: warmth from the oven off to the right, cooler
    // and dimmer up under the card.
    lightMap(g, 0, y0, g.w, tableY - y0, TILE_LIGHT, (x, y) => {
      const t = blockAt(x, y, y0, 12, 8, 6);
      return 1.2 + 1.2 * ((t.y - y0) / Math.max(30, tableY - y0)) + 2.4 * falloff(t.x, t.y, g.w + 10, tableY - 6, 110, 0.7) + ((t.hash % 100) / 100 - 0.5) * 0.4;
    }, 0);
    // A rail of utensils under the card, if there is room.
    const F = this.board;
    const railY = F.landscape ? F.top + 3 : 21 + this.cardH() + 6;
    const px = F.play.x;
    if (tableY - railY > 26) {
      g.rectA(px + 8, railY + 2, g.w - px - 14, 1, "0", 0.25);
      g.rect(px + 6, railY, g.w - px - 12, 2, "0");
      g.rect(px + 7, railY, g.w - px - 14, 1, "u");
      const items: [string, number][] = [["bk_whisk", px + 18], ["bk_mitt", px + 44], ["bk_whisk", g.w - 52], ["bk_mitt", g.w - 26]];
      for (const [name, x] of items) {
        const sp = getSprite(name);
        g.rect(x + Math.floor(sp.w / 2), railY + 2, 1, 2, "a");
        // Each hangs with its shadow on the tiles, down and to the right.
        g.sprite(name, x + 2, railY + 6, { variant: "shadow", alpha: 0.2 });
        g.sprite(name, x, railY + 4);
      }
      if (tableY - railY > 34) {
        // A loaf or two cooling on a little shelf in the middle.
        const sx = Math.round(F.cx - 22);
        const sy = railY + 18;
        g.rectA(sx + 2, sy + 3, 44, 3, "0", 0.25);
        g.sprite(pastrySprite([[0, 0], [1, 0]], 2, 8), sx + 4, sy - 8);
        g.sprite(pastrySprite([[0, 0], [1, 0]], 0, 8), sx + 24, sy - 8);
        g.rect(sx, sy, 44, 3, "0");
        g.rect(sx + 1, sy, 42, 1, "d");
        g.rect(sx + 1, sy + 1, 42, 1, "c");
      }
    }
  }

  /** The table's planks and its front edge along the foot (part of the cached backdrop). */
  private paintPlanks(g: Gfx): void {
    const y0 = this.lay.tableY;
    const foot = this.lay.footY;
    // The wall's shadow line where it meets the table, then the lit back edge.
    g.rect(0, y0 - 1, g.w, 1, "0");
    g.rect(0, y0, g.w, foot - y0, "d");
    g.rectA(0, y0, g.w, 3, "0", 0.15);
    for (let row = 0, y = y0; y < foot; row++, y += 14) {
      const bottom = Math.min(foot, y + 14);
      // Each plank its own shade, with butt joints staggered row to row.
      const hsh = hash2(row, 41);
      if (hsh % 3 === 0) g.rectA(0, y + 1, g.w, bottom - y - 1, "c", 0.25);
      else if (hsh % 3 === 1) g.rectA(0, y + 1, g.w, bottom - y - 1, "e", 0.25);
      g.rect(0, y, g.w, 1, "c");
      g.rect(0, y + 1, g.w, 1, "e");
      for (let x = (row % 3) * 37 + 20; x < g.w; x += 111) {
        g.rect(x, y + 1, 1, bottom - y - 1, "c");
        g.rect(x + 1, y + 1, 1, bottom - y - 1, "e");
      }
      // Grain running along the plank, and the odd knot.
      for (let s = 0; s < 3; s++) {
        const gy = y + 3 + ((hsh >>> (3 + s * 2)) % 9);
        if (gy >= bottom - 1) continue;
        for (let x = (hsh >>> (5 + s)) % 30; x < g.w; x += 30 + s * 7) {
          const len = 8 + ((x + s) % 11);
          g.rect(x, gy, len, 1, "c");
          g.rect(x + len, gy + (s % 2 ? 1 : -1), 4, 1, "c");
        }
      }
      if (hsh % 2 === 0 && bottom - y > 8) {
        const kx = 10 + (hsh >>> 9) % Math.max(1, g.w - 20);
        g.ellipse(kx, y + 7, 3, 1, "c");
        g.pixel(kx, y + 7, "b");
      }
    }
    // Light on the table: the morning window pooled on the left, the oven's
    // glow on the right, the far ends in shade. Plank by plank.
    lightMap(g, 0, y0 + 1, g.w, foot - y0 - 1, TABLE_LIGHT, (x, py) => {
      const y = y0 + Math.floor((py - y0) / 14) * 14 + 7;
      return 1.3 + 1.4 * falloff(x, y, g.w * 0.3, y0 + 30, Math.max(100, (foot - y0) * 0.6), 0.6) + 1.4 * falloff(x, y, g.w + 10, y0, 80, 0.7) - 0.9 * Math.max(0, 1 - Math.min(x, g.w - x) / 20);
    }, 0.15);
    // Flour spilled where the dough was worked.
    for (let k = 0; k < 40; k++) {
      const hsh = hash2(k, 88);
      const cx = k < 20 ? this.board.play.x + 28 : g.w - 30;
      const x = cx + ((hsh % 40) - 20);
      const y = y0 + 6 + ((hsh >>> 8) % Math.max(1, foot - y0 - 12));
      g.pixel(x, y, (hsh >>> 4) % 3 ? "f" : "6");
    }
    // The table's thick front edge: lit along the top, the dark apron below.
    g.rectA(0, foot - 3, g.w, 3, "0", 0.2);
    g.rect(0, foot, g.w, g.h - foot, "b");
    g.rect(0, foot, g.w, 1, "e");
    g.rect(0, foot + 1, g.w, 2, "c");
    g.rect(0, foot + 3, g.w, 1, "a");
    g.rect(0, foot + 4, g.w, 1, "0");
    for (let y = foot + 11; y < g.h; y += 7) g.rect(0, y, g.w, 1, "a");
    for (let row = 0, y = foot + 5; y < g.h; row++, y += 7) {
      for (let x = (row * 17) % 41 + 6; x < g.w; x += 41) g.rect(x, y, 1, 6, "a");
      for (let x = (row * 13) % 23 + 3; x < g.w; x += 23) g.rect(x, y + 3, 4, 1, "c");
    }
  }

  private towelStamps = new Stamps(8);

  private drawTable(g: Gfx): void {
    const L = this.lay;
    const y0 = L.tableY;
    // Flour dusted about the planks.
    for (const m of this.motes) {
      const x = Math.round(m.x);
      const y = Math.round(y0 + 4 + ((m.y + m.ph * 13) % Math.max(8, L.footY - y0 - 6)));
      g.pixel(x, y, "f");
      if (m.ph > 5) g.pixel(x + 1, y + 1, "e");
    }
    // The tea towel the pastries wait on.
    const tx = L.towelX;
    const tw = L.towelW;
    const ty = L.towelY;
    const th = L.towelH;
    g.rectA(tx + 2, ty + 2, tw, th, "0", 0.2);
    // The towel is opaque: painted once per size.
    this.towelStamps.draw(g, `${tw}x${th}`, tx - 1, ty, tw + 2, th, (g, l, ty) => {
      const tx = l + 1;
      g.rect(tx, ty, tw, th, "0");
      face(g, tx + 1, ty + 1, tw - 2, th - 2, "s", "6", "r", 0.4);
      // Creased where it was folded: a soft valley, its far side catching the light.
      const crease = (x: number, y: number, w: number, h: number) => {
        g.fill(x, y, w, h, tone("s", "r", 0.45));
        g.fill(x + (h > w ? 1 : 0), y + (h > w ? 0 : 1), w, h, tone("s", "6", 0.6));
      };
      for (const k of [1, 2]) crease(tx + Math.round((tw * k) / 3), ty + 2, 1, th - 4);
      if (th >= 40) crease(tx + 1, ty + (th >> 1), tw - 2, 1);
      g.rect(tx + 1, ty + 1, tw - 2, 1, "6");
      for (const sy of [ty + 3, ty + th - 6]) {
        g.rect(tx + 1, sy, tw - 2, 1, "4");
        g.rect(tx + 1, sy + 2, tw - 2, 1, "4");
      }
      g.rect(tx + 1, ty + th - 2, tw - 2, 1, "r");
      // A fringe at both ends.
      for (let fy = ty + 1; fy < ty + th - 1; fy += 2) {
        g.pixel(tx - 1, fy, "s");
        g.pixel(tx + tw, fy, "s");
      }
    });
    // Kitchen things on the table where tall screens leave room below the towel.
    const free = L.footY - (ty + th);
    if (free >= 22 && !this.frame.landscape) {
      const py = ty + th + Math.floor(free / 2) + 6;
      g.ellipse(22, py, 10, 2, "0", 0.2);
      g.sprite("bk_sack", 17, py - 12);
      g.ellipse(g.w / 2 + 6, py, 9, 1.5, "0", 0.2);
      g.sprite("bk_pin", g.w / 2, py - 5);
      g.ellipse(g.w - 24, py, 5, 1.5, "0", 0.2);
      g.sprite("bk_jar", g.w - 28, py - 8);
    }
  }

  private drawBatch(g: Gfx): void {
    const { batch: b, spots } = this.view();
    const p = this.party;
    // Slide the finished tray out (to the right) and the next one in (from the left).
    let off = 0;
    // Far enough to leave the screen: 200 px upright, the screen's width on its side.
    const away = this.board.landscape ? this.board.w : 200;
    const leaving = !!p && p.t >= p.at + THANKS && p.t < p.at + THANKS + SLIDE_OUT;
    if (leaving) off = Math.round(easeInQuad(clamp01((p.t - p.at - THANKS) / SLIDE_OUT)) * away);
    else if (this.enterT < SLIDE_IN) off = -Math.round((1 - easeOutQuad(clamp01(this.enterT / SLIDE_IN))) * away);
    this.drawTray(g, b, off);
    const d = this.drag;
    // The hint, then the spot the dragged piece would drop into.
    const hs = this.hintShown;
    if (hs && hs.h.kind === "place" && !p) {
      const h = this.home(hs.h.piece, hs.h.spot);
      const name = pastrySprite(this.cellsOf(hs.h.piece, hs.h.spot[0]), b.pieces[hs.h.piece]!.kind, h.s);
      // The pastry's ghost where it belongs, glowing softly.
      g.sprite(name, h.x, h.y, { alpha: 0.45 });
      g.sprite(name, h.x, h.y, { variant: "white", alpha: 0.2 + Math.sin(this.time * 3) * 0.12 });
    }
    if (d) {
      const spot = this.snapSpot(d);
      if (spot) {
        const h = this.home(d.i, spot);
        const name = pastrySprite(this.cellsOf(d.i, spot[0]), b.pieces[d.i]!.kind, h.s);
        g.sprite(name, h.x, h.y, { variant: "shadow", alpha: 0.3 });
      }
    }
    spots.forEach((sp, i) => {
      if (d && d.i === i) return;
      if (this.glides.has(i)) return;
      const h = this.home(i, sp);
      let x = h.x + (onTray(sp) ? off : 0);
      let y = h.y;
      let pop = 1;
      if (!onTray(sp)) {
        // Pieces of a new batch pop onto the towel one by one.
        const k = (this.enterT - 0.25 - i * 0.05) / 0.25;
        if (k < 0) return;
        if (k < 1) pop = easeOutBack(k);
        if (leaving) return;
      }
      // The hinted pastry bobs on the towel under a little arrow.
      if (hs && hs.h.kind === "place" && hs.h.piece === i && !onTray(sp) && !p) {
        const bob = Math.round(Math.sin(this.time * 3));
        y += bob - 1;
        const r = this.lay.boxes[i]!;
        drawHintArrow(g, r.x + Math.floor(r.size / 2), Math.max(this.lay.towelY + 1, h.y - 7) - bob, "g");
      }
      const shake = this.shakes.get(i);
      if (shake !== undefined) x += Math.round(Math.sin(shake * 40) * 1.5 * (1 - shake / 0.35));
      this.drawPiece(g, i, sp[0], x, y, h.s, onTray(sp) ? 1 : 2, pop);
    });
    for (const [i, gl] of this.glides) {
      const to = this.home(i, spots[i]!);
      const k = gl.delay > 0 ? 0 : easeOutQuad(clamp01(gl.t));
      const s = Math.round(lerp(gl.fromS, to.s, k));
      const x = lerp(gl.from.x, to.x, k);
      const y = lerp(gl.from.y, to.y, k) - Math.sin(k * Math.PI) * (gl.thump ? 0 : 6);
      this.drawPiece(g, i, spots[i]![0], x, y, s, 3, 1);
    }
    // Pieces to lift off glow.
    if (hs && hs.h.kind === "lift" && !p && Math.floor(this.time * 2) % 2 === 0) {
      for (const i of hs.h.pieces) {
        const sp = spots[i]!;
        if (!onTray(sp)) continue;
        const h = this.home(i, sp);
        g.sprite(pastrySprite(this.cellsOf(i, sp[0]), b.pieces[i]!.kind, h.s), h.x, h.y, { variant: "white", alpha: 0.45 });
      }
    }
    this.drawHeat(g, b, off);
    this.drawShine(g, b, off);
  }

  /** Heat rising off the warm spot, over whatever sits on it: wavy lines that drift up. */
  private drawHeat(g: Gfx, b: Batch, off: number): void {
    if (b.warm === undefined) return;
    const c = this.lay.cell;
    const px = this.lay.trayX + off + (b.warm % b.cols) * c;
    const py = this.lay.trayY + Math.floor(b.warm / b.cols) * c;
    // A warm wash over whatever sits there, so the spot still shows under a pastry.
    g.rectA(px, py, c, c, "h", 0.18 + Math.sin(this.time * 2.5) * 0.06);
    for (let k = 0; k < 3; k++) {
      const rise = (this.time * 7 + k * (c / 3)) % (c + 4);
      const y = Math.round(py + c - 2 - rise);
      const x = px + 3 + Math.round(k * ((c - 8) / 2));
      const a = 0.85 * Math.sin((rise / (c + 4)) * Math.PI);
      // A wavy wisp, three pixels tall, swaying as it rises.
      const sway = Math.floor(rise / 3) % 2;
      g.rectA(x + sway, y, 1, 2, "6", a);
      g.rectA(x + 1 - sway, y - 2, 1, 2, "6", a);
      g.rectA(x + sway, y - 4, 1, 1, "6", a * 0.6);
    }
    // The golden glow of a tart just baked there.
    const gl = this.goldenAt;
    if (gl && gl.t >= 0) g.rectA(px, py, c, c, "6", 0.5 * (1 - clamp01(gl.t / 0.6)));
  }

  private drawPiece(g: Gfx, i: number, rot: number, x: number, y: number, s: number, lift: number, pop: number): void {
    const b = this.view().batch;
    const name = pastrySprite(this.cellsOf(i, rot), b.pieces[i]!.kind, s);
    const sp = getSprite(name);
    const sq = this.squash.get(i);
    let [sx, sy] = sq !== undefined ? wobble(sq / 0.35, 0.22) : [1, 1];
    sx *= pop;
    sy *= pop;
    if (sx === 1 && sy === 1) {
      g.sprite(name, x + 1, y + lift, { variant: "shadow", alpha: 0.22 });
      g.sprite(name, x, y);
    } else {
      g.sprite(name, x + 1 + sp.w / 2, y + lift + sp.h / 2, { center: true, sx, sy, variant: "shadow", alpha: 0.22 });
      g.sprite(name, x + sp.w / 2, y + sp.h / 2, { center: true, sx, sy });
    }
  }

  private drawDragged(g: Gfx): void {
    const d = this.drag;
    if (!d) return;
    const b = this.s.batch;
    const rot = this.s.spots[d.i]![0];
    const s = Math.round(d.s);
    const tl = this.dragTopLeft(d);
    const name = pastrySprite(this.cellsOf(d.i, rot), b.pieces[d.i]!.kind, s);
    g.sprite(name, tl.x + 3, tl.y + 5, { variant: "shadow", alpha: 0.25 });
    const lean = Math.max(-0.08, Math.min(0.08, d.vx * 0.02));
    const sp = getSprite(name);
    g.sprite(name, tl.x + sp.w / 2, tl.y + sp.h / 2, { center: true, sx: 1 + Math.abs(lean), sy: 1 - Math.abs(lean) });
  }

  /** The tin tray: a rim with handles, dimpled cells, and burnt spots that can't be used. */
  private drawTray(g: Gfx, b: Batch, off: number): void {
    const L = this.lay;
    const c = L.cell;
    const x = L.trayX - RIM + off;
    const y = L.trayY - RIM;
    const w = b.cols * c + RIM * 2;
    const h = b.rows * c + RIM * 2;
    // Shadow, handles, rim.
    g.rectA(x + 3, y + 4, w, h + 1, "0", 0.3);
    for (const hx of [x - 5, x + w - 1]) {
      const hy = y + Math.floor(h / 2) - 6;
      g.rect(hx, hy, 6, 12, "0");
      g.rect(hx + 1, hy + 1, 4, 10, "u");
      g.rect(hx + 2, hy + 3, 2, 6, "0");
      g.rect(hx + 1, hy + 1, 4, 1, "v");
    }
    // The tin's front side, seen from a little above, under the rim.
    g.rect(x, y + h - 1, w, 3, "0");
    g.rect(x + 1, y + h, w - 2, 1, "t");
    g.rect(x, y, w, h, "0");
    g.rect(x + 1, y + 1, w - 2, h - 2, "u");
    g.rect(x + 1, y + 1, w - 2, 1, "v");
    g.rect(x + 1, y + 1, 1, h - 2, "v");
    g.rect(x + 1, y + h - 2, w - 2, 1, "t");
    g.rect(x + w - 2, y + 1, 1, h - 2, "t");
    // The baking surface, slightly sunk.
    const ix = L.trayX + off;
    const iy = L.trayY;
    g.rect(ix - 1, iy - 1, b.cols * c + 2, b.rows * c + 2, "9");
    g.rect(ix, iy, b.cols * c, b.rows * c, "t");
    if (b.warm !== undefined) {
      // The warm spot by the oven: the tin glows there, with ripples of heat.
      const px = ix + (b.warm % b.cols) * c;
      const py = iy + Math.floor(b.warm / b.cols) * c;
      // Embers under the tin: hot in the middle, fading to its edge.
      const pulse = 0.85 + Math.sin(this.time * 2.5) * 0.15;
      g.rect(px + 1, py + 1, c - 2, c - 2, "i");
      g.rectA(px + 2, py + 2, c - 4, c - 4, "h", pulse);
      g.rectA(px + 4, py + 4, c - 8, c - 8, "g", pulse);
      g.rectA(px + Math.floor(c / 2) - 1, py + Math.floor(c / 2) - 1, 2, 2, "f", pulse);
    }
    const blocked = new Set(b.blocked);
    for (let cy = 0; cy < b.rows; cy++) {
      for (let cx = 0; cx < b.cols; cx++) {
        const px = ix + cx * c;
        const py = iy + cy * c;
        if (blocked.has(cy * b.cols + cx)) {
          this.drawBurnt(g, px, py, c, cx * 7 + cy * 3);
          continue;
        }
        // Each cell a shallow dimple: shaded top-left inside, lit bottom-right.
        g.rect(px + 1, py + 1, c - 2, 1, "9");
        g.rect(px + 1, py + 1, 1, c - 2, "9");
        g.rect(px + 2, py + c - 2, c - 3, 1, "u");
        g.rect(px + c - 2, py + 2, 1, c - 3, "u");
      }
    }
  }

  /** A blackened spot where something burnt on long ago; nothing sits there. */
  private drawBurnt(g: Gfx, x: number, y: number, c: number, seed: number): void {
    g.rect(x + 1, y + 1, c - 2, c - 2, "9");
    g.rect(x + 2, y + 2, c - 4, c - 4, "a");
    g.rect(x + 3, y + 3, c - 6, c - 6, "0");
    g.pixel(x + 1, y + 1, "u");
    g.pixel(x + c - 2, y + c - 2, "u");
    // Crumbs of char.
    g.pixel(x + 3 + (seed % 3), y + c - 4, "b");
    g.pixel(x + c - 4, y + 3 + (seed % 2), "1");
    g.pixel(x + 4, y + 4, "2");
  }

  /** After a tray is filled, a gleam sweeps across it. */
  private drawShine(g: Gfx, b: Batch, off: number): void {
    if (this.shine < 0) return;
    const L = this.lay;
    const w = b.cols * L.cell;
    const h = b.rows * L.cell;
    const k = this.shine;
    const x0 = L.trayX + off - h + Math.round(k * (w + h * 2));
    for (let j = 0; j < h; j++) {
      const sx = x0 + (h - j);
      for (let dx = 0; dx < 3; dx++) {
        const px = sx + dx;
        if (px >= L.trayX + off && px < L.trayX + off + w) g.rectA(px, L.trayY + j, 1, 1, "6", dx === 1 ? 0.5 : 0.25);
      }
    }
  }

  private drawTopBar(g: Gfx): void {
    this.rewards.drawTopBar(g, msg("Bakery"), "g");
  }

  private drawCard(g: Gfx): void {
    const p = this.party;
    const { x, w, h } = this.frame.card;
    let y = this.frame.card.y;
    let batch = this.s.batch;
    let thanks = false;
    if (p && p.t < p.at + THANKS + SLIDE_OUT) {
      batch = p.batch;
      if (p.t >= p.at) {
        thanks = true;
        const k = p.t - p.at;
        y -= cardHop(k) + cardAway(k - THANKS, SLIDE_OUT);
      }
    } else {
      y -= cardDrop(this.cardT);
    }
    cardPanel(g, x, y, w, h, thanks);
    if (thanks) {
      cardThanks(g, x, y + 6, batch.patron, t("Smells wonderful!"), w, h);
      cardHeart(g, x + w - 14, y + 13, this.time);
      return;
    }
    // The patron's order on the left, the payment on the right.
    g.sprite("bk_sign", x + 3, signY(y, h, Math.floor((h - 16) / 2)));
    cardAsk(g, x, y, w, batch.patron, t("a tray for {order}", { order: t(batch.order) }), h, 38);
    cardPay(g, x + w, y, h, batch.reward, (n, k) => (n === 1 ? Math.floor(h / 2) - 3 : Math.floor(h / 2) - 9 + k * 12), undefined, w);
  }

  private drawHint(g: Gfx): void {
    const y = g.h - FOOT + 9;
    const left = this.s.spots.filter((s) => !onTray(s)).length;
    let text: string;
    const p = this.party;
    if (p && p.t >= p.at && p.t < p.at + THANKS + SLIDE_OUT) text = t("Fresh from the oven!");
    else if (p) text = "";
    else if (this.drag) text = t("Drop it on the tray");
    else if (this.hintShown?.h.kind === "place") {
      const hp = this.hintShown.h;
      text = this.s.spots[hp.piece]![0] === hp.spot[0] ? t("It goes where it glows") : t("Tap to turn it, then place it");
    }
    else if (this.s.moves.length === 0 && this.s.baked < 2) text = t("Drag pastries onto the tray");
    else if (this.s.baked < 2 && left > 0 && this.s.moves.length < 6) text = t("Tap a pastry to turn it");
    else if (this.s.batch.tart !== undefined && this.s.moves.length < 3) text = t("Bake the cherry tart on the warm spot");
    else text = t("Batch {n}   Left {left}", { n: this.s.baked + 1, left });
    drawInfo(g, this.frame, text, y);
  }
}

/** Light on the tiles: dim under the card, warm from the oven. */
const TILE_LIGHT: readonly Wash[] = [["0", 0.2], ["0", 0.1], ["0", 0], ["g", 0.1], ["h", 0.12]];
/** Light on the table: shaded ends, warm patches where the window and the oven reach. */
const TABLE_LIGHT: readonly Wash[] = [["0", 0.2], ["0", 0.08], ["0", 0], ["g", 0.08], ["h", 0.08]];
