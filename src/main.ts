// SPDX-FileCopyrightText: 2026 Tim Teichmann
// SPDX-License-Identifier: AGPL-3.0-only
/** Entry point: wires display, input, saves and scenes together and runs the frame loop. */
import "./art/icons";
import "./lang";
import { BackGesture } from "./core/back";
import { Game } from "./core/game";
import { askToKeep } from "./core/persist";
import { SaveManager } from "./core/saves";
import { MemoryStore, openBestStore } from "./core/storage";
import { GatedStore, claimGame } from "./core/tabs";
import { Display } from "./engine/display";
import { audio } from "./engine/audio";
import { batterySaverOn, onBatterySaver } from "./engine/battery";
import { experiments } from "./engine/experiments";
import { Gfx } from "./engine/gfx";
import { t } from "./engine/i18n";
import { attachInput } from "./engine/input";
import { PerfHud } from "./engine/perfhud";
import { FrameLoop } from "./engine/loop";
import { FrameRecorder } from "./engine/recorder";
import { SceneManager } from "./engine/scene";
import { keepScreenOn } from "./engine/wakelock";
import { Toasts } from "./engine/ui";
import { TownScene } from "./town/scene";
import { getTrade } from "./trades/registry";

/** The dev server, or a build made with `--mode tools`: the game is exposed to tools. */
const TOOLED = import.meta.env.DEV || import.meta.env.MODE === "tools";

async function boot(): Promise<void> {
  const canvas = document.getElementById("game") as HTMLCanvasElement;
  const display = new Display(canvas);
  const scenes = new SceneManager();
  const toasts = new Toasts();
  const best = await openBestStore();
  const store = new GatedStore(best);
  const saves = new SaveManager(store);
  // One tab plays at a time: wait for another one to save and let go before loading.
  let playing: Game | null = null;
  await claimGame({
    save: async () => {
      await saves.flush();
      await playing?.stats.flush();
    },
    lost: () => {
      store.open = false;
      playing?.menu.lock();
    },
  });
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
  // Told, not hidden: the player can still export the save.
  const notSaving = () => toasts.show(t("Your town can't be saved right now. Export a save to keep it."));
  saves.onProblem = notSaving;
  saves.onSaved = (s) => void askToKeep(s);
  if (best instanceof MemoryStore) notSaving();
  // Android's back gesture leads from a trade to town, with whatever is open over the trade closed.
  const back = new BackGesture(window, () => game.trade !== null, () => {
    if (game.menu.isOpen) game.menu.close();
    game.goTown();
  });
  game.onTrade = () => back.sync();
  playing = game;
  if (saves.unreadable !== null) game.menu.tellUnreadable();
  if (!store.open) game.menu.lock();
  // Lets tools/bench.ts drive scenes directly; stripped from production builds
  // (a "tools" build keeps it, for tools/firstload.ts to open trades offline).
  if (TOOLED) (window as unknown as { __game: Game }).__game = game;

  // Frames that would look exactly like the last one aren't drawn at all (see engine/recorder.ts).
  // Anything that may have cleared the canvas makes the next frame draw for sure.
  const recorder = new FrameRecorder();
  recorder.partial = !experiments.nopartial;
  display.onResize(() => recorder.invalidate());
  display.onResolution(() => recorder.invalidate());
  document.addEventListener("visibilitychange", () => recorder.invalidate());
  canvas.addEventListener("contextrestored", () => recorder.invalidate());

  // ?perf in the URL shows frame timings over the game (see engine/perfhud.ts).
  const hud = PerfHud.fromUrl();

  // Sleeps between calm steps while the game is idle, to spare the battery (see engine/loop.ts).
  let workStart = 0;
  let firstFrame = false;
  const loop = new FrameLoop({
    frameStart: (now, afterSleep) => {
      hud?.frameStart(now, afterSleep);
      workStart = performance.now();
    },
    update: (dt) => {
      game.stats.tick(performance.now(), !game.menu.isOpen && !game.guide.isOpen && document.visibilityState === "visible");
      scenes.update(dt);
      game.guide.update(dt);
      toasts.update(dt);
    },
    draw: (present) => {
      recorder.begin();
      const g = new Gfx(recorder as unknown as CanvasRenderingContext2D, display.w, display.h);
      scenes.draw(g);
      game.guide.draw(g);
      game.menu.draw(g);
      toasts.draw(g);
      if (!present) return recorder.changed() || experiments.noskip;
      const drew = recorder.end(display.ctx, experiments.noskip, display.w, display.h);
      hud?.frameEnd(drew, workStart);
      // For tools/firstload.ts: when the first frame reached the screen.
      if (drew && !firstFrame) {
        firstFrame = true;
        performance.mark("tidemend:first-frame");
      }
      return drew;
    },
    busy: () => scenes.animating || game.guide.animating,
  }, undefined, !experiments.nosleep);
  // For tools/redraws.ts: how often the loop wakes and what each redraw costs.
  if (TOOLED) Object.assign(window, { __loop: loop, __recorder: recorder });
  // The battery saver caps the frame rate at 60 (see engine/battery.ts); off unless chosen.
  loop.capped = batterySaverOn();
  onBatterySaver((on) => (loop.capped = on));
  const wake = () => loop.wake();
  for (const type of ["pointerdown", "pointermove", "pointerup", "pointercancel", "keydown", "wheel", "resize", "popstate"]) {
    window.addEventListener(type, wake, { capture: true, passive: true });
  }
  document.addEventListener("visibilitychange", wake);
  display.onResize(wake);
  loop.start();
  // For tools/firstload.ts: the town is up and takes taps from here on.
  performance.mark("tidemend:ready");
}

void boot();

// Offline cache and "install app" support; the worker is only in the build (tools/pwa.ts).
if (import.meta.env.PROD && "serviceWorker" in navigator) {
  window.addEventListener("load", () => void navigator.serviceWorker.register("./sw.js").then((reg) => {
    // A new version's worker may take over at once if this page is that version (see tools/pwa.ts):
    // it knows by this script's name.
    const takeOver = { takeOver: new URL(import.meta.url).pathname.split("/").pop() };
    const offer = (w: ServiceWorker | null) => {
      if (!w) return;
      if (w.state === "installed") w.postMessage(takeOver);
      else w.addEventListener("statechange", () => w.state === "installed" && w.postMessage(takeOver));
    };
    offer(reg.waiting ?? reg.installing);
    reg.addEventListener("updatefound", () => offer(reg.installing));
    // Look for a new version on every start: browsers may wait a day before they do.
    void reg.update().catch(() => {});
  }).catch(() => {}));
}
