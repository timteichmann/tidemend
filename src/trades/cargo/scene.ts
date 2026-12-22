// SPDX-FileCopyrightText: 2026 Tim Teichmann
// SPDX-License-Identifier: AGPL-3.0-only
/**
 * Cargo Dock screen: the order on a card on top, then the loading yard on
 * the quay: a timber loading frame of pallet bays on the flagstones, and
 * below it the cart with the three crates to load. Undo / restart / hint
 * along the wet stone foot.
 *
 * Drag a crate from the cart into the frame; it is held a little above the
 * finger, and a pale outline shows where it would go and which loads it
 * would finish. A row or column filled from end to end is a load: its
 * crates rise as the crane swings them aboard. Hint shows a good place for
 * one of the crates.
 *
 * The rules live in logic.ts and change instantly; everything here only
 * animates the result. When the order is loaded, the frame's crates go up
 * too, the card says thanks and a fresh frame slides in.
 * Resource counters lag behind until the reward icons arrive.
 */
import { Critters, isTap } from "../../art/critters";
import type { Game } from "../../core/game";
import type { Bundle, ResourceId } from "../../core/resources";
import { audio } from "../../engine/audio";
import type { Point } from "../../engine/display";
import { CalmClock, Particles, clamp01, easeInQuad, easeOutBack, easeOutQuad, lerp, pickOne, rand } from "../../engine/fx";
import type { Gfx } from "../../engine/gfx";
import { msg, t } from "../../engine/i18n";
import { Layer, Stamps } from "../../engine/layer";
import { hash2 } from "../../engine/rng";
import { face, water } from "../../engine/shade";
import { PALETTE, tone, type PaletteKey } from "../../engine/palette";
import { blockAt, boardShadow, falloff, footShadow, lightMap, type Wash } from "../backdrop";
import { cardAsk, cardAway, cardDrop, cardHeart, cardHop, cardPanel, cardPay, cardThanks, signY } from "../card";
import { recordFind } from "../finds";
import { drawInfo, drawSide, payFrom, type Rect } from "../frame";
import { FindLabel } from "../rewards";
import { loadTrade } from "../stage";
import { TradeScene } from "../tradeScene";
import {
  CART, SEALED, CELLS, COLS, EMPTY, ROWS, BARREL, SHAPES, sealedWaiting, cover, loadsLeft, finishPuzzle, fits, fullLines, hint, isSolved,
  lineCells, newCargo, parseCargo, place, restart, takeSealed, undo,
  type Hint, type CargoState, type Crate,
} from "./logic";

const TOP_RESOURCES: ResourceId[] = ["timber"];
const CARD_Y = 22;
const CARD_H = 32;
const SLIDE_OUT = 0.35;
const SLIDE_IN = 0.5;
const THANKS = 1.8;
/** The timber frame round the bays. */
const FRAME = 5;
/** Wet flagstones along the foot, under the status line and the buttons. */
const FOOT = 38;
/** On its side: a thinner strip of it along the play area's foot. */
const SIDE_FOOT = 8;
/** On its side: the least of the harbour water showing above the quay's edge, and the most it gets of the spare height. */
const SIDE_WATER = 6;
const SIDE_WATER_MAX = 24;
/** The cart's crates are drawn at `mini` px a bay (see Geo): this many on small screens, more on roomy ones. */
const MINI = 9;
const MINI_BIG = 12;
/** Room for the cart under the frame, for crates up to three bays tall at `mini` px. */
const cartH = (mini: number) => 3 * mini + 19;
/** The cart's bed across, on its side: three bays at `mini` px and a margin. */
const cartW = (mini: number) => 3 * mini + 16;
/** Down the column on its side, from one slot's tray to the next. */
const slotStep = (mini: number) => 3 * mini + 12;
/** A press moves this far before it is a drag. */
const DRAG_START = 3;
/** Loads rising out of the frame, and crates gliding back to the cart. */
const RISE = 0.45;
const GLIDE = 0.18;

/** What the frame shows: the live order, or the finished one while it celebrates. */
interface View {
  grid: number[];
}

interface Celebration {
  t: number;
  view: View;
  who: string;
  burst: boolean;
}

interface Geo {
  /** Bay size, and the top left of bay 0. */
  S: number;
  x: number;
  y: number;
  /** The cart's slots: the centre across of each, and its tray's top. Upright they sit in a row under the frame, on its side in a column beside it. */
  slots: Point[];
  /** The cart's bed, the pallet the slots lie on. */
  bed: Rect;
  /** Px a bay of the crates on the cart. */
  mini: number;
  /** The quay's edge: water above it, flagstones below. */
  edge: number;
}

interface Drag {
  slot: number;
  /** Where in the crate (in bays) the finger holds it. */
  gx: number;
  gy: number;
  p: Point;
  /** Shown size, a bay: grows from MINI to S as it is picked up. */
  s: number;
}

/** Bays lifting out as a load goes aboard: what they held and time since. */
interface Rising {
  cell: number;
  was: number;
  t: number;
}

/** The colours of each crate: highlight, base, shadow, and the plank joints. Plain deal, painted blue, painted green; the sealed crate is pale deal. */
const TONES: Record<number, readonly [PaletteKey, PaletteKey, PaletteKey, PaletteKey]> = {
  1: ["e", "d", "c", "b"],
  2: ["4", "3", "2", "1"],
  3: ["p", "o", "n", "n"],
  [SEALED]: ["f", "e", "d", "c"],
};

/** Width and height of a crate shape, in bays. */
function extent(shape: number): [number, number] {
  const sh = SHAPES[shape]!;
  return [Math.max(...sh.map(([x]) => x)) + 1, Math.max(...sh.map(([, y]) => y)) + 1];
}

export class CargoScene extends TradeScene<CargoState> {
  private time = 0;
  private calm = new CalmClock();

  // ---- input ----
  private down: { slot: number | null; at: Point } | null = null;
  private drag: Drag | null = null;

  // ---- visual-only state ----
  private fx = new Particles();
  /** Gulls over the water, mice in the yard (art/critters.ts). */
  private critters = new Critters(() => ({ left: this.board.play.x, right: this.board.w }));
  private rising: Rising[] = [];
  /** Bays just set, with time since: they settle with a bump. */
  private pops = new Map<number, number>();
  /** Crates gliding back to the cart after a drop that didn't fit: from where, at what size, time since. */
  private glides = new Map<number, { from: Point; s: number; t: number }>();
  /** Cart slots just filled, with time since. */
  private fresh = new Map<number, number>();
  private party: Celebration | null = null;
  private findLabel = new FindLabel();
  private enterT = 10;
  private cardT = 10;
  private note: { text: string; t: number; warn: boolean } | null = null;
  private shownHint: Hint | null = null;
  private roomLayer = new Layer();
  private stamps = new Stamps(256);

  constructor(game: Game) {
    super(game, "cargo", loadTrade(game, "cargo", parseCargo, newCargo), TOP_RESOURCES);
    // An order saved finished is handed in right away.
    if (isSolved(this.s)) {
      // Done but not handed in (saved just then): pay it, and the seal, without the show.
      const { reward, sealed } = this.collect();
      if (sealed) this.game.grant(sealed, false);
      this.handIn(reward);
    }
  }

  enter(): void {
    super.enter();
    this.enterT = 0;
    this.cardT = 0;
    for (let k = 0; k < CART; k++) this.fresh.set(k, -0.1 * k);
  }

  protected layout(): void {
    this.resetButtons();
    this.addPlayButtons(() => this.doUndo(), () => this.doRestart(), () => this.doHint());
  }

  // ---- geometry ----

  /** On its side, zoomed where the bays come out bigger than they ever get unzoomed: the frame at the least bay size, the cart beside it. */
  protected boardSize(): { w: number; h: number } {
    return { w: COLS * 16 + 2 * FRAME + 8 + cartW(MINI) + 12, h: SIDE_WATER + 8 + ROWS * 16 + 2 * FRAME + 2 + SIDE_FOOT };
  }

  /** The wet stone's top. */
  private floorY(): number {
    return this.board.h - (this.frame.landscape ? SIDE_FOOT : FOOT);
  }

  private view(): View {
    const p = this.party;
    if (p && p.t < THANKS + SLIDE_OUT) return p.view;
    return this.s;
  }

  private geo(): Geo {
    if (this.frame.landscape) return this.sideGeo();
    const { w, h } = this.board;
    const top = CARD_Y + CARD_H + 6;
    const bottom = h - FOOT - 4;
    const room = bottom - top - cartH(MINI) - 2 * FRAME - 4;
    const S = Math.max(16, Math.min(26, Math.floor((w - 8 - 2 * FRAME) / COLS), Math.floor(room / ROWS)));
    const fh = ROWS * S + 2 * FRAME;
    const mini = bottom - top - fh - cartH(MINI_BIG) - 4 >= 0 ? MINI_BIG : MINI;
    const CART_H = cartH(mini);
    const slack = Math.max(0, bottom - top - fh - CART_H - 4);
    // Spare height goes above the frame first (the crane and the stacked crates show there), some below.
    const y = top + Math.floor(slack * 0.6) + FRAME;
    const x = Math.floor((w - COLS * S) / 2);
    const cartY = y + ROWS * S + FRAME + 4 + Math.floor(slack * 0.15);
    const span = Math.min(w - 16, 3 * (mini * 3 + 19));
    const slots = Array.from({ length: CART }, (_, k) => ({ x: Math.round(w / 2 - span / 2 + span * (k + 0.5) / CART), y: cartY }));
    // The water beyond the quay's edge: a strip behind the card, never more than a band, so the yard takes the rest.
    const edge = Math.max(CARD_Y + CARD_H + 4, Math.min(y - FRAME - 30, CARD_Y + CARD_H + 44));
    const bx = slots[0]!.x - 30;
    const bed = { x: bx, y: cartY, w: slots[CART - 1]!.x - slots[0]!.x + 60, h: cartH(mini) - 6 };
    return { S, x, y, slots, mini, edge, bed };
  }

  /**
   * On its side: a strip of water above the quay's edge, the frame on the
   * flagstones and the cart's slots in a column beside it, the two centred
   * in the play area. Spare height widens the water first, a little.
   */
  private sideGeo(): Geo {
    const { play, top } = this.board;
    const foot = this.floorY();
    const yard = top + SIDE_WATER + 8;
    const roomH = foot - 2 - yard - 2 * FRAME;
    const roomW = play.w - 12 - 8 - cartW(MINI) - 2 * FRAME;
    const S = Math.max(16, Math.min(26, Math.floor(roomW / COLS), Math.floor(roomH / ROWS)));
    const fw = COLS * S + 2 * FRAME;
    const fh = ROWS * S + 2 * FRAME;
    // The bigger crates on the cart where their column fits beside the frame and within its height.
    const mini = play.w - 12 - fw - 8 - cartW(MINI_BIG) >= 0 && CART * slotStep(MINI_BIG) <= Math.max(fh, foot - 4 - yard) ? MINI_BIG : MINI;
    const slack = Math.max(0, foot - 2 - yard - fh);
    const more = Math.min(SIDE_WATER_MAX, Math.floor(slack * 0.6));
    const edge = top + SIDE_WATER + more;
    const y = yard + more + Math.floor((slack - more) / 2) + FRAME;
    const cw = cartW(mini);
    const x0 = play.x + Math.floor((play.w - (fw + 8 + cw)) / 2);
    const x = x0 + FRAME;
    const cx = x0 + fw + 8 + Math.floor(cw / 2);
    const step = slotStep(mini);
    const mid = y + Math.floor((ROWS * S) / 2);
    // The column centred on the frame's middle, kept off the quay's edge and the foot.
    const y0 = Math.max(edge + 10, Math.min(foot - 2 - CART * step, mid - Math.floor((CART * step) / 2)));
    const slots = Array.from({ length: CART }, (_, k) => ({ x: cx, y: y0 + k * step }));
    const bed = { x: x0 + fw + 8, y: y0 - 2, w: cw, h: CART * step - 2 };
    return { S, x, y, slots, mini, edge, bed };
  }

  /** Top left of the crate in slot `k` on the cart, at MINI px a bay. */
  private slotTopLeft(k: number, crate: Crate, g = this.geo()): Point {
    const [cw, ch] = extent(crate.shape);
    const s = g.slots[k]!;
    return { x: s.x - Math.round((cw * g.mini) / 2), y: s.y + 4 + Math.round((3 * g.mini - ch * g.mini) / 2) };
  }

  // ---- for the lesson (see lesson.ts) ----

  /** The crate in cart slot `k` on the screen, or null if it is gone. */
  lessonSlot(k: number): Rect | null {
    const crate = this.s.cart[k];
    if (!crate) return null;
    const g = this.geo();
    const tl = this.slotTopLeft(k, crate, g);
    const [cw, ch] = extent(crate.shape);
    return this.screenRect({ x: tl.x, y: tl.y, w: cw * g.mini, h: ch * g.mini });
  }

  /** The bays the crate in slot `k` covers with its top left at bay `at`, on the screen. */
  lessonBays(k: number, at: number): Rect | null {
    const crate = this.s.cart[k];
    if (!crate) return null;
    const g = this.geo();
    const [cw, ch] = extent(crate.shape);
    return this.screenRect({ x: g.x + (at % COLS) * g.S, y: g.y + Math.floor(at / COLS) * g.S, w: cw * g.S, h: ch * g.S });
  }

  /**
   * Where to let go of the crate in slot `k`, picked up by its middle, for it
   * to land at bay `at`: the bays, as far below as it is held above the finger.
   */
  lessonDrop(k: number, at: number): Rect | null {
    const crate = this.s.cart[k];
    if (!crate) return null;
    const g = this.geo();
    const [cw, ch] = extent(crate.shape);
    const lift = Math.round(lerp(4, g.S * 1.1, clamp01((g.S - g.mini) / 6)));
    return this.screenRect({ x: g.x + (at % COLS) * g.S, y: g.y + Math.floor(at / COLS) * g.S + lift, w: cw * g.S, h: ch * g.S });
  }

  /** The cart slot whose crate is under `p`, if any (generously: anywhere in its third of the cart). */
  private slotAt(p: Point): number | null {
    const g = this.geo();
    let best: number | null = null;
    let bd = Infinity;
    g.slots.forEach((s, k) => {
      if (!this.s.cart[k] || this.glides.has(k)) return;
      if (p.y < s.y - 4 || p.y > s.y + cartH(g.mini) || Math.abs(p.x - s.x) >= 24) return;
      // Nearest across in the row upright; in the column on its side, nearest up and down too.
      const d = Math.abs(p.x - s.x) + Math.abs(p.y - (s.y + 4 + 1.5 * g.mini));
      if (d < bd) {
        bd = d;
        best = k;
      }
    });
    return best;
  }

  /** The dragged crate's top left on screen, held a little above the finger. */
  private dragTopLeft(d: Drag): Point {
    const g = this.geo();
    const lift = Math.round(lerp(4, g.S * 1.1, clamp01((d.s - g.mini) / 6)));
    return { x: Math.round(d.p.x - d.gx * d.s), y: Math.round(d.p.y - d.gy * d.s - lift) };
  }

  /** The bay the dragged crate's top left would go into, if it fits there (or right next to it). */
  private snap(d: Drag): number | null {
    const g = this.geo();
    const crate = this.s.cart[d.slot];
    if (!crate) return null;
    const tl = this.dragTopLeft(d);
    const fx = (tl.x - g.x) / g.S;
    const fy = (tl.y - g.y) / g.S;
    const [cw, ch] = extent(crate.shape);
    if (fx < -0.6 || fy < -0.6 || fx > COLS - cw + 0.6 || fy > ROWS - ch + 0.6) return null;
    const bx = Math.round(fx);
    const by = Math.round(fy);
    const tries: [number, number, number][] = [];
    for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) tries.push([bx + dx, by + dy, (bx + dx - fx) ** 2 + (by + dy - fy) ** 2]);
    tries.sort((a, b) => a[2] - b[2]);
    for (const [x, y, dist] of tries) {
      if (dist > 0.7) break;
      if (x < 0 || y < 0 || x >= COLS || y >= ROWS) continue;
      if (fits(this.s.grid, crate.shape, y * COLS + x)) return y * COLS + x;
    }
    return null;
  }

  private busy(): boolean {
    return this.party !== null;
  }

  // ---- input ----

  pointerDown(p: Point): void {
    this.down = null;
    if (this.ui.down(p)) return;
    if (this.busy()) return;
    p = this.toBoard(p);
    this.down = { slot: this.slotAt(p), at: p };
  }

  pointerMove(p: Point): void {
    this.ui.move(p);
    p = this.toBoard(p);
    const d = this.drag;
    if (d) {
      d.p = p;
      return;
    }
    const dn = this.down;
    if (dn && dn.slot !== null && Math.hypot(p.x - dn.at.x, p.y - dn.at.y) > DRAG_START) this.startDrag(dn.slot, dn.at, p);
  }

  pointerUp(p: Point): void {
    if (this.ui.up(p)) return;
    p = this.toBoard(p);
    const d = this.drag;
    const dn = this.down;
    this.down = null;
    this.drag = null;
    if (this.busy()) return;
    if (d) return this.drop(d);
    if (dn && dn.slot !== null && isTap(dn.at, p)) {
      // A tap on a crate: a wiggle, and how to set it.
      this.fresh.set(dn.slot, 0);
      audio.sfx("tick", 2);
      this.note = { text: t("Drag a crate into the frame"), t: 0, warn: false };
      return;
    }
    if (dn && isTap(dn.at, p)) this.tapScenery(p);
  }

  pointerCancel(): void {
    this.ui.cancel();
    const d = this.drag;
    if (d) this.glides.set(d.slot, { from: this.dragTopLeft(d), s: d.s, t: 0 });
    this.drag = null;
    this.down = null;
  }

  private startDrag(slot: number, at: Point, p: Point): void {
    const crate = this.s.cart[slot]!;
    const tl = this.slotTopLeft(slot, crate);
    const [cw, ch] = extent(crate.shape);
    // Held where it was picked up, but never off the crate.
    const mini = this.geo().mini;
    const gx = Math.max(0, Math.min(cw, (at.x - tl.x) / mini));
    const gy = Math.max(0, Math.min(ch, (at.y - tl.y) / mini));
    this.drag = { slot, gx, gy, p, s: mini };
    this.shownHint = null;
    audio.sfx("pick");
  }

  private drop(d: Drag): void {
    const at = this.snap(d);
    const from = this.dragTopLeft(d);
    if (at === null) {
      const g = this.geo();
      if (from.y < g.y + ROWS * g.S) audio.sfx("invalid");
      this.glides.set(d.slot, { from, s: d.s, t: 0 });
      return;
    }
    this.setCrate(d.slot, at);
  }

  /** Set the crate from cart slot `slot` at bay `at`, and show what that did. */
  private setCrate(slot: number, at: number): void {
    const s = this.s;
    const before = s.cart.map((b) => b);
    const wasWaiting = sealedWaiting(s);
    const r = place(s, slot, at);
    if (!r) return;
    this.shownHint = null;
    for (const i of r.cells) this.pops.set(i, 0);
    audio.sfx("drop");
    this.note = null;
    if (r.cleared.length) {
      r.cleared.forEach((cell, k) => this.rising.push({ cell, was: r.was[k]!, t: -0.08 - 0.012 * ((cell % COLS) + Math.floor(cell / COLS)) }));
      const lines = r.rows.length + r.cols.length;
      audio.sfx("clang", lines > 1 ? 4 : 3);
      this.note = { text: lines > 1 ? t("{n} slings at once!", { n: lines }) : t("A sling loaded!"), t: 0, warn: false };
      if (r.sealed) {
        const g = this.geo();
        const k = r.was.indexOf(SEALED);
        const cell = r.cleared[k]!;
        const at = this.toScreen({ x: g.x + (cell % COLS) * g.S + g.S / 2, y: g.y + Math.floor(cell / COLS) * g.S - 4 });
        this.findLabel.say(t("The sealed crate is aboard!"), at.x, at.y, 0.2);
        audio.sfx("ping", 4);
      }
    }
    if (r.dealt) for (let k = 0; k < CART; k++) this.fresh.set(k, -0.25 - 0.08 * k);
    if (r.swapped) {
      s.cart.forEach((b, k) => b && b !== before[k] && this.fresh.set(k, -0.2));
      this.note = { text: t("Nothing fitted, so Bryn swapped them"), t: 0, warn: false };
    }
    if (!wasWaiting && sealedWaiting(s)) this.note = { text: t("A sealed crate! Load it in a sling"), t: -0.3, warn: false };
    if (isSolved(s)) this.finish();
    this.persist();
  }

  /** The water at the top gets a gull, the flagstones a mouse. */
  private tapScenery(p: Point): void {
    const { h, play, top } = this.board;
    const side = this.frame.landscape;
    if (p.x < play.x || p.y < (side ? top : CARD_Y + CARD_H + 2) || (!side && p.y > h - 22)) return;
    const g = this.geo();
    if (p.x >= g.x - FRAME && p.x < g.x + COLS * g.S + FRAME && p.y >= g.y - FRAME && p.y < g.y + ROWS * g.S + FRAME) return;
    if (side ? p.y < g.edge : p.y < g.y - FRAME - 20) return this.critters.play("gull", p.x, p.y);
    this.critters.play("mouse", p.x, p.y);
  }

  private doUndo(): void {
    if (this.busy()) return;
    if (!undo(this.s)) return;
    this.afterJump();
    audio.sfx("undo");
  }

  private doRestart(): void {
    if (this.busy()) return;
    if (!restart(this.s)) return;
    this.afterJump();
    audio.sfx("slide");
    this.note = { text: t("Back to the start. Undo takes it back"), t: 0, warn: false };
  }

  /** After undo or restart: no animation in flight, the cart settles in again. */
  private afterJump(): void {
    this.rising = [];
    this.pops.clear();
    this.glides.clear();
    this.shownHint = null;
    this.note = null;
    for (let k = 0; k < CART; k++) this.fresh.set(k, 0);
    this.persist();
  }

  private doHint(): void {
    if (this.busy()) return;
    const h = hint(this.s);
    if (!h) return;
    this.shownHint = h;
    audio.sfx("tick", 5);
    this.note = { text: t("Try that crate there"), t: 0, warn: false };
  }

  private finish(): void {
    const s = this.s;
    const view: View = { grid: [...s.grid] };
    const who = s.puzzle.who;
    const { reward, sealed } = this.collect();
    this.party = { t: 0, view, who, burst: false };
    this.shownHint = null;
    const from = payFrom(this.frame, CARD_Y + 14);
    this.rewards.pay(reward, from.x, from.y, 0.5);
    if (sealed) {
      const g = this.geo();
      const mid = this.toScreen({ x: g.x + (COLS * g.S) / 2, y: g.y + (ROWS * g.S) / 2 });
      this.rewards.pay(sealed, mid.x, mid.y, 0.75, false);
    }
  }

  /**
   * Hand in the finished order and set out the next: its pay, and the
   * sealed crate's (counted, not granted yet) if it went into a load.
   * Both ways of handing in go through here, so neither forgets it.
   */
  private collect(): { reward: Bundle; sealed: Bundle | null } {
    const sealed = takeSealed(this.s);
    if (sealed) recordFind(this.game, "sealed");
    return { reward: finishPuzzle(this.s)!, sealed };
  }

  // ---- frame ----

  update(dt: number): void {
    // Background animation steps on the calm clock (see engine/fx.ts).
    this.calm.tick(dt);
    this.time = this.calm.t;
    this.enterT += dt;
    this.cardT += dt;
    if (this.note) this.note.t += dt;
    if (this.note && this.note.t > 2.6) this.note = null;
    for (const [k, v] of this.pops) (v + dt > 0.3 ? this.pops.delete(k) : this.pops.set(k, v + dt));
    for (const [k, v] of this.fresh) (v + dt > 0.4 ? this.fresh.delete(k) : this.fresh.set(k, v + dt));
    for (const [k, v] of this.glides) (v.t + dt > GLIDE ? this.glides.delete(k) : (v.t += dt));
    const g = this.geo();
    // The dragged crate grows to a bay's size as it is lifted.
    if (this.drag) this.drag.s = Math.min(g.S, this.drag.s + dt * 120);
    // Loads rising: a puff of dust as each bay lifts.
    for (const r of this.rising) {
      const before = r.t;
      r.t += dt;
      if (before < 0 && r.t >= 0) {
        const x = g.x + (r.cell % COLS) * g.S + g.S / 2;
        const y = g.y + Math.floor(r.cell / COLS) * g.S + g.S / 2;
        for (let k = 0; k < 2; k++) this.fx.add({ x: x + rand(-4, 4), y: y + rand(-3, 3), vx: rand(-16, 16), vy: rand(-30, -10), g: 80, life: rand(0.3, 0.5), color: pickOne<PaletteKey>(["7", "8", "e"]) });
      }
    }
    this.rising = this.rising.filter((r) => r.t < RISE);

    const p = this.party;
    if (p) {
      const before = p.t;
      p.t += dt;
      if (!p.burst && p.t > 0.15) {
        p.burst = true;
        this.celebrate(p);
      }
      if (before < THANKS + SLIDE_OUT && p.t >= THANKS + SLIDE_OUT) {
        // The next frame slides in, with a fresh cart.
        this.enterT = 0;
        this.cardT = 0;
        this.rising = [];
        this.pops.clear();
        for (let k = 0; k < CART; k++) this.fresh.set(k, 0.1 - 0.08 * k);
        this.relayout();
      }
      if (p.t >= THANKS + SLIDE_OUT + SLIDE_IN) this.party = null;
    }

    this.findLabel.update(dt);
    this.rewards.update(dt);
    this.fx.update(dt, this.time);
    this.critters.update(dt);
  }

  private celebrate(p: Celebration): void {
    audio.sfx("win");
    const w = this.board.w;
    // Over the card: across the top upright, in the side column on its side.
    const card = this.board.card;
    const side = this.frame.landscape;
    for (let k = 0; k < 24; k++) {
      this.fx.add({ x: side ? rand(card.x + 16, card.x + card.w - 16) : rand(20, w - 20), y: (side ? card.y + 8 : 34) + rand(0, 20), vx: rand(-30, 30), vy: rand(-80, -30), g: 110, life: rand(0.8, 1.3), color: pickOne(["g", "f", "e", "7", "6"]), size: 2 });
    }
    // The crates left in the frame go aboard too.
    p.view.grid.forEach((v, cell) => v !== EMPTY && this.rising.push({ cell, was: v, t: -0.05 - 0.01 * cell }));
    p.view.grid = p.view.grid.map(() => EMPTY);
  }

  // ---- drawing ----

  /** Horizontal slide of the frame: out to the left when done, in from the right when new. */
  private boardOff(): number {
    const p = this.party;
    // Far enough to leave the screen: 240 px upright, the screen's width on its side.
    const away = this.frame.landscape ? this.board.w : 240;
    if (p && p.t >= THANKS && p.t < THANKS + SLIDE_OUT) return -Math.round(easeInQuad(clamp01((p.t - THANKS) / SLIDE_OUT)) * away);
    if (this.enterT < SLIDE_IN) return Math.round((1 - easeOutQuad(clamp01(this.enterT / SLIDE_IN))) * away);
    return 0;
  }

  draw(g: Gfx): void {
    const geo = this.geo();
    const v = this.view();
    const b = geo.bed;
    this.zoomed(g, (bg) => {
      this.roomLayer.draw(bg, `cargo|${geo.x},${geo.y},${geo.S},${geo.edge},${geo.mini}|${b.x},${b.y},${b.w},${b.h}|${this.board.play.x}`, (lg) => this.paintYard(lg, geo));
      this.drawWater(bg, geo);
    });
    drawSide(g, this.frame);
    this.zoomed(g, (bg) => {
      this.critters.draw(bg);
      const off = this.boardOff();
      if (off) {
        bg.ctx.save();
        bg.ctx.translate(off, 0);
      }
      this.drawFrame(bg, v, geo);
      if (off) bg.ctx.restore();
      this.drawRising(bg, geo);
      this.drawCart(bg, geo);
      this.drawDrag(bg);
      this.fx.draw(bg);
    });
    this.rewards.drawIcons(g);
    this.drawCard(g);
    this.rewards.drawTopBar(g, msg("Cargo Dock"), "g");
    this.drawInfo(g);
    this.rewards.drawFloaters(g);
    this.findLabel.draw(g, this.frame.play.x + 2, g.w - 2);
    this.ui.draw(g);
  }

  /**
   * The yard on the quay: the harbour water along the top behind the card,
   * the quay's edge of big dressed blocks, then flagstones lit from the top
   * left, with the frame's and the cart's shadows, a crane and a stack of
   * crates where there is room, and wet dark stone along the foot.
   * Painted once per layout.
   */
  private paintYard(g: Gfx, geo: Geo): void {
    const { w, h } = g;
    const foot = this.floorY();
    const edge = geo.edge;
    const side = this.frame.landscape;
    // The play area's left edge (the side column covers what is left of it, on its side).
    const px = this.board.play.x;
    // The water beyond the quay's edge.
    water(g, 0, 0, w, edge, (x, y) => 11 - 5 * falloff(x, y, px + (w - px) * 0.25, 60, 140, 0.6) + 2 * (y / Math.max(1, edge)), 90);
    // The quay's edge: a course of big blocks, lit along the top.
    g.rect(0, edge, w, 6, "8");
    for (let x = -((edge * 7) % 13); x < w; x += 13) {
      g.rect(x, edge, 1, 6, "9");
      g.rect(x + 1, edge, 12, 1, "7");
    }
    g.rect(0, edge + 6, w, 1, "9");
    // Flagstones: running-bond slabs, each its own tone, lit top and left, a dark joint below and right.
    const y0 = edge + 7;
    for (let y = y0; y < foot; y++) {
      for (let x = 0; x < w; x++) {
        const b = blockAt(x, y, y0, 22, 13, 11);
        const top = y - (b.y - 6.5);
        const left = x - (b.x - 11);
        // Worn smooth in the middle, its own grey from pale to damp.
        let k = SLAB[b.hash % SLAB.length]!;
        if (top < 1 || left < 1) k = SLAB_LIT;
        else if (top >= 12 || left >= 21) k = PALETTE["9"];
        else if (top >= 11 || left >= 20) k = SLAB_LOW;
        g.fill(x, y, 1, 1, k);
      }
    }
    // Weed in a few joints, a puddle.
    for (let k = 0; k < 16; k++) {
      const hsh = hash2(k, 61);
      g.pixel(hsh % w, y0 + ((hsh >>> 8) % Math.max(1, foot - y0)), (hsh >>> 4) % 3 ? "o" : "n");
    }
    const pw = w - px;
    lightMap(g, px, y0, pw, foot - y0, YARD_LIGHT, (x, y) => {
      // Slab by slab; across them the long shadows of a ship's mast and yard, lying at the quay.
      const b = blockAt(x, y, y0, 22, 13, 11);
      const u = x - px;
      const v = y - y0;
      const mast = Math.abs(u - pw * 0.62 - v * 0.42) < 4 || Math.abs(v - 26 + (u - pw * 0.62) * 0.3) < 2 && u > pw * 0.4;
      return 2.9 + 2.2 * falloff(b.x, b.y, px + pw * 0.15, y0, Math.max(pw, 200), 0.8) - 1.6 * clamp01((b.y - y0) / Math.max(1, foot - y0)) + ((b.hash % 100) / 100 - 0.5) * 0.5 - (mast ? 1.7 : 0);
    }, 0);
    const b = geo.bed;
    const left = geo.x - FRAME - px;
    const right = w - (side ? b.x + b.w : geo.x + COLS * geo.S + FRAME);
    // A crane at the quay's edge and a stack of crates, where the frame leaves room: above it upright, beside it on its side.
    const above = geo.y - FRAME - edge;
    if (side ? right >= 16 && edge - this.board.top >= 28 : above >= 36) crane(g, w - 30, edge + 6);
    if (!side && above >= 22) crateStack(g, 8, geo.y - FRAME - 4);
    if (side && left >= 32) crateStack(g, px + Math.floor((left - 20) / 2), geo.y + ROWS * geo.S);
    // The frame's and the cart's shadows on the flagstones.
    boardShadow(g, geo.x - FRAME, geo.y - FRAME, COLS * geo.S + 2 * FRAME, ROWS * geo.S + 2 * FRAME, 3, 0.3);
    boardShadow(g, b.x, b.y, b.w, b.h, 2, 0.25);
    // The cart's bed: a low wooden pallet of planks.
    g.rect(b.x, b.y, b.w, b.h, "0");
    for (let yy = b.y + 1, k = 0; yy < b.y + b.h - 1; yy += 5, k++) {
      g.rect(b.x + 1, yy, b.w - 2, 4, k % 2 ? "c" : "d");
      g.rect(b.x + 1, yy, b.w - 2, 1, k % 2 ? "d" : "e");
    }
    for (const nx of [b.x + 3, b.x + b.w - 5]) for (let yy = b.y + 2; yy < b.y + b.h - 1; yy += 5) g.pixel(nx, yy + 1, "t");
    // Wet dark stone along the foot.
    g.rect(0, foot, w, h - foot, "2");
    g.rect(0, foot, w, 1, "9");
    for (let x = -4; x < w; x += 19) g.rect(x, foot + 1, 1, h - foot - 1, "1");
    if (!side || left >= 28) cargoHook(g, px + 10, foot - 2);
    if (!side || right >= 30) {
      footShadow(g, w - 18, foot - 1, 6, 0.3);
      ropeCoil(g, w - 24, foot - 1);
    }
  }

  /** Glints on the water beyond the quay. */
  private drawWater(g: Gfx, geo: Geo): void {
    const edge = geo.edge;
    const step = Math.floor(this.time * 2);
    // From under the card upright; from under the top bar on its side.
    const top = this.frame.landscape ? this.board.top : CARD_Y + CARD_H + 2;
    const { play, w } = this.board;
    for (let k = 0; k < 6; k++) {
      const hsh = hash2(k, step + k * 5);
      if (hsh % 3) continue;
      const y = top + ((hsh >>> 9) % Math.max(1, edge - top - 2));
      g.rect(play.x + (hsh % (w - play.x)), y, 2, 1, "5");
    }
  }

  /** The timber loading frame, its pallet bays, the crates in it, a hint, and where a dragged crate would go. */
  private drawFrame(g: Gfx, v: View, geo: Geo): void {
    const { S, x, y } = geo;
    const fw = COLS * S;
    const fh = ROWS * S;
    // The frame: a timber band, lit top and left.
    g.rect(x - FRAME, y - FRAME, fw + 2 * FRAME, fh + 2 * FRAME, "0");
    g.rect(x - FRAME + 1, y - FRAME + 1, fw + 2 * FRAME - 2, fh + 2 * FRAME - 2, "c");
    g.rect(x - FRAME + 1, y - FRAME + 1, fw + 2 * FRAME - 2, 1, "d");
    g.rect(x - FRAME + 1, y - FRAME + 1, 1, fh + 2 * FRAME - 2, "d");
    g.rect(x - 1, y - 1, fw + 2, fh + 2, "a");
    // Iron corner plates.
    for (const [cx, cy] of [[x - FRAME + 1, y - FRAME + 1], [x + fw + 1, y - FRAME + 1], [x - FRAME + 1, y + fh + 1], [x + fw + 1, y + fh + 1]] as const) {
      g.rect(cx, cy, 3, 3, "t");
      g.pixel(cx, cy, "u");
    }
    const live = v === this.s;
    const d = live ? this.drag : null;
    const target = d ? this.snap(d) : null;
    const crate = d ? this.s.cart[d.slot] : null;
    // Loads the dragged crate would finish, lit up.
    let lit = new Set<number>();
    if (target !== null && crate) {
      const gg = [...this.s.grid];
      for (const i of cover(crate.shape, target)!) gg[i] = 1;
      const { rows, cols } = fullLines(gg);
      lit = new Set(lineCells(rows, cols));
    }
    for (let i = 0; i < CELLS; i++) {
      const bx = x + (i % COLS) * S;
      const by = y + Math.floor(i / COLS) * S;
      const val = v.grid[i]!;
      if (val === EMPTY) {
        // The empty bays lie in the frame's shade at the top, and darken away from the light.
        const row = Math.floor(i / COLS);
        const dusk = Math.min(3, Math.floor(((i % COLS) / COLS + row / ROWS) * 2)) + (row === 0 ? 2 : 0);
        this.stamps.draw(g, `bed${S}:${i % 3}:${dusk}`, bx, by, S, S, (sg, sx, sy) => {
          slats(sg, sx, sy, S, i);
          if (dusk) sg.rectA(sx, sy, S, S, "0", dusk * 0.075);
        });
        if (lit.has(i)) g.rectA(bx + 1, by + 1, S - 2, S - 2, "f", 0.35);
        continue;
      }
      const pop = this.pops.get(i);
      const k = pop === undefined ? 0 : Math.round(Math.sin(clamp01(pop / 0.3) * Math.PI) * 2);
      this.drawBay(g, val, bx, by - k, S, i);
      if (lit.has(i)) g.rectA(bx, by - k, S - 1, S - 1, "f", 0.3);
    }
    // Where the dragged crate would go.
    if (target !== null && crate) {
      for (const i of cover(crate.shape, target)!) {
        const bx = x + (i % COLS) * S;
        const by = y + Math.floor(i / COLS) * S;
        g.rectA(bx + 1, by + 1, S - 2, S - 2, "6", 0.3);
        g.frame(bx + 1, by + 1, S - 2, S - 2, "6");
      }
    }
    // A hint: the crate's place, blinking.
    const h = live ? this.shownHint : null;
    const hs = h ? this.s.cart[h.slot] : null;
    if (h && hs && Math.floor(this.time * 3) % 2 === 0) {
      for (const i of cover(hs.shape, h.at)!) g.frame(x + (i % COLS) * S + 1, y + Math.floor(i / COLS) * S + 1, S - 2, S - 2, "g");
    }
  }

  /** One bay: a crate in its paint, the sealed crate, or an old barrel. */
  private drawBay(g: Gfx, val: number, x: number, y: number, S: number, seed: number): void {
    this.stamps.draw(g, `st${S}:${val}:${seed % 4}`, x, y, S, S, (sg, sx, sy) => crateBay(sg, sx, sy, S, val, seed));
  }

  /** Crates of a sling load rising out of the frame and fading, as the crane swings them aboard. */
  private drawRising(g: Gfx, geo: Geo): void {
    const { S, x, y } = geo;
    const off = this.boardOff();
    for (const r of this.rising) {
      // Waiting its turn, the crate stays where it lay.
      const k = clamp01(r.t / RISE);
      const bx = x + off + (r.cell % COLS) * S;
      const by = y + Math.floor(r.cell / COLS) * S - Math.round(easeInQuad(k) * 18);
      g.ctx.globalAlpha = 1 - k * k;
      this.drawBay(g, r.was, bx, by, S, r.cell);
      g.ctx.globalAlpha = 1;
    }
  }

  /** The crates on the cart, small, and those gliding back to it. */
  private drawCart(g: Gfx, geo: Geo): void {
    if (this.party && this.party.t < THANKS + SLIDE_OUT) return;
    this.s.cart.forEach((st, k) => {
      if (!st || this.drag?.slot === k) return;
      const home = this.slotTopLeft(k, st, geo);
      const gl = this.glides.get(k);
      if (gl) {
        const e = easeOutQuad(clamp01(gl.t / GLIDE));
        const s = lerp(gl.s, geo.mini, e);
        return this.drawCrate(g, st, Math.round(lerp(gl.from.x, home.x, e)), Math.round(lerp(gl.from.y, home.y, e)), Math.round(s), 0);
      }
      const f = this.fresh.get(k);
      if (f !== undefined && f < 0) return;
      const bounce = f === undefined ? 0 : Math.round((1 - easeOutBack(clamp01(f / 0.35))) * 6);
      const hinted = this.shownHint?.slot === k && Math.floor(this.time * 3) % 2 === 0;
      this.drawCrate(g, st, home.x, home.y - bounce, geo.mini, 0);
      if (hinted) {
        const [cw, ch] = extent(st.shape);
        g.frame(home.x - 2, home.y - 2, cw * geo.mini + 3, ch * geo.mini + 3, "g");
      }
    });
  }

  private drawDrag(g: Gfx): void {
    const d = this.drag;
    if (!d) return;
    const st = this.s.cart[d.slot];
    if (!st) return;
    const tl = this.dragTopLeft(d);
    this.drawCrate(g, st, tl.x, tl.y, Math.round(d.s), 2);
  }

  /** A whole crate shape at `s` px a bay, its top left at (x, y), with its shadow `lift` px below. */
  private drawCrate(g: Gfx, st: Crate, x: number, y: number, s: number, lift: number): void {
    const sh = SHAPES[st.shape]!;
    for (const [cx, cy] of sh) g.rectA(x + cx * s + 2 + lift, y + cy * s + 2 + lift, s - 1, s - 1, "0", 0.25);
    sh.forEach(([cx, cy], k) => this.drawBay(g, st.sealed === k ? SEALED : st.look, x + cx * s, y + cy * s, s, st.shape * 7 + k));
  }

  private drawCard(g: Gfx): void {
    const p = this.party;
    const { x, w, h } = this.frame.card;
    let y = this.frame.card.y;
    let thanks = false;
    if (p && p.t < THANKS + SLIDE_OUT) {
      thanks = true;
      y -= cardHop(p.t) + cardAway(p.t - THANKS, SLIDE_OUT);
    } else y -= cardDrop(this.cardT);
    cardPanel(g, x, y, w, h, thanks);
    if (thanks) {
      cardThanks(g, x, y + 5, t(p!.who), t("Stowed tight! Thank you!"), w, h);
      cardHeart(g, x + w - 14, y + 15, this.time);
      return;
    }
    const puzzle = this.s.puzzle;
    g.sprite("cd_sign", x + 3, signY(y, h, 8));
    cardAsk(g, x, y, w, t(puzzle.who), t(puzzle.ask), h);
    cardPay(g, x + w, y, h, puzzle.reward, (n, k) => (n === 1 ? 13 : 8 + k * 11), undefined, w);
  }

  private drawInfo(g: Gfx): void {
    const y = g.h - FOOT + 9;
    const s = this.s;
    let text: string;
    let color: PaletteKey = "f";
    if (this.party) text = t("The ship is loaded!");
    else if (this.note && this.note.t >= 0) {
      text = this.note.text;
      color = this.note.warn ? "k" : "f";
    } else if (s.solved < 1 && s.history.length === 0) text = t("Fill a row or column to load a sling");
    else text = t("Slings to load {n}", { n: loadsLeft(s) });
    if (text) drawInfo(g, this.frame, text, y, 3, undefined, color);
  }
}

/** Light over the yard: shade far from the sun, a warm sheen near it. */
const SLAB = [PALETTE["8"], tone("8", "7", 0.16), tone("8", "9", 0.16), tone("8", "7", 0.28), tone("8", "9", 0.3), tone("8", "4", 0.12), PALETTE["8"]];
const SLAB_LIT = tone("8", "7", 0.7);
const SLAB_LOW = tone("8", "9", 0.5);
const YARD_LIGHT: readonly Wash[] = [["0", 0.42], ["0", 0.28], ["0", 0.14], ["0", 0], ["f", 0.12], ["f", 0.24]];

/** An empty bay: pallet slats, sunk a little, shaded along their top and left. */
function slats(g: Gfx, x: number, y: number, S: number, seed: number): void {
  g.rect(x, y, S, S, "a");
  face(g, x + 1, y + 1, S - 1, S - 1, "b", "a", "c", 0.35);
  // Slats across, a dark gap between them.
  const n = S >= 12 ? 3 : 2;
  for (let k = 1; k < n; k++) g.rect(x + 1, y + 1 + Math.round((k * (S - 1)) / n), S - 1, 1, "a");
  g.rect(x + 1, y + 1, S - 1, 1, "a");
  g.rect(x + 1, y + 1, 1, S - 1, "a");
  if (S >= 10) {
    const v = hash2(seed % 3, 20);
    g.pixel(x + 3 + (v % Math.max(1, S - 5)), y + 3, "c");
  }
}

/** A bay of the frame, `S` px: a crate (bevelled, lit top and left, planked), the sealed crate, or an old barrel. */
function crateBay(g: Gfx, x: number, y: number, S: number, val: number, seed: number): void {
  if (val === BARREL) return barrel(g, x, y, S, seed);
  const [hi, base, lo, joint] = TONES[val] ?? TONES[1]!;
  const s = S - 1;
  g.rect(x, y, s, s, "0");
  face(g, x + 1, y + 1, s - 2, s - 2, base, hi, lo, 0.4);
  if (S >= 10) {
    // Planks across, then the battens round the edge and a brace corner to corner.
    for (let k = 1; k < 3; k++) g.rect(x + 2, y + 1 + Math.round((k * (s - 2)) / 3), s - 4, 1, joint);
    g.frame(x + 1, y + 1, s - 2, s - 2, lo);
    g.rect(x + 1, y + 1, s - 2, 1, hi);
    g.rect(x + 1, y + 1, 1, s - 2, hi);
    for (let k = 2; k < s - 2; k++) g.pixel(x + k, y + s - 1 - k, k === 2 ? lo : hi);
    if (S >= 14) for (const [nx, ny] of [[2, 2], [s - 3, 2], [2, s - 3], [s - 3, s - 3]] as const) g.pixel(x + nx, y + ny, "t");
  } else {
    g.rect(x + 1, y + 1, s - 2, 1, hi);
    g.rect(x + 1, y + 1, 1, s - 2, hi);
    g.rect(x + 2, y + s - 2, s - 3, 1, lo);
    g.rect(x + s - 2, y + 2, 1, s - 3, lo);
  }
  if (val !== SEALED || S < 8) return;
  // Twine tied round it, and a red wax seal where it crosses.
  const cx = x + Math.floor(s / 2);
  const cy = y + Math.floor(s / 2);
  g.rect(x + 1, cy, s - 2, 1, "s");
  g.rect(cx, y + 1, 1, s - 2, "s");
  const r = Math.max(1, Math.floor(s / 6));
  g.rect(cx - r, cy - r, 2 * r + 1, 2 * r + 1, "j");
  g.rect(cx - r, cy - r, 2 * r, 2 * r, "i");
  g.pixel(cx - r, cy - r, "k");
}

/** An old barrel left standing in the frame, seen from above: a round lid of staves in an iron hoop, on the slats. */
function barrel(g: Gfx, x: number, y: number, S: number, seed: number): void {
  slats(g, x, y, S, seed);
  const s = S - 1;
  const r = s / 2;
  const cx = x + r - 0.5;
  const cy = y + r - 0.5;
  for (let py = 0; py < s; py++) {
    for (let px = 0; px < s; px++) {
      const d = Math.hypot(px - r + 0.5, py - r + 0.5);
      if (d > r) continue;
      const k: PaletteKey = d > r - 1 ? "0" : d > r - 2 ? "t" : (px - (py % 2)) % 4 === 0 ? "b" : px + py < s * 0.7 ? "d" : "c";
      g.pixel(x + px, y + py, k);
    }
  }
  if (S >= 10) g.pixel(Math.round(cx), Math.round(cy), "a");
}

/** A wooden crane at the quay's edge: a post, a jib out over the water and a block hanging from it. */
function crane(g: Gfx, x: number, base: number): void {
  footShadow(g, x + 2, base + 2, 5, 0.3);
  g.rect(x, base - 30, 3, 30, "0");
  g.rect(x + 1, base - 29, 1, 28, "d");
  // The jib, slanting up and out to the left.
  for (let k = 0; k < 22; k++) {
    g.pixel(x - k, base - 28 - Math.floor(k / 3), "0");
    g.pixel(x - k, base - 27 - Math.floor(k / 3), "c");
  }
  // A brace and the rope down to a hanging block.
  for (let k = 0; k < 10; k++) g.pixel(x - k, base - 18 - k, "b");
  const hx = x - 20;
  const top = base - 34;
  for (let y = top + 1; y < base - 14; y++) g.pixel(hx, y, "s");
  g.rect(hx - 4, base - 14, 9, 7, "0");
  g.rect(hx - 3, base - 13, 7, 5, "d");
  g.rect(hx - 3, base - 13, 7, 1, "e");
  g.rect(hx - 3, base - 11, 7, 1, "c");
  // The winch drum on the post.
  g.rect(x - 2, base - 10, 7, 4, "0");
  g.rect(x - 1, base - 9, 5, 2, "t");
  g.pixel(x - 1, base - 9, "u");
}

/** Crates stacked ready for the next ship, standing on row `base`. */
function crateStack(g: Gfx, x: number, base: number): void {
  footShadow(g, x + 10, base, 12, 0.3);
  for (const [dx, dy, k] of [[0, -9, 1], [10, -9, 2], [5, -18, 1]] as const) crateBay(g, x + dx, base + dy, 10, k, dx);
}

/** A docker's cargo hook lying on the stone: a wooden grip and a curved iron hook. */
function cargoHook(g: Gfx, x: number, base: number): void {
  g.rectA(x + 1, base + 1, 12, 1, "0", 0.3);
  g.rect(x, base - 2, 6, 3, "0");
  g.rect(x + 1, base - 1, 4, 1, "d");
  g.rect(x + 6, base - 1, 5, 1, "0");
  g.rect(x + 10, base - 4, 1, 4, "0");
  g.rect(x + 8, base - 5, 3, 1, "0");
  g.pixel(x + 8, base - 4, "0");
  g.rect(x + 6, base, 4, 1, "t");
  g.pixel(x + 9, base - 3, "u");
}

/** A coil of mooring rope, seen from above. */
function ropeCoil(g: Gfx, x: number, base: number): void {
  const cx = x + 4;
  const cy = base - 3;
  for (let py = -4; py <= 3; py++) {
    for (let px = -4; px <= 4; px++) {
      const d = Math.hypot(px, py * 1.2);
      if (d > 4.5) continue;
      g.pixel(cx + px, cy + py, d > 3.6 ? "0" : d < 1.2 ? "0" : Math.round(d) % 2 ? "s" : "r");
    }
  }
}
