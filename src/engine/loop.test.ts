// SPDX-FileCopyrightText: 2026 Tim Teichmann
// SPDX-License-Identifier: AGPL-3.0-only
import { afterEach, describe, expect, it } from "vitest";
import { CalmClock, setSettled, settled } from "./fx";
import { FrameLoop, INPUT_AWAKE_MS, SETTLE_AFTER_MS, SETTLED_SLEEP_MS, SLEEP_AFTER_FRAMES, type LoopTimers } from "./loop";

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
  afterEach(() => setSettled(false));

  it("sleeps between calm steps once idle, and keeps time", () => {
    const timers = new FakeTimers();
    const { clock, state, host } = idleGame();
    const loop = new FrameLoop(host, timers);
    loop.settleAfterMs = Infinity;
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

  it("settles a while after the last input: the calm clocks stop and it wakes once a second", () => {
    const timers = new FakeTimers();
    const { clock, state, host } = idleGame();
    const loop = new FrameLoop(host, timers);
    loop.start();
    timers.run(SETTLE_AFTER_MS - 1_000);
    expect(loop.settled).toBe(false);
    timers.run(SETTLE_AFTER_MS + 2_000);
    expect(loop.settled).toBe(true);
    const still = clock.t;
    const before = timers.wakeups;
    timers.run(SETTLE_AFTER_MS + 12_000);
    expect(timers.wakeups - before).toBeLessThanOrEqual(11);
    expect(timers.wakeups - before).toBeGreaterThanOrEqual(9);
    expect(clock.t).toBe(still);
    // The game's own time still keeps pace with the wall clock (as of the last wakeup).
    const behind = timers.t - state.time * 1000;
    expect(behind).toBeGreaterThanOrEqual(-1);
    expect(behind).toBeLessThan(SETTLED_SLEEP_MS + 2 * VSYNC);
  });

  it("starts the clocks again on input, from where they stopped", () => {
    const timers = new FakeTimers();
    const { clock, host } = idleGame();
    const loop = new FrameLoop(host, timers);
    loop.start();
    const end = SETTLE_AFTER_MS + 5_500;
    timers.run(end);
    expect(settled()).toBe(true);
    const still = clock.t;
    loop.wake();
    timers.run(end + 50);
    expect(loop.settled).toBe(false);
    expect(clock.t).toBeLessThanOrEqual(still + 1 / 15 + 1e-9);
    timers.run(end + 1_050);
    expect(clock.t - still).toBeGreaterThan(0.9);
    expect(clock.t - still).toBeLessThan(1.1);
  });

  it("doesn't settle while the game says it animates", () => {
    const timers = new FakeTimers();
    const { host } = idleGame();
    let busy = true;
    const loop = new FrameLoop({ ...host, busy: () => busy }, timers);
    loop.start();
    timers.run(SETTLE_AFTER_MS + 3_000);
    expect(loop.settled).toBe(false);
    busy = false;
    timers.run(SETTLE_AFTER_MS + 3_100);
    expect(loop.settled).toBe(true);
  });

  it("never settles when it may not sleep", () => {
    const timers = new FakeTimers();
    const { host } = idleGame();
    const loop = new FrameLoop(host, timers, false);
    loop.start();
    timers.run(SETTLE_AFTER_MS + 3_000);
    expect(loop.settled).toBe(false);
  });
});
