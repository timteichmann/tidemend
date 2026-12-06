// SPDX-FileCopyrightText: 2026 Tim Teichmann
// SPDX-License-Identifier: AGPL-3.0-only
import { afterEach, describe, expect, it } from "vitest";
import { setMotion } from "../engine/motion";
import { TownFrame } from "./layout";
import { WeatherFx } from "./weather";

function run(fx: WeatherFx, secs: number): void {
  for (let t = 0; t < secs; t += 0.1) fx.step(0.1);
}

describe("town weather", () => {
  afterEach(() => setMotion("normal"));

  it("eases into a shower and dries out slowly after it, unless asked to jump", () => {
    const fx = new WeatherFx(new TownFrame(180, 320));
    fx.set("rain", "summer");
    run(fx, 5);
    expect(fx.rain).toBeGreaterThan(0);
    expect(fx.rain).toBeLessThan(0.3);
    run(fx, 120);
    expect(fx.rain).toBeGreaterThan(0.6);
    expect(fx.sheltering).toBe(true);
    fx.set("clear", "summer");
    run(fx, 60);
    expect(fx.sheltering).toBe(false);
    // The rain has passed, but the puddles are still there.
    expect(fx.rain).toBeLessThan(0.15);
    expect(fx.wet).toBeGreaterThan(0.3);
    // Unless asked to jump straight to the weather.
    const now = new WeatherFx(new TownFrame(180, 320));
    now.set("fog", "autumn", true);
    expect(now.fog).toBe(1);
    expect(now.rain).toBe(0);
  });

  it("rolls thunder after lightning in a storm, but never in a blizzard", () => {
    const heard: number[] = [];
    const fx = new WeatherFx(new TownFrame(180, 320), (near) => heard.push(near));
    fx.set("storm", "summer", true);
    run(fx, 120);
    expect(heard.length).toBeGreaterThan(2);
    for (const n of heard) expect(n).toBeGreaterThanOrEqual(0);
    const winter: number[] = [];
    const wx = new WeatherFx(new TownFrame(180, 320), (near) => winter.push(near));
    wx.set("storm", "winter", true);
    run(wx, 120);
    expect(winter).toEqual([]);
  });

  it("still thunders with motion off, without the flash", () => {
    setMotion("off");
    const heard: number[] = [];
    const fx = new WeatherFx(new TownFrame(180, 320), (near) => heard.push(near));
    fx.set("storm", "summer", true);
    run(fx, 120);
    expect(heard.length).toBeGreaterThan(0);
    expect((fx as unknown as { flash: number }).flash).toBe(0);
  });
});
