// SPDX-FileCopyrightText: 2026 Tim Teichmann
// SPDX-License-Identifier: AGPL-3.0-only
/**
 * An animal going about the town on a queue of small actions: walk a path,
 * hold a pose, leap, fade in or out, go away a while. Whoever owns it refills
 * the queue with a little plan when it runs empty. Shared by the pets
 * (pets.ts) and the town's other animals.
 *
 * Also the town's street plan: the lanes and the beach the animals walk
 * along, where they cross between them, and the doors along the way.
 *
 * Ambient motion steps on the town's calm clock; a tap's hop and call run at
 * the full frame rate. Purely visual: Math.random, no game state.
 */
import type { SfxName } from "../engine/audio";
import { rand } from "../engine/fx";
import type { Gfx } from "../engine/gfx";
import { getSprite } from "../engine/sprites";
import { PLACEMENTS, type TownFrame } from "./layout";

export interface Pt {
  x: number;
  y: number;
}

/** The rows the animals walk along (base frame): the upper lane, the lower lane and the beach. */
export const STREETS = [103, 168, 220] as const;
/**
 * Where they cross from one street to the next, as corners from the upper street down: round the
 * notice board's right-hand side and between the Workshop and the orchard gate, and down the path to
 * the beach.
 */
const LINKS: readonly (readonly Pt[])[] = [
  [{ x: 130, y: STREETS[0] }, { x: 130, y: 121 }, { x: 116, y: 129 }, { x: 116, y: STREETS[1] }],
  [{ x: 89, y: STREETS[1] }, { x: 89, y: STREETS[2] }],
];
/** The design area the animals stay within. */
export const MAP_X = [6, 174] as const;

export function streetOf(y: number): number {
  return y < 135 ? 0 : y < 194 ? 1 : 2;
}

/** Where to stand at each building's door (in front of it), and which street that's on. */
export interface Door extends Pt {
  id: string;
  street: number;
}
export const DOORS: Door[] = PLACEMENTS.filter((p) => p.art.style !== "pier" && p.art.style !== "flats" && p.art.style !== "mill" && p.art.style !== "moorings" && p.art.style !== "quay").map((p) => {
  const bottom = p.y + p.art.h;
  return { id: p.id, x: Math.round(p.x + p.art.w / 2), y: bottom + 2, street: streetOf(bottom + 2) };
});

/** The way from one point to another along the streets, as corners to walk to. */
function route(from: Pt, to: Pt): Pt[] {
  const a = streetOf(from.y);
  const b = streetOf(to.y);
  const pts: Pt[] = [{ x: from.x, y: STREETS[a]! }];
  for (let s = a; s !== b; s += Math.sign(b - a)) {
    const next = s + Math.sign(b - a);
    const link = LINKS[Math.min(s, next)]!;
    pts.push(...(next > s ? link : [...link].reverse()));
  }
  pts.push({ x: to.x, y: STREETS[b]! }, to);
  return pts.filter((p, i) => i === 0 ? p.x !== from.x || p.y !== from.y : p.x !== pts[i - 1]!.x || p.y !== pts[i - 1]!.y);
}

export function clampX(x: number): number {
  return Math.round(Math.max(MAP_X[0], Math.min(MAP_X[1], x)));
}

type Action =
  /** Walk (or run) along a path of corners. */
  | { do: "go"; path: Pt[]; speed: number }
  /** Hold a pose for `secs`, or until `until()`. `wag` alternates its a and b frames this many times a second. */
  | { do: "pose"; pose: string; secs: number; wag?: number; until?: () => boolean }
  /** Jump in an arc to a point. */
  | { do: "leap"; to: Pt; secs: number; from?: Pt }
  /** Fade in (to 1) or out (to 0). */
  | { do: "fade"; to: number; secs: number }
  /** Gone off the map for a while. */
  | { do: "away"; secs: number }
  | { do: "call"; fn: () => void };

/** Maps base-frame rows to screen rows and back, continuously (TownFrame.ground). */
export interface Ground {
  ground(y: number): number;
  unground(sy: number): number;
}
/** No gaps: screen rows are base rows. */
export const FLAT: Ground = { ground: (y) => y, unground: (y) => y };

/** Speeds in pixels per second. */
export const TROT = 16;
export const RUN = 34;
/** Seconds a hop from a tap takes. */
const HOP = 0.4;

/** How a kind of animal looks as it moves, and sounds: its sprites' names and frames, and its call. */
export interface Gait {
  /** Sprite names are `${prefix}_${pose}`. */
  prefix: string;
  /** The pose it starts in. */
  rest: string;
  /** The pose it stops in after walking or leaping. */
  halt: string;
  /** Walking frames, changing every `stride` pixels. */
  walk: readonly [string, string];
  stride: number;
  /** Running frames (from RUN - 4 pixels a second), changing every `runStride` pixels; also its leap. */
  run?: readonly [string, string];
  runStride?: number;
  /** The pose while it calls out from a tap, unless asleep. */
  call?: string;
  /** Its call when tapped, and how far up the scale. */
  voice?: readonly [SfxName, number];
  /** The pose while swimming, for those that do (`Animal.swim`). */
  swim?: string;
}

export class Animal {
  x: number;
  y: number;
  dir: 1 | -1 = 1;
  alpha = 1;
  acts: Action[] = [];
  /** Seconds into the current action. */
  t = 0;
  /** Distance walked, for the leg frames. */
  dist = 0;
  /** The pose shown when the current action doesn't have one. */
  rest: string;
  /** Seconds into a hop from a tap, or -1. */
  hop = -1;
  /** Seconds left of a bark or meow from a tap. */
  call = 0;
  /** Offsets the tail wag, so no two animals wag in step. */
  readonly phase = rand(0, 10);
  /** In the water: drawn in its swimming pose, with ripples instead of a shadow. */
  swim = false;
  /** Up in the air (its y is where it flies, not the ground below): no shadow. */
  airborne = false;
  /** Rows added to its feet when sorting it among the buildings: to stand in front of one it is on. */
  front = 0;

  constructor(readonly kind: string, public gait: Gait, at: Pt) {
    this.x = at.x;
    this.y = at.y;
    this.rest = gait.rest;
  }

  get busy(): boolean {
    return this.acts.length > 0;
  }

  get hidden(): boolean {
    return this.acts[0]?.do === "away";
  }

  get sleeping(): boolean {
    const a = this.acts[0];
    return a?.do === "pose" && a.pose === "sleep";
  }

  sprite(pose: string): string {
    return `${this.gait.prefix}_${pose}`;
  }

  /** Walk to `to` along the streets. */
  goTo(to: Pt, speed = TROT): void {
    this.acts.push({ do: "go", path: route(this.last(), to), speed });
  }

  /** Where the queued actions leave the animal. */
  last(): Pt {
    for (let i = this.acts.length - 1; i >= 0; i--) {
      const a = this.acts[i]!;
      if (a.do === "go" && a.path.length) return a.path[a.path.length - 1]!;
      if (a.do === "leap") return a.to;
    }
    return { x: this.x, y: this.y };
  }

  pose(pose: string, secs: number, wag?: number): void {
    this.acts.push({ do: "pose", pose, secs, wag });
  }

  /** Drops whatever it was doing. */
  stop(): void {
    this.acts = [];
    this.t = 0;
  }

  /**
   * One calm step `dt`. Walks in screen space on `ground`, so an animal keeps
   * its pace across the gaps a tall screen opens between the rows. There is
   * no default on purpose: every animal in the town must walk on the town's
   * ground (TownFrame), or it jumps the gaps; pass FLAT only off the map.
   */
  step(dt: number, ground: Ground): void {
    const a = this.acts[0];
    if (!a) return;
    this.t += dt;
    switch (a.do) {
      case "go": {
        let move = a.speed * dt;
        while (move > 0 && a.path.length) {
          const p = a.path[0]!;
          const sy = ground.ground(this.y);
          const dx = p.x - this.x;
          const dy = ground.ground(p.y) - sy;
          const d = Math.hypot(dx, dy);
          if (Math.abs(dx) > 0.01) this.dir = dx > 0 ? 1 : -1;
          if (d <= move) {
            this.x = p.x;
            this.y = p.y;
            a.path.shift();
            move -= d;
            this.dist += d;
          } else {
            this.x += (dx / d) * move;
            this.y = ground.unground(sy + (dy / d) * move);
            this.dist += move;
            move = 0;
          }
        }
        if (!a.path.length) this.next();
        return;
      }
      case "pose":
        if (a.until ? a.until() && this.t >= a.secs : this.t >= a.secs) this.next();
        return;
      case "leap": {
        a.from ??= { x: this.x, y: this.y };
        if (a.to.x !== a.from.x) this.dir = a.to.x > a.from.x ? 1 : -1;
        const p = Math.min(1, this.t / a.secs);
        this.x = a.from.x + (a.to.x - a.from.x) * p;
        this.y = a.from.y + (a.to.y - a.from.y) * p;
        if (p >= 1) this.next();
        return;
      }
      case "fade":
        this.alpha = Math.max(0, Math.min(1, this.alpha + Math.sign(a.to - this.alpha) * (dt / a.secs)));
        if (this.alpha === a.to) this.next();
        return;
      case "away":
        if (this.t >= a.secs) this.next();
        return;
      case "call":
        this.next();
        a.fn();
        return;
    }
  }

  /** Hops and calls from taps, at the full frame rate. */
  update(dt: number): void {
    if (this.hop >= 0 && (this.hop += dt) >= HOP) this.hop = -1;
    this.call = Math.max(0, this.call - dt);
  }

  private next(): void {
    const a = this.acts.shift();
    this.t = 0;
    if (a?.do === "pose") this.rest = a.wag ? `${a.pose}_a` : a.pose;
    else if (a?.do === "go" || a?.do === "leap") this.rest = this.gait.halt;
  }

  /** The pose to draw now, and how high it is off the ground. */
  look(time: number): [string, number] {
    const a = this.acts[0];
    const g = this.gait;
    if (this.swim && g.swim && (!a || a.do === "go" || a.do === "fade")) return [g.swim, 0];
    if (this.call > 0 && g.call && !this.sleeping) return [g.call, this.lift()];
    if (!a) return [this.rest, this.lift()];
    switch (a.do) {
      case "go": {
        if (g.run && a.speed >= RUN - 4) return [g.run[Math.floor(this.dist / (g.runStride ?? 5)) % 2]!, this.lift()];
        return [g.walk[Math.floor(this.dist / g.stride) % 2]!, this.lift()];
      }
      case "pose": {
        if (!a.wag) return [a.pose, this.lift()];
        return [`${a.pose}_${Math.floor((time + this.phase) * a.wag) % 2 ? "b" : "a"}`, this.lift()];
      }
      case "leap": {
        const p = Math.min(1, this.t / a.secs);
        const frames = g.run ?? g.walk;
        return [p < 0.5 ? frames[0] : frames[1], Math.round(Math.sin(p * Math.PI) * 6)];
      }
      default:
        return [this.rest, this.lift()];
    }
  }

  private lift(): number {
    return this.hop >= 0 ? Math.round(Math.sin((this.hop / HOP) * Math.PI) * 3) : 0;
  }

  /** Whether map point (x, y) is on it, a little generous for fingers. */
  hit(x: number, y: number, f: TownFrame, time: number): boolean {
    if (this.hidden || this.alpha <= 0.5) return false;
    const s = getSprite(this.sprite(this.look(time)[0]));
    const feet = Math.round(f.ground(this.y));
    return Math.abs(x - this.x) <= s.w / 2 + 2 && y >= feet - s.h - 3 && y <= feet + 2;
  }

  /** Draws it standing on screen row `feet`, with its shadow. */
  draw(g: Gfx, feet: number, time: number): void {
    const [pose, lift] = this.look(time);
    const name = this.sprite(pose);
    const s = getSprite(name);
    const x = Math.round(this.x - s.w / 2);
    const alpha = this.alpha;
    if (this.swim) {
      // Ripples spreading from the waterline either side, now and then.
      const r = Math.floor((time + this.phase) * 2) % 3;
      g.rectA(x - 1 - r, feet + 1, 2, 1, "5", 0.6 * alpha);
      g.rectA(x + s.w - 1 + r, feet + 1, 2, 1, "5", 0.6 * alpha);
      g.sprite(name, x, feet - s.h + 1, { flipX: this.dir < 0, alpha: alpha < 1 ? alpha : undefined });
      return;
    }
    if (this.airborne) {
      g.sprite(name, x, feet - s.h + 1, { flipX: this.dir < 0, alpha: alpha < 1 ? alpha : undefined });
      return;
    }
    // A soft shadow back and to the right, and a darker one under the feet.
    g.ellipse(x + s.w / 2 + 1, feet, s.w / 2, 1, "0", 0.2 * alpha);
    if (!lift) g.rectA(x + 2, feet - 1, s.w - 5, 1, "0", 0.12 * alpha);
    g.sprite(name, x, feet - s.h + 1 - lift, { flipX: this.dir < 0, alpha: alpha < 1 ? alpha : undefined });
  }
}
