// SPDX-FileCopyrightText: 2026 Tim Teichmann
// SPDX-License-Identifier: AGPL-3.0-only
/**
 * The croft's hens and rooster, out in the yard in front of it once it is
 * restored. They peck, scratch and stroll about; when the dog comes too
 * close they scatter in a flap of feathers (the rooster sometimes puffs up
 * at it first), and wander back once it has gone. At nightfall they go in to
 * roost, and when the night ends the rooster comes out first and crows.
 *
 * Owned by the pets (pets.ts), which draw them with the dog and cats and
 * pass their taps on. Purely visual: Math.random, no game state.
 */
import { audio } from "../engine/audio";
import { chance, pickOne, rand, type Particles } from "../engine/fx";
import type { PaletteKey } from "../engine/palette";
import { Animal, FLAT, RUN, type Gait, type Ground, type Pt } from "./animal";
import { HENS, type Hen } from "./henArt";

/**
 * The yard in front of the croft, as feet positions in the base frame; and
 * how far they may scatter. It stays above row 175, where the bottom row
 * starts and tall screens open a gap (TownFrame).
 */
const YARD = { x0: 4, x1: 44, y0: 164, y1: 173 };
const SCATTER = { x0: 2, x1: 62 };
/** Where they go in and out. */
const DOOR: Pt = { x: 20, y: 164 };
/** How close the dog may come (pixels across, and rows) before they scatter. */
const NEAR = 13;
const NEAR_ROWS = 7;
const STROLL = 7;

const hen = (h: Hen): Gait => ({
  prefix: `hen_${h}`, rest: "stand", halt: "stand", walk: ["walk_a", "walk_b"], stride: 2,
  run: ["flap_a", "flap_b"], runStride: 4, voice: ["cluck", h === "white" ? 3 : h === "grey" ? 1 : 0],
});
const ROOSTER: Gait = {
  prefix: "rooster", rest: "stand", halt: "stand", walk: ["walk_a", "walk_b"], stride: 2,
  run: ["flap_a", "flap_b"], runStride: 4, call: "crow", voice: ["crow", 0],
};

interface HensWorld {
  restored: boolean;
  /** 0 by day, 1 at full night. */
  night: number;
  /** Raining: they go in and wait for it to stop. */
  wet?: boolean;
  dog: Animal;
}

export class Hens {
  readonly birds: Animal[];
  readonly rooster: Animal;
  /** Gone in to roost (or not out yet). */
  private inside = true;
  private started = false;
  private night = 0;
  /** Birds running from the dog just now. */
  private fleeing = new Set<Animal>();

  /** `ground`: how base-frame rows map to the screen (the TownFrame), for walking across the gaps and placing the particles. */
  constructor(private fx: Particles, private ground: () => Ground = () => FLAT) {
    this.rooster = new Animal("rooster", ROOSTER, DOOR);
    this.birds = [this.rooster, ...(Object.keys(HENS) as Hen[]).map((h) => new Animal(h, hen(h), DOOR))];
    for (const b of this.birds) b.acts.push({ do: "away", secs: Infinity });
  }

  /** The screen row of base-frame row `y`, where the particles go. */
  private row(y: number): number {
    return this.ground().ground(y);
  }

  /** The ones out in the yard. */
  get shown(): Animal[] {
    return this.birds.filter((b) => !b.hidden);
  }

  /** One calm step `dt`. */
  step(dt: number, w: HensWorld): void {
    const wasNight = this.night;
    this.night = w.night;
    if (!w.restored) return;
    // Out by day, unless it rains; the rooster only crows when a night ends.
    const day = w.night < 0.5 && !w.wet;
    if (!this.started) {
      // Already about their day when the town opens.
      this.started = true;
      if (day) this.spreadOut();
    } else if (day && this.inside) this.comeOut(wasNight >= 0.5);
    else if (!day && !this.inside) this.goIn();
    for (const b of this.birds) b.step(dt, this.ground());
    if (this.inside) return;
    this.watchForDog(w.dog);
    for (const b of this.birds) {
      if (!b.busy) this.plan(b, w.dog);
      const a = b.acts[0];
      // A little dust kicked up by scratching.
      if (a?.do === "pose" && a.pose === "scratch" && chance(dt * 4)) {
        this.fx.add({ x: b.x - b.dir * 3, y: this.row(b.y) - 1, vx: -b.dir * rand(6, 12), vy: rand(-12, -6), g: 50, drag: 0.4, life: rand(0.3, 0.5), color: pickOne<PaletteKey>(["e", "d"]), calm: true });
      }
    }
  }

  /** Straight into the yard, as if they'd been out all along. */
  private spreadOut(): void {
    this.inside = false;
    for (const b of this.birds) {
      b.stop();
      Object.assign(b, this.spot());
      b.dir = chance(0.5) ? 1 : -1;
      b.alpha = 1;
    }
  }

  /** Out of the door one by one; at the end of a night, the rooster first, to crow. */
  private comeOut(dawn: boolean): void {
    this.inside = false;
    let wait = 0;
    for (const b of this.birds) {
      b.stop();
      b.acts.push({ do: "away", secs: wait });
      b.acts.push({ do: "call", fn: () => {
        Object.assign(b, DOOR);
        b.alpha = 0;
      } });
      b.acts.push({ do: "fade", to: 1, secs: 0.4 });
      const to = this.spot();
      b.acts.push({ do: "go", path: [{ x: to.x, y: DOOR.y + 3 }, to], speed: STROLL });
      if (b === this.rooster && dawn) {
        b.pose("stand", 0.6);
        b.acts.push({ do: "call", fn: () => audio.sfx("crow") });
        b.pose("crow", 1.4);
        b.pose("stand", 0.8);
        wait += 3.5;
      }
      wait += rand(0.6, 1.8);
    }
  }

  /** In to roost for the night. */
  private goIn(): void {
    this.inside = true;
    this.fleeing.clear();
    for (const b of this.birds) {
      b.stop();
      b.acts.push({ do: "go", path: [{ x: b.x, y: DOOR.y + 3 }, { x: DOOR.x, y: DOOR.y + 3 }, DOOR], speed: STROLL + 3 });
      b.acts.push({ do: "fade", to: 0, secs: 0.4 });
      b.acts.push({ do: "away", secs: Infinity });
    }
  }

  /** A random spot in the yard. */
  private spot(): Pt {
    return { x: Math.round(rand(YARD.x0, YARD.x1)), y: Math.round(rand(YARD.y0, YARD.y1)) };
  }

  private near(b: Pt, dog: Animal, extra = 0): boolean {
    return !dog.hidden && Math.abs(b.x - dog.x) < NEAR + extra && Math.abs(b.y - dog.y) < NEAR_ROWS;
  }

  /** Peck, scratch, stroll a few steps or look about. */
  private plan(b: Animal, dog: Animal): void {
    const r = Math.random();
    if (r < 0.4) {
      b.pose("peck", rand(1, 3), 3);
      b.pose("stand", rand(0.3, 0.9));
    } else if (r < 0.58 && b !== this.rooster) {
      b.pose("scratch", rand(0.8, 1.6), 4);
      b.pose("peck", rand(0.6, 1.4), 3);
    } else if (r < 0.85) {
      // A few steps, never towards the dog.
      for (let n = 0; n < 4; n++) {
        const x = Math.round(Math.max(YARD.x0, Math.min(YARD.x1, b.x + rand(-12, 12))));
        const y = Math.round(Math.max(YARD.y0, Math.min(YARD.y1, b.y + rand(-4, 4))));
        if (this.near({ x, y }, dog, 6)) continue;
        b.acts.push({ do: "go", path: [{ x, y }], speed: STROLL + rand(-1, 2) });
        break;
      }
      b.pose("stand", rand(0.4, 1.2));
    } else {
      // A look round.
      if (chance(0.5)) b.dir = b.dir > 0 ? -1 : 1;
      b.pose("stand", rand(1, 2.5));
    }
  }

  /** The dog too close: off they flap, and it stops to bark. */
  private watchForDog(dog: Animal): void {
    if (dog.hidden || dog.alpha < 1) return;
    let scattered = false;
    for (const b of this.birds) {
      if (b.alpha < 1 || b.hidden || this.fleeing.has(b) || !this.near(b, dog)) continue;
      const away = Math.sign(b.x - dog.x) || (chance(0.5) ? 1 : -1);
      let x = b.x + away * rand(16, 26);
      // Cornered against the edge of the yard: back past the dog the other way.
      if (x < SCATTER.x0 || x > SCATTER.x1) x = dog.x - away * rand(16, 24);
      x = Math.round(Math.max(SCATTER.x0, Math.min(SCATTER.x1, x)));
      const y = Math.round(Math.max(YARD.y0, Math.min(YARD.y1, b.y + rand(-5, 5))));
      b.stop();
      this.fleeing.add(b);
      if (b === this.rooster && chance(0.4)) {
        // Puffs up at the dog first.
        b.dir = away > 0 ? -1 : 1;
        b.acts.push({ do: "pose", pose: "flap", secs: 0.9, wag: 6 });
      }
      b.acts.push({ do: "go", path: [{ x, y }], speed: RUN + rand(-4, 2) });
      b.acts.push({ do: "call", fn: () => this.fleeing.delete(b) });
      b.pose("stand", rand(0.8, 1.6));
      this.fx.burst(b.x, this.row(b.y) - 4, 3, 10, { g: 12, drag: 0.6, life: 0.8, calm: true }, [b.gait.prefix === "rooster" ? "h" : HENS[b.kind as Hen].A, "6"]);
      scattered = true;
    }
    if (scattered && chance(0.5) && !dog.sleeping) dog.call = 0.5;
  }

  /** A bird tapped: it hops and clucks (or crows), and a hen flaps a moment. */
  tapped(b: Animal): void {
    if (b === this.rooster) b.call = 1.3;
    if (b === this.rooster || this.fleeing.has(b) || b.alpha < 1) return;
    const a = b.acts[0];
    if (a?.do === "go") return;
    b.stop();
    b.acts.push({ do: "pose", pose: "flap", secs: 0.6, wag: 8 });
    b.pose("stand", rand(0.5, 1));
  }
}
