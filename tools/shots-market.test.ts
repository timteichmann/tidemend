// SPDX-FileCopyrightText: 2026 Tim Teichmann
// SPDX-License-Identifier: AGPL-3.0-only
/**
 * Screenshots of the Market Stall: the scene, animation strips and a zoomed
 * sheet of the goods. Run with `SHOTS=1 npx vitest run tools/shots-market.test.ts`.
 */
import { describe, it } from "vitest";
import { FakeCanvas } from "./fakeCanvas";
import { H, save, shotKit } from "./shotkit";
import { stageReached } from "../src/trades/stage";

describe.runIf(process.env.SHOTS)("market screenshots", () => {
  it("renders", async () => {
    const kit = await shotKit();
    const { Gfx } = await import("../src/engine/gfx");
    const { MarketScene } = await import("../src/trades/market/scene");
    const L = await import("../src/trades/market/logic");
    const { goodSprite } = await import("../src/trades/market/sprites");
    const { undoIcon } = await import("../src/engine/ui");

    type Scn = InstanceType<typeof MarketScene>;
    type Internals = { s: ReturnType<typeof L.newMarket>; tilePos(t: unknown): { x: number; y: number } };

    function setup(h = H, seed = 7, prep?: (s: ReturnType<typeof L.newMarket>) => void) {
      const ms = L.newMarket(seed);
      prep?.(ms);
      const { game, scenes, canvas, step, render } = kit.stage({ h, dt: 0.05, trades: { market: ms } });
      const scene = new MarketScene(game);
      scenes.go(scene);
      const inner = scene as unknown as Internals;
      const tap = (i: number) => {
        const p = inner.tilePos(i >= 0 ? inner.s.tiles[i] : inner.s.crates[~i]);
        const q = { x: p.x + 10, y: p.y + 11 };
        scenes.pointerDown(q);
        scenes.pointerUp(q);
      };
      const press = (x: number, y: number) => { scenes.pointerDown({ x, y }); scenes.pointerUp({ x, y }); };
      return { game, scenes, scene: scene as Scn, inner, canvas, step, render, tap, press };
    }

    function strip(name: string, s: ReturnType<typeof setup>, n: number, dt: number, crop = { y: 0, h: s.canvas.height }) {
      const out = new FakeCanvas();
      out.width = (180 + 4) * n;
      out.height = crop.h;
      for (let k = 0; k < n; k++) {
        s.render();
        out.getContext().drawImage(s.canvas, 0, crop.y, 180, crop.h, k * 184, 0, 180, crop.h);
        s.step(dt);
      }
      save(name, out);
    }

    // The stall at three heights, early and late rounds.
    for (const [h, stocked, seed] of [[320, 0, 3], [380, 8, 7], [640, 30, 11]] as const) {
      const s = setup(h, seed, (ms) => { ms.stocked = stocked; ms.stage = stageReached(L.STAGE_AT, stocked); L.startRound(ms); });
      s.step(2);
      s.render();
      save(`market_${h}`, s.canvas);
    }

    // Heaps of several sizes, two rows of four.
    {
      const out = new FakeCanvas();
      out.width = 184 * 4;
      out.height = 2 * 204;
      [0, 2, 6, 10, 14, 20, 26, 34].forEach((stocked, k) => {
        const s = setup(H, 100 + k, (ms) => { ms.stocked = stocked; ms.stage = stageReached(L.STAGE_AT, stocked); L.startRound(ms); });
        s.step(2);
        s.render();
        out.getContext().drawImage(s.canvas, 0, 70, 180, 200, (k % 4) * 184, Math.floor(k / 4) * 204, 180, 200);
      });
      save("market_heaps", out);
    }

    // Tap through the deal's own solution: tile to tray, then a triple clear.
    {
      let sol: number[] = [];
      const s = setup(H, 21, (ms) => { sol = L.startRound(ms); });
      s.step(2);
      s.tap(sol[0]!);
      strip("market_tap", s, 6, 0.05);
      s.step(1);
      s.tap(sol[1]!);
      s.step(0.4);
      s.tap(sol[2]!);
      strip("market_clear", s, 8, 0.05, { y: 160, h: H - 160 });
      // Undo, shuffle.
      s.step(1);
      s.tap(sol[3]!);
      s.step(0.5);
      const btn = (name: string) => (s.scene as unknown as Record<string, { x: number; y: number; w: number; h: number }>)[name]!;
      const pressBtn = (name: string) => { const b = btn(name); s.press(b.x + b.w / 2, b.y + b.h / 2); };
      pressBtn("undoBtn");
      strip("market_undo", s, 6, 0.06);
      s.step(1);
      pressBtn("shuffleBtn");
      strip("market_shuffle", s, 6, 0.06);
    }

    // Crates: play the solution up to a crate, take it, then sell sets until it opens.
    {
      let sol: number[] = [];
      const s = setup(H, 9, (ms) => { ms.stocked = 6; ms.stage = stageReached(L.STAGE_AT, 6); sol = L.startRound(ms); });
      s.step(2);
      s.render();
      save("market_crates", s.canvas);
      // Zoomed: the heap's middle, where crates sit.
      const z = new FakeCanvas();
      z.width = 120;
      z.height = 110;
      z.getContext().drawImage(s.canvas, 30, 110, 120, 110, 0, 0, 120, 110);
      save("market_crates_zoom", z, 5);
      const at = sol.findIndex((i) => i < 0);
      for (const i of sol.slice(0, at)) {
        s.tap(i);
        s.step(0.4);
      }
      s.tap(sol[at]!);
      strip("market_crate_take", s, 6, 0.06);
      const k = ~sol[at]!;
      let n = at + 1;
      for (; n < sol.length && s.inner.s.crates[k]!.at === "tray"; n++) {
        const before = s.inner.s.crates[k]!.hits;
        s.tap(sol[n]!);
        if (s.inner.s.crates[k]!.hits !== before) break;
        s.step(0.4);
      }
      strip("market_crate_band", s, 8, 0.05, { y: H - 110, h: 70 });
    }

    // Win: play the solution to the end.
    {
      let sol: number[] = [];
      const s = setup(H, 33, (ms) => { sol = L.startRound(ms); });
      s.step(2);
      for (const i of sol.slice(0, -1)) {
        s.tap(i);
        s.step(0.4);
      }
      s.tap(sol[sol.length - 1]!);
      strip("market_win", s, 10, 0.25);
    }

    // Lose: fill the tray with seven different goods, then the tray warning before that.
    {
      const s = setup(H, 5);
      const ms = s.inner.s;
      const inTray = (k: number) => ms.tray.filter((id) => ms.tiles[id]!.kind === k).length;
      for (let n = 0; n < 40 && !ms.lost; n++) {
        const free = L.freeTiles(ms);
        const f = free.find((i) => inTray(ms.tiles[i]!.kind) === 0) ?? free.find((i) => inTray(ms.tiles[i]!.kind) === 1);
        if (f === undefined) break;
        s.tap(f);
        s.step(0.4);
        if (ms.tray.length === 6) { s.step(0.6); s.render(); save("market_warn", s.canvas); }
      }
      strip("market_lose", s, 5, 0.15);
    }

    // Goods on tiles, zoomed.
    {
      const n = L.GOODS.length;
      const c = new FakeCanvas();
      c.width = 5 * 26 + 4;
      c.height = Math.ceil(n / 5) * 28 + 4;
      const g = new Gfx(c.getContext() as never, c.width, c.height);
      g.clear("b");
      for (let k = 0; k < n; k++) {
        const x = 4 + (k % 5) * 26, y = 4 + Math.floor(k / 5) * 28;
        g.rect(x, y, 21, 23, "0");
        g.rect(x + 1, y + 1, 19, 21, "f");
        g.sprite(goodSprite(k), x + 10.5, y + 11.5, { center: true });
      }
      save("market_goods", c, 6);
      const icons = new FakeCanvas();
      icons.width = 60;
      icons.height = 24;
      const gi = new Gfx(icons.getContext() as never, 60, 24);
      gi.clear("f");
      gi.sprite("mk_sign", 4, 4);
      undoIcon(gi, 28, 8);
      gi.sprite("mk_icon_shuffle", 42, 8);
      save("market_icons", icons, 6);
    }

    // A tidy stall: asked for on the card, the tray's first three slots underlined, then sold tidily for a tip.
    {
      let order: number[] = [];
      const s = setup(H, 7, (ms) => {
        ms.stage = 2;
        do order = L.startRound(ms); while (!ms.tidy);
      });
      s.step(1.5);
      s.render();
      save("market_tidy", s.canvas);
      for (const i of order.slice(0, -1)) {
        s.tap(i);
        s.step(0.4);
      }
      s.tap(order[order.length - 1]!);
      strip("market_tidy_tip", s, 8, 0.2);
    }
  });
});
