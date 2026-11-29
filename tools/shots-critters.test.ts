// SPDX-FileCopyrightText: 2026 Tim Teichmann
// SPDX-License-Identifier: AGPL-3.0-only
/**
 * Filmstrips of the tap critters (src/art/critters.ts), one row per kind on a
 * fitting backdrop, rendered into shots/critters.png. Run with
 * `SHOTS=1 npx vitest run tools/shots-critters.test.ts`.
 */
import { mkdirSync, writeFileSync } from "node:fs";
import { describe, it } from "vitest";
import { FakeCanvas, toPng } from "./fakeCanvas";

const OUT = new URL("../shots/", import.meta.url);

describe.runIf(process.env.SHOTS)("critter screenshots", () => {
  it("renders", async () => {
    (globalThis as Record<string, unknown>).document = { createElement: () => new FakeCanvas() };
    mkdirSync(OUT, { recursive: true });
    const { Critters } = await import("../src/art/critters");
    const { Gfx } = await import("../src/engine/gfx");
    type Kind = import("../src/art/critters").CritterKind;
    type Key = import("../src/engine/palette").PaletteKey;

    const ROWS: [Kind, Key, Key][] = [
      ["dolphin", "5", "3"], ["fish", "5", "4"], ["hare", "4", "o"], ["gull", "4", "4"], ["crab", "4", "e"],
      ["mouse", "b", "b"], ["spider", "b", "b"], ["bird", "4", "o"], ["butterfly", "4", "o"], ["coin", "n", "n"],
    ];
    const FRAMES = 12;
    const CW = 64;
    const CH = 48;
    const canvas = new FakeCanvas();
    canvas.width = CW * FRAMES;
    canvas.height = CH * ROWS.length;
    const g = new Gfx(canvas.getContext() as never, canvas.width, canvas.height);
    ROWS.forEach(([kind, sky, ground], r) => {
      const c = new Critters(() => ({ left: 0, right: CW }));
      const base = r * CH + 36;
      c.play(kind, 26, base - (kind === "bird" || kind === "gull" ? 10 : 0), { dir: 1, top: r * CH + 2 });
      const life = c.list[0]!.life;
      for (let f = 0; f < FRAMES; f++) {
        const x0 = f * CW;
        g.rect(x0, r * CH, CW, CH, sky);
        g.rect(x0, base + 1, CW, CH - 37, ground);
        g.rect(x0 + CW - 1, r * CH, 1, CH, "0");
        g.content(x0, () => c.draw(g));
        c.update(life / (FRAMES - 1));
      }
    });
    writeFileSync(new URL("critters.png", OUT), toPng(canvas, 4));
  });
});
