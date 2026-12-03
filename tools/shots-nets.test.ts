// SPDX-FileCopyrightText: 2026 Tim Teichmann
// SPDX-License-Identifier: AGPL-3.0-only
/**
 * Screenshots of the Net Mender, rendered with the software canvas into
 * shots/nets_*.png. Run with `SHOTS=1 npx vitest run tools/shots-nets.test.ts`.
 */
import { mkdirSync, writeFileSync } from "node:fs";
import { describe, it } from "vitest";
import { FakeCanvas, toPng } from "./fakeCanvas";
import { stageReached } from "../src/trades/stage";

const OUT = new URL("../shots/", import.meta.url);

describe.runIf(process.env.SHOTS)("net mender screenshots", () => {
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
    const { NetsScene } = await import("../src/trades/nets/scene");
    const logic = await import("../src/trades/nets/logic");
    type State = import("../src/trades/nets/logic").NetsState;
    type Scene = InstanceType<typeof NetsScene>;

    const H = Number(process.env.SHOT_H ?? 380);

    function setup(st: State, h = H) {
      const display = { w: 180, h, onResize: () => () => {} };
      const scenes = new SceneManager();
      const toasts = new Toasts();
      const state = newGameState();
      state.seenIntro = true;
      state.trades.nets = st;
      const game = new Game(state, display as never, scenes, toasts, new SaveManager(new MemoryStore(), 0),
        (g) => new TownScene(g), () => null);
      const canvas = new FakeCanvas();
      canvas.width = 180;
      canvas.height = h;
      const g = new Gfx(canvas.getContext() as never, 180, h);
      const scene = new NetsScene(game);
      scenes.go(scene);
      const step = (t: number) => {
        for (let n = 0; n < Math.round(t / 0.025); n++) { scenes.update(0.025); toasts.update(0.025); }
      };
      const render = () => { scenes.draw(g); toasts.draw(g); };
      const at = (c: number) => (scene as Scene).centre(c);
      const live = () => (scene as unknown as { s: State }).s;
      /** Press on `cells[0]`, drag over the rest; let go unless `hold`. */
      const drag = (cells: number[], hold = false) => {
        scenes.pointerDown(at(cells[0]!));
        for (const c of cells.slice(1)) scenes.pointerMove(at(c));
        if (!hold) scenes.pointerUp(at(cells[cells.length - 1]!));
      };
      const button = (x: number) => {
        scenes.pointerDown({ x, y: h - 12 });
        scenes.pointerUp({ x, y: h - 12 });
      };
      return { game, scenes, canvas, step, render, at, live, drag, button, h, scene: scene as Scene };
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

    const netAt = (mended: number, seed = 5) => {
      const st = logic.newNets(seed);
      st.mended = mended; st.stage = stageReached(logic.STAGE_AT, mended);
      logic.makeNet(st);
      return st;
    };

    // The first net, sliding in, then half mended; harder nets at both screen extremes.
    {
      const s = setup(logic.newNets(3));
      strip("nets_enter", s, 5, 0.12);
      s.step(1);
      s.render();
      save("nets", s.canvas);
      const sol = s.live().net.solution;
      s.drag(sol[0]!);
      s.drag(sol[1]!.slice(0, -2));
      s.step(0.7);
      s.render();
      save("nets_half", s.canvas);
      for (const [m, h] of [[3, 380], [7, 380], [14, 320], [14, 640], [5, 320], [0, 640]] as const) {
        const t = setup(netAt(m, 8 + m), h);
        t.step(1);
        const sol2 = t.live().net.solution;
        for (let i = 0; i < sol2.length - 2; i++) t.drag(sol2[i]!);
        t.step(0.7);
        t.render();
        save(`nets_${m}_${h}`, t.canvas);
      }
    }

    // Dragging a line across another one cuts it; the twin bounces while the drag is held.
    {
      const s = setup(netAt(4, 21));
      s.step(1);
      const sol = s.live().net.solution;
      s.drag(sol[0]!);
      // From pair 1's float, head for the middle of pair 0's line: the walk crosses it where it can.
      const p0 = sol[0]!;
      s.drag([sol[1]![0]!, p0[p0.length >> 1]!], true);
      strip("nets_drag", s, 4, 0.08);
      s.scenes.pointerUp(s.at(p0[0]!));
      // Hint: a whole line is drawn out.
      s.step(0.5);
      s.button(151);
      strip("nets_hint", s, 4, 0.12);
      s.button(28);
      s.step(0.2);
      s.render();
      save("nets_undo", s.canvas);
    }

    // The last line mends the net: shine, thanks, reward, next net.
    {
      const s = setup(logic.newNets(6));
      s.step(1);
      const sol = s.live().net.solution;
      for (let i = 0; i < sol.length - 1; i++) s.drag(sol[i]!);
      s.step(0.5);
      s.drag(sol[sol.length - 1]!, true);
      s.render();
      save("nets_last", s.canvas);
      s.scenes.pointerUp(s.at(sol[sol.length - 1]!.at(-1)!));
      strip("nets_solve", s, 12, 0.25);
    }

    // Floats with their marks, large.
    {
      const s = setup(netAt(14, 2));
      s.step(1);
      s.render();
      const geo = s.scene.geo();
      const c = new FakeCanvas();
      c.width = 180;
      c.height = geo.cell * 4 + 10;
      c.getContext().drawImage(s.canvas, 0, geo.y - 5, 180, c.height, 0, 0, 180, c.height);
      save("nets_floats", c, 5);
    }
  });
});
