// SPDX-FileCopyrightText: 2026 Tim Teichmann
// SPDX-License-Identifier: AGPL-3.0-only
/**
 * Screenshots of the Cargo Dock, rendered with the software canvas into
 * shots/quay_*.png. Run with `SHOTS=1 npx vitest run tools/shots-quay.test.ts`.
 */
import { describe, it } from "vitest";
import { FakeCanvas } from "./fakeCanvas";
import { H, save, shotKit } from "./shotkit";

describe.runIf(process.env.SHOTS)("stone quay screenshots", () => {
  it("renders", async () => {
    const kit = await shotKit();
    const { QuayScene } = await import("../src/trades/quay/scene");
    const logic = await import("../src/trades/quay/logic");
    type State = import("../src/trades/quay/logic").QuayState;
    type Point = { x: number; y: number };

    function setup(qs: State, h = H) {
      const { game, scenes, canvas, step, render } = kit.stage({ h, trades: { quay: qs } });
      const scene = new QuayScene(game);
      scenes.go(scene);
      type Geo = { S: number; x: number; y: number; barrowY: number; slots: number[] };
      const sc = scene as unknown as { geo(): Geo; s: State; slotTopLeft(k: number, st: unknown): Point };
      /** Drag the stone in barrow slot `slot` so its top left lands on bay `at`; `hold` stops before letting go. */
      const drag = (slot: number, at: number, hold = false) => {
        const g = sc.geo();
        const st = sc.s.barrow[slot]!;
        const tl = sc.slotTopLeft(slot, st);
        const from = { x: tl.x + 4, y: tl.y + 4 };
        scenes.pointerDown(from);
        scenes.pointerMove({ x: from.x + 6, y: from.y - 6 });
        step(0.2);
        // The stone is held a bay above the finger once lifted: aim the finger below its target.
        const lift = Math.round(g.S * 1.1);
        const to = { x: g.x + (at % 8) * g.S + (4 / 9) * g.S, y: g.y + Math.floor(at / 8) * g.S + (4 / 9) * g.S + lift };
        for (let k = 1; k <= 4; k++) scenes.pointerMove({ x: from.x + ((to.x - from.x) * k) / 4, y: from.y + ((to.y - from.y) * k) / 4 });
        step(0.05);
        if (!hold) scenes.pointerUp(to);
      };
      const button = (k: number) => {
        const bw = 52;
        const gap = Math.floor((180 - 3 * bw) / 4);
        const p = { x: gap * (k + 1) + bw * k + bw / 2, y: h - 12 };
        scenes.pointerDown(p);
        scenes.pointerUp(p);
      };
      return { game, scenes, canvas, step, render, drag, button, state: () => sc.s, h };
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

    /** Follow hints through the scene until a course is about to be laid. */
    const playHints = (s: ReturnType<typeof setup>, moves: number) => {
      for (let k = 0; k < moves && !logic.isSolved(s.state()); k++) {
        const h = logic.hint(s.state())!;
        const before = s.state().history.length;
        s.drag(h.slot, h.at);
        if (s.state().history.length === before) throw new Error(`drop missed: slot ${h.slot} at ${h.at}`);
        s.step(0.6);
      }
    };

    // The first frame, a stone held over it, a course laid.
    {
      const s = setup(logic.newQuay(5, 1));
      s.step(1);
      s.render();
      save("quay", s.canvas);
      const h = logic.hint(s.state())!;
      s.drag(h.slot, h.at, true);
      s.render();
      save("quay_drag", s.canvas);
      s.scenes.pointerCancel();
      s.step(0.5);
      let k = 0;
      // Play on until the next move lays a course, then film it.
      while (k++ < 40) {
        const n = logic.hint(s.state())!;
        const g = [...s.state().grid];
        for (const i of logic.cover(s.state().barrow[n.slot]!.shape, n.at)!) g[i] = 1;
        const { rows, cols } = logic.fullLines(g);
        if (rows.length + cols.length) {
          s.drag(n.slot, n.at, true);
          s.render();
          save("quay_course_ready", s.canvas);
          s.scenes.pointerUp({ x: 0, y: 0 });
          s.scenes.pointerCancel();
          s.drag(n.slot, n.at);
          strip("quay_course", s, 4, 0.12);
          break;
        }
        s.drag(n.slot, n.at);
        s.step(0.6);
      }
    }

    // The hardest frames, with rubble, at both screen extremes, a few stones in.
    for (const h of [320, 640]) {
      const s = setup(logic.newQuay(3, 5), h);
      s.step(1);
      playHints(s, 4);
      s.button(2);
      s.step(0.2);
      s.render();
      save(`quay_hard_${h}`, s.canvas);
    }

    // An order with a carved stone, played to the end.
    {
      let seed = 1;
      while (logic.newQuay(seed, 3).puzzle.carveAt !== 0) seed++;
      const s = setup(logic.newQuay(seed, 3));
      s.step(1);
      s.render();
      save("quay_carved", s.canvas);
      while (logic.coursesLeft(s.state()) > 1) playHints(s, 1);
      s.render();
      save("quay_almost", s.canvas);
      // Once the order is handed in, the state already holds the next one: watch the count.
      while (s.state().solved === 0) {
        const h = logic.hint(s.state())!;
        s.drag(h.slot, h.at);
        if (s.state().solved === 0) s.step(0.6);
      }
      strip("quay_solve", s, 12, 0.25);
    }
  });
});
