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
 *  - It wakes for the next calm step, and right after drawing it looks one
 *    refresh ahead: it advances the game by a refresh's time and records
 *    that frame without showing it. If it differs, something moves on its
 *    own (a reward flying, a keeper talking): the loop stays awake, and the
 *    next refresh shows it. The time run ahead is taken off the next frame.
 *  - Any input wakes it at once.
 *
 * After a longer while without input the game settles (fx.ts): the calm
 * clocks stand still, so an untouched game stops moving, and the loop only
 * wakes once a second, for what follows the wall clock (daylight, weather,
 * a new day). Input starts the clocks again from where they stopped.
 *
 * Time keeps its pace: the seconds slept are handed to the updates in
 * frame-sized steps, as if every refresh had run.
 */
import { calmFrame, setSettled, startCalmFrame } from "./fx";

/** Frames in a row changed only on calm steps (or not at all) before the loop may sleep. */
export const SLEEP_AFTER_FRAMES = 30;
/** Milliseconds after the last input before the loop may sleep. */
export const INPUT_AWAKE_MS = 2000;
/** The longest sleep, in milliseconds, even with the calm clocks stopped (timers still run). */
export const MAX_SLEEP_MS = 1000 / 15;
/** Milliseconds after the last input before the game settles and the calm clocks stop. */
export const SETTLE_AFTER_MS = 20_000;
/** Settled, the longest sleep in milliseconds: once a second, for what follows the wall clock. */
export const SETTLED_SLEEP_MS = 1000;
/** Seconds before something starts moving on its own that a scene should say it animates (Scene.animating). */
export const WAKE_LEAD = MAX_SLEEP_MS / 1000 + 0.05;
/** With the frame cap on (battery saver): frames this far apart, in milliseconds, at the closest. */
const CAP_MS = 1000 / 60;
/** How early a refresh may come and still count as due under the cap: refreshes jitter. */
const CAP_SLACK_MS = 4;
/** Shorter sleeps than this aren't worth a timer: just take the next refresh. */
const MIN_SLEEP_MS = 20;
/** The updates' longest step, in seconds: frame-sized, as at 60 Hz. */
const STEP = 1 / 60;
/** At most this much time (seconds) is caught up after a gap, e.g. a hitch or a hidden tab. */
const MAX_CATCH_UP = 0.05;

export interface LoopHost {
  /** A frame begins, at `now` (the refresh's time); `afterSleep` if the loop slept before it. */
  frameStart?(now: number, afterSleep: boolean): void;
  /** Advance the game by `dt` seconds. */
  update(dt: number): void;
  /**
   * Draw a frame; returns whether it differs from the one on screen. With
   * `present` false only compare: the screen keeps the last frame shown.
   */
  draw(present: boolean): boolean;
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
  /** The last input, counted from the start: the game settles a while after it. */
  private lastActive = 0;
  /** A frame is requested from the browser. */
  private framePending = false;
  /** A sleep timer is running. */
  private timer: unknown = null;
  /** Whether the loop slept before the frame now running. */
  private slept = false;
  /** Seconds the game was already advanced by the look ahead (see frame). */
  private ahead = 0;
  /** For tools and tests: how many times the loop went to sleep. */
  sleeps = 0;
  /** For tools: frames that changed between calm steps. */
  moves = 0;
  /** Milliseconds without input before the game settles (tools may shorten it). */
  settleAfterMs = SETTLE_AFTER_MS;
  /** Whether the game is settled: the calm clocks stand still (see fx.ts). */
  settled = false;
  /** At most 60 frames a second (the battery saver, see battery.ts); off unless set. */
  capped = false;
  /** Under the cap: when the next frame is due. */
  private due = 0;

  constructor(private host: LoopHost, private timers: LoopTimers = browserTimers, private canSleep = true) {}

  start(): void {
    this.lastActive = this.timers.now();
    this.requestFrame();
  }

  /** Input, a resize or the tab coming back: full frame rate again, now. */
  wake(): void {
    this.lastInput = this.lastActive = this.timers.now();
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
      // Capped, a refresh that comes before the next frame is due is let pass (120 Hz screens
      // run every other one). The time isn't lost: the next frame's updates cover it.
      if (this.capped && this.last !== null && now < this.due - CAP_SLACK_MS) {
        this.requestFrame();
        return;
      }
      if (this.capped) this.due = Math.max(this.due + CAP_MS, now);
      try {
        this.frame(now);
      } catch (e) {
        // One bad frame mustn't freeze the game: carry on with the next, and still report it.
        this.slept = false;
        this.calmFrames = 0;
        if (this.timer === null) this.requestFrame();
        throw e;
      }
    });
  }

  private frame(now: number): void {
    const elapsed = Math.max(0, (this.last === null ? 0 : (now - this.last) / 1000) - this.ahead);
    this.ahead = 0;
    this.last = now;
    this.host.frameStart?.(now, this.slept);
    startCalmFrame();
    // Settled or not as when the frame before ended: the time slept is handed over as it was
    // spent, so a tap that ends a settled sleep doesn't jolt the clocks on by the time slept.
    setSettled(this.settled);
    const wasAsleep = this.slept;
    if (wasAsleep) {
      // Hand over the time slept in frame-sized steps, so everything moves as if awake.
      const total = Math.min(elapsed, this.longestSleep() / 1000 + MAX_CATCH_UP);
      const steps = Math.max(1, Math.ceil(total / STEP - 1e-6));
      for (let i = 0; i < steps; i++) this.host.update(total / steps);
    } else {
      this.host.update(Math.min(MAX_CATCH_UP, elapsed));
    }
    this.slept = false;
    const stepped = calmFrame.stepped;
    const next = calmFrame.next;
    const drew = this.host.draw(true);

    // A change off the calm steps means something moves on its own. Not after a sleep, though:
    // that frame shows whatever came up while asleep, and the look ahead below decides.
    const moved = drew && !stepped && !wasAsleep;
    if (moved) this.moves++;
    const busy = this.host.busy();
    if (moved || !this.canSleep || busy || now - this.lastInput < INPUT_AWAKE_MS) this.calmFrames = 0;
    else this.calmFrames++;
    // Settle a while after the last input, once the game doesn't say it animates (whatever moves
    // off the calm clocks plays on regardless); stay settled until input.
    this.settled = this.canSleep && now - this.lastActive >= this.settleAfterMs && (this.settled || !busy);
    if (wasAsleep && this.calmFrames >= SLEEP_AFTER_FRAMES) {
      // Look a refresh ahead: does anything move between calm steps?
      startCalmFrame();
      this.host.update(STEP);
      this.ahead = STEP;
      if (this.host.draw(false) && !calmFrame.stepped) {
        // It does: stay awake, and the next refresh shows it.
        this.calmFrames = 0;
        this.requestFrame();
        return;
      }
      // (The next step is counted from the game's time, a refresh ahead of now.)
      this.sleep(now, STEP + calmFrame.next);
      return;
    }
    if (this.calmFrames < SLEEP_AFTER_FRAMES) {
      this.requestFrame();
      return;
    }
    this.sleep(now, next);
  }

  /** The longest sleep now, in milliseconds. */
  private longestSleep(): number {
    return this.settled ? SETTLED_SLEEP_MS : MAX_SLEEP_MS;
  }

  /** Sleep until just after the next calm step, `next` seconds after the frame at `now`. */
  private sleep(now: number, next: number): void {
    // Until a millisecond after the next calm step, counted from this frame's start.
    const ms = Math.min(this.longestSleep(), next * 1000) + 1 - (this.timers.now() - now);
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
