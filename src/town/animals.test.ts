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

  it("stay in until the croft is restored, are out in the yard by day and roost at night", () => {
    const hens = new Hens(new Particles(true));
    const dog = away();
    run(5, (dt) => hens.step(dt, { restored: false, night: 0, dog }));
    expect(hens.shown).toEqual([]);
    run(5, (dt) => hens.step(dt, { restored: true, night: 0, dog }));
    expect(hens.shown.length).toBe(4);
    // In to roost at night; the rooster comes out first at dawn.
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
});

/** The footprints of every Cove Work (works.ts), all of them done. */
async function allWorks() {
  const { WORKS, newWorksState } = await import("../core/works");
  const { worksBlocks } = await import("./works");
  return worksBlocks({ ...newWorksState(), done: WORKS.length });
}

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

  it("go into the sea clear of the breakwater, and swim round what stands in the water", async () => {
    const { Wildlife } = await import("./wildlife");
    const { Harbour } = await import("./harbour");
    const { TownFrame } = await import("./layout");
    const water = (await allWorks()).water;
    const harbour = new Harbour(new TownFrame(180, 320));
    harbour.step(1, { hour: 12, pier: true, stage: 2, storm: false, market: true, water });
    const ground = { ...FLAT, water: harbour.stillBlocks(), edges: { left: 0, right: 180 } };
    const { getSprite } = await import("../engine/sprites");
    for (let k = 0; k < 20; k++) {
      const wild = new Wildlife(() => ({ left: 0, right: 180 }), () => ground);
      const w = wild as unknown as { duckT: number; family: { duck: Animal } | null };
      w.duckT = 0;
      wild.step(1 / 15, { stage: 1, night: 0, season: "summer" });
      const { duck } = w.family!;
      const half = Math.floor(getSprite("duck_stand").w / 2);
      for (let n = 0; w.family && n < 15 * 120; n++) {
        wild.step(1 / 15, { stage: 1, night: 0, season: "summer" });
        const on = ground.water.find((b) => duck.x + half > b.x0 && duck.x - half < b.x1 && duck.y >= b.y0 && duck.y <= b.y1);
        expect(on, `duck at ${duck.x.toFixed(1)},${duck.y.toFixed(1)}`).toBeUndefined();
      }
    }
  });
});

describe("swimming and walking", () => {
  it("keep to their own footprints: a swimmer goes round what is in the water, a walker round what is on the ground", async () => {
    await import("./petArt");
    const block = { x0: 50, x1: 70, y0: 250, y1: 260 };
    const ground = { ...FLAT, blocks: [{ x0: 50, x1: 70, y0: 100, y1: 110 }], water: [block] };
    const swimmer = new Animal("dog", GAIT, { x: 20, y: 255 });
    swimmer.swim = true;
    swimmer.acts.push({ do: "go", path: [{ x: 100, y: 255 }], speed: 20 });
    let ys: number[] = [];
    run(10, (dt) => {
      swimmer.step(dt, ground);
      if (swimmer.x > 45 && swimmer.x < 75) ys.push(swimmer.y);
    });
    expect(swimmer.x).toBe(100);
    expect(ys.every((y) => y < block.y0 || y > block.y1)).toBe(true);
    // The water's footprints don't bend a walk on the ground.
    const walker = new Animal("dog", GAIT, { x: 20, y: 255 });
    walker.acts.push({ do: "go", path: [{ x: 100, y: 255 }], speed: 20 });
    ys = [];
    run(10, (dt) => {
      walker.step(dt, ground);
      ys.push(walker.y);
    });
    expect(ys.every((y) => y === 255)).toBe(true);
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

describe("the decorations", () => {
  /** Every decoration spot filled and every Cove Work done, as the town's ground; the screen 40 px wider each side than the design. */
  async function decorated() {
    await import("./decorArt");
    await import("./petArt");
    const { DECOR, DECOR_SPOTS } = await import("../core/decor");
    const { decorBlock } = await import("./decor");
    const blocks = DECOR_SPOTS.map((s, i) => decorBlock(s, DECOR[(i * 3) % DECOR.length]!.id));
    blocks.push(...(await allWorks()).land);
    return { ...FLAT, blocks, edges: { left: -40, right: 220 } };
  }

  /** Whether the dog's body stands on a block: its feet on the block's rows, its body over its columns. */
  function onBlock(dog: Animal, ground: Awaited<ReturnType<typeof decorated>>, half: number): boolean {
    return ground.blocks.some((b) => dog.x + half > b.x0 && dog.x - half < b.x1 && dog.y >= b.y0 && dog.y <= b.y1);
  }

  it("are walked round, and never stood on, on the way between any two doors", async () => {
    const ground = await decorated();
    const { DOORS } = await import("./animal");
    const { getSprite } = await import("../engine/sprites");
    const half = Math.floor(getSprite("dog_stand").w / 2);
    for (const from of DOORS) for (const to of DOORS) {
      const dog = new Animal("dog", GAIT, from);
      dog.goTo(to, 34);
      dog.goTo({ x: to.x - 20, y: 220 + 1 }, 34);
      for (let n = 0; dog.busy && n < 15 * 120; n++) {
        dog.step(1 / 15, ground);
        expect(onBlock(dog, ground, half)).toBe(false);
      }
      expect(dog.busy).toBe(false);
    }
  });

  it("move a walker's goal just off one standing on it, and a leap's landing", async () => {
    const ground = await decorated();
    const { DECOR_SPOTS } = await import("../core/decor");
    const { getSprite } = await import("../engine/sprites");
    const half = Math.floor(getSprite("dog_stand").w / 2);
    const well = DECOR_SPOTS.find((s) => s.id === "loft")!;
    const dog = new Animal("dog", GAIT, { x: well.x - 30, y: well.y + 6 });
    dog.acts.push({ do: "go", path: [{ x: well.x, y: well.y }], speed: 34 });
    dog.acts.push({ do: "leap", to: { x: well.x - 1, y: well.y - 1 }, secs: 0.4 });
    for (let n = 0; dog.busy && n < 15 * 20; n++) dog.step(1 / 15, ground);
    expect(dog.busy).toBe(false);
    expect(onBlock(dog, ground, half)).toBe(false);
    expect(Math.hypot(dog.x - well.x, dog.y - well.y)).toBeLessThan(half + 12);
  });

  it("leave the way between the upper and lower lanes clear: the animals go round the back, out of sight", async () => {
    const ground = await decorated();
    const { STREETS } = await import("./animal");
    for (const [from, to] of [[{ x: 60, y: STREETS[0] }, { x: 150, y: STREETS[1] }], [{ x: 150, y: STREETS[1] }, { x: 60, y: STREETS[0] }], [{ x: 30, y: STREETS[0] }, { x: 140, y: STREETS[2] }]] as const) {
      const dog = new Animal("dog", GAIT, from);
      dog.goTo(to, 34);
      let out = false;
      for (let n = 0; dog.busy && n < 15 * 120; n++) {
        dog.step(1 / 15, ground);
        const between = dog.y > STREETS[0] + 2 && dog.y < STREETS[1] - 2;
        // Between the lanes only off the screen, never through the gap by the fountain.
        if (between) expect(dog.x < ground.edges.left - 6 || dog.x > ground.edges.right + 6).toBe(true);
        out ||= between;
      }
      expect(out).toBe(true);
      expect(dog.x).toBe(to.x);
    }
  });
});

describe("the sheep and the decorations", () => {
  it("graze round one standing in their field", async () => {
    await import("./decorArt");
    const { Flock } = await import("./flock");
    const { DECOR_SPOTS } = await import("../core/decor");
    const { decorBlock } = await import("./decor");
    const block = decorBlock(DECOR_SPOTS.find((s) => s.id === "fold")!, "well");
    const flock = new Flock();
    flock.blocks = [block];
    const sheep = (flock as unknown as { sheep: { x: number; y: number; lamb: boolean }[] }).sheep;
    for (let n = 0; n < 15 * 60 * 10; n++) {
      flock.step(1 / 15);
      if (n % 600 === 0) flock.herd(80, 110);
      // Once off it (they may have been put down on it), never back on.
      for (const s of sheep) {
        const on = s.x + (s.lamb ? 10 : 14) - 1 >= block.x0 && s.x <= block.x1 && s.y >= block.y0 && s.y <= block.y1;
        if (n > 15 * 30) expect(on).toBe(false);
      }
    }
  });
});
