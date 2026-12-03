// SPDX-FileCopyrightText: 2026 Tim Teichmann
// SPDX-License-Identifier: AGPL-3.0-only
/**
 * Screenshots of the Wool Croft, rendered with the software canvas into
 * shots/croft_*.png. Run with `SHOTS=1 npx vitest run tools/shots-croft.test.ts`.
 */
import { mkdirSync, writeFileSync } from "node:fs";
import { describe, it } from "vitest";
import { FakeCanvas, toPng } from "./fakeCanvas";
import { stageReached } from "../src/trades/stage";

const OUT = new URL("../shots/", import.meta.url);

describe.runIf(process.env.SHOTS)("wool croft screenshots", () => {
  it("renders", async () => {
    (globalThis as Record<string, unknown>).__APP_VERSION__ = "dev";
    (globalThis as Record<string, unknown>).document = { createElement: () => new FakeCanvas() };
    mkdirSync(OUT, { recursive: true });

    await import("../src/art/icons");
    await import("../src/trades/croft/sprites");
    const { Game } = await import("../src/core/game");
    const { SaveManager } = await import("../src/core/saves");
    const { newGameState } = await import("../src/core/state");
    const { MemoryStore } = await import("../src/core/storage");
    const { Gfx } = await import("../src/engine/gfx");
    const { SceneManager } = await import("../src/engine/scene");
    const { Toasts } = await import("../src/engine/ui");
    const { TownScene } = await import("../src/town/scene");
    const { CroftScene } = await import("../src/trades/croft/scene");
    const logic = await import("../src/trades/croft/logic");
    type State = import("../src/trades/croft/logic").CroftState;

    const H = Number(process.env.SHOT_H ?? 380);

    function setup(cs: State, h = H) {
      const display = { w: 180, h, onResize: () => () => {} };
      const scenes = new SceneManager();
      const toasts = new Toasts();
      const state = newGameState();
      state.seenIntro = true;
      state.trades.croft = cs;
      const game = new Game(state, display as never, scenes, toasts, new SaveManager(new MemoryStore(), 0),
        (g) => new TownScene(g), () => null);
      const canvas = new FakeCanvas();
      canvas.width = 180;
      canvas.height = h;
      const g = new Gfx(canvas.getContext() as never, 180, h);
      const scene = new CroftScene(game);
      scenes.go(scene);
      const step = (t: number) => {
        for (let n = 0; n < Math.round(t / 0.025); n++) { scenes.update(0.025); toasts.update(0.025); }
      };
      const render = () => { scenes.draw(g); toasts.draw(g); };
      const tap = (col: number) => { const p = scene.columnCenter(col); scenes.pointerDown(p); scenes.pointerUp(p); };
      const press = (x: number, y: number) => { scenes.pointerDown({ x, y }); scenes.pointerUp({ x, y }); };
      const live = () => (scene as unknown as { cs: State }).cs;
      return { game, scenes, scene, canvas, step, render, tap, press, live, h };
    }

    function save(name: string, c: FakeCanvas, scale = 3) {
      writeFileSync(new URL(`${name}.png`, OUT), toPng(c, scale));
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

    // The first picture, a mid-game one and a late one, at the design height and a tall phone.
    for (const [name, solved] of [["first", 0], ["mid", 6], ["late", 16]] as const) {
      for (const h of [320, H]) {
        const s = setup(at(solved), h);
        s.step(1);
        s.render();
        save(`croft_${name}_${h}`, s.canvas);
      }
    }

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
  });
});
