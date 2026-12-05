// SPDX-FileCopyrightText: 2026 Tim Teichmann
// SPDX-License-Identifier: AGPL-3.0-only
/**
 * The town's wild animals, who come and go on their own:
 *
 * - Now and then by day, a duck leads her ducklings along the lower lane,
 *   down the path to the beach and out to sea, where they paddle away.
 *
 * Each is an Animal (animal.ts) on a queue of small actions; a tap makes one
 * hop and call. Ambient motion steps on the town's calm clock. Purely
 * visual: Math.random, no game state.
 */
import { audio } from "../engine/audio";
import { Particles, chance, rand } from "../engine/fx";
import type { Gfx } from "../engine/gfx";
import { Animal, STREETS, type Gait, type Pt } from "./animal";
import type { TownFrame } from "./layout";
import { SHORE_Y } from "./scenery";
import "./wildArt";

const DUCK: Gait = { prefix: "duck", rest: "stand", halt: "stand", walk: ["walk_a", "walk_b"], stride: 3, swim: "swim", voice: ["quack", 0] };
const DUCKLING: Gait = { prefix: "duckling", rest: "stand", halt: "stand", walk: ["walk_a", "walk_b"], stride: 2, swim: "swim", voice: ["peep", 0] };
/** Rows (base frame) from which on an animal is in the water. */
const WATER = SHORE_Y + 2;
const WADDLE = 8;
const PADDLE = 6;

/** A duck and the ducklings following her, each a little further back along her trail. */
interface Family {
  duck: Animal;
  ducklings: Animal[];
  /** Where she has been, with how far she had walked there. */
  trail: (Pt & { d: number })[];
}

export interface WildWorld {
  /** 0 = derelict, 1 = waking up, 2 = lively. */
  stage: number;
  /** 0 by day, 1 at full night. */
  night: number;
}

export class Wildlife {
  private family: Family | null = null;
  /** Seconds until the ducks come by again. */
  private duckT = rand(15, 40);
  private time = 0;
  readonly fx = new Particles(true);

  /** Screen edges in map coordinates, for coming and going. */
  constructor(private bounds: () => { left: number; right: number }) {}

  private get animals(): Animal[] {
    const f = this.family;
    return f ? [f.duck, ...f.ducklings] : [];
  }

  /** Ambient life, one calm step `dt`. */
  step(dt: number, w: WildWorld): void {
    this.time += dt;
    this.ducks(dt, w);
    this.fx.update(dt, this.time);
  }

  /** Hops and calls from taps, at the full frame rate. */
  update(dt: number): void {
    for (const a of this.animals) a.update(dt);
  }

  // ---- the ducks ----

  private ducks(dt: number, w: WildWorld): void {
    const f = this.family;
    if (!f) {
      if (w.stage < 1 || w.night > 0.3 || (this.duckT -= dt) > 0) return;
      this.duckT = rand(60, 150);
      this.family = this.newFamily();
      return;
    }
    const { duck, ducklings, trail } = f;
    duck.step(dt);
    duck.swim = duck.y >= WATER;
    const last = trail[trail.length - 1]!;
    if (duck.x !== last.x || duck.y !== last.y) trail.push({ x: duck.x, y: duck.y, d: duck.dist });
    ducklings.forEach((c, i) => this.follow(c, trail, duck.dist - 8 - i * 6));
    if (!duck.busy) this.family = null;
  }

  /** Along the lower lane from one side, down to the beach, into the sea and away to the other side. */
  private newFamily(): Family {
    const { left, right } = this.bounds();
    const from = chance(0.5) ? 1 : -1;
    const start = { x: from > 0 ? left - 10 : right + 10, y: STREETS[1] };
    const duck = new Animal("duck", DUCK, start);
    const ducklings = Array.from({ length: Math.floor(rand(2, 5)) }, () => new Animal("duckling", DUCKLING, start));
    // Into the sea either side of the pier, clear of its piles.
    const beach = { x: Math.round(chance(0.5) ? rand(20, 46) : rand(136, 160)), y: STREETS[2] + Math.round(rand(-1, 2)) };
    duck.goTo(beach, WADDLE);
    // A pause at the water's edge for the little ones to catch up, then in.
    duck.pose("stand", rand(1, 2));
    const out = beach.x < 90 ? -1 : 1;
    const bob = WATER + Math.round(rand(21, 26));
    duck.acts.push({ do: "go", path: [{ x: beach.x + out * 4, y: WATER + 2 }], speed: WADDLE });
    duck.acts.push({ do: "go", path: [{ x: beach.x + out * 16, y: bob }, { x: out > 0 ? right + 14 : left - 14, y: bob + Math.round(rand(-3, 6)) }], speed: PADDLE });
    return { duck, ducklings, trail: [{ ...start, d: 0 }] };
  }

  /** Puts a duckling `d` along its mother's trail (or at its start, before she has gone that far). */
  private follow(c: Animal, trail: Family["trail"], d: number): void {
    let i = 0;
    while (i < trail.length - 1 && trail[i + 1]!.d < d) i++;
    const a = trail[i]!;
    const b = trail[i + 1] ?? a;
    const k = b.d > a.d ? Math.max(0, Math.min(1, (d - a.d) / (b.d - a.d))) : 0;
    const x = a.x + (b.x - a.x) * k;
    const y = a.y + (b.y - a.y) * k;
    const moved = Math.hypot(x - c.x, y - c.y);
    if (Math.abs(x - c.x) > 0.01) c.dir = x > c.x ? 1 : -1;
    c.x = x;
    c.y = y;
    c.dist += moved;
    c.swim = y >= WATER;
    c.rest = moved > 0.01 ? c.gait.walk[Math.floor(c.dist / c.gait.stride) % 2]! : "stand";
  }

  // ---- taps ----

  /** The animal under map point (x, y), nearest first, if any. */
  at(x: number, y: number, f: TownFrame): Animal | undefined {
    return this.animals.filter((a) => a.hit(x, y, f, this.time)).sort((a, b) => b.y - a.y)[0];
  }

  /** The animal under map point (x, y), told to hop and call. Whether there was one. */
  tap(x: number, y: number, f: TownFrame): boolean {
    const hit = this.at(x, y, f);
    if (!hit) return false;
    hit.hop = 0;
    hit.call = 0.5;
    const [voice, level] = hit.gait.voice!;
    audio.sfx(voice, level);
    return true;
  }

  // ---- drawing ----

  /** Only the animals whose feet stand on screen rows `from` <= y < `to` (see Pets.drawRows). */
  drawRows(g: Gfx, f: TownFrame, from: number, to: number): void {
    const list = this.animals.filter((a) => !a.hidden).map((a) => ({ a, feet: f.y(Math.round(a.y)) }));
    list.sort((p, q) => p.feet - q.feet);
    for (const { a, feet } of list) if (feet >= from && feet < to) a.draw(g, feet, this.time);
  }
}
