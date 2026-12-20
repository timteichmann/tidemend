// SPDX-FileCopyrightText: 2026 Tim Teichmann
// SPDX-License-Identifier: AGPL-3.0-only
import { describe, expect, it } from "vitest";
import { CalmClock } from "./fx";
import { FrameLoop, INPUT_AWAKE_MS, SLEEP_AFTER_FRAMES, type LoopTimers } from "./loop";

const VSYNC = 1000 / 60;

/** A pretend browser: refreshes every VSYNC ms, timers fire on time. */
class FakeTimers implements LoopTimers {
  t = 0;
  frames: ((now: number) => void)[] = [];
  timeouts: { at: number; cb: () => void; id: number }[] = [];
  refreshes = 0;
  wakeups = 0;
  private ids = 0;

  /** `vsync`: ms between refreshes (60 Hz by default). */
  constructor(private vsync = VSYNC) {}

  now(): number {
    return this.t;
  }
  requestFrame(cb: (now: number) => void): void {
    this.frames.push(cb);
  }
  setTimeout(cb: () => void, ms: number): unknown {
    const id = ++this.ids;
    this.timeouts.push({ at: this.t + ms, cb, id });
    return id;
  }
  clearTimeout(id: unknown): void {
    this.timeouts = this.timeouts.filter((t) => t.id !== id);
  }

  /** Run until `end` ms. */
  run(end: number, each?: (t: number) => void): void {
    while (this.t < end) {
      const nextVsync = (Math.floor(this.t / this.vsync + 1e-9) + 1) * this.vsync;
      const timer = this.timeouts.sort((a, b) => a.at - b.at)[0];
      if (timer && timer.at <= nextVsync) {
        this.t = Math.max(this.t, timer.at);
        this.timeouts.shift();
        timer.cb();
        continue;
      }
      this.t = nextVsync;
      this.refreshes++;
      each?.(this.t);
      const cbs = this.frames;
      this.frames = [];
      if (cbs.length) this.wakeups++;
      for (const cb of cbs) cb(this.t);
    }
  }
}

/** A scene whose picture changes when its calm clock steps, and while `moving`. */
function idleGame() {
  const clock = new CalmClock(true);
  const state = { time: 0, step: 0, moving: false, frame: 0, lastFrame: "" };
  const host = {
    update(dt: number) {
      state.time += dt;
      clock.tick(dt);
      // Something moving changes the picture as its time passes.
      if (state.moving) state.frame = Math.floor(state.time * 60);
    },
    draw(present: boolean) {
      const picture = `${clock.t}:${state.moving ? state.frame : 0}`;
      const drew = picture !== state.lastFrame;
      if (present) state.lastFrame = picture;
      return drew;
    },
    busy: () => false,
  };
  return { clock, state, host };
}

describe("frame loop", () => {
  it("sleeps between calm steps once idle, and keeps time", () => {
    const timers = new FakeTimers();
    const { clock, state, host } = idleGame();
    const loop = new FrameLoop(host, timers);
    loop.start();
    timers.run(10_000);
    expect(loop.sleeps).toBeGreaterThan(0);
    // After the first seconds awake, one wakeup per calm step instead of four refreshes.
    const before = timers.wakeups;
    timers.run(20_000);
    const perSecond = (timers.wakeups - before) / 10;
    expect(perSecond).toBeLessThan(16);
    expect(perSecond).toBeGreaterThan(14);
    // Time kept pace with the clock on the wall, and the calm clock with it.
    expect(state.time).toBeCloseTo(20, 1);
    expect(Math.abs(clock.t - 20)).toBeLessThanOrEqual(1 / 15 + 1e-9);
  });

  it("stays awake while something moves between calm steps", () => {
    const timers = new FakeTimers();
    const { state, host } = idleGame();
    state.moving = true;
    const loop = new FrameLoop(host, timers);
    loop.start();
    timers.run(10_000);
    expect(loop.sleeps).toBe(0);
    expect(timers.wakeups).toBe(timers.refreshes);
  });

  it("wakes when motion starts on its own, at the next calm step", () => {
    const timers = new FakeTimers();
    const { state, host } = idleGame();
    const loop = new FrameLoop(host, timers);
    loop.start();
    timers.run(5_000);
    const sleeps = loop.sleeps;
    expect(sleeps).toBeGreaterThan(0);
    state.moving = true;
    timers.run(5_200);
    const before = timers.wakeups;
    timers.run(6_000);
    // Every refresh again, and no more sleeping.
    expect(timers.wakeups - before).toBe(48);
    expect(loop.sleeps - sleeps).toBeLessThanOrEqual(1);
    // And the time run ahead was taken off again: the game is where the wall clock is.
    expect(Math.abs(state.time - 6)).toBeLessThan(0.02);
  });

  it("wakes at once on input and stays awake a while", () => {
    const timers = new FakeTimers();
    const { host } = idleGame();
    const loop = new FrameLoop(host, timers);
    loop.start();
    timers.run(5_000);
    const sleeps = loop.sleeps;
    loop.wake();
    expect(timers.frames.length).toBe(1);
    const before = timers.wakeups;
    timers.run(5_000 + INPUT_AWAKE_MS);
    expect(loop.sleeps).toBe(sleeps);
    expect(timers.wakeups - before).toBeGreaterThanOrEqual(Math.floor(INPUT_AWAKE_MS / VSYNC) - 1);
    // Then idle again after SLEEP_AFTER_FRAMES quiet frames.
    timers.run(5_000 + INPUT_AWAKE_MS + (SLEEP_AFTER_FRAMES + 8) * VSYNC);
    expect(loop.sleeps).toBeGreaterThan(sleeps);
  });

  it("carries on after a frame throws", () => {
    const timers = new FakeTimers();
    const { state, host } = idleGame();
    let fail = true;
    const loop = new FrameLoop({ ...host, update: (dt) => { if (fail) { fail = false; throw new Error("bad frame"); } host.update(dt); } }, timers);
    loop.start();
    expect(() => timers.run(100)).toThrow("bad frame");
    timers.run(1_000);
    expect(state.time).toBeGreaterThan(0.8);
  });

  it("runs at most 60 frames a second on a 120 Hz screen when capped, keeping time", () => {
    for (const capped of [false, true]) {
      const timers = new FakeTimers(1000 / 120);
      const { state, host } = idleGame();
      state.moving = true;
      const loop = new FrameLoop(host, timers);
      loop.capped = capped;
      let frames = 0;
      const draw = host.draw;
      host.draw = (present: boolean) => {
        if (present) frames++;
        return draw(present);
      };
      loop.start();
      timers.run(10_000);
      if (capped) {
        expect(frames / 10).toBeGreaterThan(58);
        expect(frames / 10).toBeLessThan(61);
      } else expect(frames / 10).toBeGreaterThan(118);
      expect(Math.abs(state.time - 10)).toBeLessThan(0.02);
    }
  });
});
