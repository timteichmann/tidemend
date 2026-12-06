// SPDX-FileCopyrightText: 2026 Tim Teichmann
// SPDX-License-Identifier: AGPL-3.0-only
/**
 * The keepers going about the town by day: now and then one steps out of
 * their door, walks over to another restored building, stops a while at the
 * door for a chat, and walks home again. Two at most at once. They stay in
 * at night and out of the rain, and hurry home when a shower starts. A tap
 * makes them stop and wave.
 *
 * Only keepers whose building has a door on the lanes walk about (not the
 * pier, the clam flats or the tide mill). Purely visual, like the pets.
 */
import { keeperOf } from "../core/characters";
import { audio } from "../engine/audio";
import { chance, pickOne, rand } from "../engine/fx";
import type { Gfx } from "../engine/gfx";
import { Animal, DOORS, FLAT, TROT, type Door, type Gait, type Ground } from "./animal";
import { registerFolk } from "./folkArt";
import type { TownFrame } from "./layout";

interface FolkWorld {
  restored: (id: string) => boolean;
  /** 0 = derelict, 1 = waking up, 2 = lively. */
  stage: number;
  night: number;
  /** Raining hard enough to shelter. */
  wet: boolean;
}

/** A walk is a little slower than the dog's trot. */
const WALK = TROT * 0.6;

interface Walker {
  a: Animal;
  home: Door;
  /** Called home early: the rain or the night. */
  recalled: boolean;
}

export class Folk {
  private out: Walker[] = [];
  /** Seconds until someone steps out next. */
  private nextT = 5;
  private time = 0;

  constructor(private ground: () => Ground = () => FLAT) {}

  get walkers(): Animal[] {
    return this.out.map((w) => w.a);
  }

  /** One calm step `dt`. */
  step(dt: number, w: FolkWorld): void {
    this.time += dt;
    const g = this.ground();
    for (const x of this.out) x.a.step(dt, g);
    this.out = this.out.filter((x) => x.a.busy);
    const indoors = w.night > 0.4 || w.wet;
    if (indoors) {
      for (const x of this.out) if (!x.recalled) this.sendHome(x);
      return;
    }
    if (w.stage < 1 || this.out.length >= 2 || (this.nextT -= dt) > 0) return;
    this.nextT = rand(10, 25);
    const doors = DOORS.filter((d) => w.restored(d.id) && keeperOf(d.id));
    const busy = new Set(this.out.map((x) => x.home.id));
    const homes = doors.filter((d) => !busy.has(d.id));
    if (homes.length === 0 || doors.length < 2) return;
    const home = pickOne(homes);
    const visit = pickOne(doors.filter((d) => d.id !== home.id));
    this.goVisit(home, visit);
  }

  private goVisit(home: Door, visit: Door): void {
    const id = keeperOf(home.id)!.id;
    registerFolk(id);
    const gait: Gait = { prefix: `folk_${id}`, rest: "stand", halt: "stand", walk: ["walk_a", "walk_b"], stride: 3, call: "wave", voice: ["tap", 2] };
    const a = new Animal(id, gait, { x: home.x, y: home.y });
    a.alpha = 0;
    a.dir = visit.x >= home.x ? 1 : -1;
    a.acts.push({ do: "fade", to: 1, secs: 0.5 });
    // Stand a little to the side of the door they've come to, facing it.
    const side = visit.x >= home.x ? -5 : 5;
    a.goTo({ x: visit.x + side, y: visit.y }, WALK);
    a.acts.push({ do: "call", fn: () => (a.dir = side < 0 ? 1 : -1) });
    a.pose("stand", rand(4, 9));
    if (chance(0.5)) a.pose("wave", 0.8);
    a.pose("stand", rand(1, 3));
    a.goTo({ x: home.x, y: home.y }, WALK);
    a.acts.push({ do: "fade", to: 0, secs: 0.5 });
    this.out.push({ a, home, recalled: false });
  }

  private sendHome(x: Walker): void {
    x.recalled = true;
    const a = x.a;
    a.stop();
    a.goTo({ x: x.home.x, y: x.home.y }, WALK * 1.8);
    a.acts.push({ do: "fade", to: 0, secs: 0.4 });
  }

  /** The walker under map point (x, y), if any. */
  at(x: number, y: number, f: TownFrame): Animal | undefined {
    return this.walkers.filter((a) => a.hit(x, y, f, this.time)).sort((a, b) => b.y - a.y)[0];
  }

  /** A tap: they stop and wave. Whether anyone was there. */
  tap(x: number, y: number, f: TownFrame): boolean {
    const a = this.at(x, y, f);
    if (!a) return false;
    a.call = 0.9;
    audio.sfx("tap", 2);
    return true;
  }

  update(dt: number): void {
    for (const a of this.walkers) a.update(dt);
  }

  /** The walkers whose feet stand on screen rows `from` <= y < `to`, to tuck them in between the buildings. */
  drawRows(g: Gfx, f: TownFrame, from: number, to: number): void {
    for (const a of this.walkers) {
      if (a.hidden) continue;
      const feet = Math.round(f.ground(a.y));
      if (feet < from || feet >= to) continue;
      a.draw(g, feet, this.time);
    }
  }
}
