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
 * Where they cross from the lower lane down to the beach: the path between
 * the Tavern and the harbour. Between the upper and the lower lane there is
 * no way through that is clear of the fountain and the decorations, so they
 * go round off the screen's edge (see route).
 */
const BEACH_PATH: readonly Pt[] = [{ x: 89, y: STREETS[1] }, { x: 89, y: STREETS[2] }];
/** The design area the animals stay within. */
export const MAP_X = [6, 174] as const;
/** How far past the screen's edge a walker is out of sight. */
const OFF = 12;

export function streetOf(y: number): number {
  return y < 135 ? 0 : y < 194 ? 1 : 2;
}

/** Where to stand at each building's door (in front of it), and which street that's on. */
export interface Door extends Pt {
  id: string;
  street: number;
}
export const DOORS: Door[] = PLACEMENTS.filter((p) => p.art.style !== "pier" && p.art.style !== "flats" && p.art.style !== "mill" && p.art.style !== "moorings" && p.art.style !== "cargo").map((p) => {
  const bottom = p.y + p.art.h;
  return { id: p.id, x: Math.round(p.x + p.art.w / 2), y: bottom + 2, street: streetOf(bottom + 2) };
});

/** The screen's edges in map coordinates (TownFrame), or the design area's off the town. */
export interface Edges {
  left: number;
  right: number;
}
const DESIGN: Edges = { left: 0, right: 180 };

/**
 * The way from one point to another along the streets, as corners to walk
 * to. Between the upper and the lower lane that is off past the nearer edge
 * of the screen and back along the other lane, out of sight.
 */
export function route(from: Pt, to: Pt, edges: Edges = DESIGN): Pt[] {
  const a = streetOf(from.y);
  const b = streetOf(to.y);
  const pts: Pt[] = [{ x: from.x, y: STREETS[a]! }];
  for (let s = a; s !== b; s += Math.sign(b - a)) {
    const next = s + Math.sign(b - a);
    if (Math.min(s, next) === 1) {
      pts.push(...(next > s ? BEACH_PATH : [...BEACH_PATH].reverse()));
      continue;
    }
    // Round the back: whichever edge makes the shorter walk there and back.
    const x0 = pts[pts.length - 1]!.x;
    const x1 = b === next ? to.x : BEACH_PATH[0]!.x;
    const left = edges.left - OFF;
    const right = edges.right + OFF;
    const x = Math.abs(x0 - left) + Math.abs(x1 - left) <= Math.abs(x0 - right) + Math.abs(x1 - right) ? left : right;
    pts.push({ x, y: STREETS[s]! }, { x, y: STREETS[next]! });
  }
  pts.push({ x: to.x, y: STREETS[b]! }, to);
  return pts.filter((p, i) => i === 0 ? p.x !== from.x || p.y !== from.y : p.x !== pts[i - 1]!.x || p.y !== pts[i - 1]!.y);
}

/** `b` widened by `half` columns either side: where the feet of an animal that wide may not go. */
function widen(b: Block, half: number): Block {
  return { x0: b.x0 - half, x1: b.x1 + half, y0: b.y0, y1: b.y1 };
}

function inside(p: Pt, b: Block): boolean {
  return p.x >= b.x0 && p.x <= b.x1 && p.y >= b.y0 && p.y <= b.y1;
}

/** Whether the line from `p` to `q` touches block `b` (Liang-Barsky clipping). */
function crosses(p: Pt, q: Pt, b: Block): boolean {
  const dx = q.x - p.x;
  const dy = q.y - p.y;
  let t0 = 0;
  let t1 = 1;
  for (const [d, lo, hi, v] of [[dx, b.x0, b.x1, p.x], [dy, b.y0, b.y1, p.y]] as const) {
    if (d === 0) {
      if (v < lo || v > hi) return false;
      continue;
    }
    const a = (lo - v) / d;
    const c = (hi - v) / d;
    t0 = Math.max(t0, Math.min(a, c));
    t1 = Math.min(t1, Math.max(a, c));
    if (t0 > t1) return false;
  }
  return true;
}

/** Point `p`, or if it is on a block, the nearest point just off it. */
function clear(p: Pt, blocks: readonly Block[]): Pt {
  const b = blocks.find((b) => inside(p, b));
  if (!b) return p;
  const ways: Pt[] = [{ x: p.x, y: b.y0 - 1 }, { x: p.x, y: b.y1 + 1 }, { x: b.x0 - 1, y: p.y }, { x: b.x1 + 1, y: p.y }];
  const free = ways.filter((w) => !blocks.some((o) => inside(w, o)));
  return (free.length ? free : ways).reduce((m, w) => (Math.hypot(w.x - p.x, w.y - p.y) < Math.hypot(m.x - p.x, m.y - p.y) ? w : m));
}

/** The shortest way from `p` to `q` round block `b`'s corners, as the corners to walk to. */
function around(p: Pt, q: Pt, b: Block): Pt[] {
  const c = [{ x: b.x0 - 1, y: b.y0 - 1 }, { x: b.x1 + 1, y: b.y0 - 1 }, { x: b.x1 + 1, y: b.y1 + 1 }, { x: b.x0 - 1, y: b.y1 + 1 }];
  const ways: Pt[][] = c.map((k) => [k]);
  c.forEach((k, i) => ways.push([k, c[(i + 1) % 4]!], [c[(i + 1) % 4]!, k]));
  let best: Pt[] = [];
  let len = Infinity;
  for (const w of ways) {
    const pts = [p, ...w, q];
    if (pts.some((a, i) => i > 0 && crosses(pts[i - 1]!, a, b))) continue;
    const l = pts.reduce((n, a, i) => (i ? n + Math.hypot(a.x - pts[i - 1]!.x, a.y - pts[i - 1]!.y) : 0), 0);
    if (l < len) [best, len] = [w, l];
  }
  return best;
}

/**
 * A path of corners from `from` bent round the blocks (already widened for
 * the walker): each corner on one is moved just off it, and each leg that
 * would cross one goes round it instead, the shorter way. A walker already
 * standing on one (it was put up under it) just walks off.
 */
export function detour(from: Pt, path: readonly Pt[], blocks: readonly Block[]): Pt[] {
  if (!blocks.length) return [...path];
  const todo = path.map((p) => clear(p, blocks));
  const out: Pt[] = [];
  let at = from;
  for (let n = 0; todo.length && n < 64; n++) {
    const to = todo[0]!;
    const b = blocks.find((b) => !inside(at, b) && crosses(at, to, b));
    const way = b ? around(at, to, b) : [];
    if (!way.length) {
      out.push(to);
      at = todo.shift()!;
    } else todo.unshift(...way);
  }
  return [...out, ...todo];
}

export function clampX(x: number): number {
  return Math.round(Math.max(MAP_X[0], Math.min(MAP_X[1], x)));
}

type Action =
  /** Walk (or run) along a path of corners. */
  /**
   * Walk (or run) along a path of corners; with `streets`, to its last corner
   * along the streets. Either way it is set (routed) as the walk begins.
   */
  | { do: "go"; path: Pt[]; speed: number; streets?: boolean; routed?: boolean }
  /** Hold a pose for `secs`, or until `until()`. `wag` alternates its a and b frames this many times a second. */
  | { do: "pose"; pose: string; secs: number; wag?: number; until?: () => boolean }
  /** Jump in an arc to a point. */
  | { do: "leap"; to: Pt; secs: number; from?: Pt }
  /** Fade in (to 1) or out (to 0). */
  | { do: "fade"; to: number; secs: number }
  /** Gone off the map for a while. */
  | { do: "away"; secs: number }
  | { do: "call"; fn: () => void };

/**
 * Ground the animals walk round, like the buildings (base frame, inclusive):
 * no animal's feet stand on rows `y0`..`y1` while its body overlaps columns
 * `x0`..`x1`. Behind such a patch or in front of it is fine.
 */
export interface Block {
  x0: number;
  x1: number;
  y0: number;
  y1: number;
}

/** Maps base-frame rows to screen rows and back, continuously (TownFrame.ground); and what stands on it. */
export interface Ground {
  ground(y: number): number;
  unground(sy: number): number;
  /** Ground to walk round: where the decorations and the Cove Works stand. */
  readonly blocks?: readonly Block[];
  /** Water to swim round: what stands or lies still in the bay (harbour.ts stillBlocks). */
  readonly water?: readonly Block[];
  /** The screen's edges, to go round out of sight; the design area's if absent. */
  readonly edges?: Edges;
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
  /** Half its width, for walking round the blocks; from its resting sprite. */
  private half = -1;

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
    this.acts.push({ do: "go", path: [to], speed, streets: true });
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
        if (!a.routed) {
          // Set off along the streets, and round whatever stands in the way (on the ground or in the water; not in the air or up on the pier).
          a.routed = true;
          const here = { x: this.x, y: this.y };
          if (a.streets && a.path.length) a.path = route(here, a.path[a.path.length - 1]!, ground.edges);
          const blocks = this.blocks(ground);
          if (blocks.length) a.path = detour(here, a.path, blocks);
        }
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
        // It jumps over things, but lands clear of them.
        if (!a.from) a.to = clear(a.to, this.blocks(ground));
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

  /** The ground's blocks widened to its size while it walks on the ground, or the water's while it swims. */
  private blocks(ground: Ground): Block[] {
    const blocks = this.swim ? ground.water : ground.blocks;
    if (!blocks?.length || this.airborne || this.front) return [];
    if (this.half < 0) this.half = Math.floor(getSprite(this.sprite(this.gait.rest)).w / 2);
    return blocks.map((b) => widen(b, this.half));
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
