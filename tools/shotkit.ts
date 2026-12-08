// SPDX-FileCopyrightText: 2026 Tim Teichmann
// SPDX-License-Identifier: AGPL-3.0-only
/**
 * The harness behind the screenshot tools (tools/shots*.test.ts): fakes the
 * few browser globals the game touches, then sets up games that draw onto a
 * software canvas, and saves canvases into shots/*.png.
 */
import { mkdirSync, writeFileSync } from "node:fs";
import { FakeCanvas, toPng } from "./fakeCanvas";
import type { Game as GameT } from "../src/core/game";

const OUT = new URL("../shots/", import.meta.url);

/** Screen height of the shots; SHOT_H overrides it. */
export const H = Number(process.env.SHOT_H ?? 380);

/** Write `c` to shots/<name>.png, each pixel `scale` pixels wide. */
export function save(name: string, c: FakeCanvas, scale = 3): void {
  mkdirSync(OUT, { recursive: true });
  writeFileSync(new URL(`${name}.png`, OUT), toPng(c, scale));
}

interface StageOpts {
  w?: number;
  h?: number;
  /** Frame time `step` advances by. */
  dt?: number;
  /** Saved trade states to start from. */
  trades?: Record<string, unknown>;
  /** Makes the scenes for game.openTrade; by default trades don't open. */
  tradeScene?: ConstructorParameters<typeof GameT>[6];
}

/** Fake the browser globals and load the game. Call it first, inside the test. */
export async function shotKit() {
  (globalThis as Record<string, unknown>).__APP_VERSION__ = "dev";
  (globalThis as Record<string, unknown>).document = { createElement: () => new FakeCanvas() };

  await import("../src/art/icons");
  const { Game } = await import("../src/core/game");
  const { SaveManager } = await import("../src/core/saves");
  const { newGameState } = await import("../src/core/state");
  const { ANIMALS } = await import("../src/core/animals");
  const { MemoryStore } = await import("../src/core/storage");
  const { Gfx } = await import("../src/engine/gfx");
  const { SceneManager } = await import("../src/engine/scene");
  const { Toasts } = await import("../src/engine/ui");
  const { TownScene } = await import("../src/town/scene");
  // Fair weather in every shot, unless one asks for another: the forecast changes with the hour.
  (await import("../src/town/look")).setWeatherChoice("clear");

  /** A fresh game on a w x h canvas, showing nothing until a scene is opened. */
  function stage(o: StageOpts = {}) {
    const w = o.w ?? 180;
    const h = o.h ?? H;
    const dt = o.dt ?? 0.025;
    const display = { w, h, onResize: () => () => {} };
    const scenes = new SceneManager();
    const toasts = new Toasts();
    const state = newGameState();
    state.seenIntro = true;
    // Every animal has come, so the town's shots show them all (a shot can take them away again).
    state.animals = ANIMALS.map((a) => a.id);
    Object.assign(state.trades, o.trades);
    const game = new Game(state, display as never, scenes, toasts, new SaveManager(new MemoryStore(), 0),
      (g) => new TownScene(g), o.tradeScene ?? (() => null));
    const canvas = new FakeCanvas();
    canvas.width = w;
    canvas.height = h;
    const g = new Gfx(canvas.getContext() as never, w, h);
    /** Run the game for `t` seconds. */
    const step = (t: number) => {
      for (let n = 0; n < Math.round(t / dt); n++) { scenes.update(dt); toasts.update(dt); }
    };
    const render = () => { scenes.draw(g); toasts.draw(g); };
    return { game, state, scenes, toasts, canvas, g, step, render };
  }

  return { stage };
}
