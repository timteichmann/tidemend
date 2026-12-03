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
import { entries } from "../../core/economy";
import type { Game } from "../../core/game";
import { audio } from "../../engine/audio";
import { RESOURCES, type Bundle, type ResourceId } from "../../core/resources";
import type { Point } from "../../engine/display";
import { Critters, isTap } from "../../art/critters";
import { CalmClock, Particles, chance, clamp01, easeInOut, easeInQuad, easeOutBack, easeOutQuad, lerp, pickOne, rand, sway, wobble } from "../../engine/fx";
import { bake, type Baked } from "../../engine/bake";
import { Gfx } from "../../engine/gfx";
import { Layer } from "../../engine/layer";
import type { PaletteKey } from "../../engine/palette";
import { freshSeed } from "../../engine/rng";
import type { Scene } from "../../engine/scene";
import { Button, ButtonGroup } from "../../engine/ui";
import {
  GOODS, GW, MAX_Z, TRAY_SLOTS, freeCrates, freeTiles, newMarket, parseMarket, restart, shuffle, take, undo, type MarketState,
  type Spot,
} from "./logic";
import { GOOD_COLORS, goodSprite } from "./sprites";
import { tradeStage } from "../stage";
import * as topBar from "../topbar";

/** Tile face size (including the ink outline) and grid step; outlines of neighbours overlap. */
const FW = 21;
const FH = 23;
const STEP_X = 20;
const STEP_Y = 22;
/** Visible tile thickness, and how far each layer sits up-left of the one below. */
const THICK = 3;
const LAYER = 3;
const SLOT = 22;
/** Width of the UNDO / SHUFFLE row. */
const BUTTON_ROW = 153;
const TOP_RESOURCES: ResourceId[] = ["goods"];

interface Floater {
  text: string;
  icon?: string;
  x: number;
  y: number;
  t: number;
  color: PaletteKey;
}

/** Something travelling along an arc: a tile (kind, or ~bands for a crate) or a sprite; `land` runs on arrival. */
interface Flyer {
  kind?: number;
  sprite?: string;
  from: Point;
  to: Point;
  t: number;
  dur: number;
  arc: number;
  delay: number;
  /** The tray entry this tile is flying into, if any. */
  entry?: TrayEntry;
  /** The same for a crate. */
  crate?: CrateEntry;
  land?: () => void;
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

export function loadMarket(game: Game): MarketState {
  const stage = tradeStage(game, "market");
  const s = parseMarket(game.state.trades.market, stage) ?? newMarket(freshSeed(), stage);
  s.stage = stage;
  game.state.trades.market = s;
  return s;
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
  }
  if (w > 6) g.sprite(goodSprite(kind), X + w / 2, Y + h / 2, { center: true, sx: w / FW, sy: h / FH, variant: white ? "white" : "normal" });
}

/** Tile bodies, cached per look (see drawTile). Squash animations pass through many sizes; keep it small. */
const tileCache = new Map<string, Baked>();

function tileImage(kind: number, w: number, h: number, T: number, side: boolean, face: boolean, white: boolean): Baked {
  const key = `${kind}|${w}|${h}|${T}|${side}|${face}|${white}`;
  let img = tileCache.get(key);
  if (!img) {
    if (tileCache.size >= 96) tileCache.clear();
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

export class MarketScene implements Scene {
  private ms: MarketState;
  private ui = new ButtonGroup();
  private lostUi = new ButtonGroup();
  private undoBtn!: Button;
  private shuffleBtn!: Button;
  private time = 0;
  private calm = new CalmClock();
  private hx = 0;
  private hy = 0;
  private areaTop = 0;
  private areaBottom = 0;
  private trayX = 0;
  private trayY = 0;
  private cardY = 33;

  private downTile: number | null = null;

  // ---- visual-only state ----
  private fx = new Particles();
  /** A spider on the back wall, a mouse on the counter, when tapped (art/critters.ts). */
  private critters = new Critters(() => ({ left: 0, right: this.game.display.w }));
  private downAt: Point | null = null;
  private floaters: Floater[] = [];
  private flyers: Flyer[] = [];
  private tray: TrayEntry[] = [];
  private crateTray: CrateEntry[] = [];
  /** The crate rule is explained once per visit, on the first crate taken. */
  private crateHinted = false;
  private uid = 0;
  /** Per heap item (tile i, crate ~k) from here on. Darkness shown (0 free .. 1 blocked); eases toward the truth. */
  private dark = new Map<number, number>();
  /** Shine sweeping across a tile: time since start (negative = waiting) and strength. */
  private shine = new Map<number, { t: number; a: number }>();
  /** Drop-in time per heap tile (negative = waiting above the screen). */
  private drops = new Map<number, number>();
  /** Shuffle flip: time and the kind shown before the turn. */
  private flips = new Map<number, { t: number; old: number }>();
  private squashes = new Map<number, number>();
  private nudges = new Map<number, number>();
  /** Heap tiles still flying back from the tray. */
  private inFlight = new Map<number, number>();
  private card: CardAnim | null = null;
  private pending = new Map<ResourceId, number>();
  private bumps = new Map<ResourceId, number>();
  private progress = 0;
  private lostT = 0;
  private glintT = 2;
  private shake = 0;
  private trayGlow = 0;
  private unsubscribe: (() => void) | null = null;

  constructor(private game: Game) {
    this.ms = loadMarket(game);
  }

  enter(): void {
    this.layout();
    this.unsubscribe = this.game.display.onResize(() => this.layout());
    this.ms.tray.forEach((tile, k) => this.tray.push(this.entry(tile, this.ms.tiles[tile]!.kind, this.slotX(k), false)));
    this.ms.crates.forEach((c, k) => {
      if (c.at === "tray") this.crateTray.push(this.crateEntry(k, c.hits, this.crateSlotX(this.crateTray.length), false));
    });
    this.dropHeap(0.1, 0.12);
    this.progress = this.cleared();
  }

  exit(): void {
    this.unsubscribe?.();
  }

  private layout(): void {
    const { w, h } = this.game.display;
    const extra = h - 320;
    const btnY = h - 19 - Math.floor(extra * 0.2);
    this.trayY = btnY - 38;
    this.trayX = Math.floor((w - (TRAY_SLOTS * SLOT - 1)) / 2);
    this.cardY = 33 + Math.floor(extra * 0.1);
    this.areaTop = this.cardY + 36;
    this.areaBottom = this.trayY - 6;
    this.fitHeap();
    this.ui.clear();
    topBar.addButtons(this.ui, this.game);
    // The buttons keep a wider row than the short tray so they don't crowd each other.
    const row = Math.max(TRAY_SLOTS * SLOT - 1, BUTTON_ROW);
    const rowX = Math.floor((w - row) / 2);
    this.undoBtn = this.ui.add(new Button(rowX, btnY, 54, 14, "UNDO", () => this.doUndo(), {
      icon: (g, x, y) => g.sprite("mk_icon_undo", x, y),
    }));
    this.shuffleBtn = this.ui.add(new Button(rowX + row - 64, btnY, 64, 14, "SHUFFLE", () => this.doShuffle(), {
      icon: (g, x, y) => g.sprite("mk_icon_shuffle", x, y),
    }));
    this.lostUi.clear();
    this.lostUi.add(new Button(w / 2 - 34, 0, 68, 15, "TRY AGAIN", () => this.tryAgain(), { style: "primary" }));
  }

  /** Centre the current heap in the space between the card and the tray. */
  private fitHeap(): void {
    let x0 = Infinity, x1 = -Infinity, y0 = Infinity, y1 = -Infinity;
    for (const t of [...this.ms.tiles, ...this.ms.crates]) {
      const x = (t.x * STEP_X) / 2 - t.z * LAYER;
      const y = (t.y * STEP_Y) / 2 - t.z * LAYER;
      x0 = Math.min(x0, x);
      x1 = Math.max(x1, x + FW + THICK);
      y0 = Math.min(y0, y);
      y1 = Math.max(y1, y + FH + THICK);
    }
    if (x0 === Infinity) return;
    this.hx = Math.round((this.game.display.w - (x1 - x0)) / 2 - x0);
    this.hy = Math.round(this.areaTop + Math.max(0, (this.areaBottom - this.areaTop - (y1 - y0)) / 2) - y0);
  }

  private persist(): void {
    this.game.state.trades.market = this.ms;
    this.game.save();
  }

  // ---- geometry ----

  private tilePos(t: Spot): Point {
    return { x: this.hx + (t.x * STEP_X) / 2 - t.z * LAYER, y: this.hy + (t.y * STEP_Y) / 2 - t.z * LAYER };
  }

  private slotX(k: number): number {
    return this.trayX + k * SLOT;
  }

  /** Crates fill the tray from the right. */
  private crateSlotX(j: number): number {
    return this.slotX(TRAY_SLOTS - 1 - j);
  }

  /** A heap item: tile i, or crate ~i. */
  private spot(i: number): Spot {
    return i >= 0 ? this.ms.tiles[i]! : this.ms.crates[~i]!;
  }

  /** Free heap items, tiles and crates. */
  private freeIds(): Set<number> {
    return new Set([...freeTiles(this.ms), ...freeCrates(this.ms).map((k) => ~k)]);
  }

  private slotY(): number {
    return this.trayY + 5;
  }

  /** Heap items in drawing order: bottom layer first, then row by row. */
  private heapOrder(): number[] {
    return [
      ...this.ms.tiles.flatMap((t, i) => (t.at === "heap" ? [i] : [])),
      ...this.ms.crates.flatMap((c, k) => (c.at === "heap" ? [~k] : [])),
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
    return this.ms.tiles.filter((t) => t.at === "gone").length / this.ms.tiles.length;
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

  private entry(tile: number, kind: number, x: number, arriving: boolean): TrayEntry {
    return { uid: ++this.uid, tile, round: this.ms.roundId, kind, x, arriving };
  }

  private crateEntry(crate: number, bands: number, x: number, arriving: boolean): CrateEntry {
    return { uid: ++this.uid, crate, round: this.ms.roundId, bands, x, arriving };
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
    if (this.ms.lost && this.lostT > 0.3 && this.lostUi.down(p)) return;
    this.downAt = null;
    if (this.ui.down(p)) return;
    this.downAt = p;
    const i = this.ms.lost ? null : this.tileAt(p);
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
    if (i !== null && this.tileAt(p) === i) this.tapTile(i);
    else if (i === null && !this.ms.lost && isTap(this.downAt, p) && this.tileAt(p) === null) this.tapBackdrop(p);
    this.pointerCancel();
  }

  /** The bare back wall or counter. */
  private tapBackdrop(p: Point): void {
    const tx = this.trayX - 5;
    const inTray = p.x >= tx - 2 && p.x < tx + TRAY_SLOTS * SLOT + 11 && p.y >= this.trayY - 2 && p.y < this.trayY + 37;
    if (inTray) return;
    if (p.y >= this.trayY + 14) return this.critters.play("mouse", p.x, p.y);
    if (p.y > this.cardY + 36) this.critters.play("spider", p.x, p.y, { top: Math.max(this.cardY + 33, p.y - 34) });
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
    const t = this.ms.tiles[i]!;
    const kind = t.kind;
    const from = this.tilePos(t);
    const round = this.ms.roundId;
    const order = { patron: this.ms.patron, occasion: this.ms.occasion, reward: this.ms.reward };
    // Visual slot: right after its twins, else at the end (matches the rules).
    let at = this.tray.length;
    this.tray.forEach((e, k) => {
      if (e.kind === kind && e.clear === undefined) at = k + 1;
    });
    const r = take(this.ms, i);
    if (!r) return;
    const e = this.entry(i, kind, this.slotX(at), true);
    e.round = round;
    this.tray.splice(at, 0, e);
    this.dark.delete(i);

    if (!r.won) this.shineFreed(before);
    this.puff(from.x + FW / 2, from.y + FH, ["f", "e"], 3);
    audio.sfx("pick");
    this.flyers.push({
      kind, from: { x: from.x, y: from.y - 3 }, to: { x: e.x, y: this.slotY() }, t: 0, dur: 0.26, arc: 14, delay: 0, entry: e,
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
    const c = this.ms.crates[k]!;
    const from = this.tilePos(c);
    const r = take(this.ms, ~k);
    if (!r) return;
    const e = this.crateEntry(k, c.hits, this.crateSlotX(this.crateTray.filter((x) => x.open === undefined).length), true);
    this.crateTray.push(e);
    this.dark.delete(~k);
    this.shineFreed(before);
    this.puff(from.x + FW / 2, from.y + FH, ["c", "d"], 4);
    audio.sfx("pick");
    this.flyers.push({
      kind: ~c.hits, from: { x: from.x, y: from.y - 3 }, to: { x: e.x, y: this.slotY() }, t: 0, dur: 0.3, arc: 12, delay: 0, crate: e,
      land: () => {
        e.arriving = false;
        e.squash = 0;
        audio.sfx(r.lost ? "invalid" : "drop");
        if (r.lost) this.lostT = 0.0001;
      },
    });
    if (!this.crateHinted && !r.lost) {
      this.crateHinted = true;
      this.game.toasts.show(`SELL ${c.hits} SET${c.hits > 1 ? "S" : ""} TO OPEN THE CRATE`);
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
    if (this.ms.undosLeft <= 0) {
      this.game.toasts.show("NO UNDOS LEFT THIS ORDER");
      audio.sfx("invalid");
      return;
    }
    const i = undo(this.ms);
    if (i === null) {
      this.game.toasts.show(this.ms.tray.length ? "CAN'T UNDO PAST A CLEARED SET" : "NOTHING TO UNDO");
      audio.sfx("invalid");
      return;
    }
    audio.sfx("undo");
    if (i < 0) return this.undoCrate(~i);
    const k = this.tray.findIndex((e) => e.tile === i && e.round === this.ms.roundId && e.clear === undefined);
    const e = this.tray[k];
    const to = this.tilePos(this.ms.tiles[i]!);
    if (k >= 0) this.tray.splice(k, 1);
    // Still on its way to the tray: turn it around from where it is now.
    const going = e ? this.flyers.find((f) => f.entry === e) : undefined;
    if (going) this.flyers = this.flyers.filter((f) => f !== going);
    this.lostT = 0;
    this.inFlight.set(i, (this.inFlight.get(i) ?? 0) + 1);
    this.flyers.push({
      kind: this.ms.tiles[i]!.kind, from: going ? this.flyerPos(going) : { x: e?.x ?? this.slotX(0), y: this.slotY() }, to, t: 0, dur: 0.3, arc: 16, delay: 0,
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
    const j = this.crateTray.findIndex((e) => e.crate === k && e.round === this.ms.roundId && e.open === undefined);
    const e = this.crateTray[j];
    if (j >= 0) this.crateTray.splice(j, 1);
    // Still on its way to the tray: turn it around from where it is now.
    const going = e ? this.flyers.find((f) => f.crate === e) : undefined;
    if (going) this.flyers = this.flyers.filter((f) => f !== going);
    const id = ~k;
    this.lostT = 0;
    this.inFlight.set(id, (this.inFlight.get(id) ?? 0) + 1);
    this.flyers.push({
      kind: ~this.ms.crates[k]!.hits, from: going ? this.flyerPos(going) : { x: e?.x ?? this.crateSlotX(0), y: this.slotY() },
      to: this.tilePos(this.ms.crates[k]!), t: 0, dur: 0.3, arc: 16, delay: 0,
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
    if (this.ms.lost) return;
    if (this.ms.shufflesLeft <= 0) {
      this.game.toasts.show("NO SHUFFLES LEFT THIS ORDER");
      audio.sfx("invalid");
      return;
    }
    const old = this.ms.tiles.map((t) => t.kind);
    if (!shuffle(this.ms)) {
      this.game.toasts.show(this.ms.undosLeft > 0 ? "TRAY TOO FULL - TRY UNDO" : "TRAY TOO FULL TO SHUFFLE");
      audio.sfx("invalid");
      return;
    }
    audio.sfx("slide");
    this.ms.tiles.forEach((t, i) => {
      if (t.at !== "heap") return;
      this.flips.set(i, { t: -(t.x + t.y) * 0.012 - t.z * 0.03, old: old[i]! });
    });
    this.persist();
  }

  private tryAgain(): void {
    restart(this.ms);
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
    const cx = this.game.display.w / 2;
    const cy = (this.areaTop + this.areaBottom) / 2;
    // Confetti in every colour of the goods just sold.
    const colors = [...new Set(Object.values(GOOD_COLORS).flat())];
    for (let k = 0; k < 36; k++) {
      this.fx.add({ x: cx + rand(-40, 40), y: cy + rand(-10, 20), vx: rand(-45, 45), vy: rand(-120, -50), g: 150, drag: 0.3, life: rand(0.9, 1.5), color: pickOne(colors), size: 2, windy: 8 });
    }
    this.fx.burst(cx, cy, 14, 40, { life: 0.7, twinkle: true, drag: 0.1 }, ["6", "g"]);
    this.shake = 0.06;
    this.reward(reward, this.game.display.w / 2, this.cardY + 40, 0.5);
  }

  /** Grant resources and fly their icons to the counters in the top bar. */
  private reward(b: Bundle, x: number, y: number, delay = 0): void {
    b = this.game.grant(b);
    entries(b).forEach(([id, n], k) => {
      const icon = RESOURCES[id].icon;
      this.floaters.push({ text: `+${n}`, icon, x: x - 6 + k * 24, y: y + 8, t: -delay, color: "f" });
      const shown = Math.min(n, 6);
      const per = n / shown;
      for (let m = 0; m < shown; m++) {
        const amount = Math.round(per * (m + 1)) - Math.round(per * m);
        this.pending.set(id, (this.pending.get(id) ?? 0) + amount);
        this.flyers.push({
          sprite: icon, from: { x: x + rand(-8, 8), y: y + rand(-4, 4) }, to: this.counterPos(id), t: 0, dur: 0.45 + m * 0.02,
          arc: rand(10, 25), delay: delay + 0.12 + k * 0.1 + m * 0.06,
          land: () => {
            this.pending.set(id, (this.pending.get(id) ?? 0) - amount);
            this.bumps.set(id, 0.2);
          },
        });
      }
    });
  }

  private puff(x: number, y: number, colors: PaletteKey[], n: number): void {
    for (let k = 0; k < n; k++) this.fx.add({ x: x + rand(-6, 6), y: y + rand(-2, 1), vx: rand(-18, 18), vy: rand(-18, -4), drag: 0.05, life: rand(0.25, 0.45), color: pickOne(colors) });
  }

  // ---- frame ----

  update(dt: number): void {
    // Background animation steps on the calm clock (see engine/fx.ts).
    this.calm.tick(dt);
    this.time = this.calm.t;
    this.shake = Math.max(0, this.shake - dt);
    if (this.card) {
      this.card.t += dt;
      if (this.card.t > 1.7) this.card = null;
    }
    if (this.ms.lost && this.lostT > 0) this.lostT += dt;
    for (const [k, v] of this.bumps) (v - dt <= 0 ? this.bumps.delete(k) : this.bumps.set(k, v - dt));
    for (const f of this.floaters) f.t += dt;
    this.floaters = this.floaters.filter((f) => f.t < 1.2);

    // Heap tiles: drops, flips, shines, darkness.
    for (const [i, t] of this.drops) (t + dt > 0.45 ? this.drops.delete(i) : this.drops.set(i, t + dt));
    for (const [i, f] of this.flips) {
      f.t += dt;
      if (f.t > 0.32) this.flips.delete(i);
    }
    for (const [i, s] of this.shine) {
      s.t += dt;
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
    const fill = this.ms.lost ? 1 : this.ms.tray.length >= TRAY_SLOTS - 1 ? 0.8 : this.ms.tray.length >= TRAY_SLOTS - 2 ? 0.45 : 0;
    this.trayGlow = lerp(this.trayGlow, fill, Math.min(1, dt * 4));

    const target = this.card && this.card.t < 1.15 ? 1 : this.cleared();
    this.progress = lerp(this.progress, target, Math.min(1, dt * 6));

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
    this.ambient(dt, free);
    this.undoBtn.enabled = this.ms.undo.length > 0 && this.ms.undosLeft > 0;
    this.shuffleBtn.enabled = !this.ms.lost && this.ms.shufflesLeft > 0 && this.ms.tiles.some((t) => t.at === "heap");
    this.undoBtn.label = `UNDO ${this.ms.undosLeft}`;
    this.shuffleBtn.label = `SHUFFLE ${this.ms.shufflesLeft}`;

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
      this.floaters.push({ text: "SOLD!", x, y: y - 14, t: 0, color: "6" });
    }
  }

  /** A crate bursts open: boards fly and the goods inside twinkle. */
  private burstCrate(e: CrateEntry): void {
    const x = e.x + FW / 2;
    const y = this.slotY() + FH / 2;
    this.fx.burst(x, y, 10, 60, { g: 140, drag: 0.06, size: 2 }, ["c", "d", "b", "a"]);
    this.fx.burst(x, y - 2, 5, 28, { life: 0.5, twinkle: true, drag: 0.05 }, ["6", "g"]);
    this.floaters.push({ text: "OPEN!", x, y: y - 14, t: 0, color: "e" });
  }

  /** Little bits of life: an occasional glint across a free tile. */
  private ambient(dt: number, free: Set<number>): void {
    this.glintT -= dt;
    if (this.glintT <= 0) {
      this.glintT = rand(3, 6);
      const cands = [...free].filter((i) => i >= 0 && this.visible(i) && !this.shine.has(i));
      if (cands.length) this.shine.set(pickOne(cands), { t: 0, a: 0.55 });
    }
    // Per second, so a fast screen doesn't sparkle more.
    if (this.trayGlow > 0.4 && chance(dt * 1.2 * this.trayGlow)) {
      this.fx.add({ x: this.trayX + rand(0, TRAY_SLOTS * SLOT), y: this.trayY + 1, vy: -10, life: 0.5, twinkle: true, color: "g", calm: true });
    }
  }

  draw(g: Gfx): void {
    const sh = this.shake > 0 ? Math.round(rand(-1, 1) * this.shake * 10) : 0;
    if (sh) {
      g.ctx.save();
      g.ctx.translate(sh, 0);
    }
    this.drawBackdrop(g);
    this.drawHeap(g);
    this.critters.draw(g);
    this.drawTray(g);
    if (this.ms.lost && this.lostT > 0.25) this.drawLost(g);
    this.fx.draw(g);
    for (const f of this.flyers) this.drawFlyer(g, f);
    if (sh) g.ctx.restore();

    this.drawAwning(g);
    this.drawCard(g);
    this.drawTopBar(g);
    for (const f of this.floaters) {
      if (f.t < 0) continue;
      const k = easeOutQuad(clamp01(f.t / 1.2));
      const y = Math.round(f.y - k * 14);
      if (f.t > 0.9 && Math.floor(f.t * 20) % 2 === 0) continue;
      if (f.icon) {
        g.sprite(f.icon, f.x - 9, y - 1);
        g.text(f.text, f.x, y, f.color, { shadow: "0" });
      } else {
        g.text(f.text, f.x, y, f.color, { align: "center", shadow: "0" });
      }
    }
    this.ui.draw(g);
    if (this.ms.lost && this.lostT > 0.25) this.lostUi.draw(g);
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
    let kind = i >= 0 ? this.ms.tiles[i]!.kind : ~this.ms.crates[~i]!.hits;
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
      g.rectA(p.x + 2, p.y + FH + THICK - 1, FW + 1, 3, "0", 0.12);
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
    const x = this.trayX - 5;
    const y = this.trayY;
    const w = TRAY_SLOTS * SLOT - 1 + 10;
    const h = 34;
    g.rectA(x + 2, y + h, w - 2, 3, "0", 0.3);
    g.panel(x, y, w, h, "c", "0", "d");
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
      g.rect(sx, this.slotY(), FW, 1, "a");
      g.rect(sx, this.slotY(), 1, FH + 2, "a");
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

  private flyerPos(f: Flyer): Point {
    const t = clamp01(f.t);
    return { x: lerp(f.from.x, f.to.x, easeInOut(t)), y: lerp(f.from.y, f.to.y, t) - Math.sin(t * Math.PI) * f.arc };
  }

  private drawFlyer(g: Gfx, f: Flyer): void {
    if (f.delay > 0) return;
    const t = clamp01(f.t);
    const { x, y } = this.flyerPos(f);
    if (f.kind !== undefined) {
      const lift = Math.sin(t * Math.PI);
      g.rectA(x + 4, lerp(f.from.y, f.to.y, t) + FH + 2, FW - 4, 2, "0", 0.15 + lift * 0.05);
      this.drawTile(g, x, y, f.kind, { thick: 3, sx: 1 + lift * 0.04, sy: 1 + lift * 0.04 });
    } else if (f.sprite) {
      g.sprite(f.sprite, x, y, { center: true });
    }
  }

  private drawBackdrop(g: Gfx): void {
    g.clear("b");
    // The stall's back wall: upright boards with seams and a few nails.
    for (let x = 0; x < g.w; x += 15) {
      g.rect(x, 0, 1, g.h, "a");
      g.rect(x + 1, 0, 1, g.h, "c");
      const nail = 40 + ((x * 37) % 50);
      for (let y = nail; y < g.h; y += 90) g.pixel(x + 7, y, "a");
    }
    // Counter top under the tray.
    const cy = this.trayY + 14;
    g.rect(0, cy, g.w, g.h - cy, "c");
    g.rect(0, cy, g.w, 1, "e");
    g.rect(0, cy + 1, g.w, 1, "d");
    for (let y = cy + 9; y < g.h; y += 9) g.rect(0, y, g.w, 1, "b");
  }

  /** Striped awning with a scalloped edge that flutters in the wind. */
  private drawAwning(g: Gfx): void {
    const top = 17;
    const h = 9 + Math.floor((this.cardY - 33) / 2);
    g.rectA(0, top + h + 2, g.w, 3, "0", 0.18);
    for (let x = -2, k = 0; x < g.w; x += 10, k++) {
      const red = k % 2 === 0;
      const flap = sway(this.time, x, 1);
      g.rect(x, top, 10, h, red ? "i" : "f");
      g.rect(x, top, 10, 1, red ? "k" : "6");
      g.rect(x + 9, top + 1, 1, h - 1, red ? "j" : "e");
      // Tongue below the edge.
      g.rect(x + 1, top + h, 8, 2 + Math.max(0, flap), red ? "i" : "f");
      g.rect(x + 2, top + h + 2 + Math.max(0, flap), 6, 1, red ? "i" : "f");
      g.rect(x + 1, top + h + 2 + Math.max(0, flap), 1, 1, "0");
      g.rect(x + 8, top + h + 2 + Math.max(0, flap), 1, 1, "0");
      g.rect(x + 2, top + h + 3 + Math.max(0, flap), 6, 1, "0");
      g.rect(x, top + h, 1, 2 + Math.max(0, flap), "0");
      g.rect(x + 9, top + h, 1, 2 + Math.max(0, flap), red ? "j" : "e");
    }
    g.rect(0, top + 3, g.w, 1, "0");
  }

  private drawTopBar(g: Gfx): void {
    topBar.draw(g, "MARKET STALL", "g", this.counters());
  }

  private drawCard(g: Gfx): void {
    const r = { x: 6, y: this.cardY, w: g.w - 12, h: 30 };
    let info: CardAnim["old"] = { patron: this.ms.patron, occasion: this.ms.occasion, reward: this.ms.reward };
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
        info = { patron: this.ms.patron, occasion: this.ms.occasion, reward: this.ms.reward };
        dy = Math.round((1 - easeOutBack(clamp01((c.t - 1.15) / 0.5))) * -60);
      }
    }
    const y = r.y + dy;
    if (dy === 0) g.rectA(r.x + 2, r.y + r.h + 1, r.w - 4, 2, "0", 0.35);
    g.panel(r.x, y, r.w, r.h, thanks ? "p" : "f", thanks ? "n" : "a");
    g.text(info.patron, r.x + 6, y + 4, "a");
    if (thanks) {
      g.text("THANK YOU!", r.x + 6, y + 12, "n");
      g.text("JUST IN TIME.", r.x + 6, y + 20, "n");
      g.sprite("ui_heart", r.x + r.w - 16, y + 13 + Math.round(Math.sin(this.time * 4)), { center: true });
      return;
    }
    g.text("STOCK MY STALL FOR", r.x + 6, y + 12, "8");
    g.text(info.occasion, r.x + 6, y + 19, "b");
    // Reward, right-aligned.
    const items = entries(info.reward);
    let x = r.x + r.w - 5;
    for (const [id, n] of [...items].reverse()) {
      x -= String(n).length * 4;
      g.text(String(n), x, y + 5, "a");
      x -= 9;
      g.sprite(RESOURCES[id].icon, x, y + 4);
      x -= 4;
    }
    // Progress: a little shelf filling with goods.
    const bw = 40;
    const bx = r.x + r.w - 5 - bw;
    const by = y + 21;
    g.rect(bx, by, bw, 4, "a");
    g.rect(bx + 1, by + 1, bw - 2, 2, "e");
    const fillW = Math.round((bw - 2) * clamp01(this.progress));
    if (fillW > 0) {
      g.rect(bx + 1, by + 1, fillW, 2, "p");
      g.rect(bx + 1, by + 1, fillW, 1, "q");
    }
    if (!c || c.t > 1.15) g.text(String(this.ms.tiles.filter((t) => t.at !== "gone").length), bx - 3, by - 1, "c", { align: "right" });
  }

  private drawLost(g: Gfx): void {
    const k = easeOutBack(clamp01((this.lostT - 0.25) / 0.35));
    const w = 120;
    const h = this.ms.undosLeft > 0 ? 62 : 52;
    const x = Math.round((g.w - w) / 2);
    const y = Math.round((this.areaTop + this.areaBottom) / 2 - h / 2 - (1 - k) * 24);
    g.rectA(0, this.cardY + 32, g.w, this.trayY - this.cardY - 34, "0", 0.35 * clamp01((this.lostT - 0.25) / 0.2));
    g.rectA(x + 2, y + h, w - 2, 3, "0", 0.3);
    g.panel(x, y, w, h, "f", "a");
    g.text("THE TRAY IS FULL", g.w / 2, y + 6, "a", { align: "center" });
    g.text("NO HARM DONE -", g.w / 2, y + 17, "c", { align: "center" });
    g.text("SAME HEAP, FRESH START", g.w / 2, y + 24, "c", { align: "center" });
    if (this.ms.undosLeft > 0) g.text("OR UNDO A TILE", g.w / 2, y + 52, "8", { align: "center" });
    const b = this.lostUi.buttons[0]!;
    b.y = y + 33;
  }
}
