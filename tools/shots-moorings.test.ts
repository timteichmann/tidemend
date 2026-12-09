// SPDX-FileCopyrightText: 2026 Tim Teichmann
// SPDX-License-Identifier: AGPL-3.0-only
/**
 * Screenshots of the Moorings, rendered with the software canvas into
 * shots/moorings_*.png. Run with `SHOTS=1 npx vitest run tools/shots-moorings.test.ts`.
 */
import { describe, it } from "vitest";
import { FakeCanvas } from "./fakeCanvas";
import { H, save, shotKit } from "./shotkit";

describe.runIf(process.env.SHOTS)("moorings screenshots", () => {
  it("renders", async () => {
    const kit = await shotKit();
    const { MooringsScene } = await import("../src/trades/moorings/scene");
    const logic = await import("../src/trades/moorings/logic");
    type State = import("../src/trades/moorings/logic").MooringsState;
    type Point = { x: number; y: number };

    function setup(ms: State, h = H) {
      const { game, scenes, canvas, step, render } = kit.stage({ h, trades: { moorings: ms } });
      const scene = new MooringsScene(game);
      scenes.go(scene);
      const press = (p: Point) => {
        scenes.pointerDown(p);
        scenes.pointerUp(p);
      };
      type Geo = { S: number; x: number; y: number };
      const sc = scene as unknown as { geo(): Geo; s: State };
      const centre = (i: number): Point => {
        const g = sc.geo();
        const cols = sc.s.puzzle.cols;
        return { x: g.x + (i % cols) * g.S + g.S / 2, y: g.y + Math.floor(i / cols) * g.S + g.S / 2 };
      };
      /** Tap square `i` of the field. */
      const tap = (i: number) => press(centre(i));
      /** Drag from square `a` to square `b`, through the squares between. */
      const drag = (cells: number[]) => {
        scenes.pointerDown(centre(cells[0]!));
        for (const i of cells.slice(1)) scenes.pointerMove(centre(i));
        scenes.pointerUp(centre(cells[cells.length - 1]!));
      };
      const button = (k: number) => {
        const bw = 52;
        const gap = Math.floor((180 - 3 * bw) / 4);
        press({ x: gap * (k + 1) + bw * k + bw / 2, y: h - 12 });
      };
      return { game, scenes, canvas, step, render, tap, drag, button, state: () => sc.s, h };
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

    // The first field sliding in, a boat, a water mark, a drag of water and a hint.
    {
      const s = setup(logic.newMoorings(5, 1));
      strip("moorings_enter", s, 4, 0.15);
      s.step(1);
      s.render();
      save("moorings", s.canvas);
      const p = s.state().puzzle;
      const open = (i: number) => !p.buoys.includes(i) && !p.boats.includes(i);
      s.tap(p.boats[0]!);
      const water = [...Array(p.cols * p.rows).keys()].filter(open);
      s.tap(water[0]!);
      s.tap(water[0]!);
      s.step(0.5);
      s.drag(water.slice(1, 4));
      s.step(0.5);
      s.button(2);
      s.step(0.2);
      s.render();
      save("moorings_play", s.canvas);
      // A wrong boat beside another: shown in red.
      const next = p.boats[1]!;
      const touch = [next - 1, next + 1, next - p.cols, next + p.cols].find((i) => i >= 0 && i < p.cols * p.rows && open(i));
      if (touch !== undefined) {
        s.tap(next);
        s.tap(touch);
        s.step(0.1);
        s.render();
        save("moorings_wrong", s.canvas);
      }
    }

    // The hardest fields, at both screen extremes, half moored.
    for (const h of [320, 640]) {
      const s = setup(logic.newMoorings(3, 5), h);
      s.step(1);
      const b = s.state().puzzle.boats;
      for (const i of b.slice(0, Math.floor(b.length / 2))) s.tap(i);
      s.step(1);
      s.render();
      save(`moorings_hard_${h}`, s.canvas);
    }

    // A field moored boat by boat: the last boat, the thanks and the next field.
    {
      let seed = 7;
      while (logic.newMoorings(seed, 3).puzzle.barge === undefined) seed++;
      const s = setup(logic.newMoorings(seed, 3));
      s.step(1);
      s.render();
      save("moorings_barge", s.canvas);
      const barge = logic.bargeBoat(s.state().puzzle)!;
      s.tap(barge);
      for (const i of s.state().puzzle.boats.filter((k) => k !== barge).slice(0, -1)) s.tap(i);
      s.step(1);
      s.render();
      save("moorings_almost", s.canvas);
      s.tap(s.state().puzzle.boats.filter((k) => k !== barge).slice(-1)[0]!);
      strip("moorings_solve", s, 12, 0.25);
    }
  });
});
