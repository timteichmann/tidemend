// SPDX-FileCopyrightText: 2026 Tim Teichmann
// SPDX-License-Identifier: AGPL-3.0-only
/**
 * Screenshots of the Tavern, rendered with the software canvas into
 * shots/tavern_*.png. Run with `SHOTS=1 npx vitest run tools/shots-tavern.test.ts`.
 */
import { mkdirSync, writeFileSync } from "node:fs";
import { describe, it } from "vitest";
import { FakeCanvas, toPng } from "./fakeCanvas";
import { stageReached } from "../src/trades/stage";

const OUT = new URL("../shots/", import.meta.url);

describe.runIf(process.env.SHOTS)("tavern screenshots", () => {
  it("renders", async () => {
    (globalThis as Record<string, unknown>).__APP_VERSION__ = "dev";
    (globalThis as Record<string, unknown>).document = { createElement: () => new FakeCanvas() };
    mkdirSync(OUT, { recursive: true });
    await import("../src/art/icons");
    const { Gfx } = await import("../src/engine/gfx");
    const { CW, CH, cardSprite } = await import("../src/trades/tavern/sprites");

    const { Game } = await import("../src/core/game");
    const { SaveManager } = await import("../src/core/saves");
    const { newGameState } = await import("../src/core/state");
    const { MemoryStore } = await import("../src/core/storage");
    const { SceneManager } = await import("../src/engine/scene");
    const { Toasts } = await import("../src/engine/ui");
    const { TownScene } = await import("../src/town/scene");
    const { TavernScene } = await import("../src/trades/tavern/scene");
    const logic = await import("../src/trades/tavern/logic");
    type State = import("../src/trades/tavern/logic").TavernState;

    const H = Number(process.env.SHOT_H ?? 380);

    function setup(tv: State, h = H) {
      const display = { w: 180, h, onResize: () => () => {} };
      const scenes = new SceneManager();
      const toasts = new Toasts();
      const state = newGameState();
      state.seenIntro = true;
      state.trades.tavern = tv;
      const game = new Game(state, display as never, scenes, toasts, new SaveManager(new MemoryStore(), 0),
        (g) => new TownScene(g), () => null);
      const canvas = new FakeCanvas();
      canvas.width = 180;
      canvas.height = h;
      const g = new Gfx(canvas.getContext() as never, 180, h);
      const scene = new TavernScene(game);
      scenes.go(scene);
      const step = (t: number) => {
        for (let n = 0; n < Math.round(t / 0.025); n++) { scenes.update(0.025); toasts.update(0.025); }
      };
      const render = () => { scenes.draw(g); toasts.draw(g); };
      const internals = scene as unknown as { home(i: number): { x: number; y: number }; stockPos(n: number): { x: number; y: number }; tv: State; deckY: number };
      const tapAt = (x: number, y: number) => { scenes.pointerDown({ x, y }); scenes.pointerUp({ x, y }); };
      const tap = (i: number) => {
        const p = internals.home(i);
        tapAt(p.x + CW / 2, p.y + 4);
      };
      const tapStock = () => {
        const p = internals.stockPos(0);
        tapAt(p.x + CW / 2, p.y + CH / 2);
      };
      const move = (m: number) => (m === logic.DRAW ? tapStock() : tap(m));
      const live = () => internals.tv;
      return { game, scenes, canvas, step, render, tap, tapAt, tapStock, move, live, h, deckY: () => internals.deckY };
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

    const dealAt = (solved: number, seed = 5) => {
      const tv = logic.newTavern(seed);
      tv.solved = solved; tv.stage = stageReached(logic.STAGE_AT, solved);
      tv.rounds = solved;
      logic.makeDeal(tv);
      return tv;
    };

    // Every card face, the back and the sign.
    {
      const c = new FakeCanvas();
      c.width = 13 * (CW + 2) + 2;
      c.height = 5 * (CH + 2) + 2;
      const g = new Gfx(c.getContext() as never, c.width, c.height);
      g.clear("n");
      for (let card = 0; card < 52; card++) g.sprite(cardSprite(card), 2 + (card % 13) * (CW + 2), 2 + Math.floor(card / 13) * (CH + 2));
      g.sprite("tv_back", 2, 2 + 4 * (CH + 2));
      g.sprite("tv_sign", 24, 2 + 4 * (CH + 2));
      ["tv_mug", "tv_bottle", "tv_keg", "tv_lantern"].forEach((n, i) => g.sprite(n, 46 + i * 16, 2 + 4 * (CH + 2)));
      save("tavern_cards", c, 4);
    }

    // The first deal being dealt, settled, and every layout at both screen extremes.
    {
      const s = setup(logic.newTavern(3));
      strip("tavern_enter", s, 8, 0.12);
      s.step(1.5);
      s.render();
      save("tavern", s.canvas);
      for (const h of [320, 640]) {
        const t = setup(dealAt(20, 11), h);
        t.step(2);
        t.render();
        save(`tavern_hard_${h}`, t.canvas);
      }
      const sheet = new FakeCanvas();
      const per = 5;
      sheet.width = 184 * per;
      sheet.height = 154 * Math.ceil(logic.LAYOUTS.length / per);
      logic.LAYOUTS.forEach((_, li) => {
        const tv = logic.newTavern(li + 1);
        tv.deal.layout = li;
        const built = logic.buildDeal(tv, li, [2, 4], 2);
        Object.assign(tv.deal, built);
        const t = setup(tv, 320);
        t.step(2);
        t.render();
        sheet.getContext().drawImage(t.canvas, 0, 110, 180, 150, (li % per) * 184, Math.floor(li / per) * 154, 180, 150);
      });
      save("tavern_layouts", sheet, 2);
    }

    // Play along the solution: a card flies to the pile, the stock turns, a refused tap, a run, the hint.
    {
      const s = setup(dealAt(4, 21));
      s.step(1.5);
      const sol = s.live().deal.solution;
      const top = s.deckY() - 130;
      const crop = { y: top, h: 180 };
      s.move(sol[0]!);
      strip("tavern_play", s, 6, 0.05, crop);
      let k = 1;
      while (sol[k] !== logic.DRAW) s.move(sol[k++]!), s.step(0.3);
      s.move(sol[k++]!);
      strip("tavern_draw", s, 6, 0.05, crop);
      // A refused card shakes and says why.
      const b = logic.board(s.live());
      const l = logic.LAYOUTS[s.live().deal.layout]!;
      const bad = s.live().deal.table.findIndex((_, i) => logic.isUncovered(l, b, i) && !logic.canPlay(s.live(), i));
      if (bad >= 0) {
        s.tap(bad);
        strip("tavern_refuse", s, 4, 0.06, crop);
      }
      s.step(1);
      // Hint.
      s.tapAt(151, s.h - 12);
      s.step(0.3);
      s.render();
      save("tavern_hint", s.canvas);
      while (k < sol.length && sol[k] !== logic.DRAW) s.move(sol[k++]!), s.step(0.05);
      s.render();
      save("tavern_run", s.canvas);
    }

    // Out of cards: the round ends with a small payment.
    {
      const tv = dealAt(2, 8);
      for (;;) {
        const p = logic.playable(tv);
        if (p.length) logic.play(tv, p[0]!);
        else if (!logic.draw(tv)) break;
        if (logic.isCleared(logic.board(tv))) break;
      }
      if (!logic.isOut(tv)) {
        tv.moves = [];
        while (logic.draw(tv));
      }
      const s = setup(tv);
      s.step(1.5);
      s.render();
      save("tavern_out", s.canvas);
      for (const h of [320, 640]) {
        const t = setup(JSON.parse(JSON.stringify(tv)), h);
        t.step(1.5);
        t.render();
        save(`tavern_out_${h}`, t.canvas);
      }
    }

    // The last card clears the table: thanks, reward, the next deal.
    {
      const tv = dealAt(0, 6);
      const sol = tv.deal.solution;
      for (const m of sol.slice(0, -1)) (m === logic.DRAW ? logic.draw(tv) : logic.play(tv, m));
      const s = setup(tv);
      s.step(1.5);
      s.move(sol[sol.length - 1]!);
      strip("tavern_clear", s, 12, 0.25);
    }
  });
});
