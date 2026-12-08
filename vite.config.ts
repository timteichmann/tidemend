// SPDX-FileCopyrightText: 2026 Tim Teichmann
// SPDX-License-Identifier: AGPL-3.0-only
/// <reference types="vitest/config" />
import { execSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { defineConfig } from "vite";
import { pwa } from "./tools/pwa.ts";

const pkg = JSON.parse(readFileSync(new URL("./package.json", import.meta.url), "utf8")) as { version: string };
/** Set by the Pages workflow to the release's x.y.z (tools/version.ts); local builds show package.json's. */
const version = process.env.APP_VERSION || pkg.version;

/**
 * The commit the game is built from, shown in About so it's easy to check
 * which version a device runs: "1a2b3c4 2026-11-29 14:02 UTC", with a "+"
 * after the hash when there were uncommitted changes.
 */
function buildInfo(): string {
  const git = (args: string) => execSync(`git ${args}`, { encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] }).trim();
  try {
    const [hash, time] = git("log -1 --format=%h%x20%ct").split(" ");
    const dirty = git("status --porcelain") !== "";
    const date = new Date(Number(time) * 1000).toISOString().slice(0, 16).replace("T", " ");
    return `${hash}${dirty ? "+" : ""} ${date} UTC`;
  } catch {
    return "unknown";
  }
}

export default defineConfig({
  // Relative base so the build works under any GitHub Pages sub-path.
  base: "./",
  plugins: [pwa()],
  define: { __APP_VERSION__: JSON.stringify(version), __APP_BUILD__: JSON.stringify(buildInfo()) },
  test: {
    // Never fail on slow code: CI machines vary. Speed budgets only warn (src/slow.ts).
    testTimeout: 0,
    hookTimeout: 0,
    // Show console output of passing tests too, so slow-code warnings are seen.
    silent: false,
  },
  build: {
    target: "es2022",
    assetsInlineLimit: 0,
    // Not needed by the game; leaving it out keeps the shipped bundle free of third-party code.
    modulePreload: { polyfill: false },
    rolldownOptions: {
      output: {
        postBanner: "/*! @license Tidemend (C) 2026 Tim Teichmann | AGPL-3.0-only | Source: https://github.com/timteichmann/tidemend */",
      },
    },
  },
});
