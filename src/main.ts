// SPDX-FileCopyrightText: 2026 Tim Teichmann
// SPDX-License-Identifier: AGPL-3.0-only
/** Entry point: wires display, input, saves and scenes together and runs the frame loop. */
import "./art/icons";
import { Game } from "./core/game";
import { SaveManager } from "./core/saves";
import { openBestStore } from "./core/storage";
import { Display } from "./engine/display";
import { audio } from "./engine/audio";
import { Gfx } from "./engine/gfx";
import { attachInput } from "./engine/input";
import { SceneManager } from "./engine/scene";
import { Toasts } from "./engine/ui";
import { TownScene } from "./town/scene";
import { getTrade } from "./trades/registry";

async function boot(): Promise<void> {
  const canvas = document.getElementById("game") as HTMLCanvasElement;
  const display = new Display(canvas);
  const scenes = new SceneManager();
  const toasts = new Toasts();
  const saves = new SaveManager(await openBestStore());
  const state = await saves.load();

  const game = new Game(
    state, display, scenes, toasts, saves,
    (g) => new TownScene(g),
    (g, id) => getTrade(id)?.createScene?.(g) ?? null,
  );

  attachInput(display, scenes);
  audio.attach();
  // Save right away when the tab is hidden or closed (mobile browsers may kill it).
  const flush = () => void saves.flush();
  document.addEventListener("visibilitychange", () => document.visibilityState === "hidden" && flush());
  window.addEventListener("pagehide", flush);

  game.goTown();

  let last = performance.now();
  const frame = (now: number) => {
    const dt = Math.min(0.05, (now - last) / 1000);
    last = now;
    scenes.update(dt);
    toasts.update(dt);
    const g = new Gfx(display.ctx, display.w, display.h);
    scenes.draw(g);
    toasts.draw(g);
    requestAnimationFrame(frame);
  };
  requestAnimationFrame(frame);
}

void boot();
