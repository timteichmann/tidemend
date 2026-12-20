// SPDX-FileCopyrightText: 2026 Tim Teichmann
// SPDX-License-Identifier: AGPL-3.0-only
/**
 * Screenshots of the Tavern's other tables, Klondike, Pyramid and Poker
 * Squares, and the signs that switch between them, into
 * shots/tavern_klondike_*.png, shots/tavern_pyramid_*.png and
 * shots/tavern_squares_*.png. Run with
 * `SHOTS=1 npx vitest run tools/shots-tavern-tables.test.ts`.
 */
import { describe, it } from "vitest";
import { FakeCanvas } from "./fakeCanvas";
import { H, save, shotKit } from "./shotkit";

describe.runIf(process.env.SHOTS)("tavern tables screenshots", () => {
  it("renders", async () => {
    const kit = await shotKit();
    const { CW, CH } = await import("../src/trades/tavern/sprites");
    const { PyramidScene } = await import("../src/trades/tavern/pyramidScene");
    const { SquaresScene } = await import("../src/trades/tavern/squaresScene");
    const py = await import("../src/trades/tavern/pyramid");
    const { rankOf } = await import("../src/trades/tavern/logic");
    const sq = await import("../src/trades/tavern/squares");
    type PState = import("../src/trades/tavern/pyramid").PyramidState;
    type SState = import("../src/trades/tavern/squares").SquaresState;
    type Kit = ReturnType<typeof kit.stage>;

    const tapper = (s: Kit) => (x: number, y: number) => { s.scenes.pointerDown({ x, y }); s.scenes.pointerUp({ x, y }); };

    /** Render `n` frames `dt` apart in a grid, four per row. */
    function strip(name: string, s: Kit, n: number, dt: number, crop = { y: 0, h: s.canvas.height }) {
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

    // ---- Pyramid ----

    function pyramid(ps: PState, h = H) {
      const s = kit.stage({ h, trades: { tavern: { table: "pyramid", pyramid: ps } } });
      const scene = new PyramidScene(s.game);
      s.scenes.go(scene);
      const internals = scene as unknown as { home(i: number): { x: number; y: number }; stockPos(n: number): { x: number; y: number }; wastePos(): { x: number; y: number }; ps: PState; deckY: number };
      const tapAt = tapper(s);
      const tapPlace = (at: number) => {
        const p = at === py.WASTE ? internals.wastePos() : internals.home(at);
        tapAt(p.x + CW / 2, p.y + 4);
      };
      const move = (m: number) => {
        if (m === py.DRAW) {
          const p = internals.stockPos(0);
          return tapAt(p.x + CW / 2, p.y + CH / 2);
        }
        for (const at of py.partsOf(m)) tapPlace(at);
      };
      return { ...s, tapAt, tapPlace, move, live: () => internals.ps, deckY: () => internals.deckY };
    }

    {
      const s = pyramid(py.newPyramid(3, 1));
      strip("tavern_pyramid_enter", s, 8, 0.12);
      s.step(1.5);
      s.render();
      save("tavern_pyramid", s.canvas);
      for (const h of [320, 640]) {
        const t = pyramid(py.newPyramid(11, 5), h);
        t.step(2);
        t.render();
        save(`tavern_pyramid_hard_${h}`, t.canvas);
      }
      const sheet = new FakeCanvas();
      const per = 4;
      sheet.width = 184 * per;
      sheet.height = 154 * Math.ceil(py.LAYOUTS.length / per);
      py.LAYOUTS.forEach((_, li) => {
        const ps = py.newPyramid(li + 1);
        let b = py.buildPyramid(ps, li, 2, 0.3);
        while (!b) b = py.buildPyramid(ps, li, 2, 0.3);
        Object.assign(ps.deal, { layout: li, ...b });
        const t = pyramid(ps, 320);
        t.step(2);
        t.render();
        sheet.getContext().drawImage(t.canvas, 0, 110, 180, 150, (li % per) * 184, Math.floor(li / per) * 154, 180, 150);
      });
      save("tavern_pyramid_layouts", sheet, 2);
    }

    // Pick a card up, take a pair, a refused pair, the stock, the hint.
    {
      const s = pyramid(py.newPyramid(21, 3));
      s.step(1.5);
      const crop = { y: s.deckY() - 130, h: 180 };
      const sol = s.live().deal.solution;
      const first = sol.findIndex((m) => m !== py.DRAW && py.partsOf(m).length === 2);
      for (const m of sol.slice(0, first)) s.move(m), s.step(0.4);
      const parts = py.partsOf(sol[first]!);
      s.tapPlace(parts[0]!);
      s.step(0.2);
      s.render();
      save("tavern_pyramid_pick", s.canvas);
      s.tapPlace(parts[1]!);
      strip("tavern_pyramid_take", s, 6, 0.05, crop);
      // A pair that doesn't make 13.
      const live = s.live();
      const b = py.board(live);
      const open = live.deal.table.flatMap((_, i) => (py.openCard(live.deal, b, i) !== null ? [i] : []));
      const bad = open.flatMap((a) => open.map((c) => [a, c] as const)).find(([a, c]) => a !== c && rankOf(live.deal.table[a]!) !== 13 && rankOf(live.deal.table[c]!) !== 13 && rankOf(live.deal.table[a]!) + rankOf(live.deal.table[c]!) !== 13);
      if (bad) {
        s.tapPlace(bad[0]);
        s.tapPlace(bad[1]);
        strip("tavern_pyramid_refuse", s, 4, 0.06, crop);
      }
      s.step(2.5);
      s.tapAt(15, s.canvas.height - 50);
      s.tapAt(151, s.canvas.height - 12);
      s.step(0.3);
      s.render();
      save("tavern_pyramid_hint", s.canvas);
    }

    // Out of cards, and the last pair clearing the table.
    {
      const ps = py.newPyramid(8, 2);
      while (py.draw(ps));
      for (;;) {
        const ms = py.takes(ps.deal, py.board(ps));
        if (!ms.length || py.isCleared(py.board(ps))) break;
        ps.moves.push(ms[0]!);
      }
      const s = pyramid(ps);
      s.step(1.5);
      s.render();
      save("tavern_pyramid_out", s.canvas);

      const pc = py.newPyramid(6, 1);
      const sol = pc.deal.solution;
      pc.moves = sol.slice(0, -1);
      const t = pyramid(pc);
      t.step(1.5);
      t.move(sol[sol.length - 1]!);
      strip("tavern_pyramid_clear", t, 12, 0.25);
    }

    // A lucky coin on a pyramid card, and the clear that wins it.
    {
      let seed = 1;
      while (py.newPyramid(seed, 3).deal.coin === undefined) seed++;
      const s = pyramid(py.newPyramid(seed, 3));
      s.step(1.5);
      s.render();
      save("tavern_pyramid_coin", s.canvas);
      const pc = py.newPyramid(seed, 3);
      const sol = pc.deal.solution;
      pc.moves = sol.slice(0, -1);
      const t = pyramid(pc);
      t.step(1.5);
      t.move(sol[sol.length - 1]!);
      strip("tavern_pyramid_coin_clear", t, 8, 0.25);
    }

    // ---- Poker Squares ----

    function squares(ss: SState, h = H, tide = false) {
      const s = kit.stage({ h, trades: { tavern: { table: "squares", squares: ss } } });
      if (tide) {
        s.game.tideTrade = "tavern";
        s.state.daily.tide = { day: "2026-12-05", trade: "tavern", solved: false, puzzle: { table: "squares", squares: ss }, stamps: 0 };
      }
      const scene = new SquaresScene(s.game);
      s.scenes.go(scene);
      const internals = scene as unknown as { cellPos(i: number): { x: number; y: number }; sq: SState; deckY: number };
      const tapAt = tapper(s);
      const tapCell = (i: number) => {
        const p = internals.cellPos(i);
        tapAt(p.x + CW / 2, p.y + CH / 2);
      };
      return { ...s, tapAt, tapCell, live: () => internals.sq, deckY: () => internals.deckY };
    }

    {
      const s = squares(sq.newSquares(3, 1));
      strip("tavern_squares_enter", s, 4, 0.12);
      s.step(1.5);
      s.render();
      save("tavern_squares", s.canvas);
      // Halfway along the hint: line scores going up as the cards land.
      for (let k = 0; k < 12; k++) s.tapCell(sq.hint(s.live())!), s.step(0.5);
      s.tapCell(sq.hint(s.live())!);
      strip("tavern_squares_play", s, 8, 0.08);
      s.step(1.5);
      s.render();
      save("tavern_squares_half", s.canvas);
      // The scoring card, the hint.
      s.tapAt(50, s.canvas.height - 12);
      s.step(0.3);
      s.render();
      save("tavern_squares_hands", s.canvas);
      s.tapAt(90, 200);
      s.tapAt(120, s.canvas.height - 12);
      s.step(0.3);
      s.render();
      save("tavern_squares_hint", s.canvas);
      for (const h of [320, 640]) {
        const t = squares(sq.newSquares(9, 5), h);
        for (let k = 0; k < 10; k++) t.tapCell(sq.hint(t.live())!), t.step(0.4);
        t.step(1.5);
        t.render();
        save(`tavern_squares_hard_${h}`, t.canvas);
      }
    }

    // Short of the target, and reaching it.
    {
      let seed = 1;
      let low = sq.newSquares(seed, 5);
      while (sq.sensibleScore(low.deal.deck) >= low.deal.target) low = sq.newSquares(++seed, 5);
      for (let k = 0; k < 25; k++) sq.place(low, sq.hint(low)!);
      const s = squares(low);
      s.step(2);
      s.render();
      save("tavern_squares_out", s.canvas);

      let hi = sq.newSquares(seed = 1, 1);
      while (sq.sensibleScore(hi.deal.deck) < hi.deal.target + 20) hi = sq.newSquares(++seed, 1);
      for (let k = 0; k < 24; k++) sq.place(hi, sq.hint(hi)!);
      const t = squares(hi);
      t.step(2);
      t.tapCell(sq.hint(t.live())!);
      strip("tavern_squares_clear", t, 12, 0.25);
    }

    // A lucky coin riding on a card: in hand, then on the grid as the last card goes down.
    {
      let seed = 1;
      while (sq.newSquares(seed, 3).deal.coin === undefined) seed++;
      const ss = sq.newSquares(seed, 3);
      while (ss.moves.length < ss.deal.coin!) sq.place(ss, sq.hint(ss)!);
      const s = squares(ss);
      s.step(1.5);
      s.render();
      save("tavern_squares_coin", s.canvas);
      while (ss.moves.length < 24) sq.place(ss, sq.hint(ss)!);
      const t = squares(ss);
      t.step(2);
      t.tapCell(sq.hint(t.live())!);
      strip("tavern_squares_coin_end", t, 8, 0.25);
    }

    // A wide, short screen (an iPad): both tables centred on it.
    for (const [name, trades] of [["pyramid", { table: "pyramid", pyramid: py.newPyramid(5, 5) }], ["squares", { table: "squares", squares: sq.newSquares(5, 1) }]] as const) {
      const s = kit.stage({ w: 234, h: 337, trades: { tavern: trades } });
      s.scenes.go(name === "pyramid" ? new PyramidScene(s.game) : new SquaresScene(s.game));
      s.step(2);
      s.render();
      save(`tavern_${name}_wide`, s.canvas);
    }

    // The tide puzzle's table: no signs.
    {
      const s = squares(sq.newSquares(4, 2), 320, true);
      s.step(1.5);
      s.render();
      save("tavern_squares_tide", s.canvas);
    }

    // ---- Klondike ----
    {
      const { KlondikeScene } = await import("../src/trades/tavern/klondikeScene");
      const kl = await import("../src/trades/tavern/klondike");
      type KState = import("../src/trades/tavern/klondike").KlondikeState;
      const klondike = (ks: KState, h = H) => {
        const s = kit.stage({ h, trades: { tavern: { table: "klondike", klondike: ks } } });
        const scene = new KlondikeScene(s.game);
        s.scenes.go(scene);
        return { ...s, scene: scene as unknown as { ks: KState; doHint(): void; layout(): void } };
      };
      const s = klondike(kl.newKlondike(3, 1));
      strip("tavern_klondike_enter", s, 8, 0.12);
      s.step(1.5);
      s.render();
      save("tavern_klondike", s.canvas);
      for (const h of [320, 640]) {
        // Halfway along its solution, with a hint.
        const ks = kl.newKlondike(7, 5);
        ks.moves = ks.deal.solution.slice(0, 80);
        const t = klondike(ks, h);
        t.step(2);
        t.scene.doHint();
        t.step(0.1);
        t.render();
        save(`tavern_klondike_mid_${h}`, t.canvas);
      }
      // The last cards going home by themselves, and the thanks.
      const ks = kl.newKlondike(11, 2);
      const sol = ks.deal.solution;
      const at = sol.findIndex((_, k) => kl.finishingMoves(kl.replay(ks.deal, sol.slice(0, k + 1))!) !== null);
      ks.moves = sol.slice(0, at);
      const t = klondike(ks);
      t.step(2);
      const m = sol[at]!;
      t.scene.ks.moves.length = at;
      (t.scene as unknown as { play(m: number, b: unknown): void }).play(m, kl.board(t.scene.ks));
      strip("tavern_klondike_finish", t, 12, 0.2);
      // On its side.
      const w = kit.stage({ w: 320, h: 180, trades: { tavern: { table: "klondike", klondike: (() => { const k = kl.newKlondike(7, 5); k.moves = k.deal.solution.slice(0, 80); return k; })() } } });
      w.scenes.go(new KlondikeScene(w.game));
      w.step(2);
      w.render();
      save("tavern_klondike_side", w.canvas);
    }
  });
});
