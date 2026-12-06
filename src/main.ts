// SPDX-FileCopyrightText: 2026 Tim Teichmann
// SPDX-License-Identifier: AGPL-3.0-only
/** Entry point: wires display, input, saves and scenes together and runs the frame loop. */
import "./art/icons";
import "./lang";
import { Game } from "./core/game";
import { SaveManager } from "./core/saves";
import { openBestStore } from "./core/storage";
import { Display } from "./engine/display";
import { audio } from "./engine/audio";
import { experiments } from "./engine/experiments";
import { Gfx } from "./engine/gfx";
import { attachInput } from "./engine/input";
import { PerfHud } from "./engine/perfhud";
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
  const store = await openBestStore();
  const saves = new SaveManager(store);
  const state = await saves.load();

  const game = new Game(
    state, display, scenes, toasts, saves,
    (g) => new TownScene(g),
    (g, id) => getTrade(id)?.createScene(g) ?? null,
  );

  await game.stats.load(store);
  attachInput(display, game.menu);
  // Any touch, drag or key counts as play for the active-time clock (core/playstats.ts).
  const played = () => game.stats.input(performance.now());
  for (const type of ["pointerdown", "pointermove", "keydown"]) window.addEventListener(type, played, { capture: true, passive: true });
  audio.attach();
  keepScreenOn();
  // Save right away when the tab is hidden or closed (mobile browsers may kill it).
  const flush = () => {
    void saves.flush();
    void game.stats.flush();
  };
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

  // ?perf in the URL shows frame timings over the game (see engine/perfhud.ts).
  const hud = PerfHud.fromUrl();

  let last = performance.now();
  const frame = (now: number) => {
    hud?.frameStart(now);
    const workStart = performance.now();
    const dt = Math.min(0.05, (now - last) / 1000);
    last = now;
    game.stats.tick(now, !game.menu.isOpen && !game.guide.isOpen && document.visibilityState === "visible");
    scenes.update(dt);
    game.guide.update(dt);
    toasts.update(dt);
    recorder.begin();
    const g = new Gfx(recorder as unknown as CanvasRenderingContext2D, display.w, display.h);
    scenes.draw(g);
    game.guide.draw(g);
    game.menu.draw(g);
    toasts.draw(g);
    const drew = recorder.end(display.ctx, experiments.noskip);
    hud?.frameEnd(drew, workStart);
    requestAnimationFrame(frame);
  };
  requestAnimationFrame(frame);
}

void boot();

// Offline cache and "install app" support; the worker is only in the build (tools/pwa.ts).
if (import.meta.env.PROD && "serviceWorker" in navigator) {
  window.addEventListener("load", () => void navigator.serviceWorker.register("./sw.js").catch(() => {}));
}
