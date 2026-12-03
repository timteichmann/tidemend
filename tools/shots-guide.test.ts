// SPDX-FileCopyrightText: 2026 Tim Teichmann
// SPDX-License-Identifier: AGPL-3.0-only
/** Screenshots of the townsfolk's portraits and their trade introductions. Run with `npm run shots`. */
import { describe, it } from "vitest";
import { FakeCanvas } from "./fakeCanvas";
import { save, shotKit } from "./shotkit";

describe.runIf(process.env.SHOTS)("guide screenshots", () => {
  it("renders", async () => {
    const kit = await shotKit();
    const { CHARACTERS } = await import("../src/core/characters");
    const { PORTRAIT_W, PORTRAIT_H, portraitSprite } = await import("../src/art/portraits");
    const { Gfx } = await import("../src/engine/gfx");

    // Every portrait in its three frames, on the dialog's paper.
    {
      const cw = (PORTRAIT_W + 4) * 3 + 6;
      const ch = PORTRAIT_H + 12;
      const cols = 3;
      const c = new FakeCanvas();
      c.width = cw * cols;
      c.height = ch * Math.ceil(CHARACTERS.length / cols);
      const g = new Gfx(c.getContext() as never, c.width, c.height);
      g.clear("f");
      CHARACTERS.forEach((p, i) => {
        const x = (i % cols) * cw + 3;
        const y = Math.floor(i / cols) * ch + 2;
        (["open", "blink", "talk"] as const).forEach((f, k) => g.sprite(portraitSprite(p.id, f), x + k * (PORTRAIT_W + 4), y));
        g.text(p.name.toUpperCase(), x, y + PORTRAIT_H + 2, "a");
      });
      save("portraits", c, 6);
    }

    // Each trade's introduction over its screen: the first page as it types, then every page in full.
    {
      const { TRADES } = await import("../src/trades/registry");
      const { getTrade } = await import("../src/trades/registry");
      for (const t of TRADES) {
        const s = kit.stage({ dt: 0.05, tradeScene: (g, id) => getTrade(id)?.createScene?.(g) ?? null });
        s.state.restored.push(...TRADES.map((d) => d.id));
        s.game.openTrade(t.id);
        const pages = t.intro?.length ?? 0;
        const out = new FakeCanvas();
        out.width = 184 * (pages + 1);
        out.height = s.canvas.height;
        const frame = (k: number) => {
          s.render();
          s.game.guide.draw(s.g);
          out.getContext().drawImage(s.canvas, 0, 0, 180, s.canvas.height, k * 184, 0, 180, s.canvas.height);
        };
        const run = (sec: number) => {
          for (let n = 0; n < sec / 0.05; n++) { s.step(0.05); s.game.guide.update(0.05); }
        };
        run(0.6);
        frame(0);
        for (let p = 0; p < pages; p++) {
          run(6);
          frame(p + 1);
          s.game.guide.pointerDown({ x: 90, y: s.canvas.height - 60 });
          s.game.guide.pointerUp({ x: 90, y: s.canvas.height - 60 });
        }
        save(`guide_${t.id}`, out, 2);
      }
    }
  });
});
