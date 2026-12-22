// SPDX-FileCopyrightText: 2026 Tim Teichmann
// SPDX-License-Identifier: AGPL-3.0-only
/**
 * The Tavern's room, shared by every card table played there: the back
 * wall with its lanterns, the chalkboard of house rules, a window on the
 * cove and a shelf of stock; the card table with its baize; and the
 * patron's order card across the top. The tables (Tideturn, Pyramid, Poker
 * Squares) draw their cards on top.
 */
import { PALETTE, tone } from "../../engine/palette";
import { t } from "../../engine/i18n";
import type { Bundle } from "../../core/resources";
import { CalmClock, chance, rand } from "../../engine/fx";
import type { Gfx } from "../../engine/gfx";
import { Layer } from "../../engine/layer";
import { edgeShade, falloff, lightMap, type Wash } from "../backdrop";
import { hash2 } from "../../engine/rng";
import { toneMap } from "../../engine/shade";
import { cardAway, cardDrop, cardHeart, cardHop, cardPanel, cardPay, cardThanks, cardAsk, signY } from "../card";
import type { Rect } from "../frame";

/** Where the back wall starts, under the order card. */
export const WALL_TOP = 58;
/** The signs to switch tables hang just under the order card, this tall; the wall's things move down below them. */
export const SIGN_Y = WALL_TOP;
export const SIGN_H = 12;

/** The signs' boxes upright: in a row across the wall under the order card, or two rows if one is too wide. */
export function wallSigns(screenW: number, n: number, w: number): Rect[] {
  const per = n * w + (n - 1) * 3 <= screenW - 4 ? n : Math.ceil(n / 2);
  return Array.from({ length: n }, (_, k) => {
    const row = Math.floor(k / per);
    const inRow = Math.min(per, n - row * per);
    return { x: signXs(screenW, inRow, w)[k % per]!, y: SIGN_Y + row * (SIGN_H + 2), w, h: SIGN_H };
  });
}

/**
 * The signs' boxes on its side, under the order card in the side column `s`
 * from `top`: all in a row if they fit, else two to a row, else stacked.
 */
export function sideSigns(s: Rect, top: number, n: number, w: number): Rect[] {
  const room = s.w - 12;
  const per = n * w + (n - 1) * 3 <= room ? n : 2 * w + 3 <= room ? 2 : 1;
  const sw = per === 1 ? room : Math.floor((room - (per - 1) * 3) / per);
  return Array.from({ length: n }, (_, k) => ({ x: s.x + 6 + (k % per) * (sw + 3), y: top + Math.floor(k / per) * (SIGN_H + 2), w: sw, h: SIGN_H }));
}

/** Where each of `n` signs `w` wide hangs on a screen `screenW` wide. */
export function signXs(screenW: number, n: number, w: number): number[] {
  const gap = 3;
  const x0 = Math.round((screenW - (n * w + (n - 1) * gap)) / 2);
  return Array.from({ length: n }, (_, k) => x0 + k * (w + gap));
}

/** What a patron orders and pays: every table's deal has one. */
interface Order {
  patron: string;
  order: string;
  reward: Bundle;
}

/** The chalkboard: the table's name and its rules in two short lines. */
export type Chalk = readonly [title: string, line1: string, line2: string];

/** Seconds from the winning move to the patron's thanks, the thanks, and the order card sliding away. */
export const AT = 0.4;
export const THANKS = 1.5;
export const SLIDE_OUT = 0.35;

export class Room {
  /** Background animation time, on the calm clock (see engine/fx.ts). */
  time = 0;
  /** Top of the card table; the wall fills the space above it. */
  feltTop = 0;
  /** The room's left edge (on its side, right of the side column), where its lanterns hang from, and the table's front rim's height. */
  left = 0;
  wallTop = WALL_TOP;
  foot = 25;
  /** Where the panelling starts: under the top bar. */
  ceiling = 18;
  private calm = new CalmClock();
  private flame = 0;
  /** The wall with the lanterns' light on it, one for each flicker of the light (see drawWall). */
  private wallLayers = [new Layer(), new Layer()];
  private tableLayer = new Layer();

  /** Step the calm clock; returns its step, for `flicker`. */
  tick(dt: number): number {
    const calmStep = this.calm.tick(dt);
    this.time = this.calm.t;
    return calmStep;
  }

  /** The lantern flames flicker now and then. */
  flicker(calmStep: number): void {
    if (calmStep > 0 && chance(calmStep * 4)) this.flame = Math.floor(rand(0, 4));
  }

  /**
   * Back wall: panelling, lanterns, the chalkboard with the house rules and
   * shelves of the tavern's stock. `signs`: the room the table signs take under the wall's top.
   */
  drawWall(g: Gfx, chalk: Chalk, signs = 0): void {
    const top = this.wallTop + signs;
    const room = this.feltTop - 10 - top;
    // The lanterns' light pools on the bare wall, clear of everything on it, so it is painted into
    // the wall: one layer for each way it flickers. A wall too low for them (on its side) goes without.
    const lit = this.feltTop - this.wallTop >= 24;
    const lanterns = lit ? [this.left + 14, g.w - 15] : [];
    const ly = this.wallTop - 4;
    const flick = this.flame % 2;
    this.wallLayers[flick]!.draw(g, `${this.feltTop}|${top}|${this.left}|${this.wallTop}|${this.ceiling}`, (lg) => {
      this.paintWall(lg, top, room);
      lanterns.forEach((x, k) => this.drawGlow(lg, x, ly, (flick + k) % 2));
    });
    // The house rules on a chalkboard, a window on the harbour if there is room, and a shelf of stock.
    const mid = Math.round((this.left + g.w) / 2);
    if (room >= (signs > 0 ? 58 : 70)) this.drawChalkboard(g, mid - 42, top + 3, chalk);
    if (room >= 125) this.drawWindow(g, mid - 30, top + 40);
    if (this.feltTop - 18 >= this.wallTop - 4) this.drawShelf(g, this.feltTop - 8, 0);
    // Lanterns hang on either side; their light pools on the wall.
    for (const [k, x] of lanterns.entries()) this.drawLantern(g, x, ly, k);
  }

  /** The signs that switch tables, hanging on cords: the one on show lit up, a pressed one sunk a pixel. */
  drawSigns(g: Gfx, names: readonly string[], current: number, boxes: readonly Rect[], pressed: number | null): void {
    // Cords up to the beam behind the order card (or to the sign above), all before any sign.
    boxes.forEach(({ x, y: at, w }, k) => {
      const y = at + (pressed === k && k !== current ? 1 : 0);
      for (const cx of [x + 4, x + w - 5]) {
        g.rect(cx, at - 4, 1, 4 + (y - at), "0");
        g.pixel(cx, at - 4, "t");
      }
    });
    boxes.forEach(({ x, y: at, w }, k) => {
      const on = k === current;
      const y = at + (pressed === k && !on ? 1 : 0);
      g.rectA(x + 2, y + 2, w, SIGN_H, "0", 0.3);
      g.panel(x, y, w, SIGN_H, on ? "f" : "d", on ? "a" : "0", on ? "6" : "e");
      if (!on) g.rect(x + 3, y + SIGN_H - 3, w - 6, 1, "c");
      // High enough that a descender (the y of "Pyramid") stays off the sign's bottom edge.
      g.text(names[k]!, x + Math.floor(w / 2), y + 2, on ? "a" : "f", { align: "center" });
    });
  }

  /**
   * Panelling: boards in slightly different tones with grain, knots and
   * nails, a dartboard and a ship's wheel on the
   * wall where there is room, lit by the two lanterns and smoke-darkened up
   * under the beams. Painted once per layout.
   */
  private paintWall(g: Gfx, top: number, room: number): void {
    g.clear("b");
    const c = this.ceiling;
    const bottom = this.feltTop;
    for (let k = 0, x = 0; x < g.w; k++, x += 15) {
      const hsh = hash2(k, 37);
      if (hsh % 3 === 0) g.rectA(x, c, 15, bottom - c, "a", 0.3);
      else if (hsh % 3 === 1) g.rectA(x, c, 15, bottom - c, "c", 0.15);
      for (let s = 0; s < 2; s++) {
        const gx = x + 3 + ((hsh >>> (4 + s * 3)) % 10);
        for (let y = c + 2 + ((hsh >>> (6 + s)) % 40); y < bottom; ) {
          const len = 14 + (hash2(k * 5 + s, y) % 30);
          for (let j = 0; j < len && y + j < bottom; j++) g.pixel(gx + Math.round(Math.sin((y + j) / 9 + s * 2) * 0.7), y + j, s ? "c" : "a");
          y += len + 8 + (hash2(y, s) % 20);
        }
      }
      if (hsh % 4 === 0) {
        const kx = x + 4 + ((hsh >>> 9) % 7);
        const ky = c + 22 + ((hsh >>> 12) % Math.max(1, bottom - c - 42));
        g.ellipse(kx, ky, 2, 3, "c");
        g.ellipse(kx, ky, 1, 2, "a");
        g.pixel(kx, ky, "0");
      }
      g.rect(x, c, 1, bottom - c, "a");
      g.rect(x + 1, c, 1, bottom - c, "c");
      g.pixel(x + 4, c + 6, "0");
      g.pixel(x + 4, c + 5, "8");
      g.pixel(x + 11, c + 6, "0");
      g.pixel(x + 11, c + 5, "8");
    }
    // Either side of the chalkboard, where there is room: a dartboard and
    // a ship's wheel from a wreck.
    if (room >= 70) {
      dartboard(g, this.left + 26, top + 34 + Math.min(20, Math.round((room - 70) * 0.3)));
      shipsWheel(g, g.w - 26, top + 38 + Math.min(20, Math.round((room - 70) * 0.3)));
    }
    // The lanterns' warmth either side, the middle of the wall and the
    // corners by the table in shade.
    const lamps = [{ x: this.left + 14, y: this.wallTop + 10 }, { x: g.w - 15, y: this.wallTop + 10 }];
    lightMap(g, 0, c, g.w, bottom - c, TAVERN_LIGHT, (x, y) => {
      let l = 0.9;
      for (const lp of lamps) l += 2.6 * falloff(x, y, lp.x, lp.y, 70, 0.9);
      return l + 0.6 * falloff(x, y, (this.left + g.w) / 2, bottom, 90, 0.5);
    });
    // Smoke-darkened up under the beams.
    for (let y = c; y < c + 42; y += 2) g.rectA(0, y, g.w, 2, "0", 0.3 * (1 - (y - c) / 42));
    edgeShade(g, c, bottom - c);
  }

  /** A night view of the cove: moon, stars, the lighthouse blinking across moving water. */
  private drawWindow(g: Gfx, x: number, y: number): void {
    const w = 60;
    const h = 40;
    g.rectA(x + 3, y + 3, w, h, "0", 0.3);
    g.rect(x, y, w, h, "0");
    g.rect(x + 1, y + 1, w - 2, h - 2, "d");
    g.rect(x + 1, y + 1, w - 2, 1, "e");
    g.rect(x + 3, y + 3, w - 6, h - 6, "0");
    const ix = x + 4;
    const iy = y + 4;
    const iw = w - 8;
    const ih = h - 8;
    const sea = iy + 19;
    g.rect(ix, iy, iw, sea - iy, "1");
    g.rect(ix, iy + 9, iw, sea - iy - 9, "2");
    for (const [sx, sy, ph] of [[5, 3, 0], [17, 6, 2], [38, 2, 4], [46, 8, 1], [27, 1, 3]] as const) {
      if (Math.sin(this.time * 1 + ph * 1.9) > -0.3) g.pixel(ix + sx, iy + sy, ph % 2 ? "5" : "6");
    }
    // Moon.
    g.rect(ix + 31, iy + 3, 4, 4, "f");
    g.rect(ix + 32, iy + 2, 2, 6, "f");
    g.rect(ix + 30, iy + 4, 6, 2, "f");
    g.pixel(ix + 34, iy + 4, "e");
    // Far headland and lighthouse.
    g.rect(ix + 38, sea - 3, 14, 3, "0");
    g.rect(ix + 41, sea - 4, 9, 1, "0");
    g.rect(ix + 44, sea - 10, 3, 6, "6");
    g.rect(ix + 44, sea - 8, 3, 1, "i");
    g.rect(ix + 44, sea - 11, 3, 1, "0");
    const beam = Math.floor(this.time * 0.7) % 3 === 0;
    g.pixel(ix + 45, sea - 10, beam ? "g" : "f");
    if (beam) g.rectA(ix + 30, sea - 10, 14, 1, "g", 0.35);
    // Water with moonlight rippling on it.
    g.rect(ix, sea, iw, iy + ih - sea, "3");
    g.rect(ix, sea + 5, iw, iy + ih - sea - 5, "2");
    for (let k = 0; k < 7; k++) {
      const wx = ix + ((k * 13 + Math.floor(this.time * 1.5) + k * k) % (iw - 3));
      const wy = sea + 1 + ((k * 5) % 9);
      g.rect(wx, wy, 3, 1, wy > sea + 5 ? "3" : "4");
    }
    const glint = Math.round(Math.sin(this.time * 1.2) * 1);
    g.rect(ix + 31 + glint, sea + 1, 4, 1, "f");
    g.rect(ix + 32 - glint, sea + 3, 3, 1, "e");
    g.rect(ix + 32 + glint, sea + 6, 2, 1, "4");
    // Mullions and a sill.
    g.rect(ix + iw / 2, iy, 1, ih, "c");
    g.rect(ix, iy + 13, iw, 1, "c");
    g.rect(x - 2, y + h - 2, w + 4, 3, "0");
    g.rect(x - 1, y + h - 2, w + 2, 1, "e");
    g.rect(x - 1, y + h - 1, w + 2, 1, "c");
  }

  /** A lantern's light on the wall round it; `flick` 0 or 1 swells it a pixel. */
  private drawGlow(g: Gfx, x: number, y: number, flick: number): void {
    for (const [r, al] of [[24, 0.05], [13, 0.06]] as const) g.ellipse(x, y + 14, r + flick, r * 0.8 + flick, "g", al);
  }

  private drawLantern(g: Gfx, x: number, y: number, k: number): void {
    g.rect(x, y, 1, 6, "t");
    g.sprite("tv_lantern", x - 3, y + 6);
    const fl = (this.flame + k * 2) % 4;
    g.rect(x - 2, y + 10, 3, 3, fl === 1 ? "f" : "g");
    g.pixel(x - 2, y + 10, "6");
    g.rect(x - 2, y + 13, 3, 1, "h");
    if (fl === 2) g.pixel(x - 1, y + 9, "g");
  }

  private drawChalkboard(g: Gfx, x: number, y: number, chalk: Chalk): void {
    // Wide enough for the German rules ("Paare ergeben 13"), tall enough for the third line's descenders inside the slate.
    const w = 84;
    const h = 36;
    g.rectA(x + 3, y + 3, w, h, "0", 0.3);
    g.rect(x, y, w, h, "0");
    g.rect(x + 1, y + 1, w - 2, h - 2, "d");
    g.rect(x + 1, y + 1, w - 2, 1, "e");
    g.rect(x + 3, y + 3, w - 6, h - 6, "0");
    g.rect(x + 4, y + 4, w - 8, h - 8, "2");
    g.rect(x + 4, y + 4, w - 8, 1, "9");
    g.text(t(chalk[0]), x + w / 2, y + 5, "f", { align: "center" });
    g.text(t(chalk[1]), x + w / 2, y + 14, "7", { align: "center" });
    g.text(t(chalk[2]), x + w / 2, y + 23, "7", { align: "center" });
    // A stub of chalk on the ledge.
    g.rect(x + w - 14, y + h - 2, 4, 1, "6");
  }

  private drawShelf(g: Gfx, y: number, k: number): void {
    const props: [string, number, number][] = [
      ["tv_mug", 8, 9], ["tv_bottle", 9, 7], ["tv_mug", 8, 9], ["tv_keg", 8, 10], ["tv_bottle", 9, 7], ["tv_mug", 8, 9],
      ["tv_bottle", 9, 7], ["tv_keg", 8, 10],
    ];
    const L = this.left;
    g.rectA(L + 4, y + 4, g.w - L - 8, 3, "0", 0.3);
    g.rect(L + 3, y, g.w - L - 6, 4, "0");
    g.rect(L + 4, y + 1, g.w - L - 8, 1, "e");
    g.rect(L + 4, y + 2, g.w - L - 8, 1, "d");
    g.rect(L + 4, y + 3, g.w - L - 8, 1, "c");
    for (const bx of [L + 20, g.w - 26]) {
      g.rectA(bx + 2, y + 5, 6, 6, "0", 0.25);
      g.rect(bx, y + 4, 6, 2, "0");
      g.rect(bx + 3, y + 6, 3, 2, "0");
      g.rect(bx + 4, y + 8, 2, 2, "0");
      g.rect(bx + 1, y + 4, 4, 1, "u");
      g.rect(bx + 4, y + 5, 1, 4, "t");
    }
    let x = L + 32 + (k % 2) * 6;
    for (let n = 0; x < g.w - 38; n++) {
      const [name, h, w] = props[(n + k * 3) % props.length]!;
      g.ellipse(x + w / 2, y, w / 2, 1, "0", 0.2);
      g.sprite(name, x, y - h);
      x += w + 6 + ((n * 7 + k) % 3) * 2;
    }
  }

  /** The card table: a wooden rim round green baize, with the edge the buttons sit on. */
  drawTable(g: Gfx): void {
    // The shadow falls on the wall, so it is drawn live; the rest is opaque (the lamplight lands on the cloth).
    g.rectA(this.left, this.feltTop - 3, g.w - this.left, 3, "0", 0.3);
    this.tableLayer.draw(g, `${this.feltTop}|${this.left}|${this.foot}`, (lg) => this.paintTable(lg));
  }

  private paintTable(g: Gfx): void {
    const top = this.feltTop;
    const bottom = g.h - this.foot;
    const L = this.left;
    const W = g.w - L;
    g.rect(L, top, W, g.h - top, "0");
    g.rect(L, top + 1, W, 2, "d");
    g.rect(L, top + 1, W, 1, "e");
    g.rect(L, top + 3, W, 1, "c");
    g.rect(L + 3, top + 4, W - 6, bottom - top - 4, "a");
    // Lamplight pooled on the cloth, its far reaches falling into shade.
    toneMap(g, L + 4, top + 5, W - 8, bottom - top - 6, BAIZE, (x, y) =>
      0.6 + 6 * falloff(x, y, L + W / 2, top + Math.min(60, (bottom - top) * 0.3), Math.max(90, (bottom - top) * 0.7), 0.7), 0.9);
    g.rect(L + 4, top + 5, W - 8, 1, "o");
    g.rect(L + 4, top + 5, 1, bottom - top - 6, "o");
    // A soft weave in the baize, barely there.
    for (let y = top + 9; y < bottom - 2; y += 4) for (let x = L + 8 + ((y >> 2) % 2) * 4; x < g.w - 6; x += 8) g.rectA(x, y, 2, 1, "o", 0.35);
    g.rectA(L + 4, top + 5, W - 8, 4, "0", 0.25);
    g.rectA(L + 4, top + 9, 4, bottom - top - 10, "0", 0.2);
    g.rectA(g.w - 8, top + 9, 4, bottom - top - 10, "0", 0.12);
    g.rectA(L + 8, bottom - 5, W - 16, 4, "0", 0.12);
    // Grain along the table's rim.
    for (let x = L + 6; x < g.w - 8; x += 17) g.rect(x + (x % 5), top + 2, 6, 1, "c");
    g.rect(L, bottom, W, g.h - bottom, "0");
    if (this.foot < 3) return;
    g.rect(L, bottom + 1, W, g.h - bottom - 1, "c");
    g.rect(L, bottom + 1, W, 1, "e");
    g.rect(L, bottom + 2, W, 1, "d");
    for (let x = L + 30; x < g.w; x += 44) {
      g.rect(x, bottom + 3, 1, g.h - bottom - 3, "b");
      g.rect(x + 1, bottom + 3, 1, g.h - bottom - 3, "d");
    }
    for (let x = L + 8; x < g.w; x += 19) if (bottom + 6 + (x % 3) * 4 < g.h) g.rect(x + (x % 7), bottom + 6 + (x % 3) * 4, 7, 1, "b");
  }
}

/**
 * The patron's order card across the top. `thanksT`: seconds since the
 * patron's thanks began (the card bobs, then slides away), or null while
 * the order stands. `cardT`: seconds since a new order came in (it drops in).
 */
export function drawOrder(g: Gfx, order: Order, thanksT: number | null, cardT: number, time: number, box?: Rect): void {
  const x = box?.x ?? 4;
  const w = box?.w ?? g.w - 8;
  const h = box?.h ?? 32;
  let y = box?.y ?? 22;
  const thanks = thanksT !== null;
  if (thanksT !== null) {
    const k = thanksT;
    y -= cardHop(k) + cardAway(k - THANKS, SLIDE_OUT);
  } else {
    y -= cardDrop(cardT);
  }
  cardPanel(g, x, y, w, h, thanks);
  if (thanks) {
    cardThanks(g, x, y + 6, order.patron, t("Cheers, that hits the spot!"), w, h);
    cardHeart(g, x + w - 12, y + 22, time);
    return;
  }
  g.sprite("tv_sign", x + 3, signY(y, h, 8));
  cardAsk(g, x, y, w, order.patron, t("would like {order}", { order: t(order.order) }), h);
  cardPay(g, x + w, y, h, order.reward, (n, k) => (n === 1 ? 12 : 6 + k * 11), undefined, w);
}

/** Lantern light on the panelling: shade between and below the lamps, warm close by. */
const TAVERN_LIGHT: readonly Wash[] = [["0", 0.34], ["0", 0.2], ["0", 0.08], ["0", 0], ["g", 0.08]];
/** Lamplight on the baize: shaded towards the rims, a warm pool in the middle. */
const BAIZE = [tone("n", "0", 0.32), tone("n", "0", 0.2), tone("n", "0", 0.09), PALETTE.n, tone("n", "o", 0.16), tone("n", "o", 0.32), tone("n", "o", 0.46)];

/** A dartboard on the wall, three darts in it, with its shadow. */
function dartboard(g: Gfx, cx: number, cy: number): void {
  g.ellipse(cx + 3, cy + 3, 11, 11, "0", 0.3);
  g.ellipse(cx, cy, 11, 11, "0");
  g.ellipse(cx, cy, 10, 10, "a");
  // Alternating segments, then the rings and the bull.
  for (let k = 0; k < 16; k++) {
    const a = (k / 16) * Math.PI * 2;
    for (let r = 3; r < 9; r++) g.pixel(Math.round(cx + Math.cos(a) * r), Math.round(cy + Math.sin(a) * r), k % 2 ? "f" : "0");
  }
  for (let k = 0; k < 40; k++) {
    const a = (k / 40) * Math.PI * 2;
    g.pixel(Math.round(cx + Math.cos(a) * 8), Math.round(cy + Math.sin(a) * 8), k % 2 ? "i" : "o");
    g.pixel(Math.round(cx + Math.cos(a) * 5), Math.round(cy + Math.sin(a) * 5), k % 2 ? "o" : "i");
  }
  g.rect(cx - 1, cy - 1, 2, 2, "i");
  // Darts.
  for (const [dx, dy] of [[-3, -4], [2, 1], [4, -6]] as const) {
    g.pixel(cx + dx, cy + dy, "u");
    g.pixel(cx + dx + 1, cy + dy - 1, "t");
    g.pixel(cx + dx + 2, cy + dy - 2, dx > 0 ? "k" : "4");
  }
}

/** A ship's wheel from a wreck, hung on the wall: rim, spokes with handles, a brass hub. */
function shipsWheel(g: Gfx, cx: number, cy: number): void {
  const r = 9;
  for (let k = 0; k < 8; k++) {
    const a = (k / 8) * Math.PI * 2 + Math.PI / 8;
    for (let t = 2; t <= r + 3; t++) {
      const px = Math.round(cx + Math.cos(a) * t);
      const py = Math.round(cy + Math.sin(a) * t);
      g.rectA(px + 2, py + 2, 1, 1, "0", 0.25);
      g.rect(px, py, 1, 1, "0");
      g.pixel(px, py, t > r ? "e" : "d");
    }
    g.pixel(Math.round(cx + Math.cos(a) * (r + 3)), Math.round(cy + Math.sin(a) * (r + 3)), "f");
  }
  for (let k = 0; k < 48; k++) {
    const a = (k / 48) * Math.PI * 2;
    g.pixel(Math.round(cx + Math.cos(a) * (r + 1)), Math.round(cy + Math.sin(a) * (r + 1)), "0");
    g.pixel(Math.round(cx + Math.cos(a) * r), Math.round(cy + Math.sin(a) * r), a > Math.PI * 1.1 && a < Math.PI * 1.9 ? "e" : "d");
    g.pixel(Math.round(cx + Math.cos(a) * (r - 1)), Math.round(cy + Math.sin(a) * (r - 1)), "c");
  }
  g.ellipse(cx, cy, 3, 3, "0");
  g.ellipse(cx, cy, 2, 2, "g");
  g.pixel(cx - 1, cy - 1, "f");
}
