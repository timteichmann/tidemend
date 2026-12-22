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

/** What `strip` and `sideBySide` need of a stage (see shotKit). */
interface Filmed {
  canvas: FakeCanvas;
  render(): void;
  step(t: number): void;
}

/** Save `n` frames `dt` apart as shots/<name>.png, each cropped to the rows `crop`: in a grid, four to a row. */
export function strip(name: string, s: Filmed, n: number, dt: number, crop = { y: 0, h: s.canvas.height }): void {
  save(name, film(s, n, dt, crop, Math.min(4, n), 4), 2);
}

/** As `strip`, but larger and all side by side. */
export function sideBySide(name: string, s: Filmed, n: number, dt: number, crop = { y: 0, h: s.canvas.height }): void {
  save(name, film(s, n, dt, crop, n, 0));
}

function film(s: Filmed, n: number, dt: number, crop: { y: number; h: number }, per: number, under: number): FakeCanvas {
  const w = s.canvas.width;
  const h = crop.h + under;
  const out = new FakeCanvas();
  out.width = (w + 4) * per;
  out.height = h * Math.ceil(n / per);
  for (let k = 0; k < n; k++) {
    s.render();
    out.getContext().drawImage(s.canvas, 0, crop.y, w, crop.h, (k % per) * (w + 4), Math.floor(k / per) * h, w, crop.h);
    s.step(dt);
  }
  return out;
}

/** The middle of foot button `k` of the usual three (TradeScene.addPlayButtons) on an upright screen `h` high. */
export function footButton(k: number, h: number): { x: number; y: number } {
  const bw = 52;
  const gap = Math.floor((180 - 3 * bw) / 4);
  return { x: gap * (k + 1) + bw * k + bw / 2, y: h - 12 };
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
