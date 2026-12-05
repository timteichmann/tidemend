// SPDX-FileCopyrightText: 2026 Tim Teichmann
// SPDX-License-Identifier: AGPL-3.0-only
/**
 * The frame recorder (engine/recorder.ts) must never show a wrong picture:
 * plays every scene for a while, with taps and drags mixed in, drawing each
 * frame both straight onto one canvas and through the recorder (which skips
 * repeated frames) onto another, and requires them to match after every frame.
 */
import { beforeAll, describe, expect, it } from "vitest";
import { FakeCanvas } from "./fakeCanvas";

beforeAll(() => {
  (globalThis as Record<string, unknown>).__APP_VERSION__ = "dev";
  (globalThis as Record<string, unknown>).document = { createElement: () => new FakeCanvas() };
});

describe("frame recorder", async () => {
  await import("../src/art/icons");
  const { Game } = await import("../src/core/game");
  const { SaveManager } = await import("../src/core/saves");
  const { newGameState } = await import("../src/core/state");
  const { BUILDINGS } = await import("../src/core/buildings");
  const { MemoryStore } = await import("../src/core/storage");
  const { Gfx } = await import("../src/engine/gfx");
  const { FrameRecorder } = await import("../src/engine/recorder");
  const { SceneManager } = await import("../src/engine/scene");
  const { Toasts } = await import("../src/engine/ui");
  const { TownScene } = await import("../src/town/scene");
  const { TRADES, getTrade } = await import("../src/trades/registry");

  const scenes = [
    { name: "town", open: "town", restored: true },
    { name: "town (cove works)", open: "town", restored: true, works: true },
    { name: "town (logbook, scrolled)", open: "town", restored: true, logbook: true },
    ...TRADES.map((t) => ({ name: t.id, open: t.id, restored: false })),
  ];

  for (const sc of scenes) {
    it(`shows exactly the right picture in ${sc.name}, skipping repeated frames`, () => {
      const h = 370;
      const manager = new SceneManager();
      const toasts = new Toasts();
      const state = newGameState();
      state.seenIntro = true;
      if (sc.restored) state.restored = BUILDINGS.map((b) => b.id);
      state.works.seenLetter = true;
      if ("works" in sc) Object.assign(state.works, { done: 5, festivals: 3 });
      const game = new Game(state, { w: 180, h, onResize: () => () => {} } as never, manager, toasts, new SaveManager(new MemoryStore(), 0),
        (g) => new TownScene(g), (g, id) => getTrade(id)?.createScene?.(g) ?? null);
      if (sc.open === "town") game.goTown();
      else game.openTrade(sc.open);
      if ("logbook" in sc) {
        const town = manager.current as unknown as { setModal(m: unknown): void; board: { tab: string; logbook: { tab: string } } };
        town.board.tab = "logbook";
        town.board.logbook.tab = "friends";
        town.setModal({ kind: "board" });
      }
      const direct = new FakeCanvas();
      const shown = new FakeCanvas();
      for (const c of [direct, shown]) {
        c.width = 180;
        c.height = h;
      }
      const rec = new FrameRecorder();
      let seed = 99;
      const rand = () => ((seed = (seed * 1103515245 + 12345) & 0x7fffffff) / 0x7fffffff);
      for (let f = 0; f < 240; f++) {
        // Now and then a tap or a drag somewhere (avoiding the top bar, which leaves the scene).
        if (f % 40 === 20) {
          const a = { x: rand() * 180, y: "logbook" in sc ? h - 10 - rand() * 120 : 24 + rand() * (h - 24) };
          // On the logbook, drags go up and down the sheet: they scroll its list.
          const b = f % 80 === 20 ? a : "logbook" in sc ? { x: a.x, y: a.y - 30 } : { x: a.x + 20, y: a.y };
          manager.pointerDown(a);
          manager.pointerMove(b);
          manager.pointerUp(b);
        }
        manager.update(1 / 60);
        toasts.update(1 / 60);
        const g1 = new Gfx(direct.getContext() as never, 180, h);
        manager.draw(g1);
        toasts.draw(g1);
        rec.begin();
        const g2 = new Gfx(rec as never, 180, h);
        manager.draw(g2);
        toasts.draw(g2);
        rec.end(shown.getContext() as never);
        let diff = 0;
        for (let i = 0; i < direct.data.length; i++) if (direct.data[i] !== shown.data[i]) diff++;
        expect(diff, `${sc.name}, frame ${f}`).toBe(0);
      }
      expect(rec.skipped, `${sc.name} skipped no frames`).toBeGreaterThan(0);
    });
  }

  it("draws a frame that only changes a colour, a transparency or an image", () => {
    const rec = new FrameRecorder();
    const c = new FakeCanvas();
    c.width = c.height = 4;
    const a = new FakeCanvas();
    const b = new FakeCanvas();
    const frame = (fill: string, alpha: number, img: FakeCanvas) => {
      rec.begin();
      rec.fillStyle = fill;
      rec.globalAlpha = alpha;
      rec.fillRect(0, 0, 4, 4);
      rec.drawImage(img as never, 0, 0);
      return rec.end(c.getContext() as never);
    };
    expect(frame("#ff0000", 1, a)).toBe(true);
    expect(frame("#ff0000", 1, a)).toBe(false);
    expect(frame("#00ff00", 1, a)).toBe(true);
    expect(frame("#00ff00", 0.5, a)).toBe(true);
    expect(frame("#00ff00", 0.5, b)).toBe(true);
    expect(frame("#00ff00", 0.5, b)).toBe(false);
  });

  it("draws the next frame for sure after invalidate()", () => {
    const rec = new FrameRecorder();
    const c = new FakeCanvas();
    c.width = c.height = 4;
    const frame = () => {
      rec.begin();
      rec.fillStyle = "#ff0000";
      rec.fillRect(0, 0, 4, 4);
      return rec.end(c.getContext() as never);
    };
    expect(frame()).toBe(true);
    expect(frame()).toBe(false);
    rec.invalidate();
    expect(frame()).toBe(true);
  });
});
