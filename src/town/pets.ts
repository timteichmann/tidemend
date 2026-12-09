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
 * Now and then by day a gull lands on the market stall, digs a fish out of a
 * crate and makes off with it; if the dog spots it, it races over barking
 * and the gull flies off at once.
 *
 * Each animal only comes once it has been bought at the notice board (see
 * core/animals.ts): the dog, each cat, the hens, the gulls and the sparrow
 * the harbour cat stalks (one of the songbirds).
 *
 * Cats come out of the restored buildings
 * now and then: two chase each other, pounce and tumble about on a lane, or
 * one comes out for a nap in the sun. If the dog trots by, they bolt. Once
 * the harbor pier is mended, a cat sometimes goes down to the end of the pier
 * to watch the water: it may hook a fish out and carry it home, or stalk a
 * sparrow that flies off just as it pounces. And on some nights a cat comes
 * and curls up beside the sleeping dog, and slips away again at dawn.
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
import { Animal, DOORS, FLAT, MAP_X, RUN, STREETS, TROT, clampX, streetOf, type Door, type Gait, type Ground, type Pt } from "./animal";
import { getSprite } from "../engine/sprites";
import { pierTop } from "./dressing";
import { PLACEMENTS, type TownFrame } from "./layout";
import type { Flock } from "./flock";
import { Hens } from "./hens";
import { COATS, type Coat } from "./petArt";

const DOG: Gait = { prefix: "dog", rest: "stand", halt: "stand", walk: ["stand", "walk"], stride: 3, run: ["run_a", "run_b"], runStride: 5, call: "bark", voice: ["woof", 0] };
const cat = (coat: Coat): Gait => ({
  prefix: `cat_${coat}`, rest: "sit_a", halt: "walk_a", walk: ["walk_a", "walk_b"], stride: 3, run: ["run_a", "run_b"], runStride: 5,
  voice: ["meow", coat === "ginger" ? 2 : 0],
});

/** A gull flying (the tap critter's sprites) and landed. */
const GULL_FLY: Gait = { prefix: "cr_gull", rest: "up", halt: "up", walk: ["up", "down"], stride: 5 };
const GULL: Gait = { prefix: "gull", rest: "stand", halt: "stand", walk: ["stand", "stand"], stride: 3, voice: ["squawk", 0] };
/** Where the gull lands: on the market stall's first crate (feet, base frame). */
const MARKET = PLACEMENTS.find((p) => p.id === "market")!;
const STALL = { x: MARKET.x + 8, y: MARKET.y + MARKET.art.h - 16 };
/** Where each pose holds its beak (from the sprite's top left, facing right), for the fish it carries. */
const BEAK: Record<string, [number, number]> = { gull_stand: [10, 2], gull_look: [0, 2], gull_peck_b: [9, 4], cr_gull_up: [10, 4], cr_gull_down: [10, 3] };
/** Where a cat's mouth is in each pose (as BEAK), for the fish it carries home. */
const MOUTH: Record<string, [number, number]> = { walk_a: [12, 5], walk_b: [12, 5], sit_a: [6, 5], sit_b: [6, 5], stand: [12, 5] };

/** The harbor pier's deck, where the harbour cat sits (feet, base frame), and where it jumps down from the sand. */
const PIER = PLACEMENTS.find((p) => p.art.style === "pier")!;
const DECK = { x0: PIER.x + 4, x1: PIER.x + PIER.art.w - 6, y: PIER.y + pierTop(PIER.art) + 1 };
/** Rows the deck's walkers are sorted further down by, to stand in front of the pier. */
const ON_DECK = PIER.art.h - pierTop(PIER.art) + 2;
const SPARROW_FLY: Gait = { prefix: "cr_bird", rest: "up", halt: "up", walk: ["up", "down"], stride: 3 };
const SPARROW: Gait = { prefix: "bird", rest: "stand", halt: "stand", walk: ["stand", "stand"], stride: 3 };

/** A gull after the market's fish. */
interface Raid {
  gull: Animal;
  /** Down on the stall, and not chased off yet. */
  landed: boolean;
  /** Has a fish in its beak. */
  fish: boolean;
  /** The dog has seen it and is on its way. */
  chased: boolean;
}

/** Two cats at play, or one out for a nap. */
interface Outing {
  cats: Animal[];
  /** The door they came out of and go back into. */
  door: Door;
  kind: "play" | "nap" | "harbour" | "truce";
  rounds: number;
  /** The harbour cat's sparrow, and the fish it caught. */
  bird?: Animal;
  fish?: boolean;
  /** The pouncer has landed, this round. */
  landed: boolean;
  /** They've bolted from the dog. */
  fled: boolean;
}

interface PetsWorld {
  /** Restored buildings, whose doors the animals visit. */
  restored: (id: string) => boolean;
  /** 0 = derelict, 1 = waking up, 2 = lively. */
  stage: number;
  /** 0 by day, 1 at full night (daylight.ts). */
  night: number;
  /** Raining hard enough to take shelter (weather.ts). */
  wet?: boolean;
  /** The croft's sheep, once it is restored. */
  flock?: Flock;
  /** The animal has come (core/animals.ts); without it, all have. */
  has?: (id: string) => boolean;
}

/** The cats' coats, in the order they are picked from. */
const CAT_COATS: readonly Coat[] = ["ginger", "grey"];

export class Pets {
  readonly dog: Animal;
  private outing: Outing | null = null;
  /** Seconds until cats come out again. */
  private catT = rand(4, 12);
  private time = 0;
  /** Sand from the dog's digging, fur from a tumble, the sleepers' z's. */
  readonly fx = new Particles(true);
  private world: PetsWorld = { restored: () => false, stage: 0, night: 0 };
  /** The dog has not come yet (or not been seen to come): it stays away. */
  private dogAway = false;
  private raid: Raid | null = null;
  /** Seconds until a gull tries the market again. */
  private gullT = rand(30, 70);
  /** The croft's hens, who scatter from the dog. */
  readonly hens = new Hens(this.fx, () => this.ground());

  /**
   * `bounds`: the screen's edges in map coordinates, for going off and coming
   * back. `ground`: how base-frame rows map to the screen (the TownFrame),
   * for walking across the gaps between the rows and placing the particles.
   */
  constructor(private bounds: () => { left: number; right: number }, private ground: () => Ground = () => FLAT) {
    const d = pickOne(DOORS.filter((d) => d.street > 0));
    this.dog = new Animal("dog", DOG, { x: d.x + rand(-20, 20), y: STREETS[d.street]! });
  }

  private get animals(): Animal[] {
    const o = this.outing;
    return [this.dog, ...(o?.cats ?? []), ...(o?.bird ? [o.bird] : []), ...this.hens.shown, ...(this.raid ? [this.raid.gull] : [])];
  }

  /** The screen row of base-frame row `y`, where the particles go. */
  private row(y: number): number {
    return this.ground().ground(y);
  }

  private doors(): Door[] {
    return DOORS.filter((d) => this.world.restored(d.id));
  }

  /** Ambient life, one calm step `dt`. */
  step(dt: number, world: PetsWorld): void {
    this.world = world;
    this.time += dt;
    this.dogComes(this.has("dog"));
    for (const a of [this.dog, ...(this.outing?.cats ?? []), ...(this.outing?.bird ? [this.outing.bird] : [])]) a.step(dt, this.ground());
    if (!this.dog.busy) this.planDog();
    this.dogStep(dt);
    this.catsStep(dt);
    this.hens.step(dt, { restored: world.restored("croft") && this.has("hens"), night: world.night, wet: !!world.wet, dog: this.dog });
    this.gullStep(dt);
    this.fx.update(dt, this.time);
  }

  /** Hops and calls from taps, at the full frame rate. */
  update(dt: number): void {
    for (const a of this.animals) a.update(dt);
  }

  // ---- the dog ----

  /** Keep the dog away until it has come; then it trots in along the middle lane. */
  private dogComes(here: boolean): void {
    const d = this.dog;
    if (!here && !this.dogAway) {
      this.dogAway = true;
      d.stop();
      d.acts.push({ do: "away", secs: Infinity });
    } else if (here && this.dogAway) {
      this.dogAway = false;
      d.stop();
      d.x = this.bounds().left - 12;
      d.y = STREETS[1]!;
      d.dir = 1;
    }
  }

  private planDog(): void {
    const d = this.dog;
    const doors = this.doors();
    if (this.world.night > 0.5 || this.world.wet) {
      // Bedtime, by the Workshop door; in the rain, under its eaves for a doze.
      const bed = DOORS.find((x) => x.id === "workshop")!;
      d.goTo({ x: bed.x + 9, y: bed.y + 1 });
      d.pose("sniff", 1);
      d.acts.push({ do: "pose", pose: "sleep", secs: 3, until: () => this.world.night <= 0.5 && !this.world.wet });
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
      this.fx.add({ x: d.x - d.dir * 3, y: this.row(d.y) - 2, vx: -d.dir * rand(14, 26), vy: rand(-26, -14), g: 80, drag: 0.4, life: rand(0.5, 0.8), color: pickOne<PaletteKey>(["e", "d", "f"]), calm: true });
    }
    if (d.sleeping) this.snore(d, dt);
  }

  private snore(a: Animal, dt: number): void {
    if (!chance(dt * 0.5)) return;
    this.fx.add({ x: a.x + a.dir * 3, y: this.row(a.y) - 9, vx: a.dir * 1.5, vy: -3.5, windy: 2, life: 2.2, sprite: "pet_z", calm: true });
  }

  // ---- the cats ----

  private catsStep(dt: number): void {
    const o = this.outing;
    if (o) {
      if (o.kind === "play" && !o.fled) this.watchForDog(o);
      const b = o.bird;
      const c = o.cats[0]!;
      if (b && !b.airborne && b.gait === SPARROW && c.acts[0]?.do === "leap" && c.t > 0.15) {
        // Off just in time.
        b.stop();
        b.gait = SPARROW_FLY;
        b.airborne = true;
        b.front = 999;
        b.dir = chance(0.5) ? 1 : -1;
        b.acts.push({ do: "go", path: [{ x: b.x + b.dir * 10, y: b.y - 14 }, { x: b.x + b.dir * 60, y: b.y - 80 }], speed: 40 });
      }
      if (o.cats.every((c) => !c.busy)) {
        if (o.kind === "play" && !o.fled && o.rounds > 0) this.round(o);
        else this.outing = null;
      }
      for (const c of o.cats) if (c.sleeping) this.snore(c, dt);
      return;
    }
    // Cats stay in out of the rain.
    const coats = this.coats();
    if (!coats.length || this.world.wet || (this.catT -= dt) > 0) return;
    this.catT = rand(10, 28);
    const doors = this.doors().filter((d) => d.street < 2 || chance(0.4));
    const harbour = this.doors().filter((d) => d.street === 2);
    if (this.world.night > 0.5 && this.dog.sleeping && doors.length && chance(0.4)) return this.truce(pickOne(this.doors()));
    if (this.world.restored(PIER.id) && harbour.length && chance(0.25)) return this.toHarbour(pickOne(harbour));
    if (!doors.length) return;
    this.goOut(pickOne(doors), chance(0.65) ? "play" : "nap");
  }

  private has(id: string): boolean {
    return this.world.has?.(id) ?? true;
  }

  /** The cats that have come. */
  private coats(): Coat[] {
    return CAT_COATS.filter((c) => this.has(c));
  }

  /** Cats come out of a door, play (if both have come) or nap a while, and go back in. */
  private goOut(door: Door, kind: Outing["kind"]): void {
    const mine = this.coats();
    const coats = mine.length < 2 ? mine : Math.random() < 0.5 ? (["ginger", "grey"] as const) : (["grey", "ginger"] as const);
    if (coats.length < 2) kind = "nap";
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

  /** A cat out to the sleeping dog: a sniff, a wash, and curled up beside it till dawn. */
  private truce(door: Door): void {
    const d = this.dog;
    const coat = pickOne<Coat>(this.coats());
    const c = new Animal(coat, cat(coat), { x: door.x, y: door.y });
    c.alpha = 0;
    c.acts.push({ do: "fade", to: 1, secs: 0.5 });
    const o: Outing = { cats: [c], door, kind: "truce", rounds: 0, landed: false, fled: false };
    this.outing = o;
    c.goTo({ x: d.x - 11, y: d.y });
    c.acts.push({ do: "call", fn: () => (c.dir = 1) });
    c.pose("sit_a", rand(1, 2));
    c.pose("groom", rand(1.5, 3));
    c.pose("crouch", 0.6);
    c.acts.push({ do: "pose", pose: "sleep", secs: 4, until: () => this.world.night <= 0.5 || d.hidden });
    c.pose("sit_a", rand(0.6, 1.2));
    this.home(c, o);
  }

  /** A cat out along the pier to its end, to fish or stalk a sparrow; then home along the beach. */
  private toHarbour(door: Door): void {
    const coat = pickOne<Coat>(this.coats());
    const c = new Animal(coat, cat(coat), { x: door.x, y: door.y });
    c.alpha = 0;
    c.acts.push({ do: "fade", to: 1, secs: 0.5 });
    const o: Outing = { cats: [c], door, kind: "harbour", rounds: 0, landed: false, fled: false };
    this.outing = o;
    // Down onto the deck at its landward end, and out to the far end.
    const sand = { x: DECK.x0 + 2, y: STREETS[2] };
    const end = { x: DECK.x1 - Math.round(rand(0, 6)), y: DECK.y };
    c.goTo(sand);
    c.pose("sit_a", rand(0.3, 0.8));
    c.acts.push({ do: "call", fn: () => (c.front = ON_DECK) });
    c.acts.push({ do: "leap", to: { x: DECK.x0 + 6, y: DECK.y }, secs: 0.4 });
    c.acts.push({ do: "go", path: [end], speed: TROT - 4 });
    c.acts.push({ do: "call", fn: () => (c.dir = 1) });
    c.pose("sit", rand(2.5, 5), 1.2);
    // Watching the water (always, while no sparrows come by); a swipe, and maybe a fish.
    if (chance(0.55) || !this.has("songbirds")) {
      c.pose("crouch", rand(1.5, 3));
      c.acts.push({ do: "call", fn: () => {
        o.fish = chance(0.55);
        this.fx.burst(c.x + 7, this.row(DECK.y) + 4, 6, 14, { g: 40, drag: 0.3, life: 0.5, calm: true }, ["5", "6"]);
      } });
      c.pose("sit", rand(1.5, 3), 1.2);
      c.acts.push({ do: "call", fn: () => this.homeFromPier(c, o, sand) });
    } else {
      c.acts.push({ do: "call", fn: () => this.sparrow(c, o, sand) });
    }
  }

  /** A sparrow lands on the deck behind the cat; it creeps up and pounces, and the sparrow is off just in time. */
  private sparrow(c: Animal, o: Outing, sand: Pt): void {
    const { right } = this.bounds();
    const at = { x: Math.round(rand(DECK.x0 + 14, c.x - 24)), y: DECK.y };
    const b = new Animal("sparrow", SPARROW_FLY, { x: right + 10, y: DECK.y - 40 });
    b.airborne = true;
    b.front = 999;
    b.dir = -1;
    o.bird = b;
    b.acts.push({ do: "go", path: [{ x: at.x + 10, y: at.y - 10 }, at], speed: 30 });
    b.acts.push({ do: "call", fn: () => {
      b.gait = SPARROW;
      b.airborne = false;
      b.front = ON_DECK;
    } });
    // Pecking about until the cat pounces (see catsStep).
    for (let n = 0; n < 40; n++) b.pose(chance(0.5) ? "peck" : "stand", rand(0.4, 0.9));
    // The cat hears it land, turns, creeps up low, waits, and pounces.
    c.acts.push({ do: "pose", pose: "sit", secs: 0.5, wag: 1.2, until: () => b.gait === SPARROW });
    c.pose("sit_a", rand(0.6, 1.2));
    c.acts.push({ do: "call", fn: () => {
      c.dir = -1;
      c.gait = { ...c.gait, walk: ["crouch", "crouch"] };
    } });
    c.pose("crouch", rand(0.8, 1.4));
    c.acts.push({ do: "go", path: [{ x: at.x + 16, y: DECK.y }], speed: 5 });
    c.acts.push({ do: "call", fn: () => (c.gait = cat(c.kind as Coat)) });
    c.pose("crouch", rand(0.8, 1.6));
    c.acts.push({ do: "leap", to: { x: at.x + 3, y: DECK.y }, secs: 0.45 });
    // Missed: a look up after it, and a wash as if nothing happened.
    c.pose("sit_a", rand(1, 2));
    c.pose("groom", rand(1.5, 3));
    c.acts.push({ do: "call", fn: () => this.homeFromPier(c, o, sand) });
  }

  private homeFromPier(c: Animal, o: Outing, sand: Pt): void {
    c.acts.push({ do: "go", path: [{ x: DECK.x0 + 6, y: DECK.y }], speed: o.fish ? TROT : TROT - 4 });
    c.acts.push({ do: "leap", to: sand, secs: 0.4 });
    c.acts.push({ do: "call", fn: () => (c.front = 0) });
    this.home(c, o);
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
        this.fx.burst(p.x, this.row(p.y) - 3, 6, 16, { g: 40, drag: 0.2, life: 0.5, calm: true }, [COATS[chaser.kind as Coat].B, COATS[runner.kind as Coat].B, "e"]);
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

  // ---- the gull ----

  private gullStep(dt: number): void {
    const r = this.raid;
    const w = this.world;
    if (!r) {
      if (!this.has("gulls") || w.night > 0.3 || !w.restored("market") || (this.gullT -= dt) > 0) return;
      this.gullT = rand(60, 140);
      this.raid = this.newRaid();
      return;
    }
    r.gull.step(dt, this.ground());
    if (!r.gull.busy) {
      this.raid = null;
      return;
    }
    if (!r.landed) return;
    const d = this.dog;
    // The dog spots it and races over, barking all the way.
    if (!r.chased && !d.hidden && !d.sleeping && d.alpha === 1 && !this.outing?.fled && chance(dt * 0.5)) {
      r.chased = true;
      d.stop();
      d.call = 0.6;
      d.goTo({ x: STALL.x + 4, y: STREETS[2] }, RUN);
      d.pose("stand", 0.3);
      d.acts.push({ do: "call", fn: () => (d.call = 0.8) });
      d.pose("sit", rand(2, 4), 4);
    }
    if (r.chased && Math.abs(d.x - r.gull.x) < 26 && Math.abs(d.y - r.gull.y) < 30) this.scare(r);
  }

  /** In from one side on the wind, down onto the stall, a rummage in the crate, and off with a fish. */
  private newRaid(): Raid {
    const { left, right } = this.bounds();
    const from = chance(0.5) ? 1 : -1;
    const g = new Animal("gull", GULL_FLY, { x: from > 0 ? left - 14 : right + 14, y: STALL.y - 70 });
    g.airborne = true;
    g.front = 999;
    const r: Raid = { gull: g, landed: false, fish: false, chased: false };
    g.acts.push({ do: "go", path: [{ x: STALL.x - from * 30, y: STALL.y - 26 }, { x: STALL.x - from * 6, y: STALL.y - 8 }, STALL], speed: 30 });
    g.acts.push({ do: "call", fn: () => {
      g.gait = GULL;
      g.airborne = false;
      // On the stall, in front of it.
      g.front = MARKET.y + MARKET.art.h - STALL.y + 4;
      g.dir = 1;
      r.landed = true;
    } });
    g.pose("stand", rand(0.6, 1.2));
    g.pose("look", rand(0.5, 1));
    g.pose("stand", rand(0.3, 0.6));
    g.acts.push({ do: "pose", pose: "peck", secs: rand(1.2, 2), wag: 4 });
    g.acts.push({ do: "call", fn: () => (r.fish = true) });
    g.pose("stand", rand(0.6, 1));
    g.acts.push({ do: "call", fn: () => this.takeOff(r, chance(0.5) ? 1 : -1) });
    return r;
  }

  /** Up and away off the side of the map. */
  private takeOff(r: Raid, dir: 1 | -1): void {
    const g = r.gull;
    const { left, right } = this.bounds();
    r.landed = false;
    g.stop();
    g.gait = GULL_FLY;
    g.airborne = true;
    g.front = 999;
    g.dir = dir;
    g.acts.push({ do: "go", path: [{ x: g.x + dir * 16, y: g.y - 14 }, { x: dir > 0 ? right + 16 : left - 16, y: g.y - 70 }], speed: 36 });
  }

  /** Chased off the stall: up in a flurry, away from the dog, with or without its fish. */
  private scare(r: Raid): void {
    const g = r.gull;
    this.fx.burst(g.x, this.row(g.y) - 4, 4, 14, { g: 10, drag: 0.6, life: 0.8, calm: true }, ["6", "7"]);
    this.takeOff(r, g.x >= this.dog.x ? 1 : -1);
  }

  /** A fish in a beak or mouth, held where `held` says for the pose drawn. */
  private drawCarried(g: Gfx, a: Animal, feet: number, held: Record<string, [number, number]>): void {
    const [pose, lift] = a.look(this.time);
    const name = a.sprite(pose);
    const at = held[name] ?? held[pose];
    if (!at) return;
    const s = getSprite(name);
    const x = Math.round(a.x - s.w / 2);
    const top = feet - s.h + 1 - (a.airborne ? 0 : lift);
    const bx = a.dir < 0 ? x + s.w - 1 - at[0] : x + at[0];
    g.sprite("gull_catch", a.dir < 0 ? bx - 1 : bx - 5, top + at[1], { flipX: a.dir < 0 });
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
    if (hit === this.raid?.gull) {
      // Off it goes with a squawk.
      audio.sfx("squawk");
      if (this.raid.landed) this.scare(this.raid);
      return true;
    }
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
    const list = this.animals.filter((a) => !a.hidden).map((a) => {
      const feet = Math.round(f.ground(a.y));
      return { a, feet, row: feet + a.front };
    });
    list.sort((p, q) => p.row - q.row);
    for (const { a, feet, row } of list) {
      if (row < from || row >= to) continue;
      a.draw(g, feet, this.time);
      if (a === this.raid?.gull && this.raid.fish) this.drawCarried(g, a, feet, BEAK);
      if (this.outing?.fish && a === this.outing.cats[0]) this.drawCarried(g, a, feet, MOUTH);
    }
  }
}
