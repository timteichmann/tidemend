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
import { FrameRecorder } from "./engine/recorder";
import { SceneManager } from "./engine/scene";
import { keepScreenOn } from "./engine/wakelock";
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

  attachInput(display, game.menu);
  audio.attach();
  keepScreenOn();
  // Save right away when the tab is hidden or closed (mobile browsers may kill it).
  const flush = () => void saves.flush();
  document.addEventListener("visibilitychange", () => document.visibilityState === "hidden" && flush());
  window.addEventListener("pagehide", flush);

  game.goTown();
  // Lets tools/bench.ts drive scenes directly; stripped from production builds.
  if (import.meta.env.DEV) (window as unknown as { __game: Game }).__game = game;

  // Frames that would look exactly like the last one aren't drawn at all (see engine/recorder.ts).
  // Anything that may have cleared the canvas makes the next frame draw for sure.
  const recorder = new FrameRecorder();
  display.onResize(() => recorder.invalidate());
  document.addEventListener("visibilitychange", () => recorder.invalidate());
  canvas.addEventListener("contextrestored", () => recorder.invalidate());

  let last = performance.now();
  const frame = (now: number) => {
    const dt = Math.min(0.05, (now - last) / 1000);
    last = now;
    scenes.update(dt);
    toasts.update(dt);
    recorder.begin();
    const g = new Gfx(recorder as unknown as CanvasRenderingContext2D, display.w, display.h);
    scenes.draw(g);
    game.menu.draw(g);
    toasts.draw(g);
    recorder.end(display.ctx);
    requestAnimationFrame(frame);
  };
  requestAnimationFrame(frame);
}

void boot();
