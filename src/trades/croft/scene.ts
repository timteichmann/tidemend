// SPDX-FileCopyrightText: 2026 Tim Teichmann
// SPDX-License-Identifier: AGPL-3.0-only
/**
 * Wool Croft screen: the villager's order on top, the knitted picture in its
 * frame, the winder's slots under it, and the basket of spools below that,
 * with undo and start-again at the bottom.
 *
 * The rules live in logic.ts and change instantly; everything here only
 * animates the result. Each tap turns into a timeline of events (the spool
 * flies to its slot, then stitch after stitch is pulled, full spools leave)
 * that drives the *shown* picture and winder, which lag behind the real ones
 * until the animation catches up. A finished picture has already been paid
 * and replaced in the rules, so the scene keeps the old one for its last
 * stitches and the celebration.
 */
import { floorboards, panes } from "../boards";
import { msg, t } from "../../engine/i18n";
import type { Game } from "../../core/game";
import { type Bundle, type ResourceId } from "../../core/resources";
import { Critters, isTap } from "../../art/critters";
import { audio } from "../../engine/audio";
import { bake, type Baked } from "../../engine/bake";
import { contentX, type Point, type Rect } from "../../engine/display";
import { capitalize, textWidth, upTo, wrapText } from "../../engine/font";
import { CalmClock, Particles, chance, clamp01, easeInOut, easeInQuad, easeOutBack, easeOutQuad, lerp, pickOne, rand, shakeOffset } from "../../engine/fx";
import { Gfx } from "../../engine/gfx";
import { Layer, Stamps } from "../../engine/layer";
import { hash2 } from "../../engine/rng";
import { LIGHT, type PaletteKey } from "../../engine/palette";
import { Button, ButtonGroup, drawPaper, undoIcon } from "../../engine/ui";
import { assignMarks, colourBlindOn, drawMark } from "../../engine/colourblind";
import {
  UNDOS, VISIBLE, cannotTake, colorCounts, currentPlay, freeSlot, finishPuzzle, isDone, isStuck, newCroft, parseCroft, restart, tapColumn,
  undo, type CroftState, type Play, type Prepared, type Puzzle, type WindStep, type Wound,
} from "./logic";
import { prepare, preparedFor } from "./nextPicture";
import { ballSprite, yarnTones } from "./sprites";
import { loadTrade } from "../stage";
import * as topBar from "../topbar";
import { CALM } from "../rewards";
import { TradeScene } from "../tradeScene";
import { FindLabel } from "../rewards";
import { foundHeirlooms, takeHeirloom } from "../heirlooms";
import { boardShadow, ceilingShade, edgeShade, falloff, floorShade, footShadow, lightMap, lightPool, sunbeam, type Wash } from "../backdrop";
import { limewash, stonePatch, timber } from "../props";
import { askLines, cardAway, cardDrop, cardHop, cardPanel, cardPay, cardThanks, isTallCard } from "../card";
import { MIN_PLAY, drawInfo, drawSide, footButtons, payFrom, sideButtons } from "../frame";

const TOP_RESOURCES: ResourceId[] = ["cloth"];
const CARD_Y = 22;
const CARD_H = 32;
/** Space kept free at the bottom for the status line and buttons. */
const BOTTOM = 38;
/** In landscape the floorboards are only a strip along the foot. */
const SIDE_FLOOR = 12;
/** Wooden frame around the picture. */
const FRAME = 4;
const MIN_CELL = 4;
const MAX_CELL = 20;
/** A spool: its size, and the pitch of spools stacked in a basket column. */
const SPOOL_W = 14;
const SPOOL_H = 20;
const PITCH = 21;
const COL_W = 26;
const COL_GAP = 8;
/** A winder slot. */
const SLOT_W = 24;
const SLOT_H = 28;
const SLOT_GAP = 6;
const BASKET_H = PITCH * VISIBLE + 9;
/** Free height above the picture from which the croft window is shown. */
const WINDOW_ROOM = 70;

/** Seconds: a spool flying to the winder, one round of pulls, a column moving up, a yarn strand's flight. */
const FLY = 0.2;
const ROUND = 0.125;
const SHIFT = 0.18;
const STRAND = 0.28;
const SLIDE_IN = 0.5;
const SLIDE_OUT = 0.35;

/** Yarn colours light enough to need ink numbers on them. */
const LIGHT_YARN = new Set<string>(["6", "5", "7", "f", "e", "g", "k", "p", "q", "s", "v", "u", "d", "4", "h"]);

export interface Geo {
  n: number;
  cell: number;
  /** Top-left of the picture. */
  px: number;
  py: number;
  size: number;
  /** The wooden frame's outer box. */
  fx: number;
  fy: number;
  fw: number;
  fh: number;
  /** Winder slots: left edges and top. */
  slotX: number[];
  slotY: number;
  /** Basket columns: left edges and top (front spool's top). */
  colX: number[];
  colY: number;
}

type Ev =
  | { at: number; kind: "pull"; slot: number; cell: number; round: number }
  | { at: number; kind: "full"; slot: number };

/** A spool flying from its column to its slot; it hovers above the slot until the spool before it has left. */
interface Flight {
  slot: number;
  spool: Wound;
  from: Point;
  t0: number;
}

/** A strand of yarn flying from a stitch to its spool. */
interface Strand {
  from: Point;
  slot: number;
  c: PaletteKey;
  t: number;
}

/** A full spool hopping off the winder to the finished basket. */
interface Leaver {
  from: Point;
  spool: Wound;
  t: number;
}

/** A finished picture on display. `t` counts from the last stitch being pulled. */
interface Party {
  puzzle: Puzzle;
  reward: Bundle;
  /** Seconds until the last stitch is shown pulled; the celebration starts then. */
  wait: number;
  t: number;
  burst: boolean;
  leaving: number | null;
}

/** Text colour that reads on yarn of colour `c`. */
const inkOn = (c: PaletteKey): PaletteKey => (LIGHT_YARN.has(c) ? "0" : "6");

const stitchCache = new Map<string, Baked>();

/** Colour-blind marks of a picture's wools (see colourblind.ts), worked out once per picture. */
const markCache = new WeakMap<Puzzle, Map<PaletteKey, number>>();
function marksOf(pz: Puzzle): Map<PaletteKey, number> {
  let m = markCache.get(pz);
  if (!m) {
    m = assignMarks(colorCounts(pz.rows));
    markCache.set(pz, m);
  }
  return m;
}

/** Pixels per pixel of a mark on a stitch `s` pixels square: double where it fits, else single. */
const markScale = (s: number): number => (s >= 10 ? 2 : 1);

/**
 * One knitted stitch, `s` pixels square: two slanted legs of yarn leaning
 * together into a V, with the dark of the gaps between them. The left leg
 * catches the light.
 */
function paintStitch(g: Gfx, x: number, y: number, s: number, c: PaletteKey, mark: number | null = null): void {
  const { hi, dark } = yarnTones(c);
  g.fill(x, y, s, s, dark);
  const half = Math.floor(s / 2);
  const lw = Math.max(2, Math.round(s * 0.34));
  const lean = Math.max(0, half - lw);
  for (let j = 0; j < s - 1; j++) {
    const a = Math.round((j * lean) / Math.max(1, s - 2));
    g.rect(x + a, y + j, lw, 1, c);
    g.rect(x + s - a - lw, y + j, lw, 1, c);
    if (s >= 8) g.fill(x + a, y + j, 1, 1, hi);
  }
  if (mark !== null && s >= 4) {
    const k = markScale(s);
    const off = Math.floor((s - 3 * k) / 2);
    drawMark(g, mark, x + off, y + off, inkOn(c), k);
  }
}

function stitchImage(c: PaletteKey, s: number, mark: number | null): Baked {
  const key = `${c}|${s}|${mark}`;
  let img = stitchCache.get(key);
  if (!img) {
    img = bake(s, s, (ctx) => paintStitch(new Gfx(ctx, s, s), 0, 0, s, c, mark));
    stitchCache.set(key, img);
  }
  return img;
}

/** Spools in each of their looks (see drawSpool): with the rows' phase, sliding spools pass through many. */
const spoolStamps = new Stamps(1024);

/**
 * A wooden spool: flanges top and bottom, yarn of colour `c` round the core.
 * `fill` 0..1 is how much is wound; an empty spool shows a first band of its
 * colour so it can be told apart. `label` is printed on the yarn, and under it
 * the colour's `mark` in colour-blind mode. The wood of a spool `behind` others
 * is in shade; its yarn never is, so it always matches its stitches.
 * Opaque, so each look is painted once (a margin left for a wide label).
 */
function drawSpool(g: Gfx, x: number, y: number, c: PaletteKey, fill: number, label: string | null, mark: number | null = null, behind = 0): void {
  const yw = 8 + Math.round(clamp01(fill) * 4);
  // The yarn's flecks follow the screen rows, repeating every 2 * (yw - 2) rows.
  const period = 2 * (yw - 2);
  const phase = ((Math.round(y) % period) + period) % period;
  spoolStamps.draw(g, `${c}:${yw}:${label}:${mark}:${phase}:${behind}`, x - 8, y, SPOOL_W + 16, SPOOL_H, (g, l, t) => paintSpool(g, l + 8, t, c, yw, label, mark, Math.round(y) - t, behind));
}

/** A spool's wood by how many are in front of it: the flanges' top and bottom, the latter for the core too. */
const SPOOL_WOOD: readonly (readonly [PaletteKey, PaletteKey])[] = [["e", "d"], ["c", "b"], ["b", "a"]];

/** `rows` is how far the screen's rows are from those painted on (0 straight on screen). */
function paintSpool(g: Gfx, x: number, y: number, c: PaletteKey, yw: number, label: string | null, mark: number | null, rows: number, behind: number): void {
  const w = SPOOL_W;
  const h = SPOOL_H;
  const [lit, wood] = SPOOL_WOOD[Math.min(behind, SPOOL_WOOD.length - 1)]!;
  // Flanges.
  for (const fy of [y, y + h - 3]) {
    g.rect(x, fy, w, 3, "0");
    g.rect(x + 1, fy + 1, w - 2, 1, fy === y ? lit : wood);
  }
  // The core between them.
  const top = y + 3;
  const ch = h - 6;
  g.rect(x + 3, top, w - 6, ch, "0");
  g.rect(x + 4, top, w - 8, ch, wood);
  // Yarn: from a thin band to the full width as it fills.
  const yx = x + Math.floor((w - yw) / 2);
  g.rect(yx - 1, top, yw + 2, ch, "0");
  g.rect(yx, top, yw, ch, c);
  const { hi, dark } = yarnTones(c);
  g.fill(yx, top, 1, ch, hi);
  g.fill(yx + yw - 1, top, 1, ch, dark);
  for (let r = top + 1; r < top + ch; r += 2) g.fill(yx + 1 + (((r + rows) >> 1) % (yw - 2)), r, 1, 1, dark);
  if (mark === null) {
    if (label !== null) g.text(label, x + w / 2, top + Math.floor((ch - 5) / 2), inkOn(c), { align: "center", small: true });
    return;
  }
  // The number up top, the mark at double size below it; or the mark alone in the middle.
  const mx = x + Math.floor((w - 6) / 2);
  if (label === null) return drawMark(g, mark, mx, top + Math.floor((ch - 6) / 2), inkOn(c), 2);
  g.text(label, x + w / 2, top + 1, inkOn(c), { align: "center", small: true });
  drawMark(g, mark, mx, top + 7, inkOn(c), 2);
}

/**
 * An upright order card's three lines, `room` wide: whose it is, the garment and
 * its pattern. A pattern too long for a line of its own wraps on with the
 * garment; if that takes more than two lines, the garment starts beside the
 * name, and if that is still too long the pattern's name goes without its "with".
 */
export function orderLines(patron: string, garment: string, name: string, room: number): readonly string[] {
  const who = t("{name}'s old", { name: patron });
  const what = t(garment);
  const pattern = t("with {pattern}", { pattern: t(name) });
  if (textWidth(pattern) <= room) return [who, what, pattern];
  const both = askLines(`${what} ${pattern}`, room);
  if (both.length <= 2) return [who, ...both];
  const all = wrapText(`${who} ${what} ${pattern}`, room);
  return all.length <= 3 ? all : wrapText(`${who} ${what}: ${t(name)}`, room);
}

export class CroftScene extends TradeScene<CroftState> {
  /** The real play state of the current picture. */
  private play: Play;
  private stuckUi = new ButtonGroup();
  private undoBtn: Button | null = null;
  private stuckUndoBtn: Button | null = null;
  /** Top of the stuck notice. */
  private stuckY = 0;
  private now = 0;
  private calm = new CalmClock();
  private time = 0;
  private geoCache: { key: string; geo: Geo } | null = null;

  // ---- shown state, lagging behind the rules ----
  private view: { puzzle: Puzzle; grid: (PaletteKey | null)[]; slots: (Wound | null)[]; taken: number[] };
  private queue: Ev[] = [];
  /** When the last scheduled event has played out. */
  private cursor = 0;
  /** Cells whose pull is scheduled but not yet shown: cell -> time. */
  private pullAt = new Map<number, number>();
  /** Per slot: the earliest its spool can show its next pull. */
  private slotReady: number[] = [];
  private flights: Flight[] = [];
  private strands: Strand[] = [];
  private leavers: Leaver[] = [];
  /** Per column: when its spools last moved up a place. */
  private shifts: number[] = [];
  /** Cells just pulled, for their little white flash: cell -> time. */
  private pulled = new Map<number, number>();
  private findLabel = new FindLabel();
  private party: Party | null = null;

  // ---- visual-only ----
  private fx = new Particles();
  private critters = new Critters(() => ({ left: this.board.play.x, right: this.board.w }));
  private downAt: Point | null = null;
  private enterT = 10;
  private cardT = 10;
  private shake = 0;
  /** A column tapped while it could not be taken, for a little shake: column, time. */
  private refused: { col: number; t: number } | null = null;
  private stuckShownAt: number | null = null;
  private sheep: { x: number; ph: number; dir: 1 | -1 }[] = [];

  constructor(game: Game) {
    super(game, "croft", loadTrade(game, "croft", (raw, stage) => parseCroft(raw, stage, foundHeirlooms(game)), (seed, stage) => newCroft(seed, stage, foundHeirlooms(game))), TOP_RESOURCES, { ...CALM, label: (x, y, k) => ({ x: x - 8, y: y + 22 + k * 9 }) });
    // A picture saved in its finished state is handed in right away.
    if (isDone(currentPlay(this.s))) {
      // Finished but not handed in (saved just then): pay it, and an heirloom, without the show.
      const { reward, heirloom } = this.collect();
      if (heirloom) this.game.grant(heirloom.pay, false);
      this.handIn(reward);
    }
    this.play = currentPlay(this.s);
    this.view = this.freshView();
  }

  /** The shown state set straight to the real one. */
  private freshView(): CroftScene["view"] {
    return {
      puzzle: this.s.puzzle,
      grid: [...this.play.grid],
      slots: this.play.slots.map((w) => (w ? { ...w } : null)),
      taken: [...this.play.taken],
    };
  }

  enter(): void {
    prepare(this.s, foundHeirlooms(this.game));
    super.enter();
    this.enterT = 0;
    this.cardT = 0;
  }

  protected zoomSpan(): { top: number; foot: number; need: number } {
    // The counts of spools further back hang under the basket, a little into the foot strip: clear of the hint line there.
    const foot = BOTTOM - 4;
    return { top: this.frame.top, foot, need: 320 - this.frame.top - foot };
  }

  /** Zoomed as far as the smallest screen's room fits (see TradeScene.zoom). */
  protected boardSize(): { w: number; h: number } {
    return MIN_PLAY;
  }

  protected layout(): void {
    const { w, h } = this.frame;
    this.geoCache = null;
    this.ui.clear();
    this.stuckUi.clear();
    this.rewards.buttons = topBar.addButtons(this.ui, this.game, "croft");
    const by = h - 19;
    const p = this.party;
    const F = this.frame;
    // In landscape the buttons go in the side column, and the notice centres on the room right of it.
    const cx = Math.round(F.cx);
    if (p) {
      if (p.t >= 0.8 && p.leaving === null) {
        const b = F.landscape ? sideButtons(F, 1)[0]! : { x: Math.round(w / 2 - 40), y: by, w: 80, h: 14 };
        this.ui.add(new Button(b.x, b.y, b.w, b.h, t("Next picture"), () => this.next(), { style: "primary" }));
      }
    } else {
      const [u, r] = footButtons(F, 2, this.buttonLabels());
      this.undoBtn = this.ui.add(new Button(u!.x, u!.y, u!.w, u!.h, "", () => this.doUndo(), { icon: (g, x, y) => undoIcon(g, x, y, this.undoBtn?.enabled === false ? "8" : "a") }));
      this.ui.add(new Button(r!.x, r!.y, r!.w, r!.h, t("Start again"), () => this.doRestart()));
      // The stuck notice offers the same two ways out, right where the eye is.
      const geo = this.geo();
      // On the screen, over the picture's middle (zoomed or not).
      this.stuckY = Math.round(this.toScreen({ x: 0, y: geo.fy + geo.fh / 2 }).y) - 23;
      this.stuckUndoBtn = this.stuckUi.add(new Button(cx - 62, this.stuckY + 27, 58, 14, "", () => this.doUndo()));
      this.stuckUi.add(new Button(cx + 4, this.stuckY + 27, 58, 14, t("Start again"), () => this.doRestart(), { style: "primary" }));
    }
    this.syncUndoLabel();
    this.sheep = Array.from({ length: 3 }, (_, k) => ({ x: rand(0, 1), ph: rand(0, 10), dir: k % 2 ? 1 : -1 }));
  }

  /** The side buttons' labels as wide as they get, for laying them out in landscape. */
  private buttonLabels(): string[] {
    return [t("Undo {n}", { n: 3 }), t("Start again")];
  }

  private syncUndoLabel(): void {
    if (this.stuckUndoBtn) {
      this.stuckUndoBtn.label = t("Undo {n}", { n: this.s.undosLeft });
      this.stuckUndoBtn.enabled = this.s.undosLeft > 0;
    }
    if (!this.undoBtn) return;
    this.undoBtn.label = t("Undo {n}", { n: this.s.undosLeft });
    this.undoBtn.enabled = this.s.undosLeft > 0 && this.s.moves.length > 0;
  }

  // ---- geometry ----

  geo(): Geo {
    const pz = this.view.puzzle;
    const { w, h } = this.board;
    const key = `${pz.rows.length}|${pz.columns.length}|${pz.slots}|${w}x${h}`;
    if (this.geoCache?.key === key) return this.geoCache.geo;
    if (this.board.landscape) return this.cacheGeo(key, this.geoSide(pz));
    const ox = contentX(w);
    const n = pz.rows.length;
    // Bottom up: buttons, the basket, the winder; the picture takes the rest.
    const colY = h - BOTTOM - BASKET_H + 2;
    const slotY = colY - 8 - SLOT_H;
    const top = CARD_Y + CARD_H + 6;
    const availH = slotY - 6 - top - FRAME * 2;
    const availW = 180 - 8 - FRAME * 2;
    const cell = Math.max(MIN_CELL, Math.min(MAX_CELL, Math.floor(availW / n), Math.floor(availH / n)));
    const size = n * cell;
    const fw = size + FRAME * 2;
    const fh = fw;
    const fx = ox + Math.round((180 - fw) / 2);
    // Tall screens get the croft window above the picture, so it moves down a little.
    const free = Math.max(0, slotY - 6 - top - fh);
    const fy = top + Math.round(free * (free > WINDOW_ROOM ? 0.75 : 0.5));
    const slots = pz.slots;
    const sw = slots * SLOT_W + (slots - 1) * SLOT_GAP;
    const slotX = Array.from({ length: slots }, (_, k) => ox + Math.round((180 - sw) / 2) + k * (SLOT_W + SLOT_GAP));
    const cols = pz.columns.length;
    const cw = cols * COL_W + (cols - 1) * COL_GAP;
    const colX = Array.from({ length: cols }, (_, k) => ox + Math.round((180 - cw) / 2) + k * (COL_W + COL_GAP));
    const geo: Geo = { n, cell, px: fx + FRAME, py: fy + FRAME, size, fx, fy, fw, fh, slotX, slotY, colX, colY };
    return this.cacheGeo(key, geo);
  }

  private cacheGeo(key: string, geo: Geo): Geo {
    this.geoCache = { key, geo };
    return geo;
  }

  /**
   * Landscape: the picture on the left of the room beside the side column,
   * as big as the height allows; the winder and the basket under it on the
   * right, standing on the floor.
   */
  private geoSide(pz: Puzzle): Geo {
    const F = this.board;
    const n = pz.rows.length;
    const slots = pz.slots;
    const sw = slots * SLOT_W + (slots - 1) * SLOT_GAP;
    const cols = pz.columns.length;
    const cw = cols * COL_W + (cols - 1) * COL_GAP;
    const rw = Math.max(sw, cw);
    const colY = F.h - SIDE_FLOOR - BASKET_H + 2;
    const slotY = colY - 8 - SLOT_H;
    const top = F.top + 4;
    const availH = F.h - SIDE_FLOOR - 4 - top - FRAME * 2;
    const availW = F.play.w - rw - 28 - FRAME * 2;
    const cell = Math.max(MIN_CELL, Math.min(MAX_CELL, Math.floor(availW / n), Math.floor(availH / n)));
    const size = n * cell;
    const fw = size + FRAME * 2;
    const fh = fw;
    // Too narrow for the picture beside the winder's block (the smallest
    // screens on their side): the winder across the top of the room, the
    // picture under it beside the basket.
    // Or in a room about as tall as wide (a square window), all three over
    // each other as upright. Squeezed, the gaps beside the winder close up
    // to 4 px; where that is needed, or the picture had to shrink a lot to
    // stay beside it, whichever layout shows the picture biggest.
    const tight = fw + 14 + rw > F.play.w - 12;
    const stacked = this.geoStacked(pz, colY);
    const piled = this.geoPiled(pz, colY);
    const best = piled.cell > stacked.cell ? piled : stacked;
    if (tight ? best.cell > cell : best.cell >= cell * 1.5) return best;
    // The picture and the winder's block centred together, a gap between.
    const gap = Math.max(tight ? 4 : 14, Math.min(32, Math.floor((F.play.w - fw - rw) / 3)));
    const x0 = F.play.x + Math.max(tight ? 2 : 6, Math.floor((F.play.w - fw - gap - rw) / 2));
    const fx = x0;
    const fy = top + Math.floor((availH + FRAME * 2 - fh) / 2);
    const rx = x0 + fw + gap;
    const slotX = Array.from({ length: slots }, (_, k) => rx + Math.round((rw - sw) / 2) + k * (SLOT_W + SLOT_GAP));
    const colX = Array.from({ length: cols }, (_, k) => rx + Math.round((rw - cw) / 2) + k * (COL_W + COL_GAP));
    return { n, cell, px: fx + FRAME, py: fy + FRAME, size, fx, fy, fw, fh, slotX, slotY, colX, colY };
  }

  /**
   * Landscape where the room is narrow: the winder's slots in a row under
   * the beam, centred; below them the picture on the left, as big as the
   * room allows, and the basket on the right, standing on the floor.
   */
  private geoStacked(pz: Puzzle, colY: number): Geo {
    const F = this.board;
    const n = pz.rows.length;
    const slots = pz.slots;
    const sw = slots * SLOT_W + (slots - 1) * SLOT_GAP;
    const cols = pz.columns.length;
    const cw = cols * COL_W + (cols - 1) * COL_GAP;
    const slotY = F.top + 8;
    const top = slotY + SLOT_H + 8;
    const gap = 14;
    const availH = F.h - SIDE_FLOOR - 4 - top - FRAME * 2;
    const availW = F.play.w - 12 - gap - cw - FRAME * 2;
    // Smaller than the smallest stitch where it doesn't fit: then the caller keeps the picture beside the winder.
    const cell = Math.min(MAX_CELL, Math.floor(availW / n), Math.floor(availH / n));
    const size = n * cell;
    const fw = size + FRAME * 2;
    const x0 = F.play.x + Math.max(6, Math.floor((F.play.w - fw - gap - cw) / 2));
    const fy = top + Math.floor((availH + FRAME * 2 - fw) / 2);
    const sx0 = F.play.x + Math.floor((F.play.w - sw) / 2);
    const slotX = Array.from({ length: slots }, (_, k) => sx0 + k * (SLOT_W + SLOT_GAP));
    const colX = Array.from({ length: cols }, (_, k) => x0 + fw + gap + k * (COL_W + COL_GAP));
    return { n, cell, px: x0 + FRAME, py: fy + FRAME, size, fx: x0, fy, fw, fh: fw, slotX, slotY, colX, colY };
  }

  /** Landscape where the room is tall for its width: the picture over the winder over the basket, as upright. */
  private geoPiled(pz: Puzzle, colY: number): Geo {
    const F = this.board;
    const n = pz.rows.length;
    const cx = F.play.x + F.play.w / 2;
    const slotY = colY - 8 - SLOT_H;
    const top = F.top + 4;
    const availH = slotY - 6 - top - FRAME * 2;
    const availW = F.play.w - 12 - FRAME * 2;
    // As in geoStacked, 0 or less where there is no room.
    const cell = Math.min(MAX_CELL, Math.floor(availW / n), Math.floor(availH / n));
    const size = n * cell;
    const fw = size + FRAME * 2;
    const fx = Math.floor(cx - fw / 2);
    const fy = top + Math.floor((availH + FRAME * 2 - fw) / 2);
    const row = (count: number, w: number, gap: number) => {
      const x0 = Math.floor(cx - (count * w + (count - 1) * gap) / 2);
      return Array.from({ length: count }, (_, k) => x0 + k * (w + gap));
    };
    return {
      n, cell, px: fx + FRAME, py: fy + FRAME, size, fx, fy, fw, fh: fw,
      slotX: row(pz.slots, SLOT_W, SLOT_GAP), slotY, colX: row(pz.columns.length, COL_W, COL_GAP), colY,
    };
  }

  /** Centre of stitch `i`. */
  cellCenter(i: number, geo = this.geo()): Point {
    return { x: geo.px + (i % geo.n) * geo.cell + Math.floor(geo.cell / 2), y: geo.py + Math.floor(i / geo.n) * geo.cell + Math.floor(geo.cell / 2) };
  }

  /** Top-left of the spool in winder slot `k`. */
  private slotSpool(k: number, geo = this.geo()): Point {
    return { x: geo.slotX[k]! + Math.floor((SLOT_W - SPOOL_W) / 2), y: geo.slotY + 2 };
  }

  /** Top-left of the spool `depth` places behind the front of column `col`. */
  private colSpool(col: number, depth: number, geo = this.geo()): Point {
    return { x: geo.colX[col]! + Math.floor((COL_W - SPOOL_W) / 2), y: geo.colY + depth * PITCH };
  }

  /** Centre of the front spool of a column, for tests. */
  columnCenter(col: number): Point {
    const p = this.colSpool(col, 0);
    return { x: p.x + SPOOL_W / 2, y: p.y + SPOOL_H / 2 };
  }

  /** The front spool of column `col` on the screen, for the lesson (see lesson.ts). */
  lessonColumn(col: number): Rect {
    const geo = this.geo();
    return this.screenRect({ x: geo.colX[col]!, y: geo.colY - 2, w: COL_W, h: SPOOL_H + 4 });
  }

  /** The picture on the screen. */
  lessonPicture(): Rect {
    const geo = this.geo();
    return this.screenRect({ x: geo.px, y: geo.py, w: geo.n * geo.cell, h: geo.n * geo.cell });
  }

  /** The winding is over: every spool that could pull has. */
  get lessonSettled(): boolean {
    return this.settled();
  }

  private columnAt(p: Point): number | null {
    const geo = this.geo();
    for (let k = 0; k < geo.colX.length; k++) {
      const x = geo.colX[k]!;
      if (p.x >= x - COL_GAP / 2 && p.x < x + COL_W + COL_GAP / 2 && p.y >= geo.colY - 4 && p.y < geo.colY + BASKET_H) return k;
    }
    return null;
  }

  // ---- input ----

  /** The animation has caught up with the rules. */
  private settled(): boolean {
    return this.queue.length === 0 && this.flights.length === 0;
  }

  private stuckShown(): boolean {
    return !this.party && this.settled() && isStuck(this.play);
  }

  /** The stuck notice is up and its buttons can be pressed. */
  private stuckReady(): boolean {
    return this.stuckShown() && this.stuckShownAt !== null && this.now - this.stuckShownAt >= 0.25;
  }

  pointerDown(p: Point): void {
    this.downAt = null;
    if (this.stuckReady() && this.stuckUi.down(p)) return;
    if (this.ui.down(p)) return;
    this.downAt = this.toBoard(p);
  }

  pointerMove(p: Point): void {
    this.ui.move(p);
    this.stuckUi.move(p);
  }

  pointerUp(p: Point): void {
    if (this.stuckReady() && this.stuckUi.up(p)) return;
    if (this.ui.up(p)) return;
    p = this.toBoard(p);
    if (!isTap(this.downAt, p)) return;
    if (this.party || this.enterT < SLIDE_IN) return;
    const col = this.columnAt(p);
    if (col !== null) return this.tapColumn(col);
    this.tapBackdrop(p);
  }

  pointerCancel(): void {
    this.ui.cancel();
    this.stuckUi.cancel();
  }

  /** The bare croft wall or floorboards. */
  private tapBackdrop(p: Point): void {
    const geo = this.geo();
    const { h } = this.board;
    const F = this.board;
    if (p.x < F.play.x || p.y < (F.landscape ? F.top + 2 : CARD_Y + CARD_H + 8) || p.y > (F.landscape ? h - SIDE_FLOOR : h - 22)) return;
    if (p.x >= geo.fx - 3 && p.x < geo.fx + geo.fw + 3 && p.y >= geo.fy - 3 && p.y < geo.fy + geo.fh + 3) return;
    // The winder (on its side maybe across the top) and the basket.
    if (p.y >= geo.slotY - 4 && (geo.slotY > geo.fy || p.y < geo.slotY + SLOT_H + 4)) return;
    if (F.landscape && p.x >= geo.colX[0]! - 6 && p.y >= geo.colY - 4) return;
    this.critters.play("spider", p.x, p.y, { top: Math.max(F.landscape ? F.top + 2 : CARD_Y + CARD_H + 8, p.y - 30) });
  }

  private tapColumn(col: number): void {
    // The winder as shown decides: a spool only goes where the last one has visibly left.
    const why = cannotTake(this.s.puzzle, this.play, col) ?? (this.slotBusy(freeSlot(this.play)) ? "full" : null);
    if (why) {
      if (why === "full") this.game.toasts.show(t("The winder is full"));
      if (why !== "done") {
        audio.sfx("invalid");
        this.refused = { col, t: this.now };
      }
      return;
    }
    const geo = this.geo();
    const from = this.colSpool(col, 0, geo);
    const depth = this.play.taken[col]!;
    const src = this.s.puzzle.columns[col]![depth]!;
    const spool: Wound = { c: src.c, n: src.n, got: 0, id: col * 100 + depth };
    const r = tapColumn(this.s, this.play, col)!;
    audio.sfx("pick");
    // The spool flies off now; its pulls follow once it has landed and the pulls before are shown.
    this.flights.push({ slot: r.slot, spool, from, t0: this.now });
    this.schedule(r.slot, r.steps);
    this.view.taken[col]!++;
    this.shifts[col] = this.now;
    if (isDone(this.play)) this.finish(this.cursor - this.now);
    this.syncUndoLabel();
    this.persist();
  }

  /**
   * Put a tap's winding on the timeline. The rules wind in rounds, but the
   * shown spools work in parallel: each pull is shown as soon as its spool is
   * free (landed, its earlier pulls shown) and its stitch is visibly free (on
   * the edge, or next to a stitch shown pulled a round earlier), even while
   * the pulls of earlier taps are still playing.
   */
  private schedule(newSlot: number, steps: readonly WindStep[]): void {
    const size = this.view.puzzle.rows.length;
    const grid = this.view.grid;
    const shownAt = (i: number): number => (grid[i] === null ? -Infinity : (this.pullAt.get(i) ?? Infinity));
    const freeAt = (i: number): number => {
      const r = Math.floor(i / size);
      const c = i % size;
      if (r === 0 || c === 0 || r === size - 1 || c === size - 1) return -Infinity;
      return Math.min(shownAt(i - 1), shownAt(i + 1), shownAt(i - size), shownAt(i + size)) + ROUND;
    };
    this.slotReady[newSlot] = this.now + FLY;
    const ready = (slot: number) => Math.max(this.now, this.slotReady[slot] ?? this.now);
    for (const st of steps) {
      if (st.full) {
        const at = ready(st.slot) - ROUND * 0.4;
        this.insert({ at, kind: "full", slot: st.slot });
        this.cursor = Math.max(this.cursor, at + ROUND * 0.4);
        continue;
      }
      const at = Math.max(ready(st.slot), freeAt(st.cell));
      this.pullAt.set(st.cell, at);
      this.slotReady[st.slot] = at + ROUND;
      this.insert({ at, kind: "pull", slot: st.slot, cell: st.cell, round: st.round });
      this.cursor = Math.max(this.cursor, at + ROUND);
    }
  }

  /** Add an event to the timeline, after any due at the same time. */
  private insert(ev: Ev): void {
    let k = this.queue.length;
    while (k > 0 && this.queue[k - 1]!.at > ev.at) k--;
    this.queue.splice(k, 0, ev);
  }

  /** A slot still showing a spool, or one flying to it. */
  private slotBusy(slot: number): boolean {
    return !!this.view.slots[slot] || this.flights.some((f) => f.slot === slot);
  }

  private finish(wait: number): void {
    const puzzle = this.s.puzzle;
    const { reward, heirloom } = this.collect(preparedFor(this.s, foundHeirlooms(this.game)));
    prepare(this.s, foundHeirlooms(this.game));
    this.party = { puzzle, reward, wait, t: -wait, burst: false, leaving: null };
    this.play = currentPlay(this.s);
    this.undoBtn = null;
    this.layout();
    // Pay now; the counters wait for the icons.
    const from = payFrom(this.frame, CARD_Y + 12);
    this.rewards.pay(reward, from.x, from.y, wait + 0.4);
    if (heirloom) this.heirloom(heirloom, wait + 0.4);
  }

  /**
   * Hand in the finished picture and set out the next: the order's pay, and
   * an heirloom's (noted in the logbook, not granted yet) if it was one. Both
   * ways of handing in go through here, so neither forgets the heirloom.
   */
  private collect(ready?: Prepared | null): { reward: Bundle; heirloom: { first: boolean; pay: Bundle } | null } {
    const heirloom = takeHeirloom(this.game, "croft", this.s.puzzle.motif, this.s.stage);
    return { reward: finishPuzzle(this.s, ready, foundHeirlooms(this.game))!, heirloom };
  }

  /** A finished heirloom shows: its label, and its extra cloth flies in once the picture has. */
  private heirloom(h: { first: boolean; pay: Bundle }, delay: number): void {
    const first = h.first;
    const x = this.board.cx;
    const y = Math.round(this.board.h * 0.45);
    const s = this.toScreen({ x, y });
    this.rewards.pay(h.pay, s.x, s.y, delay + 0.3, false);
    this.findLabel.say(first ? t("A new heirloom for the logbook!") : t("An heirloom of the cove!"), s.x, s.y - 12, delay);
  }

  /** Move on from a finished picture: it slides away and the next one comes in. */
  private next(): void {
    const p = this.party;
    if (!p || p.leaving !== null) return;
    p.leaving = p.t;
    this.layout();
  }

  /** Drop all pending animation and show the real state. */
  private snap(): void {
    this.queue = [];
    this.flights = [];
    this.strands = [];
    this.cursor = this.now;
    this.pullAt.clear();
    this.slotReady = [];
    this.pulled.clear();
    this.view = this.freshView();
    this.stuckShownAt = null;
  }

  private doUndo(): void {
    if (this.party) return;
    if (this.s.moves.length === 0) return this.refuse(t("Nothing to undo"));
    const play = undo(this.s);
    if (!play) return this.refuse(t("No undos left - start again?"));
    this.play = play;
    audio.sfx("undo");
    this.snap();
    this.syncUndoLabel();
    this.persist();
  }

  private doRestart(): void {
    if (this.party || this.s.moves.length === 0) return;
    this.play = restart(this.s);
    audio.sfx("slide");
    this.snap();
    // The picture is knitted back up: a quick ripple of sparkle over it.
    const geo = this.geo();
    for (let k = 0; k < 14; k++) {
      const i = Math.floor(rand(0, geo.n * geo.n));
      const c = this.cellCenter(i, geo);
      this.fx.add({ x: c.x, y: c.y, vx: rand(-8, 8), vy: rand(-16, -6), life: 0.35, twinkle: true, color: pickOne(["6", "g"]) });
    }
    this.game.toasts.show(t("Fresh start - {n} undos", { n: UNDOS }));
    this.syncUndoLabel();
    this.persist();
  }

  // ---- effects ----

  private celebrate(p: Party): void {
    audio.sfx("win");
    const geo = this.geo();
    const colors = [...new Set(p.puzzle.rows.join(""))] as PaletteKey[];
    // Fluff in the picture's own colours, from the empty frame.
    for (let k = 0; k < 30; k++) {
      this.fx.add({
        x: geo.px + rand(0, geo.size), y: geo.py + rand(0, geo.size), vx: rand(-30, 30), vy: rand(-70, -20), g: 90,
        drag: 0.3, life: rand(0.7, 1.2), color: pickOne(colors), size: 2,
      });
    }
    this.shake = 0.06;
  }

  /** Spools that have arrived by `t` settle in their slots, once those are free. */
  private land(t: number): void {
    this.flights = this.flights.filter((f) => {
      if (f.t0 + FLY > t || this.view.slots[f.slot]) return true;
      this.view.slots[f.slot] = { ...f.spool };
      audio.sfx("drop");
      return false;
    });
  }

  /** Run the timeline's events that are due. */
  private runEvents(): void {
    const geo = this.geo();
    let ticked = -1;
    while (this.queue.length > 0 && this.queue[0]!.at <= this.now) {
      const ev = this.queue.shift()!;
      this.land(ev.at);
      if (ev.kind === "pull") {
        const c = this.view.grid[ev.cell];
        this.view.grid[ev.cell] = null;
        this.pullAt.delete(ev.cell);
        const sp = this.view.slots[ev.slot];
        if (sp && sp.got < sp.n) sp.got++;
        this.pulled.set(ev.cell, this.now);
        if (c) this.strands.push({ from: this.cellCenter(ev.cell, geo), slot: ev.slot, c, t: 0 });
        // One soft tick per round, climbing as a spool keeps pulling.
        if (ev.round !== ticked) {
          ticked = ev.round;
          audio.sfx("tick", Math.min(6, Math.floor(ev.round / 2)));
        }
      } else {
        const sp = this.view.slots[ev.slot];
        this.view.slots[ev.slot] = null;
        if (sp) {
          sp.got = sp.n;
          this.leavers.push({ from: this.slotSpool(ev.slot, geo), spool: sp, t: 0 });
          audio.sfx("match", 3);
        }
      }
    }
    this.land(this.now);
  }

  // ---- frame ----

  update(dt: number): void {
    this.calm.tick(dt);
    this.time = this.calm.t;
    this.now += dt;
    this.enterT += dt;
    this.cardT += dt;
    this.shake = Math.max(0, this.shake - dt);
    for (const [k, v] of this.pulled) if (this.now - v > 0.2) this.pulled.delete(k);
    this.runEvents();

    for (const s of this.strands) s.t += dt / STRAND;
    this.strands = this.strands.filter((s) => s.t < 1);
    for (const l of this.leavers) l.t += dt;
    this.leavers = this.leavers.filter((l) => l.t < 0.6);

    if (this.stuckShown()) {
      if (this.stuckShownAt === null) {
        this.stuckShownAt = this.now;
        audio.sfx("invalid");
      }
    } else this.stuckShownAt = null;

    const p = this.party;
    if (p) {
      const before = p.t;
      p.t += dt;
      if (!p.burst && p.t >= 0) {
        p.burst = true;
        this.celebrate(p);
      }
      if (before < 0.8 && p.t >= 0.8) this.layout();
      if (p.leaving !== null && p.t >= p.leaving + SLIDE_OUT) {
        // The next picture slides in.
        this.party = null;
        this.play = currentPlay(this.s);
        this.snap();
        this.leavers = [];
        this.shifts = [];
        this.enterT = 0;
        this.cardT = 0;
        this.layout();
      }
    }

    this.findLabel.update(dt);
    this.rewards.update(dt);
    // Fluff drifting off the picture while yarn is being pulled.
    if (this.strands.length > 0 && chance(dt * 6)) {
      const s = pickOne(this.strands);
      this.fx.add({ x: s.from.x, y: s.from.y, vx: rand(-6, 6), vy: rand(-10, -4), drag: 0.2, life: rand(0.4, 0.7), color: LIGHT[s.c] });
    }
    this.fx.update(dt, this.time);
    this.critters.update(dt);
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
      this.critters.draw(bg);
      const off = this.boardOffset();
      if (off) {
        bg.ctx.save();
        bg.ctx.translate(off, 0);
      }
      this.drawPicture(bg);
      this.drawWinder(bg);
      this.drawBasket(bg);
      this.drawMoving(bg);
      if (off) bg.ctx.restore();
      this.fx.draw(bg);
    });
    this.rewards.drawIcons(g);
    if (sh) g.ctx.restore();
    this.rewards.drawTopBar(g, msg("Wool Croft"), "g");
    this.drawInfo(g);
    if (this.stuckShown()) this.drawStuck(g);
    this.rewards.drawFloaters(g);
    this.findLabel.draw(g, this.frame.play.x + 2, g.w - 2);
    this.ui.draw(g);
  }

  /** Horizontal offset of the board for sliding in and out. */
  private boardOffset(): number {
    const p = this.party;
    // Far enough to leave the screen: 200 px upright, the screen's width on its side.
    const away = this.board.landscape ? this.board.w : 200;
    if (p && p.leaving !== null) return -Math.round(easeInQuad(clamp01((p.t - p.leaving) / SLIDE_OUT)) * away);
    if (this.enterT < SLIDE_IN) return Math.round((1 - easeOutQuad(clamp01(this.enterT / SLIDE_IN))) * away);
    return 0;
  }

  /** Limewashed walls under a beam, the hearth and spinning wheel, and floorboards; painted once per layout. */
  private backLayer = new Layer();

  private drawBackdrop(g: Gfx): void {
    const geo = this.geo();
    const win = this.windowRect(g);
    this.backLayer.draw(g, `${geo.colX.join()}|${geo.slotY}|${win ? `${win.y},${win.h}` : ""}`, (lg) => this.paintCroft(lg, geo, win));
    if (win) this.drawWindow(g, win);
    if (!this.board.landscape) this.drawProps(g);
  }

  /** Where the croft window goes, if tall screens leave room for it above the picture. */
  private windowRect(g: Gfx): Rect | null {
    const geo = this.geo();
    const top = CARD_Y + CARD_H + 14;
    const room = geo.fy - 10 - top;
    if (room < 40 || this.board.landscape) return null;
    const h = Math.min(70, room);
    const w = Math.min(110, Math.round(h * 1.5));
    return { x: Math.round((g.w - w) / 2), y: top + Math.round((room - h) / 2), w, h };
  }

  /**
   * Limewashed walls under a ceiling beam: fresher and older patches, rubble
   * stone showing through, the hearth glowing on the left and a spinning
   * wheel on the right where the basket leaves room, hanks of wool on pegs,
   * and dark floorboards under it all. The fire and the window light the
   * room; the far corner sinks into shade.
   */
  private paintCroft(g: Gfx, geo: Geo, win: Rect | null): void {
    const { w, h } = g;
    const fy = this.board.landscape ? h - SIDE_FLOOR : h - BOTTOM - 4;
    const top = 22;
    g.clear("s");
    limewash(g, top, fy, 3, stonePatch);
    // Rubble showing low down, where boots and brooms have worn the wash away.
    for (let k = 0; k < 4; k++) {
      const hsh = hash2(k, 47);
      stonePatch(g, hsh % (w - 12), fy - 10 - ((hsh >>> 8) % 20), 10 + ((hsh >>> 4) % 6), 7);
    }
    const left = geo.colX[0]! - 6;
    const right = w - (geo.colX[geo.colX.length - 1]! + COL_W + 6);
    // (In landscape the left corner is behind the side column.)
    const hearth = left >= 30 && !this.board.landscape ? Math.min(left - 2, 40) : 0;
    const wheel = right >= 32;
    // Pegs beside the basket with hanks of yarn hung to dry, over the wheel.
    if (right >= 22) {
      const x0 = w - right + 4;
      const py = geo.colY - 2;
      boardShadow(g, x0, py, right - 4, 2, 2, 0.25);
      timber(g, x0, py, right - 4, 2, 11, false);
      const hanks: PaletteKey[][] = [["k", "j"], ["4", "3"], ["q", "o"]];
      for (let k = 0, x = x0 + 4; x + 6 < w && k < 3; k++, x += 11) hank(g, x, py + 2, hanks[k]!);
    }
    if (hearth) this.paintHearth(g, hearth, fy, top);
    if (wheel) spinningWheel(g, w - right + Math.round((right - 30) / 2) + 2, fy);
    // The light: the window's daylight (or the sky off the top left), and the fire.
    const px = this.board.play.x;
    const sun = win ? { x: win.x + win.w / 2, y: win.y + win.h } : { x: px - 10, y: top };
    const fire = hearth ? { x: Math.round(hearth / 2) - 2, y: fy - 8 } : { x: px - 20, y: fy - 10 };
    const reach = Math.hypot(w, fy - top);
    lightMap(g, 0, top, w, fy - top, ROOM_LIGHT, (x, y) =>
      0.9 + 3 * falloff(x, y, sun.x, sun.y, reach * 0.9, 1.1) + (hearth ? 3 : 1.8) * falloff(x, y, fire.x, fire.y, 90, 0.8)
      // On its side the screen shows no window, only the sun through it on the wall.
      + (this.board.landscape ? 2 * panes(x, y, w - 104, top + 8, 62, 52, 3, 2, 0.4) : 0));
    if (win) sunbeam(g, win.x + 6, win.y + win.h + 6, win.w - 12, Math.min(fy - win.y - win.h - 6, 120), 0.5, "f", 0.12);
    lightPool(g, fire.x, fire.y, hearth ? 70 : 44, "h", 0.09);
    lightPool(g, fire.x, fire.y, hearth ? 34 : 20, "h", 0.06);
    ceilingShade(g, top, 6);
    floorShade(g, fy, 6);
    edgeShade(g, top, fy - top);
    // A ceiling beam under the top bar, with its shadow on the wall.
    g.rectA(0, 23, w, 3, "0", 0.3);
    g.rectA(0, 26, w, 2, "0", 0.14);
    timber(g, 0, 18, w, 5, 2, false);
    // Floorboards under the basket, dark enough for the status line to read on.
    floorboards(g, fy - 1, 13); // a row up, so the numbers under the columns stand wholly on them
    // The wall's shade along the boards, and the firelight spilling across them.
    g.rectA(0, fy + 2, w, 3, "0", 0.3);
    if (hearth) {
      g.rectA(0, fy + 2, hearth + 24, 2, "h", 0.3);
      g.rectA(0, fy + 4, hearth + 10, 2, "h", 0.18);
    }
  }

  /**
   * The hearth in the left corner, `hw` wide: a limewashed chimney breast up
   * to the beam, a stone surround, a timber mantel with a candle and a jar of buttons, and a peat
   * fire under a kettle in the dark of the opening.
   */
  private paintHearth(g: Gfx, hw: number, fy: number, top: number): void {
    const mantel = fy - 30;
    // The chimney breast, limewashed like the walls and standing proud of
    // them: lit down its face, its shadow on the wall beside it.
    g.rectA(hw, top, 3, fy - top, "0", 0.3);
    g.rectA(hw + 3, top, 2, fy - top, "0", 0.14);
    g.rect(hw - 1, top, 1, fy - top, "r");
    g.rect(hw - 2, top, 1, fy - top, "s");
    g.rectA(0, top, hw - 2, fy - top, "f", 0.18);
    for (let k = 0; k < 8; k++) {
      const hsh = hash2(k, 61);
      g.rect(hsh % Math.max(1, hw - 8), top + ((hsh >>> 8) % Math.max(1, mantel - top)), 3 + ((hsh >>> 4) % 4), 1, "r");
    }
    // Soot rising above the mantel.
    g.rectA(0, mantel - 14, hw - 6, 6, "9", 0.12);
    g.rectA(0, mantel - 8, hw - 4, 8, "9", 0.2);
    // A surround of rough stone round the opening.
    stonePatch(g, -2, mantel + 3, hw + 1, fy - mantel - 3);
    // The opening: soot-black, warmer near the fire.
    const ow = hw - 8;
    const oy = mantel + 4;
    g.rect(0, oy, ow + 1, fy - oy, "0");
    g.rect(0, oy + 1, ow, fy - oy - 1, "1");
    g.rect(0, fy - 8, ow, 8, "a");
    g.rectA(0, fy - 12, ow, 4, "h", 0.25);
    // Peat and a log, and the flames over them.
    g.rect(2, fy - 4, ow - 4, 3, "0");
    g.rect(3, fy - 4, ow - 6, 2, "b");
    g.rect(4, fy - 4, ow - 9, 1, "c");
    const fx = Math.round(ow / 2);
    for (const [dx, fh, c] of [[-4, 6, "h"], [-2, 9, "h"], [0, 11, "g"], [2, 8, "h"], [4, 5, "h"], [-1, 7, "g"], [1, 5, "f"]] as const) {
      g.rect(fx + dx - 1, fy - 4 - fh, 2, fh, c);
    }
    g.pixel(fx, fy - 15, "g");
    // The kettle on its crane over the fire.
    g.rect(fx + 1, oy + 1, 1, 6, "t");
    g.rect(fx - 4, oy + 7, 10, 7, "0");
    g.rect(fx - 3, oy + 8, 8, 5, "9");
    g.rect(fx - 3, oy + 8, 8, 1, "8");
    g.rect(fx + 6, oy + 9, 2, 1, "0");
    // The mantel beam and what stands on it.
    g.rectA(2, mantel + 4, hw + 2, 2, "0", 0.3);
    timber(g, 0, mantel, hw + 3, 4, 13, false);
    g.rect(4, mantel - 7, 3, 7, "0");
    g.rect(5, mantel - 6, 1, 6, "f");
    g.pixel(5, mantel - 8, "g");
    g.rect(hw - 11, mantel - 6, 6, 6, "0");
    g.rect(hw - 10, mantel - 5, 4, 5, "5");
    g.pixel(hw - 9, mantel - 3, "k");
    g.pixel(hw - 8, mantel - 2, "g");
    g.pixel(hw - 10, mantel - 5, "6");
    g.rect(hw - 11, mantel - 7, 6, 1, "c");
  }

  /** The croft window, looking out on the headland and its sheep, where tall screens leave room. */
  private drawWindow(g: Gfx, r: Rect): void {
    const { x, y, w, h } = r;
    // Deep stone reveal and a wooden frame.
    g.rectA(x + w + 4, y - 1, 3, h + 8, "0", 0.25);
    // The frame and the view out are opaque and only change with the window's size: painted once.
    spoolStamps.draw(g, `window${w}x${h}`, x - 4, y - 4, w + 8, h + 8, (g, l, t) => {
      const x = l + 4;
      const y = t + 4;
      g.rect(x - 4, y - 4, w + 8, h + 8, "7");
      g.rect(x - 4, y - 4, w + 8, 1, "6");
      g.rect(x - 1, y - 1, w + 2, h + 2, "0");
      // Sky, a far sea line and the grassy headland.
      const ground = y + Math.round(h * 0.55);
      g.rect(x, y, w, ground - y, "5");
      g.rect(x, y, w, Math.round(h * 0.2), "4");
      g.rect(x, ground - 5, w, 3, "3");
      for (let i = 0; i < w; i++) {
        const hill = ground - 2 + Math.round(Math.sin((i + 7) / 13) * 2);
        g.rect(x + i, hill, 1, y + h - hill, "o");
        if ((i * 7) % 11 === 0) g.pixel(x + i, hill, "p");
      }
    });
    const ground = y + Math.round(h * 0.55);
    // Sheep grazing, wandering slowly.
    for (const s of this.sheep) {
      const span = w - 10;
      const pos = (s.x + this.time * 0.004 * s.dir + 10) % 1;
      const sx = x + 3 + Math.round(pos * span);
      const sy = ground + 4 + Math.round(((s.ph * 13) % 1) * (h * 0.45 - 10));
      const bob = Math.sin(this.time * 0.7 + s.ph) > 0.6 ? 1 : 0;
      g.rect(sx, sy, 5, 3, "6");
      g.rect(sx, sy + 2, 5, 1, "7");
      g.rect(s.dir > 0 ? sx + 5 : sx - 1, sy + bob, 1, 2, "0");
      g.pixel(sx + 1, sy + 3, "0");
      g.pixel(sx + 3, sy + 3, "0");
    }
    // A cloud.
    const cx = x + Math.round(((this.time * 1.2) % (w + 30)) - 20);
    for (const [ox, oy, cw] of [[0, 2, 14], [3, 0, 7], [8, 1, 5]] as const) {
      const l = Math.max(x, cx + ox);
      const r = Math.min(x + w, cx + ox + cw);
      if (r > l) g.rect(l, y + 5 + oy, r - l, 3 - (oy > 0 ? 1 : 0), "6");
    }
    // Mullion, transom and the sill, over the view.
    spoolStamps.draw(g, `mullion${w}x${h}`, x - 6, y, w + 12, h + 6, (g, l, y) => {
      const x = l + 6;
      g.rect(x + Math.floor(w / 2), y, 2, h, "b");
      g.rect(x, y + Math.floor(h / 2) - 6, w, 2, "b");
      g.rect(x - 6, y + h + 3, w + 12, 3, "0");
      g.rect(x - 5, y + h + 3, w + 10, 1, "e");
      g.rect(x - 5, y + h + 4, w + 10, 1, "d");
    });
  }

  /** A stool beside the basket, where the screen is wide enough but too narrow for the hearth. */
  private drawProps(g: Gfx): void {
    const geo = this.geo();
    const fy = g.h - BOTTOM - 4;
    const left = geo.colX[0]! - 6;
    // Where there is room for the hearth, it stands there instead.
    if (left >= 22 && left < 30) {
      g.ellipse(left - 10, fy + 1, 8, 1.5, "0", 0.25);
      g.sprite("cr_stool", left - 18, fy - 8);
    }
  }

  private drawCard(g: Gfx): void {
    const p = this.party;
    const { x, w, h } = this.frame.card;
    let y = this.frame.card.y;
    const pz = this.view.puzzle;
    const thanks = !!p && p.t >= 0;
    if (p && thanks) {
      y -= cardHop(p.t);
      if (p.leaving !== null) y -= cardAway(p.t - p.leaving, SLIDE_OUT);
    } else {
      y -= cardDrop(this.cardT);
    }
    cardPanel(g, x, y, w, h, thanks);
    if (thanks) {
      cardThanks(g, x, y + 4, pz.patron, t("Good as new yarn, thank you!"), w, h);
      return;
    }
    if (isTallCard(h)) {
      // Landscape: whose it is beside the sign, the garment and its pattern under it, the payment along the foot.
      g.sprite("cr_sign", x + 3, y + 4);
      g.text(t("{name}'s old", { name: pz.patron }), x + 22, y + 8, "a");
      upTo(wrapText(`${t(pz.garment)} ${t("with {pattern}", { pattern: t(pz.name) })}`, w - 10), 3)
        .forEach((l, k) => g.text(l, x + 5, y + 22 + k * 9, "c"));
      cardPay(g, x + w, y, h, pz.reward, () => 0, undefined, w);
      return;
    }
    g.sprite("cr_sign", x + 3, y + 7);
    const tx = x + 22;
    // Left of the payment, the name darker than the rest.
    orderLines(pz.patron, pz.garment, pz.name, w - 22 - 34).forEach((l, k) => g.text(l, tx, y + 3 + k * 9, "c"));
    g.text(t("{name}'s old", { name: pz.patron }), tx, y + 3, "a");
    cardPay(g, x + w, y, h, pz.reward, (n, k) => (n === 1 ? 11 : 6 + k * 10));
  }

  private drawPicture(g: Gfx): void {
    const geo = this.geo();
    const { fx, fy, fw, fh, px, py, n, cell, size } = geo;
    // The frame hangs on the wall: its shadow falls down and to the right.
    g.rectA(fx + 3, fy + 3, fw, fh, "0", 0.3);
    g.rectA(fx + 5, fy + 5, fw, fh, "0", 0.12);
    // Dark oak with pegged corners, lit on its top and left edges.
    g.rect(fx, fy, fw, fh, "0");
    g.rect(fx + 1, fy + 1, fw - 2, fh - 2, "c");
    g.rect(fx + 1, fy + 1, fw - 2, 1, "e");
    g.rect(fx + 1, fy + 1, 1, fh - 2, "e");
    g.rect(fx + 2, fy + 2, fw - 4, 1, "d");
    g.rect(fx + 2, fy + 2, 1, fh - 4, "d");
    g.rect(fx + 1, fy + fh - 2, fw - 2, 1, "b");
    g.rect(fx + fw - 2, fy + 1, 1, fh - 2, "b");
    for (const [cx, cy] of [[fx + 1, fy + 1], [fx + fw - 3, fy + 1], [fx + 1, fy + fh - 3], [fx + fw - 3, fy + fh - 3]] as const) g.rect(cx, cy, 2, 2, "a");
    // Behind the knitting: the dark of the empty frame, with a faint weave.
    g.rect(px - 1, py - 1, size + 2, size + 2, "0");
    g.rect(px, py, size, size, "a");
    for (let k = 2; k < size; k += 4) g.rect(px, py + k, size, 1, "b");
    const grid = this.view.grid;
    const marks = colourBlindOn() ? marksOf(this.view.puzzle) : null;
    for (let i = 0; i < n * n; i++) {
      const c = grid[i];
      const x = px + (i % n) * cell;
      const y = py + Math.floor(i / n) * cell;
      if (!c) {
        // A white flash where a stitch was just pulled.
        const at = this.pulled.get(i);
        if (at !== undefined && this.now - at < 0.08) g.rect(x, y, cell, cell, "6");
        continue;
      }
      const mark = marks?.get(c) ?? null;
      if (Layer.enabled) g.ctx.drawImage(stitchImage(c, cell, mark), x, y);
      else paintStitch(g, x, y, cell, c, mark);
    }
    const p = this.party;
    if (p && p.t >= 0) {
      this.drawHarvest(g, geo, p);
      this.drawBanner(g, geo, p);
    }
  }

  /** The yarn the picture was made of, one ball per colour, popping into the empty frame one after another. */
  private drawHarvest(g: Gfx, geo: Geo, p: Party): void {
    const counts = new Map<string, number>();
    for (const ch of p.puzzle.rows.join("")) counts.set(ch, (counts.get(ch) ?? 0) + 1);
    const balls = [...counts.entries()].sort((a, b) => b[1] - a[1]).map(([c]) => c as PaletteKey);
    // Rows of four, wider for many colours so they stay within three rows.
    const per = Math.min(balls.length, Math.max(4, Math.ceil(balls.length / 3)));
    const gap = 22;
    const cx = geo.px + geo.size / 2;
    const top = geo.py + Math.round(geo.size / 2) + 16;
    balls.forEach((c, k) => {
      const t = p.t - 0.2 - k * 0.12;
      if (t <= 0) return;
      const row = Math.floor(k / per);
      const inRow = Math.min(per, balls.length - row * per);
      const x = Math.round(cx - ((inRow - 1) * gap) / 2 + (k % per) * gap);
      const y = top + row * 20;
      const s = easeOutBack(clamp01(t / 0.3));
      g.ellipse(x + 1, y + 9, 7, 1.5, "0", 0.3);
      g.sprite(ballSprite(c), x, y, { center: true, sx: s, sy: s });
    });
  }

  /** After the last stitch, the picture's name on a ribbon across the empty frame. */
  private drawBanner(g: Gfx, geo: Geo, p: Party): void {
    const k = clamp01(p.t / 0.35);
    const text = t("{pattern}, unravelled!", { pattern: capitalize(t(p.puzzle.name)) });
    const short = textWidth(text) + 12 > g.w - 8 ? t("All unravelled!") : text;
    const w = textWidth(short) + 12;
    const x = Math.round(Math.max(4, Math.min(g.w - 4 - w, geo.px + geo.size / 2 - w / 2)));
    const y = geo.py + Math.round(geo.size / 2) - 6 - Math.round((1 - easeOutBack(k)) * 6);
    g.rect(x - 3, y + 3, 5, 8, "0");
    g.rect(x - 2, y + 4, 3, 6, "j");
    g.rect(x + w - 2, y + 3, 5, 8, "0");
    g.rect(x + w - 1, y + 4, 3, 6, "j");
    g.panel(x, y, w, 13, "i", "0", "k");
    g.text(short, x + w / 2, y + 3, "6", { align: "center", shadow: "j" });
  }

  /** The colour-blind mark of wool `c` in the picture on show, or null with the mode off. */
  private markOf(c: PaletteKey): number | null {
    return colourBlindOn() ? (marksOf(this.view.puzzle).get(c) ?? null) : null;
  }

  /** The winder: a wooden rail with a peg per slot. */
  private drawWinder(g: Gfx): void {
    const geo = this.geo();
    const { slotX, slotY } = geo;
    const x0 = slotX[0]! - 5;
    const x1 = slotX[slotX.length - 1]! + SLOT_W + 5;
    g.rectA(x0 + 3, slotY - 1, x1 - x0, SLOT_H + 4, "0", 0.25);
    g.panel(x0, slotY - 3, x1 - x0, SLOT_H + 4, "c", "0", "e");
    g.rect(x0 + 1, slotY + SLOT_H - 1, x1 - x0 - 2, 1, "b");
    for (let gx = x0 + 3; gx < x1 - 6; gx += 9) g.rect(gx, slotY - 1 + (gx % 3), 4, 1, "b");
    slotX.forEach((sx, k) => {
      // A recess with a peg, in shade under its top and left lip; the spool sits on the peg.
      g.rect(sx, slotY, SLOT_W, SLOT_H - 2, "b");
      g.rect(sx, slotY, SLOT_W, 2, "a");
      g.rect(sx, slotY, 1, SLOT_H - 2, "a");
      g.rect(sx + 1, slotY + SLOT_H - 3, SLOT_W - 1, 1, "c");
      const pegX = sx + Math.floor(SLOT_W / 2) - 1;
      g.rect(pegX, slotY + 6, 2, SLOT_H - 10, "a");
      const sp = this.view.slots[k];
      if (!sp) return;
      const pos = this.slotSpool(k, geo);
      // A full-ish spool wobbles as it turns.
      const turning = this.strands.some((s) => s.slot === k);
      const dy = turning && Math.floor(this.now * 20) % 2 === 0 ? -1 : 0;
      drawSpool(g, pos.x, pos.y + dy, sp.c, sp.got / sp.n, String(sp.n - sp.got), this.markOf(sp.c));
    });
  }

  private drawBasket(g: Gfx): void {
    const geo = this.geo();
    const pz = this.view.puzzle;
    // The basket: a long wicker tray behind the columns.
    const x0 = geo.colX[0]! - 6;
    const x1 = geo.colX[geo.colX.length - 1]! + COL_W + 6;
    const y0 = geo.colY - 4;
    g.rectA(x0 + 3, y0 + 3, x1 - x0, BASKET_H, "0", 0.3);
    // The basket is opaque and only changes with its length: painted once.
    const bw = x1 - x0;
    spoolStamps.draw(g, `basket${bw}`, x0, y0, bw, BASKET_H, (g, x0, y0) => {
      const x1 = x0 + bw;
      g.rect(x0, y0, x1 - x0, BASKET_H, "0");
      g.rect(x0 + 1, y0 + 1, x1 - x0 - 2, BASKET_H - 2, "b");
      // Wicker: rows of withies passing over and under the stakes, lit on top.
      for (let row = 0, y = y0 + 2; y < y0 + BASKET_H - 3; row++, y += 3) {
        for (let x = x0 + 1 + (row % 2) * 3; x < x1 - 2; x += 6) {
          const ww = Math.min(4, x1 - 2 - x);
          g.rect(x, y, ww, 1, "d");
          g.rect(x, y + 1, ww, 1, "c");
        }
      }
      // A thick rolled rim, lit along the top.
      g.rect(x0, y0, x1 - x0, 3, "0");
      g.rect(x0 + 1, y0, x1 - x0 - 2, 1, "e");
      g.rect(x0 + 1, y0 + 1, x1 - x0 - 2, 1, "d");
    });
    pz.columns.forEach((col, k) => {
      const taken = this.view.taken[k]!;
      const left = col.length - taken;
      // A shaken column when tapped in vain.
      const rf = this.refused;
      const dx = rf && rf.col === k && this.now - rf.t < 0.3 ? Math.round(Math.sin((this.now - rf.t) * 50) * 1.5) : 0;
      // Spools behind move up a place after one is taken.
      const since = this.now - (this.shifts[k] ?? -10);
      const lift = since < SHIFT ? Math.round((1 - easeOutQuad(since / SHIFT)) * PITCH) : 0;
      const cx = geo.colX[k]!;
      g.rect(cx + 1, geo.colY - 2, COL_W - 2, BASKET_H - 5, "a");
      for (let d = Math.min(VISIBLE, left) - 1; d >= 0; d--) {
        const sp = col[taken + d]!;
        const pos = this.colSpool(k, d, geo);
        // The spool coming into view from the back pops in once there is room.
        if (pos.y + lift + SPOOL_H > geo.colY + PITCH * VISIBLE - 1) continue;
        drawSpool(g, pos.x + dx, pos.y + lift, sp.c, 0, String(sp.n), this.markOf(sp.c), d);
      }
      // More hidden at the back.
      const hidden = left - VISIBLE;
      // Just under the winder's foot, not on it: on its side on the floorboards.
      const hy = this.board.landscape ? this.board.h - SIDE_FLOOR + 3 : geo.colY + PITCH * VISIBLE + 4;
      if (hidden > 0) g.text(`+${hidden}`, cx + COL_W / 2, hy, "f", { align: "center", shadow: "0" });
    });
  }

  /** Spools in flight, yarn strands, and full spools leaving. */
  private drawMoving(g: Gfx): void {
    const geo = this.geo();
    for (const f of this.flights) {
      const t = clamp01((this.now - f.t0) / FLY);
      const to = this.slotSpool(f.slot, geo);
      // Waiting for the slot: hover just above it.
      if (t >= 1 && this.view.slots[f.slot]) to.y -= 6;
      const x = lerp(f.from.x, to.x, easeInOut(t));
      const y = lerp(f.from.y, to.y, easeInOut(t)) - Math.sin(t * Math.PI) * 8;
      drawSpool(g, Math.round(x), Math.round(y), f.spool.c, 0, String(f.spool.n), this.markOf(f.spool.c));
    }
    for (const s of this.strands) {
      const to = this.slotSpool(s.slot, geo);
      const tx = to.x + SPOOL_W / 2;
      const ty = to.y + SPOOL_H / 2;
      const t = easeInQuad(clamp01(s.t));
      // A short wiggly length of yarn.
      for (let k = 0; k < 3; k++) {
        const tt = Math.max(0, t - k * 0.06);
        const x = lerp(s.from.x, tx, tt) + Math.sin(tt * 9 + k) * 2;
        const y = lerp(s.from.y, ty, tt) - Math.sin(tt * Math.PI) * 10;
        g.rect(Math.round(x), Math.round(y), 2, 1, k === 0 ? LIGHT[s.c] : s.c);
      }
    }
    for (const l of this.leavers) {
      // A hop up and off to the right, shrinking into a ball of yarn.
      const t = clamp01(l.t / 0.6);
      const x = l.from.x + Math.round(easeInQuad(t) * 50);
      const y = l.from.y - Math.round(Math.sin(t * Math.PI) * 14);
      if (t < 0.5) drawSpool(g, x, y, l.spool.c, 1, null, this.markOf(l.spool.c));
      else {
        const r = 4;
        g.ellipse(x + 7, y + 10, r, r, "0");
        g.ellipse(x + 7, y + 10, r - 1, r - 1, l.spool.c);
        g.pixel(x + 5, y + 8, LIGHT[l.spool.c]);
      }
    }
  }

  private drawStuck(g: Gfx): void {
    const k = this.now - (this.stuckShownAt ?? this.now);
    // A short pause first, so the last spool is seen landing.
    if (k < 0.25) return;
    const w = 136;
    const h = 46;
    const x = Math.round(this.frame.cx - w / 2);
    const y = this.stuckY;
    g.rectA(0, 0, g.w, g.h, "0", 0.25 * clamp01((k - 0.25) / 0.3));
    drawPaper(g, x, y, w, h);
    g.text(t("The winder is full"), x + w / 2, y + 6, "a", { align: "center" });
    g.text(t("and nothing on it can wind"), x + w / 2, y + 15, "c", { align: "center" });
    this.stuckUi.draw(g);
  }

  private drawInfo(g: Gfx): void {
    const y = g.h - 32;
    const p = this.party;
    let text: string;
    if (p) text = p.t >= 0 ? t("Ready for the loom!") : "";
    else if (this.s.solved === 0 && this.s.moves.length === 0) text = t("Tap a spool to wind its colour");
    else if (this.s.solved < 2 && this.play.slots.some((s) => s && s.got < s.n) && this.settled()) text = t("Spools wait till their colour is free");
    else if (this.s.solved < 3 && this.s.moves.length < 3) text = t("Yarn comes off from the edge in");
    else text = t("Picture {n}", { n: this.s.solved + 1 });
    drawInfo(g, this.frame, text, y, p ? 1 : this.buttonLabels());
  }
}

/** Light over the croft: ink in the far shade, nothing mid-room, a pale wash by the window and fire. */
const ROOM_LIGHT: readonly Wash[] = [["0", 0.52], ["0", 0.38], ["0", 0.24], ["0", 0.1], ["0", 0], ["f", 0.18], ["f", 0.3]];

/** A hank of yarn hung from a peg at (x, y): a twisted loop in two tones. */
function hank(g: Gfx, x: number, y: number, [lit, dark]: PaletteKey[]): void {
  g.rect(x + 2, y, 1, 2, "a");
  g.rectA(x + 4, y + 3, 3, 15, "0", 0.25);
  g.rect(x, y + 2, 6, 15, "0");
  g.rect(x + 1, y + 3, 4, 13, dark!);
  for (let t = 0; t < 13; t += 3) g.rect(x + 1 + (t % 2), y + 3 + t, 2, 2, lit!);
  g.rect(x + 1, y + 12, 4, 1, "f");
}

/** A spinning wheel 30 px wide standing on the floor at `base`, a fleece on its distaff. */
function spinningWheel(g: Gfx, x: number, base: number): void {
  footShadow(g, x + 16, base, 16, 0.35);
  const cx = x + 18;
  const cy = base - 17;
  // Legs and the slanted bench.
  for (const [lx, top] of [[x + 3, base - 10], [x + 26, base - 9], [x + 15, base - 7]] as const) {
    g.rect(lx, top, 2, base - top, "0");
    g.pixel(lx, top + 1, "c");
  }
  g.rect(x, base - 11, 30, 3, "0");
  g.rect(x + 1, base - 10, 28, 1, "d");
  // The wheel: an ink ring round a wooden rim, spokes to the hub.
  g.ellipse(cx, cy, 12, 12, "0");
  g.ellipse(cx, cy, 11, 11, "c");
  g.ellipse(cx, cy, 9, 9, "s");
  for (let k = 0; k < 8; k++) {
    const a = (k / 8) * Math.PI * 2;
    for (let r = 2; r < 9; r++) g.pixel(Math.round(cx + Math.cos(a) * r), Math.round(cy + Math.sin(a) * r), "b");
  }
  g.ellipse(cx, cy, 2, 2, "0");
  g.pixel(cx - 1, cy - 1, "d");
  g.rect(cx - 9, cy - 11, 6, 1, "d");
  // The distaff with a puff of fleece, and the flyer.
  g.rect(x + 4, base - 34, 1, 23, "b");
  g.ellipse(x + 4, base - 32, 4, 5, "0");
  g.ellipse(x + 4, base - 32, 3, 4, "6");
  g.pixel(x + 3, base - 34, "f");
  g.pixel(x + 5, base - 30, "7");
  g.rect(x + 2, base - 15, 6, 3, "0");
  g.rect(x + 3, base - 14, 4, 1, "k");
}
