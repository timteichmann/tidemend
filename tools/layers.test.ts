// SPDX-FileCopyrightText: 2026 Tim Teichmann
// SPDX-License-Identifier: AGPL-3.0-only
/**
 * Cached layers (engine/layer.ts) must not change a single pixel: renders
 * every scene once drawn directly and once through its layers, with the
 * software canvas, and compares. Also prints the canvas calls per frame of
 * each scene, as information (never a failure).
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { FakeCanvas } from "./fakeCanvas";

beforeAll(() => {
  (globalThis as Record<string, unknown>).__APP_VERSION__ = "dev";
  (globalThis as Record<string, unknown>).document = { createElement: () => new FakeCanvas() };
});

describe("cached layers", async () => {
  await import("../src/art/icons");
  const { Game } = await import("../src/core/game");
  const { SaveManager } = await import("../src/core/saves");
  const { newGameState } = await import("../src/core/state");
  const { BUILDINGS } = await import("../src/core/buildings");
  const { MemoryStore } = await import("../src/core/storage");
  const { Gfx } = await import("../src/engine/gfx");
  const { Layer } = await import("../src/engine/layer");
  const { SceneManager } = await import("../src/engine/scene");
  const { Toasts } = await import("../src/engine/ui");
  const { TownScene } = await import("../src/town/scene");
  const { TRADES, getTrade } = await import("../src/trades/registry");

  const calls: string[] = [];
  const scenes = [
    { name: "town (derelict)", open: "town", restored: false },
    { name: "town (restored)", open: "town", restored: true },
    { name: "town (cove works)", open: "town", restored: true, works: true },
    ...TRADES.map((t) => ({ name: t.id, open: t.id, restored: false })),
  ];

  for (const sc of scenes) {
    it(`draws ${sc.name} the same with and without layers`, () => {
      for (const h of [320, 370, 640]) {
        const display = { w: 180, h, onResize: () => () => {} };
        const manager = new SceneManager();
        const state = newGameState();
        state.seenIntro = true;
        if (sc.restored) state.restored = BUILDINGS.map((b) => b.id);
        state.works.seenLetter = true;
        if ("works" in sc) Object.assign(state.works, { done: 5, festivals: 3 });
        const game = new Game(state, display as never, manager, new Toasts(), new SaveManager(new MemoryStore(), 0),
          (g) => new TownScene(g), (g, id) => getTrade(id)?.createScene(g) ?? null);
        if (sc.open === "town") game.goTown();
        else game.openTrade(sc.open);
        for (let n = 0; n < 60; n++) manager.update(0.05);

        const render = () => {
          const c = new FakeCanvas();
          c.width = 180;
          c.height = h;
          const ctx = c.getContext();
          const count = { fillRect: 0, drawImage: 0 };
          for (const k of ["fillRect", "drawImage"] as const) {
            const f = (ctx[k] as (...a: unknown[]) => void).bind(ctx);
            (ctx as unknown as Record<string, unknown>)[k] = (...a: unknown[]) => {
              count[k]++;
              f(...a);
            };
          }
          manager.draw(new Gfx(ctx as never, 180, h));
          return { data: c.data, count };
        };
        Layer.enabled = false;
        const direct = render();
        Layer.enabled = true;
        const first = render(); // paints the layers
        const second = render(); // reuses them
        const cached = render(); // and caches text shown again and again (see Gfx.text)
        for (const r of [first, second, cached]) {
          let diff = 0;
          for (let i = 0; i < r.data.length; i++) if (r.data[i] !== direct.data[i]) diff++;
          expect(diff, `${sc.name} at h=${h}: differing channel values`).toBe(0);
        }
        if (h === 370) {
          calls.push(`${sc.name.padEnd(16)} fillRect ${String(direct.count.fillRect).padStart(5)} -> ${String(cached.count.fillRect).padStart(5)}   drawImage ${String(direct.count.drawImage).padStart(4)} -> ${String(cached.count.drawImage).padStart(4)}`);
        }
      }
    });
  }

  afterAll(() => {
    console.log(`canvas calls per frame at 180x370 (direct -> with layers):\n${calls.join("\n")}`);
  });
});
