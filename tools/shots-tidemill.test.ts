// SPDX-FileCopyrightText: 2026 Tim Teichmann
// SPDX-License-Identifier: AGPL-3.0-only
/**
 * Screenshots of the Tide Mill, rendered with the software canvas into
 * shots/tidemill_*.png. Run with `SHOTS=1 npx vitest run tools/shots-tidemill.test.ts`.
 */
import { describe, it } from "vitest";
import { FakeCanvas } from "./fakeCanvas";
import { H, save, shotKit } from "./shotkit";

describe.runIf(process.env.SHOTS)("tide mill screenshots", () => {
  it("renders", async () => {
    const kit = await shotKit();
    const { TideMillScene } = await import("../src/trades/tidemill/scene");
    const logic = await import("../src/trades/tidemill/logic");
    type State = import("../src/trades/tidemill/logic").TideMillState;
    type Point = { x: number; y: number };

    function setup(ts: State, h = H) {
      const { game, scenes, canvas, step, render } = kit.stage({ h, trades: { tidemill: ts } });
      const scene = new TideMillScene(game);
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
      /** Tap square `i` of the floor. */
      const tap = (i: number) => press(centre(i));
      /** Hold square `i` until it pins. */
      const hold = (i: number) => {
        scenes.pointerDown(centre(i));
        step(0.5);
        scenes.pointerUp(centre(i));
      };
      const button = (k: number) => {
        const bw = 52;
        const gap = Math.floor((180 - 3 * bw) / 4);
        press({ x: gap * (k + 1) + bw * k + bw / 2, y: h - 12 });
      };
      return { game, scenes, canvas, step, render, tap, hold, button, state: () => sc.s, h };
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

    /** Turn square `i` until it lies the right way, through the scene. */
    const setRight = (s: ReturnType<typeof setup>, i: number) => {
      for (let k = 0; k < 4 && s.state().tiles[i] !== s.state().puzzle.solution[i]; k++) {
        s.tap(i);
        s.step(0.2);
      }
    };
    const wrong = (st: State) => logic.flumes(st.puzzle).filter((i) => st.tiles[i] !== st.puzzle.solution[i]);

    // The first floor sliding in with the water running in, a turn, a pin and a hint.
    {
      const s = setup(logic.newTideMill(5, 1));
      strip("tidemill_enter", s, 8, 0.12);
      s.step(1);
      s.render();
      save("tidemill", s.canvas);
      const i = wrong(s.state())[0]!;
      s.tap(i);
      strip("tidemill_turn", s, 4, 0.04);
      s.step(1);
      s.hold(wrong(s.state())[0] ?? i);
      s.step(0.5);
      s.button(2);
      s.step(0.1);
      s.render();
      save("tidemill_hint", s.canvas);
    }

    // The hardest floors, at both screen extremes, half set right.
    for (const h of [320, 640]) {
      const s = setup(logic.newTideMill(3, 5), h);
      s.step(1);
      const w = wrong(s.state());
      for (const i of w.slice(0, Math.floor(w.length / 2))) setRight(s, i);
      s.step(2);
      s.render();
      save(`tidemill_hard_${h}`, s.canvas);
    }

    // A floor set right flume by flume: the last turn, the saws running, thanks and the next floor.
    {
      const s = setup(logic.newTideMill(7, 2));
      s.step(1);
      const w = wrong(s.state());
      for (const i of w.slice(0, -1)) setRight(s, i);
      s.step(2);
      s.render();
      save("tidemill_almost", s.canvas);
      setRight(s, w[w.length - 1]!);
      strip("tidemill_solve", s, 12, 0.25);
    }

    // A grindstone on one wheel; the water led down to it alone, then the rest set right.
    {
      let seed = 1;
      while (logic.newTideMill(seed, 3).puzzle.stone === undefined) seed++;
      const s = setup(logic.newTideMill(seed, 3));
      s.step(1.5);
      s.render();
      save("tidemill_stone", s.canvas);
      // Every flume laid for the grindstone but its own wheel, turned away; three taps bring it round.
      const ts = logic.newTideMill(seed, 3);
      const stone = ts.puzzle.stone!;
      ts.tiles = logic.stoneFirst(ts.puzzle);
      ts.tiles[stone] = logic.turnCW(ts.tiles[stone]!);
      const r = setup(ts);
      r.step(1.5);
      for (let k = 0; k < 3; k++) { r.tap(stone); r.step(0.2); }
      r.step(1);
      r.render();
      save("tidemill_stone_first", r.canvas);
      const w = wrong(r.state());
      for (const i of w.slice(0, -1)) setRight(r, i);
      r.step(1);
      for (let k = 0; k < 4 && !logic.isSolved(r.state()); k++) { r.tap(w[w.length - 1]!); r.step(0.05); }
      strip("tidemill_stone_sharp", r, 8, 0.25);
    }
  });
});
