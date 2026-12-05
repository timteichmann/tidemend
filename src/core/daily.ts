// SPDX-FileCopyrightText: 2026 Tim Teichmann
// SPDX-License-Identifier: AGPL-3.0-only
/**
 * Everything that comes once a day, as saved: beach finds (beach.ts) and
 * keepers' favours (favours.ts). Days are counted in days.ts.
 */
import { newBeach, parseBeach, type BeachState } from "./beach";
import { newFavours, parseFavours, type FavoursState } from "./favours";

export interface DailyState {
  beach: BeachState;
  favours: FavoursState;
}

export function newDaily(): DailyState {
  return { beach: newBeach(), favours: newFavours() };
}

export function parseDaily(raw: unknown): DailyState {
  const r = typeof raw === "object" && raw !== null && !Array.isArray(raw) ? (raw as Record<string, unknown>) : {};
  return { beach: parseBeach(r.beach), favours: parseFavours(r.favours) };
}
