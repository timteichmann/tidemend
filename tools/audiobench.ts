// SPDX-FileCopyrightText: 2026 Tim Teichmann
// SPDX-License-Identifier: AGPL-3.0-only
/**
 * Audio cost bench: renders the real AudioEngine (music, ambience, sound
 * effects) into an OfflineAudioContext in headless Chromium and reports how
 * much faster than real time it renders. That is the headroom the audio
 * thread has; a phone is several times slower, and below 1x it crackles.
 *
 * The music here is synthesised live, as it is where the game can't render
 * it ahead (no workers). For what the game's audio thread actually does,
 * see `npm run audiolive`.
 *
 *   npm run audiobench
 *   npm run audiobench -- --secs 20
 */
import { createServer } from "vite";
import { Browser } from "./browser.ts";

const arg = (name: string, def: number) => {
  const i = process.argv.indexOf(`--${name}`);
  return i >= 0 ? Number(process.argv[i + 1]) : def;
};
const SECS = arg("secs", 16);

/** Runs in the page: render `secs` of one setup, return wall-clock ms and render speed. */
const RENDER = `async (setup, secs) => {
  const { AudioEngine } = await import("/src/engine/audio.ts");
  const rate = 48000;
  const ctx = new OfflineAudioContext(2, rate * secs, rate);
  // The engine only plays into a running context; an offline one counts as running for this.
  Object.defineProperty(ctx, "state", { get: () => "running" });
  const a = new AudioEngine();
  a.settings = { music: setup.music !== false, sounds: true };
  a.ctx = ctx;
  // The game renders its big sounds in the background; here that would compete with the measurement.
  a.prerender = () => {};
  a.build(ctx);
  // Synthesise the music live (see the note at the top).
  a.reverbWorker = null;
  a.musicSend.gain.value = 0.55;
  if (setup.noReverb) a.reverb.disconnect();
  a.themeId = setup.theme;
  a.startTrack(false);
  // Schedule all the music up front (tick() only looks ahead from currentTime, which stays 0 here).
  const schedule = () => {
    const tr = a.track;
    while (tr.nextBar < secs) {
      const spb = 60 / tr.theme.bpm;
      for (const n of tr.composer.nextBar()) a.note(n, tr.nextBar + n.beat * spb, spb, tr.gain);
      tr.nextBar += tr.composer.barSeconds;
    }
  };
  if (setup.switchTo) {
    // Crossfade halfway through, like walking into a trade.
    const old = a.track;
    const half = secs / 2;
    while (old.nextBar < half) {
      const spb = 60 / old.theme.bpm;
      for (const n of old.composer.nextBar()) a.note(n, old.nextBar + n.beat * spb, spb, old.gain);
      old.nextBar += old.composer.barSeconds;
    }
    Object.defineProperty(ctx, "currentTime", { get: () => half, configurable: true });
    a.themeId = setup.switchTo;
    a.startTrack(true);
    delete ctx.currentTime;
  }
  schedule();
  // Sound effect bursts: once every 2 s from 1 s on.
  if (setup.sfx && setup.cached) {
    // Fill the cache first, as the game does in the background (see AudioEngine.queueRender).
    for (let k = 0; k < 3; k++) {
      a.queueRender(setup.sfx, 0);
      while (a.renderQueue.length) await new Promise((r) => setTimeout(r, 5));
    }
  }
  if (setup.sfx) {
    for (let t = 1; t < secs - 1; t += 2) {
      Object.defineProperty(ctx, "currentTime", { get: () => t, configurable: true });
      a.lastSfx.clear();
      a.sfx(setup.sfx);
      delete ctx.currentTime;
    }
  }
  if (setup.music === false) a.musicBus.gain.value = 0;
  const t0 = performance.now();
  await ctx.startRendering();
  const ms = performance.now() - t0;
  // So the cached runs don't keep rendering in the background.
  a.renderQueue.length = 0;
  return { ms, speed: (secs * 1000) / ms };
}`;

interface Setup {
  label: string;
  theme: string;
  switchTo?: string;
  sfx?: string;
  noReverb?: boolean;
  music?: boolean;
  /** Sound effects from rendered buffers rather than live synthesis. */
  cached?: boolean;
}

const SETUPS: Setup[] = [
  { label: "town (keys, waves)", theme: "town" },
  { label: "apothecary (pad chords)", theme: "apothecary" },
  { label: "harbor (pad, waves)", theme: "harbor" },
  { label: "bakery (arp, hearth)", theme: "bakery" },
  { label: "orchard (arp, wind)", theme: "orchard" },
  { label: "town -> harbor crossfade", theme: "town", switchTo: "harbor" },
  { label: "harbor + win every 2 s", theme: "harbor", sfx: "win" },
  { label: "harbor + win every 2 s, cached", theme: "harbor", sfx: "win", cached: true },
  { label: "town + restore every 2 s", theme: "town", sfx: "restore" },
  { label: "town + restore every 2 s, cached", theme: "town", sfx: "restore", cached: true },
  { label: "town, music muted", theme: "town", music: false },
  { label: "town, reverb disconnected", theme: "town", noReverb: true },
  { label: "harbor, reverb disconnected", theme: "harbor", noReverb: true },
];

const server = await createServer({ server: { host: "127.0.0.1", port: 0 }, logLevel: "warn", clearScreen: false });
await server.listen();
const browser = await Browser.launch();
try {
  const page = await browser.newPage();
  await page.goto(server.resolvedUrls!.local[0]!);
  await page.waitFor(`document.getElementById("game")?.width === 180`);
  console.log(`${SECS} s of audio per setup, rendered offline at 48 kHz (higher = more headroom)\n`);
  // Warm up (compiles the code paths, fills caches).
  await page.eval(`(${RENDER})({ theme: "town" }, 4)`);
  for (const s of SETUPS) {
    const runs: number[] = [];
    for (let k = 0; k < 5; k++) runs.push((await page.eval<{ speed: number }>(`(${RENDER})(${JSON.stringify(s)}, ${SECS})`)).speed);
    runs.sort((a, b) => a - b);
    console.log(`${s.label.padEnd(32)} ${runs[2]!.toFixed(0).padStart(4)}x real time`);
  }
  const errors = page.errors();
  if (errors.length) for (const e of errors) console.log(`[${e.type}] ${e.text}`);
} finally {
  await browser.close();
  await server.close();
}
