// SPDX-FileCopyrightText: 2026 Tim Teichmann
// SPDX-License-Identifier: AGPL-3.0-only
/**
 * Screenshots of the Harbor, rendered with the software canvas into
 * shots/harbor_*.png. Run with
 * `SHOTS=1 npx vitest run tools/shots-harbor.test.ts`.
 */
import { mkdirSync, writeFileSync } from "node:fs";
import { describe, it } from "vitest";
import { FakeCanvas, toPng } from "./fakeCanvas";
import { stageReached } from "../src/trades/stage";

const OUT = new URL("../shots/", import.meta.url);

describe.runIf(process.env.SHOTS)("harbor screenshots", () => {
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
    const { HarborScene } = await import("../src/trades/harbor/scene");
    const { BOAT_W, boatLen, boatSprite } = await import("../src/trades/harbor/sprites");
    const logic = await import("../src/trades/harbor/logic");
    type State = import("../src/trades/harbor/logic").HarborState;
    type Pt = { x: number; y: number };

    const H = Number(process.env.SHOT_H ?? 380);

    function setup(hs: State, h = H) {
      const display = { w: 180, h, onResize: () => () => {} };
      const scenes = new SceneManager();
      const toasts = new Toasts();
      const state = newGameState();
      state.seenIntro = true;
      state.trades.harbor = hs;
      const game = new Game(state, display as never, scenes, toasts, new SaveManager(new MemoryStore(), 0),
        (g) => new TownScene(g), () => null);
      const canvas = new FakeCanvas();
      canvas.width = 180;
      canvas.height = h;
      const g = new Gfx(canvas.getContext() as never, 180, h);
      const scene = new HarborScene(game);
      scenes.go(scene);
      const step = (t: number) => {
        for (let n = 0; n < Math.round(t / 0.025); n++) { scenes.update(0.025); toasts.update(0.025); }
      };
      const render = () => { scenes.draw(g); toasts.draw(g); };
      const live = () => (scene as unknown as { hs: State }).hs;
      /** Centre of boat `i` where it is moored now. */
      const centre = (i: number): Pt => {
        const b = live().charter.boats[i]!;
        const at = (scene as unknown as { boatXY(b: unknown, q: number): Pt }).boatXY(b, live().pos[i]!);
        const len = boatLen(b.len);
        return { x: at.x + (b.v ? BOAT_W : len) / 2, y: at.y + (b.v ? len : BOAT_W) / 2 };
      };
      /** Drag boat `i` by `cells` along its line, in `frames` steps, rendering into `shots` if given. */
      const drag = (i: number, cells: number, frames = 6, shots?: () => void) => {
        const b = live().charter.boats[i]!;
        const p = centre(i);
        scenes.pointerDown(p);
        for (let k = 1; k <= frames; k++) {
          const d = (cells * 26 * k) / frames;
          scenes.pointerMove(b.v ? { x: p.x, y: p.y + d } : { x: p.x + d, y: p.y });
          step(0.03);
          shots?.();
        }
        const d = cells * 26;
        scenes.pointerUp(b.v ? { x: p.x, y: p.y + d } : { x: p.x + d, y: p.y });
      };
      return { game, scenes, scene, canvas, step, render, live, centre, drag, h };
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

    const charterAt = (solved: number, seed = 5) => {
      const hs = logic.newHarbor(seed);
      hs.solved = solved; hs.stage = stageReached(logic.STAGE_AT, solved);
      logic.makeCharter(hs);
      return hs;
    };

    // The first charter, boats drifting in, and a hard charter at both screen extremes.
    {
      const s = setup(logic.newHarbor(3));
      strip("harbor_enter", s, 5, 0.12);
      s.step(1);
      s.render();
      save("harbor", s.canvas);
      for (const h of [320, 640]) {
        const t = setup(charterAt(20, 8), h);
        t.step(2);
        t.render();
        save(`harbor_hard_${h}`, t.canvas);
      }
    }

    // A mid charter: drag a boat along the hinted move, then ask for a hint.
    {
      const s = setup(charterAt(8, 21));
      s.step(1.5);
      const m = logic.hint(s.live())!;
      const top = (s.scene as unknown as { by: number }).by - 30;
      const frames: FakeCanvas[] = [];
      const grab = () => {
        s.render();
        const c = new FakeCanvas();
        c.width = 180;
        c.height = 200;
        c.getContext().drawImage(s.canvas, 0, top, 180, 200, 0, 0, 180, 200);
        frames.push(c);
      };
      s.drag(m[0], m[2] - m[1], 4, grab);
      for (let k = 0; k < 4; k++) { s.step(0.05); grab(); }
      const out = new FakeCanvas();
      out.width = 184 * 4;
      out.height = 204 * 2;
      frames.forEach((c, k) => out.getContext().drawImage(c, 0, 0, 180, 200, (k % 4) * 184, Math.floor(k / 4) * 204, 180, 200));
      save("harbor_drag", out, 2);
      s.step(1);
      s.scenes.pointerDown({ x: 151, y: s.h - 12 });
      s.scenes.pointerUp({ x: 151, y: s.h - 12 });
      s.step(0.3);
      s.render();
      save("harbor_hint", s.canvas);
    }

    // The last move frees the barge: it sails out, thanks, reward, next basin.
    {
      const hs = charterAt(3, 6);
      const sol = logic.solve(hs.charter.boats, hs.charter.rocks, hs.pos)!;
      for (const [i, , to] of sol.slice(0, -1)) logic.slide(hs, i, to);
      const s = setup(hs);
      s.step(1.5);
      const [i, from, to] = sol[sol.length - 1]!;
      s.drag(i, to - from, 3);
      strip("harbor_solve", s, 12, 0.25);
    }

    // Every boat, large.
    {
      const c = new FakeCanvas();
      c.width = 180;
      c.height = 200;
      const g = new Gfx(c.getContext() as never, 180, 200);
      g.clear("3");
      let x = 4;
      let y = 4;
      const names: string[] = [boatSprite(2, true, 0, 0)];
      for (const len of [2, 3]) for (let look = 1; look < logic.LOOKS; look++) for (let kind = 0; kind < logic.KINDS[len as 2 | 3]; kind++) {
        if (look === kind + 1 || (look > 3 && kind === (look % 3))) names.push(boatSprite(len, true, look, kind));
      }
      for (const n of names) {
        const h = n.startsWith("hb_boat3") ? 74 : 48;
        if (x + 22 > 180) { x = 4; y += 78; }
        g.sprite(n, x, y);
        x += 25;
      }
      g.sprite("hb_rock", 4, 164);
      g.sprite("hb_buoy", 30, 166);
      g.sprite("hb_anchor", 54, 168);
      g.sprite(boatSprite(3, false, 2, 1), 76, 160);
      save("harbor_boats", c, 4);
    }
  });
});
