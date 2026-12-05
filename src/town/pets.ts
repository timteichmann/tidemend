// SPDX-FileCopyrightText: 2026 Tim Teichmann
// SPDX-License-Identifier: AGPL-3.0-only
/**
 * The town's dog and cats, going about their day.
 *
 * The dog trots along the lanes from door to door: it sniffs at each one, sits
 * and wags, scratches an ear, now and then dashes down to the beach to dig, or
 * wanders off the edge of the map and comes back along another lane. At night
 * it curls up by the Workshop door. Now and then it herds the croft's sheep
 * into a bunch and sits back, pleased with itself.
 *
 * Once the town wakes up (stage 1), cats come out of the restored buildings
 * now and then: two chase each other, pounce and tumble about on a lane, or
 * one comes out for a nap in the sun. If the dog trots by, they bolt.
 *
 * Every animal runs a queue of small actions (animal.ts), refilled by a
 * little plan when it runs empty. Ambient
 * motion steps on the town's calm clock; a tap makes one hop and bark or meow
 * at the full frame rate. Purely visual: Math.random, no game state.
 */
import { audio } from "../engine/audio";
import { Particles, chance, pickOne, rand } from "../engine/fx";
import type { Gfx } from "../engine/gfx";
import type { PaletteKey } from "../engine/palette";
import { Animal, DOORS, MAP_X, RUN, STREETS, TROT, clampX, streetOf, type Door, type Gait } from "./animal";
import type { TownFrame } from "./layout";
import type { Flock } from "./flock";
import { Hens } from "./hens";
import { COATS, type Coat } from "./petArt";

const DOG: Gait = { prefix: "dog", rest: "stand", halt: "stand", walk: ["stand", "walk"], stride: 3, run: ["run_a", "run_b"], runStride: 5, call: "bark", voice: ["woof", 0] };
const cat = (coat: Coat): Gait => ({
  prefix: `cat_${coat}`, rest: "sit_a", halt: "walk_a", walk: ["walk_a", "walk_b"], stride: 3, run: ["run_a", "run_b"], runStride: 5,
  voice: ["meow", coat === "ginger" ? 2 : 0],
});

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
  /** The croft's sheep, once it is restored. */
  flock?: Flock;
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
  /** The croft's hens, who scatter from the dog. */
  readonly hens = new Hens(this.fx);

  /** Screen edges in map coordinates, for going off and coming back. */
  constructor(private bounds: () => { left: number; right: number }) {
    const d = pickOne(DOORS.filter((d) => d.street > 0));
    this.dog = new Animal("dog", DOG, { x: d.x + rand(-20, 20), y: STREETS[d.street]! });
  }

  private get animals(): Animal[] {
    return [this.dog, ...(this.outing?.cats ?? []), ...this.hens.shown];
  }

  private doors(): Door[] {
    return DOORS.filter((d) => this.world.restored(d.id));
  }

  /** Ambient life, one calm step `dt`. */
  step(dt: number, world: PetsWorld): void {
    this.world = world;
    this.time += dt;
    for (const a of [this.dog, ...(this.outing?.cats ?? [])]) a.step(dt);
    if (!this.dog.busy) this.planDog();
    this.dogStep(dt);
    this.catsStep(dt);
    this.hens.step(dt, { restored: world.restored("croft"), night: world.night, dog: this.dog });
    this.fx.update(dt, this.time);
  }

  /** Hops and calls from taps, at the full frame rate. */
  update(dt: number): void {
    for (const a of this.animals) a.update(dt);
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
    if (this.world.flock && chance(0.08)) return this.herd(this.world.flock);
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

  /**
   * Off to the croft's field: a run at the sheep, a sweep round behind them
   * and back while they bunch up, then a sit, wagging, to admire the work.
   */
  private herd(flock: Flock): void {
    const d = this.dog;
    const lane = STREETS[0];
    d.goTo({ x: 46, y: lane }, TROT);
    d.pose("stand", rand(0.5, 1));
    const sweep = (x: number, y: number) => {
      d.acts.push({ do: "call", fn: () => {
        if (flock.herd(d.x, d.y)) d.call = 0.5;
      } });
      d.acts.push({ do: "go", path: [{ x, y }], speed: RUN });
    };
    sweep(38, lane + 10);
    sweep(32, lane + 20);
    sweep(40, lane + 13);
    sweep(34, lane + 9);
    d.acts.push({ do: "call", fn: () => (d.dir = -1) });
    d.pose("sit", rand(3, 5), 4);
    d.pose("stand", rand(0.4, 0.8));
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
      const c = new Animal(coat, cat(coat), { x: door.x + (i ? 4 : -2), y: door.y });
      c.alpha = 0;
      c.dir = chance(0.5) ? 1 : -1;
      c.acts.push({ do: "pose", pose: "sit_a", secs: i * 0.6 }, { do: "fade", to: 1, secs: 0.5 });
      return c;
    });
    const o: Outing = { cats, door, kind, rounds: kind === "play" ? Math.floor(rand(2, 5)) : 0, landed: false, fled: false };
    this.outing = o;
    const spot = (dx: number) => ({ x: clampX(door.x + dx), y: street + Math.round(rand(-1, 2)) });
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
    const p = { x: clampX(runner.x + dx), y: street + Math.round(rand(-1, 2)) };
    const side = Math.sign(p.x - chaser.x) || 1;
    runner.acts.push(
      { do: "go", path: [p], speed: RUN + 4 },
      { do: "pose", pose: "roll", secs: 0.6, wag: 3, until: () => o.landed },
      { do: "pose", pose: "roll", secs: 0.9, wag: 7 },
    );
    runner.pose("sit", rand(0.4, 1.2), 1.5);
    const stalk = { x: clampX(p.x - side * 13), y: p.y };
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

  // ---- taps ----

  /** The animal under map point (x, y), nearest first, if any. */
  at(x: number, y: number, f: TownFrame): Animal | undefined {
    return this.animals.filter((a) => a.hit(x, y, f, this.time)).sort((a, b) => b.y - a.y)[0];
  }

  /** The animal under map point (x, y), told to hop and bark or meow. Whether there was one. */
  tap(x: number, y: number, f: TownFrame): boolean {
    const hit = this.at(x, y, f);
    if (!hit) return false;
    hit.hop = 0;
    hit.call = 0.5;
    const [voice, level] = hit.gait.voice!;
    audio.sfx(voice, level);
    if (this.hens.birds.includes(hit)) {
      this.hens.tapped(hit);
      return true;
    }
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
    for (const { a, feet } of list) if (feet >= from && feet < to) a.draw(g, feet, this.time);
  }
}
