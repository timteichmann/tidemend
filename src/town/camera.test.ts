// SPDX-FileCopyrightText: 2026 Tim Teichmann
// SPDX-License-Identifier: AGPL-3.0-only
/** The town on a screen shorter than it (a phone on its side): the camera scrolls it, and taps follow. */
import { beforeAll, describe, expect, it } from "vitest";
import "../art/icons";
import { Game } from "../core/game";
import { SaveManager } from "../core/saves";
import { newGameState } from "../core/state";
import { MemoryStore } from "../core/storage";
import type { Display } from "../engine/display";
import { Gfx } from "../engine/gfx";
import { SceneManager } from "../engine/scene";
import { Toasts } from "../engine/ui";
import { PLACEMENTS, type TownFrame } from "./layout";
import { TownScene } from "./scene";

function stubCtx(): CanvasRenderingContext2D {
  const noop = () => {};
  const blank = (_x: number, _y: number, w: number, h: number) => ({ width: w, height: h, data: new Uint8ClampedArray(w * h * 4) });
  return new Proxy({}, {
    get: (_t, k) => (k === "globalAlpha" || k === "fillStyle" ? 1 : k === "getImageData" ? blank : noop),
    set: () => true,
  }) as never;
}

beforeAll(() => {
  (globalThis as Record<string, unknown>).__APP_VERSION__ = "test";
  (globalThis as Record<string, unknown>).document = {
    createElement: () => ({ width: 0, height: 0, getContext: () => stubCtx() }),
  };
});

function setup(w: number, h: number) {
  const display = { w, h, onResize: () => () => {} } as unknown as Display;
  const scenes = new SceneManager();
  const state = newGameState();
  state.seenIntro = true;
  const game = new Game(state, display, scenes, new Toasts(), new SaveManager(new MemoryStore(), 0), (g) => new TownScene(g), () => null);
  const town = new TownScene(game);
  scenes.go(town);
  const g = new Gfx(stubCtx(), w, h);
  scenes.update(0.1);
  scenes.draw(g);
  const sc = town as unknown as { f: TownFrame; modal: { kind: string; id?: string } };
  const input = game.menu;
  return { town, sc, input };
}

describe("town camera", () => {
  it("never scrolls a town that fits", () => {
    const { sc, input } = setup(180, 320);
    expect(sc.f.camY).toBe(0);
    input.pointerDown({ x: 90, y: 200 });
    input.pointerMove({ x: 90, y: 100 });
    input.pointerUp({ x: 90, y: 100 });
    expect(sc.f.camY).toBe(0);
  });

  it("scrolls a town taller than the screen by dragging and the wheel, within its edges", () => {
    const { town, sc, input } = setup(320, 180);
    const max = sc.f.h - 180;
    expect(max).toBeGreaterThan(0);
    // It opens on the middle of the town.
    expect(sc.f.camY).toBeGreaterThan(0);
    expect(sc.f.camY).toBeLessThan(max);
    const start = sc.f.camY;
    input.pointerDown({ x: 160, y: 150 });
    input.pointerMove({ x: 160, y: 130 });
    input.pointerMove({ x: 160, y: 120 });
    input.pointerUp({ x: 160, y: 120 });
    expect(sc.f.camY).toBe(Math.min(max, start + 30));
    // A drag opens nothing.
    expect(sc.modal.kind).toBe("none");
    town.wheel({ x: 160, y: 100 }, 1000);
    expect(sc.f.camY).toBe(max);
    town.wheel({ x: 160, y: 100 }, -1000);
    expect(sc.f.camY).toBe(0);
  });

  it("opens the building under the finger wherever the town is scrolled to", () => {
    const { town, sc, input } = setup(320, 180);
    const max = sc.f.h - 180;
    town.wheel({ x: 160, y: 100 }, 1000);
    expect(sc.f.camY).toBe(max);
    // The lowest building on land, tapped in its middle, where it now shows on the screen.
    const p = PLACEMENTS.filter((q) => q.y < 220).sort((a, b) => b.y - a.y)[0]!;
    const at = { x: sc.f.ox + p.x + Math.floor(p.art.w / 2), y: sc.f.y(p.y) + Math.floor(p.art.h / 2) - sc.f.camY };
    expect(at.y).toBeGreaterThan(26);
    expect(at.y).toBeLessThan(180);
    input.pointerDown(at);
    input.pointerUp(at);
    expect(sc.modal).toMatchObject({ kind: "building", id: p.id });
  });

  it("opens a building's sheet as a panel beside it, closed by a tap on the town", () => {
    const { sc, input } = setup(320, 180);
    const p = PLACEMENTS.filter((q) => q.y < 220).sort((a, b) => b.y - a.y)[0]!;
    const at = () => ({ x: sc.f.ox + p.x + Math.floor(p.art.w / 2), y: sc.f.y(p.y) + Math.floor(p.art.h / 2) - sc.f.camY });
    const tap = (q: { x: number; y: number }) => {
      input.pointerDown(q);
      input.pointerUp(q);
    };
    tap(at());
    expect(sc.modal).toMatchObject({ kind: "building", id: p.id });
    // The camera brought the building into view, and the panel stands on the other side.
    const b = at();
    expect(b.y).toBeGreaterThan(26);
    expect(b.y).toBeLessThan(180);
    const box = (sc as unknown as { sheetBox(): { x: number; w: number } }).sheetBox();
    expect(box.w).toBe(180);
    // On the half of the screen away from the building (on a narrow screen it may still reach over its edge).
    expect(box.x === 0).toBe(b.x > 160);
    // A tap inside the panel keeps it; one on the town beside it closes it.
    tap({ x: box.x + 90, y: 120 });
    expect(sc.modal.kind).toBe("building");
    tap({ x: box.x ? 10 : 310, y: 120 });
    expect(sc.modal.kind).toBe("none");
  });
});
