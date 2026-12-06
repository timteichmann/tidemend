// SPDX-FileCopyrightText: 2026 Tim Teichmann
// SPDX-License-Identifier: AGPL-3.0-only
import { describe, expect, it } from "vitest";
import { dayFromNumber, dayNumber } from "./days";
import { SEASONS } from "./seasons";
import { WEATHERS, weatherAt, type Weather } from "./weather";

/** A year of spells from 2027-01-01, every three hours. */
function year(season: (typeof SEASONS)[number]): { w: Weather; hour: number }[] {
  const start = dayNumber("2027-01-01");
  const out: { w: Weather; hour: number }[] = [];
  for (let d = 0; d < 365; d++) for (let hour = 0; hour < 24; hour += 3) out.push({ w: weatherAt(dayFromNumber(start + d), hour + 1, season), hour });
  return out;
}

describe("weather", () => {
  it("is the same every time it is asked", () => {
    expect(weatherAt("2027-03-14", 15.5, "spring")).toBe(weatherAt("2027-03-14", 15.5, "spring"));
    // The same within a spell.
    expect(weatherAt("2027-03-14", 15, "spring")).toBe(weatherAt("2027-03-14", 17.9, "spring"));
  });

  it("brings every weather, each season keeping its character", () => {
    const share = (s: (typeof SEASONS)[number], w: Weather) => year(s).filter((x) => x.w === w).length / (365 * 8);
    for (const s of SEASONS) for (const w of WEATHERS) expect(share(s, w), `${s} ${w}`).toBeGreaterThan(0.005);
    expect(share("summer", "clear")).toBeGreaterThan(share("autumn", "clear"));
    expect(share("autumn", "rain")).toBeGreaterThan(share("summer", "rain"));
    expect(share("summer", "clear")).toBeGreaterThan(0.4);
  });

  it("only has fog in the morning", () => {
    for (const s of SEASONS) for (const x of year(s)) if (x.w === "fog") expect(x.hour >= 3 && x.hour < 12).toBe(true);
  });

  it("settles in for spells instead of changing every time", () => {
    const ys = year("autumn");
    let same = 0;
    for (let i = 1; i < ys.length; i++) if (ys[i]!.w === ys[i - 1]!.w) same++;
    expect(same / ys.length).toBeGreaterThan(0.5);
  });
});
