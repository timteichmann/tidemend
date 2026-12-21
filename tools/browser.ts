// SPDX-FileCopyrightText: 2026 Tim Teichmann
// SPDX-License-Identifier: AGPL-3.0-only
/**
 * A tiny headless-Chromium driver over the DevTools Protocol, using only
 * Node built-ins (child_process, fetch, WebSocket). Lets tools load the real
 * game, tap and drag in game coordinates, take screenshots, collect console
 * errors and measure the audio output.
 *
 * Needs Node 22+ and a `chromium` binary. Run tools with plain `node`
 * (Node strips the TypeScript types itself), e.g. `node tools/browse.ts`.
 */
import { spawn, type ChildProcess } from "node:child_process";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

interface LogEntry {
  type: string;
  text: string;
}

export interface AudioLevels {
  /** AudioContext state ("none" before the game created one). */
  state: string;
  /** Loudest sample since the last reading, in dBFS (-Infinity for silence). */
  peakDb: number;
  /** Average loudness since the last reading, in dBFS. */
  rmsDb: number;
  /** Readings with a sample at or above full scale. */
  clipped: number;
  /** Seconds of audio measured. */
  seconds: number;
}

/**
 * Taps every connection to the speakers through an analyser, so tools can
 * read how loud the game really is. Injected before any page script runs.
 */
const AUDIO_METER = `(() => {
  const connect = AudioNode.prototype.connect;
  const meters = new WeakMap();
  const m = (window.__meter = { state: "none", rate: 48000, peak: 0, sumSq: 0, n: 0, clipped: 0 });
  AudioNode.prototype.connect = function (dest, ...rest) {
    // Offline contexts (sound effects rendered ahead of time) are not what the player hears.
    if (!(dest instanceof AudioDestinationNode) || dest.context instanceof OfflineAudioContext) return connect.call(this, dest, ...rest);
    const ctx = dest.context;
    let an = meters.get(ctx);
    if (!an) {
      an = ctx.createAnalyser();
      an.fftSize = 2048;
      connect.call(an, dest);
      meters.set(ctx, an);
      const buf = new Float32Array(an.fftSize);
      // One analyser window is ~43 ms at 48 kHz, so polling at 40 ms sees (almost) every sample.
      setInterval(() => {
        m.state = ctx.state;
        m.rate = ctx.sampleRate;
        if (ctx.state !== "running") return;
        an.getFloatTimeDomainData(buf);
        let peak = 0, sum = 0;
        for (const v of buf) { const a = Math.abs(v); if (a > peak) peak = a; sum += v * v; }
        m.peak = Math.max(m.peak, peak);
        m.sumSq += sum;
        m.n += buf.length;
        if (peak >= 0.999) m.clipped++;
      }, 40);
    }
    connect.call(this, an, ...rest);
    return dest;
  };
})();`;

type Listener = (params: Record<string, unknown>) => void;

/** One browser tab. */
export class Page {
  logs: LogEntry[] = [];
  #ws: WebSocket;
  #id = 0;
  #pending = new Map<number, { resolve: (v: unknown) => void; reject: (e: Error) => void }>();
  #listeners = new Map<string, Listener[]>();

  private constructor(ws: WebSocket) {
    this.#ws = ws;
    ws.addEventListener("message", (ev) => {
      const msg = JSON.parse(String(ev.data)) as { id?: number; result?: unknown; error?: { message: string }; method?: string; params?: Record<string, unknown> };
      if (msg.id !== undefined) {
        const p = this.#pending.get(msg.id);
        this.#pending.delete(msg.id);
        if (msg.error) p?.reject(new Error(msg.error.message));
        else p?.resolve(msg.result);
      } else if (msg.method) {
        for (const fn of this.#listeners.get(msg.method) ?? []) fn(msg.params ?? {});
      }
    });
  }

  static async connect(wsUrl: string): Promise<Page> {
    const ws = new WebSocket(wsUrl);
    await new Promise<void>((resolve, reject) => {
      ws.addEventListener("open", () => resolve(), { once: true });
      ws.addEventListener("error", () => reject(new Error(`Can't connect to ${wsUrl}`)), { once: true });
    });
    const page = new Page(ws);
    page.on("Runtime.consoleAPICalled", (p) => {
      const args = (p.args as { value?: unknown; description?: string }[]) ?? [];
      page.logs.push({ type: String(p.type), text: args.map((a) => (a.value !== undefined ? String(a.value) : a.description ?? "")).join(" ") });
    });
    page.on("Runtime.exceptionThrown", (p) => {
      const d = p.exceptionDetails as { text: string; exception?: { description?: string } };
      page.logs.push({ type: "exception", text: d.exception?.description ?? d.text });
    });
    page.on("Log.entryAdded", (p) => {
      const e = p.entry as { level: string; text: string; url?: string };
      page.logs.push({ type: e.level, text: e.url ? `${e.text} (${e.url})` : e.text });
    });
    await Promise.all([page.send("Page.enable"), page.send("Runtime.enable"), page.send("Log.enable")]);
    await page.send("Page.addScriptToEvaluateOnNewDocument", { source: AUDIO_METER });
    return page;
  }

  send<T = Record<string, unknown>>(method: string, params: Record<string, unknown> = {}): Promise<T> {
    const id = ++this.#id;
    this.#ws.send(JSON.stringify({ id, method, params }));
    return new Promise((resolve, reject) => this.#pending.set(id, { resolve: resolve as (v: unknown) => void, reject }));
  }

  on(event: string, fn: Listener): void {
    this.#listeners.set(event, [...(this.#listeners.get(event) ?? []), fn]);
  }

  /** Emulate a phone screen (CSS pixels and device pixel ratio). */
  async viewport(width: number, height: number, dpr = 3): Promise<void> {
    await this.send("Emulation.setDeviceMetricsOverride", { width, height, deviceScaleFactor: dpr, mobile: true });
  }

  async goto(url: string): Promise<void> {
    const loaded = new Promise<void>((resolve) => this.on("Page.loadEventFired", () => resolve()));
    await this.send("Page.navigate", { url });
    await loaded;
  }

  /** Evaluate an expression in the page and return its (JSON-able) value. */
  async eval<T>(expression: string): Promise<T> {
    const r = await this.send<{ result: { value: T }; exceptionDetails?: { text: string } }>("Runtime.evaluate", {
      expression, awaitPromise: true, returnByValue: true,
    });
    if (r.exceptionDetails) throw new Error(`eval failed: ${r.exceptionDetails.text}`);
    return r.result.value;
  }

  wait(ms: number): Promise<void> {
    return new Promise((r) => setTimeout(r, ms));
  }

  /** Poll an expression until it is truthy. */
  async waitFor(expression: string, timeoutMs = 10_000): Promise<void> {
    const end = Date.now() + timeoutMs;
    while (Date.now() < end) {
      if (await this.eval<boolean>(`!!(${expression})`)) return;
      await this.wait(50);
    }
    throw new Error(`Timed out waiting for ${expression}`);
  }

  /** The game's logical size (180 x h). */
  gameSize(): Promise<{ w: number; h: number }> {
    return this.eval(`(() => { const c = document.getElementById("game"), d = window.__game?.display; return { w: d?.w ?? c.width, h: d?.h ?? c.height }; })()`);
  }

  /** Logical game coordinates to CSS pixels in the page. */
  async toClient(x: number, y: number): Promise<{ x: number; y: number }> {
    return this.eval(`(() => {
      const c = document.getElementById("game");
      const r = c.getBoundingClientRect();
      // In logical pixels: the canvas has more while a play area is zoomed by a fraction (display.res).
      const d = window.__game?.display, w = d?.w ?? c.width, h = d?.h ?? c.height;
      return { x: r.left + (${x} + 0.5) * r.width / w, y: r.top + (${y} + 0.5) * r.height / h };
    })()`);
  }

  async #mouse(type: string, x: number, y: number, buttons: number): Promise<void> {
    await this.send("Input.dispatchMouseEvent", { type, x, y, button: type === "mouseMoved" ? "none" : "left", buttons, clickCount: 1 });
  }

  /** Tap at game coordinates. Counts as a user gesture, so it also unlocks audio. */
  async tap(x: number, y: number): Promise<void> {
    const p = await this.toClient(x, y);
    await this.#mouse("mousePressed", p.x, p.y, 1);
    await this.#mouse("mouseReleased", p.x, p.y, 0);
  }

  /** Tap the middle of the current scene's button labelled `label` (dev builds expose the game). */
  async tapButton(label: string): Promise<void> {
    const b = await this.eval<{ x: number; y: number; w: number; h: number } | undefined>(
      `window.__game.scenes.current?.ui?.buttons.find((b) => b.label === ${JSON.stringify(label)})`,
    );
    if (!b) throw new Error(`No button "${label}"`);
    await this.tap(Math.floor(b.x + b.w / 2), Math.floor(b.y + b.h / 2));
  }

  /** Drag between game coordinates in small steps, like a finger. */
  async drag(from: { x: number; y: number }, to: { x: number; y: number }, steps = 10, stepMs = 16): Promise<void> {
    const a = await this.toClient(from.x, from.y);
    const b = await this.toClient(to.x, to.y);
    await this.#mouse("mousePressed", a.x, a.y, 1);
    for (let i = 1; i <= steps; i++) {
      await this.wait(stepMs);
      await this.#mouse("mouseMoved", a.x + ((b.x - a.x) * i) / steps, a.y + ((b.y - a.y) * i) / steps, 1);
    }
    await this.#mouse("mouseReleased", b.x, b.y, 0);
  }

  /** Save a PNG of the viewport. */
  async screenshot(path: string): Promise<void> {
    const r = await this.send<{ data: string }>("Page.captureScreenshot", { format: "png" });
    writeFileSync(path, Buffer.from(r.data, "base64"));
  }

  /** Audio measured since the last call (see AUDIO_METER), then start afresh. */
  async audioLevels(): Promise<AudioLevels> {
    const m = await this.eval<{ state: string; peak: number; sumSq: number; n: number; clipped: number; rate: number }>(`(() => {
      const m = window.__meter;
      const out = { state: m.state, rate: m.rate, peak: m.peak, sumSq: m.sumSq, n: m.n, clipped: m.clipped };
      m.peak = 0; m.sumSq = 0; m.n = 0; m.clipped = 0;
      return out;
    })()`);
    const db = (v: number) => (v > 0 ? 20 * Math.log10(v) : -Infinity);
    return {
      state: m.state,
      peakDb: db(m.peak),
      rmsDb: m.n ? db(Math.sqrt(m.sumSq / m.n)) : -Infinity,
      clipped: m.clipped,
      seconds: m.n / m.rate,
    };
  }

  /** Console errors and uncaught exceptions so far. */
  errors(): LogEntry[] {
    // The browser asks for a favicon on its own; the game has none (yet).
    return this.logs.filter((l) => (l.type === "error" || l.type === "exception") && !l.text.includes("/favicon.ico"));
  }
}

/** A headless Chromium with its own throwaway profile (so every run is a fresh game). */
export class Browser {
  #proc: ChildProcess;
  #http: string;
  #profile: string;

  private constructor(proc: ChildProcess, http: string, profile: string) {
    this.#proc = proc;
    this.#http = http;
    this.#profile = profile;
  }

  static async launch(binary = process.env.CHROMIUM ?? "chromium"): Promise<Browser> {
    const profile = mkdtempSync(join(tmpdir(), "tidemend-chromium-"));
    const proc = spawn(binary, [
      "--headless=new",
      // Chromium's own process sandbox can't start inside a container; the container is the sandbox.
      "--no-sandbox",
      "--remote-debugging-port=0",
      `--user-data-dir=${profile}`,
      "--no-first-run",
      "--no-default-browser-check",
      "--disable-background-timer-throttling",
      "--disable-renderer-backgrounding",
      "about:blank",
    ], { stdio: ["ignore", "ignore", "pipe"] });
    const wsUrl = await new Promise<string>((resolve, reject) => {
      let err = "";
      const timer = setTimeout(() => reject(new Error(`Chromium did not start:\n${err}`)), 20_000);
      proc.stderr!.on("data", (chunk: Buffer) => {
        err += chunk.toString();
        const m = /DevTools listening on (ws:\/\/\S+)/.exec(err);
        if (m) {
          clearTimeout(timer);
          resolve(m[1]!);
        }
      });
      proc.on("exit", (code) => reject(new Error(`Chromium exited (${code}):\n${err}`)));
    });
    return new Browser(proc, wsUrl.replace(/^ws:\/\/([^/]+).*$/, "http://$1"), profile);
  }

  /** Open a new tab with a phone-sized viewport. */
  async newPage(width = 360, height = 740, dpr = 3): Promise<Page> {
    const r = await fetch(`${this.#http}/json/new?about:blank`, { method: "PUT" });
    const target = (await r.json()) as { webSocketDebuggerUrl: string };
    const page = await Page.connect(target.webSocketDebuggerUrl);
    await page.viewport(width, height, dpr);
    return page;
  }

  async close(): Promise<void> {
    const exited = new Promise((r) => this.#proc.once("exit", r));
    this.#proc.kill();
    await Promise.race([exited, new Promise((r) => setTimeout(r, 3000))]);
    rmSync(this.#profile, { recursive: true, force: true });
  }
}
