// SPDX-FileCopyrightText: 2026 Tim Teichmann
// SPDX-License-Identifier: AGPL-3.0-only
/**
 * The seasons on the real calendar (the cove lies in the north): snow on the
 * roofs in winter, blossom in spring, falling leaves in autumn. Each season
 * has keepsakes of its own on the beach (core/beach.ts); they come round
 * again every year, so none can be missed for good.
 */
import { monthOf } from "./days";

import { msg } from "../engine/i18n";

export const SEASONS = ["spring", "summer", "autumn", "winter"] as const;
export type Season = (typeof SEASONS)[number];

/** The season of a day key: March to May is spring, and so on. */
export function seasonOf(day: string): Season {
  const m = monthOf(day);
  return m >= 3 && m <= 5 ? "spring" : m >= 6 && m <= 8 ? "summer" : m >= 9 && m <= 11 ? "autumn" : "winter";
}

export const SEASON_NAMES: Record<Season, string> = { spring: msg("Spring"), summer: msg("Summer"), autumn: msg("Autumn"), winter: msg("Winter") };
