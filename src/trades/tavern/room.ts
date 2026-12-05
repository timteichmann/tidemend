// SPDX-FileCopyrightText: 2026 Tim Teichmann
// SPDX-License-Identifier: AGPL-3.0-only
/**
 * The Tavern's room, shared by every card table played there: the back
 * wall with its lanterns, the chalkboard of house rules, a window on the
 * cove and a shelf of stock; the card table with its baize; and the
 * patron's order card across the top. The tables (Tideturn, Pyramid, Poker
 * Squares) draw their cards on top.
 */
import { entries } from "../../core/economy";
import { RESOURCES, type Bundle } from "../../core/resources";
import { LINE_H, wrapText } from "../../engine/font";
import { CalmClock, chance, clamp01, easeInQuad, easeOutBack, rand } from "../../engine/fx";
import type { Gfx } from "../../engine/gfx";
import { Layer } from "../../engine/layer";
import type { PaletteKey } from "../../engine/palette";
import { hash2 } from "../../engine/rng";

/** Where the back wall starts, under the order card. */
export const WALL_TOP = 58;
/** The signs to switch tables hang just under the order card, this tall; the wall's things move down below them. */
export const SIGN_Y = WALL_TOP;
export const SIGN_H = 11;
const SIGNS_ROOM = SIGN_H + 3;

/** Where each of `n` signs `w` wide hangs on a screen `screenW` wide. */
export function signXs(screenW: number, n: number, w: number): number[] {
  const gap = 3;
  const x0 = Math.round((screenW - (n * w + (n - 1) * gap)) / 2);
  return Array.from({ length: n }, (_, k) => x0 + k * (w + gap));
}

/** What a patron orders and pays: every table's deal has one. */
export interface Order {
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
  private calm = new CalmClock();
  private flame = 0;
  private wallLayer = new Layer();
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
   * shelves of the tavern's stock. `signs`: leave room for the table signs.
   */
  drawWall(g: Gfx, chalk: Chalk, signs = false): void {
    this.wallLayer.draw(g, `${this.feltTop}`, (lg) => this.paintWall(lg));
    const top = WALL_TOP + (signs ? SIGNS_ROOM : 0);
    const room = this.feltTop - 10 - top;
    // The house rules on a chalkboard, a window on the harbour if there is room, and a shelf of stock.
    if (room >= (signs ? 58 : 70)) this.drawChalkboard(g, Math.round(g.w / 2) - 38, top + 3, chalk);
    if (room >= 125) this.drawWindow(g, Math.round(g.w / 2) - 30, top + 40);
    this.drawShelf(g, this.feltTop - 8, 0);
    // Lanterns hang on either side; their light pools on the wall.
    for (const [k, x] of [14, g.w - 15].entries()) this.drawLantern(g, x, WALL_TOP - 4, k);
  }

  /** The signs that switch tables, hanging on cords: the one on show lit up, a pressed one sunk a pixel. */
  drawSigns(g: Gfx, names: readonly string[], current: number, w: number, pressed: number | null): void {
    signXs(g.w, names.length, w).forEach((x, k) => {
      const on = k === current;
      const y = SIGN_Y + (pressed === k && !on ? 1 : 0);
      // Cords up to the beam behind the order card.
      for (const cx of [x + 4, x + w - 5]) {
        g.rect(cx, SIGN_Y - 4, 1, 4 + (y - SIGN_Y), "0");
        g.pixel(cx, SIGN_Y - 4, "t");
      }
      g.rectA(x + 2, y + 2, w, SIGN_H, "0", 0.3);
      g.panel(x, y, w, SIGN_H, on ? "f" : "d", on ? "a" : "0", on ? "6" : "e");
      if (!on) g.rect(x + 3, y + SIGN_H - 3, w - 6, 1, "c");
      g.text(names[k]!, x + Math.floor(w / 2), y + 3, on ? "a" : "f", { align: "center" });
    });
  }

  /** Panelling: boards in slightly different tones with grain, knots and nails, darker up under the beams. Painted once. */
  private paintWall(g: Gfx): void {
    g.clear("b");
    const bottom = this.feltTop;
    for (let k = 0, x = 0; x < g.w; k++, x += 15) {
      const hsh = hash2(k, 37);
      if (hsh % 3 === 0) g.rectA(x, 18, 15, bottom - 18, "a", 0.3);
      else if (hsh % 3 === 1) g.rectA(x, 18, 15, bottom - 18, "c", 0.15);
      for (let s = 0; s < 2; s++) {
        const gx = x + 3 + ((hsh >>> (4 + s * 3)) % 10);
        for (let y = 20 + ((hsh >>> (6 + s)) % 40); y < bottom; ) {
          const len = 14 + (hash2(k * 5 + s, y) % 30);
          for (let j = 0; j < len && y + j < bottom; j++) g.pixel(gx + Math.round(Math.sin((y + j) / 9 + s * 2) * 0.7), y + j, s ? "c" : "a");
          y += len + 8 + (hash2(y, s) % 20);
        }
      }
      if (hsh % 4 === 0) {
        const kx = x + 4 + ((hsh >>> 9) % 7);
        const ky = 40 + ((hsh >>> 12) % Math.max(1, bottom - 60));
        g.ellipse(kx, ky, 2, 3, "c");
        g.ellipse(kx, ky, 1, 2, "a");
        g.pixel(kx, ky, "0");
      }
      g.rect(x, 18, 1, bottom - 18, "a");
      g.rect(x + 1, 18, 1, bottom - 18, "c");
      g.pixel(x + 4, 24, "0");
      g.pixel(x + 4, 23, "8");
      g.pixel(x + 11, 24, "0");
      g.pixel(x + 11, 23, "8");
    }
    // Smoke-darkened up under the beams.
    for (let y = 18; y < 60; y += 2) g.rectA(0, y, g.w, 2, "0", 0.3 * (1 - (y - 18) / 42));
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

  private drawLantern(g: Gfx, x: number, y: number, k: number): void {
    const flick = (this.flame + k) % 2;
    for (const [r, al] of [[24, 0.05], [13, 0.06]] as const) g.ellipse(x, y + 14, r + flick, r * 0.8 + flick, "g", al);
    g.rect(x, y, 1, 6, "t");
    g.sprite("tv_lantern", x - 3, y + 6);
    const fl = (this.flame + k * 2) % 4;
    g.rect(x - 2, y + 10, 3, 3, fl === 1 ? "f" : "g");
    g.pixel(x - 2, y + 10, "6");
    g.rect(x - 2, y + 13, 3, 1, "h");
    if (fl === 2) g.pixel(x - 1, y + 9, "g");
  }

  private drawChalkboard(g: Gfx, x: number, y: number, chalk: Chalk): void {
    const w = 76;
    const h = 34;
    g.rectA(x + 3, y + 3, w, h, "0", 0.3);
    g.rect(x, y, w, h, "0");
    g.rect(x + 1, y + 1, w - 2, h - 2, "d");
    g.rect(x + 1, y + 1, w - 2, 1, "e");
    g.rect(x + 3, y + 3, w - 6, h - 6, "0");
    g.rect(x + 4, y + 4, w - 8, h - 8, "2");
    g.rect(x + 4, y + 4, w - 8, 1, "9");
    g.text(chalk[0], x + w / 2, y + 5, "f", { align: "center" });
    g.text(chalk[1], x + w / 2, y + 14, "7", { align: "center" });
    g.text(chalk[2], x + w / 2, y + 23, "7", { align: "center" });
    // A stub of chalk on the ledge.
    g.rect(x + w - 14, y + h - 2, 4, 1, "6");
  }

  private drawShelf(g: Gfx, y: number, k: number): void {
    const props: [string, number, number][] = [
      ["tv_mug", 8, 9], ["tv_bottle", 9, 7], ["tv_mug", 8, 9], ["tv_keg", 8, 10], ["tv_bottle", 9, 7], ["tv_mug", 8, 9],
      ["tv_bottle", 9, 7], ["tv_keg", 8, 10],
    ];
    g.rectA(4, y + 4, g.w - 8, 3, "0", 0.3);
    g.rect(3, y, g.w - 6, 4, "0");
    g.rect(4, y + 1, g.w - 8, 1, "e");
    g.rect(4, y + 2, g.w - 8, 1, "d");
    g.rect(4, y + 3, g.w - 8, 1, "c");
    for (const bx of [20, g.w - 26]) {
      g.rectA(bx + 2, y + 5, 6, 6, "0", 0.25);
      g.rect(bx, y + 4, 6, 2, "0");
      g.rect(bx + 3, y + 6, 3, 2, "0");
      g.rect(bx + 4, y + 8, 2, 2, "0");
      g.rect(bx + 1, y + 4, 4, 1, "u");
      g.rect(bx + 4, y + 5, 1, 4, "t");
    }
    let x = 32 + (k % 2) * 6;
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
    g.rectA(0, this.feltTop - 3, g.w, 3, "0", 0.3);
    this.tableLayer.draw(g, `${this.feltTop}`, (lg) => this.paintTable(lg));
  }

  private paintTable(g: Gfx): void {
    const top = this.feltTop;
    const bottom = g.h - 25;
    g.rect(0, top, g.w, g.h - top, "0");
    g.rect(0, top + 1, g.w, 2, "d");
    g.rect(0, top + 1, g.w, 1, "e");
    g.rect(0, top + 3, g.w, 1, "c");
    g.rect(3, top + 4, g.w - 6, bottom - top - 4, "a");
    g.rect(4, top + 5, g.w - 8, bottom - top - 6, "n");
    g.rect(4, top + 5, g.w - 8, 1, "o");
    g.rect(4, top + 5, 1, bottom - top - 6, "o");
    // A soft weave in the baize.
    for (let y = top + 9; y < bottom - 2; y += 4) for (let x = 8 + ((y >> 2) % 2) * 4; x < g.w - 6; x += 8) g.pixel(x, y, "o");
    // Lamplight falls on the cloth; its edges, under the rim, lie in shade.
    g.ellipse(g.w / 2, top + 30, 80, 26, "g", 0.04);
    g.rectA(4, top + 5, g.w - 8, 4, "0", 0.25);
    g.rectA(4, top + 9, 4, bottom - top - 10, "0", 0.2);
    g.rectA(g.w - 8, top + 9, 4, bottom - top - 10, "0", 0.12);
    g.rectA(8, bottom - 5, g.w - 16, 4, "0", 0.12);
    // Grain along the table's rim.
    for (let x = 6; x < g.w - 8; x += 17) g.rect(x + (x % 5), top + 2, 6, 1, "c");
    g.rect(0, bottom, g.w, g.h - bottom, "0");
    g.rect(0, bottom + 1, g.w, g.h - bottom - 1, "c");
    g.rect(0, bottom + 1, g.w, 1, "e");
    g.rect(0, bottom + 2, g.w, 1, "d");
    for (let x = 30; x < g.w; x += 44) {
      g.rect(x, bottom + 3, 1, g.h - bottom - 3, "b");
      g.rect(x + 1, bottom + 3, 1, g.h - bottom - 3, "d");
    }
    for (let x = 8; x < g.w; x += 19) g.rect(x + (x % 7), bottom + 6 + (x % 3) * 4, 7, 1, "b");
  }
}

/**
 * The patron's order card across the top. `thanksT`: seconds since the
 * patron's thanks began (the card bobs, then slides away), or null while
 * the order stands. `cardT`: seconds since a new order came in (it drops in).
 */
export function drawOrder(g: Gfx, order: Order, thanksT: number | null, cardT: number, time: number): void {
  const x = 4;
  const w = g.w - 8;
  const h = 32;
  let y = 22;
  const thanks = thanksT !== null;
  if (thanksT !== null) {
    const k = thanksT;
    y -= k < 0.3 ? Math.round(Math.sin((k / 0.3) * Math.PI) * 3) : 0;
    if (k > THANKS) y -= Math.round(easeInQuad(clamp01((k - THANKS) / SLIDE_OUT)) * 70);
  } else if (cardT < 0.5) {
    y -= Math.round((1 - easeOutBack(clamp01(cardT / 0.5))) * 60);
  }
  g.shadow(x, y, w, h);
  g.panel(x, y, w, h, thanks ? "p" : "f", thanks ? "n" : "a");
  if (thanks) {
    g.text(`${order.patron}:`, x + 8, y + 6, "n");
    g.text("Cheers, that hits the spot!", x + 8, y + 18, "n");
    g.sprite("ui_heart", x + w - 12, y + 22 + Math.round(Math.sin(time * 4)), { center: true });
    return;
  }
  g.sprite("tv_sign", x + 3, y + 8);
  const tx = x + 22;
  g.text(order.patron, tx, y + 4, "a");
  const lines = wrapText(`would like ${order.order}`, w - 22 - 34);
  lines.slice(0, 2).forEach((l, k) => g.text(l, tx, y + 14 + k * LINE_H, "c"));
  g.rect(x + w - 34, y + 4, 1, h - 8, "e");
  const items = entries(order.reward);
  items.forEach(([id, n], k) => {
    const ry = y + (items.length === 1 ? 12 : 6 + k * 11);
    g.sprite(RESOURCES[id].icon, x + w - 28, ry);
    g.text(String(n), x + w - 18, ry, "a");
  });
}

/** A small arrow pointing down at (x, y), for hints. */
export function drawArrow(g: Gfx, x: number, y: number, c: PaletteKey): void {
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
