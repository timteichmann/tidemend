// SPDX-FileCopyrightText: 2026 Tim Teichmann
// SPDX-License-Identifier: AGPL-3.0-only
/**
 * Plays the start of the real game in headless Chromium against the Vite dev
 * server: screenshots into shots/browser/, the town's audio levels, and any
 * console errors. Run with `npm run browse` (optionally `-- --listen 20`
 * to measure the music for 20 seconds).
 *
 * Exits non-zero only if the page throws errors; loudness is just reported.
 */
import { mkdirSync } from "node:fs";
import { createServer } from "vite";
import { Browser, type AudioLevels } from "./browser.ts";

const OUT = new URL("../shots/browser/", import.meta.url).pathname;
const arg = (name: string, def: number) => {
  const i = process.argv.indexOf(`--${name}`);
  return i >= 0 ? Number(process.argv[i + 1]) : def;
};
const LISTEN = arg("listen", 8);

const fmt = (a: AudioLevels) =>
  `${a.state}, ${a.seconds.toFixed(1)} s measured, peak ${a.peakDb.toFixed(1)} dBFS, average ${a.rmsDb.toFixed(1)} dBFS, ${a.clipped} clipped readings`;

mkdirSync(OUT, { recursive: true });
const server = await createServer({ server: { host: "127.0.0.1", port: 0 }, logLevel: "warn", clearScreen: false });
await server.listen();
const url = server.resolvedUrls!.local[0]!;
const browser = await Browser.launch();
let failed = false;
try {
  const page = await browser.newPage();
  await page.goto(url);
  await page.waitFor(`document.getElementById("game")?.width === 180`);
  await page.wait(800);
  const { h } = await page.gameSize();
  console.log(`game loaded at ${url} (180 x ${h})`);
  await page.screenshot(`${OUT}intro.png`);

  // "LET'S BEGIN" on the intro letter; the tap also unlocks audio.
  await page.tap(90, Math.floor(h / 2) + 58);
  await page.wait(1000);
  await page.screenshot(`${OUT}town.png`);
  await page.audioLevels();
  console.log(`listening to the town for ${LISTEN} s ...`);
  await page.wait(LISTEN * 1000);
  console.log(`town audio: ${fmt(await page.audioLevels())}`);

  // Into the Workshop (the blue house in the middle, see src/town/layout.ts).
  const oy = Math.floor((h - 320) / 3);
  await page.tap(84, 141 + oy);
  await page.wait(2500);
  await page.screenshot(`${OUT}workshop.png`);
  await page.audioLevels();
  await page.wait(3000);
  console.log(`workshop audio: ${fmt(await page.audioLevels())}`);

  // Tap the log pile (bottom row, second cell) a few times: sound effects over the music.
  for (let k = 0; k < 4; k++) {
    await page.tap(54, h - 113);
    await page.wait(500);
  }
  await page.wait(500);
  await page.screenshot(`${OUT}workshop_items.png`);
  console.log(`workshop with sound effects: ${fmt(await page.audioLevels())}`);

  const errors = page.errors();
  if (errors.length) {
    failed = true;
    console.log(`${errors.length} console error(s):`);
    for (const e of errors) console.log(`  [${e.type}] ${e.text}`);
  } else console.log("no console errors");
  console.log(`screenshots in ${OUT}`);
} finally {
  await browser.close();
  await server.close();
}
process.exit(failed ? 1 : 0);
