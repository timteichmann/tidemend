// SPDX-FileCopyrightText: 2026 Tim Teichmann
// SPDX-License-Identifier: AGPL-3.0-only
/**
 * On-device performance readout, shown when the page URL has `?perf`. It is
 * meant for phones, where no profiler is at hand: frame rate, the gaps
 * between frames, how long the game's own frame code takes, how many frames
 * the recorder skipped, and how long taps wait before the game sees them.
 *
 * It is a plain HTML element over the canvas, updated twice a second, so it
 * doesn't change what the game draws or which frames it skips. While the game
 * is idle the frame loop sleeps between calm steps (loop.ts): those waits are
 * counted apart, not as slow frames.
 */
import { activeExperiments } from "./experiments";

export class PerfHud {
  private el: HTMLPreElement;
  /** Gaps between animation frames (ms), since the last report. */
  private gaps: number[] = [];
  /** Time spent in the game's frame callback (ms), since the last report. */
  private work: number[] = [];
  private drawn = 0;
  private skipped = 0;
  private sleeps = 0;
  private inputDelays: number[] = [];
  /** How late a 20 ms timer fired (ms): long values mean the main thread was busy between frames. */
  private late: number[] = [];
  private lastFrame = 0;
  private lastReport = 0;

  static fromUrl(): PerfHud | null {
    return new URLSearchParams(location.search).has("perf") ? new PerfHud() : null;
  }

  private constructor() {
    this.el = document.createElement("pre");
    this.el.style.cssText =
      "position:fixed;left:0;top:0;margin:0;padding:4px 6px;z-index:10;pointer-events:none;" +
      "font:11px/1.25 monospace;color:#fff;background:rgba(0,0,0,.6);white-space:pre";
    document.body.appendChild(this.el);
    // How long a tap waited between the touch and the game handling it (busy main thread shows here).
    window.addEventListener("pointerdown", (e) => this.inputDelays.push(performance.now() - e.timeStamp), { capture: true, passive: true });
    const probe = () => {
      const due = performance.now() + 20;
      setTimeout(() => {
        this.late.push(Math.max(0, performance.now() - due));
        probe();
      }, 20);
    };
    probe();
  }

  /** Call at the start of each animation frame, with its timestamp, and whether the loop slept before it. */
  frameStart(now: number, afterSleep = false): void {
    if (afterSleep) this.sleeps++;
    else if (this.lastFrame) this.gaps.push(now - this.lastFrame);
    this.lastFrame = now;
  }

  /** Call at the end of each frame: whether it drew, and when its work started (performance.now()). */
  frameEnd(drew: boolean, workStart: number): void {
    const end = performance.now();
    this.work.push(end - workStart);
    if (drew) this.drawn++;
    else this.skipped++;
    if (end - this.lastReport >= 500) {
      this.report();
      this.lastReport = end;
    }
  }

  private report(): void {
    const secs = this.gaps.reduce((a, b) => a + b, 0) / 1000 || 1;
    // Frames a second while awake.
    const fps = this.gaps.length / secs;
    const pct = (xs: number[], q: number) => {
      if (!xs.length) return 0;
      const s = [...xs].sort((a, b) => a - b);
      return s[Math.min(s.length - 1, Math.floor(q * s.length))]!;
    };
    const avg = (xs: number[]) => (xs.length ? xs.reduce((a, b) => a + b, 0) / xs.length : 0);
    const f = (n: number) => n.toFixed(1).padStart(5);
    const slow = this.gaps.filter((g) => g > 25).length;
    const lines = [
      `fps   ${f(fps)}   slow(>25ms) ${slow}`,
      `gap   med ${f(pct(this.gaps, 0.5))} p90 ${f(pct(this.gaps, 0.9))} max ${f(pct(this.gaps, 1))}`,
      `work  avg ${f(avg(this.work))} p90 ${f(pct(this.work, 0.9))} max ${f(pct(this.work, 1))}`,
      `drawn ${this.drawn} skipped ${this.skipped} slept ${this.sleeps}`,
      `busy  timer late avg ${f(avg(this.late))} max ${f(pct(this.late, 1))}`,
    ];
    if (this.inputDelays.length) lines.push(`tap delay last ${f(this.inputDelays[this.inputDelays.length - 1]!)} max ${f(Math.max(...this.inputDelays))}`);
    const c = document.getElementById("game") as HTMLCanvasElement | null;
    if (c) lines.push(`canvas ${c.width}x${c.height} css ${c.style.width} x ${c.style.height} dpr ${devicePixelRatio}`);
    const on = activeExperiments();
    if (on.length) lines.push(`trying ${on.join(" ")}`);
    this.el.textContent = lines.join("\n");
    this.gaps = [];
    this.work = [];
    this.late = [];
    this.drawn = this.skipped = this.sleeps = 0;
    if (this.inputDelays.length > 20) this.inputDelays = this.inputDelays.slice(-20);
  }
}
