// SPDX-FileCopyrightText: 2026 Tim Teichmann
// SPDX-License-Identifier: AGPL-3.0-only
/**
 * Turns the build in dist/ into one self-contained HTML file that runs when
 * opened straight from disk (file://), no server needed:
 * `npm run build:single` → dist-single/tidemend.html.
 *
 * Browsers won't load module scripts or workers from file:// URLs, so the
 * game's script is inlined, the workers are made from blob URLs of their
 * inlined code, and the icons become data URIs. The manifest is left out;
 * the service worker can't register from disk and the game carries on
 * without it (src/main.ts).
 */
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";

const DIST = new URL("../dist/", import.meta.url);
const OUT = new URL("../dist-single/", import.meta.url);

const read = (path: string) => readFileSync(new URL(path, DIST), "utf8");
const fail = (msg: string): never => {
  throw new Error(`tools/single.ts: ${msg}`);
};

let html = read("index.html");

const main = /<script type="module" crossorigin src="\.\/(assets\/index-[\w-]+\.js)"><\/script>/.exec(html)
  ?? fail("no main script tag in dist/index.html");
let js = read(main[1]!);

// Workers: Vite emits new Worker(new URL(new URL(`name-hash.js`, import.meta.url).href, …), {type: `module`}).
// Chromium refuses module workers from blob URLs on a file:// page, but runs classic ones, and the
// worker bundles are plain scripts without imports.
let workers = 0;
js = js.replace(/new Worker\(new URL\(new URL\(`(\w+Worker-[\w-]+\.js)`,import\.meta\.url\)\.href,``\+import\.meta\.url\),\{type:`module`\}\)/g, (_, file: string) => {
  workers++;
  const code = read(`assets/${file}`);
  if (/^\s*(?:import|export)\b/m.test(code)) fail(`${file} imports or exports; it can't run as a classic worker`);
  return `new Worker(URL.createObjectURL(new Blob([${JSON.stringify(code)}],{type:"text/javascript"})))`;
});
if (workers !== 2) fail(`expected 2 workers in the bundle, found ${workers}`);

// Inside an inline script "</script" would end it early.
const inline = (code: string) => code.replace(/<\/(script)/gi, "<\\/$1");
html = html.replace(main[0], () => `<script type="module">${inline(js)}</script>`);

// Icons as data URIs; the manifest and touch icon only matter for an installed web app.
html = html.replace(/\s*<link rel="manifest"[^>]*>/, "");
html = html.replace(/\s*<link rel="apple-touch-icon"[^>]*>/, "");
html = html.replace(/href="\.\/(assets\/[\w-]+\.png)"/g, (_, path: string) =>
  `href="data:image/png;base64,${readFileSync(new URL(path, DIST)).toString("base64")}"`);

const left = /(?:src|href)="\.\/[^"]*"/.exec(html);
if (left) fail(`still refers to a file: ${left[0]}`);

mkdirSync(OUT, { recursive: true });
writeFileSync(new URL("tidemend.html", OUT), html);
console.log(`dist-single/tidemend.html (${(html.length / 1024).toFixed(0)} kB)`);
