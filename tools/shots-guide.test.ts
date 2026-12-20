// SPDX-FileCopyrightText: 2026 Tim Teichmann
// SPDX-License-Identifier: AGPL-3.0-only
/** Screenshots of the townsfolk's portraits (the lessons: shots-lessons.test.ts). Run with `npm run shots`. */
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

    // The large portraits of the introductions, framed, in their three frames.
    {
      const { BIG_PORTRAIT_W: BW, BIG_PORTRAIT_H: BH, drawBigPortrait } = await import("../src/art/bigPortraits");
      const cw = (BW + 6) * 3 + 6;
      const ch = BH + 16;
      const cols = 3;
      const c = new FakeCanvas();
      c.width = cw * cols;
      c.height = ch * Math.ceil(CHARACTERS.length / cols);
      const g = new Gfx(c.getContext() as never, c.width, c.height);
      g.clear("f");
      CHARACTERS.forEach((p, i) => {
        const x = (i % cols) * cw + 4;
        const y = Math.floor(i / cols) * ch + 3;
        (["open", "blink", "talk"] as const).forEach((f, k) => drawBigPortrait(g, p.id, x + k * (BW + 6), y, f));
        g.text(p.name.toUpperCase(), x, y + BH + 4, "a");
      });
      save("portraits_big", c, 4);
    }

    // Auntie Marrow's welcome letter, and keepers on the sheets of restored buildings (and none on a derelict one).
    {
      const { BUILDINGS } = await import("../src/core/buildings");
      const { pinHour } = await import("../src/town/daylight");
      pinHour(12);
      const letter = kit.stage();
      letter.state.seenIntro = false;
      letter.game.goTown();
      letter.step(1);
      letter.render();
      save("guide_letter", letter.canvas);
      const ids = ["workshop", "smithy", "harbor", "bakery"];
      const out = new FakeCanvas();
      out.width = 184 * ids.length;
      out.height = 200;
      for (const [k, id] of ids.entries()) {
        const s = kit.stage();
        s.state.restored = BUILDINGS.filter((b) => b.id !== "bakery").map((b) => b.id);
        for (const b of s.state.restored) s.state.stages[b] = 2;
        s.state.stages.smithy = 5;
        s.game.goTown();
        s.step(1);
        (s.scenes.current as unknown as { setModal(m: unknown): void }).setModal({ kind: "building", id });
        s.render();
        out.getContext().drawImage(s.canvas, 0, s.canvas.height - 200, 180, 200, k * 184, 0, 180, 200);
      }
      save("guide_sheets", out, 3);
    }
  });
});
