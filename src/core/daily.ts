// SPDX-FileCopyrightText: 2026 Tim Teichmann
// SPDX-License-Identifier: AGPL-3.0-only
/**
 * Everything that comes once a day, as saved: beach finds (beach.ts),
 * keepers' favours (favours.ts) and the tide puzzle (tide.ts). Days are counted in days.ts.
 */
import { newBeach, parseBeach, type BeachState } from "./beach";
import { newFavours, parseFavours, type FavoursState } from "./favours";
import { newTide, parseTide, type TideState } from "./tide";

export interface DailyState {
  beach: BeachState;
  favours: FavoursState;
  tide: TideState;
}

export function newDaily(): DailyState {
  return { beach: newBeach(), favours: newFavours(), tide: newTide() };
}

export function parseDaily(raw: unknown): DailyState {
  const r = typeof raw === "object" && raw !== null && !Array.isArray(raw) ? (raw as Record<string, unknown>) : {};
  return { beach: parseBeach(r.beach), favours: parseFavours(r.favours), tide: parseTide(r.tide) };
}
