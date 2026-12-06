// SPDX-FileCopyrightText: 2026 Tim Teichmann
// SPDX-License-Identifier: AGPL-3.0-only
/**
 * Screenshots of the Bell Tower, rendered with the software canvas into
 * shots/belltower_*.png. Run with `SHOTS=1 npx vitest run tools/shots-belltower.test.ts`.
 */
import { describe, it } from "vitest";
import { FakeCanvas } from "./fakeCanvas";
import { H, save, shotKit } from "./shotkit";
import { stageReached } from "../src/trades/stage";

describe.runIf(process.env.SHOTS)("bell tower screenshots", () => {
  it("renders", async () => {
    const kit = await shotKit();
    const { BellTowerScene } = await import("../src/trades/belltower/scene");
    const logic = await import("../src/trades/belltower/logic");
    type State = import("../src/trades/belltower/logic").BellState;
    type Point = { x: number; y: number };

    function setup(bt: State, h = H, stage?: number) {
      const { game, scenes, canvas, step, render } = kit.stage({ h, trades: { belltower: bt } });
      if (stage) {
        game.state.restored.push("belltower");
        game.state.stages.belltower = stage;
      }
      const scene = new BellTowerScene(game);
      scenes.go(scene);
      const press = (p: Point) => {
        scenes.pointerDown(p);
        scenes.pointerUp(p);
      };
      const sc = scene as unknown as { bellXs(): { xs: number[] }; beamY: number };
      /** Tap bell `b` on the beam. */
      const bell = (b: number) => press({ x: sc.bellXs().xs[b]! + 6, y: sc.beamY + 10 });
      const button = (k: number) => {
        const bw = 52;
        const gap = Math.floor((180 - 3 * bw) / 4);
        press({ x: gap * (k + 1) + bw * k + bw / 2, y: h - 12 });
      };
      return { game, scenes, canvas, step, render, bell, button, h };
    }

    function strip(name: string, s: ReturnType<typeof setup>, n: number, dt: number) {
      const per = Math.min(4, n);
      const out = new FakeCanvas();
      out.width = (180 + 4) * per;
      out.height = (s.canvas.height + 4) * Math.ceil(n / per);
      for (let k = 0; k < n; k++) {
        s.render();
        out.getContext().drawImage(s.canvas, 0, 0, 180, s.canvas.height, (k % per) * 184, Math.floor(k / per) * (s.canvas.height + 4), 180, s.canvas.height);
        s.step(dt);
      }
      save(name, out, 2);
    }

    const at = (solved: number, seed = 5) => {
      const bt = logic.newBellTower(seed);
      bt.solved = solved; bt.stage = stageReached(logic.STAGE_AT, solved);
      logic.makePuzzle(bt);
      return bt;
    };

    /** Ring a few wrong tries straight into the state. */
    const tries = (bt: State, n: number) => {
      const all = logic.allPeals(bt.puzzle).filter((p) => p.join() !== bt.puzzle.peal.join());
      for (let k = 0; k < n; k++) bt.tries.push(all[(k * 37) % all.length]!);
    };

    // The first order, sliding in, then bells tapped into place.
    {
      const s = setup(at(0));
      strip("belltower_enter", s, 4, 0.15);
      s.step(1);
      s.render();
      save("belltower", s.canvas);
      s.bell(2);
      s.bell(0);
      s.step(0.1);
      s.render();
      save("belltower_tap", s.canvas);
    }

    // A long board with repeats, a hint proving a place, at both screen extremes.
    for (const h of [320, 640]) {
      const bt = at(14, 3);
      tries(bt, 9);
      const s = setup(bt, h);
      s.step(1);
      s.button(1);
      s.step(0.2);
      s.render();
      save(`belltower_hard_${h}`, s.canvas);
    }

    // Ringing a wrong try, then the right one: bells, markers, thanks, the next order.
    {
      const bt = at(2, 7);
      tries(bt, 2);
      const s = setup(bt);
      s.step(1);
      const wrong = logic.allPeals(bt.puzzle).find((p) => p.join() !== bt.puzzle.peal.join() && !bt.tries.some((t) => t.join() === p.join()))!;
      for (const b of wrong) s.bell(b);
      s.button(2);
      strip("belltower_ring", s, 8, 0.25);
      s.step(1);
      s.button(0);
      for (const b of bt.puzzle.peal) s.bell(b);
      s.button(2);
      strip("belltower_solve", s, 16, 0.3);
    }

    // A clean peal: two rings in, the count shows the par; the right peal then pays extra.
    {
      const bt = at(4, 9);
      tries(bt, 2);
      const s = setup(bt, H, 2);
      s.step(1);
      s.render();
      save("belltower_clean", s.canvas);
      for (const b of bt.puzzle.peal) s.bell(b);
      s.button(2);
      s.step(1.2);
      strip("belltower_clean_rung", s, 8, 0.2);
    }
  });
});
