// SPDX-FileCopyrightText: 2026 Tim Teichmann
// SPDX-License-Identifier: AGPL-3.0-only
/**
 * Screen-fit check: opens the town and every trade in headless Chromium at
 * several real screen sizes and saves a screenshot of each to shots/fit/
 * (named <scene>-<screen>.png), so you can see how the game fills phones,
 * tablets and desktop windows. "guide" shows the Workshop's introduction
 * over its trade. Run with `npm run fit`, optionally
 * `-- --only town,bakery` or `-- --screens iphone,pixel`.
 *
 * Needs the dev-only window.__game hook from src/main.ts. Exits non-zero only
 * if the page throws errors.
 */
import { mkdirSync } from "node:fs";
import { withGame } from "./withGame.ts";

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
  ipadpro: [1024, 1366, 2],
  tallmon: [1440, 2560, 1], // a monitor on its side
  desktop: [1440, 860, 1],
  smallland: [640, 360, 2], // 320 x 180: the smallest on its side
  phoneland: [844, 390, 3],
  pixelland: [915, 412, 2.625],
  ipadland: [1180, 820, 2],
  laptop: [1280, 720, 1.5],
  hd: [1920, 1080, 1],
  hdwin: [1920, 950, 1], // a browser window on it, its bars taken off
  qhdwin: [2560, 1310, 1],
  ultrawide: [3440, 1300, 1],
  uhdwin: [3840, 2020, 1],
  uhd150: [2560, 1310, 1.5], // the same monitor, everything drawn half as big again
  square: [1000, 950, 1], // a window barely wider than tall
  tallwin: [1000, 1200, 1],
};
const TRADES = ["workshop", "orchard", "apothecary", "market", "nets", "bakery", "sailloft", "croft", "harbor", "garden", "tavern", "lighthouse", "smithy", "belltower", "clams", "cider", "tidemill", "moorings", "cargo"];
/** The Tavern's other tables, each opened from the Tavern by its sign. */
const TABLES = ["tavern-tideturn", "tavern-pyramid", "tavern-squares"];
/** The town's overlays, each opened over the town: a building's sheet, the board's tabs, the decorating tray, a keepsake, a keeper's story, Auntie's letter. */
const OVERLAYS: Record<string, string> = {
  "town-building": `{ kind: "building", id: "workshop" }`,
  "town-ruin": `{ kind: "building", id: "lighthouse" }`,
  "town-logbook": `(s.board.tab = "logbook", { kind: "board" })`,
  "town-works": `(s.board.tab = "works", { kind: "board" })`,
  "town-exchange": `(s.board.tab = "exchange", { kind: "board" })`,
  "town-animals": `(s.board.tab = "animals", { kind: "board" })`,
  "town-decor": `(s.decor.open(), { kind: "decor" })`,
  "town-decorspot": `(s.decor.open(), s.decor.spot = "smithy", { kind: "decor" })`,
  "town-keepsake": `{ kind: "keepsake", id: "cockle", hint: "The tide brings more every day." }`,
  "town-story": `{ kind: "story", keeper: "hobb", hearts: 2, text: "Every plank in this town has a story. Most of them are about me dropping it." }`,
  "town-letter": `{ kind: "letter" }`,
};
/** The menu's pages, opened over the town; the stats with every trade played, its longest list. */
const MENUS: Record<string, string> = {
  "menu": `"menu"`,
  "menu-settings": `"settings"`,
  "menu-about": `"about"`,
  "menu-reset": `"confirmReset"`,
  "menu-import": `"confirmImport"`,
  "menu-elsewhere": `"elsewhere"`,
  "menu-unreadable": `"unreadable"`,
  "menu-stats": `(${JSON.stringify(TRADES)}.forEach((id, i) => g.stats.data.trades[id] = { ms: 60000 * (90 - i * 4), openMs: 0, payouts: 3, base: {}, got: { wood: 40 + i } }), "stats")`,
};
const SCENES = ["town", ...TRADES, ...TABLES, "guide", ...Object.keys(OVERLAYS), ...Object.keys(MENUS)];

const screens = list("screens") ?? Object.keys(SCREENS);
const scenes = list("only") ?? SCENES;

mkdirSync(OUT, { recursive: true });
let failed = false;
await withGame(async (browser, url) => {
  for (const name of screens) {
    const [w, h, dpr] = SCREENS[name]!;
    const page = await browser.newPage(w, h, dpr);
    await page.goto(url);
    await page.waitFor(`window.__game && document.getElementById("game")?.width >= 180`);
    // Skip the intro letter and the trades' introductions.
    await page.eval(`(() => { const g = window.__game; g.state.seenIntro = true; g.state.seenGuides = ${JSON.stringify([...TRADES, "tavern:tideturn", "tavern:pyramid", "tavern:squares"])}; g.goTown(); })()`);
    await page.wait(600);
    const size = await page.gameSize();
    console.log(`${name} (${w}x${h} @${dpr}): game ${size.w} x ${size.h}`);
    for (const scene of scenes) {
      if (scene === "guide") {
        await page.eval(`(() => { window.__game.openTrade("workshop"); window.__game.guide.open("workshop"); })()`);
        await page.wait(3500); // till the first page has typed out
      } else if (OVERLAYS[scene]) {
        await page.eval(`window.__game.goTown()`);
        await page.wait(700);
        await page.eval(`(() => { const s = window.__game.scenes.current; s.setModal(${OVERLAYS[scene]}); })()`);
        await page.wait(900);
      } else if (MENUS[scene]) {
        await page.eval(`window.__game.goTown()`);
        await page.wait(700);
        await page.eval(`(() => { const g = window.__game; g.menu.open(); g.menu.show(${MENUS[scene]}); })()`);
        await page.wait(300);
      } else if (TABLES.includes(scene)) {
        await page.eval(`window.__game.openTrade("tavern")`);
        await page.wait(300);
        await page.eval(`(() => { const g = window.__game; g.scenes.current.switchTo(${JSON.stringify(scene.slice(7))}); g.guide.close(); })()`);
        await page.wait(900);
      } else {
        await page.eval(scene === "town" ? `window.__game.goTown()` : `window.__game.openTrade(${JSON.stringify(scene)})`);
        await page.wait(900);
      }
      await page.screenshot(`${OUT}${scene}-${name}.png`);
    }
    for (const e of page.errors()) {
      failed = true;
      console.log(`  ${e.type}: ${e.text}`);
    }
  }
});
console.log(`screenshots in ${OUT}`);
if (failed) process.exit(1);
