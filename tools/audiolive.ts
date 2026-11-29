// SPDX-FileCopyrightText: 2026 Tim Teichmann
// SPDX-License-Identifier: AGPL-3.0-only
/**
 * Live audio load: plays the real game in headless Chromium and samples the
 * audio thread's render capacity through DevTools (WebAudio.getRealtimeData):
 * the share of each render quantum's time budget spent rendering. A phone is
 * several times slower than a desktop; above 100% the audio crackles.
 *
 *   npm run audiolive
 *   npm run audiolive -- --secs 30 --theme harbor
 *   npm run audiolive -- --sfx win        # plus that sound effect twice a second
 */
import { createServer } from "vite";
import { Browser } from "./browser.ts";

const arg = (name: string, def: string) => {
  const i = process.argv.indexOf(`--${name}`);
  return i >= 0 ? process.argv[i + 1]! : def;
};
const SECS = Number(arg("secs", "20"));
const THEME = arg("theme", "");
const SFX = arg("sfx", "");

const server = await createServer({ server: { host: "127.0.0.1", port: 0 }, logLevel: "warn", clearScreen: false });
await server.listen();
const browser = await Browser.launch();
try {
  const page = await browser.newPage();
  let context = "";
  page.on("WebAudio.contextCreated", (p) => {
    const c = p.context as { contextId: string; contextType: string };
    if (c.contextType === "realtime") context = c.contextId;
  });
  await page.goto(server.resolvedUrls!.local[0]!);
  await page.waitFor(`document.getElementById("game")?.width === 180`);
  await page.send("WebAudio.enable");
  await page.wait(800);
  const { h } = await page.gameSize();
  // "LET'S BEGIN" on the intro letter; the tap also unlocks audio.
  await page.tap(90, Math.floor(h / 2) + 58);
  await page.wait(1000);
  if (THEME) await page.eval(`import("/src/engine/audio.ts").then(({ audio }) => audio.setTheme(${JSON.stringify(THEME)}))`);
  if (SFX) await page.eval(`import("/src/engine/audio.ts").then(({ audio }) => setInterval(() => audio.sfx(${JSON.stringify(SFX)}), 500))`);
  await page.wait(1500);
  const caps: number[] = [];
  for (let i = 0; i < SECS * 4; i++) {
    const d = await page.send<{ realtimeData: { renderCapacity: number } }>("WebAudio.getRealtimeData", { contextId: context });
    caps.push(d.realtimeData.renderCapacity * 100);
    await page.wait(250);
  }
  caps.sort((a, b) => a - b);
  const q = (p: number) => caps[Math.floor(p * (caps.length - 1))]!.toFixed(1);
  console.log(`${THEME || "town"}${SFX ? ` + ${SFX}` : ""}: render capacity over ${SECS} s: median ${q(0.5)}%, p90 ${q(0.9)}%, max ${q(1)}%`);
  for (const e of page.errors()) console.log(`[${e.type}] ${e.text}`);
} finally {
  await browser.close();
  await server.close();
}
