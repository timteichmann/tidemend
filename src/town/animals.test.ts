// SPDX-FileCopyrightText: 2026 Tim Teichmann
// SPDX-License-Identifier: AGPL-3.0-only
import { describe, expect, it } from "vitest";
import { Particles } from "../engine/fx";
import { Animal, FLAT, type Gait } from "./animal";
import { Hens } from "./hens";

const GAIT: Gait = { prefix: "dog", rest: "stand", halt: "stand", walk: ["stand", "walk"], stride: 3 };

/** Runs `secs` of calm steps. */
function run(secs: number, step: (dt: number) => void): void {
  for (let t = 0; t < secs; t += 1 / 15) step(1 / 15);
}

describe("the croft's hens", () => {
  const away = () => {
    const dog = new Animal("dog", GAIT, { x: 0, y: 0 });
    dog.acts.push({ do: "away", secs: Infinity });
    return dog;
  };

  it("stay in until the croft is restored, and are out in the yard by day", () => {
    const hens = new Hens(new Particles(true));
    const dog = away();
    run(5, (dt) => hens.step(dt, { restored: false, night: 0, dog }));
    expect(hens.shown).toEqual([]);
    run(5, (dt) => hens.step(dt, { restored: true, night: 0, dog }));
    expect(hens.shown.length).toBe(4);
  });

  it("go in to roost at night, and the rooster comes out first at dawn", () => {
    const hens = new Hens(new Particles(true));
    const dog = away();
    run(2, (dt) => hens.step(dt, { restored: true, night: 0, dog }));
    run(10, (dt) => hens.step(dt, { restored: true, night: 1, dog }));
    expect(hens.shown).toEqual([]);
    let first: Animal | undefined;
    run(10, (dt) => {
      hens.step(dt, { restored: true, night: 0, dog });
      first ??= hens.shown[0];
    });
    expect(first).toBe(hens.rooster);
    expect(hens.shown.length).toBe(4);
  });

  it("scatter from the dog", () => {
    const hens = new Hens(new Particles(true));
    const dog = new Animal("dog", GAIT, { x: 0, y: 0 });
    dog.acts.push({ do: "pose", pose: "stand", secs: Infinity });
    run(1, (dt) => hens.step(dt, { restored: true, night: 0, dog }));
    const [hen] = hens.shown.slice(1) as [Animal];
    Object.assign(dog, { x: hen.x + 4, y: hen.y });
    run(3, (dt) => hens.step(dt, { restored: true, night: 0, dog }));
    expect(Math.abs(hen.x - dog.x)).toBeGreaterThanOrEqual(10);
  });
});

describe("the ducks", () => {
  it("come by in the day, lead their ducklings into the sea, and paddle away", async () => {
    const { Wildlife } = await import("./wildlife");
    const wild = new Wildlife(() => ({ left: 0, right: 180 }));
    const w = wild as unknown as { duckT: number; family: { duck: Animal; ducklings: Animal[] } | null };
    w.duckT = 0;
    wild.step(1 / 15, { stage: 1, night: 0, season: "summer" });
    const { duck, ducklings } = w.family!;
    let swam = false;
    let n = 0;
    while (w.family && n++ < 15 * 120) {
      wild.step(1 / 15, { stage: 1, night: 0, season: "summer" });
      if (duck.swim && ducklings.every((c) => c.swim)) swam = true;
      // Each duckling keeps behind the one before.
      for (const [i, c] of ducklings.entries()) expect(Math.hypot(c.x - (ducklings[i - 1] ?? duck).x, c.y - (ducklings[i - 1] ?? duck).y)).toBeLessThan(10);
    }
    expect(swam).toBe(true);
    expect(w.family).toBe(null);
  });

  it("stay away at night", async () => {
    const { Wildlife } = await import("./wildlife");
    const wild = new Wildlife(() => ({ left: 0, right: 180 }));
    run(300, (dt) => wild.step(dt, { stage: 2, night: 1, season: "summer" }));
    expect((wild as unknown as { family: unknown }).family).toBe(null);
  });
});

describe("the seal", () => {
  it("swims up to the flats, hauls out a while, and slips back in", async () => {
    const { Wildlife } = await import("./wildlife");
    const wild = new Wildlife(() => ({ left: 0, right: 180 }));
    const w = wild as unknown as { sealT: number; duckT: number; seal: Animal | null };
    w.sealT = 0;
    w.duckT = Infinity;
    wild.step(1 / 15, { stage: 1, night: 0, season: "summer" });
    const seal = w.seal!;
    expect(seal.swim).toBe(true);
    let ashore = 0;
    let n = 0;
    while (w.seal && n++ < 15 * 200) {
      wild.step(1 / 15, { stage: 1, night: 0, season: "summer" });
      if (!seal.swim) ashore++;
    }
    expect(ashore / 15).toBeGreaterThan(8);
    expect(w.seal).toBe(null);
    expect(seal.swim).toBe(true);
  });
});

describe("the night animals", () => {
  it("come out at night and are gone by day", async () => {
    const { Wildlife } = await import("./wildlife");
    const wild = new Wildlife(() => ({ left: 0, right: 180 }));
    const w = wild as unknown as { bats: { out: number }[]; fireflies: unknown[]; sealT: number; duckT: number };
    w.sealT = w.duckT = Infinity;
    run(60, (dt) => wild.step(dt, { stage: 1, night: 1, season: "summer" }));
    expect(w.bats.every((b) => b.out === 1)).toBe(true);
    expect(wild.owl.alpha).toBe(1);
    expect(wild.hog.alpha).toBe(1);
    expect(w.fireflies.length).toBeGreaterThan(5);
    run(30, (dt) => wild.step(dt, { stage: 1, night: 0, season: "summer" }));
    expect(w.bats.every((b) => b.out === 0)).toBe(true);
    expect(wild.owl.alpha).toBe(0);
    expect(wild.hog.hidden).toBe(true);
    expect(w.fireflies).toEqual([]);
  });

  it("show fireflies only in summer", async () => {
    const { Wildlife } = await import("./wildlife");
    const wild = new Wildlife(() => ({ left: 0, right: 180 }));
    run(30, (dt) => wild.step(dt, { stage: 1, night: 1, season: "autumn" }));
    expect((wild as unknown as { fireflies: unknown[] }).fireflies).toEqual([]);
  });
});

describe("the sheep", () => {
  it("bunch up away from the dog when it herds them", async () => {
    const { Flock } = await import("./flock");
    const flock = new Flock();
    const sheep = (flock as unknown as { sheep: { x: number; y: number }[] }).sheep.filter((s) => s.x >= 0);
    expect(flock.herd(40, 115)).toBe(true);
    run(4.5, (dt) => flock.step(dt));
    const xs = sheep.map((s) => s.x);
    expect(Math.max(...xs) - Math.min(...xs)).toBeLessThan(16);
    expect(Math.max(...xs)).toBeLessThan(20);
  });
});

describe("the market gull", () => {
  const world = { restored: () => true, stage: 2, night: 0 };

  it("lands on the stall and makes off with a fish", async () => {
    const { Pets } = await import("./pets");
    const pets = new Pets(() => ({ left: 0, right: 180 }));
    const p = pets as unknown as { gullT: number; catT: number; raid: { fish: boolean; landed: boolean; chased: boolean } | null };
    p.gullT = 0;
    p.catT = Infinity;
    pets.dog.stop();
    pets.dog.acts.push({ do: "away", secs: Infinity });
    pets.step(1 / 15, world);
    const raid = p.raid!;
    let landed = false;
    run(30, (dt) => {
      pets.step(dt, world);
      landed ||= raid.landed;
    });
    expect(landed).toBe(true);
    expect(raid.fish).toBe(true);
    expect(p.raid).toBe(null);
  });

  it("is chased off by the dog before it gets one", async () => {
    const { Pets } = await import("./pets");
    const pets = new Pets(() => ({ left: 0, right: 180 }));
    const p = pets as unknown as { gullT: number; catT: number; raid: { fish: boolean; landed: boolean; chased: boolean } | null };
    p.gullT = 0;
    p.catT = Infinity;
    pets.step(1 / 15, world);
    const raid = p.raid!;
    run(3, (dt) => pets.step(dt, world));
    // Spotted at once.
    Object.assign(pets.dog, { x: 140, y: 220 });
    raid.chased = true;
    pets.dog.stop();
    pets.dog.goTo({ x: 150, y: 220 });
    run(3, (dt) => pets.step(dt, world));
    expect(raid.landed).toBe(false);
    expect(raid.fish).toBe(false);
  });
});

describe("the harbour cat", () => {
  it("goes out along the pier and back home, and never catches the sparrow", async () => {
    const { Pets } = await import("./pets");
    const world = { restored: () => true, stage: 2, night: 0 };
    for (let n = 0; n < 6; n++) {
      const pets = new Pets(() => ({ left: 0, right: 180 }));
      const p = pets as unknown as { catT: number; gullT: number; outing: { cats: Animal[]; bird?: Animal } | null; toHarbour(d: unknown): void };
      p.catT = p.gullT = Infinity;
      pets.dog.stop();
      pets.dog.acts.push({ do: "away", secs: Infinity });
      p.toHarbour({ id: "harbor", x: 114, y: 216, street: 2 });
      const o = p.outing!;
      const [cat] = o.cats as [Animal];
      let onDeck = false;
      for (let t = 0; t < 120 && p.outing; t += 1 / 15) {
        pets.step(1 / 15, world);
        onDeck ||= cat.y > 230;
        // Wherever the cat lands, the sparrow is gone from there.
        if (o.bird && cat.acts[0]?.do === "leap" && cat.t > 0.3 && cat.y > 230) expect(o.bird.airborne).toBe(true);
      }
      expect(onDeck).toBe(true);
      expect(p.outing).toBe(null);
      expect(cat.alpha).toBe(0);
    }
  });
});

describe("the night's truce", () => {
  it("a cat curls up by the sleeping dog and slips away at dawn", async () => {
    const { Pets } = await import("./pets");
    const pets = new Pets(() => ({ left: 0, right: 180 }));
    const p = pets as unknown as { catT: number; gullT: number; world: { night: number }; outing: { cats: Animal[] } | null; truce(d: unknown): void };
    p.gullT = Infinity;
    const night = { restored: () => true, stage: 2, night: 1 };
    run(40, (dt) => pets.step(dt, night));
    expect(pets.dog.sleeping).toBe(true);
    p.outing = null;
    p.catT = Infinity;
    p.truce({ id: "workshop", x: 86, y: 164, street: 1 });
    const [cat] = p.outing!.cats as [Animal];
    run(30, (dt) => pets.step(dt, night));
    expect(cat.sleeping).toBe(true);
    expect(Math.abs(cat.x - pets.dog.x)).toBeLessThan(14);
    run(30, (dt) => pets.step(dt, { ...night, night: 0 }));
    expect(p.outing).toBe(null);
  });
});

describe("walking between the rows on a tall screen", () => {
  it("maps whole rows as the buildings do, and back again", async () => {
    const { TownFrame } = await import("./layout");
    const f = new TownFrame(180, 480);
    expect(f.upperGap).toBeGreaterThan(0);
    expect(f.lowerGap).toBeGreaterThan(0);
    for (let y = 0; y < 320; y++) expect(f.ground(y)).toBe(f.y(y));
    for (let y = 0; y < 320; y += 0.125) expect(f.unground(f.ground(y))).toBeCloseTo(y, 9);
  });

  it("takes the ducks and their ducklings across the gaps too", async () => {
    const { TownFrame } = await import("./layout");
    const { Wildlife } = await import("./wildlife");
    const f = new TownFrame(180, 480);
    const wild = new Wildlife(() => ({ left: 0, right: 180 }), () => f);
    const world = { stage: 1, night: 0, season: "summer" as never, wet: false };
    const family = () => (wild as unknown as { family: { duck: Animal; ducklings: Animal[] } | null }).family;
    for (let k = 0; k < 15 * 60 * 5 && !family(); k++) wild.step(1 / 15, world);
    const fam = family()!;
    expect(fam).not.toBeNull();
    const birds = [fam.duck, ...fam.ducklings];
    let feet = birds.map((b) => Math.round(f.ground(b.y)));
    let crossed = false;
    while (family()) {
      wild.step(1 / 15, world);
      const now = birds.map((b) => Math.round(f.ground(b.y)));
      // Paddling or waddling, nobody moves more than a few pixels a step.
      now.forEach((y, i) => expect(Math.abs(y - feet[i]!)).toBeLessThanOrEqual(4));
      if (birds.every((b) => b.y >= 175)) crossed = true;
      feet = now;
    }
    expect(f.lowerGap).toBeGreaterThan(0);
    expect(crossed).toBe(true);
  });

  it("crosses the gaps at its own pace instead of jumping them", async () => {
    const { TownFrame } = await import("./layout");
    const { STREETS } = await import("./animal");
    const f = new TownFrame(180, 480);
    const dog = new Animal("dog", GAIT, { x: 116, y: STREETS[0] });
    dog.goTo({ x: 89, y: STREETS[2] }, 34);
    let feet = Math.round(f.ground(dog.y));
    const start = feet;
    while (dog.busy) {
      dog.step(1 / 15, f);
      const now = Math.round(f.ground(dog.y));
      expect(Math.abs(now - feet)).toBeLessThanOrEqual(Math.ceil(34 / 15) + 1);
      feet = now;
    }
    expect(feet - start).toBe(f.y(STREETS[2]) - f.y(STREETS[0]));
  });
});

describe("the notice board", () => {
  it("is walked round, not through, between the streets", async () => {
    const { STREETS } = await import("./animal");
    const { BOARD } = await import("./works");
    const { getSprite } = await import("../engine/sprites");
    await import("./petArt");
    const half = getSprite("dog_stand").w / 2;
    for (const [from, to] of [[STREETS[0], STREETS[1]], [STREETS[1], STREETS[0]], [STREETS[0], STREETS[2]]] as const) {
      const dog = new Animal("dog", GAIT, { x: 60, y: from });
      dog.goTo({ x: 150, y: to }, 34);
      while (dog.busy) {
        dog.step(1 / 15, FLAT);
        // Its feet never stand on the board's rows while its body overlaps the board's columns.
        const over = dog.x + half > BOARD.x && dog.x - half < BOARD.x + BOARD.w;
        expect(over && dog.y > BOARD.y && dog.y < BOARD.y + BOARD.h).toBe(false);
      }
    }
  });
});
