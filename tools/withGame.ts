// SPDX-FileCopyrightText: 2026 Tim Teichmann
// SPDX-License-Identifier: AGPL-3.0-only
/** Runs a browser tool against the game: a dev server and headless Chromium, shut down afterwards. */
import { createServer } from "vite";
import { Browser } from "./browser.ts";

/** Start the dev server and a browser, run `use` with them and the game's URL, then close both. */
export async function withGame(use: (browser: Browser, url: string) => Promise<void>): Promise<void> {
  const server = await createServer({ server: { host: "127.0.0.1", port: 0 }, logLevel: "warn", clearScreen: false });
  await server.listen();
  const browser = await Browser.launch();
  try {
    await use(browser, server.resolvedUrls!.local[0]!);
  } finally {
    await browser.close();
    await server.close();
  }
}
