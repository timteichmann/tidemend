// SPDX-FileCopyrightText: 2026 Tim Teichmann
// SPDX-License-Identifier: AGPL-3.0-only
/**
 * The weather over the town (the forecast is core/weather.ts): grey skies
 * and low clouds, rain with puddles on the lanes, sea fog, and storms with
 * wind and lightning. In winter the rain falls as snow, and a storm is a
 * blizzard with no lightning.
 *
 * Every part has a level from 0 to 1 that eases towards what the weather
 * wants, so a shower comes on and passes over a minute or so instead of
 * switching. The puddles take longer still to dry.
 *
 * Lightning only flashes with the motion setting on Normal, and softly:
 * flashing light can be hard on some players. Thunder still rolls.
 */
import type { Season } from "../core/seasons";
import type { Weather } from "../core/weather";
import { CalmClock, calmFrame, chance, rand, settled } from "../engine/fx";
import type { Gfx } from "../engine/gfx";
import { getMotion } from "../engine/motion";
import type { PaletteKey } from "../engine/palette";
import { hash2 as hash } from "../engine/rng";
import { defineSprite } from "../engine/sprites";
import type { TownFrame } from "./layout";
import { SHORE_Y, laneH, laneTop, townLanes } from "./scenery";

/** Settled, the weather's slow changes come in steps of this many seconds (see WeatherFx.step). */
const SETTLED_STEP = 1;

/** What a weather asks of each part. */
interface Levels {
  /** Grey sky and low clouds. */
  overcast: number;
  /** Rain (or snow in winter) falling. */
  rain: number;
  fog: number;
  /** Extra wind on top of the town's own breeze: clouds and waves hurry, rain slants. */
  wind: number;
}

const WANTS: Record<Weather, Levels> = {
  clear: { overcast: 0, rain: 0, fog: 0, wind: 0 },
  cloudy: { overcast: 0.55, rain: 0, fog: 0, wind: 0.15 },
  rain: { overcast: 0.85, rain: 0.65, fog: 0.1, wind: 0.25 },
  fog: { overcast: 0.4, rain: 0, fog: 1, wind: 0 },
  storm: { overcast: 1, rain: 1, fog: 0.15, wind: 1 },
};

/** Seconds for a level to get most of the way to what the weather wants. */
const EASE = 25;
/** The puddles fill as fast as the rain comes, but take this long (seconds) to dry from full. */
const DRY = 240;
/** Raindrops on the whole screen at full rain, per 1000 square pixels. */
const DROPS_PER_K = 2.6;

defineSprite("cloud_rain_1", [
  "......77777..........",
  "...7777777777..777...",
  ".77777777777777777777",
  "777777777777777777777",
  "887777777777777777788",
  ".8888888888888888888.",
  "...999999999999999...",
]);
defineSprite("cloud_rain_2", [
  "....7777.....",
  "..777777777..",
  "7777777777777",
  "8888888777888",
  ".99999999999.",
]);
defineSprite("cloud_rain_3", [
  "..........777777..........",
  "...77777.7777777777.7777..",
  ".777777777777777777777777.",
  "77777777777777777777777777",
  "88877777777777777777777888",
  ".888888888888888888888888.",
  "....99999999999999999.....",
]);

interface Cloud {
  x: number;
  y: number;
  sprite: string;
  speed: number;
}

interface Drop {
  x: number;
  y: number;
  /** Where it lands: rows further down are nearer, so their drops fall faster and longer. */
  land: number;
  speed: number;
  len: number;
}

interface Splash {
  x: number;
  y: number;
  t: number;
}

interface Bolt {
  /** Points of the jagged line, from the clouds down to the hills. */
  pts: { x: number; y: number }[];
  t: number;
}

export class WeatherFx {
  overcast = 0;
  rain = 0;
  fog = 0;
  wind = 0;
  /** How wet the ground is: follows the rain up quickly and dries slowly. */
  wet = 0;
  weather: Weather = "clear";
  season: Season = "summer";
  /** Calm time, for the drifting and falling (see step). */
  private time = 0;
  /** The rain, snow, clouds and fog move on the calm clock, like the rest of the town: steady. */
  private calm = new CalmClock(true);
  /** Seconds, every frame: the lightning flickers at the full frame rate. */
  private flashTime = 0;
  /** Seconds not yet handed to the slow changes (easing, drying): they go on calm steps. */
  private slowDt = 0;
  private clouds: Cloud[] = [];
  private drops: Drop[] = [];
  private splashes: Splash[] = [];
  private flash = 0;
  /** See wetLanes. */
  private wetCache: { key: string; lanes: { runs: number[]; puddles: number[] }[] } | null = null;
  private bolt: Bolt | null = null;
  /** Seconds until the next lightning, while there is a storm. */
  private strikeT = 8;
  /** Thunder waiting to roll, in seconds from now, with how near it is (0-1). */
  private thunders: { t: number; near: number }[] = [];

  /**
   * `thunder` plays a roll of thunder, 0 far off to 1 overhead
   * (audio.thunder; a parameter so the tests can listen).
   */
  constructor(private f: TownFrame, private thunder: (near: number) => void = () => {}) {
    // Spread by a hash rather than at random, so a clear sky draws nothing from Math.random.
    const sprites = ["cloud_rain_1", "cloud_rain_2", "cloud_rain_3"];
    for (let n = 0; n < 8; n++) {
      const h = hash(n, 5101);
      this.clouds.push({ x: -f.ox - 30 + (h % (f.w + 30)), y: 6 + n * 4 + ((h >>> 9) % 5) - 2, sprite: sprites[n % 3]!, speed: 2 + ((h >>> 14) % 20) / 10 });
    }
  }

  resize(f: TownFrame): void {
    this.f = f;
    this.drops = [];
    this.splashes = [];
  }

  /** Snow instead of rain, and no lightning: winter. */
  get snowy(): boolean {
    return this.season === "winter";
  }

  /** Set the weather; `now` jumps straight to it (entering the town) instead of easing in. */
  set(w: Weather, season: Season, now = false): void {
    this.weather = w;
    this.season = season;
    if (!now) return;
    Object.assign(this, WANTS[w]);
    this.wet = WANTS[w].rain > 0 ? 1 : 0;
  }

  /** The animals take shelter while it rains in earnest. */
  get sheltering(): boolean {
    return this.rain > 0.4;
  }

  step(dt: number): void {
    // The clouds, rain and snow step on the calm clock (engine/fx.ts), so idle frames repeat between
    // steps and the frame loop can sleep; settled, they hold still. Storms strike at any frame.
    const step = this.calm.tick(dt);
    this.time = this.calm.t;
    this.flashTime += dt;
    const left = -this.f.ox;
    const right = this.f.w - this.f.ox;
    for (const c of this.clouds) {
      c.x += c.speed * (0.5 + this.wind * 3) * step;
      if (c.x > right + 4) c.x = left - 30;
    }
    if (step > 0) this.fall(step, left, right);
    this.lightning(dt, left, right);
    // The weather comes and goes, and the ground dries, by calm steps too (each step makes up for
    // the time since the last). Settled, once a second, told to the frame loop like a calm step,
    // so it wakes for it and doesn't take the change for motion that keeps it awake (loop.ts).
    this.slowDt += dt;
    if (!settled()) {
      if (step > 0) {
        this.ease(this.slowDt);
        this.slowDt = 0;
      }
    } else if (this.slowDt >= SETTLED_STEP) {
      this.ease(this.slowDt);
      this.slowDt = 0;
      calmFrame.stepped = true;
    }
    if (settled()) calmFrame.next = Math.min(calmFrame.next, SETTLED_STEP - this.slowDt);
  }

  /** Bring the levels `dt` seconds closer to what the weather wants. */
  private ease(dt: number): void {
    const want = WANTS[this.weather];
    const k = Math.min(1, dt / EASE);
    this.overcast += (want.overcast - this.overcast) * k;
    this.rain += (want.rain - this.rain) * k;
    this.fog += (want.fog - this.fog) * k;
    this.wind += (want.wind - this.wind) * k;
    // Wet as the rain makes it, drying slowly when it eases off (not dipping below it and back
    // each frame: that alternated the puddles' alpha, and no frame was ever skipped).
    this.wet = Math.max(this.rain, this.wet - dt / DRY, 0);
    for (const l of ["overcast", "rain", "fog", "wind", "wet"] as const) if (this[l] < 0.002) this[l] = 0;
    // Easing never quite arrives: land on the wanted level once within a hair of it, or every
    // frame would draw with a slightly different alpha, the same pixels, and never be skipped.
    for (const l of ["overcast", "rain", "fog", "wind"] as const) if (Math.abs(this[l] - want[l]) < 0.0005) this[l] = want[l];
  }

  /** Rain or snow: drops come in from the top, land at their row, and splash. */
  private fall(dt: number, left: number, right: number): void {
    const f = this.f;
    const want = Math.round(this.rain * DROPS_PER_K * ((right - left) * f.h) / 1000);
    const top = f.y(50);
    while (this.drops.length < want) {
      const land = rand(top, f.h);
      // Nearer drops (further down the screen) fall faster.
      const near = (land - top) / (f.h - top);
      const snow = this.snowy;
      this.drops.push({
        x: rand(left - 20, right),
        y: rand(-20, land),
        land,
        speed: snow ? rand(10, 18) + near * 8 : rand(150, 190) + near * 60,
        len: snow ? 1 : near > 0.5 ? 5 : 3,
      });
    }
    if (this.drops.length > want) this.drops.length = want;
    const slant = this.slant();
    for (const d of this.drops) {
      d.y += d.speed * dt;
      d.x += (this.snowy ? Math.sin(this.time * 1.3 + d.land) * 6 + slant * 10 : slant * d.speed) * dt;
      if (d.y >= d.land) {
        if (!this.snowy && chance(0.5)) this.splashes.push({ x: Math.round(d.x), y: Math.round(d.land), t: 0 });
        // Start again from the top.
        d.y = rand(-12, -2);
        d.x = rand(left - 20, right);
      }
    }
    for (const s of this.splashes) s.t += dt;
    this.splashes = this.splashes.filter((s) => s.t < 0.18);
  }

  /** How far the rain leans: pixels across for each pixel down. */
  private slant(): number {
    return 0.12 + this.wind * 0.35;
  }

  private lightning(dt: number, left: number, right: number): void {
    this.flash = Math.max(0, this.flash - dt * 3);
    if (this.bolt && (this.bolt.t += dt) > 0.35) this.bolt = null;
    for (const th of this.thunders) th.t -= dt;
    for (const th of this.thunders.filter((th) => th.t <= 0)) this.thunder(th.near);
    this.thunders = this.thunders.filter((th) => th.t > 0);
    if (this.weather !== "storm" || this.snowy || this.rain < 0.6) return;
    if ((this.strikeT -= dt) > 0) return;
    this.strikeT = rand(9, 26);
    const near = Math.random();
    // Light first, the thunder after it: the further off, the longer the wait.
    this.thunders.push({ t: 0.3 + (1 - near) * 2.5, near });
    const motion = getMotion();
    if (motion === "off") return;
    this.flash = (motion === "normal" ? 0.32 : 0.14) * (0.5 + near * 0.5);
    if (motion !== "normal") return;
    const pts = [{ x: rand(left + 20, right - 20), y: this.f.y(8) }];
    const end = this.f.y(46);
    while (pts[pts.length - 1]!.y < end) {
      const p = pts[pts.length - 1]!;
      pts.push({ x: p.x + Math.round(rand(-4, 4)), y: p.y + Math.round(rand(3, 6)) });
    }
    this.bolt = { pts, t: 0 };
  }

  // ---- drawing ----

  /** Over the painted sky, behind the hills: the sky greys and low rain clouds roll in. */
  drawSky(g: Gfx): void {
    if (this.overcast <= 0 && this.fog <= 0) return;
    const ridge = this.f.y(60);
    if (this.overcast > 0) {
      g.rectA(g.left, 0, g.right - g.left, ridge, "8", 0.55 * this.overcast);
      const shown = Math.round(this.overcast * this.clouds.length);
      for (const c of this.clouds.slice(0, shown)) g.sprite(c.sprite, c.x, this.f.y(c.y), { alpha: Math.min(1, this.overcast * 1.4) });
    }
    // Fog hides the far hills first.
    if (this.fog > 0) g.rectA(g.left, 0, g.right - g.left, ridge, "7", 0.6 * this.fog);
  }

  /** Wet lanes and puddles, over the land and under the buildings. */
  drawGround(g: Gfx): void {
    if (this.wet <= 0) return;
    const wet = this.wet;
    for (const lane of this.wetLanes(g)) {
      // Wet sand is darker: the lane's runs, then its puddles.
      const runs = lane.runs;
      for (let k = 0; k < runs.length; k += 4) g.rectA(runs[k]!, runs[k + 1]!, runs[k + 2]!, runs[k + 3]!, "c", 0.3 * wet);
      const pools = lane.puddles;
      for (let k = 0; k < pools.length; k += 4) {
        const px = pools[k]!;
        const y = pools[k + 1]!;
        const w = pools[k + 2]!;
        const h = pools[k + 3]!;
        g.rectA(px - 1, y, w + 2, 2, "9", 0.45 * wet);
        g.rectA(px, y, w, 1, "4", 0.8 * wet);
        g.rectA(px + 1, y, Math.max(1, Math.floor(w / 3)), 1, "5", 0.7 * wet);
        // Rings where the drops land.
        if (this.rain > 0.05 && !this.snowy && Math.floor(this.time * 6 + h) % 5 === 0) {
          g.rectA(px + ((h >>> 12) + Math.floor(this.time * 3)) % w, y, 1, 1, "6", 0.8 * this.rain);
        }
      }
    }
  }

  /**
   * Where each lane is darkened when wet, worked out once per layout: runs of
   * columns of one top and height (x, y, width, height; translucent, never
   * overlapping, so one rectangle blends like its columns), and puddles
   * where the lane dips, always the same places (x, y, width, hash).
   */
  private wetLanes(g: Gfx): { runs: number[]; puddles: number[] }[] {
    const key = `${this.f.key}|${g.left}|${g.right}`;
    if (this.wetCache?.key === key) return this.wetCache.lanes;
    const lanes = townLanes(this.f).map(({ base, seed }) => {
      const runs: number[] = [];
      for (let x = g.left; x < g.right; ) {
        const top = laneTop(base, seed, x);
        const h = laneH(seed, x);
        let n = 1;
        while (x + n < g.right && laneTop(base, seed, x + n) === top && laneH(seed, x + n) === h) n++;
        runs.push(x, top + 1, n, h - 1);
        x += n;
      }
      const puddles: number[] = [];
      for (let x = g.left - (((g.left % 23) + 23) % 23); x < g.right; x += 23) {
        const h = hash(x, Math.round(seed * 10));
        if (h % 3 === 0) continue;
        const px = x + (h % 9);
        puddles.push(px, laneTop(base, seed, px) + 2 + ((h >>> 8) % 2), 4 + ((h >>> 4) % 6), h);
      }
      return { runs, puddles };
    });
    this.wetCache = { key, lanes };
    return lanes;
  }

  /** In front of everything in the town, under the night: the grey light, fog banks, and the rain. */
  drawAir(g: Gfx): void {
    const span = g.right - g.left;
    if (this.overcast > 0) g.rectA(g.left, 0, span, g.h, "2", 0.16 * this.overcast + 0.12 * this.rain);
    if (this.fog > 0) {
      // Banks of fog in soft bands, drifting and thickening over the water.
      const shore = this.f.y(SHORE_Y);
      // Thickest far off up the hill, thinning down through the town, and lying heavy on the water.
      const top = this.f.y(40);
      for (let y = top; y < g.h; y += 4) {
        const far = Math.max(0, 1 - (y - top) / (shore - top)) * 0.16;
        const sea = y > shore ? 0.12 : 0;
        const a = 0.2 + far + sea + Math.sin(y / 19 + this.time * 0.07) * 0.06 + Math.sin(y / 7 - this.time * 0.11) * 0.03;
        g.rectA(g.left, y, span, 4, "7", Math.max(0, a) * this.fog);
      }
      // Wisps that drift across.
      for (let n = 0; n < 6; n++) {
        const y = this.f.y(70 + n * 34);
        const x = g.left + ((n * 61 + this.time * (2 + (n % 3))) % (span + 80)) - 40;
        g.ellipse(x, y, 28 + (n % 3) * 8, 4, "7", 0.22 * this.fog);
      }
    }
    if (this.drops.length) {
      const snow = this.snowy;
      const color: PaletteKey = snow ? "6" : "5";
      const slant = this.slant();
      for (const d of this.drops) {
        if (d.y < -4) continue;
        const x = Math.round(d.x);
        const y = Math.round(d.y);
        if (snow) {
          g.rectA(x, y, d.land > this.f.h * 0.75 ? 2 : 1, 1, color, 0.85);
          continue;
        }
        // A short slanted streak: one pixel per row, leaning with the wind.
        // Brightest at the head, fading up the tail.
        for (let i = 0; i < d.len; i++) g.rectA(Math.round(d.x - slant * i), y - i, 1, 1, i === 0 ? "6" : color, 0.8 - i * 0.12);
      }
      for (const s of this.splashes) {
        const r = s.t < 0.09 ? 1 : 2;
        g.rectA(s.x - r, s.y, 1, 1, color, 0.7);
        g.rectA(s.x + r, s.y, 1, 1, color, 0.7);
        if (r === 1) g.rectA(s.x, s.y - 1, 1, 1, color, 0.7);
      }
    }
  }

  /** Over the night shade: the lightning, which lights up the dark as much as the day. */
  drawFlash(g: Gfx): void {
    if (this.flash > 0) g.rectA(0, 0, g.w, g.h, "6", this.flash * (Math.floor(this.flashTime * 30) % 3 ? 1 : 0.5));
    const b = this.bolt;
    if (!b) return;
    g.content(this.f.ox, () => {
      const a = b.t < 0.08 || (b.t > 0.15 && b.t < 0.22) ? 0.95 : 0.4;
      for (let i = 1; i < b.pts.length; i++) {
        const p = b.pts[i - 1]!;
        const q = b.pts[i]!;
        const steps = Math.max(Math.abs(q.x - p.x), q.y - p.y);
        for (let s = 0; s < steps; s++) {
          const x = Math.round(p.x + ((q.x - p.x) * s) / steps);
          const y = Math.round(p.y + ((q.y - p.y) * s) / steps);
          g.rectA(x, y, 1, 1, "6", a);
          g.rectA(x - 1, y, 3, 1, "5", a * 0.3);
        }
      }
    });
  }
}
