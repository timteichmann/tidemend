// SPDX-FileCopyrightText: 2026 Tim Teichmann
// SPDX-License-Identifier: AGPL-3.0-only
/**
 * Screenshots of every trade's lesson (src/trades/lesson.ts), a frame per
 * step, as played by following its cues: shots/lesson_<trade>.png upright
 * and lesson_<trade>_side.png on its side. LESSON=<trade> takes just one.
 * Run with `npm run shots`.
 */
import { describe, it } from "vitest";
import { FakeCanvas } from "./fakeCanvas";
import { save, shotKit } from "./shotkit";

describe.runIf(process.env.SHOTS)("lesson screenshots", () => {
  it("renders", async () => {
    const kit = await shotKit();
    const { TRADES, getTrade } = await import("../src/trades/registry");
    const { BUILDINGS } = await import("../src/core/buildings");
    const only = process.env.LESSON;
    const lessons = TRADES.flatMap((t) => [
      ...(t.lesson ? [{ trade: t.id, topic: null as string | null }] : []),
      ...Object.keys(t.lessons ?? {}).map((topic) => ({ trade: t.id, topic: topic as string | null })),
    ]).filter((l) => !only || l.trade === only || `${l.trade}:${l.topic}` === only);

    for (const { trade, topic } of lessons) {
      for (const [w, h, tag] of [[180, 340, ""], [400, 225, "_side"]] as const) {
        const s = kit.stage({ w, h, dt: 0.05, tradeScene: (g, id) => getTrade(id)?.createScene(g) ?? null });
        s.state.restored = BUILDINGS.map((b) => b.id);
        if (topic) {
          s.state.seenGuides.push(trade);
          (s.state.trades as Record<string, unknown>)[trade] = { table: topic };
        }
        const L = s.game.guide.lessons;
        const run = (sec: number) => {
          for (let n = 0; n < Math.round(sec / 0.05); n++) {
            s.step(0.05);
            s.game.guide.update(0.05);
          }
        };
        const frames: FakeCanvas[] = [];
        const snap = () => {
          s.render();
          s.game.guide.draw(s.g);
          const c = new FakeCanvas();
          c.width = w;
          c.height = h;
          c.getContext().drawImage(s.canvas, 0, 0);
          frames.push(c);
        };
        const input = s.game.menu;
        const mid = (r: { x: number; y: number; w: number; h: number }) => ({ x: r.x + Math.floor(r.w / 2), y: r.y + Math.floor(r.h / 2) });
        const button = (label: string) =>
          (L as unknown as { ui: { buttons: { label: string; x: number; y: number; w: number; h: number }[] } }).ui.buttons.find((b) => b.label === label);
        s.game.openTrade(trade);
        for (let guard = 0; guard < 40 && L.active; guard++) {
          const k = L.stepIndex;
          run(3.4);
          snap();
          // A step may take a few moves: follow its cue until it is done.
          for (let move = 0; move < 8 && L.active && L.stepIndex === k; move++) {
            const c = L.cue();
            if (move > 0 && !c && !button("Next") && !button("Let's go")) {
              for (let f = 0; f < 200 && L.active && L.stepIndex === k; f++) run(0.05);
              break;
            }
            const p = c?.tap ? mid(c.tap) : c?.drag ? mid(c.drag[0]) : mid((button("Next") ?? button("Let's go"))!);
            input.pointerDown(p);
            if (c?.drag) {
              const b = mid(c.drag[1]);
              for (let n = 1; n <= 8; n++) {
                input.pointerMove({ x: p.x + ((b.x - p.x) * n) / 8, y: p.y + ((b.y - p.y) * n) / 8 });
                run(0.05);
              }
              input.pointerUp(b);
            } else input.pointerUp(p);
            const cued = JSON.stringify(c);
            for (let f = 0; f < 200 && L.active && L.stepIndex === k && JSON.stringify(L.cue()) === cued; f++) run(0.05);
          }
        }
        const out = new FakeCanvas();
        const per = Math.min(frames.length, tag ? 3 : 6);
        out.width = (w + 4) * per;
        out.height = (h + 4) * Math.ceil(frames.length / per);
        frames.forEach((c, k) => out.getContext().drawImage(c, (k % per) * (w + 4), Math.floor(k / per) * (h + 4)));
        save(`lesson_${trade}${topic ? `_${topic}` : ""}${tag}`, out, 2);
      }
    }
  });
});
