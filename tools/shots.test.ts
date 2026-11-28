// SPDX-FileCopyrightText: 2026 Tim Teichmann
// SPDX-License-Identifier: AGPL-3.0-only
/**
 * Screenshot tool: renders scenes with a software canvas into shots/*.png so
 * art can be reviewed without a browser. Run with `npm run shots`.
 * Filmstrips put several frames of an animation side by side.
 */
import { mkdirSync, writeFileSync } from "node:fs";
import { describe, it } from "vitest";
import { FakeCanvas, toPng } from "./fakeCanvas";

const OUT = new URL("../shots/", import.meta.url);

describe.runIf(process.env.SHOTS)("screenshots", () => {
  it("renders", async () => {
    (globalThis as Record<string, unknown>).__APP_VERSION__ = "dev";
    (globalThis as Record<string, unknown>).document = { createElement: () => new FakeCanvas() };
    mkdirSync(OUT, { recursive: true });

    await import("../src/art/icons");
    const { Game } = await import("../src/core/game");
    const { SaveManager } = await import("../src/core/saves");
    const { newGameState } = await import("../src/core/state");
    const { BUILDINGS } = await import("../src/core/buildings");
    const { MemoryStore } = await import("../src/core/storage");
    const { Gfx } = await import("../src/engine/gfx");
    const { SceneManager } = await import("../src/engine/scene");
    const { Toasts } = await import("../src/engine/ui");
    const { TownScene } = await import("../src/town/scene");
    const { getTrade } = await import("../src/trades/registry");
    const { newWorkshop, idx, COLS, ROWS, CHAINS, MAX_LEVEL } = await import("../src/trades/workshop/logic");
    const { allSprites } = await import("../src/engine/sprites");

    const H = Number(process.env.SHOT_H ?? 380);

    function setup(h = H) {
      const display = { w: 180, h, onResize: () => () => {} };
      const scenes = new SceneManager();
      const toasts = new Toasts();
      const state = newGameState();
      state.seenIntro = true;
      const game = new Game(state, display as never, scenes, toasts, new SaveManager(new MemoryStore(), 0),
        (g) => new TownScene(g), (g, id) => getTrade(id)?.createScene?.(g) ?? null);
      const canvas = new FakeCanvas();
      canvas.width = 180;
      canvas.height = h;
      const g = new Gfx(canvas.getContext() as never, 180, h);
      const step = (t: number) => {
        for (let n = 0; n < Math.round(t / 0.05); n++) { scenes.update(0.05); toasts.update(0.05); }
      };
      const render = () => { scenes.draw(g); toasts.draw(g); };
      return { game, scenes, canvas, step, render };
    }

    function save(name: string, c: FakeCanvas) {
      writeFileSync(new URL(`${name}.png`, OUT), toPng(c, 3));
    }

    /** Render `n` frames `dt` apart side by side. */
    function strip(name: string, s: ReturnType<typeof setup>, n: number, dt: number, before?: (k: number) => void) {
      const out = new FakeCanvas();
      out.width = (180 + 4) * n;
      out.height = s.canvas.height;
      for (let k = 0; k < n; k++) {
        before?.(k);
        s.render();
        out.getContext().drawImage(s.canvas, k * 184, 0);
        s.step(dt);
      }
      save(name, out);
    }

    // Town: derelict and fully restored.
    {
      const s = setup();
      s.game.goTown();
      s.step(1);
      strip("town_derelict", s, 3, 0.7);
      const r = setup();
      r.game.state.restored = BUILDINGS.map((b) => b.id);
      r.game.goTown();
      r.step(1);
      strip("town_restored", r, 3, 0.7);
    }

    // Workshop with a busy board.
    {
      const s = setup();
      const ws = newWorkshop(7);
      let k = 0;
      for (let y = 0; y < ROWS - 2; y++) for (let x = 0; x < COLS; x++) {
        if ((x + y * 3) % 5 === 0) continue;
        const chain = CHAINS[k % 3]!;
        ws.cells[idx(x, y)] = { kind: "item", chain, level: 1 + (k % MAX_LEVEL) };
        k++;
      }
      s.game.state.trades.workshop = ws;
      s.game.openTrade("workshop");
      s.step(0.5);
      strip("workshop", s, 3, 0.4);
    }

    // Workshop items on board tiles, larger.
    {
      const { CHAINS: chains } = await import("../src/trades/workshop/logic");
      const c = new FakeCanvas();
      c.width = 7 * 24;
      c.height = 3 * 24 + 24;
      const g = new Gfx(c.getContext() as never, c.width, c.height);
      g.clear("b");
      chains.forEach((ch, r) => {
        for (let l = 1; l <= 6; l++) {
          g.rect(l * 24 - 23, r * 24 + 1, 22, 22, (l + r) % 2 ? "f" : "e");
          g.sprite(`ws_${ch}_${l}`, l * 24 - 12, r * 24 + 12, { center: true });
        }
        g.rect(6 * 24 + 1, r * 24 + 1, 22, 22, "e");
        g.sprite(`ws_gen_${ch}`, 6 * 24 + 12, r * 24 + 12, { center: true });
      });
      writeFileSync(new URL("items.png", OUT), toPng(c, 6));
    }

    // Every sprite on one sheet, at 1x on a light and a dark background.
    {
      const sprites = allSprites().filter((d) => d.w <= 48);
      const cols = 10, cw = 26, ch = 26;
      const rows = Math.ceil(sprites.length / cols);
      const c = new FakeCanvas();
      c.width = cols * cw;
      c.height = rows * ch * 2;
      const g = new Gfx(c.getContext() as never, c.width, c.height);
      g.rect(0, 0, c.width, rows * ch, "f");
      g.rect(0, rows * ch, c.width, rows * ch, "1");
      sprites.forEach((d, i) => {
        const x = (i % cols) * cw + cw / 2, y = Math.floor(i / cols) * ch + ch / 2;
        g.sprite(d.name, x, y, { center: true });
        g.sprite(d.name, x, y + rows * ch, { center: true });
      });
      save("sprites", c);
    }
  });
});
