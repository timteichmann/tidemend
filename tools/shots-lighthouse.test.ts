// SPDX-FileCopyrightText: 2026 Tim Teichmann
// SPDX-License-Identifier: AGPL-3.0-only
/**
 * Screenshots of the Lamp Room, rendered with the software canvas into
 * shots/lighthouse_*.png. Run with
 * `SHOTS=1 npx vitest run tools/shots-lighthouse.test.ts`.
 */
import { describe, it } from "vitest";
import { FakeCanvas } from "./fakeCanvas";
import { H, save, shotKit } from "./shotkit";
import { stageReached } from "../src/trades/stage";

describe.runIf(process.env.SHOTS)("lighthouse screenshots", () => {
  it("renders", async () => {
    const kit = await shotKit();
    const { LighthouseScene } = await import("../src/trades/lighthouse/scene");
    const logic = await import("../src/trades/lighthouse/logic");
    type State = import("../src/trades/lighthouse/logic").LighthouseState;

    function setup(lh: State, h = H) {
      const { game, scenes, canvas, step, render } = kit.stage({ h, trades: { lighthouse: lh } });
      const scene = new LighthouseScene(game);
      scenes.go(scene);
      const center = (i: number) => (scene as unknown as { center(i: number): { x: number; y: number } }).center(i);
      const tap = (i: number) => {
        const at = center(i);
        scenes.pointerDown(at);
        scenes.pointerUp(at);
      };
      const press = (x: number, y: number) => {
        scenes.pointerDown({ x, y });
        scenes.pointerUp({ x, y });
      };
      const live = () => (scene as unknown as { s: State }).s;
      return { game, scenes, canvas, step, render, tap, press, center, live, h };
    }

    /** Render `n` frames `dt` apart in a grid, four per row. */
    function strip(name: string, s: ReturnType<typeof setup>, n: number, dt: number, crop = { y: 0, h: s.canvas.height }) {
      const per = Math.min(4, n);
      const out = new FakeCanvas();
      out.width = (180 + 4) * per;
      out.height = (crop.h + 4) * Math.ceil(n / per);
      for (let k = 0; k < n; k++) {
        s.render();
        out.getContext().drawImage(s.canvas, 0, crop.y, 180, crop.h, (k % per) * 184, Math.floor(k / per) * (crop.h + 4), 180, crop.h);
        s.step(dt);
      }
      save(name, out, 2);
    }

    const at = (solved: number, seed = 5) => {
      const lh = logic.newLighthouse(seed);
      lh.solved = solved; lh.stage = stageReached(logic.STAGE_AT, solved);
      logic.makePuzzle(lh);
      return lh;
    };

    /** Turnable cells whose orientation differs from the (first) solution. */
    const wrong = (lh: State) => {
      const sol = logic.solve(lh.puzzle).list[0]!;
      return [...sol.keys()].filter((c) => sol[c]! >= 0 && logic.isTurnable(lh.puzzle.cells[c]) && sol[c] !== lh.orient[c]);
    };

    // The first bay, the bay sliding in with the lamp lighting, and hard bays at both screen extremes.
    {
      const s = setup(logic.newLighthouse(3));
      strip("lighthouse_enter", s, 8, 0.1);
      s.step(1);
      s.render();
      save("lighthouse", s.canvas);
      for (const [n, name] of [[4, "splitter"], [8, "mid"], [30, "hard"]] as const) {
        for (const h of [320, 640]) {
          const t = setup(at(n, 7), h);
          t.step(2);
          t.render();
          save(`lighthouse_${name}_${h}`, t.canvas);
        }
      }
      const t = setup(at(30, 7), 380);
      t.step(2);
      t.render();
      save("lighthouse_hard_380", t.canvas);
    }

    // Turning a mirror: it spins, and the light runs on from there.
    {
      const s = setup(at(5, 21));
      s.step(1.5);
      const c = wrong(s.live())[0]!;
      s.tap(c);
      const top = s.center(c).y - 50;
      strip("lighthouse_turn", s, 8, 0.04, { y: top, h: 100 });
      // A fixed mirror shakes its head.
      const fixed = [...s.live().puzzle.cells].findIndex((k) => k === "M" || k === "S");
      if (fixed >= 0) {
        s.tap(fixed);
        strip("lighthouse_fixed", s, 4, 0.06, { y: s.center(fixed).y - 30, h: 60 });
      }
      s.step(1);
      s.press(151, s.h - 12);
      s.step(0.3);
      s.render();
      save("lighthouse_hint", s.canvas);
    }

    // The last turn solves the bay: lanterns light, thanks, reward, next bay.
    {
      const s = setup(at(2, 9));
      s.step(1.5);
      const todo = wrong(s.live());
      for (const c of todo.slice(0, -1)) s.tap(c);
      s.step(1);
      s.render();
      save("lighthouse_almost", s.canvas);
      s.tap(todo[todo.length - 1]!);
      strip("lighthouse_solve", s, 12, 0.25);
    }

    // A bell buoy in the bay, then the route that lights it as well as every boat.
    {
      let seed = 1;
      while (!logic.newLighthouse(seed, 2).puzzle.cells.includes(logic.BUOY)) seed++;
      const lh = logic.newLighthouse(seed, 2);
      const s = setup(lh);
      s.step(1.5);
      s.render();
      save("lighthouse_buoy", s.canvas);
      const sol = logic.solve(lh.puzzle).list.find((o) => logic.buoyLit(lh.puzzle, o))!;
      const todo = [...sol.keys()].filter((c) => sol[c]! >= 0 && logic.isTurnable(lh.puzzle.cells[c]) && sol[c] !== s.live().orient[c]);
      for (const c of todo.slice(0, -1)) s.tap(c);
      s.step(1);
      s.tap(todo[todo.length - 1]!);
      strip("lighthouse_buoy_lit", s, 8, 0.25);
    }

    // All the pieces, large.
    {
      const s = setup(at(30, 7));
      s.step(2);
      s.render();
      const c = new FakeCanvas();
      c.width = 180;
      c.height = 120;
      c.getContext().drawImage(s.canvas, 0, 70, 180, 120, 0, 0, 180, 120);
      save("lighthouse_zoom", c, 5);
    }
  });
});
