// SPDX-FileCopyrightText: 2026 Tim Teichmann
// SPDX-License-Identifier: AGPL-3.0-only
/**
 * Screenshots of the Wool Croft, rendered with the software canvas into
 * shots/croft_*.png. Run with `SHOTS=1 npx vitest run tools/shots-croft.test.ts`.
 */
import { describe, it } from "vitest";
import { FakeCanvas } from "./fakeCanvas";
import { H, save, shotKit } from "./shotkit";
import { stageReached } from "../src/trades/stage";

describe.runIf(process.env.SHOTS)("wool croft screenshots", () => {
  it("renders", async () => {
    const kit = await shotKit();
    await import("../src/trades/croft/sprites");
    const { CroftScene } = await import("../src/trades/croft/scene");
    const logic = await import("../src/trades/croft/logic");
    type State = import("../src/trades/croft/logic").CroftState;

    function setup(cs: State, h = H) {
      const { game, scenes, canvas, step, render } = kit.stage({ h, trades: { croft: cs } });
      const scene = new CroftScene(game);
      scenes.go(scene);
      const tap = (col: number) => { const p = scene.columnCenter(col); scenes.pointerDown(p); scenes.pointerUp(p); };
      const press = (x: number, y: number) => { scenes.pointerDown({ x, y }); scenes.pointerUp({ x, y }); };
      const live = () => (scene as unknown as { s: State }).s;
      return { game, scenes, scene, canvas, step, render, tap, press, live, h };
    }

    /** Render `n` frames `dt` apart in a grid, four per row. */
    function strip(name: string, s: ReturnType<typeof setup>, n: number, dt: number) {
      const per = Math.min(4, n);
      const out = new FakeCanvas();
      out.width = 184 * per;
      out.height = (s.h + 4) * Math.ceil(n / per);
      for (let k = 0; k < n; k++) {
        s.render();
        out.getContext().drawImage(s.canvas, 0, 0, 180, s.h, (k % per) * 184, Math.floor(k / per) * (s.h + 4), 180, s.h);
        s.step(dt);
      }
      save(name, out, 2);
    }

    const at = (solved: number, seed = 5) => {
      const cs = logic.newCroft(seed);
      cs.solved = solved; cs.stage = stageReached(logic.STAGE_AT, solved);
      logic.makePuzzle(cs);
      return cs;
    };

    // A picture of each stage (not a breather), at the shortest screen and the design height.
    logic.STAGE_AT.forEach((_, k) => {
      for (const h of [320, H]) {
        const cs = logic.newCroft(5, k + 1);
        const s = setup(cs, h);
        s.step(1);
        s.render();
        save(`croft_stage${k + 1}_${h}`, s.canvas);
      }
    });

    // Winding: the first moves of the winning order, frame by frame.
    {
      const s = setup(at(6));
      s.step(1);
      const sol = s.live().puzzle.solution;
      s.tap(sol[0]!);
      s.tap(sol[1]!);
      strip("croft_wind", s, 8, 0.1);
    }

    // Halfway through, and stuck.
    {
      const s = setup(at(8));
      s.step(1);
      const sol = s.live().puzzle.solution;
      for (let k = 0; k < Math.floor(sol.length / 2); k++) { s.tap(sol[k]!); s.step(0.6); }
      s.step(2);
      s.render();
      save("croft_half", s.canvas);
    }
    {
      // Play a sensible-looking but losing order until the winder is full.
      const cs = at(12);
      const p = cs.puzzle;
      const s = setup(cs);
      s.step(1);
      for (let guard = 0; guard < 60; guard++) {
        const play = logic.currentPlay(s.live());
        if (logic.isStuck(play) || logic.isDone(play)) break;
        const cols = p.columns.map((_, k) => k).filter((k) => !logic.cannotTake(p, play, k));
        // Prefer spools whose colour is buried: the quickest way to get stuck.
        const free = logic.freeColors(play);
        const bad = cols.filter((k) => !free.has(logic.frontOf(p, play, k)!.c));
        s.tap((bad.length ? bad : cols)[0]!);
        s.step(0.5);
      }
      s.step(2);
      s.render();
      save("croft_stuck", s.canvas);
    }

    // Finishing a picture: the last spools, the banner and the reward.
    {
      const s = setup(at(2));
      s.step(1);
      const sol = s.live().puzzle.solution;
      for (const col of sol.slice(0, -1)) { s.tap(col); s.step(0.4); }
      s.step(2);
      s.tap(sol[sol.length - 1]!);
      strip("croft_win", s, 12, 0.2);
    }

    // Colour-blind mode: a mark per wool on the stitches and spools. Last, so the shots above keep their pixels.
    const { setColourBlind } = await import("../src/engine/colourblind");
    setColourBlind(true);
    try {
      logic.STAGE_AT.forEach((_, k) => {
        for (const h of [320, H]) {
          const s = setup(logic.newCroft(5, k + 1), h);
          s.step(1);
          s.render();
          save(`croft_colourblind${k + 1}_${h}`, s.canvas);
        }
      });
      const s = setup(at(6));
      s.step(1);
      const sol = s.live().puzzle.solution;
      s.tap(sol[0]!);
      s.tap(sol[1]!);
      strip("croft_colourblind_wind", s, 8, 0.1);
    } finally {
      setColourBlind(false);
    }
  });
});
