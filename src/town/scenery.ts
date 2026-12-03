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
 * Once the wool croft is restored, its sheep graze nearby (flock.ts).
 */
import { CalmClock, Particles, chance, pickOne, rand, sway, wind } from "../engine/fx";
import type { Gfx } from "../engine/gfx";
import { Layer } from "../engine/layer";
import type { PaletteKey } from "../engine/palette";
import { hash2 as hash } from "../engine/rng";
import { defineSprite, getSprite } from "../engine/sprites";
import type { Daylight } from "./daylight";
import { Flock } from "./flock";
import { PLACEMENTS, TownFrame } from "./layout";

/** Sky tones per time of day: overhead, body, horizon band, sun halo. */
const SKY_TONES: Record<Daylight["sky"], [PaletteKey, PaletteKey, PaletteKey, PaletteKey]> = {
  day: ["3", "4", "5", "5"],
  dawn: ["3", "k", "e", "f"],
  dusk: ["2", "l", "k", "h"],
  night: ["2", "3", "4", "4"],
};
/** Bright stars, in map coordinates above the sky offset: high enough to clear the hills and the windmill. */
const STARS = Array.from({ length: 14 }, (_, n) => {
  const h = hash(n, 4242);
  return { x: -40 + (h % 260), y: 3 + ((h >>> 9) % 18), speed: 0.6 + ((h >>> 17) % 10) / 10 };
}).filter((s) => Math.hypot(s.x - 28, s.y - 22) > 9);
/** Where the moon hangs (map coordinates, before the sky offset): where the sun stands by day. */
const MOON = { x: 28, y: 22 };

/** Base map frame (180x320); TownFrame fits it to the screen. */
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

/**
 * Open grass the scenery may use, as [x0, y0, x1, y1] in the base frame.
 * The ones left of x = 0 only show on screens wider than the design.
 */
const FIELDS: [number, number, number, number][] = [
  [2, 172, 80, 176],
  [92, 172, 138, 176],
  [50, 106, 58, 160],
  [112, 106, 124, 120],
  [2, 107, 46, 128],
  [144, 104, 176, 118],
  [-28, 60, -4, 160],
  [-28, 172, -4, 176],
];
/** Fixed spots for shade trees, chosen to frame the buildings. */
export const TREES: Tree[] = [];
const CHIMNEYS: Record<string, number> = { bakery: 34, workshop: 34, tavern: 28, croft: 30, smithy: 3 };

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
// The town's own boats, kept apart from the workshop's items so redrawing
// those never changes the harbour.
defineSprite("town_sailboat", [
  "......00........",
  "......0d0.......",
  "......0d60......",
  "......0d660.....",
  "......0d6s60....",
  "......0d66s60...",
  "......0d6s6660..",
  "......0d666s660.",
  "......0d6s66ss60",
  "......0drrrrrrr0",
  "......0d0000000.",
  "..000000000000..",
  ".0eiiiiiiiiiie0.",
  "..0dddddddddd0..",
  "...0000000000...",
  "................",
]);
defineSprite("town_dinghy", [
  "................",
  "................",
  "................",
  "................",
  "..00........00..",
  "..0d0......0d0..",
  "...0c0....0c0...",
  "....0c0..0c0....",
  "0000000cc0000000",
  "0eeeeeeeeeeeeee0",
  "0ddddbddddbdddd0",
  ".0iiiiiiiiiiii0.",
  ".0ccccbccccbcc0.",
  "..0bbbbbbbbbb0..",
  "...0000000000...",
  "................",
]);

/** The water colour at row y: shallows above the deep line. */
function y_k(y: number, deep: number): PaletteKey {
  return y < deep ? "3" : "2";
}

export class Scenery {
  time = 0;
  /** Steady, like the calm clock below: the motion setting is for the trades, not the town. */
  fx = new Particles(true);
  readonly flock = new Flock();
  private clouds: Cloud[] = [];
  private gulls: Gull[] = [];
  private tufts: Bit[] = [];
  private flowers: Bit[] = [];
  private pebbles: Bit[] = [];
  private glints: { x: number; y: number; t: number }[] = [];
  private sailX = rand(-30, 180);
  /** Screen edges in the design area's coordinates. */
  private left: number;
  private right: number;
  private smokeT = 0;
  private calm = new CalmClock(true);
  private leafT = 0;
  /** Static parts, painted once (see engine/layer.ts). */
  private skyLayer = new Layer();
  private landLayer = new Layer();

  constructor(private f: TownFrame) {
    this.left = -f.ox;
    this.right = f.w - f.ox;
    const clouds = ["cloud_1", "cloud_2", "cloud_3"];
    for (let n = 0; n < 4; n++) this.clouds.push({ x: rand(this.left - 20, this.right), y: rand(18, 44), sprite: pickOne(clouds), speed: rand(1.5, 3.5) });
    const inField = (): [number, number] => {
      const f = pickOne(FIELDS);
      return [Math.round(rand(f[0], f[2])), Math.round(rand(f[1], f[3]))];
    };
    for (let n = 0; n < 70; n++) {
      const [x, y] = inField();
      this.tufts.push({ x, y, k: chance(0.3) ? "p" : "n" });
    }
    for (let n = 0; n < 34; n++) {
      const [x, y] = inField();
      this.flowers.push({ x, y, k: pickOne<PaletteKey>(["k", "g", "6", "l", "f"]) });
    }
    for (let n = 0; n < 22; n++) {
      // Screen x, so they cover any width.
      this.pebbles.push({ x: Math.round(rand(2, f.w - 2)), y: Math.round(rand(SHORE_Y - 9, SHORE_Y - 2)), k: pickOne<PaletteKey>(["d", "f", "8", "k"]) });
    }
  }

  resize(f: TownFrame): void {
    this.f = f;
    this.left = -f.ox;
    this.right = f.w - f.ox;
  }

  // ---- update ----

  update(dt: number, stage: number, restored: (id: string) => boolean): void {
    // All of the scenery moves on the calm clock (see engine/fx.ts); only celebration bursts use every frame.
    const step = this.calm.tick(dt);
    this.time = this.calm.t;
    if (step > 0) this.drift(step, stage, restored);
    this.fx.update(dt, this.time);
    this.flock.update(dt);
  }

  /** Clouds, gulls, glints, the sailboat, smoke and leaves, advanced by one calm step `dt`. */
  private drift(dt: number, stage: number, restored: (id: string) => boolean): void {
    const w = wind(this.time);
    for (const c of this.clouds) {
      c.x += c.speed * (0.4 + w) * dt;
      if (c.x > this.right + 4) {
        c.x = this.left - 30;
        c.y = rand(18, 44);
        c.speed = rand(2, 5);
      }
    }
    // Gulls come and go.
    if (this.gulls.length < 3 && chance(dt * (stage >= 1 ? 0.12 : 0.04))) {
      const left = chance(0.5);
      this.gulls.push({ x: left ? this.left - 8 : this.right + 8, y: rand(20, 60), vx: (left ? 1 : -1) * rand(12, 20), t: rand(0, 1) });
    }
    for (const g of this.gulls) {
      g.t += dt;
      g.x += g.vx * dt;
      g.y += Math.sin(g.t * 1.2) * 2 * dt;
    }
    this.gulls = this.gulls.filter((g) => g.x > this.left - 12 && g.x < this.right + 12);
    // Sea glints twinkle in and out.
    if (chance(dt * 2.5)) this.glints.push({ x: rand(this.left, this.right), y: rand(this.f.y(SHORE_Y) + 6, this.f.h - 4), t: 0 });
    for (const gl of this.glints) gl.t += dt;
    this.glints = this.glints.filter((gl) => gl.t < 1.2);
    this.flock.step(dt);
    if (stage >= 1) this.sailX += dt * 2;
    if (this.sailX > this.right + 30) this.sailX = this.left - 30;

    // Chimney smoke from restored houses.
    this.smokeT -= dt;
    if (this.smokeT <= 0) {
      this.smokeT = 0.4;
      for (const p of PLACEMENTS) {
        const cx = CHIMNEYS[p.id];
        if (cx === undefined || !restored(p.id)) continue;
        this.fx.add({ x: p.x + cx + rand(-1, 1), y: this.f.y(p.y) - 1, vy: rand(-9, -6), vx: rand(-1, 1), windy: 14, life: rand(1.6, 2.4), color: "6", fade: "7", size: 2, calm: true });
      }
    }
    // Leaves in the derelict town, butterflies in the lively one.
    this.leafT -= dt;
    if (this.leafT <= 0) {
      this.leafT = stage >= 2 ? rand(1.6, 3.2) : rand(0.9, 1.8);
      if (stage < 2) {
        this.fx.add({ x: this.left - 3, y: this.f.y(rand(60, SHORE_Y)), vx: rand(10, 20), vy: rand(-3, 3), g: 4, windy: 30, life: 12, color: pickOne<PaletteKey>(["h", "c", "d"]), calm: true });
      } else {
        const f = pickOne(this.flowers);
        this.fx.add({ x: f.x, y: this.f.y(f.y) - 2, vx: rand(-6, 6), vy: rand(-8, -3), windy: 4, life: rand(3, 5), sprite: undefined, color: pickOne<PaletteKey>(["6", "k", "q"]), twinkle: true, calm: true });
      }
    }
  }

  // ---- drawing ----

  /** Everything behind the buildings. */
  drawBack(g: Gfx, stage: number, restored: (id: string) => boolean, sky: Daylight["sky"] = "day"): void {
    const ty = (y: number) => this.f.y(y);
    const t = this.time;
    const shore = ty(SHORE_Y);
    this.skyLayer.draw(g, `${this.f.key}:${sky}`, (lg) => this.paintSky(lg, sky));
    for (const c of this.clouds) g.sprite(c.sprite, c.x, ty(c.y));
    for (const gl of this.gulls) g.sprite(Math.floor(gl.t * 2.5) % 2 ? "gull_1" : "gull_2", gl.x, ty(gl.y), { flipX: gl.vx < 0 });
    this.landLayer.draw(g, this.f.key, (lg) => this.paintLand(lg, shore));
    // Grass tufts and flowers, swaying with the wind.
    // Before anything is mended, the tufts are tall dry weeds instead.
    const dry = stage === 0;
    for (const b of this.tufts) {
      const s = sway(t, b.x, 1);
      const y = ty(b.y);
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
        const y = ty(f.y);
        g.pixel(f.x, y, "n");
        g.pixel(f.x + s, y - 1, "n");
        g.pixel(f.x + s, y - 2, f.k);
      }
    }
    if (restored("croft")) this.flock.draw(g, this.f);
    this.drawSea(g, shore, stage);
    for (const tr of TREES) this.drawTree(g, tr, stage);
  }

  /** The land and the still parts of the sea: hills, grass, cliff, paths, beach. Transparent above the hills. */
  private paintLand(g: Gfx, shore: number): void {
    const ty = (y: number) => this.f.y(y);
    const oy = this.f.sky;
    const { left, right } = g;
    const span = right - left;
    // Three ridges, paler with distance: a blue far ridge, a dark tree line and the near hill.
    for (let x = left; x < right; x++) {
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
    for (let x = left + 2; x < right; x += 5 + (((x % 3) + 3) % 3)) {
      const far = Math.round(44 + oy + Math.sin(x / 31 + 1) * 5 + Math.sin(x / 13) * 2);
      g.rect(x - 1, far - 2, 4, 2, "n");
      g.rect(x, far - 3, 2, 1, "n");
      g.pixel(x - 1, far - 2, "o");
      g.pixel(x, far - 3, "o");
    }
    // Grass texture: lit blades with a darker root, scattered by a hash so it never changes.
    // As dense on any screen as on the 180x320 design.
    const top = ty(58);
    const deep = ty(SHORE_Y - 12) - top;
    const blades = Math.round((220 * span * deep) / (180 * (SHORE_Y - 70)));
    for (let n = 0; n < blades; n++) {
      const x = left + (hash(n, 1) % span);
      const y = top + (hash(n, 2) % deep);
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
    for (let n = 0; n < 9 + Math.round((span - 180) / 20); n++) {
      const x = left + 8 + (hash(n, 4) % (span - 20));
      const y = ty(70 + (hash(n, 5) % 140));
      for (let j = 0; j < 3; j++) for (let i = 0; i < 9 - j * 3; i++) if ((i + j) % 2 === 0) g.pixel(x + i + j * 2, y + j, "p");
    }
    // Sandy lanes that wander: a broad bend, a small wobble and a width that
    // comes and goes. Shaded by the grass bank on top, ragged edges, a few pebbles.
    const wander = (v: number, seed: number) => Math.round(Math.sin(v / 13 + seed) * 2 + Math.sin(v / 5.7 + seed * 2) * 0.7);
    const laneTop = (base: number, seed: number, x: number) => base + wander(x, seed);
    const laneH = (seed: number, x: number) => 5 + (Math.sin(x / 9 + seed * 3) > 0.55 ? 1 : 0);
    const sand = (x: number, y: number, h: number, r: number) => {
      if (r % 11 === 0) g.pixel(x, y + 1 + (r % (h - 2)), "f");
      if (r % 13 === 0) g.pixel(x, y + 1 + (r % (h - 2)), "d");
    };
    const lanes = [{ base: ty(100), seed: 1.3 }, { base: ty(165), seed: 4.1 }];
    // The path down to the beach, drawn first so the lanes run over it. It
    // starts inside the upper lane and drifts from side to side.
    const pathX = (y: number) => 86 + Math.round(Math.sin(y / 11 + 2) * 1.5 + Math.sin(y / 4.3) * 0.5);
    for (let y = ty(102); y < shore - 9; y++) {
      const x = pathX(y);
      g.rect(x, y, 6, 1, "e");
      g.pixel(x, y, "d");
      const r = hash(y, 84);
      if (r % 6 === 0) g.pixel(x + 5, y, "o");
      if (r % 9 === 0) g.pixel(x + 2 + (r % 3), y, "f");
    }
    for (const { base, seed } of lanes) {
      for (let x = left; x < right; x++) {
        const y = laneTop(base, seed, x);
        const h = laneH(seed, x);
        g.rect(x, y, 1, h, "e");
        g.pixel(x, y, "d");
        const r = hash(x, base);
        if (r % 5 === 0) g.pixel(x, y, "o");
        if (r % 7 === 0) g.pixel(x, y + h - 1, "o");
        sand(x, y, h, r);
      }
    }
    // Worn corners where the path leaves a lane and where it joins the next.
    for (const [i, { base, seed }] of lanes.entries()) {
      const below = laneTop(base, seed, 89) + laneH(seed, 89);
      for (let j = 0; j < 2; j++) g.rect(pathX(below + j) - 2 + j, below + j, 10 - j * 2, 1, "e");
      if (i === 0) continue;
      const above = laneTop(base, seed, 89);
      g.rect(pathX(above - 1) - 1, above - 1, 8, 1, "e");
      g.pixel(pathX(above - 1) - 1, above - 1, "d");
    }
    // Beach: dry sand catching the sun, a shaded strip under the grass, wet sand at the water.
    g.rect(left, shore - 10, span, 10, "e");
    g.rect(left, shore - 10, span, 1, "c");
    g.rect(left, shore - 9, span, 1, "d");
    for (let x = left; x < right; x++) {
      const r = hash(x, 7);
      if (r % 4 === 0) g.pixel(x, shore - 7 + (r % 3), "f");
      if (r % 9 === 0) g.rect(x, shore - 5, 3, 1, "d");
    }
    g.rect(left, shore - 2, span, 2, "d");
    for (let x = left & ~1; x < right; x += 2) g.pixel(x + ((x & 3) === 0 ? 1 : 0), shore - 3, "d");
    for (const p of this.pebbles) g.pixel(left + p.x, ty(p.y), p.k);
    // The water: clean bands from the shallows to the deep, broken into dashes where they meet.
    const deepY = shore + 70;
    const mid = shore + 14;
    g.rect(left, shore, span, g.h - shore, "3");
    g.rect(left, shore, span, mid - shore, "4");
    const dashes = (y: number, k: "3" | "2", gap: number, len: number) => {
      for (let x = left - (hash(y, 9) % gap); x < right; x += gap) g.rect(x, y, len, 1, k);
    };
    dashes(mid - 4, "3", 11, 2);
    dashes(mid - 2, "3", 7, 3);
    dashes(mid - 1, "3", 5, 3);
    dashes(deepY - 6, "2", 13, 3);
    dashes(deepY - 3, "2", 9, 4);
    dashes(deepY - 1, "2", 6, 4);
    g.rect(left, deepY, span, g.h - deepY, "2");
    dashes(deepY + 2, "3", 9, 2);
    dashes(deepY + 6, "3", 15, 2);
    // A few rocks out in the bay, with a ring of calm foam.
    for (const [rx, ry, r] of [[158, shore + 44, 3], [16, shore + 100, 4], [126, shore + 150, 2]] as const) {
      if (ry + r >= g.h) continue;
      g.ellipse(rx + 1, ry + 1, r + 3, 2, "5");
      g.ellipse(rx + 1, ry + 1, r + 2, 1, y_k(ry, deepY));
      g.ellipse(rx, ry - 1, r, r - 1, "9");
      g.ellipse(rx - 1, ry - 2, r - 1, r - 2, "8");
      g.pixel(rx - r + 1, ry - r + 1, "7");
    }
  }

  /**
   * Sky with the sun, a low sun at dawn and dusk, or the moon and stars at
   * night, behind the clouds. The night sky is painted a step lighter than it
   * looks: the town's night shade (scene.ts) darkens it with everything else.
   */
  private paintSky(g: Gfx, kind: Daylight["sky"]): void {
    const oy = this.f.sky;
    const { left, right } = g;
    // Pattern start left of the screen edge, in step with the design area's.
    const from = (x0: number, step: number) => x0 - Math.ceil((x0 - left) / step) * step;
    const [top, body, horizon, glow] = SKY_TONES[kind];
    // Deeper overhead, paler towards the horizon, in clean bands joined by dashes.
    g.clear(body);
    g.rect(left, 0, right - left, 10 + oy, top);
    for (let x = from(0, 6); x < right; x += 6) g.rect(x, 10 + oy, 3, 1, top);
    for (let x = from(3, 12); x < right; x += 12) g.rect(x, 12 + oy, 3, 1, top);
    const band = 32 + oy;
    g.rect(left, band + 4, right - left, 30, horizon);
    for (let x = from(0, 8); x < right; x += 8) g.rect(x, band, 2, 1, horizon);
    for (let x = from(2, 5); x < right; x += 5) g.rect(x, band + 2, 3, 1, horizon);
    if (kind === "night") {
      // Stars, the same every night, thinning towards the horizon.
      for (let x = from(0, 3); x < right; x += 3) {
        const h = hash(x, 977) >>> 0;
        if (h % 3) continue;
        const y = 2 + ((h >> 4) % (band + 6));
        const bright = (h >> 12) % 4 === 0;
        g.pixel(x, y, bright ? "6" : y > band ? "5" : "7");
        if (bright && y < band) {
          g.pixel(x - 1, y, "5");
          g.pixel(x + 1, y, "5");
          g.pixel(x, y - 1, "5");
          g.pixel(x, y + 1, "5");
        }
      }
      // A full moon with a soft halo where the sun stands by day.
      g.ellipse(MOON.x, MOON.y + oy, 10, 10, "5", 0.2);
      g.ellipse(MOON.x, MOON.y + oy, 7, 7, "5", 0.3);
      g.ellipse(MOON.x, MOON.y + oy, 5, 5, "7");
      g.ellipse(MOON.x - 1, MOON.y - 1 + oy, 4, 4, "6");
      g.pixel(MOON.x + 1, MOON.y - 2 + oy, "7");
      g.rect(MOON.x - 2, MOON.y + 1 + oy, 2, 1, "7");
      g.pixel(MOON.x + 2, MOON.y + 2 + oy, "8");
      return;
    }
    if (kind === "dusk" || kind === "dawn") {
      // A low, swollen sun on the hills.
      g.ellipse(28, 36 + oy, 15, 11, glow, 0.3);
      g.ellipse(28, 36 + oy, 10, 8, "g", 0.45);
      g.ellipse(28, 36 + oy, 6, 6, "g");
      g.ellipse(27, 35 + oy, 4, 4, "f");
      return;
    }
    // Sun with a soft halo.
    g.ellipse(28, 22 + oy, 13, 13, "5", 0.25);
    g.ellipse(28, 22 + oy, 9, 9, "5", 0.45);
    g.ellipse(28, 22 + oy, 5, 5, "f");
    g.ellipse(27, 21 + oy, 3, 3, "6");
  }

  /**
   * What shines through the dark, drawn over the night shade: the moon,
   * its path on the water and the lighthouse beam. `night` is 0 by day.
   */
  drawLights(g: Gfx, night: number, restored: (id: string) => boolean): void {
    if (night > 0.6) {
      const oy = this.f.sky;
      const a = (night - 0.6) / 0.4;
      g.ellipse(MOON.x - 1, MOON.y - 1 + oy, 4, 4, "6", 0.6 * a);
      // The brightest stars twinkle through the shade, but never through a cloud.
      for (const st of STARS) {
        const y = st.y + oy;
        if (this.clouds.some((c) => {
          const d = getSprite(c.sprite);
          return st.x >= c.x - 1 && st.x <= c.x + d.w && y >= this.f.y(c.y) - 1 && y <= this.f.y(c.y) + d.h;
        })) continue;
        const tw = Math.sin(this.time * st.speed + st.x) > 0.6 ? 0.45 : 0.9;
        g.rectA(st.x, y, 1, 1, "6", tw * a);
      }
      // A broken path of moonlight on the bay, shimmering.
      const shore = this.f.y(SHORE_Y);
      for (let k = 0; k < 7; k++) {
        const y = shore + 6 + k * 5;
        if (y >= g.h) break;
        const w = 3 + k + Math.round(Math.sin(this.time * 1.3 + k * 2) * 1.5);
        const x = MOON.x - Math.floor(w / 2) + Math.round(Math.sin(this.time * 0.9 + k) * 1.5);
        g.rectA(x, y, w, 1, "6", 0.5 * a);
      }
    }
    const lh = PLACEMENTS.find((p) => p.id === "lighthouse");
    if (lh && restored("lighthouse")) {
      // A soft beam sweeping across the bay, stronger in the dark.
      const lx = lh.x + lh.art.w / 2;
      const ly = this.f.y(lh.y) + 9;
      const reach = Math.cos(this.time * 0.6) * (90 + night * 40);
      const dir = Math.sign(reach);
      const strength = 0.22 + night * 0.18;
      const far = 95 + night * 40;
      for (let i = 4; i < Math.abs(reach); i++) {
        const half = 1 + Math.floor(i / 14);
        g.rectA(lx + dir * i, ly - half, 1, half * 2, "f", strength * (1 - i / far));
      }
      if (Math.abs(reach) > 80) g.ellipse(lx, ly, 6, 6, "f", 0.35 + night * 0.2);
    }
  }

  private drawSea(g: Gfx, shore: number, stage: number): void {
    const t = this.time;
    // (The still water is part of the land layer.)
    const deep = shore + 70;
    const { left, right } = g;
    // Foam that washes in and out.
    const wash = Math.round(Math.sin(t * 0.8) * 1.5);
    for (let x = left; x < right; x++) {
      const y = shore + wash + Math.round(Math.sin(x / 7 + t) * 0.8);
      g.pixel(x, y, "6");
      if ((x + Math.floor(t * 2)) % 5 === 0) g.pixel(x, y + 1, "5");
    }
    // Wave crests drifting with the wind.
    for (let n = 0; n < 28 + Math.round((right - left - 180) / 7); n++) {
      const y = shore + 7 + ((n * 23) % Math.max(10, g.h - shore - 10));
      const x = left + ((n * 41 + t * (2 + (n % 3)) * (0.4 + wind(t))) % (right - left + 10)) - 5;
      g.rect(x, y, 3 + (n % 3), 1, y > deep ? "3" : "4");
    }
    for (const gl of this.glints) if (Math.floor(gl.t * 4) % 3 !== 2) g.pixel(gl.x, gl.y, "6");
    // A little sailboat far out once the town wakes.
    if (stage >= 1) {
      const by = shore + 30 + Math.round(Math.sin(t * 0.8));
      g.sprite("town_sailboat", this.sailX, by);
    }
  }

  private drawTree(g: Gfx, tr: Tree, stage: number): void {
    const x = tr.x;
    const y = this.f.y(tr.y);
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

  /** Smoke, leaves and fireworks: drawn over the buildings. (The lighthouse beam is in drawLights.) */
  drawFront(g: Gfx): void {
    this.fx.draw(g);
  }

  /** A soft vignette in stepped bands, drawing the eye to the town in the middle. Screen coordinates. */
  drawVignette(g: Gfx): void {
    const steps = [0.07, 0.05, 0.03];
    steps.forEach((a, i) => {
      g.rectA(i * 2, 0, 2, g.h, "1", a);
      g.rectA(g.w - 2 - i * 2, 0, 2, g.h, "1", a);
    });
    const sea = this.f.y(SHORE_Y) + 40;
    const band = Math.max(8, Math.floor((g.h - sea) / 4));
    for (let i = 1; i <= 4; i++) g.rectA(0, sea + i * band - band, g.w, band, "1", 0.04 * i);
  }
}

