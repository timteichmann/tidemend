// SPDX-FileCopyrightText: 2026 Tim Teichmann
// SPDX-License-Identifier: AGPL-3.0-only
/**
 * How the Cove Works show on the town map: the notice board, the breakwater,
 * lamps along the lanes, the fountain, the windmill on the hill, the ship in
 * the bay, and bunting for every festival held. Positions are in the 180x320
 * base frame; TownFrame fits them to the screen like the rest of the town.
 */
import { hasWork, type WorksState } from "../core/works";
import { sway, wind } from "../engine/fx";
import type { Gfx } from "../engine/gfx";
import { Stamps } from "../engine/layer";
import type { PaletteKey } from "../engine/palette";
import { hash2 as hash } from "../engine/rng";
import { defineSprite, defineSpriteFromGrid } from "../engine/sprites";
import type { Block } from "./animal";
import { Grid } from "./buildingArt";
import type { TownFrame } from "./layout";
import { SHORE_Y } from "./scenery";

export const BOARD = { x: 110, y: 106, w: 12, h: 14 };
/** The ship at anchor in the west of the bay, under the breakwater, clear of the pier. */
export const SHIP = { x: 4, y: SHORE_Y + 16, w: 42, h: 34 };
const FOUNTAIN = { x: 117, y: 160 };
const MILL = { x: 127, y: 50 };

/** Lamp posts as [x, ground y]: the upper lane, the lower lane, the pier. */
const LAMPS: [number, number][] = [
  [43, 106], [112, 106], [144, 106],
  [44, 171], [124, 171],
  [60, 234], [124, 234],
];
/** Bunting runs between lamps, by index; each festival adds the next run. */
const BUNTING: [number, number][][] = [
  [[0, 1], [1, 2]],
  [[5, 6]],
  [[3, 4]],
];
const FLAG_COLORS: PaletteKey[][] = [
  ["i", "g", "4", "6"],
  ["k", "q", "l", "6"],
  ["h", "5", "p", "f"],
];

/** The ship's hull rows (sprite rows, see shipGrid): from the raised stern down to the keel. */
const HULL_TOP = 22;
/** The breakwater's boulders run from the beach out to here, and its light stands at BEACON. */
const BREAKWATER = { x0: -2, x1: 52, y0: SHORE_Y, y1: SHORE_Y + 18 };
const BEACON_X = 48;
/** The lamps on the lanes; the rest stand on the pier's deck and are drawn with it in front. */
const onPier = ([, ly]: [number, number]) => ly >= SHORE_Y;

/**
 * Where the finished works stand (base frame, inclusive), for what moves
 * about the town to keep off, like the decorations and the bay's buildings:
 * `land` for the animals (the fountain, the lane lamps' feet), `water` for
 * the boats and anything swimming (the breakwater, the ship's hull).
 */
export function worksBlocks(w: WorksState): { land: Block[]; water: Block[] } {
  const land: Block[] = [];
  const water: Block[] = [];
  if (hasWork(w, "fountain")) {
    // The basin and the column over it: nothing stands behind it close enough to be covered.
    land.push({ x0: FOUNTAIN.x - 10, x1: FOUNTAIN.x + 10, y0: FOUNTAIN.y - 18, y1: FOUNTAIN.y + 2 });
  }
  if (hasWork(w, "lamps")) {
    for (const l of LAMPS) if (!onPier(l)) land.push({ x0: l[0] - 1, x1: l[0] + 1, y0: l[1] - 2, y1: l[1] });
  }
  if (hasWork(w, "breakwater")) water.push({ ...BREAKWATER });
  if (hasWork(w, "ship")) water.push({ x0: SHIP.x, x1: SHIP.x + SHIP.w - 1, y0: SHIP.y + HULL_TOP, y1: SHIP.y + SHIP.h - 1 });
  return { land, water };
}

/** Something drawn among the buildings by depth: before whatever stands on row `base` or further forward (screen rows). */
export interface Prop {
  base: number;
  draw: () => void;
}

/** Where to celebrate a finished work, in the base frame. */
export function workSpot(id: string): { x: number; y: number } {
  switch (id) {
    case "breakwater": return { x: 24, y: SHORE_Y + 14 };
    case "lamps": return { x: 90, y: 104 };
    case "fountain": return { x: FOUNTAIN.x, y: FOUNTAIN.y - 8 };
    case "windmill": return { x: MILL.x, y: MILL.y - 12 };
    default: return { x: SHIP.x + SHIP.w / 2, y: SHIP.y + 16 };
  }
}

defineSprite("cw_board", [
  ".0000000000.",
  "0dddddddddd0",
  "0bbbbbbbbbb0",
  ".0000000000.",
  ".0ci66cfic0.",
  ".0c677cffc0.",
  ".0c666cddc0.",
  ".0c676cffc0.",
  ".0cccccccc0.",
  ".0000000000.",
  "..0b0..0b0..",
  "..0b0..0b0..",
  "..0a0..0a0..",
  "..000..000..",
]);

/** The ship: a two-masted trader with square sails, lit from the top left. */
function shipGrid(): Grid {
  const g = new Grid(SHIP.w, SHIP.h);
  const top = 25;
  // Hull: a raised stern on the left, curving in towards the keel.
  for (let y = top; y < SHIP.h; y++) {
    const j = y - top;
    const x0 = 2 + Math.floor(j * j / 10);
    const x1 = SHIP.w - 5 - Math.floor(j * j / 6);
    g.rect(x0, y, x1 - x0, 1, j === 0 ? "d" : j < 3 ? "c" : j === 3 ? "g" : j < 6 ? "b" : "a");
  }
  g.rect(1, top - 3, 8, 3, "c");
  g.rect(1, top - 3, 8, 1, "d");
  g.rect(3, top - 2, 2, 1, "g");
  // Portholes.
  for (let x = 12; x < 32; x += 6) g.set(x, top + 2, "a");
  // Masts and the bowsprit.
  for (const mx of [15, 27]) g.rect(mx, 2, 1, top - 2, "a");
  for (let i = 0; i < 7; i++) g.set(SHIP.w - 6 + i, top - 1 - Math.floor(i / 2), "b");
  // Sails: a big one low, a smaller one above, bellied out a pixel.
  const sail = (cx: number, y: number, w: number, h: number) => {
    const x = cx - Math.floor(w / 2);
    g.rect(x, y, w, h, "s");
    g.rect(x, y, 1, h, "6");
    g.rect(x + 1, y, w - 2, 1, "6");
    g.rect(x, y + h - 1, w, 1, "r");
    g.rect(x + w - 1, y + 1, 1, h - 1, "r");
    g.rect(cx, y, 1, h, "r");
  };
  sail(15, 12, 13, 9);
  sail(15, 4, 9, 7);
  sail(27, 13, 11, 8);
  sail(27, 6, 7, 6);
  // Pennants.
  g.rect(16, 1, 3, 1, "i");
  g.set(19, 1, "j");
  g.rect(28, 4, 2, 1, "i");
  // Ink outline around everything.
  const out = new Grid(SHIP.w, SHIP.h);
  for (let y = 0; y < SHIP.h; y++) {
    for (let x = 0; x < SHIP.w; x++) {
      const k = g.get(x, y);
      if (k !== null) out.set(x, y, k);
      else if (g.get(x - 1, y) || g.get(x + 1, y) || g.get(x, y - 1) || g.get(x, y + 1)) out.set(x, y, "0");
    }
  }
  return out;
}

let registered = false;

function registerWorksArt(): void {
  if (registered) return;
  registered = true;
  defineSpriteFromGrid("cw_ship", SHIP.w, SHIP.h, shipGrid().px);
}

export class WorksArt {
  private mill = 0;
  /** Lamps, flags and the mill's tower, painted once. */
  private stamps = new Stamps();

  constructor() {
    registerWorksArt();
  }

  /** Advance by one calm step. */
  step(dt: number, t: number): void {
    this.mill += dt * (0.5 + wind(t) * 1.5);
  }

  /** The still parts, painted into the town's land layer. */
  paintStatic(g: Gfx, f: TownFrame, w: WorksState): void {
    if (hasWork(w, "breakwater")) this.paintBreakwater(g, f);
    if (hasWork(w, "fountain")) this.paintFountain(g, f);
  }

  private paintBreakwater(g: Gfx, f: TownFrame): void {
    const y0 = f.y(SHORE_Y);
    // A run of boulders from the beach out into the bay, ending in a little light.
    for (let i = 0; i <= 11; i++) {
      const x = 2 + i * 4;
      const y = y0 + 3 + Math.round(i * 1.1);
      const r = 3 + (hash(i, 5) % 2);
      g.ellipse(x + 1, y + 3, r + 2, 2, "5");
    }
    for (let i = 0; i <= 11; i++) {
      const x = 2 + i * 4;
      const y = y0 + 3 + Math.round(i * 1.1);
      const r = 3 + (hash(i, 5) % 2);
      g.ellipse(x, y + 1, r + 1, r, "0");
      g.ellipse(x, y + 1, r, r - 1, "9");
      g.ellipse(x - 1, y, r - 1, r - 2, "8");
      g.pixel(x - r + 2, y - r + 3, "7");
    }
    const bx = BEACON_X;
    const by = y0 + 15;
    g.rect(bx - 1, by - 8, 3, 9, "0");
    g.rect(bx, by - 7, 1, 8, "6");
    g.pixel(bx, by - 4, "i");
  }

  private paintFountain(g: Gfx, f: TownFrame): void {
    const { x } = FOUNTAIN;
    const y = f.y(FOUNTAIN.y);
    // Basin: a stone rim around the water.
    g.ellipse(x, y - 2, 10, 4, "0");
    g.ellipse(x, y - 2, 9, 3, "8");
    g.ellipse(x, y - 3, 7, 2, "4");
    g.ellipse(x - 1, y - 3, 4, 1, "5");
    g.rect(x - 9, y - 2, 18, 2, "9");
    g.rect(x - 9, y - 2, 1, 1, "8");
    // Column and top bowl.
    g.rect(x - 2, y - 12, 4, 9, "0");
    g.rect(x - 1, y - 12, 2, 9, "8");
    g.pixel(x - 1, y - 11, "7");
    g.ellipse(x, y - 13, 5, 2, "0");
    g.ellipse(x, y - 13, 4, 1, "7");
  }

  /** Moving parts behind the buildings: windmill sails, fountain water, the breakwater's light. */
  drawBack(g: Gfx, f: TownFrame, t: number, w: WorksState): void {
    if (hasWork(w, "windmill")) this.drawMill(g, f);
    if (hasWork(w, "fountain")) {
      const x = FOUNTAIN.x;
      const y = f.y(FOUNTAIN.y);
      // (Translucent, so outside the layer; see engine/layer.ts.)
      g.ellipse(x + 4, y + 3, 10, 2, "0", 0.25);
      const fr = Math.floor(t * 4);
      g.rect(x, y - 17, 1, 4, "5");
      g.pixel(x, y - 18, "6");
      for (const s of [-1, 1]) {
        g.pixel(x + s * 2, y - 16, "5");
        g.pixel(x + s * 3, y - 15 + (fr % 2), "5");
        g.pixel(x + s * 5, y - 7 + ((fr + (s > 0 ? 1 : 0)) % 2), "5");
        g.pixel(x + s * 5, y - 5, "6");
      }
    }
    if (hasWork(w, "breakwater")) {
      if (Math.floor(t * 0.8) % 2 === 0) g.pixel(BEACON_X, f.y(SHORE_Y) + 11, "g");
    }
  }

  /**
   * The works that stand among the buildings by depth (the scene draws them
   * in between, like the decorations): the ship by its keel, and each lamp
   * on the lanes by its foot, so whatever passes in front of one is in front.
   */
  props(g: Gfx, f: TownFrame, t: number, w: WorksState, cargo: boolean): Prop[] {
    const out: Prop[] = [];
    if (hasWork(w, "ship")) out.push({ base: f.y(SHIP.y) + SHIP.h, draw: () => this.drawShip(g, f, t, cargo) });
    if (hasWork(w, "lamps")) {
      for (const l of LAMPS) if (!onPier(l)) out.push({ base: f.y(l[1]) + 1, draw: () => this.drawLamp(g, f, l) });
    }
    return out;
  }

  private drawLamp(g: Gfx, f: TownFrame, [x, ly]: [number, number]): void {
    const y = f.y(ly);
    g.rectA(x + 1, y - 1, 3, 1, "0", 0.25);
    this.stamps.draw(g, "lamp", x - 2, y - 14, 5, 14, (g, l, t) => {
      const x = l + 2;
      const y = t + 14;
      g.rect(x - 1, y - 1, 3, 1, "0");
      g.rect(x, y - 9, 1, 9, "t");
      g.rect(x - 1, y - 9, 1, 8, "0");
      g.rect(x + 1, y - 9, 1, 8, "0");
      // The lantern: an iron cap over a glass box.
      g.rect(x - 2, y - 13, 5, 5, "0");
      g.rect(x - 1, y - 12, 3, 3, "g");
      g.pixel(x - 1, y - 12, "f");
      g.rect(x - 1, y - 14, 3, 1, "0");
    });
  }

  /** The pier's lamps, every lamp's glow and the bunting, over the buildings. */
  drawFront(g: Gfx, f: TownFrame, t: number, w: WorksState): void {
    if (!hasWork(w, "lamps")) return;
    for (const l of LAMPS) if (onPier(l)) this.drawLamp(g, f, l);
    LAMPS.forEach(([x, y], i) => {
      const flick = (Math.floor(t * 4) + i) % 5 === 0 ? 0.08 : 0.14;
      g.ellipse(x, f.y(y) - 11, 5, 5, "g", flick);
    });
    for (let n = 0; n < Math.min(w.festivals, BUNTING.length); n++) {
      for (const [a, b] of BUNTING[n]!) this.drawBunting(g, f, t, LAMPS[a]!, LAMPS[b]!, FLAG_COLORS[n]!);
    }
  }

  /** After dark: lit lanterns and pools of light, the breakwater beacon. Drawn over the night shade. */
  drawLights(g: Gfx, f: TownFrame, t: number, w: WorksState, night: number): void {
    if (night <= 0) return;
    if (hasWork(w, "lamps")) {
      LAMPS.forEach(([x, ly], i) => {
        const y = f.y(ly);
        const flick = (Math.floor(t * 4) + i) % 7 === 0 ? 0.85 : 1;
        g.ellipse(x, y - 11, 9, 8, "g", 0.12 * night * flick);
        g.ellipse(x, y - 11, 4, 4, "g", 0.2 * night * flick);
        // A warm pool on the ground under the lamp.
        g.ellipse(x, y, 8, 2, "g", 0.16 * night);
        g.ctx.globalAlpha = night;
        g.rect(x - 1, y - 12, 3, 3, "g");
        g.pixel(x - 1, y - 12, "f");
        g.ctx.globalAlpha = 1;
      });
    }
    if (hasWork(w, "breakwater") && Math.floor(t * 0.8) % 2 === 0) {
      const y = f.y(SHORE_Y) + 11;
      g.ellipse(BEACON_X, y, 3, 3, "g", 0.35 * night);
      g.rectA(BEACON_X, y, 1, 1, "g", night);
    }
  }

  private drawBunting(g: Gfx, f: TownFrame, t: number, a: [number, number], b: [number, number], colors: PaletteKey[]): void {
    const x0 = a[0] + 2;
    const x1 = b[0] - 2;
    const ya = f.y(a[1]) - 12;
    const yb = f.y(b[1]) - 12;
    const sag = Math.min(6, Math.round((x1 - x0) / 10));
    const yAt = (x: number) => {
      const u = (x - x0) / (x1 - x0);
      return Math.round(ya + (yb - ya) * u + sag * 4 * u * (1 - u));
    };
    // The string, in runs where it is level.
    for (let x = x0; x <= x1; ) {
      const y = yAt(x);
      let n = 1;
      while (x + n <= x1 && yAt(x + n) === y) n++;
      g.rect(x, y, n, 1, "a");
      x += n;
    }
    let n = 0;
    for (let x = x0 + 3; x < x1 - 2; x += 5, n++) {
      const k = colors[n % colors.length]!;
      const y = yAt(x) + 1;
      const s = sway(t, x, 1);
      this.stamps.draw(g, `flag${k}${s}`, x - 2, y, 5, 3, (g, l, y) => {
        const x = l + 2;
        g.rect(x - 1, y, 3, 1, k);
        g.rect(x - 1 + Math.max(0, s), y + 1, 2, 1, k);
        g.pixel(x + s, y + 2, k);
      });
    }
  }

  /** Does a work stand in front of the sky at (x, y)? The windmill's sails reach up into it. */
  covers(f: TownFrame, w: WorksState, x: number, y: number): boolean {
    // The sails turn within 13 pixels of the hub, 14 above the mill's foot.
    return hasWork(w, "windmill") && Math.abs(x - MILL.x) <= 13 && y >= f.y(MILL.y) - 28;
  }

  private drawMill(g: Gfx, f: TownFrame): void {
    const { x } = MILL;
    const y = f.y(MILL.y);
    this.stamps.draw(g, "mill", x - 6, y - 17, 13, 17, (g, l, t) => {
      const x = l + 6;
      const y = t + 17;
      // Tower: white-washed, tapering, shaded on the right.
      for (let j = 0; j < 13; j++) {
        const half = 3 + Math.floor(j / 5);
        const yy = y - 13 + j;
        g.rect(x - half - 1, yy, half * 2 + 3, 1, "0");
        g.rect(x - half, yy, half * 2 + 1, 1, "6");
        g.rect(x + half - 1, yy, 2, 1, "7");
      }
      g.rect(x - 1, y - 4, 3, 4, "a");
      g.pixel(x, y - 9, "a");
      // Cap.
      g.rect(x - 4, y - 16, 9, 3, "0");
      g.rect(x - 3, y - 16, 7, 2, "i");
      g.rect(x - 3, y - 16, 3, 1, "k");
      g.rect(x - 2, y - 17, 5, 1, "0");
    });
    // Sails, turned by the wind.
    const cx = x;
    const cy = y - 14;
    const a0 = this.mill;
    for (let k = 0; k < 4; k++) {
      const a = a0 + (k * Math.PI) / 2;
      const c = Math.cos(a);
      const s = Math.sin(a);
      for (let r = 2; r <= 10; r++) {
        g.pixel(Math.round(cx + c * r), Math.round(cy + s * r), "a");
        if (r >= 4) {
          g.pixel(Math.round(cx + c * r - s * 1.5), Math.round(cy + s * r + c * 1.5), r % 3 ? "s" : "r");
          g.pixel(Math.round(cx + c * r - s * 2.5), Math.round(cy + s * r + c * 2.5), "6");
        }
      }
    }
    g.rect(cx - 1, cy - 1, 2, 2, "0");
  }

  private drawShip(g: Gfx, f: TownFrame, t: number, cargo: boolean): void {
    const bob = Math.round(Math.sin(t * 0.9));
    const x = SHIP.x;
    const y = f.y(SHIP.y);
    const water = y + 30;
    g.ellipse(x + SHIP.w / 2 + 3, water + 3, SHIP.w / 2, 3, "0", 0.22);
    g.sprite("cw_ship", x, y + bob);
    // Foam where the hull meets the water.
    for (let i = 0; i < 6; i++) {
      const fx = x + 6 + i * 5 + ((Math.floor(t * 2) + i) % 2);
      g.pixel(fx, water + 1, "5");
    }
    if (cargo) {
      const sy = y - 12 + Math.round(Math.sin(t * 1.6));
      const sx = x + 21;
      g.rectA(sx - 4, sy + 12, 8, 1, "0", 0.25);
      g.panel(sx - 5, sy, 11, 10, "g", "a", "f");
      g.text("!", sx - 1, sy + 2, "a");
    }
  }
}
