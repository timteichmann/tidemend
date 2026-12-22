// SPDX-FileCopyrightText: 2026 Tim Teichmann
// SPDX-License-Identifier: AGPL-3.0-only
/**
 * Screenshots of the interface around the trades: the menu's pages, toasts,
 * and the top bar, an order card and the buttons up close. Run with
 * `npm run shots`.
 */
import { describe, it } from "vitest";
import { FakeCanvas } from "./fakeCanvas";
import { save, shotKit } from "./shotkit";

describe.runIf(process.env.SHOTS)("interface screenshots", () => {
  it("renders", async () => {
    const kit = await shotKit();
    const { getTrade } = await import("../src/trades/registry");
    const { BUILDINGS } = await import("../src/core/buildings");
    await import("../src/lang");
    const { setLanguage } = await import("../src/engine/i18n");
    const { pinHour } = await import("../src/town/daylight");
    pinHour(12);
    const setup = () => kit.stage({ dt: 0.05, tradeScene: (g, id) => getTrade(id)?.createScene(g) ?? null });
    const menu = (s: ReturnType<typeof setup>) => s.game.menu as unknown as { show(p: string): void; draw(g: unknown): void };

    // The menu's pages over a trade, side by side.
    {
      const pages = ["menu", "settings", "confirmReset", "confirmImport", "confirmUnlock", "stage", "elsewhere", "unreadable", "about", "stats"];
      const out = new FakeCanvas();
      out.width = 184 * pages.length;
      const s0 = setup();
      out.height = s0.canvas.height;
      pages.forEach((p, k) => {
        const s = setup();
        s.state.restored.push("workshop");
        s.game.openTrade("workshop");
        s.step(1);
        s.game.menu.open();
        menu(s).show(p);
        s.render();
        menu(s).draw(s.g);
        out.getContext().drawImage(s.canvas, 0, 0, 180, s.canvas.height, k * 184, 0, 180, s.canvas.height);
      });
      save("ui_menu", out, 2);
    }

    // A stage picked below the building's: its sheet, the trade's top bar and the page to pick it on.
    {
      const views = ["sheet", "trade", "stage", "confirmUnlock"];
      const langs = ["en", "de"] as const;
      const out = new FakeCanvas();
      out.width = 184 * views.length * langs.length;
      out.height = setup().canvas.height;
      langs.forEach((lang, l) => views.forEach((view, k) => {
        setLanguage(lang);
        const s = setup();
        s.state.seenIntro = true;
        s.state.works.seenLetter = true;
        for (const b of BUILDINGS) {
          if (!b.startsRestored) s.state.restored.push(b.id);
          s.state.stages[b.id] = 4;
        }
        s.state.levels.garden = 2;
        s.state.seenGuides.push("garden");
        if (view === "sheet") s.game.goTown();
        else s.game.openTrade("garden");
        s.step(1);
        if (view === "sheet") (s.scenes.current as unknown as { setModal(m: unknown): void }).setModal({ kind: "building", id: "garden" });
        if (view === "stage") s.game.menu.openStage("garden");
        if (view === "confirmUnlock") {
          s.game.menu.open();
          menu(s).show(view);
        }
        s.render();
        menu(s).draw(s.g);
        out.getContext().drawImage(s.canvas, 0, 0, 180, s.canvas.height, (l * views.length + k) * 184, 0, 180, s.canvas.height);
      }));
      setLanguage("en");
      save("ui_stage", out, 2);
    }

    // The top bar, an order card, the buttons and toasts up close, in a few trades.
    {
      const ids = ["clams", "bakery", "smithy"];
      const out = new FakeCanvas();
      out.width = 184 * ids.length;
      out.height = 80 + 40;
      ids.forEach((id, k) => {
        const s = setup();
        s.state.restored.push(id);
        s.game.openTrade(id);
        s.step(1);
        if (k === 0) { s.toasts.show("Stage 1 of 5"); s.toasts.show("Next upgrade: 40% saved"); s.step(0.3); }
        s.render();
        out.getContext().drawImage(s.canvas, 0, 0, 180, 80, k * 184, 0, 180, 80);
        out.getContext().drawImage(s.canvas, 0, s.canvas.height - 40, 180, 40, k * 184, 80, 180, 40);
      });
      save("ui_bar", out, 4);
    }

    // A payout landing on the counters, enough to make the next upgrade payable.
    {
      const s = setup();
      s.state.restored.push("clams");
      s.game.openTrade("clams");
      s.step(1);
      const rewards = (s.scenes.current as unknown as { rewards: { pay(b: object, x: number, y: number, delay?: number): void } }).rewards;
      const { RESOURCE_IDS } = await import("../src/core/resources");
      rewards.pay({ fish: 30 }, 90, 120);
      rewards.pay(Object.fromEntries(RESOURCE_IDS.map((id) => [id, 400])), 90, 120, 0.3);
      s.step(0.55);
      const n = 14;
      const out = new FakeCanvas();
      out.width = 184 * n;
      out.height = 40;
      for (let k = 0; k < n; k++) {
        s.step(0.05);
        s.render();
        out.getContext().drawImage(s.canvas, 0, 0, 180, 40, k * 184, 0, 180, 40);
      }
      save("ui_payout", out, 3);
    }
  });
});
