// SPDX-FileCopyrightText: 2026 Tim Teichmann
// SPDX-License-Identifier: AGPL-3.0-only
/**
 * The living backdrop of the town: sky, clouds, gulls, hills, swaying grass,
 * trees and flowers, the sea with glints and boats, chimney smoke and the
 * lighthouse beam. Everything moves with one shared wind (engine/fx.ts).
 *
 * The town wakes up as it is restored: derelict, it is overgrown with dry weeds
 * and dead leaves blowing about; restored, it has flowers, butterflies and boats.
 * Placement of decoration is random per visit, from fixed candidate areas.
 */
import { CalmClock, Particles, chance, pickOne, rand, sway, wind } from "../engine/fx";
import type { Gfx } from "../engine/gfx";
import { Layer } from "../engine/layer";
import type { PaletteKey } from "../engine/palette";
import { defineSprite } from "../engine/sprites";
import { PLACEMENTS } from "./layout";

/** Base map frame (180x320); `oy` shifts it down on tall screens. */
export const SHORE_Y = 226;
/** Where the headland's rocky face starts, below the orchard. */
const CLIFF_TOP = 172;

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
  [2, 172, 80, 176],
  [92, 172, 138, 176],
  [50, 106, 58, 160],
  [112, 106, 124, 120],
  [2, 107, 46, 128],
  [144, 104, 176, 118],
];
/** Fixed spots for shade trees, chosen to frame the buildings. */
const TREES: Tree[] = [
  { x: 54, y: 72, r: 4 },
  { x: 118, y: 74, r: 5 },
];
const CHIMNEYS: Record<string, number> = { bakery: 34, workshop: 38, tavern: 28 };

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

/** The water colour at row y: shallows above the deep line. */
function y_k(y: number, deep: number): PaletteKey {
  return y < deep ? "3" : "2";
}

/** A fixed pseudo-random number for a pair of integers, so painted texture never changes. */
function hash(a: number, b: number): number {
  let h = Math.imul(a | 0, 374761393) ^ Math.imul(b | 0, 668265263);
  h = Math.imul(h ^ (h >>> 13), 1274126177);
  return (h ^ (h >>> 16)) >>> 0;
}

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
  private calm = new CalmClock();
  private leafT = 0;
  /** Static parts, painted once (see engine/layer.ts). */
  private skyLayer = new Layer();
  private landLayer = new Layer();

  constructor(
    private w: number,
    private h: number,
    private oy: number,
  ) {
    const clouds = ["cloud_1", "cloud_2", "cloud_3"];
    for (let n = 0; n < 4; n++) this.clouds.push({ x: rand(-20, w), y: rand(18, 44), sprite: pickOne(clouds), speed: rand(1.5, 3.5) });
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
    // All of the scenery moves on the calm clock (see engine/fx.ts); only celebration bursts use every frame.
    const step = this.calm.tick(dt);
    this.time = this.calm.t;
    if (step > 0) this.drift(step, stage, restored);
    this.fx.update(dt, this.time);
  }

  /** Clouds, gulls, glints, the sailboat, smoke and leaves, advanced by one calm step `dt`. */
  private drift(dt: number, stage: number, restored: (id: string) => boolean): void {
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
    if (this.gulls.length < 3 && chance(dt * (stage >= 1 ? 0.12 : 0.04))) {
      const left = chance(0.5);
      this.gulls.push({ x: left ? -8 : this.w + 8, y: rand(20, 60), vx: (left ? 1 : -1) * rand(12, 20), t: rand(0, 1) });
    }
    for (const g of this.gulls) {
      g.t += dt;
      g.x += g.vx * dt;
      g.y += Math.sin(g.t * 1.2) * 2 * dt;
    }
    this.gulls = this.gulls.filter((g) => g.x > -12 && g.x < this.w + 12);
    // Sea glints twinkle in and out.
    if (chance(dt * 2.5)) this.glints.push({ x: rand(0, this.w), y: rand(SHORE_Y + 6, this.h - 4) + this.oy, t: 0 });
    for (const gl of this.glints) gl.t += dt;
    this.glints = this.glints.filter((gl) => gl.t < 1.2);
    if (stage >= 1) this.sailX += dt * 2;
    if (this.sailX > this.w + 30) this.sailX = -30;

    // Chimney smoke from restored houses.
    this.smokeT -= dt;
    if (this.smokeT <= 0) {
      this.smokeT = 0.4;
      for (const p of PLACEMENTS) {
        const cx = CHIMNEYS[p.id];
        if (cx === undefined || !restored(p.id)) continue;
        this.fx.add({ x: p.x + cx + rand(-1, 1), y: p.y + this.oy - 1, vy: rand(-9, -6), vx: rand(-1, 1), windy: 14, life: rand(1.6, 2.4), color: "6", fade: "7", size: 2, calm: true });
      }
    }
    // Leaves in the derelict town, butterflies in the lively one.
    this.leafT -= dt;
    if (this.leafT <= 0) {
      this.leafT = stage >= 2 ? rand(1.6, 3.2) : rand(0.9, 1.8);
      if (stage < 2) {
        this.fx.add({ x: -3, y: rand(60, SHORE_Y) + this.oy, vx: rand(10, 20), vy: rand(-3, 3), g: 4, windy: 30, life: 12, color: pickOne<PaletteKey>(["h", "c", "d"]), calm: true });
      } else {
        const f = pickOne(this.flowers);
        this.fx.add({ x: f.x, y: f.y + this.oy - 2, vx: rand(-6, 6), vy: rand(-8, -3), windy: 4, life: rand(3, 5), sprite: undefined, color: pickOne<PaletteKey>(["6", "k", "q"]), twinkle: true, calm: true });
      }
    }
  }

  // ---- drawing ----

  /** Everything behind the buildings. */
  drawBack(g: Gfx, stage: number): void {
    const oy = this.oy;
    const t = this.time;
    const shore = SHORE_Y + oy;
    this.skyLayer.draw(g, `${oy}`, (lg) => this.paintSky(lg));
    for (const c of this.clouds) g.sprite(c.sprite, c.x, c.y + oy);
    for (const gl of this.gulls) g.sprite(Math.floor(gl.t * 2.5) % 2 ? "gull_1" : "gull_2", gl.x, gl.y + oy, { flipX: gl.vx < 0 });
    this.landLayer.draw(g, `${oy}`, (lg) => this.paintLand(lg, shore));
    // Grass tufts and flowers, swaying with the wind.
    // Before anything is mended, the tufts are tall dry weeds instead.
    const dry = stage === 0;
    for (const b of this.tufts) {
      const s = sway(t, b.x, 1);
      const y = b.y + oy;
      const k: PaletteKey = dry ? (b.x % 3 ? "d" : "c") : b.k;
      g.pixel(b.x, y, k);
      g.pixel(b.x + s, y - 1, k);
      g.pixel(b.x + 2, y, k);
      g.pixel(b.x + 2 + s, y - 1, k);
      if (dry) g.pixel(b.x + 1 + s, y - 2, k);
    }
    if (stage >= 1) {
      const shown = stage >= 2 ? this.flowers.length : Math.floor(this.flowers.length / 3);
      for (const f of this.flowers.slice(0, shown)) {
        const s = sway(t, f.x + 3, 1);
        const y = f.y + oy;
        g.pixel(f.x, y, "n");
        g.pixel(f.x + s, y - 1, "n");
        g.pixel(f.x + s, y - 2, f.k);
      }
    }
    this.drawSea(g, shore, stage);
    for (const tr of TREES) this.drawTree(g, tr, stage);
  }

  /** The land and the still parts of the sea: hills, grass, cliff, paths, beach. Transparent above the hills. */
  private paintLand(g: Gfx, shore: number): void {
    const oy = this.oy;
    // Three ridges, paler with distance: a blue far ridge, a dark tree line and the near hill.
    for (let x = 0; x < g.w; x++) {
      const ridge = Math.round(38 + oy + Math.sin(x / 41 + 2) * 4 + Math.sin(x / 17) * 1.5);
      g.rect(x, ridge, 1, 12, "3");
      if (Math.sin(x / 41 + 2) > 0.3) g.pixel(x, ridge, "4");
      const far = Math.round(44 + oy + Math.sin(x / 31 + 1) * 5 + Math.sin(x / 13) * 2);
      g.rect(x, far, 1, 20, "n");
      const top = Math.round(50 + oy + Math.sin(x / 23) * 5 + Math.sin(x / 9) * 2);
      g.rect(x, top, 1, shore - top, "o");
      g.rect(x, top, 1, 1, "p");
      // The near hill's crest shades the grass just behind it.
      g.pixel(x, top - 1, "1");
    }
    // Rounded tree tops along the far line, lit on the left.
    for (let x = 2; x < g.w; x += 5 + (x % 3)) {
      const far = Math.round(44 + oy + Math.sin(x / 31 + 1) * 5 + Math.sin(x / 13) * 2);
      g.rect(x - 1, far - 2, 4, 2, "n");
      g.rect(x, far - 3, 2, 1, "n");
      g.pixel(x - 1, far - 2, "o");
      g.pixel(x, far - 3, "o");
    }
    // Grass texture: lit blades with a darker root, scattered by a hash so it never changes.
    for (let n = 0; n < 220; n++) {
      const x = hash(n, 1) % g.w;
      const y = 58 + (hash(n, 2) % (SHORE_Y - 70)) + oy;
      if (x >= 139 && y >= CLIFF_TOP + oy - 2) continue;
      if (hash(n, 3) % 3 === 0) {
        g.pixel(x, y, "p");
        g.pixel(x + 1, y + 1, "n");
      } else {
        g.pixel(x, y, "n");
        g.pixel(x + 2, y, "n");
        g.pixel(x + 1, y - 1, "n");
      }
    }
    // Big soft patches of sunlight.
    for (let n = 0; n < 9; n++) {
      const x = 8 + (hash(n, 4) % 160);
      const y = 70 + (hash(n, 5) % 140) + oy;
      if (x >= 130 && y >= CLIFF_TOP + oy - 8) continue;
      for (let j = 0; j < 3; j++) for (let i = 0; i < 9 - j * 3; i++) if ((i + j) % 2 === 0) g.pixel(x + i + j * 2, y + j, "p");
    }
    this.drawCliff(g, shore);
    // Sandy paths: shaded by the grass bank on top, ragged edges, a few pebbles.
    const path = (x: number, y: number, w: number, h: number) => {
      g.rect(x, y, w, h, "e");
      g.rect(x, y, w, 1, "d");
      for (let i = x; i < x + w; i++) {
        const r = hash(i, y);
        if (r % 5 === 0) g.pixel(i, y, "o");
        if (r % 7 === 0) g.pixel(i, y + h - 1, "o");
        if (r % 11 === 0) g.pixel(i, y + 1 + (r % (h - 2)), "f");
        if (r % 13 === 0) g.pixel(i, y + 1 + (r % (h - 2)), "d");
      }
    };
    path(0, 100 + oy, g.w, 5);
    path(0, 165 + oy, 140, 5);
    g.rect(84, 100 + oy, 6, shore - 100 - oy, "e");
    g.rect(84, 101 + oy, 1, shore - 101 - oy, "d");
    for (let y = 105 + oy; y < shore - 10; y++) {
      const r = hash(y, 84);
      if (r % 6 === 0) g.pixel(89, y, "o");
      if (r % 9 === 0) g.pixel(86 + (r % 3), y, "f");
    }
    // Beach: dry sand catching the sun, a shaded strip under the grass, wet sand at the water.
    g.rect(0, shore - 10, g.w, 10, "e");
    g.rect(0, shore - 10, g.w, 1, "c");
    g.rect(0, shore - 9, g.w, 1, "d");
    for (let x = 0; x < g.w; x++) {
      const r = hash(x, 7);
      if (r % 4 === 0) g.pixel(x, shore - 7 + (r % 3), "f");
      if (r % 9 === 0) g.rect(x, shore - 5, 3, 1, "d");
    }
    g.rect(0, shore - 2, g.w, 2, "d");
    for (let x = 0; x < g.w; x += 2) g.pixel(x + (x % 4 === 0 ? 1 : 0), shore - 3, "d");
    for (const p of this.pebbles) g.pixel(p.x, p.y + oy, p.k);
    // The water: clean bands from the shallows to the deep, broken into dashes where they meet.
    const deep = shore + 70;
    const mid = shore + 14;
    g.rect(0, shore, g.w, g.h - shore, "3");
    g.rect(0, shore, g.w, mid - shore, "4");
    const dashes = (y: number, k: "3" | "2", gap: number, len: number) => {
      for (let x = -(hash(y, 9) % gap); x < g.w; x += gap) g.rect(x, y, len, 1, k);
    };
    dashes(mid - 4, "3", 11, 2);
    dashes(mid - 2, "3", 7, 3);
    dashes(mid - 1, "3", 5, 3);
    dashes(deep - 6, "2", 13, 3);
    dashes(deep - 3, "2", 9, 4);
    dashes(deep - 1, "2", 6, 4);
    g.rect(0, deep, g.w, g.h - deep, "2");
    dashes(deep + 2, "3", 9, 2);
    dashes(deep + 6, "3", 15, 2);
    // A few rocks out in the bay, with a ring of calm foam.
    for (const [rx, ry, r] of [[158, shore + 44, 3], [16, shore + 100, 4], [126, shore + 150, 2]] as const) {
      if (ry + r >= g.h) continue;
      g.ellipse(rx + 1, ry + 1, r + 3, 2, "5");
      g.ellipse(rx + 1, ry + 1, r + 2, 1, y_k(ry, deep));
      g.ellipse(rx, ry - 1, r, r - 1, "9");
      g.ellipse(rx - 1, ry - 2, r - 1, r - 2, "8");
      g.pixel(rx - r + 1, ry - r + 1, "7");
    }
  }

  /** Sky and sun, behind the clouds. */
  private paintSky(g: Gfx): void {
    const oy = this.oy;
    // Deeper overhead, paler towards the horizon, in clean bands joined by dashes.
    g.clear("4");
    g.rect(0, 0, g.w, 10 + oy, "3");
    for (let x = 0; x < g.w; x += 6) g.rect(x, 10 + oy, 3, 1, "3");
    for (let x = 3; x < g.w; x += 12) g.rect(x, 12 + oy, 3, 1, "3");
    const band = 32 + oy;
    g.rect(0, band + 4, g.w, 30, "5");
    for (let x = 0; x < g.w; x += 8) g.rect(x, band, 2, 1, "5");
    for (let x = 2; x < g.w; x += 5) g.rect(x, band + 2, 3, 1, "5");
    // Sun with a soft halo.
    g.ellipse(28, 22 + oy, 13, 13, "5", 0.25);
    g.ellipse(28, 22 + oy, 9, 9, "5", 0.45);
    g.ellipse(28, 22 + oy, 5, 5, "f");
    g.ellipse(27, 21 + oy, 3, 3, "6");
  }

  /**
   * The headland on the right: grass on top (the lighthouse and the orchard
   * stand on it), with a short rocky face dropping to the beach below the
   * lower path. The face is built of blocks lit on their top-left edges.
   */
  private drawCliff(g: Gfx, shore: number): void {
    const oy = this.oy;
    const top = CLIFF_TOP + oy;
    g.rect(140, top, g.w - 140, shore - top, "9");
    // Rough boulders of varied size with rounded corners, lit on top, dark in the cracks.
    for (let y = top + 2; y < shore - 4; ) {
      const rh = 4 + (hash(y, 11) % 4);
      for (let x = 139 - (hash(y, 12) % 6); x < g.w; ) {
        const w = 5 + (hash(x, y) % 8);
        const bx = Math.max(141, x + 1);
        const bw = Math.min(x + w, g.w + 2) - bx;
        const bh = rh - (hash(x, y + 1) % 2);
        if (bw > 2) {
          g.rect(bx + 1, y, bw - 2, bh, "8");
          g.rect(bx, y + 1, bw, bh - 2, "8");
          g.rect(bx + 1, y, bw - 3, 1, "7");
          g.pixel(bx, y + 1, "7");
          g.rect(bx + 1, y + bh - 1, bw - 2, 1, "9");
          g.rect(bx + bw - 1, y + 1, 1, bh - 2, "9");
          // Moss on some of the tops.
          if (hash(bx, y) % 3 === 0) {
            g.rect(bx + 1, y, Math.min(3, bw - 2), 1, "o");
            g.pixel(bx + 1, y, "p");
          }
        }
        x += w + 1;
      }
      y += rh + 1;
    }
    g.rect(140, top, 1, shore - top, "1");
    // Grass lip on top, hanging over the edge in tufts.
    for (let x = 140; x < g.w; x++) {
      g.rect(x, top - 1, 1, 2 + (hash(x, 3) % 3 === 0 ? 1 : 0), "o");
      g.pixel(x, top - 1, "p");
    }
    g.rect(141, top + 2, g.w - 141, 1, "1");
    for (let x = 141; x < g.w; x++) if (hash(x, 3) % 3 === 0) g.pixel(x, top + 3, "1");
  }

  private drawSea(g: Gfx, shore: number, stage: number): void {
    const t = this.time;
    // (The still water is part of the land layer.)
    const deep = shore + 70;
    // Foam that washes in and out.
    const wash = Math.round(Math.sin(t * 0.8) * 1.5);
    for (let x = 0; x < g.w; x++) {
      const y = shore + wash + Math.round(Math.sin(x / 7 + t) * 0.8);
      g.pixel(x, y, "6");
      if ((x + Math.floor(t * 2)) % 5 === 0) g.pixel(x, y + 1, "5");
    }
    // Wave crests drifting with the wind.
    for (let n = 0; n < 28; n++) {
      const y = shore + 7 + ((n * 23) % Math.max(10, g.h - shore - 10));
      const x = ((n * 41 + t * (2 + (n % 3)) * (0.4 + wind(t))) % (g.w + 10)) - 5;
      g.rect(x, y, 3 + (n % 3), 1, y > deep ? "3" : "4");
    }
    for (const gl of this.glints) if (Math.floor(gl.t * 4) % 3 !== 2) g.pixel(gl.x, gl.y, "6");
    // A little sailboat far out once the town wakes.
    if (stage >= 1) {
      const by = shore + 30 + Math.round(Math.sin(t * 0.8));
      g.sprite("ws_cloth_6", this.sailX, by);
    }
  }

  private drawTree(g: Gfx, tr: Tree, stage: number): void {
    const x = tr.x;
    const y = tr.y + this.oy;
    // The shadow falls back to the right, like the buildings'.
    g.ellipse(x + tr.r, y + tr.r + 4, tr.r + 3, 2, "0", 0.24);
    g.rect(x - 1, y + 1, 3, tr.r + 4, "b");
    g.rect(x - 1, y + 1, 1, tr.r + 4, "c");
    g.rect(x + 1, y + 1, 1, tr.r + 4, "a");
    // The crown leans a pixel with the wind; its top a little more.
    const s1 = sway(this.time, x, 1);
    const s2 = sway(this.time - 0.15, x, 2);
    // Dark rim and shade on the lower right, lit body, a bright cap at the top left.
    g.ellipse(x + s1, y, tr.r + 1, tr.r + 1, "0");
    g.ellipse(x + s1, y, tr.r, tr.r, "n");
    g.ellipse(x + s1 - 1, y - 1, tr.r - 1, tr.r - 1, "o");
    g.ellipse(x + s2 - 1, y - Math.ceil(tr.r / 3), Math.ceil(tr.r / 2) + 1, Math.ceil(tr.r / 2), "p");
    g.pixel(x + s2 - 2, y - Math.ceil(tr.r / 3) - 1, "q");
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
      const reach = Math.cos(this.time * 0.6) * 90;
      const dir = Math.sign(reach);
      for (let i = 4; i < Math.abs(reach); i++) {
        const half = 1 + Math.floor(i / 14);
        g.rectA(lx + dir * i, ly - half, 1, half * 2, "f", 0.22 * (1 - i / 95));
      }
      if (Math.abs(reach) > 80) g.ellipse(lx, ly, 6, 6, "f", 0.35);
    }
    this.fx.draw(g);
  }

  /** A soft vignette in stepped bands, drawing the eye to the town in the middle. */
  drawVignette(g: Gfx): void {
    const steps = [0.07, 0.05, 0.03];
    steps.forEach((a, i) => {
      g.rectA(i * 2, 0, 2, g.h, "1", a);
      g.rectA(g.w - 2 - i * 2, 0, 2, g.h, "1", a);
    });
    const sea = SHORE_Y + this.oy + 40;
    const band = Math.max(8, Math.floor((g.h - sea) / 4));
    for (let i = 1; i <= 4; i++) g.rectA(0, sea + i * band - band, g.w, band, "1", 0.04 * i);
  }
}

