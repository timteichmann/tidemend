// SPDX-FileCopyrightText: 2026 Tim Teichmann
// SPDX-License-Identifier: AGPL-3.0-only
/**
 * Screenshots of the Cider Press, rendered with the software canvas into
 * shots/cider_*.png. Run with `SHOTS=1 npx vitest run tools/shots-cider.test.ts`.
 */
import { describe, it } from "vitest";
import { FakeCanvas } from "./fakeCanvas";
import { H, save, shotKit } from "./shotkit";

describe.runIf(process.env.SHOTS)("cider press screenshots", () => {
  it("renders", async () => {
    const kit = await shotKit();
    const { CiderScene } = await import("../src/trades/cider/scene");
    const logic = await import("../src/trades/cider/logic");
    type State = import("../src/trades/cider/logic").CiderState;
    type Point = { x: number; y: number };

    function setup(cs: State, h = H) {
      const { game, scenes, canvas, step, render } = kit.stage({ h, trades: { cider: cs } });
      const scene = new CiderScene(game);
      scenes.go(scene);
      const press = (p: Point) => {
        scenes.pointerDown(p);
        scenes.pointerUp(p);
      };
      const sc = scene as unknown as { centre(i: number): Point; s: State };
      /** Tap square `i` of the cellar. */
      const tap = (i: number) => press(sc.centre(i));
      const button = (k: number) => {
        const bw = 52;
        const gap = Math.floor((180 - 3 * bw) / 4);
        press({ x: gap * (k + 1) + bw * k + bw / 2, y: h - 12 });
      };
      return { game, scenes, canvas, step, render, tap, button, state: () => sc.s, h };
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

    /** Follow the hint for one push, through the scene: walk to the side, then tap the crate. */
    const push = (s: ReturnType<typeof setup>) => {
      const h = logic.hint(s.state());
      if (!h || h.kind !== "push") return;
      if (s.state().worker !== h.stand) s.tap(h.stand);
      s.step(1);
      s.tap(s.state().crates[h.crate]!);
      s.step(0.3);
    };

    // The first cellar sliding in, a hint, a walk and a push.
    {
      const s = setup(logic.newCider(5, 1));
      strip("cider_enter", s, 4, 0.15);
      s.step(1);
      s.render();
      save("cider", s.canvas);
      s.button(2);
      s.step(0.1);
      s.render();
      save("cider_hint", s.canvas);
      const h = logic.hint(s.state())!;
      if (h.kind === "push") s.tap(h.stand);
      strip("cider_walk", s, 4, 0.07);
      s.step(1);
      if (h.kind === "push") s.tap(s.state().crates[h.crate]!);
      strip("cider_push", s, 4, 0.04);
    }

    // The hardest cellars, at both screen extremes.
    for (const h of [320, 640]) {
      const s = setup(logic.newCider(3, 5), h);
      s.step(1);
      push(s);
      push(s);
      s.render();
      save(`cider_hard_${h}`, s.canvas);
    }

    // Russets and the hatch, then the russets pushed down it.
    {
      let seed = 1;
      while (logic.newCider(seed, 3).puzzle.russet === undefined) seed++;
      const s = setup(logic.newCider(seed, 3));
      s.step(1);
      s.render();
      save("cider_russets", s.canvas);
      const p = s.state().puzzle;
      const sol = logic.solve(p, s.state(), 200_000, true)!;
      for (const m of sol) {
        const st = s.state();
        const c = st.crates[m.crate]!;
        const stand = logic.step(p, c, ((m.dir + 2) % 4) as never);
        if (st.worker !== stand) s.tap(stand);
        s.step(1);
        const last = m.crate === p.russet && logic.step(p, c, m.dir) === p.hatch;
        s.tap(c);
        if (last) {
          strip("cider_russets_down", s, 8, 0.1);
          break;
        }
        s.step(0.3);
      }
    }

    // A cellar played out by hints: the last crate pressed, thanks, and the next cellar.
    {
      const s = setup(logic.newCider(7, 2));
      s.step(1);
      for (let n = 0; n < s.state().puzzle.pushes - 1; n++) push(s);
      s.render();
      save("cider_almost", s.canvas);
      push(s);
      strip("cider_solve", s, 12, 0.25);
    }
  });
});
