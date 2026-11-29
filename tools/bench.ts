// SPDX-FileCopyrightText: 2026 Tim Teichmann
// SPDX-License-Identifier: AGPL-3.0-only
/**
 * Event bench: measures the moments that feel laggy on phones (switching
 * scenes, the celebration after a solved puzzle) in headless Chromium with
 * the CPU slowed down. For each event it reports the frames in the window
 * after it and the functions that used the most CPU time in that window.
 *
 *   npm run bench                     # CPU 6x slower
 *   npm run bench -- --cpu 4 --window 2000
 *   npm run bench -- --no-audio       # same, with Web Audio unavailable
 *   npm run bench -- --trades=nets,bakery
 *
 * Needs the dev-only window.__game hook from src/main.ts.
 */
import { createServer } from "vite";
import { Browser, type Page } from "./browser.ts";

const arg = (name: string, def: number) => {
  const i = process.argv.indexOf(`--${name}`);
  return i >= 0 ? Number(process.argv[i + 1]) : def;
};
const CPU = arg("cpu", 6);
const WINDOW = arg("window", 1500);
const NO_AUDIO = process.argv.includes("--no-audio");

const PROBE = `(() => {
  ${NO_AUDIO ? "window.AudioContext = undefined; window.webkitAudioContext = undefined;" : ""}
  const p = (window.__bench = { frames: [], long: [], calls: {}, canvases: 0 });
  const C2D = CanvasRenderingContext2D.prototype;
  for (const name of ["fillRect", "drawImage", "getImageData", "putImageData"]) {
    const f = C2D[name];
    C2D[name] = function (...a) { const k = this.canvas.id === "game" ? name : "offscreen " + name; p.calls[k] = (p.calls[k] ?? 0) + 1; return f.apply(this, a); };
  }
  const ce = document.createElement.bind(document);
  document.createElement = (t, o) => { if (String(t).toLowerCase() === "canvas") p.canvases++; return ce(t, o); };
  let last = 0;
  const tick = (t) => { if (last) p.frames.push(t - last); last = t; requestAnimationFrame(tick); };
  requestAnimationFrame(tick);
  new PerformanceObserver((l) => { for (const e of l.getEntries()) p.long.push(e.duration); }).observe({ type: "longtask", buffered: true });
})();`;

interface ProfileNode {
  id: number;
  callFrame: { functionName: string; url: string; lineNumber: number };
  hitCount?: number;
  children?: number[];
}
interface Profile { nodes: ProfileNode[]; samples: number[]; timeDeltas: number[] }

const keyOf = (f: ProfileNode["callFrame"]) => {
  const file = f.url.replace(/^.*\/(src|node_modules)\//, "$1/").replace(/\?.*$/, "");
  return `${f.functionName || "(anonymous)"}  ${file ? `${file}:${f.lineNumber + 1}` : ""}`;
};

/** Self and total time (ms) per function. */
function costs(profile: Profile): { self: Map<string, number>; total: Map<string, number>; busy: number } {
  const byId = new Map(profile.nodes.map((n) => [n.id, n]));
  const parent = new Map<number, number>();
  for (const n of profile.nodes) for (const c of n.children ?? []) parent.set(c, n.id);
  const self = new Map<string, number>();
  const total = new Map<string, number>();
  let busy = 0;
  profile.samples.forEach((id, i) => {
    const dt = (profile.timeDeltas[i + 1] ?? profile.timeDeltas[i] ?? 0) / 1000;
    const node = byId.get(id)!;
    const k = keyOf(node.callFrame);
    if (k.startsWith("(idle)")) return;
    busy += dt;
    self.set(k, (self.get(k) ?? 0) + dt);
    const seen = new Set<string>();
    for (let cur: number | undefined = id; cur !== undefined; cur = parent.get(cur)) {
      const ck = keyOf(byId.get(cur)!.callFrame);
      if (seen.has(ck)) continue;
      seen.add(ck);
      total.set(ck, (total.get(ck) ?? 0) + dt);
    }
  });
  return { self, total, busy };
}

const top = (m: Map<string, number>, n: number, skip: RegExp) =>
  [...m.entries()].filter(([k]) => !skip.test(k)).sort((a, b) => b[1] - a[1]).slice(0, n);

async function event(page: Page, label: string, action: string): Promise<void> {
  await page.send("Profiler.start");
  // Starting the profiler stalls a frame or two by itself; keep that out of the numbers.
  await page.wait(300);
  await page.eval(`(() => { const p = window.__bench; p.frames = []; p.long = []; p.calls = {}; p.canvases = 0; })()`);
  await page.eval(action);
  await page.wait(WINDOW);
  const { profile } = await page.send<{ profile: Profile }>("Profiler.stop");
  const s = await page.eval<{ frames: number[]; long: number[]; calls: Record<string, number>; canvases: number }>(`window.__bench`);
  const c = costs(profile);
  const slow = s.frames.filter((f) => f > 20);
  console.log(`\n== ${label}`);
  console.log(`frames: ${s.frames.length} in ${WINDOW} ms, worst ${s.frames.length ? Math.max(...s.frames).toFixed(0) : "-"} ms, over 20 ms: ${slow.length} [${slow.map((f) => f.toFixed(0)).join(", ")}]`);
  console.log(`long tasks: ${s.long.length ? s.long.map((d) => d.toFixed(0)).join(", ") + " ms" : "none"}; main thread busy ${c.busy.toFixed(0)} ms`);
  console.log(`canvas calls per frame: ${Object.entries(s.calls).map(([k, v]) => `${k} ${(v / s.frames.length).toFixed(0)}`).join(", ")}; canvases created: ${s.canvases}`);
  const skip = /^\((program|root|garbage collector)\)/;
  console.log("  self ms:  " + top(c.self, 8, /^\(root\)/).map(([k, v]) => `${v.toFixed(0)} ${k.trim()}`).join("\n            "));
  console.log("  total ms: " + top(c.total, 12, skip).map(([k, v]) => `${v.toFixed(0)} ${k.trim()}`).join("\n            "));
}

/**
 * Put the current trade's board into its solved state (outside the measured window: solvers can be slow).
 * The event itself is then just the scene noticing, as after the player's last move.
 */
const cur = `window.__game.scenes.current`;
const SOLVE: Record<string, string> = {
  nets: `(() => { const sc = ${cur}; sc.s.paths = sc.s.net.solution.map((p) => [...p]); })()`,
  bakery: `(async () => { const m = await import("/src/trades/bakery/logic.ts"); const sc = ${cur}; sc.bk.spots = m.solve(sc.bk.batch).first; })()`,
  lighthouse: `(async () => { const m = await import("/src/trades/lighthouse/logic.ts"); const sc = ${cur};
    const o = m.solve(sc.lh.puzzle, 1).list[0]; sc.lh.orient = [...o].map((v, i) => (v < 0 ? sc.lh.orient[i] : v)); })()`,
  sailloft: `(async () => { const m = await import("/src/trades/sailloft/logic.ts"); const sc = ${cur}; const rows = sc.sl.puzzle.rows;
    sc.sl.cells = rows.flatMap((row) => [...row].map((ch) => (ch === "." ? 0 : m.FILL))); })()`,
};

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
  await page.send("Profiler.setSamplingInterval", { interval: 200 });
  await page.send("Emulation.setCPUThrottlingRate", { rate: CPU });
  console.log(`CPU ${CPU}x slower, ${WINDOW} ms after each event${NO_AUDIO ? ", NO AUDIO" : ""}`);

  await event(page, "idle in town (baseline)", `0`);
  const only = process.argv.find((a) => a.startsWith("--trades="))?.slice(9).split(",");
  for (const id of only ?? ["nets", "bakery", "orchard"]) {
    await event(page, `town -> ${id}`, `window.__game.openTrade(${JSON.stringify(id)})`);
    await page.wait(1000);
    if (SOLVE[id]) {
      await page.eval(SOLVE[id]);
      await event(page, `${id}: solve + celebration`, `${cur}.solved()`);
      await page.wait(2500);
    }
    await event(page, `${id} -> town`, `window.__game.goTown()`);
    await page.wait(1000);
  }
  const errors = page.errors();
  if (errors.length) for (const e of errors) console.log(`[${e.type}] ${e.text}`);
} finally {
  await browser.close();
  await server.close();
}
