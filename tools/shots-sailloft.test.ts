// SPDX-FileCopyrightText: 2026 Tim Teichmann
// SPDX-License-Identifier: AGPL-3.0-only
/**
 * Screenshots of the Sail Loft, rendered with the software canvas into
 * shots/sailloft_*.png. Run with
 * `SHOTS=1 npx vitest run tools/shots-sailloft.test.ts`.
 */
import { describe, it } from "vitest";
import { FakeCanvas } from "./fakeCanvas";
import { H, save, shotKit } from "./shotkit";
import { stageReached } from "../src/trades/stage";

describe.runIf(process.env.SHOTS)("sail loft screenshots", () => {
  it("renders", async () => {
    const kit = await shotKit();
    const { Gfx } = await import("../src/engine/gfx");
    await import("../src/trades/sailloft/sprites");
    const { SailloftScene } = await import("../src/trades/sailloft/scene");
    const logic = await import("../src/trades/sailloft/logic");
    const { MOTIFS } = await import("../src/trades/sailloft/motifs");
    type State = import("../src/trades/sailloft/logic").SailloftState;

    function setup(sl: State, h = H) {
      const { game, scenes, canvas, step, render } = kit.stage({ h, trades: { sailloft: sl } });
      const scene = new SailloftScene(game);
      scenes.go(scene);
      const at = (i: number) => scene.cellCenter(i);
      const tap = (i: number) => { scenes.pointerDown(at(i)); scenes.pointerUp(at(i)); };
      const drag = (a: number, b: number) => { scenes.pointerDown(at(a)); scenes.pointerMove(at(b)); };
      const up = (b: number) => scenes.pointerUp(at(b));
      const press = (x: number, y: number) => { scenes.pointerDown({ x, y }); scenes.pointerUp({ x, y }); };
      const live = () => (scene as unknown as { s: State }).s;
      return { game, scenes, scene, canvas, step, render, tap, drag, up, press, live, h };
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

    const sailAt = (solved: number, seed = 5) => {
      const sl = logic.newSailloft(seed);
      sl.solved = solved; sl.stage = stageReached(logic.STAGE_AT, solved);
      logic.makePuzzle(sl);
      return sl;
    };
    /** A state showing the given motif. */
    const withMotif = (id: string) => {
      const sl = logic.newSailloft(1);
      const m = MOTIFS.find((x) => x.id === id)!;
      sl.puzzle = { ...sl.puzzle, motif: id, name: m.name, rows: [...m.rows] };
      sl.cells = new Array(m.rows.length ** 2).fill(0);
      return sl;
    };
    /** Mark part of the solution, as a player halfway through would have. */
    const halfway = (sl: State, share: number) => {
      const n = sl.puzzle.rows.length;
      sl.puzzle.rows.forEach((row, r) => [...row].forEach((ch, c) => {
        if ((r * 7 + c * 3) % 10 < share * 10) sl.cells[r * n + c] = ch === "." ? logic.CROSS : logic.FILL;
      }));
    };

    // The first sail, sliding in, and a mid-game sail.
    {
      const s = setup(logic.newSailloft(3));
      strip("sailloft_enter", s, 4, 0.12);
      s.step(1);
      s.render();
      save("sailloft", s.canvas);
    }
    // Every size at both screen extremes, half done.
    for (const [id, solved] of [["anchor", 6], ["lighthouse", 10], ["ship", 20]] as const) {
      for (const h of [320, 640]) {
        const sl = withMotif(id);
        sl.solved = solved; sl.stage = stageReached(logic.STAGE_AT, solved);
        halfway(sl, 0.5);
        const t = setup(sl, h);
        t.step(1.5);
        t.render();
        save(`sailloft_${id}_${h}`, t.canvas);
      }
    }
    {
      const sl = sailAt(30, 8);
      const t = setup(sl, 380);
      t.step(1.5);
      t.render();
      save("sailloft_hard_380", t.canvas);
    }

    // Dragging a row: the preview, the count tag, then lifting.
    {
      const sl = withMotif("dinghy");
      const s = setup(sl);
      s.step(1.5);
      s.drag(15, 19);
      s.step(0.05);
      s.render();
      save("sailloft_drag", s.canvas);
      s.up(19);
      strip("sailloft_stroke", s, 4, 0.05, { y: 60, h: 200 });
      // Cross mode: mark a column.
      s.press(71, s.h - 12);
      s.drag(0, 10);
      s.up(10);
      s.step(0.4);
      s.render();
      save("sailloft_cross", s.canvas);
      // A hint.
      s.press(159, s.h - 12);
      s.step(0.1);
      s.render();
      save("sailloft_hint", s.canvas);
    }
    // A mistake hint.
    {
      const sl = withMotif("heart");
      sl.cells[0] = logic.FILL;
      sl.cells[6] = logic.FILL;
      const s = setup(sl);
      s.step(1.5);
      s.press(159, s.h - 12);
      s.step(0.15);
      s.render();
      save("sailloft_mistake", s.canvas);
    }

    // The last stroke finishes the sail: colour reveal, thanks, reward, next.
    for (const id of ["anchor", "ship"]) {
      const sl = withMotif(id);
      const n = sl.puzzle.rows.length;
      sl.puzzle.rows.forEach((row, r) => [...row].forEach((ch, c) => (sl.cells[r * n + c] = ch === "." ? 0 : 1)));
      const last = sl.puzzle.rows[n - 1]!.indexOf(sl.puzzle.rows[n - 1]!.replace(/\./g, "")[0]!);
      sl.cells[(n - 1) * n + last] = 0;
      const s = setup(sl);
      s.step(1.5);
      s.tap((n - 1) * n + last);
      strip(`sailloft_solve_${id}`, s, 12, 0.12);
      s.step(1);
      s.render();
      save(`sailloft_done_${id}`, s.canvas);
    }

    // An heirloom finished: its colours, the label, and the extra canvas.
    {
      const { HEIRLOOMS } = await import("../src/trades/heirlooms");
      const h = HEIRLOOMS.find((x) => x.id === "heirloom_crest")!;
      const sl = logic.newSailloft(1);
      sl.puzzle = { ...sl.puzzle, motif: h.id, name: h.name, rows: [...h.rows] };
      const n = h.rows.length;
      sl.cells = h.rows.flatMap((row) => [...row].map((ch) => (ch === "." ? 0 : 1)));
      sl.cells[(n - 1) * n + 2] = 0;
      const s = setup(sl);
      s.step(1.5);
      s.tap((n - 1) * n + 2);
      s.step(1.6);
      strip("sailloft_heirloom", s, 4, 0.25);
    }
    {
      const sl = withMotif("star");
      sl.puzzle.rows.forEach((row, r) => [...row].forEach((ch, c) => (sl.cells[r * 5 + c] = ch === "." ? 0 : 1)));
      sl.cells[2] = 0;
      const s = setup(sl);
      s.step(1.5);
      s.tap(2);
      s.step(2.5);
      s.press(90, s.h - 12);
      strip("sailloft_next", s, 8, 0.1);
    }

    // All motifs, revealed, on one sheet.
    {
      const per = 6;
      const cellPx = 6;
      const box = 10 * cellPx + 6;
      const sheet = new FakeCanvas();
      sheet.width = per * box;
      sheet.height = Math.ceil(MOTIFS.length / per) * box;
      const sg = new Gfx(sheet.getContext() as never, sheet.width, sheet.height);
      sg.clear("b");
      MOTIFS.forEach((m, k) => {
        const x0 = (k % per) * box + 3;
        const y0 = Math.floor(k / per) * box + 3;
        sg.rect(x0, y0, 10 * cellPx, 10 * cellPx, "f");
        const on = (r: number, c: number) => m.rows[r]?.[c] !== undefined && m.rows[r]![c] !== ".";
        m.rows.forEach((row, r) => [...row].forEach((ch, c) => {
          if (ch === ".") return;
          const x = x0 + c * cellPx;
          const y = y0 + r * cellPx;
          sg.rect(x, y, cellPx, cellPx, ch as never);
          // The same ink outline as the reveal draws.
          if (!on(r - 1, c)) sg.rect(x, y, cellPx, 1, "0");
          if (!on(r + 1, c)) sg.rect(x, y + cellPx - 1, cellPx, 1, "0");
          if (!on(r, c - 1)) sg.rect(x, y, 1, cellPx, "0");
          if (!on(r, c + 1)) sg.rect(x + cellPx - 1, y, 1, cellPx, "0");
        }));
      });
      save("sailloft_motifs", sheet, 3);
    }
  });
});
