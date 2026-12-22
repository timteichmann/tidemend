// SPDX-FileCopyrightText: 2026 Tim Teichmann
// SPDX-License-Identifier: AGPL-3.0-only
/**
 * Kitchen Garden screen: the neighbour's order on top, the plot of raised
 * beds in the middle, a tray of seed packets under it, and undo / the
 * plant-or-mark switch / numbers / hint at the bottom.
 *
 * Tap a patch to pick it, then a seed packet to plant that herb there (or
 * set a seed marker, in marking mode). The rules live in logic.ts and change
 * instantly; everything here only animates the result. When a plot is
 * finished the order has already been paid and replaced, so the finished
 * plot is kept as a snapshot for the celebration until the player moves on.
 * Resource counters lag behind until the reward icons arrive.
 */
import { dapple } from "../boards";
import { lower, msg, t } from "../../engine/i18n";
import type { Game } from "../../core/game";
import { type Bundle, type ResourceId } from "../../core/resources";
import { Critters, isTap } from "../../art/critters";
import { audio } from "../../engine/audio";
import type { Point } from "../../engine/display";
import { CAP_H, textWidth } from "../../engine/font";
import { CalmClock, Particles, clamp01, easeInQuad, easeOutBack, easeOutQuad, pickOne, rand, wobble, shakeOffset } from "../../engine/fx";
import type { Gfx } from "../../engine/gfx";
import { Layer } from "../../engine/layer";
import { boardShadow, falloff, footShadow, lightMap, type Wash } from "../backdrop";
import { leafBall } from "../props";
import { registerOutbuilding, type BuildingArt } from "../../town/buildingArt";
import { depthOf } from "../../town/depth";
import { hash2 } from "../../engine/rng";
import { turf } from "../../engine/shade";
import { DARK, tone, type PaletteKey } from "../../engine/palette";
import { Button, ButtonGroup, undoIcon } from "../../engine/ui";
import {
  bitOf, conflicts, countPlanted, finishPuzzle, beeUnit, honeyed, takeHoney, hint, isGiven, isSolved, newGarden, parseGarden, plant, shapeOf, toggleNote,
  undo, unitDone, type GardenState, type Hint, type Puzzle, type Shape, type Size,
} from "./logic";
import { HERBS, flowerNumber, type Herb } from "./sprites";
import { loadTrade } from "../stage";
import { CALM, FindLabel } from "../rewards";
import { recordFind } from "../finds";
import { TradeScene } from "../tradeScene";
import { cardAsk, cardAway, cardDrop, cardHeart, cardHop, cardPanel, cardPay, cardThanks, isTallCard, signY } from "../card";
import { drawInfo, drawSide, footButtons, payFrom, sideButtons } from "../frame";

const TOP_RESOURCES: ResourceId[] = ["herbs"];
/** Card at the top: position and height. */
const CARD_Y = 22;
const CARD_H = 32;
/** Bottom area, from the screen's bottom edge: buttons, the info line, the seed tray. */
const BUTTONS_UP = 19;
const INFO_UP = 30;
const TRAY_H = 22;
const TRAY_UP = INFO_UP + 4 + TRAY_H;
/** On its side: the seed rack's packet width and its frame. */
const SIDE_PACKET_W = 24;
const RACK = 3;
/** Plot edge: plank and path around the beds; plank, path and plank between beds; a furrow between patches. */
const BORDER = 3;
const GAP = 3;
const FURROW = 1;
const MIN_CELL = 13;
const MAX_CELL = 40;
/** Size of the numbers in the patches: as large as a patch comfortably holds. */
function numberScale(cell: number): number {
  return Math.max(2, Math.floor(cell / 9));
}
/** Free height above the plot from which the garden fence and shed are shown. */
const SHED_ROOM = 70;

const SLIDE_OUT = 0.35;
const SLIDE_IN = 0.5;
/** Seconds per diagonal of the harvest wave. */
const WAVE = 0.05;
/** In the wave, with numbers shown: seconds for a number to sink away before its plant springs up. */
const MORPH = 0.1;

/** Soil: bare patches, patches that were growing from the start, the furrows and the plank edges. */
const SOIL = { bare: "c", set: "b", furrow: "a", plank: "d", plankDark: "c", path: "e" } as const;

/** Plot geometry for one size at the current screen size. */
export interface Geo {
  n: number;
  shape: Shape;
  cell: number;
  /** Top-left of the plot's outer edge, and its size. */
  px: number;
  py: number;
  pw: number;
  ph: number;
  /** Left edge of each column, top edge of each row. */
  xs: number[];
  ys: number[];
  /** Plant sprite scale. */
  scale: number;
  /** Seed tray: left edge, top and packet width; packets to a column (1: one row across). */
  tx: number;
  ty: number;
  tw: number;
  down: number;
}

/** The seed packet for herb `v` (1..n): along a row, or down the rack's columns. */
function packetRect(g: Geo, v: number): { x: number; y: number; w: number; h: number } {
  const col = Math.floor((v - 1) / g.down);
  const row = (v - 1) % g.down;
  return { x: g.tx + col * g.tw, y: g.ty + row * TRAY_H, w: g.tw - 1, h: g.down > 1 ? TRAY_H - 1 : TRAY_H };
}

/** The plot's planks, paths and furrows across and down: its size beyond the patches. */
function plotExtra(n: Size): { extraW: number; extraH: number } {
  const shape = shapeOf(n);
  const across = n / shape.boxW;
  const down = n / shape.boxH;
  return {
    extraW: 2 * BORDER + (n - across) * FURROW + (across - 1) * GAP,
    extraH: 2 * BORDER + (n - down) * FURROW + (down - 1) * GAP,
  };
}

/** A finished plot on display. `t` counts from the moment of finishing. */
interface Celebration {
  t: number;
  puzzle: Puzzle;
  cells: number[];
  reward: Bundle;
  /** When the harvest wave has reached the last patch. */
  done: number;
  burst: boolean;
  /** Set when the player moves on: time the slide-out started. */
  leaving: number | null;
  /** The skep's bed was finished first. */
  won: boolean;
}

interface Butterfly {
  ph: number;
  k: PaletteKey;
  /** Home spot it flutters around, as a share of the screen. */
  hx: number;
  hy: number;
}

export class GardenScene extends TradeScene<GardenState> {
  private time = 0;
  private calm = new CalmClock();
  /** Planting herbs, or setting seed markers. */
  private marking = false;
  private selected: number | null = null;
  private geoCache: { key: string; geo: Geo } | null = null;
  /** The seed packets, in the plot's (zoomed) coordinates; the other buttons are the screen's. */
  private packetUi = new ButtonGroup();

  // ---- visual-only state ----
  private fx = new Particles();
  /** A hare in the grass, a butterfly from the flowers, when tapped (art/critters.ts). */
  private critters = new Critters(() => ({ left: this.board.play.x, right: this.board.w }));
  private downAt: Point | null = null;
  /** Per-cell pop timers (seconds since the patch changed). */
  private pops = new Map<number, number>();
  /** Rows, columns and beds that were just completed (unit index), with time since. */
  private glints = new Map<number, number>();
  private party: Celebration | null = null;
  private findLabel = new FindLabel();
  private enterT = 10;
  private cardT = 10;
  private shownHint: Hint | null = null;
  private hintT = 0;
  private shake = 0;
  private butterflies: Butterfly[] = [];

  constructor(game: Game) {
    super(game, "garden", loadTrade(game, "garden", parseGarden, newGarden), TOP_RESOURCES, { ...CALM, label: (x, y, k) => ({ x: x - 8, y: y + 22 + k * 9 }) });
    // A plot saved in its finished state is handed in right away.
    if (isSolved(this.s)) {
      // Finished but not handed in (saved just then): pay it, and the honey, without the show.
      const { reward, honey } = this.collect();
      if (honey) this.game.grant(honey, false);
      this.handIn(reward);
    }
  }

  enter(): void {
    super.enter();
    this.enterT = 0;
    this.cardT = 0;
  }

  protected layout(): void {
    this.geoCache = null;
    this.resetButtons();
    this.packetUi.clear();
    const F = this.frame;
    if (this.party) {
      if (this.party.t >= this.party.done + 0.5 && this.party.leaving === null) {
        const r = F.landscape ? sideButtons(F, 1)[0]! : { x: Math.round(F.w / 2 - 40), y: F.h - BUTTONS_UP, w: 80, h: 14 };
        this.ui.add(new Button(r.x, r.y, r.w, r.h, t("Next plot"), () => this.next(), { style: "primary" }));
      }
    } else {
      // Upright: a row along the foot. On its side: two to a row in the side column.
      const [ub, mb, cb, hb] = footButtons(F, 4, this.buttonLabels());
      this.ui.add(new Button(ub!.x, ub!.y, ub!.w, ub!.h, t("Undo"), () => this.doUndo(), { icon: undoIcon }));
      const tb = this.ui.add(new Button(mb!.x, mb!.y, mb!.w, mb!.h, "", () => this.toggleMarking()));
      tb.icon = (g) => this.drawToggle(g, tb);
      const nb = this.ui.add(new Button(cb!.x, cb!.y, cb!.w, cb!.h, "", () => this.toggleNumbers()));
      nb.icon = (g, _x, ty) => {
        // Lit while numbers are shown.
        if (this.s.numbers) {
          g.rect(nb.x + 2, ty - 1, nb.w - 4, nb.h - 4, "g");
          g.rect(nb.x + 2, ty - 1, nb.w - 4, 1, "h");
        }
        g.text("123", nb.x + nb.w / 2, ty + 1, "a", { align: "center" });
      };
      this.ui.add(new Button(hb!.x, hb!.y, hb!.w, hb!.h, t("Hint"), () => this.doHint(), { style: "primary" }));
      const geo = this.geo();
      for (let v = 1; v <= geo.n; v++) {
        const r = packetRect(geo, v);
        const b = this.packetUi.add(new Button(r.x, r.y, r.w, r.h, "", () => this.onSeed(v), { style: "plain" }));
        b.icon = (g) => this.drawPacket(g, b, v);
      }
    }
    const bk: PaletteKey[] = ["6", "q", "k", "g"];
    this.butterflies = Array.from({ length: 3 }, (_, k) => ({ ph: rand(0, 10), k: bk[k % bk.length]!, hx: rand(0.15, 0.85), hy: rand(0, 1) }));
  }

  /** Upright the seed packets stand on the foot strip. */
  protected frameSpec(): [number, number, number] {
    return [CARD_Y, CARD_H, INFO_UP + 4];
  }

  /**
   * Zoomed only where the plot's patches come out at least as big as they
   * grow unzoomed (MAX_CELL), so a big plot is never shown smaller.
   */
  protected boardSize(): { w: number; h: number } {
    const n = this.viewPuzzle().size;
    const { extraW, extraH } = plotExtra(n);
    const cell = Math.ceil(MAX_CELL / 2);
    const h = n * cell + extraH + 12;
    const down = n * TRAY_H > h - 12 - 2 * RACK ? Math.ceil(n / 2) : n;
    const rackW = Math.ceil(n / down) * SIDE_PACKET_W + 2 * RACK;
    return { w: n * cell + extraW + 24 + rackW, h };
  }

  /** The labels of the buttons that have them, to see whether they fit two to a row (see sideButtons). */
  private buttonLabels(): string[] {
    return [t("Undo"), t("Hint")];
  }

  /** The plant / mark switch: two halves, the active one pressed in and lit. */
  private drawToggle(g: Gfx, b: Button): void {
    const half = Math.floor(b.w / 2);
    const y = b.y + 2;
    for (const mark of [false, true]) {
      const x = b.x + (mark ? half : 2);
      const w = half - 2;
      if (this.marking === mark) {
        g.rect(x, y, w, b.h - 4, "g");
        g.rect(x, y, w, 1, "h");
      }
      const cx = x + Math.floor(w / 2) - 3;
      if (!mark) {
        // A sprout.
        g.rect(cx + 3, y + 5, 1, 5, "n");
        g.rect(cx + 1, y + 3, 2, 2, "o");
        g.pixel(cx + 1, y + 3, "p");
        g.rect(cx + 4, y + 2, 2, 2, "o");
        g.pixel(cx + 4, y + 2, "p");
        g.rect(cx + 1, y + 9, 5, 1, "b");
      } else {
        // Seed markers: four little dots.
        for (const [dx, dy, c] of [[0, 2, "i"], [4, 2, "l"], [0, 6, "4"], [4, 6, "o"]] as const) g.rect(cx + dx, y + dy, 2, 2, c);
      }
    }
    g.rect(b.x + half - 1, y, 1, b.h - 4, "d");
  }

  /** A seed packet: the herb on it, dimmed once all of that herb is planted; with markers on in marking mode. */
  private drawPacket(g: Gfx, b: Button, v: number): void {
    const herb = HERBS[v - 1]!;
    const geo = this.geo();
    const full = countPlanted(this.s, v) >= geo.n;
    const sel = this.selected;
    const here = sel !== null && this.s.cells[sel] === v;
    if (here) {
      g.rect(b.x + 2, b.y + 2, b.w - 4, b.h - 4, "g");
      g.rect(b.x + 2, b.y + 2, b.w - 4, 1, "h");
    }
    if (this.s.numbers) {
      // The number itself in the herb's colours, so it reads large and still looks like the plant.
      // In marking mode the seed marker takes the blossom's place.
      const f = flowerNumber(v, !this.marking);
      const x = b.x + Math.floor((b.w - f.w) / 2);
      const y = b.y + Math.floor((b.h - f.img.height) / 2);
      g.ctx.globalAlpha = full ? 0.35 : 1;
      g.ctx.drawImage(f.img, x, y);
      g.ctx.globalAlpha = 1;
      if (this.marking) this.drawSeedMarker(g, herb, x + f.bx - 1, y + f.by - 1);
    } else {
      g.sprite(herb.sprite, b.x + Math.floor((b.w - 12) / 2), b.y + Math.floor((b.h - 12) / 2), full ? { alpha: 0.35 } : {});
      if (this.marking) this.drawSeedMarker(g, herb, b.x + b.w - 5, b.y + 2);
    }
  }

  /** The little badge on a seed packet in marking mode: a seed in the herb's colour. */
  private drawSeedMarker(g: Gfx, herb: Herb, x: number, y: number): void {
    g.rect(x, y, 3, 3, "0");
    g.pixel(x + 1, y + 1, herb.color);
  }

  // ---- geometry ----

  /** The plot being shown: the finished one while it is on display, otherwise the live one. */
  private viewPuzzle(): Puzzle {
    return this.party ? this.party.puzzle : this.s.puzzle;
  }

  private viewCells(): number[] {
    return this.party ? this.party.cells : this.s.cells;
  }

  geo(): Geo {
    const n = this.viewPuzzle().size;
    const { w, h } = this.board;
    const key = `${n}|${w}x${h}`;
    if (this.geoCache?.key === key) return this.geoCache.geo;
    const shape = shapeOf(n);
    const { extraW, extraH } = plotExtra(n);
    if (this.board.landscape) {
      const geo = this.geoSide(n, shape, extraW, extraH);
      this.geoCache = { key, geo };
      return geo;
    }
    const top = CARD_Y + CARD_H + 6;
    const bottom = h - TRAY_UP - 4;
    const cell = Math.max(MIN_CELL, Math.min(MAX_CELL, Math.floor((w - 6 - extraW) / n), Math.floor((bottom - top - extraH) / n)));
    const pw = n * cell + extraW;
    const ph = n * cell + extraH;
    const px = Math.round((w - pw) / 2);
    // Slightly below the middle of the free space; tall screens show the garden shed above.
    const free = Math.max(0, bottom - top - ph);
    const py = top + Math.round(free * (free > SHED_ROOM ? 0.6 : 0.45));
    const xs: number[] = [];
    const ys: number[] = [];
    for (let k = 0; k < n; k++) {
      xs.push(px + BORDER + k * (cell + FURROW) + Math.floor(k / shape.boxW) * (GAP - FURROW));
      ys.push(py + BORDER + k * (cell + FURROW) + Math.floor(k / shape.boxH) * (GAP - FURROW));
    }
    const scale = cell >= 40 ? 3 : cell >= 26 ? 2 : 1;
    // Seed packets, as wide as fits under the plot (at most 30).
    const tw = Math.min(30, Math.floor((Math.min(w, 180) - 4) / n));
    const tx = Math.round((w - tw * n) / 2);
    const ty = h - TRAY_UP;
    const geo: Geo = { n, shape, cell, px, py, pw, ph, xs, ys, scale, tx, ty, tw, down: 1 };
    this.geoCache = { key, geo };
    return geo;
  }

  /**
   * On its side: the plot in the room right of the side column, the seed
   * packets standing in a rack beside it, in two columns if one is too tall.
   */
  private geoSide(n: Size, shape: Shape, extraW: number, extraH: number): Geo {
    const F = this.board;
    const top = F.top + 6;
    const bottom = F.h - 6;
    const down = n * TRAY_H > bottom - top - 2 * RACK ? Math.ceil(n / 2) : n;
    const cols = Math.ceil(n / down);
    const tw = SIDE_PACKET_W;
    const rackW = cols * tw + 2 * RACK;
    const cell = Math.max(MIN_CELL, Math.min(MAX_CELL, Math.floor((F.play.w - 24 - rackW - extraW) / n), Math.floor((bottom - top - extraH) / n)));
    const pw = n * cell + extraW;
    const ph = n * cell + extraH;
    const gap = Math.min(24, Math.max(8, Math.floor((F.play.w - pw - rackW) / 3)));
    const px = F.play.x + Math.round((F.play.w - pw - gap - rackW) / 2);
    const py = top + Math.round((bottom - top - ph) / 2);
    const xs: number[] = [];
    const ys: number[] = [];
    for (let k = 0; k < n; k++) {
      xs.push(px + BORDER + k * (cell + FURROW) + Math.floor(k / shape.boxW) * (GAP - FURROW));
      ys.push(py + BORDER + k * (cell + FURROW) + Math.floor(k / shape.boxH) * (GAP - FURROW));
    }
    const scale = cell >= 40 ? 3 : cell >= 26 ? 2 : 1;
    const tx = px + pw + gap + RACK;
    const ty = top + Math.round((bottom - top - down * TRAY_H) / 2);
    return { n, shape, cell, px, py, pw, ph, xs, ys, scale, tx, ty, tw, down };
  }

  /** Top-left of cell `i`. */
  private cellPos(i: number, g = this.geo()): Point {
    return { x: g.xs[i % g.n]!, y: g.ys[Math.floor(i / g.n)]! };
  }

  /** Centre of cell `i`, for tests and effects. */
  cellCenter(i: number): Point {
    const g = this.geo();
    const p = this.cellPos(i, g);
    return { x: p.x + Math.floor(g.cell / 2), y: p.y + Math.floor(g.cell / 2) };
  }

  /** Centre of the seed packet for herb `v`, for tests. */
  seedCenter(v: number): Point {
    const g = this.geo();
    const r = packetRect(g, v);
    return { x: r.x + Math.floor((r.w + 1) / 2), y: r.y + Math.floor(TRAY_H / 2) };
  }

  // ---- for the lesson (see lesson.ts) ----

  /** Patch `i` on the screen. */
  lessonPatch(i: number): { x: number; y: number; w: number; h: number } {
    const g = this.geo();
    return this.screenRect({ x: g.xs[i % g.n]!, y: g.ys[Math.floor(i / g.n)]!, w: g.cell, h: g.cell });
  }

  /** The whole plot on the screen. */
  lessonPlot(): { x: number; y: number; w: number; h: number } {
    const g = this.geo();
    return this.screenRect({ x: g.px, y: g.py, w: g.pw, h: g.ph });
  }

  /** The seed packet of herb `v` on the screen. */
  lessonPacket(v: number): { x: number; y: number; w: number; h: number } {
    return this.screenRect(packetRect(this.geo(), v));
  }

  /** The patch picked to plant in, if any. */
  get lessonSelected(): number | null {
    return this.selected;
  }

  /** Cell under `p`, or null. Taps on a furrow or plank count for the nearest patch. */
  private cellAt(p: Point): number | null {
    const g = this.geo();
    if (p.x < g.px || p.y < g.py || p.x >= g.px + g.pw || p.y >= g.py + g.ph) return null;
    const near = (edges: number[], v: number) => {
      let best = 0;
      for (let k = 0; k < edges.length; k++) {
        const mid = edges[k]! + g.cell / 2;
        if (Math.abs(v - mid) < Math.abs(v - (edges[best]! + g.cell / 2))) best = k;
      }
      return best;
    };
    return near(g.ys, p.y) * g.n + near(g.xs, p.x);
  }

  // ---- input ----

  pointerDown(p: Point): void {
    this.downAt = null;
    if (this.ui.down(p)) return;
    p = this.toBoard(p);
    if (this.packetUi.down(p)) return;
    this.downAt = p;
  }

  pointerMove(p: Point): void {
    this.ui.move(p);
    this.packetUi.move(this.toBoard(p));
  }

  pointerUp(p: Point): void {
    if (this.ui.up(p)) return;
    p = this.toBoard(p);
    if (this.packetUi.up(p)) return;
    if (!isTap(this.downAt, p)) return;
    if (this.party || this.enterT < SLIDE_IN) return;
    const i = this.cellAt(p);
    if (i === null) return this.tapBackdrop(p);
    this.select(i);
  }

  pointerCancel(): void {
    this.ui.cancel();
    this.packetUi.cancel();
  }

  private select(i: number): void {
    if (this.selected === i) return;
    this.selected = i;
    if (this.shownHint && this.shownHint.cell !== i) this.shownHint = null;
    this.pops.set(i, 0);
    audio.sfx("pick");
  }

  /** The grass around the plot. */
  private tapBackdrop(p: Point): void {
    const g = this.geo();
    const { h } = this.board;
    const F = this.board;
    if (F.landscape) {
      if (p.x < F.play.x || p.y < F.top + 2 || (p.x >= g.tx - RACK - 2 && p.y >= g.ty - RACK - 2 && p.y < g.ty + g.down * TRAY_H + RACK + 2)) return;
    } else if (p.y < CARD_Y + CARD_H + 4 || p.y > h - TRAY_UP - 3) return;
    if (p.x >= g.px - 3 && p.x < g.px + g.pw + 3 && p.y >= g.py - 3 && p.y < g.py + g.ph + 3) return;
    this.critters.play(Math.random() < 0.5 ? "butterfly" : "hare", p.x, p.y);
  }

  private toggleMarking(): void {
    this.marking = !this.marking;
  }

  private toggleNumbers(): void {
    this.s.numbers = !this.s.numbers;
    this.persist();
  }

  /** Rows, columns and beds that hold every herb once right now. */
  private doneUnits(): Set<number> {
    const shape = shapeOf(this.s.puzzle.size);
    const out = new Set<number>();
    for (let u = 0; u < shape.units.length; u++) if (unitDone(shape, this.s.cells, u)) out.add(u);
    return out;
  }

  private onSeed(v: number): void {
    if (this.party) return;
    const i = this.selected;
    if (i === null) return this.refuse(t("Tap a patch first"));
    if (isGiven(this.s, i)) return this.refuse(t("This one is already growing"));
    const before = this.doneUnits();
    const had = this.s.cells[i]!;
    if (this.marking && !had) {
      if (!toggleNote(this.s, i, v)) return;
      audio.sfx("tick", v % 7);
      this.pops.set(i, 0);
      this.shownHint = null;
      this.persist();
      return;
    }
    const first = this.s.first;
    if (!plant(this.s, i, v)) return;
    this.raced(first);
    this.shownHint = null;
    this.pops.set(i, 0);
    const c = this.cellCenter(i);
    const herb = HERBS[v - 1]!;
    if (this.s.cells[i]) {
      audio.sfx("drop", v % 7);
      // A puff of soil and a few leaves.
      for (let k = 0; k < 5; k++) this.fx.add({ x: c.x + rand(-3, 3), y: c.y + 3, vx: rand(-18, 18), vy: rand(-30, -12), g: 90, drag: 0.1, life: rand(0.25, 0.4), color: pickOne(["c", "b", herb.color]) });
    } else {
      audio.sfx("slide");
      for (let k = 0; k < 3; k++) this.fx.add({ x: c.x + rand(-3, 3), y: c.y + 3, vx: rand(-12, 12), vy: rand(-20, -8), g: 80, drag: 0.1, life: 0.3, color: "c" });
    }
    this.glintNew(before);
    if (isSolved(this.s)) this.solved();
    this.persist();
  }

  /** A short shine along rows, columns and beds a step has just completed. */
  private glintNew(before: Set<number>): void {
    const shape = shapeOf(this.s.puzzle.size);
    let fresh = 0;
    const now = this.doneUnits();
    for (const u of now) {
      if (before.has(u)) continue;
      this.glints.set(u, 0);
      for (const i of shape.units[u]!) {
        if (Math.random() < 0.4) continue;
        const c = this.cellCenter(i);
        this.fx.add({ x: c.x + rand(-3, 3), y: c.y + rand(-3, 3), vx: rand(-8, 8), vy: rand(-22, -8), life: rand(0.3, 0.5), twinkle: true, color: pickOne(["6", "g", "q"]) });
      }
      fresh++;
    }
    // A chime when a line or bed is complete, higher as more of the plot is done.
    if (fresh > 0 && !isSolved(this.s)) audio.sfx("match", Math.min(6, Math.floor((now.size / shape.units.length) * 6)));
  }

  /** After a step: say so when it finished the first unit on a plot with a bee skep. */
  private raced(before: number | undefined): void {
    const s = this.s;
    if (s.puzzle.bee === undefined || before !== undefined || s.first === undefined || isSolved(s)) return;
    if (honeyed(s)) {
      audio.sfx("flutter", 3);
      this.game.toasts.show(t("The bees are humming!"));
    } else this.game.toasts.show(t("Another line was finished first"));
  }

  /**
   * Hand in the finished plot and set out the next: its pay, and the honey
   * (counted, not granted yet) if the skep's bed was finished first. Both
   * ways of handing in go through here, so neither forgets the honey.
   */
  private collect(): { reward: Bundle; honey: Bundle | null } {
    const honey = takeHoney(this.s);
    if (honey) recordFind(this.game, "honey");
    return { reward: finishPuzzle(this.s)!, honey };
  }

  private solved(): void {
    const puzzle = this.s.puzzle;
    const cells = [...this.s.cells];
    const won = honeyed(this.s);
    const { reward, honey } = this.collect();
    const done = 0.3 + (2 * puzzle.size - 2) * WAVE + 0.2;
    this.party = { t: 0, puzzle, cells, reward, done, burst: false, leaving: null, won };
    this.shownHint = null;
    this.selected = null;
    this.marking = false;
    this.layout();
    // Pay now; the counters wait for the icons.
    const from = payFrom(this.frame, CARD_Y + 12);
    this.rewards.pay(reward, from.x, from.y, done + 0.2);
    const at = this.skepAt(puzzle);
    const skep = at && this.toScreen(at);
    if (honey && skep) {
      this.rewards.pay(honey, skep.x, skep.y, done + 0.4, false);
      this.findLabel.say(t("Honey from the bees!"), skep.x, skep.y - 10, done);
    }
  }

  /** Where the skep stands: on the top right corner of its bed's planks. Null if the plot has none. */
  private skepAt(p: Puzzle, geo = this.geo()): Point | null {
    const u = beeUnit(p);
    if (u === undefined) return null;
    const cells = shapeOf(p.size).units[u]!;
    const first = cells[0]!;
    const right = cells[shapeOf(p.size).boxW - 1]!;
    return { x: geo.xs[right % geo.n]! + geo.cell + 1, y: geo.ys[Math.floor(first / geo.n)]! };
  }

  /** The skep on its bed's corner, and bees about the bed: busy until another line is finished first, dancing once theirs is. */
  private drawSkep(g: Gfx, geo: Geo): void {
    const p = this.viewPuzzle();
    const at = this.skepAt(p, geo);
    if (!at) return;
    g.ellipse(at.x + 1, at.y + 6, 6, 2, "0", 0.25);
    const party = this.party;
    const won = party ? party.won : honeyed(this.s);
    const lost = !party && this.s.first !== undefined && !won;
    const cells = shapeOf(p.size).units[beeUnit(p)!]!;
    const a = this.cellPos(cells[0]!, geo);
    const b = this.cellPos(cells[cells.length - 1]!, geo);
    // A dashed straw border round the skep's bed, so it is plain which bed is theirs.
    const [x0, y0, x1, y1] = [a.x - 2, a.y - 2, b.x + geo.cell + 1, b.y + geo.cell + 1];
    for (let x = x0; x <= x1; x++) if (Math.floor((x - x0) / 2) % 2 === 0) { g.pixel(x, y0, "g"); g.pixel(x, y1, "g"); }
    for (let y = y0; y <= y1; y++) if (Math.floor((y - y0) / 2) % 2 === 0) { g.pixel(x0, y, "g"); g.pixel(x1, y, "g"); }
    g.sprite("gd_skep", at.x - 5, at.y - 5);
    const cx = (a.x + b.x + geo.cell) / 2;
    const cy = (a.y + b.y + geo.cell) / 2;
    const rx = (b.x - a.x + geo.cell) / 2;
    const ry = (b.y - a.y + geo.cell) / 2;
    const n = lost ? 1 : won ? 4 : 3;
    for (let k = 0; k < n; k++) {
      const sp = won ? 2.4 : 1.1;
      const ph = this.time * sp + k * 2.1;
      const x = Math.round(lost ? at.x + Math.cos(ph) * 4 : cx + Math.cos(ph) * rx * 0.8);
      const y = Math.round(lost ? at.y - 6 + Math.sin(ph * 2) * 2 : cy + Math.sin(ph * 1.7) * ry * 0.8);
      const flap = Math.floor(this.time * 12 + k) % 2;
      g.pixel(x, y - 1 - flap, "6");
      g.rect(x, y, 2, 1, "g");
      g.pixel(x + 1, y, "0");
    }
  }

  /** Move on from a finished plot: it slides away and the next one comes in. */
  private next(): void {
    const p = this.party;
    if (!p || p.leaving !== null) return;
    p.leaving = p.t;
    this.layout();
  }

  private doUndo(): void {
    if (this.party) return;
    this.shownHint = null;
    const before = this.doneUnits();
    const cells = undo(this.s);
    if (!cells) return this.refuse(t("Nothing to undo"));
    audio.sfx("undo");
    // Show where the step was undone: its first patch is the one that was planted or marked.
    this.selected = cells[cells.length - 1]!;
    for (const i of cells) this.pops.set(i, 0);
    this.glintNew(before);
    this.persist();
  }

  private doHint(): void {
    if (this.party) return;
    const h = hint(this.s);
    this.shownHint = h;
    this.hintT = 0;
    if (!h) {
      this.game.toasts.show(t("All planted!"));
      return;
    }
    this.selected = h.cell;
    audio.sfx("ping", 2);
  }

  // ---- effects ----

  private celebrate(p: Celebration): void {
    audio.sfx("win");
    const g = this.geo();
    const n = g.n;
    // Petals and leaves in the plants' own colours.
    for (let k = 0; k < 20; k++) {
      const i = Math.floor(rand(0, n * n));
      const herb = HERBS[p.cells[i]! - 1];
      if (!herb) continue;
      const pos = this.cellCenter(i);
      this.fx.burst(pos.x, pos.y, 3, 30, { g: 40, life: 0.6, drag: 0.1 }, [herb.color, herb.light, "6"]);
    }
    const w = this.board.w;
    for (let k = 0; k < 24; k++) {
      this.fx.add({ x: rand(this.board.play.x + 20, w - 20), y: g.py + rand(0, 10), vx: rand(-30, 30), vy: rand(-80, -30), g: 110, life: rand(0.8, 1.3), color: pickOne(["g", "k", "q", "p", "6", "l"]), size: 2 });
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
    this.hintT += dt;
    this.shake = Math.max(0, this.shake - dt);
    for (const [k, v] of this.pops) (v > 0.35 ? this.pops.delete(k) : this.pops.set(k, v + dt));
    for (const [k, v] of this.glints) (v > 0.5 ? this.glints.delete(k) : this.glints.set(k, v + dt));

    const p = this.party;
    if (p) {
      const before = p.t;
      p.t += dt;
      // A soft tick as each diagonal of plants bobs.
      const d0 = Math.floor((before - 0.3) / WAVE);
      const d1 = Math.floor((p.t - 0.3) / WAVE);
      if (d1 > d0 && d1 >= 0 && d1 <= 2 * p.puzzle.size - 2) this.waveFx(p, d1);
      if (this.s.numbers) {
        const m0 = Math.floor((before - 0.3 - MORPH) / WAVE);
        const m1 = Math.floor((p.t - 0.3 - MORPH) / WAVE);
        for (let d = Math.max(0, m0 + 1); d <= Math.min(m1, 2 * p.puzzle.size - 2); d++) this.morphFx(p, d);
      }
      if (!p.burst && p.t >= p.done) {
        p.burst = true;
        this.celebrate(p);
      }
      if (before < p.done + 0.5 && p.t >= p.done + 0.5) this.layout();
      if (p.leaving !== null && p.t >= p.leaving + SLIDE_OUT) {
        // The next plot slides in.
        this.party = null;
        this.pops.clear();
        this.glints.clear();
        this.enterT = 0;
        this.cardT = 0;
        // The next plot may be another size, and zoom differently.
        this.relayout();
      }
    }

    this.findLabel.update(dt);
    this.rewards.update(dt);
    this.fx.update(dt, this.time);
    this.critters.update(dt);
  }

  /** Sparkles along the diagonal of plants that has just bobbed. */
  private waveFx(p: Celebration, d: number): void {
    const n = p.puzzle.size;
    for (let r = 0; r < n; r++) {
      const c = d - r;
      if (c < 0 || c >= n || Math.random() > 0.35) continue;
      const pos = this.cellCenter(r * n + c);
      this.fx.add({ x: pos.x, y: pos.y - 3, vx: rand(-10, 10), vy: rand(-20, -8), life: 0.3, twinkle: true, color: pickOne(["6", "g"]) });
    }
  }

  /** A puff of petals in each herb's colours where diagonal `d`'s numbers turn into plants. */
  private morphFx(p: Celebration, d: number): void {
    const n = p.puzzle.size;
    for (let r = 0; r < n; r++) {
      const c = d - r;
      if (c < 0 || c >= n) continue;
      const herb = HERBS[p.cells[r * n + c]! - 1];
      if (!herb) continue;
      const pos = this.cellCenter(r * n + c);
      this.fx.burst(pos.x, pos.y + 2, 4, 22, { g: 30, life: 0.35, drag: 0.15 }, [herb.color, herb.light]);
    }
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
    this.zoomed(g, (bg) => this.critters.draw(bg));
    this.drawCard(g);
    this.zoomed(g, (bg) => {
      this.drawBoard(bg);
      if (!this.boardOffset()) this.drawSkep(bg, this.geo());
      this.drawButterflies(bg);
      this.fx.draw(bg);
    });
    this.rewards.drawIcons(g);
    if (sh) g.ctx.restore();
    this.drawTopBar(g);
    this.drawInfo(g);
    this.rewards.drawFloaters(g);
    this.findLabel.draw(g, this.frame.play.x + 2, g.w - 2);
    this.zoomed(g, (bg) => this.packetUi.draw(bg));
    this.ui.draw(g);
  }

  /** Grass, the fence, the shed and the path to the bottom, painted once (see engine/layer.ts). */
  private backLayer = new Layer();

  private drawBackdrop(g: Gfx): void {
    const geo = this.geo();
    this.backLayer.draw(g, `${geo.px},${geo.py},${geo.pw},${geo.tx},${geo.ty}`, (lg) => this.paintGarden(lg, geo));
  }

  private paintGarden(g: Gfx, geo: Geo): void {
    const side = this.board.landscape;
    // On its side the lawn runs to the bottom edge; the seeds stand in a rack.
    const patio = side ? g.h : geo.ty - 4;
    g.clear("o");
    // Lusher and drier, sunlit and shaded, so the lawn isn't one flat green.
    turf(g, 0, 0, g.w, patio);
    // Tufts of grass, each a few blades lit at the tip, scattered the same way every time.
    for (let y = 20; y < patio; y += 5) {
      for (let x = -4; x < g.w; x += 7) {
        const hsh = hash2(x * 3 + 11, y * 7 + 5);
        const tx = x + (hsh % 5);
        if (hsh % 3 === 0) {
          g.pixel(tx, y, "p");
          g.pixel(tx + 1, y - 1, "p");
          g.pixel(tx + 2, y, "p");
          g.pixel(tx + 1, y - 2, "q");
        } else if (hsh % 3 === 1) {
          g.pixel(tx, y, "n");
          g.pixel(tx + 1, y - 1, "n");
          g.pixel(tx + 2, y + 1, "n");
        }
      }
    }
    // Little flowers in the grass, and the odd pebble.
    for (let k = 0; k < 24; k++) {
      const hsh = hash2(k, 77);
      const x = hsh % g.w;
      const y = 60 + ((hsh >>> 8) % Math.max(1, patio - 70));
      if (x >= geo.px - 4 && x < geo.px + geo.pw + 4 && y >= geo.py - 4 && y < geo.py + geo.ph + 6) continue;
      if (k % 6 === 5) {
        g.rectA(x + 1, y + 1, 3, 2, "0", 0.25);
        g.rect(x, y, 3, 2, "8");
        g.pixel(x, y, "7");
        continue;
      }
      const c = (["6", "k", "g", "q"] as const)[(hsh >>> 4) % 4]!;
      g.pixel(x + 1, y + 2, "n");
      g.pixel(x, y - 1, c);
      g.pixel(x - 1, y, c);
      g.pixel(x + 1, y, c);
      g.pixel(x, y + 1, c);
      g.pixel(x, y, "g");
    }
    // Sun and shade on the lawn: bright patches, a cloud's shadow passing,
    // shade under the fence and darker grass round the edges.
    const fenceY = CARD_Y + CARD_H + 14;
    const sun = Array.from({ length: Math.round((g.w * patio) / 2600) }, (_, n) => {
      const hsh = hash2(n, 173);
      return { x: hsh % g.w, y: 20 + ((hsh >>> 8) % Math.max(1, patio - 20)), r: 12 + ((hsh >>> 4) % 16) };
    });
    const cloud = Array.from({ length: 1 + Math.floor(patio / 220) }, (_, n) => {
      const hsh = hash2(n, 313);
      return { x: hsh % g.w, y: 60 + ((hsh >>> 8) % Math.max(1, patio - 80)), r: 34 + ((hsh >>> 4) % 20) };
    });
    lightMap(g, 0, 18, g.w, patio - 18, LAWN_LIGHT, (x, y) => {
      let l = 2.7 + 0.5 * (1 - Math.abs(x - g.w / 2) / (g.w / 2));
      for (const p of sun) l += 1.6 * falloff(x, y, p.x, p.y, p.r, 0.6);
      for (const c of cloud) l -= 1.5 * falloff(x, y, c.x, c.y, c.r, 0.5);
      if (y < fenceY + 10) l -= 1.2 * (1 - Math.max(0, y - fenceY) / 10);
      // A tree over the fence on either side, sun coming down between its leaves.
      const shade = 2.8 * falloff(x, y, g.w + 4, fenceY + 26, 84, 0.8) + 2.4 * falloff(x, y, -6, patio - 24, 66, 0.8);
      l -= shade;
      return shade > 0.7 && dapple(x, y, 3) ? l + 1.8 : l;
    });
    // A gravel path from the plot down to the paving.
    const pathX = side ? geo.px + Math.floor(geo.pw / 2) - 12 : Math.round(g.w / 2) - 12;
    const pathTop = geo.py + geo.ph;
    if (patio - pathTop >= 6) {
      g.rectA(pathX + 1, pathTop, 25, patio - pathTop, "0", 0.15);
      g.rect(pathX, pathTop, 24, patio - pathTop, "e");
      g.rect(pathX - 1, pathTop, 1, patio - pathTop, "d");
      g.rect(pathX + 24, pathTop, 1, patio - pathTop, "d");
    }
    for (let y = pathTop + 2; y < patio - 1; y += 3) {
      const hsh = hash2(y, 3);
      g.pixel(pathX + 2 + (hsh % 20), y, "d");
      g.pixel(pathX + 2 + ((hsh >>> 5) % 20), y + 1, "f");
    }
    // Tall screens: rows of cabbages and beans on canes up by the border.
    const border = CARD_Y + CARD_H + 2 + 30;
    const shedTop = geo.py - 6 - Math.min(44, geo.py - 6 - (CARD_Y + CARD_H + 16));
    if (shedTop - border >= 50) {
      vegRow(g, border + 8, "cabbage");
      vegRow(g, border + 30, "beans");
    }
    // A wheelbarrow and a gooseberry bush on the lawn below the plot.
    if (patio - pathTop >= 80) {
      wheelbarrow(g, pathX - 52, pathTop + Math.round((patio - pathTop) * 0.45));
      bush(g, pathX + 50, pathTop + Math.round((patio - pathTop) * 0.35));
    }
    // Beside the path, where the plot leaves room: a watering can and a stack of pots.
    if (patio - pathTop >= 18) {
      wateringCan(g, pathX - 30, patio - 3);
      flowerPots(g, pathX + 36, patio - 3);
    }
    if (side) this.paintRack(g, geo);
    else this.paintPatio(g, patio);
    this.paintFence(g, geo);
    this.paintBorder(g, geo);
    this.paintShed(g, geo);
  }

  /** Old brick paving along the foot, under the seed tray, the status line and the buttons. */
  private paintPatio(g: Gfx, top: number): void {
    // Grass spills over its edge, which throws a little shade.
    g.rect(0, top, g.w, g.h - top, "a");
    for (let row = 0, y = top + 1; y < g.h; row++, y += 6) {
      for (let x = row % 2 ? -6 : 0, k = 0; x < g.w; x += 12, k++) {
        const hsh = hash2(k + row * 29, 61);
        const c: PaletteKey = hsh % 4 === 0 ? "j" : "b";
        g.rect(x + 1, y, 10, 5, c);
        g.rect(x + 1, y, 10, 1, c === "j" ? "i" : "c");
        g.rect(x + 1, y + 4, 10, 1, "a");
        if (hsh % 7 === 0) g.pixel(x + 3 + (hsh >>> 4) % 6, y + 2, "o");
      }
    }
    g.rectA(0, top, g.w, 3, "0", 0.3);
    for (let x = 0; x < g.w; x++) {
      const tuft = hash2(x, 7) % 4;
      if (tuft) g.rect(x, top - 1, 1, tuft === 3 ? 2 : 1, tuft === 3 ? "p" : "o");
    }
  }

  /** On its side: a wooden rack the seed packets stand in, beside the plot. */
  private paintRack(g: Gfx, geo: Geo): void {
    const cols = Math.ceil(geo.n / geo.down);
    const x = geo.tx - RACK;
    const y = geo.ty - RACK;
    const w = cols * geo.tw + 2 * RACK - 1;
    const h = geo.down * TRAY_H + 2 * RACK - 1;
    boardShadow(g, x, y, w, h, 3, 0.32);
    g.rect(x - 1, y - 1, w + 2, h + 2, "0");
    g.rect(x, y, w, h, "c");
    g.rect(x, y, w, 1, "e");
    g.rect(x, y, 1, h, "e");
    g.rect(x, y + h - 1, w, 1, "b");
    g.rect(x + w - 1, y, 1, h, "b");
    g.rect(x + RACK - 1, y + RACK - 1, w - 2 * RACK + 2, h - 2 * RACK + 2, "a");
    g.rect(x + RACK, y + RACK, w - 2 * RACK, h - 2 * RACK, "b");
  }

  /** A picket fence along the top of the garden, with its shadow on the grass. */
  private paintFence(g: Gfx, geo: Geo): void {
    const y = CARD_Y + CARD_H + 2;
    if (geo.py - y < 16) return;
    g.rectA(2, y + 12, g.w, 3, "0", 0.3);
    g.rectA(3, y + 15, g.w, 2, "0", 0.14);
    // Rails behind the pickets.
    for (const ry of [y + 3, y + 8]) {
      g.rect(0, ry, g.w, 2, "c");
      g.rect(0, ry, g.w, 1, "d");
    }
    // Pickets with pointed tops, lit on the left.
    for (let x = 1; x < g.w; x += 6) {
      g.rect(x, y + 1, 4, 11, "0");
      g.rect(x + 1, y, 2, 1, "0");
      g.rect(x + 1, y + 1, 2, 10, "e");
      g.rect(x + 1, y + 1, 1, 10, "6");
      g.pixel(x + 2, y + 10, "d");
    }
  }

  /** Hollyhocks along the fence, where there is room under it. */
  private paintBorder(g: Gfx, geo: Geo): void {
    const fy = CARD_Y + CARD_H + 2;
    if (geo.py - fy < 60) return;
    const base = fy + 22;
    const tones = [["k", "j"], ["6", "7"], ["g", "h"], ["l", "m"]] as const;
    for (let x = 3, k = 0; x < g.w - 2; x += 7, k++) {
      const hsh = hash2(k, 31);
      const tall = 12 + (hsh % 6);
      const [c, d] = tones[(hsh >>> 4) % tones.length]!;
      g.rect(x + 1, base - tall, 1, tall, "n");
      g.pixel(x, base - 4, "o");
      g.pixel(x + 2, base - 6, "o");
      for (let f = 0; f < tall - 4; f += 3) {
        const y = base - tall + f;
        g.rect(x, y, 3, 2, c);
        g.pixel(x + 2, y + 1, d);
        g.pixel(x + 1, y, "g");
      }
    }
    g.rectA(0, base, g.w, 1, "0", 0.2);
  }

  /** A small shed with a water butt, where tall screens leave room above the plot. */
  private paintShed(g: Gfx, geo: Geo): void {
    const top = CARD_Y + CARD_H + 16;
    const room = geo.py - 6 - top;
    if (room < 40) return;
    // Built the way the town's houses are (src/town/buildingArt.ts), so it stands as solid as they do.
    registerOutbuilding("gd_shed", SHED);
    const d = depthOf(SHED);
    const x = 12;
    const y = geo.py - 6 - SHED.h;
    g.sprite("gd_shed_shadow", x, y - d.y, { alpha: 0.4 });
    g.rectA(x + 1, y + SHED.h, SHED.w - 1, 1, "0", 0.2);
    g.sprite("gd_shed", x, y - d.y);
    const bx = x + SHED.w + d.x + 3;
    waterButt(g, bx, y + SHED.h);
    // A bird bath on the far side of the lawn, a sparrow on its rim.
    if (g.w - (bx + 14) >= 36) birdBath(g, g.w - 26, y + SHED.h);
  }

  /** Butterflies fluttering around the garden, on the calm clock. */
  private drawButterflies(g: Gfx): void {
    const geo = this.geo();
    const F = this.board;
    const top = F.landscape ? F.top + 4 : CARD_Y + CARD_H + 4;
    const bottom = F.landscape ? g.h - 6 : g.h - TRAY_UP - 6;
    const left = F.play.x;
    for (const b of this.butterflies) {
      const t = this.time * 0.35 + b.ph;
      const x = Math.round(left + b.hx * (g.w - left) + Math.sin(t * 1.3) * 22 + Math.sin(t * 3.1) * 4);
      const y = Math.round(top + b.hy * (bottom - top) + Math.sin(t * 0.9) * 14 + Math.cos(t * 2.3) * 3);
      if (y < top || y > bottom) continue;
      // They keep off the plot, so they never hide a plant.
      if (x >= geo.px - 2 && x < geo.px + geo.pw + 2 && y >= geo.py - 2 && y < geo.py + geo.ph + 2) continue;
      const open = Math.floor(this.time * 4 + b.ph) % 2 === 0;
      g.pixel(x, y, "0");
      if (open) {
        g.pixel(x - 1, y - 1, b.k);
        g.pixel(x + 1, y - 1, b.k);
        g.pixel(x - 1, y, b.k);
        g.pixel(x + 1, y, b.k);
      } else {
        g.pixel(x - 1, y - 1, b.k);
        g.pixel(x + 1, y - 1, b.k);
      }
    }
  }

  private drawTopBar(g: Gfx): void {
    this.rewards.drawTopBar(g, msg("Kitchen Garden"), "g");
  }

  private drawCard(g: Gfx): void {
    const p = this.party;
    const { x, w, h } = this.frame.card;
    let y = this.frame.card.y;
    const puzzle = this.viewPuzzle();
    let thanks = false;
    if (p) {
      if (p.t >= p.done) {
        thanks = true;
        const k = p.t - p.done;
        // A small happy hop, then up and away when moving on.
        y -= cardHop(k);
        if (p.leaving !== null) y -= cardAway(p.t - p.leaving, SLIDE_OUT);
      }
    } else {
      y -= cardDrop(this.cardT);
    }
    cardPanel(g, x, y, w, h, thanks);
    if (thanks) {
      cardThanks(g, x, y + 4, t(puzzle.patron), t("Smells wonderful!"), w, h);
      cardHeart(g, x + w - 14, y + 13, this.time);
      return;
    }
    // The neighbour's order on the left, the payment on the right.
    g.sprite("gd_sign", x + 3, signY(y, h, 7));
    if (isTallCard(h)) {
      g.text(`${puzzle.size}x${puzzle.size}`, x + w - 5, y + 8, "d", { align: "right" });
      cardAsk(g, x, y, w, t(puzzle.patron), `${t("Herbs for")} ${t(puzzle.dish)}`, h);
      cardPay(g, x + w, y, h, puzzle.reward, () => 0, undefined, w);
      return;
    }
    const tx = x + 22;
    g.text(t(puzzle.patron), tx, y + 3, "a");
    g.text(`${puzzle.size}x${puzzle.size}`, x + w - 38, y + 3, "d", { align: "right" });
    g.text(t("Herbs for"), tx, y + 12, "c");
    g.text(t(puzzle.dish), tx, y + 21, "c");
    cardPay(g, x + w, y, h, puzzle.reward, (n, k) => (n === 1 ? 11 : 6 + k * 10));
  }

  /** Horizontal offset of the plot for sliding in and out. */
  private boardOffset(): number {
    const p = this.party;
    const away = this.board.landscape ? this.board.w : 220;
    if (p && p.leaving !== null) return -Math.round(easeInQuad(clamp01((p.t - p.leaving) / SLIDE_OUT)) * away);
    if (this.enterT < SLIDE_IN) return Math.round((1 - easeOutQuad(clamp01(this.enterT / SLIDE_IN))) * away);
    return 0;
  }

  private drawBoard(g: Gfx): void {
    const geo = this.geo();
    const off = this.boardOffset();
    if (off !== 0) {
      g.ctx.save();
      g.ctx.translate(off, 0);
    }
    // The plot's shadow on the grass, down and to the right.
    boardShadow(g, geo.px, geo.py, geo.pw, geo.ph, 3, 0.32);
    this.plotLayer.draw(g, `${this.viewPuzzle().givens.join("")}|${geo.px},${geo.py},${geo.cell}`, (lg) => this.paintPlot(lg, geo));
    this.drawPatches(g, geo);
    if (off !== 0) g.ctx.restore();
  }

  /** The empty plot: path, plank edges, soil and furrows, painted once per plot. */
  private plotLayer = new Layer();

  private paintPlot(g: Gfx, geo: Geo): void {
    const { n, shape, cell, px, py, pw, ph, xs, ys } = geo;
    const givens = this.viewPuzzle().givens;
    // Gravel all round (the shadow is translucent, so it is drawn outside the layer, in drawBoard).
    g.rect(px - 1, py - 1, pw + 2, ph + 2, "0");
    g.rect(px, py, pw, ph, SOIL.path);
    for (let k = 0; k < (pw * ph) / 12; k++) {
      const hsh = hash2(k, n);
      g.pixel(px + (hsh % pw), py + ((hsh >>> 8) % ph), (hsh >>> 16) % 2 ? "d" : "f");
    }
    // Raised beds: a plank edge around soil with furrows between the patches.
    for (let b = 0; b < n; b++) {
      const cells = shape.units[2 * n + b]!;
      const first = cells[0]!;
      const last = cells[cells.length - 1]!;
      const x0 = xs[first % n]! - 1;
      const y0 = ys[Math.floor(first / n)]! - 1;
      const x1 = xs[last % n]! + cell + 1;
      const y1 = ys[Math.floor(last / n)]! + cell + 1;
      g.rect(x0, y0, x1 - x0, y1 - y0, SOIL.furrow);
      g.rect(x0, y0, x1 - x0, 1, "e");
      g.rect(x0, y0, 1, y1 - y0, "e");
      g.rect(x0, y1 - 1, x1 - x0, 1, SOIL.plankDark);
      g.rect(x1 - 1, y0, 1, y1 - y0, SOIL.plankDark);
      // Corner pegs.
      for (const [cx, cy] of [[x0, y0], [x1 - 2, y0], [x0, y1 - 2], [x1 - 2, y1 - 2]] as const) g.rect(cx, cy, 2, 2, "b");
    }
    for (let i = 0; i < n * n; i++) {
      const { x, y } = this.cellPos(i, geo);
      const set = givens[i]! > 0;
      g.rect(x, y, cell, cell, set ? SOIL.set : SOIL.bare);
      // The soil sits below the planks: shade under its top and left edges, tilled rows across it.
      g.rect(x, y, cell, 1, set ? "a" : "b");
      g.rect(x, y, 1, cell, set ? "a" : "b");
      if (cell >= 16) for (let ry = y + 4; ry < y + cell - 2; ry += 4) {
        g.rect(x + 2, ry, cell - 4, 1, set ? "a" : "b");
        // The ridge below each furrow catches the sun.
        g.fill(x + 2, ry + 1, cell - 4, 1, set ? tone("b", "c", 0.5) : tone("c", "d", 0.5));
      }
      // Clods of soil, lit from the top left.
      for (let k = 0; k < Math.max(2, cell / 4); k++) {
        const hsh = hash2(i * 13 + k, 5);
        const cx = x + 1 + (hsh % (cell - 3));
        const cy = y + 1 + ((hsh >>> 8) % (cell - 3));
        g.pixel(cx, cy, set ? "c" : "d");
        g.pixel(cx + 1, cy + 1, set ? "a" : "b");
      }
      if (set) {
        // A little ring of stones marks the plants that were already growing.
        g.rect(x, y + cell - 1, cell, 1, "a");
        g.pixel(x + 1, y + cell - 2, "8");
        g.pixel(x + cell - 2, y + cell - 2, "8");
      }
    }
  }

  private drawPatches(g: Gfx, geo: Geo): void {
    const { n, shape, cell } = geo;
    const cells = this.viewCells();
    const p = this.party;
    const sel = p ? null : this.selected;
    const bad = p ? new Set<number>() : conflicts(shape, cells);
    const h = this.shownHint;
    const pulse = Math.sin(this.hintT * 8) > -0.3;
    const selHerb = sel !== null ? cells[sel]! : 0;
    // Shade the row, column and bed of the picked patch, and light up its herb wherever it grows.
    if (sel !== null) {
      const [r, c, b] = shape.unitsOf[sel]!;
      for (let i = 0; i < n * n; i++) {
        const u = shape.unitsOf[i]!;
        const pos = this.cellPos(i, geo);
        if (selHerb && cells[i] === selHerb) g.rectA(pos.x, pos.y, cell, cell, "g", 0.35);
        else if (u[0] === r || u[1] === c || u[2] === b) g.rectA(pos.x, pos.y, cell, cell, "6", 0.12);
      }
    }
    // The hint's row, column or bed glows.
    if (h?.kind === "step" && !h.deep && h.why !== "cell" && pulse) {
      for (const i of shape.units[h.unit]!) {
        const pos = this.cellPos(i, geo);
        g.rectA(pos.x, pos.y, cell, cell, "g", 0.2);
      }
    }
    // Completed rows, columns and beds flash.
    for (const [u, t] of this.glints) {
      if (t > 0.3) continue;
      for (const i of shape.units[u]!) {
        const pos = this.cellPos(i, geo);
        g.rectA(pos.x, pos.y, cell, cell, "6", 0.45 * (1 - t / 0.3));
      }
    }
    for (let i = 0; i < n * n; i++) {
      const pos = this.cellPos(i, geo);
      const v = cells[i]!;
      if (bad.has(i)) g.rectA(pos.x, pos.y, cell, cell, "i", 0.45);
      if (v) this.drawPlant(g, geo, i, v, pos, p);
      else if (!p && this.s.notes[i]) this.drawNotes(g, geo, this.s.notes[i]!, pos);
    }
    if (sel !== null) {
      const pos = this.cellPos(sel, geo);
      const pop = this.pops.get(sel);
      const grow = pop !== undefined && pop < 0.08 ? 1 : 0;
      g.frame(pos.x - 1 - grow, pos.y - 1 - grow, cell + 2 + grow * 2, cell + 2 + grow * 2, "0");
      g.frame(pos.x - grow, pos.y - grow, cell + grow * 2, cell + grow * 2, this.marking ? "6" : "g");
    }
    this.drawHintMark(g, geo);
  }

  /** A plant in its patch: bobbing when just planted and in the harvest wave. */
  private drawPlant(g: Gfx, geo: Geo, i: number, v: number, pos: Point, p: Celebration | null): void {
    const { cell, scale, n } = geo;
    const herb = HERBS[v - 1]!;
    const size = 12 * scale;
    const cx = pos.x + Math.floor(cell / 2);
    const base = pos.y + cell - 1 - Math.max(0, Math.floor((cell - size - 2) / 3));
    let sx = 1;
    let sy = 1;
    let lift = 0;
    const pop = this.pops.get(i);
    if (pop !== undefined && !isGiven(this.s, i)) [sx, sy] = wobble(pop / 0.35, 0.3);
    const k = p ? p.t - 0.3 - (Math.floor(i / n) + (i % n)) * WAVE : -1;
    if (this.s.numbers && k < 0.3) {
      if (k <= 0) {
        this.drawNumber(g, geo, v, pos, { sx, sy });
        return;
      }
      if (k < MORPH) {
        // The number sinks into the soil...
        const u = easeInQuad(k / MORPH);
        this.drawNumber(g, geo, v, pos, { sx: 1 + 0.3 * u, sy: 1 - u });
        return;
      }
      // ...and the plant springs up in its place.
      const u = (k - MORPH) / (0.3 - MORPH);
      sy = easeOutBack(u);
      sx = 1 + 0.25 * (1 - u) * Math.sin(u * Math.PI);
    } else if (k > 0 && k < 0.3) {
      lift = Math.round(Math.sin((k / 0.3) * Math.PI) * 3);
      [sx, sy] = wobble(k / 0.3, 0.25);
    }
    g.ellipse(cx + 1, base, Math.max(3, size / 3), 1, "0", 0.25);
    g.sprite(herb.sprite, cx, base - size / 2 - lift, { center: true, scale, sx, sy });
  }

  /**
   * A patch's flower number, as large as fits, in the middle of the patch.
   * Squashed by sx / sy, it stays standing on the numeral's foot.
   */
  private drawNumber(g: Gfx, geo: Geo, v: number, pos: Point, o: { sx?: number; sy?: number; alpha?: number } = {}): void {
    const s = numberScale(geo.cell);
    const f = flowerNumber(v, true, s);
    const x = pos.x + Math.round((geo.cell - textWidth(String(v)) * s) / 2) - 1;
    const y = pos.y + Math.round((geo.cell - CAP_H * s) / 2) - 1 - f.top;
    const sx = o.sx ?? 1;
    const sy = o.sy ?? 1;
    const ctx = g.ctx;
    if (o.alpha !== undefined) ctx.globalAlpha = o.alpha;
    if (sx === 1 && sy === 1) ctx.drawImage(f.img, x, y);
    else {
      const w = Math.round(f.img.width * sx);
      const h = Math.round(f.img.height * sy);
      const foot = f.top + CAP_H * s + 2;
      if (w > 0 && h > 0) ctx.drawImage(f.img, Math.round(x + (f.w / 2) * (1 - sx)), Math.round(y + foot * (1 - sy)), w, h);
    }
    ctx.globalAlpha = 1;
  }

  /** Seed markers: a small dot (or number) per herb, each in its own place in the patch. */
  private drawNotes(g: Gfx, geo: Geo, mask: number, pos: Point): void {
    const { n, shape, cell } = geo;
    const cols = shape.boxW;
    const rows = Math.ceil(n / cols);
    const step = Math.floor((cell - 2) / cols);
    const vstep = Math.floor((cell - 2) / rows);
    const dot = Math.max(2, Math.min(4, step - 2));
    for (let v = 1; v <= n; v++) {
      if (!(mask & bitOf(v))) continue;
      const herb = HERBS[v - 1]!;
      const cx = pos.x + 1 + ((v - 1) % cols) * step + Math.floor(step / 2);
      const cy = pos.y + 1 + Math.floor((v - 1) / cols) * vstep + Math.floor(vstep / 2);
      if (this.s.numbers) {
        g.text(String(v), cx - 1, cy - 2, herb.light === "6" ? "6" : herb.light, { shadow: "0" });
        continue;
      }
      const x = cx - Math.floor(dot / 2);
      const y = cy - Math.floor(dot / 2);
      g.rect(x, y, dot, dot, herb.color);
      g.rect(x, y + dot - 1, dot, 1, herb.dark);
      g.rect(x + dot - 1, y, 1, dot, herb.dark);
      g.pixel(x, y, herb.light);
    }
  }

  private drawHintMark(g: Gfx, geo: Geo): void {
    const h = this.shownHint;
    if (!h || this.party) return;
    const pos = this.cellPos(h.cell, geo);
    const cs = geo.cell;
    const on = Math.sin(this.hintT * 8) > -0.3;
    if (h.kind === "mistake") {
      // A gentle shake around the plant that does not belong.
      const dx = this.hintT < 0.4 ? Math.round(Math.sin(this.hintT * 45) * 1.5 * (1 - this.hintT / 0.4)) : 0;
      g.frame(pos.x - 3 + dx, pos.y - 3, cs + 6, cs + 6, "0");
      g.frame(pos.x - 2 + dx, pos.y - 2, cs + 4, cs + 4, on ? "i" : "k");
      return;
    }
    // A ghost of the herb that goes here, framed in gold.
    if (on && !this.s.cells[h.cell]) {
      const herb = HERBS[h.herb - 1]!;
      const size = 12 * geo.scale;
      const base = pos.y + cs - 1 - Math.max(0, Math.floor((cs - size - 2) / 3));
      if (this.s.numbers) this.drawNumber(g, geo, h.herb, pos, { alpha: 0.55 });
      else g.sprite(herb.sprite, pos.x + Math.floor(cs / 2), base - size / 2, { center: true, scale: geo.scale, alpha: 0.55 });
    }
    g.frame(pos.x - 3, pos.y - 3, cs + 6, cs + 6, "0");
    g.frame(pos.x - 2, pos.y - 2, cs + 4, cs + 4, on ? "g" : "h");
  }

  private drawInfo(g: Gfx): void {
    const y = g.h - INFO_UP;
    const p = this.party;
    const h = this.shownHint;
    const sel = this.selected;
    const shape = shapeOf(this.s.puzzle.size);
    let text: string;
    if (p) text = p.t >= p.done ? t("A fine crop!") : "";
    else if (h?.kind === "mistake") text = t("This herb doesn't belong here");
    else if (h?.kind === "step") {
      const name = lower(HERBS[h.herb - 1]!.name);
      if (h.deep) text = t("Think it through: {herb} goes here", { herb: name });
      else if (h.why === "cell") text = t("Only {herb} can grow here", { herb: name });
      else if (h.why === "row") text = t("Only spot for {herb} in this row", { herb: name });
      else if (h.why === "col") text = t("Only spot for {herb} in this column", { herb: name });
      else text = t("Only spot for {herb} in this bed", { herb: name });
    } else if (sel !== null && conflicts(shape, this.s.cells).has(sel)) text = t("Same herb twice in a line or bed");
    else if (this.marking) text = t("Seed markers: note what could grow");
    else if (this.s.solved < 2 && this.s.history.length === 0) text = sel === null ? t("One of each in every row, column, bed") : t("Now pick a seed below");
    else if (this.s.puzzle.bee !== undefined && this.s.first === undefined && sel === null) text = t("A bee skep! Finish its bed first");
    else if (sel !== null && this.s.cells[sel]) text = t(HERBS[this.s.cells[sel]! - 1]!.name);
    else if (sel === null) text = t("Tap a patch, then a seed");
    else text = t("Plot {n}", { n: this.s.solved + 1 });
    if (this.frame.landscape) return drawInfo(g, this.frame, text, y, p ? 1 : this.buttonLabels().concat("", ""));
    // Keep it on screen on the narrowest phones.
    while (textWidth(text) > g.w - 4 && text.includes(" ")) text = text.slice(0, text.lastIndexOf(" "));
    g.text(text, g.w / 2, y, "f", { align: "center", shadow: "0" });
  }
}

/** Sun and shade on the lawn. */
const LAWN_LIGHT: readonly Wash[] = [["0", 0.44], ["0", 0.3], ["0", 0.15], ["0", 0], ["q", 0.12], ["g", 0.2]];

/** The garden shed: a house's walls and roof (see buildingArt.ts), painted blue, with a plank door. */
const SHED: Extract<BuildingArt, { style: "house" }> = { style: "house", w: 36, h: 34, roofH: 12, wall: "4", wallDark: "3", roof: "j", roofDark: "a", windows: 0, shed: true };

/** A water butt on the grass by the shed: oak staves lit down the left, two iron hoops and a lid. */
function waterButt(g: Gfx, x: number, base: number): void {
  const w = 12;
  const h = 15;
  g.ellipse(x + w / 2 + 2, base, w / 2 + 2, 1.5, "0", 0.3);
  g.rect(x, base - h, w, h, "0");
  // Staves: lit on the left, shaded on the right, a darker seam between each.
  const tone: PaletteKey[] = ["d", "d", "c", "c", "c", "c", "c", "b", "c", "b", "b", "a"];
  for (let i = 1; i < w - 1; i++) g.rect(x + i, base - h + 2, 1, h - 3, tone[i]!);
  for (const i of [3, 6, 9]) g.rect(x + i, base - h + 3, 1, h - 5, DARK[tone[i]!]);
  // Hoops: iron, lit on the left.
  for (const hy of [base - h + 4, base - 4]) {
    g.rect(x + 1, hy, w - 2, 1, "t");
    g.rect(x + 1, hy, 3, 1, "u");
    g.pixel(x + w - 2, hy, "2");
  }
  // The lid, lit along its front edge, and the shade it throws on the staves.
  g.rect(x - 1, base - h - 1, w + 2, 3, "0");
  g.rect(x, base - h, w, 1, "c");
  g.rect(x, base - h, 4, 1, "d");
  g.rect(x + 1, base - h + 2, w - 2, 1, "b");
  // A tap low down at the front.
  g.rect(x + w - 4, base - 7, 3, 2, "0");
  g.pixel(x + w - 3, base - 7, "u");
}

/** A galvanised watering can with its rose, standing on the grass. */
function wateringCan(g: Gfx, x: number, base: number): void {
  footShadow(g, x + 7, base, 9, 0.3);
  g.rect(x + 2, base - 9, 10, 9, "0");
  g.rect(x + 3, base - 8, 8, 8, "u");
  g.rect(x + 3, base - 8, 2, 8, "v");
  g.rect(x + 9, base - 8, 2, 8, "t");
  g.rect(x + 3, base - 5, 8, 1, "t");
  // Handle over the top, spout out to the left with its rose.
  for (let k = 0; k < 8; k++) g.pixel(x + 3 + k, base - 11 - (k > 1 && k < 6 ? 1 : 0), "0");
  for (let k = 0; k < 5; k++) g.pixel(x + 2 - k, base - 4 - k, "0");
  g.rect(x - 4, base - 10, 3, 3, "0");
  g.pixel(x - 3, base - 9, "u");
}

/** Terracotta pots, two stacked and one standing with a seedling in it. */
function flowerPots(g: Gfx, x: number, base: number): void {
  footShadow(g, x + 9, base, 11, 0.3);
  const pot = (px: number, py: number) => {
    g.rect(px, py - 7, 9, 7, "0");
    g.rect(px + 1, py - 6, 7, 2, "h");
    g.rect(px + 2, py - 4, 5, 3, "i");
    g.pixel(px + 2, py - 4, "h");
    g.rect(px + 1, py - 1, 7, 1, "0");
  };
  pot(x, base);
  pot(x + 1, base - 5);
  pot(x + 10, base);
  g.rect(x + 14, base - 11, 1, 4, "o");
  g.pixel(x + 13, base - 11, "p");
  g.pixel(x + 15, base - 12, "p");
}

/** A stone bird bath with water in its bowl and a sparrow on the rim, lit from the top left. */
function birdBath(g: Gfx, x: number, base: number): void {
  footShadow(g, x + 8, base, 9, 0.3);
  // Plinth.
  g.rect(x + 3, base - 3, 10, 3, "0");
  g.rect(x + 4, base - 2, 8, 1, "8");
  g.rect(x + 4, base - 2, 2, 1, "7");
  g.pixel(x + 11, base - 2, "9");
  // Pedestal: lit left, shaded right, the bowl's shade on its top.
  g.rect(x + 5, base - 12, 6, 10, "0");
  g.rect(x + 6, base - 11, 1, 9, "7");
  g.rect(x + 7, base - 11, 2, 9, "8");
  g.rect(x + 9, base - 11, 1, 9, "9");
  g.rect(x + 6, base - 11, 4, 1, "9");
  // Bowl: a lit rim round the water, its underside curving into shade.
  g.rect(x, base - 16, 16, 4, "0");
  g.rect(x + 1, base - 17, 14, 1, "0");
  g.rect(x + 1, base - 16, 14, 1, "7");
  g.rect(x + 3, base - 16, 10, 1, "4");
  g.rect(x + 4, base - 16, 2, 1, "5");
  g.rect(x + 1, base - 15, 14, 1, "8");
  g.pixel(x + 1, base - 15, "7");
  g.rect(x + 12, base - 15, 3, 1, "9");
  g.rect(x + 2, base - 14, 12, 1, "9");
  g.rect(x + 2, base - 14, 3, 1, "8");
  // The sparrow.
  g.rect(x + 11, base - 21, 4, 3, "0");
  g.rect(x + 12, base - 20, 2, 2, "c");
  g.pixel(x + 12, base - 20, "d");
  g.pixel(x + 11, base - 22, "0");
  g.pixel(x + 10, base - 21, "h");
  g.pixel(x + 15, base - 20, "b");
}

/** A cabbage's greens for leafBall: blue-green outer leaves, a pale heart. */
const CABBAGE: readonly PaletteKey[] = ["n", "n", "o", "p", "q"];

/** A row of vegetables across the lawn at `y`: a strip of tilled soil, cabbages or beans climbing canes. */
function vegRow(g: Gfx, y: number, kind: "cabbage" | "beans"): void {
  const w = g.w;
  g.rectA(10, y + 3, w - 16, 3, "0", 0.25);
  g.rect(8, y - 2, w - 16, 5, "a");
  g.rect(8, y - 2, w - 16, 1, "b");
  for (let x = 10; x < w - 10; x += 3) g.pixel(x, y + (x % 2), "b");
  for (let x = 16, k = 0; x < w - 16; x += kind === "cabbage" ? 16 : 12, k++) {
    const hsh = hash2(k, kind === "cabbage" ? 5 : 9);
    if (kind === "cabbage") {
      // Some cabbages fat, some still small, the odd gap where one was cut.
      if (hsh % 7 === 0) continue;
      const r = 4 + (hsh % 3);
      const cx = x + ((hsh >>> 4) % 3) - 1;
      g.ellipse(cx + 2, y + 2, r, 2, "0", 0.25);
      g.ellipse(cx, y - 1, r + 1, r - 1, "0");
      leafBall(g, cx, y - 1, r, r - 2, k, CABBAGE);
      // The tight heart, and the veins of the outer leaves curling round it.
      g.rect(cx - 1, y - 2, 2, 1, "q");
      g.pixel(cx - r + 2, y - 1, "o");
      g.pixel(cx + r - 2, y, "n");
    } else {
      const tall = 14 + (hsh % 6);
      // A wigwam of canes with runner beans twining up, red flowers.
      g.rectA(x + 2, y - tall + 2, 1, tall, "0", 0.2);
      for (let t = 0; t < tall; t++) {
        g.pixel(x - 2 + Math.round(t * 0.12), y - t, "d");
        g.pixel(x + 2 - Math.round(t * 0.12), y - t, "d");
        if (t > 1 && t % 2 === 0) {
          // Leaves twining up both canes, lit on the left.
          const side = (t >> 1) % 2 ? -3 : 1;
          g.rect(x + side, y - t + 1, 3, 1, "n");
          g.rect(x + side, y - t, 3, 1, "p");
          g.pixel(x + side, y - t, "q");
        }
      }
      g.pixel(x - 1, y - 9, "i");
      g.pixel(x + 1, y - tall + 4, "i");
      g.pixel(x + (k % 2), y - 5, "i");
    }
  }
}

/** A wooden wheelbarrow with a load of dark soil and a fork stuck in it, lit from the top left. */
function wheelbarrow(g: Gfx, x: number, base: number): void {
  footShadow(g, x + 13, base, 14, 0.3);
  // Handles back to the right, and the leg under them.
  g.rect(x + 18, base - 7, 10, 2, "0");
  g.rect(x + 19, base - 7, 9, 1, "d");
  g.pixel(x + 27, base - 7, "c");
  g.rect(x + 18, base - 5, 2, 5, "0");
  g.pixel(x + 18, base - 5, "c");
  // The tray: a sloping box of planks, its lip lit, its front in light and its end in shade.
  g.rect(x + 2, base - 13, 18, 9, "0");
  g.rect(x + 3, base - 12, 16, 1, "e");
  g.rect(x + 3, base - 11, 13, 5, "c");
  g.rect(x + 3, base - 11, 1, 5, "d");
  g.rect(x + 3, base - 9, 13, 1, "b");
  g.rect(x + 16, base - 11, 3, 5, "b");
  g.rect(x + 16, base - 9, 3, 1, "a");
  g.rect(x + 3, base - 6, 16, 1, "a");
  // Soil heaped over the lip, crumbs lit on top.
  g.rect(x + 4, base - 15, 14, 3, "0");
  g.rect(x + 5, base - 14, 12, 2, "a");
  g.rect(x + 6, base - 15, 8, 1, "0");
  g.rect(x + 7, base - 14, 4, 1, "b");
  g.pixel(x + 7, base - 14, "c");
  g.pixel(x + 14, base - 13, "b");
  // The wheel: an iron tyre round a wooden wheel, lit upper left, with a hub.
  g.ellipse(x + 4, base - 3, 3, 3, "0");
  g.ellipse(x + 4, base - 3, 2, 2, "b");
  g.pixel(x + 3, base - 4, "c");
  g.pixel(x + 5, base - 2, "a");
  g.pixel(x + 4, base - 3, "u");
  // A fork in the soil, its handle lit on the left.
  g.rect(x + 12, base - 26, 2, 11, "0");
  g.rect(x + 12, base - 25, 1, 10, "d");
  g.rect(x + 11, base - 27, 4, 2, "0");
  g.pixel(x + 12, base - 26, "c");
}

/** A round gooseberry bush with a few pale berries. */
function bush(g: Gfx, x: number, base: number): void {
  footShadow(g, x + 9, base, 11, 0.3);
  g.ellipse(x, base - 7, 10, 8, "0");
  leafBall(g, x, base - 7, 9, 7, 3);
  for (const [bx, by] of [[3, -5], [-4, -4], [5, -10], [0, -3], [-6, -8]] as const) {
    g.pixel(x + bx, base + by, "q");
    g.pixel(x + bx, base + by + 1, "o");
  }
}
