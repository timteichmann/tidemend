// SPDX-FileCopyrightText: 2026 Tim Teichmann
// SPDX-License-Identifier: AGPL-3.0-only
/**
 * Screen-fit check: opens the town and every trade in headless Chromium at
 * several real screen sizes and saves a screenshot of each to shots/fit/
 * (named <scene>-<screen>.png), so you can see how the game fills phones,
 * tablets and desktop windows. Run with `npm run fit`, optionally
 * `-- --only town,bakery` or `-- --screens iphone,pixel`.
 *
 * Needs the dev-only window.__game hook from src/main.ts. Exits non-zero only
 * if the page throws errors.
 */
import { mkdirSync } from "node:fs";
import { createServer } from "vite";
import { Browser } from "./browser.ts";

const OUT = new URL("../shots/fit/", import.meta.url).pathname;
const list = (name: string) => {
  const i = process.argv.findIndex((a) => a === `--${name}` || a.startsWith(`--${name}=`));
  if (i < 0) return null;
  const v = process.argv[i]!.includes("=") ? process.argv[i]!.split("=")[1]! : process.argv[i + 1]!;
  return v.split(",");
};

/** CSS width, CSS height and device pixel ratio of common screens. */
const SCREENS: Record<string, [number, number, number]> = {
  small: [360, 740, 3], // 180 wide: the design size
  iphone: [390, 844, 3],
  promax: [430, 932, 3],
  pixel: [412, 915, 2.625],
  ipad: [820, 1180, 2],
  desktop: [1440, 860, 1],
};
const SCENES = ["town", "workshop", "orchard", "apothecary", "market", "nets", "bakery", "sailloft", "croft", "harbor", "garden", "tavern", "lighthouse", "smithy", "belltower"];

const screens = list("screens") ?? Object.keys(SCREENS);
const scenes = list("only") ?? SCENES;

mkdirSync(OUT, { recursive: true });
const server = await createServer({ server: { host: "127.0.0.1", port: 0 }, logLevel: "warn", clearScreen: false });
await server.listen();
const url = server.resolvedUrls!.local[0]!;
const browser = await Browser.launch();
let failed = false;
try {
  for (const name of screens) {
    const [w, h, dpr] = SCREENS[name]!;
    const page = await browser.newPage(w, h, dpr);
    await page.goto(url);
    await page.waitFor(`window.__game && document.getElementById("game")?.width >= 180`);
    // Skip the intro letter.
    await page.eval(`(() => { const g = window.__game; g.state.seenIntro = true; g.goTown(); })()`);
    await page.wait(600);
    const size = await page.gameSize();
    console.log(`${name} (${w}x${h} @${dpr}): game ${size.w} x ${size.h}`);
    for (const scene of scenes) {
      await page.eval(scene === "town" ? `window.__game.goTown()` : `window.__game.openTrade(${JSON.stringify(scene)})`);
      await page.wait(900);
      await page.screenshot(`${OUT}${scene}-${name}.png`);
    }
    for (const e of page.errors()) {
      failed = true;
      console.log(`  ${e.type}: ${e.text}`);
    }
  }
} finally {
  await browser.close();
  await server.close();
}
console.log(`screenshots in ${OUT}`);
if (failed) process.exit(1);
