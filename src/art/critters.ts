// SPDX-FileCopyrightText: 2026 Tim Teichmann
// SPDX-License-Identifier: AGPL-3.0-only
/**
 * Little animals that answer a tap on the scenery: a dolphin leaps where you
 * tap the sea, a hare bolts out of the grass, a crab pops out of the sand, a
 * mouse scurries across the floor, a spider drops down a wall.
 *
 * Purely visual (Math.random, no game state). A scene keeps one `Critters`,
 * calls `play(kind, x, y)` for a tap that hit nothing else, and updates and
 * draws it with its other effects. They move at the full frame rate, as
 * responses to the player do (see "Motion" in docs/art-style.md).
 */
import { audio, type SfxName } from "../engine/audio";
import { Particles, clamp01, easeInQuad, easeOutQuad, pickOne, rand } from "../engine/fx";
import type { Gfx } from "../engine/gfx";
import type { PaletteKey } from "../engine/palette";
import { defineSprite, defineSpriteFromGrid } from "../engine/sprites";

export type CritterKind =
  | "dolphin" | "fish" | "hare" | "gull" | "crab" | "mouse" | "spider" | "bird" | "butterfly" | "coin";

export interface PlayOpts {
  /** 1 = moves right, -1 = left. Default: towards the side with more room. */
  dir?: 1 | -1;
  /** For the spider: the y its thread hangs from. */
  top?: number;
}

interface Critter {
  kind: CritterKind;
  x: number;
  y: number;
  t: number;
  life: number;
  dir: 1 | -1;
  /** Kind-specific: hop count, thread top, run distance, wing colour… */
  n: number;
  k: PaletteKey;
  /** Last phase a sound or puff was made for, so each happens once. */
  beat: number;
}

/** Whether a press from `a` to `b` stayed put: a tap, not a drag. */
export function isTap(a: { x: number; y: number } | null, b: { x: number; y: number }): boolean {
  return !!a && Math.abs(a.x - b.x) <= 6 && Math.abs(a.y - b.y) <= 6;
}

/** At most this many at once; the oldest makes way. */
const MAX = 6;

// ---- sprites ----

/**
 * A swimmer rasterised along its own axis at `deg` (nose up positive), so a
 * leap can follow its arc at any angle without hand-drawing every tilt.
 * `shape(u, v)` gives the colour at u along the body (nose +) and v across it (back +).
 */
function swimmer(name: string, size: number, deg: number, shape: (u: number, v: number) => PaletteKey | null): void {
  const a = (deg * Math.PI) / 180;
  const cos = Math.cos(a);
  const sin = Math.sin(a);
  const c = (size - 1) / 2;
  const px: (PaletteKey | null)[] = [];
  for (let j = 0; j < size; j++) {
    for (let i = 0; i < size; i++) {
      const dx = i - c;
      const dy = c - j;
      px.push(shape(dx * cos + dy * sin, -dx * sin + dy * cos));
    }
  }
  // Ink outline around the silhouette.
  const out = px.slice();
  for (let j = 0; j < size; j++) {
    for (let i = 0; i < size; i++) {
      if (px[j * size + i]) continue;
      const near = (x: number, y: number) => x >= 0 && y >= 0 && x < size && y < size && !!px[y * size + x];
      if (near(i - 1, j) || near(i + 1, j) || near(i, j - 1) || near(i, j + 1)) out[j * size + i] = "0";
    }
  }
  defineSpriteFromGrid(name, size, size, out);
}

function dolphinShape(u: number, v: number): PaletteKey | null {
  if (u > 9 || u < -9.5) return null;
  // Flukes: a forked tail, spreading out behind the tail stock.
  if (u < -6.5) {
    const s = (-6.5 - u) / 3;
    const av = Math.abs(v);
    if (av <= 0.6 + 2.2 * s && !(u < -8.4 && av < 0.9)) return "9";
    return null;
  }
  let h: number;
  if (u >= 6.2) h = 0.8; // beak
  else {
    const k = (u - 0.6) / 6.6;
    h = 0.55 + 2.25 * Math.sqrt(Math.max(0, 1 - k * k));
  }
  if (Math.abs(v) <= h) {
    if (Math.abs(u - 4.8) < 0.6 && Math.abs(v - 0.5) < 0.6) return "0";
    return v > h * 0.3 ? "9" : v > -h * 0.3 ? "8" : "7";
  }
  // Dorsal fin, swept back.
  if (v > 0 && u < 1.2 && u > -2.6) {
    const fin = u > -1.4 ? (1.2 - u) * 1.1 : (u + 2.6) * 2.4;
    if (v <= h + fin) return "9";
  }
  return null;
}

function fishShape(u: number, v: number): PaletteKey | null {
  if (u > 3.6 || u < -4.6) return null;
  if (u < -2.6) return Math.abs(v) <= 0.3 + (-2.6 - u) * 0.9 ? "t" : null;
  const k = (u - 0.4) / 3.2;
  const h = 0.3 + 1.4 * Math.sqrt(Math.max(0, 1 - k * k));
  if (Math.abs(v) > h) return null;
  if (Math.abs(u - 2) < 0.6 && Math.abs(v - 0.2) < 0.6) return "0";
  return v > h * 0.3 ? "t" : v > -h * 0.3 ? "u" : "v";
}

/** Tilts, nose up positive. */
const DOLPHIN_TILT = [-75, -60, -45, -30, -15, 0, 15, 30, 45, 60, 75];
const FISH_TILT = [-60, -30, 0, 30, 60];
for (const d of DOLPHIN_TILT) swimmer(`cr_dolphin_${d}`, 23, d, dolphinShape);
for (const d of FISH_TILT) swimmer(`cr_fish_${d}`, 11, d, fishShape);

function nearestTilt(tilts: readonly number[], deg: number): number {
  let best = tilts[0]!;
  for (const t of tilts) if (Math.abs(t - deg) < Math.abs(best - deg)) best = t;
  return best;
}

// All facing right; drawn flipped to go left.
defineSprite("cr_hare_sit", [
  "......0.0..",
  ".....0d0d0.",
  ".....0dkd0.",
  ".....0d0d0.",
  "...00dddd0.",
  "..0cddd0dd0",
  ".0cccddddd0",
  "06ccccdd00.",
  "06cbcccc0..",
  ".0bb0bbb0..",
  "..00.000...",
]);
defineSprite("cr_hare_leap", [
  "..........00..",
  ".........0dd0.",
  "..........0dd0",
  "....00000.0dd0",
  "..00ccdddd0dd0",
  ".06cccccdddd0d0",
  "06cccccccdddd00",
  ".0bccccbb0000..",
  "0bb000000bb0...",
  "000......000...",
]);
defineSprite("cr_gull_up", [
  ".0......0....",
  "060....060...",
  "0760..0670...",
  ".07600670.00.",
  "..0766600g0..",
  "...0666666h0.",
  "....077770...",
  "...0000.0....",
]);
defineSprite("cr_gull_down", [
  ".............",
  ".............",
  "..........00.",
  ".....0000.g0.",
  "..00066660h0.",
  ".07766666660.",
  "0770.077770..",
  "000..0000....",
]);
defineSprite("cr_crab_a", [
  ".00.....00.",
  "0ii0...0ii0",
  "0i0.0.0.0i0",
  ".0i00600i0.",
  "..0iiiiii0.",
  ".0iiikkiii0",
  "0jiiiiiiij0",
  ".0j00000j0.",
  "0.0.0.0.0.0",
]);
defineSprite("cr_crab_b", [
  ".00.....00.",
  "0ii0...0ii0",
  "0i0.0.0.0i0",
  ".0i00600i0.",
  "..0iiiiii0.",
  ".0iiikkiii0",
  "0jiiiiiiij0",
  ".0j00000j0.",
  ".0.0.0.0.0.",
]);
defineSprite("cr_mouse_a", [
  "......00...",
  ".....0870..",
  "..0000880..",
  ".0788888060",
  "08888888880",
  "09888888k0.",
  ".00900090..",
  "0..0...0...",
]);
defineSprite("cr_mouse_b", [
  "......00...",
  ".....0870..",
  "..0000880..",
  ".0788888060",
  "08888888880",
  "09888888k0.",
  ".0900900...",
  "0000...00..",
]);
defineSprite("cr_spider_a", [
  ".0.....0.",
  "0.0.0.0.0",
  "...000...",
  "00.090.00",
  "..01910..",
  "00.010.00",
  "...0.0...",
  "..0...0..",
]);
defineSprite("cr_spider_b", [
  "0.......0",
  ".0..0..0.",
  "0..000..0",
  ".0.090.0.",
  "..01910..",
  ".0.010.0.",
  "0..0.0..0",
  ".........",
]);
defineSprite("cr_bird_up", [
  "0...0....",
  "c0.0c....",
  "dc0cb.00.",
  ".0ccb0d0g",
  "..0cccc00",
  "..0fff0..",
  "...000...",
]);
defineSprite("cr_bird_down", [
  ".........",
  ".........",
  "......00.",
  "..000.d0g",
  ".0ccccc00",
  "0cb0fff0.",
  "000.000..",
]);
defineSprite("cr_coin", [
  ".000.",
  "0ggf0",
  "0gfh0",
  "0ghh0",
  ".000.",
]);

// ---- the critters ----

const SOUND: Record<CritterKind, SfxName> = {
  dolphin: "splash", fish: "splash", hare: "hop", gull: "flutter", crab: "scuttle",
  mouse: "squeak", spider: "tick", bird: "flutter", butterfly: "flutter", coin: "ping",
};

export class Critters {
  list: Critter[] = [];
  /** Splashes, sand, leaves and sparkles thrown up by the critters. */
  fx = new Particles();

  /** Screen edges, for picking which way to run. */
  constructor(private bounds: () => { left: number; right: number } = () => ({ left: 0, right: 180 })) {}

  play(kind: CritterKind, x: number, y: number, o: PlayOpts = {}): void {
    const { left, right } = this.bounds();
    const dir = o.dir ?? (x - left < right - x ? 1 : x - left > right - x ? -1 : pickOne([1, -1] as const));
    const c: Critter = { kind, x: Math.round(x), y: Math.round(y), t: 0, life: 1, dir, n: 0, k: "6", beat: -1 };
    switch (kind) {
      case "dolphin": c.life = 1.5; break;
      case "fish": c.life = 0.9; break;
      case "hare": c.life = 1.5; c.n = 3; break;
      case "gull": c.life = 1.6; break;
      case "crab": c.life = 1.9; break;
      case "mouse": {
        // Runs off the edge of the screen.
        c.n = (dir > 0 ? right - x : x - left) + 12;
        c.life = 0.25 + c.n / 110;
        break;
      }
      case "spider": c.life = 2.4; c.n = Math.round(o.top ?? y - 26); break;
      case "bird": c.life = 1.4; break;
      case "butterfly": c.life = 2.4; c.k = pickOne<PaletteKey>(["k", "g", "6", "l", "q"]); break;
      case "coin": c.life = 1.3; break;
    }
    this.list.push(c);
    if (this.list.length > MAX) this.list.shift();
    audio.sfx(SOUND[kind]);
    this.start(c);
  }

  /** The puff the critter makes as it appears. */
  private start(c: Critter): void {
    const { x, y } = c;
    switch (c.kind) {
      case "dolphin":
        this.splash(x - c.dir * 10, y, 10);
        break;
      case "fish":
        this.splash(x - c.dir * 4, y, 5);
        break;
      case "hare":
        this.fx.burst(x, y, 6, 22, { g: 60, drag: 0.2, life: 0.5 }, ["o", "p", "n"]);
        break;
      case "crab":
        this.fx.burst(x, y, 7, 20, { g: 70, drag: 0.2, life: 0.5 }, ["e", "d", "f"]);
        break;
      case "bird":
        for (let i = 0; i < 4; i++) this.fx.add({ x: x + rand(-4, 4), y: y + rand(-3, 2), vx: rand(-6, 6), vy: rand(-4, 2), g: 10, drag: 0.4, windy: 6, life: rand(1, 1.6), color: pickOne<PaletteKey>(["o", "p", "n"]) });
        break;
      case "gull":
        for (let i = 0; i < 2; i++) this.fx.add({ x: x + rand(-3, 3), y, vx: rand(-5, 5), vy: rand(-6, -2), g: 8, drag: 0.3, windy: 8, life: rand(1.2, 1.8), color: "6" });
        break;
      default:
        break;
    }
  }

  private splash(x: number, y: number, n: number): void {
    for (let i = 0; i < n; i++) {
      this.fx.add({ x: x + rand(-2, 2), y, vx: rand(-14, 14), vy: rand(-40, -18), g: 120, life: rand(0.35, 0.6), color: pickOne<PaletteKey>(["6", "5", "6"]) });
    }
  }

  get active(): boolean {
    return this.list.length > 0 || this.fx.list.length > 0;
  }

  update(dt: number): void {
    for (const c of this.list) {
      c.t += dt;
      this.beats(c);
    }
    this.list = this.list.filter((c) => c.t < c.life);
    this.fx.update(dt);
  }

  /** Sounds and puffs part-way through an animation. */
  private beats(c: Critter): void {
    const p = c.t / c.life;
    if (c.kind === "dolphin" && p > 0.82 && c.beat < 1) {
      c.beat = 1;
      this.splash(c.x + c.dir * 11, c.y, 12);
      audio.sfx("splash");
    } else if (c.kind === "fish" && p > 0.8 && c.beat < 1) {
      c.beat = 1;
      this.splash(c.x + c.dir * 5, c.y, 6);
    } else if (c.kind === "hare") {
      const hop = Math.floor(clamp01((p - 0.12) / 0.7) * c.n);
      if (p > 0.12 && hop < c.n && hop > c.beat) {
        c.beat = hop;
        if (hop > 0) audio.sfx("hop", hop);
      }
      if (p > 0.85 && c.beat < c.n) {
        c.beat = c.n;
        const [hx, hy] = this.harePos(c, p);
        this.fx.burst(hx, hy, 5, 18, { g: 60, drag: 0.2, life: 0.45 }, ["o", "p", "n"]);
      }
    } else if (c.kind === "crab" && p > 0.82 && c.beat < 1) {
      c.beat = 1;
      this.fx.burst(c.x + this.crabOffset(c, p), c.y, 6, 18, { g: 70, drag: 0.2, life: 0.45 }, ["e", "d", "f"]);
    } else if (c.kind === "coin" && p > 0.55 && c.beat < 1) {
      c.beat = 1;
      this.fx.burst(c.x, c.y - 3, 6, 22, { life: 0.5, twinkle: true, drag: 0.1 }, ["6", "f", "g"]);
    } else if (c.kind === "mouse" && c.t > 0.25 && c.beat < 1) {
      c.beat = 1;
      audio.sfx("scuttle");
    }
  }

  draw(g: Gfx): void {
    this.drawRows(g, -Infinity, Infinity);
    this.fx.draw(g);
  }

  /**
   * Only the critters standing on rows `from` <= y < `to` (no particles), so a
   * scene can tuck them in between the things nearer and further away.
   */
  drawRows(g: Gfx, from: number, to: number): void {
    for (const c of this.list) if (c.y >= from && c.y < to) this.drawOne(g, c);
  }

  private drawOne(g: Gfx, c: Critter): void {
    const p = clamp01(c.t / c.life);
    const flipX = c.dir < 0;
    switch (c.kind) {
      case "dolphin":
      case "fish": {
        const big = c.kind === "dolphin";
        const W = big ? 24 : 10;
        const H = big ? 22 : 11;
        const s = (p - 0.08) / 0.8;
        // A ring of foam spreading where it went in and came out.
        this.ripple(g, c.x - c.dir * (big ? 10 : 4), c.y, p, big ? 7 : 4);
        if (s > 0.6) this.ripple(g, c.x + c.dir * (big ? 11 : 5), c.y, (s - 0.6) * 1.2, big ? 7 : 4);
        if (s < 0 || s > 1) return;
        const x = c.x + c.dir * (s - 0.5) * W;
        const y = c.y + 3 - H * 4 * s * (1 - s);
        const deg = (Math.atan2(H * 4 * (1 - 2 * s), W) * 180) / Math.PI;
        const tilt = nearestTilt(big ? DOLPHIN_TILT : FISH_TILT, deg);
        g.sprite(`cr_${c.kind}_${tilt}`, x, y, { center: true, flipX, clipY: c.y + 1 });
        return;
      }
      case "hare": {
        const [x, y, air] = this.harePos(c, p);
        // Rises out of the grass, then dives back in.
        const clip = p < 0.12 || p > 0.85 ? c.y + 1 : undefined;
        const rise = p < 0.12 ? Math.round((1 - p / 0.12) * 10) : p > 0.85 ? Math.round(((p - 0.85) / 0.15) * 11) : 0;
        if (air) g.sprite("cr_hare_leap", x, y + rise, { center: true, flipX, clipY: clip });
        else g.sprite("cr_hare_sit", x, y + rise, { center: true, flipX, clipY: clip });
        if (rise === 0) g.rectA(x - 4, c.y + 1, 9, 1, "0", 0.2);
        return;
      }
      case "gull": {
        const e = easeInQuad(p);
        const x = c.x + c.dir * (8 * p + 70 * e);
        const y = c.y - 4 - 38 * e - Math.sin(p * 9) * 1.5;
        g.sprite(Math.floor(c.t * 9) % 2 ? "cr_gull_up" : "cr_gull_down", x, y, { center: true, flipX });
        return;
      }
      case "bird": {
        const e = easeInQuad(p);
        const x = c.x + c.dir * (6 * p + 50 * e);
        const y = c.y - 2 - 34 * easeOutQuad(p);
        g.sprite(Math.floor(c.t * 12) % 2 ? "cr_bird_up" : "cr_bird_down", x, y, { center: true, flipX });
        return;
      }
      case "crab": {
        const x = c.x + this.crabOffset(c, p);
        const rise = p < 0.12 ? Math.round((1 - p / 0.12) * 9) : p > 0.82 ? Math.round(((p - 0.82) / 0.18) * 10) : 0;
        const walking = p > 0.15 && p < 0.8;
        const frame = walking && Math.floor(c.t * 14) % 2 ? "cr_crab_b" : "cr_crab_a";
        // Claws up for a moment in the middle, waving.
        const wave = p > 0.42 && p < 0.55 ? -Math.round(Math.abs(Math.sin(c.t * 18))) : 0;
        g.sprite(frame, x, c.y - 4 + rise + wave, { center: true, clipY: c.y + 1 });
        if (rise === 0) g.rectA(x - 4, c.y + 1, 9, 1, "0", 0.2);
        return;
      }
      case "mouse": {
        // A startled hop, then off it runs.
        const run = Math.max(0, c.t - 0.25);
        const x = c.x + c.dir * Math.min(c.n, run * 110);
        const hop = c.t < 0.25 ? -Math.round(Math.sin((c.t / 0.25) * Math.PI) * 3) : 0;
        const frame = run > 0 && Math.floor(c.t * 16) % 2 ? "cr_mouse_b" : "cr_mouse_a";
        g.rectA(x - 4, c.y + 1, 9, 1, "0", 0.2);
        g.sprite(frame, x, c.y - 3 + hop, { center: true, flipX });
        // Tail flicking behind.
        const tx = c.dir > 0 ? Math.round(x) - 6 : Math.round(x) + 5;
        g.rect(tx, c.y - 1 + (Math.floor(c.t * 10) % 2), 2, 1, "k");
        return;
      }
      case "spider": {
        const top = c.n;
        const d = p < 0.35 ? easeOutQuad(p / 0.35) : p < 0.7 ? 1 : 1 - easeInQuad((p - 0.7) / 0.3);
        const bob = p >= 0.35 && p < 0.7 ? Math.round(Math.sin((p - 0.35) * 40) * 1) : 0;
        const y = Math.round(top + (c.y - top) * d) + bob;
        if (y - 3 > top) g.rectA(c.x, top, 1, y - 3 - top, "6", 0.55);
        const wiggle = p >= 0.35 && p < 0.7 ? Math.floor(c.t * 8) % 2 : Math.floor(c.t * 4) % 2;
        g.sprite(wiggle ? "cr_spider_b" : "cr_spider_a", c.x + 1, y, { center: true });
        return;
      }
      case "butterfly": {
        const x = c.x + c.dir * 30 * p + Math.sin(c.t * 5) * 5;
        const y = c.y - 2 - 40 * p + Math.sin(c.t * 9) * 2;
        const open = Math.floor(c.t * 10) % 2 === 0;
        const xi = Math.round(x);
        const yi = Math.round(y);
        g.pixel(xi, yi, "0");
        g.pixel(xi, yi + 1, "0");
        if (open) {
          g.rect(xi - 2, yi - 1, 2, 2, c.k);
          g.rect(xi + 1, yi - 1, 2, 2, c.k);
          g.pixel(xi - 1, yi + 1, c.k);
          g.pixel(xi + 1, yi + 1, c.k);
        } else {
          g.rect(xi - 1, yi - 1, 1, 2, c.k);
          g.rect(xi + 1, yi - 1, 1, 2, c.k);
        }
        return;
      }
      case "coin": {
        // Flipped up, spinning, then lands and settles with a bounce.
        const air = Math.min(1, p / 0.55);
        const y = p < 0.55 ? c.y - 22 * 4 * air * (1 - air) : c.y - Math.abs(Math.sin(((p - 0.55) / 0.45) * Math.PI * 2)) * 3 * (1 - p);
        const spin = p < 0.55 ? Math.abs(Math.cos(c.t * 18)) : Math.max(Math.abs(Math.cos(c.t * 18 * (1 - p))), p > 0.85 ? 1 : 0);
        g.rectA(c.x - 2, c.y + 3, 5, 1, "0", 0.25);
        g.sprite("cr_coin", c.x, y, { center: true, sx: Math.max(0.2, spin) });
        return;
      }
    }
  }

  /** Where the hare is at progress `p`: x, y and whether it's in the air. */
  private harePos(c: Critter, p: number): [number, number, boolean] {
    const q = clamp01((p - 0.12) / 0.7) * c.n;
    const hop = Math.min(c.n - 1, Math.floor(q));
    const f = q - hop;
    const air = p > 0.12 && p < 0.82 && f > 0.1 && f < 0.9;
    const x = c.x + c.dir * (hop + easeOutQuad(Math.min(1, f / 0.9))) * 11;
    const y = c.y - 5 - (air ? Math.sin(((f - 0.1) / 0.8) * Math.PI) * 7 : 0);
    return [x, y, air];
  }

  /** The crab scuttles one way and back. */
  private crabOffset(c: Critter, p: number): number {
    const s = clamp01((p - 0.15) / 0.65);
    return Math.round(c.dir * Math.sin(s * Math.PI) * 9);
  }

  /** A widening, fading ring of foam on the water. */
  private ripple(g: Gfx, x: number, y: number, p: number, r: number): void {
    if (p <= 0 || p >= 1) return;
    const rr = Math.round(2 + r * p);
    const a = 0.8 * (1 - p);
    g.rectA(x - rr, y, 2, 1, "6", a);
    g.rectA(x + rr - 1, y, 2, 1, "6", a);
    g.rectA(x - rr + 2, y - 1, rr * 2 - 4, 1, "5", a * 0.6);
    g.rectA(x - rr + 2, y + 1, rr * 2 - 4, 1, "5", a * 0.6);
  }
}
