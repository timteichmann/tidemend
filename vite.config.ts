// SPDX-FileCopyrightText: 2026 Tim Teichmann
// SPDX-License-Identifier: AGPL-3.0-only
/// <reference types="vitest/config" />
import { readFileSync } from "node:fs";
import { defineConfig } from "vite";

const pkg = JSON.parse(readFileSync(new URL("./package.json", import.meta.url), "utf8")) as { version: string };

export default defineConfig({
  // Relative base so the build works under any GitHub Pages sub-path.
  base: "./",
  define: { __APP_VERSION__: JSON.stringify(pkg.version) },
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
