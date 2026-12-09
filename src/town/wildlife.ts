// SPDX-FileCopyrightText: 2026 Tim Teichmann
// SPDX-License-Identifier: AGPL-3.0-only
/**
 * The town's wild animals, who come and go on their own:
 *
 * - Now and then by day, a duck leads her ducklings along the lower lane,
 *   down the path to the beach and out to sea, where they paddle away.
 * - A seal swims up to the clam flats, hauls out on the sand and lazes
 *   about a while: looks round, rolls over, barks; then slips back in.
 * - At dusk bats come out of the bell tower and flit round it till dawn.
 * - At night an owl sits on the orchard gate, blinking and looking round,
 *   and a hedgehog snuffles along the lane in front of the garden.
 * - On summer nights fireflies blink over the meadows.
 *
 * Each only comes once it has been bought at the notice board (see
 * core/animals.ts).
 *
 * Each is an Animal (animal.ts) on a queue of small actions; a tap makes one
 * hop and call. Ambient motion steps on the town's calm clock. Purely
 * visual: Math.random, no game state.
 */
import { audio } from "../engine/audio";
import { Particles, chance, pickOne, rand } from "../engine/fx";
import type { Gfx } from "../engine/gfx";
import { getSprite } from "../engine/sprites";
import { Animal, FLAT, STREETS, type Gait, type Ground, type Pt } from "./animal";
import { PLACEMENTS, type TownFrame } from "./layout";
import type { Season } from "../core/seasons";
import { SHORE_Y } from "./scenery";
import "./wildArt";

const DUCK: Gait = { prefix: "duck", rest: "stand", halt: "stand", walk: ["walk_a", "walk_b"], stride: 3, swim: "swim", voice: ["quack", 0] };
const DUCKLING: Gait = { prefix: "duckling", rest: "stand", halt: "stand", walk: ["walk_a", "walk_b"], stride: 2, swim: "swim", voice: ["peep", 0] };
const SEAL: Gait = { prefix: "seal", rest: "lie", halt: "lie", walk: ["hump", "lie"], stride: 4, swim: "swim", call: "bark", voice: ["arf", 0] };
/** The clam flats' sandbar, and the strip along its front edge where the seal lies (feet rows, base frame). */
const FLATS = PLACEMENTS.find((p) => p.id === "clams")!;
const HAUL = { x0: FLATS.x + 10, x1: FLATS.x + 24, y: FLATS.y + FLATS.art.h - 3 };
const OWL: Gait = { prefix: "owl", rest: "sit", halt: "sit", walk: ["sit", "sit"], stride: 4, call: "hoot", voice: ["hoot", 0] };
const HOG: Gait = { prefix: "hog", rest: "walk_a", halt: "walk_a", walk: ["walk_a", "walk_b"], stride: 2, voice: ["snuffle", 0] };
/** The owl's perch: the right end of the orchard gate's crossbar (feet, base frame). */
const GATE = PLACEMENTS.find((p) => p.id === "orchard")!;
const PERCH = { x: GATE.x + 26, y: GATE.y + 9 };
/** The bell tower, whose spire the bats circle: across from its middle, and down from its top on screen. */
const TOWER = PLACEMENTS.find((p) => p.id === "belltower")!;
const BELFRY = { x: TOWER.x + TOWER.art.w / 2, y: 8 };
/** The hedgehog's beat: the upper lane in front of the garden, and its way in under the gate (feet, base frame). */
const GARDEN = PLACEMENTS.find((p) => p.id === "garden")!;
const BEAT = { x0: GARDEN.x - 16, x1: GARDEN.x + GARDEN.art.w + 14, y0: STREETS[0] - 4, y1: STREETS[0] + 4 };
const HOG_DOOR = { x: GARDEN.x + GARDEN.art.w / 2, y: GARDEN.y + GARDEN.art.h + 1 };
/**
 * Meadows the fireflies keep to, as [x0, y0, x1, y1] in the base frame;
 * each within one row of the map, so none drifts across a gap that tall
 * screens open between the rows (TownFrame).
 */
const MEADOWS: [number, number, number, number][] = [[2, 112, 46, 124], [144, 111, 176, 118], [50, 112, 60, 156], [60, 162, 80, 173], [92, 164, 138, 173]];

interface Bat {
  /** Where on its loop round the belfry, and how fast it goes round. */
  a: number;
  speed: number;
  /** The loop's size and a wobble, so no two bats fly the same way. */
  rx: number;
  ry: number;
  wob: number;
  /** 0 while tucked away in the belfry, 1 out flying. */
  out: number;
}

/** Seconds a firefly glows, each time it blinks. */
const GLOW = 1.4;

interface Firefly extends Pt {
  /** Seconds into its glow, its blink's length, and where it drifts. */
  t: number;
  period: number;
  vx: number;
  vy: number;
  life: number;
  meadow: [number, number, number, number];
}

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

interface WildWorld {
  /** 0 = derelict, 1 = waking up, 2 = lively. */
  stage: number;
  /** 0 by day, 1 at full night. */
  night: number;
  /** Raining: the fireflies stay down. */
  wet?: boolean;
  season: Season;
  /** The animal has come (core/animals.ts); without it, all have once the town wakes up (stage 1). */
  has?: (id: string) => boolean;
}

/** Whether animal `id` has come. */
const has = (w: WildWorld, id: string) => (w.has ? w.has(id) : w.stage >= 1);

export class Wildlife {
  private family: Family | null = null;
  /** Seconds until the ducks come by again. */
  private duckT = rand(15, 40);
  private seal: Animal | null = null;
  /** Seconds until the seal comes by again. */
  private sealT = rand(20, 60);
  private bats: Bat[] = Array.from({ length: 3 }, () => ({ a: rand(0, Math.PI * 2), speed: rand(1.4, 2.2) * (chance(0.5) ? 1 : -1), rx: rand(12, 22), ry: rand(5, 10), wob: rand(0, 10), out: 0 }));
  readonly owl: Animal;
  readonly hog: Animal;
  private fireflies: Firefly[] = [];
  private time = 0;
  readonly fx = new Particles(true);

  /**
   * `bounds`: the screen's edges in map coordinates, for coming and going.
   * `ground`: how base-frame rows map to the screen (the TownFrame), for
   * walking across the gaps between the rows and placing the particles.
   */
  constructor(private bounds: () => { left: number; right: number }, private ground: () => Ground = () => FLAT) {
    this.owl = new Animal("owl", OWL, PERCH);
    this.owl.alpha = 0;
    this.owl.dir = -1;
    // On its perch, in front of the gate it sits on.
    this.owl.front = GATE.art.h;
    this.hog = new Animal("hog", HOG, HOG_DOOR);
    this.hog.alpha = 0;
    this.hog.acts.push({ do: "away", secs: Infinity });
  }

  /** The screen row of base-frame row `y`, where the particles go. */
  private row(y: number): number {
    return this.ground().ground(y);
  }

  private get animals(): Animal[] {
    const f = this.family;
    const night = [this.owl, this.hog].filter((a) => a.alpha > 0 && !a.hidden);
    return [...(f ? [f.duck, ...f.ducklings] : []), ...(this.seal ? [this.seal] : []), ...night];
  }

  /** Ambient life, one calm step `dt`. */
  step(dt: number, w: WildWorld): void {
    this.time += dt;
    this.ducks(dt, w);
    this.sealStep(dt, w);
    this.batsStep(dt, w);
    this.owlStep(dt, w);
    this.hogStep(dt, w);
    this.firefliesStep(dt, w);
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
      if (!has(w, "ducks") || w.night > 0.3 || (this.duckT -= dt) > 0) return;
      this.duckT = rand(60, 150);
      this.family = this.newFamily();
      return;
    }
    const { duck, ducklings, trail } = f;
    duck.step(dt, this.ground());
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
    // Into the sea either side of the pier, clear of its piles and of whatever else stands in the water there (the breakwater).
    const water = this.ground().water ?? [];
    const wet = (x: number) => water.some((b) => x >= b.x0 - 4 && x <= b.x1 + 4 && WATER + 2 >= b.y0 && WATER + 2 <= b.y1);
    const west = () => Math.round(rand(20, 46));
    const east = () => Math.round(rand(136, 160));
    let x = chance(0.5) ? west() : east();
    if (wet(x < 90 ? x - 4 : x + 4)) x = x < 90 ? east() : west();
    const beach = { x, y: STREETS[2] + Math.round(rand(-1, 2)) };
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
      if (!has(w, "seal") || (this.sealT -= dt) > 0) return;
      this.sealT = rand(50, 120);
      this.seal = this.newSeal();
      return;
    }
    s.step(dt, this.ground());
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
    this.fx.burst(a.x, this.row(a.y) - 1, 5, 12, { g: 40, drag: 0.3, life: 0.5, calm: true }, ["5", "6"]);
  }

  // ---- the night ----

  /** Out at dusk one by one, round and round the belfry, and back in at dawn. */
  private batsStep(dt: number, w: WildWorld): void {
    this.bats.forEach((b, i) => {
      const want = has(w, "bats") && w.night > 0.3 + i * 0.12 ? 1 : 0;
      b.out = Math.max(0, Math.min(1, b.out + Math.sign(want - b.out) * dt * 0.4));
      b.a += b.speed * dt;
      b.wob += dt;
    });
  }

  /** A bat's place, x on the map and y below the tower's top on screen: out along its loop, flitting a little. */
  private batAt(b: Bat): Pt {
    const k = b.out;
    return {
      x: BELFRY.x + k * (Math.cos(b.a) * b.rx + Math.sin(b.wob * 5.3) * 2),
      y: BELFRY.y + k * (Math.sin(b.a * 2) * b.ry * 0.5 - b.ry * 0.4 + Math.sin(b.wob * 7.1) * 1.5),
    };
  }

  /** On the gate from nightfall: it blinks, looks round, hoots now and then; gone by morning. */
  private owlStep(dt: number, w: WildWorld): void {
    const o = this.owl;
    const want = has(w, "owl") && w.night > 0.55 ? 1 : 0;
    o.alpha = Math.max(0, Math.min(1, o.alpha + Math.sign(want - o.alpha) * dt * 0.8));
    if (!o.alpha) return o.stop();
    o.step(dt, this.ground());
    if (o.busy) return;
    const r = Math.random();
    if (r < 0.55) o.pose("sit", rand(1.5, 4));
    else if (r < 0.75) o.pose("blink", 0.25);
    else if (r < 0.93) o.pose("look", rand(1, 2.5));
    else o.pose("hoot", rand(0.8, 1.2));
  }

  /** Out from under the garden gate at night, snuffling along the lane; home at dawn. */
  private hogStep(dt: number, w: WildWorld): void {
    const h = this.hog;
    h.step(dt, this.ground());
    const night = has(w, "hedgehog") && w.night > 0.6;
    if (h.hidden) {
      // Out a while after nightfall.
      if (!night || !chance(dt * 0.15)) return;
      h.stop();
      Object.assign(h, HOG_DOOR);
      h.alpha = 0;
      h.acts.push({ do: "fade", to: 1, secs: 0.6 });
      return;
    }
    if (!night && h.alpha === 1 && h.acts[0]?.do !== "fade" && !h.acts.some((a) => a.do === "away")) {
      h.stop();
      h.acts.push({ do: "go", path: [HOG_DOOR], speed: 6 });
      h.acts.push({ do: "fade", to: 0, secs: 0.6 });
      h.acts.push({ do: "away", secs: Infinity });
      return;
    }
    if (h.busy) return;
    const r = Math.random();
    if (r < 0.55) {
      const x = Math.round(Math.max(BEAT.x0, Math.min(BEAT.x1, h.x + rand(-26, 26))));
      const y = Math.round(rand(BEAT.y0, BEAT.y1));
      h.acts.push({ do: "go", path: [{ x, y }], speed: rand(4, 6) });
    } else if (r < 0.9) h.pose("sniff", rand(1, 3));
    else h.pose("walk_a", rand(1, 2));
  }

  /** Summer nights: a dozen fireflies over the meadows, each blinking on its own beat. */
  private firefliesStep(dt: number, w: WildWorld): void {
    const want = w.season === "summer" && has(w, "fireflies") && w.night > 0.4 && !w.wet ? 14 : 0;
    for (const f of this.fireflies) {
      f.t += dt;
      f.life -= dt;
      f.x += (f.vx + Math.sin(f.t * 0.9) * 1.5) * dt;
      f.y += (f.vy + Math.cos(f.t * 1.3) * 1) * dt;
      const [x0, y0, x1, y1] = f.meadow;
      f.x = Math.max(x0, Math.min(x1, f.x));
      f.y = Math.max(y0, Math.min(y1, f.y));
    }
    this.fireflies = this.fireflies.filter((f) => f.life > 0 && (want > 0 || f.t % f.period > GLOW));
    if (this.fireflies.length < want && chance(dt * 2)) {
      const meadow = pickOne(MEADOWS);
      const [x0, y0, x1, y1] = meadow;
      this.fireflies.push({ x: rand(x0, x1), y: rand(y0, y1), t: 0, period: rand(2.2, 4), vx: rand(-2, 2), vy: rand(-1, 1), life: rand(20, 40), meadow });
    }
  }

  /**
   * What shows through the night's shade (drawn over it): the bats as dark
   * shapes against the dark, the owl's lamplight eyes, the fireflies' glow.
   */
  drawNight(g: Gfx, f: TownFrame, night: number): void {
    for (const b of this.bats) {
      if (b.out <= 0) continue;
      const p = this.batAt(b);
      const up = Math.floor(b.wob * 12) % 2 === 0;
      g.sprite(up ? "bat_a" : "bat_b", Math.round(p.x) - 3, f.y(TOWER.y) + Math.round(p.y) - 2, { alpha: Math.min(1, b.out * 2) });
    }
    const o = this.owl;
    if (o.alpha > 0 && night > 0) {
      const [pose, lift] = o.look(this.time);
      const s = getSprite(o.sprite(pose));
      const eyes = pose === "sit" || pose === "hoot" ? [1, 6] : pose === "look" ? [2, 5] : [];
      const top = Math.round(f.ground(o.y)) - s.h + 1 - lift;
      const x = Math.round(o.x - s.w / 2);
      for (const e of eyes) {
        const ex = o.dir < 0 ? s.w - 1 - e : e;
        g.pixel(x + ex, top + 3, "g");
        g.rectA(x + ex - 1, top + 2, 3, 3, "g", 0.18 * night * o.alpha);
      }
    }
    for (const fl of this.fireflies) {
      const beat = fl.t % fl.period;
      if (beat > GLOW) continue;
      const k = Math.sin((beat / GLOW) * Math.PI);
      const x = Math.round(fl.x);
      const y = Math.round(f.ground(fl.y));
      g.ellipse(x, y, 3, 2, "q", 0.22 * k * night);
      if (k > 0.5) {
        g.rectA(x - 1, y, 3, 1, "q", 0.35 * k * night);
        g.rectA(x, y - 1, 1, 3, "q", 0.35 * k * night);
      }
      if (k > 0.25) g.pixel(x, y, k > 0.6 ? "6" : "q");
    }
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
    if (hit === this.owl) hit.call = 1.1;
    if (hit === this.hog && !hit.acts.some((a) => a.do === "away")) {
      // Curls up in a prickly ball till it feels safe again.
      hit.hop = -1;
      hit.acts.unshift({ do: "pose", pose: "ball", secs: rand(2, 3.5) });
      hit.t = 0;
    }
    return true;
  }

  // ---- drawing ----

  /** Only the animals whose feet stand on screen rows `from` <= y < `to` (see Pets.drawRows). */
  drawRows(g: Gfx, f: TownFrame, from: number, to: number): void {
    const list = this.animals.filter((a) => !a.hidden).map((a) => {
      const feet = Math.round(f.ground(a.y));
      return { a, feet, row: feet + a.front };
    });
    list.sort((p, q) => p.row - q.row);
    for (const { a, feet, row } of list) if (row >= from && row < to) a.draw(g, feet, this.time);
  }
}
