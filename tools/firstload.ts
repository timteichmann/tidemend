// SPDX-FileCopyrightText: 2026 Tim Teichmann
// SPDX-License-Identifier: AGPL-3.0-only
/**
 * First load, offline play and updates of the built game, the way players
 * get it from GitHub Pages: `npm run firstload`.
 *
 * 1. Size: every file of the build, raw and gzipped.
 * 2. Speed: five cold loads (fresh browser profile each) over simulated slow
 *    4G with the CPU slowed 4x: time to the first drawn frame and until the
 *    town takes taps (performance marks set in src/main.ts), bytes over the
 *    wire, and where the start-up time goes (a CPU profile). Medians.
 * 3. Offline: visit once, let the service worker take over, go offline and
 *    start again: the town and every trade must open with no failed request,
 *    twice running.
 * 4. Update: deploy version N, visit, deploy N+1 (another build with another
 *    version string). The next start must show N+1, load nothing of N, drop
 *    N's cache and keep the save byte for byte; once after closing the game,
 *    once with the tab left open and reloaded.
 *
 * The files are served the way GitHub Pages serves them: gzipped,
 * `Cache-Control: max-age=600` and ETags. Timings are reported, never judged. The offline
 * and update checks fail the run (exit code 1) when they don't hold.
 *
 * Needs `chromium` (see tools/browser.ts). Writes shots/firstload/report.json.
 */
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, statSync, writeFileSync } from "node:fs";
import { createServer, type Server } from "node:http";
import { tmpdir } from "node:os";
import { extname, join } from "node:path";
import { gzipSync } from "node:zlib";
import { Browser, type Page } from "./browser.ts";

const RUNS = Number(process.env.FIRSTLOAD_RUNS ?? 5);
/** Chrome DevTools' "Slow 4G": 150 ms round trip, 1.6 Mbit/s down, 750 kbit/s up. */
const SLOW_4G = { offline: false, latency: 150, downloadThroughput: (1.6 * 1024 * 1024) / 8, uploadThroughput: (750 * 1024) / 8 };
const TRADES = ["workshop", "orchard", "apothecary", "market", "nets", "bakery", "sailloft", "croft", "harbor", "garden", "tavern", "lighthouse", "smithy", "belltower", "clams", "cider", "tidemill", "moorings", "cargo"];

const work = mkdtempSync(join(tmpdir(), "tidemend-firstload-"));
const problems: string[] = [];
const check = (ok: boolean, what: string) => {
  console.log(`${ok ? "ok  " : "FAIL"} ${what}`);
  if (!ok) problems.push(what);
};

// ---- building and serving ----

function build(outDir: string, mode: string, version: string): void {
  execFileSync("npx", ["vite", "build", "--outDir", outDir, "--emptyOutDir", "--mode", mode, "--logLevel", "warn"], {
    stdio: "inherit", env: { ...process.env, APP_VERSION: version },
  });
}

function files(dir: string, base = ""): string[] {
  return readdirSync(join(dir, base)).flatMap((f) => {
    const rel = base ? `${base}/${f}` : f;
    return statSync(join(dir, rel)).isDirectory() ? files(dir, rel) : [rel];
  });
}

const TYPES: Record<string, string> = {
  ".html": "text/html", ".js": "text/javascript", ".png": "image/png", ".webmanifest": "application/manifest+json", ".json": "application/json",
};

/** A static server like GitHub Pages: max-age=600 and ETags. `root` can be switched (a deploy). */
function serve(): Promise<{ server: Server; url: string; setRoot: (dir: string) => void }> {
  let root = "";
  const server = createServer((req, res) => {
    let path = decodeURIComponent(new URL(req.url ?? "/", "http://x").pathname);
    if (path.endsWith("/")) path += "index.html";
    let body: Buffer;
    try {
      body = readFileSync(join(root, path));
    } catch {
      res.writeHead(404).end();
      return;
    }
    const etag = `"${createHash("md5").update(body).digest("hex")}"`;
    const headers: Record<string, string> = { "Content-Type": TYPES[extname(path)] ?? "application/octet-stream", "Cache-Control": "max-age=600", ETag: etag, Vary: "Accept-Encoding" };
    if (req.headers["if-none-match"] === etag) return void res.writeHead(304, headers).end();
    // Gzipped for browsers that take it, as Pages does for text files.
    if (/gzip/.test(String(req.headers["accept-encoding"] ?? "")) && !path.endsWith(".png")) {
      headers["Content-Encoding"] = "gzip";
      body = gzipSync(body);
    }
    res.writeHead(200, headers).end(body);
  });
  return new Promise((resolve) => server.listen(0, "127.0.0.1", () => {
    const port = (server.address() as { port: number }).port;
    resolve({ server, url: `http://127.0.0.1:${port}/`, setRoot: (dir) => (root = dir) });
  }));
}

// ---- in the page ----

/** Turn on network events, and collect failed requests and what each response cost on the wire. */
async function watchNetwork(page: Page): Promise<{ failed: string[]; urls: Map<string, string>; bytes: Map<string, number> }> {
  const failed: string[] = [];
  const urls = new Map<string, string>();
  const bytes = new Map<string, number>();
  page.on("Network.requestWillBeSent", (p) => urls.set(p.requestId as string, (p.request as { url: string }).url));
  page.on("Network.loadingFinished", (p) => bytes.set(urls.get(p.requestId as string) ?? "?", p.encodedDataLength as number));
  page.on("Network.loadingFailed", (p) => {
    if (p.canceled) return;
    failed.push(`${urls.get(p.requestId as string) ?? "?"}: ${p.errorText as string}`);
  });
  await page.send("Network.enable");
  return { failed, urls, bytes };
}

const mark = (page: Page, name: string) =>
  page.eval<number | null>(`performance.getEntriesByName(${JSON.stringify(name)})[0]?.startTime ?? null`);

async function waitReady(page: Page): Promise<void> {
  await page.waitFor(`performance.getEntriesByName("tidemend:first-frame").length && performance.getEntriesByName("tidemend:ready").length`, 60_000);
}

/** Wait until the service worker controls the page (one reload after the first visit). */
async function controlled(page: Page, url: string): Promise<void> {
  await page.eval("navigator.serviceWorker.ready.then(() => true)");
  if (!(await page.eval<boolean>("!!navigator.serviceWorker.controller"))) {
    await page.goto(url);
    await waitReady(page);
  }
  await page.waitFor("!!navigator.serviceWorker.controller", 30_000);
}

const cacheNames = (page: Page) => page.eval<string[]>("caches.keys()");
/** Every script and resource the page loaded, by file name. */
const loaded = (page: Page) => page.eval<string[]>(
  `[...document.scripts].map((s) => s.src).concat(performance.getEntriesByType("resource").map((e) => e.name)).filter(Boolean).map((u) => new URL(u).pathname.split("/").pop())`,
);
/** The whole save as stored (IndexedDB "tidemend", or localStorage), as a JSON string. */
const saveDump = (page: Page) => page.eval<string>(`(async () => {
  const out = {};
  if (indexedDB.databases) for (const d of await indexedDB.databases()) {
    const db = await new Promise((ok, no) => { const r = indexedDB.open(d.name); r.onsuccess = () => ok(r.result); r.onerror = no; });
    for (const store of db.objectStoreNames) {
      const tx = db.transaction(store);
      const os = tx.objectStore(store);
      const keys = await new Promise((ok) => { const r = os.getAllKeys(); r.onsuccess = () => ok(r.result); });
      for (const k of keys) out[d.name + "/" + store + "/" + k] = await new Promise((ok) => { const r = os.get(k); r.onsuccess = () => ok(r.result); });
    }
    db.close();
  }
  for (let i = 0; i < localStorage.length; i++) { const k = localStorage.key(i); out["ls/" + k] = localStorage.getItem(k); }
  return JSON.stringify(out, Object.keys(out).sort());
})()`);

// ---- 1. size ----

const median = (xs: number[]) => [...xs].sort((a, b) => a - b)[Math.floor(xs.length / 2)]!;

async function main(): Promise<void> {
  const prod = join(work, "prod");
  const toolsA = join(work, "a");
  const toolsB = join(work, "b");
  console.log("building ...");
  build(prod, "production", "1.0.0");
  build(toolsA, "tools", "1.0.0-a");
  build(toolsB, "tools", "1.0.0-b");

  const sizes = files(prod).map((f) => {
    const raw = readFileSync(join(prod, f));
    return { file: f, bytes: raw.length, gzip: gzipSync(raw, { level: 9 }).length };
  }).sort((a, b) => b.bytes - a.bytes);
  const total = sizes.reduce((s, f) => ({ bytes: s.bytes + f.bytes, gzip: s.gzip + f.gzip }), { bytes: 0, gzip: 0 });
  console.log(`build: ${sizes.length} files, ${(total.bytes / 1024).toFixed(0)} KB, ${(total.gzip / 1024).toFixed(0)} KB gzipped`);
  for (const f of sizes) console.log(`  ${f.file.padEnd(40)} ${(f.bytes / 1024).toFixed(1).padStart(8)} KB ${(f.gzip / 1024).toFixed(1).padStart(8)} KB gz`);

  const { server, url, setRoot } = await serve();

  // ---- 2. speed ----
  setRoot(prod);
  const runs: { firstFrame: number; ready: number; wire: number }[] = [];
  let profile: { fn: string; ms: number }[] = [];
  for (let k = 0; k < RUNS; k++) {
    const browser = await Browser.launch();
    try {
      const page = await browser.newPage(390, 844, 3);
      const net = await watchNetwork(page);
      await page.send("Network.emulateNetworkConditions", SLOW_4G);
      await page.send("Emulation.setCPUThrottlingRate", { rate: 4 });
      if (k === 0) {
        await page.send("Profiler.enable");
        await page.send("Profiler.setSamplingInterval", { interval: 200 });
        await page.send("Profiler.start");
      }
      await page.goto(url);
      await waitReady(page);
      const firstFrame = (await mark(page, "tidemend:first-frame"))!;
      const ready = Math.max(firstFrame, (await mark(page, "tidemend:ready"))!);
      const wire = [...net.bytes.values()].reduce((s, b) => s + b, 0);
      runs.push({ firstFrame, ready, wire });
      console.log(`run ${k + 1}: first frame ${firstFrame.toFixed(0)} ms, takes taps ${ready.toFixed(0)} ms, ${(wire / 1024).toFixed(0)} KB over the wire`);
      if (k === 0) {
        const { profile: p } = await page.send<{ profile: { nodes: { id: number; callFrame: { functionName: string; url: string; lineNumber: number }; hitCount?: number }[]; startTime: number; endTime: number; samples: number[] } }>("Profiler.stop");
        const per = (p.endTime - p.startTime) / 1000 / Math.max(1, p.samples.length);
        const self = new Map<string, number>();
        for (const n of p.nodes) {
          const f = n.callFrame;
          const name = `${f.functionName || "(anonymous)"} ${f.url.split("/").pop()}:${f.lineNumber + 1}`;
          self.set(name, (self.get(name) ?? 0) + (n.hitCount ?? 0) * per);
        }
        profile = [...self].map(([fn, ms]) => ({ fn, ms })).filter((x) => !/^\((idle|program|garbage collector)\)/.test(x.fn)).sort((a, b) => b.ms - a.ms).slice(0, 12);
        console.log("heaviest start-up work (self time, 4x CPU):");
        for (const x of profile) console.log(`  ${x.ms.toFixed(0).padStart(6)} ms  ${x.fn}`);
      }
      const errors = page.errors();
      check(errors.length === 0 && net.failed.length === 0, `cold load ${k + 1}: no page errors or failed requests${errors.length || net.failed.length ? ` (${[...errors.map((e) => e.text), ...net.failed].join("; ")})` : ""}`);
    } finally {
      await browser.close();
    }
  }
  const speed = { firstFrame: median(runs.map((r) => r.firstFrame)), ready: median(runs.map((r) => r.ready)), wire: median(runs.map((r) => r.wire)) };
  console.log(`median: first frame ${speed.firstFrame.toFixed(0)} ms, takes taps ${speed.ready.toFixed(0)} ms, ${(speed.wire / 1024).toFixed(0)} KB`);

  // ---- 3. offline ----
  setRoot(toolsA);
  {
    const browser = await Browser.launch();
    try {
      const page = await browser.newPage();
      const net = await watchNetwork(page);
      await page.goto(url);
      await waitReady(page);
      await controlled(page, url);
      for (let visit = 1; visit <= 2; visit++) {
        await page.send("Network.emulateNetworkConditions", { offline: true, latency: 0, downloadThroughput: -1, uploadThroughput: -1 });
        net.failed.length = 0;
        await page.goto(url);
        await waitReady(page);
        // Each trade in turn, as a player who has mended them all would open it.
        const opened: string[] = [];
        for (const id of TRADES) {
          const ok = await page.eval<boolean>(`(() => {
            const g = window.__game;
            g.openTrade(${JSON.stringify(id)});
            return g.trade === ${JSON.stringify(id)};
          })()`);
          await page.wait(400);
          if (ok) opened.push(id);
          await page.eval("window.__game.goTown(), true");
        }
        await page.wait(1000);
        // Opening trades from a script is no tap: the browser refuses their buzz. Not the game's fault.
        const errors = page.errors().filter((e) => !e.text.includes("navigator.vibrate"));
        check(opened.length === TRADES.length, `offline start ${visit}: the town and all ${TRADES.length} trades open (${opened.length} did)`);
        check(net.failed.length === 0, `offline start ${visit}: no failed request${net.failed.length ? ` (${net.failed.join("; ")})` : ""}`);
        check(errors.length === 0, `offline start ${visit}: no page errors${errors.length ? ` (${errors.map((e) => e.text).join("; ")})` : ""}`);
      }
    } finally {
      await browser.close();
    }
  }

  // ---- 4. update ----
  const filesA = new Set(files(toolsA).map((f) => f.split("/").pop()!));
  const filesB = new Set(files(toolsB).map((f) => f.split("/").pop()!));
  const onlyA = [...filesA].filter((f) => !filesB.has(f));
  for (const how of ["closed", "open"] as const) {
    setRoot(toolsA);
    const browser = await Browser.launch();
    try {
      let page = await browser.newPage();
      await page.goto(url);
      await waitReady(page);
      await controlled(page, url);
      // Some progress to keep: a building mended and some timber, saved.
      await page.eval(`(async () => { const g = window.__game; g.state.resources.timber += 123; g.save(); await g.saves.flush(); return true; })()`);
      await page.wait(300);
      const before = await saveDump(page);
      const cacheA = await cacheNames(page);
      setRoot(toolsB);
      if (how === "closed") {
        await page.send("Page.close").catch(() => {});
        page = await browser.newPage();
        await page.goto(url);
      } else {
        await page.goto(url);
      }
      await waitReady(page);
      // Give the new service worker time to install and take over (up to 15 s).
      // (Polled here: waitFor can't wait on a promise.)
      for (let t = 0; t < 30; t++) {
        const now = await cacheNames(page);
        if (now.length === 1 && !cacheA.includes(now[0]!)) break;
        await page.wait(500);
      }
      const version = await page.eval<string>("window.__game.stats.version ?? ''").catch(() => "?");
      const files = await loaded(page);
      const mixed = files.filter((f) => onlyA.includes(f));
      const caches = await cacheNames(page);
      const after = await saveDump(page);
      check(version === "1.0.0-b", `update, ${how === "closed" ? "after closing the game" : "tab left open and reloaded"}: the new version runs (${version})`);
      check(mixed.length === 0, `update, ${how}: nothing of the old version loaded${mixed.length ? ` (${mixed.join(", ")})` : ""}`);
      check(!caches.some((c) => cacheA.includes(c)), `update, ${how}: the old cache is dropped (before ${cacheA.join(",")}; now ${caches.join(",")})`);
      check(after === before, `update, ${how}: the save is the same byte for byte`);
    } finally {
      await browser.close();
    }
  }

  server.close();
  mkdirSync("shots/firstload", { recursive: true });
  writeFileSync("shots/firstload/report.json", JSON.stringify({ sizes, total, runs, speed, profile, problems }, null, 1));
  rmSync(work, { recursive: true, force: true });
  console.log(problems.length ? `${problems.length} problem(s):\n${problems.join("\n")}` : "all offline and update checks hold");
  process.exit(problems.length ? 1 : 0);
}

await main();
