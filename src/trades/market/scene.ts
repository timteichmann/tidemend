// SPDX-FileCopyrightText: 2026 Tim Teichmann
// SPDX-License-Identifier: AGPL-3.0-only
/**
 * Market Stall screen: a striped awning and the patron's order card on top,
 * the heap of goods tiles in the middle, the seven-slot tray and the helper
 * buttons below.
 *
 * Crates sit in the heap like tiles and fly into the right end of the tray,
 * where they shed an iron band per set sold and burst open when the last one
 * comes off. Heap items are numbered like the rules: tile i, crate k as ~k.
 *
 * The rules live in logic.ts and change instantly; everything here only
 * animates the result. The tray is drawn from its own list of entries so
 * tiles can fly in, slide aside and clear in their own time, tiles flying back
 * to the heap stay hidden until they land, and resource counters lag behind
 * until the reward icons arrive.
 */
import { boards, DAYLIGHT, PINE } from "../boards";
import { t, tn } from "../../engine/i18n";
import { msg } from "../../engine/i18n";
import type { Game } from "../../core/game";
import { audio } from "../../engine/audio";
import { type Bundle, type ResourceId } from "../../core/resources";
import type { Point, Rect } from "../../engine/display";
import { Critters, isTap } from "../../art/critters";
import { CalmClock, Particles, chance, clamp01, easeInQuad, easeOutBack, easeOutQuad, lerp, pickOne, rand, sway, wobble, shakeOffset } from "../../engine/fx";
import { bake, type Baked } from "../../engine/bake";
import { Gfx } from "../../engine/gfx";
import { Layer, Stamps } from "../../engine/layer";
import { textWidth, upTo, wrapText } from "../../engine/font";
import { edgeShade, lightMap, falloff } from "../backdrop";
import { tone, type PaletteKey } from "../../engine/palette";
import { Button, ButtonGroup, drawPaper, undoIcon } from "../../engine/ui";
import {
  GOODS, GW, MAX_Z, TIDY, TRAY_SLOTS, freeCrates, tidyPossible, freeTiles, newMarket, parseMarket, restart, shuffle, take, undo, type MarketState,
  type Spot,
} from "./logic";
import { GOOD_COLORS, goodSprite } from "./sprites";
import { loadTrade } from "../stage";
import { CALM, flyerPos, stepFlyers, type Arc } from "../rewards";
import { TradeScene } from "../tradeScene";
import { FindLabel } from "../rewards";
import { recordFind } from "../finds";
import { cardHeart, cardPanel, cardPay, cardThanks, isTallCard } from "../card";
import { MIN_PLAY, drawInfo, drawSide, footButtons, payFrom } from "../frame";

/** Tile face size (including the ink outline) and grid step; outlines of neighbours overlap. */
const FW = 21;
const FH = 23;
const STEP_X = 20;
const STEP_Y = 22;
/** Visible tile thickness, and how far each layer sits up-left of the one below. */
const THICK = 3;
const LAYER = 3;
const SLOT = 22;
/** The tray's rim left and right of its slots. */
const RIM = 5;
/** The dark floor along the bottom, under the status line and the buttons. */
const FOOT = 36;
const TOP_RESOURCES: ResourceId[] = ["goods"];

/** A tile (kind, or ~bands for a crate) travelling along an arc. */
interface TileFlyer extends Arc {
  kind: number;
  /** The tray entry this tile is flying into, if any. */
  entry?: TrayEntry;
  /** The same for a crate. */
  crate?: CrateEntry;
  /** Its size where it starts and where it lands: the heap's zoom, or 1 in the tray (see TradeScene.zoom). */
  s0: number;
  s1: number;
}

/** A flying tile's size now, growing or shrinking on its way between the heap and the tray. */
function flyerSize(f: TileFlyer): number {
  return lerp(f.s0, f.s1, clamp01(f.t));
}

/** A tile as shown in the tray. */
interface TrayEntry {
  uid: number;
  tile: number;
  round: number;
  kind: number;
  x: number;
  /** Still flying in: takes its space but isn't drawn yet. */
  arriving: boolean;
  squash?: number;
  /** Clearing animation time, once the triple is complete. */
  clear?: number;
  clearTo?: number;
}

/** A crate as shown in the tray, at the right end. */
interface CrateEntry {
  uid: number;
  crate: number;
  round: number;
  /** Iron bands shown; one comes off per set sold. */
  bands: number;
  x: number;
  arriving: boolean;
  squash?: number;
  /** Opening animation time, once the last band is off. */
  open?: number;
}

interface CardAnim {
  old: { patron: string; occasion: string; reward: Bundle };
  t: number;
}

/**
 * A crate's face: boards with dark seams in a lit frame, a diagonal brace,
 * and an iron band with rivets for each set still to sell.
 */
function paintCrateFace(g: Gfx, X: number, Y: number, w: number, h: number, bands: number, white: boolean): void {
  g.rect(X, Y, w, h, "0");
  if (white) {
    g.rect(X + 1, Y + 1, w - 2, h - 2, "6");
    return;
  }
  // Pale boards so crates stand out against the stall's dark back wall.
  g.rect(X + 1, Y + 1, w - 2, h - 2, "d");
  for (let k = 1; k < 4; k++) g.rect(X + Math.round((w * k) / 4), Y + 1, 1, h - 2, "c");
  g.rect(X + 1, Y + h - 3, w - 2, 2, "c");
  g.rect(X + w - 3, Y + 1, 2, h - 2, "c");
  g.rect(X + 1, Y + 1, w - 2, 2, "e");
  g.rect(X + 1, Y + 1, 2, h - 2, "e");
  g.rect(X + 1, Y + 1, w - 2, 1, "f");
  g.rect(X + 1, Y + 1, 1, h - 2, "f");
  if (w < 8 || h < 8) return;
  // The brace climbs from the bottom left corner to the top right one.
  const n = h - 6;
  for (let r = 0; r < n; r++) {
    const bx = X + 3 + Math.round((r * (w - 9)) / n);
    g.rect(bx, Y + h - 4 - r, 3, 1, "e");
    g.rect(bx + 3, Y + h - 4 - r, 1, 1, "c");
  }
  const at = bands >= 3 ? [0.24, 0.5, 0.76] : bands === 2 ? [0.33, 0.67] : bands === 1 ? [0.5] : [];
  for (const f of at) {
    const by = Y + Math.round(h * f) - 1;
    g.rect(X + 1, by - 1, w - 2, 1, "0");
    g.rect(X + 1, by, w - 2, 1, "v");
    g.rect(X + 1, by + 1, w - 2, 1, "u");
    g.rect(X + 1, by + 2, w - 2, 1, "t");
    g.rect(X + 3, by + 1, 1, 1, "6");
    g.rect(X + w - 4, by + 1, 1, 1, "6");
  }
}

/**
 * A tile's opaque body: the stacked edge, the face with its bevel, and the
 * good on it. A negative kind is a crate with ~kind bands.
 */
function paintTileBody(g: Gfx, X: number, Y: number, w: number, h: number, T: number, kind: number, side: boolean, face: boolean, white: boolean): void {
  const crate = kind < 0;
  if (side) {
    for (let k = 0; k <= T; k++) g.rect(X + k, Y + k, w, h, "0");
    for (let k = 1; k < T; k++) g.rect(X + k + 1, Y + k + 1, w - 2, h - 2, crate ? "c" : "d");
    g.rect(X + T, Y + h - 1, w - 1, 1, crate ? "b" : "c");
    g.rect(X + w - 1, Y + T, 1, h - 1, crate ? "b" : "c");
  }
  if (!face) return;
  if (crate) return paintCrateFace(g, X, Y, w, h, ~kind, white);
  g.rect(X, Y, w, h, "0");
  g.rect(X + 1, Y + 1, w - 2, h - 2, white ? "6" : "f");
  if (!white) {
    g.rect(X + 1, Y + 1, w - 2, 1, "6");
    g.rect(X + 1, Y + 1, 1, h - 2, "6");
    g.rect(X + 2, Y + h - 2, w - 3, 1, "e");
    g.rect(X + w - 2, Y + 2, 1, h - 3, "e");
    // Ivory: the light slides off the face towards the bottom right.
    if (w > 10 && h > 10) {
      g.fill(X + 2, Y + h - 5, w - 4, 3, tone("f", "e", 0.35));
      g.fill(X + w - 5, Y + 2, 3, h - 7, tone("f", "e", 0.35));
      g.fill(X + 2, Y + 2, w - 9, 2, tone("f", "6", 0.5));
      g.fill(X + 2, Y + 4, 2, h - 11, tone("f", "6", 0.5));
    }
  }
  if (w > 6) g.sprite(goodSprite(kind), X + w / 2, Y + h / 2, { center: true, sx: w / FW, sy: h / FH, variant: white ? "white" : "normal" });
}

/**
 * Tile bodies, cached per look (see drawTile). Every good and crate at each
 * size a landing passes through comes to a few hundred small images; with
 * room for fewer, each new heap painted them all again as it dropped in.
 */
const tileCache = new Map<string, Baked>();

function tileImage(kind: number, w: number, h: number, T: number, side: boolean, face: boolean, white: boolean): Baked {
  // Without its face a tile shows no good: one edge for them all, and one for crates.
  if (!face) kind = kind < 0 ? ~0 : 0;
  const key = `${kind}|${w}|${h}|${T}|${side}|${face}|${white}`;
  let img = tileCache.get(key);
  if (!img) {
    if (tileCache.size >= 512) tileCache.clear();
    const iw = w + T + 1;
    const ih = h + T + 1;
    img = bake(iw, ih, (ctx) => {
      ctx.imageSmoothingEnabled = false;
      paintTileBody(new Gfx(ctx, iw, ih), 0, 0, w, h, T, kind, side, face, white);
    });
    tileCache.set(key, img);
  }
  return img;
}

export class MarketScene extends TradeScene<MarketState> {
  private lostUi = new ButtonGroup();
  private undoBtn!: Button;
  private shuffleBtn!: Button;
  private time = 0;
  private calm = new CalmClock();
  /**
   * The glints' beat: steps 15 times a second like the calm clock, but steady (the motion setting
   * leaves them as they were), so a glint changes the picture on calm steps only (see loop.ts).
   */
  private beat = new CalmClock(true);
  private hx = 0;
  private hy = 0;
  private areaTop = 0;
  private areaBottom = 0;
  private trayX = 0;
  /** From one tray slot to the next, and the tray's rim: closed up where the side column is too narrow for them. */
  private slot = SLOT;
  private rim = RIM;
  private trayY = 0;
  private cardY = 33;

  private downTile: number | null = null;

  // ---- visual-only state ----
  private fx = new Particles();
  /** A spider on the back wall, a mouse on the counter, when tapped (art/critters.ts). */
  private critters = new Critters(() => ({ left: this.board.play.x, right: this.board.w }));
  private downAt: Point | null = null;
  private flyers: TileFlyer[] = [];
  private tray: TrayEntry[] = [];
  private crateTray: CrateEntry[] = [];
  /** The crate rule is explained once per visit, on the first crate taken. */
  private crateHinted = false;
  private uid = 0;
  /** Per heap item (tile i, crate ~k) from here on. Darkness shown (0 free .. 1 blocked); eases toward the truth. */
  private dark = new Map<number, number>();
  /**
   * Light sweeping across tiles: time since start (negative = waiting) and
   * strength; freed ones every frame, the idle glints (`beat`) on the beat.
   */
  private shine = new Map<number, { t: number; a: number; beat?: boolean }>();
  /** Drop-in time per heap tile (negative = waiting above the screen). */
  private drops = new Map<number, number>();
  /** Shuffle flip: time and the kind shown before the turn. */
  private flips = new Map<number, { t: number; old: number }>();
  private squashes = new Map<number, number>();
  private nudges = new Map<number, number>();
  /** Heap tiles still flying back from the tray. */
  private inFlight = new Map<number, number>();
  private card: CardAnim | null = null;
  private findLabel = new FindLabel();
  private progress = 0;
  private lostT = 0;
  private glintT = 2;
  private shake = 0;
  private trayGlow = 0;

  constructor(game: Game) {
    super(game, "market", loadTrade(game, "market", parseMarket, newMarket), TOP_RESOURCES, {
      ...CALM, dur: 0.45, arc: 25, kindGap: 0.1, iconGap: 0.06, label: (x, y, k) => ({ x: x - 6 + k * 24, y: y + 8 }),
    });
  }

  enter(): void {
    super.enter();
    this.s.tray.forEach((tile, k) => this.tray.push(this.entry(tile, this.s.tiles[tile]!.kind, this.slotX(k), false)));
    this.s.crates.forEach((c, k) => {
      if (c.at === "tray") this.crateTray.push(this.crateEntry(k, c.hits, this.crateSlotX(this.crateTray.length), false));
    });
    this.dropHeap(0.1, 0.12);
    this.progress = this.cleared();
  }

  /** Zoomed as far as the smallest screen's room fits (see TradeScene.zoom); the tray in the side column isn't. */
  protected boardSize(): { w: number; h: number } {
    return MIN_PLAY;
  }

  /** Upright: the heap's room, from under the card to over the tray, which keep their size. */
  protected zoomSpan(): { top: number; foot: number; need: number } {
    return { top: this.uprightCardY() + 36, foot: FOOT + 46, need: 320 - 33 - 36 - FOOT - 46 };
  }

  /** Upright: the card's top, a little lower on tall screens. */
  private uprightCardY(): number {
    return 33 + Math.floor((this.frame.h - 320) * 0.1);
  }

  /** The tray's top as the play area sees it, upright. */
  private trayInBoard(): number {
    return this.board.h - FOOT - 40;
  }

  protected layout(): void {
    const { w, h } = this.frame;
    if (this.frame.landscape) return this.layoutSide();
    // The tray stands on the counter, just above the dark foot.
    this.trayY = h - FOOT - 40;
    this.slot = SLOT;
    this.rim = RIM;
    this.trayX = Math.floor((w - this.slotsW()) / 2);
    this.cardY = this.uprightCardY();
    this.areaTop = this.cardY + 36;
    this.areaBottom = this.trayInBoard() - 6;
    this.fitHeap();
    this.resetButtons();
    const [u, sh] = footButtons(this.frame, 2) as [Rect, Rect];
    this.undoBtn = this.ui.add(new Button(u.x, u.y, u.w, u.h, t("Undo"), () => this.doUndo(), {
      icon: (g, x, y) => undoIcon(g, x, y, this.undoBtn?.enabled === false ? "8" : "a"),
    }));
    this.shuffleBtn = this.ui.add(new Button(sh.x, sh.y, sh.w, sh.h, t("Shuffle"), () => this.doShuffle(), {
      icon: (g, x, y) => g.sprite("mk_icon_shuffle", x, y),
    }));
    this.lostUi.clear();
    this.lostUi.add(new Button(w / 2 - 34, 0, 68, 15, t("Try again"), () => this.tryAgain(), { style: "primary" }));
  }

  /**
   * Landscape: the card, the tray under it, the status line and the buttons
   * in the side column; the heap gets the whole wall right of it.
   */
  private layoutSide(): void {
    const F = this.frame;
    const side = F.side!;
    this.cardY = F.card.y;
    const roomy = side.w >= TRAY_SLOTS * SLOT + 2 * RIM + 3;
    this.slot = roomy ? SLOT : FW;
    this.rim = roomy ? RIM : 2;
    this.trayX = side.x + Math.floor((side.w - this.slotsW()) / 2);
    this.trayY = F.card.y + F.card.h + 4;
    // The heap's room, in the play area's terms (see TradeScene.zoom).
    this.areaTop = this.board.top + 14;
    this.areaBottom = this.board.h - 4;
    this.fitHeap();
    this.resetButtons();
    const [u, sh] = footButtons(F, 2, this.buttonLabels()) as [Rect, Rect];
    this.undoBtn = this.ui.add(new Button(u.x, u.y, u.w, u.h, t("Undo"), () => this.doUndo(), {
      icon: (g, x, y) => undoIcon(g, x, y, this.undoBtn?.enabled === false ? "8" : "a"),
    }));
    this.shuffleBtn = this.ui.add(new Button(sh.x, sh.y, sh.w, sh.h, t("Shuffle"), () => this.doShuffle(), {
      icon: (g, x, y) => g.sprite("mk_icon_shuffle", x, y),
    }));
    this.lostUi.clear();
    this.lostUi.add(new Button(Math.round(F.cx) - 34, 0, 68, 15, t("Try again"), () => this.tryAgain(), { style: "primary" }));
  }

  /** Undo's and Shuffle's labels as wide as they get, for laying them out in landscape. */
  private buttonLabels(): string[] {
    return [t("Undo {n}", { n: 3 }), t("Shuffle {n}", { n: 3 })];
  }

  /** Centre the current heap in the space between the card and the tray. */
  private fitHeap(): void {
    let x0 = Infinity, x1 = -Infinity, y0 = Infinity, y1 = -Infinity;
    for (const t of [...this.s.tiles, ...this.s.crates]) {
      const x = (t.x * STEP_X) / 2 - t.z * LAYER;
      const y = (t.y * STEP_Y) / 2 - t.z * LAYER;
      x0 = Math.min(x0, x);
      x1 = Math.max(x1, x + FW + THICK);
      y0 = Math.min(y0, y);
      y1 = Math.max(y1, y + FH + THICK);
    }
    if (x0 === Infinity) return;
    const F = this.board;
    this.hx = Math.round(F.play.x + (F.play.w - (x1 - x0)) / 2 - x0);
    this.hy = Math.round(this.areaTop + Math.max(0, (this.areaBottom - this.areaTop - (y1 - y0)) / 2) - y0);
    this.heapTop = this.hy + y0;
    this.heapBottom = this.hy + y1;
  }

  // ---- geometry ----

  private tilePos(t: Spot): Point {
    return { x: this.hx + (t.x * STEP_X) / 2 - t.z * LAYER, y: this.hy + (t.y * STEP_Y) / 2 - t.z * LAYER };
  }

  /**
   * Where a tile at `p` in the heap (zoomed or not) is drawn on the screen,
   * as drawTile places a tile scaled up: by its foot's middle. Flying tiles
   * travel on the screen, between the heap and the tray in the side column.
   */
  private heapToScreen(p: Point): Point {
    const z = this.zoom;
    const s = this.toScreen(p);
    return { x: s.x + ((z - 1) * FW) / 2, y: s.y + (z - 1) * FH };
  }

  // ---- for the lesson (see lesson.ts) ----

  /** Heap tile `i` on the screen. */
  lessonTile(i: number): Rect {
    const q = this.tilePos(this.s.tiles[i]!);
    return this.screenRect({ x: q.x, y: q.y, w: FW, h: FH });
  }

  /** The tray on the screen (it is never zoomed). */
  lessonTray(): Rect {
    // The frame round it stays on the screen.
    const x = Math.max(2, this.trayX - this.rim);
    return { x, y: this.trayY, w: this.trayX + this.slotsW() + this.rim - x, h: 34 };
  }

  /** All the tray's slots, without the rim. */
  private slotsW(): number {
    return (TRAY_SLOTS - 1) * this.slot + FW;
  }

  private slotX(k: number): number {
    return this.trayX + k * this.slot;
  }

  /** Crates fill the tray from the right. */
  private crateSlotX(j: number): number {
    return this.slotX(TRAY_SLOTS - 1 - j);
  }

  /** A heap item: tile i, or crate ~i. */
  private spot(i: number): Spot {
    return i >= 0 ? this.s.tiles[i]! : this.s.crates[~i]!;
  }

  /** Free heap items, tiles and crates. */
  private freeIds(): Set<number> {
    return new Set([...freeTiles(this.s), ...freeCrates(this.s).map((k) => ~k)]);
  }

  private slotY(): number {
    return this.trayY + 5;
  }

  /** Heap items in drawing order: bottom layer first, then row by row. */
  private heapOrder(): number[] {
    return [
      ...this.s.tiles.flatMap((t, i) => (t.at === "heap" ? [i] : [])),
      ...this.s.crates.flatMap((c, k) => (c.at === "heap" ? [~k] : [])),
    ].sort((a, b) => {
      const ta = this.spot(a), tb = this.spot(b);
      return ta.z - tb.z || ta.y - tb.y || ta.x - tb.x;
    });
  }

  private tileAt(p: Point): number | null {
    const order = this.heapOrder();
    for (let k = order.length - 1; k >= 0; k--) {
      const i = order[k]!;
      const q = this.tilePos(this.spot(i));
      if (p.x >= q.x && p.x < q.x + FW + 1 && p.y >= q.y && p.y < q.y + FH + 1) return i;
    }
    return null;
  }

  private visible(i: number): boolean {
    return !this.inFlight.has(i) && !((this.drops.get(i) ?? 1) < 0);
  }

  private cleared(): number {
    return this.s.tiles.filter((t) => t.at === "gone").length / this.s.tiles.length;
  }

  private entry(tile: number, kind: number, x: number, arriving: boolean): TrayEntry {
    return { uid: ++this.uid, tile, round: this.s.roundId, kind, x, arriving };
  }

  private crateEntry(crate: number, bands: number, x: number, arriving: boolean): CrateEntry {
    return { uid: ++this.uid, crate, round: this.s.roundId, bands, x, arriving };
  }

  /** Tray layout target for each entry, by its position in the list. */
  private relayoutTray(dt: number): void {
    this.tray.forEach((e, k) => {
      if (e.clearTo !== undefined) return;
      e.x = lerp(e.x, this.slotX(k), Math.min(1, dt * 16));
      if (Math.abs(e.x - this.slotX(k)) < 0.3) e.x = this.slotX(k);
    });
    this.crateTray.forEach((e, j) => {
      if (e.open !== undefined) return;
      const to = this.crateSlotX(j);
      e.x = lerp(e.x, to, Math.min(1, dt * 16));
      if (Math.abs(e.x - to) < 0.3) e.x = to;
    });
  }

  // ---- input ----

  pointerDown(p: Point): void {
    this.glintT = Math.max(this.glintT, 2);
    if (this.s.lost && this.lostT > 0.3 && this.lostUi.down(p)) return;
    this.downAt = null;
    if (this.ui.down(p)) return;
    this.downAt = p;
    const i = this.s.lost ? null : this.tileAt(this.toBoard(p));
    this.downTile = i !== null && this.visible(i) ? i : null;
  }

  pointerMove(p: Point): void {
    this.ui.move(p);
    this.lostUi.move(p);
  }

  pointerUp(p: Point): void {
    if (this.lostUi.up(p)) return;
    if (this.ui.up(p)) return;
    const i = this.downTile;
    const at = this.tileAt(this.toBoard(p));
    if (i !== null && at === i) this.tapTile(i);
    else if (i === null && !this.s.lost && isTap(this.downAt, p) && at === null) this.tapBackdrop(p);
    this.pointerCancel();
  }

  /** The bare back wall or counter. */
  private tapBackdrop(p: Point): void {
    const tx = this.trayX - this.rim;
    const inTray = p.x >= tx - 2 && p.x < tx + this.slotsW() + 2 * this.rim + 2 && p.y >= this.trayY - 2 && p.y < this.trayY + 37;
    if (inTray) return;
    if (this.frame.landscape) {
      const b = this.toBoard(p);
      if (b.x >= this.board.play.x && b.y > this.areaTop) this.critters.play("spider", b.x, b.y, { top: Math.max(this.areaTop - 3, b.y - 34) });
      return;
    }
    const b = this.toBoard(p);
    if (b.y >= this.trayInBoard() + 14) return this.critters.play("mouse", b.x, b.y);
    if (p.y > this.cardY + 36) this.critters.play("spider", b.x, b.y, { top: Math.max(this.cardY + 33, b.y - 34) });
  }

  pointerCancel(): void {
    this.ui.cancel();
    this.lostUi.cancel();
    this.downTile = null;
  }

  // ---- actions ----

  private tapTile(i: number): void {
    const before = this.freeIds();
    if (!before.has(i)) {
      this.nudges.set(i, 0);
      audio.sfx("invalid");
      return;
    }
    if (i < 0) return this.tapCrate(~i, before);
    const t = this.s.tiles[i]!;
    const kind = t.kind;
    const from = this.tilePos(t);
    const round = this.s.roundId;
    const order = { patron: this.s.patron, occasion: this.s.occasion, reward: this.s.reward };
    // Visual slot: right after its twins, else at the end (matches the rules).
    let at = this.tray.length;
    this.tray.forEach((e, k) => {
      if (e.kind === kind && e.clear === undefined) at = k + 1;
    });
    const r = take(this.s, i);
    if (!r) return;
    const e = this.entry(i, kind, this.slotX(at), true);
    e.round = round;
    this.tray.splice(at, 0, e);
    this.dark.delete(i);

    if (!r.won) this.shineFreed(before);
    this.puff(from.x + FW / 2, from.y + FH, ["f", "e"], 3);
    audio.sfx("pick");
    this.flyers.push({
      kind, from: this.heapToScreen({ x: from.x, y: from.y - 3 }), to: { x: e.x, y: this.slotY() }, s0: this.zoom, s1: 1, t: 0, dur: 0.26, arc: 14, delay: 0, entry: e,
      land: () => {
        e.arriving = false;
        e.squash = 0;
        // One sound per landing: the win fanfare, a set sold (higher as the heap empties), or a plain set-down.
        if (r.won) audio.sfx("win");
        else if (r.cleared) audio.sfx("match", Math.round(this.cleared() * 5));
        else if (r.lost) audio.sfx("invalid");
        else audio.sfx("drop");
        if (r.cleared) {
          const group = this.tray.filter((x) => x.round === round && r.cleared!.includes(x.tile));
          const mid = group[1] ?? e;
          for (const g of group) {
            g.clear = 0;
            g.clearTo = mid.x;
            g.squash = undefined;
          }
          this.knockBands(round, r.lidded, r.opened);
        }
        if (r.won) {
          // Crates still waiting open with the last sale.
          for (const c of this.crateTray) if (c.round === round && c.open === undefined) c.open = 0;
          this.celebrate(r.won);
          if (r.tidy) this.tip(r.tidy);
        }
        if (r.lost) this.lostT = 0.0001;
      },
    });
    if (r.won) {
      this.card = { old: order, t: -0.6 };
      // The next heap is already dealt; it drops in after the celebration.
      this.resetHeapVisuals();
      this.fitHeap();
      this.dropHeap(1.7, 0.22);
      this.progress = 1;
    }
    this.persist();
  }

  /** Take a free crate: it flies to the right end of the tray and holds that slot. */
  private tapCrate(k: number, before: Set<number>): void {
    const c = this.s.crates[k]!;
    const from = this.tilePos(c);
    const r = take(this.s, ~k);
    if (!r) return;
    const e = this.crateEntry(k, c.hits, this.crateSlotX(this.crateTray.filter((x) => x.open === undefined).length), true);
    this.crateTray.push(e);
    this.dark.delete(~k);
    this.shineFreed(before);
    this.puff(from.x + FW / 2, from.y + FH, ["c", "d"], 4);
    audio.sfx("pick");
    this.flyers.push({
      kind: ~c.hits, from: this.heapToScreen({ x: from.x, y: from.y - 3 }), to: { x: e.x, y: this.slotY() }, s0: this.zoom, s1: 1, t: 0, dur: 0.3, arc: 12, delay: 0, crate: e,
      land: () => {
        e.arriving = false;
        e.squash = 0;
        audio.sfx(r.lost ? "invalid" : "drop");
        if (r.lost) this.lostT = 0.0001;
      },
    });
    if (!this.crateHinted && !r.lost) {
      this.crateHinted = true;
      this.game.toasts.show(tn(c.hits, t("Sell {n} set to open the crate"), t("Sell {n} sets to open the crate")));
    }
    this.persist();
  }

  /** Newly free heap items catch the light. */
  private shineFreed(before: Set<number>): void {
    for (const f of this.freeIds()) {
      if (!before.has(f)) this.shine.set(f, { t: -0.15, a: 0.9 });
    }
  }

  /** A set sold: each waiting crate sheds a band, and those with none left burst open. */
  private knockBands(round: number, lidded: number[], opened: number[]): void {
    let any = false;
    for (const e of this.crateTray) {
      if (e.round !== round || e.open !== undefined || !lidded.includes(e.crate)) continue;
      any = true;
      e.bands = Math.max(0, e.bands - 1);
      e.squash = 0;
      const x = e.x + FW / 2;
      this.fx.burst(x, this.slotY() + FH / 2, 5, 34, { g: 120, drag: 0.08, size: 1 }, ["u", "v", "t"]);
      if (opened.includes(e.crate)) e.open = 0;
    }
    if (any) audio.sfx("tick");
  }

  private doUndo(): void {
    if (this.s.undosLeft <= 0) return this.refuse(t("No undos left this order"));
    const i = undo(this.s);
    if (i === null) return this.refuse(this.s.tray.length ? t("Can't undo past a cleared set") : t("Nothing to undo"));
    audio.sfx("undo");
    if (i < 0) return this.undoCrate(~i);
    const k = this.tray.findIndex((e) => e.tile === i && e.round === this.s.roundId && e.clear === undefined);
    const e = this.tray[k];
    const to = this.tilePos(this.s.tiles[i]!);
    if (k >= 0) this.tray.splice(k, 1);
    // Still on its way to the tray: turn it around from where it is now.
    const going = e ? this.flyers.find((f) => f.entry === e) : undefined;
    if (going) this.flyers = this.flyers.filter((f) => f !== going);
    this.lostT = 0;
    this.inFlight.set(i, (this.inFlight.get(i) ?? 0) + 1);
    this.flyers.push({
      kind: this.s.tiles[i]!.kind, from: going ? flyerPos(going) : { x: e?.x ?? this.slotX(0), y: this.slotY() }, to: this.heapToScreen(to),
      s0: going ? flyerSize(going) : 1, s1: this.zoom, t: 0, dur: 0.3, arc: 16, delay: 0,
      land: () => {
        const n = (this.inFlight.get(i) ?? 1) - 1;
        if (n <= 0) this.inFlight.delete(i);
        else this.inFlight.set(i, n);
        this.squashes.set(i, 0);
      },
    });
    this.persist();
  }

  private undoCrate(k: number): void {
    const j = this.crateTray.findIndex((e) => e.crate === k && e.round === this.s.roundId && e.open === undefined);
    const e = this.crateTray[j];
    if (j >= 0) this.crateTray.splice(j, 1);
    // Still on its way to the tray: turn it around from where it is now.
    const going = e ? this.flyers.find((f) => f.crate === e) : undefined;
    if (going) this.flyers = this.flyers.filter((f) => f !== going);
    const id = ~k;
    this.lostT = 0;
    this.inFlight.set(id, (this.inFlight.get(id) ?? 0) + 1);
    this.flyers.push({
      kind: ~this.s.crates[k]!.hits, from: going ? flyerPos(going) : { x: e?.x ?? this.crateSlotX(0), y: this.slotY() },
      to: this.heapToScreen(this.tilePos(this.s.crates[k]!)), s0: going ? flyerSize(going) : 1, s1: this.zoom, t: 0, dur: 0.3, arc: 16, delay: 0,
      land: () => {
        const n = (this.inFlight.get(id) ?? 1) - 1;
        if (n <= 0) this.inFlight.delete(id);
        else this.inFlight.set(id, n);
        this.squashes.set(id, 0);
      },
    });
    this.persist();
  }

  private doShuffle(): void {
    if (this.s.lost) return;
    if (this.s.shufflesLeft <= 0) return this.refuse(t("No shuffles left this order"));
    const old = this.s.tiles.map((t) => t.kind);
    if (!shuffle(this.s)) return this.refuse(this.s.undosLeft > 0 ? t("Tray too full - try undo") : t("Tray too full to shuffle"));
    audio.sfx("slide");
    this.s.tiles.forEach((t, i) => {
      if (t.at !== "heap") return;
      this.flips.set(i, { t: -(t.x + t.y) * 0.012 - t.z * 0.03, old: old[i]! });
    });
    this.persist();
  }

  private tryAgain(): void {
    restart(this.s);
    audio.sfx("slide");
    for (const e of this.tray) {
      if (e.clear !== undefined) continue;
      this.puff(e.x + FW / 2, this.slotY() + FH / 2, ["f", "e", "6"], 4);
    }
    for (const e of this.crateTray) if (e.open === undefined) this.puff(e.x + FW / 2, this.slotY() + FH / 2, ["c", "d", "b"], 4);
    this.tray = [];
    this.crateTray = [];
    this.lostT = 0;
    this.resetHeapVisuals();
    this.dropHeap(0.05, 0.12);
    this.progress = 0;
    this.persist();
  }

  private resetHeapVisuals(): void {
    this.dark.clear();
    this.shine.clear();
    this.flips.clear();
    this.squashes.clear();
    this.nudges.clear();
    this.inFlight.clear();
    this.drops.clear();
  }

  /** Heap tiles and crates fall in layer by layer. */
  private dropHeap(delay: number, perLayer: number): void {
    for (const i of this.heapOrder()) {
      const t = this.spot(i);
      this.drops.set(i, -(delay + t.z * perLayer + (t.y + Math.abs(t.x - GW / 2)) * 0.008));
    }
  }

  private celebrate(reward: Bundle): void {
    const cx = this.board.cx;
    const cy = (this.areaTop + this.areaBottom) / 2;
    // Confetti in every colour of the goods just sold.
    const colors = [...new Set(Object.values(GOOD_COLORS).flat())];
    for (let k = 0; k < 36; k++) {
      this.fx.add({ x: cx + rand(-40, 40), y: cy + rand(-10, 20), vx: rand(-45, 45), vy: rand(-120, -50), g: 150, drag: 0.3, life: rand(0.9, 1.5), color: pickOne(colors), size: 2, windy: 8 });
    }
    this.fx.burst(cx, cy, 14, 40, { life: 0.7, twinkle: true, drag: 0.1 }, ["6", "g"]);
    this.shake = 0.06;
    const from = this.frame.landscape ? payFrom(this.frame, 0) : { x: this.game.display.w / 2, y: this.cardY + 40 };
    this.rewards.pay(reward, from.x, from.y, 0.5);
  }

  /** A tidy stall: the patron tips, counted in the logbook. */
  private tip(tip: Bundle): void {
    recordFind(this.game, "tidy");
    const x = this.frame.landscape ? this.trayX + Math.floor((this.slotsW() + 1) / 2) : this.game.display.w / 2;
    this.rewards.pay(tip, x, this.trayY - 4, 0.9, false);
    this.findLabel.say(t("A tidy stall! A tip"), x, this.trayY - 16, 0.5);
  }

  private puff(x: number, y: number, colors: PaletteKey[], n: number): void {
    for (let k = 0; k < n; k++) this.fx.add({ x: x + rand(-6, 6), y: y + rand(-2, 1), vx: rand(-18, 18), vy: rand(-18, -4), drag: 0.05, life: rand(0.25, 0.45), color: pickOne(colors) });
  }

  // ---- frame ----

  update(dt: number): void {
    // Background animation steps on the calm clock (see engine/fx.ts).
    this.calm.tick(dt);
    this.time = this.calm.t;
    const beat = this.beat.tick(dt);
    this.shake = Math.max(0, this.shake - dt);
    if (this.card) {
      this.card.t += dt;
      if (this.card.t > 1.7) this.card = null;
    }
    if (this.s.lost && this.lostT > 0) this.lostT += dt;
    this.findLabel.update(dt);
    this.rewards.update(dt);

    // Heap tiles: drops, flips, shines, darkness.
    for (const [i, t] of this.drops) (t + dt > 0.45 ? this.drops.delete(i) : this.drops.set(i, t + dt));
    for (const [i, f] of this.flips) {
      f.t += dt;
      if (f.t > 0.32) this.flips.delete(i);
    }
    for (const [i, s] of this.shine) {
      s.t += s.beat ? beat : dt;
      if (s.t > 0.5) this.shine.delete(i);
    }
    for (const m of [this.squashes, this.nudges]) for (const [i, t] of m) (t + dt > 0.35 ? m.delete(i) : m.set(i, t + dt));
    const free = this.freeIds();
    for (const i of this.heapOrder()) {
      const want = free.has(i) ? 0 : 1;
      const cur = this.dark.get(i) ?? want;
      this.dark.set(i, Math.abs(cur - want) < 0.05 ? want : lerp(cur, want, Math.min(1, dt * 8)));
    }

    // Tray: slide, squash and clear.
    this.relayoutTray(dt);
    for (const e of this.tray) {
      if (e.squash !== undefined) {
        e.squash += dt;
        if (e.squash > 0.35) e.squash = undefined;
      }
      if (e.clear !== undefined) {
        e.clear += dt;
        if (e.clear >= 0.32 && e.clearTo !== undefined && e.x === e.clearTo) this.burstTile(e);
      }
      if (e.clear !== undefined && e.clearTo !== undefined && e.clear > 0.1) {
        e.x = lerp(e.x, e.clearTo, easeInQuad(clamp01((e.clear - 0.1) / 0.2)));
        if (e.clear >= 0.3) e.x = e.clearTo;
      }
    }
    this.tray = this.tray.filter((e) => e.clear === undefined || e.clear < 0.32);
    for (const e of this.crateTray) {
      if (e.squash !== undefined) {
        e.squash += dt;
        if (e.squash > 0.35) e.squash = undefined;
      }
      if (e.open !== undefined) {
        e.open += dt;
        if (e.open >= 0.34) this.burstCrate(e);
      }
    }
    this.crateTray = this.crateTray.filter((e) => e.open === undefined || e.open < 0.34);
    const fill = this.s.lost ? 1 : this.s.tray.length >= TRAY_SLOTS - 1 ? 0.8 : this.s.tray.length >= TRAY_SLOTS - 2 ? 0.45 : 0;
    this.trayGlow = lerp(this.trayGlow, fill, Math.min(1, dt * 4));

    const target = this.card && this.card.t < 1.15 ? 1 : this.cleared();
    this.progress = lerp(this.progress, target, Math.min(1, dt * 6));

    this.flyers = stepFlyers(this.flyers, dt);
    this.fx.update(dt, this.time);
    this.critters.update(dt);
    this.ambient(dt, beat, free);
    this.undoBtn.enabled = this.s.undo.length > 0 && this.s.undosLeft > 0;
    this.shuffleBtn.enabled = !this.s.lost && this.s.shufflesLeft > 0 && this.s.tiles.some((t) => t.at === "heap");
    this.undoBtn.label = t("Undo {n}", { n: this.s.undosLeft });
    this.shuffleBtn.label = t("Shuffle {n}", { n: this.s.shufflesLeft });

  }

  private burstTile(e: TrayEntry): void {
    if (e.clear === undefined || e.clear > 1) return;
    e.clear = 1;
    const x = e.x + FW / 2;
    const y = this.slotY() + FH / 2;
    const colors = GOOD_COLORS[GOODS[e.kind] ?? GOODS[0]];
    this.fx.burst(x, y, 7, 50, { g: 90, drag: 0.08, size: 2 }, colors);
    this.fx.burst(x, y - 2, 4, 26, { life: 0.5, twinkle: true, drag: 0.05 }, ["6", "g"]);
    if (this.tray.filter((o) => o.clear !== undefined && o.clear < 1 && o.clearTo === e.clearTo).length === 0) {
      this.float(t("Sold!"), x, y - 14, "6");
    }
  }

  /** A crate bursts open: boards fly and the goods inside twinkle. */
  private burstCrate(e: CrateEntry): void {
    const x = e.x + FW / 2;
    const y = this.slotY() + FH / 2;
    this.fx.burst(x, y, 10, 60, { g: 140, drag: 0.06, size: 2 }, ["c", "d", "b", "a"]);
    this.fx.burst(x, y - 2, 5, 28, { life: 0.5, twinkle: true, drag: 0.05 }, ["6", "g"]);
    this.float(t("Open!"), x, y - 14, "e");
  }

  /** Little bits of life: an occasional glint across a free tile. */
  private ambient(dt: number, beat: number, free: Set<number>): void {
    this.glintT -= beat;
    if (this.glintT <= 0) {
      this.glintT = rand(3, 6);
      const cands = [...free].filter((i) => i >= 0 && this.visible(i) && !this.shine.has(i));
      if (cands.length) this.shine.set(pickOne(cands), { t: 0, a: 0.55, beat: true });
    }
    // Per second, so a fast screen doesn't sparkle more.
    if (this.trayGlow > 0.4 && chance(dt * 1.2 * this.trayGlow)) {
      // The sparkles are drawn with the heap's (zoomed or not): over the tray in its terms.
      this.fx.add({ ...this.toBoard({ x: this.trayX + rand(0, this.slotsW() + 1), y: this.trayY + 1 }), vy: -10, life: 0.5, twinkle: true, color: "g", calm: true });
    }
  }

  /** A freed tile's shine, every frame (see Scene.animating); the idle glints step on the beat, which the loop wakes for by itself. */
  animating(): boolean {
    for (const s of this.shine.values()) if (!s.beat) return true;
    return false;
  }

  private awningStamps = new Stamps();

  draw(g: Gfx): void {
    const sh = shakeOffset(this.shake, 10);
    if (sh) {
      g.ctx.save();
      g.ctx.translate(sh, 0);
    }
    this.zoomed(g, (bg) => {
      this.drawBackdrop(bg);
      this.drawHeap(bg);
      this.critters.draw(bg);
    });
    drawSide(g, this.frame);
    this.drawTray(g);
    this.drawInfo(g);
    if (this.s.lost && this.lostT > 0.25) this.drawLost(g);
    this.zoomed(g, (bg) => this.fx.draw(bg));
    for (const f of this.flyers) this.drawFlyer(g, f);
    this.rewards.drawIcons(g);
    if (sh) g.ctx.restore();

    // Upright it hangs over the card, which keeps its size.
    if (this.frame.landscape) this.zoomed(g, (bg) => this.drawAwning(bg));
    else this.drawAwning(g);
    this.drawCard(g);
    this.drawTopBar(g);
    this.rewards.drawFloaters(g);
    this.findLabel.draw(g, this.frame.landscape ? 2 : 2, g.w - 2);
    this.ui.draw(g);
    if (this.s.lost && this.lostT > 0.25) this.lostUi.draw(g);
  }

  /**
   * One tile: ink silhouette with its side showing to the bottom right, then
   * the cream face with a lit top-left edge, and the good on it.
   */
  private drawTile(g: Gfx, x: number, y: number, kind: number, o: { sx?: number; sy?: number; dark?: number; white?: boolean; shine?: { t: number; a: number }; thick?: number; side?: boolean; face?: boolean } = {}): void {
    const sx = o.sx ?? 1;
    const sy = o.sy ?? 1;
    const w = Math.max(3, Math.round(FW * sx));
    const h = Math.max(3, Math.round(FH * sy));
    const X = Math.round(x + (FW - w) / 2);
    const Y = Math.round(y + FH - h);
    const T = o.thick ?? THICK;
    const side = o.side !== false;
    const face = o.face !== false;
    if (Layer.enabled) {
      // The opaque body (edge, face, bevel, good) looks the same for every tile of a kind and size: cached.
      g.ctx.drawImage(tileImage(kind, w, h, T, side, face, !!o.white), X, Y);
    } else paintTileBody(g, X, Y, w, h, T, kind, side, face, !!o.white);
    if (!face) return;
    if (o.shine && o.shine.t >= 0) {
      // A soft diagonal glint sweeping across the face.
      const pos = -6 + (o.shine.t / 0.5) * (w + 18);
      for (let r = 1; r < h - 1; r++) {
        const bx = Math.round(X + pos - r * 0.6);
        const a = Math.max(X + 1, bx), b = Math.min(X + w - 1, bx + 3);
        if (b > a) g.rectA(a, Y + r, b - a, 1, "6", o.shine.a * 0.75);
      }
    }
    if (o.dark && o.dark > 0.01) g.rectA(X, Y, w, h, "0", 0.42 * o.dark);
  }

  private tileLook(i: number): { dx: number; dy: number; sx: number; sy: number; kind: number; show: boolean } {
    let dy = 0;
    let dx = 0;
    let sx = 1;
    let sy = 1;
    let kind = i >= 0 ? this.s.tiles[i]!.kind : ~this.s.crates[~i]!.hits;
    const drop = this.drops.get(i);
    if (drop !== undefined) {
      if (drop < 0) return { dx, dy, sx, sy, kind, show: false };
      const k = clamp01(drop / 0.3);
      dy = -Math.round((1 - easeInQuad(k)) * 40);
      if (drop > 0.3) [sx, sy] = wobble((drop - 0.3) / 0.15, 0.1);
    }
    const flip = this.flips.get(i);
    if (flip && flip.t >= 0) {
      const k = clamp01(flip.t / 0.3);
      sx = Math.max(0.15, Math.abs(Math.cos(k * Math.PI)));
      dy -= Math.round(Math.sin(k * Math.PI) * 3);
      if (k < 0.5) kind = flip.old;
    }
    const sq = this.squashes.get(i);
    if (sq !== undefined) [sx, sy] = wobble(sq / 0.35, 0.12);
    const n = this.nudges.get(i);
    if (n !== undefined) dx = Math.round(Math.sin((n / 0.35) * Math.PI * 2) * (1 - n / 0.35) * 1.5);
    if (i === this.downTile && !this.dark.get(i)) dy += 1;
    return { dx, dy, sx, sy, kind, show: true };
  }

  private drawHeap(g: Gfx): void {
    const order = this.heapOrder().filter((i) => !this.inFlight.has(i));
    // Ground shadow under the whole heap.
    for (const i of order) {
      const t = this.spot(i);
      if (t.z !== 0 || (this.drops.get(i) ?? 1) < 0.3) continue;
      const p = this.tilePos(t);
      g.rectA(p.x + 2, p.y + FH + THICK - 1, FW + 1, 3, "0", 0.22);
    }
    for (let z = 0; z <= MAX_Z; z++) {
      const layer = order.filter((i) => this.spot(i).z === z);
      if (layer.length === 0) continue;
      const looks = layer.map((i) => this.tileLook(i));
      // Soft shadows cast on the layer below.
      if (z > 0) {
        layer.forEach((i, k) => {
          const l = looks[k]!;
          if (!l.show) return;
          const p = this.tilePos(this.spot(i));
          g.rectA(p.x + THICK + 2 + l.dx, p.y + THICK + 2 + l.dy, FW - 1, FH - 1, "0", 0.16);
        });
      }
      for (const side of [true, false]) {
        layer.forEach((i, k) => {
          const l = looks[k]!;
          if (!l.show) return;
          const p = this.tilePos(this.spot(i));
          this.drawTile(g, p.x + l.dx, p.y + l.dy, l.kind, {
            sx: l.sx, sy: l.sy, side, face: !side, dark: this.dark.get(i), shine: this.shine.get(i),
          });
        });
      }
    }
  }

  private drawTray(g: Gfx): void {
    const x = this.trayX - this.rim;
    const y = this.trayY;
    const w = this.slotsW() + 2 * this.rim;
    const h = 34;
    g.rectA(x + 3, y + 3, w, h, "0", 0.3);
    g.panel(x, y, w, h, "c", "0", "e");
    g.rect(x + 1, y + h - 2, w - 2, 1, "b");
    if (this.trayGlow > 0.02) {
      const pulse = 0.5 + Math.sin(this.time * 2.5) * 0.5;
      const a = this.trayGlow * (0.25 + pulse * 0.2);
      g.rectA(x + 1, y + 1, w - 2, h - 2, "g", a);
      g.rectA(x - 1, y - 1, w + 2, 1, "g", a * 1.4);
      g.rectA(x - 1, y + h, w + 2, 1, "g", a * 1.4);
    }
    for (let k = 0; k < TRAY_SLOTS; k++) {
      const sx = this.slotX(k);
      g.rect(sx, this.slotY(), FW, FH + 2, "b");
      g.rect(sx, this.slotY(), FW, 2, "a");
      g.rect(sx, this.slotY(), 1, FH + 2, "a");
      g.rect(sx + 1, this.slotY() + FH + 1, FW - 1, 1, "d");
    }
    if (tidyPossible(this.s)) {
      // A tidy stall: the first three slots underlined in gold, the rest marked off.
      const by = this.slotY() + FH + 4;
      g.rect(this.slotX(0), by, this.slotX(TIDY) - this.slotX(0) - 2, 2, "g");
      g.rect(this.slotX(0), by, this.slotX(TIDY) - this.slotX(0) - 2, 1, "f");
      for (let k = TIDY; k < TRAY_SLOTS; k++) {
        const sx = this.slotX(k);
        g.rect(sx + 3, by, FW - 6, 1, "a");
      }
    }
    for (const e of this.tray) {
      if (e.arriving) continue;
      let [sx, sy] = e.squash !== undefined ? wobble(e.squash / 0.35, 0.12) : [1, 1];
      let white = false;
      let dy = 0;
      if (e.clear !== undefined) {
        white = e.clear < 0.1 || (e.clear > 0.22 && e.clear < 0.32);
        const k = clamp01((e.clear - 0.1) / 0.22);
        sx = 1 - 0.12 * Math.sin(k * Math.PI);
        sy = 1 + 0.1 * Math.sin(k * Math.PI);
        dy = -Math.round(Math.sin(k * Math.PI) * 3);
      }
      this.drawTile(g, e.x, this.slotY() + dy, e.kind, { sx, sy, white, thick: 2 });
    }
    for (const e of this.crateTray) {
      if (e.arriving) continue;
      let [sx, sy] = e.squash !== undefined ? wobble(e.squash / 0.35, 0.14) : [1, 1];
      let white = false;
      if (e.open !== undefined) {
        // Swells, flashes, and bursts (see burstCrate).
        const k = clamp01(e.open / 0.34);
        sx = sy = 1 + 0.15 * easeOutQuad(k);
        white = Math.floor(e.open * 30) % 2 === 0;
      }
      this.drawTile(g, e.x, this.slotY(), ~e.bands, { sx, sy, white, thick: 2 });
    }
  }

  private drawFlyer(g: Gfx, f: TileFlyer): void {
    if (f.delay > 0) return;
    const t = clamp01(f.t);
    const { x, y } = flyerPos(f);
    const lift = Math.sin(t * Math.PI);
    const s = flyerSize(f);
    // Its shadow, under the tile's right part as it is drawn at its size (by its foot's middle).
    g.rectA(x + (FW * (1 - s)) / 2 + 4 * s, lerp(f.from.y, f.to.y, t) + FH + 2, (FW - 4) * s, 2, "0", 0.15 + lift * 0.05);
    this.drawTile(g, x, y, f.kind, { thick: Math.round(3 * s), sx: s * (1 + lift * 0.04), sy: s * (1 + lift * 0.04) });
  }

  private backLayer = new Layer();
  /** The wall without its clutter, lit and with the counter; and its bare boards before the light. */
  private bareLayer = new Layer();
  private woodLayer = new Layer();
  /** The heap's top and bottom on screen, so the wall's clutter goes where it shows. */
  private heapTop = 0;
  private heapBottom = 0;

  private drawBackdrop(g: Gfx): void {
    this.backLayer.draw(g, `${this.trayY},${this.cardY},${this.board.h},${this.heapTop},${this.heapBottom}`, (lg) => this.paintStall(lg));
  }

  /**
   * The stall's back wall with its clutter where the heap leaves room: a shelf
   * of the stall's own goods above it, and below it a chalk slate of prices
   * and a brass scale. They move with every heap's height, so only the wall
   * right around them is painted anew: lighting all of it held up a new order.
   */
  private paintStall(g: Gfx): void {
    const key = `${this.trayY},${this.cardY},${this.board.h}`;
    this.bareLayer.draw(g, key, (lg) => this.paintBare(lg, key));
    const above = this.heapTop - 8 - (this.areaTop - 2);
    if (above >= 34) {
      const y = this.heapTop - 10 - Math.round((above - 34) / 2);
      this.hang(g, key, 0, y - 16, g.w, 28, () => goodsShelf(g, y));
    }
    const below = (this.frame.landscape ? 0 : this.trayInBoard()) - 8 - (this.heapBottom + 6);
    if (below >= 34 && !this.frame.landscape) {
      const y = this.heapBottom + 6 + Math.round((below - 34) / 2);
      this.hang(g, key, 0, y - 4, g.w, 34, () => {
        priceSlate(g, 14, y + 2);
        hangingScale(g, g.w - 34, y);
      });
    }
  }

  /** Paint something onto the bare wall within a rectangle, under the wall's light. x and w in fours, or w to the screen's edge (see lightMap's dashes). */
  private hang(g: Gfx, key: string, x: number, y: number, w: number, h: number, paint: () => void): void {
    g.clip(x, y, w, h, () => {
      this.woodLayer.draw(g, key, (lg) => this.paintWood(lg));
      paint();
      this.lightWall(g, x, y, w, h);
    });
  }

  /** Where the wall ends: at the counter, or in landscape, where the tray is in the side column, at the screen's foot. */
  private wallFoot(g: Gfx): number {
    return this.frame.landscape ? g.h : this.trayInBoard() + 14;
  }

  /** Upright boards in slightly different tones with grain, knots and nails. */
  private paintWood(g: Gfx): void {
    g.clear("b");
    boards(g, 0, 0, g.w, this.wallFoot(g), { wood: PINE, size: 15, upright: true, seed: 43 });
  }

  /**
   * The light on the wall within a rectangle: the awning's shade at the top
   * fading down the wall, the morning sun reaching in low over the counter,
   * the corners darker. The awning's scallops throw their shape on the
   * boards, a stripe to each.
   */
  private lightWall(g: Gfx, x0: number, y0: number, w0: number, h0: number): void {
    const { w } = g;
    const cy = this.wallFoot(g);
    const top = Math.max(17, y0);
    const eave = this.cardY + (this.frame.landscape ? 14 : 52);
    lightMap(g, x0, top, w0, Math.min(cy, y0 + h0) - top, DAYLIGHT, (x, y) => {
      const line = eave + x * 0.22 + Math.abs(Math.sin((x * Math.PI) / 20)) * 7;
      const low = Math.min(1, (y - 17) / Math.max(80, (cy - 17) * 0.7));
      return y < line ? 0.7 + 1.1 * low : 3.2 + 1.9 * falloff(x, y, w * 0.3, eave + 30, Math.max(120, (cy - 17) * 0.8), 1) - 0.8 * low - 1.2 * Math.max(0, 1 - Math.min(x, w - x) / 22);
    }, 0.4);
    edgeShade(g, 17, cy - 17);
  }

  /** The lit wall, and the counter the tray stands on. */
  private paintBare(g: Gfx, key: string): void {
    const { w, h } = g;
    const cy = this.wallFoot(g);
    this.woodLayer.draw(g, key, (lg) => this.paintWood(lg));
    this.lightWall(g, 0, 0, w, h);
    if (this.frame.landscape) return;
    // The counter: a worn, lit front edge, then planks running across it.
    g.rectA(0, cy - 3, w, 3, "0", 0.3);
    g.rect(0, cy, w, h - cy, "c");
    g.rect(0, cy, w, 1, "f");
    g.rect(0, cy + 1, w, 1, "e");
    g.rect(0, cy + 2, w, 1, "d");
    for (let row = 0, y = cy + 9; y < h; row++, y += 9) {
      g.rect(0, y, w, 1, "b");
      g.rect(0, y + 1, w, 1, "d");
      for (let x = (row * 29) % 53 + 10; x < w; x += 53) g.rect(x, y + 2, 1, 7, "b");
      for (let x = (row * 13) % 31 + 4; x < w; x += 31) g.rect(x, y + 5, 5, 1, "b");
    }
    // The floor in front of the counter: dark boards in the counter's shade, where the status line and buttons sit.
    const foot = h - FOOT;
    g.rect(0, foot, w, FOOT, "b");
    g.rect(0, foot, w, 1, "0");
    g.rect(0, foot + 1, w, 1, "c");
    for (let row = 0, y = foot + 12; y < h; row++, y += 12) {
      g.rect(0, y, w, 1, "a");
      // Board ends only below the status line, so nothing busy sits behind its text.
      if (row > 0) for (let x = (row * 37) % 61 + 14; x < w; x += 61) g.rect(x, y - 11, 1, 11, "a");
    }
    g.rectA(0, foot + 2, w, FOOT - 2, "0", 0.3);
    g.rectA(0, foot + 2, w, 4, "0", 0.25);
  }

  /** Striped awning with a scalloped edge that flutters in the wind. */
  private drawAwning(g: Gfx): void {
    const B = this.board;
    const top = B.landscape ? B.top - 1 : 17;
    const h = B.landscape ? 9 : 9 + Math.floor((this.cardY - 33) / 2);
    // In landscape only over the wall, right of the side column.
    const left = B.landscape ? B.play.x : 0;
    g.rectA(left, top + h + 2, g.w - left, 3, "0", 0.18);
    for (let x = left - 2, k = 0; x < g.w; x += 10, k++) {
      const red = k % 2 === 0;
      const flap = Math.max(0, sway(this.time, x, 1));
      // Each stripe is opaque and stays within its 10 px: one look per colour and flap.
      this.awningStamps.draw(g, `${red}:${flap}:${h}`, x, top, 10, h + 5, (g, x, top) => {
        g.rect(x, top, 10, h, red ? "i" : "f");
        g.rect(x, top, 10, 1, red ? "k" : "6");
        g.rect(x + 9, top + 1, 1, h - 1, red ? "j" : "e");
        // Tongue below the edge.
        g.rect(x + 1, top + h, 8, 2 + flap, red ? "i" : "f");
        g.rect(x + 2, top + h + 2 + flap, 6, 1, red ? "i" : "f");
        g.rect(x + 1, top + h + 2 + flap, 1, 1, "0");
        g.rect(x + 8, top + h + 2 + flap, 1, 1, "0");
        g.rect(x + 2, top + h + 3 + flap, 6, 1, "0");
        g.rect(x, top + h, 1, 2 + flap, "0");
        g.rect(x + 9, top + h, 1, 2 + flap, red ? "j" : "e");
      });
    }
    g.rect(left, top + 3, g.w - left, 1, "0");
  }

  private drawTopBar(g: Gfx): void {
    this.rewards.drawTopBar(g, msg("Market Stall"), "g");
  }

  private drawCard(g: Gfx): void {
    const r = this.frame.landscape ? { ...this.frame.card } : { x: 4, y: this.cardY, w: g.w - 8, h: 32 };
    let info: CardAnim["old"] = { patron: this.s.patron, occasion: this.s.occasion, reward: this.s.reward };
    let dy = 0;
    let thanks = false;
    const c = this.card;
    if (c) {
      if (c.t < 0) {
        info = c.old;
      } else if (c.t < 1.0) {
        info = c.old;
        thanks = true;
        dy = -Math.round(Math.sin(clamp01(c.t / 0.25) * Math.PI) * 3);
      } else if (c.t < 1.15) {
        info = c.old;
        thanks = true;
        dy = Math.round(easeInQuad((c.t - 1.0) / 0.15) * -60);
      } else {
        info = { patron: this.s.patron, occasion: this.s.occasion, reward: this.s.reward };
        dy = Math.round((1 - easeOutBack(clamp01((c.t - 1.15) / 0.5))) * -60);
      }
    }
    const y = r.y + dy;
    cardPanel(g, r.x, y, r.w, r.h, thanks);
    if (thanks) {
      cardThanks(g, r.x, y + 6, info.patron, `${t("Thank you!")} ${t("Just in time.")}`, r.w, r.h);
      cardHeart(g, r.x + r.w - 12, y + 13, this.time);
      return;
    }
    const tidy = !c && tidyPossible(this.s);
    if (isTallCard(r.h)) return this.drawTallCard(g, r.x, y, r.w, r.h, info, tidy);
    // The patron's order on the left, the payment on the right.
    g.sprite("mk_sign", r.x + 3, y + 8);
    const tx = r.x + 22;
    g.text(info.patron, tx, y + 3, "a");
    // A tidy stall asked for, while it still can be one.
    g.text(tidy ? t("Stock a tidy stall for") : t("Stock my stall for"), tx, y + 12, tidy ? "n" : "c");
    const occasion = t(info.occasion);
    g.text(occasion, tx, y + 21, "c");
    cardPay(g, r.x + r.w, y, r.h, info.reward, (n, k) => (n === 1 ? 12 : 6 + k * 11));
    // Progress: a little shelf filling with goods, left of the payment.
    const bw = 24;
    const bx = r.x + r.w - 34 - 4 - bw;
    const by = y + 23;
    g.rect(bx, by, bw, 4, "a");
    g.rect(bx + 1, by + 1, bw - 2, 2, "e");
    const fillW = Math.round((bw - 2) * clamp01(this.progress));
    if (fillW > 0) {
      g.rect(bx + 1, by + 1, fillW, 2, "p");
      g.rect(bx + 1, by + 1, fillW, 1, "q");
    }
    // The goods left, unless a long occasion needs the room.
    const left = String(this.s.tiles.filter((t) => t.at !== "gone").length);
    const roomy = tx + textWidth(occasion) + 4 <= bx - 3 - textWidth(left);
    // On the occasion's line, clear of the descenders of the line above.
    if ((!c || c.t > 1.15) && roomy) g.text(left, bx - 3, by - 2, "c", { align: "right" });
  }

  /** The card in the landscape side column: the ask under the name, the shelf filling and the payment along the foot. */
  private drawTallCard(g: Gfx, x: number, y: number, w: number, h: number, info: CardAnim["old"], tidy: boolean): void {
    g.sprite("mk_sign", x + 3, y + 4);
    g.text(info.patron, x + 22, y + 8, "a");
    const ask = `${tidy ? t("Stock a tidy stall for") : t("Stock my stall for")} ${t(info.occasion)}`;
    upTo(wrapText(ask, w - 10), 2).forEach((l, k) => g.text(l, x + 5, y + 22 + k * 9, k === 0 && tidy ? "n" : "c"));
    // Progress: a little shelf filling with goods, and the goods left.
    const bw = w - 34;
    const bx = x + 5;
    const by = y + 42;
    g.rect(bx, by, bw, 4, "a");
    g.rect(bx + 1, by + 1, bw - 2, 2, "e");
    const fillW = Math.round((bw - 2) * clamp01(this.progress));
    if (fillW > 0) {
      g.rect(bx + 1, by + 1, fillW, 2, "p");
      g.rect(bx + 1, by + 1, fillW, 1, "q");
    }
    if (!this.card || this.card.t > 1.15) g.text(String(this.s.tiles.filter((t) => t.at !== "gone").length), x + w - 5, by - 2, "c", { align: "right" });
    cardPay(g, x + w, y, h, info.reward, () => 0, undefined, w);
  }

  /** The status line on the foot: how the stall works, and what a tidy order asks. */
  private drawInfo(g: Gfx): void {
    if (this.card || this.s.lost) return;
    const fresh = this.s.tiles.every((t) => t.at === "heap") && this.s.crates.every((c) => c.at === "heap");
    const text = fresh ? t("Tap free tiles, three alike sell")
      : tidyPossible(this.s) ? t("Tidy: three in the tray at most")
      : t("Three alike in the tray sell");
    // A row up, so the descenders' shadow stays off the buttons under it.
    // Below the tray's shadow (3 px under its 34).
    drawInfo(g, this.frame, text, g.h - FOOT + 8, this.buttonLabels(), this.trayY + 37);
  }

  private drawLost(g: Gfx): void {
    const k = easeOutBack(clamp01((this.lostT - 0.25) / 0.35));
    const w = 120;
    const h = this.s.undosLeft > 0 ? 73 : 60;
    const F = this.frame;
    const x = Math.round(F.cx - w / 2);
    const y = Math.round(this.toScreen({ x: 0, y: (this.areaTop + this.areaBottom) / 2 }).y - h / 2 - (1 - k) * 24);
    const tx = F.landscape ? x + w / 2 : g.w / 2;
    const dim = 0.35 * clamp01((this.lostT - 0.25) / 0.2);
    if (F.landscape) g.rectA(F.play.x, F.top, F.play.w, F.h - F.top, "0", dim);
    else g.rectA(0, this.cardY + 34, g.w, this.trayY - this.cardY - 36, "0", dim);
    drawPaper(g, x, y, w, h);
    g.text(t("The tray is full"), tx, y + 6, "a", { align: "center" });
    g.text(t("No harm done -"), tx, y + 18, "c", { align: "center" });
    g.text(t("Same heap, fresh start"), tx, y + 28, "c", { align: "center" });
    if (this.s.undosLeft > 0) g.text(t("Or undo a tile"), tx, y + 60, "8", { align: "center" });
    const b = this.lostUi.buttons[0]!;
    b.y = y + 40;
  }
}

/** A shelf of the stall's goods: honey jars, a wheel of cheese, a basket of eggs, a stone bottle. */
function goodsShelf(g: Gfx, y: number): void {
  const w = g.w;
  g.rectA(10, y + 4, w - 18, 3, "0", 0.3);
  g.rect(8, y, w - 16, 4, "0");
  g.rect(9, y + 1, w - 18, 1, "e");
  g.rect(9, y + 2, w - 18, 1, "d");
  for (const bx of [18, w - 24]) {
    g.rect(bx, y + 4, 2, 5, "0");
    g.rectA(bx + 2, y + 5, 2, 5, "0", 0.25);
  }
  let x = 16;
  const goods = [honeyJar, cheese, eggBasket, honeyJar, stoneBottle, cheese, honeyJar];
  for (let k = 0; x < w - 30; k++) x += goods[k % goods.length]!(g, x, y) + 6;
}

function honeyJar(g: Gfx, x: number, y: number): number {
  g.rectA(x + 3, y - 1, 6, 1, "0", 0.3);
  g.rect(x, y - 8, 7, 8, "0");
  g.rect(x + 1, y - 7, 5, 7, "g");
  g.rect(x + 1, y - 7, 1, 7, "f");
  g.rect(x + 4, y - 5, 2, 5, "h");
  g.rect(x + 1, y - 10, 5, 2, "0");
  g.rect(x + 1, y - 10, 5, 1, "s");
  return 7;
}

function cheese(g: Gfx, x: number, y: number): number {
  g.rectA(x + 3, y - 1, 12, 1, "0", 0.3);
  g.rect(x, y - 6, 12, 6, "0");
  g.rect(x + 1, y - 5, 10, 4, "g");
  g.rect(x + 1, y - 5, 10, 1, "f");
  g.rect(x + 8, y - 5, 3, 4, "e");
  g.pixel(x + 9, y - 3, "h");
  return 12;
}

function eggBasket(g: Gfx, x: number, y: number): number {
  g.rectA(x + 3, y - 1, 12, 1, "0", 0.3);
  g.rect(x, y - 6, 13, 6, "0");
  g.rect(x + 1, y - 5, 11, 4, "c");
  for (let k = 0; k < 11; k += 2) g.pixel(x + 1 + k, y - 4, "d");
  for (const ex of [2, 5, 8]) {
    g.rect(x + ex, y - 9, 3, 3, "0");
    g.rect(x + ex, y - 9, 2, 2, ex === 5 ? "e" : "6");
  }
  return 13;
}

function stoneBottle(g: Gfx, x: number, y: number): number {
  g.rectA(x + 3, y - 1, 6, 1, "0", 0.3);
  g.rect(x, y - 10, 7, 10, "0");
  g.rect(x + 1, y - 9, 5, 9, "e");
  g.rect(x + 1, y - 9, 5, 3, "c");
  g.rect(x + 1, y - 9, 1, 9, "f");
  g.rect(x + 2, y - 13, 3, 3, "0");
  g.pixel(x + 3, y - 12, "b");
  return 7;
}

/** A little chalk slate of prices hung on a nail. */
function priceSlate(g: Gfx, x: number, y: number): void {
  g.pixel(x + 12, y - 3, "0");
  g.pixel(x + 7, y - 1, "e");
  g.pixel(x + 17, y - 1, "e");
  g.rectA(x + 3, y + 3, 26, 20, "0", 0.35);
  g.rect(x, y, 26, 20, "0");
  g.rect(x + 1, y + 1, 24, 18, "c");
  g.rect(x + 1, y + 1, 24, 1, "d");
  g.rect(x + 3, y + 3, 20, 14, "2");
  for (let r = 0; r < 3; r++) {
    g.rect(x + 5, y + 5 + r * 4, 8 + ((r * 5) % 4), 1, "7");
    g.rect(x + 17, y + 5 + r * 4, 4, 1, "6");
  }
}

/** A brass hanging scale with its pan, on a hook. */
function hangingScale(g: Gfx, x: number, y: number): void {
  g.pixel(x + 10, y - 2, "0");
  g.rect(x + 10, y - 1, 1, 6, "t");
  // The beam and dial.
  g.rect(x + 6, y + 5, 9, 9, "0");
  g.rect(x + 7, y + 6, 7, 7, "g");
  g.rect(x + 8, y + 7, 5, 5, "f");
  g.pixel(x + 10, y + 9, "0");
  g.pixel(x + 11, y + 8, "0");
  // Chains down to the pan.
  for (let t = 0; t < 10; t++) {
    g.pixel(x + 9 - Math.round(t * 0.6), y + 14 + t, "h");
    g.pixel(x + 11 + Math.round(t * 0.6), y + 14 + t, "h");
  }
  g.rectA(x + 4, y + 26, 16, 2, "0", 0.3);
  g.rect(x + 1, y + 24, 18, 3, "0");
  g.rect(x + 2, y + 24, 16, 1, "g");
  g.rect(x + 3, y + 25, 14, 1, "h");
  g.rectA(x + 16, y + 6, 2, 8, "0", 0.25);
}
