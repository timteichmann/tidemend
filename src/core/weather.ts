// SPDX-FileCopyrightText: 2026 Tim Teichmann
// SPDX-License-Identifier: AGPL-3.0-only
/**
 * The cove's weather: the same for everyone at the same hour, worked out
 * from the date like the tides, so nothing needs saving. It changes in
 * spells of three hours and often keeps on for a few spells, so rain
 * settles in for an afternoon rather than flickering on and off. Each
 * season has its own odds: summer is mostly fair, autumn wet and foggy.
 * Fog lies in the morning and lifts by midday. Winter's rain falls as snow,
 * and its storms are blizzards (town/weather.ts draws that).
 */
import { dayNumber } from "./days";
import type { Season } from "./seasons";
import { hash2 } from "../engine/rng";

export const WEATHERS = ["clear", "cloudy", "rain", "fog", "storm"] as const;
export type Weather = (typeof WEATHERS)[number];

/** Hours in one spell of weather. */
export const SPELL_HOURS = 3;

/** How likely each weather is to set in, out of 100, by season. */
const ODDS: Record<Season, Record<Weather, number>> = {
  spring: { clear: 45, cloudy: 25, rain: 20, fog: 5, storm: 5 },
  summer: { clear: 60, cloudy: 18, rain: 12, fog: 3, storm: 7 },
  autumn: { clear: 30, cloudy: 25, rain: 25, fog: 12, storm: 8 },
  winter: { clear: 35, cloudy: 28, rain: 17, fog: 15, storm: 5 },
};

/** Chance (out of 100) that a spell carries on the weather of the one before. */
const KEEP = 55;
/** How far back a run of kept spells can reach. */
const MAX_RUN = 5;

/** Fog only lies from the small hours until late morning. */
function foggyHour(hour: number): boolean {
  return hour >= 3 && hour < 12;
}

/** The weather of spell number `spell` (counted from the start of day 0) in `season`. */
function spellWeather(spell: number, season: Season, run = 0): Weather {
  if (run < MAX_RUN && hash2(spell, 6011) % 100 < KEEP) return spellWeather(spell - 1, season, run + 1);
  const odds = ODDS[season];
  let r = hash2(spell, 6029) % 100;
  for (const w of WEATHERS) {
    if (r < odds[w]) return w;
    r -= odds[w];
  }
  return "clear";
}

/** The weather in the cove on `day` at `hour` (0-24), shown in `season`. */
export function weatherAt(day: string, hour: number, season: Season): Weather {
  const h = Math.min(23.999, Math.max(0, hour));
  const per = 24 / SPELL_HOURS;
  const spell = dayNumber(day) * per + Math.floor(h / SPELL_HOURS);
  const w = spellWeather(spell, season);
  // Fog carried on past the morning has thinned to cloud.
  return w === "fog" && !foggyHour(h) ? "cloudy" : w;
}
