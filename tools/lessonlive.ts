// SPDX-FileCopyrightText: 2026 Tim Teichmann
// SPDX-License-Identifier: AGPL-3.0-only
/**
 * Plays a trade's lesson in the real game in headless Chromium, by its cues,
 * with a screenshot per step in shots/browser/lesson_<trade>_<k>.png, and
 * reports console errors. `node tools/lessonlive.ts <trade> [w h]`.
 */
import { mkdirSync } from "node:fs";
import { withGame } from "./withGame.ts";

const OUT = new URL("../shots/browser/", import.meta.url).pathname;
const trade = process.argv[2] ?? "bakery";
const vw = Number(process.argv[3] ?? 360);
const vh = Number(process.argv[4] ?? 740);
mkdirSync(OUT, { recursive: true });
let failed = false;
await withGame(async (browser, url) => {
  const page = await browser.newPage(vw, vh);
  await page.goto(url);
  await page.waitFor(`!!window.__game`);
  await page.wait(800);
  await page.tapButton("Let's begin");
  await page.wait(800);
  await page.eval(`(() => { const g = window.__game; g.state.restored.push(${JSON.stringify(trade)}); g.openTrade(${JSON.stringify(trade)}); })()`);
  await page.wait(1500);
  for (let k = 0; k < 30; k++) {
    const st = await page.eval<{ active: boolean; step: number; cue: unknown; next: number[] | null }>(`(() => {
      const L = window.__game.guide.lessons;
      const b = L.ui.buttons.find((b) => b.label !== "Skip");
      return { active: L.active, step: L.stepIndex, cue: L.cue(), next: b ? [b.x + b.w / 2, b.y + b.h / 2] : null };
    })()`);
    if (!st.active) break;
    await page.wait(1800);
    await page.screenshot(`${OUT}lesson_${trade}_${k}.png`);
    const c = st.cue as { tap?: { x: number; y: number; w: number; h: number }; drag?: { x: number; y: number; w: number; h: number }[] } | null;
    const mid = (r: { x: number; y: number; w: number; h: number }) => ({ x: r.x + r.w / 2, y: r.y + r.h / 2 });
    if (c?.tap) await page.tap(mid(c.tap).x, mid(c.tap).y);
    else if (c?.drag) await page.drag(mid(c.drag[0]!), mid(c.drag[1]!), 12, 20);
    else if (st.next) await page.tap(st.next[0]!, st.next[1]!);
    for (let w = 0; w < 40; w++) {
      await page.wait(150);
      const now = await page.eval<number>(`window.__game.guide.lessons.stepIndex`);
      if (now !== st.step) break;
      if (w === 39) {
        failed = true;
        console.log(`step ${st.step} did not advance`);
      }
    }
    if (failed) break;
  }
  const active = await page.eval<boolean>(`window.__game.guide.lessons.active`);
  console.log(active ? "lesson still running" : "lesson played through");
  const errors = page.logs.filter((l) => l.type === "exception" || l.type === "error");
  if (errors.length) {
    failed = true;
    console.log(errors.map((e) => e.text).join("\n"));
  }
  failed ||= active;
});
process.exit(failed ? 1 : 0);
