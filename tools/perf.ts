// SPDX-FileCopyrightText: 2026 Tim Teichmann
// SPDX-License-Identifier: AGPL-3.0-only
/**
 * Performance probe: plays the game in headless Chromium with the CPU slowed
 * down to roughly phone speed and reports frame times, long tasks, audio
 * node churn and the functions that use the most CPU time.
 *
 *   npm run perf                  # town and workshop, CPU 4x slower
 *   npm run perf -- --cpu 6 --secs 10
 */
import { createServer } from "vite";
import { Browser, type Page } from "./browser.ts";

const arg = (name: string, def: number) => {
  const i = process.argv.indexOf(`--${name}`);
  return i >= 0 ? Number(process.argv[i + 1]) : def;
};
const CPU = arg("cpu", 4);
const SECS = arg("secs", 8);

/** Counters installed before the game's own scripts run. */
const PROBE = `(() => {
  const p = (window.__perf = { frames: [], long: [], nodes: 0, ctx: null });
  let last = 0;
  const tick = (t) => { if (last) p.frames.push(t - last); last = t; requestAnimationFrame(tick); };
  requestAnimationFrame(tick);
  new PerformanceObserver((l) => { for (const e of l.getEntries()) p.long.push(e.duration); }).observe({ type: "longtask", buffered: true });
  const C = window.AudioContext;
  window.AudioContext = class extends C { constructor(o) { super(o); p.ctx = this; } };
  for (const name of Object.getOwnPropertyNames(BaseAudioContext.prototype)) {
    if (!name.startsWith("create")) continue;
    const f = BaseAudioContext.prototype[name];
    BaseAudioContext.prototype[name] = function (...a) { p.nodes++; return f.apply(this, a); };
  }
})();`;

interface Sample {
  frames: number[];
  long: number[];
  nodes: number;
  glitches: number | null;
}

async function reset(page: Page): Promise<void> {
  await page.eval(`(() => { const p = window.__perf; p.frames = []; p.long = []; p.nodes = 0;
    const s = p.ctx?.playoutStats; p.glitch0 = s ? s.fallbackFramesEvents : null; })()`);
}

async function sample(page: Page): Promise<Sample> {
  return page.eval(`(() => { const p = window.__perf; const s = p.ctx?.playoutStats;
    return { frames: p.frames, long: p.long, nodes: p.nodes, glitches: s && p.glitch0 !== null ? s.fallbackFramesEvents - p.glitch0 : null }; })()`);
}

const pct = (xs: number[], q: number) => {
  const s = [...xs].sort((a, b) => a - b);
  return s.length ? s[Math.min(s.length - 1, Math.floor(q * s.length))]! : NaN;
};

interface ProfileNode {
  id: number;
  callFrame: { functionName: string; url: string; lineNumber: number };
  hitCount?: number;
}

/** Self time per function, from a CPU profile. */
function topFunctions(profile: { nodes: ProfileNode[]; startTime: number; endTime: number; samples: number[] }, n = 14): string[] {
  const total = profile.samples.length;
  const self = new Map<string, number>();
  for (const node of profile.nodes) {
    const f = node.callFrame;
    const file = f.url.replace(/^.*\/(src|node_modules)\//, "$1/").replace(/\?.*$/, "");
    const key = `${f.functionName || "(anonymous)"}  ${file ? `${file}:${f.lineNumber + 1}` : ""}`;
    self.set(key, (self.get(key) ?? 0) + (node.hitCount ?? 0));
  }
  return [...self.entries()]
    .filter(([k]) => !k.startsWith("(idle)"))
    .sort((a, b) => b[1] - a[1])
    .slice(0, n)
    .map(([k, v]) => `${((v / total) * 100).toFixed(1).padStart(5)}%  ${k}`);
}

async function measure(page: Page, label: string): Promise<void> {
  await reset(page);
  await page.send("Profiler.start");
  await page.wait(SECS * 1000);
  const { profile } = await page.send<{ profile: Parameters<typeof topFunctions>[0] }>("Profiler.stop");
  const s = await sample(page);
  const busy = 100 - (profile.nodes.filter((n) => n.callFrame.functionName === "(idle)").reduce((a, n) => a + (n.hitCount ?? 0), 0) / profile.samples.length) * 100;
  console.log(`\n== ${label} (CPU ${CPU}x slower, ${SECS} s)`);
  console.log(`frames: ${s.frames.length} (${(s.frames.length / SECS).toFixed(0)} fps), p50 ${pct(s.frames, 0.5).toFixed(1)} ms, p95 ${pct(s.frames, 0.95).toFixed(1)} ms, max ${Math.max(...s.frames).toFixed(1)} ms, over 25 ms: ${s.frames.filter((f) => f > 25).length}`);
  console.log(`long tasks: ${s.long.length}${s.long.length ? `, longest ${Math.max(...s.long).toFixed(0)} ms` : ""}`);
  console.log(`main thread busy: ${busy.toFixed(0)}%`);
  console.log(`audio nodes created: ${s.nodes} (${(s.nodes / SECS).toFixed(0)}/s)${s.glitches !== null ? `, audio glitches: ${s.glitches}` : ""}`);
  console.log("top functions by self time:");
  for (const l of topFunctions(profile)) console.log(`  ${l}`);
}

const server = await createServer({ server: { host: "127.0.0.1", port: 0 }, logLevel: "warn", clearScreen: false });
await server.listen();
const browser = await Browser.launch();
try {
  const page = await browser.newPage();
  await page.send("Page.addScriptToEvaluateOnNewDocument", { source: PROBE });
  await page.goto(server.resolvedUrls!.local[0]!);
  await page.waitFor(`document.getElementById("game")?.width === 180`);
  await page.wait(800);
  const { h } = await page.gameSize();
  await page.tap(90, Math.floor(h / 2) + 58); // LET'S BEGIN (and audio on)
  await page.wait(1500);
  await page.send("Profiler.enable");
  await page.send("Profiler.setSamplingInterval", { interval: 250 });
  await page.send("Emulation.setCPUThrottlingRate", { rate: CPU });
  await measure(page, "town");
  await page.tap(84, 141 + Math.floor((h - 320) / 3)); // Workshop
  await page.wait(1500);
  await measure(page, "workshop");
  const errors = page.errors();
  if (errors.length) for (const e of errors) console.log(`[${e.type}] ${e.text}`);
} finally {
  await browser.close();
  await server.close();
}
