// SPDX-FileCopyrightText: 2026 Tim Teichmann
// SPDX-License-Identifier: AGPL-3.0-only
/**
 * Screenshots of the Smithy, rendered with the software canvas into
 * shots/smithy_*.png. Run with `SHOTS=1 npx vitest run tools/shots-smithy.test.ts`.
 */
import { describe, it } from "vitest";
import { FakeCanvas } from "./fakeCanvas";
import { H, save, shotKit } from "./shotkit";
import { stageReached } from "../src/trades/stage";

describe.runIf(process.env.SHOTS)("smithy screenshots", () => {
  it("renders", async () => {
    const kit = await shotKit();
    const { SmithyScene } = await import("../src/trades/smithy/scene");
    const logic = await import("../src/trades/smithy/logic");
    type State = import("../src/trades/smithy/logic").SmithyState;
    type Point = { x: number; y: number };

    function setup(sm: State, h = H) {
      const { game, scenes, canvas, step, render } = kit.stage({ h, trades: { smithy: sm } });
      const scene = new SmithyScene(game);
      scenes.go(scene);
      const pos = (i: number) => (scene as unknown as { rivetPos(i: number): Point }).rivetPos(i);
      const live = () => (scene as unknown as { s: State }).s;
      /** Drag from one rivet towards another. */
      const drag = (a: number, b: number, stop = true) => {
        const pa = pos(a);
        const pb = pos(b);
        scenes.pointerDown(pa);
        scenes.pointerMove({ x: (pa.x + pb.x) / 2, y: (pa.y + pb.y) / 2 });
        if (stop) scenes.pointerUp({ x: (pa.x + pb.x) / 2, y: (pa.y + pb.y) / 2 });
      };
      const press = (x: number, y: number) => {
        scenes.pointerDown({ x, y });
        scenes.pointerUp({ x, y });
      };
      return { game, scenes, canvas, step, render, pos, drag, press, live, h };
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
      const sm = logic.newSmithy(seed);
      sm.solved = solved; sm.stage = stageReached(logic.STAGE_AT, solved);
      logic.makePuzzle(sm);
      return sm;
    };

    /** Put on every link of the answer for these spans (all of them by default). */
    const answer = (sm: State, only?: (k: number) => boolean) => {
      const sol = logic.reason(sm.puzzle).links!;
      sol.forEach((n, k) => {
        if (only && !only(k)) return;
        for (let i = 0; i < n; i++) logic.work(sm, k);
      });
      return sol;
    };

    // The first plate, the plate sliding in, and hard plates at both screen extremes.
    {
      const s = setup(at(0));
      strip("smithy_enter", s, 8, 0.08);
      s.step(1);
      s.render();
      save("smithy", s.canvas);
      for (const h of [320, 640]) {
        const t = setup(at(14, 3), h);
        t.step(1);
        t.render();
        save(`smithy_hard_${h}`, t.canvas);
      }
    }

    // Half done: hot, cool and over-full rivets, a double chain glowing fresh, and a drag preview.
    {
      const sm = at(6, 9);
      answer(sm, (k) => k % 2 === 0);
      const s = setup(sm);
      s.step(1);
      const spans = logic.spansOf(sm.puzzle);
      const free = spans.findIndex((_, k) => sm.links[k] === 0 && logic.blockers(sm, k).length === 0);
      const sp = spans[free]!;
      s.drag(sp.a, sp.b);
      s.drag(sp.a, sp.b);
      s.render();
      save("smithy_mid", s.canvas);
      s.step(1);
      const other = spans.findIndex((_, k) => sm.links[k] === 0 && logic.blockers(sm, k).length === 0);
      if (other >= 0) s.drag(spans[other]!.a, spans[other]!.b, false);
      s.render();
      save("smithy_drag", s.canvas);
      s.scenes.pointerCancel();
      // A refused crossing.
      const blocked = spans.findIndex((_, k) => logic.blockers(s.live(), k).length > 0);
      if (blocked >= 0) {
        s.drag(spans[blocked]!.a, spans[blocked]!.b);
        strip("smithy_cross", s, 4, 0.06);
      }
      s.press(180 - 30, s.h - 12);
      s.step(0.1);
      s.render();
      save("smithy_hint", s.canvas);
    }

    // The last link going on, and the plate cooling, thanking and sliding away.
    {
      const sm = at(3, 12);
      const sol = logic.reason(sm.puzzle).links!;
      const last = sol.findIndex((n) => n > 0);
      answer(sm, (k) => k !== last);
      for (let i = 1; i < sol[last]!; i++) logic.work(sm, last);
      const s = setup(sm);
      s.step(1);
      const sp = logic.spansOf(sm.puzzle)[last]!;
      s.drag(sp.a, sp.b);
      strip("smithy_solve", s, 12, 0.25);
    }

    // A brass rivet, then the plate finished by following hints, which leave its link for last.
    {
      let seed = 1;
      while (logic.newSmithy(seed, 3).puzzle.brass === undefined) seed++;
      const sm = logic.newSmithy(seed, 3);
      const s = setup(sm);
      s.step(1);
      s.render();
      save("smithy_brass", s.canvas);
      for (let h = logic.hint(sm); h && !logic.isSolved({ ...sm, links: sm.links.map((n, k) => (k === h!.span ? (n + 1) % 3 : n)) }); h = logic.hint(sm)) logic.work(sm, h.span);
      const t = setup(sm);
      t.step(1);
      const sp = logic.spansOf(sm.puzzle)[logic.hint(sm)!.span]!;
      t.drag(sp.a, sp.b);
      strip("smithy_brass_sealed", t, 8, 0.25);
    }
  });
});
