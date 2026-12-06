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

  it("brings every weather in every season, and fog only in the morning", () => {
    for (const s of SEASONS) {
      const ys = year(s);
      for (const w of WEATHERS) expect(ys.some((x) => x.w === w), `${s} ${w}`).toBe(true);
      for (const x of ys) if (x.w === "fog") expect(x.hour >= 3 && x.hour < 12).toBe(true);
    }
  });

});
