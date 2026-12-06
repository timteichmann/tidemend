// SPDX-FileCopyrightText: 2026 Tim Teichmann
// SPDX-License-Identifier: AGPL-3.0-only
/**
 * Screenshots of the Clam Flats, rendered with the software canvas into
 * shots/clams_*.png. Run with `SHOTS=1 npx vitest run tools/shots-clams.test.ts`.
 */
import { describe, it } from "vitest";
import { FakeCanvas } from "./fakeCanvas";
import { H, save, shotKit } from "./shotkit";

describe.runIf(process.env.SHOTS)("clam flats screenshots", () => {
  it("renders", async () => {
    const kit = await shotKit();
    const { ClamsScene } = await import("../src/trades/clams/scene");
    const logic = await import("../src/trades/clams/logic");
    type State = import("../src/trades/clams/logic").ClamState;
    type Point = { x: number; y: number };

    function setup(cf: State, h = H) {
      const { game, scenes, canvas, step, render } = kit.stage({ h, trades: { clams: cf } });
      const scene = new ClamsScene(game);
      scenes.go(scene);
      const press = (p: Point) => {
        scenes.pointerDown(p);
        scenes.pointerUp(p);
      };
      const sc = scene as unknown as { cellCentre(i: number): Point; s: State };
      /** Tap square `i` of the flat. */
      const tap = (i: number) => press(sc.cellCentre(i));
      /** Hold square `i` until it does the other tool's job. */
      const hold = (i: number) => {
        scenes.pointerDown(sc.cellCentre(i));
        step(0.5);
        scenes.pointerUp(sc.cellCentre(i));
      };
      const hintButton = () => press({ x: 90 + 14 + 25, y: h - 12 });
      return { game, scenes, canvas, step, render, tap, hold, hintButton, state: () => sc.s, h };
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

    const at = (stage: number, seed = 5) => logic.newClams(seed, stage);

    /** Follow hints for `n` steps straight in the state: mark proved clams, dig proved sand. */
    const play = (cf: State, n: number) => {
      for (let k = 0; k < n && !logic.isSolved(cf); k++) {
        const h = logic.hint(cf)!;
        if (h.kind === "dig") logic.dig(cf, h.cell);
        else logic.toggleMark(cf, h.cell);
      }
    };

    // The first flat as the tide draws back, then a dig, a hold to mark and a mistake.
    {
      const s = setup(at(1));
      strip("clams_enter", s, 4, 0.2);
      s.step(1);
      s.render();
      save("clams", s.canvas);
      const cf = s.state();
      const h = logic.hint(cf)!;
      s.hintButton();
      s.step(0.1);
      s.render();
      save("clams_hint", s.canvas);
      if (h.kind === "dig") s.tap(h.cell);
      else s.hold(h.cell);
      strip("clams_dig", s, 4, 0.06);
      const clam = cf.puzzle.clams.find((c) => !cf.marks.includes(c))!;
      s.tap(clam);
      s.step(0.15);
      s.render();
      save("clams_escape", s.canvas);
    }

    // A flat part read, with stakes on the proven clams.
    {
      const cf = at(3, 7);
      play(cf, 6);
      for (const c of cf.puzzle.clams.slice(0, 4)) if (!cf.marks.includes(c)) logic.toggleMark(cf, c);
      const s = setup(cf);
      s.step(1);
      s.render();
      save("clams_marks", s.canvas);
    }

    // Half-read flats at the hardest stage, at both screen extremes.
    for (const h of [320, 640]) {
      const cf = at(5, 3);
      play(cf, 25);
      const s = setup(cf, h);
      s.step(1);
      s.render();
      save(`clams_hard_${h}`, s.canvas);
    }

    // The last square dug: clams pop up, the tide comes in and draws back off the next flat.
    {
      const cf = at(2, 7);
      for (;;) {
        const h = logic.hint(cf)!;
        if (h.kind !== "dig") {
          logic.toggleMark(cf, h.cell);
          continue;
        }
        const copy = JSON.parse(JSON.stringify(cf)) as State;
        logic.dig(copy, h.cell);
        if (logic.isSolved(copy)) break;
        logic.dig(cf, h.cell);
      }
      const s = setup(cf);
      s.step(1);
      s.tap(logic.hint(s.state())!.cell);
      strip("clams_solve", s, 12, 0.25);
    }

    // A flat with a pearl: shown on the card, then found when the last square is dug.
    {
      const cf = at(2, 7);
      cf.puzzle.pearl = cf.puzzle.clams[Math.floor(cf.puzzle.clams.length / 2)];
      const s0 = setup(JSON.parse(JSON.stringify(cf)) as State);
      s0.step(1);
      s0.render();
      save("clams_pearl", s0.canvas);
      for (;;) {
        const h = logic.hint(cf)!;
        if (h.kind !== "dig") {
          logic.toggleMark(cf, h.cell);
          continue;
        }
        const copy = JSON.parse(JSON.stringify(cf)) as State;
        logic.dig(copy, h.cell);
        if (logic.isSolved(copy)) break;
        logic.dig(cf, h.cell);
      }
      const s = setup(cf);
      s.step(1);
      s.tap(logic.hint(s.state())!.cell);
      strip("clams_pearl_found", s, 8, 0.2);
    }
  });
});
