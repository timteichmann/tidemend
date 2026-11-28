// SPDX-FileCopyrightText: 2026 Tim Teichmann
// SPDX-License-Identifier: AGPL-3.0-only
import { defineConfig } from "vite";

export default defineConfig({
  // Relative base so the build works under any GitHub Pages sub-path.
  base: "./",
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
