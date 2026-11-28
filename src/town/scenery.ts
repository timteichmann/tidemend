// SPDX-FileCopyrightText: 2026 Tim Teichmann
// SPDX-License-Identifier: AGPL-3.0-only
/**
 * The living backdrop of the town: sky, clouds, gulls, hills, swaying grass,
 * trees and flowers, the sea with glints and boats, chimney smoke and the
 * lighthouse beam. Everything moves with one shared wind (engine/fx.ts).
 *
 * The town wakes up as it is restored: derelict, it is grey with dead leaves
 * blowing about; restored, it has colour, flowers, butterflies and boats.
 * Placement of decoration is random per visit, from fixed candidate areas.
 */
import { Particles, chance, pickOne, rand, sway, wind } from "../engine/fx";
import type { Gfx } from "../engine/gfx";
import { DERELICT, type PaletteKey } from "../engine/palette";
import { defineSprite } from "../engine/sprites";
import { PLACEMENTS } from "./layout";

type Tint = (k: PaletteKey) => PaletteKey;

/** Base map frame (180x320); `oy` shifts it down on tall screens. */
export const SHORE_Y = 226;

interface Cloud {
  x: number;
  y: number;
  sprite: string;
  speed: number;
}
interface Gull {
  x: number;
  y: number;
  vx: number;
  t: number;
}
interface Tree {
  x: number;
  y: number;
  r: number;
}
interface Bit {
  x: number;
  y: number;
  k: PaletteKey;
}

/** Open grass the scenery may use, as [x0, y0, x1, y1] in the base frame. */
const FIELDS: [number, number, number, number][] = [
  [2, 172, 80, 214],
  [92, 172, 138, 214],
  [50, 106, 58, 160],
  [112, 106, 124, 120],
  [2, 107, 46, 128],
];
/** Fixed spots for shade trees, chosen to frame the buildings. */
const TREES: Tree[] = [
  { x: 14, y: 184, r: 6 },
  { x: 120, y: 190, r: 7 },
  { x: 66, y: 196, r: 5 },
  { x: 54, y: 72, r: 4 },
  { x: 118, y: 74, r: 5 },
  { x: 32, y: 204, r: 4 },
];
const CHIMNEYS: Record<string, number> = { bakery: 34, workshop: 38 };

defineSprite("cloud_1", [
  ".....6666......",
  "...66666666.666",
  ".6666666666666666",
  "77666666666666667",
  ".777777777777777",
]);
defineSprite("cloud_2", [
  "....666.....",
  "..6666666...",
  "666666666666",
  "777777777777",
]);
defineSprite("cloud_3", [
  "........66666.........",
  "..6666.666666666.666..",
  ".66666666666666666666.",
  "6666666666666666666666",
  "7777666666666666667777",
  "..777777777777777777..",
]);
defineSprite("gull_1", [
  "0.....0",
  ".06.60.",
  "..060..",
]);
defineSprite("gull_2", [
  ".......",
  "006.600",
  "..060..",
]);

export class Scenery {
  time = 0;
  fx = new Particles();
  private clouds: Cloud[] = [];
  private gulls: Gull[] = [];
  private tufts: Bit[] = [];
  private flowers: Bit[] = [];
  private pebbles: Bit[] = [];
  private glints: { x: number; y: number; t: number }[] = [];
  private sailX = rand(-30, 180);
  private smokeT = 0;
  private leafT = 0;

  constructor(
    private w: number,
    private h: number,
    private oy: number,
  ) {
    const clouds = ["cloud_1", "cloud_2", "cloud_3"];
    for (let n = 0; n < 4; n++) this.clouds.push({ x: rand(-20, w), y: rand(18, 44), sprite: pickOne(clouds), speed: rand(2, 5) });
    const inField = (): [number, number] => {
      const f = pickOne(FIELDS);
      return [Math.round(rand(f[0], f[2])), Math.round(rand(f[1], f[3]))];
    };
    for (let n = 0; n < 60; n++) {
      const [x, y] = inField();
      this.tufts.push({ x, y, k: chance(0.3) ? "p" : "n" });
    }
    for (let n = 0; n < 34; n++) {
      const [x, y] = inField();
      this.flowers.push({ x, y, k: pickOne<PaletteKey>(["k", "g", "6", "l", "f"]) });
    }
    for (let n = 0; n < 22; n++) {
      this.pebbles.push({ x: Math.round(rand(2, w - 2)), y: Math.round(rand(SHORE_Y - 9, SHORE_Y - 2)), k: pickOne<PaletteKey>(["d", "f", "8", "k"]) });
    }
  }

  resize(w: number, h: number, oy: number): void {
    this.w = w;
    this.h = h;
    this.oy = oy;
  }

  // ---- update ----

  update(dt: number, stage: number, restored: (id: string) => boolean): void {
    this.time += dt;
    const w = wind(this.time);
    for (const c of this.clouds) {
      c.x += c.speed * (0.4 + w) * dt;
      if (c.x > this.w + 4) {
        c.x = -30;
        c.y = rand(18, 44);
        c.speed = rand(2, 5);
      }
    }
    // Gulls come and go.
    if (this.gulls.length < 3 && chance(dt * (stage >= 1 ? 0.25 : 0.06))) {
      const left = chance(0.5);
      this.gulls.push({ x: left ? -8 : this.w + 8, y: rand(20, 60), vx: (left ? 1 : -1) * rand(12, 20), t: rand(0, 1) });
    }
    for (const g of this.gulls) {
      g.t += dt;
      g.x += g.vx * dt;
      g.y += Math.sin(g.t * 2) * 3 * dt;
    }
    this.gulls = this.gulls.filter((g) => g.x > -12 && g.x < this.w + 12);
    // Sea glints twinkle in and out.
    if (chance(dt * 6)) this.glints.push({ x: rand(0, this.w), y: rand(SHORE_Y + 6, this.h - 4) + this.oy, t: 0 });
    for (const gl of this.glints) gl.t += dt;
    this.glints = this.glints.filter((gl) => gl.t < 0.8);
    if (stage >= 1) this.sailX += dt * 3;
    if (this.sailX > this.w + 30) this.sailX = -30;

    // Chimney smoke from restored houses.
    this.smokeT -= dt;
    if (this.smokeT <= 0) {
      this.smokeT = 0.22;
      for (const p of PLACEMENTS) {
        const cx = CHIMNEYS[p.id];
        if (cx === undefined || !restored(p.id)) continue;
        this.fx.add({ x: p.x + cx + rand(-1, 1), y: p.y + this.oy - 1, vy: rand(-9, -6), vx: rand(-1, 1), windy: 14, life: rand(1.6, 2.4), color: "6", fade: "7", size: 2 });
      }
    }
    // Leaves in the derelict town, butterflies in the lively one.
    this.leafT -= dt;
    if (this.leafT <= 0) {
      this.leafT = stage >= 2 ? rand(0.8, 1.6) : rand(0.3, 0.8);
      if (stage < 2) {
        this.fx.add({ x: -3, y: rand(60, SHORE_Y) + this.oy, vx: rand(10, 20), vy: rand(-3, 3), g: 4, windy: 30, life: 12, color: pickOne<PaletteKey>(["h", "c", "d"]) });
      } else {
        const f = pickOne(this.flowers);
        this.fx.add({ x: f.x, y: f.y + this.oy - 2, vx: rand(-6, 6), vy: rand(-8, -3), windy: 4, life: rand(3, 5), sprite: undefined, color: pickOne<PaletteKey>(["6", "k", "q"]), twinkle: true });
      }
    }
    this.fx.update(dt, this.time);
  }

  // ---- drawing ----

  /** Everything behind the buildings. */
  drawBack(g: Gfx, sky: Tint, land: Tint, stage: number): void {
    const oy = this.oy;
    const t = this.time;
    const shore = SHORE_Y + oy;
    this.drawSky(g, sky);
    // Far hills with a row of tiny trees, then the near hill.
    for (let x = 0; x < g.w; x++) {
      const far = Math.round(42 + oy + Math.sin(x / 31 + 1) * 6 + Math.sin(x / 13) * 2);
      g.rect(x, far, 1, 20, land("n"));
      if (x % 6 === 0) g.rect(x, far - 2, 2, 2, land("n"));
      const top = Math.round(50 + oy + Math.sin(x / 23) * 5 + Math.sin(x / 9) * 2);
      g.rect(x, top, 1, shore - top, land("o"));
      g.rect(x, top, 1, 1, land("p"));
    }
    // Soft light-and-shade patches in the grass.
    for (let n = 0; n < 30; n++) {
      const x = (n * 47) % 136;
      const y = 108 + ((n * 29) % 104) + oy;
      const k = land(n % 2 ? "p" : "n");
      // Small dithered clumps.
      g.pixel(x, y, k);
      g.pixel(x + 2, y, k);
      g.pixel(x + 1, y + 1, k);
      if (n % 3 === 0) g.pixel(x + 3, y + 1, k);
    }
    this.drawCliff(g, land, shore);
    // Paths with a darker edge.
    const path = (x: number, y: number, w: number, h: number) => {
      g.rect(x, y, w, h, land("e"));
      g.rect(x, y + h, w, 1, land("d"));
    };
    path(0, 100 + oy, 140, 5);
    path(0, 165 + oy, 140, 5);
    g.rect(84, 100 + oy, 6, shore - 100 - oy, land("e"));
    g.rect(89, 105 + oy, 1, shore - 105 - oy, land("d"));
    for (let n = 0; n < 16; n++) g.pixel((n * 37) % 138, (n % 2 ? 102 : 167) + oy, land("d"));
    // Grass tufts and flowers, swaying with the wind.
    for (const b of this.tufts) {
      const s = sway(t, b.x, 1);
      const y = b.y + oy;
      g.pixel(b.x, y, land(b.k));
      g.pixel(b.x + s, y - 1, land(b.k));
      g.pixel(b.x + 2, y, land(b.k));
      g.pixel(b.x + 2 + s, y - 1, land(b.k));
    }
    if (stage >= 1) {
      const shown = stage >= 2 ? this.flowers.length : Math.floor(this.flowers.length / 3);
      for (const f of this.flowers.slice(0, shown)) {
        const s = sway(t, f.x + 3, 1);
        const y = f.y + oy;
        g.pixel(f.x, y, land("n"));
        g.pixel(f.x + s, y - 1, land("n"));
        g.pixel(f.x + s, y - 2, f.k);
      }
    }
    // Beach with pebbles and shells.
    g.rect(0, shore - 10, g.w, 10, land("e"));
    g.rect(0, shore - 10, g.w, 1, land("d"));
    g.rect(0, shore - 2, g.w, 2, land("d"));
    for (const p of this.pebbles) g.pixel(p.x, p.y + oy, land(p.k));
    this.drawSea(g, sky, shore, stage);
    for (const tr of TREES) this.drawTree(g, land, tr, stage);
  }

  private drawSky(g: Gfx, sky: Tint): void {
    const oy = this.oy;
    g.clear(sky("4"));
    // Lighter towards the horizon, with dithered steps between the bands.
    const band = 34 + oy;
    g.rect(0, band + 4, g.w, 30, sky("5"));
    for (let y = 0; y < 4; y++) for (let x = (y % 2); x < g.w; x += 2) if (y >= 2 || x % 4 < 2) g.pixel(x, band + y, sky("5"));
    // Sun with a soft halo.
    g.ellipse(28, 22 + oy, 9, 9, sky("5"), 0.5);
    g.ellipse(28, 22 + oy, 5, 5, sky("f"));
    g.ellipse(27, 21 + oy, 3, 3, sky("6"));
    for (const c of this.clouds) g.sprite(c.sprite, c.x, c.y + oy, { variant: sky("4") === "4" ? "normal" : "derelict" });
    for (const gl of this.gulls) g.sprite(Math.floor(gl.t * 4) % 2 ? "gull_1" : "gull_2", gl.x, gl.y + oy, { flipX: gl.vx < 0 });
  }

  private drawCliff(g: Gfx, land: Tint, shore: number): void {
    const oy = this.oy;
    g.rect(140, 96 + oy, 40, shore - 96 - oy, land("8"));
    g.rect(140, 96 + oy, 1, shore - 96 - oy, land("9"));
    for (let y = 100; y < SHORE_Y; y += 7) {
      g.rect(140 + ((y * 7) % 11), y + oy, 9, 1, land("9"));
      g.rect(150 + ((y * 5) % 13), y + 3 + oy, 6, 1, land("7"));
    }
    // Grass lip on top.
    for (let x = 140; x < g.w; x++) g.rect(x, 95 + oy, 1, 2 + ((x * 7) % 3 === 0 ? 1 : 0), land("o"));
  }

  private drawSea(g: Gfx, sky: Tint, shore: number, stage: number): void {
    const t = this.time;
    g.rect(0, shore, g.w, g.h - shore, sky("3"));
    // Shallows near the beach, and slightly deeper water far out (dithered in).
    const deep = shore + 70;
    g.rect(0, shore, g.w, 3, sky("4"));
    for (let x = 0; x < g.w; x += 2) g.pixel(x + 1, shore + 3, sky("4"));
    // Whole rows keep this cheap: sparse dots, then alternating lines, then solid.
    for (let x = 0; x < g.w; x += 4) g.pixel(x + ((x / 4) % 2) * 2, deep, sky("2"));
    for (let y = deep + 2; y < deep + 12 && y < g.h; y += 2) g.rect(0, y, g.w, 1, sky("2"));
    g.rect(0, deep + 12, g.w, g.h - deep - 12, sky("2"));
    // Foam that washes in and out.
    const wash = Math.round(Math.sin(t * 1.3) * 1.5);
    for (let x = 0; x < g.w; x++) {
      const y = shore + wash + Math.round(Math.sin(x / 7 + t * 2) * 0.8);
      g.pixel(x, y, sky("6"));
      if ((x + Math.floor(t * 4)) % 5 === 0) g.pixel(x, y + 1, sky("5"));
    }
    // Wave crests drifting with the wind.
    for (let n = 0; n < 28; n++) {
      const y = shore + 7 + ((n * 23) % Math.max(10, g.h - shore - 10));
      const x = ((n * 41 + t * (3 + (n % 3)) * (0.5 + wind(t))) % (g.w + 10)) - 5;
      g.rect(x, y, 3 + (n % 3), 1, sky(y > deep ? "3" : "4"));
    }
    for (const gl of this.glints) if (Math.floor(gl.t * 10) % 3 !== 2) g.pixel(gl.x, gl.y, sky("6"));
    // A little sailboat far out once the town wakes.
    if (stage >= 1) {
      const by = shore + 30 + Math.round(Math.sin(t * 1.5));
      g.sprite("ws_cloth_6", this.sailX, by, { variant: stage >= 2 ? "normal" : "derelict" });
    }
  }

  private drawTree(g: Gfx, land: Tint, tr: Tree, stage: number): void {
    const x = tr.x;
    const y = tr.y + this.oy;
    g.ellipse(x + 2, y + tr.r + 5, tr.r + 2, 2, "0", 0.2);
    g.rect(x - 1, y + 1, 3, tr.r + 4, land("b"));
    g.rect(x - 1, y + 1, 1, tr.r + 4, land("a"));
    // The crown leans a pixel with the wind; its top a little more.
    const s1 = sway(this.time, x, 1);
    const s2 = sway(this.time - 0.15, x, 2);
    g.ellipse(x + s1, y, tr.r + 1, tr.r + 1, land("n"));
    g.ellipse(x + s1, y, tr.r, tr.r, land("o"));
    g.ellipse(x + s2 - 1, y - Math.ceil(tr.r / 3), Math.ceil(tr.r / 2) + 1, Math.ceil(tr.r / 2), land("p"));
    if (stage >= 2 && tr.r >= 5) {
      g.pixel(x + s1 - 2, y + 1, "k");
      g.pixel(x + s1 + 2, y - 2, "6");
    }
  }

  /** Smoke, leaves, the lighthouse beam: drawn over the buildings. */
  drawFront(g: Gfx, restored: (id: string) => boolean): void {
    const lh = PLACEMENTS.find((p) => p.id === "lighthouse");
    if (lh && restored("lighthouse")) {
      // A soft beam sweeping across the bay.
      const lx = lh.x + lh.art.w / 2;
      const ly = lh.y + this.oy + 9;
      const reach = Math.cos(this.time * 0.9) * 90;
      const dir = Math.sign(reach);
      for (let i = 4; i < Math.abs(reach); i++) {
        const half = 1 + Math.floor(i / 14);
        g.rectA(lx + dir * i, ly - half, 1, half * 2, "f", 0.22 * (1 - i / 95));
      }
      if (Math.abs(reach) > 80) g.ellipse(lx, ly, 6, 6, "f", 0.35);
    }
    this.fx.draw(g);
  }
}

/** Colour mapping for the stage-dependent tints. */
export function tint(on: boolean): Tint {
  return (k) => (on ? k : DERELICT[k]);
}
