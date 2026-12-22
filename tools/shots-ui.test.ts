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
    const { pinHour } = await import("../src/town/daylight");
    pinHour(12);
    const setup = () => kit.stage({ dt: 0.05, tradeScene: (g, id) => getTrade(id)?.createScene(g) ?? null });
    const menu = (s: ReturnType<typeof setup>) => s.game.menu as unknown as { show(p: string): void; draw(g: unknown): void };

    // The menu's pages over a trade, side by side.
    {
      const pages = ["menu", "settings", "confirmReset", "confirmImport", "elsewhere", "unreadable", "about", "stats"];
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
