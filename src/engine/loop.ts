// SPDX-FileCopyrightText: 2026 Tim Teichmann
// SPDX-License-Identifier: AGPL-3.0-only
/**
 * The frame loop, and when it may sleep. Each screen refresh wakes the
 * browser and the CPU, 60 or 120 times a second, even when the frame drawn
 * is exactly the last one (see recorder.ts). While the game is idle, the
 * picture only changes when a calm clock steps (fx.ts, 15 times a second), so
 * the loop then waits for the next step instead of waking every refresh:
 *
 *  - It sleeps once frames have only changed on calm steps for a while and
 *    there has been no input for a few seconds.
 *  - It wakes for the next calm step, and right after each wake runs one
 *    more frame as a probe: if that one changed too, something moves on its
 *    own (a reward flying, a keeper talking) and the loop stays awake.
 *  - Any input wakes it at once.
 *
 * Time keeps its pace: the seconds slept are handed to the updates in
 * frame-sized steps, as if every refresh had run.
 */
import { calmFrame, startCalmFrame } from "./fx";

/** Frames in a row changed only on calm steps (or not at all) before the loop may sleep. */
export const SLEEP_AFTER_FRAMES = 30;
/** Milliseconds after the last input before the loop may sleep. */
export const INPUT_AWAKE_MS = 2000;
/** The longest sleep, in milliseconds, even with the calm clocks stopped (timers still run). */
const MAX_SLEEP_MS = 1000 / 15;
/** Shorter sleeps than this aren't worth a timer: just take the next refresh. */
const MIN_SLEEP_MS = 20;
/** The updates' longest step, in seconds: frame-sized, as at 60 Hz. */
const STEP = 1 / 60;
/** At most this much time (seconds) is caught up after a gap, e.g. a hitch or a hidden tab. */
const MAX_CATCH_UP = 0.05;

export interface LoopHost {
  /** A frame begins, at `now` (the refresh's time). */
  frameStart?(now: number): void;
  /** Advance the game by `dt` seconds. */
  update(dt: number): void;
  /** Draw a frame; returns whether anything on screen changed. */
  draw(now: number): boolean;
  /** Whether the game must keep the full frame rate anyway (e.g. a finger is down). */
  busy(): boolean;
}

/** The browser's timing functions, replaceable in tests. */
export interface LoopTimers {
  now(): number;
  requestFrame(cb: (now: number) => void): void;
  setTimeout(cb: () => void, ms: number): unknown;
  clearTimeout(id: unknown): void;
}

const browserTimers: LoopTimers = {
  now: () => performance.now(),
  requestFrame: (cb) => requestAnimationFrame(cb),
  setTimeout: (cb, ms) => setTimeout(cb, ms),
  clearTimeout: (id) => clearTimeout(id as number),
};

export class FrameLoop {
  private last: number | null = null;
  /** Frames in a row that changed only on calm steps. */
  private calmFrames = 0;
  private lastInput = -Infinity;
  /** A frame is requested from the browser. */
  private framePending = false;
  /** A sleep timer is running. */
  private timer: unknown = null;
  /** Whether the loop slept before the frame now running. */
  private slept = false;
  /** For tools and tests: how many times the loop went to sleep. */
  sleeps = 0;

  constructor(private host: LoopHost, private timers: LoopTimers = browserTimers) {}

  start(): void {
    this.requestFrame();
  }

  /** Input, a resize or the tab coming back: full frame rate again, now. */
  wake(): void {
    this.lastInput = this.timers.now();
    this.calmFrames = 0;
    if (this.timer !== null) {
      this.timers.clearTimeout(this.timer);
      this.timer = null;
      this.requestFrame();
    }
  }

  private requestFrame(): void {
    if (this.framePending) return;
    this.framePending = true;
    this.timers.requestFrame((now) => {
      this.framePending = false;
      this.frame(now);
    });
  }

  private frame(now: number): void {
    const elapsed = this.last === null ? 0 : (now - this.last) / 1000;
    this.last = now;
    this.host.frameStart?.(now);
    startCalmFrame();
    const wasAsleep = this.slept;
    if (wasAsleep) {
      // Hand over the time slept in frame-sized steps, so everything moves as if awake.
      const total = Math.min(elapsed, MAX_SLEEP_MS / 1000 + MAX_CATCH_UP);
      const steps = Math.max(1, Math.ceil(total / STEP - 1e-6));
      for (let i = 0; i < steps; i++) this.host.update(total / steps);
    } else {
      this.host.update(Math.min(MAX_CATCH_UP, elapsed));
    }
    this.slept = false;
    const stepped = calmFrame.stepped;
    const next = calmFrame.next;
    const drew = this.host.draw(now);

    const moved = drew && !stepped;
    if (moved || this.host.busy() || now - this.lastInput < INPUT_AWAKE_MS) this.calmFrames = 0;
    else this.calmFrames++;
    if (wasAsleep) {
      // The probe: the very next refresh shows whether anything moves between calm steps
      // (if it does, it resets calmFrames above and the loop stays awake).
      this.requestFrame();
      return;
    }
    if (this.calmFrames < SLEEP_AFTER_FRAMES) {
      this.requestFrame();
      return;
    }
    // Until a millisecond after the next calm step, counted from this frame's start.
    const ms = Math.min(MAX_SLEEP_MS, next * 1000) + 1 - (this.timers.now() - now);
    if (ms < MIN_SLEEP_MS) {
      this.requestFrame();
      return;
    }
    this.sleeps++;
    this.timer = this.timers.setTimeout(() => {
      this.timer = null;
      this.slept = true;
      this.requestFrame();
    }, ms);
  }
}
