// SPDX-FileCopyrightText: 2026 Tim Teichmann
// SPDX-License-Identifier: AGPL-3.0-only
/** The motion setting slows or stops the trades' calm clocks, their particles and screen shakes, nothing else. */
import { afterEach, describe, expect, it } from "vitest";
import { CalmClock, Particles, shakeOffset } from "./fx";
import { setMotion } from "./motion";

afterEach(() => setMotion("normal"));

/** Whether a calm clock time is `want`, give or take its one step. */
const near = (t: number, want: number) => Math.abs(t - want) <= 1 / 15 + 1e-9;

/** Advance a calm clock by `seconds` in 60 Hz frames; returns its time. */
function run(seconds: number): number {
  const c = new CalmClock();
  for (let i = 0; i < seconds * 60; i++) c.tick(1 / 60);
  return c.t;
}

describe("motion setting", () => {
  it("slows the calm clock when reduced and stops it when off", () => {
    expect(near(run(4), 4)).toBe(true);
    setMotion("reduced");
    expect(near(run(4), 2)).toBe(true);
    setMotion("off");
    expect(run(4)).toBe(0);
  });

  it("keeps the clock where it was when the setting changes", () => {
    const c = new CalmClock();
    for (let i = 0; i < 60; i++) c.tick(1 / 60);
    const before = c.t;
    setMotion("off");
    expect(c.tick(1)).toBe(0);
    expect(c.t).toBe(before);
    setMotion("normal");
    c.tick(1 / 15);
    expect(c.t).toBeGreaterThan(before);
  });

  it("leaves steady clocks (the town's) alone", () => {
    setMotion("off");
    const c = new CalmClock(true);
    for (let i = 0; i < 60; i++) c.tick(1 / 60);
    expect(near(c.t, 1)).toBe(true);
    const fx = new Particles(true);
    fx.add({ x: 0, y: 0, calm: true });
    fx.update(1 / 15);
    expect(fx.list).toHaveLength(1);
  });

  it("shows a calm particle from the next calm step, not the frame it was added", () => {
    setMotion("normal");
    const fx = new Particles();
    fx.update(1 / 60);
    const p = fx.add({ x: 3, y: 4, vy: -15, calm: true });
    expect(fx.list).toHaveLength(0);
    // Frames between steps: still waiting.
    fx.update(1 / 60);
    expect(fx.list).toHaveLength(0);
    for (let i = 0; i < 4; i++) fx.update(1 / 60);
    // It joins on the step, where it was added.
    expect(fx.list).toEqual([p]);
    expect(p.y).toBe(4);
  });

  it("adds no calm particles when off, but still moves those from player actions", () => {
    setMotion("off");
    const fx = new Particles();
    for (let i = 0; i < 100; i++) fx.add({ x: 0, y: 0, calm: true });
    const p = fx.add({ x: 0, y: 0, vx: 10 });
    expect(fx.list).toHaveLength(1);
    fx.update(0.5);
    expect(p.x).toBeCloseTo(5);
  });

  it("shakes the view half as far when reduced, and not at all when off", () => {
    const shakes = Array.from({ length: 12 }, (_, i) => 0.01 * (i + 1));
    const far = (scale: number) => Math.max(...shakes.map((t) => Math.abs(shakeOffset(t, scale))));
    expect(far(80)).toBeGreaterThan(0);
    // Steady: the same shake always gives the same offset, so drawing stays free of randomness.
    expect(shakes.map((t) => shakeOffset(t, 8))).toEqual(shakes.map((t) => shakeOffset(t, 8)));
    const normal = shakes.map((t) => shakeOffset(t, 80));
    setMotion("reduced");
    shakes.forEach((t, i) => expect(Math.abs(shakeOffset(t, 80) - normal[i]! / 2)).toBeLessThanOrEqual(1));
    setMotion("off");
    for (const t of shakes) expect(shakeOffset(t, 80)).toBe(0);
  });
});
