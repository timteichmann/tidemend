// SPDX-FileCopyrightText: 2026 Tim Teichmann
// SPDX-License-Identifier: AGPL-3.0-only
/**
 * The game in German: every trade's first screen and every page of its
 * keeper's introduction, the town with a building sheet open, the notice
 * board and the menu pages. Fails if any button's label is wider than the
 * button. With SHOTS=1 it also saves the screens to shots/de_*.png.
 */
import { afterAll, describe, expect, it } from "vitest";
import { FakeCanvas } from "./fakeCanvas";
import { save, shotKit } from "./shotkit";

describe("German", () => {
  afterAll(async () => (await import("../src/engine/i18n")).setLanguage("en"));

  it("fits every button label, in the town, menu and every trade", async () => {
    const kit = await shotKit();
    await import("../src/lang");
    const { setLanguage } = await import("../src/engine/i18n");
    setLanguage("de");
    const { overflowing } = await import("../src/engine/ui");
    overflowing.clear();
    const { BUILDINGS } = await import("../src/core/buildings");
    const { TRADES, getTrade } = await import("../src/trades/registry");
    const { pinHour } = await import("../src/town/daylight");
    pinHour(12);
    const shots = !!process.env.SHOTS;
    const setup = () => kit.stage({ dt: 0.05, tradeScene: (g, id) => getTrade(id)?.createScene(g) ?? null });
    const strip = (name: string, frames: FakeCanvas[]) => {
      if (!shots) return;
      const out = new FakeCanvas();
      out.width = 184 * frames.length;
      out.height = frames[0]!.height;
      frames.forEach((c, k) => out.getContext().drawImage(c, 0, 0, 180, c.height, k * 184, 0, 180, c.height));
      save(name, out, 2);
    };
    const snap = (s: ReturnType<typeof setup>) => {
      const c = new FakeCanvas();
      c.width = s.canvas.width;
      c.height = s.canvas.height;
      c.getContext().drawImage(s.canvas, 0, 0);
      return c;
    };

    // Each trade, then each page of its introduction; and every trade's first screen side by side.
    const firsts: FakeCanvas[] = [];
    for (const t of TRADES) {
      const s = setup();
      s.state.restored = BUILDINGS.map((b) => b.id);
      s.game.openTrade(t.id);
      s.step(1.5);
      s.render();
      const frames = [snap(s)];
      firsts.push(frames[0]!);
      if (s.game.guide.has(t.id)) {
        s.game.guide.open(t.id);
        const g = s.game.guide as unknown as { pages: readonly string[]; turnTo(p: number): void; layout(): void; typed: number };
        for (let p = 0; p < g.pages.length; p++) {
          g.turnTo(p);
          g.typed = 9999;
          g.layout();
          s.render();
          s.game.guide.draw(s.g);
          frames.push(snap(s));
        }
      }
      strip(`de_${t.id}`, frames);
    }
    strip("de_trades_a", firsts.slice(0, 9));
    strip("de_trades_b", firsts.slice(9));

    // The town: a sheet, the board's tabs and the menu's pages.
    {
      const s = setup();
      s.state.restored = BUILDINGS.slice(0, 6).map((b) => b.id);
      s.state.works.seenLetter = true;
      s.game.goTown();
      s.step(1);
      const town = s.scenes.current as unknown as { setModal(m: unknown): void; board: { tab: string } };
      const frames: FakeCanvas[] = [];
      for (const m of [{ kind: "building", id: "workshop" }, { kind: "building", id: "lighthouse" }]) {
        town.setModal(m);
        s.render();
        frames.push(snap(s));
      }
      for (const tab of ["works", "exchange", "logbook"]) {
        town.board.tab = tab;
        town.setModal({ kind: "board" });
        s.render();
        frames.push(snap(s));
      }
      town.setModal({ kind: "none" });
      const menu = s.game.menu as unknown as { show(p: string): void; draw(g: unknown): void };
      for (const p of ["menu", "settings", "confirmReset", "confirmImport", "confirmUnlock", "stage", "elsewhere", "unreadable", "about", "stats"]) {
        s.game.menu.open();
        menu.show(p);
        s.render();
        menu.draw(s.g);
        frames.push(snap(s));
      }
      strip("de_town", frames);
    }

    expect([...overflowing]).toEqual([]);
  });
});
