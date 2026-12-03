// SPDX-FileCopyrightText: 2026 Tim Teichmann
// SPDX-License-Identifier: AGPL-3.0-only
/** Screenshots of the townsfolk's portraits and their trade introductions. Run with `npm run shots`. */
import { describe, it } from "vitest";
import { FakeCanvas } from "./fakeCanvas";
import { save, shotKit } from "./shotkit";

describe.runIf(process.env.SHOTS)("guide screenshots", () => {
  it("renders", async () => {
    await shotKit();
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
  });
});
