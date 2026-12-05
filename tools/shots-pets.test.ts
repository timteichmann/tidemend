// SPDX-FileCopyrightText: 2026 Tim Teichmann
// SPDX-License-Identifier: AGPL-3.0-only
/**
 * The town's animals: the pets' and hens' poses on a patch of grass
 * (shots/pets.png), the wild animals' and the pets' visitors' on sand
 * (wildlife.png), the town with them about (pets_town.png) and two cats at
 * play (pets_play.png). Run with
 * `SHOTS=1 npx vitest run tools/shots-pets.test.ts`; PET_N, PET_GAP (seconds),
 * PET_SCALE and PET_HOUR change the town strip.
 */
import { describe, it } from "vitest";
import { FakeCanvas } from "./fakeCanvas";
import { save, shotKit } from "./shotkit";

describe.runIf(process.env.SHOTS)("pet screenshots", () => {
  it("renders", async () => {
    (globalThis as Record<string, unknown>).document = { createElement: () => new FakeCanvas() };
    const { Gfx } = await import("../src/engine/gfx");
    const { getSprite } = await import("../src/engine/sprites");
    const { CAT_POSES, COATS } = await import("../src/town/petArt");
    const { HEN_POSES, HENS, ROOSTER_POSES } = await import("../src/town/henArt");
    const dog = ["stand", "walk", "run_a", "run_b", "sniff", "sit_a", "sit_b", "scratch_a", "scratch_b", "lie", "sleep", "dig_a", "dig_b", "bark"].map((p) => `dog_${p}`);
    const rows = [
      dog,
      ...Object.keys(COATS).map((c) => CAT_POSES.map((p) => `cat_${c}_${p}`)),
      ...Object.keys(HENS).map((h) => HEN_POSES.map((p) => `hen_${h}_${p}`)),
      ROOSTER_POSES.map((p) => `rooster_${p}`),
    ];
    const CW = 24;
    const CH = 18;
    const cols = Math.max(...rows.map((r) => r.length));
    const canvas = new FakeCanvas();
    canvas.width = CW * cols;
    canvas.height = CH * rows.length;
    const g = new Gfx(canvas.getContext() as never, canvas.width, canvas.height);
    g.rect(0, 0, canvas.width, canvas.height, "o");
    rows.forEach((names, r) => {
      const base = r * CH + 15;
      g.rect(0, base - 2, canvas.width, 5, "e");
      names.forEach((n, i) => {
        const d = getSprite(n);
        const x = i * CW + Math.floor((CW - d.w) / 2);
        g.ellipse(x + d.w / 2 + 1, base, d.w / 2 + 1, 1, "0", 0.2);
        g.sprite(n, x, base - d.h + 1);
      });
    });
    save("pets", canvas, 6);

    // The wild animals and the pets' visitors, on sand.
    await import("../src/town/wildArt");
    await import("../src/art/critters");
    const wild = [
      ["duck_stand", "duck_walk_a", "duck_walk_b", "duck_swim", "duckling_stand", "duckling_walk_a", "duckling_walk_b", "duckling_swim"],
      ["seal_lie", "seal_hump", "seal_up", "seal_bark", "seal_roll_a", "seal_roll_b", "seal_swim"],
      ["owl_sit", "owl_blink", "owl_look", "owl_hoot", "hog_walk_a", "hog_walk_b", "hog_sniff", "hog_ball", "bat_a", "bat_b"],
      ["gull_stand", "gull_look", "gull_peck_a", "gull_peck_b", "gull_catch", "bird_stand", "bird_peck"],
    ];
    const wc = new FakeCanvas();
    wc.width = CW * Math.max(...wild.map((r) => r.length));
    wc.height = CH * wild.length;
    const wg = new Gfx(wc.getContext() as never, wc.width, wc.height);
    wg.rect(0, 0, wc.width, wc.height, "e");
    wild.forEach((names, r) => {
      const base = r * CH + 15;
      names.forEach((n, i) => {
        const d = getSprite(n);
        const x = i * CW + Math.floor((CW - d.w) / 2);
        wg.ellipse(x + d.w / 2 + 1, base, d.w / 2 + 1, 1, "0", 0.2);
        wg.sprite(n, x, base - d.h + 1);
      });
    });
    save("wildlife", wc, 6);
  });

  it("renders the town with them about", async () => {
    const kit = await shotKit();
    const { BUILDINGS } = await import("../src/core/buildings");
    const { pinHour } = await import("../src/town/daylight");
    pinHour(Number(process.env.PET_HOUR ?? 12));
    const s = kit.stage({ dt: 0.05 });
    s.game.state.restored = BUILDINGS.map((b) => b.id);
    s.game.state.works.seenLetter = true;
    s.game.goTown();
    // Eight frames a few seconds apart, the map from the upper lane to the beach.
    const crop = { y: 90, h: 200 };
    const n = Number(process.env.PET_N ?? 8);
    const out = new FakeCanvas();
    out.width = 184 * n;
    out.height = crop.h;
    for (let k = 0; k < n; k++) {
      s.step(Number(process.env.PET_GAP ?? 4));
      s.render();
      out.getContext().drawImage(s.canvas, 0, crop.y, 180, crop.h, k * 184, 0, 180, crop.h);
    }
    save("pets_town", out, Number(process.env.PET_SCALE ?? 2));

    // Two cats at play by the Workshop, the dog out of the way, every 0.4 s.
    type Pets = { goOut(d: unknown, k: string): void; dog: { acts: unknown[] } };
    const pets = (s.scenes.current as unknown as { pets: Pets }).pets;
    const { PLACEMENTS } = await import("../src/town/layout");
    const ws = PLACEMENTS.find((p) => p.id === "workshop")!;
    pets.dog.acts = [{ do: "away", secs: 999 }];
    pets.goOut({ id: "workshop", x: ws.x + ws.art.w / 2, y: ws.y + ws.art.h + 2, street: 1 }, "play");
    const cols = 6;
    const rows = 4;
    const cw = 100;
    const ch = 36;
    const play = new FakeCanvas();
    play.width = cw * cols;
    play.height = ch * rows;
    const top = (s.scenes.current as unknown as { f: { y(y: number): number } }).f.y(168) - 28;
    for (let k = 0; k < cols * rows; k++) {
      s.step(0.4);
      s.render();
      play.getContext().drawImage(s.canvas, 36, top, cw, ch, (k % cols) * cw, Math.floor(k / cols) * ch, cw, ch);
    }
    save("pets_play", play, 3);
  });
});
