// SPDX-FileCopyrightText: 2026 Tim Teichmann
// SPDX-License-Identifier: AGPL-3.0-only
/**
 * The town's wild animals, who come and go on their own:
 *
 * - Now and then by day, a duck leads her ducklings along the lower lane,
 *   down the path to the beach and out to sea, where they paddle away.
 * - A seal swims up to the clam flats, hauls out on the sand and lazes
 *   about a while: looks round, rolls over, barks; then slips back in.
 *
 * Each is an Animal (animal.ts) on a queue of small actions; a tap makes one
 * hop and call. Ambient motion steps on the town's calm clock. Purely
 * visual: Math.random, no game state.
 */
import { audio } from "../engine/audio";
import { Particles, chance, rand } from "../engine/fx";
import type { Gfx } from "../engine/gfx";
import { Animal, STREETS, type Gait, type Pt } from "./animal";
import { PLACEMENTS, type TownFrame } from "./layout";
import { SHORE_Y } from "./scenery";
import "./wildArt";

const DUCK: Gait = { prefix: "duck", rest: "stand", halt: "stand", walk: ["walk_a", "walk_b"], stride: 3, swim: "swim", voice: ["quack", 0] };
const DUCKLING: Gait = { prefix: "duckling", rest: "stand", halt: "stand", walk: ["walk_a", "walk_b"], stride: 2, swim: "swim", voice: ["peep", 0] };
const SEAL: Gait = { prefix: "seal", rest: "lie", halt: "lie", walk: ["hump", "lie"], stride: 4, swim: "swim", call: "bark", voice: ["arf", 0] };
/** The clam flats' sandbar, and the strip along its front edge where the seal lies (feet rows, base frame). */
const FLATS = PLACEMENTS.find((p) => p.id === "clams")!;
const HAUL = { x0: FLATS.x + 10, x1: FLATS.x + 24, y: FLATS.y + FLATS.art.h - 3 };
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
  private seal: Animal | null = null;
  /** Seconds until the seal comes by again. */
  private sealT = rand(20, 60);
  private time = 0;
  readonly fx = new Particles(true);

  /** Screen edges in map coordinates, for coming and going. */
  constructor(private bounds: () => { left: number; right: number }) {}

  private get animals(): Animal[] {
    const f = this.family;
    return [...(f ? [f.duck, ...f.ducklings] : []), ...(this.seal ? [this.seal] : [])];
  }

  /** Ambient life, one calm step `dt`. */
  step(dt: number, w: WildWorld): void {
    this.time += dt;
    this.ducks(dt, w);
    this.sealStep(dt, w);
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

  // ---- the seal ----

  private sealStep(dt: number, w: WildWorld): void {
    const s = this.seal;
    if (!s) {
      if (w.stage < 1 || (this.sealT -= dt) > 0) return;
      this.sealT = rand(50, 120);
      this.seal = this.newSeal();
      return;
    }
    s.step(dt);
    if (!s.busy) this.seal = null;
  }

  /** Up out of the water off the flats' far end, onto the sand a while, and back in. */
  private newSeal(): Animal {
    const edge = { x: FLATS.x + FLATS.art.w + 2, y: HAUL.y };
    const rise = { x: edge.x + Math.round(rand(10, 22)), y: HAUL.y + Math.round(rand(2, 8)) };
    const s = new Animal("seal", SEAL, rise);
    s.swim = true;
    s.alpha = 0;
    s.dir = -1;
    s.front = 4;
    const spot = { x: Math.round(rand(HAUL.x0, HAUL.x1)), y: HAUL.y };
    s.acts.push({ do: "fade", to: 1, secs: 0.6 });
    s.acts.push({ do: "go", path: [edge], speed: 5 });
    s.acts.push({ do: "call", fn: () => {
      s.swim = false;
      this.splash(s);
    } });
    s.acts.push({ do: "go", path: [spot], speed: 4 });
    // Lazing about.
    for (let n = Math.floor(rand(4, 8)); n > 0; n--) {
      const r = Math.random();
      if (r < 0.35) s.pose("lie", rand(3, 8));
      else if (r < 0.6) {
        if (chance(0.5)) s.acts.push({ do: "call", fn: () => (s.dir = s.dir > 0 ? -1 : 1) });
        s.pose("up", rand(1.5, 3.5));
      } else if (r < 0.8) {
        s.acts.push({ do: "pose", pose: "roll", secs: rand(1.5, 3), wag: 3 });
        s.pose("lie", rand(1, 2));
      } else {
        s.pose("up", rand(0.5, 1));
        s.acts.push({ do: "pose", pose: "bark", secs: rand(0.6, 1.2) });
        s.pose("up", rand(0.5, 1));
      }
    }
    // Back in, and down under.
    s.acts.push({ do: "go", path: [edge], speed: 4 });
    s.acts.push({ do: "call", fn: () => {
      s.swim = true;
      this.splash(s);
    } });
    s.acts.push({ do: "go", path: [{ x: edge.x + Math.round(rand(6, 14)), y: HAUL.y + Math.round(rand(3, 9)) }], speed: 5 });
    s.acts.push({ do: "call", fn: () => this.splash(s) });
    s.acts.push({ do: "fade", to: 0, secs: 0.4 });
    return s;
  }

  private splash(a: Animal): void {
    this.fx.burst(a.x, a.y - 1, 5, 12, { g: 40, drag: 0.3, life: 0.5, calm: true }, ["5", "6"]);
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
    const list = this.animals.filter((a) => !a.hidden).map((a) => ({ a, feet: f.y(Math.round(a.y)), row: f.y(Math.round(a.y)) + a.front }));
    list.sort((p, q) => p.row - q.row);
    for (const { a, feet, row } of list) if (row >= from && row < to) a.draw(g, feet, this.time);
  }
}
