// SPDX-FileCopyrightText: 2026 Tim Teichmann
// SPDX-License-Identifier: AGPL-3.0-only
/**
 * Taps points in a scene of the real game (headless Chromium) and screenshots
 * each one shortly after, e.g. to check the critters that answer taps on the
 * scenery (src/art/critters.ts):
 *
 *   npm run taps -- town 90,300 40,150
 *   npm run taps -- harbor 30,60 --delay 250 --h 380
 *
 * Points are logical game coordinates. Saves shots/taps/<scene>-<n>.png and
 * exits non-zero only if the page throws errors.
 */
import { mkdirSync } from "node:fs";
import { createServer } from "vite";
import { Browser } from "./browser.ts";

const OUT = new URL("../shots/taps/", import.meta.url).pathname;
const args = process.argv.slice(2);
const opt = (name: string, def: number) => {
  const i = args.indexOf(`--${name}`);
  if (i < 0) return def;
  const v = Number(args[i + 1]);
  args.splice(i, 2);
  return v;
};
const delay = opt("delay", 300);
const cssH = opt("h", 370) * 2;
const [scene = "town", ...points] = args;

mkdirSync(OUT, { recursive: true });
const server = await createServer({ server: { host: "127.0.0.1", port: 0 }, logLevel: "warn", clearScreen: false });
await server.listen();
const url = server.resolvedUrls!.local[0]!;
const browser = await Browser.launch();
let failed = false;
try {
  const page = await browser.newPage(360, cssH, 3);
  await page.goto(url);
  await page.waitFor(`window.__game && document.getElementById("game")?.width >= 180`);
  // Skip the intro, restore the whole town (so it is lively) and open the scene.
  await page.eval(`(() => {
    const g = window.__game;
    g.state.seenIntro = true;
    g.state.works.seenLetter = true;
    ${scene === "town" ? "" : `g.openTrade(${JSON.stringify(scene)});`}
    ${scene === "town" ? "g.goTown();" : ""}
  })()`);
  await page.wait(900);
  const size = await page.gameSize();
  console.log(`${scene}: game ${size.w} x ${size.h}`);
  let n = 0;
  for (const pt of points) {
    const [x, y] = pt.split(",").map(Number) as [number, number];
    await page.tap(x, y);
    await page.wait(delay);
    const file = `${OUT}${scene}-${n++}.png`;
    await page.screenshot(file);
    console.log(`  tapped ${x},${y} -> ${file}`);
    await page.wait(1600);
  }
  for (const e of page.errors()) {
    failed = true;
    console.log(`  ${e.type}: ${e.text}`);
  }
} finally {
  await browser.close();
  await server.close();
}
if (failed) process.exit(1);
