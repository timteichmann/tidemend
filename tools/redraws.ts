// SPDX-FileCopyrightText: 2026 Tim Teichmann
// SPDX-License-Identifier: AGPL-3.0-only
/**
 * Redraw bench: how much the game wakes and draws while nobody touches it,
 * which is what drains a phone's battery while the game sits open. For the
 * town and every trade, in headless Chromium, it measures two windows:
 *
 *  - idle: a few seconds after the last input, the calm clocks running;
 *  - settled: once the game has settled (engine/loop.ts), the clocks still.
 *
 * and reports for each: wakeups a second (animation frames the loop asked
 * for), redraws a second (frames that reached the canvas, see recorder.ts),
 * canvas calls per redraw, and the share of the screen each redraw paints.
 * Compare the numbers before and after a change; lower is better.
 *
 *   npm run redraws
 *   npm run redraws -- --trades=town,nets --secs 6
 *   npm run redraws -- --whole        # repaint whole frames, to compare
 *   npm run redraws -- --trades=town --season=winter --weather=rain   # a fixed look (town/look.ts)
 *
 * The game settles after a few seconds here instead of 20, to keep the run
 * short (--settle-ms). Needs the dev-only window.__loop and __recorder hooks
 * from src/main.ts.
 */
import { withGame } from "./withGame.ts";

const arg = (name: string, def: number) => {
  const i = process.argv.indexOf(`--${name}`);
  return i >= 0 ? Number(process.argv[i + 1]) : def;
};
const SECS = arg("secs", 4);
const SETTLE_MS = arg("settle-ms", 7000);
const WHOLE = process.argv.includes("--whole");
const pick = (name: string) => process.argv.find((a) => a.startsWith(`--${name}=`))?.slice(name.length + 3);
const SEASON = pick("season");
const WEATHER = pick("weather");
const only = process.argv.find((a) => a.startsWith("--trades="))?.slice("--trades=".length).split(",");

/** Counts animation frames and the canvas calls that reach the game's canvas. */
const PROBE = `(() => {
  const p = (window.__redraws = { raf: 0, calls: 0 });
  const raf = window.requestAnimationFrame.bind(window);
  window.requestAnimationFrame = (cb) => raf((t) => { p.raf++; cb(t); });
  const C2D = CanvasRenderingContext2D.prototype;
  for (const name of ["fillRect", "drawImage"]) {
    const f = C2D[name];
    C2D[name] = function (...a) { if (this.canvas.id === "game") p.calls++; return f.apply(this, a); };
  }
})();`;

interface Counts { raf: number; calls: number; drawn: number; area: number }
interface Window { wakes: number; redraws: number; calls: number; share: number }

const COUNTS = `({ raf: window.__redraws.raf, calls: window.__redraws.calls, drawn: window.__recorder.drawn, area: window.__recorder.area ?? window.__recorder.drawn })`;

function rates(a: Counts, b: Counts, secs: number): Window {
  const redraws = b.drawn - a.drawn;
  return {
    wakes: (b.raf - a.raf) / secs,
    redraws: redraws / secs,
    calls: redraws ? (b.calls - a.calls) / redraws : 0,
    share: redraws ? (b.area - a.area) / redraws : 0,
  };
}

const f = (n: number, w = 6, d = 1) => n.toFixed(d).padStart(w);
const row = (w: Window) => `${f(w.wakes)} ${f(w.redraws)} ${f(w.calls, 7, 0)} ${f(w.share * 100, 5, 0)}%`;

await withGame(async (browser, url) => {
  const page = await browser.newPage();
  await page.send("Page.addScriptToEvaluateOnNewDocument", { source: PROBE });
  await page.goto(url);
  await page.waitFor(`document.getElementById("game")?.width > 0`);
  await page.wait(800);
  await page.tapButton("Let's begin");
  await page.wait(1500);
  const all = ["town", ...(await page.eval<string[]>(`import("/src/trades/registry.ts").then(m => m.TRADES.map(t => t.id))`))];
  const scenes = only ?? all;
  if (SEASON || WEATHER) {
    await page.eval(`import("/src/town/look.ts").then((m) => { ${SEASON ? `m.setSeasonChoice(${JSON.stringify(SEASON)});` : ""} ${WEATHER ? `m.setWeatherChoice(${JSON.stringify(WEATHER)});` : ""} })`);
  }
  await page.eval(`window.__game.state.seenGuides.push(...${JSON.stringify(scenes)}); window.__loop.settleAfterMs = ${SETTLE_MS}; window.__recorder.partial = ${!WHOLE}`);

  console.log(`${"".padEnd(12)}  ${"idle".padEnd(28)}  settled`);
  console.log(`${"scene".padEnd(12)}  ${"wake/s redraw/s calls  area".padEnd(28)}  wake/s redraw/s calls  area`);
  const sums = { idle: [] as Window[], settled: [] as Window[] };
  for (const id of scenes) {
    await page.eval(id === "town" ? `window.__game.goTown()` : `window.__game.openTrade(${JSON.stringify(id)})`);
    // Opening a scene isn't input: count it as one, so both windows start from here.
    await page.eval(`window.__loop.wake()`);
    await page.wait(2500);
    const a = await page.eval<Counts>(COUNTS);
    await page.wait(SECS * 1000);
    const b = await page.eval<Counts>(COUNTS);
    const idle = rates(a, b, SECS);
    await page.waitFor(`window.__loop.settled`, SETTLE_MS + 20_000).catch(() => {});
    const settledNow = await page.eval<boolean>(`window.__loop.settled`);
    await page.wait(500);
    const c = await page.eval<Counts>(COUNTS);
    await page.wait(SECS * 1000);
    const d = await page.eval<Counts>(COUNTS);
    const settled = rates(c, d, SECS);
    sums.idle.push(idle);
    sums.settled.push(settled);
    console.log(`${id.padEnd(12)}  ${row(idle).padEnd(28)}  ${settledNow ? row(settled) : "never settled"}`);
  }
  const mean = (ws: Window[]): Window => ({
    wakes: ws.reduce((s, w) => s + w.wakes, 0) / ws.length,
    redraws: ws.reduce((s, w) => s + w.redraws, 0) / ws.length,
    calls: ws.reduce((s, w) => s + w.calls, 0) / ws.length,
    share: ws.reduce((s, w) => s + w.share, 0) / ws.length,
  });
  console.log(`${"mean".padEnd(12)}  ${row(mean(sums.idle)).padEnd(28)}  ${row(mean(sums.settled))}`);
  for (const e of page.errors()) console.log(`[${e.type}] ${e.text}`);
});
