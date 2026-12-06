// SPDX-FileCopyrightText: 2026 Tim Teichmann
// SPDX-License-Identifier: AGPL-3.0-only
/**
 * The player's choice of how the town looks, from the menu: the time of day
 * (follow the clock, or always day or night), the season (follow the
 * calendar, or keep one) and the weather (changing, or always the same). Only the look: the beach's seasonal finds and the
 * tides still follow the real calendar. Kept on the device, like the motion
 * setting.
 */
import { SEASONS, SEASON_NAMES, seasonOf, type Season } from "../core/seasons";
import { WEATHERS, weatherAt, type Weather } from "../core/weather";
import { msg, t } from "../engine/i18n";

type TimeChoice = "clock" | "day" | "night";
type SeasonChoice = "calendar" | Season;
type WeatherChoice = "changing" | Weather;

export const TIME_CHOICES: readonly TimeChoice[] = ["clock", "day", "night"];
export const SEASON_CHOICES: readonly SeasonChoice[] = ["calendar", ...SEASONS];
export const WEATHER_CHOICES: readonly WeatherChoice[] = ["changing", ...WEATHERS];

const TIME_KEY = "tidemend.time";
const SEASON_KEY = "tidemend.season";
const WEATHER_KEY = "tidemend.weather";

let time: TimeChoice = load(TIME_KEY, TIME_CHOICES, "clock");
let season: SeasonChoice = load(SEASON_KEY, SEASON_CHOICES, "calendar");
let weather: WeatherChoice = load(WEATHER_KEY, WEATHER_CHOICES, "changing");

export function getTimeChoice(): TimeChoice {
  return time;
}

export function setTimeChoice(c: TimeChoice): void {
  time = c;
  store(TIME_KEY, c);
}

export function getSeasonChoice(): SeasonChoice {
  return season;
}

export function setSeasonChoice(c: SeasonChoice): void {
  season = c;
  store(SEASON_KEY, c);
}

export function getWeatherChoice(): WeatherChoice {
  return weather;
}

export function setWeatherChoice(c: WeatherChoice): void {
  weather = c;
  store(WEATHER_KEY, c);
}

/** The next choice in a cycle, as the menu button steps through them. */
export function nextChoice<T>(all: readonly T[], c: T): T {
  return all[(all.indexOf(c) + 1) % all.length]!;
}

/** The season the town shows on `day`: the chosen one, or the calendar's. */
export function shownSeason(day: string): Season {
  return season === "calendar" ? seasonOf(day) : season;
}

/** The weather the town shows on `day` at `hour` in `season`: the chosen one, or the forecast's. */
export function shownWeather(day: string, hour: number, season: Season): Weather {
  return weather === "changing" ? weatherAt(day, hour, season) : weather;
}

/** A choice's name on its menu button. */
export function timeLabel(c: TimeChoice): string {
  return c === "clock" ? t("Clock") : c === "day" ? t("Day") : t("Night");
}

export function seasonLabel(c: SeasonChoice): string {
  return c === "calendar" ? t("Calendar") : t(SEASON_NAMES[c]);
}

const WEATHER_NAMES: Record<WeatherChoice, string> = {
  changing: msg("Changing"), clear: msg("weather::Clear"), cloudy: msg("Cloudy"), rain: msg("Rain"), fog: msg("Fog"), storm: msg("Storm"),
};

export function weatherLabel(c: WeatherChoice): string {
  return t(WEATHER_NAMES[c]);
}

function load<T extends string>(key: string, all: readonly T[], fallback: T): T {
  if (typeof window === "undefined") return fallback;
  try {
    const saved = window.localStorage.getItem(key);
    if (saved && (all as readonly string[]).includes(saved)) return saved as T;
  } catch {
    // Storage blocked: fall through to the default.
  }
  return fallback;
}

function store(key: string, value: string): void {
  if (typeof window === "undefined") return;
  try {
    window.localStorage.setItem(key, value);
  } catch {
    // Private mode or storage full: the setting just won't stick.
  }
}
