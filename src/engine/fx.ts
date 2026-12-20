// SPDX-FileCopyrightText: 2026 Tim Teichmann
// SPDX-License-Identifier: AGPL-3.0-only
/**
 * Small shared helpers for things that move: easing curves, a town-wide wind
 * and a particle system. All of it is purely visual and uses Math.random, so
 * nothing here affects game logic or saves.
 */
import type { Gfx } from "./gfx";
import { calmRate } from "./motion";
import type { PaletteKey } from "./palette";

// ---- screen shake ----

/**
 * How far to move the view for a screen shake with `shake` seconds left: up
 * to `scale` px per 0.1 s still to go. Steady for a given `shake`, so drawing
 * stays free of randomness; `axis` gives a second, unrelated offset (for y).
 * Shakes move the whole view, so they follow the player's MOTION setting:
 * half as far when reduced, not at all when off.
 */
export function shakeOffset(shake: number, scale: number, axis = 0): number {
  if (shake <= 0) return 0;
  // "|| 0" turns a -0 into 0.
  return Math.round(Math.sin(shake * 997 + axis * 2.3) * shake * scale * calmRate()) || 0;
}

// ---- easing ----

export const clamp01 = (t: number) => (t < 0 ? 0 : t > 1 ? 1 : t);
export const lerp = (a: number, b: number, t: number) => a + (b - a) * t;
export const easeOutQuad = (t: number) => 1 - (1 - t) * (1 - t);
export const easeInQuad = (t: number) => t * t;
export const easeInOut = (t: number) => (t < 0.5 ? 2 * t * t : 1 - (-2 * t + 2) ** 2 / 2);
/** Overshoots a little, then settles. */
export const easeOutBack = (t: number) => {
  const c = 1.9;
  return 1 + (c + 1) * (t - 1) ** 3 + c * (t - 1) ** 2;
};

/** Squash-and-stretch that settles in one soft bounce over time `t` in [0, 1]: returns [sx, sy]. */
export function wobble(t: number, amount = 0.3): [number, number] {
  if (t >= 1) return [1, 1];
  const k = Math.sin(t * Math.PI * 2) * (1 - t) ** 2 * amount;
  return [1 + k, 1 - k];
}

export const rand = (a: number, b: number) => a + Math.random() * (b - a);
export const chance = (p: number) => Math.random() < p;
export function pickOne<T>(arr: readonly T[]): T {
  return arr[Math.floor(Math.random() * arr.length)]!;
}

// ---- wind ----

/**
 * Wind strength at time `t` (seconds): a soft breeze from the west with slow,
 * mild gusts. Roughly 0.2 at rest, up to about 0.8 in a gust.
 */
export function wind(t: number): number {
  const slow = Math.sin(t * 0.19) * 0.5 + Math.sin(t * 0.5 + 1.3) * 0.3 + Math.sin(t * 0.11 + 4) * 0.2;
  const gust = Math.max(0, slow) ** 2;
  return 0.2 + gust * 0.6;
}

/**
 * Horizontal sway in whole pixels for something rooted at `phase` (use the x
 * position, so neighbours move together like a wave passing through).
 * Calm on purpose: at rest things stand still; when a gust comes through
 * they lean and rock slowly, so the scene isn't constantly twitching.
 */
export function sway(t: number, phase: number, max = 1): number {
  const w = wind(t - phase * 0.01);
  // A steady slow rock (a fixed rate: a rate that followed the wind would make the phase race as time grows),
  // and the gusts decide how far things lean.
  const v = Math.sin(t * 1.2 + phase * 0.35) * 0.45 + (w - 0.2) * 2.8;
  return Math.round(Math.max(-max, Math.min(max, v * max)));
}

/**
 * Keep only the items of `list` that pass `keep`, in order, in place: for
 * lists pruned every frame, without a new array each time.
 */
export function prune<T>(list: T[], keep: (item: T) => boolean): void {
  let n = 0;
  for (let i = 0; i < list.length; i++) {
    const item = list[i]!;
    if (keep(item)) list[n++] = item;
  }
  list.length = n;
}

// ---- calm clock ----

/**
 * Background animation (swaying, drifting, flickering, ambient particles)
 * steps at this rate rather than every frame, like animating on twos. It
 * looks the same in pixel art, and idle frames then repeat exactly, so the
 * frame recorder can skip drawing them (see recorder.ts). Responses to the
 * player keep the full frame rate.
 *
 * The player's motion setting (motion.ts) slows the calm clock down or stops
 * it, which calms or freezes the idle animation in the trades. The town's
 * clocks are `steady` and ignore it: the setting is for the games. A
 * settled game (see `settled`) stops every clock, steady ones too.
 */
const CALM_HZ = 15;

/**
 * What the calm clocks did this frame, for the frame loop (engine/loop.ts):
 * whether any stepped, and how many seconds until the next one does.
 */
export const calmFrame = { stepped: false, next: Infinity };

/**
 * Whether the game has settled: a while without input, every calm clock
 * stands still (steady ones too), so an untouched game stops moving and the
 * frame loop can sleep for long stretches (see loop.ts). The clocks don't
 * catch up afterwards: motion carries on from where it stopped.
 */
let settledNow = false;

export function settled(): boolean {
  return settledNow;
}

/** Settle or wake every calm clock (the frame loop decides when). */
export function setSettled(on: boolean): void {
  settledNow = on;
}

/** Reset calmFrame before a frame's updates. */
export function startCalmFrame(): void {
  calmFrame.stepped = false;
  calmFrame.next = Infinity;
}

/** A clock that advances in steps of 1 / CALM_HZ seconds. */
export class CalmClock {
  private raw = 0;
  /** Current time, in whole steps. */
  t = 0;

  /** `steady` clocks ignore the player's motion setting. */
  constructor(private steady = false) {}

  /** How fast this clock runs: 1, or what the motion setting allows. */
  get rate(): number {
    if (settledNow) return 0;
    return this.steady ? 1 : calmRate();
  }

  /** Advance by `dt`; returns how far `t` moved (0 on most frames). */
  tick(dt: number): number {
    const rate = this.rate;
    this.raw += dt * rate;
    const t = Math.floor(this.raw * CALM_HZ) / CALM_HZ;
    const step = t - this.t;
    this.t = t;
    if (step) calmFrame.stepped = true;
    if (rate > 0) calmFrame.next = Math.min(calmFrame.next, ((Math.floor(this.raw * CALM_HZ) + 1) / CALM_HZ - this.raw) / rate);
    return step;
  }
}

// ---- particles ----

interface Particle {
  x: number;
  y: number;
  vx: number;
  vy: number;
  /** Downward acceleration (negative floats up). */
  g: number;
  /** Velocity kept per second, 0..1 (air drag). */
  drag: number;
  /** Seconds lived / to live. */
  t: number;
  life: number;
  /** Either a palette colour (square of `size`) or a sprite name. */
  color?: PaletteKey;
  /** Colour to switch to for the last third of the life (e.g. smoke fading). */
  fade?: PaletteKey;
  sprite?: string;
  size: number;
  /** Pushed sideways by the wind. */
  windy?: number;
  /** Twinkles on and off. */
  twinkle?: boolean;
  /** Background particle: moves on the calm clock (see CALM_HZ), not every frame. */
  calm?: boolean;
}

export class Particles {
  list: Particle[] = [];
  /**
   * Calm particles added since the last calm step: they show from the next
   * one, so a spawn between steps doesn't change a frame off the calm clock
   * (which would keep the frame loop awake, see loop.ts).
   */
  private waiting: Particle[] = [];
  private clock: CalmClock;

  /** `steady`: calm particles ignore the player's motion setting (see CalmClock). */
  constructor(steady = false) {
    this.clock = new CalmClock(steady);
  }

  add(p: Partial<Particle> & { x: number; y: number }): Particle {
    const full: Particle = { vx: 0, vy: 0, g: 0, drag: 1, t: 0, life: 1, size: 1, ...p };
    // Calm particles live longer on a slowed calm clock (and forever on a stopped one),
    // so drop some to keep the screen from filling up. The caller still gets one to adjust.
    if (full.calm && Math.random() >= this.clock.rate) return full;
    (full.calm ? this.waiting : this.list).push(full);
    return full;
  }

  /** A ring of `n` particles bursting out from (x, y). */
  burst(x: number, y: number, n: number, speed: number, base: Partial<Particle>, colors: readonly PaletteKey[]): void {
    for (let k = 0; k < n; k++) {
      const a = (k / n) * Math.PI * 2 + rand(-0.3, 0.3);
      const sp = speed * rand(0.5, 1.1);
      this.add({ life: rand(0.35, 0.7), ...base, x, y, vx: Math.cos(a) * sp, vy: Math.sin(a) * sp, color: pickOne(colors) });
    }
  }

  update(dt: number, time = 0): void {
    const w = wind(time);
    const step = this.clock.tick(dt);
    for (const p of this.list) {
      const pdt = p.calm ? step : dt;
      if (pdt === 0) continue;
      p.t += pdt;
      const d = p.drag ** pdt;
      p.vx *= d;
      p.vy *= d;
      p.vy += p.g * pdt;
      p.x += (p.vx + (p.windy ?? 0) * w) * pdt;
      p.y += p.vy * pdt;
    }
    prune(this.list, (p) => p.t < p.life);
    if (step > 0 && this.waiting.length) {
      for (const p of this.waiting) this.list.push(p);
      this.waiting.length = 0;
    }
  }

  draw(g: Gfx): void {
    for (const p of this.list) {
      const left = 1 - p.t / p.life;
      if (p.twinkle && Math.floor(p.t * 14) % 3 === 0) continue;
      if (p.sprite) {
        g.sprite(p.sprite, p.x, p.y, { center: true });
      } else if (p.color) {
        const c = p.fade && left < 0.35 ? p.fade : p.color;
        const s = p.size > 1 && left < 0.3 ? p.size - 1 : p.size;
        g.rect(p.x - Math.floor(s / 2), p.y - Math.floor(s / 2), s, s, c);
      }
    }
  }
}
