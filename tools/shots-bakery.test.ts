// SPDX-FileCopyrightText: 2026 Tim Teichmann
// SPDX-License-Identifier: AGPL-3.0-only
/**
 * Screenshots of the Bakery, rendered with the software canvas into
 * shots/bakery_*.png. Run with
 * `SHOTS=1 npx vitest run tools/shots-bakery.test.ts`.
 */
import { describe, it } from "vitest";
import { FakeCanvas } from "./fakeCanvas";
import { H, save, shotKit } from "./shotkit";
import { stageReached } from "../src/trades/stage";

describe.runIf(process.env.SHOTS)("bakery screenshots", () => {
  it("renders", async () => {
    const kit = await shotKit();
    const { Gfx } = await import("../src/engine/gfx");
    const { BakeryScene } = await import("../src/trades/bakery/scene");
    const { pastrySprite } = await import("../src/trades/bakery/pastry");
    const logic = await import("../src/trades/bakery/logic");
    type State = import("../src/trades/bakery/logic").BakeryState;
    type Spot = import("../src/trades/bakery/logic").Spot;

    function setup(bk: State, h = H) {
      const { game, scenes, canvas, step, render } = kit.stage({ h, trades: { bakery: bk } });
      const scene = new BakeryScene(game);
      scenes.go(scene);
      const sc = scene as unknown as {
        s: State;
        home(i: number, s: Spot): { x: number; y: number; s: number };
      };
      const live = () => sc.s;
      /** Centre of a piece's first cell where it lies now. */
      const at = (i: number) => {
        const sp = live().spots[i]!;
        const h = sc.home(i, sp);
        const c = logic.rotated(live().batch.pieces[i]!.cells, sp[0])[0]!;
        return { x: h.x + c[0] * h.s + h.s / 2, y: h.y + c[1] * h.s + h.s / 2 };
      };
      /** Where the same cell would be with the piece at `spot`. */
      const atSpot = (i: number, spot: Spot) => {
        const h = sc.home(i, spot);
        const c = logic.rotated(live().batch.pieces[i]!.cells, spot[0])[0]!;
        return { x: h.x + c[0] * h.s + h.s / 2, y: h.y + c[1] * h.s + h.s / 2 };
      };
      const tap = (i: number) => {
        const p = at(i);
        scenes.pointerDown(p);
        scenes.pointerUp(p);
      };
      /** Drag piece `i` to `spot` in a few steps; returns frames on the way if `frames` is given. */
      const dragTo = (i: number, spot: Spot, onStep?: () => void) => {
        const a = at(i);
        const b = atSpot(i, spot);
        scenes.pointerDown(a);
        for (let k = 1; k <= 6; k++) {
          // Aim where the cell should end up, plus the lift the scene adds.
          scenes.pointerMove({ x: a.x + ((b.x - a.x) * k) / 6, y: a.y + ((b.y + 6 - a.y) * k) / 6 });
          step(0.05);
          onStep?.();
        }
        scenes.pointerUp({ x: b.x, y: b.y + 6 });
      };
      return { game, scenes, canvas, step, render, tap, dragTo, at, live, h };
    }

    function strip(name: string, s: ReturnType<typeof setup>, n: number, dt: number, crop = { y: 0, h: s.canvas.height }, each?: (k: number) => void) {
      const per = Math.min(4, n);
      const out = new FakeCanvas();
      out.width = (180 + 4) * per;
      out.height = (crop.h + 4) * Math.ceil(n / per);
      for (let k = 0; k < n; k++) {
        each?.(k);
        s.render();
        out.getContext().drawImage(s.canvas, 0, crop.y, 180, crop.h, (k % per) * 184, Math.floor(k / per) * (crop.h + 4), 180, crop.h);
        s.step(dt);
      }
      save(name, out, 2);
    }

    const batchAt = (baked: number, seed = 5) => {
      const bk = logic.newBakery(seed);
      bk.baked = baked; bk.stage = stageReached(logic.STAGE_AT, baked);
      logic.makeBatch(bk);
      return bk;
    };

    /** Put the first `n` pieces of the solution on the tray. */
    const partly = (bk: State, n: number) => {
      const sol = logic.solve(bk.batch).first!;
      for (let i = 0; i < n; i++) logic.place(bk, i, sol[i]!);
      return bk;
    };

    // The first batch, sliding in, and harder ones at both screen extremes.
    {
      const s = setup(logic.newBakery(3));
      strip("bakery_enter", s, 6, 0.12);
      s.step(1);
      s.render();
      save("bakery", s.canvas);
      for (const h of [320, 380, 640]) {
        for (const [baked, tag] of [[5, "mid"], [30, "hard"]] as const) {
          const t = setup(partly(batchAt(baked, 7), 3), h);
          t.step(2);
          t.render();
          save(`bakery_${tag}_${h}`, t.canvas);
        }
      }
    }

    // Drag a pastry onto the tray, turn one, and turn one on the tray.
    {
      const bk = batchAt(3, 21);
      const s = setup(bk);
      s.step(1.5);
      const sol = logic.solve(s.live().batch).first!;
      const frames: (() => void)[] = [];
      void frames;
      // Turn piece 0 until it matches the solution, then drag it.
      s.tap(0);
      strip("bakery_turn", s, 4, 0.06, { y: 150, h: 200 });
      while (s.live().spots[0]![0] !== sol[0]![0]) s.tap(0);
      s.step(0.4);
      const shots: FakeCanvas[] = [];
      s.dragTo(0, sol[0]!, () => {
        s.render();
        const c = new FakeCanvas();
        c.width = 180;
        c.height = s.h;
        c.getContext().drawImage(s.canvas, 0, 0);
        shots.push(c);
      });
      strip("bakery_drop", s, 6, 0.05);
      const out = new FakeCanvas();
      out.width = 184 * 3;
      out.height = s.h;
      [1, 3, 5].forEach((k, j) => out.getContext().drawImage(shots[k]!, j * 184, 0));
      save("bakery_drag", out, 2);
    }

    // A hint, and a stuck tray asking to lift a piece.
    {
      const s = setup(batchAt(6, 4));
      s.step(1.5);
      s.scenes.pointerDown({ x: 151, y: s.h - 12 });
      s.scenes.pointerUp({ x: 151, y: s.h - 12 });
      s.step(0.3);
      s.render();
      save("bakery_hint", s.canvas);
    }

    // The last piece fills the tray: thanks, reward, next batch.
    {
      const bk = batchAt(2, 6);
      const sol = logic.solve(bk.batch).first!;
      const last = bk.batch.pieces.length - 1;
      for (let i = 0; i < last; i++) logic.place(bk, i, sol[i]!);
      bk.spots[last] = [sol[last]![0], -1, -1];
      const s = setup(bk);
      s.step(1.5);
      s.dragTo(last, sol[last]!);
      strip("bakery_solve", s, 12, 0.25);
    }

    // A cherry tart and its warm spot; then filled with the tart there, it bakes golden.
    {
      let seed = 1;
      while (logic.newBakery(seed, 3).batch.tart === undefined) seed++;
      const fresh = logic.newBakery(seed, 3);
      const s0 = setup(JSON.parse(JSON.stringify(fresh)) as State);
      s0.step(1.5);
      s0.render();
      save("bakery_tart", s0.canvas);
      const bk = fresh;
      let golden: Spot[] | null = null;
      logic.solve(bk.batch, [], 40, 20_000, (spots) => { if (!golden && logic.tartOnWarm(bk.batch, spots)) golden = spots.map((x) => [...x] as Spot); });
      const sol = golden!;
      const last = bk.batch.tart === 0 ? 1 : 0;
      sol.forEach((sp, i) => { if (i !== last) logic.place(bk, i, sp); });
      bk.spots[last] = [sol[last]![0], -1, -1];
      const s = setup(bk);
      s.step(1.5);
      s.render();
      save("bakery_tart_placed", s.canvas);
      s.dragTo(last, sol[last]!);
      strip("bakery_tart_golden", s, 8, 0.15);
    }

    // Every pastry look, at towel and tray sizes.
    {
      const c = new FakeCanvas();
      c.width = 180;
      c.height = 120;
      const g = new Gfx(c.getContext() as never, 180, 120);
      g.clear("u");
      const shapes: [number, number][][] = [
        [[0, 0], [1, 0], [2, 0], [1, 1]],
        [[0, 0], [0, 1], [1, 1], [1, 2], [2, 2]],
      ];
      for (let k = 0; k < logic.KINDS; k++) {
        const x = 4 + (k % 4) * 44;
        const y = 4 + Math.floor(k / 4) * 58;
        g.sprite(pastrySprite(shapes[0]!, k, 9), x, y);
        g.sprite(pastrySprite(logic.normalise(shapes[1]!), k, 13), x, y + 20);
      }
      save("bakery_pastries", c, 4);
    }
  });
});
