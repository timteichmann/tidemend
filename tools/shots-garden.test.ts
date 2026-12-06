// SPDX-FileCopyrightText: 2026 Tim Teichmann
// SPDX-License-Identifier: AGPL-3.0-only
/**
 * Screenshots of the Kitchen Garden, rendered with the software canvas into
 * shots/garden_*.png. Run with
 * `SHOTS=1 npx vitest run tools/shots-garden.test.ts`.
 */
import { describe, it } from "vitest";
import { FakeCanvas } from "./fakeCanvas";
import { H, save, shotKit } from "./shotkit";
import { stageReached } from "../src/trades/stage";

describe.runIf(process.env.SHOTS)("kitchen garden screenshots", () => {
  it("renders", async () => {
    const kit = await shotKit();
    await import("../src/trades/garden/sprites");
    const { GardenScene } = await import("../src/trades/garden/scene");
    const logic = await import("../src/trades/garden/logic");
    type State = import("../src/trades/garden/logic").GardenState;

    function setup(gd: State, h = H, w = 180) {
      const { game, scenes, canvas, step, render } = kit.stage({ w, h, trades: { garden: gd } });
      const scene = new GardenScene(game);
      scenes.go(scene);
      const press = (p: { x: number; y: number }) => { scenes.pointerDown(p); scenes.pointerUp(p); };
      const tap = (i: number) => press(scene.cellCenter(i));
      const seed = (v: number) => press(scene.seedCenter(v));
      const live = () => (scene as unknown as { s: State }).s;
      return { game, scenes, scene, canvas, step, render, tap, seed, press, live, h };
    }

    /** Render `n` frames `dt` apart in a grid, four per row. */
    function strip(name: string, s: ReturnType<typeof setup>, n: number, dt: number, crop = { y: 0, h: s.canvas.height }) {
      const per = Math.min(4, n);
      const out = new FakeCanvas();
      out.width = (s.canvas.width + 4) * per;
      out.height = (crop.h + 4) * Math.ceil(n / per);
      for (let k = 0; k < n; k++) {
        s.render();
        out.getContext().drawImage(s.canvas, 0, crop.y, s.canvas.width, crop.h, (k % per) * (s.canvas.width + 4), Math.floor(k / per) * (crop.h + 4), s.canvas.width, crop.h);
        s.step(dt);
      }
      save(name, out, 2);
    }

    const plotAt = (solved: number, seed = 5) => {
      const gd = logic.newGarden(seed);
      gd.solved = solved; gd.stage = stageReached(logic.STAGE_AT, solved);
      logic.makePuzzle(gd);
      return gd;
    };
    /** Plant part of the solution and some seed markers, as a player halfway through would have. */
    const halfway = (gd: State, share: number) => {
      const n = gd.puzzle.size;
      gd.puzzle.solution.forEach((v, i) => {
        if (gd.cells[i]) return;
        const r = Math.floor(i / n);
        const c = i % n;
        if ((r * 7 + c * 3) % 10 < share * 10) gd.cells[i] = v;
        else if ((r + c) % 3 === 0) gd.notes[i] = logic.bitOf(v) | logic.bitOf((v % n) + 1);
      });
    };

    // The first plot sliding in, and plots of each size.
    {
      const s = setup(logic.newGarden(3));
      strip("garden_enter", s, 4, 0.12);
      s.step(1);
      s.render();
      save("garden", s.canvas);
    }
    for (const [name, k] of [["small", 0], ["mid", 3], ["big", 7], ["hard", 20]] as const) {
      for (const h of [320, 380, 640]) {
        const gd = plotAt(k);
        halfway(gd, 0.4);
        const s = setup(gd, h);
        s.step(1);
        s.tap(gd.cells.findIndex((v, i) => v && !gd.puzzle.givens[i]));
        s.step(0.4);
        s.render();
        save(`garden_${name}_${h}`, s.canvas);
      }
    }

    // Planting, markers, numbers, a conflict and a hint.
    {
      const gd = plotAt(7);
      const s = setup(gd);
      s.step(1);
      const i = gd.cells.findIndex((v) => !v);
      s.tap(i);
      s.seed(gd.puzzle.solution[i]!);
      s.step(0.05);
      s.render();
      save("garden_plant", s.canvas);
      const j = gd.cells.findIndex((v) => !v);
      s.tap(j);
      s.press({ x: s.scene.cellCenter(0).x, y: s.h - 12 }); // the switch
      const tb = (s.scene as unknown as { ui: { buttons: { x: number; y: number; w: number; label: string }[] } }).ui.buttons;
      const sw = tb.find((b) => b.label === "" && b.w === 54)!;
      s.press({ x: sw.x + 40, y: sw.y + 5 });
      for (const v of [1, 2, 5, 9]) s.seed(v);
      s.step(0.4);
      s.render();
      save("garden_notes", s.canvas);
      const nb = tb.find((b) => b.label === "" && b.w === 38)!;
      s.press({ x: nb.x + 5, y: nb.y + 5 });
      s.render();
      save("garden_numbers", s.canvas);
      // The seed tray close up, with flower numbers, marking and then planting.
      const tray = () => {
        const g = s.scene.geo();
        const out = new FakeCanvas();
        out.width = g.tw * g.n + 4;
        out.height = 26;
        out.getContext().drawImage(s.canvas, g.tx - 2, g.ty - 2, out.width, out.height, 0, 0, out.width, out.height);
        return out;
      };
      save("garden_tray_mark", tray(), 6);
      s.press({ x: sw.x + 10, y: sw.y + 5 });
      s.render();
      save("garden_tray", tray(), 6);
      s.press({ x: sw.x + 40, y: sw.y + 5 });
      s.press({ x: nb.x + 5, y: nb.y + 5 });
      s.press({ x: sw.x + 10, y: sw.y + 5 });
      // Plant a herb twice in a row.
      const r0 = Math.floor(j / 9);
      const twin = s.live().cells.findIndex((v, k) => v && Math.floor(k / 9) === r0);
      s.tap(j);
      s.seed(s.live().cells[twin]!);
      s.step(0.4);
      s.render();
      save("garden_conflict", s.canvas);
      s.seed(s.live().cells[j]!);
      const hb = tb.find((b) => b.label === "Hint")!;
      s.press({ x: hb.x + 5, y: hb.y + 5 });
      s.step(0.1);
      s.render();
      save("garden_hint", s.canvas);
    }

    // Finishing a plot.
    {
      const gd = plotAt(3);
      const last = gd.puzzle.solution.findIndex((_, i) => !gd.cells[i]);
      gd.puzzle.solution.forEach((v, i) => { if (i !== last) gd.cells[i] = v; });
      const s = setup(gd);
      s.step(1);
      s.tap(last);
      s.seed(gd.puzzle.solution[last]!);
      strip("garden_solve", s, 12, 0.12);
    }

    // A bee skep: its bed finished first, then the last patch of the plot and the honey.
    {
      let seed = 1;
      while (logic.newGarden(seed, 3).puzzle.bee === undefined) seed++;
      const gd = logic.newGarden(seed, 3);
      const s = setup(gd);
      s.step(1.5);
      s.render();
      save("garden_skep", s.canvas);
      const bed = logic.shapeOf(gd.puzzle.size).units[logic.beeUnit(gd.puzzle)!]!.filter((i) => !gd.cells[i]);
      for (const i of bed) { s.tap(i); s.seed(gd.puzzle.solution[i]!); s.step(0.1); }
      s.step(0.5);
      s.render();
      save("garden_skep_first", s.canvas);
      const rest = gd.puzzle.solution.map((_, i) => i).filter((i) => !s.live().cells[i]);
      for (const i of rest.slice(0, -1)) logic.plant(s.live(), i, gd.puzzle.solution[i]!);
      s.tap(rest[rest.length - 1]!);
      s.seed(gd.puzzle.solution[rest[rest.length - 1]!]!);
      strip("garden_skep_honey", s, 12, 0.15);
    }

    // Finishing a plot with numbers shown: the numbers turn into plants in the wave.
    {
      const gd = plotAt(3);
      gd.numbers = true;
      const last = gd.puzzle.solution.findIndex((_, i) => !gd.cells[i]);
      gd.puzzle.solution.forEach((v, i) => { if (i !== last) gd.cells[i] = v; });
      const s = setup(gd);
      s.step(1);
      s.tap(last);
      s.seed(gd.puzzle.solution[last]!);
      const g = s.scene.geo();
      strip("garden_solve_numbers", s, 16, 0.07, { y: g.py - 4, h: g.ph + 8 });
    }

    // A wide screen.
    {
      const gd = plotAt(7);
      halfway(gd, 0.5);
      const s = setup(gd, 420, 240);
      s.step(1);
      s.render();
      save("garden_wide", s.canvas);
    }
  });
});
