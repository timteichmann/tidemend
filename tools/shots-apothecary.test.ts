// SPDX-FileCopyrightText: 2026 Tim Teichmann
// SPDX-License-Identifier: AGPL-3.0-only
/**
 * Screenshots of the Apothecary, rendered with the software canvas into
 * shots/apothecary_*.png. Run with
 * `SHOTS=1 npx vitest run tools/shots-apothecary.test.ts`.
 */
import { mkdirSync, writeFileSync } from "node:fs";
import { describe, it } from "vitest";
import { FakeCanvas, toPng } from "./fakeCanvas";
import { stageReached } from "../src/trades/stage";

const OUT = new URL("../shots/", import.meta.url);

describe.runIf(process.env.SHOTS)("apothecary screenshots", () => {
  it("renders", async () => {
    (globalThis as Record<string, unknown>).__APP_VERSION__ = "dev";
    (globalThis as Record<string, unknown>).document = { createElement: () => new FakeCanvas() };
    mkdirSync(OUT, { recursive: true });

    await import("../src/art/icons");
    const { Game } = await import("../src/core/game");
    const { SaveManager } = await import("../src/core/saves");
    const { newGameState } = await import("../src/core/state");
    const { MemoryStore } = await import("../src/core/storage");
    const { Gfx } = await import("../src/engine/gfx");
    const { SceneManager } = await import("../src/engine/scene");
    const { Toasts } = await import("../src/engine/ui");
    const { TownScene } = await import("../src/town/scene");
    const { ApothecaryScene, BW, BH } = await import("../src/trades/apothecary/scene");
    const logic = await import("../src/trades/apothecary/logic");
    type State = import("../src/trades/apothecary/logic").ApothecaryState;

    const H = Number(process.env.SHOT_H ?? 380);

    function setup(ap: State, h = H) {
      const display = { w: 180, h, onResize: () => () => {} };
      const scenes = new SceneManager();
      const toasts = new Toasts();
      const state = newGameState();
      state.seenIntro = true;
      state.trades.apothecary = ap;
      const game = new Game(state, display as never, scenes, toasts, new SaveManager(new MemoryStore(), 0),
        (g) => new TownScene(g), () => null);
      const canvas = new FakeCanvas();
      canvas.width = 180;
      canvas.height = h;
      const g = new Gfx(canvas.getContext() as never, 180, h);
      const scene = new ApothecaryScene(game);
      scenes.go(scene);
      const step = (t: number) => {
        for (let n = 0; n < Math.round(t / 0.025); n++) { scenes.update(0.025); toasts.update(0.025); }
      };
      const render = () => { scenes.draw(g); toasts.draw(g); };
      const home = (i: number) => (scene as unknown as { home(i: number): { x: number; y: number } }).home(i);
      const tap = (i: number) => {
        const p = home(i);
        const at = { x: p.x + BW / 2, y: p.y + BH / 2 };
        scenes.pointerDown(at);
        scenes.pointerUp(at);
      };
      const live = () => (scene as unknown as { ap: State }).ap;
      return { game, scenes, canvas, step, render, tap, home, live, h };
    }

    function save(name: string, c: FakeCanvas, scale = 3) {
      writeFileSync(new URL(`${name}.png`, OUT), toPng(c, scale));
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

    const brewAt = (brewed: number, seed = 5) => {
      const ap = logic.newApothecary(seed);
      ap.brewed = brewed; ap.stage = stageReached(logic.STAGE_AT, brewed);
      logic.makeBrew(ap);
      return ap;
    };

    // The first brew, the shelf sliding in, and a hard brew at both screen extremes.
    {
      const s = setup(logic.newApothecary(3));
      strip("apothecary_enter", s, 5, 0.12);
      s.step(1);
      s.render();
      save("apothecary", s.canvas);
      for (const h of [320, 640]) {
        const t = setup(brewAt(30), h);
        t.step(2);
        t.render();
        save(`apothecary_hard_${h}`, t.canvas);
      }
    }

    // Pick up a bottle, then pour it.
    {
      const s = setup(brewAt(8, 21));
      s.step(1.5);
      const [from, to] = logic.solve(s.live().bottles)![0]!;
      s.tap(from);
      const top = s.home(0).y - 40;
      strip("apothecary_select", s, 4, 0.05, { y: top, h: 145 });
      s.tap(to);
      strip("apothecary_pour", s, 12, 0.07, { y: top, h: 145 });
      // A refused pour: the bottle shakes softly.
      const b = s.live().bottles;
      const bad = (() => {
        for (let i = 0; i < b.length; i++) for (let j = 0; j < b.length; j++) {
          if (b[i]!.length && b[j]!.length && b[j]!.length < 4 && logic.pourAmount(b, i, j) === 0) return [i, j];
        }
        return null;
      })();
      if (bad) {
        s.tap(bad[0]!);
        s.step(0.2);
        s.tap(bad[1]!);
        strip("apothecary_refuse", s, 6, 0.05, { y: top, h: 145 });
      }
      s.step(1);
      s.scenes.pointerDown({ x: 151, y: s.h - 12 });
      s.scenes.pointerUp({ x: 151, y: s.h - 12 });
      s.step(0.3);
      s.render();
      save("apothecary_hint", s.canvas);
    }

    // Completing a bottle: the cork pops on.
    {
      const ap = logic.newApothecary(4);
      const start = [[0, 0, 0], [1, 2, 1, 0], [2, 1, 2, 1], [2], []];
      ap.brew.start = start;
      ap.bottles = logic.cloneShelf(start);
      ap.moves = [];
      const s = setup(ap);
      s.step(1.5);
      s.tap(1);
      s.step(0.15);
      s.tap(0);
      const top = s.home(0).y - 40;
      strip("apothecary_cork", s, 14, 0.07, { y: top, h: 110 });
    }

    // The last pour solves the brew: thanks, reward, next shelf.
    {
      const ap = logic.newApothecary(6);
      const start = [[0, 0, 0, 0], [1, 1, 1], [2, 2, 2, 2], [1], []];
      ap.brew.start = start;
      ap.bottles = logic.cloneShelf(start);
      ap.moves = [];
      const s = setup(ap);
      s.step(1.5);
      s.tap(3);
      s.step(0.15);
      s.tap(1);
      const top = s.home(0).y - 60;
      strip("apothecary_solve_shelf", s, 8, 0.15, { y: top, h: 110 });
      strip("apothecary_solve", s, 8, 0.3);
    }

    // Liquids with their marks, large.
    {
      const s = setup(logic.newApothecary(2));
      const ap = s.live();
      ap.bottles = [[0, 0, 1, 1], [2, 2, 3, 3], [4, 4, 5, 5], [6, 6, 0, 1], []];
      s.step(1.5);
      s.render();
      const c = new FakeCanvas();
      c.width = 180;
      c.height = 70;
      c.getContext().drawImage(s.canvas, 0, s.home(0).y - 20, 180, 70, 0, 0, 180, 70);
      save("apothecary_liquids", c, 5);
    }
  });
});
