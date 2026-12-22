// SPDX-FileCopyrightText: 2026 Tim Teichmann
// SPDX-License-Identifier: AGPL-3.0-only
/**
 * Every trade's lesson (trades/lesson.ts) can be played through by doing
 * just what its cues show, upright and on its side, and leaves the real
 * game state as it was, but for the lesson counted as seen.
 */
import { afterEach, beforeAll, describe, expect, it } from "vitest";
import "../art/icons";
import "../lang";
import { BUILDINGS } from "../core/buildings";
import { Game } from "../core/game";
import { SaveManager } from "../core/saves";
import { newGameState } from "../core/state";
import { MemoryStore } from "../core/storage";
import type { Display, Point } from "../engine/display";
import { Gfx } from "../engine/gfx";
import { setLanguage, t } from "../engine/i18n";
import { SceneManager } from "../engine/scene";
import { Toasts } from "../engine/ui";
import type { Rect } from "../engine/display";
import { overlaps } from "./lesson";
import { TRADES, getTrade } from "./registry";
import { TownScene } from "../town/scene";

function stubCtx(): CanvasRenderingContext2D {
  const noop = () => {};
  const blank = (_x: number, _y: number, w: number, h: number) => ({ width: w, height: h, data: new Uint8ClampedArray(w * h * 4) });
  return new Proxy({}, {
    get: (_t, k) => (k === "globalAlpha" || k === "fillStyle" ? 1 : k === "getImageData" ? blank : k === "measureText" ? () => ({ width: 0 }) : noop),
    set: () => true,
  }) as never;
}

beforeAll(() => {
  (globalThis as Record<string, unknown>).__APP_VERSION__ = "test";
  (globalThis as Record<string, unknown>).document = {
    createElement: () => ({ width: 0, height: 0, getContext: () => stubCtx() }),
  };
});

const DT = 0.05;

function setup(w: number, h: number) {
  const display = { w, h, onResize: () => () => {} } as unknown as Display;
  const scenes = new SceneManager();
  const toasts = new Toasts();
  const state = newGameState();
  state.seenIntro = true;
  state.restored = BUILDINGS.map((b) => b.id);
  const game = new Game(state, display, scenes, toasts, new SaveManager(new MemoryStore(), 0),
    (g) => new TownScene(g), (g, id) => getTrade(id)?.createScene(g) ?? null);
  const g = new Gfx(stubCtx(), w, h);
  const frame = (n = 1) => {
    for (let i = 0; i < n; i++) {
      scenes.update(DT);
      game.guide.update(DT);
      toasts.update(DT);
      scenes.draw(g);
      game.guide.draw(g);
      game.menu.draw(g);
    }
  };
  const input = game.menu;
  const mid = (r: Rect): Point => ({ x: r.x + Math.floor(r.w / 2), y: r.y + Math.floor(r.h / 2) });
  const tap = (p: Point) => {
    input.pointerDown(p);
    input.pointerUp(p);
  };
  const drag = (a: Point, b: Point) => {
    input.pointerDown(a);
    for (let k = 1; k <= 8; k++) {
      input.pointerMove({ x: a.x + ((b.x - a.x) * k) / 8, y: a.y + ((b.y - a.y) * k) / 8 });
      frame();
    }
    input.pointerUp(b);
  };
  const lessonButton = (label: string) =>
    (game.guide.lessons as unknown as { ui: { buttons: { label: string; x: number; y: number; w: number; h: number }[] } }).ui.buttons.find((b) => b.label === t(label));
  return { game, frame, tap, drag, mid, lessonButton };
}

/** Each lesson: the trade, and the part of it (a Tavern table) to open first. */
const LESSONS = TRADES.flatMap((tr) => [
  ...(tr.lesson ? [{ trade: tr.id, topic: null as string | null }] : []),
  ...Object.keys(tr.lessons ?? {}).map((topic) => ({ trade: tr.id, topic: topic as string | null })),
]);

/** What is lit, where the finger goes, and the keeper's box, as the lesson has them now. */
function overlay(s: ReturnType<typeof setup>): { clear: Rect[]; lit: Rect[]; boxes: Rect[] } {
  const L = s.game.guide.lessons as unknown as { run: { oops: boolean }; acts: boolean; keepClear(): Rect[]; litRects(): Rect[]; box(): Rect };
  // The box as it is, and (where there is a move to get wrong) with the "Not quite" before the words.
  const was = L.run.oops;
  const boxes = (L.acts ? [false, true] : [false]).map((oops) => {
    L.run.oops = oops;
    return L.box();
  });
  L.run.oops = was;
  return { clear: L.keepClear(), lit: L.litRects(), boxes };
}

/** Play the lesson running now to its end by following its cues; returns the steps taken. */
function playThrough(s: ReturnType<typeof setup>): number {
  const L = s.game.guide.lessons;
  let steps = 0;
  for (let guard = 0; guard < 60 && L.active; guard++) {
    const k = L.stepIndex;
    // Let the scene come in and the step's cue show.
    s.frame(12);
    // A step may take a few moves (filling places one by one): follow its cue until it is done.
    let c = L.cue();
    for (let move = 0; move < 8 && L.active && L.stepIndex === k; move++) {
      // The lesson sees what the last move did before the next is made.
      if (move > 0) s.frame();
      if (!L.active || L.stepIndex !== k) break;
      c = L.cue();
      const { clear, lit, boxes } = overlay(s);
      const { w, h } = s.game.display;
      if (clear.some((r) => boxes.some((b) => overlaps(r, b)))) throw new Error(`step ${k}: the keeper's box covers the cue (${JSON.stringify({ clear, boxes })})`);
      if (lit.some((r) => r.x < 0 || r.y < 0 || r.x + r.w > w || r.y + r.h > h)) throw new Error(`step ${k}: lit off the screen (${JSON.stringify(lit)})`);
      const next = s.lessonButton("Next") ?? s.lessonButton("Let's go");
      if (c?.tap) s.tap(s.mid(c.tap));
      else if (c?.drag) s.drag(s.mid(c.drag[0]), s.mid(c.drag[1]));
      else if (next) s.tap(s.mid(next));
      else if (move > 0) {
        // Done moving; what was done plays out.
        for (let f = 0; f < 200 && L.active && L.stepIndex === k; f++) s.frame();
        break;
      } else throw new Error(`step ${k}: no cue and no Next`);
      // The move plays out.
      const cued = JSON.stringify(c);
      for (let f = 0; f < 200 && L.active && L.stepIndex === k && JSON.stringify(L.cue()) === cued; f++) s.frame();
    }
    if (L.active && L.stepIndex === k) throw new Error(`step ${k} was not done by its cue (${JSON.stringify(c)}); state ${JSON.stringify((s.game.scenes.current as unknown as { lessonState: unknown }).lessonState).slice(0, 300)}`);
    steps++;
  }
  return steps;
}

describe("lessons", () => {
  for (const [w, h, stage] of [[180, 320, 1], [180, 400, 5], [400, 225, 1], [320, 180, 1], [273, 393, 1]] as const) {
    for (const { trade, topic } of LESSONS) {
      it(`${trade}${topic ? `:${topic}` : ""} plays through at ${w}x${h}, stage ${stage}`, () => {
        const s = setup(w, h);
        // The practice board is the same at every stage of the building.
        for (const b of BUILDINGS) s.game.state.stages[b.id] = stage;
        if (topic) {
          // A table other than the first: sit down at it first, with the trade's own lesson seen.
          s.game.state.seenGuides.push(trade);
          (s.game.state.trades as Record<string, unknown>)[trade] = { table: topic };
        }
        // Opened once already, as the lesson seen: the real state is as saving and loading again leaves it.
        const key = topic ? `${trade}:${topic}` : trade;
        s.game.state.seenGuides.push(key);
        s.game.openTrade(trade);
        s.frame(10);
        s.game.goTown();
        s.frame(10);
        s.game.state = JSON.parse(JSON.stringify(s.game.state));
        s.game.state.seenGuides = s.game.state.seenGuides.filter((k) => k !== key);
        s.game.openTrade(trade);
        s.frame(10);
        expect(s.game.guide.lessons.active).toBe(true);
        const real = (s.game.guide.lessons as unknown as { run: { real: typeof s.game.state } }).run.real;
        const before = JSON.stringify({ ...real, seenGuides: [] });
        // Locked: "< Town", the menu and the board elsewhere take no taps.
        const scene = (s.game as unknown as { scenes: { current: unknown } }).scenes.current;
        s.tap({ x: 20, y: 8 });
        s.tap({ x: w - 17, y: 8 });
        s.frame(5);
        expect(s.game.menu.isOpen).toBe(false);
        expect((s.game as unknown as { scenes: { current: unknown } }).scenes.current).toBe(scene);
        expect(s.game.guide.lessons.stepIndex).toBe(0);
        expect(s.game.practice).toBe(true);
        const steps = playThrough(s);
        expect(steps).toBeGreaterThan(1);
        expect(s.game.guide.lessons.active).toBe(false);
        expect(s.game.practice).toBe(false);
        expect(s.game.state.seenGuides).toContain(topic ? `${trade}:${topic}` : trade);
        s.frame(10);
        expect(JSON.parse(JSON.stringify({ ...s.game.state, seenGuides: [] }))).toEqual(JSON.parse(before));
        // Not again by itself; from "?" it is.
        s.game.openTrade(trade);
        s.frame(10);
        expect(s.game.guide.lessons.active).toBe(false);
        s.game.guide.open(trade);
        s.frame(10);
        expect(s.game.guide.lessons.active).toBe(true);
        // Skip ends it at once.
        s.tap(s.mid(s.lessonButton("Skip")!));
        expect(s.game.guide.lessons.active).toBe(false);
        s.frame(10);
        expect(JSON.parse(JSON.stringify({ ...s.game.state, seenGuides: [] }))).toEqual(JSON.parse(before));
      });
    }
  }
});

// German runs longer, so the keeper's box is taller.
describe("lessons in German", () => {
  afterEach(() => setLanguage("en"));
  for (const [w, h] of [[180, 320], [320, 180]] as const) {
    for (const { trade, topic } of LESSONS) {
      it(`${trade}${topic ? `:${topic}` : ""} shows its cues at ${w}x${h}`, () => {
        setLanguage("de");
        const s = setup(w, h);
        if (topic) {
          s.game.state.seenGuides.push(trade);
          (s.game.state.trades as Record<string, unknown>)[trade] = { table: topic };
        }
        s.game.openTrade(trade);
        s.frame(10);
        expect(playThrough(s)).toBeGreaterThan(1);
        expect(s.game.guide.lessons.active).toBe(false);
      });
    }
  }
});
