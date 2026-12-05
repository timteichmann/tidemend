// SPDX-FileCopyrightText: 2026 Tim Teichmann
// SPDX-License-Identifier: AGPL-3.0-only
/**
 * The town's dog and cats, going about their day.
 *
 * The dog trots along the lanes from door to door: it sniffs at each one, sits
 * and wags, scratches an ear, now and then dashes down to the beach to dig, or
 * wanders off the edge of the map and comes back along another lane. At night
 * it curls up by the Workshop door.
 *
 * Once the town wakes up (stage 1), cats come out of the restored buildings
 * now and then: two chase each other, pounce and tumble about on a lane, or
 * one comes out for a nap in the sun. If the dog trots by, they bolt.
 *
 * Every animal runs a queue of small actions (walk a path, hold a pose, leap,
 * fade in or out), refilled by a little plan when it runs empty. Ambient
 * motion steps on the town's calm clock; a tap makes one hop and bark or meow
 * at the full frame rate. Purely visual: Math.random, no game state.
 */
import { audio } from "../engine/audio";
import { Particles, chance, pickOne, rand } from "../engine/fx";
import type { Gfx } from "../engine/gfx";
import type { PaletteKey } from "../engine/palette";
import { getSprite } from "../engine/sprites";
import { PLACEMENTS, type TownFrame } from "./layout";
import { COATS, type Coat } from "./petArt";

interface Pt {
  x: number;
  y: number;
}

/** The rows the animals walk along (base frame): the upper lane, the lower lane and the beach. */
const STREETS = [103, 168, 220] as const;
/** Where they cross from one street to the next: past the notice board, and down the path to the beach. */
const LINKS = [116, 89] as const;
/** The design area the cats stay within. */
const MAP_X = [6, 174] as const;

function streetOf(y: number): number {
  return y < 135 ? 0 : y < 194 ? 1 : 2;
}

/** Where to stand at each building's door (in front of it), and which street that's on. */
interface Door extends Pt {
  id: string;
  street: number;
}
const DOORS: Door[] = PLACEMENTS.filter((p) => p.art.style !== "pier" && p.art.style !== "flats").map((p) => {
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
    pts.push({ x: link, y: STREETS[s]! }, { x: link, y: STREETS[next]! });
  }
  pts.push({ x: to.x, y: STREETS[b]! }, to);
  return pts.filter((p, i) => i === 0 ? p.x !== from.x || p.y !== from.y : p.x !== pts[i - 1]!.x || p.y !== pts[i - 1]!.y);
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

/** Speeds in pixels per second. */
const TROT = 16;
const RUN = 34;
const HOP = 0.4;

class Animal {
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

  constructor(readonly kind: "dog" | Coat, at: Pt) {
    this.x = at.x;
    this.y = at.y;
    this.rest = kind === "dog" ? "stand" : "sit_a";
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
    return this.kind === "dog" ? `dog_${pose}` : `cat_${this.kind}_${pose}`;
  }

  /** Walk to `to` along the streets. */
  goTo(to: Pt, speed = TROT): void {
    this.acts.push({ do: "go", path: route(this.last(), to), speed });
  }

  /** Where the queued actions leave the animal. */
  private last(): Pt {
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

  /** One calm step `dt`. */
  step(dt: number): void {
    const a = this.acts[0];
    if (!a) return;
    this.t += dt;
    switch (a.do) {
      case "go": {
        let move = a.speed * dt;
        while (move > 0 && a.path.length) {
          const p = a.path[0]!;
          const dx = p.x - this.x;
          const dy = p.y - this.y;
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
            this.y += (dy / d) * move;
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

  private next(): void {
    const a = this.acts.shift();
    this.t = 0;
    if (a?.do === "pose") this.rest = a.wag ? `${a.pose}_a` : a.pose;
    else if (a?.do === "go" || a?.do === "leap") this.rest = this.kind === "dog" ? "stand" : "walk_a";
  }

  /** The pose to draw now, and how high it is off the ground. */
  look(time: number): [string, number] {
    const a = this.acts[0];
    if (this.call > 0 && this.kind === "dog" && !this.sleeping) return ["bark", this.lift()];
    if (!a) return [this.rest, this.lift()];
    switch (a.do) {
      case "go": {
        if (a.speed >= RUN - 4) return [Math.floor(this.dist / 5) % 2 ? "run_b" : "run_a", this.lift()];
        if (this.kind === "dog") return [Math.floor(this.dist / 3) % 2 ? "walk" : "stand", this.lift()];
        return [Math.floor(this.dist / 3) % 2 ? "walk_b" : "walk_a", this.lift()];
      }
      case "pose": {
        if (!a.wag) return [a.pose, this.lift()];
        return [`${a.pose}_${Math.floor((time + this.phase) * a.wag) % 2 ? "b" : "a"}`, this.lift()];
      }
      case "leap": {
        const p = Math.min(1, this.t / a.secs);
        return [p < 0.5 ? "run_a" : "run_b", Math.round(Math.sin(p * Math.PI) * 6)];
      }
      default:
        return [this.rest, this.lift()];
    }
  }

  private lift(): number {
    return this.hop >= 0 ? Math.round(Math.sin((this.hop / HOP) * Math.PI) * 3) : 0;
  }
}

/** Two cats at play, or one out for a nap. */
interface Outing {
  cats: Animal[];
  /** The door they came out of and go back into. */
  door: Door;
  kind: "play" | "nap";
  rounds: number;
  /** The pouncer has landed, this round. */
  landed: boolean;
  /** They've bolted from the dog. */
  fled: boolean;
}

export interface PetsWorld {
  /** Restored buildings, whose doors the animals visit. */
  restored: (id: string) => boolean;
  /** 0 = derelict, 1 = waking up, 2 = lively. */
  stage: number;
  /** 0 by day, 1 at full night (daylight.ts). */
  night: number;
}

export class Pets {
  readonly dog: Animal;
  private outing: Outing | null = null;
  /** Seconds until cats come out again. */
  private catT = rand(4, 12);
  private time = 0;
  /** Sand from the dog's digging, fur from a tumble, the sleepers' z's. */
  readonly fx = new Particles(true);
  private world: PetsWorld = { restored: () => false, stage: 0, night: 0 };

  /** Screen edges in map coordinates, for going off and coming back. */
  constructor(private bounds: () => { left: number; right: number }) {
    const d = pickOne(DOORS.filter((d) => d.street > 0));
    this.dog = new Animal("dog", { x: d.x + rand(-20, 20), y: STREETS[d.street]! });
  }

  private get animals(): Animal[] {
    return this.outing ? [this.dog, ...this.outing.cats] : [this.dog];
  }

  private doors(): Door[] {
    return DOORS.filter((d) => this.world.restored(d.id));
  }

  /** Ambient life, one calm step `dt`. */
  step(dt: number, world: PetsWorld): void {
    this.world = world;
    this.time += dt;
    for (const a of this.animals) a.step(dt);
    if (!this.dog.busy) this.planDog();
    this.dogStep(dt);
    this.catsStep(dt);
    this.fx.update(dt, this.time);
  }

  /** Hops and calls from taps, at the full frame rate. */
  update(dt: number): void {
    for (const a of this.animals) {
      if (a.hop >= 0 && (a.hop += dt) >= HOP) a.hop = -1;
      a.call = Math.max(0, a.call - dt);
    }
  }

  // ---- the dog ----

  private planDog(): void {
    const d = this.dog;
    const doors = this.doors();
    if (this.world.night > 0.5) {
      // Bedtime, by the Workshop door.
      const bed = DOORS.find((x) => x.id === "workshop")!;
      d.goTo({ x: bed.x + 9, y: bed.y + 1 });
      d.pose("sniff", 1);
      d.acts.push({ do: "pose", pose: "sleep", secs: 3, until: () => this.world.night <= 0.5 });
      d.pose("lie", rand(1.5, 3));
      d.pose("scratch", rand(0.8, 1.4), 8);
      return;
    }
    const r = Math.random();
    const visits = doors.filter((x) => Math.abs(x.x - d.x) > 4 || x.street !== streetOf(d.y));
    if (r < 0.58 && visits.length) {
      // Off to visit a neighbour: sniff at the door, sit and wag.
      const door = pickOne(visits);
      d.goTo({ x: door.x + Math.round(rand(-3, 3)), y: door.y + 1 }, chance(0.25) ? RUN : TROT);
      d.pose("sniff", rand(1.2, 2.6));
      d.pose("sit", rand(2, 5), 4);
      if (chance(0.35)) d.pose("scratch", rand(0.8, 1.6), 8);
      d.pose("stand", rand(0.3, 1));
    } else if (r < 0.72) {
      // A dash down to the beach to dig.
      const to = { x: Math.round(rand(MAP_X[0] + 8, MAP_X[1] - 8)), y: STREETS[2] + Math.round(rand(-1, 2)) };
      d.goTo(to, streetOf(d.y) === 2 ? RUN : TROT);
      d.pose("sniff", rand(0.6, 1.2));
      d.acts.push({ do: "pose", pose: "dig", secs: rand(2, 3.5), wag: 6 });
      d.pose("sit", rand(1.5, 3), 4);
    } else if (r < 0.84) {
      // A rest, right where it is.
      d.pose("lie", rand(4, 9));
      d.pose("stand", rand(0.3, 0.8));
    } else {
      // Off along the lane and away for a while; back along another one.
      const { left, right } = this.bounds();
      const edge = d.x - left < right - d.x ? left - 12 : right + 12;
      d.goTo({ x: edge, y: STREETS[streetOf(d.y)]! });
      d.acts.push({ do: "away", secs: rand(8, 25) });
      d.acts.push({ do: "call", fn: () => {
        const b = this.bounds();
        const back = chance(0.5);
        d.x = back ? b.left - 12 : b.right + 12;
        d.y = STREETS[Math.floor(rand(0, 2.99))]!;
        d.dir = back ? 1 : -1;
      } });
    }
  }

  /** Sand flying from the digging, z's over the sleeper. */
  private dogStep(dt: number): void {
    const d = this.dog;
    const a = d.acts[0];
    if (a?.do === "pose" && a.pose === "dig" && chance(dt * 7)) {
      this.fx.add({ x: d.x - d.dir * 3, y: d.y - 2, vx: -d.dir * rand(14, 26), vy: rand(-26, -14), g: 80, drag: 0.4, life: rand(0.5, 0.8), color: pickOne<PaletteKey>(["e", "d", "f"]), calm: true });
    }
    if (d.sleeping) this.snore(d, dt);
  }

  private snore(a: Animal, dt: number): void {
    if (!chance(dt * 0.5)) return;
    this.fx.add({ x: a.x + a.dir * 3, y: a.y - 9, vx: a.dir * 1.5, vy: -3.5, windy: 2, life: 2.2, sprite: "pet_z", calm: true });
  }

  // ---- the cats ----

  private catsStep(dt: number): void {
    const o = this.outing;
    if (o) {
      if (o.kind === "play" && !o.fled) this.watchForDog(o);
      if (o.cats.every((c) => !c.busy)) {
        if (o.kind === "play" && !o.fled && o.rounds > 0) this.round(o);
        else this.outing = null;
      }
      for (const c of o.cats) if (c.sleeping) this.snore(c, dt);
      return;
    }
    if (this.world.stage < 1 || (this.catT -= dt) > 0) return;
    this.catT = rand(10, 28);
    const doors = this.doors().filter((d) => d.street < 2 || chance(0.4));
    if (!doors.length) return;
    this.goOut(pickOne(doors), chance(0.65) ? "play" : "nap");
  }

  /** Cats come out of a door, play or nap a while, and go back in. */
  private goOut(door: Door, kind: Outing["kind"]): void {
    const coats = Math.random() < 0.5 ? (["ginger", "grey"] as const) : (["grey", "ginger"] as const);
    const street = STREETS[door.street]!;
    const cats = (kind === "play" ? coats : coats.slice(0, 1)).map((coat, i) => {
      const c = new Animal(coat, { x: door.x + (i ? 4 : -2), y: door.y });
      c.alpha = 0;
      c.dir = chance(0.5) ? 1 : -1;
      c.acts.push({ do: "pose", pose: "sit_a", secs: i * 0.6 }, { do: "fade", to: 1, secs: 0.5 });
      return c;
    });
    const o: Outing = { cats, door, kind, rounds: kind === "play" ? Math.floor(rand(2, 5)) : 0, landed: false, fled: false };
    this.outing = o;
    const spot = (dx: number) => ({ x: this.clampX(door.x + dx), y: street + Math.round(rand(-1, 2)) });
    if (kind === "play") {
      cats.forEach((c, i) => c.goTo(spot((i ? 1 : -1) * rand(4, 10))));
      cats[0]!.pose("sit", rand(0.6, 1.4), 1.5);
      cats[1]!.pose("sit", rand(0.6, 1.4), 1.5);
    } else {
      // Out into the sun, a stretch and a long nap; then a wash and back in.
      const [c] = cats as [Animal];
      c.goTo(spot(rand(-18, 18)));
      c.pose("crouch", 0.8);
      c.pose("sleep", rand(18, 40));
      c.pose("sit_a", rand(1, 2));
      c.pose("groom", rand(2, 4));
      this.home(c, o);
    }
  }

  /** One round of chase: the runner dashes off and rolls about; the chaser stalks, pounces, and they tumble. */
  private round(o: Outing): void {
    o.rounds--;
    o.landed = false;
    const [chaser, runner] = (o.rounds % 2 ? o.cats : [...o.cats].reverse()) as [Animal, Animal];
    const street = STREETS[o.door.street]!;
    const dx = (chance(0.5) ? 1 : -1) * rand(16, 34);
    const p = { x: this.clampX(runner.x + dx), y: street + Math.round(rand(-1, 2)) };
    const side = Math.sign(p.x - chaser.x) || 1;
    runner.acts.push(
      { do: "go", path: [p], speed: RUN + 4 },
      { do: "pose", pose: "roll", secs: 0.6, wag: 3, until: () => o.landed },
      { do: "pose", pose: "roll", secs: 0.9, wag: 7 },
    );
    runner.pose("sit", rand(0.4, 1.2), 1.5);
    const stalk = { x: this.clampX(p.x - side * 13), y: p.y };
    chaser.acts.push(
      { do: "pose", pose: "crouch", secs: 0.4 },
      { do: "go", path: [stalk], speed: RUN - 4 },
      { do: "pose", pose: "crouch", secs: rand(0.6, 1.4), until: () => runner.acts[0]?.do !== "go" },
      { do: "leap", to: { x: p.x - side * 2, y: p.y }, secs: 0.45 },
      { do: "call", fn: () => {
        o.landed = true;
        this.fx.burst(p.x, p.y - 3, 6, 16, { g: 40, drag: 0.2, life: 0.5, calm: true }, [COATS[chaser.kind as Coat].B, COATS[runner.kind as Coat].B, "e"]);
      } },
      { do: "pose", pose: "roll", secs: 0.9, wag: 7 },
    );
    chaser.pose("sit", rand(0.4, 1.2), 1.5);
    if (o.rounds > 0) return;
    // Done playing: a wash, and back indoors.
    chaser.pose("groom", rand(1.5, 3));
    runner.pose("sit_a", rand(1, 2.5));
    for (const c of o.cats) this.home(c, o);
  }

  private home(c: Animal, o: Outing): void {
    c.goTo({ x: o.door.x, y: o.door.y });
    c.acts.push({ do: "fade", to: 0, secs: 0.5 });
  }

  /** The dog trots up to cats at play: they bolt off the map, and it gives chase a little way. */
  private watchForDog(o: Outing): void {
    const d = this.dog;
    if (d.hidden || d.sleeping || streetOf(d.y) !== o.door.street || Math.abs(d.y - STREETS[o.door.street]!) > 4) return;
    const mid = o.cats.reduce((s, c) => s + c.x, 0) / o.cats.length;
    if (Math.abs(d.x - mid) > 26 || o.cats.some((c) => c.alpha < 1)) return;
    o.fled = true;
    const { left, right } = this.bounds();
    const away = mid >= d.x ? 1 : -1;
    for (const c of o.cats) {
      c.acts = [];
      c.t = 0;
      c.hop = 0;
      c.goTo({ x: away > 0 ? right + 14 : left - 14, y: c.y }, RUN + 10 + rand(-3, 3));
    }
    d.acts = [];
    d.t = 0;
    d.dir = away;
    d.call = 0.5;
    d.pose("stand", 0.5);
    d.goTo({ x: d.x + away * 40, y: STREETS[o.door.street]! }, RUN);
    d.pose("sit", rand(2, 4), 4);
  }

  private clampX(x: number): number {
    return Math.round(Math.max(MAP_X[0], Math.min(MAP_X[1], x)));
  }

  // ---- taps ----

  /** The animal under map point (x, y), nearest first, if any. */
  at(x: number, y: number, f: TownFrame): Animal | undefined {
    return this.animals
      .filter((a) => !a.hidden && a.alpha > 0.5)
      .filter((a) => {
        const s = getSprite(a.sprite(a.look(this.time)[0]));
        const feet = f.y(Math.round(a.y));
        return Math.abs(x - a.x) <= s.w / 2 + 2 && y >= feet - s.h - 3 && y <= feet + 2;
      })
      .sort((a, b) => b.y - a.y)[0];
  }

  /** The animal under map point (x, y), told to hop and bark or meow. Whether there was one. */
  tap(x: number, y: number, f: TownFrame): boolean {
    const hit = this.at(x, y, f);
    if (!hit) return false;
    hit.hop = 0;
    hit.call = 0.5;
    audio.sfx(hit.kind === "dog" ? "woof" : "meow", hit.kind === "ginger" ? 2 : 0);
    // A sleeper stirs and looks round, then goes back to sleep.
    if (hit.sleeping) {
      hit.acts.unshift({ do: "pose", pose: hit.kind === "dog" ? "lie" : "sit_a", secs: 2.5 });
      hit.t = 0;
    }
    return true;
  }

  // ---- drawing ----

  /**
   * Only the animals whose feet stand on screen rows `from` <= y < `to`, so
   * the scene can tuck them in between the buildings (like the critters).
   */
  drawRows(g: Gfx, f: TownFrame, from: number, to: number): void {
    const list = this.animals.filter((a) => !a.hidden).map((a) => ({ a, feet: f.y(Math.round(a.y)) }));
    list.sort((p, q) => p.feet - q.feet);
    for (const { a, feet } of list) if (feet >= from && feet < to) this.drawOne(g, a, feet);
  }

  private drawOne(g: Gfx, a: Animal, feet: number): void {
    const [pose, lift] = a.look(this.time);
    const name = a.sprite(pose);
    const s = getSprite(name);
    const x = Math.round(a.x - s.w / 2);
    const alpha = a.alpha;
    // A soft shadow back and to the right, and a darker one under the feet.
    g.ellipse(x + s.w / 2 + 1, feet, s.w / 2, 1, "0", 0.2 * alpha);
    if (!lift) g.rectA(x + 2, feet - 1, s.w - 5, 1, "0", 0.12 * alpha);
    g.sprite(name, x, feet - s.h + 1 - lift, { flipX: a.dir < 0, alpha: alpha < 1 ? alpha : undefined });
  }
}
